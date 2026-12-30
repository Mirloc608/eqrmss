// ============================================================
// EQRMSS Player Actor Sheet - Full Class & Context Implementation
// ============================================================

import EQRMSSActorSheet from "./eqrmss_actor_sheet.js";
import { isWorn } from "../../utils/equipment/equipment-utils.js";
import { EQUIPMENT_SLOTS, normalizeEquipmentSlot } from "../../utils/equipment/equipment-slots.js";
import { getBandolier } from "../../combat/bandolier.js";
import { raceSexImagePath } from "../../utils/race-sex-image.js";
import { structuralAreasFor, structuralDamageOf, structuralRating } from "../../combat/hit-locations.js";
import { exhaustionMaxFor } from "../../combat/subdue.js";
import { progressionManager } from "../../progression/progression-manager.js";
import { checkAndApplyLevelUps, applyLevelUp, currentLevel } from "../../progression/xp-engine.js";
import { rmssRankBonus } from "../../data/skills/rmss-rank-bonus.js";
import { promptDifficultyTier, maneuverOutcome, formatModifier } from "../../utils/skills/difficulty-tiers.js";
import { EQRMSSExpansionManager } from "../../expansions/expansion-manager.js";
import { EQRMSSAAAdvancement } from "../../aa/aa-advancement.js";
import { groupSpellsByCategory, spellBaseName, spellRankNumber } from "./helpers/actor-sheet-spells.js";
import { activateCardtips } from "./helpers/cardtip.js";
import { teleportActor, getDestination } from "../../spells/teleport.js";
import { adjustAggro, clearAggro, clearAllAggro } from "../../spells/memblur.js";
import { applyCannibalize, cannibalizeAARatio } from "../../spells/cannibalize.js";
import { resolveAACastSpell } from "../../aa/aa-cast-resolve.js";

/**
 * Show/hide AA cards by name substring (2026-10-12). Pure DOM
 * filtering — no re-render, so the search input keeps focus.
 */
function filterAACards(html, q) {
    html.querySelectorAll(".aa-card").forEach(card => {
        const name = (card.dataset.aaName || "").toLowerCase();
        card.style.display = (!q || name.includes(q)) ? "" : "none";
    });
}

// ------------------------------------------------------------
// Paper-doll (Equipment & Wealth tab, under Coins and Wealth).
// Slot set is the union of the existing definitions: canonical
// EQUIPMENT_SLOTS (equipment-slots.js), armor locations face /
// waist (module/data/armor/locations.json), and jewelry charm
// (JEWELRY_LOCATIONS in eqrmss_jewelry_sheet.js). Primary /
// secondary are aliases of mainhand / offhand, not extra boxes.
// Layout is [slot, fallback label, grid column, grid row]; slots
// sit in columns 1/2 over the faded race figure, which spans the
// whole doll as a background layer (David, 2026-12-11).
// ------------------------------------------------------------
const PAPERDOLL_LAYOUT = [
    ["ear1", "Ear 1", 1, 1], ["ear2", "Ear 2", 2, 1],
    ["head", "Head", 1, 2], ["face", "Face", 2, 2],
    ["neck", "Neck", 1, 3], ["shoulders", "Shoulders", 2, 3],
    ["back", "Back", 1, 4], ["chest", "Chest", 2, 4],
    ["arms", "Arms", 1, 5], ["wrist1", "Wrist 1", 2, 5],
    ["wrist2", "Wrist 2", 1, 6], ["hands", "Hands", 2, 6],
    ["finger1", "Finger 1", 1, 7], ["finger2", "Finger 2", 2, 7],
    ["waist", "Waist", 1, 8], ["charm", "Charm", 2, 8],
    ["legs", "Legs", 1, 9], ["feet", "Feet", 2, 9],
    ["mainhand", "Main Hand", 1, 10], ["offhand", "Off Hand", 2, 10],
    ["ranged", "Ranged", 1, 11]
];

// Race-appropriate doll figure: the full-body race portrait for
// the actor's race + sex (race-sex-image.js), or null when the
// race/sex data doesn't resolve — the template then falls back
// to the generic SVG silhouette. Race id lives in
// fixed_info.race ("eqrmss-dark-elf" form; a UUID on some older
// actors, which simply won't resolve), sex in fixed_info.sex.
function paperDollFigure(actor) {
    const sys = actor?.system ?? {};
    const raceCandidates = [
        sys.fixed_info?.race,
        sys.origin?.raceId,
        typeof sys.race === "string" ? sys.race : (sys.race?.key ?? sys.race?.id),
        // Display name ("Dark Elf") slugified; the stem set in
        // race-sex-image.js validates it, so a non-race string
        // still resolves to null.
        sys.fixed_info?.race_name?.trim().toLowerCase().replace(/[\s-]+/g, "_")
    ];
    const sex = sys.fixed_info?.sex ?? sys.gender ?? sys.sex;
    for (const race of raceCandidates) {
        if (!race) continue;
        // Unrecognised sex still gets the race's androgynous
        // portrait rather than the generic silhouette.
        const img = raceSexImagePath({ id: race }, sex)
            ?? raceSexImagePath({ id: race }, "androgynous");
        if (img) {
            return { img };
        }
    }
    return null;
}

// Header circle portrait: the actor's token image (David uses
// top-down tokens, so the circle reads as a top-down icon —
// ruling 2026-12-11). Falls back to actor.img (the race
// portrait) when the token texture is unset or still Foundry's
// default mystery-man, so no sheet shows a placeholder circle.
function headerPortrait(actor) {
    const token = actor?.prototypeToken?.texture?.src;
    if (typeof token === "string" && token.trim()
        && !token.endsWith("icons/svg/mystery-man.svg")) {
        return { img: token, isToken: true };
    }
    return { img: actor?.img ?? "", isToken: false };
}

function buildPaperDoll(actor) {
    const slots = PAPERDOLL_LAYOUT.map(([key, fallback, col, row]) => ({
        key,
        label: (key === "ear1" || key === "ear2" || key === "finger1" || key === "finger2"
            || key === "wrist1" || key === "wrist2")
            ? fallback
            : (EQUIPMENT_SLOTS[key]?.label ?? fallback),
        col, row, item: null
    }));
    const byKey = new Map(slots.map(s => [s.key, s]));
    const extra = [];

    // Wielded weapons come from the bandolier's current set
    // (left = main hand, right = off hand) when assigned.
    let bandolierHands = {};
    try {
        const b = getBandolier(actor);
        const cur = b.sets[b.current] ?? {};
        if (cur.left) bandolierHands[cur.left] = "mainhand";
        if (cur.right) bandolierHands[cur.right] = "offhand";
    } catch (e) { /* bandolier optional: fall back to slot fields */ }

    const place = (item, key) => {
        const slot = byKey.get(key);
        if (slot && !slot.item) {
            slot.item = { id: item.id, name: item.name, img: item.img ?? "" };
            return true;
        }
        return false;
    };

    for (const item of actor?.items?.contents ?? []) {
        if (!isWorn(item)) continue;
        const sys = item.system ?? {};
        const raw = String(sys.armorLocation ?? sys.jewelryLocation
            ?? sys.jewelrySlot ?? sys.slot ?? "").trim().toLowerCase();

        if (item.type === "weapon") {
            if (sys.ammoType) continue; // quiver ammunition, not wielded
            const key = bandolierHands[item.id]
                ?? normalizeEquipmentSlot(raw);
            if (place(item, key)) continue;
            // Generic "weapon" slot: first free hand, then ranged.
            if (place(item, "mainhand") || place(item, "offhand")
                || place(item, "ranged")) continue;
            extra.push({ id: item.id, name: item.name, img: item.img ?? "" });
            continue;
        }
        if (item.type === "shield") {
            if (!place(item, "offhand")) {
                extra.push({ id: item.id, name: item.name, img: item.img ?? "" });
            }
            continue;
        }
        if (!["armor", "jewelry", "equipment"].includes(item.type)) continue;

        let key = normalizeEquipmentSlot(raw);
        if (key === "cloak") key = "back";
        // Singular jewelry/armor locations fill numbered boxes in order.
        if (key === "ear" || key === "finger" || key === "wrist") {
            if (place(item, `${key}1`) || place(item, `${key}2`)) continue;
            extra.push({ id: item.id, name: item.name, img: item.img ?? "" });
            continue;
        }
        if (byKey.has(key)) {
            if (!place(item, key)) {
                extra.push({ id: item.id, name: item.name, img: item.img ?? "" });
            }
        } else if (raw) {
            // Worn gear whose slot has no doll box: surface it rather
            // than hiding equipped equipment.
            extra.push({ id: item.id, name: item.name, img: item.img ?? "" });
        }
    }
    return { slots, extra, figure: paperDollFigure(actor) };
}

