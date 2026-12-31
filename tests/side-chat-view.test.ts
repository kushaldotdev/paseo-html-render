import { beforeEach, expect, it, vi } from "vitest";

const paseo = vi.hoisted(() => ({ fork: true }));
vi.mock("react", () => ({
  useMemo: (make: () => unknown) => make(),
  useState: (start: unknown) => [start, () => {}],
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
}));
vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@getpaseo/plugin/client", () => ({
  usePaseo: () => ({
    agents: { ref: () => (paseo.fork ? { buildForkContext: () => {} } : {}) },
  }),
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  Icon: "Icon",
  Modal: Object.assign(() => null, { Content: "Content" }),
  TextInput: {},
  useToast: () => ({}),
}));

const { useSideChat } = await import("../client/side-chat-view");
const props = (navigation: unknown) =>
  ({ agentId: "a", host: { id: "h" }, theme: { colors: {} }, layout: {}, navigation }) as any;

beforeEach(() => void (paseo.fork = true));

it("is offered only where the app and the host can make one", () => {
  const navigation = { openAgent: () => {} };
  expect(useSideChat("p", props(navigation)).ask).toBeTypeOf("function");
  expect(useSideChat("p", props(undefined)).ask).toBeUndefined();
  paseo.fork = false;
  expect(useSideChat("p", props(navigation)).ask).toBeUndefined();
});
