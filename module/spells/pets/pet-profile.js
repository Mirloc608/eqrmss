// ============================================================
// PET XP PROFILES (user rulings 2026-11-06). The growth record
// for a companion pet lives ON THE OWNER, keyed by the summon
// spell's PET KEY ("cavorting-bones", "leering-corpse", the
// warder's "s01-l001-warder", ...): summoned pets are ephemeral
// actors that poof on death/logout, so per-actor XP would
// evaporate with them.
//
// Per-tier keying (David, 2026-12-03 — "Split it — separate
// profile per spell tier"): the key is the spell's pet key,
// NOT the resolved bestiary creature. Two tiers of one
// creature line (Cavorting Bones and Leering Corpse both
// resolve to the "skeleton" creature for stats/immunity) are
// separate companions with separate profiles. Profile
// consumers resolve a pet's key ONLY through profileIdForPet
// below; the petCreatureId flag stays the creature key for
// creature-shaped things (stats scaling, disease immunity).
// Profiles written before the split live under creature keys;
// the first post-split summon of a line claims its legacy
// profile (claimLegacyPetProfile).
//
// Rulings:
// - Combat pets and warders grow; swarm pets and familiars do not.
// - A pet earns 50% of its owner's XP awards, but only while it
//   is summoned and alive (shareXpWithActivePet, called from the
//   three XP award sites: sheet award, log entry, XP scoreboard).
// - The pet's XP curve MIRRORS the owner's: RMSS Table 15.4.1 via
//   module/progression/xp-engine.js levelForXp(). Level is always
//   derived from stored XP, never stored itself.
// - Effective pet level = profile level, CAPPED at the owner's
//   level. A fresh profile seeds at the level its first summon
//   would have produced (xp = xpForLevel(seed)), so nobody loses
//   power when the system first meets their pet.
// - On a level-up while the pet is active, the live pet re-derives
//   its stats at the new level immediately (same stamps a fresh
//   summon at that level would carry).
//
// Stage 1 of 2: profiles + XP. Stage 2 (2026-12-02) extends
// the record to { xp, bond } — the bond track ruled by David
// 2026-11-07 ("Everything in the proposal is perfect"):
// - Bond rides the XP share: when the active pet earns its
//   share it also earns bond = floor(share / 100), minimum 1,
//   capped at 300. Tier is DERIVED from points, never stored.
// - Tiers (buffs while the pet is summoned and alive; values
//   are the tier's totals, not cumulative): I Companion 25
//   (+5 DB), II Trusted 75 (+5 OB, +5 DB), III Kindred 150
//   (+5 all resists, +5 OB, +5 DB), IV Soulbound 300 (+10 DB,
//   +10 OB, +10 resists, and Shared Senses: owner +5
//   Perception while the pet is out).
// - Pet death costs 25% of current bond (rounded down);
//   dismissal / resummon / logout poofs are free.
// - Decay has no clocks: at each owner XP award, every
//   profile that was NOT the active pet loses 2 bond (floor 0).
// ============================================================

import { levelForXp, xpForLevel } from "../../progression/xp-engine.js";

/** Fraction of an owner's XP award the active pet earns. */
export const PET_XP_SHARE = 0.5;

/** Bond points cap (the Tier IV threshold). */
export const BOND_CAP = 300;

/** Bond lost per owner XP award by profiles that were not the active pet. */
export const BOND_DECAY_PER_AWARD = 2;

/** Fraction of current bond lost when the pet dies. */
export const BOND_DEATH_FRACTION = 0.25;

/** Owner Perception bonus from a Soulbound pet that is out (Tier IV). */
export const SHARED_SENSES_BONUS = 5;

/**
 * Bond tiers (David, 2026-11-07). `min` is the points
 * threshold; db/ob/resist are the tier's TOTALS (a higher tier
 * replaces, never stacks on, the lower tiers' values).
 */
