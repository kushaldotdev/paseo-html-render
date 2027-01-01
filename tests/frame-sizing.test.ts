import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import contribute from "../index.server";
import { capturePage } from "../server/browser";
import { PageStore } from "../server/pages";
import { getPageRpc } from "../shared/contract";
import { CHROME, tempDir } from "./helpers";

// Paseo's frame script is not MIT, so it is read from a checkout (PASEO_SRC) and never copied here.
const BOOTSTRAP = process.env.PASEO_SRC
  ? path.resolve(process.env.PASEO_SRC, "packages/app/src/html-frame/bootstrap.ts")
  : "";
const bootstrap: string =
  BOOTSTRAP && existsSync(BOOTSTRAP)
    ? (await import(/* @vite-ignore */ BOOTSTRAP)).htmlFrameBootstrap("web", "t")
    : "";

/** What the plugin puts in front of a shown page, taken from the plugin itself. */
let head = "";
let dir: string;
beforeAll(async () => {
  dir = await tempDir();
  let getPage: ((input: { pageId: string }) => Promise<{ html: string }>) | undefined;
  const dispose = await contribute({
    dataDir: dir,
    registerSettings: () => ({ read: async () => ({ status: "ready", values: { allowRemote: true } }) }),
    addHook() {},
    handle(rpc: unknown, handler: typeof getPage) {
      if (rpc === getPageRpc) getPage = handler;
    },
  } as never);
  const pageId = await new PageStore(path.join(dir, "pages")).save({ html: "", resourceDomains: [], connectDomains: [] });
  head = (await getPage!({ pageId })).html;
  await dispose();
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

// After a while, tells the host how tall the content is and how often the resize fix touched it.
const PROBE = `<script>
var touches=0;new MutationObserver(function(all){touches+=all.length}).observe(document.body,{attributes:true,attributeFilter:["data-phr-height"]});
setTimeout(function(){parent.postMessage({content:Math.ceil(document.body.getBoundingClientRect().height),touches:touches},"*")},2500);
</script>`;

/** A host that sizes its frame the way Paseo does, or on its own schedule when `drive` is given. */
async function host(page: string, drive = "") {
  const document = `${bootstrap}${head}<body>${page}${PROBE}`;
  const { consoleMessages } = await capturePage({
    executable: CHROME!,
    width: 360,
    appearance: "light",
    html: `<!doctype html><body><script>
var ready=new Promise(function(done){setTimeout(done,3000)});
Object.defineProperty(document,"fonts",{value:{ready:ready}});
var frame=document.createElement("iframe");frame.sandbox="allow-scripts";
frame.style.cssText="display:block;border:0;width:360px;height:200px";
addEventListener("message",function(event){
  var data=event.data,inner=data&&data.__paseoHtmlFrame;
  // Paseo applies a height a few frames after the page reports it.
  if(inner&&inner.type==="height")setTimeout(function(){frame.style.height=Math.max(80,Math.min(20000,inner.height))+"px"},100);
  if(data&&"content" in data)console.log(JSON.stringify({frame:parseFloat(frame.style.height),content:data.content,touches:data.touches}));
});
frame.srcdoc=${JSON.stringify(document).replaceAll("<", "\\u003c")};
document.body.appendChild(frame);
${drive}
</script>`,
  });
  return JSON.parse(consoleMessages.at(-1)!.text) as { frame: number; content: number; touches: number };
}

it("serves the resize fix exactly once", () => {
  expect(head.match(/setAttribute\("data-phr-height"/g)).toHaveLength(1);
  expect(head.match(/details-content/g)).toHaveLength(1);
});

describe.skipIf(!CHROME)("a resized frame (needs Chrome or Chromium)", { timeout: 60_000 }, () => {
  it("makes the page touch its body", async () => {
    const { touches } = await host("<p>x</p>", 'setTimeout(function(){frame.style.height="300px"},500)');
    expect(touches).toBeGreaterThan(0);
  });
});

// Notes the width the chart found each time it drew, as a page that redraws on resize would.
const CHART = `<div id="chart"></div><script>window.seen=[];
function draw(){var w=chart.clientWidth;seen.push(w);if(w>=100)chart.style.height=w+"px"}
addEventListener("resize",draw);draw()</script>`;

// Chrome can run a framed page before it has any layout: innerWidth is final, every width reads 0
// and no resize follows. Hiding the root until a timer fires gives a page the same view, every time.
const NO_LAYOUT_YET = `<style id="hide">html{display:none}</style><script>setTimeout(function(){hide.remove()},300)</script>`;

/** The widths the chart found, in a page whose layout comes late or is there from the start. */
async function widths(before: string) {
  const { consoleMessages } = await capturePage({
    executable: CHROME!,
    width: 360,
    appearance: "light",
    // The capture waits for this in place of the fonts, long enough for a late resize.
    html: `<script>var ready=new Promise(function(done){setTimeout(done,1500)});Object.defineProperty(document,"fonts",{value:{ready:ready}})</script>
${before}${head}<body>${CHART}<script>setTimeout(function(){console.log(JSON.stringify(seen))},1000)</script>`,
  });
  return JSON.parse(consoleMessages.at(-1)!.text) as number[];
}

describe.skipIf(!CHROME)("a page framed before it has a layout (needs Chrome or Chromium)", { timeout: 60_000 }, () => {
  it("is told to resize once it has one", async () => {
    expect(await widths(NO_LAYOUT_YET)).toEqual([0, 360]);
  });

  it("gets no resize when it starts with one", async () => {
    expect(await widths("")).toEqual([360]);
  });
});

const ROWS = `<div id="list"><div style="height:300px"></div></div><script>
function add(){var row=document.createElement("div");row.style.height="57px";list.appendChild(row)}
[500,1500].forEach(function(at){setTimeout(add,at)})</script>`;

const FOLLOWS = (run: string) => `<div id="box" style="height:100px"></div><script>
function size(){box.style.height=innerHeight+20+"px"}
addEventListener("resize",function(){${run}});setTimeout(size,300)</script>`;

const DETAILS = (open: string, script = "") =>
  `<p>x</p><details ${open}><summary>More</summary><div style="height:700px"></div></details><script>${script}</script>`;

describe.skipIf(!CHROME || !bootstrap)("in Paseo's frame script (needs Chrome and PASEO_SRC)", { timeout: 60_000 }, () => {
  it.concurrent("fits a page after two equal growths", async () => {
    const { frame, content } = await host(ROWS);
    expect(content).toBeGreaterThan(400);
    expect(frame).toBeGreaterThanOrEqual(content);
  });

  it.concurrent.each([
    ["closed", DETAILS(""), false],
    ["open", DETAILS("open"), true],
    ["opened later", DETAILS("", "setTimeout(function(){document.querySelector('details').open=true},500)"), true],
    ["closed later", DETAILS("open", "setTimeout(function(){document.querySelector('details').open=false},900)"), false],
  ])("fits a page with details %s", async (_, page, tall) => {
    const { frame, content } = await host(page);
    expect(frame).toBeGreaterThanOrEqual(content);
    if (tall) expect(frame).toBeGreaterThan(700);
    else expect(frame).toBeLessThan(200);
  });

  // Each of these grows with its frame and Paseo stops it, so the fix must not undo that. A page that
  // does so from the resize handler itself can get past Paseo's check with or without the fix.
  it.concurrent.each([
    ["full-height html and body with padding", "<style>html,body{height:100%}body{padding:30px 0}</style><div style='height:100%;padding:10px 0'>x</div>"],
    ["min-height with margin", "<style>html,body{min-height:100%}body{margin:20px 0;padding:10px 0}</style><p>x</p>"],
    ["a box sized a frame after each resize", FOLLOWS("requestAnimationFrame(size)")],
    ["a box sized 100 ms after each resize", FOLLOWS("setTimeout(size,100)")],
  // A machine busy enough to delay a follower past the fix's 300 ms lets it take a few steps.
  ])("still stops %s", { retry: 2 }, async (_, page) => {
    const { frame } = await host(page);
    expect(frame).toBeLessThan(350);
  });
});
