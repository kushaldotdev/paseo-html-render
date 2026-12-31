import { existsSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLinkGate } from "../client/frame-logic";
import { readPageMessage } from "../client/messages";
import { capturePage } from "../server/browser";
import { PAGE_HEAD, previewDocument } from "../server/page-script";
import { framed, openBrowser, type TestBrowser } from "./cdp";
import { CHROME } from "./helpers";

// Read from a checkout (PASEO_SRC), never copied here. Its frame script also replaces window.open.
const BOOTSTRAP = process.env.PASEO_SRC
  ? path.resolve(process.env.PASEO_SRC, "packages/app/src/html-frame/bootstrap.ts")
  : "";

it("asks once, then only after a new press", () => {
  const links = createLinkGate();
  const none = () => false;
  const press = () => true;
  expect(links.allow(none, 0)).toBe(true);
  expect(links.allow(none, 1)).toBe(false);
  links.cancel(1000);
  expect(links.allow(none, 1001)).toBe(false);
  expect(links.allow(press, 2000)).toBe(true);
});

it("stops a page that takes the focus to look pressed, after a second Cancel", () => {
  const links = createLinkGate();
  const faked = () => true;
  expect(links.allow(faked, 0)).toBe(true);
  links.cancel(1000);
  expect(links.allow(faked, 1300)).toBe(true);
  links.cancel(2000);
  for (let now = 2300; now < 7000; now += 300) expect(links.allow(faked, now)).toBe(false);
  // By now the page can no longer take the focus, so this is the user.
  expect(links.allow(faked, 7000)).toBe(true);
});

const OPEN = `<body style="margin:0"><button style="position:absolute;left:0;top:40px;width:100px;height:20px"
onclick="window.open('https://example.com/pressed page')">go</button><a href="https://example.com/blank" target="_blank"
style="position:absolute;left:0;top:80px;width:100px;height:20px">blank</a><script>
var results=["https://example.com/a","HTTP://example.com","javascript:alert(1)","data:text/html,x","mailto:a@example.com","/relative","//example.com",""].map(function(url){return window.open(url)});
results.push(window.open(),window.open(new URL("https://example.com/url"),"_blank"));
parent.postMessage({results:results.filter(function(r){return r!==null}).length},"*");
</script>`;

describe.skipIf(!CHROME)("window.open (needs Chrome or Chromium)", { timeout: 60_000 }, () => {
  let browser: TestBrowser;
  beforeAll(async () => {
    browser = await openBrowser();
  });
  afterAll(() => browser?.close());

  /** The addresses the page asked for, each checked to be a message the app reads. */
  const asked = async () => {
    const got = (await browser.evaluate("got.splice(0)")) as Array<{ phr?: string; data: any }>;
    return got.filter((message) => message.phr).map((message) => {
      expect(readPageMessage(message)).toBeDefined();
      return [message.data.url, message.data.y];
    });
  };

  async function check(document: string) {
    await browser.load(framed(document));
    expect(await asked()).toEqual([
      ["https://example.com/a", 0],
      ["http://example.com/", 0],
      ["https://example.com/url", 0],
    ]);
    await browser.click(10, 50);
    expect(await asked()).toEqual([["https://example.com/pressed%20page", 50]]);
    await browser.click(10, 90);
    expect(await asked()).toEqual([["https://example.com/blank", 100]]);
  }

  it("asks the app about web addresses only, and returns null", async () => {
    await check(PAGE_HEAD + OPEN);
  });

  it.skipIf(!BOOTSTRAP || !existsSync(BOOTSTRAP))("works after Paseo's own frame script", async () => {
    const { htmlFrameBootstrap } = await import(/* @vite-ignore */ BOOTSTRAP);
    // Paseo puts its script in the head, before the page.
    await check(htmlFrameBootstrap("web", "t") + PAGE_HEAD + OPEN);
  });

  it("opens nothing in a preview", async () => {
    const { consoleMessages } = await capturePage({
      executable: CHROME!,
      width: 360,
      appearance: "light",
      html: previewDocument(
        `${PAGE_HEAD}<script>addEventListener("message",function(){console.log("posted")});
        console.log(String(window.open("https://example.com/")));setTimeout(function(){console.log("end")})</script>`,
        { resourceDomains: [], connectDomains: [] },
      ),
    });
    expect(consoleMessages.map(({ text }) => text)).toEqual(["null", "end"]);
  });
});