export const BOND_TIERS = [
    { tier: 0, min: 0,   name: "Unbonded",  db: 0,  ob: 0,  resist: 0 },
    { tier: 1, min: 25,  name: "Companion", db: 5,  ob: 0,  resist: 0 },
    { tier: 2, min: 75,  name: "Trusted",   db: 5,  ob: 5,  resist: 0 },
    { tier: 3, min: 150, name: "Kindred",   db: 5,  ob: 5,  resist: 5 },
    { tier: 4, min: 300, name: "Soulbound", db: 10, ob: 10, resist: 10 },
];

/**
 * The resist channels "all resists" covers: the EQ resist
 * structure stored in system.resistances (fire/cold/magic/
 * poison/disease/corruption — module/utils/inventory/
 * catalog-picker.js). Bond resists ride the spellEffects
 * channel as synthetic resist-<channel> entries, the same sum
 * elementResistFor (base-spell.js) and its identical copies
 * (damage-pipeline.js, combat-rolls.js, signature-abilities
 * .js) perform for every RR and damage roll.
 */
export const BOND_RESIST_CHANNELS = ["fire", "cold", "magic", "poison", "disease", "corruption"];

/** Bond points on a profile (legacy {xp}-only records read 0). */
export function bondPointsOf(profile) {
    const b = Math.floor(Number(profile?.bond) || 0);
    return Math.max(0, Math.min(BOND_CAP, b));
}

/**
 * The bond tier for a profile (or a raw points number).
 * Derived from points every call — never stored.
 */
export function bondTierFor(profileOrPoints) {
    const pts = typeof profileOrPoints === "number"
        ? Math.max(0, Math.min(BOND_CAP, Math.floor(profileOrPoints) || 0))
        : bondPointsOf(profileOrPoints);
    let current = BOND_TIERS[0];
    for (const t of BOND_TIERS) if (pts >= t.min) current = t;
    return current;
}

/**
 * Full bond picture for a profile: points, tier, the tier's
 * buff totals, and the next tier's threshold (null at cap).
 */
export function bondBonusesFor(profileOrPoints) {
    const pts = typeof profileOrPoints === "number"
        ? Math.max(0, Math.min(BOND_CAP, Math.floor(profileOrPoints) || 0))
        : bondPointsOf(profileOrPoints);
    const t = bondTierFor(pts);
    const next = BOND_TIERS[t.tier + 1] ?? null;
    return {
        bond: pts,
        tier: t.tier,
        name: t.name,
        db: t.db,
        ob: t.ob,
        resist: t.resist,
        nextAt: next ? next.min : null,
    };
}

/** Bond earned from one XP share: floor(share / 100), minimum 1 (0 when no share was earned). */
export function bondGainForShare(share) {
    const s = Math.floor(Number(share) || 0);
    if (s <= 0) return 0;
    return Math.max(1, Math.floor(s / 100));
}

/** Bond lost when a pet dies: 25% of current bond, rounded down. */
export function bondDeathCostFor(bond) {
    return Math.floor(bondPointsOf({ bond }) * BOND_DEATH_FRACTION);
}

/**
 * Pure decay plan for one owner XP award: every profile except
 * the active pet's loses BOND_DECAY_PER_AWARD bond (floor 0).
 * @param {object} profiles - raw system.petProfiles record
 * @param {string|null} activeProfileId - the active pet's profile key (null = no active pet: all decay)
 * @returns {{updates: Object<string, number>, decayed: Array<{profileId, before, after}>}}
 *   updates maps profile key -> new bond points (changed profiles only).
 */
export function planBondDecay(profiles, activeProfileId) {
    const updates = {};
    const decayed = [];
    for (const [key, raw] of Object.entries(profiles ?? {})) {
        if (!raw || typeof raw !== "object") continue;
        if (activeProfileId && key === String(activeProfileId)) continue;
        const before = bondPointsOf(raw);
        const after = Math.max(0, before - BOND_DECAY_PER_AWARD);
        if (after !== before) {
            updates[key] = after;
            decayed.push({ profileId: key, before, after });
        }
    }
    return { updates, decayed };
}

