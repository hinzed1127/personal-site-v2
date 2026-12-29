const API_BASE = "https://api.listenbrainz.org/1";
const LISTENBRAINZ = "https://listenbrainz.org";
const MUSICBRAINZ = "https://musicbrainz.org";
const TOP_COUNT = 5;
const DAY_SECS = 24 * 60 * 60;
const WEEK_DAYS = 7;
const MONTH_DAYS = 30;

// The API's maximum page size, and a cap so an unusually busy month can't turn
// one page view into an unbounded number of requests.
const LISTENS_PER_PAGE = 1000;
const MAX_PAGES = 3;
const LENGTHS_PER_REQUEST = 1000;

// Gaps outside this range say nothing about a track's length: it was probably
// skipped, or followed by a break.
const MIN_GAP_SECS = 30;
const MAX_GAP_SECS = 15 * 60;

export interface NowPlayingTrack {
  artist: string;
  track: string;
  album: string;
  image: string;
  /** Empty when the listen has no ID to link with. */
  urls: { track: string; artist: string; album: string };
}

export interface RecentTrack extends NowPlayingTrack {
  date: string;
}

export interface TopItem {
  name: string;
  /** Empty for artists. */
  artist: string;
  plays: number;
  /** Listening time, excluding plays whose length is unknown. */
  minutes: number;
  url: string;
}

export interface TopLists {
  artists: TopItem[];
  albums: TopItem[];
  songs: TopItem[];
}

export interface PeriodStats {
  time: TopLists;
  plays: TopLists;
}

export interface ListeningResponse {
  /** When this was fetched, in epoch milliseconds. */
  fetchedAt: number;
  nowPlaying: NowPlayingTrack | null;
  recentTrack: RecentTrack | null;
  stats: { week: PeriodStats; month: PeriodStats };
}

export interface ListenBrainzConfig {
  username: string;
  /** Only used to look up cover art for the now-playing track. */
  token?: string;
  /** URL or email that ListenBrainz asks clients to put in their User-Agent. */
  contact?: string;
}

/** Reads the config from env vars, or returns null when the username isn't set. */
export function configFromEnv(): ListenBrainzConfig | null {
  const username = process.env.LISTENBRAINZ_USERNAME;
  if (!username) return null;
  return {
    username,
    token: process.env.LISTENBRAINZ_TOKEN,
    contact: process.env.LISTENBRAINZ_CONTACT,
  };
}

const pageUrl = (site: string, page: string, mbid: string | undefined): string =>
  mbid ? `${site}/${page}/${mbid}` : "";

// ListenBrainz only has pages for music in its metadata cache. Listens it has
// fully matched, which have a release group, come from that cache. For the rest,
// link to MusicBrainz, where the IDs come from.
const isMatched = (meta: any): boolean => Boolean(meta.mbid_mapping?.release_group_mbid);

const trackUrl = (meta: any): string =>
  isMatched(meta)
    ? pageUrl(LISTENBRAINZ, "track", meta.mbid_mapping.recording_mbid)
    : pageUrl(MUSICBRAINZ, "recording", meta.mbid_mapping?.recording_mbid ?? meta.additional_info?.lastfm_track_mbid);

const albumUrl = (meta: any): string =>
  isMatched(meta)
    ? pageUrl(LISTENBRAINZ, "album", meta.mbid_mapping.release_group_mbid)
    : pageUrl(MUSICBRAINZ, "release", meta.additional_info?.lastfm_release_mbid);

function artistUrl(meta: any): string {
  if (!isMatched(meta)) return pageUrl(MUSICBRAINZ, "artist", meta.additional_info?.lastfm_artist_mbid);
  // Collaborations have several artists, and no single page to link to.
  const mbids = meta.mbid_mapping.artist_mbids ?? [];
  return mbids.length === 1 ? pageUrl(LISTENBRAINZ, "artist", mbids[0]) : "";
}

// Listens and lookup results both carry the same two Cover Art
// Archive fields.
function coverArtUrl(source: any): string {
  if (!source?.caa_id || !source?.caa_release_mbid) return "";
  return `https://coverartarchive.org/release/${source.caa_release_mbid}/${source.caa_id}-500.jpg`;
}

// Listens that aren't matched to MusicBrainz can still carry the release ID that
// Last.fm supplied. There may be no cover for it, so the page hides the image if
// this URL fails to load.
function importedCoverArtUrl(meta: any): string {
  const mbid = meta.additional_info?.lastfm_release_mbid;
  return mbid ? `https://coverartarchive.org/release/${mbid}/front-500` : "";
}

function parseTrack(listen: any): NowPlayingTrack {
  const meta = listen.track_metadata;
  return {
    artist: meta.artist_name,
    track: meta.track_name,
    album: meta.release_name ?? "",
    image: coverArtUrl(meta.mbid_mapping) || importedCoverArtUrl(meta),
    urls: { track: trackUrl(meta), artist: artistUrl(meta), album: albumUrl(meta) },
  };
}

