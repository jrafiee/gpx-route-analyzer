/* =========================================================
   3D Map (MapLibre GL)
   ========================================================= */

/*
 * MapLibre (JS + CSS, several hundred KB) is only downloaded the
 * first time the 3D view is opened.
 */

const MAPLIBRE_VERSION = "6.9.0";

let maplibrePromise = null;

function loadMapLibre() {
    if (window.maplibregl) {
        return Promise.resolve(window.maplibregl);
    }

    if (!maplibrePromise) {
        // own copy first (pre-cached by the service worker, works offline), CDN as a fallback
        const localBase = new URL("vendor/maplibre/", document.baseURI).href;
        const cdnBase = `https://unpkg.com/maplibre-gl@${MAPLIBRE_VERSION}/dist/`;

        const link = document.createElement("link");

        link.rel = "stylesheet";
        link.href = localBase + "maplibre-gl.css";

        link.onerror = () => {
            link.onerror = null;
            link.href = cdnBase + "maplibre-gl.css";
        };

        document.head.appendChild(link);

        maplibrePromise =
            import(localBase + "maplibre-gl.mjs")
                .catch(() => import(cdnBase + "maplibre-gl.mjs"))
                .then(module => {
                    window.maplibregl = module;
                    return module;
                })
                .catch(error => {
                    maplibrePromise = null;
                    throw error;
                });
    }

    return maplibrePromise;
}


let map3dLoading = false;
let map3dStatus = null;

function getMap3dStatus() {
    if (!map3dStatus) {
        map3dStatus = createMapStatus(document.getElementById("map-3d"));
    }

    return map3dStatus;
}

function initialize3DMap() {
    if (map3d || map3dInitialized || map3dLoading) {
        return;
    }

    map3dLoading = true;

    const status = getMap3dStatus();

    if (status) {
        status.clear();
        status.busy("در حال بارگذاری نقشهٔ سه‌بعدی…", 200);
    }

    Promise.race([
        loadMapLibre(),
        new Promise((resolve, reject) =>
            setTimeout(() => reject(new Error("timeout")), 30000))
    ])
        .then(() => {
            map3dLoading = false;
            createMap3D();
        })
        .catch(error => {
            map3dLoading = false;
            console.error("MapLibre GL JS could not be loaded:", error);

            if (status) {
                status.error(
                    navigator.onLine
                        ? "نقشهٔ سه‌بعدی بارگذاری نشد؛ کمی بعد دوباره تلاش کنید."
                        : "اتصال اینترنت برقرار نیست؛ نقشهٔ سه‌بعدی بارگذاری نشد.",
                    () => {
                        status.clear();
                        initialize3DMap();
                    }
                );
            }
        });
}


/* =========================================================
   3D base layers

   One DEM source (used by BOTH the terrain and the hillshade, so
   its tiles are downloaded once) and three raster base layers
   that the user can switch between:
     sat    : Esri World Imagery
     hybrid : satellite + OpenTopoMap contour lines (semi transparent)
     topo   : OpenTopoMap
     osm    : OpenStreetMap

   The styles of the switcher (.map3d-base-*) live in weather.css
   ========================================================= */

const BASE_LAYER_STORAGE_KEY = "map3d-base";

const BASE_LAYER_MODES = {
    sat:    { label: "ماهواره‌ای",    icon: "🛰️", layers: ["base-sat"],              topoOpacity: 1,    hillshade: 0.30 },
    hybrid: { label: "ماهواره + تراز", icon: "🏞️", layers: ["base-sat", "base-topo"], topoOpacity: 0.45, hillshade: 0.22 },
    topo:   { label: "توپوگرافی",     icon: "⛰️", layers: ["base-topo"],             topoOpacity: 1,    hillshade: 0.15 },
    osm:    { label: "خیابانی",       icon: "🏙️", layers: ["base-osm"],              topoOpacity: 1,    hillshade: 0.35 }
};

const BASE_LAYER_IDS = ["base-sat", "base-topo", "base-osm"];

const TERRAIN_EXAGGERATION = 1.4;
const HIDDEN_PART_ALPHA = 0.5;   // opacity of route parts that are under the terrain surface
const GPX_LIFT_M = 5;   // slightly above the surface so GPX/DEM differences do not hide the line

const GPX_ELEVATION_KEY = "map3d-gpx-ele";