export default class EQRMSSPlayerSheet extends EQRMSSActorSheet {

    // ------------------------------------------------------------
    // Default Options
    // ------------------------------------------------------------
    static DEFAULT_OPTIONS = {
        classes: ["eqrmss", "sheet", "actor", "player"],
        position: {
            width: 800,
            height: 850
        },
        window: {
            title: "EQRMSS Character Sheet"
        },
        actions: {
            levelUp: EQRMSSPlayerSheet.prototype.levelUp,
            rollResistance: EQRMSSPlayerSheet.prototype.rollResistance,
            rollStat: EQRMSSPlayerSheet.prototype.rollStat,
            purchaseAA: EQRMSSPlayerSheet.prototype.purchaseAA,
            grantAAPoints: EQRMSSPlayerSheet.prototype.grantAAPoints,
            toggleAA: EQRMSSPlayerSheet.prototype.toggleAA,
            activateAA: EQRMSSPlayerSheet.prototype.activateAA,
            adjustHate: EQRMSSPlayerSheet.prototype.adjustHate,
            removeHate: EQRMSSPlayerSheet.prototype.removeHate,
            clearHateList: EQRMSSPlayerSheet.prototype.clearHateList,
            toggleAAGroup: EQRMSSPlayerSheet.prototype.toggleAAGroup,
            expandAllAAGroups: EQRMSSPlayerSheet.prototype.expandAllAAGroups,
            collapseAllAAGroups: EQRMSSPlayerSheet.prototype.collapseAllAAGroups,
            awardXP: EQRMSSPlayerSheet.prototype.awardXP,
            addLogEntry: EQRMSSPlayerSheet.prototype.addLogEntry,
            xpScoreboard: EQRMSSPlayerSheet.prototype.xpScoreboard
        }
    };

    // ------------------------------------------------------------
    // Sheet Parts (includes new Skill Engine tab)
    // ------------------------------------------------------------
    static PARTS = {
        header: {
            template: "systems/eqrmss/templates/sheets/actors/parts/actor-header.html"
        },
        tabs: {
            template: "systems/eqrmss/templates/sheets/actors/parts/actor-tabs.html"
        },
        main: {
            template: "systems/eqrmss/templates/sheets/actors/parts/actor-main.html"
        },
        combat: {
            template: "systems/eqrmss/templates/sheets/actors/parts/actor-combat.html"
        },
        disciplines: {
            template: "systems/eqrmss/templates/sheets/actors/parts/actor-disciplines.html"
        },
        skills: {
            template: "systems/eqrmss/templates/sheets/actors/parts/actor-skills.html"
        },
        status: {
            template: "systems/eqrmss/templates/sheets/actors/parts/actor-status.html"
        },
        equipment: {
            template: "systems/eqrmss/templates/sheets/actors/parts/actor-equipment.html"
        },
        spells: {
            template: "systems/eqrmss/templates/sheets/actors/parts/actor-spells.html"
        },
        songs: {
            template: "systems/eqrmss/templates/sheets/actors/parts/actor-songs.html"
        },
        aa: {
            template: "systems/eqrmss/templates/sheets/actors/parts/actor-aa.html"
        },
        logs: {
            template: "systems/eqrmss/templates/sheets/actors/parts/actor-logs.html"
        },
        background: {
            template: "systems/eqrmss/templates/sheets/actors/parts/actor-background-info.html"
        }
    };

