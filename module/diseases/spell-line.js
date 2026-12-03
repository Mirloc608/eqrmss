// ============================================================
// EQRMSS — Spell-Line Disease Casting (Stage 4C, 2026-12-02)
//
// Pure logic for infecting through the real spell cast
// flow: a mapped disease-line spell whose target FAILS the
// spell's own Resistance Roll ALSO lays down a disease
// state from the line's scalable catalog template
// (module/data/diseases/diseases.json, kind "spell-line").
// No second RR is rolled — the spell RR's failure margin
// drives the standard §2.2 machinery (startingSeverity +
// countersForTier from transmission.js, the identical
// functions attack transmission uses), capped at the
// template's Maximum Severity. The spell's ordinary effects
// (its DoT, debuffs, damage) apply exactly as before — the
// disease state is in addition (coexistence flagged in the
// Stage 4C notes). Resisted spells change nothing.
//
// Which spells belong to which line is the explicit
// mapping below (builder's call, flagged for David's
// line-by-line overrule — see the Stage 4C notes). It is
// keyed by spell NAME and covers every class/rank variant
// of that name. Membership is David's own §4 source lines
// (the catalog templates' sourceLine fields), restricted
// to names that actually exist in the loaded spell data:
//
//   Cloud / Miasma (§4.1): Disease Cloud, Infectious
//     Cloud, Miasmic Spear, Putrefaction — all four of
//     David's names exist. (Putrefaction's payload is
//     magic-element DoTs, not disease — mapped on David's
//     source line regardless; flagged in the notes.)
//   Wasting / Sicken (§4.2): Sicken, Scourge, Plague.
//     "Pox" and "Pandemic" have NO record under those
//     exact names in the loaded data (Pox of Bertoxxulous
//     is a §5 named disease with its own profile, not this
//     line's spell; the Pandemic spells in data are all
//     NPC-named era variants) — unmapped.
//   Cardiac / Cor (§4.3): Heart Flutter, Asystole,
//     Cessation of Cor. "Arrest" has no record. Asystole
//     maps to the LINE template (its §5.6 profile is the
//     line's anchor, per §4.3) — flagged in the notes.
//   Cripple / Slow (§4.4): Turgur's Insects, Cripple,
//     Incapacitate. "Subjugate" exists but its payload is
//     a charm (control), with no slow/disease component —
//     deliberately UNMAPPED (flagged in the notes).
//   Malo / Resistance (§4.5): Malaisement, Malo. "Malise"
//     and "Malosinete" have no records under those exact
//     names; the data's large Malo-variant family (Malosi,
//     Malos, Malis, Malosinia, Malosenete, "Malaise", ...)
//     is genuinely ambiguous against David's four-name
//     line — unmapped candidates, listed in the notes.
//   Pyre / Necrotic Fever (§4.6): Ignite Blood, Pyre of
//     Mori. "Brood Fever" has no record. The many other
//     "Pyre of X" necromancer fire DoTs are era variants
//     David's line does not name — unmapped candidates.
//
// NOT mapped, deliberately: every other disease-payload
// spell (~380 names carry disease damage/DoT/debuff/cure
// components). Disease ELEMENT alone does not make a spell
// a line spell — shadowknight disease bites, shaman
// named-disease spells (Affliction, Dark Plague — those
// names belong to §8 catalog disease rows, not the six
// lines), and era variants stay exactly as they are today.
// Extending this table is a ruling, not a refactor — one
// line per spell.
//
// SCALING (builder's call, flagged in the notes): the
// templates encode level: null, levelScalable: true and
// the levelNote "Disease Level scales with caster or zone
// tier" — §4's ruled text is the same ("Disease Level ...
// scale[s] with caster or zone tier"). No rate is encoded
// anywhere. The implementation takes the ruled statement
// literally: the disease level IS the caster's level at
// cast time (spellLineDiseaseLevel below — one function,
// so an overrule is a one-line change). The §9 conversion
// formula (disease level = ceil(EQ spell level / 4)) was
// NOT used: §9 is a drafting aid for bulk spells_new
// conversion (its own builder's note flags exactly that
// tension), not a ruling for these lines.
// ============================================================

import { normalizeSpellName } from "./cast-cure.js";
import { getDisease } from "./diseases.js";
import {
    startingSeverity, countersForTier,
    buildDiseaseState, addDiseaseState
} from "./transmission.js";

