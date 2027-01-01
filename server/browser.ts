// Drives a headless Chrome over its debugging pipe. The approach, the Chrome flags and the console
// handling are adapted from T3 Code's headlessChrome.ts (MIT). See THIRD_PARTY_NOTICES.md.
import { type ChildProcess, spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { COLUMN_WIDTH, type ViewerTheme } from "../shared/contract";
import { DEFAULT_THEMES, rgb, themeVariables } from "../shared/theme";
import { type FaintText, findFaintText } from "./faint-text";
import { findOwnBox, type OwnBox } from "./own-box";
import { findPhoneProblems, phoneNotes } from "./phone-check";
import { findWidthCap, WIDE_WIDTH, type WidthCap } from "./width-cap";
import { type Network, startPublicProxy } from "./public-proxy";

export interface ConsoleMessage {
  level: "log" | "info" | "warning" | "error";
  text: string;
}

const PAGE_ORIGIN = "http://paseo-page.localhost";
const PAGE_URL = `${PAGE_ORIGIN}/page.html`;
const VIEWPORT_HEIGHT = 800;
const MAX_CAPTURE_HEIGHT = 4000;
/** A phone preview also loads the page at the first, and looks for overflow at both. */
export const PHONE_WIDTHS = [360, 320] as const;
// About 750 image tokens at 360 px, and short enough that models do not scale it down.
export const MAX_PHONE_CAPTURE_HEIGHT = 1560;
const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 500;
// Waiting for slow files must end well before the whole page's time limit. A measurement loads
// three pages in turn on each of its tabs, so it waits less for each.
const CAPTURE_LOAD_WAIT_MS = 10_000;
const MEASURE_LOAD_WAIT_MS = 3_000;
const PAGE_TIMEOUT_MS = 25_000;
/** A full-size screenshot is well under this; a page that logs more than it fails its preview. */
const MAX_CDP_MESSAGE_BYTES = 64 * 1024 * 1024;
export const MEASURE_WIDTHS = [320, 360, 390, 430, 520, 640, 728, COLUMN_WIDTH, 1000];

export class BrowserError extends Error {}

const NAMES = [
  "google-chrome",
  "google-chrome-stable",
  "chromium",
  "chromium-browser",
  "chrome",
  "brave-browser",
  "microsoft-edge",
];

async function isExecutable(file: string) {
  return access(file, constants.X_OK).then(
    async () => (await stat(file)).isFile(),
    () => false,
  );
}

async function playwrightBrowsers(): Promise<string[]> {
  const root =
    process.env.PLAYWRIGHT_BROWSERS_PATH ||
    (process.platform === "darwin"
      ? path.join(homedir(), "Library/Caches/ms-playwright")
      : process.platform === "win32"
        ? path.join(process.env.LOCALAPPDATA ?? "", "ms-playwright")
        : path.join(homedir(), ".cache/ms-playwright"));
  const builds = (await readdir(root).catch(() => []))
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));
  return builds.flatMap((build) =>
    [
      "chrome-linux64/chrome",
      "chrome-linux/chrome",
      "chrome-win64/chrome.exe",
      "chrome-win/chrome.exe",
      "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
      "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
    ].map((file) => path.join(root, build, file)),
  );
}

/** The browser the user set, or the first Chromium-based one on this machine. */
export async function findBrowser(configured: string): Promise<string> {
  const wanted = configured.trim() || process.env.CHROME_PATH?.trim();
  if (wanted) {
    if (await isExecutable(wanted)) return wanted;
    throw new BrowserError(`The configured browser is not an executable file: ${wanted}`);
  }
  const candidates = (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean)
    .flatMap((dir) => NAMES.map((name) => path.join(dir, name)));
  if (process.platform === "darwin") {
    for (const app of ["Google Chrome", "Chromium", "Brave Browser", "Microsoft Edge"]) {
      candidates.push(`/Applications/${app}.app/Contents/MacOS/${app}`);
    }
  }
  if (process.platform === "win32") {
    candidates.length = 0;
    for (const root of ["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"]) {
      const base = process.env[root];
      if (!base) continue;
      candidates.push(path.join(base, "Google/Chrome/Application/chrome.exe"));
      candidates.push(path.join(base, "Microsoft/Edge/Application/msedge.exe"));
    }
  }
  for (const file of [...candidates, ...(await playwrightBrowsers())]) {
    if (await isExecutable(file)) return file;
  }
  throw new BrowserError("No Chrome or Chromium was found on the machine that runs Paseo.");
}

