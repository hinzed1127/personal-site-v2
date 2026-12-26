// test/listening-function.test.js
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import handler from "../netlify/functions/listening.ts";
import {
  fetchListeningData,
  parseNowPlaying,
  parseRecentTrack,
  parseTopAlbums,
  parseTopArtists,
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
    expect(parseRecentTrack(listens())).toBeNull();
  });

  it("maps the listen, with a string timestamp and cover art", () => {
    const listen = makeListen("Song", { listened_at: 1700000000, mbid_mapping: CAA });
    expect(parseRecentTrack(listens(listen))).toEqual({
      track: "Song",
      artist: "Artist",
      album: "Album",
      image: CAA_URL,
      date: "1700000000",
    });
  });

  it("tolerates listens without a release or MusicBrainz match", () => {
    const listen = makeListen("Song", { listened_at: 1700000000, release_name: null, mbid_mapping: null });
    expect(parseRecentTrack(listens(listen))).toMatchObject({ album: "", image: "" });
  });
});

describe("parseTopArtists", () => {
  it("returns an empty array when stats haven't been calculated", () => {
    expect(parseTopArtists(null)).toEqual([]);
  });

  it("maps artists, linking only those with an MBID", () => {
    const data = {
      payload: {
        artists: [
          { artist_name: "Tortoise", listen_count: 42, artist_mbid: "abc" },
          { artist_name: "Unmatched", listen_count: 3, artist_mbid: null },
        ],
      },
    };
    expect(parseTopArtists(data)).toEqual([
      { name: "Tortoise", playcount: "42", url: "https://listenbrainz.org/artist/abc/" },
      { name: "Unmatched", playcount: "3", url: "" },
    ]);
  });
});

describe("parseTopAlbums", () => {
  it("returns an empty array when stats haven't been calculated", () => {
    expect(parseTopAlbums(null)).toEqual([]);
  });

  it("maps release groups", () => {
    const data = {
      payload: {
        release_groups: [
          {
            release_group_name: "Touch",
            artist_name: "Tortoise",
            listen_count: 10,
            release_group_mbid: "def",
            ...CAA,
          },
        ],
      },
    };
    expect(parseTopAlbums(data)).toEqual([
      {
        name: "Touch",
        artist: "Tortoise",
        playcount: "10",
        image: CAA_URL,
        url: "https://listenbrainz.org/album/def/",
      },
    ]);
  });
});

describe("fetching", () => {
  // Path suffix -> Response factory; anything else is a 204, like uncalculated stats.
  let routes;
  let requests;

  beforeEach(() => {
    requests = [];
    routes = {
      "/playing-now": () => Response.json(listens(makeListen("Now"))),
      "/listens": () => Response.json(listens(makeListen("Before", { listened_at: 1700000000 }))),
    };
    vi.stubGlobal("fetch", async (input, init) => {
      const url = new URL(input);
      requests.push({ url, headers: init.headers });
      const match = Object.keys(routes).find((suffix) => url.pathname.endsWith(suffix));
      return match ? routes[match]() : new Response(null, { status: 204 });
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("combines the endpoints and treats 204 stats as empty", async () => {
    const data = await fetchListeningData({ username: "some user" });
    expect(data.nowPlaying.track).toBe("Now");
    expect(data.recentTrack.track).toBe("Before");
    expect(data.topArtists).toEqual({ week: [], month: [] });
    expect(data.topAlbums).toEqual({ week: [], month: [] });
    expect(requests).toHaveLength(6);
    expect(requests.every((r) => r.url.pathname.includes("/user/some%20user/"))).toBe(true);
  });

  it("requests each period from the matching stats range", async () => {
    routes["/artists"] = () => {
      const range = requests.at(-1).url.searchParams.get("range");
      return Response.json({ payload: { artists: [{ artist_name: range, listen_count: 1 }] } });
    };
    const { topArtists } = await fetchListeningData({ username: "u" });
    expect(topArtists.week[0].name).toBe("this_week");
    expect(topArtists.month[0].name).toBe("this_month");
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

  it("returns a 500 when the username isn't configured", async () => {
    vi.stubEnv("LISTENBRAINZ_USERNAME", "");
    expect((await handler()).status).toBe(500);
    expect(requests).toHaveLength(0);
  });
});