/**
 * The synthetic spellEffects entries carrying a profile's bond
 * resist bonus: one resist-<channel> entry per EQ resist
 * channel, source "bond" (dispel strips spell/song/proc only,
 * so bond entries are never dispelled). Pure function of the
 * profile — the sync replaces the whole bond set, exactly the
 * disease-effects (Stage 4A) pattern.
 */
export function bondEffectEntries(profileOrPoints) {
    const { resist, name } = bondBonusesFor(profileOrPoints);
    if (resist <= 0) return [];
    return BOND_RESIST_CHANNELS.map(channel => ({
        id: `bond-resist-${channel}`,
        source: "bond",
        kind: "buff",
        category: "buff",
        label: `Bond (${name}) — Resist ${channel} +${resist}`,
        name: `Bond (${name}) — Resist ${channel} +${resist}`,
        scaledTarget: `resist-${channel}`,
        scaledValue: resist,
        roundsLeft: null,
    }));
}

/**
 * Pure planner for the bond effect sync: given the pet's
 * current spellEffects and its owner's profile, returns the
 * next spellEffects (bond entries replaced wholesale) and
 * whether anything changed.
 */
export function planBondEffectSync({ spellEffects = [], profile = null } = {}) {
    const fx = Array.isArray(spellEffects) ? spellEffects : [];
    const next = [...fx.filter(e => e?.source !== "bond"), ...bondEffectEntries(profile)];
    return { next, changed: JSON.stringify(next) !== JSON.stringify(fx) };
}

const MODULE_ID = "eqrmss";

/**
 * THE profile key for a pet actor (per-tier keying, David
 * 2026-12-03): the petProfileId flag stamped at summon from
 * the spell's pet key ("cavorting-bones", "leering-corpse",
 * "s01-l001-warder", ...). Pets summoned before the split
 * carry no such flag — fall back to the petCreatureId flag,
 * which WAS the profile key in the creature-keyed era, so a
 * still-live pet's profile keeps resolving until it is
 * re-summoned and its line's legacy profile is claimed. Every
 * profile consumer resolves through here — no call site reads
 * a flag for profile purposes directly. (The creature flag
 * itself remains the key for creature-shaped things — stats
 * scaling and the disease-immunity raceKey — and is read
 * directly where those are meant.)
 * @param {Actor} pet
 * @returns {string|null}
 */
export function profileIdForPet(pet) {
    if (!pet) return null;
    try {
        return pet.getFlag?.(MODULE_ID, "petProfileId")
            ?? pet.getFlag?.(MODULE_ID, "petCreatureId")
            ?? null;
    } catch (e) {
        return null;
    }
}

/**
 * Profiles belong on the WORLD actor. Callers often hold an
 * unlinked token's synthetic actor instead (sheets opened from a
 * token, casts resolved through a token): it shares the base
 * actor's id but is a separate, ephemeral document, so a profile
 * written to it evaporates when the token is deleted — the exact
 * failure the owner-side design exists to prevent. Resolve any
 * such stand-in to the world actor with the same id. (Field find
 * 2026-11-13: a 10,500-XP skeleton profile stranded on the token
 * copy while the base actor — and the pet sheet, which reads the
 * base — had none.)
 */
function baseOwnerOf(owner) {
    if (!owner) return owner;
    try {
        const world = globalThis.game?.actors?.get?.(owner.id);
        return world ?? owner;
    } catch (e) {
        return owner;
    }
}

/** Owner's live level (the pet-level cap). */
export function ownerLevelOf(owner) {
    return Math.max(1, Math.floor(Number(owner?.system?.attributes?.level?.value) || 1));
}

/**
 * Read a pet profile from the owner. Returns { xp, bond } or
 * null. Legacy Stage 1 records carry { xp } only — their bond
 * reads as 0 and is written on the next profile update.
 * @param {Actor} owner
 * @param {string} profileId - profile key (the summon spell's pet key)
 */
