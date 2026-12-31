import { once } from "node:events";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { capturePage } from "../server/browser";
import { previewDocument } from "../server/page-script";
import { isLocalAddress, type Network, startPublicProxy } from "../server/public-proxy";
import { CHROME } from "./helpers";

// This machine also has two public addresses, to check they are recognised however they are written.
vi.mock("node:os", async (original) => {
  const os = await original<typeof import("node:os")>();
  const networkInterfaces = () => ({
    ...os.networkInterfaces(),
    wan: [
      { address: "203.0.113.7", family: "IPv4", cidr: "203.0.113.7/28" },
      { address: "2600:1::5", family: "IPv6", cidr: "2600:1::5/64" },
    ],
    // A tunnel that claims everything.
    tun: [{ address: "198.51.100.1", family: "IPv4", cidr: "198.51.100.1/0" }],
  });
  return { ...os, default: { ...os, networkInterfaces }, networkInterfaces };
});

it("knows this machine's public addresses in any spelling", () => {
  expect(isLocalAddress("203.0.113.7", 4)).toBe(true);
  for (const address of ["2600:1::5", "2600:1:0:0:0:0:0:5", "2600:0001::0005", "::ffff:203.0.113.7", "::ffff:cb00:7107"]) {
    expect(isLocalAddress(address, 6)).toBe(true);
  }
  expect(isLocalAddress("2600:1:1::5", 6)).toBe(false);
});

it("refuses the neighbours on this machine's networks, and other host-only ranges", () => {
  for (const address of ["203.0.113.1", "203.0.113.14", "198.51.100.1", "168.63.129.16"]) {
    expect(isLocalAddress(address, 4), address).toBe(true);
  }
  for (const address of ["2600:1::6", "2600:1::ffff:ffff:ffff:ffff", "::ffff:203.0.113.2", "fec0::1"]) {
    expect(isLocalAddress(address, 6), address).toBe(true);
  }
  for (const address of ["203.0.113.16", "198.51.100.2", "93.184.216.34"]) {
    expect(isLocalAddress(address, 4), address).toBe(false);
  }
});

