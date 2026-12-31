// Finding CSS, script and attribute text in agent-written HTML. The viewport-height rules, the
// local-image pattern and the image byte checks are adapted from T3 Code (MIT). See
// THIRD_PARTY_NOTICES.md. Every pattern consumes unclosed constructs to the end of the text, so
// matching stays linear.

export interface Segment {
  kind: "tag" | "css" | "script";
  /** Lower-case element name. */
  name: string;
  start: number;
  text: string;
}

const TAG_REST = String.raw`(?:[^"'<>]|"[^"]*(?:"|$)|'[^']*(?:'|$))*(?:>|$)`;
const TOKEN = new RegExp(
  String.raw`<!--(?:-?>|[\s\S]*?(?:--!?>|$))|<(?=([a-z][^\s"'<>/=]*))\1${TAG_REST}`,
  "gi",
);
const RAW_TEXT = /^(?:script|style|textarea|title|xmp|iframe|noembed|noframes|noscript|plaintext)$/;
const CLOSE_TAGS = new Map<string, RegExp>();

/** Start tags, style sheets and scripts, in document order. Comments and visible text are skipped. */
export function segments(html: string): Segment[] {
  const found: Segment[] = [];
  const tokens = new RegExp(TOKEN);
  for (let token = tokens.exec(html); token; token = tokens.exec(html)) {
    const name = token[1]?.toLowerCase();
    if (!name) continue;
    found.push({ kind: "tag", name, start: token.index, text: token[0] });
    if (!RAW_TEXT.test(name)) continue;
    const start = token.index + token[0].length;
    let close = CLOSE_TAGS.get(name);
    if (!close) CLOSE_TAGS.set(name, (close = new RegExp(String.raw`</${name}(?=[\s/>])`, "gi")));
    close.lastIndex = start;
    const end = close.exec(html)?.index ?? html.length;
    if (name === "script" || name === "style") {
      found.push({
        kind: name === "script" ? "script" : "css",
        name,
        start,
        text: html.slice(start, end),
      });
    }
    tokens.lastIndex = end;
  }
  return found;
}

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };

export function decodeAttribute(value: string): string {
  return value.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|quot|apos|lt|gt));/gi, (all, hex, dec, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all;
    const code = hex ? Number.parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

const VIEWPORT_LENGTH = String.raw`[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?[sld]?v(?:h|b|max)(?![\w-])`;
const IN_SCRIPT = new RegExp(String.raw`(?<![\w.+/\\-])${VIEWPORT_LENGTH}`, "i");
// Skips escapes, url() bodies, comments and strings whole.
const IN_CSS = new RegExp(
  String.raw`\\[\s\S][\w-]*|url\((?!\s*["'])[^)]*\)?|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\\r\n\f])*"?|'(?:\\[\s\S]|[^'\\\r\n\f])*'?|((?<![\w.+\\-])${VIEWPORT_LENGTH})`,
  "gi",
);
const STYLE_ATTRIBUTE =
  /\sstyle\s*=\s*(?:"([^"]*)(?:"|$)|'([^']*)(?:'|$)|([^\s>]+))|=\s*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s>]*)/gi;
const SCRIPT_STYLE =
  /<style(?=[\s/>])[^>]*(?:>|$)([\s\S]*?)(?:<\/style\s*>|$)|\sstyle\s*=\s*(?:"([^"]*)(?:"|$)|'([^']*)(?:'|$)|([^\s>]+))/gi;

const inCss = (css: string) => {
  for (const [, found] of css.matchAll(IN_CSS)) if (found !== undefined) return found;
  return undefined;
};

/** The first length that follows the frame's height, which would make the frame grow forever. */
export function findViewportHeight(html: string): string | undefined {
  for (const { kind, text } of segments(html)) {
    if (kind === "css") {
      const found = inCss(text);
      if (found) return found;
      continue;
    }
    for (const [, ...values] of text.matchAll(kind === "tag" ? STYLE_ATTRIBUTE : SCRIPT_STYLE)) {
      for (const css of values) {
        if (css === undefined) continue;
        const found = kind === "tag" ? inCss(decodeAttribute(css)) : IN_SCRIPT.exec(css)?.[0];
        if (found) return found;
      }
    }
  }
  return undefined;
}

export const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
};
const EXTENSIONS = Object.keys(IMAGE_TYPES).join("|");
const ABSOLUTE = String.raw`(?:file:\/\/)?(?:/(?![\\/])|/?[a-z]:[\\/])`;
const LOCAL_IMAGE = new RegExp(
  String.raw`(["'\x60])(${ABSOLUTE}(?:(?!\1)[^\r\n]){0,2048}?\.(?:${EXTENSIONS}))\1` +
    String.raw`|url\(\s*(${ABSOLUTE}[^\r\n"'\x60()]{0,2048}?\.(?:${EXTENSIONS}))\s*\)`,
  "gid",
);
const TEXT_ATTRIBUTE = /\s(?:title|alt|placeholder|aria-label|aria-description)\s*=\s*(?:"[^"]*"|'[^']*')/gi;

