import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { findBrowser } from "../server/browser";
import { PageStore } from "../server/pages";
import type { ToolDeps } from "../server/tools";
import type { PageItem, Preferences, ViewerTheme } from "../shared/contract";

export const CHROME = await findBrowser("").catch(() => undefined);
if (!CHROME) console.warn("Browser tests skipped: no Chrome or Chromium found (set CHROME_PATH).");

/** A 1x1 PNG. */
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpu3QAAAABJRU5ErkJggg==",
  "base64",
);

export const tempDir = () => mkdtemp(path.join(tmpdir(), "phr-test-"));

export async function tempFile(dir: string, name: string, data: string | Buffer) {
  const file = path.join(dir, name);
  await writeFile(file, data);
  return file;
}

export const pngSize = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];

export function toolDeps(
  dir: string,
  preferences: Partial<Preferences> = {},
  theme?: ViewerTheme,
) {
  const shown: Array<{ agentId: string; item: PageItem }> = [];
  const deps: ToolDeps = {
    store: new PageStore(path.join(dir, "pages")),
    settings: async () => ({
      mode: "auto",
      includeChildAgents: false,
      allowRemote: true,
      chromePath: "",
      ...preferences,
    }),
    viewerTheme: () => theme,
    async append(agentId, item) {
      shown.push({ agentId, item });
    },
  };
  return { deps, shown };
}