type Params = Record<string, unknown>;

interface Message {
  id?: number;
  method?: string;
  sessionId?: string;
  params?: Params;
  result?: Params;
  error?: { message: string };
}

/** One browser process. Rejects everything pending when the process ends. */
class Browser {
  private nextId = 0;
  private readonly pending = new Map<
    number,
    { resolve(value: Params): void; reject(error: Error): void }
  >();
  readonly listeners = new Map<string, (method: string, params: Params) => void>();
  private ended: BrowserError | undefined;
  private stderr = "";
  private readonly closed: Promise<unknown>;
  private fail!: (error: BrowserError) => void;
  /** Rejects when the browser can no longer be used. */
  readonly failed = new Promise<never>((_, reject) => {
    this.fail = reject;
  });

  constructor(private readonly child: ChildProcess) {
    this.failed.catch(() => {});
    this.closed = new Promise((resolve) => child.once("close", resolve));
    child.stderr?.on("data", (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk.toString()).slice(-1500);
    });
    let partial: Buffer[] = [];
    let size = 0;
    const output = child.stdio[4] as Readable;
    output.on("data", (chunk: Buffer) => {
      if (this.ended) return;
      try {
        let start = 0;
        for (let end = chunk.indexOf(0); end !== -1; end = chunk.indexOf(0, start)) {
          partial.push(chunk.subarray(start, end));
          this.receive(JSON.parse(Buffer.concat(partial).toString("utf8")) as Message);
          partial = [];
          size = 0;
          start = end + 1;
        }
        if (start < chunk.length) {
          partial.push(chunk.subarray(start));
          size += chunk.length - start;
        }
        if (size > MAX_CDP_MESSAGE_BYTES) {
          partial = [];
          this.end("The page produced too much output, such as a huge console message.");
        }
      } catch (error) {
        partial = [];
        this.end(`The browser sent something unreadable: ${(error as Error).message}`);
      }
    });
    (child.stdio[3] as Writable).on("error", () => {});
    output.on("error", () => {});
    child.once("error", (error) => this.end(`The browser could not start: ${error.message}`));
    child.once("close", (code, signal) =>
      this.end(
        `The browser exited (${signal ?? `code ${code}`}). ${this.stderr.trim().split("\n").slice(-4).join("\n")}`.trim(),
      ),
    );
  }

  private end(message: string) {
    this.ended ??= new BrowserError(message);
    this.fail(this.ended);
    for (const { reject } of this.pending.values()) reject(this.ended);
    this.pending.clear();
  }

  private receive(message: Message) {
    if (message.id !== undefined) {
      const waiter = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) waiter?.reject(new BrowserError(message.error.message));
      else waiter?.resolve(message.result ?? {});
    } else if (message.sessionId && message.method) {
      this.listeners.get(message.sessionId)?.(message.method, message.params ?? {});
    }
  }

  send(method: string, params: Params = {}, sessionId?: string): Promise<Params> {
    if (this.ended) return Promise.reject(this.ended);
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      (this.child.stdio[3] as Writable).write(
        `${JSON.stringify({ id, method, params, sessionId })}\0`,
      );
    });
  }

  /** Kills the browser and whatever it started, such as the real browser behind a wrapper script. */
  private kill() {
    const { pid } = this.child;
    if (!pid) return;
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(pid), "/t", "/f"], { stdio: "ignore" }).on("error", () => {});
      return;
    }
    try {
      // The whole process group.
      process.kill(-pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }

  async close() {
    if (!this.child.pid) return;
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms);
        void this.closed.then(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    if (this.child.exitCode === null && this.child.signalCode === null) {
      void this.send("Browser.close").catch(() => {});
      await wait(2000);
    }
    this.kill();
    // Anything that escaped the group could still hold the pipes open.
    for (const stream of this.child.stdio) stream?.destroy();
    await wait(2000);
  }
}

interface RemoteObject {
  type?: string;
  value?: unknown;
  description?: string;
}

const describe = (value: RemoteObject) =>
  typeof value.value === "string"
    ? value.value
    : (value.description ?? (value.value === undefined ? value.type : JSON.stringify(value.value)));

