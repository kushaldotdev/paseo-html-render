import { type PluginChatFooterItemProps, useRpc } from "@getpaseo/plugin/client";
import { useEffect } from "react";
import { reportThemeRpc } from "../shared/contract";
import { viewerTheme } from "./frame";

let reported = "";

/** Draws nothing. Tells the host which theme this chat uses, so previews match it. */
export function ThemeReporter({ theme, host }: PluginChatFooterItemProps) {
  const report = useRpc(reportThemeRpc);
  const { appearance, colors } = viewerTheme(theme);
  const key = JSON.stringify([host, appearance, colors]);
  useEffect(() => {
    if (key === reported) return;
    reported = key;
    report({ appearance, colors }).catch(() => {
      reported = "";
    });
  });
  return null;
}
