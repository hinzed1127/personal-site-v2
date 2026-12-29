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
  estimateLengths,
  periodStats,
  toPlays,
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
      urls: { track: "", artist: "", album: "" },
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
      urls: { track: "", artist: "", album: "" },
      date: "1700000000",
    });
  });

  it("links the track, artist and album", () => {
    const mbid_mapping = { recording_mbid: "rec", release_group_mbid: "rg", artist_mbids: ["art"] };
    expect(parseRecentTrack(makeListen("Song", { listened_at: 1, mbid_mapping })).urls).toEqual({
      track: "https://listenbrainz.org/track/rec",
      artist: "https://listenbrainz.org/artist/art",
      album: "https://listenbrainz.org/album/rg",
    });
  });

  it("links unmatched listens to MusicBrainz, since ListenBrainz may lack pages for them", () => {
    const listen = makeListen("Song", { listened_at: 1 });
    listen.track_metadata.additional_info = {
      lastfm_track_mbid: "rec",
      lastfm_release_mbid: "rel",
      lastfm_artist_mbid: "art",
    };
    expect(parseRecentTrack(listen).urls).toEqual({
      track: "https://musicbrainz.org/recording/rec",
      artist: "https://musicbrainz.org/artist/art",
      album: "https://musicbrainz.org/release/rel",
    });
  });

  it("falls back to the Last.fm release ID for cover art", () => {
    const listen = makeListen("Song", { listened_at: 1700000000, mbid_mapping: { recording_mbid: "rec" } });
    listen.track_metadata.additional_info = { lastfm_release_mbid: "rel" };
    expect(parseRecentTrack(listen).image).toBe("https://coverartarchive.org/release/rel/front-500");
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

const plays = (...items) => items.map((item) => ({ meta: item.track_metadata, seconds: item.seconds ?? null }));
const lasting = (minutes, item) => ({ ...item, seconds: minutes * 60 });

describe("periodStats", () => {
  it("returns empty lists when there are no plays", () => {
    const empty = { artists: [], albums: [], songs: [] };
    expect(periodStats([])).toEqual({ time: empty, plays: empty });
  });

  it("ranks by plays and by time separately", () => {
    const { time, plays: byPlays } = periodStats(
      plays(lasting(3, play("Short", "S")), lasting(3, play("Short", "S")), lasting(24, play("Long", "L"))),
    );
    expect(byPlays.artists.map((a) => [a.name, a.plays])).toEqual([["Short", 2], ["Long", 1]]);
    for (const kind of ["artists", "songs"]) expect(time[kind].map((a) => a.minutes)).toEqual([24, 6]);
    expect(time.albums.map((a) => a.name)).toEqual(["L", "S"]);
  });

  it("counts plays of unknown length, but leaves them out of the time ranking", () => {
    const { time, plays: byPlays } = periodStats(plays(play("A", "X")));
    expect(byPlays.artists).toMatchObject([{ plays: 1, minutes: 0 }]);
    expect(time.artists).toEqual([]);
  });

  it("merges spelling variants and unmatched listens, linking to ListenBrainz", () => {
    const matched = play("Sml", "Live", mapping("SML", "abc"));
    matched.track_metadata.mbid_mapping.recording_mbid = "rec";
    const { plays: top } = periodStats(plays(play("Sml", "Live"), matched));
    expect(top.artists).toEqual([
      { name: "SML", artist: "", plays: 2, minutes: 0, url: "https://listenbrainz.org/artist/abc" },
    ]);
    expect(top.albums).toMatchObject([
      { name: "Live", artist: "SML", plays: 2, url: "https://listenbrainz.org/album/rg-abc" },
    ]);
    expect(top.songs).toMatchObject([
      { name: "Song", artist: "SML", plays: 2, url: "https://listenbrainz.org/track/rec" },
    ]);
  });

  it("prefers a matched listen's link over an unmatched one", () => {
    const unmatched = play("A", "X", { additional_info: { lastfm_release_mbid: "rel" } });
    const [album] = periodStats(plays(unmatched, play("A", "X", mapping("A", "a1")))).plays.albums;
    expect(album.url).toBe("https://listenbrainz.org/album/rg-a1");
  });

  it("falls back to the imported Last.fm artist MBID for links", () => {
    const item = play("Sault", "X", { additional_info: { lastfm_artist_mbid: "s1" } });
    expect(periodStats(plays(item)).plays.artists[0].url).toBe("https://musicbrainz.org/artist/s1");
  });

  it("keeps non-Latin names and same-named albums apart, and skips missing albums", () => {
    const { artists, albums } = periodStats(
      plays(play("吉村弘", "Best"), play("坂本龍一", "Best"), play("坂本龍一", null)),
    ).plays;
    expect(artists).toHaveLength(2);
    expect(albums.map((a) => a.plays)).toEqual([1, 1]);
  });

  it("returns at most five", () => {
    expect(periodStats(plays(..."abcdefg".split("").map((n) => play(n, "X")))).plays.artists).toHaveLength(5);
  });
});

describe("track lengths", () => {
  const at = (minute, track, mbid) => ({
    listened_at: minute * 60,
    track_metadata: { artist_name: "A", track_name: track, mbid_mapping: mbid && { recording_mbid: mbid } },
  });

  it("estimates from the shortest gap before the next listen", () => {
    // "One" plays for 6 minutes, then later for 5 before the next listen.
    const estimates = estimateLengths([at(65, "Two"), at(60, "One"), at(6, "Two"), at(0, "One")]);
    expect(estimates.get("a/one")).toBe(5 * 60);
  });

  it("ignores pauses, skips, and the newest listen", () => {
    expect(estimateLengths([at(20.1, "C"), at(20, "B"), at(0, "A")]).size).toBe(0);
  });

  it("prefers the known length, then the estimate, then null", () => {
    const items = [at(3, "Known", "m1"), at(2, "Guessed", "m2"), at(1, "Unknown")];
    const result = toPlays(items, new Map([["m1", 100]]), new Map([["a/known", 50], ["a/guessed", 60]]));
    expect(result.map((p) => p.seconds)).toEqual([100, 60, null]);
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
      requests.push({ url, headers: init.headers, body: init.body });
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
    expect(data.stats.week.plays.artists).toMatchObject([{ name: "Artist", plays: 1 }]);
    expect(requests).toHaveLength(2);
    expect(requests.every((r) => r.url.pathname.includes("/user/some%20user/"))).toBe(true);
  });

  it("uses rolling 7 and 30 day windows", async () => {
    routes["/listens"] = () =>
      Response.json(listens(...[1, 8, 31].map((days) => makeListen("Song", { listened_at: NOW - days * DAY }))));
    const { stats } = await fetchListeningData({ username: "u" });
    expect(stats.week.plays.artists[0].plays).toBe(1);
    expect(stats.month.plays.artists[0].plays).toBe(2);
  });

  it("fetches another page when the first doesn't reach back a month", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => makeListen("Song", { listened_at: NOW - i - 1 }));
    routes["/listens"] = (url) =>
      Response.json(
        url.searchParams.has("max_ts") ? listens(makeListen("Old", { listened_at: NOW - DAY })) : listens(...full),
      );
    const { stats } = await fetchListeningData({ username: "u" });
    expect(stats.month.plays.artists[0].plays).toBe(1001);
    expect(requests.at(-1).url.searchParams.get("max_ts")).toBe(String(NOW - 1000));
  });

  it("looks up each track's length once, in milliseconds", async () => {
    const mbid_mapping = { recording_mbid: "rec" };
    const twice = [60, 120].map((ago) => makeListen("Song", { listened_at: NOW - ago, mbid_mapping }));
    routes["/listens"] = () => Response.json(listens(...twice));
    routes["/metadata/recording/"] = () => Response.json({ rec: { recording: { length: 1_474_000 } } });
    const { stats } = await fetchListeningData({ username: "u" });
    expect(stats.week.time.songs).toMatchObject([{ plays: 2, minutes: 49 }]);
    expect(JSON.parse(requests.at(-1).body).recording_mbids).toEqual(["rec"]);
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