/* always off at start (not saved between sessions) */
let gpxElevationOn = false;


/* latest Sentinel-2 images (js/sentinel2.js): on / off on top of any base layer */
const S2_ON = typeof isSentinel2Enabled === "function" && isSentinel2Enabled();
const S2_STORAGE_KEY = "map3d-s2";

/* always off at start (not saved between sessions) */
let sentinel3DOn = false;

function applySentinel3D(on) {
    sentinel3DOn = !!on;


    if (map3d && map3d.getLayer("s2-overlay")) {
        map3d.setLayoutProperty("s2-overlay", "visibility", sentinel3DOn ? "visible" : "none");
    }

    document.querySelectorAll(".map3d-s2-input").forEach(input => {
        input.checked = sentinel3DOn;
    });

    document.querySelectorAll('.s2-cloud-box[data-kind="3d"]').forEach(box => {
        box.hidden = !sentinel3DOn;
    });

    if (typeof sentinel2BadgeVisible === "function") {
        sentinel2BadgeVisible("3d", sentinel3DOn, document.getElementById("map-3d"));
    }
}

let currentBase3D = (function () {
    try {
        const saved = localStorage.getItem(BASE_LAYER_STORAGE_KEY);

        if (saved && BASE_LAYER_MODES[saved]) {
            return saved;
        }
    } catch (e) { /* ignore */ }

    return "sat";
})();


function applyBaseLayer3D(mode) {
    const config = BASE_LAYER_MODES[mode];

    if (!config || !map3d) {
        return;
    }

    currentBase3D = mode;

    try {
        localStorage.setItem(BASE_LAYER_STORAGE_KEY, mode);
    } catch (e) { /* ignore */ }

    BASE_LAYER_IDS.forEach(id => {
        if (map3d.getLayer(id)) {
            map3d.setLayoutProperty(
                id,
                "visibility",
                config.layers.includes(id) ? "visible" : "none"
            );
        }
    });

    if (map3d.getLayer("base-topo")) {
        map3d.setPaintProperty("base-topo", "raster-opacity", config.topoOpacity);
    }

    if (map3d.getLayer("hillshade")) {
        map3d.setPaintProperty("hillshade", "hillshade-exaggeration", config.hillshade);
    }

    document.querySelectorAll(".map3d-base-input").forEach(input => {
        input.checked = input.dataset.mode === mode;
    });
}


function createBaseLayerControl() {
    return {
        onAdd() {
            const container = document.createElement("div");

            container.className = "maplibregl-ctrl map3d-base-ctrl";

            /* same look as the Leaflet layers control of the 2D map:
               base layers = radio buttons, overlays = check boxes */

            function addRow(type, name, label, checked, className, onChange, title) {
                const row = document.createElement("label");
                const input = document.createElement("input");
                const text = document.createElement("span");

                input.type = type;
                input.className = className;
                input.checked = checked;

                if (name) {
                    input.name = name;
                }

                input.addEventListener("change", () => onChange(input));

                text.textContent = label;

                if (title) {
                    row.title = title;
                }

                row.appendChild(input);
                row.appendChild(text);
                container.appendChild(row);

                return input;
            }

            Object.entries(BASE_LAYER_MODES).forEach(([mode, config]) => {
                const input = addRow(
                    "radio",
                    "map3d-base",
                    config.label,
                    mode === currentBase3D,
                    "map3d-base-input",
                    () => applyBaseLayer3D(mode)
                );

                input.dataset.mode = mode;
            });

            const separator = document.createElement("div");

            separator.className = "map3d-base-sep";
            container.appendChild(separator);

            if (S2_ON) {
                addRow(
                    "checkbox",
                    "",
                    SENTINEL2_LABEL,
                    sentinel3DOn,
                    "map3d-s2-input",
                    input => applySentinel3D(input.checked)
                );

                container.appendChild(sentinel2CreateCloudBox("3d"));
            }

            addRow(
                "checkbox",
                "",
                "ارتفاع اصلی مسیر",
                gpxElevationOn,
                "map3d-gpx-input",
                input => applyGpxElevationMode(input.checked),
                "مسیر با ارتفاعِ ثبت‌شده در فایل GPX نمایش داده شود (خاموش: مسیر روی سطح زمین)"
            );

            this._container = container;

            return container;
        },

        onRemove() {
            if (this._container && this._container.parentNode) {
                this._container.parentNode.removeChild(this._container);
            }
        }
    };
}


