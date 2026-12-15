/* =========================================================
   UI Controller & Navigation Orchestrator
   ========================================================= */

function initializeMobileMenu() {
    const overlay = document.getElementById("workspace-overlay");
    if (overlay) {
        overlay.addEventListener("click", closeRouteWorkspace);
    }

    document.querySelectorAll(".workspace-close-btn").forEach(btn => {
        btn.addEventListener("click", closeRouteWorkspace);
    });

    document.querySelectorAll(".workspace-trigger").forEach(btn => {
        btn.addEventListener("click", openRouteWorkspace);
    });

    syncSidebarInert();
}

let analysisChartsShown = false;

/* the analysis charts live in one wrapper; the map card is in the map section */
function setAnalysisChartsVisible(visible) {
    const wrapper = document.getElementById("analysis-charts-wrapper");
    const mapCont = document.getElementById("map-container");

    if (wrapper) wrapper.hidden = !visible;
    if (mapCont) mapCont.hidden = !visible;
}

function showAnalysisCharts() {
    setAnalysisChartsVisible(true);

    // Only needed when the containers were hidden before; a resize
    // event makes every Plotly chart re-layout, so it is not fired
    // on every redraw.
    if (analysisChartsShown) {
        return;
    }

    analysisChartsShown = true;

    setTimeout(() => {
        window.dispatchEvent(new Event("resize"));
        if (map && typeof map.invalidateSize === "function") {
            map.invalidateSize();
        }
        if (map3d && typeof map3d.resize === "function") {
            map3d.resize();
        }
    }, 50);
}

function hideAnalysisCharts() {
    setAnalysisChartsVisible(false);
    analysisChartsShown = false;
}

let lastRouteCount = 0;

/*
 * Desktop only: first route selected -> open the analysis section;
 * all routes removed -> back to the guide section.
 */
function handleDesktopSectionSwitch() {
    const count = analysisResults.length;
    const previous = lastRouteCount;
    lastRouteCount = count;

    // explicit #/section link: do not jump to another section while restoring
    if (hashRoutePinned) {
        return;
    }

    if (window.innerWidth <= 900) {
        return;
    }

    // first route selected -> open the analysis section.
    // When all routes are removed the user stays where they are
    // (the route sidebar is visible on desktop, no need to go home).
    if (previous === 0 && count > 0 && activeSection === "home") {
        setActiveSection("analysis");
    }
}

/* =========================================================
   Lazy drawing

   Charts, maps and weather live in different sections. Only the
   visible one is drawn; the others are marked "dirty" and drawn
   when the user opens them (see flushPendingSectionWork, called
   from setActiveSection).
   ========================================================= */

let chartsNeedRedraw = false;
let mapNeedsRedraw = false;
let weatherNeedsRedraw = false;

let chartsLibraryPending = false;

function drawAnalysisCharts() {
    const box = document.getElementById("elevation-chart");

    if (!window.Plotly) {
        if (chartsLibraryPending) {
            return;
        }

        chartsLibraryPending = true;
        box.textContent = "در حال بارگذاری نمودارها…";

        loadPlotly()
            .then(() => {
                chartsLibraryPending = false;
                requestChartsRedraw();
            })
            .catch(error => {
                console.error(error);
                chartsLibraryPending = false;
                chartsNeedRedraw = true;
                box.textContent =
                    "نمودارها بارگذاری نشدند؛ اتصال را بررسی کنید و بخش تحلیل را دوباره باز کنید.";
            });

        return;
    }

    // remove the loading / error text (box.data exists once Plotly has drawn)
    if (!box.data) {
        box.textContent = "";
    }

    drawElevationProfile(analysisResults);
    drawSlopeDistribution(analysisResults);
    drawDifficultyScoreChart(analysisResults);
    drawAscentTimeComparisonChart(analysisResults);
    drawRouteMetricsComparisonChart(analysisResults);
}

function drawMapsNow() {
    // only the visible map; showMapMode() redraws on every 2D / 3D switch
    if (currentMapMode === "3d") {
        drawRoutesOn3DMap(analysisResults);
    } else {
        drawRoutesOnMap(analysisResults);
    }
}

function requestChartsRedraw() {
    if (analysisResults.length === 0) {
        return;
    }

    if (activeSection === "analysis") {
        chartsNeedRedraw = false;
        drawAnalysisCharts();
    } else {
        chartsNeedRedraw = true;
    }
}

function requestMapRedraw() {
    if (activeSection === "map") {
        mapNeedsRedraw = false;
        drawMapsNow();
    } else {
        mapNeedsRedraw = true;
    }
}

function requestWeatherRedraw() {
    if (activeSection === "weather") {
        weatherNeedsRedraw = false;
        drawWeatherForecasts(analysisResults);
    } else {
        weatherNeedsRedraw = true;
    }
}

function flushPendingSectionWork(section) {
    if (analysisResults.length === 0) {
        return;
    }

    if (section === "analysis" && chartsNeedRedraw) {
        chartsNeedRedraw = false;
        drawAnalysisCharts();
    } else if (section === "map" && mapNeedsRedraw) {
        mapNeedsRedraw = false;
        drawMapsNow();
    } else if (section === "weather" && weatherNeedsRedraw) {
        weatherNeedsRedraw = false;
        drawWeatherForecasts(analysisResults);
    }
}

