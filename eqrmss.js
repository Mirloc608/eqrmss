// ============================================================
// EQRMSS System Bootstrap v4.15
// Restored init/ready pipeline (v4.12) + v4.14 data loader (NO TLA)
// Fixes: sheets never registered, hooks never registered,
//        initializeDataLoaders never called  <- "Troublshooting" regression
// ============================================================

// ---------- Part 1: bootstrap imports (shims, fixes, facade, engines) ----------
// ============================================================
// EQRMSS System Bootstrap v4.12 - FIXED 404 - uses master-fix-v46.js
// ============================================================


import {
    registerEQRMSSSettings,
    registerEQRMSSDocuments,
    registerEQRMSSDataLoaders,
    loadEQRMSSTemplates,
    registerEQRMSSHooks
} from "./module/initialization/index.js";

import "./module/config.js";
import { getSkillCheckEngine } from "./module/utils/skills/index.js";
import { registerEQRMSSSheets } from "./module/initialization/register-sheets.js";
import { registerEQRMSSCalendar } from "./module/calendar/eqrmss-calendar.js";
import { registerRest } from "./module/rest/rest.js";

import * as WizardModule from "./module/apps/eqrmss-character-creation-wizard.js";
import { EQRMSSCharacterCreationWizardFinalizer } from "./module/apps/eqrmss-character-creation-wizard-finalizer.js";
import { EQRMSSCharacterCreationData } from "./module/apps/eqrmss-character-creation-wizard-data.js";
import { EQRMSSNPCWizard } from "./module/apps/eqrmss-npc-wizard.js";
import { EQRMSSNPCFinalizer } from "./module/apps/eqrmss-npc-finalizer.js";
console.log("EQRMSS v4.12 | Wizard module imported:", Object.keys(WizardModule));

// NPC quick-build wizard (Stage 1): generic NPCs only. Detailed NPCs
// are built by the GM as full characters.
globalThis.EQRMSSNPCWizard = EQRMSSNPCWizard;
globalThis.EQRMSSNPCFinalizer = EQRMSSNPCFinalizer;
globalThis.EQRMSS = globalThis.EQRMSS || {};
globalThis.EQRMSS.NPCWizard = EQRMSSNPCWizard;
globalThis.EQRMSS.NPCFinalizer = EQRMSSNPCFinalizer;
Hooks.once("init", () => {
  game.eqrmss = game.eqrmss || {};
  game.eqrmss.NPCWizard = EQRMSSNPCWizard;
  game.eqrmss.NPCFinalizer = EQRMSSNPCFinalizer;
});

(function exportWizardGlobal() {
    let wizardClass = null;
    for (const key of Object.keys(WizardModule)) {
        const val = WizardModule[key];
        if (typeof val === 'function' && key.toLowerCase().includes('wizard')) wizardClass = val;
    }
    if (!wizardClass && WizardModule.default && typeof WizardModule.default === 'function') wizardClass = WizardModule.default;
    if (wizardClass) {
        globalThis.EQRMSSCharacterCreationWizard = wizardClass;
        globalThis.CharacterCreationWizard = wizardClass;
        globalThis.EQRMSS = globalThis.EQRMSS || {};
        globalThis.EQRMSS.CharacterCreationWizard = wizardClass;
        console.log(`EQRMSS v4.12 | Wizard exported: ${wizardClass.name}`);
        Hooks.once("init", () => { game.eqrmss = game.eqrmss || {}; game.eqrmss.CharacterCreationWizard = wizardClass; });
    }
})();

// Test hooks for the in-Foundry wizard test harness: expose the finalizer
// and the wizard data service so a GM macro can drive character creation
// end-to-end without the DOM. No runtime behavior change.
(function exportWizardTestHooks() {
    globalThis.EQRMSSCharacterCreationWizardFinalizer = EQRMSSCharacterCreationWizardFinalizer;
    globalThis.EQRMSSCharacterCreationData = EQRMSSCharacterCreationData;
    Hooks.once("init", () => {
        game.eqrmss = game.eqrmss || {};
        game.eqrmss.CharacterCreationWizardFinalizer = EQRMSSCharacterCreationWizardFinalizer;
        game.eqrmss.WizardDataService = EQRMSSCharacterCreationData;
    });
    console.log("EQRMSS v4.12 | Wizard test hooks exported (finalizer + data service)");
})();

import "./module/data/stats/rmss-stat-rolling.js";
import "./module/data/stats/rmss-point-buy.js";
import "./module/data/stats/rmss-derived-values.js";
import "./module/data/stats/rmss-skill-categories.js";
import "./module/data/stats/rmss-skill-costs.js";
import "./module/data/stats/rmss-stat-bonus.js";
import "./module/data/stats/rmss-combat-round-engine.js";
import "./module/data/stats/rmss-spell-resolution-engine.js";
import "./module/data/stats/rmss-skill-check-engine.js";
import "./module/data/stats/rmss-weapon-damage-engine.js";
import "./module/data/stats/rmss-progression-engine.js";

import { initializeSkillEngine } from "./module/utils/skills/index.js";


