import type { PluginTheme } from "@getpaseo/plugin";
import { openExternalUrl, useComposers } from "@getpaseo/plugin/client";
import { HtmlFrame, type HtmlFrameHandle, Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { type LayoutChangeEvent, Platform, Pressable, Text, View } from "react-native";
import { MAX_FIT_HEIGHT, MAX_HEIGHT, MIN_HEIGHT } from "../shared/contract";
import { imageDocument } from "../shared/image-document";
import { DEFAULT_THEMES, themeCss, withTheme } from "../shared/theme";
import {
  atScale,
  clamp,
  createGalleryRequests,
  createImageAssembly,
  createPressGate,
  createPromptGate,
  createTapGate,
  createThemeSync,
  DESKTOP_WIDTH,
  desktopScale,
  placeNear,
} from "./frame-logic";
import { quote, readPageMessage } from "./messages";
import { holdScrollPosition, onArrowKeys, takeFramePress } from "./web";

export interface LoadedPage {
  html: string;
  resourceDomains: string[];
  connectDomains: string[];
}

export interface PageImage {
  /** Empty when the image is no longer on the page. */
  src: string;
  name: string;
  /** Its place among the page's images, when there are others to show. */
  gallery?: { index: number; count: number; show(index: number): void };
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

const FADE_STEPS = 8;
const FADE_STEP = 6;

/** Under a page cut short: the page fades into the chat, and a button opens all of it. */
function SeeRest({ theme, styles, onPress }: { theme: PluginTheme; styles: Styles; onPress(): void }) {
  return (
    <View>
      {/* Plugins get no gradient, so thin see-through strips stand in. Touches pass through. */}
      <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: "100%" }}>
        {Array.from({ length: FADE_STEPS }, (_, step) => (
          <View
            key={step}
            style={{
              height: FADE_STEP,
              backgroundColor: theme.colors.surface0,
              opacity: (step + 1) / FADE_STEPS,
            }}
          />
        ))}
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={[
          styles.row,
          {
            justifyContent: "center",
            minHeight: 48,
            paddingHorizontal: 12,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface1,
          },
        ]}
      >
        <Icon name="Maximize2" size={16} color={theme.colors.foreground} />
        <Text style={styles.text}>Open full screen to see the rest</Text>
      </Pressable>
    </View>
  );
}

