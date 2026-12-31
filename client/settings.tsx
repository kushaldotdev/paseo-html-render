import { type PluginSurfaceProps, useRpc, useSettings } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text } from "react-native";
import { browserStatusRpc, type Preferences, preferences } from "../shared/contract";

const MODES = [
  { label: "Automatic", value: "auto" },
  { label: "Only when I ask", value: "ask" },
  { label: "Off", value: "off" },
] as const;

export function SettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(preferences);
  const browserStatus = useRpc(browserStatusRpc);
  const [chromePath, setChromePath] = useState<string>();
  const [failed, setFailed] = useState<keyof Preferences>();
  const queries = useQueryClient();
  const browser = useQuery({
    queryKey: ["paseo-html-render", "browser", settings.status === "ready" ? settings.revision : ""],
    queryFn: () => browserStatus({}),
    enabled: settings.status === "ready",
  });
  const muted = { color: theme.colors.foregroundMuted, fontSize: theme.fontSize?.sm ?? 13 };

  if (settings.status === "loading") return <Text style={muted}>Loading…</Text>;
  if (settings.status === "error") {
    return (
      <SettingsSection title="Settings">
        <SettingsCard>
          <SettingsAction
            label="The settings could not be loaded"
            hint={settings.error}
            actionLabel="Try again"
            onPress={() => void settings.reload()}
          />
        </SettingsCard>
      </SettingsSection>
    );
  }
  if (settings.status === "invalid") {
    return (
      <SettingsSection title="Settings">
        <SettingsCard>
          <SettingsAction
            label="The saved settings could not be read"
            hint="HTML pages stay off until they are reset."
            error={settings.saveError ? "The settings could not be reset. Try again." : null}
            actionLabel="Reset"
            onPress={async () => {
              if (await settings.reset()) {
                await queries.invalidateQueries({ queryKey: ["paseo-html-render", "page"] });
              }
            }}
          />
        </SettingsCard>
      </SettingsSection>
    );
  }

  const { values, revision, saving } = settings;
  async function save(field: keyof Preferences, change: Partial<Preferences>) {
    setFailed(undefined);
    if (!(await settings.save({ ...values, ...change }, revision))) return setFailed(field);
    // Shown pages were fetched with the sites the old setting allowed.
    if (field === "allowRemote") {
      await queries.invalidateQueries({ queryKey: ["paseo-html-render", "page"] });
    }
  }
  const errorFor = (field: keyof Preferences) =>
    failed === field ? "The change could not be saved. Try again." : null;
  return (
    <>
      <SettingsSection title="Agents">
        <SettingsCard>
          <SettingsSelect
            label="Show HTML pages"
            hint="Automatic adds a few lines to each agent's instructions, so it uses a page when one explains better than text. An open agent picks up a change when its session next opens; Off applies at once."
            value={values.mode}
            error={errorFor("mode")}
            options={MODES}
            disabled={saving}
            onValueChange={(mode) => void save("mode", { mode })}
          />
          <SettingsSwitch
            label="Include agents started by other agents"
            hint="Their chats are usually read by the agent that started them."
            value={values.includeChildAgents}
            error={errorFor("includeChildAgents")}
            disabled={saving}
            onValueChange={(includeChildAgents) => void save("includeChildAgents", { includeChildAgents })}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Privacy">
        <SettingsCard>
          <SettingsSwitch
            label="Load files from other sites"
            hint="A page can load from the HTTPS sites its code names, and can send them anything it shows. Off stops that loading, also on pages you reopen. A shown page can still send data out in two ways, even when this is off: by moving to another address, and through WebRTC, the browser's direct connections."
            value={values.allowRemote}
            error={errorFor("allowRemote")}
            disabled={saving}
            onValueChange={(allowRemote) => void save("allowRemote", { allowRemote })}
          />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Previews">
        <SettingsCard>
          <SettingsRow
            label="Browser"
            hint={
              browser.data?.ok
                ? `Agents check pages with ${browser.data.message}`
                : "Agents need Chrome or Chromium on the host to check a page before they show it."
            }
            error={
              browser.data && !browser.data.ok
                ? browser.data.message
                : browser.isError
                  ? "The browser could not be checked."
                  : null
            }
          />
          <SettingsInput
            label="Browser path"
            hint="Leave empty to find one automatically."
            initialValue={values.chromePath}
            placeholder="/usr/bin/google-chrome"
            disabled={saving}
            onChangeText={setChromePath}
          />
          <SettingsAction
            label="Save the browser path"
            error={errorFor("chromePath")}
            actionLabel="Save"
            disabled={saving || chromePath === undefined || chromePath.trim() === values.chromePath}
            onPress={() => void save("chromePath", { chromePath: (chromePath ?? "").trim() })}
          />
        </SettingsCard>
      </SettingsSection>
    </>
  );
}
