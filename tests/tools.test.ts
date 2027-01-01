import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { plainTools } from "../server/agents";
import { previewInput, previewPage, previewSummary, renderInput, renderPage } from "../server/tools";
import { COLUMN_WIDTH } from "../shared/contract";
import { DEFAULT_THEMES } from "../shared/theme";
import { CHROME, tempDir, toolDeps } from "./helpers";

let dir: string;
beforeAll(async () => {
  dir = await tempDir();
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const preview = (input: object) => previewInput.parse(input);
const render = (input: object) => renderInput.parse({ title: "T", ...input });
const BACKGROUND = "<script>console.log(getComputedStyle(document.documentElement).getPropertyValue('--background'))</script>";

describe("without a browser", () => {
  it("refuses both tools when pages are off", async () => {
    const { deps, shown } = toolDeps(dir, { mode: "off" });
    await expect(previewPage(preview({ html: "<p>" }), deps)).rejects.toThrow("turned HTML pages off");
    await expect(renderPage("a", render({ html: "<p>" }), deps)).rejects.toThrow("turned HTML pages off");
    expect(shown).toEqual([]);
  });

  it("explains a missing or wrong Chrome, and still shows the page", async () => {
    const { deps, shown } = toolDeps(dir, { chromePath: "/no/such/chrome" });
    await expect(previewPage(preview({ html: "<p>" }), deps)).rejects.toThrow(
      /\/no\/such\/chrome.*set its path in the plugin's settings.*html_render still works/,
    );
    expect(await renderPage("agent", render({ html: "<p>hi</p>" }), deps)).toMatch(/^Shown to the user.*finish your reply with a short sentence/s);
    expect(shown[0]).toMatchObject({ agentId: "agent", item: { title: "T", height: 320, heights: [] } });
    expect((await deps.store.load(shown[0]!.item.pageId)).html).toBe("<p>hi</p>");
  });

  it("blocks remote sites when the user does, and says so", async () => {
    const { deps, shown } = toolDeps(dir, { chromePath: "/no/such/chrome", allowRemote: false });
    const text = await renderPage("a", render({ html: '<img src="https://i.example.com/x.png">' }), deps);
    expect(text).toContain("The user blocks remote content");
    expect(await deps.store.load(shown[0]!.item.pageId)).toMatchObject({ resourceDomains: [], connectDomains: [] });
  });

  it("does not show a page with a missing image", async () => {
    const { deps, shown } = toolDeps(dir);
    await expect(renderPage("a", render({ html: '<img src="/no/such.png">' }), deps)).rejects.toThrow(
      "could not be read: /no/such.png",
    );
    expect(shown).toEqual([]);
  });
});

describe.skipIf(!CHROME)("with a browser (needs Chrome or Chromium)", () => {
  it.concurrent("previews at the column width in the viewer's theme, or the default for the other one", async () => {
    const viewer = { appearance: "light" as const, colors: { ...DEFAULT_THEMES.light.colors, surface0: "#010203" } };
    const { deps } = toolDeps(dir, {}, viewer);
    const mine = await previewPage(preview({ html: BACKGROUND }), deps);
    expect(mine).toMatchObject({ width: COLUMN_WIDTH, appearance: "light" });
    expect(mine.consoleMessages[0]!.text).toBe("#010203");
    const other = await previewPage(preview({ html: BACKGROUND, appearance: "dark" }), deps);
    expect(other.consoleMessages[0]!.text).toBe("#181b1a");
    expect(JSON.parse(previewSummary(other))).toMatchObject({ width: COLUMN_WIDTH, appearance: "dark" });
  });

  it.concurrent("previews without remote sites when the user blocks them", async () => {
    const { deps } = toolDeps(dir, { allowRemote: false });
    const result = await previewPage(preview({ html: '<img src="https://i.example.com/x.png">' }), deps);
    expect(result.notes[0]).toContain("blocks remote content");
    expect(result.consoleMessages[0]!.text).toContain("Content Security Policy");
  });

  it("reports errors from html_render and records measured heights", { retry: 2 }, async () => {
    const { deps, shown } = toolDeps(dir);
    const text = await renderPage(
      "a",
      render({ html: '<div style="height:3000px"></div><script>nope()</script>' }),
      deps,
    );
    expect(text).toMatch(/reported errors while loading.*nope is not defined/s);
    expect(shown.at(-1)!.item.height).toBe(2000);
    expect(shown.at(-1)!.item.heights).toHaveLength(9);
    expect(shown.at(-1)!.item.heights.every(([, height]) => height >= 3000)).toBe(true);
  });

  it("gives providers without MCP the screenshot as a file and keeps five", { timeout: 120_000 }, async () => {
    const previews = path.join(dir, "previews");
    const [tool] = plainTools(previews, toolDeps(dir).deps);
    const context = { agent: { id: "../agent 1" }, signal: new AbortController().signal } as never;
    let text = "";
    for (let i = 0; i < 6; i += 1) {
      text = ((await tool!.execute(preview({ html: "<p>x</p>" }) as never, context)) as { text: string }).text;
    }
    const folder = path.join(previews, (await readdir(previews))[0]!);
    const files = await readdir(folder);
    // Five previews, each a desktop and a phone screenshot.
    expect(files).toHaveLength(10);
    expect(files.filter((name) => name.endsWith("-phone.png"))).toHaveLength(5);
    const [desktop, phone] = files.sort().slice(-2).sort((a, b) => a.length - b.length);
    expect(text).toContain(`${path.join(folder, desktop!)} (desktop) and ${path.join(folder, phone!)} (phone)`);
  });
});

describe("a page that cannot be checked", () => {
  it.skipIf(!CHROME)("is shown, and the agent is told why and to preview it", { timeout: 90_000 }, async () => {
    const { deps, shown } = toolDeps(dir);
    const text = await renderPage("a", render({ html: "<script>for(;;);</script>" }), deps);
    expect(text).toMatch(/could not be measured or checked.*did not finish within 25 seconds.*endless loop.*Run html_preview.*finish your reply with a short sentence/s);
    expect(shown[0]!.item.heights).toEqual([]);
  });

  it("says so when there is no browser", async () => {
    const { deps } = toolDeps(dir, { chromePath: "/no/such/chrome" });
    const text = await renderPage("a", render({ html: "<p>" }), deps);
    expect(text).toMatch(/could not be measured or checked.*not an executable file.*tell the user the page was not checked.*finish your reply with a short sentence/s);
  });
});
