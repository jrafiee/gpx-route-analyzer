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

   Empty instanceId -> the layer is simply not offered.
   Load BEFORE map-2d.js and map-3d.js.
   ========================================================= */

const SENTINEL2 = {
    instanceId: "e9f31ce2-1b11-432c-839c-de5db8fd9879",                 // e.g. "a1b2c3d4-...."
    layer: "TRUE_COLOR",            // a Sentinel-2 L2A layer of that configuration
    sendEvalscript: true,
    days: 60,                       // look back this many days
    maxCloud: 30,                   // max cloud cover of a scene (%)
    maxNativeZoom: 15,              // 10 m pixels: higher zooms are scaled (saves quota)
    host: "https://sh.dataspace.copernicus.eu/ogc/wms/",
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

const SENTINEL2_LABEL = "سنتینل ۲ (جدیدترین تصویر)";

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
function sentinel2Params() {
    const params = {
        layers: SENTINEL2.layer,
        format: "image/png",
        transparent: "true",
        time: sentinel2TimeRange(),
        maxcc: String(SENTINEL2.maxCloud),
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

/* 2D map (Leaflet) */
function createSentinel2LeafletLayer() {
    return L.tileLayer.wms(sentinel2Url(), Object.assign({
        version: "1.3.0",
        uppercase: true,
        tileSize: 256,
        maxZoom: 19,
        maxNativeZoom: SENTINEL2.maxNativeZoom,
        crossOrigin: true,
        attribution: SENTINEL2.attribution
    }, sentinel2Params()));
}

/* 3D map (MapLibre): tile URL template with {bbox-epsg-3857} */
function sentinel2TileTemplate() {
    const params = Object.assign({
        service: "WMS",
        request: "GetMap",
        version: "1.3.0",
        crs: "EPSG:3857",
        width: "256",
        height: "256",
        styles: ""
    }, sentinel2Params());

    const query = Object.entries(params)
        .map(([key, value]) => key.toUpperCase() + "=" + encodeURIComponent(value))
        .join("&");

    return sentinel2Url() + "?" + query + "&BBOX={bbox-epsg-3857}";
}
