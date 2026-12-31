import { describe, expect, it, vi } from "vitest";
import { createAskStore, createSideChat } from "../client/side-chat";

const attachment = { type: "text", mimeType: "text/plain", text: "history" };
const original = {
  provider: "claude",
  model: "haiku",
  currentModeId: "plan",
  thinkingOptionId: "low",
  effectiveThinkingOptionId: "high",
  options: { fast_mode: true },
  cwd: "/work",
  workspaceId: "ws",
};

function fakePaseo(agent: object | null = original, directory = "/work") {
  const inWorkspace = vi.fn(async (_: any) => ({ id: "side" }));
  const create = vi.fn(async (_: any) => ({ id: "side" }));
  const source = {
    refresh: vi.fn(async () => (agent ? { agent } : null)),
    buildForkContext: vi.fn(async () => ({ attachment })),
    send: vi.fn(),
  };
  const paseo = {
    agents: { ref: () => source, create },
    workspaces: {
      ref: () => ({
        refresh: async () => ({ workspaceDirectory: directory }),
        agents: { create: inWorkspace },
      }),
    },
  } as any;
  return { paseo, source, inWorkspace, create };
}

const quoted = { text: "one\ntwo" };

describe("side chat", () => {
  it("carries the settings over to an independent agent in the same workspace", async () => {
    const { paseo, source, inWorkspace, create } = fakePaseo();
    expect(await createSideChat(paseo, "a", quoted, " Why?\nMore ")).toBe("side");
    expect(create).not.toHaveBeenCalled();
    expect(source.send).not.toHaveBeenCalled();
    expect(inWorkspace.mock.calls[0]![0]).toEqual({
      config: {
        provider: "claude/haiku",
        modeId: "plan",
        thinkingOptionId: "high",
        options: { fast_mode: true },
      },
      title: "Side chat: Why?",
      prompt: "About this text from a page shown in the chat:\n\n> one\n> two\n\nWhy?\nMore",
      attachments: [attachment],
    });
  });

  it("names no mode it cannot read, and takes the model the agent runs on", async () => {
    const { paseo, inWorkspace } = fakePaseo({
      ...original,
      model: null,
      runtimeInfo: { model: "sonnet" },
      currentModeId: null,
    });
    await createSideChat(paseo, "a", quoted, "Why?");
    const { config } = inWorkspace.mock.calls[0]![0];
    expect(config.modeId).toBeUndefined();
    expect(config.provider).toBe("claude/sonnet");
  });

  it("keeps the folder of an agent working outside its workspace's", async () => {
    const { paseo, inWorkspace, create } = fakePaseo(original, "/");
    await createSideChat(paseo, "a", quoted, "Why?");
    expect(inWorkspace).not.toHaveBeenCalled();
    expect(create.mock.calls[0]![0]).toMatchObject({ cwd: "/work" });
    expect(create.mock.calls[0]![0]).not.toHaveProperty("parent");
    expect(create.mock.calls[0]![0]).not.toHaveProperty("labels");
  });

  it("creates nothing when the settings cannot be read", async () => {
    const { paseo, inWorkspace, create } = fakePaseo(null);
    await expect(createSideChat(paseo, "a", quoted, "Why?")).rejects.toThrow("settings");
    expect(inWorkspace).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("creates only on send, and once however often it is pressed", async () => {
    const store = createAskStore();
    const create = vi.fn(async () => "side");
    const created = vi.fn();
    store.open("p", quoted);
    store.type("p", "  ");
    await store.send("p", create, created);
    expect(create).not.toHaveBeenCalled();
    store.type("p", "Why?");
    await Promise.all([store.send("p", create, created), store.send("p", create, created)]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(created).toHaveBeenCalledExactlyOnceWith("side");
    expect(store.get("p")).toBeUndefined();
  });

  it("keeps the question when sending fails, even if dismissed meanwhile", async () => {
    const store = createAskStore();
    store.open("p", quoted);
    store.type("p", "Why?");
    let fail!: (error: Error) => void;
    const sent = store.send("p", () => new Promise((_, reject) => (fail = reject)), vi.fn());
    store.dismiss("p");
    expect(store.get("p")?.hidden).toBe(true);
    // Asking again while it is sending brings the same box back.
    store.open("p", { text: "other" });
    expect(store.get("p")).toMatchObject({ text: quoted.text, hidden: false, sending: true });
    store.dismiss("p");
    fail(new Error("no room"));
    await sent;
    expect(store.get("p")).toMatchObject({
      question: "Why?",
      sending: false,
      hidden: false,
      error: "no room",
    });
    store.dismiss("p");
    expect(store.get("p")).toBeUndefined();
  });
});
