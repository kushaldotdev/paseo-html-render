// The two agent tools. Names, inputs and most of the guidance follow T3 Code's html_preview and
// html_render (MIT). See THIRD_PARTY_NOTICES.md.
import { z } from "zod";
import {
  COLUMN_WIDTH,
  MAX_FIT_HEIGHT,
  MAX_HEIGHT,
  MAX_TITLE_LENGTH,
  MIN_HEIGHT,
  type PageItem,
  type Preferences,
  type ViewerTheme,
} from "../shared/contract";
import { DEFAULT_THEMES, themeCss, withTheme } from "../shared/theme";
import { BrowserError, type Capture, capturePage, findBrowser, measurePage } from "./browser";
import { PAGE_HEAD, previewDocument } from "./page-script";
import type { FaintText } from "./faint-text";
import type { OwnBox } from "./own-box";
import { PageError, type PageStore, preparePage, readSource } from "./pages";
import { previewNetwork, withImageOrigins } from "./public-proxy";

const source = {
  path: z.string().optional().describe("Absolute path to a full .html document. Preferred."),
  html: z.string().optional().describe("The document itself, instead of path."),
};

export const previewInput = z.object({
  ...source,
  width: z
    .number()
    .int()
    .min(240)
    .max(1600)
    .optional()
    .describe(
      `CSS pixels. Leave out to check both a desktop reply (${COLUMN_WIDTH}) and phones (360, 320).`,
    ),
  appearance: z
    .enum(["light", "dark"])
    .optional()
    .describe("Defaults to the theme the user has on."),
});

export const renderInput = z.object({
  ...source,
  title: z.string().trim().min(1).max(MAX_TITLE_LENGTH),
  height: z
    .number()
    .min(1)
    .optional()
    .describe("contentHeight from html_preview; used until the page has loaded."),
});

export const PREVIEW_DESCRIPTION = [
  "Check an HTML page before html_render. Returns contentHeight, console output and screenshots: desktop, then a phone's (unless width is given), with what is wrong there. If calling from code, print the text block with text() and pass each image block to image(); text() on the whole result hides the screenshots. The preview is for checking: it does not show the page, though the user may see this call and its screenshots in the chat.",
  "Self-contained: inline <style> and <script>. Local images by absolute path are embedded; other local files are not.",
  "HTTPS files load from any site the page names (add <link rel=preconnect href> for a site that only another file names); images may redirect elsewhere.",
  "No storage, popups, iframes or navigation. Forms send nothing; submit handlers run. vh, vb and vmax are rejected.",
  "Theme and layout rules are in html_render.",
].join(" ");

export const RENDER_DESCRIPTION = [
  "Show a finished, interactive HTML page (chart, diagram, mockup, comparison) inline in this chat. After it, always finish your reply with a short sentence, such as the main takeaway, without announcing, describing or repeating the page.",
  `The frame is as wide as the chat (${COLUMN_WIDTH}px by default, wider if the user set that; about 340px on phones) and fits its height to the content. The page is shown below your reply. If you mention it, say "below".`,
  "Fill the width: no max-width on body or the outer element (one on a paragraph is fine).",
  "Design for the phone first: one column at 360px, wider with auto-fit grids or min-width queries. On phones, stack long-text tables as rows or cards and point arrows down between stacked steps. In a flex li, put the sentence in one span.",
  "Give html, body and the outer element no background (the chat's shows), card, border, banner title or side padding.",
  "Give charts fixed pixel heights; script-sized ones must redraw on resize.",
  "Use these CSS variables, not fixed colors, so the page follows the user's theme.",
  "Backgrounds: --background, --card, --popover, --muted, --secondary, --code-background.",
  "Text: --foreground; grey text is --muted-foreground, never --muted.",
  "Fills: --primary and --accent, with -foreground text on them; never text colours. Coloured text is --link or a status -foreground.",
  "--destructive, --warning, --success, --info: -foreground is text on the page or on their -surface tint, not on the fill.",
  "Also --accent-surface, --border, --ring, --chart-1 to --chart-6, --radius, --font-sans, --font-mono.",
].join(" ");

export interface ToolDeps {
  store: PageStore;
  settings(): Promise<Preferences>;
  viewerTheme(): ViewerTheme | undefined;
  append(agentId: string, item: PageItem): Promise<void>;
}

