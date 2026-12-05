// ============================================================
// EQRMSS — Generated Library: Foundry runner
// ============================================================
// Writes the journals built by library-content.js into the
// world, in an "EQ-RMSS Library" folder. Generated journals
// are keyed by flags.eqrmss.library.key and carry a dataHash
// of the content rendered from the loaded data; a rebuild
// updates pages in place (stale pages removed, new pages
// added) and is skipped entirely when the hash is unchanged.
//
// Data sources mirror the loaders: spells from
// game.eqrmss.spellsByLevel (EQRMSSSpellLoader), creatures
// from the eqrmss-data service bestiary with the bundled
// module/data/creatures files as fallback (EQRMSSRaceLoader's
// own priority).
// ============================================================

import {
    LIBRARY_FOLDER_NAME,
    buildLibrary
} from "./library-content.js";

let _rebuilding = false;

/** The library folder document, or null. */
export function findLibraryFolder() {
    return game.folders?.find(f =>
        f.type === "JournalEntry" &&
        (f.getFlag?.("eqrmss", "libraryFolder") === true || f.name === LIBRARY_FOLDER_NAME)) ?? null;
}

/** A generated journal by its library key, or null. */
export function findLibraryJournal(key) {
    return game.journal?.find(j => j.getFlag?.("eqrmss", "library")?.key === key) ?? null;
}

/** Status for the GM Screen: which generated journals exist. */
export function libraryStatus() {
    const spellbooks = [];
    let bestiary = false;
    for (const j of game.journal ?? []) {
        const key = j.getFlag?.("eqrmss", "library")?.key;
        if (!key) continue;
        if (key === "bestiary") bestiary = true;
        else if (key.startsWith("spellbook-")) spellbooks.push(key);
    }
    return { spellbooks: spellbooks.length, bestiary };
}

async function collectCreatures() {
    // Primary: the data service, exactly as the race loader
    // prefers it. GET /api/v1/bestiary returns slug -> doc
    // (docs may arrive wrapped in a service envelope).
    try {
        const svcBase = game?.settings?.get("eqrmss", "dataServiceUrl") || "";
        if (svcBase) {
            const base = String(svcBase).replace(/\/+$/, "");
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 8000);
            const r = await fetch(`${base}/api/v1/bestiary`, { signal: ctrl.signal });
            clearTimeout(timer);
            if (r.ok) {
                const data = await r.json();
                if (data && typeof data === "object" && !Array.isArray(data)) {
                    const entries = Object.entries(data)
                        .map(([slug, doc]) => ({ slug, doc: doc?.payload ?? doc }))
                        .filter(e => e.doc && typeof e.doc === "object" && e.doc.name);
                    if (entries.length) return entries;
                }
            }
        }
    } catch (err) {
        console.warn(`EQRMSS | Library | bestiary service unavailable (${err.message}); using bundled creature files`);
    }
    // Fallback: bundled creature files, browsed the way the
    // race loader browses them.
    const entries = [];
    try {
        const FilePickerImpl = foundry?.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
        if (!FilePickerImpl) return entries;
        const skip = new Set(["types", "attack-packages", "special-attacks"]);
        const browse = await FilePickerImpl.browse("data", "systems/eqrmss/module/data/creatures");
        const files = [...(browse.files ?? [])];
        for (const dir of browse.dirs ?? []) {
            try {
                const sub = await FilePickerImpl.browse("data", dir);
                files.push(...(sub.files ?? []));
            } catch { /* unreadable subfolder: skip */ }
        }
        for (const file of files) {
            if (!file.endsWith(".json")) continue;
            const slug = file.split("/").pop().replace(".json", "").toLowerCase();
            if (skip.has(slug)) continue;
            try {
                const resp = await fetch(file);
                if (!resp.ok) continue;
                const doc = await resp.json();
                if (doc && typeof doc === "object" && doc.name) entries.push({ slug, doc });
            } catch { /* unparseable file: skip, as the loaders do */ }
        }
    } catch (err) {
        console.warn("EQRMSS | Library | bundled creature browse failed", err);
    }
    return entries;
}

