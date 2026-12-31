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
import { recallHeight, rememberHeight, zoomBy } from "./frame-logic";
import { startingHeight } from "./messages";
import { useSideChat } from "./side-chat-view";

/** A button of the full-screen header, large enough to press on a phone. */
function HeaderButton({
  label,
  disabled = false,
  onPress,
  children,
}: {
  label: string;
  disabled?: boolean;
  onPress(): void;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minWidth: 44,
        minHeight: 44,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.4 : 1,
      }}
    >
      {children}
    </Pressable>
  );
}

/** Zoom out, the level (press to go back to 100%) and zoom in, as in T3 Code's HtmlRenderDialog. */
function ZoomControls({
  zoom,
  theme,
  onZoom,
}: {
  zoom: number;
  theme: PluginTheme;
  onZoom(zoom: number): void;
}) {
  const color = theme.colors.foreground;
  const percent = `${Math.round(zoom * 100)}%`;
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <HeaderButton label="Zoom out" disabled={zoomBy(zoom, -1) === zoom} onPress={() => onZoom(zoomBy(zoom, -1))}>
        <Icon name="Minus" size={18} color={color} />
      </HeaderButton>
      <HeaderButton label={`Reset zoom, now ${percent}`} onPress={() => onZoom(1)}>
        <Text style={{ color, fontSize: theme.fontSize?.sm ?? 13, minWidth: 40, textAlign: "center" }}>
          {percent}
        </Text>
      </HeaderButton>
      <HeaderButton label="Zoom in" disabled={zoomBy(zoom, 1) === zoom} onPress={() => onZoom(zoomBy(zoom, 1))}>
        <Icon name="Plus" size={18} color={color} />
      </HeaderButton>
    </View>
  );
}

/** Previous, the position and next, for a page with several images. */
function GalleryControls({
  gallery,
  theme,
  onStep,
}: {
  gallery: NonNullable<PageImage["gallery"]>;
  theme: PluginTheme;
  onStep(by: number): void;
}) {
  const color = theme.colors.foreground;
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <HeaderButton label="Previous image" disabled={gallery.index === 0} onPress={() => onStep(-1)}>
        <Icon name="ChevronLeft" size={18} color={color} />
      </HeaderButton>
      <Text accessibilityLiveRegion="polite" style={{ color, fontSize: theme.fontSize?.sm ?? 13 }}>
        {`${gallery.index + 1} of ${gallery.count}`}
      </Text>
      <HeaderButton label="Next image" disabled={gallery.index === gallery.count - 1} onPress={() => onStep(1)}>
        <Icon name="ChevronRight" size={18} color={color} />
      </HeaderButton>
    </View>
  );
}

function FullScreen({
  title,
  theme,
  onClose,
  actions,
  children,
}: {
  title: string;
  theme: PluginTheme;
  onClose(): void;
  /** Controls beside Close, in the header so that they cover neither the page nor the status bar. */
  actions?: ReactNode;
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
          {actions}
          <HeaderButton label="Close" onPress={onClose}>
            <Icon name="X" size={18} color={theme.colors.foreground} />
          </HeaderButton>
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
  const [zoom, setZoom] = useState(1);
  const sideChat = useSideChat(pageId, props);
  const height = recallHeight(pageId, width) ?? startingHeight(item.data, width);
  const muted = { color: theme.colors.foregroundMuted, fontSize: theme.fontSize?.sm ?? 13 };

  // A frame keeps the sites it was opened with, so a change to them mounts it again.
  const sites = JSON.stringify([page.data?.resourceDomains, page.data?.connectDomains]);
  // An image asked for from the viewer must not open it again once closed.
  const showImage = (next: PageImage, moved?: boolean) =>
    setImage((current) => (moved && !current ? current : next));
  const gallery = image?.gallery;
  const step = (by: number) => {
    const next = gallery ? gallery.index + by : -1;
    if (gallery && next >= 0 && next < gallery.count) gallery.show(next);
  };
  const viewer =
    image && page.data ? (
      <FullScreen
        title={image.name || "Image"}
        theme={theme}
        onClose={() => setImage(undefined)}
        actions={gallery ? <GalleryControls gallery={gallery} theme={theme} onStep={step} /> : null}
      >
        <ImageFrame
          // A frame of its own for each image.
          key={gallery?.index}
          image={image}
          page={page.data}
          theme={theme}
          onClose={() => setImage(undefined)}
          onStep={step}
        />
      </FullScreen>
    ) : null;
  const expand = () => {
    setZoom(1);
    setExpanded(true);
  };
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
        onImage={showImage}
        onAsk={sideChat.ask}
        onExpand={expand}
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
            onPress={expand}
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
        <FullScreen
          title={title}
          theme={theme}
          onClose={collapse}
          actions={<ZoomControls zoom={zoom} theme={theme} onZoom={setZoom} />}
        >
          <PageFrame
            key={sites}
            pageId={pageId}
            fill
            zoom={zoom}
            page={page.data}
            agentId={agentId}
            theme={theme}
            onImage={showImage}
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