// ---------- Boot timing instrumentation (Stage 1, 2026-12-10) ----------
// performance.now() is ms since navigation start, so absolute marks also
// show how long Foundry/world-payload took BEFORE this script evaluated.
// Loader durations are wall time per loader (they overlap in parallel);
// marks are sequential segment boundaries. Report prints at end of the
// ready pipeline and is re-printable via game.eqrmss.bootReport().
const _bootMarks = [];
const _bootLoaders = [];
function _bootMark(label) {
    _bootMarks.push({ label, t: performance.now() });
}
async function _bootTimed(label, fn) {
    const start = performance.now();
    try { return await fn(); }
    finally { _bootLoaders.push({ label, ms: performance.now() - start }); }
}
function _bootWrapLoader(label, loader) {
    if (!loader || typeof loader.load !== 'function' || loader._bootWrapped) return;
    const orig = loader.load.bind(loader);
    loader.load = (...args) => _bootTimed(label, () => orig(...args));
    loader._bootWrapped = true;
}
function _bootReport() {
    const rows = [];
    for (let i = 1; i < _bootMarks.length; i++) {
        rows.push({ segment: `${_bootMarks[i - 1].label} -> ${_bootMarks[i].label}`,
                    ms: Math.round(_bootMarks[i].t - _bootMarks[i - 1].t) });
    }
    console.log("EQRMSS | Boot timing: sequential segments (ms since navigation in marks)");
    console.table(_bootMarks.map(m => ({ mark: m.label, atMs: Math.round(m.t) })));
    console.table(rows);
    console.log("EQRMSS | Boot timing: loader wall times (parallel loaders overlap; do not sum)");
    console.table([..._bootLoaders].sort((a, b) => b.ms - a.ms)
        .map(l => ({ loader: l.label, ms: Math.round(l.ms) })));
    // Network truth: transferSize 0 = served from cache; encoded << decoded
    // = compression is working; encoded ~= decoded = it is not.
    try {
        const res = performance.getEntriesByType('resource');
        const groups = {};
        for (const r of res) {
            const key = r.name.includes('/systems/eqrmss/') ? 'eqrmss system files'
                : r.name.includes('data.dmathome.com') ? 'eqrmss data service'
                : r.name.includes('/modules/') ? 'modules'
                : 'other (Foundry core/world)';
            const g = groups[key] ??= { requests: 0, transferKB: 0, encodedKB: 0, decodedKB: 0, cached: 0 };
            g.requests++;
            g.transferKB += (r.transferSize || 0) / 1024;
            g.encodedKB += (r.encodedBodySize || 0) / 1024;
            g.decodedKB += (r.decodedBodySize || 0) / 1024;
            if (!r.transferSize && r.decodedBodySize) g.cached++;
        }
        console.log("EQRMSS | Boot timing: network by source (KB)");
        console.table(Object.entries(groups).map(([source, g]) => ({
            source, requests: g.requests, cached: g.cached,
            transferKB: Math.round(g.transferKB),
            encodedKB: Math.round(g.encodedKB),
            decodedKB: Math.round(g.decodedKB)
        })));
        console.log("EQRMSS | Boot timing: slowest 10 requests");
        console.table([...res].sort((a, b) => b.duration - a.duration).slice(0, 10)
            .map(r => ({ ms: Math.round(r.duration),
                         transferKB: Math.round((r.transferSize || 0) / 1024),
                         url: r.name.replace(/^https?:\/\/[^/]+/, '') })));
    } catch (e) { console.warn("EQRMSS | Boot timing: resource summary failed", e); }
}
try { performance.setResourceTimingBufferSize(1000); } catch (e) { /* Stage 1.1: older engines */ }
_bootMark("script-eval");

// ---------- Part 2: v4.14 data loader (unchanged) ----------
console.log("EQRMSS | Initialize Data Loaders v4.14 | Starting - Wizard+Sheet+LazyGeo fix - NO TLA");

let AbilityModule = null, ClassModule = null, SpellModule = null, RaceModule = null, SkillModule = null, SongModule = null, AAModule = null, ItemModule = null, CapstoneModule = null, DisciplineModule = null, TradeskillModule = null;
let AbilityLoader = null, ClassLoader = null, SpellLoader = null, RaceLoader = null, SkillLoader = null, SongLoader = null, AALoader = null, ItemLoader = null, CapstoneLoader = null, TradeskillLoader = null;
let modulesLoaded = false;

async function tryImport(paths) {
    for (const p of paths) {
        try { 
            const m = await import(p); 
            if (m) {
                console.log(`EQRMSS | Loaded module: ${p}`);
                return m; 
            }
        } catch (e) {
            // console.log(`Failed ${p}: ${e.message}`);
        }
    }
    return null;
}

function resolveLoader(mod, ...names) {
    if (!mod) return null;
    for (const n of names) { if (mod[n]) return mod[n]; }
    if (mod.default && typeof mod.default.load === 'function') return mod.default;
    if (mod.default && typeof mod.default === 'object' && (mod.default.classes || mod.default.races || mod.default.spells)) return mod.default;
    for (const k of Object.keys(mod)) {
        const v = mod[k];
        if (v && typeof v.load === 'function') return v;
    }
    return null;
}

