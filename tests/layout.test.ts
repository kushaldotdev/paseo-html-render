import { describe, expect, it } from "vitest";
import { capturePage } from "../server/browser";
import { PAGE_HEAD, previewDocument } from "../server/page-script";
import { previewSummary } from "../server/tools";
import { DEFAULT_THEMES, themeCss, withTheme } from "../shared/theme";
import { CHROME } from "./helpers";

const APPEARANCES = ["light", "dark"] as const;

const capture = (body: string, appearance: "light" | "dark" = "light", width = 728) =>
  capturePage({
    executable: CHROME!,
    html: previewDocument(withTheme(PAGE_HEAD, themeCss(DEFAULT_THEMES[appearance])) + body, {
      resourceDomains: [],
      connectDomains: [],
    }),
    width,
    appearance,
  });

// The shape of a page an agent made: its own colours, and padding around a centred wrapper.
const BOXED = `<style>:root{--bg:#ffffff}@media (prefers-color-scheme:dark){:root{--bg:#14161a}}
body{margin:0;padding:28px 20px 36px;background:var(--bg)}.wrap{max-width:880px;margin:0 auto}</style>
<div class="wrap"><h1>Title</h1><p>text</p></div>`;

const NOTED: Array<[string, string, { background: boolean; padding: boolean }]> = [
  ["body background", "<style>body{background:#123456}</style><p>x</p><p>y</p>", { background: true, padding: false }],
  ["html background", "<style>html{background:#123456}</style><p>x</p>", { background: true, padding: false }],
  ["body padding", "<style>body{padding:0 16px}</style><p>x</p>", { background: false, padding: true }],
  ["a wrapping card", `<div style="background:var(--card);padding:20px"><p>x</p><p>y</p></div>`, { background: true, padding: true }],
  ["a card in a plain wrapper", `<main>\n<div style="padding:20px"><p>x</p></div></main><script></script>`, { background: false, padding: true }],
  ["a gradient", `<div style="background:linear-gradient(#123,#456)"><p>x</p></div>`, { background: true, padding: false }],
];

const FINE: Array<[string, string]> = [
  ["plain content", "<h2>x</h2><p>y</p>"],
  ["the chat's background", "<style>body{background:var(--background);padding:12px 8px}</style><p>x</p>"],
  ["cards beside other content", `<h2>t</h2><div style="background:var(--card);padding:20px">a</div>`],
  ["two cards", `<div style="background:var(--card);padding:20px">a</div><div style="background:var(--card);padding:20px">b</div>`],
  ["cards in a plain grid", `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><div style="background:var(--card);padding:20px">a</div><div style="background:var(--card);padding:20px">b</div></div>`],
  ["a narrow mockup", `<div style="width:360px;margin:auto;background:#000;color:#fff;padding:20px">phone</div>`],
  ["a sole table", `<table style="width:100%;background:var(--card)"><tr><td style="padding:16px">a</td></tr></table>`],
  ["a sole code block", `<pre style="background:var(--code-background);padding:16px">code</pre>`],
  ["a wrapper beside loose text", `hello<div style="background:var(--card);padding:20px">a</div>`],
];

describe.skipIf(!CHROME)("a page that draws its own box (needs Chrome or Chromium)", () => {
  it.concurrent.each(APPEARANCES)("is noted when %s", async (appearance) => {
    for (const [name, body, expected] of NOTED) {
      expect((await capture(body, appearance)).ownBox, name).toEqual(expected);
    }
    const result = await capture(BOXED, appearance);
    expect(result.ownBox).toEqual({ background: appearance === "dark", padding: true });
    const summary = { ...result, width: 728, appearance, missingImages: [], notes: [] };
    expect(JSON.parse(previewSummary(summary)).layout).toMatch(/own outer box.*side padding.*unless the user asked/);
  }, 60_000);

  it.concurrent.each(APPEARANCES)("is not imagined when %s", async (appearance) => {
    for (const [name, body] of FINE) expect((await capture(body, appearance)).ownBox, name).toBeUndefined();
  }, 60_000);

  it.concurrent.each([320, 360, 804])("has no side margins and nothing sideways at %i px", async (width) => {
    const { consoleMessages } = await capture(
      `<button style="display:block;width:100%">edge</button><table style="width:100%"><tr><td>a</td><td>b</td></tr></table><div style="border:1px solid">box</div>
<script>const r=document.querySelector("button").getBoundingClientRect();
console.log(r.left,innerWidth-r.right,document.documentElement.scrollWidth-innerWidth)</script>`,
      "dark",
      width,
    );
    expect(consoleMessages.map(({ text }) => text)).toEqual(["0 0 0"]);
  });
});
