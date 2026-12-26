const API_BASE = "https://api.listenbrainz.org/1";
const SITE_BASE = "https://listenbrainz.org";
const TOP_COUNT = "5";

// ListenBrainz stats cover calendar periods, not rolling windows: `this_week`
// starts on Monday and `this_month` on the 1st. (`week` and `month` are the
// previous, completed periods.) They're recalculated periodically, not live.
const WEEK_RANGE = "this_week";
const MONTH_RANGE = "this_month";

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

// Release groups, listens and lookup results all carry the same two Cover Art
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

export function parseRecentTrack(data: any): RecentTrack | null {
  const listen = data?.payload?.listens?.[0];
  return listen ? { ...parseTrack(listen), date: String(listen.listened_at ?? "") } : null;
}

export function parseTopArtists(data: any): TopArtist[] {
  return (data?.payload?.artists ?? []).map((a: any) => ({
    name: a.artist_name,
    playcount: String(a.listen_count),
    url: a.artist_mbid ? `${SITE_BASE}/artist/${a.artist_mbid}/` : "",
  }));
}

export function parseTopAlbums(data: any): TopAlbum[] {
  return (data?.payload?.release_groups ?? []).map((a: any) => ({
    name: a.release_group_name,
    artist: a.artist_name ?? "",
    playcount: String(a.listen_count),
    image: coverArtUrl(a),
    url: a.release_group_mbid ? `${SITE_BASE}/album/${a.release_group_mbid}/` : "",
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
  // 204 means the stats for this period haven't been calculated (yet).
  if (res.status === 204) return null;
  if (!res.ok) throw new Error(`ListenBrainz error ${res.status} for ${path}`);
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

export async function fetchListeningData(config: ListenBrainzConfig): Promise<ListeningResponse> {
  const user = encodeURIComponent(config.username);
  const stats = (entity: string, range: string) =>
    getJson(`/stats/user/${user}/${entity}`, { range, count: TOP_COUNT }, config);

  const [playingNow, listens, artistsWeek, artistsMonth, albumsWeek, albumsMonth] = await Promise.all([
    getJson(`/user/${user}/playing-now`, {}, config),
    getJson(`/user/${user}/listens`, { count: "1" }, config),
    stats("artists", WEEK_RANGE),
    stats("artists", MONTH_RANGE),
    stats("release-groups", WEEK_RANGE),
    stats("release-groups", MONTH_RANGE),
  ]);

  const nowPlaying = parseNowPlaying(playingNow);
  if (nowPlaying && !nowPlaying.image) {
    nowPlaying.image = await lookupCoverArt(nowPlaying, config);
  }

  return {
    nowPlaying,
    recentTrack: parseRecentTrack(listens),
    topArtists: {
      week: parseTopArtists(artistsWeek),
      month: parseTopArtists(artistsMonth),
    },
    topAlbums: {
      week: parseTopAlbums(albumsWeek),
      month: parseTopAlbums(albumsMonth),
    },
  };
}
