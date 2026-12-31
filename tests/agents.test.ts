import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentAccess, isRoutineCall, PARENT_LABEL } from "../server/agents";
import type { Preferences } from "../shared/contract";
import { PNG, tempDir, tempFile } from "./helpers";

const settings: Preferences = { mode: "auto", includeChildAgents: false, allowRemote: true, chromePath: "" };
const request = { background: false, purpose: "interactive", labels: {} };

describe("agentAccess", () => {
  const none = { tools: false, instructions: false };
  const all = { tools: true, instructions: true };
  const child = { ...request, labels: { [PARENT_LABEL]: "p" } };

  it("follows the mode", () => {
    expect(agentAccess(request, settings)).toEqual(all);
    expect(agentAccess(request, { ...settings, mode: "ask" })).toEqual({ tools: true, instructions: false });
    expect(agentAccess(request, { ...settings, mode: "off" })).toEqual(none);
  });

  it("leaves out background and history sessions, and child agents unless included", () => {
    expect(agentAccess({ ...request, background: true }, settings)).toEqual(none);
    expect(agentAccess({ ...request, purpose: "history" }, settings)).toEqual(none);
    expect(agentAccess(child, settings)).toEqual(none);
    expect(agentAccess(child, { ...settings, includeChildAgents: true })).toEqual(all);
  });
});

describe("isRoutineCall", () => {
  let base: string;
  let cwd: string;
  const before = process.env.TMPDIR;
  beforeAll(async () => {
    base = await tempDir();
    cwd = path.join(base, "repo");
    for (const name of ["repo/sub", "repo-other", "tmp"]) await mkdir(path.join(base, name), { recursive: true });
    for (const name of ["repo", "repo-other", "tmp", "."]) {
      await tempFile(path.join(base, name), "a.html", "<!doctype html>");
      await tempFile(path.join(base, name), "a.png", PNG);
    }
    // Its own temp folder, so that `base` itself is outside what is allowed.
    process.env.TMPDIR = path.join(base, "tmp");
  });
  afterAll(async () => {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
    await rm(base, { recursive: true, force: true });
  });

  const mcp = (input: unknown, server = "paseo_html", tool = "html_preview") => ({
    name: "whatever",
    mcp: { server, tool },
    input,
  });

  it("allows files in the agent's folder or the temp folder", async () => {
    for (const file of [`${cwd}/a.html`, `${cwd}/sub/../a.html`, `${base}/tmp/a.html`]) {
      expect(await isRoutineCall(mcp({ path: file }), cwd, true)).toBe(true);
    }
    expect(await isRoutineCall(mcp({ html: "<p>x</p>" }), cwd, true)).toBe(true);
    expect(await isRoutineCall(mcp({ html: `<img src="${cwd}/a.png">` }), cwd, true)).toBe(true);
  });

  it("asks for anything outside, including `..` and a sibling with the same prefix", async () => {
    for (const folder of [base, `${cwd}/..`, `${cwd}-other`, `${base}/tmp/..`]) {
      expect(await isRoutineCall(mcp({ path: `${folder}/a.html` }), cwd, true)).toBe(false);
      expect(await isRoutineCall(mcp({ html: `<img src="${folder}/a.png">` }), cwd, true)).toBe(false);
    }
  });

  it("asks for a file that cannot be resolved", async () => {
    expect(await isRoutineCall(mcp({ path: `${cwd}/none.html` }), cwd, true)).toBe(false);
    expect(await isRoutineCall(mcp({ html: `<img src="${cwd}/none.png">` }), cwd, true)).toBe(false);
  });

  it("knows each provider's tool names and no others", async () => {
    const input = { html: "<p>" };
    for (const name of ["mcp__paseo_html__html_preview", "paseo_html.html_preview", "paseo_html_html_preview"]) {
      expect(await isRoutineCall({ name, input }, cwd, true)).toBe(true);
    }
    for (const name of ["html_preview", "mcp__other__html_preview", "mcp__paseo_html__delete", "xmcp__paseo_html__html_preview"]) {
      expect(await isRoutineCall({ name, input }, cwd, true)).toBe(false);
    }
    expect(await isRoutineCall(mcp(input, "other"), cwd, true)).toBe(false);
    expect(await isRoutineCall(mcp(input, "paseo_html", "shell"), cwd, true)).toBe(false);
  });

  it("always asks before html_render, which shows the page to the user", async () => {
    const input = { path: `${cwd}/a.html` };
    for (const name of ["mcp__paseo_html__html_render", "paseo_html.html_render", "paseo_html_html_render"]) {
      expect(await isRoutineCall({ name, input }, cwd)).toBe(false);
    }
    expect(await isRoutineCall(mcp(input, "paseo_html", "html_render"), cwd)).toBe(false);
  });

  it("asks when the input is not understood", async () => {
    for (const input of [undefined, null, "x", {}, { path: 1 }, { html: 1 }]) {
      expect(await isRoutineCall(mcp(input), cwd, true)).toBe(false);
    }
  });
});
