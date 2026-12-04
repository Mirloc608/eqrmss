// ============================================================
// EQRMSS Pet Summoning Engine (2026-10-08)
//
// Phase 1+2: Pet templates (derived from creature registry with
// level scaling) + summoning.
//
// User decisions (2026-10-08):
// 1. Pet stats derived from the 358 creature files, scaled by level
// 2. Pet acts on the same initiative turn, AFTER the owner
// 3. One pet limit enforced; swarm pets are DoTs, not pet actors
// 4. (Phase 5) Poof on logout unless persistence AA
// 5. Familiars use the same system, petType "familiar", no combat turn
// 6. Pets can receive heals/buffs as party members
// 7. Beastlord warder IDs decode programmatically; warder levels
//    with the beastlord (class companion, not a summon)
//
// Pet ID formats:
// - Magician: element SUFFIX ("lesser-summoning-air", "aspect-of-fire") ->
//   <element>-elemental (pet level = SPELL level). Excludes monster-summoning-*.
// - Magician servants ("raging-servant", "summon-servant-*") -> earth-elemental
// - Necro: "cavorting-bones", "bone-walk" -> skeleton (pet level = SPELL level)
// - Necro (ID): "PCPetNecS02L008Skel2Ice" -> skeleton, level 8 (decoded from ID)
// - Necro/Shade: "*shade*", "*assassin*", "*shadow*" -> shade
// - Necro/SK: "minion*", undead keywords -> skeleton
// - Wizard: "*blade*", "*sword*" -> animated-armor
// - Aliases: spore -> sporali; companion -> golem; hammer-of-wrath -> animated-armor
// - Shaman: "PCPetShmS07L032WolfGhoRk1" -> wolf, level 32 (decoded from ID)
// - Beastlord: "s02-l008-warder" -> wolf (pet level = BEASTLORD level, levels with owner)
// - Enchanter: "pendrils-animation-pet" -> golem (pet level = SPELL level)
// - Swarm: "swarm-*" -> DoT, NOT a pet actor
// ============================================================

const MODULE_ID = "eqrmss";

/**
 * Decode a Beastlord warder ID: "s02-l008-warder" ->
 * { spellLevel: 2, petLevel: 8 }.
 * The warder levels with the beastlord (class companion).
 */
export function decodeWarderId(petId) {
    const m = /^s(\d+)-l(\d+)-warder$/i.exec(String(petId ?? ""));
    if (!m) return null;
    return { spellLevel: Number(m[1]), petLevel: Number(m[2]) };
}

/**
 * Decode a Shaman pet ID: "PCPetShmS07L032WolfGhoRk1" ->
 * { spellLevel: 7, petLevel: 32, type: "wolf", rank: 1 }.
 * Format: PCPetShmS<spell>L<level>WolfGho[Rk<rank>]
 */
export function decodeShamanPetId(petId) {
    const m = /^PCPetShmS(\d+)L(\d+)WolfGho(?:Rk(\d+))?$/i.exec(String(petId ?? ""));
    if (!m) return null;
    return {
        spellLevel: Number(m[1]),
        petLevel: Number(m[2]),
        type: "wolf",
        rank: m[3] ? Number(m[3]) : 0,
    };
}

/**
 * Decode a Necromancer pet ID: "PCPetNecS02L008Skel2Ice" ->
 * { spellLevel: 2, petLevel: 8, type: "Skel2Ice" }.
 * Format: PCPetNecS<spell>L<level><type>
 * Type prefixes: "Skel" = skeleton (variant number + element suffix
 * like "Ice" are visual-only); "Spect"/"Spectre" = spectre if present.
 */
export function decodeNecromancerPetId(petId) {
    const m = /^PCPetNecS(\d+)L(\d+)([A-Za-z0-9]+)$/i.exec(String(petId ?? ""));
    if (!m) return null;
    return {
        spellLevel: Number(m[1]),
        petLevel: Number(m[2]),
        type: m[3],
    };
}

/**
 * Check if a pet ID is a swarm pet (DoT, not a real pet).
 * Swarm IDs start with "swarm-" (e.g., "swarm-s21-l105-warder").
 */
export function isSwarmPet(petId) {
    return String(petId ?? "").toLowerCase().startsWith("swarm-");
}

/**
 * Check if a summon-pet EFFECT is a swarm (DoT, not a real pet).
 * Timed summons (duration present) are swarms; permanent pets carry
 * no duration (e.g., Rage of Zomm: {pet:"rage-of-zomm",count:1,duration:18}).
 */
export function isSwarmEffect(eff) {
    if (isSwarmPet(eff?.pet)) return true;
    return Number(eff?.duration) > 0;
}

/**
 * Resolve a pet ID to a creature registry entry + pet level.
 *
 * Pet level rules (2026-10-08):
 * - Magician/Enchanter/Necro: pet level = SPELL level (not caster level)
 * - Shaman/Necro (coded IDs): decoded from pet ID (e.g., L032 / L008)
 * - Beastlord warder: levels WITH the beastlord = caster level
 *
 * @param {string} petId - The pet ID from spell data
 * @param {number} casterLevel - Caster's level (warder + fallback)
 * @param {number} spellLevel - Spell's level (mag/ench/necro pet level)
 * @returns {{ creature, creatureId, petLevel, petName, family } | { skip: true, petId } | null}
 *   skip: true means "no pet summoned, no error" (visual-only IDs, 2026-10-08).
 */
