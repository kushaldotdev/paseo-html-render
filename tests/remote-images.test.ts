import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import https from "node:https";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { capturePage } from "../server/browser";
import { previewDocument } from "../server/page-script";
import { isLocalAddress, type Network, previewNetwork, withImageOrigins } from "../server/public-proxy";
import { previewInput, previewPage, renderInput, renderPage } from "../server/tools";
import { imageDocument } from "../shared/image-document";
import { CHROME, tempDir, toolDeps } from "./helpers";

// 127.0.0.2 stands in for every public server, over HTTPS with a certificate nobody signed.
const hooks = vi.hoisted(() => ({ network: {} as object }));
vi.mock("../server/public-proxy", async (original) => {
  const real = await original<typeof import("../server/public-proxy")>();
  return {
    ...real,
    startPublicProxy: (network = {}) => real.startPublicProxy({ ...network, ...hooks.network }),
  };
});
vi.mock("node:child_process", async (original) => {
  const real = await original<typeof import("node:child_process")>();
  const spawn = (file: string, args: string[], options: object) =>
    real.spawn(file, ["--ignore-certificate-errors", ...args], options);
  return { ...real, default: { ...real, spawn }, spawn };
});

const PUBLIC = "127.0.0.2";
const OPENSSL = (() => {
  try {
    execFileSync("openssl", ["version"]);
    return true;
  } catch {
    return false;
  }
})();

it("opens a host to a preview only for an image, and only when the page names a site", () => {
  const none = previewNetwork([]);
  expect(none.image).toBeUndefined();
  expect(none.allow!("a.example.com", 443)).toBe(false);
  const { allow, image } = previewNetwork(["wss://w.example.com:8443"]);
  expect(allow!("w.example.com", 8443)).toBe(true);
  expect(allow!("cdn.example.net", 443)).toBe(false);
  image!("http://plain.example.net/a.png");
  image!("https://cdn.example.net/a.png");
  expect(allow!("plain.example.net", 443)).toBe(false);
  expect(allow!("cdn.example.net", 443)).toBe(true);
  expect(allow!("cdn.example.net", 80)).toBe(false);
});

it("adds only image sites the frame accepts, named ones first, 32 in all", async () => {
  const named = ["https://a.example.com", "https://*.tile.example.com"];
  const good = ["https://cdn.example.net", "https://img.example.com:8443", "https://xn--bcher-kva.example"];
  const bad = [
    "http://plain.example.com",
    "https://127.0.0.1",
    "https://[::1]",
    "https://10.0.0.1:8443",
    "https://0x7f.0x1",
    "https://a.example.0x1",
    "https://localhost",
    "https://under_score.example.com",
    "https://dot.example.com.",
    "https://a.example.com",
    "https://s.tile.example.com",
    "https://x.example.com/path",
    "https://x.example.com; script-src *",
    "data:",
  ];
  expect(withImageOrigins(named, [...bad, ...good, ...good])).toEqual([...named, ...good]);
  const many = Array.from({ length: 50 }, (_, i) => `https://h${i}.example.net`);
  const capped = withImageOrigins(named, many);
  expect(capped).toHaveLength(32);
  expect(capped.slice(0, 3)).toEqual([...named, many[0]]);
  if (process.env.PASEO_SRC) {
    const file = path.resolve(process.env.PASEO_SRC, "packages/app/src/html-frame/domains.ts");
    const { validateHtmlFrameCsp } = await import(/* @vite-ignore */ pathToFileURL(file).href);
    expect(validateHtmlFrameCsp({ resourceDomains: withImageOrigins(named, good) }).dropped).toEqual([]);
  }
});

