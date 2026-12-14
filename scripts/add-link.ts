#!/usr/bin/env bun

import { join } from "path";
import { scaffoldEntry, yamlString } from "./new-content-entry.ts";

export function buildLinkFile({ title, url, date }: { title: string; url: string; date: string }): string {
  return `---
title: ${yamlString(title)}
link: ${url}
date: ${date}
---
`;
}

if (import.meta.main) {
  await scaffoldEntry({ command: "add-link", dir: join(import.meta.dir, "..", "links"), buildFile: buildLinkFile });
}
