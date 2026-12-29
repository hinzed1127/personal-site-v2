import type { Context } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { configFromEnv, fetchListeningData, type ListeningResponse } from "../../lib/listenbrainz.ts";

// Bump the version when ListeningResponse changes shape.
const LAST_GOOD_KEY = "last-good-v2";
// Past this, the weekly numbers would be misleading, so show the error instead.
const LAST_GOOD_MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;

interface LastGood {
  savedAt: number;
  data: ListeningResponse;
}

// Storage is only a safety net, so problems with it are logged, never thrown.
async function saveLastGood(data: ListeningResponse): Promise<void> {
  try {
    await getStore("listening").setJSON(LAST_GOOD_KEY, { savedAt: Date.now(), data } satisfies LastGood);
  } catch (err) {
    console.error(err);
  }
}

async function loadLastGood(): Promise<ListeningResponse | null> {
  try {
    const saved: LastGood | null = await getStore("listening").get(LAST_GOOD_KEY, { type: "json" });
    if (!saved || Date.now() - saved.savedAt > LAST_GOOD_MAX_AGE_MS) return null;
    // Whatever was playing back then isn't playing now.
    return { ...saved.data, nowPlaying: null };
  } catch (err) {
    console.error(err);
    return null;
  }
}

// Visitors share one response for a minute, to go easy on ListenBrainz.
function cachedJson(data: ListeningResponse): Response {
  return new Response(JSON.stringify(data), {
    headers: {
      "Content-Type": "application/json",
      "Netlify-CDN-Cache-Control": "public, max-age=60",
    },
  });
}

export default async function handler(_req: Request, _ctx: Context): Promise<Response> {
  const config = configFromEnv();
  if (!config) {
    return new Response(JSON.stringify({ error: "Missing LISTENBRAINZ_USERNAME env var" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const data = await fetchListeningData(config);
    await saveLastGood(data);
    return cachedJson(data);
  } catch (err) {
    console.error(err);
    const lastGood = await loadLastGood();
    if (lastGood) return cachedJson(lastGood);
    return new Response(
      JSON.stringify({ error: "Failed to fetch listening data" }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }
}
