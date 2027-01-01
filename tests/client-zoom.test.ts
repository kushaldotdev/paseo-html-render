import { describe, expect, it, vi } from "vitest";
import { DEFAULT_THEMES } from "../shared/theme";

// Components are called as functions, each with its own hooks, and the elements they return are
// read as data. Nothing is drawn.
const hooks = vi.hoisted(() => {
  type Store = { slots: any[]; at: number; effects: Array<() => void> };
  let store: Store;
  const slot = (make: () => any) => {
    const at = store.at++;
    if (!(at in store.slots)) store.slots[at] = make();
    return [store.slots, at] as const;
  };
  const value = (make: () => any) => {
    const [slots, at] = slot(make);
    return slots[at];
  };
  return {
    component<P>(render: (props: P) => any) {
      const mine: Store = { slots: [], at: 0, effects: [] };
      return (props: P) => {
        Object.assign(mine, { at: 0, effects: [] });
        store = mine;
        const tree = render(props);
        mine.effects.forEach((run) => run());
        return tree;
      };
    },
    useState(start: any) {
      const [slots, at] = slot(() => (typeof start === "function" ? start() : start));
      return [slots[at], (next: any) => void (slots[at] = typeof next === "function" ? next(slots[at]) : next)];
    },
    useRef: (start: any) => value(() => ({ current: start })),
    useMemo: (make: () => any) => make(),
    useEffect(run: () => void, deps?: unknown[]) {
      const [slots, at] = slot(() => undefined);
      const before = slots[at] as unknown[] | undefined;
      if (!deps || !before || deps.some((dep, i) => !Object.is(dep, before[i]))) store.effects.push(run);
      slots[at] = deps;
    },
  };
});
vi.mock("react", async (original) => ({ ...(await original<object>()), ...hooks }));
vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Modal: "Modal",
  Platform: { OS: "android" },
  Pressable: "Pressable",
  SafeAreaView: "SafeAreaView",
  StatusBar: {},
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ width: 390, height: 800 }),
}));
vi.mock("@getpaseo/plugin/client", () => ({
  openExternalUrl: async () => {},
  useComposers: () => [],
  useRpc: () => async () => ({}),
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({ HtmlFrame: "HtmlFrame", Icon: "Icon" }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: { html: "", resourceDomains: [], connectDomains: [] } }),
}));
vi.mock("../client/side-chat-view", () => ({ useSideChat: () => ({}) }));
vi.mock("../client/web", () => ({
  holdScrollPosition: () => {},
  onArrowKeys: () => {},
  takeFramePress: () => false,
}));

const { HtmlPage } = await import("../client/page");
const { PageFrame } = await import("../client/frame");
const { FullScreenButton } = await import("../client/full-screen-button");

/** The first element, in any prop, that matches. */
function find(node: any, match: (element: any) => boolean): any {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, match);
      if (found) return found;
    }
  } else if (node && typeof node === "object" && node.props) {
    return match(node) ? node : find(Object.values(node.props), match);
  }
  return undefined;
}

describe("the full-screen view's zoom and desktop view", () => {
  it("sends the page its level and floor from the header's button", () => {
    const render = hooks.component(HtmlPage as (props: any) => any);
    const props = {
      item: { data: { pageId: "p", title: "T", height: 100, heights: [] } },
      agentId: "a",
      theme: DEFAULT_THEMES.light,
      layout: { compact: true },
    };
    const button = (label: string | RegExp) => (element: any) =>
      typeof element.props.label === "string" && new RegExp(label).test(element.props.label);
    const filling = (element: any) => element.type === PageFrame && element.props.fill;
    // The item measures itself, then is opened full screen.
    let tree = render(props);
    tree.props.onLayout({ nativeEvent: { layout: { width: 390 } } });
    tree = render(props);
    // The button is under the page in the chat.
    const inline = hooks.component(PageFrame as (props: any) => any);
    const under = find(inline(find(tree, (element) => element.type === PageFrame).props), (element) => element.type === FullScreenButton);
    find(FullScreenButton(under.props), (element) => element.props.accessibilityLabel === "Open full screen").props.onPress();
    tree = render(props);
    // Full screen keeps clear of Android's navigation bar. The modal is an element of its own, so it
    // is drawn to see inside.
    const modal = find(tree, (element) => element.props.onClose && element.props.actions);
    const area = find(modal.type(modal.props), (element) => element.type === "SafeAreaView");
    expect(area.props.style.paddingBottom).toBe(48);

    // PageFrame, drawn with whatever the item gives it at each step.
    const frame = hooks.component(PageFrame as (props: any) => any);
    const sent: unknown[] = [];
    const update = () => {
      tree = render(props);
      const given = find(tree, filling).props;
      const drawn = frame(given);
      const htmlFrame = find(drawn, (element) => element.type === "HtmlFrame");
      // React puts the ref among the props.
      htmlFrame.props.ref.current = { postMessage: (message: unknown) => sent.push(message) };
      return htmlFrame;
    };
    update().props.onLoad();
    expect(sent.splice(0)).toEqual([{ phr: "zoom", level: 1, min: 0.5 }]);

    find(tree, button("^Desktop view, off$")).props.onPress();
    update();
    expect(sent.splice(0)).toEqual([{ phr: "zoom", level: 1, min: 1 }]);

    const zoomIn = find(tree, (element) => element.props.onZoom && element.props.desktop !== undefined);
    zoomIn.props.onZoom(2);
    update();
    expect(sent.splice(0)).toEqual([{ phr: "zoom", level: 2, min: 1 }]);

    find(tree, button("^Desktop view, on$")).props.onPress();
    update();
    expect(sent.splice(0)).toEqual([{ phr: "zoom", level: 1, min: 0.5 }]);
  });
});

/** Every element that matches, in any prop. */
function all(node: any, match: (element: any) => boolean): any[] {
  if (Array.isArray(node)) return node.flatMap((child) => all(child, match));
  if (!node || typeof node !== "object" || !node.props) return [];
  return [...(match(node) ? [node] : []), ...all(Object.values(node.props), match)];
}

describe("the full screen button", () => {
  it("is the only one, under the page, and says when the page is cut", () => {
    const props = {
      item: { data: { pageId: "p", title: "T", height: 100, heights: [] } },
      agentId: "a",
      theme: DEFAULT_THEMES.light,
      layout: { compact: true },
    };
    const render = hooks.component(HtmlPage as (props: any) => any);
    render(props).props.onLayout({ nativeEvent: { layout: { width: 390 } } });
    const item = render(props);
    const pressable = (element: any) => element.type === "Pressable" || element.type === FullScreenButton;
    // Nothing in the title row.
    expect(all(item, pressable)).toEqual([]);

    const frame = hooks.component(PageFrame as (props: any) => any);
    const given = find(item, (element) => element.type === PageFrame).props;
    const buttons = () => all(frame(given), (element) => element.type === FullScreenButton);
    // Before the page has reported a height, short as it is.
    expect(buttons().map(({ props }) => props.label)).toEqual([undefined]);
    const htmlFrame = find(frame(given), (element) => element.type === "HtmlFrame");
    // Android cuts the frame at 2000 px.
    htmlFrame.props.onContentHeight({ height: 3000 });
    expect(buttons().map(({ props }) => props.label)).toEqual(["Full screen to see the rest"]);
  });
});