export function resolvePetCreature(petId, casterLevel, spellLevel) {
    const id = String(petId ?? "").toLowerCase();
    const races = globalThis.game?.eqrmss?.races ?? {};
    const cLevel = Math.max(1, Number(casterLevel) || 1);
    const sLevel = Math.max(1, Number(spellLevel) || cLevel);

    // Helper: find creature by ID in the registry
    const findCreature = (cid) => races[cid] ?? null;

    // --- Final rulings (2026-10-08): skip IDs ---
    // These summon nothing and report no error (visual-only or
    // non-summon spells).
    const SKIP_PET_IDS = new Set([
        "scapegoat",             // Necro: transfers aggro in EQ, no pet
        "dyzils-deafening-decoy", // Magician: decoy, no pet
        "healing-swarm",         // Cleric Issuance line: visual only
    ]);
    if (SKIP_PET_IDS.has(id)) {
        return { skip: true, petId };
    }

    // --- Final rulings (2026-10-08): explicit creature mappings ---
    // Placed first so no fuzzy/coverage rule can claim these IDs.
    // Pet level = SPELL level (same convention as mag/ench/necro).
    const finalRulings = {
        // Necromancer
        "child-of-bertoxxulous": { cid: "spectre", family: "undead" },
        "lost-soul": { cid: "shade", family: "undead" },
        "conscripted-sacrifice": { cid: "skeleton", family: "undead" },
        "unwitting-sacrifice": { cid: "skeleton", family: "undead" },
        "legacy-of-zek": { cid: "skeleton", family: "undead" },
        "luclins-conqueror": { cid: "skeleton", family: "undead" },
        "unliving-murderer": { cid: "skeleton", family: "undead" },
        // Magician
        "child-of-ro": { cid: "fire-elemental", family: "elemental" },
        "child-of-wind": { cid: "air-elemental", family: "elemental" },
        "ward-of-xegony": { cid: "air-elemental", family: "elemental" },
        "rathes-son": { cid: "water-elemental", family: "elemental" },
        "rage-of-zomm": { cid: "earth-elemental", family: "elemental" },
        "manifest-elements": { cid: "elemental", family: "elemental" },
    };
    const ruling = finalRulings[id];
    if (ruling) {
        const creature = findCreature(ruling.cid);
        if (creature) {
            return {
                creature, creatureId: ruling.cid,
                petLevel: sLevel,
                petName: creature.name ?? ruling.cid,
                family: ruling.family,
            };
        }
    }

    // --- Monster Summoning: random creature (2026-10-08 ruling) ---
    // Magician Monster Summoning I-XV summons a random monster in EQ.
    // Pet level = CASTER level (not spell level).
    // HOOK: zone-specific tables can be registered at
    //   game.eqrmss.monsterSummonTables[<zoneName>] = { low: [...], mid: [...], high: [...] }
    // where <zoneName> is the viewed scene's name. Falls back to the
    // generic table below when no zone table is registered.
    const ROMAN_TIERS = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12, xiii: 13, xiv: 14, xv: 15 };
    const msMatch = /^monster-summoning-(i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii|xiii|xiv|xv)$/.exec(id);
    if (msMatch) {
        const tier = ROMAN_TIERS[msMatch[1]] ?? 1;
        const MONSTER_SUMMON_GENERIC = {
            // Tiers I-V (spells L30-75): low/mid creatures
            low: ["rat", "snake", "spider", "bat", "beetle", "wolf", "kobold", "goblin", "orc", "gnoll", "skeleton", "zombie"],
            // Tiers VI-X (spells L80-100): mid/high creatures
            mid: ["bear", "worg", "tiger", "lion", "scorpion", "owlbear", "basilisk", "ogre", "troll", "ghoul", "mummy", "gargoyle", "minotaur"],
            // Tiers XI-XV (spells L105-125): high creatures
            high: ["sphinx", "manticore", "drake", "wyvern", "wurm", "dragon", "giant", "vampire"],
        };
        const zoneName = globalThis.game?.scenes?.viewed?.name ?? globalThis.canvas?.scene?.name ?? null;
        const zoneTable = zoneName ? globalThis.game?.eqrmss?.monsterSummonTables?.[zoneName] : null;
        const table = zoneTable ?? MONSTER_SUMMON_GENERIC;
        const band = tier <= 5 ? "low" : tier <= 10 ? "mid" : "high";
        const pool = (table[band] && table[band].length ? table[band] : MONSTER_SUMMON_GENERIC[band]);
        const pick = pool[Math.floor(Math.random() * pool.length)];
        const creature = findCreature(pick);
        if (creature) {
            return {
                creature, creatureId: pick,
                petLevel: cLevel,
                petName: creature.name ?? pick,
                family: creature.creatureType ?? "animal",
                isMonsterSummon: true,
            };
        }
    }

    // --- Magician elementals: match the ELEMENT SUFFIX ---
    // "lesser-summoning-air", "greater-vocaration-of-fire", "aspect-fire",
    // "core-of-water", "embodiment-of-earth", ...
    // Pet level = SPELL level (2026-10-08: not caster level).
    // Excludes monster-summoning-* (random monsters, different mechanic).
    let m = null;
    if (!id.startsWith("monster-summoning")) {
        m = /-(?:of-)?(air|earth|fire|water)$/.exec(id);
    }
    if (m) {
        const element = m[1]; // fire, water, earth, air
        const creature = findCreature(`${element}-elemental`);
        if (creature) {
            return {
                creature, creatureId: `${element}-elemental`,
                petLevel: sLevel,
                petName: creature.name ?? `${cap(element)} Elemental`,
                family: "elemental",
            };
        }
    }

    // --- Necromancer (coded ID): "PCPetNecS02L008Skel2Ice" -> skeleton ---
    // Pet level decoded from ID (like Shaman). "Skel" = skeleton;
    // variant number + element suffix ("2Ice") are visual-only.
    const nec = decodeNecromancerPetId(petId);
    if (nec) {
        const t = String(nec.type ?? "").toLowerCase();
        // All coded necro pets in data are skeletons ("Skel2", "Skel2Ice");
        // keep the spectre branch for future variants.
        const cid = t.startsWith("spect") ? "spectre" : "skeleton";
        const creature = findCreature(cid);
        if (creature) {
            return {
                creature, creatureId: cid,
                petLevel: nec.petLevel,
                petName: creature.name ?? "Skeleton",
                family: "undead",
            };
        }
    }

    // --- Necromancer: descriptive names -> skeleton/shade ---
    // Map known necro pet IDs to creatures
    const necroMap = {
        "cavorting-bones": "skeleton",
        "leering-corpse": "skeleton",
        "bone-walk": "skeleton",
        "cackling-bones": "skeleton",
        "call-skeleton": "skeleton",
        "animate-dead": "skeleton",
        "restless-bones": "skeleton",
        "dark-assassin": "shade",
    };
    // Also try fuzzy: if ID contains "skeleton" or "bone" or "corpse"
    // Pet level = SPELL level (2026-10-08)
    if (necroMap[id] || /skeleton|bone|corpse|zombie/.test(id)) {
        const cid = necroMap[id] ?? (/shade|assassin|wraith/.test(id) ? "shade" : "skeleton");
        const creature = findCreature(cid);
        if (creature) {
            return {
                creature, creatureId: cid,
                petLevel: sLevel,
                petName: creature.name ?? "Skeleton",
                family: "undead",
            };
        }
    }

    // --- Pet-ID coverage rules (2026-10-08) ---
    // Ordered AFTER the necro branch. Undead servants must resolve as
    // skeletons, not get swept into the mage-earth servant rule below.
    {
        // 1. Alias map (EQ pet -> creature). "companion" also matches as a
        //    substring (saryrns-companion).
        const aliasMap = {
            "spore": { cid: "sporali", family: "plant" },
            "companion": { cid: "golem", family: "construct" },
            "summon-companion": { cid: "golem", family: "construct" },
            "hammer-of-wrath": { cid: "animated-armor", family: "construct" },
        };
        const alias = aliasMap[id] ??
            (id.includes("companion") ? { cid: "golem", family: "construct" } : null);
        if (alias) {
            const creature = findCreature(alias.cid);
            if (creature) {
                return {
                    creature, creatureId: alias.cid,
                    petLevel: sLevel,
                    petName: creature.name ?? alias.cid,
                    family: alias.family,
                };
            }
        }
    }

    // 2. Undead keywords -> skeleton. Must precede the servant rule so
    //    noxious-servant / putrescent-servant stay undead. The "skelet"
    //    substring catches skeletal-servant (shadowknight).
    {
        const undeadIds = new Set([
            "summon-dead", "malignant-dead", "invoke-death",
            "son-of-decay", "emissary-of-thule",
            "noxious-servant", "putrescent-servant",
        ]);
        if (undeadIds.has(id) || id.includes("skelet")) {
            const creature = findCreature("skeleton");
            if (creature) {
                return {
                    creature, creatureId: "skeleton",
                    petLevel: sLevel,
                    petName: creature.name ?? "Skeleton",
                    family: "undead",
                };
            }
        }
    }

    // 3. Servants -> earth-elemental. In EQ, magician servant pets are
    //    earth elementals. (Undead servants were caught by rule 2 above;
    //    every remaining *servant* ID is magician.)
    if (id.includes("servant")) {
        const creature = findCreature("earth-elemental");
        if (creature) {
            return {
                creature, creatureId: "earth-elemental",
                petLevel: sLevel,
                petName: creature.name ?? "Earth Elemental",
                family: "elemental",
            };
        }
    }

    // 4. Shades / assassins / shadows -> shade
    if (/shade|assassin|shadow/.test(id)) {
        const creature = findCreature("shade");
        if (creature) {
            return {
                creature, creatureId: "shade",
                petLevel: sLevel,
                petName: creature.name ?? "Shade",
                family: "undead",
            };
        }
    }

    // 5. Minions -> skeleton
    if (id.includes("minion")) {
        const creature = findCreature("skeleton");
        if (creature) {
            return {
                creature, creatureId: "skeleton",
                petLevel: sLevel,
                petName: creature.name ?? "Skeleton",
                family: "undead",
            };
        }
    }

    // 6. Animated blades / swords (wizard sword pets) -> animated-armor
    if (id.includes("blade") || id.includes("sword")) {
        const creature = findCreature("animated-armor");
        if (creature) {
            return {
                creature, creatureId: "animated-armor",
                petLevel: sLevel,
                petName: creature.name ?? "Animated Armor",
                family: "construct",
            };
        }
    }

    // --- Shaman: PCPetShmS07L032WolfGhoRk1 -> wolf ---
    const shm = decodeShamanPetId(petId);
    if (shm) {
        const creature = findCreature("wolf");
        if (creature) {
            return {
                creature, creatureId: "wolf",
                petLevel: shm.petLevel,
                petName: creature.name ?? "Spirit Wolf",
                family: "animal",
            };
        }
    }

    // --- Beastlord: s02-l008-warder -> wolf ---
    // Warder levels WITH the beastlord (user ruling 2026-10-08) = caster level
    const warder = decodeWarderId(petId);
    if (warder) {
        const creature = findCreature("wolf");
        if (creature) {
            return {
                creature, creatureId: "wolf",
                petLevel: cLevel,
                petName: creature.name ?? "Warder",
                family: "animal",
                isWarder: true,
            };
        }
    }

    // --- Enchanter: "<name>s-animation-pet" -> golem/construct ---
    // Pet level = SPELL level (2026-10-08)
    m = /^(\w+)s-animation-pet$/.exec(id);
    if (m) {
        const creature = findCreature("golem") ?? findCreature("clockwork-gnome");
        if (creature) {
            return {
                creature, creatureId: creature.id ?? "golem",
                petLevel: sLevel,
                petName: `${cap(m[1])}'s Animation`,
                family: "construct",
            };
        }
    }

    // --- Fallback: try the pet ID directly as a creature ID ---
    // Pet level = SPELL level (2026-10-08)
    const direct = findCreature(id);
    if (direct) {
        return {
            creature: direct, creatureId: id,
            petLevel: sLevel,
            petName: direct.name ?? id,
            family: direct.creatureType ?? "animal",
        };
    }

    return null;
}