/** Fills `%s` style placeholders the way a console does; `%c` only styles, so it is dropped. */
export function consoleText(args: RemoteObject[]): string {
  const rest = [...args];
  if (typeof rest[0]?.value !== "string") return rest.map(describe).join(" ");
  const format = rest.shift()!.value as string;
  const text = format.replace(/%([%sdifoOc])/g, (token, kind: string) => {
    if (kind === "%") return "%";
    if (rest.length === 0) return token;
    const value = rest.shift()!;
    return kind === "c" ? "" : String(describe(value));
  });
  return [text, ...rest.map(describe)].join(" ");
}

function readConsole(method: string, params: Params): ConsoleMessage | undefined {
  if (method === "Runtime.consoleAPICalled") {
    const type = String(params.type);
    if (/^(?:clear|startGroup|startGroupCollapsed|endGroup|profile|profileEnd)$/.test(type)) return;
    const level =
      type === "error" || type === "assert"
        ? "error"
        : type === "warning" || type === "info"
          ? type
          : "log";
    return { level, text: consoleText((params.args ?? []) as RemoteObject[]) };
  }
  if (method === "Runtime.exceptionThrown") {
    const details = params.exceptionDetails as {
      text: string;
      lineNumber?: number;
      exception?: RemoteObject;
    };
    const thrown = details.exception ? String(describe(details.exception)) : "";
    return {
      level: "error",
      text: details.exception?.description ? thrown : `${details.text} ${thrown}`.trim(),
    };
  }
  if (method === "Log.entryAdded") {
    const entry = params.entry as { level: string; text: string; url?: string };
    if (entry.level !== "error" && entry.level !== "warning") return;
    // Logged for every press of a submit button, though the page's submit handlers do run.
    if (entry.text.startsWith("Blocked form submission")) return;
    const text = entry.url && !entry.url.startsWith(PAGE_URL) ? `${entry.text} ${entry.url}` : entry.text;
    return { level: entry.level, text };
  }
  return undefined;
}

const SETTLE =
  "document.fonts.ready.then(()=>new Promise((done)=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))))";
const HEIGHT =
  "(()=>{const root=document.documentElement;return root.scrollHeight>root.clientHeight?root.scrollHeight:root.getBoundingClientRect().height})()";

const MAX_IMAGE_REQUESTS = 500;

/** Notes the HTTPS origins that served images, with those that redirected to them. */
function imageOrigins(into: Set<string>) {
  const chains = new Map<string, string[]>();
  return (method: string, params: Params) => {
    const { requestId, type, request, response } = params as {
      requestId: string;
      type?: string;
      request?: { url: string };
      response?: { status: number };
    };
    if (type !== "Image") return;
    if (method === "Network.requestWillBeSent") {
      // A redirect is sent again under the same ID.
      const chain = chains.get(requestId);
      if (chain) chain.push(request!.url);
      else if (chains.size < MAX_IMAGE_REQUESTS) chains.set(requestId, [request!.url]);
    } else if (method === "Network.responseReceived" && response!.status < 400) {
      for (const url of chains.get(requestId) ?? []) {
        if (url.startsWith("https:")) into.add(new URL(url).origin);
      }
    }
  };
}

