// A small MCP server for the agents on this machine. Paseo's own plugin tools can only answer with
// text; MCP results can carry the screenshot, so the agent sees its page.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmod, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { z } from "zod";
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
import { privateDir } from "./pages";

export const MCP_SERVER_NAME = "paseo_html";
/** Room for the largest page once JSON has escaped it. */
const MAX_BODY_BYTES = 25 * 1024 * 1024;

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

const schema = (input: z.ZodType) => {
  const { $schema: _, ...rest } = z.toJSONSchema(input, { io: "input" }) as Record<string, unknown>;
  return rest;
};

const TOOLS = [
  {
    name: "html_preview",
    title: "Preview HTML",
    description: PREVIEW_DESCRIPTION,
    inputSchema: schema(previewInput),
    annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: "html_render",
    title: "Render HTML",
    description: RENDER_DESCRIPTION,
    inputSchema: schema(renderInput),
    annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
];

async function callTool(
  agentId: string,
  name: unknown,
  args: unknown,
  deps: ToolDeps,
  signal: AbortSignal,
): Promise<{ content: Content[]; isError?: boolean }> {
  try {
    if (name === "html_preview") {
      const result = await previewPage(previewInput.parse(args), deps, signal);
      return {
        content: [
          { type: "text", text: previewSummary(result) },
          // The desktop screenshot, then the phone's.
          ...[result.png, result.phone?.png].flatMap((png): Content[] =>
            png ? [{ type: "image", data: png.toString("base64"), mimeType: "image/png" }] : [],
          ),
        ],
      };
    }
    if (name === "html_render") {
      const text = await renderPage(agentId, renderInput.parse(args), deps, signal);
      return { content: [{ type: "text", text }] };
    }
    throw new Error(`Unknown tool: ${String(name)}`);
  } catch (error) {
    const text =
      error instanceof z.ZodError
        ? z.prettifyError(error)
        : error instanceof Error
          ? error.message
          : String(error);
    return { content: [{ type: "text", text }], isError: true };
  }
}

async function readBody(request: http.IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

interface Identity {
  secret: string;
  port: number;
}

/** Kept across reloads, so an agent that is already open keeps a working address. */
async function loadIdentity(file: string): Promise<Identity> {
  const saved = await readFile(file, "utf8")
    .then((text) => (JSON.parse(text) ?? {}) as Partial<Identity>)
    .catch(() => ({}) as Partial<Identity>);
  return {
    secret:
      typeof saved.secret === "string" && saved.secret.length === 64
        ? saved.secret
        : randomBytes(32).toString("hex"),
    port: Number.isInteger(saved.port) ? saved.port! : 0,
  };
}

const listen = (server: http.Server, port: number) =>
  new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

export async function startMcpServer(dataDir: string, deps: ToolDeps) {
  const file = path.join(dataDir, "mcp.json");
  const identity = await loadIdentity(file);
  const token = (agentId: string) =>
    createHmac("sha256", identity.secret).update(agentId).digest("hex");

  const server = http.createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      console.error("MCP request failed:", error);
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
  });

  /** Tool calls in progress, so that a cancellation can stop one. */
  const calls = new Map<string, AbortController>();
  const callKey = (agentId: string, id: unknown) => JSON.stringify([agentId, id]);

  async function handle(request: http.IncomingMessage, response: http.ServerResponse) {
    const [, agentPart = "", given = ""] = /^\/mcp\/([^/]+)\/([0-9a-f]{64})$/.exec(request.url ?? "") ?? [];
    let agentId = "";
    try {
      agentId = decodeURIComponent(agentPart);
    } catch {
      // A malformed address is as unknown as a wrong one.
    }
    // Browsers always send Origin here; agents never do.
    if (
      !agentId ||
      request.headers.origin !== undefined ||
      !timingSafeEqual(Buffer.from(given), Buffer.from(token(agentId)))
    ) {
      response.writeHead(404).end();
      return;
    }
    if (request.method !== "POST") {
      response.writeHead(405, { allow: "POST" }).end();
      return;
    }
    const body = await readBody(request);
    if (body === undefined) {
      response.writeHead(413, { connection: "close" }).end();
      return;
    }
    const send = (value: unknown) =>
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
    let message: { id?: string | number; method?: string; params?: Record<string, unknown> };
    try {
      message = JSON.parse(body) as typeof message;
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    if (typeof message !== "object" || message === null) {
      send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } });
      return;
    }
    if (message.id === undefined || message.id === null) {
      if (message.method === "notifications/cancelled") {
        calls.get(callKey(agentId, message.params?.requestId))?.abort();
      }
      response.writeHead(202).end();
      return;
    }
    const reply = (result: unknown) => send({ jsonrpc: "2.0", id: message.id, result });
    switch (message.method) {
      case "initialize":
        return void reply({
          protocolVersion: message.params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: MCP_SERVER_NAME, version: "0.1.0" },
        });
      case "ping":
        return void reply({});
      case "tools/list":
        return void reply({ tools: TOOLS });
      case "tools/call": {
        const controller = new AbortController();
        response.on("close", () => controller.abort());
        const { name, arguments: args } = message.params ?? {};
        const key = callKey(agentId, message.id);
        calls.set(key, controller);
        try {
          return void reply(await callTool(agentId, name, args ?? {}, deps, controller.signal));
        } finally {
          if (calls.get(key) === controller) calls.delete(key);
        }
      }
      default:
        send({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32601, message: `Method not found: ${message.method}` },
        });
    }
  }

  await listen(server, identity.port).catch((error: unknown) => {
    if (identity.port === 0) throw error;
    return listen(server, 0);
  });
  const { port } = server.address() as AddressInfo;
  await privateDir(dataDir);
  await writeFile(file, JSON.stringify({ ...identity, port }), { mode: 0o600 });
  await chmod(file, 0o600);

  return {
    url: (agentId: string) =>
      `http://127.0.0.1:${port}/mcp/${encodeURIComponent(agentId)}/${token(agentId)}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