function rasterSource(tiles, maxzoom, attribution) {
    return { type: "raster", tiles: [tiles], tileSize: 256, maxzoom, attribution };
}


function createMap3D() {
    if (map3dInitialized) {
        return;
    }

    if (!window.maplibregl) {
        console.error("MapLibre GL JS is not loaded.");
        return;
    }

    map3d = new window.maplibregl.Map({
        container: "map-3d",

        center: [51.5, 32.0],
        zoom: 7,
        pitch: 55,
        bearing: 0,
        maxPitch: 85,

        // touch devices: one finger scrolls the page, two fingers move the map
        cooperativeGestures: isTouchDevice(),

        locale: {
            "CooperativeGesturesHandler.MobileHelpText":
                "برای حرکت روی نقشه از دو انگشت استفاده کنید",
            "CooperativeGesturesHandler.WindowsHelpText":
                "برای زوم، Ctrl را نگه دارید و اسکرول کنید",
            "CooperativeGesturesHandler.MacHelpText":
                "برای زوم، ⌘ را نگه دارید و اسکرول کنید"
        },

        style: {
            version: 8,

            /* glyphs are required for the route-number symbol layer */
            glyphs: "https://basemaps.arcgis.com/arcgis/rest/services/World_Basemap_v2/VectorTileServer/resources/fonts/{fontstack}/{range}.pbf",

            sources: {
                satellite: rasterSource(
                    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
                    19,
                    "Tiles &copy; Esri"
                ),

                topo: rasterSource(
                    "https://tile.opentopomap.org/{z}/{x}/{y}.png",
                    17,
                    "Map data &copy; OpenStreetMap contributors, SRTM | Map style &copy; OpenTopoMap"
                ),

                osm: rasterSource(
                    "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
                    19,
                    "&copy; OpenStreetMap contributors"
                ),

                /* only tiles near the routes are requested (js/sentinel2.js) */
                ...(S2_ON ? { sentinel2: sentinel2Source3D() } : {}),

                /*
                 * ONE elevation source for terrain AND hillshade.
                 * encoding / tileSize / maxzoom are explicit so nothing
                 * depends on defaults ("mapbox" encoding would distort
                 * the terrain).
                 */
                dem: {
                    type: "raster-dem",
                    url: "https://tiles.mapterhorn.com/tilejson.json",
                    encoding: "terrarium",
                    tileSize: 512,
                    maxzoom: 12,
                    attribution: "Terrain &copy; Mapterhorn"
                }
            },

            layers: [
                { id: "base-osm", type: "raster", source: "osm", layout: { visibility: "none" } },
                { id: "base-sat", type: "raster", source: "satellite", layout: { visibility: "visible" } },
                { id: "base-topo", type: "raster", source: "topo", layout: { visibility: "none" }, paint: { "raster-opacity": 1 } },
                ...(S2_ON
                    ? [{ id: "s2-overlay", type: "raster", source: "sentinel2", layout: { visibility: "none" } }]
                    : []),
                {
                    id: "hillshade",
                    type: "hillshade",
                    source: "dem",
                    paint: {
                        "hillshade-exaggeration": 0.3,
                        "hillshade-shadow-color": "#000000",
                        "hillshade-highlight-color": "#ffffff"
                    }
                }
            ]
        }
    });

    map3d.addControl(
        new window.maplibregl.NavigationControl({ visualizePitch: true }),
        "top-left"
    );

    map3d.addControl(
        new window.maplibregl.ScaleControl({ unit: "metric" }),
        "bottom-left"
    );

    const baseControl = createBaseLayerControl();

    map3d.addControl(baseControl, "top-right");

    /* phones: thin strip with radio buttons, opens on tap */
    enableMiniLayerControl(baseControl._container);

    const status = getMap3dStatus();

    if (status) {
        status.busy("در حال بارگذاری نقشه و ارتفاع زمین…", 200);

        map3d.on("dataloading", () => status.busy("در حال بارگذاری نقشه و ارتفاع زمین…"));
        map3d.on("idle", () => status.done());

        setTimeout(() => {
            if (!map3dInitialized) {
                status.error("بارگذاری نقشهٔ سه‌بعدی طولانی شده است؛ اتصال اینترنت را بررسی کنید. هنوز در حال تلاش هستیم…");
            }
        }, 25000);
    }

    map3d.on("load", function () {
        map3d.setTerrain({ source: "dem", exaggeration: TERRAIN_EXAGGERATION });

        /* sky + haze: depth and realism at high pitch */
        try {
            map3d.setSky({
                "sky-color": "#7fb4e6",
                "horizon-color": "#dce9f4",
                "fog-color": "#dce9f4",
                "sky-horizon-blend": 0.5,
                "horizon-fog-blend": 0.6,
                "fog-ground-blend": 0.25
            });
        } catch (e) {
            console.warn("Sky is not supported:", e);
        }

        applyBaseLayer3D(currentBase3D);

        if (S2_ON) {
            sentinel2Attach3D(map3d);
            applySentinel3D(sentinel3DOn);
        }

        map3dInitialized = true;

        drawRoutesOn3DMap(analysisResults);
    });

    let tileErrors = 0;
    let tileErrorWindow = 0;

    map3d.on("error", event => {
        console.error("3D map error:", event);

        const now = Date.now();

        if (now - tileErrorWindow > 8000) {
            tileErrorWindow = now;
            tileErrors = 0;
        }

        if (++tileErrors === 6 && status) {
            status.error(
                navigator.onLine
                    ? "بخشی از نقشه (تصویر یا ارتفاع زمین) بارگذاری نشد؛ ممکن است سرور نقشه در دسترس نباشد."
                    : "اتصال اینترنت برقرار نیست؛ فقط بخش‌هایی از نقشه که قبلاً دیده یا دانلود شده‌اند نمایش داده می‌شود."
            );
        }
    });
}


