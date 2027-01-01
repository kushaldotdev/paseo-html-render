import { expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@getpaseo/plugin/client/ui", () => ({ Icon: "Icon" }));

const { FullScreenButton, compactHeight } = await import("../client/full-screen-button");
const theme = { colors: { foreground: "#fff", border: "#222", surface1: "#111" } } as any;

const button = (label?: string) => {
  const onPress = () => {};
  const element = FullScreenButton({ theme, label, height: compactHeight(true), onPress }) as any;
  const [icon, text] = element.props.children;
  return { props: element.props, icon: icon.props, text: text.props, onPress };
};

it("is a labelled, bordered button, a finger high on a phone", () => {
  const { props, icon, text, onPress } = button();
  expect(props).toMatchObject({ accessibilityRole: "button", accessibilityLabel: "Open full screen", onPress });
  expect(props.style).toMatchObject({ borderWidth: 1, backgroundColor: "#111", minHeight: 44 });
  expect(icon.name).toBe("Maximize2");
  expect(text.children).toBe("Full screen");
  expect(button("Full screen to see the rest").props.accessibilityLabel).toBe("Open full screen to see the rest");
  expect(compactHeight(false)).toBe(32);
});
