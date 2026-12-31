import { Platform } from "react-native";

interface Element {
  tagName?: string;
  blur?(): void;
  contains?(other: unknown): boolean;
}

/**
 * Web only: whether the user just pressed inside the frame that `wrapper` holds. Takes the focus
 * back, so the next press is needed to say so again. Phones answer false.
 */
export function takeFramePress(wrapper: unknown): boolean {
  if (Platform.OS !== "web") return false;
  const { document, navigator } = globalThis as unknown as {
    document?: { activeElement?: Element | null };
    navigator?: { userActivation?: { isActive: boolean } };
  };
  const active = document?.activeElement;
  if (
    navigator?.userActivation?.isActive !== true ||
    active?.tagName !== "IFRAME" ||
    (wrapper as Element | null)?.contains?.(active) !== true
  ) {
    return false;
  }
  active.blur?.();
  return true;
}

interface Scroller {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  contains?(other: unknown): boolean;
}

/** How far from the end counts as having left it. */
const AT_END = 40;
const shownFrames = new Set<unknown>();
const scrollers = new WeakMap<object, { last: number; timer?: ReturnType<typeof setTimeout> }>();

function onScroll(event: { target: unknown }) {
  const scroller = event.target as Scroller;
  const wrapper = [...shownFrames].find((frame) => scroller.contains?.(frame));
  if (!wrapper) return;
  const state = scrollers.get(scroller) ?? { last: Number.POSITIVE_INFINITY };
  scrollers.set(scroller, state);
  const up = scroller.scrollTop < state.last;
  state.last = scroller.scrollTop;
  if (!up) return;
  clearTimeout(state.timer);
  state.timer = setTimeout(() => {
    if (scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= AT_END) return;
    const { WheelEvent } = globalThis as unknown as {
      WheelEvent: new (type: string, init: { deltaY: number; bubbles: boolean }) => unknown;
    };
    (wrapper as { dispatchEvent(event: unknown): void }).dispatchEvent(
      new WheelEvent("wheel", { deltaY: -1, bubbles: true }),
    );
    // Paseo acts on the wheel only if the chat then moves. Recorded first, so it is not nudged again.
    state.last = scroller.scrollTop - 2;
    scroller.scrollTop -= 2;
  }, 150);
}

/**
 * Web only. A wheel or touch over a page scrolls the chat without the app seeing the input, so Paseo
 * still thinks it follows the newest message and jumps there when anything is added, such as the
 * bar under a link. This tells it the user scrolled away. Returns the cleanup.
 */
export function holdScrollPosition(wrapper: unknown): (() => void) | undefined {
  if (Platform.OS !== "web" || !wrapper) return undefined;
  const { document } = globalThis as unknown as {
    document: {
      addEventListener(type: string, listener: typeof onScroll, options: object): void;
      removeEventListener(type: string, listener: typeof onScroll, options: object): void;
    };
  };
  // Captured on the document, so the chat's scroller need not exist or overflow yet.
  const options = { capture: true, passive: true };
  if (shownFrames.size === 0) document.addEventListener("scroll", onScroll, options);
  shownFrames.add(wrapper);
  return () => {
    shownFrames.delete(wrapper);
    if (shownFrames.size === 0) document.removeEventListener("scroll", onScroll, options);
  };
}

interface Key {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/** Web only: left and right arrow keys pressed in the app, as -1 and 1. Returns the cleanup. */
export function onArrowKeys(step: (by: number) => void): (() => void) | undefined {
  if (Platform.OS !== "web") return undefined;
  const { document } = globalThis as unknown as {
    document: Record<"addEventListener" | "removeEventListener", (type: string, listener: (event: Key) => void) => void>;
  };
  const listener = ({ key, altKey, ctrlKey, metaKey, shiftKey }: Key) => {
    if (altKey || ctrlKey || metaKey || shiftKey) return;
    if (key === "ArrowLeft") step(-1);
    if (key === "ArrowRight") step(1);
  };
  document.addEventListener("keydown", listener);
  return () => document.removeEventListener("keydown", listener);
}
