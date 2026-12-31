import type { PluginTheme } from "@getpaseo/plugin";
import { type PluginTimelineItemProps, useRpc } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  StatusBar,
  Text,
  View,
} from "react-native";
import { getPageRpc, type PageItem } from "../shared/contract";
import { ImageFrame, PageFrame, type PageImage } from "./frame";
import { recallHeight, rememberHeight } from "./frame-logic";
import { startingHeight } from "./messages";
import { useSideChat } from "./side-chat-view";

function FullScreen({
  title,
  theme,
  onClose,
  children,
}: {
  title: string;
  theme: PluginTheme;
  onClose(): void;
  children: ReactNode;
}) {
  return (
    <Modal visible animationType="fade" onRequestClose={onClose}>
      <SafeAreaView
        style={{
          flex: 1,
          backgroundColor: theme.colors.surface0,
          // SafeAreaView does nothing on Android, which draws edge to edge.
          paddingTop: Platform.OS === "android" ? (StatusBar.currentHeight ?? 0) : 0,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            paddingLeft: 16,
            paddingRight: 8,
            minHeight: 48,
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
          }}
        >
          <Text
            numberOfLines={1}
            style={{ flex: 1, color: theme.colors.foreground, fontSize: theme.fontSize?.base ?? 15 }}
          >
            {title}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={onClose}
            style={{ padding: 12 }}
          >
            <Icon name="X" size={18} color={theme.colors.foreground} />
          </Pressable>
        </View>
        {children}
      </SafeAreaView>
    </Modal>
  );
}

export function HtmlPage(props: PluginTimelineItemProps<PageItem>) {
  const { item, agentId, theme, layout } = props;
  const { pageId, title } = item.data;
  const getPage = useRpc(getPageRpc);
  const page = useQuery({
    queryKey: ["paseo-html-render", "page", pageId],
    queryFn: () => getPage({ pageId }),
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
  });
  const [width, setWidth] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [image, setImage] = useState<PageImage>();
  const sideChat = useSideChat(pageId, props);
  const height = recallHeight(pageId, width) ?? startingHeight(item.data, width);
  const muted = { color: theme.colors.foregroundMuted, fontSize: theme.fontSize?.sm ?? 13 };

  // A frame keeps the sites it was opened with, so a change to them mounts it again.
  const sites = JSON.stringify([page.data?.resourceDomains, page.data?.connectDomains]);
  const viewer =
    image && page.data ? (
      <FullScreen title={image.name || "Image"} theme={theme} onClose={() => setImage(undefined)}>
        <ImageFrame image={image} page={page.data} theme={theme} onClose={() => setImage(undefined)} />
      </FullScreen>
    ) : null;
  const collapse = () => {
    setExpanded(false);
    setImage(undefined);
  };

  let body: ReactNode;
  if (page.data && width > 0) {
    body = (
      <PageFrame
        key={sites}
        pageId={pageId}
        page={page.data}
        agentId={agentId}
        theme={theme}
        height={height}
        onImage={setImage}
        onAsk={sideChat.ask}
        onExpand={() => setExpanded(true)}
        onHeight={(measured) => rememberHeight(pageId, width, measured)}
      />
    );
  } else if (page.isError) {
    body = (
      <View style={{ padding: 8, gap: 8, alignItems: "flex-start" }}>
        <Text style={muted}>
          This page could not be loaded. {page.error instanceof Error ? page.error.message : ""}
        </Text>
        <Pressable accessibilityRole="button" hitSlop={8} onPress={() => void page.refetch()}>
          <Text style={{ ...muted, color: theme.colors.foreground }}>Try again</Text>
        </Pressable>
      </View>
    );
  } else {
    body = (
      <View style={{ height: Math.min(height, 2000), justifyContent: "center" }}>
        <ActivityIndicator color={theme.colors.foregroundMuted} />
      </View>
    );
  }

  return (
    <View
      style={{ width: "100%", marginVertical: 8 }}
      onLayout={(event) => {
        // A hidden tab measures 0, and unmounting the page would lose what the user did in it.
        const next = Math.round(event.nativeEvent.layout.width);
        if (next > 0) setWidth(next);
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8 }}>
        <Text numberOfLines={1} style={{ ...muted, flex: 1 }}>
          {title}
        </Text>
        {page.data ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open ${title} full screen`}
            hitSlop={8}
            onPress={() => setExpanded(true)}
            // hitSlop does nothing on the web, so a phone browser needs the size itself.
            style={{ padding: layout.compact ? 13 : 6 }}
          >
            <Icon name="Maximize2" size={14} color={theme.colors.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>
      {body}
      {/* iOS cannot show two sibling modals, so the image viewer goes inside the open one. */}
      {expanded && page.data ? (
        <FullScreen title={title} theme={theme} onClose={collapse}>
          <PageFrame
            key={sites}
            pageId={pageId}
            fill
            page={page.data}
            agentId={agentId}
            theme={theme}
            onImage={setImage}
            onEscape={collapse}
            onQuoted={collapse}
            onAsk={sideChat.ask}
          />
          {viewer}
        </FullScreen>
      ) : (
        viewer
      )}
      {sideChat.box}
    </View>
  );
}