    // ------------------------------------------------------------
    // Context Preparation
    // ------------------------------------------------------------
    async _prepareContext(options) {
        const context = await super._prepareContext(options);
        const actor = this.document;
        // Ensure derived data (incl. manaMax) is prepared: on page load
        // for newly created actors the sheet can render before the
        // actor's prepareDerivedData() has populated system.derived.
        // This is idempotent (prepareDerivedData resets derived each run).
        if (actor && actor.system?.derived?.manaMax === undefined) {
            try { actor.prepareDerivedData(); } catch (e) { /* non-fatal */ }
        }
        const system = actor.system ?? {};

        // Readied weapons = worn per the shared isWorn rule, for the Combat tab.
        const readiedWeapons = (context.items?.weapons ?? []).filter(
            w => isWorn(w)
        );

        // Ready spells (user ruling 2026-10-06): limited subset that casts
        // without the ESF short-preparation penalty. Base 8 slots; AAs
        // grant more via system.status.readySlotsBonus.
        const readySpells = Array.isArray(system.status?.readySpells)
            ? system.status.readySpells : [];
        const readyMax = 8 + (Number(system.status?.readySlotsBonus) || 0);
        context.readySpells = readySpells;
        context.readyCount = readySpells.length;
        context.readyMax = readyMax;
        for (const sp of context.items?.spells ?? []) {
            sp.isReady = readySpells.includes(sp._id ?? sp.id);
        }
        // Spell category + line grouping for the Spells tab (2026-10-08):
        // collapsible functional categories (Direct Damage, Heals, ...),
        // each containing spell-line groups showing the highest known rank;
        // expander reveals all ranks. Built here (after the isReady annotation
        // above) so each rank row carries its ready state for the ⭐ toggle.
        context.spellCategories = groupSpellsByCategory(
            context.items?.spells,
            this.spellsHelper?.expandedGroups,
            this.spellsHelper?.collapsedCategories
        );

        // Readied spells/songs for the Combat tab (2026-10-07):
        // only the readied subset, not all known.
        // Deduplicated by base name (2026-10-09): highest rank wins;
        // duplicate item copies of the same rank collapse to one row.
        const readied = (context.items?.spells ?? []).filter(
            sp => readySpells.includes(sp._id ?? sp.id)
        );
        const byBase = new Map();
        for (const sp of readied) {
            const base = spellBaseName(sp.name ?? "");
            const rank = spellRankNumber(sp);
            const existing = byBase.get(base);
            if (!existing || rank > existing.rank) {
                byBase.set(base, { item: sp, rank });
            }
            // Same rank duplicate: keep the first (ignore the copy).
        }
        context.readiedSpells = [...byBase.values()].map(({ item, rank }) => ({
            ...item,
            rankDisplay: rank > 1 ? `Rank ${rank}` : ""
        }));
        // Bard: "readied" songs = twist playlist (songs currently queued).
        const songPlaylist = Array.isArray(system.status?.songPlaylist)
            ? system.status.songPlaylist : [];
        context.readiedSongs = (context.items?.songs ?? []).filter(
            sg => songPlaylist.includes(sg._id ?? sg.id)
        );

        // Damage by Location (§4.15): structural damage per body area
        // against its Structural Rating ((CO/10) x BAM).
        context.structuralAreas = structuralAreasFor(actor).map(a => {
            const damage = structuralDamageOf(actor, a.key);
            const sr = structuralRating(actor, a.bam);
            return {
                key: a.key, name: a.name, damage,
                srLabel: sr == null ? "—" : String(sr),
                inactive: sr != null && damage >= sr
            };
        });

        // ------------------------------------------------------------
        // Combat Context
        // ------------------------------------------------------------
        const combat = system.combat ?? {
            armorType: "No Armor",
            mmp: 0,
            penalties: { quickness: 0, action: 0, weight: 0, missile: 0 },
            quicknessBonus: 0,
            adrenalDefense: 0,
            shieldBonus: 0,
            shieldMissileBonus: 0,
            enhancedArmorDB: 0,
            armorDBTotal: 0,
            adrenalSkillBonus: 0,
            adrenalBlockedByArmor: false,
            adrenalEffective: 0,
            otherDB: 0,
            armorDB: 0,
            formationDB: 0,
            formationMissileDB: 0,
            mixedArmorDB: 0,
            stanceDB: 0,
            helmetDF: 0,
            formationLeft: "",
            formationRight: "",
            totalDB: 0,
            totalMissileDB: 0,
            magic: ""
        };

        // ------------------------------------------------------------
        // Progression Context
        // ------------------------------------------------------------
        const level = system.attributes?.level?.value ?? 1;
        const profession = system.fixed_info?.profession ?? system.origin?.classId ?? null;

        const progressionData = {
            level,
            profession,
            maxLevel: 60,
            currentRewards: {},
            nextRewards: {}
        };

        if (profession) {
            progressionData.maxLevel = progressionManager.getClassProgression(profession)?.maxLevel ?? 60;
            progressionData.currentRewards = progressionManager.getLevelRewards(profession, level) ?? {};
            progressionData.nextRewards = progressionManager.getLevelRewards(profession, level + 1) ?? {};
        }

        // ------------------------------------------------------------
        // Stat Formatting
        // ------------------------------------------------------------
        const statNameMap = {
            "ST": "Strength (ST)",
            "AG": "Agility (AG)",
            "CO": "Constitution (CO)",
            "ME": "Memory (ME)",
            "RE": "Reasoning (RE)",
            "SD": "Self Discipline (SD)",
            "QU": "Quickness (QU)",
            "EM": "Empathy (EM)",
            "IN": "Intuition (IN)",
            "PR": "Presence (PR)"
        };

        const nameToKeyMap = {
            "Strength": "ST", "Agility": "AG", "Constitution": "CO",
            "Memory": "ME", "Reasoning": "RE", "Self Discipline": "SD",
            "Quickness": "QU", "Empathy": "EM", "Intuition": "IN", "Presence": "PR"
        };

        const classData = progressionManager.getClassProgression?.(profession) || {};
        let primeReqs = (classData.primeRequisites || classData.stats?.primeRequisites || classData.primeStats || [])
            .map(name => nameToKeyMap[name] || name);

        if (primeReqs.length === 0 && profession) {
            const lowerProf = profession.toLowerCase();
            if (lowerProf.includes("shadowknight")) primeReqs = ["ST", "CO"];
            else if (lowerProf.includes("bard")) primeReqs = ["ME", "PR"];
        }

        const rawStats = system.stats || {};
        const formattedStats = {};

        for (const [key, statData] of Object.entries(rawStats)) {
            if (key === "stats") continue;

            const data = (typeof statData === "object" && statData !== null) ? statData : {};
            const tempVal = data.temp ?? 0;

            let isDeficient = primeReqs.includes(key) && tempVal < 90;

            const storedBonus = data.basic_bonus ?? data.basicBonus ?? 0;
            const basicBonus = storedBonus !== 0 ? storedBonus : Math.floor((tempVal - 50) / 5);
            formattedStats[key] = {
                label: statNameMap[key] || key,
                temp: tempVal,
                pot: data.potential ?? data.pot ?? 0,
                basicBonus,
                racial: data.racial_bonus ?? data.racial ?? 0,
                special: data.special_bonus ?? data.special ?? 0,
                total: data.total ?? 0,
                isDeficient
            };
        }

        // ------------------------------------------------------------
        // Legacy RMSS Skill Preparation
        // ------------------------------------------------------------
        if (typeof actor._prepareSkills === "function") {
            actor._prepareSkills();
        }

        // ------------------------------------------------------------
        // Derived Context
        // ------------------------------------------------------------
        const getBonus = (k) => {
            // Try exact, uppercase, and title-case keys
            const variants = [k, k.toUpperCase(), k.charAt(0).toUpperCase() + k.slice(1).toLowerCase()];
            for (const v of variants) {
                if (formattedStats[v]?.basicBonus) return formattedStats[v].basicBonus;
            }
            // Fallback: search case-insensitively
            const found = Object.entries(formattedStats).find(([key]) => key.toUpperCase() === k.toUpperCase());
            return found ? found[1].basicBonus ?? 0 : 0;
        };

        const manualRes = system.resistance || {};
        const calcResistance = {
            essence: 3 * getBonus("EM") + (manualRes.essence ?? 0),
            channeling: 3 * getBonus("IN") + (manualRes.channeling ?? 0),
            mentalism: 3 * getBonus("PR") + (manualRes.mentalism ?? 0),
            poison: 3 * getBonus("CO") + (manualRes.poison ?? 0),
            disease: 3 * getBonus("CO") + (manualRes.disease ?? 0)
        };
        const derived = {
            stats: formattedStats,
            skills: actor.system?.derived?.skills || system.skills || {},
            categories: system.categories || [],
            initiative: system.attributes?.initiative?.value || 0,
            proficiency: system.attributes?.proficiency?.value || 0,
            resistance: calcResistance,
            wealth: {
                // Coins are whole numbers. Floor (never round) so any
                // legacy fractional residue displays as whole coins:
                // 3.8999... cp is 3 cp, not 4.
                pp: Math.floor(Number(system.wealth?.pp) || 0),
                gp: Math.floor(Number(system.wealth?.gp) || 0),
                sp: Math.floor(Number(system.wealth?.sp) || 0),
                cp: Math.floor(Number(system.wealth?.cp) || 0)
            }
        };

        // ------------------------------------------------------------
        // Status & Hits Calculations (RMSS formulas)
        // ------------------------------------------------------------
        const coBonus = getBonus("CO");

        // Concussion Hits — RMSS §3.8 total, derived in prepareDerivedData
        // from system.hits.base: base + round(base × CO bonus / 100).
        const hitsMax = Number(system.hits?.max) || 0;

        // Exhaustion Points = 40 + (3 × Co bonus)
        const exhaustionMax = 40 + (3 * coBonus);

        // Base Movement Rate — RMSS §7.2.1 (chart + racial + armor + stride + encumbrance).
        // Replaces the earlier 50 + (3 × Qu bonus) house formula.
        const baseMoveRate = system.movement?.baseRate ?? "—";

        const statusData = {
            hits: {
                max: hitsMax,
                value: system.hits?.value ?? 0,
                // Display remaining like Mana (2026-12-29 ruling):
                // stored value is concussion hits TAKEN.
                remaining: hitsMax - (Number(system.hits?.value) || 0),
                stun: system.hits?.stun ?? 0,
                bleeding: system.hits?.bleeding ?? 0
            },
            exhaustion: {
                max: exhaustionMax,
                value: system.exhaustion?.value ?? exhaustionMax
            },
            encumbrance: {
                bwa: system.encumbrance?.bwa ?? "—",
                load: system.encumbrance?.load ?? "—",
                penalty: system.encumbrance?.penalty ?? 0,
                moveRate: baseMoveRate
            }
        };

        // ------------------------------------------------------------
        // RMSS Skills: the actor's skill items (e.g. granted by the
        // character-creation wizard's two-pass development system).
        // ------------------------------------------------------------
        const skillModels = (actor.items?.contents ?? [])
            .filter(i => i?.type === "skill")
            .map(item => {
                const sys = item.system ?? {};
                return {
                    id: item.id,
                    name: item.name,
                    category: sys.category || "",
                    cost: sys.cost || "—",
                    ranks: Number(sys.ranks) || 0,
                    rankBonus: Number(sys.rankBonus) || 0,
                    totalBonus: Number(sys.bonus) || 0
                };
            })
            .sort((a, b) => a.name.localeCompare(b.name));

        // ------------------------------------------------------------
        // AA Advancement Context
        // ------------------------------------------------------------
        // Stage 5: AA catalog loads deferred past ready; if this sheet
        // opened before it landed, wait for it (resolves immediately
        // once loaded, and never rejects).
        try { await game?.eqrmss?.aasReady; } catch (e) { /* fail-soft: empty AA tab */ }
        const aaState = EQRMSSAAAdvancement.getAAState(actor);
        const aaContext = {
            points: aaState.points,
            spent: aaState.spent,
            isGM: game?.user?.isGM ?? false,
            purchased: EQRMSSAAAdvancement.getPurchasedAAs(actor),
            available: []
        };
        try {
            aaContext.available = EQRMSSAAAdvancement.getAvailableAAs(actor);
        } catch (err) {
            console.warn("EQRMSS | AA context build failed", err);
        }
        // AA tab display groups (2026-10-08): available AAs grouped like
        // the spell tab's functional categories (General, Archetype,
        // Class, Special, Focus, Clickies, Tradeskill). Empty groups are
        // omitted; rows are numbered within each group by the template.
        aaContext.groups = EQRMSSAAAdvancement.AA_DISPLAY_GROUPS
            .map(groupName => {
                const items = aaContext.available.filter(
                    a => (a.displayGroup ?? "General") === groupName
                );
                return { name: groupName, count: items.length, items };
            })
            .filter(g => g.count > 0);

        // ------------------------------------------------------------
        // Logs / XP Context
        // ------------------------------------------------------------
        const logEntries = Array.isArray(system.logs?.entries) ? system.logs.entries : [];
        const totalXp = Number(system.logs?.xp ?? 0);
        const actorLevel = Math.max(1, Math.floor(Number(
            system?.attributes?.level?.value ?? system?.level ?? 1
        ) || 1));
        // XP progress (lazy import to avoid cycles; fail-open).
        let xpProgress = null;
        try {
            const { xpForLevel, xpToNextLevel } = await import("../../progression/xp-engine.js");
            const floor = xpForLevel(actorLevel);
            const needed = xpToNextLevel(actorLevel);
            xpProgress = needed > 0 ? {
                level: actorLevel,
                intoLevel: Math.max(0, totalXp - floor),
                needed,
                pct: Math.min(100, Math.round(100 * Math.max(0, totalXp - floor) / needed))
            } : { level: actorLevel, intoLevel: 0, needed: 0, pct: 100 };
        } catch (e) { /* fail-open */ }
        const logsContext = {
            xp: totalXp,
            entries: logEntries,
            isGM: game?.user?.isGM ?? false,
            today: new Date().toISOString().slice(0, 10),
            xpProgress
        };

        return {
            ...context,
            isGM: game?.user?.isGM ?? false,
            actor,
            system: {
                ...system,
                combat,
                hits: statusData.hits,
                exhaustion: statusData.exhaustion,
                encumbrance: statusData.encumbrance
            },
            derived,
            skills: skillModels,
            readiedWeapons,

            playerskill: actor.system?.derived?.skills || system.skills || {},
            progression: {
                ...(context.progression ?? {}),
                ...progressionData
            },
            aa: aaContext,
            paperDoll: buildPaperDoll(actor),
            headerPortrait: headerPortrait(actor),
            logs: logsContext
        };
    }

