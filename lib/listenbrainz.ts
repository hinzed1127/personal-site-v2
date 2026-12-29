const API_BASE = "https://api.listenbrainz.org/1";
const SITE_BASE = "https://listenbrainz.org";
const TOP_COUNT = 5;
const DAY_SECS = 24 * 60 * 60;
const WEEK_DAYS = 7;
const MONTH_DAYS = 30;

// The API's maximum page size, and a cap so an unusually busy month can't turn
// one page view into an unbounded number of requests.
const LISTENS_PER_PAGE = 1000;
const MAX_PAGES = 3;

export interface NowPlayingTrack {
  artist: string;
  track: string;
  album: string;
  image: string;
}

export interface RecentTrack extends NowPlayingTrack {
  date: string;
}

export interface TopArtist {
  name: string;
  playcount: string;
  url: string;
}

export interface TopAlbum {
  name: string;
  artist: string;
  playcount: string;
  image: string;
  url: string;
}

export interface ListeningResponse {
  nowPlaying: NowPlayingTrack | null;
  recentTrack: RecentTrack | null;
  topArtists: { week: TopArtist[]; month: TopArtist[] };
  topAlbums: { week: TopAlbum[]; month: TopAlbum[] };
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

// Listens and lookup results both carry the same two Cover Art
// Archive fields.
function coverArtUrl(source: any): string {
  if (!source?.caa_id || !source?.caa_release_mbid) return "";
  return `https://coverartarchive.org/release/${source.caa_release_mbid}/${source.caa_id}-500.jpg`;
}

function parseTrack(listen: any): NowPlayingTrack {
  const meta = listen.track_metadata;
  return {
    artist: meta.artist_name,
    track: meta.track_name,
    album: meta.release_name ?? "",
    image: coverArtUrl(meta.mbid_mapping),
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

function artistUrl(meta: any): string {
  const mbids = meta.mbid_mapping?.artist_mbids ?? [];
  // Collaborations have several artists, and no single page to link to.
  const mbid = mbids.length ? (mbids.length === 1 ? mbids[0] : "") : meta.additional_info?.lastfm_artist_mbid;
  return mbid ? `${SITE_BASE}/artist/${mbid}/` : "";
}

// Groups listens by `key`, most played first. Ties go to the most recently
// played, since listens arrive newest first and sorting is stable.
function rank(listens: any[], key: (meta: any) => string | null): any[][] {
  const groups = new Map<string, any[]>();
  for (const { track_metadata: meta } of listens) {
    const k = key(meta);
    if (k === null) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(meta);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length).slice(0, TOP_COUNT);
}

// Not every listen is matched to MusicBrainz, so take each detail from the
// first listen in the group that has it.
const firstOf = (metas: any[], get: (meta: any) => string): string => metas.map(get).find(Boolean) ?? "";

export function topArtists(listens: any[]): TopArtist[] {
  return rank(listens, (m) => normalize(m.artist_name)).map((metas) => ({
    name: metas.map(artistName).find((name) => name !== metas[0].artist_name) ?? metas[0].artist_name,
    playcount: String(metas.length),
    url: firstOf(metas, artistUrl),
  }));
}

export function topAlbums(listens: any[]): TopAlbum[] {
  const key = (m: any) => (m.release_name ? `${normalize(m.artist_name)}/${normalize(m.release_name)}` : null);
  return rank(listens, key).map((metas) => ({
    name: metas[0].release_name,
    artist: artistName(metas[0]),
    playcount: String(metas.length),
    image: firstOf(metas, (m) => coverArtUrl(m.mbid_mapping)),
    url: firstOf(metas, (m) => {
      const mbid = m.mbid_mapping?.release_group_mbid;
      return mbid ? `${SITE_BASE}/album/${mbid}/` : "";
    }),
  }));
}

async function getJson(
  path: string,
  params: Record<string, string>,
  config: ListenBrainzConfig,
  headers: Record<string, string> = {},
): Promise<any> {
  const query = new URLSearchParams(params).toString();
  const res = await fetch(`${API_BASE}${path}${query ? `?${query}` : ""}`, {
    headers: {
      "User-Agent": config.contact ? `personal-site/1.0 ( ${config.contact} )` : "personal-site/1.0",
      ...headers,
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
    const data = await getJson("/metadata/lookup/", params, config, { Authorization: `Token ${config.token}` });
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
  const week = month.filter((l) => l.listened_at >= weekCutoff);

  return {
    nowPlaying,
    recentTrack: parseRecentTrack(listens[0]),
    topArtists: { week: topArtists(week), month: topArtists(month) },
    topAlbums: { week: topAlbums(week), month: topAlbums(month) },
  };
}
