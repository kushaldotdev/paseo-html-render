import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { atScale, desktopScale, offersDesktopView, zoomBy } from "../client/frame-logic";
import { readPageMessage } from "../client/messages";
import { PAGE_HEAD } from "../server/page-script";
import { imageDocument } from "../shared/image-document";
import { framed, openBrowser, type TestBrowser } from "./cdp";
import { CHROME, PNG } from "./helpers";

it("steps by 25% between 50% and 200%, and never the wrong way after a pinch", () => {
  const levels = [1];
  while (zoomBy(levels.at(-1)!, 1) !== levels.at(-1)) levels.push(zoomBy(levels.at(-1)!, 1));
  expect(levels).toEqual([1, 1.25, 1.5, 1.75, 2]);
  while (zoomBy(levels[0]!, -1) !== levels[0]) levels.unshift(zoomBy(levels[0]!, -1));
  expect(levels.slice(0, 3)).toEqual([0.5, 0.75, 1]);
  expect(zoomBy(3.3, 1)).toBe(3.3);
  expect(zoomBy(3.3, -1)).toBe(2);
});

it("offers desktop view on phones, and steps further in it", () => {
  expect(offersDesktopView(390, true)).toBe(true);
  expect(offersDesktopView(844, true)).toBe(true);
  expect(offersDesktopView(1280, false)).toBe(false);
  expect(offersDesktopView(1280, true)).toBe(false);
  const levels = [1];
  while (zoomBy(levels.at(-1)!, 1, true) !== levels.at(-1)) levels.push(zoomBy(levels.at(-1)!, 1, true));
  expect(levels).toEqual([1, 1.5, 2, 2.5, 3, 3.5, 4]);
  expect(zoomBy(1, -1, true)).toBe(1);
});

it("clamps a level a page reports, and drops what is not one", () => {
  const read = (level: unknown) => readPageMessage({ phr: "zoom", data: { level } });
  expect(read(99)).toEqual({ phr: "zoom", data: { level: 4 } });
  expect(read(-1)).toEqual({ phr: "zoom", data: { level: 0.5 } });
  for (const level of ["2", Number.NaN, Number.POSITIVE_INFINITY, undefined]) expect(read(level)).toBeUndefined();
});

const image = `data:image/png;base64,${PNG.toString("base64")}`;
// Tells the host how it looks when asked. Two columns where there is room, one where there is not.
const PROBE = `<script>
var resizes=0,wheels=[];addEventListener("resize",function(){resizes++});
addEventListener("load",function(){addEventListener("wheel",function(e){wheels.push(e.defaultPrevented)},{passive:true})});
addEventListener("message",function(event){
  if(event.data.run)eval(event.data.run);
  if(!event.data.probe)return;
  var body=document.body,root=document.documentElement,span=document.getElementById("word"),m=/scale\\(([\\d.]+)\\)/.exec(root.style.transform);
  var r=span&&span.getBoundingClientRect(),edge=document.getElementById("edge");
  parent.postMessage({probe:{level:m?Number(m[1]):1,layout:body.offsetWidth,width:innerWidth,x:scrollX,y:scrollY,
    all:document.documentElement.scrollWidth,resizes:resizes,wheels:wheels,
    style:root.getAttribute("style"),floating:document.getElementById("own").getBoundingClientRect().top,columns:getComputedStyle(grid).gridTemplateColumns.split(" ").length,
    edge:edge.getBoundingClientRect().right,word:r&&{top:r.top,left:r.left,bottom:r.bottom}}},"*");
});
</script>`;
const PAGE = `<!doctype html>${PAGE_HEAD}<style>#grid{display:grid;grid-template-columns:1fr 1fr}
@media(max-width:300px){#grid{grid-template-columns:1fr}}</style>
<div id="grid"><div><span id="word">selected</span></div><div id="edge" style="text-align:right">right edge</div></div>
<a href="https://example.com/a" style="position:absolute;left:10px;top:40px;width:40px;height:20px;display:block">link</a>
<div id="own" style="position:absolute;left:0;top:80px;width:100px;height:40px">own wheel</div>
<div id="map" style="position:absolute;left:0;top:130px;width:100px;height:60px;touch-action:none">map</div>
<div style="height:1500px"></div>${PROBE}`;

