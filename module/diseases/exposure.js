// ============================================================
// EQRMSS — Environmental Disease Exposure (Stage 4D,
// 2026-12-02)
//
// Pure logic for GM-invoked environmental exposure: some
// diseases are contracted from the environment itself —
// swamp water, miasma, leeches — with no attack at all
// (subsystem §2.4: "Environmental diseases (swamp water,
// miasma) transmit with no attack at all"). Stage 4D wires
// the trigger the design left open as the GM's call: the
// GM invokes exposure for a specific actor (the Diseases
// panel's Expose control, or a macro calling the exported
// applyExposure in progression-hook.js), the victim rolls
// the standard Disease RR, and a failure infects through
// the identical §2.2 margin machinery attack transmission
// uses (startingSeverity + countersForTier from
// transmission.js — no second band table). There is NO
// ambient or zone automation: nothing here watches scenes
// or tokens, and no exposure ever fires uninvoked. An
// automatic trigger model is David's to rule, not built.
//
// WHICH DISEASES ARE ENVIRONMENTAL is read off the
// catalog records' own vector data — the controlled
// vectorKind vocabulary Stage 1 wrote: a record counts
// when kind is "disease" and vectorKind is exactly
// "environmental". In the current catalog that is exactly
// one record: Innothule Swamp Fever ("Insect bites, leech
// attachment, or drinking unboiled swamp water"). Two
// near-misses are deliberately NOT in the set (flagged in
// the Stage 4D notes):
//   - Pox of Bertoxxulous: vectorKind "multiple" — its
//     vector mixes airborne miasma with cursed weapons
//     and rituals, and its onset text branches ("1d6
//     rounds (in combat) or 1 hour (environmental)")
//     without structuring which branch an exposure takes.
//     Ruling it in is one line here; interpreting the
//     mixed vector uninvited is not done.
//   - Putrid Breath: vectorKind "breath" — a draft stub
//     with no onset, interval, or Maximum Severity; there
//     is nothing honest to expose anyone to yet.
// Any future record written with vectorKind
// "environmental" joins the set automatically — the set
// is derived, never hand-listed.
//
// Onset: the state is built by buildDiseaseState, which
// stores the record's own onset text; Stage 3's
// progression rolls it once at first processing. For
// natural exposures that is the incubation the design
// states (§2.3: 1d6 hours to 1d4 days — Innothule's record
// says 1d4 days). Nothing here rolls onset early.
// ============================================================

import { getDisease, listDiseases } from "./diseases.js";
import {
    startingSeverity, countersForTier,
    buildDiseaseState, addDiseaseState
} from "./transmission.js";

/** Whether a catalog record is an environmental disease:
 *  a carriable disease record whose own vector data marks
 *  its vectorKind "environmental". */
export function isEnvironmentalDisease(record) {
    return !!record
        && record.kind === "disease"
        && String(record.vectorKind ?? "").toLowerCase() === "environmental";
}

/** The environmental exposure pick list: every catalog
 *  record isEnvironmentalDisease accepts, in the catalog's
 *  standard order (listDiseases). Derived from the records
 *  on every call — never a hand-maintained list. */
export function environmentalDiseases(catalog) {
    return listDiseases(catalog).filter(isEnvironmentalDisease);
}

/**
 * Plan an environmental exposure against a victim's
 * disease state list. Pure: the executor (applyExposure
 * in progression-hook.js) rolls the Disease RR, calls
 * this with the failure margin, writes the list back and
 * syncs the Stage 4A effects.
 *
 * Input: { states, catalog, diseaseKey, margin, exposedAt }
 *   margin — the Disease RR's failure margin (need -
 *     total); <= 0 means the victim resisted: no state,
 *     no change.
 *
 * The starting tier + counters come from transmission.js's
 * startingSeverity / countersForTier — the identical §2.2
 * band machinery — capped at the disease's Maximum
 * Severity by startingSeverity itself. The state is built
 * by buildDiseaseState with no attacker (exposure has
 * none: source stays the empty attacker the builder
 * defaults to) and the record's own onset text, which
 * Stage 3 rolls as the natural-exposure incubation.
 * Re-infection parity with every other path: a victim
 * already carrying the disease keeps the standing state.
 *
 * Returns null when nothing can happen (resisted, unknown
 * disease, or a disease that is not environmental), else
 * { list, added, already, state, tier, counters, record }.
 */
export function planExposure(input = {}) {
    const { states, catalog, diseaseKey, margin, exposedAt = null } = input ?? {};
    const m = Math.floor(Number(margin) || 0);
    if (m <= 0) return null;
    const record = getDisease(catalog, diseaseKey);
    if (!isEnvironmentalDisease(record)) return null;
    const tier = startingSeverity(record, m);
    if (!tier) return null;
    const counters = countersForTier(catalog, tier, m);
    const state = buildDiseaseState(record, {
        severityTier: tier,
        counters,
        exposedAt: exposedAt ?? null
    });
    const { list, added } = addDiseaseState(states, state);
    return { list, added, already: !added, state, tier, counters, record };
}
