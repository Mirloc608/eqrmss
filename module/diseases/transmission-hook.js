// ============================================================
// EQRMSS — Disease Transmission Hook (Stage 2, 2026-12-02)
//
// Foundry-side executor for transmission on attack. Called
// from rollWeaponAttack (module/combat/combat-rolls.js) at
// the end of attack resolution — the latest point where the
// crit result, the target token, and the applied-damage
// facts are all in scope — with the gathered attack facts.
// The decision itself is pure logic (transmission.js); this
// file only reads actors, rolls the canonical Disease RR,
// writes the victim state, and returns the chat fragment
// that joins the attack card ("" when nothing happened —
// non-transmitting attacks stay silent).
//
// Disease RR: the canonical path — rrTargetNumber (Table
// 15.5) + rrOpenEnded from module/spells/base-spell.js, as
// Harm Touch rolls it in module/combat/signature-abilities
// .js. The "attack level" is the DISEASE's catalog level;
// the victim adds the system's unified disease resistance
// (elementResistFor "disease" + the sheet's Poison/Disease
// RR block) PLUS the catalog's per-disease resistModifiers
// when they apply (§2.1/§5.4). No parallel formula.
// ============================================================

import { rrTargetNumber, rrOpenEnded, elementResistFor } from "../spells/base-spell.js";
import { loadDiseaseCatalog, effectiveLevel } from "./diseases.js";
import {
    transmissionDecision, startingSeverity, countersForTier,
    perDiseaseResistBonus, buildDiseaseState, addDiseaseState
} from "./transmission.js";
import { victimIdentityOf } from "./immunity.js";
import { isWorn } from "../utils/equipment/equipment-utils.js";

// Catalog memo: attacks are infrequent and the catalog is
// static data; a failed load is NOT memoized, so the next
// attack retries the fetch.
let _catalogPromise = null;
function catalogOnce() {
    if (!_catalogPromise) {
        _catalogPromise = loadDiseaseCatalog().then(c => {
            if (!c) _catalogPromise = null;
            return c;
        });
    }
    return _catalogPromise;
}

/** Shared with Stage 3 (progression-hook.js): the memoized
 *  catalog promise. */
export function diseaseCatalog() {
    return catalogOnce();
}

/**
 * Shared with Stage 3: the victim's assembled disease
 * resistance for one disease — the system's unified sum
 * (elementResistFor "disease" + the sheet's Poison/Disease
 * RR block) PLUS the catalog's per-disease resistModifiers.
 * Stage 2's transmission RR and Stage 3's progression RR
 * assemble resistance through this one function so the two
 * can never drift into parallel formulas.
 */
export function diseaseResistFor(targetActor, record) {
    const perDisease = perDiseaseResistBonus(
        record,
        targetActor?.getFlag?.("eqrmss", "raceId") ?? "",
        targetActor?.system?.fixed_info?.race ?? ""
    );
    return {
        total: elementResistFor(targetActor, "disease")
            + legacyPoisonDiseaseResist(targetActor)
            + perDisease,
        perDisease
    };
}

/** The sheet's Poison/Disease resistance-roll block
 *  (system.resistance_rolls.poison_disease: value + race_mod
 *  = total). Replicated exactly from signature-abilities.js
 *  (Harm Touch) — keep the two identical: a stored .total is
 *  respected when present, else value + race_mod. */
function legacyPoisonDiseaseResist(target) {
    const pd = target?.system?.resistance_rolls?.poison_disease;
    if (!pd) return 0;
    if (pd.total !== undefined && pd.total !== null && pd.total !== ""
        && Number.isFinite(Number(pd.total))) {
        return Number(pd.total);
    }
    return (Number(pd.value) || 0) + (Number(pd.race_mod) || 0);
}

function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
}

const TIER_LABEL = { mild: "Mild", moderate: "Moderate", serious: "Serious", extreme: "Extreme" };

/**
 * Resolve disease transmission for one completed weapon
 * attack. ctx (gathered by combat-rolls.js):
 * { attacker, weaponItem, targetActor, targetName,
 *   weaponType, missileAttack, tableName, critFired,
 *   critTypes, causesBleeding, concussionHits,
 *   hitLocationKey, targetArmorType }
 * Returns an HTML fragment for the attack chat card, or ""
 * when the attack does not transmit (the common case).
 * Never throws into the attack flow — the caller also wraps
 * it, and every step here fails soft.
 */
