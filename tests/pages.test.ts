import { mkdir, readdir, realpath, rm, symlink, truncate } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_PAGE_BYTES, PageError, PageStore, preparePage, readSource, resolveReference } from "../server/pages";
import { PNG, tempDir, tempFile } from "./helpers";

let dir: string;
beforeAll(async () => {
  dir = await tempDir();
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const DOC = "<!doctype html><p>hi</p>";
const fails = async (promise: Promise<unknown>, message: RegExp) => {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(PageError);
  expect((error as Error).message).toMatch(message);
};

describe("readSource", () => {
  it("reads .html and .htm files, with a byte order mark, leading comments or an <html> start", async () => {
    const file = await tempFile(dir, "ok.html", `\uFEFF<!-- a --> <!-- b -->\n${DOC}`);
    expect(await readSource({ path: file })).toBe(`<!-- a --> <!-- b -->\n${DOC}`);
    const other = await tempFile(dir, "ok.HTM", "<html lang=en></html>");
    expect(await readSource({ path: other, html: "  " })).toBe("<html lang=en></html>");
    expect(await readSource({ path: "", html: "<p>x</p>" })).toBe("<p>x</p>");
  });

  it("refuses both arguments or neither", async () => {
    await fails(readSource({}), /exactly one/);
    await fails(readSource({ path: " ", html: "" }), /exactly one/);
    await fails(readSource({ path: "/a.html", html: DOC }), /exactly one/);
  });

  it("refuses relative, missing and wrongly named files", async () => {
    await fails(readSource({ path: "page.html" }), /absolute path/);
    await fails(readSource({ path: path.join(dir, "none.html") }), /does not exist/);
    await fails(readSource({ path: await tempFile(dir, "page.txt", DOC) }), /not an \.html file/);
    await mkdir(path.join(dir, "folder.html"));
    await fails(readSource({ path: path.join(dir, "folder.html") }), /not an \.html file/);
  });

  it("judges a symlink by its target", async () => {
    const target = await tempFile(dir, "secret.env", DOC);
    const link = path.join(dir, "link.html");
    await symlink(target, link);
    await fails(readSource({ path: link }), /not an \.html file/);
  });

  it("refuses files that do not start like a page", async () => {
    await fails(readSource({ path: await tempFile(dir, "no.html", "KEY=1\n<html>") }), /must start with/);
  });

  it("refuses a long run of comments at once", async () => {
    const file = await tempFile(dir, "comments.html", `${"<!---->".repeat(100_000)}x`);
    const start = performance.now();
    await fails(readSource({ path: file }), /must start with/);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("refuses more than 10 MiB, from a file or inline", async () => {
    const file = await tempFile(dir, "big.html", DOC);
    await truncate(file, MAX_PAGE_BYTES + 1);
    await fails(readSource({ path: file }), /10\.1 MiB; a page must be at most 10\.0 MiB/);
    await fails(readSource({ html: "x".repeat(MAX_PAGE_BYTES + 1) }), /at most 10\.0 MiB/);
  });
});

describe("preparePage", () => {
  it("embeds local images everywhere they are named, under any spelling", async () => {
    const png = await tempFile(dir, "a b.png", PNG);
    const url = pathToFileURL(png).href;
    const data = `data:image/png;base64,${PNG.toString("base64")}`;
    const page = await preparePage(
      `<img src="${png}"><img src="${url}"><img src="${encodeURI(png)}"><script>x="${png}"</script>`,
    );
    expect(page.html).toBe(`<img src="${data}"><img src="${data}"><img src="${data}"><script>x="${data}"</script>`);
    expect(page.missingImages).toEqual([]);
  });

  it("reports missing images once and refuses a renamed text file", async () => {
    const fake = await tempFile(dir, "fake.png", "TOKEN=abc");
    const gone = path.join(dir, "gone.png");
    const source = `<img src="${fake}"><img src="${gone}"><img src="${gone}">`;
    const page = await preparePage(source);
    expect(page.html).toBe(source);
    expect(page.missingImages).toEqual([fake, gone]);
  });

  it("refuses a page that images make too large", async () => {
    const big = await tempFile(dir, "big.png", PNG);
    await truncate(big, 8 * 1024 * 1024);
    await fails(preparePage(`<img src="${big}">`), /With its images embedded/);
    await truncate(big, MAX_PAGE_BYTES + 1);
    await fails(preparePage(`<img src="${big}">`), /use a smaller image/);
  });

  it("refuses viewport heights and reports origins", async () => {
    await fails(preparePage('<div style="height:100vh">'), /viewport height unit \(100vh\)/);
    const page = await preparePage('<img src="https://i.example.com/x.png">');
    expect(page.origins.resourceDomains).toEqual(["https://i.example.com"]);
  });
});

describe("PageStore", () => {
  it("round-trips a page and leaves no temporary file", async () => {
    const root = path.join(dir, "store");
    const store = new PageStore(root);
    const page = { html: "<p>é</p>", resourceDomains: ["https://a.example.com"], connectDomains: [] };
    const id = await store.save(page);
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(await store.load(id)).toEqual(page);
    expect(await readdir(root)).toEqual([`${id}.json`]);
  });

  it("refuses bad and unknown IDs", async () => {
    const store = new PageStore(path.join(dir, "store"));
    for (const id of ["", "../mcp", "A".repeat(32), "0".repeat(31), `${"0".repeat(32)}/..`]) {
      await expect(store.load(id)).rejects.toThrow("Unknown page");
    }
    await expect(store.load("0".repeat(32))).rejects.toThrow("no longer stored");
  });
});

describe("resolveReference", () => {
  it("names the file that is really read", async () => {
    const real = await realpath(await tempFile(dir, "r x.png", PNG));
    const link = path.join(dir, "r-link.png");
    await symlink(real, link);
    await mkdir(path.join(dir, "sub"), { recursive: true });
    for (const reference of [real, link, `${dir}/sub/%2e%2e/r%20x.png`, pathToFileURL(real).href, `${dir}/sub/../r x.png`]) {
      expect(resolveReference(reference)).toBe(real);
    }
    for (const reference of ["r x.png", "file://host/x.png", path.join(dir, "none.png"), "/a\0b"]) {
      expect(resolveReference(reference)).toBeUndefined();
    }
  });
});
