import { describe, it, expect } from "vitest";
import { streamExcerpt } from "../lib/stream-excerpt.js";

function words(count, word = "word") {
  return Array.from({ length: count }, () => word).join(" ");
}

describe("streamExcerpt", () => {
  it("leaves a body of exactly 100 words untouched", () => {
    const html = `<p>${words(60)}</p>\n<p>${words(40)}</p>`;
    expect(streamExcerpt(html)).toBe(html);
  });

  it("cuts a body over 100 words to a first paragraph that is already 50+ words", () => {
    const html = `<p>${words(60, "a")}</p>\n<p>${words(41, "b")}</p>`;
    expect(streamExcerpt(html)).toBe(`<p>${words(60, "a")}</p>`);
  });

  it("keeps adding paragraphs until the excerpt reaches 50 words", () => {
    const warning = "<p><strong>Warning</strong>: Spoilers ahead!</p>";
    const second = `<p>${words(48, "b")}</p>`;
    const html = `${warning}\n${second}\n<p>${words(100, "c")}</p>`;
    expect(streamExcerpt(html)).toBe(`${warning}\n${second}`);
  });

  it("skips non-text blocks such as iframes and keeps blockquotes whole", () => {
    const quote = "<blockquote>\n<p>quoted</p>\n</blockquote>";
    const html = `<iframe src="https://bandcamp.com/x"></iframe><p>First para</p>${quote}<p>${words(120)}</p>`;
    expect(streamExcerpt(html)).toBe(`<p>First para</p>\n${quote}\n<p>${words(120)}</p>`);
  });

  it("does not count tag names or attributes as words", () => {
    const html = `<p><a href="https://example.com/a/very/long/path" class="x y z">${words(100)}</a></p>`;
    expect(streamExcerpt(html)).toBe(html);
  });

  it("returns an empty body unchanged", () => {
    expect(streamExcerpt("")).toBe("");
  });

  it("returns long content with no paragraph unchanged", () => {
    const html = `<ul><li>${words(150)}</li></ul>`;
    expect(streamExcerpt(html)).toBe(html);
  });

  it("respects custom word limits", () => {
    const html = `<p>one two</p><p>three</p><p>four</p>`;
    expect(streamExcerpt(html, 3, 2)).toBe("<p>one two</p>");
    expect(streamExcerpt(html, 3, 3)).toBe("<p>one two</p>\n<p>three</p>");
  });
});
