import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { atZoom, zoomBy } from "../client/frame-logic";
import { PAGE_HEAD } from "../server/page-script";
import { framed, openBrowser, type TestBrowser } from "./cdp";
import { CHROME, PNG } from "./helpers";

it("steps by 25% between 50% and 200%", () => {
  const levels = [1];
  while (zoomBy(levels.at(-1)!, 1) !== levels.at(-1)) levels.push(zoomBy(levels.at(-1)!, 1));
  expect(levels).toEqual([1, 1.25, 1.5, 1.75, 2]);
  while (zoomBy(levels[0]!, -1) !== levels[0]) levels.unshift(zoomBy(levels[0]!, -1));
  expect(levels.slice(0, 3)).toEqual([0.5, 0.75, 1]);
});

it("turns a spot in the page into the app's coordinates", () => {
  expect(atZoom({ top: 10, bottom: 20, left: 30, text: "t" }, 1.5)).toEqual({ top: 15, bottom: 30, left: 45, text: "t" });
});

const image = `data:image/png;base64,${PNG.toString("base64")}`;
const PAGE = `${PAGE_HEAD}<body style="margin:0">
<img src="${image}" style="position:absolute;left:10px;top:10px;width:40px;height:40px">
<a href="https://example.com/a" style="position:absolute;left:10px;top:60px;width:40px;height:20px;display:block">link</a>
<div style="position:absolute;left:10px;top:100px;width:180px"><span id="word">selected</span></div>
<script>var loads=Math.random();
function say(){parent.postMessage({width:innerWidth,loads:loads},"*")}
addEventListener("resize",say);say()</script>`;

describe.skipIf(!CHROME)("a zoomed page (needs Chrome or Chromium)", { timeout: 60_000 }, () => {
  let browser: TestBrowser;
  beforeAll(async () => {
    browser = await openBrowser();
  });
  afterAll(() => browser?.close());

  const last = async (phr: string) =>
    browser.evaluate(`got.filter(m=>m.phr===${JSON.stringify(phr)}).at(-1)`);

  it("reflows without loading again, places the selection anew, and still takes presses", async () => {
    await browser.load(framed(PAGE));
    const before = await browser.evaluate("got.find(m=>m.width)");
    expect(before.width).toBe(400);
    // Selects the word with real presses, which the host cannot do from outside the frame.
    await browser.click(30, 108);
    await browser.click(30, 108);
    await browser.evaluate("got.length=0");
    // Twice the size, laid out in half the width: what PageFrame does.
    await browser.evaluate(`scaled.style.width="50%";scaled.style.height="50%";scaled.style.transform="scale(2)"`);
    await browser.settle();
    const after = await browser.evaluate("got.find(m=>m.width)");
    expect(after).toEqual({ width: 200, loads: before.loads });

    await browser.click(60, 60);
    expect((await last("image"))?.data).toMatchObject({ src: image, y: 30 });
    await browser.click(60, 140);
    const link = (await last("link")).data;
    expect(link.url).toBe("https://example.com/a");
    // The link's bottom, 80 px down the page, is 160 px down the app.
    expect(link.y * 2).toBe(160);
  });

  it("reports the selection again when the page reflows", async () => {
    await browser.load(
      framed(`${PAGE}<script>setTimeout(function(){getSelection().selectAllChildren(word)},50)</script>`),
    );
    const first = (await last("selection")).data;
    expect(first.text).toBe("selected");
    await browser.evaluate("got.length=0");
    await browser.evaluate(`scaled.style.width="50%";scaled.style.height="50%";scaled.style.transform="scale(2)"`);
    await browser.settle();
    const again = (await last("selection"))?.data;
    expect(again?.text).toBe("selected");
    expect(atZoom(again, 2).top).toBe(first.top * 2);
  });
});