async function ensureLibraryFolder() {
    const existing = findLibraryFolder();
    if (existing) return existing;
    return Folder.create({
        name: LIBRARY_FOLDER_NAME,
        type: "JournalEntry",
        flags: { eqrmss: { libraryFolder: true } }
    });
}

function desiredPageData(page, sort) {
    const data = {
        name: page.name,
        type: page.type,
        sort,
        flags: { eqrmss: { libraryPage: page.pageKey } }
    };
    if (page.type === "image") {
        data.src = page.src;
        data.image = { caption: page.caption ?? "" };
    } else {
        data.text = { content: page.content ?? "", format: 1 };
    }
    return data;
}

function pageMatches(existing, page) {
    if (existing.name !== page.name || existing.type !== page.type) return false;
    if (page.type === "image") {
        return existing.src === page.src && (existing.image?.caption ?? "") === (page.caption ?? "");
    }
    return (existing.text?.content ?? "") === (page.content ?? "");
}

/** Substitute {{page:<pageKey>}} tokens with real page UUIDs. */
async function resolvePageLinks(journal) {
    const uuidByKey = new Map();
    for (const p of journal.pages ?? []) {
        const key = p.getFlag?.("eqrmss", "libraryPage");
        if (key) uuidByKey.set(key, `JournalEntry.${journal.id}.JournalEntryPage.${p.id}`);
    }
    if (!uuidByKey.size) return;
    for (const p of journal.pages ?? []) {
        if (p.type !== "text") continue;
        const content = p.text?.content ?? "";
        if (!content.includes("{{page:")) continue;
        const resolved = content.replace(/\{\{page:([^}]+)\}\}/g, (m, key) =>
            uuidByKey.get(key) ?? m);
        if (resolved !== content) {
            await p.update({ "text.content": resolved });
        }
    }
}

async function upsertJournal(spec, folder, force = false) {
    const existing = findLibraryJournal(spec.key);
    if (!force && existing && existing.getFlag("eqrmss", "library")?.dataHash === spec.dataHash) {
        return { key: spec.key, skipped: true };
    }
    const desired = spec.pages.map((p, i) => ({ page: p, data: desiredPageData(p, (i + 1) * 1000) }));
    let journal = existing;
    if (!journal) {
        journal = await JournalEntry.create({
            name: spec.name,
            folder: folder?.id ?? null,
            ownership: { default: spec.ownershipDefault },
            flags: { eqrmss: { library: { key: spec.key, dataHash: spec.dataHash } } },
            pages: desired.map(d => d.data)
        });
    } else {
        const byKey = new Map();
        for (const p of journal.pages ?? []) {
            const key = p.getFlag?.("eqrmss", "libraryPage");
            if (key) byKey.set(key, p);
        }
        const wanted = new Set(desired.map(d => d.page.pageKey));
        const staleIds = [...byKey.entries()]
            .filter(([key]) => !wanted.has(key))
            .map(([, p]) => p.id);
        if (staleIds.length) await journal.deleteEmbeddedDocuments("JournalEntryPage", staleIds);
        const creates = [];
        for (const { page, data } of desired) {
            const current = byKey.get(page.pageKey);
            if (!current) { creates.push(data); continue; }
            const updates = {};
            if (!pageMatches(current, page)) {
                if (page.type === "image") {
                    updates.src = page.src;
                    updates["image.caption"] = page.caption ?? "";
                } else {
                    updates["text.content"] = page.content ?? "";
                }
            }
            if (current.name !== page.name) updates.name = page.name;
            if (current.sort !== data.sort) updates.sort = data.sort;
            if (Object.keys(updates).length) await current.update(updates);
        }
        if (creates.length) await journal.createEmbeddedDocuments("JournalEntryPage", creates);
        if (journal.name !== spec.name) await journal.update({ name: spec.name });
        await journal.setFlag("eqrmss", "library", { key: spec.key, dataHash: spec.dataHash });
    }
    await resolvePageLinks(journal);
    return { key: spec.key, skipped: false, pages: spec.pages.length };
}

