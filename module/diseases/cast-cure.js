// ============================================================
// EQRMSS — Cast-Flow Disease Curing (Stage 4B, 2026-12-02)
//
// Pure logic for curing disease STATES (system.status.
// diseases) through the real spell cast flow. No Foundry
// globals: the executor (applyCastDiseaseCure in
// progression-hook.js) reads the target, calls the planner
// here, writes state back, syncs the Stage 4A live effects,
// and returns card lines that cast-spell.js appends to the
// cast card.
//
// The removal itself is NOT re-implemented: the planner runs
// every state through progression.js's applyCureGrade — the
// Stage 3 treatment engine the sheet buttons use — so caps,
// the terminal rule (only a Critical-grade cure may treat a
// terminal disease), cure-at-zero and the terminal-clearing
// reconciliation are identical on both surfaces by
// construction.
//
// Which spells cure disease states, and at what grade, is
// the explicit mapping below (builder's call, flagged for
// David's line-by-line overrule — see the Stage 4B notes).
// It is keyed by spell NAME: the catalog carries one record
// per class/rank variant of each family spell, all the same
// spell in EQ terms. Assignment is by relative strength
// against the grade bands (Minor <= 5, Moderate <= 12,
// Serious <= 20, Critical = removes all), read from the
// spells' own cure:disease payloads in
// module/data/spells (per-cast strength = the record's
// cure:disease max/amount, summed across effects):
//
//   Cure Disease        max 5   (8 class variants, spell
//                                levels 1-22) — exactly the
//                                Minor cap; subsystem §3.2's
//                                low tier (1d4+1, max 5) agrees.
//   Counteract Disease  max 8   (7 class variants, levels
//                                22-61) — above Minor's 5,
//                                inside Moderate's 12; §3.2's
//                                mid tier.
//   Abolish Disease     max 36  (beastlord 63 / shaman 48
//                                only) — beyond Serious' 20
//                                cap, but the payload is a
//                                FINITE 36, so it maps to the
//                                highest finite grade:
//                                Serious (builder's call; it
//                                stands — David's 2026-12-02
//                                Critical ruling covered
//                                Eradicate only).
//   Eradicate Disease   2 x 30  (7 class variants, levels
//                                52-76; the paladin variant is
//                                2 x 5 — a data quirk, the
//                                name is the spell) —
//                                CRITICAL, by David's ruling
//                                (2026-12-02): Eradicate
//                                completely cures — it removes
//                                ALL counters and may treat
//                                terminal diseases. This
//                                overrules the builder's
//                                original Serious assignment
//                                (the data is a finite 2 x 30;
//                                the ruling, not the data,
//                                makes it Critical).
//
// NOT mapped, deliberately:
//   - The other ~146 spell names carrying cure:disease
//     components (150 distinct names in the catalog) are
//     heals and miscellaneous spells whose cure component is
//     incidental (e.g. Heroic Renewal, Languid Pace). Their
//     components keep doing exactly what they do today
//     (nothing in the cast flow; DoT removal only via the
//     item-effects payload pipeline). Extending this table
//     is a ruling, not a refactor — one line per spell.
//   - "Radiant Cure" (§3.2's group cure) and "Undisease" /
//     "Remove Disease" (§3.3) have NO records anywhere in
//     the spell data the system loads — there is nothing to
//     map. Undisease is an RMSS artifact, not an EQ spell
//     (David, 2026-12-02): no spell record will be created
//     for it; it remains only as the GM sheet treatment.
// ============================================================

import { applyCureGrade, CURE_GRADES } from "./progression.js";

/** The cast-cure mapping: normalized spell name -> grade key
 *  into progression.js CURE_GRADES. One entry per family
 *  spell; covers every class/rank variant of that name. */
export const CURE_SPELL_GRADES = {
    "cure disease": "minor",
    "counteract disease": "moderate",
    "abolish disease": "serious",
    "eradicate disease": "critical"
};

export function normalizeSpellName(name) {
    return String(name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

/** The cure grade a spell casts at, by name — or null when
 *  the spell is not a mapped disease cure (the common case:
 *  most casts never touch disease states). */
export function cureGradeForSpell(spellName) {
    return CURE_SPELL_GRADES[normalizeSpellName(spellName)] ?? null;
}

/** True when an effect list carries at least one disease
 *  cure in the SPELL-DATA shape ({ type: "cure",
 *  effect: "disease", ... }). (The item-effects payload
 *  shape — { type: "cure", condition: "disease" } — is a
 *  different surface and is not accepted here.) */
export function spellCuresDisease(effects) {
    if (!Array.isArray(effects)) return false;
    return effects.some(e => e
        && String(e.type ?? "").toLowerCase() === "cure"
        && String(e.effect ?? "").toLowerCase() === "disease");
}

/**
 * Plan a cast cure against a target's disease state list:
 * the mapped grade is applied to EACH state in turn (EQ
 * cure-counter behavior — a cure spell's counters work on
 * every disease the target carries), each respecting the
 * terminal rule. Input states are NOT mutated; the planner
 * works on clones, exactly as the progression executor does.
 *
 * Died states are skipped (the disease has already claimed
 * the victim; there is nothing left to cure).
 *
 * Returns { states, results, changed }:
 *   states  — the new list (cured states removed)
 *   results — one entry per state the grade actually engaged:
 *     { diseaseKey, name, removed, countersFrom, countersTo,
 *       cured, blocked, terminalCleared }
 *     (blocked = a terminal disease a non-Critical grade may
 *     not treat; the state is returned untouched)
 *   changed — true when the list differs and must be written
 */
export function planCastCure(states, gradeKey) {
    const out = { states: [], results: [], changed: false };
    const grade = CURE_GRADES[String(gradeKey ?? "").toLowerCase()];
    if (!grade || !Array.isArray(states)) {
        out.states = Array.isArray(states) ? [...states] : [];
        return out;
    }
    for (const raw of states) {
        if (!raw || typeof raw !== "object") { out.states.push(raw); continue; }
        if (raw.died) { out.states.push(raw); continue; }
        const state = { ...raw };
        const countersFrom = Math.max(0, Number(state.counters) || 0);
        const res = applyCureGrade(state, grade.key);
        if (res.blocked) {
            out.results.push({
                diseaseKey: state.diseaseKey ?? "", name: state.name ?? state.diseaseKey ?? "Disease",
                removed: 0, countersFrom, countersTo: countersFrom,
                cured: false, blocked: true, terminalCleared: false
            });
            out.states.push(raw);
            continue;
        }
        if (res.removed <= 0 && !res.cured) { out.states.push(raw); continue; }
        out.results.push({
            diseaseKey: state.diseaseKey ?? "", name: state.name ?? state.diseaseKey ?? "Disease",
            removed: res.removed, countersFrom, countersTo: Math.max(0, Number(state.counters) || 0),
            cured: res.cured, blocked: false, terminalCleared: res.terminalCleared
        });
        out.changed = true;
        if (!res.cured) out.states.push(state);
    }
    return out;
}