/** The spell-line mapping: normalized spell name -> the
 *  catalog key of its spell-line template. One entry per
 *  line member; covers every class/rank variant of that
 *  name in the spell data. */
export const SPELL_LINE_TEMPLATES = {
    // The Cloud / Miasma Line (§4.1)
    "disease cloud": "cloud-miasma-line",
    "infectious cloud": "cloud-miasma-line",
    "miasmic spear": "cloud-miasma-line",
    "putrefaction": "cloud-miasma-line",
    // The Wasting / Sicken Line (§4.2)
    "sicken": "wasting-sicken-line",
    "scourge": "wasting-sicken-line",
    "plague": "wasting-sicken-line",
    // The Cardiac / Cor Line (§4.3)
    "heart flutter": "cardiac-cor-line",
    "asystole": "cardiac-cor-line",
    "cessation of cor": "cardiac-cor-line",
    // The Cripple / Slow Line (§4.4)
    "turgur's insects": "cripple-slow-line",
    "cripple": "cripple-slow-line",
    "incapacitate": "cripple-slow-line",
    // The Malo / Resistance Line (§4.5)
    "malaisement": "malo-resistance-line",
    "malo": "malo-resistance-line",
    // The Pyre / Necrotic Fever Line (§4.6)
    "ignite blood": "pyre-necrotic-fever-line",
    "pyre of mori": "pyre-necrotic-fever-line"
};

/** The catalog template key a spell casts through, by
 *  name — or null when the spell is not a mapped
 *  disease-line spell (the common case). */
export function spellLineTemplateFor(spellName) {
    return SPELL_LINE_TEMPLATES[normalizeSpellName(spellName)] ?? null;
}

/**
 * The Disease Level of a spell-line infection: the
 * caster's level at cast time (see the scaling note in
 * this file's header — the templates' ruled scaling
 * source is "caster or zone tier"; this is its literal
 * reading, isolated here for a one-line overrule).
 */
export function spellLineDiseaseLevel({ casterLevel } = {}) {
    return Math.max(1, Math.floor(Number(casterLevel) || 1));
}

/**
 * Plan a spell-line infection against a target's disease
 * state list. Pure: the executor (applyCastDiseaseInfection
 * in progression-hook.js) reads the target, calls this,
 * writes the list back and syncs the Stage 4A effects.
 *
 * Input: { states, catalog, templateKey, margin,
 *          diseaseLevel, spellName, casterName, casterId,
 *          exposedAt }
 *   margin — the spell RR's failure margin (need - total);
 *     <= 0 means the target resisted: no state, no change.
 *   diseaseLevel — spellLineDiseaseLevel at the caster.
 *
 * The starting tier + counters come from transmission.js's
 * startingSeverity / countersForTier — the identical
 * §2.2 band machinery attack transmission uses, capped at
 * the template's Maximum Severity by startingSeverity
 * itself. The state is built by buildDiseaseState with
 * two overrides: the scaled diseaseLevel (the template's
 * own level is null) and the display name — the casting
 * SPELL's name, so a Disease Cloud infection reads as
 * "Disease Cloud" on the sheet while its diseaseKey stays
 * the template's (one state per line: a second spell of
 * the same line meets the standing state, exactly as
 * re-infection behaves on the attack path).
 *
 * Returns null when nothing can happen (resisted, unknown
 * template, unusable margin), else
 * { list, added, already, state, tier, counters, record }.
 */
export function planSpellLineInfection(input = {}) {
    const {
        states, catalog, templateKey, margin,
        diseaseLevel, spellName = "", casterName = "", casterId = "",
        exposedAt = null
    } = input ?? {};
    const m = Math.floor(Number(margin) || 0);
    if (m <= 0) return null;
    const record = getDisease(catalog, templateKey);
    if (!record || record.kind !== "spell-line") return null;
    const tier = startingSeverity(record, m);
    if (!tier) return null;
    const counters = countersForTier(catalog, tier, m);
    const state = buildDiseaseState(record, {
        severityTier: tier,
        counters,
        attackerName: casterName ?? "",
        attackerId: casterId ?? "",
        exposedAt: exposedAt ?? null,
        diseaseLevel: spellLineDiseaseLevel({ casterLevel: diseaseLevel }),
        displayName: spellName || record.name
    });
    const { list, added } = addDiseaseState(states, state);
    return { list, added, already: !added, state, tier, counters, record };
}
