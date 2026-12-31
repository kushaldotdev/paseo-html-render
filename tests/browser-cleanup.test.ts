import { spawn } from "node:child_process";
import { chmod, readdir, readFile, rm } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { capturePage, measurePage, stopBrowsers } from "../server/browser";
import { CHROME, tempDir, tempFile } from "./helpers";

async function commandLines(part: string): Promise<string[]> {
  const pids = (await readdir("/proc").catch(() => [])).filter((name) => /^\d+$/.test(name));
  const lines = await Promise.all(pids.map((pid) => readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "")));
  return lines.filter((line) => line.includes(part));
}
const gone = (part: string) => expect.poll(async () => (await commandLines(part)).length, { timeout: 10_000 }).toBe(0);

// Its own temp folder, so that only this file's browsers and profiles are counted.
const before = process.env.TMPDIR;
let dir: string;
beforeAll(async () => {
  dir = await tempDir();
  process.env.TMPDIR = dir;
});
afterAll(async () => {
  if (before === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = before;
  await rm(dir, { recursive: true, force: true });
});
const profiles = async () => (await readdir(dir)).filter((name) => name.startsWith("paseo-html-render-"));

const LOOP = { html: "<script>for(;;);</script>", width: 360, appearance: "light" as const };

describe.skipIf(!CHROME)("browser processes (needs Chrome or Chromium)", { timeout: 60_000 }, () => {
  it("are all stopped, running or queued, when the plugin stops", async () => {
    const work = [1, 2, 3].map(() => capturePage({ ...LOOP, executable: CHROME! }));
    const results = Promise.allSettled(work);
    await expect.poll(async () => (await commandLines(dir)).length, { timeout: 20_000 }).toBeGreaterThan(0);
    await stopBrowsers();
    for (const result of await results) {
      expect(result).toMatchObject({ status: "rejected", reason: { message: "The preview was cancelled." } });
    }
    expect(await profiles()).toEqual([]);
    await gone(dir);
  });

  it("fail only their own preview when the page logs too much", async () => {
    const input = { executable: CHROME!, width: 360, appearance: "light" as const };
    await expect(
      capturePage({ ...input, html: '<script>console.log("x".repeat(80*1024*1024))</script>' }),
    ).rejects.toThrow("too much output");
    expect((await capturePage({ ...input, html: "<p>x</p>" })).contentHeight).toBeGreaterThan(0);
    expect(await profiles()).toEqual([]);
    await gone(dir);
  });

  it.skipIf(process.platform !== "linux")("are stopped in time behind a wrapper script", { timeout: 120_000 }, async () => {
    // A duration no other process is sleeping for.
    const seconds = 100_000 + process.pid;
    for (const [name, body] of [
      ["hangs.sh", `sleep ${seconds}`],
      ["wraps.sh", `'${CHROME}' "$@"; true`],
    ] as const) {
      const executable = await tempFile(dir, name, `#!/bin/sh\n${body}\n`);
      await chmod(executable, 0o755);
      const start = Date.now();
      await expect(measurePage({ executable, html: LOOP.html, appearance: "light" })).rejects.toThrow(
        "did not finish within 25 seconds",
      );
      expect(Date.now() - start).toBeLessThan(45_000);
      await gone(`sleep\0${seconds}`);
      await gone(`${dir}/paseo-html-render-`);
    }
  });

  it.skipIf(process.platform !== "linux")("end when the plugin process is killed", async () => {
    const root = pathToFileURL(`${process.cwd()}/`).href;
    // Lets plain Node import the extensionless TypeScript.
    const hook = `export async function resolve(s,c,n){try{return await n(s,c)}catch(e){if(s.startsWith("."))return n(s+".ts",c);throw e}}`;
    const script = `
      const { register } = await import("node:module");
      register(${JSON.stringify(`data:text/javascript,${encodeURIComponent(hook)}`)});
      const { capturePage } = await import(${JSON.stringify(`${root}server/browser.ts`)});
      await capturePage(${JSON.stringify({ ...LOOP, executable: CHROME })});`;
    const child = spawn(
      process.execPath,
      ["--experimental-transform-types", "--input-type=module", "-e", script],
      { env: { ...process.env, TMPDIR: dir }, stdio: "ignore" },
    );
    await expect.poll(async () => (await commandLines(`${dir}/paseo-html-render-`)).length, { timeout: 30_000 }).toBeGreaterThan(2);
    child.kill("SIGKILL");
    await gone(`${dir}/paseo-html-render-`);
  });
});
