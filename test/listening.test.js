// test/listening.test.js
import { afterEach, describe, it, expect, vi } from "vitest";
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
});

describe("build-time listening data", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("is embedded in production builds, safely escaped", async () => {
    const realFetch = globalThis.fetch;
    const listen = {
      listened_at: Math.floor(Date.now() / 1000) - 60,
      track_metadata: { artist_name: "Artist", track_name: "</script><b>", release_name: "Album" },
    };
    vi.stubEnv("LISTENBRAINZ_USERNAME", "u");
    vi.stubGlobal("fetch", async (input, init) =>
      String(input).startsWith("https://api.listenbrainz.org/")
        ? Response.json({ payload: { listens: [listen] } })
        : realFetch(input, init),
    );

    const page = findByUrl(await build("production"), "/listening/");
    const json = page.content.match(/<script id="listening-build-data"[^>]*>(.*?)<\/script>/s)[1];
    const data = JSON.parse(json);
    expect(data.recentTrack.track).toBe("</script><b>");
    expect(data.nowPlaying).toBeNull();
    expect(data.stats.week.plays.artists).toMatchObject([{ name: "Artist", plays: 1 }]);
  });
});