/**
 * Scale creature stats to a pet's level (RMSS-native).
 *
 * Uses the creature's `chart` (RMSS stats) if present, scaled by
 * level ratio. Otherwise falls back to level-based defaults.
 *
 * @param {object} creature - Creature registry entry
 * @param {number} petLevel - Target pet level
 * @returns {{ hits, defense, ob, level }}
 */
export function scalePetStats(creature, petLevel) {
    const level = Math.max(1, Math.round(Number(petLevel) || 1));
    const chart = creature?.chart ?? {};
    const chartLevel = Math.max(1, Number(chart.level) || 1);
    const ratio = level / chartLevel;

    // Hits: scale chart hits by level ratio, or level * 8 fallback
    // (d10-ish average, reasonable for a combat pet)
    const hits = chart.hits
        ? Math.max(10, Math.round(Number(chart.hits) * ratio))
        : Math.max(10, level * 8);

    // Defense: scale chart DB (capped at 2x to avoid runaway),
    // or 15 + level fallback
    const defense = chart.db
        ? Math.round(Number(chart.db) * Math.min(ratio, 2))
        : 15 + level;

    // OB: pet level * 1.5 + 10 (simple, scales with level)
    const ob = Math.round(level * 1.5) + 10;

    return { hits, defense, ob, level };
}

