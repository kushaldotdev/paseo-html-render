import { rm } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_PHONE_CAPTURE_HEIGHT } from "../server/browser";
import { previewInput, previewPage, previewSummary, RENDER_DESCRIPTION, renderInput, renderPage } from "../server/tools";
import { CHROME, pngSize, tempDir, toolDeps } from "./helpers";

describe("what agents are told", () => {
  it("asks for a phone-first page, and says it is shown below", () => {
    expect(RENDER_DESCRIPTION).toContain("Design for the phone first");
    expect(RENDER_DESCRIPTION).toContain('If you mention it, say "below"');
  });
});

describe.skipIf(!CHROME)("the phone check (needs Chrome or Chromium)", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await tempDir();
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const summary = async (html: string, width?: number) => {
    const result = await previewPage(previewInput.parse({ html, width }), toolDeps(dir).deps);
    return { result, json: JSON.parse(previewSummary(result)) };
  };
  const problems = async (html: string) => (await summary(html)).json.phone.problems as string[] | undefined;

  it.concurrent("returns a second, capped screenshot and no notes for a page that fits", async () => {
    const { result, json } = await summary(`<div style="height:1700px">fine</div>`);
    expect(pngSize(result.png)[0]).toBe(804);
    expect(pngSize(result.phone!.png!)).toEqual([360, MAX_PHONE_CAPTURE_HEIGHT]);
    expect(json.phone).toEqual({ width: 360, contentHeight: 1716, screenshotStopsAt: MAX_PHONE_CAPTURE_HEIGHT });
  });

  it.concurrent("checks only the width that is asked for", async () => {
    const { result, json } = await summary(`<div style="width:900px">wide</div>`, 804);
    expect(result.phone).toBeUndefined();
    expect(json.phone).toBeUndefined();
  });

  it.concurrent("names a box that scrolls sideways and the widths where it does", async () => {
    const found = await problems(
      `<div style="overflow-x:auto"><table style="width:335px"><tr><th>Setting</th><th>Effect</th></tr></table></div><pre style="overflow-x:auto">${"x".repeat(200)}</pre>`,
    );
    expect(found).toEqual(['At 320 px: needs sideways scrolling (320 of 335 px show): "Setting Effect"']);
  });

  it.concurrent("names what makes the page wider than the screen", async () => {
    expect(await problems(`<p>ok</p><div style="width:500px">too wide</div>`)).toEqual([
      'At 360 and 320 px: the page is 180 px wider than the screen, starting at "too wide"',
    ]);
  });

  it.concurrent("names text that is cut off, but not what an ellipsis or a decoration cuts", async () => {
    const row = "display:flex;white-space:nowrap";
    const found = await problems(`
<div style="overflow:hidden"><div style="${row}"><span style="min-width:280px">first</span><span>second column of text</span></div></div>
<div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${"long ".repeat(30)}</div>
<div style="overflow:hidden;position:relative;height:40px"><i style="position:absolute;left:300px;width:200px;height:40px"></i>short</div>
<div style="overflow:hidden"><div aria-hidden="true" style="width:900px">decoration</div></div>`);
    expect(found).toEqual(['At 360 and 320 px: text is cut off at the right: "second column of text"']);
  });

  it.concurrent("names a column squeezed to a few letters, and leaves a short one alone", async () => {
    const cell = "one two six ten red blue four five nine zero";
    const table = (width: number) =>
      `<table><tr><td style="width:${width}px;min-width:${width}px;max-width:${width}px">${cell}</td><td style="width:100%">x</td></tr></table>`;
    expect(await problems(table(40))).toEqual([
      `At 360 and 320 px: a table column is squeezed to a few letters a line: "${cell.slice(0, 40)}…"`,
    ]);
    expect(await problems(table(200))).toBeUndefined();
  });

  it.concurrent("says when the chat on a phone cuts the page, and shows errors only a phone gets", async () => {
    const found = await problems(
      `<div style="height:2500px"></div><script>if(innerWidth<400)console.error("narrow "+(innerWidth>340?"phone":""))</script>`,
    );
    expect(found![0]).toMatch(/^2516 px tall on a phone.*first 2000 px.*"open full screen"/);
    expect(found![1]).toBe("Errors only at 360 px: narrow phone");
  });

  const sentence = "Persistent storage (<code>localStorage</code> is cleared each time the page reloads)";

  it.concurrent("names a sentence that flex or grid splits into columns", async () => {
    for (const display of ["flex", "grid;grid-template-columns:repeat(3,auto)"]) {
      expect(await problems(`<ul><li style="display:${display};gap:8px">${sentence}</li></ul>`)).toEqual([
        'At 360 and 320 px: flex or grid splits a sentence into columns (put it in one span): "Persistent storage ( localStorage is cle…"',
      ]);
    }
  });

  it.concurrent("leaves a sentence in one span, and labels beside icons and badges, alone", async () => {
    const long = "a label long enough to wrap onto a second and a third line of a phone, without any doubt at all";
    const row = (inner: string, style = "display:flex;gap:8px") => `<div style="${style}">${inner}</div>`;
    const html = [
      row(`<span>${sentence}</span>`),
      row(sentence, "display:block"),
      row(sentence, "display:flex;flex-direction:column"),
      row(`<span>✓</span>${long}`),
      row(`<b>New</b> ${long}`),
      row(`${long} <small>3</small>`),
      `<button style="display:flex;gap:8px"><i>★</i> Save</button>`,
      // Split, but short enough to stay on one line.
      row("Use <code>vh</code> units"),
    ].join("");
    expect(await problems(html)).toBeUndefined();
  });

  const text = "Some words that say what this part of the page is about, at a length a page has. ".repeat(3);
  const sections = `<h2>One</h2><p>${text}</p><h2>Two</h2><p>${text}</p>`;
  const cap = async (html: string, width?: number) => (await summary(html, width)).json.wideChat as string | undefined;

  it.concurrent.each([
    ["a wrapper", `<div id="deck" style="max-width:804px;margin:0 auto">${sections}</div>`, "div#deck stops at 804 px"],
    ["a wrapper of a fixed width", `<main style="width:780px">${sections}</main>`, "main stops at 780 px"],
    ["the body", `<style>body{max-width:900px;margin:auto}</style>${sections}`, "body stops at 900 px"],
    ["a wrapper's wrapper", `<div class="page" style="max-width:1000px"><div>${sections}</div></div>`, "div.page stops at 1000 px"],
    ["each section", `<section style="max-width:804px">${sections}</section><section style="max-width:804px">${sections}</section>`, "section stops at 804 px"],
  ])("says when %s keeps the page from filling a wide chat", async (_, html, start) => {
    expect(await cap(html)).toMatch(new RegExp(`^${start}, but the user's chat can be wider`));
  });

  it.concurrent.each([
    ["a page that fills it", sections],
    ["a readable paragraph", `<h2>One</h2><p style="max-width:700px">${text}</p><p>${text}</p>`],
    ["a lone chart", `<div style="max-width:800px;margin:auto"><svg width="100%" height="300"><text y="20">${text}</text></svg></div>`],
    ["a chart with its title", `<div style="max-width:800px;margin:auto"><h3>Sales</h3><svg width="100%" height="300"></svg><p>Per month.</p></div>`],
    ["a mockup", `<div style="max-width:800px;margin:auto;border:1px solid var(--border)">${sections}</div>`],
    ["a narrow widget", `<main style="max-width:420px;margin:auto">${sections}</main>`],
    ["a fixed-width drawing in a page that fills", `<h2>One</h2><p>${text}</p><div style="width:800px;height:200px"></div>`],
  ])("leaves %s alone", async (_, html) => {
    expect(await cap(html)).toBeUndefined();
  });

  it.concurrent("does not look for a cap at a width that was asked for", async () => {
    expect(await cap(`<main style="width:780px">${sections}</main>`, 804)).toBeUndefined();
  });

  it("tells the agent to fill the chat", () => {
    expect(RENDER_DESCRIPTION).toContain("no max-width on body or the outer element");
  });

  it("tells the agent where the page lands, before the closing line", async () => {
    const text = await renderPage("a", renderInput.parse({ title: "T", html: "<p>x</p>" }), toolDeps(dir).deps);
    expect(text.split("\n").at(-2)).toContain('say "below"');
    expect(text.split("\n").at(-1)).toContain("finish your reply");
  });
});