    // ------------------------------------------------------------
    // Render + Skill Engine Bindings
    // (Tab switching is handled by EQRMSSActorTabsHelper via super._onRender)
    // ------------------------------------------------------------
    async _onRender(context, options) {
        await super._onRender(context, options);

        const html = this.element;

        // Hover cards (2026-10-12): viewport-safe positioning for
        // .cardtip popups so they are not clipped by tab panels.
        activateCardtips(html);
        html.querySelectorAll(".skill-category-toggle").forEach(el => el.addEventListener("click", ev => {
            ev.preventDefault(); ev.stopPropagation();
            const header = el.closest(".skill-category-header");
            const body = header?.parentElement?.querySelector(".skill-category-body");
            const icon = el.querySelector(".toggle-icon");
            if (header && body) {
                const isCollapsed = body.classList.toggle("collapsed");
                header.classList.toggle("collapsed", isCollapsed);
                if (icon) icon.textContent = isCollapsed ? "▸" : "▾";
            }
        }));

        // ------------------------------------------------------------
        // Skill Roll Buttons (RMSS skill items)
        // ------------------------------------------------------------
        html.querySelectorAll(".skill-roll").forEach(el => el.addEventListener("click", ev => {
            const itemId = ev.currentTarget.dataset.itemId;
            this._onSkillRoll(itemId);
        }));

        // Undeveloped skills roll untrained (2026-10-28): no item exists
        // yet, so the roll is built from the catalog entry at the
        // unskilled rank bonus.
        html.querySelectorAll(".skill-roll-catalog").forEach(el => el.addEventListener("click", ev => {
            const skillId = ev.currentTarget.dataset.skillId;
            this._onCatalogSkillRoll(skillId);
        }));

        // ------------------------------------------------------------
        // Skills Tab: Tradeskill Combine (2026-10-14)
        // ------------------------------------------------------------
        html.querySelectorAll(".skill-combine").forEach(el => el.addEventListener("click", ev => {
            const skillId = ev.currentTarget.dataset.skillId;
            this._onTradeskillCombine(skillId);
        }));

        // ------------------------------------------------------------
        // Combat Tab: Weapon Attack Rolls (RMSS §6.2–6.4)
        // ------------------------------------------------------------
        html.querySelectorAll(".attack-roll").forEach(el => el.addEventListener("click", ev => {
            const itemId = ev.currentTarget.dataset.itemId;
            this._onAttackRoll(itemId);
        }));

        // ------------------------------------------------------------
        // Spells Tab: cast a spell (EQ mana; RMSS resolution)
        // ------------------------------------------------------------
        // ------------------------------------------------------------
        // Spells Tab: Toggle ready spell (out of combat only).
        // Ready spells cast without the ESF short-preparation penalty.
        // ------------------------------------------------------------
        html.querySelectorAll(".toggle-ready").forEach(el => el.addEventListener("click", async ev => {
            ev.preventDefault();
            const actor = this.actor;
            const inCombat = (globalThis.game?.combat?.combatants ?? [])
                .some(c => c.actor?.id === actor.id);
            if (inCombat) {
                ui.notifications?.warn(`${actor.name} cannot change ready spells during combat. Exit combat first.`);
                return;
            }
            const spellId = ev.currentTarget.dataset.itemId;
            const readySpells = Array.isArray(actor.system?.status?.readySpells)
                ? [...actor.system.status.readySpells] : [];
            const readyMax = 8 + (Number(actor.system?.status?.readySlotsBonus) || 0);
            const idx = readySpells.indexOf(spellId);
            if (idx >= 0) {
                readySpells.splice(idx, 1);
                ui.notifications?.info(`Removed from ready spells.`);
            } else {
                if (readySpells.length >= readyMax) {
                    ui.notifications?.warn(`Ready spell slots full (${readyMax}). Remove one first.`);
                    return;
                }
                readySpells.push(spellId);
                const item = actor.items.get(spellId);
                ui.notifications?.info(`${item?.name ?? "Spell"} is now ready.`);
            }
            await actor.update({ "system.status.readySpells": readySpells });
            await this.render();
        }));

        html.querySelectorAll(".clear-ready").forEach(el => el.addEventListener("click", async ev => {
            ev.preventDefault();
            const actor = this.actor;
            const inCombat = (globalThis.game?.combat?.combatants ?? [])
                .some(c => c.actor?.id === actor.id);
            if (inCombat) {
                ui.notifications?.warn(`${actor.name} cannot change ready spells during combat. Exit combat first.`);
                return;
            }
            const readySpells = Array.isArray(actor.system?.status?.readySpells)
                ? [...actor.system.status.readySpells] : [];
            if (!readySpells.length) return;
            await actor.update({ "system.status.readySpells": [] });
            ui.notifications?.info(`Cleared ${readySpells.length} readied spell(s).`);
            await this.render();
        }));

        // Stop All Songs (2026-10-14): stops every song in the twist playlist.
        html.querySelectorAll(".stop-all-songs").forEach(el => el.addEventListener("click", async ev => {
            ev.preventDefault();
            const actor = this.actor;
            const playlist = Array.isArray(actor.system?.status?.songPlaylist)
                ? [...actor.system.status.songPlaylist] : [];
            if (!playlist.length) return;
            // Deactivate each song item
            for (const songId of playlist) {
                const song = actor.items?.get?.(songId);
                if (song) {
                    try { await song.update({ "system.active": false }); } catch {}
                }
            }
            await actor.update({ "system.status.songPlaylist": [] });
            ui.notifications?.info(`Stopped ${playlist.length} song(s).`);
            await this.render();
        }));

        html.querySelectorAll(".cast-spell").forEach(el => el.addEventListener("click", async ev => {
            const btn = ev.currentTarget;
            const spellId = btn.dataset.itemId;
            // Guard against double-declaration while the backend is slow:
            // the button disables immediately, and a pending-set on the
            // sheet survives re-renders (which replace the button node).
            if (this._pendingCasts?.has(spellId)) return;
            const item = this.actor.items.get(spellId);
            if (!item) return;
            (this._pendingCasts ??= new Set()).add(spellId);
            btn.disabled = true;
            const origText = btn.textContent;
            btn.textContent = "Casting...";
            try {
                const { castSpell } = await import("../../spells/cast-spell.js");
                await castSpell(this.actor, item);
            } catch (e) {
                console.error("EQRMSS | Cast spell failed", e);
                ui.notifications.error(`Cast failed: ${e.message}`);
            } finally {
                this._pendingCasts?.delete(spellId);
                if (btn.isConnected) {
                    btn.disabled = false;
                    btn.textContent = origText;
                }
            }
        }));

        // ------------------------------------------------------------
        // Combat Tab: Parry declarations (OB/DB split, Arms Law §4.3)
        // ------------------------------------------------------------
        html.querySelectorAll(".parry-declare").forEach(el => el.addEventListener("click", ev => {
            const itemId = ev.currentTarget.dataset.itemId;
            this._onParryDeclare(itemId);
        }));
        html.querySelectorAll(".missile-parry-declare").forEach(el => el.addEventListener("click", ev => {
            const itemId = ev.currentTarget.dataset.itemId;
            this._onMissileParryDeclare(itemId);
        }));
        html.querySelectorAll(".cqc-toggle").forEach(el => el.addEventListener("click", ev => {
            ev.preventDefault();
            this._onCQCToggle();
        }));
        html.querySelectorAll(".cauterize-wound").forEach(el => el.addEventListener("click", ev => {
            ev.preventDefault();
            this._onCauterize();
        }));
        // Rest & Recovery (out of combat): restore mana and
        // exhaustion points to full (user ruling 2026-10-05).
        html.querySelectorAll(".rest-recover").forEach(el => el.addEventListener("click", async ev => {
            ev.preventDefault();
            const actor = this.actor;
            const inCombat = (game.combat?.combatants ?? []).some?.(c => c.actor?.id === actor.id);
            if (inCombat) {
                ui.notifications?.warn(`${actor.name} cannot rest while in combat.`);
                return;
            }
            const manaMax = Number(actor.system?.derived?.manaMax)
                || Number(actor.system?.attributes?.mana?.max) || 0;
            const exMax = exhaustionMaxFor(actor);
            const updates = {};
            if (manaMax > 0) updates["system.attributes.mana.value"] = manaMax;
            updates["system.exhaustion.value"] = exMax;
            updates["system.exhaustion.max"] = exMax;
            if (actor.system?.status?.exhausted) updates["system.status.exhausted"] = false;
            if (actor.system?.status?.subdueDoubled) updates["system.status.subdueDoubled"] = false;
            await actor.update(updates);
            // Era Capstones (2026-10-09): refresh combat + rest tier capstones on rest.
            try {
                const { refreshCapstones } = await import("../../combat/capstones.js");
                const result = await refreshCapstones(actor, "rest");
                if (result.refreshed > 0) {
                    console.log(`EQRMSS | Rest refreshed ${result.refreshed} capstones for ${actor.name}`);
                }
            } catch (e) { console.error("EQRMSS | capstone refresh on rest failed", e); }
            await ChatMessage.create({
                speaker: ChatMessage.getSpeaker({ actor }),
                content: `<p><em>${actor.name} rests — mana and exhaustion restored.</em></p>`
            });
        }));
        html.querySelectorAll(".stance-select").forEach(el => el.addEventListener("change", ev => {
            this.actor.update({ "system.status.stance": ev.currentTarget.value || "" });
        }));
        html.querySelectorAll(".attack-speed-select").forEach(el => el.addEventListener("change", ev => {
            this.actor.update({ "system.status.attackSpeed": ev.currentTarget.value || "" });
        }));
        html.querySelectorAll(".subdue-toggle").forEach(el => el.addEventListener("change", ev => {
            this.actor.update({ "system.status.subduing": !!ev.currentTarget.checked });
        }));
        html.querySelectorAll(".rac-select").forEach(el => el.addEventListener("change", ev => {
            const key = ev.currentTarget.dataset.key;
            if (!["height", "width", "weaponSpace"].includes(key)) return;
            this.actor.update({ [`system.status.restrictedArea.${key}`]: ev.currentTarget.value || "" });
        }));

        // Situational modifiers (§4.2): declared per combatant.
        html.querySelectorAll(".sit-select").forEach(el => el.addEventListener("change", ev => {
            const key = ev.currentTarget.dataset.key;
            if (!["charge", "ground", "weaponLength", "advance", "foesAlone", "alliesOnFoe"].includes(key)) return;
            this.actor.update({ [`system.status.situational.${key}`]: ev.currentTarget.value || "" });
        }));
        html.querySelectorAll(".sit-check").forEach(el => el.addEventListener("change", ev => {
            const key = ev.currentTarget.dataset.key;
            if (!["opportunity", "unstableGround", "temperature", "brawlScuffle"].includes(key)) return;
            this.actor.update({ [`system.status.situational.${key}`]: !!ev.currentTarget.checked });
        }));
        html.querySelectorAll(".unbalanced-toggle").forEach(el => el.addEventListener("change", ev => {
            this.actor.update({ "system.status.unbalanced": !!ev.currentTarget.checked });
        }));

        // Damage by Location (§4.15): attacker toggle + structural damage edits.
        html.querySelectorAll(".hitloc-toggle").forEach(el => el.addEventListener("change", ev => {
            this.actor.update({ "system.status.useHitLocations": !!ev.currentTarget.checked });
        }));
        html.querySelectorAll(".structural-input").forEach(el => el.addEventListener("change", ev => {
            const key = ev.currentTarget.dataset.key;
            if (!key) return;
            this.actor.update({ [`system.status.structural.${key}`]: Math.max(0, Number(ev.currentTarget.value) || 0) });
        }));

        // Shield formation (§5.6): GM-declared flank shields feeding DB.
        html.querySelectorAll(".formation-shield").forEach(el => el.addEventListener("change", ev => {
            const side = ev.currentTarget.dataset.side;
            if (side !== "left" && side !== "right") return;
            const key = side === "left" ? "system.combat.formationLeft" : "system.combat.formationRight";
            this.actor.update({ [key]: ev.currentTarget.value || "" });
        }));

        // ------------------------------------------------------------
        // Combat Tab: Initiative (RMSS §6.1)
        // ------------------------------------------------------------
        html.querySelectorAll(".initiative-roll").forEach(el => el.addEventListener("click", () => {
            this._onInitiativeRoll();
        }));

        // ------------------------------------------------------------
        // Equipment Location Changes
        // ------------------------------------------------------------
        html.querySelectorAll(".item-location").forEach(el => el.addEventListener("change", ev => {
            const itemId = ev.currentTarget.dataset.itemId;
            const newLocation = ev.currentTarget.value;
            this._onItemLocationChange(itemId, newLocation);
        }));

        // ------------------------------------------------------------
        // Open item sheet when clicking an item name in Equipment
        // ------------------------------------------------------------
        html.querySelectorAll(".item-open").forEach(el => {
            el.addEventListener("click", ev => {
                ev.preventDefault();
                const itemId = el.dataset.itemId;
                const item = this.actor.items.get(itemId);
                if (item) item.sheet.render(true);
            });
        });

        // ------------------------------------------------------------
        // Clicky ("Use") buttons on Equipment rows fire the item's
        // triggered effect against the current targets (or self)
        // ------------------------------------------------------------
        html.querySelectorAll(".item-clicky").forEach(el => {
            el.addEventListener("click", async ev => {
                ev.preventDefault();
                ev.stopPropagation();
                const itemId = el.dataset.itemId;
                const item = this.actor?.items?.get(itemId);
                if (!item) return;
                try {
                    const eng = game?.eqrmss?.itemEffects;
                    if (!eng?.activateClicky) {
                        ui.notifications.warn("Item effects engine not loaded yet.");
                        return;
                    }
                    await eng.activateClicky({ item });
                } catch (e) { console.error("EQRMSS | clicky use failed", e); }
            });
        });

        // ------------------------------------------------------------
        // AA card search filter (2026-10-12): live name filter over
        // .aa-card elements, no re-render so the input keeps focus.
        // Query is preserved on the sheet across re-renders.
        // ------------------------------------------------------------
        const aaSearch = html.querySelector(".aa-search");
        if (aaSearch) {
            if (this._aaFilter) {
                aaSearch.value = this._aaFilter;
                filterAACards(html, this._aaFilter);
            }
            aaSearch.addEventListener("input", ev => {
                this._aaFilter = ev.target.value.trim().toLowerCase();
                filterAACards(html, this._aaFilter);
            });
        }

        // ------------------------------------------------------------
        // Manual Drag & Drop binding (V13 ApplicationV2)
        // Use a flag to prevent duplicate bindings on re-render
        // ------------------------------------------------------------
        if (!this._dropBound) {
            html.addEventListener("dragover", ev => ev.preventDefault());
            html.addEventListener("drop", ev => this._onDrop(ev));
            this._dropBound = true;
        }
    }