/**
 * Find the caster's current active pet (one-pet limit).
 *
 * @param {object} caster - Caster actor
 * @returns {object|null} Pet actor or null
 */
export function findCasterPet(caster, petType = null) {
    if (!caster) return null;
    const casterId = caster.id;
    try {
        const pets = (globalThis.game?.actors ?? []).filter(a =>
            a?.type === "pet" &&
            (a?.system?.pet?.owner === casterId || a?.getFlag(MODULE_ID, "ownerId") === casterId) &&
            // 2026-10-08 (familiars): optional petType filter. Familiars do NOT
            // count against the one-combat-pet limit — each type has its own slot.
            (!petType || a?.system?.pet?.petType === petType)
        );
        return pets[0] ?? null;
    } catch { return null; }
}

/**
 * Dismiss a pet (delete the actor + its tokens).
 *
 * Handles both base actors and synthetic token actors: token documents are
 * deleted first (which cascades their combatants and synthetic actors), then
 * the base actor. Non-fatal — a failure to delete one document never blocks
 * the rest, so a dismiss can never leave the game in a half-broken state.
 *
 * @param {object} petActor - Pet actor to dismiss (base or synthetic token actor)
 * @param {string} reason - Reason for dismissal (for chat)
 * @returns {Promise<string>} Chat note
 */
