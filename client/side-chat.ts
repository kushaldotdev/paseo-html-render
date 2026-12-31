// "Ask in side chat": a new, independent agent that starts with the conversation so far.
import type { PluginPaseoApi } from "@getpaseo/plugin/client";
import { quote } from "./messages";

export interface Quoted {
  text: string;
  truncated?: boolean;
}

const TITLE_LENGTH = 60;

/**
 * Creates the agent with the original's settings. It has no parent: the plugin withholds its tools
 * from child agents, and the side chat stands on its own.
 */
export async function createSideChat(
  paseo: PluginPaseoApi,
  agentId: string,
  quoted: Quoted,
  question: string,
): Promise<string> {
  const source = paseo.agents.ref(agentId);
  const agent = (await source.refresh())?.agent;
  if (!agent) throw new Error("This chat's settings could not be read.");
  const { attachment } = await source.buildForkContext();
  if (!attachment) throw new Error("This chat has no history yet.");
  // A config needs a model named. An agent on the default reports the one it runs on.
  const model = agent.model ?? agent.runtimeInfo?.model;
  if (!model) throw new Error("This chat's model is not known yet.");
  const options = {
    config: {
      provider: `${agent.provider}/${model}`,
      // Left out when unknown, which gives the provider's default.
      modeId: agent.currentModeId ?? undefined,
      thinkingOptionId: agent.effectiveThinkingOptionId ?? agent.thinkingOptionId ?? undefined,
      options: agent.options,
    },
    title: `Side chat: ${question.trim().split("\n", 1)[0]!.slice(0, TITLE_LENGTH)}`,
    prompt: `About this text from a page shown in the chat:\n\n${quote(quoted.text, quoted.truncated)}${question.trim()}`,
    attachments: [attachment],
  };
  const workspace = agent.workspaceId ? paseo.workspaces.ref(agent.workspaceId) : undefined;
  // A workspace creates its agents in its own folder. One working elsewhere keeps its folder, since
  // the workspace's could let it reach more files.
  const created =
    workspace && (await workspace.refresh())?.workspaceDirectory === agent.cwd
      ? await workspace.agents.create(options)
      : await paseo.agents.create({ ...options, cwd: agent.cwd });
  return created.id;
}

export interface Asking extends Quoted {
  question: string;
  sending: boolean;
  /** Dismissed while sending. It comes back if sending fails. */
  hidden: boolean;
  error?: string;
}

/**
 * The open question boxes, one for each page. Kept outside the components, since a chat row can be
 * mounted again at any time, such as when a turn ends and the page moves below the reply.
 */
export function createAskStore() {
  const asks = new Map<string, Asking>();
  const listeners = new Set<() => void>();
  const set = (key: string, next: Asking | undefined) => {
    if (next) asks.set(key, next);
    else asks.delete(key);
    for (const listener of listeners) listener();
  };
  const change = (key: string, patch: Partial<Asking>) => {
    const current = asks.get(key);
    if (current) set(key, { ...current, ...patch });
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get: (key: string) => asks.get(key),
    open(key: string, { text, truncated }: Quoted) {
      const current = asks.get(key);
      if (current?.sending) change(key, { hidden: false });
      else set(key, { text, truncated, question: "", sending: false, hidden: false });
    },
    type: (key: string, question: string) => change(key, { question }),
    dismiss(key: string) {
      if (asks.get(key)?.sending) change(key, { hidden: true });
      else set(key, undefined);
    },
    /** Sends once however often it is called, and keeps the question if that fails. */
    async send(
      key: string,
      create: (quoted: Quoted, question: string) => Promise<string>,
      created: (agentId: string) => void,
    ) {
      const current = asks.get(key);
      if (!current || current.sending || !current.question.trim()) return;
      change(key, { sending: true, error: undefined });
      let agentId: string;
      try {
        agentId = await create(current, current.question);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        change(key, { sending: false, hidden: false, error: reason.slice(0, 200) });
        return;
      }
      set(key, undefined);
      created(agentId);
    },
  };
}