export function getPetProfile(owner, profileId) {
    if (!owner || !profileId) return null;
    const p = owner.system?.petProfiles?.[String(profileId)];
    if (!p) return null;
    return {
        xp: Math.max(0, Math.floor(Number(p.xp) || 0)),
        bond: bondPointsOf(p),
    };
}

/** Effective level of a profile for this owner (derived, capped). */
export function profileLevelFor(owner, profile) {
    if (!owner || !profile) return 1;
    return Math.max(1, Math.min(levelForXp(profile.xp), ownerLevelOf(owner)));
}

/**
 * Get the profile for a creature kind, creating (seeding) it when
 * absent. Seed level = the level the current summon would have
 * produced, stored as the XP that level corresponds to on the
 * owner's curve.
 *
 * @returns {Promise<{profile: {xp:number, bond:number}, created: boolean}>}
 */
export async function ensurePetProfile(owner, profileId, seedLevel) {
    const base = baseOwnerOf(owner);
    const existing = getPetProfile(base, profileId);
    if (existing) return { profile: existing, created: false };
    // Adopt a profile stranded on an unlinked token copy, if any,
    // rather than reseeding over it.
    if (base !== owner) {
        const stranded = getPetProfile(owner, profileId);
        if (stranded) {
            try {
                await base.update({ [`system.petProfiles.${profileId}`]: stranded });
            } catch (e) { /* non-fatal: proceed with the in-memory profile */ }
            return { profile: stranded, created: false };
        }
    }
    const seed = Math.max(1, Math.min(Math.floor(Number(seedLevel) || 1), ownerLevelOf(base)));
    const profile = { xp: xpForLevel(seed), bond: 0 };
    try {
        await base.update({ [`system.petProfiles.${profileId}`]: profile });
    } catch (e) { /* non-fatal: caller proceeds with the in-memory profile */ }
    return { profile, created: true };
}

/**
 * Lazy legacy claim (per-tier split, 2026-12-03): profiles
 * written before the split live under the CREATURE key
 * ("skeleton"). When a pet of that creature is summoned under
 * a tier key that has no profile of its own, the legacy
 * profile MOVES to the tier key (copy + delete) before the
 * caller's seeding/lookup proceeds — the first summon of a
 * creature line after the split claims the legacy profile for
 * that tier, whichever tier that happens to be; later tiers
 * find no legacy key and seed fresh. No-op when the tier
 * already has a profile, when there is no legacy profile, or
 * when tier key and creature key coincide (direct-key pets,
 * whose profile key never changed).
 * @returns {Promise<boolean>} true when a profile was claimed
 */
export async function claimLegacyPetProfile(owner, profileId, creatureId) {
    const base = baseOwnerOf(owner);
    if (!base || !profileId || !creatureId) return false;
    if (String(profileId) === String(creatureId)) return false;
    if (getPetProfile(base, profileId)) return false;
    const legacy = getPetProfile(base, creatureId);
    if (!legacy) return false;
    try {
        await base.update({
            [`system.petProfiles.${profileId}`]: legacy,
            [`system.petProfiles.-=${creatureId}`]: null,
        });
    } catch (e) {
        return false;
    }
    return true;
}

/**
 * Add XP to a profile. Returns the before/after picture, or null
 * when there is no profile or nothing to add.
 */
export async function grantPetXp(owner, profileId, amount) {
    const base = baseOwnerOf(owner);
    const amt = Math.max(0, Math.floor(Number(amount) || 0));
    const before = getPetProfile(base, profileId);
    if (!before || amt <= 0) return null;
    const levelBefore = profileLevelFor(base, before);
    const after = { xp: before.xp + amt, bond: before.bond };
    try {
        await base.update({ [`system.petProfiles.${profileId}`]: after });
    } catch (e) {
        return null;
    }
    return { before, after, levelBefore, levelAfter: profileLevelFor(base, after) };
}

/**
 * Add the bond earned from one XP share (Stage 2 gain rule:
 * floor(share / 100), minimum 1, cap 300) to a profile.
 * Returns the before/after bond picture, or null when there
 * is no profile or no share was earned.
 */
