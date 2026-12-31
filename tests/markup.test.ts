import { describe, expect, it } from "vitest";
import { findLocalImages, findOrigins, findViewportHeight, isImage, MAX_ORIGINS } from "../server/markup";
import { PNG } from "./helpers";

describe("viewport height units", () => {
  it.each([
    ["style tag", "<style>body{height:100vh}</style>", "100vh"],
    ["upper case", "<STYLE>body{height:100VH}</STYLE>", "100VH"],
    ["inside calc", "<style>a{height:calc(100dvh - 4px)}</style>", "100dvh"],
    ["vb and vmax", "<style>a{min-height:50vb}</style>", "50vb"],
    ["after a comment", "<style>a{height:/*x*/80vmax}</style>", "80vmax"],
    ["unclosed style tag", "<style>a{height:1svh", "1svh"],
    ["style attribute", '<div style="height: 90vh">', "90vh"],
    ["unquoted attribute", "<div style=height:90vh>", "90vh"],
    ["encoded attribute", '<div style="height:90&#118;h">', "90vh"],
    ["media attribute holding >", '<style media="(width > 1px)">a{height:2vh}</style>', "2vh"],
    ["style block in a script", "<script>el.innerHTML='<style>a{height:100vh}</style>'</script>", "100vh"],
    ["style attribute in a script", "<script>el.innerHTML=`<div style=\"height:70vh\">`</script>", "70vh"],
  ])("rejects a %s", (_, html, found) => {
    expect(findViewportHeight(html)).toBe(found);
  });

  it.each([
    ["visible text", "<p>height:100vh</p>"],
    ["an HTML comment", '<!-- <div style="height:100vh"> -->'],
    ["a CSS comment", "<style>/* 100vh */a{}</style>"],
    ["a CSS string", '<style>a::after{content:"100vh"}</style>'],
    ["base64", '<style>a{background:url(data:image/png;base64,AA+1vh/2vh=)}</style><script>x="ab/1vh+"</script>'],
    ["a class name", "<style>.h-100vh{}.h\\+100vh{}.h\\/100vh{}</style><div class='h-100vh'>"],
    ["vw and vmin", '<style>a{width:100vw;height:50vmin}</style><div style="height:5vw">'],
    ["a title that mentions style=", '<div title="style=height:100vh">'],
    ["a textarea", '<textarea><div style="height:100vh"></textarea>'],
  ])("accepts %s", (_, html) => {
    expect(findViewportHeight(html)).toBeUndefined();
  });
});

describe("local images", () => {
  const paths = (html: string) => findLocalImages(html).map((image) => image.path);

  it("finds them in src, CSS url() and script strings", () => {
    expect(
      paths(
        `<img src="/a/one.png"><style>a{background:url( /a/two.jpg )}b{background:url("/a/three.gif")}</style>` +
          `<script>const a='/a/four.webp', b=\`file:///a/five.svg\`, c="C:\\\\pics\\\\six.png"</script>`,
      ),
    ).toEqual(["/a/one.png", "/a/two.jpg", "/a/three.gif", "/a/four.webp", "file:///a/five.svg", "C:\\\\pics\\\\six.png"]);
  });

  it("reports the span to replace and decodes entities in attributes", () => {
    const html = '<img src="/a/x&amp;y.png">';
    const [image] = findLocalImages(html);
    expect(image!.path).toBe("/a/x&y.png");
    expect(html.slice(image!.start, image!.end)).toBe("/a/x&amp;y.png");
  });

  it("ignores visible text, comments, alt, title, relative, remote and network paths", () => {
    expect(
      paths(
        `<p>"/a/text.png"</p><!-- <img src="/a/c.png"> --><img alt="/a/alt.png" title='/a/title.png' aria-label="/a/l.png">` +
          `<img src="rel.png"><img src="//host/x.png"><img src="https://e.com/x.png"><a href="/a/doc.pdf">`,
      ),
    ).toEqual([]);
  });
});

