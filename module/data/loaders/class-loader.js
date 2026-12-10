/**
 * EQRMSS Class Loader v3.0 - ZERO 403s - Production Clean
 * FIX: Never fetch() signature.json directly - that causes browser to log 403 network error
 * Signatures are optional and loaded only if explicitly enabled via setting
 */
const CLASSES = {};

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
const SIGNATURES = {};
let INDEX = null;

async function fetchJsonSafe(path) {
    try {
        const r = await fetch(path);
        if (!r.ok) return null;
        const t = await r.text();
        if (!t || t.trim() === '' || t.trim() === '[object Object]' || t.trim() === '{}') return null;
        try { return JSON.parse(t); } catch { return null; }
    } catch { return null; }
}

async function loadClasses() {
    console.log("EQRMSS | Class Loader v3.0 | Starting - Zero 403 mode");
    const basePath = "systems/eqrmss/module/data/classes";
    try {
        const FilePickerImpl = foundry?.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
        if (!FilePickerImpl) return CLASSES;
        let baseBrowse;
        try { baseBrowse = await FilePickerImpl.browse("data", basePath); }
        catch { return CLASSES; }
        
        // Stage 4: index fetch and per-class browse+fetch run in parallel
        // (cap 8); results stored in original dir order. Only load main
        // class file - NEVER fetch signature.json here (causes 403).
        const indexFile = baseBrowse.files.find(f => f.endsWith('/index.json'));
        const classDirs = baseBrowse.dirs.filter(dir => {
            const classId = dir.split('/').pop().toLowerCase();
            return !classId.startsWith('.') && !classId.startsWith('_')
                && !['backup','old','_old','templates'].includes(classId);
        });
        const [idx, classResults] = await Promise.all([
            indexFile ? fetchJsonSafe(indexFile) : Promise.resolve(null),
            mapLimit(classDirs, 8, async (dir) => {
                const classId = dir.split('/').pop().toLowerCase();
                try {
                    const classBrowse = await FilePickerImpl.browse("data", dir);
                    const mainFile = classBrowse.files.find(f => {
                        const b = f.split('/').pop().toLowerCase();
                        return b === `${classId}.json` || b === 'class.json' || b === `${classId}_class.json`;
                    }) || classBrowse.files.find(f => {
                        const lower = f.toLowerCase();
                        return lower.endsWith('.json') && !lower.includes('signature') && !lower.includes('manifest') && !lower.includes('index');
                    });
                    if (!mainFile) return null;
                    const json = await fetchJsonSafe(mainFile);
                    if (json && (json.id || json.name || json.label || json.className || Object.keys(json).length > 2)) {
                        return { classId, json };
                    }
                } catch (err) { return null; }
                return null;
            })
        ]);
        if (idx) INDEX = idx;
        for (const r of classResults) if (r) CLASSES[r.classId] = r.json;

        // Flat files in base folder: parallel fetch, browse-order store.
        const flatTasks = [];
        for (const file of baseBrowse.files) {
            if (!file.endsWith('.json')) continue;
            const baseName = file.split('/').pop().replace('.json','').toLowerCase();
            if (['index','manifest'].includes(baseName) || CLASSES[baseName] || baseName.includes('signature')) continue;
            flatTasks.push({ baseName, file });
        }
        const flatFetched = await mapLimit(flatTasks, 8, t => fetchJsonSafe(t.file));
        for (let i = 0; i < flatTasks.length; i++) {
            if (flatFetched[i]) CLASSES[flatTasks[i].baseName] = flatFetched[i];
        }
        
        console.log(`EQRMSS | Classes loaded: ${Object.keys(CLASSES).length} [${Object.keys(CLASSES).sort().join(', ')}]`);
        
        game.eqrmss = game.eqrmss || {};
        game.eqrmss.classes = CLASSES;
        game.eqrmss.classSignatures = SIGNATURES;
        
        // Lazy load signatures only if setting enabled and files have correct perms
        try {
            const loadSigs = game.settings?.get?.('eqrmss','loadSignatures') ?? false;
            if (loadSigs) {
                console.log("EQRMSS | Class Loader | Lazy loading signatures (setting enabled)");
                // This will still 403 if perms bad, but only if user opted in
                const sigDirs = baseBrowse.dirs.filter(dir => CLASSES[dir.split('/').pop().toLowerCase()]);
                const sigResults = await mapLimit(sigDirs, 8, async (dir) => {
                    const classId = dir.split('/').pop().toLowerCase();
                    try {
                        const cb = await FilePickerImpl.browse("data", dir);
                        const sigFile = cb.files.find(f => f.toLowerCase().endsWith('signature.json'));
                        if (sigFile) {
                            const sig = await fetchJsonSafe(sigFile);
                            if (sig) return { classId, sig };
                        }
                    } catch {}
                    return null;
                });
                for (const r of sigResults) if (r) SIGNATURES[r.classId] = r.sig;
                if (Object.keys(SIGNATURES).length > 0) console.log(`EQRMSS | Signatures loaded: ${Object.keys(SIGNATURES).length}`);
            }
        } catch {}
        
        return CLASSES;
    } catch (err) {
        console.error("EQRMSS | Class Loader Fatal", err);
        return CLASSES;
    }
}

async function loadSignaturesManually() {
    console.log("EQRMSS | Manually loading signatures - may 403 if perms not fixed");
    const basePath = "systems/eqrmss/module/data/classes";
    try {
        const FilePickerImpl = foundry?.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
        const baseBrowse = await FilePickerImpl.browse("data", basePath);
        for (const dir of baseBrowse.dirs) {
            const classId = dir.split('/').pop().toLowerCase();
            try {
                const cb = await FilePickerImpl.browse("data", dir);
                const sigFile = cb.files.find(f => f.toLowerCase().endsWith('signature.json'));
                if (sigFile) {
                    const sig = await fetchJsonSafe(sigFile);
                    if (sig) SIGNATURES[classId] = sig;
                }
            } catch {}
        }
        console.log(`EQRMSS | Signatures: ${Object.keys(SIGNATURES).length}`);
        return SIGNATURES;
    } catch { return SIGNATURES; }
}

export const EQRMSSClassLoader = {
    get classes() { return CLASSES; },
    get signatures() { return SIGNATURES; },
    get index() { return INDEX; },
    load: loadClasses,
    loadClasses: loadClasses,
    loadSignatures: loadSignaturesManually,
    getClass(id) { return CLASSES[id?.toLowerCase()] || null; },
    getSignature(id) { return SIGNATURES[id?.toLowerCase()] || null; }
};

export async function load() { return await loadClasses(); }
export const ClassLoader = EQRMSSClassLoader;
export const EQRMSS_CLASS_LOADER = EQRMSSClassLoader;
export default EQRMSSClassLoader;
