// Reading a page file and embedding its local images, adapted from T3 Code's HtmlRender.ts (MIT).
// See THIRD_PARTY_NOTICES.md.
import { randomBytes } from "node:crypto";
import { constants, realpathSync } from "node:fs";
import { chmod, type FileHandle, mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  findLocalImages,
  findOrigins,
  findViewportHeight,
  IMAGE_TYPES,
  isImage,
  type RemoteOrigins,
  skipPreamble,
} from "./markup";

/** Pages cross a relay that refuses messages over 32 MiB, and phones have to load them. */
export const MAX_PAGE_BYTES = 10 * 1024 * 1024;
/** Each one is a few blocking calls, so a page naming thousands would stall the plugin. */
export const MAX_IMAGE_REFERENCES = 300;

/** A problem the agent can fix; its message is the tool's answer. */
export class PageError extends Error {}

const mib = (bytes: number) => `${(Math.ceil((bytes * 10) / 1048576) / 10).toFixed(1)} MiB`;

/** The spellings a page path or image reference may have on disk, in the order they are tried. */
function spellings(reference: string): string[] {
  if (/^file:/i.test(reference)) {
    try {
      return [fileURLToPath(reference)];
    } catch {
      return [];
    }
  }
  const literal = reference.replaceAll("\\\\", "\\");
  try {
    return [literal, decodeURIComponent(literal)];
  } catch {
    return [literal];
  }
}

/**
 * The file that reading `reference` (a path argument or an image reference) opens, with `..`,
 * encoding and symlinks resolved; undefined when nothing is read. Permission checks must judge this
 * path, never the text of the reference.
 */
export function resolveReference(reference: string): string | undefined {
  for (const file of spellings(reference)) {
    if (!path.isAbsolute(file)) continue;
    try {
      return realpathSync.native(file);
    } catch {
      // Not there under this spelling.
    }
  }
  return undefined;
}

/** A folder only this user can open, also when it existed before with wider access. */
export async function privateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
}

/**
 * Opens a resolved path and reads it through that one handle, so what was checked is what is read.
 * A pipe or device is refused without waiting on it, and a link put there since resolving fails.
 */
async function withRegularFile<T>(
  real: string,
  use: (handle: FileHandle, size: number) => Promise<T>,
): Promise<T | undefined> {
  // Windows has neither flag.
  const flags = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0);
  const handle = await open(real, flags).catch(() => undefined);
  if (!handle) return undefined;
  try {
    const info = await handle.stat();
    return info.isFile() ? await use(handle, info.size) : undefined;
  } finally {
    await handle.close();
  }
}

async function readPageFile(file: string): Promise<string> {
  if (!path.isAbsolute(file)) throw new PageError(`Pass an absolute path, not ${file}.`);
  // The resolved name counts, so a link called page.html cannot reach another kind of file.
  const real = resolveReference(file);
  if (real === undefined) {
    throw new PageError(`${file} does not exist. Write the file first, fix the path, or pass html.`);
  }
  const text = /\.html?$/i.test(real)
    ? await withRegularFile(real, (handle, size) => {
        if (size > MAX_PAGE_BYTES) {
          throw new PageError(`${file} is ${mib(size)}; a page must be at most ${mib(MAX_PAGE_BYTES)}.`);
        }
        return handle.readFile("utf8");
      })
    : undefined;
  if (text === undefined) throw new PageError(`${file} is not an .html file.`);
  const html = text.replace(/^\uFEFF/, "");
  if (!/^<(?:!doctype\s+html|html)[\s>]/i.test(skipPreamble(html, /\s+|<!--[\s\S]*?-->/y))) {
    throw new PageError(`${file} must start with <!doctype html> or <html>.`);
  }
  return html;
}

