import { mkdir, rm, symlink } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isRoutineCall } from "../server/agents";
import { preparePage, readSource } from "../server/pages";
import { PNG, tempDir, tempFile } from "./helpers";

// Real files: the agent's folder, a temp folder of its own, and a folder that is neither.
const before = process.env.TMPDIR;
let base: string;
let cwd: string;
let temp: string;
let outside: string;
beforeAll(async () => {
  base = await tempDir();
  [cwd, temp, outside] = ["repo", "tmp", "outside"].map((name) => path.join(base, name)) as [string, string, string];
  for (const folder of [cwd, temp, outside]) await mkdir(folder);
  process.env.TMPDIR = temp;
  await tempFile(outside, "secret.png", PNG);
  await tempFile(outside, "secret.html", "<!doctype html><p>secret</p>");
  for (const folder of [cwd, temp]) {
    await tempFile(folder, "ok.png", PNG);
    await tempFile(folder, "ok.html", `<!doctype html><img src="${folder}/ok.png">`);
    await symlink(path.join(outside, "secret.png"), path.join(folder, "link.png"));
    await symlink(path.join(outside, "secret.html"), path.join(folder, "link.html"));
    await symlink(outside, path.join(folder, "door"));
    await tempFile(folder, "leak.html", `<!doctype html><img src="${outside}/secret.png">`);
  }
});
afterAll(async () => {
  if (before === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = before;
  await rm(base, { recursive: true, force: true });
});

const allowed = async (input: { path?: string; html?: string }) =>
  isRoutineCall({ name: "mcp__paseo_html__html_preview", input }, cwd, true);

const embedded = PNG.toString("base64");
/** Whether the tools would really put the outside image into the page. */
const leaks = async (input: { path?: string; html?: string }, html: string) =>
  !html.includes(outside) ? false : (await preparePage(await readSource(input))).html.includes(embedded);

describe("auto-allow", () => {
  it.each(["cwd", "temp"])("still allows real files in %s", async (where) => {
    const folder = where === "cwd" ? cwd : temp;
    for (const input of [
      { path: `${folder}/ok.html` },
      { html: `<img src="${folder}/ok.png">` },
      { html: `<img src="${pathToFileURL(`${folder}/ok.png`).href}">` },
      { html: `<style>a{background:url(${folder}/ok.png)}</style>` },
    ]) {
      expect(await allowed(input), JSON.stringify(input)).toBe(true);
    }
  });

  it.each([
    ["encoded ..", () => `<img src="${temp}/%2e%2e/outside/secret.png">`],
    ["encoded .. and slash", () => `<img src="${cwd}/%2E%2E%2Foutside/secret.png">`],
    ["encoded .. in a file URL", () => `<img src="file://${temp}/%2e%2e/outside/secret.png">`],
    ["a file URL", () => `<img src="${pathToFileURL(`${outside}/secret.png`).href}">`],
    ["encoded .. in url()", () => `<style>a{background:url(${cwd}/%2e%2e/outside/secret.png)}</style>`],
    ["url() outside", () => `<style>a{background:url("${outside}/secret.png")}</style>`],
    ["a symlink in cwd", () => `<img src="${cwd}/link.png">`],
    ["a symlink in the temp folder", () => `<img src="${temp}/link.png">`],
    ["a linked folder", () => `<img src="${cwd}/door/secret.png">`],
    ["an outside image after an inside one", () => `<img src="${cwd}/ok.png"><script>x="${outside}/secret.png"</script>`],
  ])("asks for inline HTML with %s", async (_, html) => {
    const input = { html: html() };
    expect((await preparePage(input.html)).html).toContain(embedded);
    expect(await allowed(input)).toBe(false);
  });

  it("never allows a srcset that would embed an outside image", async () => {
    for (const html of [
      `<img srcset="${outside}/secret.png 1x, ${cwd}/ok.png 2x">`,
      `<img srcset="${cwd}/ok.png 1x, ${temp}/%2e%2e/outside/secret.png">`,
      `<img srcset="${temp}/%2e%2e/outside/secret.png">`,
    ]) {
      expect((await allowed({ html })) && (await leaks({ html }, html)), html).toBe(false);
    }
  });

  it.each([
    ["a symlinked page in cwd", () => `${cwd}/link.html`],
    ["a symlinked page in the temp folder", () => `${temp}/link.html`],
    ["a page behind a linked folder", () => `${cwd}/door/secret.html`],
    ["a page path with encoded ..", () => `${temp}/%2e%2e/outside/secret.html`],
    ["a page path with ..", () => `${cwd}/../outside/secret.html`],
    ["a file URL page", () => pathToFileURL(`${outside}/secret.html`).href],
    ["a relative page path", () => "../outside/secret.html"],
    ["a page in cwd that embeds an outside image", () => `${cwd}/leak.html`],
    ["a page in the temp folder that embeds an outside image", () => `${temp}/leak.html`],
  ])("asks for %s", async (_, file) => {
    expect(await allowed({ path: file() })).toBe(false);
  });
});