export async function dismissPet(petActor, reason = "dismissed") {
    if (!petActor) return "";
    const name = petActor.name ?? "Pet";
    const game = globalThis.game;
    try {
        // Synthetic token actors (sheet opened from a token) cannot be
        // deleted directly — their parent is the TokenDocument, and deleting
        // the actor throws "ActorDelta ... does not exist".
        let baseActor = petActor;
        const tokenDocs = [];
        if (petActor.isToken) {
            const tok = petActor.parent ?? null;
            if (tok && !tokenDocs.includes(tok)) tokenDocs.push(tok);
            baseActor = game?.actors?.get(petActor.id) ?? null;
        }
        // Sweep every scene for tokens linked to the pet actor.
        const actorId = baseActor?.id ?? petActor.id;
        for (const scene of game?.scenes ?? []) {
            for (const tok of scene.tokens ?? []) {
                if (tok.actorId === actorId && !tokenDocs.includes(tok)) tokenDocs.push(tok);
            }
        }
        // Delete tokens first (cascades combatants + synthetic actors).
        for (const tok of tokenDocs) {
            try { await tok.delete(); }
            catch (err) { console.warn("EQRMSS | dismissPet: token delete failed:", err); }
        }
        // Then delete the base actor.
        if (baseActor && !baseActor.isToken) {
            try { await baseActor.delete(); }
            catch (err) { console.warn("EQRMSS | dismissPet: actor delete failed:", err); }
        }
    } catch (err) {
        console.warn("EQRMSS | dismissPet failed:", err);
    }
    return `<p><em>${esc(name)} ${esc(reason)}.</em></p>`;
}

/**
 * Summon a pet for the caster.
 *
 * 1. Resolves petId -> creature + level
 * 2. Enforces one-pet limit (dismisses existing pet)
 * 3. Creates pet actor (type "pet")
 * 4. Creates token adjacent to caster
 * 5. Sets ownership
 *
 * @param {object} caster - Caster actor
 * @param {string} petId - Pet ID from spell data
 * @param {string} spellName - Name of the summoning spell
 * @param {number} spellManaCost - Mana cost (stored for Reclaim Energy)
 * @param {number} spellLevel - Spell's level (pet level for mag/ench/necro, 2026-10-08)
 * @returns {Promise<string>} HTML chat note
 */
// --- Familiars (2026-10-08) ---
// Wizard familiar tiers -> small registry creatures. Familiars are non-combat
// pets (petType "familiar"): no combat turn, no initiative, no stance controls.
// They do NOT count against the one-combat-pet limit — a caster may have one
// combat pet AND one familiar. The familiar's buffs come from the spell's own
// buff effects (resist-all, mana-regen, etc.), applied to the caster by the
// standard spell-buff pipeline; the familiar actor is mainly a visible,
// killable companion.
const FAMILIAR_CREATURES = {
    minor: "rat",
    lesser: "bat",
    standard: "imp",
    greater: "imp",
};
const FAMILIAR_ICONS = {
    minor: "systems/eqrmss/assets/icons/pets/cat-familiar.webp",
    lesser: "systems/eqrmss/assets/icons/pets/cat-familiar.webp",
    standard: "systems/eqrmss/assets/icons/pets/imp-familiar.webp",
    greater: "systems/eqrmss/assets/icons/pets/imp-familiar.webp",
};
const FAMILIAR_NAMES = {
    minor: "Minor Familiar",
    lesser: "Lesser Familiar",
    standard: "Familiar",
    greater: "Greater Familiar",
};

/**
 * Summon a wizard familiar. Thin wrapper over summonPet with petType
 * "familiar", an explicit registry creature, and a familiar icon.
 */
export async function summonFamiliar(caster, tier, spellName, spellManaCost, spellLevel) {
    const t = String(tier ?? "standard").toLowerCase();
    const creatureId = FAMILIAR_CREATURES[t] ?? FAMILIAR_CREATURES.standard;
    return summonPet(caster, `familiar:${t}`, spellName, spellManaCost, spellLevel, {
        petType: "familiar",
        creatureId,
        icon: FAMILIAR_ICONS[t] ?? FAMILIAR_ICONS.standard,
        displayName: FAMILIAR_NAMES[t] ?? FAMILIAR_NAMES.standard,
    });
}

