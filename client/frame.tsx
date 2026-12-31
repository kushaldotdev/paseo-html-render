import type { PluginTheme } from "@getpaseo/plugin";
import { openExternalUrl, useComposers } from "@getpaseo/plugin/client";
import { HtmlFrame, type HtmlFrameHandle, Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { type LayoutChangeEvent, Platform, Pressable, Text, View } from "react-native";
import { MAX_FIT_HEIGHT, MAX_HEIGHT, MIN_HEIGHT } from "../shared/contract";
import { imageDocument } from "../shared/image-document";
import { DEFAULT_THEMES, themeCss, withTheme } from "../shared/theme";
import {
  clamp,
  createImageAssembly,
  createPressGate,
  createTapGate,
  createThemeSync,
  placeNear,
} from "./frame-logic";
import { quote, readPageMessage } from "./messages";
import { holdScrollPosition, takeFramePress } from "./web";

export interface LoadedPage {
  html: string;
  resourceDomains: string[];
  connectDomains: string[];
}

export interface PageImage {
  src: string;
  name: string;
}

export function viewerTheme(theme: PluginTheme) {
  return { appearance: theme.appearance ?? "dark", colors: theme.colors } as const;
}

// A web view taller than this is unreliable on phones, so a longer page scrolls inside its frame.
const FRAME_BOUNDS = {
  min: MIN_HEIGHT,
  max: Platform.OS === "web" ? MAX_FIT_HEIGHT : MAX_HEIGHT,
};
const MENU_HEIGHT = 36;

// Paseo's web frame blanks a page as "navigated" when its ready signal arrives over 50 ms after the
// load event, which a busy machine does. A frame refused before it was ever ready is mounted again.
const RELOADS = 2;
/** Pages that used up their retries, so a row mounted again does not send their requests again. */
const gaveUp = new Set<string>();

function useReload(id: string) {
  const [attempt, setAttempt] = useState(0);
  const [stopped, setStopped] = useState<string>();
  const ready = useRef(false);
  const retries = useRef(gaveUp.has(id) ? RELOADS : 0);
  const remount = () => {
    ready.current = false;
    setStopped(undefined);
    setAttempt((current) => current + 1);
  };
  return {
    key: attempt,
    /** Why the frame is blank, if it is. */
    stopped,
    onReady() {
      ready.current = true;
      gaveUp.delete(id);
    },
    onError(event: { type: string }) {
      if (event.type === "load") setStopped("The page could not be loaded.");
      if (event.type !== "navigation") return;
      if (ready.current) {
        setStopped("The page tried to leave and was stopped.");
      } else if (retries.current < RELOADS) {
        retries.current += 1;
        remount();
      } else {
        gaveUp.add(id);
        if (gaveUp.size > 100) gaveUp.delete(gaveUp.values().next().value!);
        setStopped("The page did not open. It was too slow to start, or it tried to leave.");
      }
    },
    retry() {
      gaveUp.delete(id);
      retries.current = 0;
      remount();
    },
  };
}

function frameStyles(theme: PluginTheme) {
  const size = theme.fontSize?.sm ?? 13;
  return {
    floating: {
      position: "absolute" as const,
      minHeight: MENU_HEIGHT,
      paddingHorizontal: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface1,
    },
    row: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6 },
    button: { paddingVertical: 8, paddingHorizontal: 6 },
    text: { color: theme.colors.foreground, fontSize: size },
    muted: { color: theme.colors.foregroundMuted, fontSize: size },
  };
}
type Styles = ReturnType<typeof frameStyles>;

