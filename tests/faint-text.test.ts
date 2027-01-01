import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { capturePage } from "../server/browser";
import { previewDocument, PAGE_HEAD } from "../server/page-script";
import { previewInput, previewPage, previewSummary, renderInput, renderPage } from "../server/tools";
import { DEFAULT_THEMES, themeCss, themeVariables, withTheme } from "../shared/theme";
import { CHROME, PNG, tempDir, toolDeps } from "./helpers";
import { rm } from "node:fs/promises";

const NONE = { resourceDomains: [], connectDomains: [] };
const APPEARANCES = ["light", "dark"] as const;
type Appearance = (typeof APPEARANCES)[number];

async function check(body: string, appearance: Appearance = "light") {
  const html = withTheme(PAGE_HEAD, themeCss(DEFAULT_THEMES[appearance])) + body;
  const result = await capturePage({
    executable: CHROME!,
    html: previewDocument(html, NONE),
    width: 728,
    appearance,
  });
  return result.unreadableText;
}
const flagged = async (body: string, appearance?: Appearance) =>
  (await check(body, appearance))?.elements.map(({ text }) => text) ?? [];

// Cut down from a page an agent showed, with grey text in the surface colour --muted.
const login = (grey: string) => `<style>
body{color:var(--foreground);font:15px var(--font-sans)}
.flow{display:grid;grid-template-columns:1fr 48px 1fr;gap:8px}
.node{border:1px solid var(--border);border-radius:var(--radius);background:var(--card);padding:16px 14px}
.node p{margin:0;color:var(${grey});font-size:13px}
.arrow{color:var(--primary);font-size:25px}.arrow small{font-size:10px;color:var(${grey})}
.returns{border:1px solid var(--border);padding:12px;background:var(--secondary)}.returns span{color:var(${grey})}
</style><main><h2>Login request</h2><section class="flow">
<div class="node"><strong>1 · Browser</strong><p>User submits email and password.</p></div>
<div class="arrow">→<small>POST /login</small></div>
<div class="node"><strong>2 · API</strong><p>Validate input, find the account.</p></div>
</section><div class="returns"><b>Response comes back ←</b> <span>Database returns data.</span></div></main>`;

const pairs = [
  ...["background", "card", "popover", "muted", "secondary"].flatMap((surface) => [
    ["foreground", surface],
    ["muted-foreground", surface],
  ]),
  ...["card", "popover", "secondary", "primary", "accent", "accent-surface", "code"].map((name) =>
    name === "code" ? ["code-foreground", "code-background"] : [`${name}-foreground`, name],
  ),
  ...["card", "muted", "accent-surface"].map((name) => ["link", name]),
  ...["destructive", "warning", "success", "info"].flatMap((name) => [
    [`${name}-foreground`, "background"],
    [`${name}-foreground`, `${name}-surface`],
  ]),
];

const FINE = [
  ...pairs.map(([text, fill]) => `<p style="color:var(--${text});background:var(--${fill})">${text} on ${fill}</p>`),
  // Backgrounds that cannot be worked out from colours.
  `<div style="background:linear-gradient(#000,#333)"><p style="color:#fff">gradient</p></div>`,
  `<div style="background-image:url(data:image/png;base64,${PNG.toString("base64")})"><p style="color:#fff">image behind</p></div>`,
  `<p style="background:linear-gradient(90deg,red,blue);-webkit-background-clip:text;background-clip:text;color:transparent">clipped</p>`,
  ...["img", "canvas", "video"].map(
    (tag) =>
      `<div style="position:relative;height:40px"><${tag} style="position:absolute;width:200px;height:40px"></${tag}><span style="position:relative;color:#fff">over ${tag}</span></div>`,
  ),
  `<div style="position:relative;height:40px"><svg style="position:absolute" width="200" height="40"><rect width="200" height="40"/></svg><span style="position:relative;color:#fff">over svg</span></div>`,
  `<div style="position:relative;height:40px"><i style="position:absolute;width:200px;height:40px;background:#000"></i><span style="position:relative;color:#fff">over sibling</span></div>`,
  `<style>.p{position:relative;isolation:isolate}.p::before{content:"";position:absolute;inset:0;background:#000;z-index:-1}</style><p class="p" style="color:#fff">over pseudo</p>`,
  `<div style="background:#000;height:20px"><div style="color:#000;background:#fff;opacity:1">inner fill</div></div>`,
  // Not there to be read.
  `<div style="color:var(--background)">
<p style="visibility:hidden">hidden</p><p style="display:none">gone</p><p style="opacity:0">clear</p>
<div style="opacity:0"><p>in clear</p></div><p aria-hidden="true">aria</p><button disabled style="color:inherit;background:none">off</button>
<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)">sr only</span>
<span style="position:absolute;width:1px;height:1px;overflow:hidden">sr only too</span>
<div style="height:0;overflow:hidden">collapsed</div><p style="position:absolute;left:-9999px">off screen</p>
<p style="font-size:0">no size</p><p style="color:transparent">see through</p><details><summary style="color:var(--foreground)">more</summary>closed</details>
<p>• | —</p><svg width="100" height="20"><text y="15" fill="currentColor">svg text</text></svg>
</div>`,
].join("");