export async function resolveDiseaseTransmission(ctx = {}) {
    const {
        attacker, weaponItem, targetActor, targetName = "Target",
        weaponType = "", missileAttack = false, tableName = "",
        critFired = false, critTypes = [], causesBleeding = false,
        concussionHits = 0, hitLocationKey = null, targetArmorType = null
    } = ctx ?? {};
    if (!attacker || !weaponItem) return "";

    // Cheap gates before any catalog fetch: natural melee
    // weaponry only, and a targeted token (untargeted hits
    // never roll — ruling 2026-12-02 17:38).
    const sys = weaponItem.system ?? {};
    if (String(weaponType ?? sys.type ?? "").toLowerCase() !== "natural" || missileAttack) return "";
    if (!targetActor) return "";

    const catalog = await catalogOnce();
    if (!catalog) return "";

    // Armor coverage of the target: worn armor pieces' slots.
    const coveredSlots = [...(targetActor.items?.contents ?? targetActor.items ?? [])]
        .filter(i => i?.type === "armor" && isWorn(i))
        .map(i => String(i.system?.armorLocation ?? i.system?.slot ?? "").toLowerCase())
        .filter(Boolean);

    const decision = transmissionDecision({
        attacker: {
            creatureType: attacker.system?.details?.creatureType
                ?? attacker.getFlag?.("eqrmss", "creatureType") ?? attacker.type ?? "",
            raceKey: "",
            raceName: attacker.system?.fixed_info?.race ?? "",
            storedDiseased: attacker.system?.details?.diseased ?? null,
            // Life Status build (2026-12-04): the flag-stamped
            // form wins over the race-name parse downstream.
            form: attacker.getFlag?.("eqrmss", "undeadForm") ?? null
        },
        // Stage 4C: the victim's identity for the immunity
        // gate (ghosts / spectres / constructs / clockworks /
        // skeletons / banshees never roll the Disease RR).
        victim: victimIdentityOf(targetActor),
        weapon: {
            weaponType,
            weaponTemplate: sys.weaponTemplate ?? "",
            attackTable: tableName,
            weaponName: weaponItem.name ?? "",
            missile: missileAttack
        },
        targeted: true,
        hasCrit: !!critFired,
        critTypes,
        causesBleeding: !!causesBleeding,
        concussionHits: Number(concussionHits) || 0,
        hitLocationKey,
        coveredSlots,
        targetArmorType
    }, catalog);
    if (!decision.transmit) return "";

    const record = decision.record;
    const diseaseLevel = effectiveLevel(record);
    if (diseaseLevel == null) return ""; // scalable/level-less records never roll off an attack

    // ---- Disease RR (canonical Table 15.5 path) ----
    const victimLevel = Number(targetActor.system?.attributes?.level?.value) || 1;
    const need = rrTargetNumber(diseaseLevel, victimLevel);
    const rr = await rrOpenEnded();
    const { total: resist, perDisease } = diseaseResistFor(targetActor, record);
    const rrTotal = rr.total + resist;
    const margin = need - rrTotal; // > 0: the victim fell short by this much
    const diseaseName = record.name ?? decision.diseaseKey;
    const resistNote = perDisease ? ` (incl. +${perDisease} vs ${esc(diseaseName)})` : "";
    let html = `<p><strong>Disease resistance roll — ${esc(diseaseName)}</strong> (${esc(targetName)}): ${rr.rolls.join(", ")} = ${rr.total} + ${resist} disease resist${resistNote} = <strong>${rrTotal}</strong> vs ${need} (disease level ${diseaseLevel} vs level ${victimLevel})`;

    if (margin <= 0) {
        html += ` — <strong>RESISTED</strong>. No infection.</p>`;
        return html;
    }

    const tier = startingSeverity(record, margin);
    const counters = countersForTier(catalog, tier, margin);
    html += ` — <strong>FAILED by ${margin}</strong>.`;

    // ---- Victim state (Stage 3 progresses it) ----
    // Persistent state normalizes to the world actor
    // (unlinked-token pattern, as the absorb pool does).
    const baseTarget = targetActor?.isToken
        ? (globalThis.game?.actors?.get(targetActor?.token?.actorId) ?? targetActor)
        : targetActor;
    const canApply = !!(targetActor.isOwner || globalThis.game?.user?.isGM);
    const state = buildDiseaseState(record, {
        severityTier: tier,
        counters,
        attackerName: attacker.name ?? "",
        attackerId: attacker.id ?? "",
        exposedAt: Number.isFinite(Number(globalThis.game?.time?.worldTime))
            ? Number(globalThis.game.time.worldTime) : null
    });
    let applied = false;
    let already = false;
    if (canApply) {
        const { list, added } = addDiseaseState(baseTarget.system?.status?.diseases, state);
        already = !added;
        if (added) {
            await baseTarget.update({ "system.status.diseases": list });
            applied = true;
        }
    }
    const tierLabel = TIER_LABEL[tier] ?? tier;
    if (already) {
        html += `<p><em>${esc(targetName)} is already infected with ${esc(diseaseName)} — the existing infection stands.</em></p>`;
    } else if (applied) {
        html += `<p><em>${esc(targetName)} is infected with <strong>${esc(diseaseName)}</strong> — ${esc(tierLabel)}, ${counters} Disease Counter${counters === 1 ? "" : "s"}${record.onset ? `; onset ${esc(record.onset)}` : ""}.</em></p>`;
    } else {
        html += `<p><em>${esc(targetName)} is infected with <strong>${esc(diseaseName)}</strong> — ${esc(tierLabel)}, ${counters} Disease Counter${counters === 1 ? "" : "s"} — not recorded, you don't control ${esc(targetName)} (apply manually).</em></p>`;
    }
    return html;
}