/* =========================================================
   Route to GeoJSON (one LineString per segment, with its speed)
   ========================================================= */

function routeToGeoJSON(result) {
    const points = result.routeData?.points;

    if (!points || points.length < 2) {
        return null;
    }

    const speedSegments = calculateRouteSpeeds(points);

    const range = getDirectionPointRange(points);

    const coordinate = point => [
        Number(point.longitude),
        Number(point.latitude),
        Number.isFinite(point.elevation) ? point.elevation : 0
    ];

    const features = [];

    for (let i = range.start; i < range.end; i++) {
        const segment = speedSegments[i];

        features.push({
            type: "Feature",
            properties: {
                name: result.route,
                speed: segment ? segment.speed : null,
                distance3D: segment ? segment.distance3D : null
            },
            geometry: {
                type: "LineString",
                coordinates: [coordinate(points[i]), coordinate(points[i + 1])]
            }
        });
    }

    return { type: "FeatureCollection", features };
}


/* =========================================================
   Route at GPX elevation (custom WebGL layer)

   - each segment = a screen-space thick quad
   - coordinates are stored relative to an origin (float32 precision)
   - z = GPX elevation * terrain exaggeration (same space as the terrain mesh)
   ========================================================= */

const GPX_VS = `
attribute vec3 a_p0;
attribute vec3 a_p1;
attribute vec2 a_s;      // x: 0 = start, 1 = end;  y: side (-1 / +1)
attribute vec3 a_color;
uniform mat4 u_m;
uniform vec2 u_vp;
uniform float u_w;
varying vec3 v_color;
void main() {
    vec4 c0 = u_m * vec4(a_p0, 1.0);
    vec4 c1 = u_m * vec4(a_p1, 1.0);
    vec2 s0 = c0.xy / c0.w * u_vp * 0.5;
    vec2 s1 = c1.xy / c1.w * u_vp * 0.5;
    vec2 d = s1 - s0;
    float l = length(d);
    d = l > 0.0001 ? d / l : vec2(1.0, 0.0);
    vec2 n = vec2(-d.y, d.x);
    float isEnd = a_s.x;
    vec4 c = isEnd < 0.5 ? c0 : c1;
    vec2 off = (n * a_s.y + d * (isEnd < 0.5 ? -1.0 : 1.0)) * u_w * 0.5;
    c.xy += off / (u_vp * 0.5) * c.w;
    gl_Position = c;
    v_color = a_color;
}`;

const GPX_FS = `
precision mediump float;
varying vec3 v_color;
uniform float u_a;
void main() { gl_FragColor = vec4(v_color * u_a, u_a); }`;

const gpxLayerState = {
    gl: null, program: null, loc: null,
    vbo: null, ibo: null, indexCount: 0,
    origin: [0, 0, 0], pending: null
};