    // ------------------------------------------------------------
    // Drag & Drop - Handle dropped items
    // ------------------------------------------------------------
    async _onDrop(event) {
        event.preventDefault();
        console.log("EQRMSS | Drop event received");
        const actor = this.document;
        if (!actor) return;

        try {
            const data = this._getDropData(event);
            console.log("EQRMSS | Drop data:", data);
            if (!data) {
                console.warn("EQRMSS | Drop ignored: could not read drag data from the drop event.");
                return;
            }

            // Catalog drag (player guide journal): the payload names
            // a catalog entry, not a world Item — add it through the
            // catalog path (lands in the pack, stacks when possible).
            if (data.type === "EQRMSSCatalogItem" && data.id) {
                const { addCatalogItemToActor } = await import("../../utils/inventory/catalog-picker.js");
                await addCatalogItemToActor(actor, String(data.id));
                return;
            }

            // Handle Item drops
            if (data.type === "Item") {
                const item = await fromUuid(data.uuid);
                if (!item) {
                    console.warn("EQRMSS | Drop ignored: could not resolve", data.uuid);
                    return;
                }

                // If dropping from another actor, create a copy on this actor
                if (item.parent !== actor) {
                    const itemData = item.toObject();
                    // Default location to pack for new items
                    if (!itemData.system.location) {
                        itemData.system.location = "pack";
                    }
                    await actor.createEmbeddedDocuments("Item", [itemData]);
                    ui.notifications.info(`${item.name} added to inventory.`);
                }
                return;
            }

            // Fall back to default handling for other types
            await super._onDrop?.(event);
        } catch (err) {
            console.warn("EQRMSS | Drop failed", err);
        }
    }

