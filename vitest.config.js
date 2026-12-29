import { defineConfig } from "vitest/config";

export default defineConfig({
  // Bun loads .env, so blank this to keep test builds from calling ListenBrainz.
  test: { env: { LISTENBRAINZ_USERNAME: "" } },
});