async function openPage(
  browser: Browser,
  width: number,
  appearance: "light" | "dark",
  loadWaitMs: number,
  /** Told of each image request, if the page's images may load from anywhere. */
  onImage?: (url: string) => void,
  /** Filled with where images came from, if given. */
  images?: Set<string>,
  /**
   * A window of its own, for a page looked at while others are: a tab behind another draws no
   * frames, so it would never give up its screenshot. It costs some time.
   */
  newWindow = false,
) {
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", newWindow });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const session = String(sessionId);
  const messages: ConsoleMessage[] = [];
  let omitted = 0;
  let networkChanged = false;
  let html = "";
  let loaded = () => {};
  const send = (method: string, params?: Params) => browser.send(method, params, session);
  const noteImage = images && imageOrigins(images);
  browser.listeners.set(session, (method, params) => {
    if (method.startsWith("Network.")) return noteImage?.(method, params);
    if (method === "Page.loadEventFired") return loaded();
    if (method === "Fetch.requestPaused") {
      const { requestId, request, resourceType } = params as {
        requestId: string;
        request: { url: string };
        resourceType: string;
      };
      // Paused so that the proxy hears of the host before the browser connects to it.
      if (onImage && resourceType === "Image" && request.url.startsWith("https:")) {
        onImage(request.url);
        void send("Fetch.continueRequest", { requestId }).catch(() => {});
        return;
      }
      const mine = request.url.split("#", 1)[0] === PAGE_URL;
      void send(
        mine ? "Fetch.fulfillRequest" : "Fetch.failRequest",
        mine
          ? {
              requestId,
              responseCode: 200,
              // The same sandbox as Paseo's frame: scripts only, in an origin of its own.
              responseHeaders: [
                { name: "Content-Type", value: "text/html; charset=utf-8" },
                { name: "Content-Security-Policy", value: "sandbox allow-scripts" },
                { name: "Referrer-Policy", value: "no-referrer" },
              ],
              body: Buffer.from(html, "utf8").toString("base64"),
            }
          : // Aborting leaves the page on screen; other reasons replace it with an error page.
            { requestId, errorReason: "Aborted" },
      ).catch(() => {});
      return;
    }
    const message = readConsole(method, params);
    if (!message) return;
    if (method === "Log.entryAdded" && message.text.includes("net::ERR_NETWORK_CHANGED")) networkChanged = true;
    if (messages.length >= MAX_MESSAGES) {
      omitted += 1;
      return;
    }
    const text = message.text.replaceAll(PAGE_URL, "page.html");
    messages.push({
      level: message.level,
      text: text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS)}…` : text,
    });
  });
  await Promise.all([
    send("Page.enable"),
    send("Runtime.enable"),
    ...(images ? [send("Network.enable")] : []),
    send("Log.enable"),
    send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: appearance }],
    }),
    // WebRTC could resolve names outside the proxy.
    send("Page.addScriptToEvaluateOnNewDocument", {
      source: "delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection;",
    }),
    // Serves the page, and refuses every other document so the page cannot navigate away.
    send("Fetch.enable", {
      patterns: [
        { urlPattern: `${PAGE_ORIGIN}/*` },
        { urlPattern: "*", resourceType: "Document" },
        ...(onImage ? [{ urlPattern: "https://*", resourceType: "Image" }] : []),
      ],
    }),
    send("Emulation.setDeviceMetricsOverride", {
      width,
      height: VIEWPORT_HEIGHT,
      deviceScaleFactor: 1,
      mobile: false,
    }),
  ]);
  return {
    async load(document: string, reloads = 2): Promise<number> {
      html = document;
      networkChanged = false;
      let timer: NodeJS.Timeout | undefined;
      const done = new Promise<boolean>((resolve) => {
        loaded = () => resolve(true);
        timer = setTimeout(() => resolve(false), loadWaitMs);
      });
      const { errorText } = await send("Page.navigate", { url: PAGE_URL });
      if (errorText) throw new BrowserError(`The page could not be opened: ${String(errorText)}`);
      const complete = await done;
      if (!complete) {
        messages.push({
          level: "warning",
          text: `The page was still loading after ${loadWaitMs / 1000} seconds; a remote file may be slow or missing.`,
        });
        // A pending style sheet holds back every frame, so there would be nothing to screenshot.
        await send("Page.stopLoading");
      }
      clearTimeout(timer);
      await send("Runtime.evaluate", { expression: SETTLE, awaitPromise: true });
      // Chrome drops its requests when this machine's network changes, as when a container starts.
      // That says nothing about the page, so it is loaded again, twice at most.
      if (networkChanged && reloads > 0) {
        messages.length = 0;
        omitted = 0;
        return this.load(document, reloads - 1);
      }
      const { result } = await send("Runtime.evaluate", { expression: HEIGHT, returnByValue: true });
      return Math.max(1, Math.ceil(Number((result as RemoteObject).value) || 0));
    },
    async screenshot(height: number): Promise<Buffer> {
      const { data } = await send("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width, height, scale: 1 },
      });
      return Buffer.from(String(data), "base64");
    },
    /** What shows behind a see-through page: in the app, the chat. */
    async backdrop(theme: ViewerTheme) {
      const [r, g, b] =
        rgb(themeVariables(theme)["--background"]!) ?? rgb(DEFAULT_THEMES[appearance].colors.surface0)!;
      await send("Emulation.setDefaultBackgroundColorOverride", { color: { r, g, b, a: 1 } });
    },
    phoneProblems: () => findPhoneProblems(send),
    /** Widens the page and leaves it so, so it is looked at for nothing else afterwards. */
    async widthCap() {
      await send("Emulation.setDeviceMetricsOverride", {
        width: WIDE_WIDTH,
        height: VIEWPORT_HEIGHT,
        deviceScaleFactor: 1,
        mobile: false,
      });
      return findWidthCap(send);
    },
    faintText: (theme: ViewerTheme) => findFaintText(send, theme),
    ownBox: (theme: ViewerTheme) => findOwnBox(send, theme),
    messages: (): ConsoleMessage[] =>
      omitted === 0
        ? messages
        : [...messages, { level: "warning", text: `${omitted} more console messages were omitted.` }],
    async close() {
      browser.listeners.delete(session);
      await browser.send("Target.closeTarget", { targetId }).catch(() => {});
    },
  };
}

const MAX_BROWSERS = 2;
let running = 0;
const queue: Array<() => void> = [];
/** Every preview and measurement not yet cleaned up. */
const live = new Map<AbortController, Promise<unknown>>();

/** Cancels all browser work and waits until no process or profile is left. */
export async function stopBrowsers(): Promise<void> {
  for (const controller of live.keys()) controller.abort();
  await Promise.allSettled(live.values());
}

function withBrowser<T>(
  executable: string,
  signal: AbortSignal | undefined,
  run: (browser: Browser) => Promise<T>,
  network?: Network,
): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  if (signal?.aborted) cancel();
  const work = useBrowser(executable, controller.signal, run, network).finally(() => {
    signal?.removeEventListener("abort", cancel);
    live.delete(controller);
  });
  live.set(controller, work);
  return work;
}

