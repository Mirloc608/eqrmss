/**
 * EQRMSS Ability Loader v3.0 - NO this binding bug fix
 */
const ABILITIES = {};

/* Parallel fetch helper (Stage 4 boot streamlining, 2026-12-10):
   concurrency-limited map preserving input order in results, so callers
   can fetch in parallel but store/process in the original order. */
async function mapLimit(items, limit, fn) {
    const results = new Array(items.length);
    let idx = 0;
    async function worker() {
        while (idx < items.length) {
            const i = idx++;
            try { results[i] = await fn(items[i], i); }
            catch { results[i] = null; }
        }
    }
    await Promise.all(Array(Math.min(limit, items.length)).fill().map(() => worker()));
    return results;
}

async function fetchAndParse(path) {
    try {
        const resp = await fetch(path);
        if (!resp.ok) return null;
        const text = await resp.text();
        if (!text || text.trim() === '' || text.trim() === '[object Object]') return null;
        return JSON.parse(text);
    } catch { return null; }
}

function storeAbilities(classId, data, file) {
    if (Array.isArray(data)) {
        ABILITIES[classId] = ABILITIES[classId] || [];
        ABILITIES[classId].push(...data);
        return data.length;
    } else if (data.abilities && Array.isArray(data.abilities)) {
        ABILITIES[classId] = ABILITIES[classId] || [];
        ABILITIES[classId].push(...data.abilities);
        return data.abilities.length;
    } else if (data.abilities && typeof data.abilities === 'object') {
        ABILITIES[classId] = ABILITIES[classId] || [];
        ABILITIES[classId].push(data.abilities);
        return 1;
    } else if (data.id || data.name) {
        ABILITIES[classId] = ABILITIES[classId] || [];
        ABILITIES[classId].push(data);
        return 1;
    } else if (typeof data === 'object') {
        const keys = Object.keys(data);
        if (keys.length > 0) {
            ABILITIES[classId] = ABILITIES[classId] || [];
            if (keys.length > 3 && !data.id) {
                for (const k of keys) { if (typeof data[k] === 'object') ABILITIES[classId].push(data[k]); }
                return keys.length;
            } else {
                ABILITIES[classId].push(data);
                return 1;
            }
        }
    }
    return 0;
}

async function loadAbilities() {
    console.log("EQRMSS | Ability Loader v3.0 | Starting");
    const basePath = "systems/eqrmss/module/data/abilities";
    try {
        const FilePickerImpl = foundry?.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
        if (!FilePickerImpl) return ABILITIES;
        let baseBrowse;
        try { baseBrowse = await FilePickerImpl.browse("data", basePath); }
        catch { console.log("EQRMSS | Ability Loader | No abilities folder - skipping"); console.log("EQRMSS | Loaded 0 abilities"); return ABILITIES; }
        
        let total = 0;
        // Stage 4: browse class dirs in parallel (cap 8), fetch ability
        // files in parallel (cap 12), but store in the exact original
        // order: per dir, its files then its subdirs' files, dirs in
        // browse order. Failed browse/fetch = skipped, as before.
        const classDirs = baseBrowse.dirs.filter(d => !d.split('/').pop().startsWith('.'));
        const dirFiles = await mapLimit(classDirs, 8, async (dir) => {
            const classId = dir.split('/').pop();
            const files = [];
            try {
                const subBrowse = await FilePickerImpl.browse("data", dir);
                for (const file of subBrowse.files) if (file.endsWith('.json')) files.push(file);
                const subResults = await mapLimit(subBrowse.dirs, 8, async (subDir) => {
                    try {
                        const subSubBrowse = await FilePickerImpl.browse("data", subDir);
                        return subSubBrowse.files.filter(f => f.endsWith('.json'));
                    } catch { return []; }
                });
                for (const subFiles of subResults) if (subFiles) files.push(...subFiles);
            } catch { return { classId, files: [] }; }
            return { classId, files };
        });
        const fetchTasks = [];
        for (const entry of dirFiles) {
            if (!entry) continue;
            for (const file of entry.files) fetchTasks.push({ classId: entry.classId, file });
        }
        const fetched = await mapLimit(fetchTasks, 12, t => fetchAndParse(t.file));
        for (let i = 0; i < fetchTasks.length; i++) {
            if (!fetched[i]) continue;
            total += storeAbilities(fetchTasks[i].classId, fetched[i], fetchTasks[i].file);
        }
        // Flat files after dirs (skip classes already loaded), fetched in
        // parallel, stored in browse order.
        const flatTasks = [];
        for (const file of baseBrowse.files) {
            if (!file.endsWith('.json')) continue;
            const classId = file.split('/').pop().replace('.json','');
            if (ABILITIES[classId]) continue;
            flatTasks.push({ classId, file });
        }
        const flatFetched = await mapLimit(flatTasks, 12, t => fetchAndParse(t.file));
        for (let i = 0; i < flatTasks.length; i++) {
            if (!flatFetched[i]) continue;
            total += storeAbilities(flatTasks[i].classId, flatFetched[i], flatTasks[i].file);
        }
        console.log(`EQRMSS | Ability Loader | Loaded ${total} abilities across ${Object.keys(ABILITIES).length} classes`, Object.keys(ABILITIES));
        game.eqrmss = game.eqrmss || {};
        game.eqrmss.abilities = ABILITIES;
        return ABILITIES;
    } catch (err) {
        console.log("EQRMSS | Ability Loader error:", err.message);
        return ABILITIES;
    }
}

export const EQRMSSAbilityLoader = {
    get abilities() { return ABILITIES; },
    load: loadAbilities,
    loadAbilities: loadAbilities
};

export async function load() { return await loadAbilities(); }
export async function loadAbilitiesFn() { return await loadAbilities(); }
export const AbilityLoader = EQRMSSAbilityLoader;
export const EQRMSS_ABILITY_LOADER = EQRMSSAbilityLoader;
export default EQRMSSAbilityLoader;
