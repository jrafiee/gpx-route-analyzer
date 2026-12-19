/* =========================================================
   Sentinel-2 (latest images) - "Highlight Optimized Natural Color"

   Source: Copernicus Data Space Ecosystem (Sentinel Hub WMS).
   Needs a FREE account and a configuration instance ID:
     1. sign up at https://dataspace.copernicus.eu
     2. https://shapps.dataspace.copernicus.eu/dashboard
        -> Configuration Utility -> New configuration
        (any Sentinel-2 L2A template)
     3. copy the configuration ID into SENTINEL2.instanceId and the
        name of one Sentinel-2 L2A layer of it into SENTINEL2.layer

   The visualisation script below is sent with every request
   (EVALSCRIPT), so the layer itself can be any S2-L2A layer.
   If you prefer, create a layer with this script in the dashboard
   and set sendEvalscript to false.

   Quota saving: only tiles within radiusKm of the loaded routes are
   requested (both maps), and nothing below minZoom. Tiles outside the
   corridor are never sent to Sentinel Hub (transparent / not drawn).

   Empty instanceId -> the layer is simply not offered.
   Load BEFORE map-2d.js and map-3d.js.
   ========================================================= */

const SENTINEL2 = {
    instanceId: "e9f31ce2-1b11-432c-839c-de5db8fd9879",                 // e.g. "a1b2c3d4-...."
    layer: "TRUE_COLOR",            // a Sentinel-2 L2A layer of that configuration
    sendEvalscript: true,
    days: 60,                       // look back this many days
    maxCloud: 30,                   // default max cloud cover (%) of the 2D map (slider)
    maxCloud3d: 5,                  // default max cloud cover (%) of the 3D map (slider)
    maxNativeZoom: 15,              // 10 m pixels: higher zooms are scaled (saves quota)
    minZoom: 9,                     // no requests for very large areas
    radiusKm: 3,                    // only tiles this close to a route (0 = no limit)
    host: "https://sh.dataspace.copernicus.eu/ogc/wms/",
    catalogUrl: "https://stac.dataspace.copernicus.eu/v1/search",   // only to read the image date
    attribution: "Contains modified Copernicus Sentinel data &copy; ESA / Sentinel Hub (CDSE)"
};

/* Highlight Optimized Natural Color (Sentinel Hub custom script) */
const SENTINEL2_EVALSCRIPT = `//VERSION=3
function setup() {
  return { input: ["B04", "B03", "B02", "dataMask"], output: { bands: 4 } };
}
const maxR = 3.0;
const midR = 0.13;
const sat = 1.2;
const gamma = 1.8;
function evaluatePixel(smp) {
  const rgbLin = satEnh(sAdj(smp.B04), sAdj(smp.B03), sAdj(smp.B02));
  return [sRGB(rgbLin[0]), sRGB(rgbLin[1]), sRGB(rgbLin[2]), smp.dataMask];
}
function sAdj(a) { return adjGamma(adj(a, midR, 1, maxR)); }
const gOff = 0.01;
const gOffPow = Math.pow(gOff, gamma);
const gOffRange = Math.pow(1 + gOff, gamma) - gOffPow;
function adjGamma(b) { return (Math.pow((b + gOff), gamma) - gOffPow) / gOffRange; }
function satEnh(r, g, b) {
  const avgS = (r + g + b) / 3.0 * (1 - sat);
  return [clip(avgS + r * sat), clip(avgS + g * sat), clip(avgS + b * sat)];
}
function clip(s) { return s < 0 ? 0 : s > 1 ? 1 : s; }
function adj(a, tx, ty, maxC) {
  var ar = clip(a / maxC);
  return ar * (ar * (tx / maxC + ty - 1) - ty) / (ar * (2 * tx / maxC - 1) - tx / maxC);
}
const sRGB = (c) => c <= 0.0031308 ? (12.92 * c) : (1.055 * Math.pow(c, 0.41666666666) - 0.055);
`;

const SENTINEL2_LABEL = "آخرین تصویر ماهواره";

/* max cloud cover (%) chosen with the slider, one value per map */
const s2Cloud = { "2d": SENTINEL2.maxCloud, "3d": SENTINEL2.maxCloud3d };