export async function grantBondFromShare(owner, profileId, share) {
    const base = baseOwnerOf(owner);
    const gain = bondGainForShare(share);
    if (gain <= 0) return null;
    const before = getPetProfile(base, profileId);
    if (!before) return null;
    const tierBefore = bondTierFor(before);
    const after = { xp: before.xp, bond: Math.min(BOND_CAP, before.bond + gain) };
    if (after.bond === before.bond) {
        return { before, after, gain: 0, tierBefore, tierAfter: tierBefore };
    }
    try {
        await base.update({ [`system.petProfiles.${profileId}`]: after });
    } catch (e) {
        return null;
    }
    return { before, after, gain: after.bond - before.bond, tierBefore, tierAfter: bondTierFor(after) };
}

/**
 * Apply award-driven decay (Stage 2): every profile on the
 * owner except the active pet's loses 2 bond (floor 0). Runs
 * on owner XP awards only — no clocks, so an idle campaign
 * never decays. Writes all changed profiles in one update.
 * @returns {Promise<{decayed: Array<{profileId, before, after}>}>}
 */
export async function applyBondDecay(owner, activeProfileId) {
    const base = baseOwnerOf(owner);
    const profiles = base?.system?.petProfiles ?? {};
    const { updates, decayed } = planBondDecay(profiles, activeProfileId);
    if (!decayed.length) return { decayed };
    const write = {};
    for (const [key, bond] of Object.entries(updates)) {
        const prof = getPetProfile(base, key);
        if (prof) write[`system.petProfiles.${key}`] = { xp: prof.xp, bond };
    }
    if (Object.keys(write).length) {
        try { await base.update(write); } catch (e) { /* non-fatal */ }
    }
    return { decayed };
}

/**
 * Apply the death cost (Stage 2): the profile of the pet kind
 * that died loses 25% of its current bond (rounded down).
 * Called from the updateActor death hook — dismissal and
 * logout poofs delete the pet actor without a death
 * transition, so they never reach here and stay free.
 * @param {Actor} pet - the pet actor that died
 * @returns {Promise<object|null>} cost detail, or null when
 *   the pet's owner/profile cannot be resolved.
 */
export async function applyBondDeathCost(pet) {
    if (!pet) return null;
    const ownerId = pet.system?.pet?.owner ?? pet.getFlag?.(MODULE_ID, "ownerId");
    const creatureId = pet.getFlag?.(MODULE_ID, "petCreatureId");
    const profileId = profileIdForPet(pet);
    if (!ownerId || !profileId) return null;
    const owner = globalThis.game?.actors?.get?.(ownerId) ?? null;
    if (!owner) return null;
    const base = baseOwnerOf(owner);
    const before = getPetProfile(base, profileId);
    if (!before) return null;
    const cost = bondDeathCostFor(before.bond);
    const tierBefore = bondTierFor(before);
    const after = { xp: before.xp, bond: before.bond - cost };
    if (cost > 0) {
        try {
            await base.update({ [`system.petProfiles.${profileId}`]: after });
        } catch (e) {
            return null;
        }
    }
    return {
        owner: base, creatureId, profileId, cost,
        bondBefore: before.bond, bondAfter: after.bond,
        tierBefore, tierAfter: bondTierFor(after),
        petName: pet.name ?? "Pet", ownerName: base?.name ?? "Owner",
    };
}

/**
 * The bond bonuses a live pet currently carries, resolved
 * from its owner's profile (world actor). Zero bonuses when
 * the pet has no resolvable owner/profile (familiars and
 * swarm pets have no profiles and always land here).
 * @param {Actor} pet
 * @returns {{bond, tier, name, db, ob, resist, nextAt}}
 */
