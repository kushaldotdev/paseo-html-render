// Theme variable names, the 3:1 contrast step and the chart colours are adapted from T3 Code (MIT).
// See THIRD_PARTY_NOTICES.md.
import type { ViewerTheme } from "./contract";

type Rgb = [number, number, number];

function parseHex(value: string): Rgb | undefined {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
  const hex = short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : value;
  if (!/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(hex)) return undefined;
  return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as Rgb;
}

const toHex = (rgb: Rgb) =>
  `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;

/** A hex colour's red, green and blue; undefined for other spellings. */
export const rgb = (value: string): Rgb | undefined => parseHex(value);

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((value) => {
    const scaled = value / 255;
    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const first = parseHex(a);
  const second = parseHex(b);
  if (!first || !second) return 21;
  const [x, y] = [luminance(first), luminance(second)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Mixes `amount` (0 to 1) of `color` into `base`. */
function mix(color: string, base: string, amount: number): string {
  const top = parseHex(color);
  const bottom = parseHex(base);
  if (!top || !bottom) return color;
  return toHex(top.map((value, index) => value * amount + bottom[index]! * (1 - amount)) as Rgb);
}

/** Moves `color` toward black or white until it reaches `ratio` on `background`. */
export function readableOn(color: string, background: string, ratio: number): string {
  if (contrast(color, background) >= ratio) return color;
  const target =
    contrast("#ffffff", background) >= contrast("#000000", background) ? "#ffffff" : "#000000";
  for (let step = 1; step <= 20; step += 1) {
    const mixed = mix(target, color, step / 20);
    if (contrast(mixed, background) >= ratio) return mixed;
  }
  return target;
}

const CHART = {
  light: ["#0d9488", "#d97706", "#9333ea", "#e11d48", "#65a30d"],
  dark: ["#2dd4bf", "#fbbf24", "#c084fc", "#fb7185", "#a3e635"],
} as const;

const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
const MONO = '"SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

export const DEFAULT_THEMES: Record<"light" | "dark", ViewerTheme> = {
  dark: {
    appearance: "dark",
    colors: {
      surface0: "#181b1a",
      surface1: "#1e2120",
      surface2: "#272a29",
      border: "#252b2a",
      foreground: "#fafafa",
      foregroundMuted: "#a1a5a4",
      accent: "#20744a",
      accentForeground: "#ffffff",
      statusSuccess: "#4ade80",
      statusWarning: "#fbbf24",
      statusDanger: "#f87171",
    },
  },
  light: {
    appearance: "light",
    colors: {
      surface0: "#ffffff",
      surface1: "#fafafa",
      surface2: "#f4f4f5",
      border: "#e4e4e7",
      foreground: "#1a1a1e",
      foregroundMuted: "#71717a",
      accent: "#20744a",
      accentForeground: "#ffffff",
      statusSuccess: "#16a34a",
      statusWarning: "#d97706",
      statusDanger: "#dc2626",
    },
  },
};

/** A hex, named or functional colour: nothing that could open a string, comment or block. */
const COLOR = /^(?:#[0-9a-f]{3,8}|[a-z]+|[a-z-]+\([a-z0-9\s.,%+\-/#]*\))$/i;

export function themeVariables({ appearance, colors: given }: ViewerTheme): Record<string, string> {
  const colors = { ...DEFAULT_THEMES[appearance].colors };
  for (const name of Object.keys(colors) as Array<keyof typeof colors>) {
    const value = given[name].trim();
    if (COLOR.test(value) && !value.includes("/*")) colors[name] = value;
  }
  const page = colors.surface0;
  const accent = readableOn(colors.accent, page, 3);
  const status = (name: string, value: string) => ({
    [`--${name}`]: value,
    [`--${name}-foreground`]: readableOn(value, page, 4.5),
    [`--${name}-surface`]: mix(value, page, 0.14),
  });
  // Links and coloured text also sit on cards, grey boxes and the accent's tint.
  const tint = mix(colors.accent, page, 0.18);
  const link = [page, colors.surface1, tint].reduce(
    (color, background) => readableOn(color, background, 4.5),
    colors.accent,
  );
  return {
    "--background": page,
    "--foreground": colors.foreground,
    "--muted": colors.surface2,
    "--muted-foreground": colors.foregroundMuted,
    "--card": colors.surface1,
    "--card-foreground": colors.foreground,
    "--popover": colors.surface1,
    "--popover-foreground": colors.foreground,
    "--secondary": colors.surface2,
    "--secondary-foreground": colors.foreground,
    "--border": colors.border,
    "--input": colors.border,
    "--ring": accent,
    "--primary": colors.accent,
    "--primary-foreground": colors.accentForeground,
    "--accent": accent,
    "--link": link,
    "--accent-foreground": colors.accentForeground,
    "--accent-surface": tint,
    "--accent-surface-foreground": colors.foreground,
    ...status("destructive", colors.statusDanger),
    ...status("warning", colors.statusWarning),
    ...status("success", colors.statusSuccess),
    ...status("info", "#3b82f6"),
    "--code-background": colors.surface1,
    "--code-foreground": colors.foreground,
    "--chart-1": accent,
    ...Object.fromEntries(CHART[appearance].map((value, index) => [`--chart-${index + 2}`, value])),
    "--radius": "0.625rem",
    "--font-sans": SANS,
    "--font-mono": MONO,
  };
}

/** The `:root` rule for a theme. */
export function themeCss(theme: ViewerTheme): string {
  const declarations = Object.entries(themeVariables(theme))
    .map(([name, value]) => `${name}:${value};`)
    .join("");
  // Not "color-scheme" here: PAGE_HEAD gives it to the body, and keeps the root's the frame's own.
  return `:root{--phr-scheme:${theme.appearance};${declarations}}`;
}

/** Replaced in the page's first style sheet by whoever shows the page. */
export const THEME_PLACEHOLDER = "/*phr-theme*/";

export function withTheme(html: string, css: string): string {
  const at = html.indexOf(THEME_PLACEHOLDER);
  return at < 0 ? html : html.slice(0, at) + css + html.slice(at + THEME_PLACEHOLDER.length);
}