export async function readSource(input: { path?: string; html?: string }): Promise<string> {
  // Some models fill the argument they do not use with an empty string.
  const file = input.path?.trim() || undefined;
  const html = input.html?.trim() ? input.html : undefined;
  if ((file === undefined) === (html === undefined)) {
    throw new PageError("Pass exactly one of path or html.");
  }
  if (html !== undefined) {
    const bytes = Buffer.byteLength(html);
    if (bytes > MAX_PAGE_BYTES) {
      throw new PageError(`The page is ${mib(bytes)}; it must be at most ${mib(MAX_PAGE_BYTES)}.`);
    }
    return html;
  }
  return readPageFile(file!);
}

/** The bytes of an image file as base64, or undefined when the file is not an image. */
function readImage(real: string, reference: string): Promise<string | undefined> {
  return withRegularFile(real, async (handle, size) => {
    if (size > MAX_PAGE_BYTES) {
      throw new PageError(`${reference} is ${mib(size)}; use a smaller image.`);
    }
    const bytes = await handle.readFile();
    return isImage(bytes) ? bytes.toString("base64") : undefined;
  });
}

/** The image paths a page names, as far as they are few enough to read. */
export function imageReferences(html: string) {
  const found = findLocalImages(html);
  if (new Set(found.map((image) => image.path)).size > MAX_IMAGE_REFERENCES) {
    throw new PageError(
      `The page names more than ${MAX_IMAGE_REFERENCES} different local images. Use fewer.`,
    );
  }
  return found;
}

export interface PreparedPage {
  html: string;
  missingImages: string[];
  origins: RemoteOrigins;
}

/** Checks a page and embeds the local images it names. */
export async function preparePage(source: string): Promise<PreparedPage> {
  const unit = findViewportHeight(source);
  if (unit) {
    throw new PageError(
      `The page uses a viewport height unit (${unit}). The frame grows to fit the page, so that size would grow without end. Let content set the height, or use fixed pixel heights.`,
    );
  }
  const references = imageReferences(source);
  const images = new Map<string, string>();
  // By real path, so that many spellings of one file read it once.
  const files = new Map<string, string | undefined>();
  const missing = new Set<string>();
  let total = Buffer.byteLength(source);
  for (const { path: reference } of references) {
    let uri = images.get(reference);
    if (uri === undefined && !missing.has(reference)) {
      const real = resolveReference(reference);
      if (real !== undefined && !files.has(real)) files.set(real, await readImage(real, reference));
      const data = real === undefined ? undefined : files.get(real);
      if (data) {
        const extension = reference.slice(reference.lastIndexOf(".") + 1).toLowerCase();
        uri = `data:${IMAGE_TYPES[extension]};base64,${data}`;
        images.set(reference, uri);
      } else {
        missing.add(reference);
      }
    }
    total += uri?.length ?? 0;
    if (total > MAX_PAGE_BYTES) {
      throw new PageError(
        `With its images embedded the page is over ${mib(MAX_PAGE_BYTES)}. Use smaller images.`,
      );
    }
  }
  const parts: string[] = [];
  let at = 0;
  for (const { start, end, path: reference } of references) {
    const uri = images.get(reference);
    if (!uri) continue;
    parts.push(source.slice(at, start), uri);
    at = end;
  }
  parts.push(source.slice(at));
  return { html: parts.join(""), missingImages: [...missing], origins: findOrigins(source) };
}

export interface StoredPage {
  html: string;
  resourceDomains: string[];
  connectDomains: string[];
}

/** Shown pages, one JSON file each. The random ID appears only in the chat that shows the page. */
export class PageStore {
  constructor(private readonly dir: string) {}

  async save(page: StoredPage): Promise<string> {
    const id = randomBytes(16).toString("hex");
    await privateDir(this.dir);
    const file = path.join(this.dir, `${id}.json`);
    await writeFile(`${file}.tmp`, JSON.stringify(page), { mode: 0o600 });
    await rename(`${file}.tmp`, file);
    return id;
  }

  async load(id: string): Promise<StoredPage> {
    if (!/^[0-9a-f]{32}$/.test(id)) throw new Error("Unknown page.");
    const text = await readFile(path.join(this.dir, `${id}.json`), "utf8").catch(() => {
      throw new Error("This page is no longer stored on the host.");
    });
    return JSON.parse(text) as StoredPage;
  }
}