async function useBrowser<T>(
  executable: string,
  signal: AbortSignal,
  run: (browser: Browser) => Promise<T>,
  network: Network | undefined,
): Promise<T> {
  if (running >= MAX_BROWSERS) await new Promise<void>((resolve) => queue.push(resolve));
  else running += 1;
  let profile: string | undefined;
  let proxy: Awaited<ReturnType<typeof startPublicProxy>> | undefined;
  let browser: Browser | undefined;
  let timer: NodeJS.Timeout | undefined;
  let abort: (() => void) | undefined;
  try {
    if (signal.aborted) throw new BrowserError("The preview was cancelled.");
    profile = await mkdtemp(path.join(tmpdir(), "paseo-html-render-"));
    proxy = await startPublicProxy(network);
    const child = spawn(
      executable,
      [
        "--headless=new",
        // A fresh profile must not wait on the OS keyring, which stalls navigation.
        "--password-store=basic",
        "--use-mock-keychain",
        "--remote-debugging-pipe",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-gpu",
        "--hide-scrollbars",
        "--mute-audio",
        "--block-new-web-contents",
        `--proxy-server=socks5://127.0.0.1:${proxy.port}`,
        // Names are resolved by the proxy alone, never looked up here.
        "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
        // Loopback would otherwise skip the proxy.
        "--proxy-bypass-list=<-loopback>",
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
        ...(process.env.PASEO_HTML_RENDER_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
        `--user-data-dir=${path.join(profile, "profile")}`,
        "about:blank",
      ],
      {
        stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
        // A process group of its own, so that all of it can be killed. Chrome still exits if this
        // process dies, because its debugging pipe closes.
        detached: process.platform !== "win32",
      },
    );
    browser = new Browser(child);
    const stopped = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new BrowserError(
              `The page did not finish within ${PAGE_TIMEOUT_MS / 1000} seconds. A script may be stuck in an endless loop, or a remote file is very slow to load.`,
            ),
          ),
        PAGE_TIMEOUT_MS,
      );
      abort = () => reject(new BrowserError("The preview was cancelled."));
      signal.addEventListener("abort", abort, { once: true });
      // It may have fired while the profile and proxy were being set up.
      if (signal.aborted) abort();
    });
    return await Promise.race([run(browser), browser.failed, stopped]);
  } finally {
    clearTimeout(timer);
    if (abort) signal.removeEventListener("abort", abort);
    await browser?.close();
    proxy?.close();
    if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    const next = queue.shift();
    if (next) next();
    else running -= 1;
  }
}

export interface Capture {
  png: Buffer;
  contentHeight: number;
  capturedHeight: number;
  consoleMessages: ConsoleMessage[];
  unreadableText?: FaintText;
  ownBox?: OwnBox;
  /** The page stops short of a wide chat. */
  widthCap?: WidthCap;
  phone?: PhoneCapture;
}

export interface PhoneCapture {
  /** Absent if the page could not be looked at there. */
  png?: Buffer;
  width: number;
  contentHeight: number;
  capturedHeight: number;
  /** One line per thing wrong at a phone's width. */
  problems: string[];
  /** Errors logged at phone width, for the caller to compare with the others. */
  errors: string[];
}