const NO_ORIGINS = { resourceDomains: [], connectDomains: [], omitted: [] };

async function prepare(input: { path?: string; html?: string }, preferences: Preferences) {
  if (preferences.mode === "off") {
    throw new PageError("The user has turned HTML pages off in the plugin's settings. Answer in text.");
  }
  const page = await preparePage(await readSource(input));
  const origins = preferences.allowRemote ? page.origins : NO_ORIGINS;
  const notes: string[] = [];
  if (!preferences.allowRemote && page.origins.connectDomains.length > 0) {
    notes.push("The user blocks remote content, so files from other sites do not load. Embed them.");
  }
  if (origins.omitted.length > 0) {
    notes.push(`Too many sites; these are blocked: ${origins.omitted.join(", ")}`);
  }
  return { ...page, origins, notes };
}

const themed = (html: string, theme: ViewerTheme) =>
  withTheme(PAGE_HEAD, themeCss(theme)) + html;

export interface PreviewResult extends Capture {
  width: number;
  appearance: "light" | "dark";
  missingImages: string[];
  notes: string[];
}

export async function previewPage(
  input: z.output<typeof previewInput>,
  deps: ToolDeps,
  signal?: AbortSignal,
): Promise<PreviewResult> {
  const preferences = await deps.settings();
  const page = await prepare(input, preferences);
  const viewer = deps.viewerTheme();
  const appearance = input.appearance ?? viewer?.appearance ?? "dark";
  const theme = viewer?.appearance === appearance ? viewer : DEFAULT_THEMES[appearance];
  let executable: string;
  try {
    executable = await findBrowser(preferences.chromePath);
  } catch (error) {
    throw new PageError(
      `${(error as Error).message} Previews need Chrome or Chromium; the user can install one or set its path in the plugin's settings. html_render still works: check the page carefully, show it, and tell the user it was not previewed.`,
    );
  }
  const capture = await capturePage({
    executable,
    html: previewDocument(themed(page.html, theme), page.origins),
    width: input.width ?? COLUMN_WIDTH,
    phone: input.width === undefined,
    appearance,
    theme,
    network: previewNetwork(page.origins.connectDomains),
    signal,
  });
  return {
    ...capture,
    width: input.width ?? COLUMN_WIDTH,
    appearance,
    missingImages: page.missingImages,
    notes: page.notes,
  };
}

const faintAdvice = ({ surfaceColor, fillColor }: FaintText) =>
  (surfaceColor
    ? " --muted, --card, --popover, --secondary and --border are not text colours; grey text is --muted-foreground."
    : "") + (fillColor ? " --primary and --accent are fills; coloured text is --link." : "");

/** What the phone widths showed, with notes only when something is wrong. */
function phoneSummary({ phone, consoleMessages }: PreviewResult) {
  if (!phone) return undefined;
  const { width, contentHeight, capturedHeight, errors } = phone;
  const problems = [...phone.problems];
  if (contentHeight > MAX_HEIGHT) {
    problems.push(
      `${contentHeight} px tall on a phone: the Android chat shows the first ${MAX_HEIGHT} px, then an "open full screen" button. Put what matters first, or make it shorter.`,
    );
  }
  const seen = new Set(consoleMessages.map(({ text }) => text));
  const only = errors.filter((text) => !seen.has(text)).slice(0, 3);
  if (only.length > 0) problems.push(`Errors only at ${width} px: ${only.join(" | ")}`);
  return {
    width,
    contentHeight,
    ...(capturedHeight < contentHeight ? { screenshotStopsAt: capturedHeight } : {}),
    ...(problems.length > 0 ? { problems } : {}),
  };
}

const boxNote = ({ background, padding }: OwnBox) => {
  const what = [background ? "a background of its own" : "", padding ? "side padding" : ""];
  return `The page draws its own outer box (${what.filter(Boolean).join(" and ")}). Remove that from html, body and the outer element so the page sits on the chat like the reply text, unless the user asked for this look.`;
};

