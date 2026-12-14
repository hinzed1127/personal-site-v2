// Shared helpers for creating a new content entry (link, quote, album) from the
// add-* scripts: parsing "[title](url)" or bare-URL input, fetching a page's title,
// writing frontmatter values safely, and picking a filename that won't overwrite.

import { execSync } from "child_process";
import { existsSync, writeFileSync } from "fs";
import { join } from "path";

export function toSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

// The date where the machine is, not in UTC: an entry written at 9 pm in New York
// is dated that day, and macOS updates the time zone as you travel.
export function todayISO(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function entryFilename(date: string, title: string): string {
  return `${date}-${toSlug(title)}.md`;
}

// Several quotes are often pulled from one article on the same day, which would
// give them the same filename; suffix "-2", "-3", ... rather than overwrite.
export function availableEntryPath(dir: string, date: string, title: string): string {
  const base = entryFilename(date, title).replace(/\.md$/, "");
  let candidate = join(dir, `${base}.md`);
  for (let n = 2; existsSync(candidate); n++) {
    candidate = join(dir, `${base}-${n}.md`);
  }
  return candidate;
}

export function parseLinkInput(input: string): { title: string | null; url: string } | null {
  const mdLinkMatch = input.match(/^\[(.+?)\]\((https?:\/\/.+?)\)$/);
  if (mdLinkMatch) return { title: mdLinkMatch[1], url: mdLinkMatch[2] };
  if (/^https?:\/\//.test(input)) return { title: null, url: input };
  return null;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  mdash: "\u2014",
  ndash: "\u2013",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  hellip: "\u2026",
};

export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (entity, body: string) => {
    if (body[0] === "#") {
      const isHex = body[1] === "x" || body[1] === "X";
      return String.fromCodePoint(parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10));
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
  });
}

// og:title is preferred because many sites prefix or suffix <title> with the site name
// ("Example Blog | An Example Article"), while og:title is just the article title.
export function extractPageTitle(html: string): string | null {
  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? [];
  const ogTag = metaTags.find(tag => /property=["']og:title["']/i.test(tag));
  const ogContent = ogTag?.match(/content=(["'])(.*?)\1/i)?.[2];
  const titleText = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1];

  const raw = ogContent?.trim() || titleText?.trim();
  return raw ? decodeHtmlEntities(raw) : null;
}

// A JSON string literal is also a valid YAML double-quoted scalar, so quotes,
// colons, and backslashes in titles can't break the frontmatter.
export function yamlString(value: string): string {
  return JSON.stringify(value);
}

// Long enough for a slow page, short enough that a hung server doesn't hang the script.
const TITLE_FETCH_TIMEOUT_MS = 10_000;

export async function resolveTitledUrl(
  input: string,
  { timeoutMs = TITLE_FETCH_TIMEOUT_MS }: { timeoutMs?: number } = {},
): Promise<{ title: string; url: string }> {
  const parsed = parseLinkInput(input);
  if (!parsed) throw new Error("Input must be a markdown link [title](url) or a plain URL.");
  if (parsed.title) return { title: parsed.title, url: parsed.url };

  const { url } = parsed;
  process.stdout.write(`Fetching title from ${url}...\n`);
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    const title = extractPageTitle(await res.text());
    if (title) return { title, url };
  } catch {
    // Fall through to using the URL as the title.
  }
  console.error("Could not fetch page title, using URL as title.");
  return { title: url, url };
}

// The shared command-line flow of add-link and add-quote: read the URL argument,
// resolve its title, write a new entry into `dir`, and open it in VS Code.
export async function scaffoldEntry({
  command,
  dir,
  buildFile,
}: {
  command: string;
  dir: string;
  buildFile: (entry: { title: string; url: string; date: string }) => string;
}): Promise<void> {
  const input = process.argv.slice(2).join(" ").trim();

  if (!input) {
    console.error(`Usage: ${command} [title](https://url) OR ${command} https://url`);
    process.exit(1);
  }

  let title: string;
  let url: string;
  try {
    ({ title, url } = await resolveTitledUrl(input));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }

  const date = todayISO();
  const filepath = availableEntryPath(dir, date, title);

  writeFileSync(filepath, buildFile({ title, url, date }));
  console.log(`Created ${filepath}`);

  execSync(`code "${filepath}"`, { stdio: "inherit" });
}
