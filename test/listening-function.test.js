// test/listening-function.test.js
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// In-memory stand-in for Netlify Blobs; `blobs = null` simulates an outage.
let blobs;
vi.mock("@netlify/blobs", () => ({
  getStore: () => ({
    get: async (key) => blobs.get(key) ?? null,
    setJSON: async (key, value) => void blobs.set(key, value),
  }),
}));

import handler from "../netlify/functions/listening.ts";
import {
  fetchListeningData,
  parseNowPlaying,
  parseRecentTrack,
  topAlbums,
  topArtists,
} from "../lib/listenbrainz.ts";

const CAA = { caa_id: 32916450708, caa_release_mbid: "f1418001-7f1e-46af-bfdb-95faeded8841" };
const CAA_URL = "https://coverartarchive.org/release/f1418001-7f1e-46af-bfdb-95faeded8841/32916450708-500.jpg";

const makeListen = (track, { listened_at, mbid_mapping, release_name = "Album" } = {}) => ({
  ...(listened_at ? { listened_at } : { playing_now: true }),
  track_metadata: { artist_name: "Artist", track_name: track, release_name, mbid_mapping },
});
const listens = (...items) => ({ payload: { count: items.length, listens: items } });

describe("parseNowPlaying", () => {
  it("returns null when nothing is playing", () => {
    expect(parseNowPlaying(listens())).toBeNull();
  });

  it("maps the playing track", () => {
    expect(parseNowPlaying(listens(makeListen("Song")))).toEqual({
      track: "Song",
      artist: "Artist",
      album: "Album",
      image: "",
    });
  });
});

describe("parseRecentTrack", () => {
  it("returns null when there are no listens", () => {
    expect(parseRecentTrack(undefined)).toBeNull();
  });

  it("maps the listen, with a string timestamp and cover art", () => {
    const listen = makeListen("Song", { listened_at: 1700000000, mbid_mapping: CAA });
    expect(parseRecentTrack(listen)).toEqual({
      track: "Song",
      artist: "Artist",
      album: "Album",
      image: CAA_URL,
      date: "1700000000",
    });
  });

  it("tolerates listens without a release or MusicBrainz match", () => {
    const listen = makeListen("Song", { listened_at: 1700000000, release_name: null, mbid_mapping: null });
    expect(parseRecentTrack(listen)).toMatchObject({ album: "", image: "" });
  });
});

const play = (artist, album, extra = {}) => ({
  track_metadata: { artist_name: artist, track_name: "Song", release_name: album, ...extra },
});
const mapping = (name, mbid) => ({
  mbid_mapping: {
    artist_mbids: [mbid],
    artists: [{ artist_credit_name: name, artist_mbid: mbid, join_phrase: "" }],
    release_group_mbid: `rg-${mbid}`,
    ...CAA,
  },
});

describe("topArtists", () => {
  it("returns an empty array when there are no listens", () => {
    expect(topArtists([])).toEqual([]);
  });

  it("counts plays, merging spelling variants and unmatched listens", () => {
    const result = topArtists([
      play("Other", "X"),
      play("Sml", "Live"),
      play("Sml", "Live", mapping("SML", "abc")),
    ]);
    expect(result).toEqual([
      { name: "SML", playcount: "2", url: "https://listenbrainz.org/artist/abc/" },
      { name: "Other", playcount: "1", url: "" },
    ]);
  });

  it("falls back to the imported Last.fm artist MBID for links", () => {
    const [artist] = topArtists([play("Sault", "X", { additional_info: { lastfm_artist_mbid: "s1" } })]);
    expect(artist.url).toBe("https://listenbrainz.org/artist/s1/");
  });

  it("keeps artists with non-Latin names apart", () => {
    expect(topArtists([play("吉村弘", "X"), play("坂本龍一", "Y")])).toHaveLength(2);
  });

  it("returns at most five", () => {
    expect(topArtists([..."abcdefg"].map((name) => play(name, "X")))).toHaveLength(5);
  });
});

describe("topAlbums", () => {
  it("counts plays, keeps same-named albums apart, and skips listens without one", () => {
    const result = topAlbums([
      play("A", "Greatest Hits"),
      play("B", null),
      play("B", null),
      play("B", "Greatest Hits", mapping("B", "b1")),
      play("B", "Greatest Hits"),
    ]);
    expect(result).toEqual([
      {
        name: "Greatest Hits",
        artist: "B",
        playcount: "2",
        image: CAA_URL,
        url: "https://listenbrainz.org/album/rg-b1/",
      },
      { name: "Greatest Hits", artist: "A", playcount: "1", image: "", url: "" },
    ]);
  });
});