function isSentinel2Enabled() {
    return typeof SENTINEL2.instanceId === "string" && SENTINEL2.instanceId.trim() !== "";
}

/* "from/to" by day, so the tile URLs stay the same during one day (cache) */
function sentinel2TimeRange() {
    const day = d => d.toISOString().slice(0, 10);
    const to = new Date();
    const from = new Date(to.getTime() - SENTINEL2.days * 86400000);
    return day(from) + "/" + day(to);
}

/* WMS parameters shared by the 2D and the 3D map (lower-case keys) */
function sentinel2Params(kind) {
    const params = {
        layers: SENTINEL2.layer,
        format: "image/png",
        transparent: "true",
        time: sentinel2TimeRange(),
        maxcc: String(s2Cloud[kind === "3d" ? "3d" : "2d"]),
        priority: "mostRecent",
        showlogo: "false"
    };

    if (SENTINEL2.sendEvalscript) {
        params.evalscript = btoa(SENTINEL2_EVALSCRIPT);
    }

    return params;
}

function sentinel2Url() {
    return SENTINEL2.host + encodeURIComponent(SENTINEL2.instanceId.trim());
}

/* =========================================================
   Corridor around the routes: which tiles may be requested
   ========================================================= */

const S2_EARTH_KM = 40075.017;

const s2Corridor = {
    version: 0,
    samples: null,          // [[lat, lon], ...] every ~200 m along all routes
    zooms: new Map()        // zoom -> Set of x * 2^z + y
};

function sentinel2Samples() {
    if (s2Corridor.samples) {
        return s2Corridor.samples;
    }

    const out = [];
    const results = typeof analysisResults !== "undefined" ? analysisResults : [];

    results.forEach(result => {
        const points = result.routeData && result.routeData.points;

        if (!points) {
            return;
        }

        let last = null;

        points.forEach(p => {
            const lat = p.latitude;
            const lon = p.longitude;

            if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
                return;
            }

            if (last) {
                const dy = (lat - last[0]) * 111320;
                const dx = (lon - last[1]) * 111320 * Math.cos(lat * Math.PI / 180);
                const d = Math.hypot(dx, dy);

                if (d < 150) {
                    return;
                }

                // long gaps: points in between
                const n = Math.floor(d / 200);

                for (let k = 1; k <= n; k++) {
                    const f = k / (n + 1);
                    out.push([last[0] + (lat - last[0]) * f, last[1] + (lon - last[1]) * f]);
                }
            }

            last = [lat, lon];
            out.push(last);
        });
    });

    s2Corridor.samples = out;

    return out;
}

function sentinel2TileAllowed(z, x, y) {
    if (!(SENTINEL2.radiusKm > 0)) {
        return true;
    }

    let set = s2Corridor.zooms.get(z);

    if (!set) {
        set = new Set();

        const n = Math.pow(2, z);

        sentinel2Samples().forEach(([lat, lon]) => {
            const cx = Math.floor((lon + 180) / 360 * n);
            const cy = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);

            const tileKm = S2_EARTH_KM * Math.cos(lat * Math.PI / 180) / n;
            const r = Math.ceil(SENTINEL2.radiusKm / tileKm);

            for (let tx = Math.max(0, cx - r); tx <= Math.min(n - 1, cx + r); tx++) {
                for (let ty = Math.max(0, cy - r); ty <= Math.min(n - 1, cy + r); ty++) {
                    set.add(tx * n + ty);
                }
            }
        });

        s2Corridor.zooms.set(z, set);
    }

    return set.has(x * Math.pow(2, z) + y);
}


/* =========================================================
   2D map (Leaflet)
   ========================================================= */

const s2LeafletLayers = [];

