// A SOCKS5 proxy that only reaches public addresses, so a previewed page cannot read services on
// this machine or its network. Adapted from T3 Code's publicProxy.ts (MIT). See
// THIRD_PARTY_NOTICES.md.
import { lookup } from "node:dns/promises";
import * as net from "node:net";
import { networkInterfaces } from "node:os";
import { MAX_ORIGINS } from "./markup";

const LOCAL = new net.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  // Azure's host service, which has a public-looking address.
  ["168.63.129.16", 32],
  ["224.0.0.0", 3],
] as const) {
  LOCAL.addSubnet(network, prefix, "ipv4");
}
// The last four carry IPv4 addresses that a translator may route without checking.
for (const [network, prefix] of [
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
  ["::", 96],
  ["64:ff9b::", 32],
  ["2001::", 32],
  ["2002::", 16],
] as const) {
  LOCAL.addSubnet(network, prefix, "ipv6");
}

export function isLocalAddress(address: string, family: number): boolean {
  const type = family === 6 ? "ipv6" : "ipv4";
  if (LOCAL.check(address, type)) return true;
  // The networks this machine is on, which may use public addresses.
  const own = new net.BlockList();
  for (const entry of Object.values(networkInterfaces()).flat()) {
    if (!entry) continue;
    const kind = entry.family === "IPv6" ? "ipv6" : "ipv4";
    const prefix = Number(entry.cidr?.split("/")[1]);
    // A tunnel that claims the whole internet as its network would block everything.
    if (prefix >= 8) own.addSubnet(entry.address, prefix, kind);
    else own.addAddress(entry.address, kind);
  }
  return own.check(address, type);
}

export interface Network {
  /** Which names and ports may be asked for at all. */
  allow?(host: string, port: number): boolean;
  /** Told of each image the page asks for, and of each place that redirects it to. */
  image?(url: string): void;
  // The rest are replaced only by tests, which have no public servers to reach.
  resolve?(host: string): Promise<Array<{ address: string; family: number }>>;
  isLocal?(address: string, family: number): boolean;
  upstreamPort?(port: number): number;
}

/**
 * Lets a page connect only to the sites it was allowed to load from. The content policy does not
 * cover every way out, such as a preconnect hint, which would still look the name up.
 */
export function onlyOrigins(origins: readonly string[]): Network {
  const allowed = origins.map((origin) => {
    const url = new URL(origin.replace("*.", "wildcard."));
    return { host: url.hostname, port: Number(url.port || 443), any: origin.includes("//*.") };
  });
  return {
    allow: (host, port) =>
      allowed.some(
        (site) =>
          site.port === port &&
          (site.any ? host.endsWith(site.host.slice("wildcard".length)) : host === site.host),
      ),
  };
}

/**
 * A preview's network. A page that names no site reaches nothing. One that names any may also reach,
 * over HTTPS, the hosts its images come from, since they may redirect anywhere. Only a request for
 * an image opens a host: not a preconnect hint, and nothing the browser sends for itself. The
 * content policy holds everything but images to the named sites.
 */
export function previewNetwork(origins: readonly string[]): Network {
  const named = onlyOrigins(origins);
  if (origins.length === 0) return named;
  const images = new Set<string>();
  return {
    allow: (host, port) => named.allow!(host, port) || (port === 443 && images.has(host)),
    image(url) {
      const { protocol, hostname } = new URL(url);
      if (protocol === "https:") images.add(hostname);
    },
  };
}

/**
 * The named sites, then the HTTPS sites images came from that they do not cover, as far as Paseo's
 * frame takes them: host names only, and 32 in all.
 */
export function withImageOrigins(named: readonly string[], seen: readonly string[]): string[] {
  const { allow } = onlyOrigins(named);
  const all = new Set(named);
  for (const origin of seen) {
    if (all.size >= MAX_ORIGINS) break;
    const url = FRAME_ORIGIN.test(origin) ? parse(origin) : undefined;
    if (url?.origin === origin && !allow!(url.hostname, Number(url.port || 443))) all.add(origin);
  }
  return [...all];
}

function parse(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

// At least two labels, the last not a number, so no IP addresses and no bare machine names.
const FRAME_ORIGIN =
  /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?!\d+(?::|$))[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?::[1-9]\d{0,4})?$/;

/** Checked addresses only; connecting to them, not the name, prevents DNS rebinding. */
async function publicAddresses(
  host: string,
  port: number,
  {
    allow = () => true,
    resolve = (name) => lookup(name, { all: true, verbatim: true }),
    isLocal = isLocalAddress,
  }: Network,
) {
  if (!allow(host, port)) return undefined;
  const family = net.isIP(host);
  const found = family ? [{ address: host, family }] : await resolve(host).catch(() => []);
  return found.length > 0 && !found.some((entry) => isLocal(entry.address, entry.family))
    ? found
    : undefined;
}

const reply = (code: number) => Buffer.from([5, code, 0, 1, 0, 0, 0, 0, 0, 0]);

function readRequest(data: Buffer) {
  if (data.length < 5) return "short" as const;
  const type = data[3];
  const end = type === 1 ? 10 : type === 3 ? 7 + data[4]! : type === 4 ? 22 : -1;
  if (data[0] !== 5 || end === -1) return undefined;
  if (data.length < end) return "short" as const;
  const host =
    type === 1
      ? [...data.subarray(4, 8)].join(".")
      : type === 3
        ? data.toString("latin1", 5, 5 + data[4]!)
        : Array.from({ length: 8 }, (_, i) => data.readUInt16BE(4 + i * 2).toString(16)).join(":");
  return { command: data[1], host, port: data.readUInt16BE(end - 2), rest: data.subarray(end) };
}

export async function startPublicProxy(network: Network = {}): Promise<{ port: number; close(): void }> {
  const sockets = new Set<net.Socket>();
  const track = (socket: net.Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    return socket;
  };
  const server = net.createServer((client) => {
    track(client);
    let data = Buffer.alloc(0);
    let greeted = false;
    const refuse = (code: number) => client.end(reply(code));
    const onData = (chunk: Buffer) => {
      data = Buffer.concat([data, chunk]);
      if (!greeted) {
        if (data.length < 2 || data.length < 2 + data[1]!) return;
        if (data[0] !== 5) return void client.destroy();
        data = data.subarray(2 + data[1]!);
        greeted = true;
        client.write(Buffer.from([5, 0]));
      }
      const request = readRequest(data);
      if (request === "short") return;
      client.off("data", onData);
      client.pause();
      if (!request || request.command !== 1 || request.port === 0) return void refuse(7);
      void publicAddresses(request.host, request.port, network).then((addresses) => {
        if (client.destroyed) return;
        if (!addresses) return void refuse(2);
        const upstream = track(
          net.connect({
            host: request.host,
            port: network.upstreamPort?.(request.port) ?? request.port,
            autoSelectFamily: true,
            lookup: (_host, options, callback) =>
              options.all
                ? callback(null, addresses)
                : callback(null, addresses[0]!.address, addresses[0]!.family),
          }),
        );
        upstream.once("connect", () => {
          client.write(reply(0));
          if (request.rest.length > 0) upstream.write(request.rest);
          upstream.pipe(client);
          client.pipe(upstream);
        });
        upstream.on("close", () => client.destroy());
        client.on("close", () => upstream.destroy());
      });
    };
    client.on("data", onData);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    port: (server.address() as net.AddressInfo).port,
    close() {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}