async function loadModules() {
    if (modulesLoaded) return;
    console.log("EQRMSS | Data Loaders | Loading loader modules...");
    // Stage 4: loader modules imported in parallel; assignment and loader
    // resolution below stay in the original order. tryImport's per-module
    // fallback path order is unchanged.
    [AbilityModule, ClassModule, SpellModule, RaceModule, SkillModule,
     SongModule, AAModule, ItemModule, CapstoneModule, DisciplineModule,
     TradeskillModule] = await Promise.all([
        tryImport(['./module/data/loaders/ability-loader.js']),
        tryImport(['./module/data/loaders/class-loader.js']),
        tryImport(['./module/data/loaders/spell-loader.js']),
        tryImport(['./module/data/loaders/race-loader.js']),
        tryImport(['./module/data/skills/skill-loader.js', './module/data/loaders/skill-loader.js']),
        tryImport(['./module/data/loaders/song-loader.js']),
        tryImport(['./module/data/loaders/aa-loader.js']),
        tryImport(['./module/data/loaders/item-loader.js']),
        tryImport(['./module/data/loaders/capstone-loader.js']),
        tryImport(['./module/data/loaders/discipline-loader.js']),
        tryImport(['./module/data/loaders/tradeskill-loader.js'])
    ]);
    AbilityLoader = resolveLoader(AbilityModule, 'AbilityLoader','EQRMSSAbilityLoader','EQRMSS_ABILITY_LOADER');
    ClassLoader = resolveLoader(ClassModule, 'ClassLoader','EQRMSSClassLoader','EQRMSS_CLASS_LOADER');
    SpellLoader = resolveLoader(SpellModule, 'SpellLoader','EQRMSSSpellLoader','EQRMSS_SPELL_LOADER');
    RaceLoader = resolveLoader(RaceModule, 'RaceLoader','EQRMSSRaceLoader','EQRMSS_RACE_LOADER','RacesLoader');
    SkillLoader = resolveLoader(SkillModule, 'SkillLoader','EQRMSSSkillLoader','EQRMSS_SKILL_LOADER');
    SongLoader = resolveLoader(SongModule, 'SongLoader','EQRMSSSongLoader','EQRMSS_SONG_LOADER');
    AALoader = resolveLoader(AAModule, 'AALoader','EQRMSSAALoader');
    ItemLoader = resolveLoader(ItemModule, 'ItemLoader','EQRMSSItemLoader');
    CapstoneLoader = resolveLoader(CapstoneModule, 'CapstoneLoader','loadCapstones');
    TradeskillLoader = resolveLoader(TradeskillModule, 'TradeskillLoader','EQRMSSRecipeLoader');
    for (const [label, loader] of [
        ["abilities", AbilityLoader], ["classes", ClassLoader],
        ["spells", SpellLoader], ["races", RaceLoader],
        ["skills", SkillLoader], ["songs", SongLoader],
        ["items", ItemLoader]
    ]) _bootWrapLoader(label, loader);
    modulesLoaded = true;
}

// Fallback manual race loader
async function manualLoadRaces() {
    console.log("EQRMSS | Manual race load fallback");
    const RACES = {};
    try {
        const FilePickerImpl = foundry?.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
        if (!FilePickerImpl) return RACES;
        const tryPaths = ["systems/eqrmss/module/data/races","systems/eqrmss/templates/data/races"];
        for (const basePath of tryPaths) {
            try {
                const browse = await FilePickerImpl.browse("data", basePath);
                for (const f of browse.files.filter(f=>f.endsWith('.json'))) {
                    try {
                        const r = await fetch(f);
                        if (!r.ok) continue;
                        const txt = await r.text();
                        if (!txt || txt.trim()==='' || txt.includes('[object Object]')) continue;
                        const j = JSON.parse(txt);
                        const id = f.split('/').pop().replace('.json','').toLowerCase();
                        if (id==='race-schema' || id==='schema' || id==='index' || id.includes('schema')) continue;
                        if (Array.isArray(j)) { for (const item of j) { const key = (item.id||item.name||id).toLowerCase(); if (key.includes('schema')) continue; RACES[key]=item; } }
                        else if (j.races) { 
                            for (const [k,v] of Object.entries(j.races)) {
                                if (k.toLowerCase().includes('schema')) continue;
                                RACES[k]=v;
                            }
                        }
                        else { RACES[id]=j; }
                    } catch {}
                }
                if (Object.keys(RACES).length>0) break;
            } catch {}
        }
        console.log(`EQRMSS | Manual races: ${Object.keys(RACES).length} [${Object.keys(RACES).join(', ')}]`);
        return RACES;
    } catch { return {}; }
}

// Fallback manual skill loader
async function manualLoadSkills() {
    console.log("EQRMSS | Manual skill load fallback - scanning skills folder");
    const SKILLS = {};
    try {
        const FilePickerImpl = foundry?.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
        if (!FilePickerImpl) return SKILLS;
        const tryPaths = ["systems/eqrmss/module/data/skills","systems/eqrmss/templates/data/skills"];
        for (const basePath of tryPaths) {
            try {
                const browse = await FilePickerImpl.browse("data", basePath);
                for (const f of browse.files.filter(f=>f.endsWith('.json'))) {
                    try {
                        const r = await fetch(f);
                        if (!r.ok) continue;
                        const txt = await r.text();
                        if (!txt || txt.trim()==='') continue;
                        const j = JSON.parse(txt);
                        const id = f.split('/').pop().replace('.json','').toLowerCase();
                        if (['index','manifest'].includes(id)) continue;
                        SKILLS[id]=j;
                    } catch {}
                }
                for (const dir of browse.dirs) {
                    try {
                        const sb = await FilePickerImpl.browse("data", dir);
                        const catId = dir.split('/').pop().toLowerCase();
                        for (const f of sb.files.filter(f=>f.endsWith('.json'))) {
                            try {
                                const r = await fetch(f);
                                if (!r.ok) continue;
                                const j = JSON.parse(await r.text());
                                const id = f.split('/').pop().replace('.json','').toLowerCase();
                                SKILLS[`${catId}.${id}`]=j;
                            } catch {}
                        }
                    } catch {}
                }
                if (Object.keys(SKILLS).length>0) break;
            } catch {}
        }
        console.log(`EQRMSS | Manual skills: ${Object.keys(SKILLS).length}`);
        return SKILLS;
    } catch { return {}; }
}

