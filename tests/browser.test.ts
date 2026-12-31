import { describe, expect, it } from "vitest";
import { capturePage, consoleText, findBrowser, MEASURE_WIDTHS, measurePage } from "../server/browser";
import { previewDocument } from "../server/page-script";
import { CHROME, pngSize } from "./helpers";

const NONE = { resourceDomains: [], connectDomains: [] };
const capture = (html: string, width = 360, appearance: "light" | "dark" = "light") =>
  capturePage({ executable: CHROME!, html: previewDocument(html, NONE), width, appearance });
const texts = (messages: Array<{ level: string; text: string }>) =>
  messages.map(({ level, text }) => `${level} ${text}`);

it("fills console placeholders", () => {
  const arg = (value: unknown) => ({ value });
  expect(consoleText([arg("%c%s is %d%% %o"), arg("color:red"), arg("x"), arg(5)])).toBe("x is 5% %o");
  expect(consoleText([arg(1), { type: "object", description: "Object" }, { type: "undefined" }])).toBe(
    "1 Object undefined",
  );
});

describe.skipIf(!CHROME)("in Chrome (needs Chrome or Chromium)", () => {
  it.concurrent("captures the console and uncaught errors", async () => {
    const { consoleMessages } = await capture(
      `<script>console.log("a %s","b");console.warn("w");console.error("e");</script><script>throw new Error("boom")</script>`,
    );
    expect(texts(consoleMessages)).toEqual(["log a b", "warning w", "error e", expect.stringContaining("error Error: boom")]);
  });

  it.concurrent("limits how much console output it keeps", async () => {
    const { consoleMessages } = await capture(`<script>for(let i=0;i<30;i++)console.log("x".repeat(900))</script>`);
    expect(consoleMessages).toHaveLength(21);
    expect(consoleMessages[0]!.text).toHaveLength(501);
    expect(consoleMessages[20]!.text).toBe("10 more console messages were omitted.");
  });

  it.concurrent("blocks a site the page was not allowed and says so", async () => {
    const { consoleMessages } = await capture('<img src="https://blocked.example.com/x.png">');
    expect(consoleMessages).toEqual([
      { level: "error", text: expect.stringMatching(/blocked\.example\.com.*Content Security Policy/s) },
    ]);
  });

  it.concurrent("gives storage that works in memory and refuses popups", async () => {
    const { consoleMessages } = await capture(
      `<script>localStorage.setItem("a",1);localStorage.b="2";sessionStorage.setItem("c","3");
      console.log(localStorage.getItem("a"),localStorage.b,localStorage.length,sessionStorage.c,String(window.open("https://e.com")))</script>`,
    );
    expect(texts(consoleMessages)).toEqual(["log 1 2 2 3 null"]);
  });

  it.concurrent.each([
    'location.href="https://example.com/"',
    'location.href="http://paseo-page.localhost/other.html"',
    'location.href="data:text/html,gone"',
  ])("keeps a page in place after %s", async (go) => {
    const { contentHeight, png } = await capture(
      `<div style="height:600px">here</div><script>onload=()=>{${go}}</script>`,
    );
    expect(contentHeight).toBe(616);
    expect(pngSize(png)).toEqual([360, 616]);
  });

  it.concurrent.each([360, 804])("measures and captures at %i px", async (width) => {
    const result = await capture('<div style="height:1234px"></div>', width);
    // The 1234 px block and the default 8 px body margins.
    expect(result.contentHeight).toBe(1250);
    expect(pngSize(result.png)).toEqual([width, result.capturedHeight]);
  });

  it.concurrent("stops a very tall screenshot at 4000 px", async () => {
    const result = await capture('<div style="height:5000px"></div>');
    expect(result.contentHeight).toBeGreaterThanOrEqual(5000);
    expect(pngSize(result.png)).toEqual([360, 4000]);
  });

  it.concurrent.each(["light", "dark"] as const)("emulates a %s colour scheme", async (appearance) => {
    const { consoleMessages } = await capture(
      `<script>console.log(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light")</script>`,
      360,
      appearance,
    );
    expect(consoleMessages[0]!.text).toBe(appearance);
  });

  it("measures each sample width and collects load errors", { retry: 3 }, async () => {
    const { heights, errors } = await measurePage({
      executable: CHROME!,
      html: previewDocument(
        `<script>document.write('<div style="height:'+innerWidth+'px"></div>');console.error("bad")</script>`,
        NONE,
      ),
      appearance: "dark",
    });
    expect(heights.map(([width]) => width)).toEqual(MEASURE_WIDTHS);
    for (const [width, height] of heights) expect(Math.abs(height - width)).toBeLessThanOrEqual(16);
    expect(errors).toEqual(["bad"]);
  });

  it.concurrent("can be cancelled, before or while it starts", async () => {
    for (const delay of [0, 5, 300]) {
      const controller = new AbortController();
      const result = capturePage({
        executable: CHROME!,
        html: "<script>for(;;);</script>",
        width: 360,
        appearance: "light",
        signal: controller.signal,
      });
      if (delay === 0) controller.abort();
      else setTimeout(() => controller.abort(), delay);
      await expect(result).rejects.toThrow("cancelled");
    }
  });
});

describe("findBrowser", () => {
  it("refuses a configured path that is missing, a folder or not executable", async () => {
    for (const wrong of ["/no/such/chrome", process.cwd(), `${process.cwd()}/package.json`]) {
      await expect(findBrowser(wrong)).rejects.toThrow("not an executable file");
    }
  });

  it("says when the machine has none", async () => {
    const { PATH, CHROME_PATH, PLAYWRIGHT_BROWSERS_PATH } = process.env;
    Object.assign(process.env, { PATH: "/nowhere", CHROME_PATH: "", PLAYWRIGHT_BROWSERS_PATH: "/nowhere" });
    try {
      if (process.platform === "linux") await expect(findBrowser("")).rejects.toThrow("No Chrome or Chromium");
    } finally {
      Object.assign(process.env, { PATH, CHROME_PATH: CHROME_PATH ?? "", PLAYWRIGHT_BROWSERS_PATH: PLAYWRIGHT_BROWSERS_PATH ?? "" });
    }
  });

  it.skipIf(!CHROME)("reports a program that is not a browser", async () => {
    const run = capturePage({ executable: "/bin/true", html: "", width: 360, appearance: "light" });
    if (process.platform === "linux") await expect(run).rejects.toThrow("The browser exited");
  });
});