describe.skipIf(!CHROME || !OPENSSL || process.platform !== "linux")("remote images (needs Chrome, openssl)", () => {
  let dir: string;
  let server: https.Server;
  let secret: https.Server;
  const reached: string[] = [];
  const asked = new Set<string>();

  beforeAll(async () => {
    dir = await tempDir();
    const [key, cert] = [path.join(dir, "key.pem"), path.join(dir, "cert.pem")];
    execFileSync(
      "openssl",
      ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=test", "-keyout", key, "-out", cert],
      { stdio: "ignore" },
    );
    const tls = { key: readFileSync(key), cert: readFileSync(cert) };
    server = https.createServer(tls, (request, response) => {
      reached.push(`${request.headers.host}${request.url}`);
      const to = new URL(request.url!, "https://x").searchParams.get("to");
      if (to) return void response.writeHead(302, { location: to }).end();
      response
        .writeHead(200, { "content-type": "image/svg+xml", "cache-control": "no-store" })
        .end('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30"/></svg>');
    });
    server.listen(0, PUBLIC);
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    // The private service, on the same port.
    secret = https.createServer(tls, (_, response) => {
      reached.push("PRIVATE");
      response.end();
    });
    secret.listen(port, "127.0.0.1");
    await once(secret, "listening");
    hooks.network = {
      async resolve(host: string) {
        asked.add(host);
        return [{ address: host === "private.example.com" ? "127.0.0.1" : PUBLIC, family: 4 }];
      },
      isLocal: (address: string, family: number) => address !== PUBLIC && isLocalAddress(address, family),
      upstreamPort: () => port,
    } satisfies Network;
  });
  beforeEach(() => {
    reached.length = 0;
    asked.clear();
  });
  afterAll(async () => {
    hooks.network = {};
    for (const each of [server, secret]) {
      each.closeAllConnections();
      each.close();
    }
    await rm(dir, { recursive: true, force: true });
  });

  const go = (from: string, to: string) => `https://${from}/go?to=${encodeURIComponent(to)}`;
  const REDIRECTED = go("img.example.com", go("hop.example.net", "https://final.example.org/a.svg"));
  const SIZE = `<script>addEventListener("load",()=>console.log([...document.images].map((i)=>i.naturalWidth).join()))</script>`;
  const PAGE = `<img src="${REDIRECTED}">${SIZE}<script>new Image().src="https://"+"built.example.net/b.svg"</script>`;
  const SITES = ["https://img.example.com", "https://hop.example.net", "https://final.example.org", "https://built.example.net"];

  /** As the frame would load it: nothing but the sites saved with it. */
  const framed = (html: string, sites: string[]) =>
    capturePage({
      executable: CHROME!,
      html: `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: ${sites.join(" ")}">${html}${SIZE}`,
      width: 360,
      appearance: "light",
      network: previewNetwork(sites),
    });

  it("follows a redirect in the preview and saves where it led for the shown page", { timeout: 60_000 }, async () => {
    const { deps, shown } = toolDeps(dir);
    const preview = await previewPage(previewInput.parse({ html: PAGE }), deps);
    expect(preview.consoleMessages).toEqual([{ level: "log", text: "40" }]);
    const text = await renderPage("a", renderInput.parse({ title: "T", html: PAGE }), deps);
    expect(text).not.toContain("errors");
    const saved = await deps.store.load(shown[0]!.item.pageId);
    // Named first; the one a script built too, but only to load images and the like from.
    expect(saved.resourceDomains[0]).toBe("https://img.example.com");
    expect([...saved.resourceDomains].sort()).toEqual([...SITES].sort());
    expect(saved.connectDomains).toEqual(["https://img.example.com"]);
    expect([...asked].sort()).toEqual(SITES.map((site) => new URL(site).host).sort());

    const page = await framed(`<img src="${REDIRECTED}">`, saved.resourceDomains);
    expect(page.consoleMessages).toEqual([{ level: "log", text: "40" }]);
    // The full-screen viewer has the same sites.
    const viewer = await framed(imageDocument({ src: REDIRECTED, name: "a" }, "#fff"), saved.resourceDomains);
    expect(viewer.consoleMessages).toEqual([{ level: "log", text: "40" }]);
    // Which the named site alone would not allow.
    const before = await framed(`<img src="${REDIRECTED}">`, ["https://img.example.com"]);
    expect(before.consoleMessages.map(({ text }) => text).join()).toContain("Content Security Policy");
  });

  it("refuses a redirect to a local address, and the console says so", async () => {
    const { deps } = toolDeps(dir);
    const html = `<img src="${go("img.example.com", "https://private.example.com/secret")}">`;
    const { consoleMessages } = await previewPage(previewInput.parse({ html }), deps);
    expect(asked).toContain("private.example.com");
    expect(reached).not.toContain("PRIVATE");
    expect(consoleMessages).toEqual([{ level: "error", text: expect.stringContaining("private.example.com") }]);
  });

  it.each([
    ["a page that names no site", true, `<script>new Image().src="https:/"+"/img.example.com/?d=1";fetch(["https:","","x.example.com"].join("/")).catch(()=>{})</script><a href="https://a.example.com">a</a>`],
    ["remote content off", false, PAGE],
  ])("gives %s no network at all", { timeout: 60_000 }, async (_, allowRemote, html) => {
    const { deps, shown } = toolDeps(dir, { allowRemote });
    await previewPage(previewInput.parse({ html }), deps);
    await renderPage("a", renderInput.parse({ title: "T", html }), deps);
    expect({ asked: [...asked], reached }).toEqual({ asked: [], reached: [] });
    expect((await deps.store.load(shown[0]!.item.pageId)).resourceDomains).toEqual([]);
  });

  it("keeps everything but images to the named sites", async () => {
    const { consoleMessages } = await capturePage({
      executable: CHROME!,
      html: previewDocument(
        `<script src="https://other.example.net/s.js"></script><link rel="preconnect" href="https://pre.example.net"><script>fetch("https://other.example.net/f").catch(()=>{})</script>`,
        { resourceDomains: ["https://img.example.com"], connectDomains: ["https://img.example.com"] },
      ),
      width: 360,
      appearance: "light",
      network: previewNetwork(["https://img.example.com"]),
    });
    expect(consoleMessages.filter(({ text }) => text.includes("Content Security Policy")).length).toBeGreaterThanOrEqual(2);
    expect({ asked: [...asked], reached }).toEqual({ asked: [], reached: [] });
  });
});
