import { existsSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createImageAssembly } from "../client/frame-logic";
import { readPageMessage } from "../client/messages";
import { PAGE_HEAD } from "../server/page-script";
import { MAX_IMAGE_SRC } from "../shared/image-transfer";

// Paseo's own limit when PASEO_SRC is set; the file is read from the checkout, never copied here.
const MESSAGES = process.env.PASEO_SRC
  ? path.resolve(process.env.PASEO_SRC, "packages/app/src/html-frame/messages.ts")
  : "";
const paseo: ((value: unknown) => { kind: string }) | undefined =
  MESSAGES && existsSync(MESSAGES) ? (await import(/* @vite-ignore */ MESSAGES)).routePageMessage : undefined;
const arrives = (message: unknown) =>
  paseo ? paseo(message).kind === "page" : Buffer.byteLength(JSON.stringify(message)) <= 4 * 1024 * 1024;

/** Presses an image in the page's own script, and returns what it posted. */
function press(image: { src: string; alt?: string }) {
  vi.useFakeTimers();
  const posted: unknown[] = [];
  const clicks: Array<(event: unknown) => void> = [];
  const window = {
    parent: { postMessage: (message: unknown) => posted.push(message) },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      if (type === "click") clicks.push(listener);
    },
  };
  const document = { getElementById: () => ({}), addEventListener() {} };
  class Element {}
  const script = /<script>([\s\S]*)<\/script>/.exec(PAGE_HEAD)![1]!;
  // The script also listens through the bare global, which in a page is the window's own.
  new Function("window", "document", "Element", "HTMLElement", "addEventListener", script)(
    window,
    document,
    Element,
    Element,
    window.addEventListener,
  );
  const target = {
    tagName: "IMG",
    title: "",
    alt: "",
    ...image,
    closest: () => null,
    getBoundingClientRect: () => ({ width: 10, height: 10 }),
  };
  const event = { isTrusted: true, button: 0, clientY: 5, composedPath: () => [target] };
  for (const click of clicks) click(event);
  vi.runAllTimers();
  return posted;
}

/** What the app ends up with: the messages Paseo lets through, read and put together. */
function received(posted: unknown[]) {
  const images = createImageAssembly<string>();
  let result: ReturnType<typeof images.add>;
  for (const value of posted.filter(arrives)) {
    const message = readPageMessage(value);
    if (message?.phr === "image") {
      result = images.start(message.data.src, message.data.length, message.data.name);
    } else if (message?.phr === "image-chunk") {
      result = images.add(message.data.chunk);
    }
  }
  return result;
}

afterEach(() => vi.useRealTimers());

describe("pressing an image", () => {
  // The largest is about the most a 10 MiB page can embed.
  it.each([1000, 512 * 1024, 512 * 1024 + 1, 5_000_000, 10 * 1024 * 1024])(
    "delivers an address of %i characters through Paseo's frame",
    (length) => {
      const src = "data:image/png;base64,".padEnd(length - 4, "abcdefg") + "last";
      const posted = press({ src, alt: "chart" });
      expect(posted.filter((message) => !arrives(message))).toHaveLength(0);
      const result = received(posted);
      expect(result?.about).toBe("chart");
      expect(result?.src === src).toBe(true);
    },
  );

  it("says so when the image cannot be opened", () => {
    for (const [src, large] of [
      ["blob:null/1234", false],
      ["data:image/png;base64,".padEnd(MAX_IMAGE_SRC + 1, "a"), true],
    ] as const) {
      const posted = press({ src });
      expect(posted).toEqual([{ phr: "image-failed", data: { large, y: 5 } }]);
      expect(readPageMessage(posted[0])).toEqual(posted[0]);
    }
  });
});