    // ------------------------------------------------------------
    // Read drag data with fallbacks across Foundry versions.
    // V13 AppV2:  foundry.applications.ux.TextEditor.implementation.getDragEventData
    // Legacy:     global TextEditor.getDragEventData
    // Last resort: raw dataTransfer payload set by the drag source.
    // ------------------------------------------------------------
    _getDropData(event) {
        try {
            const te = foundry?.applications?.ux?.TextEditor?.implementation;
            if (te?.getDragEventData) return te.getDragEventData(event);
        } catch (err) { /* fall through to next method */ }
        try {
            if (typeof TextEditor !== "undefined" && TextEditor?.getDragEventData) {
                return TextEditor.getDragEventData(event);
            }
        } catch (err) { /* fall through to next method */ }
        try {
            const raw = event?.dataTransfer?.getData("text/plain");
            if (raw) return JSON.parse(raw);
        } catch (err) { /* no readable drag data */ }
        return null;
    }

    // ------------------------------------------------------------
    // Equipment Location Change Handler
    // ------------------------------------------------------------
    async _onItemLocationChange(itemId, newLocation) {
        const actor = this.document;
        if (!actor || !itemId) return;

        const item = actor.items.get(itemId);
        if (!item) return;

        if (newLocation === "ground") {
            // Dropped - remove from inventory
            const confirm = await foundry.applications.api.DialogV2.confirm({
                window: { title: "Drop Item" },
                content: `<p>Drop <strong>${item.name}</strong> on the ground? It will be removed from your inventory.</p>`
            });
            if (confirm) {
                await item.delete();
                ui.notifications.info(`${item.name} dropped.`);
            } else {
                // Revert dropdown
                await this.render();
            }
        } else {
            // Equipped or Pack - update location
            if (newLocation === "equipped") {
                // Enforce equipment restrictions before equipping.
                const {
                    checkSlotAvailable,
                    checkArmorAllowedForClass,
                    warnBlocked,
                } = await import("../../utils/equipment/equipment-restrictions.js");

                // Slot capacity: one item per slot (ears/fingers/wrists excepted).
                const slotCheck = checkSlotAvailable(actor, item);
                if (!slotCheck.ok) {
                    warnBlocked(slotCheck.message);
                    await this.render(); // revert dropdown
                    return;
                }

                // Armor proficiency: class must be able to wear this category.
                if (item.type === "armor") {
                    const armorCheck = checkArmorAllowedForClass(actor, item);
                    if (!armorCheck.ok) {
                        warnBlocked(armorCheck.message);
                        await this.render(); // revert dropdown
                        return;
                    }
                }

                // Taking it out of any container — it's now worn/held.
                await item.update({ "system.location": newLocation, "system.containerId": "" });
                ui.notifications.info(`${item.name} equipped.`);
                // Equipment bonuses apply automatically: calculateArmorAndDefenses
                // derives armorType, maneuver penalties, and shield DB from
                // equipped items on the next prepare.
                return;
            }
            if (newLocation === "pack") {
                if (item.type === "container") {
                    // Stored (inactive) container — just set location, don't auto-nest.
                    await item.update({ "system.location": newLocation });
                    return;
                }
                // Store in the active container (the one set to Pack).
                const activeContainer = actor.items.find(i =>
                    i.type === "container" &&
                    i.system?.location === "equipped" &&
                    i.id !== item.id
                );
                if (!activeContainer) {
                    ui.notifications.warn("No active Pack — set a container to Pack first.");
                    await this.render(); // revert dropdown
                    return;
                }
                const { storeItemInContainer } = await import("../../utils/inventory/container-storage.js");
                const res = await storeItemInContainer(actor, item.id, activeContainer.id);
                if (!res.ok) {
                    ui.notifications.warn(`Cannot store: ${res.reason}`);
                    await this.render(); // revert dropdown
                    return;
                }
                await item.update({ "system.location": newLocation });
                ui.notifications.info(`${item.name} stored in ${activeContainer.name}.`);
                return;
            }
            await item.update({ "system.location": newLocation });
        }
    }

    // ------------------------------------------------------------
    // Level Up
    // ------------------------------------------------------------
    async levelUp() {
        const actor = this.document;
        if (!actor) return;

        const levelCap = EQRMSSExpansionManager.getLevelCap();

        if (currentLevel(actor) + 1 > levelCap) {
            ui.notifications.warn(
                `EQRMSS | Maximum level reached (${levelCap}, ${EQRMSSExpansionManager.getActiveExpansionName()})`
            );
            return;
        }

        // Route through the XP engine so DP + tradeskill points are granted.
        const summary = await applyLevelUp(actor);

        ui.notifications.info(
            `${actor.name} advanced to level ${summary.to}! (+${summary.dp} DP, +${summary.tradeskillPoints} tradeskill points)`
        );
        await this.render();
    }

    // ------------------------------------------------------------
    // AA Advancement
    // ------------------------------------------------------------
    async purchaseAA(event, target) {
        event.preventDefault();
        const actor = this.document;
        if (!actor) return;

        const aaId = target?.dataset?.aaId;
        if (!aaId) return;

        await EQRMSSAAAdvancement.purchaseRank(actor, aaId);
        await this.render();
    }

    // ------------------------------------------------------------
    // AA Activation (2026-10-19): Activate button for purchased
    // activated AAs. Origin teleports to home town (Gate mechanics,
    // home city instead of bind point). Others post a placeholder
    // until their effects are wired.
    // ------------------------------------------------------------
    async activateAA(event, target) {
        event.preventDefault();
        const actor = this.document;
        if (!actor) return;

        const aaId = target?.dataset?.aaId;
        if (!aaId) return;

        // Cannibalization: HP -> mana (user ruling 2026-10-19)
        if (aaId === "aa-cannibalization") {
            const rank = EQRMSSAAAdvancement.getPurchasedRank(actor, aaId);
            const ratio = cannibalizeAARatio(rank);
            const res = await applyCannibalize(actor, ratio, `Cannibalization ${rank}`);
            if (!res.ok) {
                ui.notifications?.warn(`EQRMSS | ${res.reason}`);
                return;
            }
            await ChatMessage.create({
                speaker: ChatMessage.getSpeaker({ actor }),
                content: res.note
            });
            return;
        }

        // Origin: Gate to home town center
        if (aaId === "aa-origin") {
            const homeTown = actor.system?.fixed_info?.home_town;
            if (!homeTown) {
                ui.notifications?.warn("EQRMSS | No home town set for this character.");
                return;
            }
            // Try to find the home town as a teleport destination
            const dest = await getDestination(homeTown);
            if (!dest) {
                const msg = `<p><em>${actor.name} calls upon their Origins, but "${homeTown}" is not configured as a teleport destination. GM: add it to module/data/teleports/destinations.json or bind a scene.</em></p>`;
                ChatMessage.create({ content: msg, speaker: ChatMessage.getSpeaker({ actor }) });
                return;
            }
            const note = await teleportActor(actor, homeTown, "Origin");
            if (note) {
                ChatMessage.create({ content: note, speaker: ChatMessage.getSpeaker({ actor }) });
            }
            return;
        }

        // Generic "Cast: X" AAs (2026-10-20): when the purchased
        // rank's Cast name resolves to a catalog spell, cast it
        // free and instant (AA abilities carry no mana cost).
        try {
            const aaDef = game.eqrmss?.aas?.byId?.get?.(aaId);
            const rank = EQRMSSAAAdvancement.getPurchasedRank(actor, aaId);
            const rankDef = aaDef?.system?.ranks?.[Math.max(0, rank - 1)];
            const castFx = (rankDef?.effects ?? []).map(e => String(e))
                .find(e => /^Cast:\s*/i.test(e));
            if (castFx) {
                const castName = castFx.replace(/^Cast:\s*/i, "").trim();
                const lvl = Number(actor.system?.attributes?.level?.value)
                    || Number(actor.system?.character?.level) || 999;
                const spell = resolveAACastSpell(castName, lvl);
                if (spell) {
                    const { castSpell } = await import("../../spells/cast-spell.js");
                    const free = foundry.utils.deepClone(spell);
                    if (free.system) { free.system.manaCost = 0; free.system.castTime = 0; }
                    await castSpell(actor, free);
                    return;
                }
            }
        } catch (e) { console.warn("EQRMSS | AA cast resolution failed:", e); }

        // Other activated AAs: placeholder until wired
        const aaName = target?.dataset?.aaName ?? aaId;
        const msg = `<p><em>${actor.name} activates ${aaName} — effect not yet implemented.</em></p>`;
        ChatMessage.create({ content: msg, speaker: ChatMessage.getSpeaker({ actor }) });
    }