describe("remote origins", () => {
  const origins = (html: string) => findOrigins(html).connectDomains;

  it("collects what scripts, links, images, CSS and fetch name, but not link targets", () => {
    expect(
      origins(
        `<a href="https://link.example.com">x</a><area href="https://area.example.com"><p>https://text.example.com</p>` +
          `<script src="https://s.example.com/x.js"></script><link href="https://L.example.com:8443/x.css">` +
          `<img src="https://i.example.com/x.png"><style>@import "https://c.example.com/a.css";</style>` +
          `<script>fetch("https:\\/\\/f.example.com/d")</script>`,
      ).sort(),
    ).toEqual(
      [
        "https://c.example.com",
        "https://f.example.com",
        "https://i.example.com",
        "https://l.example.com:8443",
        "https://s.example.com",
      ].sort(),
    );
  });

  it.each(["{s}", "${s}"])("turns a %s map-tile label into a wildcard", (label) => {
    expect(origins(`<script>L.tileLayer("https://${label}.tile.example.org/{z}/{x}.png")</script>`)).toEqual([
      "https://*.tile.example.org",
    ]);
  });

  it("adds the Google Fonts file host", () => {
    expect(origins('<link href="https://fonts.googleapis.com/css2?family=Inter">')).toEqual([
      "https://fonts.googleapis.com",
      "https://fonts.gstatic.com",
    ]);
  });

  it("allows wss for connections only, and no other scheme", () => {
    const found = findOrigins('<script>new WebSocket("wss://w.example.com");fetch("http://h.example.com")</script>');
    expect(found.connectDomains).toEqual(["wss://w.example.com"]);
    expect(found.resourceDomains).toEqual([]);
  });

  it("skips IP addresses, XML namespaces and user info", () => {
    expect(
      origins(
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="https://www.w3.org/1999/xlink"></svg>' +
          '<script>a="https://127.0.0.1/x";b="https://10.0.0.1:8080";c="https://user@evil.example.com"</script>',
      ),
    ).toEqual([]);
  });

  it(`keeps ${MAX_ORIGINS}, dropping script data before tags`, () => {
    const data = Array.from({ length: 40 }, (_, i) => `"https://d${i}.example.com"`).join();
    const found = findOrigins(`<script>x=[${data}]</script><img src="https://tag.example.com/a.png">`);
    expect(found.connectDomains).toHaveLength(MAX_ORIGINS);
    expect(found.connectDomains[0]).toBe("https://tag.example.com");
    expect(found.omitted).toHaveLength(41 - MAX_ORIGINS);
  });
});

describe("image bytes", () => {
  it.each([
    ["png", PNG],
    ["jpeg", Buffer.from("\xff\xd8\xff\xe0", "latin1")],
    ["gif", Buffer.from("GIF89a")],
    ["bmp", Buffer.from("BM\x46\0\0\0\0\0\0\0\x36\0", "latin1")],
    ["webp", Buffer.from("RIFF\0\0\0\0WEBPVP8 ")],
    ["avif", Buffer.from("\0\0\0\x1cftypavif")],
    ["svg", Buffer.from('<?xml version="1.0"?>\n<!-- a --><!DOCTYPE svg PUBLIC "x"><svg xmlns="x"/>')],
  ])("accepts %s", (_, bytes) => {
    expect(isImage(bytes)).toBe(true);
  });

  it.each(["SECRET=1", "BMW_API_KEY=abcdef", "<html><svg></svg></html>", "RIFF\0\0\0\0WAVE"])("refuses %j", (text) => {
    expect(isImage(Buffer.from(text))).toBe(false);
  });

  it("refuses a long run of comments at once", () => {
    const start = performance.now();
    expect(isImage(Buffer.from(`${"<!---->".repeat(500)}x`))).toBe(false);
    expect(performance.now() - start).toBeLessThan(200);
  });
});
