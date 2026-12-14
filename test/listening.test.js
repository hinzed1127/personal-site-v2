// test/listening.test.js
import { describe, it, expect } from "vitest";
import { build, findByUrl } from "./helpers.js";

describe("listening page", () => {
  it("renders the /listening/ route", async () => {
    const results = await build();
    const page = findByUrl(results, "/listening/");
    expect(page).toBeDefined();
  });

  it("includes a Listening nav link in the base layout", async () => {
    const results = await build();
    const page = findByUrl(results, "/listening/");
    expect(page.content).toContain('href="/listening/"');
  });

  it("renders the listening-banner__stamp wrapper", async () => {
    const results = await build();
    const page = findByUrl(results, "/listening/");
    expect(page.content).toContain('class="listening-banner__stamp"');
  });

  it("links the stats-unavailable message to Last.fm's API announcement", async () => {
    const results = await build();
    const page = findByUrl(results, "/listening/");
    expect(page.content).toContain(
      'href="https://support.last.fm/t/api-keys-will-require-pro-from-1st-december/121030/13"'
    );
  });
});
