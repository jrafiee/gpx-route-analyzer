/* =========================================================
   Touch devices: one finger scrolls the page, two fingers
   move / zoom the map (so the map does not trap the page).
   ========================================================= */

function enableTwoFingerGestures(leafletMap, message, force) {
    if (!leafletMap || (!force && !isTouchDevice())) {
        return;
    }

    const el = leafletMap.getContainer();

    // pinch (touchZoom) still pans + zooms with two fingers
    leafletMap.dragging.disable();
    leafletMap.touchZoom.enable();

    if (leafletMap.tap) {
        leafletMap.tap.disable();
    }

    el.classList.add("two-finger-map");

    const hint = document.createElement("div");

    hint.className = "map-gesture-hint";
    hint.textContent =
        message || "برای حرکت و زوم روی نقشه از دو انگشت استفاده کنید";

    el.appendChild(hint);

    let timer = null;

    el.addEventListener("touchmove", event => {
        if (event.touches.length === 1) {
            hint.classList.add("visible");

            clearTimeout(timer);

            timer = setTimeout(() => hint.classList.remove("visible"), 1400);
        } else {
            hint.classList.remove("visible");

            if (event.cancelable) {
                event.preventDefault();
            }
        }
    }, { passive: false });
}


/* =========================================================
   Base layers (shared by the main map and the navigation map)
   ========================================================= */

function createBaseLayers() {
    return {
        "خیابانی": L.tileLayer(
            "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
            {
                maxZoom: 19,
                crossOrigin: true,
                attribution: "&copy; OpenStreetMap contributors"
            }
        ),

        "توپوگرافی": L.tileLayer(
            "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png",
            {
                maxZoom: 17,
                crossOrigin: true,
                attribution:
                    "Map data &copy; OpenStreetMap contributors, SRTM | Map style &copy; OpenTopoMap"
            }
        ),

        "ماهواره‌ای": L.tileLayer(
            "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
            {
                maxZoom: 19,
                crossOrigin: true,
                attribution: "Tiles &copy; Esri"
            }
        )
    };
}


/*
 * Tile errors: after a burst of failed tiles the map switches to the next
 * base layer (or explains the problem when the device is offline).
 * Tiles that were seen once are served from the service-worker cache (sw.js).
 */

function attachTileFallback(leafletMap, layers, activeName, order) {
    if (!leafletMap || !layers) {
        return;
    }

    const container = leafletMap.getContainer();
    const tried = new Set();

    let current = activeName;
    let errors = 0;
    let windowStart = 0;
    let switching = false;
    let notice = null;
    let noticeTimer = null;

    function showNotice(text) {
        if (!notice) {
            notice = document.createElement("div");
            notice.className = "map-tile-notice";
            notice.setAttribute("role", "status");
            container.appendChild(notice);
        }

        notice.textContent = text;
        notice.classList.add("visible");

        clearTimeout(noticeTimer);
        noticeTimer = setTimeout(() => notice.classList.remove("visible"), 7000);
    }

    leafletMap.on("baselayerchange", event => {
        current = event.name;
        errors = 0;

        if (!switching) {
            tried.clear();
        }
    });

    Object.values(layers).forEach(layer => {
        layer.on("tileerror", () => {
            if (!leafletMap.hasLayer(layer)) {
                return;
            }

            const now = Date.now();

            if (now - windowStart > 8000) {
                windowStart = now;
                errors = 0;
            }

            if (++errors < 6) {
                return;
            }

            errors = 0;

            if (!navigator.onLine) {
                showNotice("اتصال اینترنت برقرار نیست؛ فقط بخش‌هایی از نقشه که قبلاً دیده یا دانلود شده‌اند نمایش داده می‌شود.");
                return;
            }

            tried.add(current);

            const next = (order || Object.keys(layers)).find(
                name => layers[name] && !tried.has(name)
            );

            if (!next) {
                showNotice("بارگذاری نقشه ممکن نشد؛ کمی بعد دوباره تلاش کنید یا لایهٔ دیگری را انتخاب کنید.");
                return;
            }

            const from = current;

            switching = true;

            leafletMap.removeLayer(layers[from]);
            layers[next].addTo(leafletMap);

            switching = false;

            showNotice("لایهٔ «" + from + "» در دسترس نیست؛ به «" + next + "» تغییر کرد.");
        });
    });
}


/* =========================================================
   2D map
   ========================================================= */

let map2dStatus = null;

/* spinner while the tiles of a layer are loading */
function bindLayerLoading(status, layers) {
    if (!status) {
        return;
    }

    layers.forEach(layer => {
        layer.on("loading", () => status.busy("در حال بارگذاری نقشه…"));
        layer.on("load", () => status.done());
    });
}


function initializeMap() {
    if (map) {
        return;
    }

    map = L.map("map", {
        zoomControl: true,

        /* thousands of short segments: canvas instead of SVG nodes */
        preferCanvas: true
    });

    const baseLayers = createBaseLayers();

    baseLayers["خیابانی"].addTo(map);

    /* latest Sentinel-2 images: an overlay on top of the chosen base layer */
    const overlays = {};

    if (typeof isSentinel2Enabled === "function" && isSentinel2Enabled()) {
        overlays[SENTINEL2_LABEL] = createSentinel2LeafletLayer();
    }

    const layersControl = L.control.layers(baseLayers, overlays, {
        position: "topright",
        collapsed: false
    }).addTo(map);

    /* phones: thin strip with radio buttons, opens on tap */
    /* cloud-cover slider under the "latest satellite image" row */
    const s2Layer = overlays[SENTINEL2_LABEL];

    if (s2Layer && s2Layer._s2Box) {
        const list = layersControl.getContainer().querySelector(".leaflet-control-layers-list");

        if (list) {
            list.appendChild(s2Layer._s2Box);
        }
    }

    enableMiniLayerControl(layersControl.getContainer());

    /* loading spinner + switch to another layer when tiles fail */
    map2dStatus = createMapStatus(map.getContainer());

    bindLayerLoading(
        map2dStatus,
        Object.values(baseLayers).concat(Object.values(overlays))
    );

    attachTileFallback(
        map,
        baseLayers,
        "خیابانی",
        ["خیابانی", "توپوگرافی", "ماهواره‌ای"]
    );

    enableTwoFingerGestures(map);

    map.setView([32.0, 51.5], 7);
}


