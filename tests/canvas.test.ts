import { rm } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FRAME_FIXES } from "../server/frame-fixes";
import { PAGE_HEAD } from "../server/page-script";
import { previewInput, previewPage } from "../server/tools";
import { DEFAULT_THEMES, themeCss, withTheme } from "../shared/theme";
import { framed, openBrowser, type TestBrowser } from "./cdp";
import { CHROME, tempDir, toolDeps } from "./helpers";

// The chat around the frame. Paseo's frame has "color-scheme: normal", as a plain iframe does.
const CHAT = { dark: "#1f1f1e", light: "#ffffff" };
const CLEAR = "html,body{background:transparent}";

describe.skipIf(!CHROME)("what shows behind a page (needs Chrome or Chromium)", () => {
  let browser: TestBrowser;
  let dir: string;
  beforeAll(async () => {
    [browser, dir] = await Promise.all([openBrowser(), tempDir()]);
  });
  afterAll(async () => {
    await browser.close();
    await rm(dir, { recursive: true, force: true });
  });

  /** The colour of one pixel of a PNG, as "r,g,b". */
  const pixel = (png: string, x: number, y: number) =>
    browser.evaluate(`new Promise(function(done){var image=new Image;image.onload=function(){
var c=document.createElement("canvas");c.width=image.width;c.height=image.height;var x=c.getContext("2d");x.drawImage(image,0,0);
done(Array.from(x.getImageData(${x},${y},1,1).data).slice(0,3).join())};image.src="data:image/png;base64,${png}"})`) as Promise<string>;

  async function seen() {
    const { data } = await browser.send("Page.captureScreenshot", { format: "png" });
    return pixel(data as string, 300, 250);
  }

  async function show(css: string, appearance: "light" | "dark" = "dark", head = "") {
    const page = `${withTheme(PAGE_HEAD + FRAME_FIXES, themeCss(DEFAULT_THEMES[appearance]))}${head}<style>${css}</style><p>x</p>`;
    await browser.load(
      framed(page).replace('<body style="margin:0">', `<body style="margin:0;background:${CHAT[appearance]}">`),
    );
    await browser.settle();
    return seen();
  }

  it("is the chat, not a dark box, when a page makes html and body see-through", async () => {
    expect(await show(CLEAR)).toBe("31,31,30");
    expect(await show(CLEAR, "light")).toBe("255,255,255");
    // A page's own colour scheme, however it is said.
    expect(await show(`:root{color-scheme:light dark!important}${CLEAR}`)).toBe("31,31,30");
    expect(await show(CLEAR, "dark", '<meta name="color-scheme" content="dark">')).toBe("31,31,30");
    expect(await show("html{background:rgb(255 0 0 / .5)}")).toBe("143,15,15");
  });

  it("stays so when the theme changes", async () => {
    await show(CLEAR, "light");
    await browser.evaluate(
      `document.body.style.background="${CHAT.dark}";post({phr:"theme",css:${JSON.stringify(themeCss(DEFAULT_THEMES.dark))}})`,
    );
    await browser.settle();
    expect(await seen()).toBe("31,31,30");
  });

  it("keeps a page's own background, and gives its controls the theme's scheme", async () => {
    expect(await show("body{background:#123456;margin:20px}")).toBe("18,52,86");
    // A body background covers the whole frame, as it would a window.
    expect(await show("body{background:#123456;height:10px}")).toBe("18,52,86");
    expect(await show("html{background:#123456}")).toBe("18,52,86");
    // A page with none of its own shows the chat.
    expect(await show("")).toBe("31,31,30");
    // The script lands in the head, so it waits for the body.
    const log = `<script>addEventListener("DOMContentLoaded",function(){console.log(getComputedStyle(document.body).colorScheme)})</script>`;
    await show("", "dark", log);
    await browser.settle();
    expect(browser.logs).toContain("dark");
  });

  it("is the chat's colour in the preview too", async () => {
    for (const appearance of ["dark", "light"] as const) {
      const viewer = { appearance, colors: { ...DEFAULT_THEMES[appearance].colors, surface0: "#1f1f1e" } };
      const { deps } = toolDeps(dir, {}, viewer);
      const html = `<style>${CLEAR}</style><div style="height:200px"></div>`;
      const { png, phone } = await previewPage(previewInput.parse({ html }), deps);
      expect(await pixel(png.toString("base64"), 100, 100)).toBe("31,31,30");
      expect(await pixel(phone!.png!.toString("base64"), 100, 100)).toBe("31,31,30");
    }
  });
});
