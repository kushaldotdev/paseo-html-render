// startingHeight is adapted from T3 Code (MIT). See THIRD_PARTY_NOTICES.md.
import { z } from "zod";
import { MAX_GALLERY } from "../shared/image-transfer";
import { MAX_ZOOM, MIN_ZOOM } from "../shared/zoom-script";

/** What server/page-script.ts posts. Pages are untrusted, so anything else is ignored. */
const messageSchema = z.discriminatedUnion("phr", [
  z.object({
    phr: z.literal("link"),
    data: z.object({
      url: z.string().max(8192).regex(/^https?:\/\/[^\s]+$/i),
      /** Where in the frame the press was. */
      y: z.number().optional(),
    }),
  }),
  z.object({
    phr: z.literal("image"),
    data: z.object({
      /** The whole address, or its first piece when `length` says there is more. */
      src: z.string().regex(/^(?:https:\/\/|data:image\/)/i),
      length: z.number().int().optional(),
      name: z.string().transform((name) => name.slice(0, 200)),
      y: z.number().optional(),
      /** Where a pressed image is among the page's images, when there are more than one. */
      index: z.number().int().min(0).optional(),
      count: z.number().int().min(2).max(MAX_GALLERY).optional(),
      /** Set on an image the app asked for: the number of that request. */
      turn: z.number().int().positive().optional(),
    }),
  }),
  z.object({ phr: z.literal("image-gone"), data: z.object({ turn: z.number().int().positive() }) }),
  /** From the full-screen image viewer's own page: an arrow key. */
  z.object({ phr: z.literal("step"), data: z.object({ by: z.union([z.literal(-1), z.literal(1)]) }) }),
  z.object({ phr: z.literal("image-chunk"), data: z.object({ chunk: z.string() }) }),
  z.object({
    phr: z.literal("image-failed"),
    data: z.object({ large: z.boolean(), y: z.number().optional() }),
  }),
  z.object({
    phr: z.literal("selection"),
    data: z.object({
      text: z.string().max(8000),
      top: z.number(),
      bottom: z.number(),
      left: z.number(),
      truncated: z.boolean().optional(),
    }),
  }),
  z.object({ phr: z.literal("escape") }),
  /** A pinch changed the level of the full-screen view. */
  z.object({
    phr: z.literal("zoom"),
    data: z.object({
      level: z.number().finite().transform((level) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, level))),
    }),
  }),
]);
export type PageMessage = z.output<typeof messageSchema>;

export function readPageMessage(value: unknown): PageMessage | undefined {
  const parsed = messageSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** Every character that ends a line somewhere, so no part of a selection escapes the quote. */
const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;

export const quote = (text: string, truncated = false) =>
  `${[...text.trim().split(LINE_BREAK), ...(truncated ? ["[Selection cut at 8000 characters]"] : [])]
    .map((line) => `> ${line}`)
    .join("\n")}\n\n`;

/** Frame height before the live page reports its own: the taller of the samples on either side. */
export function startingHeight(
  item: { height: number; heights: ReadonlyArray<readonly [number, number]> },
  width: number,
): number {
  const above = item.heights.findIndex(([sample]) => sample >= width);
  if (item.heights.length === 0) return item.height;
  // Wider than every sample, as in a chat set to its full width: the widest is the nearest.
  if (above === -1) return item.heights.at(-1)![1];
  const [sample, height] = item.heights[above]!;
  return sample === width || above === 0 ? height : Math.max(height, item.heights[above - 1]![1]);
}