export async function initializeDataLoaders() {
    console.log("EQRMSS | initializeDataLoaders() v4.14 | Starting");
    _bootMark("data-loaders-start");
    await loadModules();
    _bootMark("loader-modules-imported");
    game.eqrmss = game.eqrmss || {};
    // Stage 5: AAs load deferred past ready; publish the readiness
    // promise now so consumers can await it whenever they run.
    if (AALoader && typeof AALoader.ensureReady === 'function') AALoader.ensureReady();
    // Stage 7b: tradeskill recipes likewise deferred past ready.
    if (TradeskillLoader && typeof TradeskillLoader.ensureReady === 'function') TradeskillLoader.ensureReady();
    game.eqrmss._loadStatus = { classes:false, abilities:false, spells:false, races:false, skills:false, songs:false, aas:false, tradeskills:false, weapons:false, bows:false, arrows:false, darts:false, hafts:false, metals:false, crossbows:false, armor:false, shields:false, itemEffects:false, accessories:false, transports:false, herbs:false, poisons:false, combatTables:false };

    // Parallel loader boot (2026-10-14): independent loaders run concurrently.
    // Each loader writes to its own game.eqrmss key; none read another's output.
    const _loadTasks = [];

    _loadTasks.push((async () => {
        if (ClassLoader) {
            try {
                if (typeof ClassLoader.load === 'function') await ClassLoader.load();
                else if (ClassLoader.classes) { game.eqrmss.classes = ClassLoader.classes; }
                game.eqrmss._loadStatus.classes = true;
                console.log(`EQRMSS | Classes ready: ${Object.keys(game.eqrmss.classes||{}).length}`);
            } catch (e) { console.error("Class load failed", e); }
        }
    })());

    _loadTasks.push((async () => {
        if (RaceLoader) {
            try {
                if (typeof RaceLoader.load === 'function') await RaceLoader.load();
                else if (RaceLoader.races) { game.eqrmss.races = RaceLoader.races; }
                else if (typeof RaceLoader === 'object' && !RaceLoader.load) { game.eqrmss.races = RaceLoader; }
                // Filter race-schema here too
                if (game.eqrmss.races) {
                    for (const k of Object.keys(game.eqrmss.races)) {
                        if (k.toLowerCase().includes('schema')) delete game.eqrmss.races[k];
                    }
                }
                game.eqrmss._loadStatus.races = true;
                console.log(`EQRMSS | Races ready: ${Object.keys(game.eqrmss.races||{}).length} [${Object.keys(game.eqrmss.races||{}).join(', ')}]`);
            } catch (e) { console.error("Race loader failed, trying manual", e); game.eqrmss.races = await manualLoadRaces(); }
        } else {
            game.eqrmss.races = await manualLoadRaces();
            game.eqrmss._loadStatus.races = true;
            console.log(`EQRMSS | Races ready (manual): ${Object.keys(game.eqrmss.races||{}).length}`);
        }
    })());

    _loadTasks.push((async () => {
        if (AbilityLoader) {
            try {
                if (typeof AbilityLoader.load === 'function') await AbilityLoader.load();
                else if (AbilityLoader.abilities) { game.eqrmss.abilities = AbilityLoader.abilities; }
                game.eqrmss._loadStatus.abilities = true;
                console.log(`EQRMSS | Abilities ready: ${Object.keys(game.eqrmss.abilities||{}).length} classes`);
            } catch (e) { console.error("Ability load failed", e); }
        }
    })());

    // Stage 5: AA load is deferred past ready (see ready pipeline) -
    // no boot consumer needs the catalog, and it was the parallel
    // gate at ~1.6s. game.eqrmss.aasReady resolves when it lands.

    _loadTasks.push((async () => {
        if (ItemLoader) {
            try {
                if (typeof ItemLoader.load === 'function') await ItemLoader.load();
                game.eqrmss._loadStatus.items = true;
                console.log(`EQRMSS | Items ready: ${Object.keys(game.eqrmss.items?.byId || {}).length} items`);
            } catch (e) { console.error("Item load failed", e); }
        }
    })());

    // Stage 7b: tradeskill recipe load is deferred past ready (see
    // ready pipeline) - sole catalog consumer is the combine dialog,
    // and the cold data-service fetch gated the parallel block at
    // ~2.35s. game.eqrmss.recipesReady resolves when it lands.

    // Era Capstones (2026-10-09)
    _loadTasks.push((async () => {
        if (CapstoneModule) {
            try {
                const { loadCapstones } = CapstoneModule;
                if (typeof loadCapstones === 'function') {
                    game.eqrmss.capstones = await _bootTimed("capstones", () => loadCapstones());
                    game.eqrmss._loadStatus.capstones = true;
                    console.log(`EQRMSS | Capstones ready: ${Object.keys(game.eqrmss.capstones?.byId || {}).length} capstones`);
                }
            } catch (e) { console.error("Capstone load failed", e); }
        }
    })());

    // Disciplines (2026-10-10): wire the dead loader into boot.
    // The sheet context reads from CONFIG.EQRMSS.data.results.disciplines.
    _loadTasks.push((async () => {
        if (DisciplineModule) {
            try {
                const { DisciplineLoader } = DisciplineModule;
                if (DisciplineLoader && typeof DisciplineLoader.load === 'function') {
                    const discs = await _bootTimed("disciplines", () => DisciplineLoader.load());
                    game.eqrmss.disciplines = discs;
                    game.eqrmss._loadStatus.disciplines = true;
                    // Sheet context expects CONFIG.EQRMSS.data.results.disciplines.
                    // (2026-10-11): .results was never initialized anywhere, so the
                    // guarded write was silently skipped every boot and the tab saw [].
                    if (globalThis.CONFIG?.EQRMSS?.data) {
                        globalThis.CONFIG.EQRMSS.data.results =
                            globalThis.CONFIG.EQRMSS.data.results || {};
                        globalThis.CONFIG.EQRMSS.data.results.disciplines = discs;
                    }
                    console.log(`EQRMSS | Disciplines ready: ${discs.length} disciplines`);
                }
            } catch (e) { console.error("Discipline load failed", e); }
        }
    })());

    _loadTasks.push((async () => {
        if (SpellLoader) {
            try {
                if (typeof SpellLoader.load === 'function') await SpellLoader.load();
                game.eqrmss._loadStatus.spells = true;
                console.log(`EQRMSS | Spells ready: ${game.eqrmss.spells ? Object.keys(game.eqrmss.spells).length : 0} classes, total ${Object.values(game.eqrmss.spells||{}).reduce((a,b)=>a+(b?.length||0),0)} spells`);
            } catch (e) { console.error("Spell load failed", e); }
        }
    })());

    _loadTasks.push((async () => {
        if (SkillLoader) {
            try {
                if (typeof SkillLoader.load === 'function') await SkillLoader.load();
                game.eqrmss._loadStatus.skills = true;
            game.eqrmss.getSkillCheckEngine = getSkillCheckEngine;
                console.log(`EQRMSS | Skills ready via loader`);
            } catch (e) { console.warn("Skill loader failed, manual fallback", e); game.eqrmss.skills = await manualLoadSkills(); game.eqrmss._loadStatus.skills = true; }
        } else {
            console.log("EQRMSS | SkillLoader module not found - using manual scan (fixes 404)");
            game.eqrmss.skills = await manualLoadSkills();
            game.eqrmss._loadStatus.skills = true;
            console.log(`EQRMSS | Skills ready (manual): ${Object.keys(game.eqrmss.skills||{}).length}`);
        }
    })());

    _loadTasks.push((async () => {
        if (SongLoader) {
            try {
                if (typeof SongLoader.load === 'function') await SongLoader.load();
                game.eqrmss._loadStatus.songs = true;
                console.log(`EQRMSS | Songs ready: ${(CONFIG.EQRMSS?.songs?.length) || 0} songs`);
            } catch (e) { console.error("Song load failed", e); }
        }
    })());

    await Promise.all(_loadTasks);
    _bootMark("parallel-loaders-done");

    if (!game.eqrmss.races) game.eqrmss.races = {};
    if (!game.eqrmss.classes) game.eqrmss.classes = {};
    if (!game.eqrmss.spells) game.eqrmss.spells = {};
    if (!game.eqrmss.abilities) game.eqrmss.abilities = {};
    if (!game.eqrmss.skills) game.eqrmss.skills = {};
    if (!game.eqrmss.aas) game.eqrmss.aas = { byId: {}, byClass: {}, byCategory: {} };
    if (!game.eqrmss.tradeskills) game.eqrmss.tradeskills = { recipes: [], byId: {}, bySkill: {} };

    // Stage 4: composer/table blocks run in parallel. Each writes only its
    // own game.eqrmss key and imports its own module (shared imports are
    // stateless utils); none reads another block's output. Combat rolls
    // stay after this block: they import the combat subsystem, whose
    // import-time reads are not obviously independent of combat tables.
    const _seqTasks = [];
    _seqTasks.push((async () => {
    _bootMark("seq:weapons");
    // Weapons (template + material + condition composer)
    try {
        const weaponMod = await import('./module/data/weapons/weapon-composer.js');
        await weaponMod.loadWeaponData();
        game.eqrmss.weapons = {
            compose: weaponMod.composeWeapon,
            options: weaponMod.getWeaponOptions,
            typeLabels: weaponMod.WEAPON_TYPE_LABELS,
            typeLabel: weaponMod.weaponTypeLabel
        };
        game.eqrmss._loadStatus.weapons = true;
        const opts = weaponMod.getWeaponOptions();
        console.log(`EQRMSS | Weapons ready: ${opts.templates.length} templates, ${opts.materials.length} materials, ${opts.conditions.length} conditions`);
    } catch (e) {
        console.error("Weapon data load failed", e);
        game.eqrmss.weapons = null;
    }

    })());
    _seqTasks.push((async () => {
    _bootMark("seq:bows");
    // Bows (wood + string + type + class composer, 2026-10-15)
    try {
        const bowMod = await import('./module/data/fletching/bow-composer.js');
        await bowMod.loadBowData();
        game.eqrmss.bows = {
            compose: bowMod.composeBow,
            validate: bowMod.validateBow,
            woodAcceptsString: bowMod.woodAcceptsString,
            classCanMakeType: bowMod.classCanMakeType,
            bowDifficulty: bowMod.bowDifficulty,
            getWood: bowMod.getWood,
            getBowstring: bowMod.getBowstring,
            getBowType: bowMod.getBowType,
            getBowClass: bowMod.getBowClass,
            listWoods: bowMod.listWoods,
            listStrings: bowMod.listStrings,
            listTypes: bowMod.listTypes,
            listClasses: bowMod.listClasses
        };
        game.eqrmss._loadStatus.bows = true;
        console.log(`EQRMSS | Bows ready: ${bowMod.listWoods().length} woods, ${bowMod.listStrings().length} strings, ${bowMod.listTypes().length} types, ${bowMod.listClasses().length} classes`);
    } catch (e) {
        console.error("Bow data load failed", e);
        game.eqrmss.bows = null;
    }

    })());
    _seqTasks.push((async () => {
    _bootMark("seq:arrows");
    // Arrows (head + shaft + fletch + nock composer, 2026-10-15)
    try {
        const arrowMod = await import('./module/data/fletching/arrow-composer.js');
        await arrowMod.loadArrowData();
        game.eqrmss.arrows = {
            compose: arrowMod.composeArrow,
            difficulty: arrowMod.arrowDifficulty,
            getHead: arrowMod.getArrowHead,
            getShaft: arrowMod.getArrowShaft,
            getFletch: arrowMod.getArrowFletch,
            getNock: arrowMod.getArrowNock,
            listHeads: arrowMod.listArrowHeads,
            listShafts: arrowMod.listArrowShafts,
            listFletches: arrowMod.listArrowFletches,
            listNocks: arrowMod.listArrowNocks
        };
        game.eqrmss._loadStatus.arrows = true;
        console.log(`EQRMSS | Arrows ready.`);
    } catch (e) {
        console.error("Arrow data load failed", e);
        game.eqrmss.arrows = null;
    }

    })());
    _seqTasks.push((async () => {
    _bootMark("seq:darts");
    // Darts (2026-10-15): single-component thrown weapons
    try {
        const dartRes = await fetch('systems/eqrmss/module/data/fletching/dart-materials.json');
        const dartMaterials = await dartRes.json();
        const dartById = {};
        for (const m of dartMaterials) dartById[m.id] = m;
        game.eqrmss.darts = {
            list: () => dartMaterials,
            get: (id) => dartById[id] ?? null,
            difficulty: (id) => (dartById[id]?.trivial ?? 16)
        };
        game.eqrmss._loadStatus.darts = true;
        console.log(`EQRMSS | Darts ready: ${dartMaterials.length} materials.`);
    } catch (e) {
        console.error("Dart data load failed", e);
        game.eqrmss.darts = null;
    }

    })());
    _seqTasks.push((async () => {
    _bootMark("seq:hafts");
    // Haft pieces (2026-10-15): wooden hafts/shafts for smiths, usable staves
    try {
        const haftRes = await fetch('systems/eqrmss/module/data/fletching/haft-pieces.json');
        const haftPieces = await haftRes.json();
        const haftById = {};
        for (const p of haftPieces) haftById[p.id] = p;
        game.eqrmss.hafts = {
            list: () => haftPieces,
            get: (id) => haftById[id] ?? null,
            difficulty: (id) => (haftById[id]?.trivial ?? 20)
        };
        game.eqrmss._loadStatus.hafts = true;
        console.log(`EQRMSS | Haft pieces ready: ${haftPieces.length} types.`);
    } catch (e) {
        console.error("Haft data load failed", e);
        game.eqrmss.hafts = null;
    }

    })());
    _seqTasks.push((async () => {
    _bootMark("seq:metals");
    // Metal tiers (2026-10-15): 5-tier system for smithing, like wood tiers
    try {
        const metalRes = await fetch('systems/eqrmss/module/data/smithing/metals.json');
        const metals = await metalRes.json();
        const metalById = {};
        for (const m of metals) metalById[m.id] = m;
        game.eqrmss.metals = {
            list: () => metals,
            get: (id) => metalById[id] ?? null,
            tier: (id) => (metalById[id]?.tier ?? 1),
            canEnchant: (id) => (metalById[id]?.tier ?? 1) >= 3
        };
        game.eqrmss._loadStatus.metals = true;
        console.log(`EQRMSS | Metal tiers ready: ${metals.length} types.`);
    } catch (e) {
        console.error("Metal data load failed", e);
        game.eqrmss.metals = null;
    }

    })());
    _seqTasks.push((async () => {
    _bootMark("seq:crossbows");
    // Crossbow types (2026-10-15)
    try {
        const xbowRes = await fetch('systems/eqrmss/module/data/fletching/crossbow-types.json');
        const xbowTypes = await xbowRes.json();
        const xbowById = {};
        for (const t of xbowTypes) xbowById[t.id] = t;
        game.eqrmss.crossbows = {
            list: () => xbowTypes,
            get: (id) => xbowById[id] ?? null,
            difficulty: (id) => (xbowById[id]?.trivial ?? 80)
        };
        game.eqrmss._loadStatus.crossbows = true;
        console.log(`EQRMSS | Crossbows ready: ${xbowTypes.length} types.`);
    } catch (e) {
        console.error("Crossbow data load failed", e);
        game.eqrmss.crossbows = null;
    }

    })());
    _seqTasks.push((async () => {
    _bootMark("seq:armor");
    // Armor (location + category + material + condition composer)
    try {
        const armorMod = await import('./module/data/armor/armor-composer.js');
        await armorMod.loadArmorData();
        game.eqrmss.armor = {
            compose: armorMod.composeArmor,
            composeHelmet: armorMod.composeHelmet,
            options: armorMod.getArmorOptions,
            materialsForCategory: armorMod.getMaterialsForCategory,
            enhancementsFor: armorMod.getEnhancementsFor
        };
        game.eqrmss._loadStatus.armor = true;
        const armorOpts = armorMod.getArmorOptions();
        console.log(`EQRMSS | Armor ready: ${armorOpts.locations.length} locations, ${armorOpts.categories.length} categories, ${armorOpts.materials.length} materials, ${armorOpts.conditions.length} conditions`);
    } catch (e) {
        console.error("Armor data load failed", e);
        game.eqrmss.armor = null;
    }

    })());
    _seqTasks.push((async () => {
    _bootMark("seq:shields");
    // Shields (template + material + condition composer; DB not AT)
    try {
        const shieldMod = await import('./module/data/shields/shield-composer.js');
        await shieldMod.loadShieldData();
        game.eqrmss.shields = {
            compose: shieldMod.composeShield,
            options: shieldMod.getShieldOptions
        };
        game.eqrmss._loadStatus.shields = true;
        const shieldOpts = shieldMod.getShieldOptions();
        console.log(`EQRMSS | Shields ready: ${shieldOpts.templates.length} templates, ${shieldOpts.materials.length} materials, ${shieldOpts.conditions.length} conditions`);
    } catch (e) {
        console.error("Shield data load failed", e);
        game.eqrmss.shields = null;
    }

    })());
    _seqTasks.push((async () => {
    _bootMark("seq:item-effects");
    // Item effects (proc / worn / triggered catalog + engines).
    // Separate from spells: procs borrow no spell entry and reference no spell id.
    try {
        const fxMod = await import('./module/data/item-effects/item-effect-loader.js');
        await fxMod.loadItemEffectData();
        const procEngine = await import('./module/item-effects/proc-engine.js');
        const wornEngine = await import('./module/item-effects/worn-engine.js');
        const triggeredEngine = await import('./module/item-effects/triggered-engine.js');
        game.eqrmss.itemEffects = {
            get: fxMod.getItemEffect,
            byKind: fxMod.getItemEffectsByKind,
            options: fxMod.getItemEffectOptions,
            fireProc: procEngine.fireWeaponProc,
            applyWornRound: wornEngine.applyWornRoundEffects,
            fireTriggered: triggeredEngine.fireTriggeredEffect,
            activateClicky: triggeredEngine.activateClicky
        };
        game.eqrmss._loadStatus.itemEffects = true;
        console.log(`EQRMSS | Item effects ready: ${fxMod.getItemEffectOptions().length} effects`);
    } catch (e) {
        console.error("Item effect data load failed", e);
        game.eqrmss.itemEffects = null;
    }

    })());
    _seqTasks.push((async () => {
    _bootMark("seq:reference-charts");
    // Reference charts: accessories, transport, herbs, poisons (plain data, no composer)
    const refCharts = [
        ["accessories", "items/accessories.json"],
        ["transports", "transport/transports.json"],
        ["herbs", "herbs/herbs.json"],
        ["poisons", "herbs/poisons.json"]
    ];
    for (const [key, file] of refCharts) {
        try {
            const r = await fetch(`systems/eqrmss/module/data/${file}`);
            game.eqrmss[key] = await r.json();
            game.eqrmss._loadStatus[key] = true;
            console.log(`EQRMSS | ${key} ready: ${game.eqrmss[key].length} entries`);
        } catch (e) {
            console.error(`${key} load failed`, e);
            game.eqrmss[key] = null;
        }
    }

    })());
    _seqTasks.push((async () => {
    _bootMark("seq:combat-tables");
    // Combat tables: weapon attack tables + critical tables + weapon fumble table (plain data, no composer)
    try {
        const [wtR, ctR, fbR] = await Promise.all([
            fetch("systems/eqrmss/module/data/combat/weapon-tables.json"),
            fetch("systems/eqrmss/module/data/combat/crit-tables.json"),
            fetch("systems/eqrmss/module/data/combat/fumble-table.json")
        ]);
        game.eqrmss.combatTables = {
            weapons: (await wtR.json()).tables,
            crits: (await ctR.json()).tables,
            fumble: await fbR.json()
        };
        game.eqrmss._loadStatus.combatTables = true;
        console.log(`EQRMSS | Combat tables ready: ${game.eqrmss.combatTables.weapons.length} weapon tables, ${game.eqrmss.combatTables.crits.length} crit tables, fumble table: ${game.eqrmss.combatTables.fumble.name}`);
    } catch (e) {
        console.error("Combat tables load failed", e);
        game.eqrmss.combatTables = null;
    }

    })());
    await Promise.all(_seqTasks);
    _bootMark("seq-blocks-done");
    _bootMark("seq:combat-rolls");
    // Combat rolls: Arms Law attack resolution (RMSS §6.2–6.4) and
    // initiative determination (RMSS §6.1).
    try {
        const combatRolls = await import("./module/combat/combat-rolls.js");
        const initiativeRolls = await import("./module/combat/initiative-rolls.js");
        const critConditions = await import("./module/combat/crit-conditions.js");
        game.eqrmss.combat = {
            rollWeaponAttack: combatRolls.rollWeaponAttack,
            rollInitiative: initiativeRolls.rollInitiative,
            // Critical conditions (2026-09-30): stun pool, bleed, death
            // timer, next-swing bonus, action penalty, must-parry capture.
            declareParry: critConditions.declareParry,
            tickConditions: critConditions.tickConditions,
            // Concussion-hit thresholds (2026-09-30): §6.4.1 unconsciousness,
            // §3.8 dying countdown.
            checkHitThresholds: critConditions.checkHitThresholds,
            // Healing magic: stabilizes death timers, stops bleeding
            // (wire to the healing spell subsystem when it lands).
            applyHealingSpell: critConditions.applyHealingSpell,
            // First aid: stubbed until non-combat actions per round land.
            declareFirstAid: critConditions.declareFirstAid
        };
        console.log("EQRMSS | Combat rolls ready");
    } catch (e) {
        console.error("Combat rolls load failed", e);
        game.eqrmss.combat = null;
    }

    // Final filter
    for (const k of Object.keys(game.eqrmss.races)) {
        if (k.toLowerCase().includes('schema')) delete game.eqrmss.races[k];
    }

    game.eqrmss.data = game.eqrmss.data || {};
    game.eqrmss.data.races = game.eqrmss.races;
    game.eqrmss.data.classes = game.eqrmss.classes;
    game.eqrmss.data.spells = game.eqrmss.spells;
    game.eqrmss.data.abilities = game.eqrmss.abilities;
    game.eqrmss.data.skills = game.eqrmss.skills;
    game.eqrmss.data.weapons = game.eqrmss.weapons;
    game.eqrmss.data.armor = game.eqrmss.armor;
    game.eqrmss.data.shields = game.eqrmss.shields;
    game.eqrmss.data.accessories = game.eqrmss.accessories;
    game.eqrmss.data.transports = game.eqrmss.transports;
    game.eqrmss.data.herbs = game.eqrmss.herbs;
    game.eqrmss.data.poisons = game.eqrmss.poisons;
    game.eqrmss.data.combatTables = game.eqrmss.combatTables;

    _bootMark("data-loaders-complete");
    console.log("EQRMSS | initializeDataLoaders() v4.14 complete", game.eqrmss._loadStatus);
    Hooks.callAll("eqrmss:dataLoadersReady", game.eqrmss);
    setTimeout(() => Hooks.callAll("eqrmss:dataLoadersReady", game.eqrmss), 500);
}

