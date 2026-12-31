import { expect, it } from "vitest";
import {
  clamp,
  createImageAssembly,
  createPressGate,
  createTapGate,
  createThemeSync,
  placeNear,
  recallHeight,
  rememberHeight,
} from "../client/frame-logic";
import { IMAGE_CHUNK, MAX_IMAGE_SRC } from "../shared/image-transfer";

it("lets one web press open one thing, then waits out the page's own activation", () => {
  const gate = createPressGate();
  expect(gate(false, 0)).toBe(false);
  expect(gate(true, 1000)).toBe(true);
  expect(gate(true, 3000)).toBe(false);
  expect(gate(true, 6000)).toBe(true);
});

it("counts a tap once and briefly, and not a scroll or a long press", () => {
  const gate = createTapGate();
  const tap = (dx: number, held: number, at: number) => {
    gate.start(100, 100, at);
    gate.end(100 + dx, 100, at + held);
  };
  expect(gate.take(0)).toBe(false);
  tap(2, 80, 1000);
  expect(gate.take(1100)).toBe(true);
  expect(gate.take(1100)).toBe(false);
  tap(2, 80, 2000);
  expect(gate.take(4000)).toBe(false);
  tap(40, 80, 5000);
  expect(gate.take(5100)).toBe(false);
  tap(0, 900, 6000);
  expect(gate.take(6901)).toBe(false);
});

it("keeps a control near the press and inside the frame", () => {
  expect(placeNear(100, 100, 40, 2000)).toBe(108);
  expect(placeNear(1990, 1990, 40, 2000)).toBe(1942);
  expect(placeNear(-500, -500, 40, 2000)).toBe(4);
  expect(placeNear(9000, 9000, 40, 2000)).toBe(1956);
  expect(placeNear(10, 30, 40, 0)).toBe(4);
  expect(clamp(-20, 100, 360)).toBe(4);
  expect(clamp(350, 100, 360)).toBe(256);
});

it("remembers heights by page and width, the newest 200", () => {
  rememberHeight("a", 360, 500);
  rememberHeight("a", 820, 300);
  expect(recallHeight("a", 360)).toBe(500);
  expect(recallHeight("a", 820)).toBe(300);
  for (let i = 0; i < 199; i += 1) rememberHeight(`p${i}`, 1, i);
  expect(recallHeight("a", 360)).toBeUndefined();
  expect(recallHeight("a", 820)).toBe(300);
});

it("posts a theme that changed and changed back", () => {
  const posted: string[] = [];
  const themes = createThemeSync("light", (css) => posted.push(css));
  for (const css of ["light", "dark", "dark", "light"]) themes.sync(css);
  expect(posted).toEqual(["dark", "light"]);
  themes.sync("dark");
  themes.loaded("dark");
  themes.loaded("light");
  expect(posted.slice(2)).toEqual(["dark", "dark"]);
});

it("drops an image sent in pieces that do not fit", () => {
  const images = createImageAssembly<number>();
  const full = "a".repeat(IMAGE_CHUNK);
  expect(images.add(full)).toBeUndefined();
  for (const [first, length] of [["a", 2], [full, MAX_IMAGE_SRC + 1], [full, 1]] as const) {
    expect(images.start(first, length, 1)).toBeUndefined();
    expect(images.add("a")).toBeUndefined();
  }
  // A short piece before the last one, then the right one: too late.
  images.start(full, IMAGE_CHUNK * 2 + 1, 1);
  expect(images.add("")).toBeUndefined();
  expect(images.add(full)).toBeUndefined();
  expect(images.add("a")).toBeUndefined();
  // A new image replaces an unfinished one.
  images.start(full, IMAGE_CHUNK * 2, 1);
  images.start(full, IMAGE_CHUNK + 1, 2);
  expect(images.add("b")).toEqual({ src: `${full}b`, about: 2 });
  expect(images.add("b")).toBeUndefined();
});
