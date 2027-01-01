// The frame's decisions, kept apart from React so they can be tested.
import { IMAGE_CHUNK, MAX_IMAGE_SRC } from "../shared/image-transfer";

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

/**
 * Whether a page may bring up a prompt: a link, an image to open, or an image that cannot be opened.
 * A link or image prompt stays as it was read until it is answered. A script can ask at any time and
 * as often as it likes, so after the first prompt only a new press in the page brings one up again.
 * On the web a page can fake that press for a few seconds after a real one, by taking the focus
 * itself, so a second Cancel soon after the first quiets it until that time has passed.
 */
export function createPromptGate() {
  let showing: "link" | "image" | "failed" | undefined;
  let asked = false;
  let cancelled = Number.NEGATIVE_INFINITY;
  let quietUntil = Number.NEGATIVE_INFINITY;
  return {
    allow(kind: NonNullable<typeof showing>, pressed: boolean, now: number) {
      if (showing === "link" || showing === "image") return false;
      if (asked && (!pressed || now < quietUntil)) return false;
      asked = true;
      showing = kind;
      return true;
    },
    /** The user went where the prompt asked. */
    accept() {
      showing = undefined;
    },
    /** Cancel, or OK on a notice. */
    cancel(now: number) {
      showing = undefined;
      if (now - cancelled < PRESS_COOLDOWN_MS) quietUntil = now + PRESS_COOLDOWN_MS;
      cancelled = now;
    },
  };
}

/**
 * Matches the image a page sends to the one the app last asked for, so that a page cannot change
 * what is on screen unasked, and a late answer changes nothing.
 */
export function createGalleryRequests() {
  let turn = 0;
  let waiting: { turn: number; index: number; count: number } | undefined;
  return {
    ask(index: number, count: number) {
      waiting = { turn: ++turn, index, count };
      return turn;
    },
    /** The place asked for, if `answered` is the request still open. */
    take(answered: number) {
      if (waiting?.turn !== answered) return undefined;
      const { index, count } = waiting;
      waiting = undefined;
      return { index, count };
    },
    /** A newly pressed image replaces whatever was asked for. */
    drop() {
      waiting = undefined;
    },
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

/**
 * Puts together an image address sent in pieces, one image at a time. Every piece but the last must
 * be full, which bounds their number; anything else drops the image. `about` is kept from the first.
 */
export function createImageAssembly<T>() {
  let pending: { parts: string[]; received: number; length: number; about: T } | undefined;
  function add(piece: string): { src: string; about: T } | undefined {
    if (!pending) return undefined;
    if (piece.length !== Math.min(IMAGE_CHUNK, pending.length - pending.received)) {
      pending = undefined;
      return undefined;
    }
    pending.parts.push(piece);
    pending.received += piece.length;
    if (pending.received < pending.length) return undefined;
    const done = { src: pending.parts.join(""), about: pending.about };
    pending = undefined;
    return done;
  }
  return {
    add,
    start(first: string, length: number | undefined, about: T) {
      pending = undefined;
      // A short address comes whole.
      if (length === undefined || length === first.length) return { src: first, about };
      if (length > first.length && length <= MAX_IMAGE_SRC) {
        pending = { parts: [], received: 0, length, about };
      }
      return add(first);
    },
  };
}

/** How wide a page is laid out in desktop view, as on a laptop. */
export const DESKTOP_WIDTH = 1280;

/** Whether a screen is narrow enough to offer desktop view, as a phone's is either way up. */
export const offersDesktopView = (width: number, compact: boolean) =>
  width < DESKTOP_WIDTH && (compact || width < 700);

/** How much a desktop view is shrunk to fit a frame of this width. */
export const desktopScale = (width: number) => (width > 0 && width < DESKTOP_WIDTH ? width / DESKTOP_WIDTH : 1);

/** A spot in a page shrunk by `scale`, as the app's own coordinates. */
export const atScale = <T extends { top: number; bottom: number; left: number }>(spot: T, scale: number): T => ({
  ...spot,
  top: spot.top * scale,
  bottom: spot.bottom * scale,
  left: spot.left * scale,
});

/**
 * The next zoom level of the full-screen view, `by` steps away: 25% each, from 50% to 200%. A pinch
 * can go further, and no step then moves the other way. In desktop view 100% fits the width, and
 * the steps are 50% each up to 400%, about where text has its usual size on a phone.
 */
export const zoomBy = (zoom: number, by: number, desktop = false) => {
  const next = Math.max(desktop ? 1 : 0.5, Math.min(desktop ? 4 : 2, zoom + by * (desktop ? 0.5 : 0.25)));
  return by > 0 ? Math.max(zoom, next) : next;
};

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
