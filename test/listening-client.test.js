import { describe, it, expect, beforeEach, vi } from "vitest";
import { loadCache, saveCache, isWithinLastWeek, isWithinLastTenMinutes, formatMinutes, isFresh, newest } from "../listening-client.js";

const mockData = {
  nowPlaying: null,
  recentTrack: { track: "Song", artist: "Artist", album: "Album", image: "", date: "1700000000" },
  stats: {},
};

// Minimal localStorage stub
const store = {};
const mockLocalStorage = {
  getItem: (key) => store[key] ?? null,
  setItem: (key, val) => { store[key] = String(val); },
  clear: () => { Object.keys(store).forEach((k) => delete store[k]); },
};
vi.stubGlobal("localStorage", mockLocalStorage);

describe("isWithinLastWeek", () => {
  it("returns true for a timestamp from 1 hour ago", () => {
    const uts = String(Math.floor(Date.now() / 1000) - 3600);
    expect(isWithinLastWeek(uts)).toBe(true);
  });

  it("returns false for a timestamp from 8 days ago", () => {
    const uts = String(Math.floor(Date.now() / 1000) - 8 * 24 * 60 * 60);
    expect(isWithinLastWeek(uts)).toBe(false);
  });
});

describe("isWithinLastTenMinutes", () => {
  it("returns true for a timestamp from 5 minutes ago", () => {
    const uts = String(Math.floor(Date.now() / 1000) - 300);
    expect(isWithinLastTenMinutes(uts)).toBe(true);
  });

  it("returns false for a timestamp from 15 minutes ago", () => {
    const uts = String(Math.floor(Date.now() / 1000) - 900);
    expect(isWithinLastTenMinutes(uts)).toBe(false);
  });
});

describe("loadCache / saveCache", () => {
  beforeEach(() => {
    mockLocalStorage.clear();
  });

  it("returns null when nothing is cached", () => {
    expect(loadCache()).toBeNull();
  });

  it("returns saved data after saveCache", () => {
    saveCache(mockData);
    expect(loadCache()).toEqual(mockData);
  });

  it("returns null when localStorage contains invalid JSON", () => {
    mockLocalStorage.setItem("listening-data-v2", "not-json{{{");
    expect(loadCache()).toBeNull();
  });
});

describe("formatMinutes", () => {
  it("formats minutes and hours", () => {
    expect([0, 45, 60, 193].map(formatMinutes)).toEqual(["<1m", "45m", "1h", "3h 13m"]);
  });
});

describe("choosing data to show before the API responds", () => {
  const hoursOld = (hours) => ({ fetchedAt: Date.now() - hours * 60 * 60 * 1000 });

  it("picks the newer of build and cached data, whichever exists", () => {
    const [older, newer] = [hoursOld(5), hoursOld(1)];
    expect(newest(older, newer)).toBe(newer);
    expect(newest(newer, older)).toBe(newer);
    expect(newest(null, older)).toBe(older);
    expect(newest(older, null)).toBe(older);
    expect(newest(null, null)).toBeNull();
  });

  it("treats missing or days-old data as stale", () => {
    expect(isFresh(hoursOld(1))).toBe(true);
    expect(isFresh(hoursOld(72))).toBe(false);
    expect(isFresh(null)).toBe(false);
  });
});
