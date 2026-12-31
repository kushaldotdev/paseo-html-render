import { chmod, rm } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { capturePage } from "../server/browser";
import { tempDir, tempFile } from "./helpers";

// A real network change needs the machine's interfaces to change, so a stand-in browser reports
// one: it speaks just enough of the debugging protocol over the same two pipes.
const STAND_IN = `#!${process.execPath}
const fs = require("node:fs");
const changes = Number(process.env.STAND_IN_CHANGES);
let loads = 0, partial = "";
const write = (message) => fs.writeSync(4, JSON.stringify(message) + "\\0");
fs.createReadStream(null, { fd: 3 }).on("data", (chunk) => {
  const parts = (partial + chunk).split("\\0");
  partial = parts.pop();
  for (const { id, method, sessionId } of parts.map((part) => JSON.parse(part))) {
    const event = (name, params) => write({ sessionId, method: name, params });
    write({ id, result: { sessionId: "s", result: { value: 100 }, data: "" } });
    if (method === "Browser.close") process.exit(0);
    if (method !== "Page.navigate") continue;
    loads += 1;
    if (loads <= changes) {
      event("Log.entryAdded", { entry: { level: "error", text: "Failed to load resource: net::ERR_NETWORK_CHANGED" } });
    }
    event("Runtime.consoleAPICalled", { type: "log", args: [{ value: "load " + loads }] });
    event("Page.loadEventFired", {});
  }
});
`;

let dir: string;
let executable: string;
beforeAll(async () => {
  dir = await tempDir();
  executable = await tempFile(dir, "browser.cjs", STAND_IN);
  await chmod(executable, 0o755);
});
afterAll(() => {
  delete process.env.STAND_IN_CHANGES;
  return rm(dir, { recursive: true, force: true });
});

async function consoleAfter(changes: number) {
  process.env.STAND_IN_CHANGES = String(changes);
  const { consoleMessages } = await capturePage({ executable, html: "", width: 360, appearance: "light" });
  return consoleMessages.map(({ text }) => text);
}

describe.skipIf(process.platform === "win32")("a network change while a page loads", () => {
  it("loads the page again and reports only that load", async () => {
    expect(await consoleAfter(1)).toEqual(["load 2"]);
  });

  it("stops after two more loads", async () => {
    expect(await consoleAfter(9)).toEqual(["Failed to load resource: net::ERR_NETWORK_CHANGED", "load 3"]);
  });
});