const gpxColorCache = {};

function gpxRgb(hex) {
    if (!gpxColorCache[hex]) {
        const v = parseInt(hex.slice(1), 16);
        gpxColorCache[hex] = [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
    }
    return gpxColorCache[hex];
}

function gpxCompile(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(shader));
    }
    return shader;
}

/* line features (with [lng, lat, ele]) -> typed arrays */
function buildGpxRouteBuffers(features) {
    if (!features.length) {
        return null;
    }

    const MC = window.maplibregl.MercatorCoordinate;
    const ex = map3d.getTerrain() ? map3d.getTerrain().exaggeration : TERRAIN_EXAGGERATION;

    const first = features[0].geometry.coordinates[0];
    const o = MC.fromLngLat([first[0], first[1]], 0);

    const n = features.length;
    const verts = new Float32Array(n * 4 * 11);
    const index = new Uint32Array(n * 6);

    let v = 0;

    features.forEach((feature, i) => {
        const [a, b] = feature.geometry.coordinates;

        const pa = MC.fromLngLat([a[0], a[1]], a[2] * ex + GPX_LIFT_M);
        const pb = MC.fromLngLat([b[0], b[1]], b[2] * ex + GPX_LIFT_M);

        const rgb = gpxRgb(getSpeedColor(feature.properties.speed));

        for (let k = 0; k < 4; k++) {
            verts[v++] = pa.x - o.x; verts[v++] = pa.y - o.y; verts[v++] = pa.z;
            verts[v++] = pb.x - o.x; verts[v++] = pb.y - o.y; verts[v++] = pb.z;
            verts[v++] = k >> 1;                 // 0,0,1,1
            verts[v++] = (k & 1) ? 1 : -1;       // side
            verts[v++] = rgb[0]; verts[v++] = rgb[1]; verts[v++] = rgb[2];
        }

        const base = i * 4;
        index.set([base, base + 1, base + 2, base + 1, base + 3, base + 2], i * 6);
    });

    return { verts, index, origin: [o.x, o.y, 0] };
}

function uploadGpxBuffers(gl, data) {
    const s = gpxLayerState;

    gl.bindBuffer(gl.ARRAY_BUFFER, s.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data.verts, gl.STATIC_DRAW);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, s.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.index, gl.STATIC_DRAW);

    s.indexCount = data.index.length;
    s.origin = data.origin;
}

