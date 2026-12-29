// Bump the version when the /api/listening response changes shape.
const CACHE_KEY = "listening-data-v2";

export function loadCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveCache(data) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
  } catch {
    // storage quota exceeded or private browsing — silently ignore
  }
}

export function isWithinLastWeek(uts) {
  const ONE_WEEK_SECS = 7 * 24 * 60 * 60;
  return Date.now() / 1000 - parseInt(uts, 10) < ONE_WEEK_SECS;
}

export function isWithinLastTenMinutes(uts) {
  const TEN_MINUTES_SECS = 10 * 60;
  return Date.now() / 1000 - parseInt(uts, 10) < TEN_MINUTES_SECS;
}

// Past this, the numbers are too old to stand in for a failed update.
export function isFresh(data) {
  const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;
  return Boolean(data) && Date.now() - data.fetchedAt < TWO_DAYS_MS;
}

export function newest(a, b) {
  if (!a || !b) return a ?? b;
  return a.fetchedAt >= b.fetchedAt ? a : b;
}

export function formatMinutes(minutes) {
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)}h ${rest}m` : `${minutes / 60}h`;
}

// Guard allows this file to be imported as an ES module in Node/Vitest
if (typeof document !== "undefined") {
  (async function () {
    const nowPlayingWrapper = document.getElementById("listening-now-playing");
    const banner = document.getElementById("listening-banner");
    const bannerLabel = document.getElementById("listening-banner-label");
    const bannerTrack = document.getElementById("listening-banner-track");
    const bannerArtist = document.getElementById("listening-banner-artist");
    const bannerAlbum = document.getElementById("listening-banner-album");
    const bannerImage = document.getElementById("listening-banner-image");
    const sidebarContent = document.getElementById("listening-sidebar-content");
    const sidebarError = document.getElementById("listening-sidebar-error");
    const sidebarLoading = document.getElementById("listening-sidebar-loading");
    const lists = {
      artists: document.getElementById("listening-top-artists"),
      albums: document.getElementById("listening-top-albums"),
      songs: document.getElementById("listening-top-songs"),
    };

    const selected = { metric: "time", period: "week" };
    let currentData = null;

    // Each toggle button names the setting it changes, e.g. data-metric="time".
    for (const setting of Object.keys(selected)) {
      const buttons = document.querySelectorAll(`.listening-sidebar__toggle button[data-${setting}]`);
      for (const button of buttons) {
        button.addEventListener("click", () => {
          selected[setting] = button.dataset[setting];
          for (const b of buttons) {
            b.classList.toggle("active", b === button);
            b.setAttribute("aria-pressed", String(b === button));
          }
          if (currentData) renderSidebar(currentData);
        });
      }
    }

    bannerImage.addEventListener("error", () => {
      bannerImage.hidden = true;
    });

    // Plain text when there's no page to link to.
    function linkOrText(text, url) {
      const el = document.createElement(url ? "a" : "span");
      el.textContent = text;
      if (url) {
        el.href = url;
        el.target = "_blank";
        el.rel = "noopener";
      }
      return el;
    }

    function renderBanner(d) {
      const isNowPlaying = d.nowPlaying || (d.recentTrack && isWithinLastTenMinutes(d.recentTrack.date));
      const track = d.nowPlaying ?? (d.recentTrack && isWithinLastWeek(d.recentTrack.date) ? d.recentTrack : null);
      if (!track) return;

      document.getElementById("listening-banner-label-text").textContent = isNowPlaying ? "Now Playing" : "Recently Played";
      bannerTrack.replaceChildren(linkOrText(track.track, track.urls?.track));
      bannerArtist.replaceChildren(linkOrText(track.artist, track.urls?.artist));
      bannerAlbum.replaceChildren(linkOrText(track.album, track.urls?.album));
      bannerImage.src = track.image ?? "";
      bannerImage.alt = track.image ? `${track.album} album art` : "";
      bannerImage.hidden = !track.image;
      banner.hidden = false;
      nowPlayingWrapper.hidden = false;
    }

    function renderItem(item, index) {
      const li = document.createElement("li");

      const rank = document.createElement("span");
      rank.className = "rank";
      rank.textContent = index + 1;

      const title = document.createElement("span");
      title.className = "title";
      title.append(linkOrText(item.name, item.url));
      if (item.artist) {
        const artist = document.createElement("span");
        artist.className = "artist";
        artist.textContent = item.artist;
        title.append(artist);
      }

      const amount = document.createElement("span");
      amount.className = "amount";
      amount.textContent =
        selected.metric === "time" ? formatMinutes(item.minutes) : `${item.plays} ${item.plays === 1 ? "play" : "plays"}`;

      li.append(rank, title, amount);
      return li;
    }

    function renderSidebar(data) {
      const top = data.stats[selected.period][selected.metric];
      for (const [kind, list] of Object.entries(lists)) {
        list.replaceChildren(...top[kind].map(renderItem));
      }
    }

    function renderAll(data) {
      currentData = data;
      renderBanner(data);
      sidebarContent.hidden = false;
      renderSidebar(data);
    }

    // Until the API responds, show the newer of the stats embedded at build time
    // and the ones cached on the last visit.
    const buildDataEl = document.getElementById("listening-build-data");
    const initial = newest(buildDataEl && JSON.parse(buildDataEl.textContent), loadCache());
    if (initial) {
      renderAll(initial);
      sidebarLoading?.remove();
    }

    try {
      const res = await fetch("/api/listening");
      const data = await res.json();

      if (data.error) throw new Error(data.error);

      saveCache(data);
      renderAll(data);
    } catch (_err) {
      if (!isFresh(initial)) {
        sidebarContent.hidden = true;
        sidebarError.hidden = false;
      }
    } finally {
      sidebarLoading?.remove();
      document.getElementById("listening-banner-spinner")?.remove();
      document.getElementById("listening-sidebar-spinner")?.remove();
    }
  })();
}
