import type { PluginClientContext } from "@getpaseo/plugin/client";
import { z } from "zod";
import { HtmlPage } from "./client/page";
import { SettingsScreen } from "./client/settings";
import { ThemeReporter } from "./client/theme-reporter";
import { PAGE_KIND, PAGE_VERSION, pageItemSchema } from "./shared/contract";

export default function contribute(client: PluginClientContext) {
  client.addTimelineRenderer({
    kind: PAGE_KIND,
    version: PAGE_VERSION,
    schema: pageItemSchema,
    Component: HtmlPage,
  });
  // What index.server.ts leaves where a page was before it moved below the reply.
  client.addTimelineRenderer({
    kind: `${PAGE_KIND}-moved`,
    version: PAGE_VERSION,
    schema: z.object({}),
    Component: () => null,
  });
  client.addSettingsScreen({
    id: "settings",
    title: "HTML pages",
    icon: "AppWindow",
    Component: SettingsScreen,
  });
  client.addChatFooterItem?.({ id: "theme", Component: ThemeReporter });
  return () => {};
}