export async function summonPet(caster, petId, spellName, spellManaCost, spellLevel, opts = {}) {
    const escFn = esc;
    if (!caster) return `<p><em>Pet summon failed: no caster.</em></p>`;

    // Ownership check
    const canControl = caster.isOwner || globalThis.game?.user?.isGM;
    if (!canControl) {
        return `<p><em>Pet not summoned — you don't control ${escFn(caster.name)}.</em></p>`;
    }

    const casterLevel = Number(caster?.system?.attributes?.level?.value) || 1;

    // 2026-10-08 (familiars): petType "familiar" resolves an explicit registry
    // creature instead of going through the pet-ID decoders.
    const petType = opts.petType ?? "combat";
    let resolved;
    if (petType === "familiar" && opts.creatureId) {
        const races = globalThis.game?.eqrmss?.races ?? {};
        const creature = races[opts.creatureId] ?? null;
        if (!creature) {
            return `<p><em>Pet summon failed: unknown familiar creature "${escFn(opts.creatureId)}".</em></p>`;
        }
        resolved = {
            creature,
            creatureId: opts.creatureId,
            // Familiar level = spell level (same convention as mag/ench/necro).
            petLevel: Math.max(1, Number(spellLevel) || 1),
            petName: opts.displayName ?? creature.name ?? "Familiar",
            family: creature.creatureType ?? "animal",
        };
    } else {
        // Resolve pet ID -> creature (pet level from spell level per 2026-10-08)
        resolved = resolvePetCreature(petId, casterLevel, spellLevel);
        if (!resolved) {
            return `<p><em>Pet summon failed: unknown pet "${escFn(petId)}".</em></p>`;
        }
        if (resolved.skip) {
            // Visual-only / no-summon pet ID (user ruling 2026-10-08):
            // nothing summoned, no error.
            return "";
        }
    }

    // Pet XP profiles (user rulings 2026-11-06; per-tier keying
    // David 2026-12-03): combat pets — warders included —
    // instantiate an owner-side profile keyed by the SPELL'S PET
    // KEY (petId), so every spell tier is its own companion with
    // its own XP/bond; the resolved creature still drives stats
    // scaling and disease immunity. The profile's level (owner's
    // XP curve, capped at the owner's level) replaces the spell's
    // level. Familiars do not grow. A fresh profile seeds at the
    // level this summon would have produced; a pre-split
    // creature-keyed profile is claimed by the first post-split
    // summon of its creature line (claimLegacyPetProfile).
    let profileXp = null;
    let profileBond = null;
    let profileId = null;
    let profileNote = "";
    if (petType === "combat") {
        try {
            const { ensurePetProfile, profileLevelFor, claimLegacyPetProfile } = await import("./pet-profile.js");
            profileId = String(petId ?? "").toLowerCase() || resolved.creatureId;
            await claimLegacyPetProfile(caster, profileId, resolved.creatureId);
            const prof = await ensurePetProfile(caster, profileId, resolved.petLevel);
            profileXp = prof.profile.xp;
            profileBond = prof.profile.bond;
            resolved = { ...resolved, petLevel: profileLevelFor(caster, prof.profile) };
            if (prof.created) {
                profileNote = `<p><em>${escFn(resolved.petName)} is bound to ${escFn(caster.name)} — companion profile started at level ${resolved.petLevel}.</em></p>`;
            }
        } catch (e) { /* non-fatal: summon at spell level */ }
    }

    const { creature, petLevel, petName, family } = resolved;
    const stats = scalePetStats(creature, petLevel);

    // One-pet limit: dismiss existing pet of the SAME TYPE first.
    // Familiars have their own slot and never displace (or get displaced by)
    // combat pets.
    let dismissNote = "";
    const existing = findCasterPet(caster, petType);
    if (existing) {
        dismissNote = await dismissPet(existing, "is dismissed to make way for a new companion");
    }

    // Build pet actor data
    const petImg = opts.icon ?? (creature.img && creature.img !== "PLACEHOLDER" ? creature.img : "icons/svg/pawprint.svg");
    const petData = {
        name: petName,
        type: "pet",
        img: petImg,
        // Token art follows the portrait (2026-12-02): without a prototype
        // texture, tokens derived from this actor fall back to Foundry's
        // default placeholder icon.
        prototypeToken: { texture: { src: petImg } },
        system: {
            hits: { base: stats.hits, value: 0, max: stats.hits },
            attributes: { level: { value: petLevel } },
            details: { creatureType: creature.creatureType ?? family },
            pet: {
                petType,
                family,
                owner: caster.id,
                ownerLevel: casterLevel,
                ...(profileXp != null ? { profileXp, profileLevel: petLevel, profileBond } : {}),
                summonSpell: spellName ?? "",
                summonManaCost: Number(spellManaCost) || 0,
                command: "follow",
                // All pets count as magical attackers (user decision 2026-10-08).
                // They can hit creatures requiring magic weapons.
                // HOOK: If a "requires magic weapon" creature mechanic is added,
                // check this flag in the attack resolution pipeline.
                isMagical: true,
                scaling: {
                    hits: stats.hits,
                    defense: stats.defense,
                    ob: stats.ob,
                },
            },
        },
        flags: {
            [MODULE_ID]: {
                ownerId: caster.id,
                // Creature key: stats/immunity identity. The
                // PROFILE key is the separate petProfileId flag
                // (per-tier split, 2026-12-03) — profile
                // consumers read that one via profileIdForPet.
                petCreatureId: resolved.creatureId,
                ...(profileId ? { petProfileId: profileId } : {}),
            },
        },
    };

    let petActor;
    try {
        petActor = await globalThis.Actor.create(petData);
    } catch (err) {
        console.error("EQRMSS | summonPet: Actor.create failed:", err);
        return `<p><em>Pet summon failed: ${escFn(err?.message ?? "unknown error")}.</em></p>`;
    }
    if (!petActor) {
        return `<p><em>Pet summon failed: could not create pet actor.</em></p>`;
    }

    // Set Foundry ownership so the caster's player controls the pet
    try {
        const casterOwners = caster.ownership ?? {};
        const newOwnership = { ...casterOwners };
        // Ensure at least the caster's owners carry over
        await petActor.update({ ownership: newOwnership });
    } catch (err) {
        console.warn("EQRMSS | summonPet: ownership update failed:", err);
    }

    // Create token adjacent to the caster when the caster has a token on the
    // viewed scene; otherwise fall back to the viewed scene's center with a
    // visible warning. Prefer the viewed scene so the token always lands
    // where the user can see it (2026-10-08: silent-failure fix).
    let petTokenDoc = null;
    let tokenWarnNote = "";
    try {
        const game = globalThis.game;
        const casterToken = caster.getActiveTokens?.()?.[0] ?? null;
        const viewedScene =
            game?.scenes?.viewed ?? globalThis.canvas?.scene ?? game?.scenes?.active ?? null;
        const scene = casterToken?.scene ?? viewedScene;
        if (!scene) {
            tokenWarnNote = `<p><em>Pet token not created: no scene available.</em></p>`;
        } else {
            const grid = scene.grid?.size ?? 100;
            let tx;
            let ty;
            let disp = 1;
            if (casterToken) {
                const cx = casterToken.document?.x ?? casterToken.x ?? 0;
                const cy = casterToken.document?.y ?? casterToken.y ?? 0;
                // Place to the right of the caster
                tx = cx + grid;
                ty = cy;
                disp = casterToken.document?.disposition ?? 1;
            } else {
                // Fallback: scene center, grid-snapped
                const dim = scene.dimensions ?? {};
                const cx = (dim.sceneX ?? 0) + (dim.sceneWidth ?? 0) / 2;
                const cy = (dim.sceneY ?? 0) + (dim.sceneHeight ?? 0) / 2;
                tx = Math.round(cx / grid) * grid;
                ty = Math.round(cy / grid) * grid;
                tokenWarnNote = `<p><em>Note: ${escFn(caster.name)} has no token on the viewed scene — ${escFn(petName)} placed at scene center.</em></p>`;
            }
            const tokenData = {
                name: petName,
                actorId: petActor.id,
                texture: { src: petImg },
                x: tx,
                y: ty,
                disposition: disp,
            };
            const created = await scene.createEmbeddedDocuments("Token", [tokenData]);
            petTokenDoc = created?.[0] ?? null;
            if (!petTokenDoc) {
                tokenWarnNote += `<p><em>Pet token creation failed: the scene returned no token.</em></p>`;
            }
        }
    } catch (err) {
        console.warn("EQRMSS | summonPet: token creation failed:", err);
        tokenWarnNote += `<p><em>Pet token creation failed: ${escFn(err?.message ?? "unknown error")}.</em></p>`;
    }

    // Combat stats (2026-10-08): set system.combat.totalDB from scaling so
    // the pet defends with its real DB (previously defended at 0).
    // Pet Bonding Stage 2: the sync now includes the bond DB, and the
    // bond resist entries are synced onto the fresh pet in the same pass.
    try {
        const { syncPetCombatStats } = await import("./pet-equipment.js");
        await syncPetCombatStats(petActor);
    } catch (err) {
        console.warn("EQRMSS | summonPet: combat stat sync failed:", err);
    }
    try {
        const { syncBondEffects } = await import("./pet-profile.js");
        await syncBondEffects(petActor);
    } catch (err) {
        console.warn("EQRMSS | summonPet: bond effect sync failed:", err);
    }

    // Initiative inheritance (2026-10-08): pet acts immediately after the owner.
    await addPetToCombat(caster, petActor, petTokenDoc);

    const summonNote = petTokenDoc
        ? `<p><em>${escFn(caster.name)} summons ${escFn(petName)} (level ${petLevel}).</em></p>`
        : `<p><em>${escFn(caster.name)} summons ${escFn(petName)} (level ${petLevel}), but the pet token could not be placed.</em></p>`;
    return `${dismissNote}${summonNote}${tokenWarnNote}${profileNote}`;
}

