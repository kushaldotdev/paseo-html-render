import { beforeEach, describe, expect, it, vi } from "vitest";

// PageFrame run as a plain function, with just enough of React to keep its state between renders.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], at: 0, pressed: false, opened: [] as string[] }));
vi.mock("react", () => {
  const slot = <T>(start: () => T): [T, (next: T) => void] => {
    const at = hooks.at++;
    if (!(at in hooks.slots)) hooks.slots[at] = start();
    return [hooks.slots[at] as T, (next) => void (hooks.slots[at] = next)];
  };
  return {
    useState: (start: unknown) => slot(() => (typeof start === "function" ? (start as () => unknown)() : start)),
    useRef: (start: unknown) => slot(() => ({ current: start }))[0],
    useMemo: (make: () => unknown) => make(),
    useEffect: () => {},
  };
});
const element = vi.hoisted(() => () => {
  const make = (type: unknown, props: Record<string, unknown>) => ({ type, props });
  return { jsx: make, jsxs: make, jsxDEV: make, Fragment: "Fragment" };
});
vi.mock("react/jsx-runtime", element);
vi.mock("react/jsx-dev-runtime", element);
vi.mock("react-native", () => ({ Platform: { OS: "web" }, Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@getpaseo/plugin/client", () => ({
  openExternalUrl: async (url: string) => void hooks.opened.push(url),
  useComposers: () => [],
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({ HtmlFrame: "HtmlFrame", Icon: "Icon" }));
vi.mock("../client/web", () => ({
  holdScrollPosition: () => {},
  onArrowKeys: () => {},
  takeFramePress: () => hooks.pressed,
}));

const { PageFrame } = await import("../client/frame");
const { createPromptGate } = await import("../client/frame-logic");

type Node = { type: unknown; props: Record<string, any> };
const all = (node: any): Node[] =>
  Array.isArray(node) ? node.flatMap(all) : node?.props ? [node, ...all(node.props.children)] : [];
const words = (node: any): string =>
  Array.isArray(node) ? node.map(words).join("") : typeof node === "string" ? node : node?.props ? words(node.props.children) : "";

let images: string[] = [];
let clock = 0;

function render() {
  hooks.at = 0;
  return PageFrame({
    pageId: "p",
    page: { html: "", resourceDomains: [], connectDomains: [] },
    agentId: "a",
    theme: { colors: { surface0: "#000" }, appearance: "dark" } as never,
    onImage: (image) => void images.push(image.name),
  });
}

vi.mock("../shared/theme", async (original) => ({ ...(await original<object>()), themeCss: () => "" }));

const send = (message: unknown, pressed = false) => {
  hooks.pressed = pressed;
  all(render()).find((node) => node.type === "HtmlFrame")!.props.onMessage(message);
  hooks.pressed = false;
};
const link = (url: string) => ({ phr: "link", data: { url } });
const image = (name: string) => ({ phr: "image", data: { src: "data:image/png;base64,AA", name } });
const FAILED = { phr: "image-failed", data: { large: false } };
/** What the prompt says, or nothing. */
const shown = () => {
  const node = all(render()).find((node) => node.type === "Text" && node.props.numberOfLines === 3);
  return node ? words(node) : "";
};
const answer = (label: string) => {
  all(render()).find((node) => node.type === "Pressable" && words(node) === label)!.props.onPress();
};

beforeEach(() => {
  hooks.slots = [];
  hooks.opened = [];
  images = [];
  vi.useFakeTimers({ now: (clock += 100_000) });
});

describe("a prompt the page asked for", () => {
  it.each([
    ["a link", link("https://a.example/"), "https://a.example/", "Open link"],
    ["an image", image("first"), "Open image first", "Open image"],
  ])("keeps %s as it was read, whatever the page sends next", (_, first, text, button) => {
    send(first);
    for (const next of [link("https://b.example/"), image("second"), FAILED]) send(next);
    // Even looking pressed. A pressed image opens the viewer instead, which is tested below.
    for (const next of [link("https://b.example/"), FAILED]) send(next, true);
    expect(shown()).toBe(text);
    answer(button);
    expect([...hooks.opened, ...images]).toEqual([button === "Open link" ? "https://a.example/" : "first"]);
    expect(shown()).toBe("");
  });

  it("still opens a pressed image directly, and replaces a notice", () => {
    send(FAILED);
    send(link("https://a.example/"), true);
    expect(shown()).toBe("https://a.example/");
    vi.advanceTimersByTime(6000);
    send(image("pressed"), true);
    expect(images).toEqual(["pressed"]);
    expect(shown()).toBe("https://a.example/");
  });

  it.each([
    ["an image", image("x"), "Open image x", "Cancel"],
    ["a failure", FAILED, "This image cannot be opened.", "OK"],
  ])("does not bring %s back by itself once answered", (_, message, text, button) => {
    send(message);
    expect(shown()).toBe(text);
    answer(button);
    send(message);
    send(link("https://a.example/"));
    expect(shown()).toBe("");
  });

  it("opens a pressed image right after a Cancel", () => {
    send(image("asked"));
    answer("Cancel");
    send(image("pressed"), true);
    expect(images).toEqual(["pressed"]);
    // Within the cooldown a second press is asked about rather than dropped.
    send(image("again"), true);
    expect(shown()).toBe("Open image again");
  });
});

it("stops a page that takes the focus to look pressed, after a second Cancel", () => {
  const prompts = createPromptGate();
  expect(prompts.allow("link", false, 0)).toBe(true);
  prompts.cancel(1000);
  expect(prompts.allow("link", false, 1001)).toBe(false);
  expect(prompts.allow("link", true, 1300)).toBe(true);
  prompts.cancel(2000);
  for (let now = 2300; now < 7000; now += 300) expect(prompts.allow("link", true, now)).toBe(false);
  // By now the page can no longer take the focus, so this is the user.
  expect(prompts.allow("image", true, 7000)).toBe(true);
});
