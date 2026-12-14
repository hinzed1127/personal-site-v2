import { describe, it, expect } from "vitest";
import { build, findByUrl } from "./helpers.js";

// Stream behavior is tested against the draft fixtures in test/fixtures/stream/
// (dated 2000-01-01..03, so they always sort below real entries):
//   link-long  (Jan 3): short opener, then enough words to be excerpted
//   quote      (Jan 2)
//   link-short (Jan 1): one sentence, shown in full
const LONG_LINK_URL = "/links/test-fixture-long/";
const SHORT_LINK_URL = "/links/test-fixture-short/";
const QUOTE_URL = "/quotes/test-fixture-quote/";
// The quote fixture's source contains "<" and "&" to prove it is HTML-escaped.
const QUOTE_ATTRIBUTION = '— <a href="https://example.com/fixture-quote">Test &lt;Source&gt; &amp; Co</a>';

function isPageUnder(prefix) {
  return r => typeof r.url === "string" && r.url.startsWith(prefix) && r.url !== prefix;
}

// The HTML of one stream entry: from its first marker up to the next entry's
// opening tag (or the end of the page).
function entryHtml(index, startMarker) {
  const start = index.content.indexOf(startMarker);
  expect(start).toBeGreaterThan(-1);
  const next = index.content.indexOf('<div class="stream-entry">', start);
  return index.content.slice(start, next === -1 ? undefined : next);
}

describe("links page", () => {
  it("renders the /links/ route with a nav link", async () => {
    const page = findByUrl(await build(), "/links/");
    expect(page).toBeDefined();
    expect(page.content).toContain('href="/links/"');
  });

  // Real content checks are structural only: they prove the links/ and quotes/
  // directory data wire entries into pages and the stream, without depending on
  // what any particular entry says.
  it("gives every link entry a page that links out to its article", async () => {
    const linkPages = (await build()).filter(isPageUnder("/links/"));
    expect(linkPages.length).toBeGreaterThan(0);
    for (const page of linkPages) {
      expect(page.content).toMatch(/Link: <a href="https?:\/\//);
    }
  });

  it("lists every link and quote page in the stream", async () => {
    const results = await build();
    const index = findByUrl(results, "/links/");
    const entryPages = [...results.filter(isPageUnder("/links/")), ...results.filter(isPageUnder("/quotes/"))];
    for (const page of entryPages) {
      expect(index.content).toContain(`href="${page.url}"`);
    }
  });

  it("serves real quotes at /quotes/<filename>/", async () => {
    const quotePages = (await build()).filter(
      r => typeof r.url === "string" && r.inputPath.startsWith("./quotes/")
    );
    for (const page of quotePages) {
      const filename = page.inputPath.split("/").pop().replace(/\.md$/, "");
      expect(page.url).toBe(`/quotes/${filename}/`);
    }
  });
});

describe("quote pages", () => {
  it("render the quote, attribution, and commentary", async () => {
    const page = findByUrl(await build(), QUOTE_URL);
    expect(page).toBeDefined();
    expect(page.content).toMatch(/<blockquote>\s*<p>The fixture quote is short and to the point\.<\/p>/);
    expect(page.content).toContain(QUOTE_ATTRIBUTION);
    expect(page.content).toContain("Fixture commentary.");
  });
});

describe("links stream", () => {
  it("shows quotes inline with attribution, commentary, and a permalink", async () => {
    const quote = entryHtml(findByUrl(await build(), "/links/"), "The fixture quote is short");
    expect(quote).toContain(QUOTE_ATTRIBUTION);
    expect(quote).toContain("Fixture commentary.");
    expect(quote).toContain(`href="${QUOTE_URL}"`);
    expect(quote).not.toContain("continue reading");
  });

  it("links each title out to the article, HTML-escaped", async () => {
    const index = findByUrl(await build(), "/links/");
    expect(index.content).toContain(
      '<a href="https://example.com/fixture-long" target="_blank" rel="noopener">Fixture &lt;Long&gt; &amp; Link</a>'
    );
  });

  it("interleaves links and quotes by date, newest first", async () => {
    const index = findByUrl(await build(), "/links/");
    const positions = [LONG_LINK_URL, QUOTE_URL, SHORT_LINK_URL].map(url => index.content.indexOf(`href="${url}"`));
    expect(positions.every(p => p > -1)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("excerpts long entries past a short opener, with a continue-reading link", async () => {
    const entry = entryHtml(findByUrl(await build(), "/links/"), "Fixture &lt;Long&gt;");
    expect(entry).toContain("Fixture opener.");
    expect(entry).toContain("Fixture second paragraph");
    expect(entry).not.toContain("Fixture closing paragraph");
    expect(entry).toContain(`<a href="${LONG_LINK_URL}">continue reading →</a>`);
  });

  it("shows short entries in full, without a continue-reading link", async () => {
    const entry = entryHtml(findByUrl(await build(), "/links/"), "Fixture Short Link");
    expect(entry).toContain("Fixture short body, shown in full.");
    expect(entry).not.toContain("continue reading");
  });
});

describe("stream fixtures in production", () => {
  it("are never built", async () => {
    const results = await build("production");
    for (const url of [LONG_LINK_URL, SHORT_LINK_URL, QUOTE_URL]) {
      expect(findByUrl(results, url)).toBeUndefined();
    }
    expect(findByUrl(results, "/links/").content).not.toMatch(/fixture/i);
  });
});
