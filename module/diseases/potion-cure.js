// ============================================================
// EQRMSS — Alchemy Disease Curing (Stage 5, 2026-12-06)
//
// Pure logic for curing disease STATES (system.status.
// diseases) by DRINKING an alchemy potion — the consumable
// counterpart of Stage 4B's cast-flow curing. No Foundry
// globals: the executor (applyPotionDiseaseCure in
// progression-hook.js) is called from the clicky path
// (item-effects/triggered-engine.js) when a potion is used,
// reads the recipient, calls the planner here, writes state
// back, and returns card lines the clicky card appends.
//
// The removal itself is NOT re-implemented: the planner runs
// every state through cast-cure.js's planCastCure — the same
// applyCureGrade engine the sheet buttons and cure spells
// use — so caps, the terminal rule, cure-at-zero and the
// terminal-clearing reconciliation are identical on every
// surface by construction.
//
// Which potions cure disease states, and at what grade, is
// the explicit mapping below (David's rulings, 2026-12-06):
//   - Scope: the FULL alchemy family — Kithar's Disease
//     Treatment, the three Antibody potions, and Distillate
//     of Antidote I–XIII. The poison-side potions (Ethira's
//     Poison Antidote, Elixir of Ethercleansing, Tropical
//     Cure-All) are deliberately NOT mapped: there is no
//     poison counter-state engine for them to cure into.
//   - Grades follow the family structure: the Antibody line
//     ascends Minor / Moderate / Serious; Kithar's — the
//     dedicated disease treatment — is Serious; the thirteen
//     Antidote distillates band I–IV Minor, V–VIII Moderate,
//     IX–XIII Serious.
//   - CAP (David, 2026-12-06): potions cap at Serious. NO
//     potion maps to Critical, so no brewed cure can treat a
//     terminal disease — Eradicate Disease remains the only
//     terminal cure. The cap is enforced by this table having
//     no "critical" entry.
//
// The mapping is keyed by item NAME (normalized), exactly as
// CURE_SPELL_GRADES is keyed by spell name: a brewed potion
// is created bare (name / quantity / description only), so
// the name is the one property every copy of a potion —
// brewed, bought, looted, GM-granted — is guaranteed to
// carry. The item-effect records (item-effects.json) give
// the potions their clicky payload and sheet effect line;
// the grade authority lives here alone (the item-effects
// cure payload carries no amount field — see the two
// pre-existing cure clickies — so there is no second number
// to disagree with this table).
// ============================================================

import { normalizeSpellName, planCastCure } from "./cast-cure.js";

/** The potion-cure mapping: normalized item name -> grade
 *  key into progression.js CURE_GRADES. One entry per potion
 *  in the ruled family. NO entry maps to "critical" (the
 *  Serious cap, David 2026-12-06). */
export const CURE_ITEM_GRADES = {
    "minor potion of antibody": "minor",
    "potion of antibody": "moderate",
    "greater potion of antibody": "serious",
    "kithar's disease treatment": "serious",
    "distillate of antidote i": "minor",
    "distillate of antidote ii": "minor",
    "distillate of antidote iii": "minor",
    "distillate of antidote iv": "minor",
    "distillate of antidote v": "moderate",
    "distillate of antidote vi": "moderate",
    "distillate of antidote vii": "moderate",
    "distillate of antidote viii": "moderate",
    "distillate of antidote ix": "serious",
    "distillate of antidote x": "serious",
    "distillate of antidote xi": "serious",
    "distillate of antidote xii": "serious",
    "distillate of antidote xiii": "serious"
};

/** Recipe product template slug -> item-effect id for the
 *  17 ruled potions. Product creation (tradeskill-combine-
 *  dialog.js) stamps system.triggeredEffect from this table
 *  so a brewed potion comes out usable; the data service
 *  item records carry the same ids. */
export const POTION_EFFECT_IDS = {
    "minor-potion-of-antibody": "clicky-minor-potion-of-antibody",
    "potion-of-antibody": "clicky-potion-of-antibody",
    "greater-potion-of-antibody": "clicky-greater-potion-of-antibody",
    "kithars-disease-treatment": "clicky-kithars-disease-treatment",
    "distillate-of-antidote-i": "clicky-distillate-of-antidote-i",
    "distillate-of-antidote-ii": "clicky-distillate-of-antidote-ii",
    "distillate-of-antidote-iii": "clicky-distillate-of-antidote-iii",
    "distillate-of-antidote-iv": "clicky-distillate-of-antidote-iv",
    "distillate-of-antidote-v": "clicky-distillate-of-antidote-v",
    "distillate-of-antidote-vi": "clicky-distillate-of-antidote-vi",
    "distillate-of-antidote-vii": "clicky-distillate-of-antidote-vii",
    "distillate-of-antidote-viii": "clicky-distillate-of-antidote-viii",
    "distillate-of-antidote-ix": "clicky-distillate-of-antidote-ix",
    "distillate-of-antidote-x": "clicky-distillate-of-antidote-x",
    "distillate-of-antidote-xi": "clicky-distillate-of-antidote-xi",
    "distillate-of-antidote-xii": "clicky-distillate-of-antidote-xii",
    "distillate-of-antidote-xiii": "clicky-distillate-of-antidote-xiii"
};

/** The cure grade a potion item cures at, by name — or null
 *  when the item is not a mapped disease-cure potion (the
 *  common case: most items never touch disease states). */
export function cureGradeForItem(itemName) {
    return CURE_ITEM_GRADES[normalizeSpellName(itemName)] ?? null;
}

/** True when an item (by name) is a mapped disease-cure
 *  potion — the clicky path uses this to decide whether the
 *  potion executor and quantity consumption apply. */
export function isCurePotion(itemName) {
    return cureGradeForItem(itemName) != null;
}

/** The item-effect id a recipe product template stamps as
 *  its triggeredEffect — or null for non-potion products. */
export function potionEffectIdForTemplate(template) {
    return POTION_EFFECT_IDS[String(template ?? "").trim().toLowerCase()] ?? null;
}

/**
 * Plan a potion cure against a target's disease state list:
 * the potion's mapped grade is applied to EACH state in
 * turn (EQ cure-counter behavior, identical to a cast cure),
 * each respecting the terminal rule. A thin name-keyed
 * wrapper over planCastCure — see cast-cure.js for the
 * return shape ({ states, results, changed }). An unmapped
 * item plans nothing: the input list is returned untouched
 * with no results.
 */
export function planPotionCure(states, itemName) {
    const gradeKey = cureGradeForItem(itemName);
    if (!gradeKey) {
        return { states: Array.isArray(states) ? [...states] : [], results: [], changed: false };
    }
    return planCastCure(states, gradeKey);
}