describe.skipIf(!CHROME)("zooming (needs Chrome or Chromium)", { timeout: 60_000 }, () => {
  let browser: TestBrowser;
  beforeAll(async () => {
    browser = await openBrowser();
    await browser.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
  });
  afterAll(() => browser?.close());

  async function open(width: number, document = PAGE) {
    await browser.send("Emulation.setDeviceMetricsOverride", { width, height: 700, deviceScaleFactor: 1, mobile: false });
    await browser.load(framed(document, { width, height: 600 }));
  }
  const post = async (value: object) => {
    await browser.evaluate(`post(${JSON.stringify(value)})`);
    await browser.settle();
  };
  const zoom = (level: unknown) => post({ phr: "zoom", level });
  const probe = async () => {
    await post({ probe: true });
    return (await browser.evaluate("got.filter(m=>m.probe).at(-1).probe")) as any;
  };
  const messages = async (phr: string) =>
    (await browser.evaluate(`got.filter(m=>m.phr===${JSON.stringify(phr)})`)) as any[];
  /** The point of the page, at 100%, that is under (x, y) of the view. */
  const under = (at: any, x: number, y: number) => [
    (at.x + x) / at.level,
    (at.y + y) / at.level,
  ];
  const near = (got: number[], wanted: number[]) =>
    got.forEach((value, i) => expect(Math.abs(value - wanted[i]!), `${got} near ${wanted}`).toBeLessThan(3));

  async function wheel(x: number, y: number, deltaY: number, modifiers = 2) {
    await browser.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY, modifiers });
    await browser.settle();
  }
  /** Two fingers about (x, y), moving from `from` apart to `to` apart. */
  async function pinch(x: number, y: number, from: number, to: number) {
    const points = (apart: number) => [
      { x: x - apart / 2, y, id: 1 },
      { x: x + apart / 2, y, id: 2 },
    ];
    await browser.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(from) });
    for (let step = 1; step <= 5; step += 1) {
      await browser.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: points(from + ((to - from) * step) / 5),
      });
    }
    await browser.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await browser.settle();
  }

  it.each([390, 1280])("magnifies without laying out again, and pans to the edge, at %i px", async (width) => {
    await open(width);
    const before = await probe();
    await zoom(2);
    const after = await probe();
    // What is placed against the page does not jump.
    expect((after.floating + after.y) / 2).toBeCloseTo(before.floating, 0);
    expect(after).toMatchObject({ level: 2, layout: before.layout, width, columns: before.columns, resizes: 0 });
    expect(after.all).toBeGreaterThanOrEqual(2 * before.layout);
    // Opened at the top left, it stays there.
    expect(after).toMatchObject({ x: 0, y: 0 });
    await post({ run: "scrollTo(1e6,0)" });
    const panned = await probe();
    expect(panned.edge).toBeLessThanOrEqual(width + 1);
    expect(panned.edge).toBeGreaterThan(width - 3);
    // The app's own levels are not told back to it.
    expect(await messages("zoom")).toEqual([]);
    await zoom(1);
    expect(await probe()).toMatchObject({ level: 1, layout: before.layout, x: 0, style: "touch-action: pan-x pan-y !important;" });
  });

  it("zooms from the buttons about the middle, but keeps the left and top edges", async () => {
    await open(390);
    await zoom(1.5);
    expect(await probe()).toMatchObject({ level: 1.5, x: 0, y: 0 });
    // Down the page at the left edge: only the left is kept.
    await post({ run: "scrollTo(0,600)" });
    let before = await probe();
    await zoom(2);
    let after = await probe();
    expect(after.x).toBe(0);
    near([under(after, 0, 300)[1]!], [under(before, 0, 300)[1]!]);
    // Away from both edges, the middle stays.
    await post({ run: "scrollTo(150,600)" });
    before = await probe();
    await zoom(1.5);
    after = await probe();
    near(under(after, 195, 300), under(before, 195, 300));
    // At the top but not the left.
    await post({ run: "scrollTo(100,0)" });
    before = await probe();
    await zoom(2);
    after = await probe();
    expect(after.y).toBe(0);
    near([under(after, 195, 0)[0]!], [under(before, 195, 0)[0]!]);
    // Back to 100% from the top left, nothing has moved.
    await post({ run: "scrollTo(0,0)" });
    await zoom(1);
    expect(await probe()).toMatchObject({ level: 1, x: 0, y: 0 });
  });

  it("holds more below 100%, and redraws what follows the width", async () => {
    await open(390);
    const before = await probe();
    await zoom(0.5);
    const small = await probe();
    expect(small).toMatchObject({ level: 0.5, layout: before.layout * 2, resizes: 1 });
    expect(small.edge).toBeCloseTo(before.edge, 0);
    await zoom(1);
    expect(await probe()).toMatchObject({ level: 1, layout: before.layout, resizes: 2 });
  });

  it.each([390, 1280])("follows a touchpad pinch at the cursor, at %i px", async (width) => {
    await open(width);
    await zoom(1);
    const before = await probe();
    for (let i = 0; i < 3; i += 1) await wheel(200, 150, -25);
    const after = await probe();
    expect(after.level).toBeCloseTo(Math.exp(0.75), 1);
    expect(after.layout).toBe(before.layout);
    near(under(after, 200, 150), under(before, 200, 150));
    expect((await messages("zoom")).at(-1).data.level).toBeCloseTo(after.level, 3);
    // A plain wheel scrolls.
    await wheel(200, 150, 100, 0);
    const scrolled = await probe();
    expect(scrolled.level).toBe(after.level);
    expect(scrolled.y).toBeGreaterThan(after.y);
    for (let i = 0; i < 20; i += 1) await wheel(200, 150, -100);
    expect((await probe()).level).toBe(4);
  });

  it.each([390, 1280])("follows two fingers about their midpoint, at %i px", async (width) => {
    await open(width);
    await zoom(1);
    const before = await probe();
    await pinch(200, 250, 100, 200);
    const after = await probe();
    expect(after.level).toBeCloseTo(2, 1);
    expect(after.layout).toBe(before.layout);
    near(under(after, 200, 250), under(before, 200, 250));
    expect((await messages("zoom")).at(-1).data.level).toBeCloseTo(after.level, 3);
    // One finger moves the view.
    await browser.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 200, y: 300 }] });
    for (let y = 280; y >= 100; y -= 20) {
      await browser.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 200, y }] });
    }
    await browser.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await browser.settle();
    const scrolled = await probe();
    expect(scrolled.level).toBe(after.level);
    expect(scrolled.y).toBeGreaterThan(after.y);
  });

  it("leaves a page in the chat alone", async () => {
    await open(390);
    await wheel(200, 150, -25);
    await pinch(200, 250, 100, 200);
    expect(await probe()).toMatchObject({ level: 1, style: null, wheels: [false] });
    expect(await messages("zoom")).toEqual([]);
  });

  it("gives way to a page that handles the wheel or touches itself", async () => {
    await open(390);
    await post({ run: `own.addEventListener("wheel",function(e){e.preventDefault()},{passive:false})` });
    await zoom(1);
    await wheel(50, 100, -25);
    // A map says so in its style.
    await pinch(50, 160, 40, 90);
    expect((await probe()).level).toBe(1);
    await post({ run: `own.addEventListener("touchmove",function(e){e.preventDefault()},{passive:false})` });
    await pinch(50, 100, 40, 90);
    expect((await probe()).level).toBe(1);
    // Beside them it still works.
    await wheel(300, 300, -25);
    expect((await probe()).level).toBeGreaterThan(1);
  });

  it("ignores a level that is not one", async () => {
    await open(390);
    for (const level of ["3", null, {}]) await zoom(level);
    expect((await probe()).level).toBe(1);
    await zoom(100);
    expect((await probe()).level).toBe(4);
  });

  it("gives a selection and a press where they are on a zoomed view", async () => {
    await open(390);
    await post({ run: "getSelection().selectAllChildren(word)" });
    const first = (await messages("selection")).at(-1).data;
    await zoom(2);
    await post({ run: "scrollTo(0,0)" });
    await post({ run: `dispatchEvent(new Event("resize"))` });
    const { word } = await probe();
    const again = (await messages("selection")).at(-1).data;
    expect(again.text).toBe("selected");
    expect(again.top).toBeCloseTo(word.top, 0);
    expect(again.left).toBeCloseTo(word.left, 0);
    expect(again.bottom - again.top).toBeCloseTo(2 * (first.bottom - first.top), 0);
    // The link is 40 px down at 100%, twice that now.
    await browser.click(40, 100);
    expect((await messages("link")).at(-1).data).toEqual({ url: "https://example.com/a", y: expect.closeTo(120, 0) });
  });

  it("zooms the image viewer's picture", async () => {
    await open(390, `<!doctype html>${imageDocument({ src: image, name: "a" }, "#fff")}<script>
addEventListener("message",function(){parent.postMessage({probe:{style:document.documentElement.style.transform}},"*")})</script>`);
    await pinch(200, 300, 100, 200);
    expect((await probe()).style).toMatch(/^scale\(/);
  });

  // What the app does for desktop view: the frame 1280 wide, shrunk to the 390 of a phone.
  const scale = desktopScale(390);
  const shrink = (on: boolean) =>
    browser.evaluate(
      on
        ? `scaled.style.width="1280px";scaled.style.height="${600 / scale}px";scaled.style.transform="scale(${scale})"`
        : `scaled.style.width="100%";scaled.style.height="100%";scaled.style.transform=""`,
    );
  const DESKTOP = `<!doctype html>${PAGE_HEAD}<style>#wide{display:none}@media(min-width:1000px){#wide{display:block}}</style>
<div id="wide">desktop only</div><input id="field"><div style="height:3000px"></div><h2 id="mark">middle</h2>
<a id="link" href="https://example.com/d" style="display:block;height:40px;width:200px">link</a><div style="height:3000px"></div>
<div id="edge" style="text-align:right">right edge</div><script>
var loads=Math.random(),resizes=0;addEventListener("resize",function(){resizes++});
addEventListener("message",function(event){
  if(event.data.run)eval(event.data.run);
  if(!event.data.probe)return;
  var m=/scale\\(([\\d.]+)\\)/.exec(document.documentElement.style.transform);
  parent.postMessage({probe:{loads:loads,resizes:resizes,width:innerWidth,wide:getComputedStyle(wide).display,value:field.value,
    level:m?Number(m[1]):1,all:document.documentElement.scrollWidth,x:scrollX,mark:mark.getBoundingClientRect().top,
    edge:edge.getBoundingClientRect().right,link:link.getBoundingClientRect().bottom,height:innerHeight}},"*");
});</script>`;

  it("shows a desktop layout on a phone, and switches without loading again", async () => {
    await open(390, DESKTOP);
    await zoom(1);
    await post({ run: `field.value="typed";scrollBy(0,mark.getBoundingClientRect().top-innerHeight/4)` });
    const phone = await probe();
    expect(phone).toMatchObject({ width: 390, wide: "none", resizes: 0 });

    await shrink(true);
    await post({ phr: "zoom", level: 1, min: 1 });
    const desktop = await probe();
    expect(desktop).toMatchObject({ width: 1280, wide: "block", value: "typed", loads: phone.loads, resizes: 1, level: 1, x: 0 });
    expect(desktop.all).toBeLessThanOrEqual(1280);
    expect(desktop.edge).toBeLessThanOrEqual(1280);
    // The same place in the page.
    expect(desktop.mark / desktop.height).toBeCloseTo(0.25, 1);

    // A press lands where the app would put its prompt.
    const bottom = desktop.link * scale;
    await browser.click(20, bottom - 5);
    const link = (await messages("link")).at(-1).data;
    expect(link.url).toBe("https://example.com/d");
    expect(link.y * scale).toBeCloseTo(bottom, 0);
    await post({ run: "getSelection().selectAllChildren(mark)" });
    const spot = atScale((await messages("selection")).at(-1).data, scale) as any;
    // The text sits a little inside its line.
    expect(Math.abs(spot.top - desktop.mark * scale)).toBeLessThan(3);
    await post({ run: "getSelection().removeAllRanges()" });

    await pinch(100, 300, 50, 175);
    const zoomed = await probe();
    expect(zoomed).toMatchObject({ width: 1280, value: "typed" });
    expect(zoomed.level).toBeCloseTo(3.5, 1);
    await post({ run: "scrollTo(1e6,scrollY)" });
    const right = await probe();
    expect(right.edge).toBeLessThanOrEqual(1281);
    expect(right.edge).toBeGreaterThan(1270);
    // Nothing below the fitted width.
    await post({ phr: "zoom", level: 1, min: 1 });
    await pinch(200, 300, 200, 60);
    expect((await probe()).level).toBe(1);

    await shrink(false);
    await post({ phr: "zoom", level: 1, min: 0.5 });
    expect(await probe()).toMatchObject({ width: 390, wide: "none", value: "typed", loads: phone.loads, resizes: 2 });
  });
});
