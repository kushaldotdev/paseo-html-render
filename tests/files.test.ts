import { execFileSync } from "node:child_process";
import { readdir, realpath, rm, stat, symlink } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { plainTools } from "../server/agents";
import { startMcpServer } from "../server/mcp";
import { MAX_IMAGE_REFERENCES, PageError, PageStore, preparePage, readSource } from "../server/pages";
import { CHROME, PNG, tempDir, tempFile, toolDeps } from "./helpers";

const opened = vi.hoisted(() => [] as string[]);
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  const open: typeof fs.open = (file, ...rest) => {
    opened.push(String(file));
    return fs.open(file, ...rest);
  };
  return { ...fs, default: { ...fs, open }, open };
});
// For paths named "raced", resolving says the link itself is the file, as if it appeared just after.
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const native = (file: string) => (file.includes("raced") ? file : fs.realpathSync.native(file));
  const realpathSync = Object.assign((file: string) => fs.realpathSync(file), { native });
  return { ...fs, default: { ...fs, realpathSync }, realpathSync };
});

let dir: string;
beforeAll(async () => {
  dir = await realpath(await tempDir());
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const mode = async (file: string) => (await stat(file)).mode & 0o777;
const posix = process.platform !== "win32";

describe.skipIf(!posix)("files that must not be opened the usual way", () => {
  it("refuses pipes and devices without waiting on them", async () => {
    const images = [0, 1, 2, 3, 4, 5].map((n) => path.join(dir, `pipe${n}.png`));
    const page = path.join(dir, "pipe.html");
    execFileSync("mkfifo", [...images, page]);
    const device = path.join(dir, "zero.png");
    await symlink("/dev/zero", device);
    // More than Node has file threads: waiting on them would stall every other file operation.
    const results = await Promise.all([...images, device].map((file) => preparePage(`<img src="${file}">`)));
    expect(results.map((result) => result.missingImages.length)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    await expect(readSource({ path: page })).rejects.toThrow("not an .html file");
  }, 5000);

  it("does not follow a link that replaces the file after it was resolved", async () => {
    await tempFile(dir, "target.png", PNG);
    await tempFile(dir, "target.html", "<!doctype html>");
    await symlink(path.join(dir, "target.png"), path.join(dir, "raced.png"));
    await symlink(path.join(dir, "target.html"), path.join(dir, "raced.html"));
    const page = await preparePage(`<img src="${dir}/raced.png">`);
    expect(page.missingImages).toHaveLength(1);
    await expect(readSource({ path: `${dir}/raced.html` })).rejects.toThrow("not an .html file");
  });
});

describe("many image references", () => {
  const names = (count: number) => Array.from({ length: count }, (_, i) => `<img src="${dir}/n${i}.png">`).join("");

  it(`allows ${MAX_IMAGE_REFERENCES} different ones and refuses more`, async () => {
    expect((await preparePage(names(MAX_IMAGE_REFERENCES))).missingImages).toHaveLength(MAX_IMAGE_REFERENCES);
    await expect(preparePage(names(MAX_IMAGE_REFERENCES + 1))).rejects.toThrow(PageError);
    const start = performance.now();
    await expect(preparePage(names(50_000))).rejects.toThrow("more than 300");
    expect(performance.now() - start).toBeLessThan(30_000);
  });

  it("reads a file once, however it is spelled", async () => {
    const file = await tempFile(dir, "one.png", PNG);
    opened.length = 0;
    const page = await preparePage(`<img src="${file}"><img src="${dir}/./one.png"><img src="file://${file}">`);
    expect(page.html.match(/data:image\/png/g)).toHaveLength(3);
    expect(opened).toEqual([file]);
  });
});

describe.skipIf(!posix)("private files", () => {
  it("closes the data folder, pages and address file to other users", async () => {
    const data = path.join(dir, "data");
    execFileSync("mkdir", ["-m", "775", data]);
    const server = await startMcpServer(data, toolDeps(data).deps);
    const id = await new PageStore(path.join(data, "pages")).save({ html: "", resourceDomains: [], connectDomains: [] });
    await server.close();
    expect(await mode(data)).toBe(0o700);
    expect(await mode(path.join(data, "mcp.json"))).toBe(0o600);
    expect(await mode(path.join(data, "pages"))).toBe(0o700);
    expect(await mode(path.join(data, "pages", `${id}.json`))).toBe(0o600);
  });

  it.skipIf(!CHROME)("keeps screenshots per agent, private and unguessable (needs Chrome)", async () => {
    const previews = path.join(dir, "previews");
    const [tool] = plainTools(previews, toolDeps(dir).deps);
    const shoot = async (id: string) => {
      const context = { agent: { id }, signal: new AbortController().signal } as never;
      const { text } = (await tool!.execute({ html: "<p>x</p>", width: 360 } as never, context)) as { text: string };
      return /Screenshot: (.*\.png)\./.exec(text)![1]!;
    };
    const [first, second] = [await shoot("../../a"), await shoot("b")];
    expect(path.dirname(path.dirname(first))).toBe(previews);
    expect(path.dirname(first)).not.toBe(path.dirname(second));
    expect(path.basename(first)).toMatch(/^preview-\d+-[0-9a-f]{16}\.png$/);
    expect(await mode(first)).toBe(0o600);
    expect(await mode(path.dirname(first))).toBe(0o700);
    expect(await mode(previews)).toBe(0o700);
    expect(await readdir(previews)).toHaveLength(2);
  }, 60_000);
});