// Each is judged by what is seen, after fading and see-through colours.
const FADED = `
<p style="color:rgb(0 0 0 / 0.2)">faint alpha</p>
<div style="opacity:.2"><p style="color:#000">faint group</p></div>
<div style="background:#000"><p style="color:rgb(0 0 0 / 0.9)">dark on dark</p></div>
<p style="color:oklch(0.97 0 0)">faint oklch</p>
<p style="color:color-mix(in oklab, var(--foreground) 10%, var(--background))">faint mix</p>
<div style="background:rgb(0 0 0 / 0.5)"><p style="color:#fff">fine on half black</p></div>
<p style="color:rgb(0 0 0 / 0.6)">fine alpha</p>
<div style="opacity:.7"><p>fine group</p></div>
<div style="position:relative;background:#000;height:10px"><p style="position:absolute;top:20px;color:#000">fine outside its parent</p></div>`;

describe.skipIf(!CHROME)("text too faint to read (needs Chrome or Chromium)", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await tempDir();
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it.concurrent.each(APPEARANCES)("flags --muted as text, not --muted-foreground, when %s", async (appearance) => {
    const bad = (await check(login("--muted"), appearance))!;
    expect(bad.elements.map(({ text }) => text).sort()).toEqual([
      "Database returns data.",
      "POST /login",
      "User submits email and password.",
      "Validate input, find the account.",
    ]);
    expect(bad).toMatchObject({ more: 0, surfaceColor: true });
    expect(bad.elements[0]!.ratio).toBeLessThan(1.3);
    expect(await check(login("--muted-foreground"), appearance)).toBeUndefined();
  });

  it.concurrent.each(APPEARANCES)("leaves the theme's pairs and what cannot be judged alone when %s", async (appearance) => {
    expect(await flagged(FINE, appearance)).toEqual([]);
  });

  it.concurrent("composites see-through colours and opacity", async () => {
    const found = (await check(FADED))!;
    const names = ["faint alpha", "faint group", "dark on dark", "faint oklch", "faint mix"];
    expect(found.elements.map(({ text }) => text).sort()).toEqual(names.sort());
    expect(found).toMatchObject({ more: 0, surfaceColor: false, fillColor: false });
    const other = `<p style="color:color(srgb 0.96 0.96 0.96)">faint srgb</p><p style="color:oklab(0.98 0 0)">faint oklab</p>`;
    expect(await flagged(other)).toHaveLength(2);
  });

  it.concurrent("keeps five short entries and counts the rest", async () => {
    const found = (await check(`<p style="color:#fff">${"long ".repeat(40)}</p>`.repeat(12)))!;
    expect(found.elements).toHaveLength(5);
    expect(found.more).toBe(7);
    expect(found.elements[0]).toEqual({
      text: `${"long ".repeat(8)}…`,
      color: "#ffffff",
      background: "#ffffff",
      ratio: 1,
    });
  });

  it.concurrent("is not misled by a page that replaces what it calls", async () => {
    const tamper = `<script>
window.getComputedStyle=()=>{for(;;);};Array.prototype.filter=()=>{throw 1};JSON.stringify=()=>"x";
Element.prototype.getBoundingClientRect=null;HTMLCanvasElement.prototype.getContext=null;
document.getElementsByTagName=null;Promise.prototype.then=null;</script>`;
    expect(await flagged(`<p style="color:#fff">faint</p>${tamper}`)).toEqual(["faint"]);
    // Clobbered element properties must not stop the rest of the page being checked.
    expect(await flagged(`<form><input name="childNodes"><input name="parentElement"></form><p style="color:#fff">faint</p>`)).toEqual(["faint"]);
  });

  it.concurrent("asks 3:1 of small text and 2:1 of large, and says a fill is not a text colour", async () => {
    // 2.5:1 on white.
    const grey = (size: number) => `<p style="color:#a4a4a4;font-size:${size}px">size ${size}</p>`;
    expect(await flagged([11, 17, 18, 30].map(grey).join(""))).toEqual(["size 11", "size 17"]);
    const primary = `<p style="color:var(--primary);background:var(--accent-surface);font-size:11px">primary words</p>`;
    expect(await check(primary, "dark")).toMatchObject({ elements: [{ text: "primary words" }], fillColor: true });
    expect(await check(primary.replace("--primary", "--link"), "dark")).toBeUndefined();
  });

  it("reaches the agent from both tools, before the closing line", { retry: 2 }, async () => {
    const { deps } = toolDeps(dir);
    const html = `<p style="color:var(--muted)">grey words</p>`;
    const result = await previewPage(previewInput.parse({ html }), deps);
    expect(JSON.parse(previewSummary(result)).hardToReadText).toMatchObject({
      fix: expect.stringContaining("--muted-foreground"),
      elements: [{ text: "grey words", background: themeVariables(DEFAULT_THEMES.dark)["--background"] }],
    });
    const lines = (await renderPage("a", renderInput.parse({ title: "T", html }), deps)).split("\n");
    expect(lines.at(-3)).toMatch(/hard to read.*--muted-foreground.*"text":"grey words"/);
    expect(lines.at(-1)).toContain("finish your reply");
    const good = await previewPage(previewInput.parse({ html: "<p>fine</p>" }), deps);
    expect(previewSummary(good)).not.toContain("hardToReadText");
  });
});