export function bondBonusesForPet(pet) {
    const zero = bondBonusesFor(0);
    if (!pet) return zero;
    try {
        const ownerId = pet.system?.pet?.owner ?? pet.getFlag?.(MODULE_ID, "ownerId");
        const profileId = profileIdForPet(pet);
        if (!ownerId || !profileId) return zero;
        const owner = globalThis.game?.actors?.get?.(ownerId) ?? null;
        if (!owner) return zero;
        const profile = getPetProfile(baseOwnerOf(owner), profileId);
        return profile ? bondBonusesFor(profile) : zero;
    } catch (e) {
        return zero;
    }
}

/**
 * Sync a live pet's bond resist entries into its
 * system.status.spellEffects (idempotent wholesale replace of
 * the source "bond" set — the disease-effects pattern). The
 * entries are a pure function of the owner's profile; when
 * the pet is dismissed or dies its actor is deleted, so the
 * buffs vanish with it and need no cleanup writes.
 * @param {Actor} pet
 */
export async function syncBondEffects(pet) {
    if (!pet) return;
    try {
        const ownerId = pet.system?.pet?.owner ?? pet.getFlag?.(MODULE_ID, "ownerId");
        const profileId = profileIdForPet(pet);
        const owner = ownerId ? (globalThis.game?.actors?.get?.(ownerId) ?? null) : null;
        const profile = owner && profileId
            ? getPetProfile(baseOwnerOf(owner), profileId)
            : null;
        const { next, changed } = planBondEffectSync({
            spellEffects: pet.system?.status?.spellEffects ?? [],
            profile,
        });
        if (changed) {
            await pet.update({ "system.status.spellEffects": next });
        }
    } catch (e) { /* non-fatal */ }
}

/**
 * Shared Senses (Tier IV): +5 to the owner's Perception while
 * a Soulbound pet is summoned and alive. Read live from the
 * active pet's profile — the caller (the player sheet's skill
 * roll, which computes skill totals live at roll time) adds
 * it to that roll only; nothing is stored anywhere.
 * @param {Actor} owner
 * @returns {number} SHARED_SENSES_BONUS or 0
 */
export function sharedSensesBonusFor(owner) {
    const pet = findActiveCombatPet(owner);
    if (!pet) return 0;
    return bondBonusesForPet(pet).tier >= 4 ? SHARED_SENSES_BONUS : 0;
}

/** True when any candidate key/name identifies the Perception skill. */
export function isPerceptionSkillKey(...candidates) {
    for (const c of candidates) {
        if (String(c ?? "").toLowerCase().replace(/[^a-z0-9]/g, "") === "perception") return true;
    }
    return false;
}

/** Is this pet actor alive? (hits.value is damage TAKEN in eqrmss.) */
function petIsAlive(pet) {
    const max = Number(pet?.system?.hits?.max) || 0;
    const taken = Number(pet?.system?.hits?.value) || 0;
    return max <= 0 ? true : taken < max;
}

/**
 * The owner's active combat pet (warders ride the combat slot),
 * or null. Mirrors pet-lifecycle's findAllCasterPets matching
 * (system.pet.owner, flag fallback), narrowed to one living
 * combat pet — the one-pet limit means there is at most one.
 */
export function findActiveCombatPet(owner) {
    if (!owner) return null;
    try {
        const pets = (globalThis.game?.actors ?? []).filter(a =>
            a?.type === "pet" &&
            (a?.system?.pet?.owner === owner.id || a?.getFlag?.(MODULE_ID, "ownerId") === owner.id));
        return pets.find(p =>
            (p?.system?.pet?.petType ?? "combat") === "combat" && petIsAlive(p)) ?? null;
    } catch (e) {
        return null;
    }
}

/**
 * Award the active pet its share of an owner's XP award (50%).
 * Called by the XP award sites after the owner's XP lands.
 * Mirrors the new totals onto the live pet and, on a level-up,
 * re-derives the pet's stats at the new level + posts the note.
 * Stage 2: the share also earns bond (grantBondFromShare),
 * and every award first decays the bond of the owner's OTHER
 * profiles (applyBondDecay) — including awards with no pet
 * out, where all profiles decay.
 *
 * @returns {Promise<object|null>} share detail, or null when no
 *   eligible pet is active / nothing was granted.
 */