function createSentinel2LeafletLayer() {
    // tiles outside the corridor are never created (no request at all)
    const CorridorWMS = L.TileLayer.WMS.extend({
        _isValidTile(coords) {
            return L.TileLayer.WMS.prototype._isValidTile.call(this, coords) &&
                sentinel2TileAllowed(coords.z, coords.x, coords.y);
        }
    });

    const layer = new CorridorWMS(sentinel2Url(), Object.assign({
        version: "1.3.0",
        uppercase: true,
        tileSize: 256,
        minZoom: SENTINEL2.minZoom,
        maxZoom: 19,
        maxNativeZoom: SENTINEL2.maxNativeZoom,
        crossOrigin: true,
        attribution: SENTINEL2.attribution
    }, sentinel2Params("2d")));

    s2LeafletLayers.push(layer);

    // cloud-cover slider (map-2d.js puts it into the layers control)
    const box = sentinel2CreateCloudBox("2d");

    layer._s2Box = box;

    // date / time badge while the layer is switched on
    let badgeHost = null;

    layer.on("add", () => {
        badgeHost = layer._map ? layer._map.getContainer() : null;
        sentinel2BadgeVisible("2d", true, badgeHost);
        box.hidden = false;
    });

    layer.on("remove", () => {
        sentinel2BadgeVisible("2d", false, badgeHost);
        box.hidden = true;
    });

    return layer;
}


/* =========================================================
   3D map (MapLibre): custom "s2://z/x/y" protocol
   in the corridor -> real WMS request, outside -> blank tile
   ========================================================= */

const S2_HALF = 20037508.342789244;

let s2ProtocolAdded = false;
let s2BlankPromise = null;
let s2Source3DMap = null;

function sentinel2TileUrlForBbox(bbox) {
    const params = Object.assign({
        service: "WMS",
        request: "GetMap",
        version: "1.3.0",
        crs: "EPSG:3857",
        width: "256",
        height: "256",
        styles: ""
    }, sentinel2Params("3d"));

    const query = Object.entries(params)
        .map(([key, value]) => key.toUpperCase() + "=" + encodeURIComponent(value))
        .join("&");

    return sentinel2Url() + "?" + query + "&BBOX=" + bbox.join(",");
}

function sentinel2BlankTile() {
    if (!s2BlankPromise) {
        const canvas = document.createElement("canvas");

        canvas.width = 256;
        canvas.height = 256;

        s2BlankPromise = new Promise(resolve => canvas.toBlob(resolve, "image/png"))
            .then(blob => blob.arrayBuffer());
    }

    return s2BlankPromise;
}

async function sentinel2LoadTile(params, abortController) {
    const m = /^s2:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);

    if (!m) {
        throw new Error("Bad Sentinel-2 tile URL");
    }

    const z = +m[1];
    const x = +m[2];
    const y = +m[3];

    if (!sentinel2TileAllowed(z, x, y)) {
        return { data: await sentinel2BlankTile() };
    }

    const size = 2 * S2_HALF / Math.pow(2, z);

    const bbox = [
        -S2_HALF + x * size,
        S2_HALF - (y + 1) * size,
        -S2_HALF + (x + 1) * size,
        S2_HALF - y * size
    ];

    const response = await fetch(sentinel2TileUrlForBbox(bbox), {
        mode: "cors",
        credentials: "omit",
        signal: abortController && abortController.signal
    });

    if (!response.ok) {
        throw new Error("Sentinel-2 HTTP " + response.status);
    }

    return { data: await response.arrayBuffer() };
}

function sentinel2TilesTemplate() {
    return ["s2://{z}/{x}/{y}?v=" + s2Corridor.version + "&cc=" + s2Cloud["3d"]];
}

/* raster source for the 3D map (call after MapLibre is loaded) */
function sentinel2Source3D() {
    if (!s2ProtocolAdded && window.maplibregl && window.maplibregl.addProtocol) {
        window.maplibregl.addProtocol("s2", sentinel2LoadTile);
        s2ProtocolAdded = true;
    }

    return {
        type: "raster",
        tiles: sentinel2TilesTemplate(),
        tileSize: 256,
        minzoom: SENTINEL2.minZoom,
        maxzoom: SENTINEL2.maxNativeZoom,
        attribution: SENTINEL2.attribution
    };
}

function sentinel2Attach3D(mapObj) {
    s2Source3DMap = mapObj;
}



/* =========================================================
   Date / time of the latest image (small badge on the maps)

   The WMS answers only with pixels, so the date comes from the public
   Copernicus STAC catalogue: the newest Sentinel-2 L2A scene (cloud
   cover <= maxCloud, last SENTINEL2.days days) that covers the centre
   of the loaded routes. The WMS mosaic ("mostRecent") can use other
   scenes at the edges, so the badge describes the route area.
   If the lookup fails the badge is simply not shown.
   ========================================================= */

