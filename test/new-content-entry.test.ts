// test/new-content-entry.test.ts
import { describe, it, expect, afterEach, vi } from "vitest";
import { load } from "js-yaml";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { createServer } from "http";
import {
  toSlug,
  parseLinkInput,
  extractPageTitle,
  decodeHtmlEntities,
  yamlString,
  resolveTitledUrl,
  entryFilename,
  availableEntryPath,
  todayISO,
} from "../scripts/new-content-entry.ts";
import { buildLinkFile } from "../scripts/add-link.ts";

function frontmatterOf(file: string): Record<string, unknown> {
  const match = file.match(/^---\n([\s\S]*?)\n---/);
  if (!match) throw new Error(`No frontmatter in:\n${file}`);
  return load(match[1]) as Record<string, unknown>;
}

describe("toSlug", () => {
  it("lowercases and replaces spaces with hyphens", () => {
    expect(toSlug("How You Been")).toBe("how-you-been");
  });

  it("strips non-alphanumeric characters", () => {
    expect(toSlug("AIN'T NO DAMN WAY!")).toBe("ain-t-no-damn-way");
  });

  it("collapses multiple hyphens", () => {
    expect(toSlug("Hello   World")).toBe("hello-world");
  });

  it("trims leading and trailing hyphens", () => {
    expect(toSlug("  Hello ")).toBe("hello");
  });
});

describe("parseLinkInput", () => {
  it("parses a markdown link", () => {
    expect(parseLinkInput("[Foo](https://x.com/a)")).toEqual({ title: "Foo", url: "https://x.com/a" });
  });

  it("parses a bare URL with no title", () => {
    expect(parseLinkInput("https://x.com/a")).toEqual({ title: null, url: "https://x.com/a" });
  });

  it("returns null for anything else", () => {
    expect(parseLinkInput("nope")).toBeNull();
  });
});

describe("extractPageTitle", () => {
  const article = "An Example Article";

  it("prefers og:title over a <title> with a site-name prefix", () => {
    const html = `<title>Example Blog | ${article}</title><meta property="og:title" content="${article}">`;
    expect(extractPageTitle(html)).toBe(article);
  });

  it("finds og:title when it comes before <title>", () => {
    const html = `<meta property="og:title" content="${article}"><title>Example Blog | ${article}</title>`;
    expect(extractPageTitle(html)).toBe(article);
  });

  it("finds og:title when content comes before property", () => {
    const html = `<title>Site | ${article}</title><meta content="${article}" property="og:title" />`;
    expect(extractPageTitle(html)).toBe(article);
  });

  it("falls back to a trimmed <title>", () => {
    expect(extractPageTitle("<title>  Plain  </title>")).toBe("Plain");
  });

  it("decodes entities in the title", () => {
    expect(extractPageTitle("<title>Tom &amp; Jerry</title>")).toBe("Tom & Jerry");
  });

  it("returns null when there is no title", () => {
    expect(extractPageTitle("<p>none</p>")).toBeNull();
  });
});

describe("decodeHtmlEntities", () => {
  it("decodes common typographic entities", () => {
    expect(decodeHtmlEntities("a&nbsp;b &mdash; c&ndash;d &lsquo;e&rsquo; &ldquo;f&rdquo;&hellip;")).toBe(
      "a\u00a0b \u2014 c\u2013d \u2018e\u2019 \u201cf\u201d\u2026",
    );
  });

  it("decodes named, decimal, and hex entities", () => {
    expect(decodeHtmlEntities("Tom &amp; Jerry&#8217;s &#x27;x&#x27; &quot;y&quot; &lt;&gt; &apos;&#39;")).toBe(
      "Tom & Jerry’s 'x' \"y\" <> ''",
    );
  });
});

describe("yamlString", () => {
  it("round-trips titles with quotes and colons", () => {
    const title = 'Why "Examples" Matter: A Note';
    expect(load(`title: ${yamlString(title)}`)).toEqual({ title });
  });
});

describe("todayISO", () => {
  const originalTZ = process.env.TZ;

  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = originalTZ;
  });

  it("uses the local date, not the UTC date, late in the evening", () => {
    process.env.TZ = "America/New_York";
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T02:30:00Z")); // 9:30 pm Dec 14 in New York
    expect(todayISO()).toBe("2026-12-14");
  });

  it("follows the machine's time zone wherever it is", () => {
    process.env.TZ = "Asia/Tokyo";
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T20:00:00Z")); // 5 am Dec 15 in Tokyo
    expect(todayISO()).toBe("2026-12-15");
  });
});

describe("entryFilename", () => {
  it("prefixes the slugified title with the date", () => {
    expect(entryFilename("2026-12-14", "An Example Article")).toBe(
      "2026-12-14-an-example-article.md",
    );
  });
});

describe("availableEntryPath", () => {
  it("uses the plain filename when it is free", () => {
    const dir = mkdtempSync(join(tmpdir(), "new-entry-"));
    expect(availableEntryPath(dir, "2026-12-14", "Example")).toBe(join(dir, "2026-12-14-example.md"));
  });

  it("adds a numeric suffix instead of overwriting an existing entry", () => {
    const dir = mkdtempSync(join(tmpdir(), "new-entry-"));
    writeFileSync(join(dir, "2026-12-14-example.md"), "");
    writeFileSync(join(dir, "2026-12-14-example-2.md"), "");
    expect(availableEntryPath(dir, "2026-12-14", "Example")).toBe(join(dir, "2026-12-14-example-3.md"));
  });
});

describe("resolveTitledUrl", () => {
  it("uses the given title without fetching", async () => {
    expect(await resolveTitledUrl("[Given](https://example.invalid/x)")).toEqual({
      title: "Given",
      url: "https://example.invalid/x",
    });
  });

  it("gives up on a page that never responds and falls back to the URL", async () => {
    const server = createServer(() => {}); // accepts the request, never answers
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    const url = `http://127.0.0.1:${port}/slow`;

    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const started = Date.now();
      expect(await resolveTitledUrl(url, { timeoutMs: 100 })).toEqual({ title: url, url });
      expect(Date.now() - started).toBeLessThan(2000);
      expect(stdout).toHaveBeenCalledWith(`Fetching title from ${url}...\n`);
      expect(stderr).toHaveBeenCalledWith("Could not fetch page title, using URL as title.");
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
      server.closeAllConnections();
      server.close();
    }
  });

  it("throws on input that is neither a URL nor a markdown link", async () => {
    await expect(resolveTitledUrl("nope")).rejects.toThrow(
      "Input must be a markdown link [title](url) or a plain URL.",
    );
  });
});

describe("buildLinkFile", () => {
  it("writes link frontmatter that survives quotes and colons in the title", () => {
    const title = 'A "B": C';
    const file = buildLinkFile({ title, url: "https://x.com", date: "2026-12-14" });
    expect(file).toContain("link: https://x.com\n");
    expect(file).toContain("date: 2026-12-14\n");
    expect(frontmatterOf(file).title).toBe(title);
  });
});