describe("fetching", () => {
  const NOW = 1_800_000_000;
  const DAY = 24 * 60 * 60;
  // Path suffix -> Response factory
  let routes;
  let requests;

  beforeEach(() => {
    requests = [];
    blobs = new Map();
    vi.useFakeTimers({ now: NOW * 1000, toFake: ["Date"] });
    routes = {
      "/playing-now": () => Response.json(listens(makeListen("Now"))),
      "/listens": () => Response.json(listens(makeListen("Before", { listened_at: NOW - 60 }))),
    };
    vi.stubGlobal("fetch", async (input, init) => {
      const url = new URL(input);
      requests.push({ url, headers: init.headers });
      const match = Object.keys(routes).find((suffix) => url.pathname.endsWith(suffix));
      return match ? routes[match](url) : new Response(null, { status: 404 });
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("combines now playing with counts from listens, in two requests", async () => {
    const data = await fetchListeningData({ username: "some user" });
    expect(data.nowPlaying.track).toBe("Now");
    expect(data.recentTrack.track).toBe("Before");
    expect(data.topArtists.week).toMatchObject([{ name: "Artist", playcount: "1" }]);
    expect(requests).toHaveLength(2);
    expect(requests.every((r) => r.url.pathname.includes("/user/some%20user/"))).toBe(true);
  });

  it("uses rolling 7 and 30 day windows", async () => {
    routes["/listens"] = () =>
      Response.json(listens(...[1, 8, 31].map((days) => makeListen("Song", { listened_at: NOW - days * DAY }))));
    const { topArtists } = await fetchListeningData({ username: "u" });
    expect(topArtists.week[0].playcount).toBe("1");
    expect(topArtists.month[0].playcount).toBe("2");
  });

  it("fetches another page when the first doesn't reach back a month", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => makeListen("Song", { listened_at: NOW - i - 1 }));
    routes["/listens"] = (url) =>
      Response.json(
        url.searchParams.has("max_ts") ? listens(makeListen("Old", { listened_at: NOW - DAY })) : listens(...full),
      );
    const { topArtists } = await fetchListeningData({ username: "u" });
    expect(topArtists.month[0].playcount).toBe("1001");
    expect(requests.at(-1).url.searchParams.get("max_ts")).toBe(String(NOW - 1000));
  });

  it("sends the contact in the User-Agent when configured", async () => {
    await fetchListeningData({ username: "u", contact: "https://example.com" });
    expect(requests[0].headers["User-Agent"]).toBe("personal-site/1.0 ( https://example.com )");
  });

  it("does without now playing when only that request fails", async () => {
    routes["/playing-now"] = () => new Response(null, { status: 503 });
    const data = await fetchListeningData({ username: "u" });
    expect(data.nowPlaying).toBeNull();
    expect(data.recentTrack.track).toBe("Before");
  });

  it("rejects the HTML bot check, which arrives with a 200 status", async () => {
    routes["/listens"] = () => new Response("<!DOCTYPE html>", { headers: { "Content-Type": "text/html" } });
    await expect(fetchListeningData({ username: "u" })).rejects.toThrow("non-JSON");
  });

  it("looks up now-playing cover art, sending the token only to that endpoint", async () => {
    routes["/metadata/lookup/"] = () => Response.json({ metadata: { release: CAA } });
    const data = await fetchListeningData({ username: "u", token: "secret" });
    expect(data.nowPlaying.image).toBe(CAA_URL);
    const authed = requests.filter((r) => r.headers.Authorization);
    expect(authed.map((r) => r.url.pathname)).toEqual(["/1/metadata/lookup/"]);
  });

  it("keeps the rest of the data when the cover art lookup fails", async () => {
    routes["/metadata/lookup/"] = () => new Response("nope", { status: 401 });
    const data = await fetchListeningData({ username: "u", token: "bad" });
    expect(data.nowPlaying).toMatchObject({ track: "Now", image: "" });
  });

  it("throws on an API error instead of returning empty results", async () => {
    routes["/listens"] = () => Response.json({ code: 404, error: "Cannot find user" }, { status: 404 });
    await expect(fetchListeningData({ username: "u" })).rejects.toThrow("ListenBrainz error 404");
  });

  it("serves cacheable data from the function", async () => {
    vi.stubEnv("LISTENBRAINZ_USERNAME", "u");
    const res = await handler();
    expect((await res.json()).recentTrack.track).toBe("Before");
    expect(res.headers.get("Netlify-CDN-Cache-Control")).toContain("max-age=60");
  });

  it("reports failures from the function without caching them", async () => {
    vi.stubEnv("LISTENBRAINZ_USERNAME", "u");
    routes["/listens"] = () => new Response(null, { status: 429 });
    const res = await handler();
    expect(await res.json()).toEqual({ error: "Failed to fetch listening data" });
    expect(res.headers.get("Netlify-CDN-Cache-Control")).toBeNull();
  });

  describe("when ListenBrainz fails after a successful response", () => {
    beforeEach(async () => {
      vi.stubEnv("LISTENBRAINZ_USERNAME", "u");
      await handler();
      routes["/listens"] = () => new Response(null, { status: 503 });
    });

    it("serves the last good data, minus now playing", async () => {
      const data = await (await handler()).json();
      expect(data.recentTrack.track).toBe("Before");
      expect(data.nowPlaying).toBeNull();
    });

    it("reports the error once that data is too old", async () => {
      vi.setSystemTime((NOW + 3 * DAY) * 1000);
      expect(await (await handler()).json()).toHaveProperty("error");
    });
  });

  it("still serves fresh data when storage is unavailable", async () => {
    vi.stubEnv("LISTENBRAINZ_USERNAME", "u");
    blobs = null;
    expect((await (await handler()).json()).recentTrack.track).toBe("Before");
  });

  it("returns a 500 when the username isn't configured", async () => {
    vi.stubEnv("LISTENBRAINZ_USERNAME", "");
    expect((await handler()).status).toBe(500);
    expect(requests).toHaveLength(0);
  });
});