const gpxRouteLayer = {
    id: "routes-gpx-3d",
    type: "custom",
    renderingMode: "3d",

    onAdd(mapObj, gl) {
        const s = gpxLayerState;

        s.gl = gl;

        if (!(typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext)) {
            gl.getExtension("OES_element_index_uint");
        }

        const program = gl.createProgram();

        gl.attachShader(program, gpxCompile(gl, gl.VERTEX_SHADER, GPX_VS));
        gl.attachShader(program, gpxCompile(gl, gl.FRAGMENT_SHADER, GPX_FS));
        gl.linkProgram(program);

        s.program = program;

        s.loc = {
            p0: gl.getAttribLocation(program, "a_p0"),
            p1: gl.getAttribLocation(program, "a_p1"),
            s: gl.getAttribLocation(program, "a_s"),
            color: gl.getAttribLocation(program, "a_color"),
            m: gl.getUniformLocation(program, "u_m"),
            vp: gl.getUniformLocation(program, "u_vp"),
            w: gl.getUniformLocation(program, "u_w"),
            a: gl.getUniformLocation(program, "u_a")
        };

        s.vbo = gl.createBuffer();
        s.ibo = gl.createBuffer();

        if (s.pending) {
            uploadGpxBuffers(gl, s.pending);
            s.pending = null;
        }
    },

    render(gl, args) {
        const s = gpxLayerState;

        if (!gpxElevationOn || !s.indexCount) {
            return;
        }

        // MapLibre v5: args object; older versions: the matrix itself
        const m =
            (args && args.defaultProjectionData && args.defaultProjectionData.mainMatrix) ||
            (args && args.modelViewProjectionMatrix) ||
            args;

        // M * translate(origin): column 3 computed in double precision
        const [ox, oy, oz] = s.origin;
        const t = new Float32Array(m);

        for (let r = 0; r < 4; r++) {
            t[12 + r] = m[r] * ox + m[4 + r] * oy + m[8 + r] * oz + m[12 + r];
        }

        gl.useProgram(s.program);

        gl.uniformMatrix4fv(s.loc.m, false, t);
        gl.uniform2f(s.loc.vp, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.uniform1f(s.loc.w, 5 * (window.devicePixelRatio || 1));

        gl.bindBuffer(gl.ARRAY_BUFFER, s.vbo);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, s.ibo);

        const stride = 11 * 4;

        [[s.loc.p0, 3, 0], [s.loc.p1, 3, 12], [s.loc.s, 2, 24], [s.loc.color, 3, 32]]
            .forEach(([loc, size, offset]) => {
                gl.enableVertexAttribArray(loc);
                gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
            });

        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(false);

        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        // pass 1: parts above the terrain (fully visible)
        gl.depthFunc(gl.LEQUAL);
        gl.uniform1f(s.loc.a, 0.95);
        gl.drawElements(gl.TRIANGLES, s.indexCount, gl.UNSIGNED_INT, 0);

        // pass 2: parts hidden under the terrain surface (DEM higher than GPX):
        // drawn semi-transparent so the whole route stays visible
        gl.depthFunc(gl.GREATER);
        gl.uniform1f(s.loc.a, HIDDEN_PART_ALPHA);
        gl.drawElements(gl.TRIANGLES, s.indexCount, gl.UNSIGNED_INT, 0);

        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(true);
        gl.disable(gl.BLEND);

        [s.loc.p0, s.loc.p1, s.loc.s, s.loc.color].forEach(loc => gl.disableVertexAttribArray(loc));
    },

    onRemove(mapObj, gl) {
        const s = gpxLayerState;

        if (s.vbo) { gl.deleteBuffer(s.vbo); }
        if (s.ibo) { gl.deleteBuffer(s.ibo); }
        if (s.program) { gl.deleteProgram(s.program); }

        s.vbo = s.ibo = s.program = null;
        s.indexCount = 0;
    }
};


function setGpxRouteData(features) {
    const s = gpxLayerState;
    const data = buildGpxRouteBuffers(features);

    if (!map3d.getLayer(gpxRouteLayer.id)) {
        // under the numbered route markers
        map3d.addLayer(
            gpxRouteLayer,
            map3d.getLayer("route-labels-3d") ? "route-labels-3d" : undefined
        );
    }

    if (!data) {
        s.indexCount = 0;
    } else if (s.gl && s.vbo) {
        uploadGpxBuffers(s.gl, data);
    } else {
        s.pending = data;
    }

    applyGpxElevationMode(gpxElevationOn);
}


/* true = route at GPX elevation, false = draped on the terrain (old behaviour) */
function applyGpxElevationMode(on) {
    gpxElevationOn = !!on;


    if (map3d && map3d.getLayer("routes-3d")) {
        map3d.setPaintProperty("routes-3d", "line-opacity", gpxElevationOn ? 0 : 0.95);
    }

    document.querySelectorAll(".map3d-gpx-input").forEach(input => {
        input.checked = gpxElevationOn;
    });

    if (map3d) {
        map3d.triggerRepaint();
    }
}


/* =========================================================
   Draw 3D routes
   ========================================================= */

/* colour of a segment from its "speed" property (same classes as 2D) */
const speedColorExpression = [
    "case",
    ["==", ["get", "speed"], null], SPEED_COLORS.noData,
    ...SPEED_STEPS.flatMap((limit, i) => [
        ["<", ["get", "speed"], limit],
        SPEED_SCALE[i]
    ]),
    SPEED_SCALE[SPEED_SCALE.length - 1]
];


function setGeoJSONSource(id, features) {
    const data = { type: "FeatureCollection", features };
    const source = map3d.getSource(id);

    if (source) {
        source.setData(data);
    } else {
        map3d.addSource(id, { type: "geojson", data });
    }
}


function bindClickableLayer(layerId, onClick) {
    map3d.on("mouseenter", layerId, () => {
        map3d.getCanvas().style.cursor = "pointer";
    });

    map3d.on("mouseleave", layerId, () => {
        map3d.getCanvas().style.cursor = "";
    });

    map3d.on("click", layerId, event => {
        const feature = event.features?.[0];

        if (!feature) {
            return;
        }

        new window.maplibregl.Popup()
            .setLngLat(event.lngLat)
            .setHTML(onClick(feature.properties))
            .addTo(map3d);
    });
}


