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

  it("tells the agent where the page lands, before the closing line", async () => {
    const text = await renderPage("a", renderInput.parse({ title: "T", html: "<p>x</p>" }), toolDeps(dir).deps);
    expect(text.split("\n").at(-2)).toContain('say "below"');
    expect(text.split("\n").at(-1)).toContain("finish your reply");
  });
});
