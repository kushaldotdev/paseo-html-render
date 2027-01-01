import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text } from "react-native";

/** The one button under a shown page that opens it full screen. */
export function FullScreenButton({
  theme,
  label = "Full screen",
  height,
  onPress,
}: {
  theme: PluginTheme;
  label?: string;
  height: number;
  onPress(): void;
}) {
  const color = theme.colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${label.replace("Full", "full")}`}
      onPress={onPress}
      // Brings the low one up to a finger's size in the apps. It does nothing on the web, so a
      // phone browser gets the height itself.
      hitSlop={6}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        minHeight: height,
        paddingHorizontal: 10,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      }}
    >
      <Icon name="Maximize2" size={14} color={color} />
      <Text numberOfLines={1} style={{ color, fontSize: theme.fontSize?.sm ?? 13 }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** About 32 px, and a finger's 44 px on a phone. */
export const compactHeight = (phone: boolean) => (phone ? 44 : 32);