function bindRouteEvents() {
    if (map3d._routeEventsBound) {
        return;
    }

    map3d._routeEventsBound = true;

    bindClickableLayer("routes-3d", properties => {
        let html = `<strong>${escapeHtml(properties.name || "")}</strong>`;

        const speed = Number(properties.speed);
        const distance3D = Number(properties.distance3D);

        html += Number.isFinite(speed) && properties.speed !== null
            ? `<br>سرعت: <bdi dir="ltr"><b>${speed.toFixed(1)}</b> km/h</bdi>`
            : "<br>سرعت: بدون اطلاعات زمانی";

        if (Number.isFinite(distance3D) && properties.distance3D !== null) {
            html += `<br>فاصله 3D: <bdi dir="ltr">${distance3D.toFixed(1)} m</bdi>`;
        }

        return html;
    });

    bindClickableLayer("route-labels-3d", properties =>
        `<strong>${Number(properties.number)}. ${escapeHtml(properties.name || "")}</strong>`
    );
}


function drawRoutesOn3DMap(results) {
    if (!map3d || !map3dInitialized) {
        return;
    }

    const lineFeatures = [];
    const labelFeatures = [];

    results.forEach((result, index) => {
        const geojson = routeToGeoJSON(result);

        if (geojson) {
            for (const feature of geojson.features) {
                lineFeatures.push(feature);
            }
        }

        // one numbered point at the beginning of each route
        const points = result.routeData?.points;

        if (!points || points.length === 0) {
            return;
        }

        const first = points[getDirectionPointRange(points).markerIndex];

        if (!Number.isFinite(first.latitude) || !Number.isFinite(first.longitude)) {
            return;
        }

        labelFeatures.push({
            type: "Feature",
            properties: {
                number: index + 1,
                name: result.route,
                color: ROUTE_COLORS[index % ROUTE_COLORS.length]
            },
            geometry: {
                type: "Point",
                coordinates: [Number(first.longitude), Number(first.latitude)]
            }
        });
    });

    setGeoJSONSource("routes-3d", lineFeatures);
    setGeoJSONSource("route-labels-3d", labelFeatures);

    if (!map3d.getLayer("routes-3d")) {
        map3d.addLayer({
            id: "routes-3d",
            type: "line",
            source: "routes-3d",
            layout: { "line-cap": "round", "line-join": "round" },
            paint: {
                "line-color": speedColorExpression,
                "line-width": 5,
                "line-opacity": 0.95
            }
        });
    }

    if (!map3d.getLayer("route-labels-3d")) {
        map3d.addLayer({
            id: "route-labels-3d",
            type: "circle",
            source: "route-labels-3d",
            paint: {
                "circle-radius": 13,
                "circle-color": ["get", "color"],
                "circle-stroke-color": "#ffffff",
                "circle-stroke-width": 2,
                "circle-opacity": 1
            }
        });
    }

    if (!map3d.getLayer("route-label-text-3d")) {
        map3d.addLayer({
            id: "route-label-text-3d",
            type: "symbol",
            source: "route-labels-3d",
            layout: {
                "text-field": ["to-string", ["get", "number"]],
                "text-size": 12,
                "text-font": ["Arial Unicode MS Bold"],
                "text-anchor": "center",
                "text-allow-overlap": true,
                "text-ignore-placement": true
            },
            paint: {
                "text-color": "#ffffff",
                "text-halo-color": "rgba(0,0,0,0.25)",
                "text-halo-width": 0.5
            }
        });
    }

    setGpxRouteData(lineFeatures);

    bindRouteEvents();

    createSpeedLegend(document.getElementById("map-3d"));

    fit3DMapToRoutes(results);
}


/* =========================================================
   Fit / clear
   ========================================================= */

/*
 * Fit a 3D (pitched, terrain) map to bounds without being too close.
 * Shared with the route editor (route-edit.js).
 *
 * The camera is moved with jumpTo, not easeTo: on the first opening the
 * DEM tiles are not loaded yet, and an animated move made at elevation 0
 * ends up almost on top of the mountain when the terrain arrives.
 * The same view is applied once more after the terrain has loaded,
 * unless the user has already moved the map.
 *
 * reliefM : elevation range of the route (m); more relief = more zoom out
 */
