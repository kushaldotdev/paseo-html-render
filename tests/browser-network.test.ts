import { once } from "node:events";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { capturePage, measurePage } from "../server/browser";
import { previewDocument } from "../server/page-script";
import { isLocalAddress, startPublicProxy } from "../server/public-proxy";
import { COLUMN_WIDTH } from "../shared/contract";
import { CHROME } from "./helpers";

let server: http.Server;
let port: number;
let reached = 0;
beforeAll(async () => {
  server = http.createServer((_, response) => response.end("secret"));
  server.on("connection", () => (reached += 1));
  server.listen(0);
  await once(server, "listening");
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const own = Object.values(networkInterfaces())
  .flat()
  .filter((entry) => entry?.family === "IPv4")
  .map((entry) => entry!.address);

it("knows local addresses, also written as IPv6", () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", ...own]) {
    expect(isLocalAddress(address, 4)).toBe(true);
  }
  for (const address of ["::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::"]) {
    expect(isLocalAddress(address, 6)).toBe(true);
  }
  expect(isLocalAddress("93.184.216.34", 4)).toBe(false);
  expect(isLocalAddress("2606:2800:220:1::1", 6)).toBe(false);
});

it("refuses a SOCKS request for a local name or address", async () => {
  const proxy = await startPublicProxy();
  try {
    const ask = async (type: number, address: Buffer) => {
      const socket = net.connect(proxy.port, "127.0.0.1");
      await once(socket, "connect");
      socket.write(Buffer.from([5, 1, 0]));
      await once(socket, "data");
      socket.write(Buffer.concat([Buffer.from([5, 1, 0, type]), address, Buffer.from([port >> 8, port & 255])]));
      const [reply] = (await once(socket, "data")) as [Buffer];
      socket.destroy();
      return reply[1];
    };
    const name = (host: string) => Buffer.concat([Buffer.from([host.length]), Buffer.from(host)]);
    for (const host of ["localhost", "127.0.0.1", "127.1", "2130706433", "::1", "::ffff:127.0.0.1"]) {
      expect(await ask(3, name(host))).toBe(2);
    }
    expect(await ask(1, Buffer.from([127, 0, 0, 1]))).toBe(2);
    expect(reached).toBe(0);
  } finally {
    proxy.close();
  }
});

describe.skipIf(!CHROME)("a previewed page (needs Chrome or Chromium)", () => {
  it("never reaches a server on this machine, even when its address is allowed", async () => {
    const hosts = ["127.0.0.1", "localhost", "page.localhost", "[::1]", "[::ffff:127.0.0.1]", "0.0.0.0", "127.1", ...own];
    const origins = hosts.flatMap((host) => [`http://${host}:${port}`, `ws://${host}:${port}`]);
    const script = `const hosts=${JSON.stringify(hosts)};Promise.allSettled(hosts.flatMap((h)=>{
      const url="http://"+h+":${port}/";new WebSocket("ws://"+h+":${port}/");new Image().src=url+"i";
      return [fetch(url,{mode:"no-cors"}).then(()=>console.log("reached "+h))]}));`;
    const { consoleMessages } = await capturePage({
      executable: CHROME!,
      html: previewDocument(
        `<script>${script}</script><img src="http://localhost:${port}/a">`,
        { resourceDomains: origins, connectDomains: origins },
      ),
      width: 360,
      appearance: "light",
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(reached).toBe(0);
    expect(consoleMessages.filter(({ text }) => text.startsWith("reached"))).toEqual([]);
  });
});

describe.skipIf(!CHROME)("a remote file that never arrives (needs Chrome or Chromium)", { timeout: 90_000 }, () => {
  it.each([
    ["image", '<img src="https://slow.example.com/a.png">'],
    ["style sheet", '<link rel="stylesheet" href="https://slow.example.com/a.css">'],
  ])("as an %s does not fail the preview or the measurement as a loop would", async (_, tag) => {
    const sites = { resourceDomains: ["https://slow.example.com"], connectDomains: [] };
    const input = {
      executable: CHROME!,
      html: previewDocument(`${tag}<p>shown</p>`, sites),
      appearance: "light" as const,
      network: { resolve: () => new Promise<never>(() => {}) },
    };
    const [capture, measure] = await Promise.all([capturePage({ ...input, width: 360 }), measurePage(input)]);
    expect(capture.consoleMessages.map(({ text }) => text).join()).toContain("still loading after 10 seconds");
    expect(measure.heights.map(([width]) => width)).toContain(COLUMN_WIDTH);
  });
});
