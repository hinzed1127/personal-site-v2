#!/usr/bin/env bun

// Scaffolds a quote entry in quotes/. `source` defaults to the page's title;
// edit it to a person's name when the quote is better credited to them.

import { join } from "path";
import { scaffoldEntry, yamlString } from "./new-content-entry.ts";

export function buildQuoteFile({ source, sourceUrl, date }: { source: string; sourceUrl: string; date: string }): string {
  return `---
quote: |

source: ${yamlString(source)}
source_url: ${sourceUrl}
date: ${date}
---
`;
}

if (import.meta.main) {
  await scaffoldEntry({
    command: "add-quote",
    dir: join(import.meta.dir, "..", "quotes"),
    buildFile: ({ title, url, date }) => buildQuoteFile({ source: title, sourceUrl: url, date }),
  });
}