export function previewSummary(result: PreviewResult): string {
  return JSON.stringify({
    width: result.width,
    appearance: result.appearance,
    contentHeight: result.contentHeight,
    ...(result.capturedHeight < result.contentHeight
      ? { screenshotStopsAt: result.capturedHeight }
      : {}),
    consoleMessages: result.consoleMessages,
    ...(result.phone ? { phone: phoneSummary(result) } : {}),
    ...(result.ownBox ? { layout: boxNote(result.ownBox) } : {}),
    ...(result.widthCap
      ? {
          wideChat: `${result.widthCap.element} stops at ${result.widthCap.width} px, but the user's chat can be wider. Remove its max-width or width so the page fills the frame.`,
        }
      : {}),
    ...(result.unreadableText
      ? {
          hardToReadText: {
            fix: `Hard to read on its background. Fix before html_render.${faintAdvice(result.unreadableText)}`,
            elements: result.unreadableText.elements,
            ...(result.unreadableText.more > 0 ? { more: result.unreadableText.more } : {}),
          },
        }
      : {}),
    ...(result.missingImages.length > 0 ? { missingImages: result.missingImages } : {}),
    ...(result.notes.length > 0 ? { notes: result.notes } : {}),
  });
}

export async function renderPage(
  agentId: string,
  input: z.output<typeof renderInput>,
  deps: ToolDeps,
  signal?: AbortSignal,
): Promise<string> {
  const preferences = await deps.settings();
  const page = await prepare(input, preferences);
  if (page.missingImages.length > 0) {
    throw new PageError(
      `These local images could not be read: ${page.missingImages.join(", ")}. Use absolute paths to existing image files, or remove them.`,
    );
  }
  const theme = deps.viewerTheme() ?? DEFAULT_THEMES.dark;
  // A page that cannot be measured is still shown, but the agent must know it was not checked.
  let unchecked: string | undefined;
  const failed = (error: unknown, advice: string) => {
    if (!(error instanceof BrowserError)) console.error("Could not measure a page:", error);
    unchecked = `The page is shown, but it could not be measured or checked for errors: ${(error as Error).message} ${advice}`;
    return undefined;
  };
  const measured = await findBrowser(preferences.chromePath).then(
    (executable) =>
      measurePage({
        executable,
        html: previewDocument(themed(page.html, theme), page.origins),
        appearance: theme.appearance,
        theme,
        network: previewNetwork(page.origins.connectDomains),
        signal,
      }).catch((error: unknown) =>
        failed(error, "Run html_preview on it, fix what is wrong and show it again."),
      ),
    (error: unknown) =>
      failed(error, "html_preview needs the same browser, so tell the user the page was not checked."),
  );
  const stopIfCancelled = () => {
    if (signal?.aborted) throw new PageError("Cancelled.");
  };
  stopIfCancelled();
  const pageId = await deps.store.save({
    html: page.html,
    // With the sites images redirected to, or the frame would block them.
    resourceDomains: withImageOrigins(page.origins.resourceDomains, measured?.imageOrigins ?? []),
    connectDomains: page.origins.connectDomains,
  });
  const fit = (height: number) =>
    Math.min(MAX_FIT_HEIGHT, Math.max(MIN_HEIGHT, Math.round(height)));
  const atColumn = measured?.heights.find(([width]) => width === COLUMN_WIDTH)?.[1];
  stopIfCancelled();
  await deps.append(agentId, {
    pageId,
    title: input.title,
    height: Math.min(MAX_HEIGHT, fit(input.height ?? atColumn ?? 320)),
    heights: (measured?.heights ?? []).map(([width, height]) => [width, fit(height)]),
  });
  const faint = measured?.unreadableText;
  return [
    "Shown to the user in the chat.",
    ...page.notes,
    ...(unchecked ? [unchecked] : []),
    ...(measured && measured.errors.length > 0
      ? [
          `The page reported errors while loading. Fix them and show it again: ${measured.errors.slice(0, 5).join(" | ")}`,
        ]
      : []),
    ...(faint
      ? [
          `Some text on the shown page is hard to read. Fix it and show it again.${faintAdvice(faint)} ${JSON.stringify(faint.elements)}${faint.more > 0 ? ` and ${faint.more} more` : ""}`,
        ]
      : []),
    'The page is shown below your reply. If you mention it, say "below".',
    // Last, so every outcome ends on it. Without text in the reply, Paseo does not fold the turn.
    "Always finish your reply with a short sentence, such as the main takeaway, even if the page says it all. Don't describe or repeat the page.",
  ].join("\n");
}