export function parseNowPlaying(data: any): NowPlayingTrack | null {
  const listen = data?.payload?.listens?.[0];
  return listen ? parseTrack(listen) : null;
}

export function parseRecentTrack(listen: any): RecentTrack | null {
  return listen ? { ...parseTrack(listen), date: String(listen.listened_at ?? "") } : null;
}

// Scrobbles and MusicBrainz disagree on details like "L'Rain" vs "L’Rain" or
// "Sml" vs "SML", so compare names by their letters and digits only.
function normalize(name: string): string {
  return name.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") || name;
}

// Prefers MusicBrainz's spelling of the artist when it's the same name.
function artistName(meta: any): string {
  const credit = (meta.mbid_mapping?.artists ?? [])
    .map((a: any) => a.artist_credit_name + (a.join_phrase ?? ""))
    .join("");
  return normalize(credit) === normalize(meta.artist_name) ? credit : meta.artist_name;
}

const songKey = (m: any): string => `${normalize(m.artist_name)}/${normalize(m.track_name)}`;
const albumKey = (m: any): string | null =>
  m.release_name ? `${normalize(m.artist_name)}/${normalize(m.release_name)}` : null;

/**
 * Guesses song lengths, in seconds, for songs MusicBrainz doesn't know: a song
 * lasts about as long as the gap until the next one starts. The shortest gap
 * across all plays is the one least likely to include a pause.
 *
 * Expects listens newest first, like the API returns them.
 */
export function estimateLengths(listens: any[]): Map<string, number> {
  const estimates = new Map<string, number>();
  for (let i = 1; i < listens.length; i++) {
    const gap = listens[i - 1].listened_at - listens[i].listened_at;
    if (gap < MIN_GAP_SECS || gap > MAX_GAP_SECS) continue;
    const key = songKey(listens[i].track_metadata);
    estimates.set(key, Math.min(gap, estimates.get(key) ?? Infinity));
  }
  return estimates;
}

interface Play {
  meta: any;
  /** Null when the length is unknown and couldn't be estimated. */
  seconds: number | null;
}

/** Pairs each listen with its MusicBrainz length, else an estimate, else null. */
export function toPlays(listens: any[], known: Map<string, number>, estimates: Map<string, number>): Play[] {
  return listens.map(({ track_metadata: meta }) => ({
    meta,
    seconds: known.get(meta.mbid_mapping?.recording_mbid) ?? estimates.get(songKey(meta)) ?? null,
  }));
}

interface Group {
  metas: any[];
  seconds: number;
}

function groupBy(plays: Play[], key: (meta: any) => string | null): Group[] {
  const groups = new Map<string, Group>();
  for (const { meta, seconds } of plays) {
    const k = key(meta);
    if (k === null) continue;
    const group = groups.get(k) ?? { metas: [], seconds: 0 };
    group.metas.push(meta);
    group.seconds += seconds ?? 0;
    groups.set(k, group);
  }
  return [...groups.values()];
}

// Some of a group's listens may be matched and others not, so take the first
// link from a matched one, if there is one.
const bestUrl = (metas: any[], url: (meta: any) => string): string =>
  metas.filter(isMatched).map(url).find(Boolean) ?? metas.map(url).find(Boolean) ?? "";

const bestArtistName = (metas: any[]): string =>
  metas.map(artistName).find((name) => name !== metas[0].artist_name) ?? metas[0].artist_name;

export function periodStats(plays: Play[]): PeriodStats {
  const artists = groupBy(plays, (m) => normalize(m.artist_name));
  const albums = groupBy(plays, albumKey);
  const songs = groupBy(plays, songKey);

  // Ties go to the most recently played, since listens arrive newest first and
  // sorting is stable.
  const top = (groups: Group[], score: (g: Group) => number, describe: (metas: any[]) => Omit<TopItem, "plays" | "minutes">) =>
    groups
      .filter((g) => score(g) > 0)
      .sort((a, b) => score(b) - score(a))
      .slice(0, TOP_COUNT)
      .map((g) => ({ ...describe(g.metas), plays: g.metas.length, minutes: Math.round(g.seconds / 60) }));

  const lists = (score: (g: Group) => number): TopLists => ({
    artists: top(artists, score, (metas) => ({
      name: bestArtistName(metas),
      artist: "",
      url: bestUrl(metas, artistUrl),
    })),
    albums: top(albums, score, (metas) => ({
      name: metas[0].release_name,
      artist: bestArtistName(metas),
      url: bestUrl(metas, albumUrl),
    })),
    songs: top(songs, score, (metas) => ({
      name: metas[0].track_name,
      artist: bestArtistName(metas),
      url: bestUrl(metas, trackUrl),
    })),
  });

  return { time: lists((g) => g.seconds), plays: lists((g) => g.metas.length) };
}

