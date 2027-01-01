import { describe, expect, it, vi } from "vitest";
import { quote, readPageMessage, startingHeight } from "../client/messages";
import { holdScrollPosition, takeFramePress } from "../client/web";
import { imageDocument } from "../shared/image-document";

// React Native's own entry cannot load in Node.
const platform = vi.hoisted(() => ({ OS: "web" }));
vi.mock("react-native", () => ({ Platform: platform }));

describe("readPageMessage", () => {
  it("reads the four messages a page sends", () => {
    for (const message of [
      { phr: "link", data: { url: "https://example.com/a" } },
      { phr: "image", data: { src: "data:image/png;base64,AA", name: "n" } },
      { phr: "selection", data: { text: "t", top: 1, bottom: 2, left: 3 } },
      { phr: "escape" },
    ]) {
      expect(readPageMessage(message)).toEqual(message);
    }
  });

  it("ignores anything else", () => {
    for (const message of [
      null,
      "escape",
      { phr: "other" },
      { phr: "link", data: { url: "javascript:alert(1)" } },
      { phr: "link", data: { url: "https://a.com/ b" } },
      { phr: "link", data: { url: `https://a.com/${"a".repeat(9000)}` } },
      { phr: "image", data: { src: "file:///etc/passwd", name: "" } },
      { phr: "image", data: { src: "data:text/html,x", name: "" } },
      { phr: "selection", data: { text: "x".repeat(8001), top: 0, bottom: 0, left: 0 } },
    ]) {
      expect(readPageMessage(message)).toBeUndefined();
    }
  });

  it("shortens a long image name", () => {
    const read = readPageMessage({ phr: "image", data: { src: "https://a.com/x", name: "n".repeat(500) } });
    expect(read?.phr === "image" && read.data.name.length).toBe(200);
  });
});

it("quotes every line, whatever ends it", () => {
  expect(quote(" one\r\ntwo\n\nthree \n")).toBe("> one\n> two\n> \n> three\n\n");
  expect(quote("a\rb\u2028c\u2029d\u0085e\vf\fg")).toBe("> a\n> b\n> c\n> d\n> e\n> f\n> g\n\n");
});

it("says when a selection was cut", () => {
  expect(quote("a", true)).toBe("> a\n> [Selection cut at 8000 characters]\n\n");
});

it("starts a frame at the taller of the two nearest samples", () => {
  const item = { height: 500, heights: [[320, 900], [640, 600], [820, 650]] as Array<[number, number]> };
  expect(startingHeight(item, 0)).toBe(900);
  expect(startingHeight(item, 640)).toBe(600);
  expect(startingHeight(item, 500)).toBe(900);
  expect(startingHeight(item, 700)).toBe(650);
  // Wider than every sample, as with the chat's full width.
  expect(startingHeight(item, 2000)).toBe(650);
  expect(startingHeight({ height: 500, heights: [] }, 700)).toBe(500);
});

it("escapes the image in its full-screen document", () => {
  const html = imageDocument({ src: 'data:image/png,"><script>x', name: '"<b>' }, "#000");
  expect(html).not.toContain("<script>x");
  expect(html).not.toContain("<b>");
});

it("sees a press in the page's own frame, once, and only on web", () => {
  let blurred = 0;
  const iframe = { tagName: "IFRAME", blur: () => void (blurred += 1) };
  const wrapper = { contains: (other: unknown) => other === iframe };
  const set = (activeElement: unknown, isActive: boolean) => {
    vi.stubGlobal("document", { activeElement });
    vi.stubGlobal("navigator", { userActivation: { isActive } });
  };
  set(iframe, true);
  expect(takeFramePress(wrapper)).toBe(true);
  expect(blurred).toBe(1);
  set(iframe, false);
  expect(takeFramePress(wrapper)).toBe(false);
  set({ tagName: "BUTTON" }, true);
  expect(takeFramePress(wrapper)).toBe(false);
  set({ tagName: "IFRAME" }, true);
  expect(takeFramePress(wrapper)).toBe(false);
  platform.OS = "ios";
  set(iframe, true);
  expect(takeFramePress(wrapper)).toBe(false);
  platform.OS = "web";
  vi.unstubAllGlobals();
});

it("tells the chat once per upward scroll over a page that the user left the end", () => {
  vi.useFakeTimers();
  let listener: ((event: { target: unknown }) => void) | undefined;
  vi.stubGlobal("document", {
    addEventListener: (_: string, added: typeof listener) => (listener = added),
    removeEventListener: () => (listener = undefined),
  });
  vi.stubGlobal("WheelEvent", class {
    constructor(readonly type: string, readonly init: { deltaY: number }) {}
  });
  const wheels: unknown[] = [];
  const frame = () => ({ dispatchEvent: (event: unknown) => wheels.push(event) });
  const [first, second] = [frame(), frame()];
  const chat = {
    scrollTop: 900,
    scrollHeight: 1500,
    clientHeight: 500,
    contains: (other: unknown) => other === first || other === second,
  };
  const scroll = (top: number) => {
    chat.scrollTop = top;
    listener!({ target: chat });
    vi.advanceTimersByTime(200);
  };
  const cleanups = [holdScrollPosition(first)!, holdScrollPosition(second)!];

  scroll(980);
  expect(wheels).toHaveLength(0);
  scroll(600);
  expect(wheels).toMatchObject([{ type: "wheel", init: { deltaY: -1 } }]);
  expect(chat.scrollTop).toBe(598);
  // The nudge's own scroll event, and scrolling down, start nothing.
  scroll(598);
  scroll(700);
  expect(wheels).toHaveLength(1);
  listener!({ target: { contains: () => false } });

  cleanups[0]!();
  expect(listener).toBeDefined();
  cleanups[1]!();
  expect(listener).toBeUndefined();
  platform.OS = "android";
  expect(holdScrollPosition(first)).toBeUndefined();
  platform.OS = "web";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
