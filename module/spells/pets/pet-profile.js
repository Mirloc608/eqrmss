// ============================================================
// PET XP PROFILES (user rulings 2026-11-06). The growth record
// for a companion pet lives ON THE OWNER, keyed by creature id
// ("fire-elemental", "skeleton", the warder's species, ...):
// summoned pets are ephemeral actors that poof on death/logout,
// so per-actor XP would evaporate with them.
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
// Stage 1 of 2: profiles + XP. The bond track (tiers, decay,
// death cost, bond buffs) is Stage 2 and will extend this record.
// ============================================================

import { levelForXp, xpForLevel } from "../../progression/xp-engine.js";

/** Fraction of an owner's XP award the active pet earns. */
export const PET_XP_SHARE = 0.5;

const MODULE_ID = "eqrmss";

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
 * Read a pet profile from the owner. Returns { xp } or null.
 * @param {Actor} owner
 * @param {string} creatureId - profile key (the resolved creature id)
 */
export function getPetProfile(owner, creatureId) {
    if (!owner || !creatureId) return null;
    const p = owner.system?.petProfiles?.[String(creatureId)];
    if (!p) return null;
    return { xp: Math.max(0, Math.floor(Number(p.xp) || 0)) };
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
 * @returns {Promise<{profile: {xp:number}, created: boolean}>}
 */
export async function ensurePetProfile(owner, creatureId, seedLevel) {
    const base = baseOwnerOf(owner);
    const existing = getPetProfile(base, creatureId);
    if (existing) return { profile: existing, created: false };
    // Adopt a profile stranded on an unlinked token copy, if any,
    // rather than reseeding over it.
    if (base !== owner) {
        const stranded = getPetProfile(owner, creatureId);
        if (stranded) {
            try {
                await base.update({ [`system.petProfiles.${creatureId}`]: stranded });
            } catch (e) { /* non-fatal: proceed with the in-memory profile */ }
            return { profile: stranded, created: false };
        }
    }
    const seed = Math.max(1, Math.min(Math.floor(Number(seedLevel) || 1), ownerLevelOf(base)));
    const profile = { xp: xpForLevel(seed) };
    try {
        await base.update({ [`system.petProfiles.${creatureId}`]: profile });
    } catch (e) { /* non-fatal: caller proceeds with the in-memory profile */ }
    return { profile, created: true };
}

/**
 * Add XP to a profile. Returns the before/after picture, or null
 * when there is no profile or nothing to add.
 */
export async function grantPetXp(owner, creatureId, amount) {
    const base = baseOwnerOf(owner);
    const amt = Math.max(0, Math.floor(Number(amount) || 0));
    const before = getPetProfile(base, creatureId);
    if (!before || amt <= 0) return null;
    const levelBefore = profileLevelFor(base, before);
    const after = { xp: before.xp + amt };
    try {
        await base.update({ [`system.petProfiles.${creatureId}`]: after });
    } catch (e) {
        return null;
    }
    return { before, after, levelBefore, levelAfter: profileLevelFor(base, after) };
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
 *
 * @returns {Promise<object|null>} share detail, or null when no
 *   eligible pet is active / nothing was granted.
 */
export async function shareXpWithActivePet(owner, awardAmount) {
    const award = Math.floor(Number(awardAmount) || 0);
    if (!owner || award <= 0) return null;
    const pet = findActiveCombatPet(owner);
    if (!pet) return null;
    const creatureId = pet.getFlag?.(MODULE_ID, "petCreatureId");
    if (!creatureId) return null;

    // Pets summoned before profiles existed get seeded at the
    // level they currently are, then earn from there.
    await ensurePetProfile(owner, creatureId,
        Number(pet.system?.attributes?.level?.value) || 1);

    const share = Math.floor(award * PET_XP_SHARE);
    if (share <= 0) return null;
    const res = await grantPetXp(owner, creatureId, share);
    if (!res) return null;

    try {
        const updates = {
            "system.pet.profileXp": res.after.xp,
            "system.pet.profileLevel": res.levelAfter,
        };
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
        if (res.levelAfter > res.levelBefore) {
            try {
                const { syncPetCombatStats } = await import("./pet-equipment.js");
                await syncPetCombatStats(pet);
            } catch (e) { /* non-fatal */ }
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
    return { pet, creatureId, share, ...res };
}