function fit3DBounds(mapObj, bounds, reliefM) {
    let camera = null;

    try {
        camera = mapObj.cameraForBounds(bounds, { padding: 60, bearing: 0 });
    } catch (e) { /* fall back below */ }

    if (!camera || !Number.isFinite(camera.zoom)) {
        mapObj.fitBounds(bounds, { padding: 60, pitch: 55, bearing: 0, duration: 0, maxZoom: 13 });
        return;
    }

    const sw = bounds.getSouthWest();
    const ne = bounds.getNorthEast();

    const sizeM = Math.max(1000, Math.hypot(
        (ne.lat - sw.lat) * 111320,
        (ne.lng - sw.lng) * 111320 * Math.cos(ne.lat * Math.PI / 180)
    ));

    const relief = (Number.isFinite(reliefM) ? reliefM : 0) * TERRAIN_EXAGGERATION;

    const zoomOut = 0.8 + Math.min(1.2, Math.log2(1 + relief / sizeM));

    const view = {
        center: camera.center,
        zoom: Math.min(Math.max(camera.zoom - zoomOut, 1), 14),
        pitch: 55,
        bearing: 0
    };

    mapObj.stop();
    mapObj.jumpTo(view);

    // only the latest fit may be re-applied
    const token = (mapObj._fitToken || 0) + 1;

    mapObj._fitToken = token;

    let userMoved = false;

    const onMove = event => {
        if (event.originalEvent) {
            userMoved = true;
        }
    };

    mapObj.on("movestart", onMove);

    mapObj.once("idle", () => {
        mapObj.off("movestart", onMove);

        if (!userMoved && mapObj._fitToken === token) {
            mapObj.jumpTo(view);
        }
    });
}


/* elevation range (m) of a list of points */
function getReliefM(points) {
    let min = Infinity;
    let max = -Infinity;

    points.forEach(point => {
        if (Number.isFinite(point.elevation)) {
            min = Math.min(min, point.elevation);
            max = Math.max(max, point.elevation);
        }
    });

    return max > min ? max - min : 0;
}


function fit3DMapToRoutes(results) {
    if (!map3d || !map3dInitialized) {
        return;
    }

    const bounds = new window.maplibregl.LngLatBounds();

    let hasPoints = false;
    const allPoints = [];

    results.forEach(result => {
        const points = result.routeData?.points;

        if (!points || points.length === 0) {
            return;
        }

        getDirectionPoints(points).forEach(point => {
            if (Number.isFinite(point.latitude) && Number.isFinite(point.longitude)) {
                bounds.extend([point.longitude, point.latitude]);
                hasPoints = true;
                allPoints.push(point);
            }
        });
    });

    if (!hasPoints) {
        return;
    }

    fit3DBounds(map3d, bounds, getReliefM(allPoints));
}


function clear3DMap() {
    if (!map3d) {
        return;
    }

    ["route-label-text-3d", "route-labels-3d", "routes-gpx-3d", "routes-3d"].forEach(id => {
        if (map3d.getLayer(id)) {
            map3d.removeLayer(id);
        }
    });

    ["route-labels-3d", "routes-3d"].forEach(id => {
        if (map3d.getSource(id)) {
            map3d.removeSource(id);
        }
    });

    const legend = document.querySelector("#map-3d .speed-legend");

    if (legend) {
        legend.remove();
    }
}


/* =========================================================
   2D / 3D switch
   ========================================================= */

function showMapMode(mode) {
    const is3D = mode === "3d";

    currentMapMode = mode;

    document.getElementById("map").style.display = is3D ? "none" : "block";
    document.getElementById("map-3d-container").style.display = is3D ? "block" : "none";

    document.getElementById("map-2d-button").classList.toggle("active", !is3D);
    document.getElementById("map-3d-button").classList.toggle("active", is3D);

    if (is3D) {
        initialize3DMap();

        setTimeout(() => {
            if (map3d) {
                map3d.resize();
                drawRoutesOn3DMap(analysisResults);
            }
        }, 150);
    } else {
        initializeMap();

        setTimeout(() => {
            if (map) {
                map.invalidateSize();
                drawRoutesOnMap(analysisResults);
            }
        }, 100);
    }
}

/* called from the buttons in index.html */
function show2DMap() { showMapMode("2d"); }
function show3DMap() { showMapMode("3d"); }
