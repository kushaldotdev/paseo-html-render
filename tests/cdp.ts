// A browser with real presses and keys, which capturePage does not offer.
import { type ChildProcess, spawn } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Readable, Writable } from "node:stream";
import { CHROME, tempDir } from "./helpers";

type Result = Record<string, any>;

export async function openBrowser() {
  const dir = await tempDir();
  const child: ChildProcess = spawn(
    CHROME!,
    [
      "--headless=new",
      "--password-store=basic",
      "--use-mock-keychain",
      "--remote-debugging-pipe",
      "--no-first-run",
      "--disable-gpu",
      // Keeps a sandboxed frame in the page's process, so that one session sees its console.
      "--disable-features=IsolateSandboxedIframes",
      ...(process.env.PASEO_HTML_RENDER_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
      `--user-data-dir=${path.join(dir, "profile")}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  const pending = new Map<number, (message: Result) => void>();
  const logs: string[] = [];
  let id = 0;
  let text = "";
  let loaded = () => {};
  (child.stdio[4] as Readable).setEncoding("utf8").on("data", (chunk: string) => {
    const parts = (text + chunk).split("\0");
    text = parts.pop()!;
    for (const part of parts) {
      const message = JSON.parse(part) as Result;
      if (message.id !== undefined) pending.get(message.id)?.(message);
      else if (message.method === "Page.loadEventFired") loaded();
      else if (message.method === "Runtime.consoleAPICalled") {
        logs.push(String(message.params.args[0]?.value));
      } else if (message.method === "Log.entryAdded") logs.push(message.params.entry.text);
    }
  });
  let session: string | undefined;
  const send = (method: string, params: Result = {}) =>
    new Promise<Result>((resolve, reject) => {
      pending.set(++id, (message) =>
        message.error ? reject(new Error(message.error.message)) : resolve(message.result),
      );
      (child.stdio[3] as Writable).write(`${JSON.stringify({ id, method, params, sessionId: session })}\0`);
    });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  session = (await send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");

  const settle = () => new Promise((resolve) => setTimeout(resolve, 150));
  const evaluate = async (expression: string) =>
    (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result.value;
  return {
    logs,
    send,
    settle,
    evaluate,
    /** Loads a document, and empties the log. */
    async load(html: string) {
      const file = path.join(dir, "page.html");
      await writeFile(file, html);
      const done = new Promise<void>((resolve) => (loaded = resolve));
      logs.length = 0;
      await send("Page.navigate", { url: pathToFileURL(file).href });
      await done;
      await settle();
    },
    async click(x: number, y: number) {
      for (const type of ["mousePressed", "mouseReleased"]) {
        await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
      }
      await settle();
    },
    async key(key: string) {
      const codes: Record<string, number> = { Enter: 13, ArrowLeft: 37, ArrowRight: 39 };
      const params = { key, code: key, windowsVirtualKeyCode: codes[key] };
      await send("Input.dispatchKeyEvent", { type: "keyDown", ...params, ...(key === "Enter" ? { text: "\r" } : {}) });
      await send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
      await settle();
    },
    async close() {
      await send("Browser.close").catch(() => {});
      child.kill("SIGKILL");
      await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}
export type TestBrowser = Awaited<ReturnType<typeof openBrowser>>;

/**
 * A host page with `page` in a sandboxed frame at its top left, as in Paseo. It logs what the page
 * posts as JSON, keeps it in `got`, and posts to the page with `post(value)`.
 */
export const framed = (page: string, { sandbox = "allow-scripts", width = 400, height = 300 } = {}) =>
  `<!doctype html><body style="margin:0"><div id="box" style="position:relative;overflow:hidden;width:${width}px;height:${height}px"><div id="scaled" style="position:absolute;left:0;top:0;width:100%;height:100%;transform-origin:top left"><iframe id="frame" sandbox="${sandbox}" style="display:block;border:0;width:100%;height:100%"></iframe></div></div>
<script>
var got=[];
addEventListener("message",function(event){if(event.source===frame.contentWindow){got.push(event.data);console.log(JSON.stringify(event.data))}});
function post(value){frame.contentWindow.postMessage(value,"*")}
frame.srcdoc=${JSON.stringify(page).replaceAll("<", "\\u003c")};
</script>`;
