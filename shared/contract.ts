import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/** Width of a reply in a wide Paseo window, in CSS pixels. */
export const COLUMN_WIDTH = 804;
export const MIN_HEIGHT = 80;
export const MAX_HEIGHT = 2000;
/** Web frames fit their content up to here; it only stops a page that grows with its frame. */
export const MAX_FIT_HEIGHT = 20_000;
export const MAX_TITLE_LENGTH = 200;

export const PAGE_KIND = "html-page";
export const PAGE_VERSION = 1;

export const pageItemSchema = z.object({
  pageId: z.string(),
  title: z.string(),
  /** Content height the agent saw, used until the live page reports its own. */
  height: z.number(),
  /** Measured [width, height] samples, narrowest first. */
  heights: z.array(z.tuple([z.number(), z.number()])).default([]),
});
export type PageItem = z.output<typeof pageItemSchema>;

export const preferences = defineSettings({
  id: "preferences",
  scope: "host",
  version: 1,
  schema: z.object({
    mode: z.enum(["auto", "ask", "off"]).default("auto"),
    includeChildAgents: z.boolean().default(false),
    allowRemote: z.boolean().default(true),
    chromePath: z.string().default(""),
  }),
});
export type Preferences = z.output<typeof preferences.schema>;

export const getPageRpc = defineRpc({
  name: "page.get",
  permissions: ["workspace.read"],
  input: z.object({ pageId: z.string() }),
  output: z.object({
    html: z.string(),
    resourceDomains: z.array(z.string()),
    connectDomains: z.array(z.string()),
  }),
});

const color = z.string().max(64);
export const themeColorsSchema = z.object({
  surface0: color,
  surface1: color,
  surface2: color,
  border: color,
  foreground: color,
  foregroundMuted: color,
  accent: color,
  accentForeground: color,
  statusSuccess: color,
  statusWarning: color,
  statusDanger: color,
});

export const viewerThemeSchema = z.object({
  appearance: z.enum(["light", "dark"]),
  colors: themeColorsSchema,
});
export type ViewerTheme = z.output<typeof viewerThemeSchema>;

/** Lets html_preview use the theme the user is looking at. */
export const reportThemeRpc = defineRpc({
  name: "theme.report",
  permissions: ["workspace.read"],
  input: viewerThemeSchema,
  output: z.object({ ok: z.boolean() }),
});

export const browserStatusRpc = defineRpc({
  name: "browser.status",
  permissions: ["workspace.read"],
  input: z.object({}),
  output: z.object({ ok: z.boolean(), message: z.string() }),
});
