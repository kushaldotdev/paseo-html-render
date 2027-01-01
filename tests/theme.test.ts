import { describe, expect, it } from "vitest";
import { PAGE_HEAD } from "../server/page-script";
import type { ViewerTheme } from "../shared/contract";
import { contrast, DEFAULT_THEMES, readableOn, THEME_PLACEHOLDER, themeCss, themeVariables, withTheme } from "../shared/theme";

const dark = DEFAULT_THEMES.dark;

describe("contrast", () => {
  it("follows the WCAG ratio", () => {
    expect(contrast("#000", "#fff")).toBeCloseTo(21);
    expect(contrast("#777777", "#777777")).toBe(1);
    expect(contrast("#767676", "#ffffffff")).toBeCloseTo(4.54, 1);
    expect(contrast("red", "#000000")).toBe(21);
  });

  it("moves a colour until it is readable", () => {
    for (const background of ["#ffffff", "#000000", "#777777"]) {
      expect(contrast(readableOn("#888888", background, 4.5), background)).toBeGreaterThanOrEqual(4.5);
    }
    expect(readableOn("#000000", "#ffffff", 4.5)).toBe("#000000");
  });
});

describe("themeCss", () => {
  it.each(["light", "dark"] as const)("gives links a readable colour on the %s background", (appearance) => {
    const variables = themeVariables(DEFAULT_THEMES[appearance]);
    expect(contrast(variables["--link"]!, variables["--background"]!)).toBeGreaterThanOrEqual(4.5);
    expect(PAGE_HEAD).toContain(":where(a[href]){color:var(--link)}");
  });

  it.each(["light", "dark"] as const)("keeps links readable on boxes and the accent's tint when %s", (appearance) => {
    for (const accent of ["#20744a", "#3b82f6", "#e11d48", "#facc15", "#7c3aed", "#0f172a", "#f8fafc"]) {
      const theme = DEFAULT_THEMES[appearance];
      const variables = themeVariables({ ...theme, colors: { ...theme.colors, accent } });
      for (const name of ["--background", "--card", "--accent-surface"]) {
        expect(contrast(variables["--link"]!, variables[name]!), `${accent} on ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps valid colours in every usual form", () => {
    for (const color of ["#abc", "#11223344", "rgb(1, 2, 3)", "rgba(0,0,0,0.5)", "oklch(0.7 0.1 200 / 50%)", "transparent"]) {
      const theme = { ...dark, colors: { ...dark.colors, border: color } };
      expect(themeVariables(theme)["--border"]).toBe(color);
    }
  });

  it.each([
    "red;}body{display:none",
    "</style><script>alert(1)</script>",
    "red/*",
    "'",
    '"',
    "red\\",
    "url(",
    "rgb(0,0,0",
    "a(/*)",
  ])("replaces the hostile colour %j with the default", (value) => {
    const theme: ViewerTheme = {
      appearance: "dark",
      colors: Object.fromEntries(Object.keys(dark.colors).map((name) => [name, value])) as ViewerTheme["colors"],
    };
    expect(themeCss(theme)).toBe(themeCss(dark));
  });

  it("is one :root rule", () => {
    const css = themeCss(DEFAULT_THEMES.light);
    expect(css.startsWith(":root{--phr-scheme:light;")).toBe(true);
    expect(css.match(/[{}<]/g)).toEqual(["{", "}"]);
  });
});

describe("withTheme", () => {
  it("fills only the first placeholder and takes replacement patterns literally", () => {
    const page = `${PAGE_HEAD}<p>${THEME_PLACEHOLDER} $& $'</p>`;
    const themed = withTheme(page, "a{content:'$&$1'}");
    expect(themed).toContain("<style id=\"phr-theme\">a{content:'$&$1'}</style>");
    expect(themed.endsWith(`<p>${THEME_PLACEHOLDER} $& $'</p>`)).toBe(true);
    expect(withTheme("<p>", "a{}")).toBe("<p>");
  });
});
