import { homedir } from "node:os";
import path from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { agentAccess, INSTRUCTIONS, isRoutineCall, plainTools } from "./server/agents";
import { findBrowser, stopBrowsers } from "./server/browser";
import { FRAME_FIXES } from "./server/frame-fixes";
import { MCP_SERVER_NAME, startMcpServer } from "./server/mcp";
import { PAGE_HEAD } from "./server/page-script";
import { PageStore } from "./server/pages";
import type { ToolDeps } from "./server/tools";
import {
  browserStatusRpc,
  getPageRpc,
  PAGE_KIND,
  PAGE_VERSION,
  type PageItem,
  type Preferences,
  preferences,
  reportThemeRpc,
  type ViewerTheme,
} from "./shared/contract";

export default async function contribute(server: PluginServerContext) {
  const dataDir =
    server.dataDir ??
    path.join(process.env.PASEO_HOME ?? path.join(homedir(), ".paseo"), "plugin-data", "paseo-html-render");
  const settings = server.registerSettings(preferences);
  const store = new PageStore(path.join(dataDir, "pages"));
  let theme: ViewerTheme | undefined;

  async function currentSettings(): Promise<Preferences> {
    const state = await settings.read();
    if (state.status === "ready") return state.values;
    // Unreadable settings must not switch on something the user may have switched off.
    console.error("The plugin settings are invalid; HTML pages stay off until they are reset.");
    return { mode: "off", includeChildAgents: false, allowRemote: false, chromePath: "" };
  }

  const row = (agentId: string, id: string, kind: string, data: PageItem | Record<string, never>) =>
    server.paseo.agents
      .ref(agentId)
      .timeline.append({ type: "plugin", id, kind, version: PAGE_VERSION, data });
  const shown = new Map<string, PageItem[]>();

  const deps: ToolDeps = {
    store,
    settings: currentSettings,
    viewerTheme: () => theme,
    async append(agentId, data) {
      await row(agentId, `page-${data.pageId}`, PAGE_KIND, data);
      shown.set(agentId, [...(shown.get(agentId) ?? []), data]);
    },
  };
  const mcp = await startMcpServer(dataDir, deps);

  server.addHook("agent.open.before", async ({ request }) => {
    const access = agentAccess(request, await currentSettings());
    const { capabilities } = request;
    if (!access.tools || (!capabilities.mcpServers && !capabilities.tools)) return;
    return {
      ...request,
      ...(capabilities.mcpServers
        ? {
            mcpServers: {
              ...request.mcpServers,
              [MCP_SERVER_NAME]: { type: "http" as const, url: mcp.url(request.agentId) },
            },
          }
        : { tools: [...request.tools, ...plainTools(path.join(dataDir, "previews"), deps)] }),
      ...(access.instructions && capabilities.appendSystemPrompt
        ? { appendSystemPrompt: [...(request.appendSystemPrompt ?? []), INSTRUCTIONS] }
        : {}),
    };
  });

  server.addHook("agent.permission.before", async ({ agent, request }) =>
    (await isRoutineCall(request, agent.cwd, (await currentSettings()).allowRemote))
      ? { type: "allow" }
      : undefined,
  );

  // By default Paseo folds a finished turn's rows, pages included, into one line above the reply.
  // Rows after the reply stay open, so each page moves there and leaves an empty row behind.
  server.addHook("agent.turn.after", async ({ agent }) => {
    const pages = shown.get(agent.id) ?? [];
    shown.delete(agent.id);
    for (const data of pages) {
      await row(agent.id, `page-${data.pageId}-kept`, PAGE_KIND, data);
      await row(agent.id, `page-${data.pageId}`, `${PAGE_KIND}-moved`, {});
    }
  });

  server.handle(getPageRpc, async ({ pageId }) => {
    const [page, { allowRemote }] = await Promise.all([store.load(pageId), currentSettings()]);
    return {
      html: PAGE_HEAD + FRAME_FIXES + page.html,
      resourceDomains: allowRemote ? page.resourceDomains : [],
      connectDomains: allowRemote ? page.connectDomains : [],
    };
  });

  server.handle(reportThemeRpc, async (next) => {
    theme = next;
    return { ok: true };
  });

  server.handle(browserStatusRpc, async () => {
    try {
      return { ok: true, message: await findBrowser((await currentSettings()).chromePath) };
    } catch (error) {
      return { ok: false, message: (error as Error).message };
    }
  });

  return async () => {
    await mcp.close();
    await stopBrowsers();
  };
}