/**
 * Add a summoned pet to the caster's combat, inheriting initiative.
 *
 * Per user decision (2026-10-08): "Pets will act on the same turn, after
 * the owner." The pet joins the same combat as the caster with initiative
 * set just below the caster's, so it sorts immediately after the owner in
 * the tracker. Non-fatal: any failure is logged and the summon still stands.
 *
 * If the caster is in combat but has no initiative yet, the pet still joins
 * the combat (unrolled, goes last). Pets summoned outside combat get no
 * combat entry; they join normally when combat starts.
 *
 * @param {object} caster - Caster actor
 * @param {object} petActor - Newly created pet actor
 * @param {object|null} petTokenDoc - Newly created pet token document
 * @returns {Promise<void>}
 */
export async function addPetToCombat(caster, petActor, petTokenDoc) {
    try {
        const game = globalThis.game;
        if (!game?.combats || !petActor) return;
        // 2026-10-08 (familiars): familiars never join combat — no initiative,
        // no combat turn.
        if (petActor?.system?.pet?.petType === "familiar") return;
        if (!petTokenDoc) {
            // 2026-10-08: don't silently skip — the caller now reports this in chat.
            console.warn("EQRMSS | addPetToCombat: no pet token document; skipping combat entry.");
            return;
        }

        const casterToken = caster?.getActiveTokens?.()?.[0] ?? null;
        if (!casterToken) return;
        const sceneId = casterToken.scene?.id ?? casterToken.parent?.id ?? null;
        if (!sceneId) return;

        // Find the combat running on the caster's scene (prefer the active one)
        const combats = game.combats?.contents ?? [];
        const combat =
            (game.combat?.scene?.id === sceneId ? game.combat : null) ??
            combats.find((c) => c.scene?.id === sceneId) ??
            null;
        if (!combat) return; // summoned outside combat: no entry needed

        const casterCombatant =
            combat.combatants?.find((c) => c.tokenId === casterToken.id) ?? null;
        if (!casterCombatant) return; // caster not in this combat

        const rawInit = casterCombatant.initiative;
        // Note: Number(null) === 0, so check null/undefined explicitly —
        // an unrolled combatant has initiative null, not 0.
        const petInit =
            rawInit === null || rawInit === undefined || !Number.isFinite(Number(rawInit))
                ? null
                : Number(rawInit) - 0.01;

        // Already in combat? Just fix the initiative.
        const existing = combat.combatants?.find((c) => c.tokenId === petTokenDoc.id) ?? null;
        if (existing) {
            if (petInit !== null && existing.initiative !== petInit) {
                await existing.update({ initiative: petInit });
            }
            return;
        }

        const combatantData = {
            tokenId: petTokenDoc.id,
            actorId: petActor.id,
        };
        if (petInit !== null) combatantData.initiative = petInit;
        await combat.createEmbeddedDocuments("Combatant", [combatantData]);
    } catch (err) {
        console.warn("EQRMSS | addPetToCombat failed:", err);
    }
}

