import Eleventy from "@11ty/eleventy";

const builds = new Map();

// Builds the site in memory with ELEVENTY_ENV set to `env` ("development" shows
// drafts; anything else, including null for "unset", is a production build).
// Results are cached per env for the test file, since every test only reads
// them; vitest isolates modules per file, so files never share a cache.
export function build(env = "development") {
  if (!builds.has(env)) builds.set(env, buildUncached(env));
  return builds.get(env);
}

async function buildUncached(env) {
  const prevEnv = process.env.ELEVENTY_ENV;
  if (env === null) {
    delete process.env.ELEVENTY_ENV;
  } else {
    process.env.ELEVENTY_ENV = env;
  }

  try {
    const elev = new Eleventy("./", "./_site", {
      quietMode: true,
    });

    return await elev.toJSON();
  } finally {
    if (prevEnv === undefined) {
      delete process.env.ELEVENTY_ENV;
    } else {
      process.env.ELEVENTY_ENV = prevEnv;
    }
  }
}

export function findByUrl(results, url) {
  return results.find((r) => r.url === url);
}
