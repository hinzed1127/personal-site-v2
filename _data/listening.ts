import { configFromEnv, fetchListeningData } from "../lib/listenbrainz.ts";

export default async function () {
  const config = configFromEnv();
  if (!config) return null;

  try {
    return await fetchListeningData(config);
  } catch {
    return null;
  }
}
