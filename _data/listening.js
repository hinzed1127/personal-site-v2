// Embeds listening stats in the page at build time, so visitors see something
// before /api/listening responds.
export default async function () {
  // The dev server would call ListenBrainz on every rebuild; it has the API anyway.
  if (process.env.ELEVENTY_ENV === "development") return null;

  try {
    // Imported here because Node before 22.18 can't load .ts files, and these
    // stats aren't worth failing a build over.
    const { configFromEnv, fetchListeningData } = await import("../lib/listenbrainz.ts");
    const config = configFromEnv();
    if (!config) return null;
    // Whatever is playing during the build won't be by the time anyone visits.
    return { ...(await fetchListeningData(config)), nowPlaying: null };
  } catch (err) {
    console.warn("Building without listening stats:", err.message);
    return null;
  }
}