export async function shareXpWithActivePet(owner, awardAmount) {
    const award = Math.floor(Number(awardAmount) || 0);
    if (!owner || award <= 0) return null;
    const pet = findActiveCombatPet(owner);
    // Per-tier keying (2026-12-03): profile operations key by
    // the pet's PROFILE id (its spell tier); the creature id is
    // read separately and used only for the creature-shaped
    // level-up stats lookup below.
    const profileId = pet ? profileIdForPet(pet) : null;
    const creatureId = pet?.getFlag?.(MODULE_ID, "petCreatureId") ?? null;

    // Bond decay (Stage 2) rides the same award event: every
    // profile that was NOT the active pet loses 2 bond. This
    // runs even when no pet is out — then every profile decays.
    // No award, no decay (the award <= 0 return above).
    try { await applyBondDecay(owner, profileId); } catch (e) { /* non-fatal */ }

    if (!pet) return null;
    if (!profileId) return null;

    // Pets summoned before profiles existed get seeded at the
    // level they currently are, then earn from there.
    await ensurePetProfile(owner, profileId,
        Number(pet.system?.attributes?.level?.value) || 1);

    const share = Math.floor(award * PET_XP_SHARE);
    if (share <= 0) return null;
    const res = await grantPetXp(owner, profileId, share);
    if (!res) return null;

    // Bond gain (Stage 2): the same share earns bond points.
    let bondRes = null;
    try { bondRes = await grantBondFromShare(owner, profileId, share); } catch (e) { /* non-fatal */ }
    const bondTierUp = !!(bondRes && bondRes.tierAfter.tier > bondRes.tierBefore.tier);

    try {
        const updates = {
            "system.pet.profileXp": res.after.xp,
            "system.pet.profileLevel": res.levelAfter,
        };
        if (bondRes) updates["system.pet.profileBond"] = bondRes.after.bond;
        if (res.levelAfter > res.levelBefore) {
            const creature = globalThis.game?.eqrmss?.races?.[creatureId] ?? null;
            if (creature) {
                const { scalePetStats } = await import("./summon-pet.js");
                const stats = scalePetStats(creature, res.levelAfter);
                updates["system.attributes.level.value"] = res.levelAfter;
                updates["system.hits.base"] = stats.hits;
                updates["system.hits.max"] = stats.hits;
                updates["system.pet.scaling"] = {
                    hits: stats.hits,
                    defense: stats.defense,
                    ob: stats.ob,
                };
            }
        }
        await pet.update(updates);
        // A bond tier change re-derives the pet's buffs (DB via
        // the combat-stat sync, resists via the bond effect
        // sync) at the same moment a level-up does.
        if (res.levelAfter > res.levelBefore || bondTierUp) {
            try {
                const { syncPetCombatStats } = await import("./pet-equipment.js");
                await syncPetCombatStats(pet);
            } catch (e) { /* non-fatal */ }
            try { await syncBondEffects(pet); } catch (e) { /* non-fatal */ }
        }
    } catch (e) { /* non-fatal */ }

    if (res.levelAfter > res.levelBefore) {
        try {
            await globalThis.ChatMessage?.create({
                speaker: globalThis.ChatMessage.getSpeaker({ actor: owner }),
                content: `<p><em>${pet.name} has grown to level ${res.levelAfter}! (companion XP ${res.after.xp})</em></p>`
            });
        } catch (e) { /* non-fatal */ }
    }
    if (bondTierUp) {
        try {
            await globalThis.ChatMessage?.create({
                speaker: globalThis.ChatMessage.getSpeaker({ actor: owner }),
                content: `<p><em>${pet.name}'s bond with ${owner.name} deepens — Tier ${["", "I", "II", "III", "IV"][bondRes.tierAfter.tier]} ${bondRes.tierAfter.name} (${bondRes.after.bond} bond).</em></p>`
            });
        } catch (e) { /* non-fatal */ }
    }
    return { pet, creatureId, profileId, share, bond: bondRes, ...res };
}
