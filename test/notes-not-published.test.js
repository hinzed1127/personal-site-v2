import { describe, it, expect, beforeAll } from "vitest";
import { build } from "./helpers.js";

// Repo-root notes and agent instructions are Markdown, so Eleventy would
// otherwise publish them as pages.
describe("private notes files", () => {
  let inputPaths;

  beforeAll(async () => {
    inputPaths = (await build()).map(r => r.inputPath);
  });

  it.each(["./todo.md", "./CLAUDE.md", "./AGENTS.md"])("does not build %s", inputPath => {
    expect(inputPaths).not.toContain(inputPath);
  });
});
