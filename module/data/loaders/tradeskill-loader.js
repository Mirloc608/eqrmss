/**
 * ============================================================
 * EQRMSS Tradeskill Recipe Loader
 * ============================================================
 * Loads tradeskill recipes from module/data/tradeskills/recipes/
 * Each .json file (except README.md) contains an array of recipes.
 *
 * Populates: game.eqrmss.tradeskills = { recipes, bySkill, byId }
 *
 * Stage 7b (2026-12-10): the initial load is deferred past Foundry
 * ready - no boot consumer needs the catalog (sole reader is the
 * combine dialog, post-boot). game.eqrmss.recipesReady resolves with
 * the catalog when the deferred load completes, and
 * eqrmss:recipesChanged fires then.
 *
 * Foundry VTT V13/V14 Compatible
 * ============================================================
 */

const RECIPE_BASE_PATH = "systems/eqrmss/module/data/tradeskills/recipes";

const RECIPE_FILES = [
    "smithing.json",
    "tailoring.json",
    "fletching.json",
    "jewelcraft.json",
    "tinkering.json",
    "alchemy.json",
    "poison.json",
    "research.json"
];

async function fetchJson(path) {
    const r = await fetch(path);
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${path}`);
    return r.json();
}

function isValidRecipe(r) {
    if (!r || typeof r !== "object") return false;
    if (typeof r.id !== "string" || !r.id) return false;
    if (typeof r.name !== "string" || !r.name) return false;
    if (typeof r.skill !== "string" || !r.skill) return false;
    if (typeof r.difficulty !== "number") return false;
    if (!Array.isArray(r.components)) return false;
    if (!r.product || typeof r.product !== "object") return false;
    return true;
}

// --- Deferred initial load / readiness (Stage 7b) ---
// Loads are serialized through _loadQueue so a reload can never
// interleave with the deferred initial load.
let _loadQueue = Promise.resolve();
let _readyPromise = null;
let _readyResolve = null;
let _initialStarted = false;

function ensureReadyPromise() {
    if (!_readyPromise) {
        _readyPromise = new Promise(resolve => { _readyResolve = resolve; });
        globalThis.game = globalThis.game || {};
        game.eqrmss = game.eqrmss || {};
        game.eqrmss.recipesReady = _readyPromise;
    }
    return _readyPromise;
}

function resolveReady(catalog) {
    ensureReadyPromise();
    if (_readyResolve) { _readyResolve(catalog); _readyResolve = null; }
}

export const EQRMSSRecipeLoader = {
    recipes: [],
    byId: {},
    bySkill: {},

    /** Serialized load: concurrent callers queue instead of racing. */
    load() {
        const run = _loadQueue.then(() => this._loadOnce());
        _loadQueue = run.catch(() => {});
        return run;
    },

    /** Publish game.eqrmss.recipesReady without starting the load. */
    ensureReady() { return ensureReadyPromise(); },

    /**
     * Deferred initial load (Stage 7b): schedule on idle (500ms timeout
     * so it always starts promptly), resolve recipesReady and fire
     * eqrmss:recipesChanged on completion. Idempotent; never rejects.
     */
    loadDeferred() {
        const ready = ensureReadyPromise();
        if (_initialStarted) return ready;
        _initialStarted = true;
        const start = () => {
            this.load()
                .then(() => {
                    const catalog = this._catalog();
                    Hooks.callAll("eqrmss:recipesChanged", catalog);
                    resolveReady(catalog);
                })
                .catch(err => {
                    console.error("EQRMSS | Recipe deferred load failed", err);
                    resolveReady(this._catalog());
                });
        };
        if (typeof requestIdleCallback === "function") requestIdleCallback(start, { timeout: 500 });
        else setTimeout(start, 0);
        return ready;
    },

    /** Re-run load. If this beats the deferred initial load, it
     *  satisfies recipesReady and the deferred start becomes a no-op. */
    async reload() {
        ensureReadyPromise();
        await this.load();
        const catalog = this._catalog();
        Hooks.callAll("eqrmss:recipesChanged", catalog);
        if (!_initialStarted) _initialStarted = true;
        resolveReady(catalog);
        return catalog;
    },

    _catalog() {
        globalThis.game = globalThis.game || {};
        game.eqrmss = game.eqrmss || {};
        game.eqrmss.tradeskills = {
            recipes: this.recipes,
            byId: this.byId,
            bySkill: this.bySkill
        };
        return game.eqrmss.tradeskills;
    },

    async _loadOnce() {
        this.recipes = [];
        this.byId = {};
        this.bySkill = {};

        let loaded = 0;
        let invalid = 0;

        const ingest = (list, label) => {
            for (const r of list) {
                if (!isValidRecipe(r)) {
                    invalid++;
                    console.warn(`EQRMSS | Invalid recipe in ${label}:`, r?.id);
                    continue;
                }
                this.recipes.push(r);
                this.byId[r.id] = r;
                (this.bySkill[r.skill] ??= []).push(r);
                loaded++;
            }
        };

        // Optional data service: when the "dataServiceUrl" world setting
        // is configured, the service is the recipe source of truth and
        // the bundled files below are only a fallback.
        let serviceUrl = "";
        try { serviceUrl = game?.settings?.get("eqrmss", "dataServiceUrl") || ""; } catch { serviceUrl = ""; }
        if (serviceUrl) {
            try {
                const base = String(serviceUrl).replace(/\/+$/, "");
                const ctrl = new AbortController();
                const timer = setTimeout(() => ctrl.abort(), 15000);
                const r = await fetch(`${base}/api/v1/recipes`, { signal: ctrl.signal });
                clearTimeout(timer);
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                const data = await r.json();
                if (!Array.isArray(data)) throw new Error("unexpected recipes shape");
                ingest(data, "service");
                console.log(`EQRMSS | Recipes loaded: ${loaded} (invalid: ${invalid}) source=service`);
                this._catalog();
                return { loaded, invalid };
            } catch (err) {
                console.warn(`EQRMSS | data service unavailable (${err.message}); falling back to bundled recipe files`);
                this.recipes = [];
                this.byId = {};
                this.bySkill = {};
                loaded = 0;
                invalid = 0;
            }
        }

        for (const file of RECIPE_FILES) {
            try {
                const data = await fetchJson(`${RECIPE_BASE_PATH}/${file}`);
                ingest(Array.isArray(data) ? data : [], file);
            } catch (e) {
                console.warn(`EQRMSS | Recipe file failed: ${file}`, e.message);
            }
        }

        console.log(`EQRMSS | Recipes loaded: ${loaded} (invalid: ${invalid})`);
        this._catalog();
        return { loaded, invalid };
    }
};