function redrawAllCharts() {
    updateRouteWorkspaceBadges();
    handleDesktopSectionSwitch();

    // "no route selected" cards of the analysis, map and weather sections
    ["analysis-empty-state", "map-empty-state", "weather-empty-state"].forEach(id => {
        const emptyState = document.getElementById(id);
        if (emptyState) {
            emptyState.hidden = analysisResults.length > 0;
        }
    });

    if (analysisResults.length === 0) {
        chartsNeedRedraw = false;
        mapNeedsRedraw = false;
        weatherNeedsRedraw = false;
        hideAnalysisCharts();
        clearMap();
        clear3DMap();
        clearWeatherForecasts();
        return;
    }

    showAnalysisCharts();
    requestChartsRedraw();
    requestMapRedraw();
    requestWeatherRedraw();
}

/* =========================================================
   Calculations guide (loaded on demand)
   The ~900-line guide used to be inlined in index.html; it is
   now fetched the first time the accordion is opened.
   ========================================================= */

function initializeCalculationsGuide() {
    const details = document.getElementById("guide-calculations");
    const body = document.getElementById("calc-doc-body");

    if (!details || !body) {
        return;
    }

    let loaded = false;

    async function load() {
        if (loaded) {
            return;
        }

        loaded = true;

        try {
            const response = await fetch("partials/calculations.html");

            if (!response.ok) {
                throw new Error("HTTP " + response.status);
            }

            body.innerHTML = await response.text();
        } catch (error) {
            loaded = false;
            body.innerHTML =
                '<p class="small">بارگذاری راهنما ممکن نشد. ' +
                'اتصال اینترنت را بررسی کنید و دوباره باز کنید.</p>';
        }
    }

    details.addEventListener("toggle", () => {
        if (details.open) {
            load();
        }
    });

    if (details.open) {
        load();
    }
}

/*
 * Home page actions:
 *   [data-goto="section"]      open a section (data-open-routes also
 *                              opens the route sheet on mobile)
 *   [data-quick-route="name"]  tick a default route and open the analysis
 */
function initializeHomeActions() {
    document.addEventListener("click", event => {
        const goto = event.target.closest("[data-goto]");

        if (goto) {
            event.preventDefault();
            setActiveSection(goto.dataset.goto);

            if (goto.hasAttribute("data-open-routes") && window.innerWidth <= 900) {
                openRouteWorkspace();
            }

            return;
        }

        const quick = event.target.closest("[data-quick-route]");

        if (quick) {
            const checkbox = Array.from(document.querySelectorAll(".default-route"))
                .find(item => item.dataset.name === quick.dataset.quickRoute);

            if (checkbox && !checkbox.checked) {
                checkbox.checked = true;
                checkbox.dispatchEvent(new Event("change"));
            }

            setActiveSection("analysis");
        }
    });
}

function initializeHamburgerMenu() {
    const toggle = document.getElementById("menu-toggle");
    const menu = document.getElementById("mobile-menu");

    if (!toggle || !menu) {
        return;
    }

    function setOpen(open) {
        menu.hidden = !open;
        toggle.setAttribute("aria-expanded", open ? "true" : "false");
        toggle.setAttribute("aria-label", open ? "بستن منو" : "منو");
        toggle.innerHTML =
            '<svg class="ico" aria-hidden="true"><use href="#' +
            (open ? "i-close" : "i-menu") + '"/></svg>';
    }

    toggle.addEventListener("click", event => {
        event.stopPropagation();
        setOpen(menu.hidden);
    });

    // any item closes the menu (navigation itself is handled by [data-goto])
    menu.addEventListener("click", event => {
        if (event.target.closest(".mobile-menu-item")) {
            setOpen(false);
        }
    });

    document.addEventListener("click", event => {
        if (!menu.hidden && !menu.contains(event.target) && !toggle.contains(event.target)) {
            setOpen(false);
        }
    });

    window.addEventListener("keydown", event => {
        if (event.key === "Escape" && !menu.hidden) {
            setOpen(false);
            toggle.focus();
        }
    });

    window.addEventListener("resize", () => {
        if (window.innerWidth > 900 && !menu.hidden) {
            setOpen(false);
        }
    });
}

function initializeUIEvents() {
    initializeHomeActions();
    initializeHamburgerMenu();
    initializeSkipLink();

    document.querySelectorAll(".bottom-nav-item, .desktop-nav-item").forEach(item => {
        item.addEventListener("click", () => {
            setActiveSection(item.dataset.target);
        });
    });

    const searchInput = document.getElementById("route-search-input");
    if (searchInput) {
        searchInput.addEventListener("input", function() {
            const query = this.value.trim().toLowerCase();
            document.querySelectorAll("#default-routes label").forEach(label => {
                const text = label.textContent.toLowerCase();
                label.style.display = text.includes(query) ? "flex" : "none";
            });
        });
    }

    window.addEventListener("keydown", function(e) {
        if (e.key === "Escape" && isWorkspaceOpen) {
            closeRouteWorkspace();
        }
    });

    window.addEventListener("resize", function() {
        if (window.innerWidth > 900) {
            const sidebar = document.getElementById("sidebar");
            const overlay = document.getElementById("workspace-overlay");
            if (sidebar) {
                sidebar.classList.remove("closed", "open");
            }
            if (overlay) {
                overlay.classList.remove("active");
            }
            document.body.classList.remove("drawer-open");
            isWorkspaceOpen = false;
        }

        syncSidebarInert();
    });

    initializeCalculationsGuide();
}

/*
 * Skip link: a plain #hash link would replace the route hash, so the
 * target is focused with JavaScript instead.
 */
function initializeSkipLink() {
    const link = document.querySelector(".skip-link");

    if (!link) {
        return;
    }

    link.addEventListener("click", event => {
        event.preventDefault();

        const target = document.getElementById(
            activeSection === "home" ? "section-home" : "main-content"
        );

        if (target) {
            target.setAttribute("tabindex", "-1");
            target.focus();
        }
    });
}
