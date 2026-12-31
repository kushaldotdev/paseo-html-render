import { readdir, readFile, rm } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { capturePage, measurePage } from "../server/browser";
import { CHROME, tempDir } from "./helpers";

async function processesUsing(dir: string): Promise<number> {
  const pids = (await readdir("/proc").catch(() => [])).filter((name) => /^\d+$/.test(name));
  const lines = await Promise.all(pids.map((pid) => readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "")));
  return lines.filter((line) => line.includes(dir)).length;
}

describe.skipIf(!CHROME)("an endless loop (needs Chrome or Chromium)", () => {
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

  it("hits the time limit and leaves no browser or profile behind", async () => {
    const input = { executable: CHROME!, html: "<script>for(;;);</script>", appearance: "light" as const };
    const capture = capturePage({ ...input, width: 360 });
    const measure = measurePage(input);
    await Promise.all([
      expect(measure).rejects.toThrow(/did not finish within 25 seconds.*endless loop.*slow to load/),
      expect(capture).rejects.toThrow(/did not finish within 25 seconds/),
    ]);
    await expect.poll(() => processesUsing(dir), { timeout: 5000 }).toBe(0);
    expect((await readdir(dir)).filter((name) => name.startsWith("paseo-html-render-"))).toEqual([]);
  }, 90_000);
});
