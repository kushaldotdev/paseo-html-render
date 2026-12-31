import { describe, expect, it } from "vitest";
import { findLocalImages, findOrigins, findViewportHeight } from "../server/markup";

const SIZE = 5 * 1024 * 1024;
const fill = (head: string, unit: string) => head + unit.repeat(Math.ceil((SIZE - head.length) / unit.length));

// A quadratic pattern takes minutes on these; linear ones take seconds at most, even
// on a busy machine.
describe("5 MB of hostile markup", { timeout: 90_000 }, () => {
  it.each([
    ["< runs", "", "<"],
    ["tag name runs", "", "<a"],
    ["unfinished tags", "", "<a "],
    ["unclosed double quote", '<a x="', "a"],
    ["alternating unclosed quotes", "", `<a '<a "`],
    ["attribute run", "<div ", "a=b "],
    ["space before =", "<div style", " "],
    ["unclosed comments", "", "<!--"],
    ["CSS comments", "<style>", "/*"],
    ["CSS strings", "<style>", "'\\\n"],
    ["CSS url(", "<style>", "url( "],
    ["digits", "<style>", "1."],
    ["style tags in a script", "<script>", "<style "],
    ["style attributes in a script", "<script>", ' style="'],
    ["unfinished close tags", "<script>", "</script "],
    ["empty scripts", "", "<script></script>"],
    ["host labels", "<script>https://", "a."],
    ["host hyphens", "<script>https://", "a-"],
    ["map labels", "<script>", "https://${"],
    ["image quotes", "<script>", `"/'/\`/`],
    ["image url(", "<style>", "url(/"],
    ["text attributes", "<img ", ' alt="x'],
  ])("%s", (_, head, unit) => {
    const html = fill(head, unit);
    const start = performance.now();
    findViewportHeight(html);
    findLocalImages(html);
    findOrigins(html);
    expect(performance.now() - start).toBeLessThan(60_000);
  });
});
