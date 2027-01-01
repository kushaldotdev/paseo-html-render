import { once } from "node:events";
import { readdir, rm } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startMcpServer } from "../server/mcp";
import { CHROME, tempDir, toolDeps } from "./helpers";

let dir: string;
let server: Awaited<ReturnType<typeof startMcpServer>>;
let shown: ReturnType<typeof toolDeps>["shown"];
beforeAll(async () => {
  dir = await tempDir();
  const tools = toolDeps(dir);
  shown = tools.shown;
  server = await startMcpServer(dir, tools.deps);
});
afterAll(async () => {
  await server.close();
  await rm(dir, { recursive: true, force: true });
});

const post = (body: unknown, url = server.url("agent 1"), headers: Record<string, string> = {}) =>
  fetch(url, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
const call = async (method: string, params?: object) =>
  (await post({ jsonrpc: "2.0", id: 1, method, params })).json() as Promise<any>;

describe("protocol", () => {
  it("initializes, pings and lists both tools", async () => {
    expect((await call("initialize", { protocolVersion: "2025-03-26" })).result).toMatchObject({
      protocolVersion: "2025-03-26",
      capabilities: { tools: {} },
      serverInfo: { name: "paseo_html" },
    });
    expect((await call("ping")).result).toEqual({});
    const { tools } = (await call("tools/list")).result;
    expect(tools.map((tool: any) => tool.name)).toEqual(["html_preview", "html_render"]);
    expect(tools[0].description).toContain("pass any image block to image()");
    expect(tools[1].inputSchema).toMatchObject({ type: "object", required: ["title"] });
  });

  it("answers bad input with JSON-RPC errors", async () => {
    expect((await call("nope")).error.code).toBe(-32601);
    expect(((await (await post("{")).json()) as any).error.code).toBe(-32700);
    expect(((await (await post("null")).json()) as any).error.code).toBe(-32600);
  });

  it("accepts a notification without a reply", async () => {
    const response = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(response.status).toBe(202);
    expect(await response.text()).toBe("");
  });

  it("hides from a wrong token, another agent's token, a bad address and browsers", async () => {
    const url = server.url("agent 1");
    const wrong = url.replace(/.$/, (last) => (last === "0" ? "1" : "0"));
    const other = url.replace("agent%201", "agent%202");
    const bad = url.replace("agent%201", "%E0%A4%A");
    for (const address of [wrong, other, bad, url.slice(0, -1), `${url}/x`]) {
      expect((await post({ id: 1, method: "ping" }, address)).status).toBe(404);
    }
    expect((await post({ id: 1, method: "ping" }, url, { origin: "http://localhost" })).status).toBe(404);
  });

  it("allows only POST", async () => {
    const response = await fetch(server.url("agent 1"));
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });

  it("refuses an oversized body", async () => {
    const request = http.request(server.url("agent 1"), { method: "POST" });
    request.on("error", () => {});
    request.end(Buffer.alloc(26 * 1024 * 1024, "x"));
    const [response] = (await once(request, "response")) as [http.IncomingMessage];
    expect(response.statusCode).toBe(413);
    request.destroy();
    expect((await call("ping")).result).toEqual({});
  });
});

describe("tools/call", () => {
  it("turns bad arguments, tool failures and unknown tools into tool errors", async () => {
    for (const [params, text] of [
      [{ name: "html_render", arguments: { html: "<p>" } }, /title/],
      [{ name: "html_preview", arguments: {} }, /exactly one of path or html/],
      [{ name: "shell" }, /Unknown tool: shell/],
    ] as const) {
      const { result } = await call("tools/call", params);
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toMatch(text);
    }
  });

  it("shows a page for the calling agent", async () => {
    const { result } = await call("tools/call", { name: "html_render", arguments: { html: "<p>x</p>", title: "T" } });
    expect(result.content[0].text).toMatch(/^Shown to the user/);
    expect(shown.at(-1)).toMatchObject({ agentId: "agent 1", item: { title: "T" } });
  });

  it.skipIf(!CHROME)("returns the preview as text and an image (needs Chrome)", async () => {
    const { result } = await call("tools/call", { name: "html_preview", arguments: { html: "<p>x</p>", width: 360 } });
    expect(JSON.parse(result.content[0].text)).toMatchObject({ width: 360, consoleMessages: [] });
    expect(result.content[1]).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(Buffer.from(result.content[1].data, "base64").toString("latin1", 1, 4)).toBe("PNG");
  });
});

describe("limits and cancellation", () => {
  it("does not claim the tools only read", async () => {
    const { tools } = (await call("tools/list")).result;
    expect(tools.map((tool: any) => tool.annotations)).toEqual([
      { destructiveHint: false, idempotentHint: true, openWorldHint: true },
      { destructiveHint: false, idempotentHint: false, openWorldHint: true },
    ]);
  });

  it("takes a page near 10 MiB even when JSON doubles it", async () => {
    const html = '"\n'.repeat(4.9 * 1024 * 1024);
    const { result } = await call("tools/call", { name: "html_render", arguments: { html, title: "big" } });
    expect(result.content[0].text).toMatch(/^Shown to the user/);
  }, 60_000);

  it("neither saves nor shows a render the agent cancelled", async () => {
    const data = await tempDir();
    const tools = toolDeps(data, { chromePath: "/no/such/chrome" });
    let release!: () => void;
    let waiting = 0;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const settings = tools.deps.settings;
    tools.deps.settings = async () => {
      waiting += 1;
      await gate;
      return settings();
    };
    const own = await startMcpServer(data, tools.deps);
    const send = (body: object, agent = "a") =>
      fetch(own.url(agent), { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", ...body }) });
    const render = (id: unknown, title: string) =>
      send({ id, method: "tools/call", params: { name: "html_render", arguments: { html: "<p>", title } } });
    const calls = [render(7, "cancelled"), render("7", "kept")];
    await expect.poll(() => waiting).toBe(2);
    // Another agent's request number means nothing here.
    await send({ method: "notifications/cancelled", params: { requestId: "7" } }, "b");
    expect((await send({ method: "notifications/cancelled", params: { requestId: 7 } })).status).toBe(202);
    release();
    await Promise.all(calls);
    expect(tools.shown.map(({ item }) => item.title)).toEqual(["kept"]);
    expect(await readdir(path.join(data, "pages"))).toHaveLength(1);
    await own.close();
    await rm(data, { recursive: true, force: true });
  });
});

describe("address", () => {
  it("survives a restart, and moves when the port is taken", async () => {
    const data = await tempDir();
    const start = () => startMcpServer(data, toolDeps(data).deps);
    const first = await start();
    const url = first.url("a");
    await first.close();
    const second = await start();
    expect(second.url("a")).toBe(url);

    const third = await start();
    const moved = new URL(third.url("a"));
    expect(moved.port).not.toBe(new URL(url).port);
    expect(moved.pathname).toBe(new URL(url).pathname);
    expect((await post({ id: 1, method: "ping" }, moved.href)).status).toBe(200);
    await second.close();
    await third.close();
    await rm(data, { recursive: true, force: true });
  });
});
