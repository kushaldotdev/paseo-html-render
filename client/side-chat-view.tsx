import { type PluginTimelineItemProps, usePaseo } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMemo, useState, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import { createAskStore, createSideChat, type Quoted } from "./side-chat";

const asks = createAskStore();
/** Hosts that turned out to be unable to hand a conversation on. */
const unsupportedHosts = new Set<string>();

/**
 * `ask` opens the question box, and `box` renders it. `ask` is undefined where the app or the host
 * cannot make a side chat.
 */
export function useSideChat(
  key: string,
  { agentId, host, layout, navigation, theme }: PluginTimelineItemProps,
) {
  const paseo = usePaseo();
  const toast = useToast();
  const asking = useSyncExternalStore(asks.subscribe, () => asks.get(key), () => asks.get(key));
  const [, setUnsupported] = useState(false);
  const canFork = useMemo(
    () => typeof paseo?.agents.ref(agentId).buildForkContext === "function",
    [paseo, agentId],
  );
  const supported =
    canFork &&
    !unsupportedHosts.has(host.id) &&
    typeof navigation?.openAgent === "function" &&
    // Older apps do not have these.
    typeof Modal === "function" &&
    TextInput !== undefined;

  function send() {
    void asks.send(
      key,
      async (quoted, question) => {
        try {
          return await createSideChat(paseo, agentId, quoted, question);
        } catch (error) {
          if (error instanceof Error && error.name === "HostFeatureUnsupportedError") {
            unsupportedHosts.add(host.id);
            setUnsupported(true);
          }
          throw error;
        }
      },
      (created) => {
        try {
          navigation!.openAgent({ agentId: created, serverId: host.id });
        } catch {
          toast.error("The side chat was started but could not be opened. Find it in the agent list.");
        }
      },
    );
  }

  const text = { color: theme.colors.foreground, fontSize: theme.fontSize?.sm ?? 13 };
  const muted = { ...text, color: theme.colors.foregroundMuted };
  const blocked = !asking || asking.sending || !asking.question.trim();
  const box = asking ? (
    <Modal
      title="Ask in side chat"
      icon={<Icon name="MessagesSquare" size={18} color={theme.colors.foreground} />}
      open={!asking.hidden}
      onOpenChange={(open) => {
        if (!open) asks.dismiss(key);
      }}
    >
      <Modal.Content>
        <TextInput
          accessibilityLabel="Your question about the quoted text"
          placeholder="Ask about the quoted text"
          placeholderTextColor={theme.colors.foregroundMuted}
          // On a phone the keyboard would scroll a long quote and cover it before it is read.
          autoFocus={!layout.compact}
          multiline
          // Enter sends, and Shift+Enter starts a line.
          blurOnSubmit
          onSubmitEditing={send}
          editable={!asking.sending}
          value={asking.question}
          onChangeText={(question) => asks.type(key, question)}
          style={{
            ...text,
            // Smaller text makes iOS browsers zoom in.
            fontSize: Math.max(16, text.fontSize),
            minHeight: 72,
            padding: 10,
            borderWidth: 1,
            borderRadius: 8,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface1,
            textAlignVertical: "top",
          }}
        />
        {asking.error ? (
          <Text accessibilityRole="alert" style={text}>
            The side chat could not be started. {asking.error}
          </Text>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Text style={{ ...muted, flex: 1 }}>
            Starts a new chat with a copy of this conversation. This chat stays as it is.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send to a new side chat"
            accessibilityState={{ disabled: blocked, busy: asking.sending }}
            disabled={blocked}
            onPress={send}
            style={{
              minHeight: 40,
              justifyContent: "center",
              paddingHorizontal: 16,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface1,
              opacity: blocked ? 0.5 : 1,
            }}
          >
            <Text style={text}>{asking.sending ? "Sending..." : "Send"}</Text>
          </Pressable>
        </View>
        {/* All of it: the page chose this text, and it is about to be sent. */}
        <View style={{ borderLeftWidth: 3, borderLeftColor: theme.colors.border, paddingLeft: 10 }}>
          <Text selectable style={muted}>
            {asking.text}
            {asking.truncated ? "\n[Selection cut at 8000 characters]" : ""}
          </Text>
        </View>
      </Modal.Content>
    </Modal>
  ) : null;

  return {
    ask: supported ? (quoted: Quoted) => asks.open(key, quoted) : undefined,
    box,
  };
}
