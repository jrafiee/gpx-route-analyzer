/* Service Worker - Mountain Route Compare */
const VERSION = "v40";
const SHELL_CACHE = "mrc-shell-" + VERSION;
const RUNTIME_CACHE = "mrc-runtime-" + VERSION;

/* map tiles live in their own cache that survives version bumps */
const TILE_CACHE = "mrc-tiles-v1";
const TILE_LIMIT = 8000;

/* tiles downloaded on purpose (js/offline-region.js): never trimmed,
   survive version bumps */
const OFFLINE_CACHE = "mrc-offline-v1";

/* while the page downloads an offline region it tells the service worker
   (message "offline-download"); tiles are then not copied into TILE_CACHE
   (the page stores them in OFFLINE_CACHE itself) */
let downloadUntil = 0;

self.addEventListener("message", event => {
  const data = event.data;
  if (data && data.type === "cache-lazy") {
    event.waitUntil(caches.open(SHELL_CACHE).then(cache =>
      Promise.allSettled(LAZY_FILES.filter(f => data.files.includes(f)).map(async f => {
        if (!(await cache.match(f))) await cache.add(f);
      }))
    ));
  }
  if (data && data.type === "offline-download") {
    downloadUntil = data.on ? Date.now() + 45000 : 0;
  }
});

const SHELL_FILES = [
  "./", "index.html", "manifest.webmanifest",
  "css/fonts.css", "css/style.css", "css/toolbar.css", "css/responsive.css", "css/weather.css", "css/offline.css", "css/edit.css",
  "js/app-state.js", "js/gpx-reader.js", "js/route-analysis.js", "js/charts.js",
  "js/ui.js", "js/route-selection.js", "js/speed.js", "js/sentinel2.js", "js/map-2d.js",
  "js/map-3d.js", "js/track-geometry.js", "js/user-location.js",
  "js/weather.js", "js/map-3d-weather.js", "js/pmtiles.js", "js/offline-region.js", "js/app.js", "js/pwa.js",
  "partials/calculations.html", "data/sample/index.json",
  "fonts/Vazirmatn-variable.woff2",
  "icons/icon-192.png", "icons/icon-512.png",
  "icons/icon-maskable-512.png", "icons/favicon.svg", "icons/favicon-32.png", "icons/apple-touch-icon.png",
  // own copies of the libraries (missing files are simply skipped)
  "vendor/leaflet/leaflet.js", "vendor/leaflet/leaflet.css",
  "vendor/leaflet/images/layers.png", "vendor/leaflet/images/layers-2x.png",
  "vendor/maplibre/maplibre-gl.mjs", "vendor/maplibre/maplibre-gl-shared.mjs", "vendor/maplibre/maplibre-gl.css"
  // images/header.jpg is cached on first use (it is not loaded on phones)
];

/* loaded on demand: not pre-cached for new visitors */
const LAZY_FILES = [
  "vendor/plotly/plotly-basic-2.35.2.min.js",
  "js/route-edit.js"
];

/* external libraries (fallback when vendor/ is empty): versioned URLs -> cache first */
const CACHEABLE_HOSTS = ["cdn.plot.ly", "unpkg.com"];

/* map tile servers */
const TILE_HOST_RE =
  /(^|\.)(tile\.openstreetmap\.org|tile\.opentopomap\.org|server\.arcgisonline\.com|mapterhorn\.com|basemaps\.arcgis\.com|sh\.dataspace\.copernicus\.eu)$/;

/* pathnames of the shell files (used to pick the right cache) */
const SHELL_PATHS = new Set(
  [...SHELL_FILES, ...LAZY_FILES].map(f => new URL(f, self.registration.scope).pathname)
);

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(async cache => {
      // keep lazy files the user already had, so an update does not break offline use
      const used = [];
      for (const f of LAZY_FILES) {
        if (await caches.match(f)) used.push(f);
      }
      return Promise.allSettled([...SHELL_FILES, ...used].map(f => cache.add(f)));
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  const keep = [SHELL_CACHE, RUNTIME_CACHE, TILE_CACHE, OFFLINE_CACHE];
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys
        .filter(k => k.startsWith("mrc-") && !keep.includes(k))
        .map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

function store(event, cacheName, req, res) {
  if (res && (res.ok || res.type === "opaque")) {
    const copy = res.clone();
    event.waitUntil(caches.open(cacheName).then(c => c.put(req, copy)));
  }
  return res;
}

/* a/b/c.tile.* subdomains serve the same tile: one cache entry */
function tileKey(url) {
  return url.href.replace(/^https:\/\/[abc]\.(tile\.)/, "https://$1");
}

let tilePuts = 0;

async function trimTiles(cache) {
  const keys = await cache.keys();
  if (keys.length > TILE_LIMIT) {
    await Promise.all(
      keys.slice(0, keys.length - TILE_LIMIT).map(k => cache.delete(k))
    );
  }
}

/* TileJSON: network first (it can change), cached copy when offline */
async function tileJsonResponse(req, url) {
  const cache = await caches.open(TILE_CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(url.href, res.clone());
    return res;
  } catch (e) {
    return (await cache.match(url.href)) || Response.error();
  }
}

/* a tile from the offline cache (downloaded region) or the visited-tiles cache */
async function matchTile(key) {
  for (const name of [OFFLINE_CACHE, TILE_CACHE]) {
    const cache = await caches.open(name);
    const hit = await cache.match(key, { ignoreVary: true });
    if (hit) return hit;
  }
  return null;
}

/* tiles: cache first (offline region + visited areas also work offline) */
async function tileResponse(event, req, url) {
  const key = tileKey(url);

  const hit = await matchTile(key);
  if (hit) return hit;

  try {
    const res = await fetch(req);

    // the page is downloading a region: it stores the tile itself
    if (res.ok && Date.now() >= downloadUntil) {
      const cache = await caches.open(TILE_CACHE);
      event.waitUntil(
        cache.put(key, res.clone()).then(() => {
          if (++tilePuts % 50 === 0) return trimTiles(cache);
        })
      );
    }

    return res;
  } catch (e) {
    return Response.error();
  }
}

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;

  // PMTiles Range requests (offline download) always go straight to the network
  if (req.headers.has("range")) return;

  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;

  if (!sameOrigin && TILE_HOST_RE.test(url.hostname)) {
    event.respondWith(
      url.pathname.endsWith(".json")
        ? tileJsonResponse(req, url)
        : tileResponse(event, req, url)
    );
    return;
  }

  const cdn = CACHEABLE_HOSTS.includes(url.hostname);

  // weather API, analytics, ...: straight from the network
  if (!sameOrigin && !cdn) return;

  // CDN libraries: cache first, no background re-download
  if (cdn) {
    event.respondWith(
      caches.match(req).then(cached =>
        cached || fetch(req).then(res => store(event, RUNTIME_CACHE, req, res))
      )
    );
    return;
  }

  // own files: stale-while-revalidate
  const cacheName = SHELL_PATHS.has(url.pathname) ? SHELL_CACHE : RUNTIME_CACHE;

  event.respondWith(
    caches.match(req).then(cached => {
      const network = fetch(req)
        .then(res => store(event, cacheName, req, res))
        .catch(() =>
          cached ||
          (req.mode === "navigate" ? caches.match("index.html") : Response.error())
        );
      return cached || network;
    })
  );
});