export function capturePage(input: {
  executable: string;
  html: string;
  width: number;
  /** Also checks the page at phone widths, at the same time, and whether it fills a wide chat. */
  phone?: boolean;
  appearance: "light" | "dark";
  /** The theme the page was given, for its chat background. */
  theme?: ViewerTheme;
  signal?: AbortSignal;
  network?: Network;
}): Promise<Capture> {
  const theme = input.theme ?? DEFAULT_THEMES[input.appearance];
  const open = async (browser: Browser, width: number, ownWindow = false) => {
    const onImage = input.network?.image;
    const page = await openPage(browser, width, input.appearance, CAPTURE_LOAD_WAIT_MS, onImage, undefined, ownWindow);
    await page.backdrop(theme);
    return page;
  };
  const atPhoneWidths = async (browser: Browser): Promise<PhoneCapture> => {
    const [main, narrow] = await Promise.all(
      PHONE_WIDTHS.map(async (width, index) => {
        const page = await open(browser, width, true);
        const contentHeight = await page.load(input.html);
        const capturedHeight = Math.min(contentHeight, MAX_PHONE_CAPTURE_HEIGHT);
        const png = index === 0 ? await page.screenshot(capturedHeight) : undefined;
        const errors = page.messages().filter(({ level }) => level === "error");
        const findings = await page.phoneProblems();
        return { png, contentHeight, capturedHeight, findings, errors: errors.map(({ text }) => text) };
      }),
    );
    return {
      png: main!.png,
      width: PHONE_WIDTHS[0],
      contentHeight: main!.contentHeight,
      capturedHeight: main!.capturedHeight,
      problems: phoneNotes([
        [PHONE_WIDTHS[0], main!.findings],
        [PHONE_WIDTHS[1], narrow!.findings],
      ]),
      errors: main!.errors,
    };
  };
  const run = async (browser: Browser) => {
    const desktop = async () => {
      const page = await open(browser, input.width);
      const contentHeight = await page.load(input.html);
      const capturedHeight = Math.min(contentHeight, MAX_CAPTURE_HEIGHT);
      const png = await page.screenshot(capturedHeight);
      // A copy, since what the page logs on being widened below is not of this preview.
      const consoleMessages = [...page.messages()];
      // After the screenshot, which they therefore cannot affect.
      const unreadableText = await page.faintText(theme);
      const ownBox = await page.ownBox(theme);
      // Last, since it resizes the page.
      const widthCap = input.phone ? await page.widthCap() : undefined;
      return { png, contentHeight, capturedHeight, consoleMessages, unreadableText, ownBox, widthCap };
    };
    const [shown, phone] = await Promise.all([
      desktop(),
      // A page that fails only there keeps its desktop preview.
      input.phone ? atPhoneWidths(browser).catch(() => undefined) : undefined,
    ]);
    return { ...shown, phone };
  };
  return withBrowser(input.executable, input.signal, run, input.network);
}

/** Loads the page afresh at each width, since some pages only lay out while loading. */
export function measurePage(input: {
  executable: string;
  html: string;
  appearance: "light" | "dark";
  theme?: ViewerTheme;
  signal?: AbortSignal;
  network?: Network;
}): Promise<{
  heights: Array<[number, number]>;
  errors: string[];
  unreadableText?: FaintText;
  /** HTTPS origins that images came from, at any width. */
  imageOrigins: string[];
}> {
  return withBrowser(input.executable, input.signal, async (browser) => {
    const heights: Array<[number, number]> = [];
    let errors: string[] = [];
    let unreadableText: FaintText | undefined;
    const images = new Set<string>();
    const widths = [...MEASURE_WIDTHS];
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        for (let width = widths.pop(); width !== undefined; width = widths.pop()) {
          const page = await openPage(browser, width, input.appearance, MEASURE_LOAD_WAIT_MS, input.network?.image, images);
          heights.push([width, await page.load(input.html)]);
          const found = page.messages().filter(({ level }) => level === "error");
          if (found.length > errors.length) errors = found.map(({ text }) => text);
          // Colours rarely depend on the width, so one is enough.
          if (width === COLUMN_WIDTH) {
            unreadableText = await page.faintText(input.theme ?? DEFAULT_THEMES[input.appearance]);
          }
          await page.close();
        }
      }),
    );
    return { heights: heights.sort(([a], [b]) => a - b), errors, unreadableText, imageOrigins: [...images] };
  }, input.network);
}