function s2NewInfo() { return { key: "", state: "idle", iso: "", cloud: null, gen: 0 }; }

/* one entry per map: each map has its own cloud limit */
const s2Info = { "2d": s2NewInfo(), "3d": s2NewInfo() };
const s2Visible = { "2d": false, "3d": false };
const s2Badges = {};

function sentinel2Center() {
    const samples = sentinel2Samples();

    if (samples.length === 0) {
        return null;
    }

    let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;

    samples.forEach(([lat, lon]) => {
        if (lat < minLat) { minLat = lat; }
        if (lat > maxLat) { maxLat = lat; }
        if (lon < minLon) { minLon = lon; }
        if (lon > maxLon) { maxLon = lon; }
    });

    return [(minLat + maxLat) / 2, (minLon + maxLon) / 2];
}

async function sentinel2FetchLatest(lat, lon, maxCloud) {
    const to = new Date();
    const from = new Date(to.getTime() - SENTINEL2.days * 86400000);
    const iso = d => d.toISOString().slice(0, 19) + "Z";
    const e = 0.001;

    const query = new URLSearchParams({
        collections: "sentinel-2-l2a",
        bbox: [lon - e, lat - e, lon + e, lat + e].join(","),
        datetime: iso(from) + "/" + iso(to),
        limit: "40",
        sortby: "-datetime"
    });

    const response = await fetch(SENTINEL2.catalogUrl + "?" + query.toString(), {
        mode: "cors",
        credentials: "omit",
        headers: { Accept: "application/geo+json, application/json" }
    });

    if (!response.ok) {
        throw new Error("Sentinel-2 catalogue HTTP " + response.status);
    }

    const data = await response.json();

    const items = (data.features || [])
        .map(f => f.properties || {})
        .filter(p => p.datetime && !(Number(p["eo:cloud_cover"]) > maxCloud))
        .sort((a, b) => Date.parse(b.datetime) - Date.parse(a.datetime));

    return items[0] || null;
}

function sentinel2FormatMoment(iso) {
    const d = new Date(iso);

    if (Number.isNaN(d.getTime())) {
        return null;
    }

    return {
        date: new Intl.DateTimeFormat("fa-IR-u-ca-persian", {
            day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Tehran"
        }).format(d),
        time: new Intl.DateTimeFormat("fa-IR", {
            hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Tehran"
        }).format(d)
    };
}

function sentinel2RenderBadges() {
    const fa = v => Number(v).toLocaleString("fa-IR");

    Object.keys(s2Badges).forEach(kind => {
        const badge = s2Badges[kind];

        if (!badge) {
            return;
        }

        const info = s2Info[kind];
        const moment = info.state === "ok" ? sentinel2FormatMoment(info.iso) : null;
        const empty = info.state === "none" && info.key !== "";
        const show = s2Visible[kind] && (!!moment || empty);

        badge.hidden = !show;

        if (!show) {
            return;
        }

        if (!moment) {
            badge.innerHTML =
                '<span aria-hidden="true">🛰️</span>' +
                "<span>تصویری با ابرناکی تا " + fa(s2Cloud[kind]) + "٪ در " +
                fa(SENTINEL2.days) + " روز اخیر پیدا نشد؛ اسلایدر را بالاتر ببرید</span>";
            badge.title = "";
            return;
        }

        badge.innerHTML =
            '<span aria-hidden="true">🛰️</span>' +
            '<span class="s2b-label">آخرین تصویر:</span>' +
            "<bdi>" + moment.date + " · " + moment.time + "</bdi>";

        badge.title =
            "زمان برداشت آخرین تصویر ماهواره‌ای (سنتینل ۲) به وقت تهران" +
            (Number.isFinite(info.cloud)
                ? " · ابرناکی حدود " + fa(Math.round(info.cloud)) + "٪"
                : "") +
            "\nتاریخ مربوط به مرکز محدودهٔ مسیر است؛ نقاط دیگر نقشه ممکن است تاریخ متفاوتی داشته باشند.";
    });
}