export const initializeEQRMSSDataLoaders = initializeDataLoaders;
export const initializeDataLoader = initializeDataLoaders;
export const initDataLoaders = initializeDataLoaders;
export const EQRMSSDataLoader = { initialize: initializeDataLoaders, initializeDataLoaders };

// For backwards compat - getters that lazy-load
export function getAbilityLoader() { return AbilityLoader; }
export function getClassLoader() { return ClassLoader; }
export function getSpellLoader() { return SpellLoader; }
export function getRaceLoader() { return RaceLoader; }
export function getSkillLoader() { return SkillLoader; }
export function getAALoader() { return AALoader; }

export { AbilityLoader, ClassLoader, SpellLoader, RaceLoader, SkillLoader, AALoader };
export default { initializeDataLoaders, initializeEQRMSSDataLoaders: initializeDataLoaders, get AbilityLoader() { return AbilityLoader; }, get ClassLoader() { return ClassLoader; }, get SpellLoader() { return SpellLoader; }, get RaceLoader() { return RaceLoader; }, get AALoader() { return AALoader; } };


// ---------- Part 3: init/ready pipeline ----------
Hooks.once("init", async function () {
    _bootMark("init-start");
    console.log("EQRMSS v4.15 | Initializing");
    try {
        registerEQRMSSSettings();
        registerEQRMSSCalendar();
        registerRest();
        registerEQRMSSDocuments();
        await loadEQRMSSTemplates();
        registerEQRMSSDataLoaders();
        registerEQRMSSHooks();
        _bootMark("init-complete");
        console.log("EQRMSS v4.15 | Init complete");
    } catch (error) { console.error("EQRMSS | Initialization failed", error); }
});