export interface ImageReference {
  start: number;
  end: number;
  path: string;
}

/** Absolute image paths in attributes, style sheets and scripts. */
export function findLocalImages(html: string): ImageReference[] {
  const found: ImageReference[] = [];
  for (const segment of segments(html)) {
    const text =
      segment.kind === "tag"
        ? segment.text.replace(TEXT_ATTRIBUTE, (match) => " ".repeat(match.length))
        : segment.text;
    for (const match of text.matchAll(LOCAL_IMAGE)) {
      const span = match.indices?.[2] ?? match.indices?.[3];
      if (!span) continue;
      const raw = text.slice(span[0], span[1]);
      found.push({
        start: segment.start + span[0],
        end: segment.start + span[1],
        path: segment.kind === "tag" ? decodeAttribute(raw) : raw,
      });
    }
  }
  return found;
}

/**
 * The text after any leading run of `items`, a sticky pattern for one of them. Taking them one at a
 * time keeps a run of comments from backtracking exponentially.
 */
export function skipPreamble(text: string, items: RegExp): string {
  let at = 0;
  for (items.lastIndex = 0; items.test(text); ) at = items.lastIndex;
  return text.slice(at);
}

const SVG_PREAMBLE = /\s+|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!doctype[^>]*>/iy;

/** Judges the bytes, not the name, so a renamed file cannot be inlined. */
export function isImage(bytes: Buffer): boolean {
  const head = bytes.toString("latin1", 0, 12);
  return (
    head.startsWith("\x89PNG") ||
    head.startsWith("\xff\xd8\xff") ||
    head.startsWith("GIF8") ||
    head.startsWith("\0\0\x01\0") ||
    (head.startsWith("BM") && head.slice(6, 10) === "\0\0\0\0") ||
    (head.startsWith("RIFF") && head.slice(8) === "WEBP") ||
    /^ftyp(?:avif|avis|mif1)$/.test(head.slice(4)) ||
    /^<svg[\s/>]/i.test(skipPreamble(bytes.toString("utf8", 0, 4096), SVG_PREAMBLE))
  );
}

const LABEL = "[a-z0-9](?:[a-z0-9-]*[a-z0-9])?";
// A leading {s} or ${x} label, as in map tile templates, becomes a wildcard.
const REMOTE = new RegExp(
  String.raw`(https|wss):\\?/\\?/((?:\{[a-z]\}|\$\{[^}]{1,40}\})\.)?(${LABEL}(?:\.${LABEL})+)(:\d{1,5})?(?![\w.-])`,
  "gi",
);
const NOT_LOADED = new Set(["a", "area"]);
const NAMESPACES = new Set(["www.w3.org"]);
/** Sites whose style sheets load files from a second site the page never names. */
const COMPANIONS: Record<string, string> = {
  "https://fonts.googleapis.com": "https://fonts.gstatic.com",
};
export const MAX_ORIGINS = 32;

export interface RemoteOrigins {
  resourceDomains: string[];
  connectDomains: string[];
  /** Origins past the frame's limit, which will not load. */
  omitted: string[];
}

/** HTTPS origins the page's markup, styles and scripts name. Link targets do not count. */
export function findOrigins(html: string): RemoteOrigins {
  const all = segments(html).filter(({ kind, name }) => kind !== "tag" || !NOT_LOADED.has(name));
  const origins = new Set<string>();
  // Tags first: when there are too many origins, URLs inside script data are the ones to lose.
  for (const wanted of ["tag", "css", "script"] as const) {
    for (const { kind, text } of all) {
      if (kind !== wanted) continue;
      for (const [, scheme, wildcard, host, port] of text.matchAll(REMOTE)) {
        const name = host!.toLowerCase();
        if (NAMESPACES.has(name) || /(?:^|\.)\d+$/.test(name)) continue;
        const origin = `${scheme!.toLowerCase()}://${wildcard ? "*." : ""}${name}${port ?? ""}`;
        origins.add(origin);
        if (COMPANIONS[origin]) origins.add(COMPANIONS[origin]);
      }
    }
  }
  const list = [...origins];
  const kept = list.slice(0, MAX_ORIGINS);
  return {
    resourceDomains: kept.filter((origin) => origin.startsWith("https:")),
    connectDomains: kept,
    omitted: list.slice(MAX_ORIGINS),
  };
}