    // ------------------------------------------------------------
    // AA description expander (2026-10-08): toggles the details
    // div without re-rendering, so scroll position and other
    // expanders stay put. Collapsed by default for performance
    // with hundreds of rows.
    // ------------------------------------------------------------
    // ------------------------------------------------------------
    // Hate List GM Controls (2026-10-19): manual add/remove of hate.
    // Referential only — no mechanical effects.
    // ------------------------------------------------------------
    async adjustHate(event, target) {
        event.preventDefault();
        if (!game?.user?.isGM) return;
        const actor = this.document;
        if (!actor) return;
        const attackerId = target?.dataset?.attackerId;
        const field = target?.dataset?.field;
        const amount = Number(target?.dataset?.amount) || 0;
        if (!attackerId || !field) return;
        const deltas = { damage: 0, debuffs: 0, heal: 0 };
        if (field in deltas) deltas[field] = amount;
        await adjustAggro(actor, attackerId, deltas);
        await this.render();
    }

    async removeHate(event, target) {
        event.preventDefault();
        if (!game?.user?.isGM) return;
        const actor = this.document;
        if (!actor) return;
        const attackerId = target?.dataset?.attackerId;
        if (!attackerId) return;
        await clearAggro(actor, attackerId);
        await this.render();
    }

    async clearHateList(event, target) {
        event.preventDefault();
        if (!game?.user?.isGM) return;
        const actor = this.document;
        if (!actor) return;
        await clearAllAggro(actor);
        await this.render();
    }

    toggleAA(event, target) {
        event.preventDefault();
        const aaId = target?.dataset?.aaId;
        if (!aaId) return;

        const root = this.element ?? document;
        // CSS.escape handles AA IDs with special characters.
        const details = root.querySelector(
            `[data-aa-details="${CSS.escape(aaId)}"]`
        );
        if (!details) return;

        const isHidden = details.classList.toggle("is-hidden");
        // Update all toggle buttons for this AA (purchased + available lists).
        const buttons = root.querySelectorAll(
            `.aa-toggle[data-aa-id="${CSS.escape(aaId)}"]`
        );
        buttons.forEach(btn => {
            btn.textContent = isHidden ? "▸" : "▾";
            btn.title = isHidden ? "Show details" : "Hide details";
        });
    }

    // AA display-group expander (2026-10-08): toggles the group's
    // AA list without re-rendering, so scroll position and other
    // expanders stay put. Groups default to expanded.
    // ------------------------------------------------------------
    toggleAAGroup(event, target) {
        event.preventDefault();
        const groupName = target?.dataset?.group;
        if (!groupName) return;

        const root = this.element ?? document;
        const list = root.querySelector(
            `[data-aa-group-list="${CSS.escape(groupName)}"]`
        );
        if (!list) return;

        const isHidden = list.classList.toggle("is-hidden");
        target.textContent = isHidden ? "▸" : "▾";
        target.title = isHidden
            ? `Expand ${groupName}`
            : `Collapse ${groupName}`;
    }

    // AA display groups: expand/collapse all (2026-10-08). Direct DOM
    // toggling like toggleAAGroup — no re-render, no scroll jump.
    // ------------------------------------------------------------
    expandAllAAGroups(event, target) {
        event.preventDefault();
        const root = this.element ?? document;
        root.querySelectorAll('[data-aa-group-list]').forEach(list =>
            list.classList.remove("is-hidden")
        );
        root.querySelectorAll(".aa-group-toggle").forEach(btn => {
            btn.textContent = "▾";
            btn.title = `Collapse ${btn.dataset.group}`;
        });
    }

    collapseAllAAGroups(event, target) {
        event.preventDefault();
        const root = this.element ?? document;
        root.querySelectorAll('[data-aa-group-list]').forEach(list =>
            list.classList.add("is-hidden")
        );
        root.querySelectorAll(".aa-group-toggle").forEach(btn => {
            btn.textContent = "▸";
            btn.title = `Expand ${btn.dataset.group}`;
        });
    }

    async grantAAPoints(event, target) {
        event.preventDefault();
        const actor = this.document;
        if (!actor) return;

        if (!game?.user?.isGM) {
            ui.notifications.warn("EQRMSS | Only the GM can grant AA points.");
            return;
        }

        const input = this.element?.querySelector?.('[name="aaGrantAmount"]');
        const amount = Math.floor(Number(input?.value));

        const result = await EQRMSSAAAdvancement.grantPoints(actor, amount, {
            reason: "GM grant"
        });

        if (!result.ok) {
            ui.notifications.warn(`EQRMSS | ${result.reason}`);
            return;
        }

        await this.render();
    }

    // ------------------------------------------------------------
    // Logs / XP
    // ------------------------------------------------------------
    async awardXP(event, target) {
        event.preventDefault();
        const actor = this.document;
        if (!actor) return;

        if (!game?.user?.isGM) {
            ui.notifications.warn("EQRMSS | Only the GM can award XP.");
            return;
        }

        const input = this.element?.querySelector?.('[name="xpAwardAmount"]');
        const amount = Math.floor(Number(input?.value));
        if (!amount || amount < 1) {
            ui.notifications.warn("EQRMSS | Enter a positive XP amount.");
            return;
        }

        const currentXP = actor.system?.logs?.xp ?? 0;
        const entries = Array.isArray(actor.system?.logs?.entries)
            ? [...actor.system.logs.entries]
            : [];
        entries.push({
            date: new Date().toISOString().slice(0, 10),
            xp: amount,
            notes: "XP award"
        });

        await actor.update({
            "system.logs.xp": currentXP + amount,
            "system.logs.entries": entries
        });
        ui.notifications.info(`EQRMSS | Awarded ${amount} XP.`);
        // Organic level-up: check thresholds and apply any earned levels.
        await checkAndApplyLevelUps(actor);
        // Pet XP share (2026-11-06): the active companion earns 50%.
        try {
            const { shareXpWithActivePet } = await import("../../spells/pets/pet-profile.js");
            await shareXpWithActivePet(actor, amount);
        } catch (e) { /* non-fatal */ }
        await this.render();
    }

    async xpScoreboard(event, target) {
        event.preventDefault();
        if (!game?.user?.isGM) {
            ui.notifications.warn("EQRMSS | Only the GM can use the XP Scoreboard.");
            return;
        }
        try {
            const { XPScoreboardDialog } = await import("../../apps/xp-scoreboard-dialog.js");
            new XPScoreboardDialog(this.actor).render(true);
        } catch (e) {
            console.error("EQRMSS | XP Scoreboard failed", e);
            ui.notifications.error(`XP Scoreboard failed: ${e.message}`);
        }
    }

    async addLogEntry(event, target) {
        event.preventDefault();
        const actor = this.document;
        if (!actor) return;

        const dateInput = this.element?.querySelector?.('[name="logEntryDate"]');
        const xpInput = this.element?.querySelector?.('[name="logEntryXP"]');
        const notesInput = this.element?.querySelector?.('[name="logEntryNotes"]');

        const date = dateInput?.value || new Date().toISOString().slice(0, 10);
        const xp = Math.max(0, Math.floor(Number(xpInput?.value) || 0));
        const notes = notesInput?.value?.trim() || "";

        if (!notes && xp === 0) {
            ui.notifications.warn("EQRMSS | Entry needs notes or XP.");
            return;
        }

        const entries = Array.isArray(actor.system?.logs?.entries)
            ? [...actor.system.logs.entries]
            : [];
        entries.push({ date, xp, notes });

        const updates = { "system.logs.entries": entries };
        if (xp > 0) {
            updates["system.logs.xp"] = (actor.system?.logs?.xp ?? 0) + xp;
        }

        await actor.update(updates);
        // Organic level-up if this entry granted XP.
        if (xp > 0) {
            await checkAndApplyLevelUps(actor);
            // Pet XP share (2026-11-06): the active companion earns 50%.
            try {
                const { shareXpWithActivePet } = await import("../../spells/pets/pet-profile.js");
                await shareXpWithActivePet(actor, xp);
            } catch (e) { /* non-fatal */ }
        }
        await this.render();
    }

    // ------------------------------------------------------------
    // Resistance Roll
    // ------------------------------------------------------------
    async rollResistance(event, target) {
        event.preventDefault();

        const resistType = target.dataset.resist;
        const actor = this.document;
        const resistValue = actor.system?.resistance?.[resistType] ?? 0;

        let roll = new Roll(`1d100 + ${resistValue}`);
        await roll.evaluate();

        await roll.toMessage({
            speaker: ChatMessage.getSpeaker({ actor }),
            flavor: `Resistance Roll (${resistType.toUpperCase()})`
        });
    }

