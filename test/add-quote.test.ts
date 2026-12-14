// test/add-quote.test.ts
import { describe, it, expect } from "vitest";
import { load } from "js-yaml";
import { buildQuoteFile } from "../scripts/add-quote.ts";

function frontmatterOf(file: string): Record<string, unknown> {
  const match = file.match(/^---\n([\s\S]*?)\n---/);
  if (!match) throw new Error(`No frontmatter in:\n${file}`);
  return load(match[1]) as Record<string, unknown>;
}

describe("buildQuoteFile", () => {
  const sourceUrl = "https://example.com/blog/an-example-article/";

  it("defaults source to the page title and leaves the quote empty to fill in", () => {
    const file = buildQuoteFile({ source: "An Example Article", sourceUrl, date: "2026-12-14" });
    const data = frontmatterOf(file);
    expect(data.source).toBe("An Example Article");
    expect(data.source_url).toBe(sourceUrl);
    expect(file).toContain("date: 2026-12-14\n");
    expect(data.quote).toBe("");
  });

  it("survives quotes and colons in the source", () => {
    const source = 'Why "Examples" Matter: A Note';
    expect(frontmatterOf(buildQuoteFile({ source, sourceUrl, date: "2026-12-14" })).source).toBe(source);
  });
});
