/* =========================================================
   Application initialization
   ========================================================= */

/*
 * The hero photo of the home page is loaded after the first paint.
 */

function loadHeroImage() {

    const image = document.querySelector(".home-hero-bg img[data-src]");

    if (!image) {
        return;
    }

    image.src = image.dataset.src;
    image.removeAttribute("data-src");

}


/*
 * Leaflet is loaded from vendor/ (own server, see download-vendor.sh).
 * Plotly is loaded from there only when a chart is first needed.
 * If a script is missing, the CDN copy is loaded instead (the Leaflet stylesheet has its own onerror fallback
 * in index.html).
 */

const LIBRARY_FALLBACKS = {
    L: "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"
};

function loadScriptOnce(src, timeoutMs = 8000) {

    return new Promise((resolve, reject) => {

        const script = document.createElement("script");

        const timer = setTimeout(() => {
            script.remove();
            reject(new Error("Timeout " + src));
        }, timeoutMs);

        script.src = src;

        script.onload = () => {
            clearTimeout(timer);
            resolve();
        };

        script.onerror = () => {
            clearTimeout(timer);
            script.remove();
            reject(new Error("Cannot load " + src));
        };

        document.head.appendChild(script);

    });

}


async function ensureLibraries() {

    const jobs = Object.entries(LIBRARY_FALLBACKS)
        .filter(([name]) => !window[name])
        .map(([, src]) => loadScriptOnce(src));

    if (jobs.length > 0) {
        await Promise.allSettled(jobs);
    }

}


const PLOTLY_CDN = "https://cdn.plot.ly/plotly-basic-2.35.2.min.js";

let plotlyPromise = null;

function loadPlotly() {

    if (window.Plotly) {
        return Promise.resolve();
    }

    if (!plotlyPromise) {
        // long timeout: about 1 MB on a slow mobile network
        plotlyPromise = loadScriptOnce(LAZY_SCRIPTS.plotly, 30000)
            .catch(() => loadScriptOnce(PLOTLY_CDN, 30000))
            .catch(error => {
                plotlyPromise = null;   // allow a retry
                throw error;
            });
    }

    return plotlyPromise;

}


/* the route editor needs Plotly; it initialises itself when loaded */
let routeEditorPromise = null;

function ensureRouteEditor() {

    if (routeEditorPromise) {
        return routeEditorPromise;
    }

    const title = document.querySelector("#ed-empty .empty-state-title");

    title.dataset.text = title.dataset.text || title.textContent;
    title.textContent = "در حال بارگذاری ویرایشگر…";

    routeEditorPromise = loadPlotly()
        .then(() => loadScriptOnce(LAZY_SCRIPTS.editor, 30000))
        .then(() => {
            title.textContent = title.dataset.text;
        })
        .catch(error => {
            console.error(error);
            routeEditorPromise = null;
            title.textContent =
                "ویرایشگر بارگذاری نشد؛ اتصال را بررسی کنید و این بخش را دوباره باز کنید.";
        });

    return routeEditorPromise;

}


async function initializeApplication() {

    await ensureLibraries();

    if (!window.L) {
        showAppToast("کتابخانهٔ نقشه بارگذاری نشد؛ بخش نقشه تا برقراری اتصال اینترنت کار نمی‌کند.", "error", 10000);
    }

    loadHeroImage();

    initializeTheme();

    initializeMobileMenu();

    initializeUIEvents();

    // the default-route checkboxes must exist before they get listeners
    await loadSampleRouteList();

    initializeRouteSelection();

    /*
     * First screen: users with saved routes go straight to the
     * analysis, everyone else sees the home page.
     */

    // a direct link (#/map ...) or a refresh keeps the requested section
    const hashSection = getSectionFromHash();

    hashRoutePinned = hashSection !== null;

    const hasSavedRoutes =
        typeof readRouteOrderLocal === "function" &&
        readRouteOrderLocal().length > 0;

    setActiveSection(hashSection || (hasSavedRoutes ? "analysis" : "home"));

    // empty state first (hides the charts until a route exists)
    redrawAllCharts();

    await restoreSavedRoutes();

    if (!hashSection) {
        if (selectedFiles.length === 0) {
            setActiveSection("home");
        } else if (activeSection === "home") {
            setActiveSection("analysis");
        }
    }

    hashRoutePinned = false;

}


document.addEventListener(
    "DOMContentLoaded",
    initializeApplication
);