function Problem({ text, styles, onRetry }: { text: string; styles: Styles; onRetry?(): void }) {
  return (
    <View style={[styles.row, { paddingHorizontal: 8, flexWrap: "wrap" }]}>
      <Text style={styles.muted}>{text}</Text>
      {onRetry ? (
        <Pressable accessibilityRole="button" hitSlop={8} style={styles.button} onPress={onRetry}>
          <Text style={styles.text}>Try again</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

interface Selection {
  text: string;
  truncated?: boolean;
  top: number;
  bottom: number;
  left: number;
}

/** Its own component, so that only a shown button re-renders as the user types in the composer. */
function QuoteButton({
  agentId,
  selection,
  frame,
  theme,
  styles,
  onAsk,
  onDone,
}: {
  onAsk?(selection: Selection): void;
  agentId: string;
  selection: Selection;
  frame: { width: number; height: number };
  theme: PluginTheme;
  styles: Styles;
  onDone(): void;
}) {
  const [composer] = useComposers({ agentId });
  // Starting as wide as the frame puts it at the left edge, where its own width can be measured.
  const [size, setSize] = useState({ width: frame.width, height: MENU_HEIGHT });
  if (!composer && !onAsk) return null;
  const action = [styles.row, styles.button];
  return (
    <View
      onLayout={(event) => setSize(event.nativeEvent.layout)}
      style={[
        styles.floating,
        styles.row,
        {
          flexWrap: "wrap",
          maxWidth: frame.width - 8,
          paddingHorizontal: 4,
          top: placeNear(selection.top, selection.bottom, size.height, frame.height),
          left: clamp(selection.left, size.width, frame.width),
        },
      ]}
    >
      {composer ? (
        <Pressable
          accessibilityRole="button"
          style={action}
          onPress={() => {
            composer.insertText(quote(selection.text, selection.truncated));
            onDone();
            composer.focus().catch(() => {});
          }}
        >
          <Icon name="Quote" size={14} color={theme.colors.foregroundMuted} />
          <Text style={styles.text}>
            {selection.truncated ? "Quote first 8000 characters" : "Quote in message"}
          </Text>
        </Pressable>
      ) : null}
      {onAsk ? (
        <Pressable
          accessibilityRole="button"
          style={action}
          onPress={() => {
            onDone();
            onAsk(selection);
          }}
        >
          <Icon name="MessagesSquare" size={14} color={theme.colors.foregroundMuted} />
          <Text style={styles.text}>Ask in side chat</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** What a page asked to open and the user has not agreed to, or an image that cannot be opened. */
type Request = { y?: number } & (
  | { kind: "link"; url: string }
  | { kind: "image"; image: PageImage }
  | { kind: "failed"; large: boolean }
);

const pressGate = createPressGate();

export function PageFrame({
  pageId,
  page,
  agentId,
  theme,
  height,
  fill,
  onImage,
  onEscape,
  onQuoted,
  onAsk,
  onExpand,
  onHeight,
}: {
  pageId: string;
  page: LoadedPage;
  agentId: string;
  theme: PluginTheme;
  /** Starting height. Leave out with `fill`. */
  height?: number;
  fill?: boolean;
  onImage(image: PageImage): void;
  onEscape?(): void;
  onQuoted?(): void;
  /** Asks about selected text in a new chat. Left out where that cannot be done. */
  onAsk?(selection: { text: string; truncated?: boolean }): void;
  /** Opens the page full screen. */
  onExpand?(): void;
  onHeight?(height: number): void;
}) {
  const frame = useRef<HtmlFrameHandle>(null);
  const wrapper = useRef<View>(null);
  const css = useMemo(() => themeCss(viewerTheme(theme)), [theme]);
  // A changed document reloads the page, so later themes are posted into the running one.
  const [startCss] = useState(css);
  const html = useMemo(() => withTheme(page.html, startCss), [page.html, startCss]);
  const csp = useMemo(
    () => ({ resourceDomains: page.resourceDomains, connectDomains: page.connectDomains }),
    [page.resourceDomains, page.connectDomains],
  );
  const [themes] = useState(() =>
    createThemeSync(startCss, (next) => frame.current?.postMessage({ phr: "theme", css: next })),
  );
  const [tap] = useState(createTapGate);
  const [images] = useState(() =>
    createImageAssembly<{ name: string; y?: number; pressed: boolean }>(),
  );
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [selection, setSelection] = useState<Selection>();
  const [request, setRequest] = useState<Request>();
  const [requestHeight, setRequestHeight] = useState(90);
  const [problem, setProblem] = useState<string>();
  const [cut, setCut] = useState(false);
  const reload = useReload(pageId);

  useEffect(() => themes.sync(css));
  useEffect(() => holdScrollPosition(wrapper.current), []);

  const styles = useMemo(() => frameStyles(theme), [theme]);

  function open(wanted: Extract<Request, { kind: "link" | "image" }>) {
    setRequest(undefined);
    if (wanted.kind === "image") onImage(wanted.image);
    else openExternalUrl(wanted.url).catch(() => setProblem("The link could not be opened."));
  }

  function showImage(received: ReturnType<typeof images.add>) {
    if (!received) return;
    const { name, y, pressed } = received.about;
    const image = { src: received.src, name };
    if (pressed) onImage(image);
    else setRequest({ kind: "image", image, y });
  }

  function onMessage(value: unknown) {
    const message = readPageMessage(value);
    if (message?.phr === "link") {
      // A page can ask for a link nobody pressed, so the user always sees where it goes.
      setRequest({ kind: "link", url: message.data.url, y: message.data.y });
    } else if (message?.phr === "image") {
      const { src, length, name, y } = message.data;
      // Judged on the first piece, while the press is fresh.
      // Asked by the page alone, a viewer could be opened over the app again and again.
      const pressed =
        Platform.OS === "web"
          ? pressGate(takeFramePress(wrapper.current), Date.now())
          : tap.take(Date.now());
      showImage(images.start(src, length, { name, y, pressed }));
    } else if (message?.phr === "image-chunk") {
      showImage(images.add(message.data.chunk));
    } else if (message?.phr === "image-failed") {
      setRequest({ kind: "failed", ...message.data });
    } else if (message?.phr === "escape") {
      onEscape?.();
    } else if (message?.phr === "selection") {
      setSelection(message.data.text ? message.data : undefined);
    }
  }

  function measure(event: LayoutChangeEvent) {
    const { width, height: next } = event.nativeEvent.layout;
    // A hidden tab measures nothing.
    if (width > 0) setSize({ width, height: next });
  }

  return (
    <View style={fill ? { flex: 1, minHeight: 0 } : undefined} onLayout={measure}>
      {/* Only touches on the page count as a tap, not those on the controls around it. */}
      <View
        ref={wrapper}
        style={fill ? { flex: 1, minHeight: 0 } : undefined}
        onTouchStart={({ nativeEvent }) => tap.start(nativeEvent.pageX, nativeEvent.pageY, Date.now())}
        onTouchEnd={({ nativeEvent }) => tap.end(nativeEvent.pageX, nativeEvent.pageY, Date.now())}
      >
        <HtmlFrame
          key={reload.key}
          ref={frame}
          html={html}
          csp={csp}
          {...(fill ? { fill: true } : { autoHeight: FRAME_BOUNDS, height })}
          onLoad={() => {
            reload.onReady();
            themes.loaded(css);
          }}
          onContentHeight={({ height: content }) => {
            if (fill) return;
            setCut(Platform.OS === "android" && content > FRAME_BOUNDS.max);
            onHeight?.(Math.min(FRAME_BOUNDS.max, Math.max(FRAME_BOUNDS.min, content)));
          }}
          onMessage={onMessage}
          onError={(event) => {
            if (event.type === "script") setProblem("Part of this page may not work: it has a script error.");
            if (event.type === "navigation" || event.type === "load") setProblem(undefined);
            reload.onError(event);
          }}
        />
      </View>
      {/* Android may not scroll a page inside the chat. */}
      {cut && onExpand ? (
        <Pressable accessibilityRole="button" style={[styles.button, { paddingHorizontal: 8 }]} onPress={onExpand}>
          <Text style={styles.text}>Open full screen to see the rest</Text>
        </Pressable>
      ) : null}
      {selection ? (
        <QuoteButton
          agentId={agentId}
          selection={selection}
          frame={size}
          theme={theme}
          styles={styles}
          onAsk={onAsk}
          onDone={() => {
            setSelection(undefined);
            onQuoted?.();
          }}
        />
      ) : null}
      {request ? (
        <View
          onLayout={(event) => setRequestHeight(event.nativeEvent.layout.height)}
          style={[
            styles.floating,
            {
              left: 8,
              right: 8,
              paddingVertical: 8,
              // Beside the press, since the end of a tall frame may be off the screen.
              top: placeNear(request.y ?? 0, request.y ?? 0, requestHeight, size.height),
            },
          ]}
        >
          <Text numberOfLines={3} style={styles.muted}>
            {request.kind === "link"
              ? request.url
              : request.kind === "image"
                ? `Open image ${request.image.name}`
                : request.large
                  ? "This image is too large to open."
                  : "This image cannot be opened."}
          </Text>
          <View style={[styles.row, { justifyContent: "flex-end" }]}>
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              style={styles.button}
              onPress={() => setRequest(undefined)}
            >
              <Text style={styles.muted}>{request.kind === "failed" ? "OK" : "Cancel"}</Text>
            </Pressable>
            {request.kind !== "failed" ? (
              <Pressable
                accessibilityRole={request.kind === "link" ? "link" : "button"}
                hitSlop={8}
                style={styles.button}
                onPress={() => open(request)}
              >
                <Text style={styles.text}>
                  {request.kind === "link" ? "Open link" : "Open image"}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
      {reload.stopped ? (
        <Problem text={reload.stopped} styles={styles} onRetry={reload.retry} />
      ) : problem ? (
        <Problem text={problem} styles={styles} />
      ) : null}
    </View>
  );
}

export function ImageFrame({
  image,
  page,
  theme,
  onClose,
}: {
  image: PageImage;
  page: LoadedPage;
  theme: PluginTheme;
  onClose(): void;
}) {
  const background = (theme.colors.surface0 || DEFAULT_THEMES.dark.colors.surface0).replace(
    /[;{}<>]/g,
    "",
  );
  const html = useMemo(() => imageDocument(image, background), [image, background]);
  // The end of the address is enough to tell images apart, and a data: URL is large.
  const reload = useReload(`image:${image.src.length}:${image.src.slice(-64)}`);
  const styles = useMemo(() => frameStyles(theme), [theme]);
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <HtmlFrame
        key={reload.key}
        onLoad={reload.onReady}
        onError={reload.onError}
        fill
        html={html}
        csp={{ resourceDomains: page.resourceDomains }}
        onMessage={(value) => {
          if (readPageMessage(value)?.phr === "escape") onClose();
        }}
      />
      {reload.stopped ? (
        <Problem text={reload.stopped} styles={styles} onRetry={reload.retry} />
      ) : null}
    </View>
  );
}
