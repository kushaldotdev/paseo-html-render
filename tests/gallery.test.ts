import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGalleryRequests, createImageAssembly } from "../client/frame-logic";
import { readPageMessage } from "../client/messages";
import { PAGE_HEAD } from "../server/page-script";
import { imageDocument } from "../shared/image-document";
import { IMAGE_CHUNK, MAX_GALLERY } from "../shared/image-transfer";
import { framed, openBrowser, type TestBrowser } from "./cdp";
import { CHROME, PNG } from "./helpers";

it("takes only the answer to the last request, once", () => {
  const requests = createGalleryRequests();
  expect(requests.take(1)).toBeUndefined();
  const first = requests.ask(1, 3);
  const second = requests.ask(2, 3);
  expect(requests.take(first)).toBeUndefined();
  expect(requests.take(second)).toEqual({ index: 2, count: 3 });
  expect(requests.take(second)).toBeUndefined();
  const third = requests.ask(0, 3);
  requests.drop();
  expect(requests.take(third)).toBeUndefined();
});

it("refuses a gallery that is too long or oddly numbered", () => {
  const read = (data: object) => readPageMessage({ phr: "image", data: { src: "https://a.com/x", name: "", ...data } });
  expect(read({ index: 0, count: MAX_GALLERY })).toBeDefined();
  for (const data of [{ count: MAX_GALLERY + 1 }, { count: 1 }, { index: -1 }, { index: 0.5 }, { turn: 0 }]) {
    expect(read(data)).toBeUndefined();
  }
  expect(readPageMessage({ phr: "step", data: { by: 5 } })).toBeUndefined();
});

const png = `data:image/png;base64,${PNG.toString("base64")}`;
const small = (name: string) => `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'><title>${name}</title></svg>`;
const img = (src: string, name: string, top: number) =>
  `<img src="${src}" alt="${name}" style="position:absolute;left:0;top:${top}px;width:20px;height:20px">`;
// A link's image, a button's and one that cannot be opened are not part of the gallery.
const PAGE = `${PAGE_HEAD}<body style="margin:0">
${img(png, "one", 0)}<a href="#x">${img(png, "linked", 30)}</a><button>${img(png, "buttoned", 60)}</button>
${img("blob:null/1", "blob", 90)}${img(small("two"), "two", 120).replace('src="', 'id="second" src="')}
<img id="third" alt="three" style="position:absolute;left:0;top:150px;width:20px;height:20px">
<script>third.src="data:image/png;base64,"+"A".repeat(${IMAGE_CHUNK * 2})</script>`;

describe.skipIf(!CHROME)("an image gallery (needs Chrome or Chromium)", { timeout: 60_000 }, () => {
  let browser: TestBrowser;
  beforeAll(async () => {
    browser = await openBrowser();
  });
  afterAll(() => browser?.close());

  /** What the app puts together from the messages so far. */
  async function received() {
    const got = (await browser.evaluate("got.splice(0)")) as unknown[];
    const images = createImageAssembly<Record<string, unknown>>();
    const results: unknown[] = [];
    for (const value of got) {
      const message = readPageMessage(value)!;
      let done: ReturnType<typeof images.add>;
      if (message.phr === "image") {
        const { src, length, y, ...about } = message.data;
        done = images.start(src, length, about);
      } else if (message.phr === "image-chunk") done = images.add(message.data.chunk);
      else results.push(message);
      if (done) results.push({ ...done.about, length: done.src.length });
    }
    return results;
  }
  const get = async (index: number, turn: number) => {
    await browser.evaluate(`post({phr:"image-get",index:${index},turn:${turn}})`);
    await browser.settle();
    return received();
  };

  it("sends the pressed image with its place, then each other one only when asked", async () => {
    await browser.load(framed(PAGE));
    await browser.click(10, 130);
    expect(await received()).toEqual([{ name: "two", index: 1, count: 3, length: small("two").length }]);
    expect(await get(0, 1)).toEqual([{ name: "one", turn: 1, length: png.length }]);
    expect(await get(2, 2)).toEqual([{ name: "three", turn: 2, length: 22 + IMAGE_CHUNK * 2 }]);
    expect(await get(3, 3)).toEqual([{ phr: "image-gone", data: { turn: 3 } }]);
  });

  it("copes with images changed or removed since the press", async () => {
    await browser.load(
      framed(`${PAGE}<script>setTimeout(function(){},0);addEventListener("message",function(e){
        if(e.data!=="change")return;second.src=${JSON.stringify(small("changed"))};second.alt="changed";third.remove()})</script>`),
    );
    await browser.click(10, 10);
    await browser.evaluate(`post("change")`);
    await received();
    expect(await get(1, 1)).toEqual([{ name: "changed", turn: 1, length: small("changed").length }]);
    expect(await get(2, 2)).toEqual([{ phr: "image-gone", data: { turn: 2 } }]);
  });

  it("shows no gallery for a single image, and bounds a long one", async () => {
    await browser.load(framed(`${PAGE_HEAD}<body style="margin:0">${img(png, "only", 0)}`));
    await browser.click(10, 10);
    expect(await received()).toEqual([{ name: "only", length: png.length }]);
    const many = Array.from({ length: MAX_GALLERY + 50 }, (_, at) => img(small(`${at}`), `${at}`, at === 120 ? 0 : 500));
    await browser.load(framed(`${PAGE_HEAD}<body style="margin:0">${many.join("")}`));
    await browser.click(10, 10);
    // The last hundred, as the pressed one is near the end.
    expect(await received()).toMatchObject([{ name: "120", index: 70, count: MAX_GALLERY }]);
  });

  it("passes on the viewer's arrow keys, except at full size", async () => {
    await browser.load(framed(imageDocument({ src: png, name: "n" }, "#000")));
    const steps = async () => {
      await browser.key("ArrowRight");
      await browser.key("ArrowLeft");
      return (await received()).map((message: any) => message.data.by);
    };
    // A press gives the frame the keyboard; a second one zooms back out.
    await browser.click(200, 150);
    expect(await steps()).toEqual([]);
    await browser.click(200, 150);
    expect(await steps()).toEqual([1, -1]);
  });
});