function clearMap() {
    if (!map) {
        return;
    }

    mapLayers.forEach(layer => map.removeLayer(layer));

    mapLayers = [];
}


/* =========================================================
   Draw routes

   Consecutive segments with the same speed colour are drawn as
   ONE polyline (10-20x fewer layers). The tooltip describes the
   whole run: average speed and its 3D length.
   ========================================================= */

function buildRunTooltip(label, run) {
    let text = label;

    if (run.speedCount > 0) {
        text += `<br>سرعت (میانگین): <bdi dir="ltr"><b>${(run.speedSum / run.speedCount).toFixed(1)}</b> km/h</bdi>`;
    } else {
        text += "<br>سرعت: بدون اطلاعات زمانی";
    }

    if (run.distance3D > 0) {
        text += run.distance3D >= 1000
            ? `<br>طول بخش (3D): <bdi dir="ltr">${(run.distance3D / 1000).toFixed(2)} km</bdi>`
            : `<br>طول بخش (3D): <bdi dir="ltr">${run.distance3D.toFixed(0)} m</bdi>`;
    }

    return text;
}


function drawSpeedRuns(points, range, speedSegments, label, bounds) {
    let run = null;

    function flush() {
        if (!run) {
            return;
        }

        const info = run;

        const line = L.polyline(info.latLngs, {
            color: info.color,
            weight: 4,
            opacity: 0.9,
            lineJoin: "round",
            lineCap: "round"
        }).addTo(map);

        line.bindTooltip(
            () => buildRunTooltip(label, info),
            { sticky: true, direction: "top" }
        );

        mapLayers.push(line);

        run = null;
    }

    bounds.extend([
        points[range.start].latitude,
        points[range.start].longitude
    ]);

    for (let i = range.start; i < range.end; i++) {
        const point1 = points[i];
        const point2 = points[i + 1];
        const segment = speedSegments[i];

        const color = getSpeedColor(segment ? segment.speed : null);

        if (!run || run.color !== color) {
            flush();

            run = {
                color: color,
                latLngs: [[point1.latitude, point1.longitude]],
                speedSum: 0,
                speedCount: 0,
                distance3D: 0
            };
        }

        const latLng = [point2.latitude, point2.longitude];

        run.latLngs.push(latLng);

        bounds.extend(latLng);

        if (segment) {
            if (Number.isFinite(segment.speed)) {
                run.speedSum += segment.speed;
                run.speedCount++;
            }

            if (Number.isFinite(segment.distance3D)) {
                run.distance3D += segment.distance3D;
            }
        }
    }

    flush();
}


function drawRoutesOnMap(results) {
    initializeMap();

    clearMap();

    const bounds = L.latLngBounds([]);

    results.forEach((result, index) => {
        const points = result.routeData?.points;

        if (!points || points.length < 2) {
            return;
        }

        // cached per route (see speed.js)
        const speedSegments = calculateRouteSpeeds(points);

        const range = getDirectionPointRange(points);

        const label = `${index + 1}. ${escapeHtml(result.route)}`;

        drawSpeedRuns(points, range, speedSegments, label, bounds);

        const firstPoint = points[range.markerIndex];

        const markerColor = ROUTE_COLORS[index % ROUTE_COLORS.length];

        const routeIcon = L.divIcon({
            className: "",
            html:
                `<div class="route-map-marker" style="background:${markerColor};">` +
                `${index + 1}</div>`,
            iconSize: [26, 26],
            iconAnchor: [13, 13],
            popupAnchor: [0, -13]
        });

        const startMarker = L.marker(
            [firstPoint.latitude, firstPoint.longitude],
            { icon: routeIcon }
        ).addTo(map);

        startMarker.bindTooltip(label, {
            direction: "top",
            offset: [0, -10]
        });

        mapLayers.push(startMarker);
    });

    createSpeedLegend(document.getElementById("map"));

    if (bounds.isValid()) {
        fitMapToBounds(bounds);
    } else {
        map._needsFit = false;
    }

    setTimeout(() => {
        if (map) {
            map.invalidateSize();
        }
    }, 100);
}


/* =========================================================
   Fit map to routes
   When the map section is hidden (e.g. right after a page
   refresh) the container has zero size and fitBounds would
   compute a wrong zoom. In that case the fit is postponed
   until the map section is shown (applyPendingMapFit).
   ========================================================= */

function fitMapToBounds(bounds) {
    if (!map || !bounds || !bounds.isValid()) {
        return;
    }

    map._routeBounds = bounds;

    const size = map.getSize();

    if (size.x > 0 && size.y > 0) {
        map.fitBounds(bounds, { padding: [30, 30] });
        map._needsFit = false;
    } else {
        map._needsFit = true;
    }
}


function applyPendingMapFit() {
    if (!map || !map._needsFit || !map._routeBounds) {
        return;
    }

    map.invalidateSize();

    const size = map.getSize();

    if (size.x > 0 && size.y > 0) {
        map.fitBounds(map._routeBounds, { padding: [30, 30] });
        map._needsFit = false;
    }
}