    // ------------------------------------------------------------
    // Stat Roll
    // ------------------------------------------------------------
    async rollStat(event, target) {
        event.preventDefault();

        const statKey = target.dataset.stat;
        const statLabel = target.dataset.label || statKey;
        const actor = this.document;
        const statTotal = actor.system?.stats?.[statKey]?.total ?? 0;

        let roll = new Roll(`1d100 + ${statTotal}`);
        await roll.evaluate();

        await roll.toMessage({
            speaker: ChatMessage.getSpeaker({ actor }),
            flavor: `Statistic Roll: ${statLabel}`
        });
    }

    // ------------------------------------------------------------
    // Skill Roll (RMSS skill item: d100 + bonus + difficulty tier modifier)
    // ------------------------------------------------------------
    async _onSkillRoll(itemId) {
        const item = this.actor.items.get(itemId);
        if (!item || item.type !== "skill") {
            ui.notifications.error(`Unknown skill: ${itemId}`);
            return;
        }
        // Skill total (2026-10-24): computed live from the item's ranks —
        // Table 15.2.2 rank bonus plus the item's stat/prof/special
        // components (the same fields the creation wizard stamps). The
        // stored system.bonus goes stale whenever ranks change outside
        // the wizard (sheet Develop/toggle, progression rewards), which
        // left sheet-bought skills rolling at +0.
        const ranks = Number(item.system?.ranks ?? 0);
        const rankBonus = rmssRankBonus(ranks);
        const totalBonus = rankBonus
            + Number(item.system?.statBonus ?? 0)
            + Number(item.system?.profBonus ?? 0)
            + Number(item.system?.specialBonus ?? 0);

        // Pet Bonding Stage 2 (2026-12-02): Shared Senses — while
        // a Soulbound (Tier IV) pet is out and alive, its owner
        // gets +5 Perception. Read live at roll time, in the same
        // spirit as the live skill total above (stored values go
        // stale); nothing is stamped on the actor or the skill.
        let bondBonus = 0;
        try {
            const { isPerceptionSkillKey, sharedSensesBonusFor } = await import("../../spells/pets/pet-profile.js");
            if (isPerceptionSkillKey(item.slug, item.system?.slug, item.name)) {
                bondBonus = sharedSensesBonusFor(this.actor);
            }
        } catch { /* non-fatal */ }
        const bondNote = bondBonus > 0
            ? `\n                <p><strong>Bond:</strong> +${bondBonus} Perception (Soulbound shared senses)</p>`
            : "";

        // General skills roll on the RMSS maneuver difficulty tiers
        // (2026-10-28): the GM sets the difficulty (default Medium);
        // total = d100 + skill bonus + tier modifier, 100+ succeeds.
        const tier = await promptDifficultyTier({ title: `Roll ${item.name}` });
        if (!tier) return;

        const roll = await new Roll("1d100").evaluate();
        const total = roll.total + totalBonus + bondBonus + tier.modifier;
        const outcome = maneuverOutcome(total);

        ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor: this.actor }),
            content: `
                <h2>${item.name}</h2>
                <p><strong>Roll:</strong> ${roll.total} + ${totalBonus + bondBonus} ${formatModifier(tier.modifier)} (${tier.name}) = ${total}</p>
                <p><strong>Bonus:</strong> ${rankBonus >= 0 ? "+" : ""}${rankBonus} rank bonus (${ranks} rank${ranks === 1 ? "" : "s"})</p>${bondNote}
                <p><strong>Difficulty:</strong> ${tier.name} (${formatModifier(tier.modifier)})</p>
                <p><strong>Result:</strong> ${outcome.label}</p>
            `
        });
    }

    // ------------------------------------------------------------
    // Untrained Skill Roll (catalog skill, not yet developed)
    // ------------------------------------------------------------
    async _onCatalogSkillRoll(skillId) {
        const entry = globalThis.CONFIG?.EQRMSS?.skills?.[skillId];
        if (!entry) {
            ui.notifications.error(`Unknown skill: ${skillId}`);
            return;
        }
        // Untrained: 0 ranks at the Table 15.2.2 unskilled bonus; the
        // stat/prof/special components of a not-yet-developed skill are
        // the same zeros a fresh skill item is stamped with.
        const rankBonus = rmssRankBonus(0);
        const totalBonus = rankBonus;

        // Shared Senses (Pet Bonding Stage 2): same live read as
        // the trained roll — a Soulbound pet out lends +5
        // Perception, trained or not.
        let bondBonus = 0;
        try {
            const { isPerceptionSkillKey, sharedSensesBonusFor } = await import("../../spells/pets/pet-profile.js");
            if (isPerceptionSkillKey(skillId, entry.name)) {
                bondBonus = sharedSensesBonusFor(this.actor);
            }
        } catch { /* non-fatal */ }
        const bondNote = bondBonus > 0
            ? `\n                <p><strong>Bond:</strong> +${bondBonus} Perception (Soulbound shared senses)</p>`
            : "";

        const tier = await promptDifficultyTier({ title: `Roll ${entry.name}` });
        if (!tier) return;

        const roll = await new Roll("1d100").evaluate();
        const total = roll.total + totalBonus + bondBonus + tier.modifier;
        const outcome = maneuverOutcome(total);

        ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor: this.actor }),
            content: `
                <h2>${entry.name}</h2>
                <p><strong>Roll:</strong> ${roll.total} + ${totalBonus + bondBonus} ${formatModifier(tier.modifier)} (${tier.name}) = ${total}</p>
                <p><strong>Bonus:</strong> ${rankBonus >= 0 ? "+" : ""}${rankBonus} rank bonus (0 ranks — untrained)</p>${bondNote}
                <p><strong>Difficulty:</strong> ${tier.name} (${formatModifier(tier.modifier)})</p>
                <p><strong>Result:</strong> ${outcome.label}</p>
            `
        });
    }

    async _onTradeskillCombine(skillId) {
        try {
            const { TradeskillCombineDialog } = await import("../../apps/tradeskill-combine-dialog.js");
            new TradeskillCombineDialog(this.actor, skillId).render(true);
        } catch (e) {
            console.error("EQRMSS | Tradeskill dialog failed", e);
            ui.notifications.error(`Tradeskill dialog failed: ${e.message}`);
        }
    }

    async _onInitiativeRoll() {
        try {
            const { rollInitiative } = await import("../../combat/initiative-rolls.js");
            await rollInitiative(this.actor);
        } catch (e) {
            console.error("EQRMSS | Initiative failed", e);
            ui.notifications.error(`Initiative failed: ${e.message}`);
        }
    }

    async _onAttackRoll(itemId) {
        const item = this.actor.items.get(itemId);
        if (!item || item.type !== "weapon") {
            ui.notifications.error(`Unknown weapon: ${itemId}`);
            return;
        }
        try {
            const { rollWeaponAttack } = await import("../../combat/combat-rolls.js");
            await rollWeaponAttack(this.actor, item);
        } catch (e) {
            console.error("EQRMSS | Attack roll failed", e);
            ui.notifications.error(`Attack roll failed: ${e.message}`);
        }
    }

    async _onParryDeclare(itemId) {
        const item = this.actor.items.get(itemId);
        if (!item || item.type !== "weapon") {
            ui.notifications.error(`Unknown weapon: ${itemId}`);
            return;
        }
        try {
            const { declareParry } = await import("../../combat/crit-conditions.js");
            await declareParry(this.actor, item);
        } catch (e) {
            console.error("EQRMSS | Parry declaration failed", e);
            ui.notifications.error(`Parry declaration failed: ${e.message}`);
        }
    }

    async _onMissileParryDeclare(itemId) {
        const item = this.actor.items.get(itemId);
        if (!item || item.type !== "weapon") {
            ui.notifications.error(`Unknown weapon: ${itemId}`);
            return;
        }
        try {
            const { declareMissileParry } = await import("../../combat/crit-conditions.js");
            await declareMissileParry(this.actor, item);
        } catch (e) {
            console.error("EQRMSS | Missile parry declaration failed", e);
            ui.notifications.error(`Missile parry declaration failed: ${e.message}`);
        }
    }

    async _onCQCToggle() {
        try {
            const { declareCloseQuarters } = await import("../../combat/crit-conditions.js");
            await declareCloseQuarters(this.actor);
        } catch (e) {
            console.error("EQRMSS | Close-quarters toggle failed", e);
            ui.notifications.error(`Close-quarters toggle failed: ${e.message}`);
        }
    }

    async _onCauterize() {
        try {
            const { cauterizeWound } = await import("../../combat/cauterize.js");
            await cauterizeWound(this.actor);
        } catch (e) {
            console.error("EQRMSS | Cauterize failed", e);
            ui.notifications.error(`Cauterize failed: ${e.message}`);
        }
    }
}