/**
 * Handle a swarm pet effect as a DoT (NOT a pet actor).
 *
 * Per user decision (2026-10-08): "Swarm pets are basically just dots."
 * Creates a DoT entry on the target instead of a pet actor. Damage is
 * NOT a flat placeholder: each tick resolves one real RMSS attack per
 * swarm pet (Option A, 2026-10-08) — see swarm-combat.js.
 *
 * Per EQ behavior (2026-10-08): swarm abilities require a valid target;
 * with no target the summon fails.
 *
 * @param {object} caster - Caster actor
 * @param {object|null} target - Target actor (required)
 * @param {string} petId - Swarm pet ID (e.g., "swarm-s21-l105-warder")
 * @param {number} duration - Duration in rounds
 * @param {string} spellName - Spell name
 * @param {number} [spellLevel=1] - Spell level (pet-level fallback)
 * @returns {Promise<string>} HTML chat note
 */
export async function swarmPetAsDot(caster, target, petId, duration, spellName, spellLevel = 1, count = null) {
    if (!target) return `<p><em>Swarm failed: no valid target.</em></p>`;
    const tgt = target;

    // Pet level: decode from the ID (l105, or swarm-101-r1), else fall
    // back to the spell level (mag/ench/necro pets = spell level,
    // 2026-10-08 ruling).
    let petLevel = Math.max(1, Number(spellLevel) || 1);
    const id = String(petId ?? "");
    const lm = /l(\d+)/i.exec(id) ?? /swarm-(\d+)/i.exec(id);
    if (lm) petLevel = Math.max(1, Number(lm[1]));

    // Swarm count: explicit data count wins (e.g., Rage of Zomm x1);
    // otherwise 3-5 per cast (user ruling 2026-10-08).
    const swarmCount = Math.max(1, Number(count) || (3 + Math.floor(Math.random() * 3)));

    // Swarm family: known pet-ID mappings first (e.g., Rage of Zomm is
    // an earth elemental, not a biting animal); then match a known
    // creature family in the pet ID; small biting creatures (Bite
    // table) otherwise.
    const idLow = id.toLowerCase();
    const families = ["elemental", "undead", "animal", "construct", "dragon", "insect", "plant"];
    // Pet IDs with a known elemental/creature family (2026-10-09).
    const knownFamilies = {
        "rage-of-zomm": "elemental",
    };
    let family = knownFamilies[idLow] ?? "animal";
    if (!knownFamilies[idLow]) {
        if (idLow.includes("warder")) family = "animal";
        else for (const f of families) {
            if (f !== "animal" && idLow.includes(f)) { family = f; break; }
        }
    }

    const rounds = Math.max(1, Number(duration) || 3);

    // The DoT is a carrier for the swarm — the tick handler resolves
    // the attacks (swarm-combat.js). No flat min/max damage.
    const dot = {
        name: spellName ?? "Swarm",
        element: "physical",
        source: "spell",
        isSwarm: true,
        // Valid bane-spell target (summoned creature), per EQ swarm rules.
        summoned: true,
        casterId: caster?.id ?? null,
        swarmLevel: petLevel,
        swarmCount,
        swarmFamily: family,
        roundsLeft: rounds,
    };

    try {
        const dots = Array.isArray(tgt.system?.status?.dots) ? [...tgt.system.status.dots] : [];
        dots.push(dot);
        await tgt.update({ "system.status.dots": dots });
    } catch (err) {
        console.warn("EQRMSS | swarmPetAsDot failed:", err);
        return `<p><em>Swarm failed: ${esc(err?.message ?? "unknown error")}.</em></p>`;
    }

    return `<p><em>${esc(tgt.name)} is swarmed by ${swarmCount} ${swarmCount === 1 ? "creature" : "creatures"} (level ${petLevel}, ${rounds} rounds).</em></p>`;
}

// ----------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------

function cap(s) {
    s = String(s ?? "");
    return s.charAt(0).toUpperCase() + s.slice(1);
}

const esc = (s) => globalThis.foundry?.utils?.escapeHTML?.(String(s ?? "")) ?? String(s ?? "");
