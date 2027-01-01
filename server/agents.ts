import { createHash, randomBytes } from "node:crypto";
import { readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type AgentToolDefinition, defineAgentTool } from "@getpaseo/plugin/server";
import type { Preferences } from "../shared/contract";
import { findOrigins } from "./markup";
import { imageReferences, privateDir, readSource, resolveReference } from "./pages";
import {
  PREVIEW_DESCRIPTION,
  previewInput,
  previewPage,
  previewSummary,
  RENDER_DESCRIPTION,
  renderInput,
  renderPage,
  type ToolDeps,
} from "./tools";

export const PARENT_LABEL = "paseo.parent-agent-id";

export const INSTRUCTIONS = [
  "You can show live HTML pages in this chat with the html_preview and html_render tools (if only their names are listed, look them up first).",
  "Use them without being asked when a page explains better than text: charts, diagrams, UI mockups, visual comparisons and interactive explanations.",
  "When asked to draw, chart, diagram or visualise something, use a page, not Mermaid or ASCII art, unless that format is asked for or it belongs in a file.",
  "Don't use them for short answers, simple tables, progress updates, or when the user or project asked for a set format.",
  "Preview first, fix what the screenshot or console shows is wrong, then render.",
  "After html_render, always finish with a short sentence, such as the main takeaway, without describing or repeating the page.",
].join(" ");

/** What an agent gets when its session opens. */
export function agentAccess(
  request: {
    background: boolean;
    purpose: string;
    labels: Readonly<Record<string, string>>;
  },
  preferences: Preferences,
): { tools: boolean; instructions: boolean } {
  const child = Boolean(request.labels[PARENT_LABEL]);
  const tools =
    preferences.mode !== "off" &&
    !request.background &&
    request.purpose !== "history" &&
    (!child || preferences.includeChildAgents);
  return { tools, instructions: tools && preferences.mode === "auto" };
}

const KEPT_PREVIEWS = 5;
const PREVIEW_FILE = /^(preview-\d+-[0-9a-f]+)(?:-phone)?\.png$/;

/** For providers without MCP: the same tools, with the screenshot saved for the agent to open. */
export function plainTools(dir: string, deps: ToolDeps): AgentToolDefinition[] {
  return [
    defineAgentTool({
      name: "html_preview",
      title: "Preview HTML",
      description: `${PREVIEW_DESCRIPTION} The screenshots are saved as PNG files; open them to look at the page.`,
      input: previewInput,
      async execute(input, { agent, signal }) {
        const result = await previewPage(input, deps, signal);
        // Hashed, so that no agent ID can name a path.
        const folder = path.join(dir, createHash("sha256").update(agent.id).digest("hex").slice(0, 32));
        await privateDir(dir);
        await privateDir(folder);
        const name = `preview-${Date.now()}-${randomBytes(8).toString("hex")}`;
        const save = async (file: string, png: Buffer) => {
          await writeFile(file, png, { mode: 0o600, flag: "wx" });
          return file;
        };
        const file = await save(path.join(folder, `${name}.png`), result.png);
        const phone = result.phone?.png && (await save(path.join(folder, `${name}-phone.png`), result.phone.png));
        // A preview's screenshots are kept or removed together.
        const saved = (await readdir(folder)).filter((entry) => PREVIEW_FILE.test(entry));
        const previews = [...new Set(saved.map((entry) => entry.replace(PREVIEW_FILE, "$1")))].sort();
        const old = new Set(previews.slice(0, -KEPT_PREVIEWS));
        for (const entry of saved) {
          if (old.has(entry.replace(PREVIEW_FILE, "$1"))) await rm(path.join(folder, entry), { force: true });
        }
        const files = phone
          ? `Screenshots: ${file} (desktop) and ${phone} (phone). Open both before you render.`
          : `Screenshot: ${file}. Open it before you render.`;
        return { text: `${previewSummary(result)}\n${files}` };
      },
    }),
    defineAgentTool({
      name: "html_render",
      title: "Render HTML",
      description: RENDER_DESCRIPTION,
      input: renderInput,
      execute: async (input, { agent, signal }) => ({
        text: await renderPage(agent.id, input, deps, signal),
      }),
    }),
  ];
}

const TOOL_NAME = /^(?:mcp__)?(?:paseo_html|paseo)(?:__|\.|_)html_preview$/;

function inside(real: string, roots: string[]): boolean {
  return roots.some((root) => {
    const relative = path.relative(root, real);
    return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  });
}

/**
 * Whether a permission request is for html_preview, only reads files in the agent's folder or the
 * temp folder and, when remote content is on, names no other site: a URL can carry data out.
 * Anything else, including a file that cannot be resolved, is left for the user.
 */
export async function isRoutineCall(
  request: { name: string; mcp?: { server: string; tool: string }; input?: unknown },
  cwd: string,
  allowRemote = true,
): Promise<boolean> {
  // Never html_render: a shown page can still navigate itself or use WebRTC to send data out.
  const named = request.mcp
    ? request.mcp.server === "paseo_html" && request.mcp.tool === "html_preview"
    : TOOL_NAME.test(request.name);
  if (!named || typeof request.input !== "object" || request.input === null) return false;
  const input = request.input as { path?: string; html?: string };
  try {
    // The same reading and resolving the tools do, so what is judged is what would be opened.
    const source = await readSource(input);
    if (allowRemote && findOrigins(source).connectDomains.length > 0) return false;
    const roots = [cwd, tmpdir()].flatMap((root) => resolveReference(root) ?? []);
    const read = new Set(imageReferences(source).map((image) => image.path));
    const page = input.path?.trim();
    if (page) read.add(page);
    return [...read].every((reference) => {
      const real = resolveReference(reference);
      return real !== undefined && inside(real, roots);
    });
  } catch {
    return false;
  }
}
