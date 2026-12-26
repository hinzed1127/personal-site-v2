import type { Context } from "@netlify/functions";
import { configFromEnv, fetchListeningData } from "../../lib/listenbrainz.ts";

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
    return new Response(JSON.stringify(data), {
      headers: {
        "Content-Type": "application/json",
        // Each call fans out to several ListenBrainz requests, so share one
        // response between visitors for a minute to respect its rate limits.
        "Netlify-CDN-Cache-Control": "public, max-age=60",
      },
    });
  } catch (err) {
    console.error(err);
    return new Response(
      JSON.stringify({ error: "Failed to fetch listening data" }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }
}