Hooks.once("ready", async function () {
    _bootMark("ready-start");
    console.log("EQRMSS v4.15 | Starting ready pipeline");
    try {
        await initializeDataLoaders();
        console.log("EQRMSS v4.15 | Data loaders ready");
        try {
            // Skill engine: use CONFIG.EQRMSS.skills (packs deleted 2026-09-28)
            // Map id -> _id for registry compatibility
            const skillData = Object.values(CONFIG.EQRMSS?.skills ?? {}).map(s => ({ ...s, _id: s.id ?? s._id }));
            const roller = { roll: async (formula) => await new Roll(formula).evaluate() };
            initializeSkillEngine({ skills: skillData, categories: [], metadata: [], professionCosts: [], roller });
        } catch (e) { console.warn("Skill engine init failed", e); }
        registerEQRMSSSheets();
        console.log("EQRMSS | Sheets registered v4.15");

        game.eqrmss.openWizard = async (actor = null) => {
           const wizardClass = game.eqrmss.CharacterCreationWizard || globalThis.EQRMSSCharacterCreationWizard;
            if (typeof wizardClass !== "function") {
                ui.notifications.error("EQRMSS | Character creation wizard is not available.");
                return null;
            }
            const wizard = actor ? new wizardClass(actor) : new wizardClass();
            await wizard.render(true);
            return wizard;
        };
        console.log("EQRMSS v4.15 | openWizard registered");

        game.eqrmss.openNPCWizard = async () => {
           const wizardClass = game.eqrmss.NPCWizard || globalThis.EQRMSSNPCWizard;
            if (typeof wizardClass !== "function") {
                ui.notifications.error("EQRMSS | NPC quick-build wizard is not available.");
                return null;
            }
            const wizard = new wizardClass();
            await wizard.render(true);
            return wizard;
        };
        console.log("EQRMSS v4.15 | openNPCWizard registered");

        // Summon Warder — Beastlord signature ability (2026-10-08).
        // Macro/console access: game.eqrmss.useSummonWarder(actor)
        try {
            const { useSummonWarder, isBeastlord } = await import("./module/spells/pets/summon-warder.js");
            game.eqrmss.useSummonWarder = useSummonWarder;
            game.eqrmss.isBeastlord = isBeastlord;
        } catch (e) { console.warn("EQRMSS | Summon Warder API registration failed", e); }

        _bootMark("ready-complete");
        game.eqrmss.bootReport = _bootReport;
        game.eqrmss.bootMarks = _bootMarks;
        game.eqrmss.bootLoaders = _bootLoaders;
        console.log("EQRMSS v4.15 | Ready - Wizard:", !!globalThis.EQRMSSCharacterCreationWizard, "Races:", Object.keys(game.eqrmss?.races||{}).length);
        _bootReport();
        // Stage 5: start the deferred AA load now that ready is done.
        // Idle-scheduled inside the loader (500ms timeout cap); the
        // boot loader table gains an "aas (deferred)" row on re-print
        // via game.eqrmss.bootReport().
        if (AALoader && typeof AALoader.loadDeferred === 'function') {
            _bootTimed("aas (deferred)", () => AALoader.loadDeferred())
                .then(() => {
                    game.eqrmss._loadStatus.aas = true;
                    console.log(`EQRMSS | AAs ready: ${Object.keys(game.eqrmss.aas?.byId || {}).length} AAs`);
                })
                .catch(e => console.error("AA load failed", e));
        }
        // Stage 7b: deferred tradeskill recipe load, same pattern.
        // Boot loader table gains a "tradeskills (deferred)" row on
        // re-print via game.eqrmss.bootReport().
        if (TradeskillLoader && typeof TradeskillLoader.loadDeferred === 'function') {
            _bootTimed("tradeskills (deferred)", () => TradeskillLoader.loadDeferred())
                .then(() => {
                    game.eqrmss._loadStatus.tradeskills = true;
                    console.log(`EQRMSS | Tradeskills ready: ${TradeskillLoader.recipes.length} recipes`);
                })
                .catch(e => console.error("Tradeskill load failed", e));
        }
    } catch (error) { console.error("EQRMSS | Ready failed", error); }
});
