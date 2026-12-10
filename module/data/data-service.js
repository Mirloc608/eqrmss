/**
 * Shared eqrmss-data service fetches.
 *
 * The bestiary endpoint was fetched independently by the race
 * loader and the library generator on every boot - two cold
 * server generations of the same payload. This module caches
 * the in-flight/resolved promise per base URL so one fetch
 * serves every consumer. Failures are not cached: a rejected
 * promise is evicted so a later caller can retry.
 */

let _bestiaryCache = null; // { base, promise }

export function fetchBestiary(base) {
    const normalized = String(base || "").replace(/\/+$/, "");
    if (_bestiaryCache?.base === normalized) return _bestiaryCache.promise;
    const promise = (async () => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        try {
            const r = await fetch(`${normalized}/api/v1/bestiary`, { signal: ctrl.signal });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            const data = await r.json();
            if (!data || typeof data !== "object" || Array.isArray(data)) {
                throw new Error("unexpected bestiary shape");
            }
            return data;
        } finally {
            clearTimeout(timer);
        }
    })();
    _bestiaryCache = { base: normalized, promise };
    promise.catch(() => {
        if (_bestiaryCache?.promise === promise) _bestiaryCache = null;
    });
    return promise;
}

/** Drop the cached bestiary (e.g. after service data edits). */
export function invalidateBestiary() {
    _bestiaryCache = null;
}