async function sentinel2EnsureInfo(kind) {
    const info = s2Info[kind];
    const center = sentinel2Center();

    if (!center) {
        info.key = "";
        info.state = "none";
        info.gen++;
        sentinel2RenderBadges();
        return;
    }

    const maxCloud = s2Cloud[kind];
    const key = center[0].toFixed(2) + "," + center[1].toFixed(2) + "|" + maxCloud;

    if (info.key === key && info.state !== "error") {
        return;
    }

    info.key = key;
    info.state = "loading";

    const gen = ++info.gen;

    try {
        const item = await sentinel2FetchLatest(center[0], center[1], maxCloud);

        if (gen !== info.gen) {
            return;
        }

        if (item) {
            info.state = "ok";
            info.iso = item.datetime;
            info.cloud = Number(item["eo:cloud_cover"]);
        } else {
            info.state = "none";
        }
    } catch (error) {
        if (gen !== info.gen) {
            return;
        }

        console.warn("Sentinel-2 date lookup failed:", error);
        info.state = "error";
    }

    sentinel2RenderBadges();
}

/* =========================================================
   Cloud-cover slider (one box per map, kind: "2d" | "3d")
   ========================================================= */

function sentinel2CreateCloudBox(kind) {
    const box = document.createElement("div");

    box.className = "s2-cloud-box";
    box.dataset.kind = kind;
    box.hidden = true;

    box.innerHTML =
        '<div class="s2-cloud-head"><span>حداکثر پوشش ابر</span><b class="s2-cloud-val" dir="ltr"></b></div>' +
        '<input class="s2-cloud-range" type="range" min="0" max="100" step="5" dir="ltr" aria-label="حداکثر پوشش ابر تصویر ماهواره">' +
        '<div class="s2-cloud-hint">کمتر = آسمان صاف‌تر، ولی تصویر قدیمی‌تر</div>';

    const input = box.querySelector("input");
    const value = box.querySelector(".s2-cloud-val");

    const show = () => { value.textContent = Number(input.value).toLocaleString("fa-IR") + "٪"; };

    input.value = String(s2Cloud[kind]);
    show();

    input.addEventListener("input", show);
    input.addEventListener("change", () => sentinel2SetCloud(kind, Number(input.value)));

    return box;
}

function sentinel2SetCloud(kind, value) {
    if (!Number.isFinite(value) || value === s2Cloud[kind]) {
        return;
    }

    s2Cloud[kind] = value;

    if (kind === "2d") {
        s2LeafletLayers.forEach(layer => layer.setParams({ maxcc: String(value) }));
    } else if (s2Source3DMap) {
        const source = s2Source3DMap.getSource("sentinel2");

        if (source && typeof source.setTiles === "function") {
            source.setTiles(sentinel2TilesTemplate());
        }
    }

    if (s2Visible[kind]) {
        sentinel2EnsureInfo(kind);
    }

    sentinel2RenderBadges();
}

/* kind: "2d" | "3d"; container: the map element the badge lives in */
function sentinel2BadgeVisible(kind, on, container) {
    s2Visible[kind] = !!on;

    if (on && container) {
        let badge = s2Badges[kind];

        if (!badge || badge.parentNode !== container) {
            badge = document.createElement("div");
            badge.className = "s2-date-badge";
            badge.setAttribute("role", "status");
            badge.hidden = true;
            container.appendChild(badge);
            s2Badges[kind] = badge;
        }
    }

    if (on) {
        sentinel2EnsureInfo(kind);
    }

    sentinel2RenderBadges();
}

/* =========================================================
   Routes changed -> new corridor, visible tiles reloaded
   ========================================================= */

function sentinel2RoutesChanged() {
    s2Corridor.version++;
    s2Corridor.samples = null;
    s2Corridor.zooms.clear();

    s2LeafletLayers.forEach(layer => {
        if (layer._map) {
            layer.redraw();
        }
    });

    if (s2Source3DMap) {
        const source = s2Source3DMap.getSource("sentinel2");

        if (source && typeof source.setTiles === "function") {
            source.setTiles(sentinel2TilesTemplate());
        }
    }

    // the date belongs to the area of the routes
    if (s2Visible["2d"] || s2Visible["3d"]) {
        ["2d", "3d"].forEach(k => { if (s2Visible[k]) { sentinel2EnsureInfo(k); } });
    }
}

document.addEventListener("DOMContentLoaded", () => {
    if (isSentinel2Enabled() && typeof hookFunction === "function") {
        hookFunction("redrawAllCharts", sentinel2RoutesChanged);
    }
});