async function getJson(
  path: string,
  params: Record<string, string>,
  config: ListenBrainzConfig,
  init: RequestInit = {},
): Promise<any> {
  const query = new URLSearchParams(params).toString();
  const res = await fetch(`${API_BASE}${path}${query ? `?${query}` : ""}`, {
    ...init,
    headers: {
      "User-Agent": config.contact ? `personal-site/1.0 ( ${config.contact} )` : "personal-site/1.0",
      ...(init.headers as Record<string, string>),
    },
  });
  if (!res.ok) throw new Error(`ListenBrainz error ${res.status} for ${path}`);
  // Its bot protection sometimes answers with an HTML page and a 200 status.
  if (!res.headers.get("Content-Type")?.includes("json")) {
    throw new Error(`ListenBrainz returned a non-JSON response for ${path}`);
  }
  return res.json();
}

// Now-playing listens aren't matched to MusicBrainz, so they arrive without
// cover art. Artwork is optional: a failed lookup shouldn't take the page down.
async function lookupCoverArt(track: NowPlayingTrack, config: ListenBrainzConfig): Promise<string> {
  if (!config.token) return "";
  try {
    const params: Record<string, string> = {
      artist_name: track.artist,
      recording_name: track.track,
      metadata: "true",
      inc: "release",
    };
    if (track.album) params.release_name = track.album;
    const data = await getJson("/metadata/lookup/", params, config, {
      headers: { Authorization: `Token ${config.token}` },
    });
    return coverArtUrl(data?.metadata?.release);
  } catch (err) {
    console.error(err);
    return "";
  }
}

// Top artists and albums are counted from raw listens rather than read from
// ListenBrainz's stats endpoints, which omit listens it can't match to
// MusicBrainz, can go uncalculated for days, and only cover calendar periods.
async function fetchListensSince(cutoff: number, user: string, config: ListenBrainzConfig): Promise<any[]> {
  const listens: any[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const params: Record<string, string> = { count: String(LISTENS_PER_PAGE) };
    if (listens.length) params.max_ts = String(listens.at(-1).listened_at);
    const batch = (await getJson(`/user/${user}/listens`, params, config))?.payload?.listens ?? [];
    listens.push(...batch);
    if (batch.length < LISTENS_PER_PAGE || batch.at(-1).listened_at < cutoff) break;
  }
  return listens;
}

// Track lengths in seconds, by MusicBrainz recording ID.
async function fetchLengths(listens: any[], config: ListenBrainzConfig): Promise<Map<string, number>> {
  const mbids = [...new Set(listens.map((l) => l.track_metadata.mbid_mapping?.recording_mbid).filter(Boolean))];
  const lengths = new Map<string, number>();
  for (let i = 0; i < mbids.length; i += LENGTHS_PER_REQUEST) {
    const data = await getJson("/metadata/recording/", {}, config, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recording_mbids: mbids.slice(i, i + LENGTHS_PER_REQUEST), inc: "" }),
    });
    for (const [mbid, { recording }] of Object.entries<any>(data)) {
      if (recording?.length) lengths.set(mbid, recording.length / 1000);
    }
  }
  return lengths;
}

export async function fetchListeningData(config: ListenBrainzConfig): Promise<ListeningResponse> {
  const user = encodeURIComponent(config.username);
  const now = Date.now() / 1000;
  const monthCutoff = now - MONTH_DAYS * DAY_SECS;
  const weekCutoff = now - WEEK_DAYS * DAY_SECS;

  const [playingNow, listens] = await Promise.all([
    // Optional: the rest of the page is still worth showing without it.
    getJson(`/user/${user}/playing-now`, {}, config).catch((err) => {
      console.error(err);
      return null;
    }),
    fetchListensSince(monthCutoff, user, config),
  ]);

  const nowPlaying = parseNowPlaying(playingNow);
  if (nowPlaying && !nowPlaying.image) {
    nowPlaying.image = await lookupCoverArt(nowPlaying, config);
  }

  const month = listens.filter((l) => l.listened_at >= monthCutoff);
  // A failure here fails the whole fetch, rather than quietly ranking listening
  // time on estimates alone.
  const lengths = await fetchLengths(month, config);
  const plays = toPlays(month, lengths, estimateLengths(listens));
  // Newest first, so the week is the start of the month.
  const weekCount = month.filter((l) => l.listened_at >= weekCutoff).length;

  return {
    fetchedAt: Date.now(),
    nowPlaying,
    recentTrack: parseRecentTrack(listens[0]),
    stats: { week: periodStats(plays.slice(0, weekCount)), month: periodStats(plays) },
  };
}