/**
 * Rebuild the generated library from the currently loaded
 * data. Journals whose dataHash is unchanged are skipped.
 * GM only. Returns a summary, or null if a rebuild is already
 * running or there is no data to render yet.
 */
export async function rebuildLibrary({ force = false } = {}) {
    if (!game?.user?.isGM) throw new Error("GM only");
    if (_rebuilding) return null;
    const spellsByLevel = game.eqrmss?.spellsByLevel ?? {};
    const spellCount = Object.values(spellsByLevel)
        .reduce((n, bands) => n + Object.values(bands ?? {})
            .reduce((m, arr) => m + (Array.isArray(arr) ? arr.length : 0), 0), 0);
    const creatures = await collectCreatures();
    if (!spellCount && !creatures.length) {
        console.warn("EQRMSS | Library | no spell or creature data loaded yet; skipping rebuild");
        return null;
    }
    _rebuilding = true;
    try {
        let specs = buildLibrary(spellsByLevel, creatures);
        if (!spellCount) {
            // Never stamp empty spellbooks over existing ones: with
            // no spells loaded, the spellbook specs are index-only
            // shells whose hashes would replace the real books'
            // (2026-12-04: a ready-path rebuild that fired before
            // the spell loader finished emptied every spellbook).
            // The bestiary still rebuilds — it fetches its own
            // data; the spellbooks wait for a loaded spell table.
            specs = specs.filter(spec => !spec.key.startsWith("spellbook-"));
            console.warn("EQRMSS | Library | no spells loaded; spellbooks left untouched this rebuild");
        }
        const folder = await ensureLibraryFolder();
        const results = [];
        for (const spec of specs) {
            results.push(await upsertJournal(spec, folder, force));
        }
        const rebuilt = results.filter(r => !r.skipped).length;
        console.log(`EQRMSS | Library | rebuild complete: ${rebuilt} journal(s) updated, ${results.length - rebuilt} unchanged (${spellCount} spells, ${creatures.length} creatures)`);
        return {
            journals: results.length,
            rebuilt,
            spells: spellCount,
            creatures: creatures.length,
            results
        };
    } finally {
        _rebuilding = false;
    }
}

/**
 * Quiet ready-path: wait for the spell loader to populate
 * game.eqrmss.spellsByLevel, then rebuild only what is stale.
 * Spells are the gate: they are the one input the rebuild reads
 * from the loaders (creatures are fetched fresh by the rebuild
 * itself), and the spell loader finishes last. The old gate
 * also accepted races, which land early — a rebuild that fired
 * on races alone read an empty spell table and stamped empty
 * spellbooks over the real ones (2026-12-04).
 */
async function ensureLibraryWhenReady() {
    const deadline = Date.now() + 120000;
    let hasSpells = false;
    while (Date.now() < deadline) {
        const spells = game.eqrmss?.spellsByLevel;
        hasSpells = !!(spells && Object.values(spells)
            .some(bands => bands && Object.values(bands).some(a => Array.isArray(a) && a.length)));
        if (hasSpells) break;
        await new Promise(r => setTimeout(r, 500));
    }
    if (!hasSpells) {
        // The spell table never populated (loader still running
        // past the deadline, or failed). Do not rebuild: the
        // spellbooks would be built from an empty table. The GM
        // Screen's Rebuild Library button remains available.
        console.warn("EQRMSS | Library | spells never loaded; skipping the automatic rebuild");
        return;
    }
    try {
        await rebuildLibrary();
    } catch (err) {
        console.error("EQRMSS | Library | ready rebuild failed", err);
    }
}

/** Register the ready trigger. Called from registerEQRMSSHooks. */
export function registerLibraryHooks() {
    Hooks.once("ready", () => {
        if (!game?.user?.isGM) return;
        ensureLibraryWhenReady();
    });
}