// 127.0.0.2 and ::1 stand in for public servers; 127.0.0.1 is the private service to protect.
// Only Linux routes all of 127/8 to loopback.
describe.skipIf(process.platform !== "linux")("names that resolve somewhere else", () => {
  const PUBLIC = "127.0.0.2";
  const reached: string[] = [];
  const servers: http.Server[] = [];
  let port: number;

  async function listen(host: string, at = 0) {
    const server = http.createServer((request, response) => {
      reached.push(`${host}${request.url}`);
      const to = new URL(request.url!, "http://x").searchParams.get("to");
      if (to) response.writeHead(302, { location: to }).end();
      else response.writeHead(200, { "access-control-allow-origin": "*" }).end("ok");
    });
    servers.push(server);
    server.listen(at, host);
    await once(server, "listening");
    return (server.address() as AddressInfo).port;
  }
  beforeAll(async () => {
    port = await listen(PUBLIC);
    await listen("127.0.0.1", port);
    await listen("::1", port);
  });
  afterAll(() => {
    for (const server of servers) {
      server.closeAllConnections();
      server.close();
    }
  });

  const answers: Record<string, string[]> = {
    "public.test": [PUBLIC],
    "public6.test": ["::1"],
    "rebind.test": [PUBLIC],
    "loop.test": ["127.0.0.1"],
    "private.test": ["10.0.0.1"],
    "mixed.test": [PUBLIC, "127.0.0.1"],
    "v6private.test": ["fd00::1"],
    "linklocal.test": ["fe80::1"],
    "mapped.test": ["::ffff:127.0.0.1"],
    "mappedhex.test": ["::ffff:a9fe:a9fe"],
    "nat64.test": ["64:ff9b::7f00:1"],
  };
  function network(standIns: string[]) {
    const asked: string[] = [];
    const value: Network = {
      async resolve(host) {
        // A second look at rebind.test would find the private service.
        const list = host === "rebind.test" && asked.includes(host) ? ["127.0.0.1"] : (answers[host] ?? []);
        asked.push(host);
        return list.map((address) => ({ address, family: net.isIP(address) }));
      },
      isLocal: (address, family) => !standIns.includes(address) && isLocalAddress(address, family),
    };
    return { asked, value };
  }

  /** Asks the proxy for `target` and, if it agrees, sends one HTTP request. */
  async function through(proxyPort: number, type: 3 | 4, target: Buffer) {
    const socket = net.connect(proxyPort, "127.0.0.1");
    await once(socket, "connect");
    socket.write(Buffer.from([5, 1, 0]));
    await once(socket, "data");
    const address = type === 3 ? Buffer.concat([Buffer.from([target.length]), target]) : target;
    socket.write(Buffer.concat([Buffer.from([5, 1, 0, type]), address, Buffer.from([port >> 8, port & 255])]));
    const [reply] = (await once(socket, "data")) as [Buffer];
    if (reply[1] === 0) {
      socket.write("GET /socks HTTP/1.0\r\n\r\n");
      await once(socket, "data");
    }
    socket.destroy();
    return reply[1];
  }

  it("connects to the address it checked, without resolving again", async () => {
    const { asked, value } = network([PUBLIC]);
    const proxy = await startPublicProxy(value);
    reached.length = 0;
    expect(await through(proxy.port, 3, Buffer.from("rebind.test"))).toBe(0);
    expect(asked).toEqual(["rebind.test"]);
    expect(reached).toEqual([`${PUBLIC}/socks`]);
    expect(await through(proxy.port, 3, Buffer.from("rebind.test"))).toBe(2);
    expect(reached).toHaveLength(1);
    proxy.close();
  });

  it("does the same over IPv6", async () => {
    const { value } = network(["::1"]);
    const proxy = await startPublicProxy(value);
    reached.length = 0;
    expect(await through(proxy.port, 3, Buffer.from("public6.test"))).toBe(0);
    expect(reached).toEqual(["::1/socks"]);
    proxy.close();
  });

  it("refuses names that resolve to loopback or private addresses, and binary IPv6 ones", async () => {
    const { value } = network([PUBLIC]);
    const proxy = await startPublicProxy(value);
    reached.length = 0;
    for (const host of Object.keys(answers).filter((name) => !/^(?:public|rebind)/.test(name))) {
      expect(await through(proxy.port, 3, Buffer.from(host)), host).toBe(2);
    }
    for (const hex of [`${"00".repeat(15)}01`, `${"00".repeat(10)}ffff7f000001`, `fd${"00".repeat(14)}01`]) {
      expect(await through(proxy.port, 4, Buffer.from(hex, "hex")), hex).toBe(2);
    }
    expect(reached).toEqual([]);
    proxy.close();
  });

  it.skipIf(!CHROME)("is not led to a private service by a redirect (needs Chrome)", async () => {
    const { asked, value } = network([PUBLIC]);
    reached.length = 0;
    const targets = ["127.0.0.1", "localhost", "loop.test", "private.test", "mapped.test", "[::1]", "[::ffff:127.0.0.1]"];
    const urls = targets.map(
      (host) => `http://public.test:${port}/go?to=${encodeURIComponent(`http://${host}:${port}/secret`)}`,
    );
    const { consoleMessages } = await capturePage({
      executable: CHROME!,
      html: previewDocument(
        `<script>Promise.allSettled(${JSON.stringify(urls)}.map((url)=>fetch(url,{mode:"no-cors"}).then(()=>console.log("reached "+url))))</script>` +
          urls.map((url) => `<img src="${url}&img">`).join(""),
        // The whole scheme, so that the content policy does not get there first.
        { resourceDomains: ["http:"], connectDomains: ["http:"] },
      ),
      width: 360,
      appearance: "light",
      network: value,
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    // The redirects were followed, so the refusal came from the proxy.
    expect(asked).toEqual(expect.arrayContaining(["public.test", "loop.test", "private.test", "mapped.test"]));
    expect(reached.every((entry) => entry.startsWith(`${PUBLIC}/go`))).toBe(true);
    expect(reached.length).toBeGreaterThan(0);
    expect(consoleMessages.filter(({ text }) => text.startsWith("reached") || text.includes("Content Security"))).toEqual([]);
  });
});
