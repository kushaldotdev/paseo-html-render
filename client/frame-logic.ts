// The frame's decisions, kept apart from React so they can be tested.

/** A page's script can take focus for this long after a real press, so one press opens one image. */
const PRESS_COOLDOWN_MS = 5_000;
const TAP_AGE_MS = 1_000;
const TAP_MOVE = 10;
const TAP_DURATION_MS = 600;
const MAX_HEIGHTS = 200;

/** Web: whether a press the browser reports may open something without asking. */
export function createPressGate() {
  let last = Number.NEGATIVE_INFINITY;
  return (pressed: boolean, now: number) => {
    if (!pressed || now - last < PRESS_COOLDOWN_MS) return false;
    last = now;
    return true;
  };
}

/** Phones: a tap the app itself saw on the frame, good for one use. A scroll is not a tap. */
export function createTapGate() {
  let start: { x: number; y: number; at: number } | undefined;
  let tapped = Number.NEGATIVE_INFINITY;
  return {
    start(x: number, y: number, at: number) {
      start = { x, y, at };
    },
    end(x: number, y: number, at: number) {
      if (start && Math.hypot(x - start.x, y - start.y) <= TAP_MOVE && at - start.at <= TAP_DURATION_MS) {
        tapped = at;
      }
      start = undefined;
    },
    take(now: number) {
      const fresh = now - tapped <= TAP_AGE_MS;
      tapped = Number.NEGATIVE_INFINITY;
      return fresh;
    },
  };
}

/** Keeps `size` inside `room`, with a small margin. */
export const clamp = (at: number, size: number, room: number) =>
  Math.max(4, Math.min(at, room - size - 4));

/** Below the spot if it fits, otherwise above it, and always inside the frame. */
export function placeNear(top: number, bottom: number, height: number, frame: number): number {
  const below = bottom + 8;
  return clamp(below + height + 4 <= frame ? below : top - height - 8, height, frame);
}

/** Measured heights, so that a row mounted again starts at the size it had. */
const heights = new Map<string, number>();

export function rememberHeight(pageId: string, width: number, height: number) {
  const key = `${pageId}:${width}`;
  heights.delete(key);
  heights.set(key, height);
  if (heights.size > MAX_HEIGHTS) heights.delete(heights.keys().next().value!);
}

export const recallHeight = (pageId: string, width: number) => heights.get(`${pageId}:${width}`);

/** Posts each theme change into the running page, whose document started with `start`. */
export function createThemeSync(start: string, post: (css: string) => void) {
  let shown = start;
  const sync = (css: string) => {
    if (css === shown) return;
    shown = css;
    post(css);
  };
  return {
    sync,
    /** A newly loaded document is back on the theme it started with. */
    loaded(css: string) {
      shown = start;
      sync(css);
    },
  };
}