export function PageFrame({
  pageId,
  page,
  agentId,
  theme,
  height,
  fill,
  zoom,
  onZoom,
  desktop,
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
  /**
   * The level of a filling page, which magnifies itself. `asked` counts the levels chosen in the
   * app, as against those the page reports from a pinch.
   */
  zoom?: { level: number; asked: number };
  onZoom?(level: number): void;
  /** Lays a filling page out as wide as on a laptop, and shrinks it to fit. */
  desktop?: boolean;
  /** `moved` marks an image asked for from the viewer, to show only if that is still open. */
  onImage(image: PageImage, moved?: boolean): void;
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
  const [prompts] = useState(createPromptGate);
  const [images] = useState(() =>
    createImageAssembly<{
      name: string;
      y?: number;
      pressed: boolean;
      touched: boolean;
      index?: number;
      count?: number;
      turn?: number;
    }>(),
  );
  const [requests] = useState(createGalleryRequests);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [selection, setSelection] = useState<Selection>();
  const [request, setRequest] = useState<Request>();
  const [requestHeight, setRequestHeight] = useState(90);
  const [problem, setProblem] = useState<string>();
  const [cut, setCut] = useState(false);
  const reload = useReload(pageId);

  useEffect(() => themes.sync(css));
  const scale = fill && desktop ? desktopScale(size.width) : 1;
  // Turns pinching on, so only full screen sends it. Also sent once loaded.
  const sendZoom = () => {
    // In desktop view 100% fits the width, and there is nothing below it.
    if (fill && zoom) frame.current?.postMessage({ phr: "zoom", level: zoom.level, min: desktop ? 1 : 0.5 });
  };
  useEffect(sendZoom, [zoom?.asked, desktop]);
  useEffect(() => holdScrollPosition(wrapper.current), []);

  const styles = useMemo(() => frameStyles(theme), [theme]);

  function open(wanted: Extract<Request, { kind: "link" | "image" }>) {
    prompts.accept();
    setRequest(undefined);
    if (wanted.kind === "image") onImage(wanted.image);
    else openExternalUrl(wanted.url).catch(() => setProblem("The link could not be opened."));
  }

  function place(index: number, count: number): PageImage["gallery"] {
    const show = (next: number) => {
      const turn = requests.ask(next, count);
      frame.current?.postMessage({ phr: "image-get", index: next, turn });
    };
    return { index, count, show };
  }

  /** An image the viewer asked for, or the answer that it has gone. */
  function moveImage(turn: number, src: string, name: string) {
    const at = requests.take(turn);
    if (at) onImage({ src, name, gallery: place(at.index, at.count) }, true);
  }

  /** Whether the page was just pressed. Good for one use. */
  const touched = () =>
    Platform.OS === "web" ? takeFramePress(wrapper.current) : tap.take(Date.now());

  /** Puts up what the page asked for, unless a prompt is up or the page may not ask. */
  function prompt(next: Request, pressed: boolean) {
    if (prompts.allow(next.kind, pressed, Date.now())) setRequest(next);
  }

  function showImage(received: ReturnType<typeof images.add>) {
    if (!received) return;
    const { name, y, pressed, touched, index, count, turn } = received.about;
    if (turn !== undefined) return moveImage(turn, received.src, name);
    requests.drop();
    const gallery = index !== undefined && count !== undefined && index < count;
    const image = { src: received.src, name, gallery: gallery ? place(index, count) : undefined };
    if (pressed) onImage(image);
    else prompt({ kind: "image", image, y }, touched);
  }

  function onMessage(value: unknown) {
    const message = readPageMessage(value);
    // The page reports spots in its own pixels, which desktop view shrinks.
    const spot = (y?: number) => (y === undefined ? undefined : y * scale);
    if (message?.phr === "link") {
      // A page can ask for a link nobody pressed, so the user always sees where it goes.
      prompt({ kind: "link", url: message.data.url, y: spot(message.data.y) }, touched());
    } else if (message?.phr === "image") {
      const { src, length, name, y, index, count, turn } = message.data;
      // An image the viewer asked for needs no press.
      // Judged on the first piece, while the press is fresh.
      // Asked by the page alone, a viewer could be opened over the app again and again.
      const press = turn === undefined && touched();
      const pressed = Platform.OS === "web" ? pressGate(press, Date.now()) : press;
      showImage(images.start(src, length, { name, y: spot(y), pressed, touched: press, index, count, turn }));
    } else if (message?.phr === "image-chunk") {
      showImage(images.add(message.data.chunk));
    } else if (message?.phr === "image-gone") {
      moveImage(message.data.turn, "", "");
    } else if (message?.phr === "image-failed") {
      prompt({ kind: "failed", large: message.data.large, y: spot(message.data.y) }, touched());
    } else if (message?.phr === "escape") {
      onEscape?.();
    } else if (message?.phr === "selection") {
      setSelection(message.data.text ? atScale(message.data, scale) : undefined);
    } else if (message?.phr === "zoom") {
      if (fill) onZoom?.(message.data.level);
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
        style={fill ? { flex: 1, minHeight: 0, overflow: "hidden" } : undefined}
        onTouchStart={({ nativeEvent }) => tap.start(nativeEvent.pageX, nativeEvent.pageY, Date.now())}
        onTouchEnd={({ nativeEvent }) => tap.end(nativeEvent.pageX, nativeEvent.pageY, Date.now())}
      >
        {/* Always there, so that switching views resizes the frame and does not load it again. */}
        <View
          style={
            scale < 1
              ? {
                  position: "absolute",
                  left: 0,
                  top: 0,
                  width: DESKTOP_WIDTH,
                  height: size.height / scale,
                  transform: [{ scale }],
                  transformOrigin: "top left",
                }
              : fill
                ? { flex: 1, minHeight: 0 }
                : undefined
          }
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
              sendZoom();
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
      </View>
      {/* Android may not scroll a page inside the chat. */}
      {cut && onExpand ? <SeeRest theme={theme} styles={styles} onPress={onExpand} /> : null}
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
              onPress={() => {
                prompts.cancel(Date.now());
                setRequest(undefined);
              }}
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
  onStep,
}: {
  image: PageImage;
  page: LoadedPage;
  theme: PluginTheme;
  onClose(): void;
  onStep(by: number): void;
}) {
  const background = (theme.colors.surface0 || DEFAULT_THEMES.dark.colors.surface0).replace(
    /[;{}<>]/g,
    "",
  );
  const html = useMemo(() => imageDocument(image, background), [image, background]);
  // The end of the address is enough to tell images apart, and a data: URL is large.
  const reload = useReload(`image:${image.src.length}:${image.src.slice(-64)}`);
  const styles = useMemo(() => frameStyles(theme), [theme]);
  useEffect(() => onArrowKeys(onStep));
  if (!image.src) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 16 }}>
        <Text style={styles.muted}>This image is no longer on the page.</Text>
      </View>
    );
  }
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
          const message = readPageMessage(value);
          if (message?.phr === "escape") onClose();
          if (message?.phr === "step") onStep(message.data.by);
        }}
      />
      {reload.stopped ? (
        <Problem text={reload.stopped} styles={styles} onRetry={reload.retry} />
      ) : null}
    </View>
  );
}
