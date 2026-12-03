// ============================================================
// EQRMSS — Disease Tier Effects (Stage 4A, 2026-12-02)
//
// Pure logic that turns an actor's disease states + the
// catalog's structured tier effects into live modifiers.
// No Foundry globals: the executor (progression-hook.js)
// reads/writes the actor; everything decidable lives here
// so the whole matrix is harness-testable.
//
// THE PLUMBING (why these shapes): the system already
// derives ongoing modifiers from system.status.spellEffects
// — getSpellModifiers (spell-buffs.js) sums scaledTarget
// entries into stat bonuses / DB / OB for rolls and derived
// values, calculateArmorAndDefenses (rmss-derived-values.js)
// folds statBonus entries into derived stats, and the sheet
// renders every entry in Buffs & Debuffs. Disease effects
// ride that SAME channel as synthetic entries with
// source "disease" (dispel.js only strips spell/song/proc
// sources, so disease entries are never dispelled), plus
// the shared system.status.actionPenalty pool for the
// activity penalty (worst-wins, the pool every "−N to all
// actions" effect in the system uses). Nothing parallel is
// built: sheets and rolls see disease effects exactly the
// way they see spell effects.
//
// CATALOG SCHEMA (record.structuredEffects[tier], extracted
// from that tier's own prose in diseases.json — the prose
// stays the display text and the source of record):
//   activityPenalty      number ≤ 0 ("−N to all activities")
//   activityScope        "all" | "physical" | "noncombat"
//   statBonus            { rmssStatKey: delta } (lowercase
//                        RMSS keys: st co ag qu sd me re in
//                        em pr)
//   dbPenalty / obPenalty  number ≤ 0 (schema extensions —
//                        Ghoul Root / Asystole state "−10 DB",
//                        Innothule states "−5 OB")
//   hitsPerInterval      dice string, rolled by the
//                        progression executor each interval
//   recoveryFlags        ["hitRecoveryHalved" |
//                        "exhaustionRecoveryHalved" |
//                        "exhaustionRecoveryNone"] — stored
//                        on the synthetic entry and shown;
//                        no rest/recovery engine exists in
//                        the system yet, so they are data-
//                        present-not-yet-honored (Stage 4A
//                        build notes).
//   exhaustionPerInterval  dice string — DATA ONLY in 4A.
//   statDrainPerInterval   { stat, dice, permanent } —
//                        DATA ONLY in 4A (applying stat
//                        drains, permanent or not, is out of
//                        scope; flagged in the notes).
//
// BUILDER'S CALLS (flagged in the Stage 4A notes):
//   - activityScope "noncombat" penalties are recorded and
//     carried on the entry but NOT written to the
//     actionPenalty pool — the pool feeds OB, and a penalty
//     the text scopes to non-combat actions must not cut OB.
//     "all" and "physical" scopes pool (an attack IS a
//     physical activity).
//   - A disease whose terminal course ran out (state.died)
//     applies nothing: the victim is dead of it; effects
//     end with the course.
//   - Incubating diseases apply nothing (phase gate).
// ============================================================

import { getDisease } from "./diseases.js";
import { TIER_LABEL } from "./progression.js";

/** RMSS lowercase stat key → the EQ-style scaledStat key the
 *  spell-buff channel carries (the channel's existing
 *  convention; sd/re have no EQ analog and pass through). */
export const RMSS_TO_EQ_STAT = {
    st: "str", co: "sta", ag: "agi", qu: "dex", sd: "sd",
    re: "re", em: "wis", me: "int", pr: "cha", in: "in"
};

const STAT_LABEL = {
    st: "St", co: "Co", ag: "Ag", qu: "Qu", sd: "SD",
    re: "Re", em: "Em", me: "Me", pr: "Pr", in: "In"
};

/** The structured effects a catalog record states for one
 *  tier (null when the tier carries none). */
export function structuredTierEffects(record, tier) {
    const fx = record?.structuredEffects?.[String(tier ?? "").toLowerCase()];
    return fx && typeof fx === "object" ? fx : null;
}

/** Whether an activity penalty of this scope enters the
 *  shared actionPenalty pool (see header: noncombat does
 *  not — the pool feeds OB). */
export function activityPenaltyPools(scope) {
    return String(scope ?? "all").toLowerCase() !== "noncombat";
}

/**
 * The synthetic spellEffects entries for ONE disease state:
 * one primary entry per active disease (carries the pooled
 * activity penalty + recovery flags for the sync and the
 * round tick; no scaledTarget, so the aggregators skip it),
 * plus one scaled entry per stat/DB/OB component. Empty for
 * incubating or died states, or when the catalog record is
 * unknown. Idempotent: entries are a pure function of
 * (state, record) — the sync replaces the whole disease set.
 */
export function diseaseEffectEntries(state, record) {
    if (!state || state.died || state.phase !== "active" || !record) return [];
    const key = state.diseaseKey ?? record.key;
    if (!key) return [];
    const tier = String(state.severityTier ?? "mild").toLowerCase();
    const name = record.name ?? state.name ?? key;
    const fx = structuredTierEffects(record, tier);
    const pooled = fx && Number(fx.activityPenalty) < 0 && activityPenaltyPools(fx.activityScope)
        ? Math.floor(Number(fx.activityPenalty))
        : 0;
    const base = {
        source: "disease", kind: "disease", category: "debuff",
        diseaseKey: key, roundsLeft: null
    };
    const entries = [{
        ...base,
        id: `disease-${key}`,
        label: `${name} — ${TIER_LABEL[tier] ?? tier} (disease)`,
        name: `${name} — ${TIER_LABEL[tier] ?? tier} (disease)`,
        diseaseActivityPenalty: pooled,
        recoveryFlags: Array.isArray(fx?.recoveryFlags) ? [...fx.recoveryFlags] : []
    }];
    if (fx?.statBonus && typeof fx.statBonus === "object") {
        for (const [stat, deltaRaw] of Object.entries(fx.statBonus)) {
            const delta = Number(deltaRaw) || 0;
            const eqStat = RMSS_TO_EQ_STAT[String(stat).toLowerCase()];
            if (!delta || !eqStat) continue;
            entries.push({
                ...base,
                id: `disease-${key}-stat-${String(stat).toLowerCase()}`,
                label: `${name} — ${STAT_LABEL[String(stat).toLowerCase()] ?? stat} ${delta > 0 ? "+" : ""}${delta} (disease)`,
                name: `${name} — ${STAT_LABEL[String(stat).toLowerCase()] ?? stat} ${delta > 0 ? "+" : ""}${delta} (disease)`,
                scaledTarget: "statBonus", scaledStat: eqStat, scaledValue: delta
            });
        }
    }
    if (Number(fx?.dbPenalty)) {
        entries.push({
            ...base,
            id: `disease-${key}-db`,
            label: `${name} — DB ${fx.dbPenalty} (disease)`,
            name: `${name} — DB ${fx.dbPenalty} (disease)`,
            scaledTarget: "db", scaledValue: Number(fx.dbPenalty)
        });
    }
    if (Number(fx?.obPenalty)) {
        entries.push({
            ...base,
            id: `disease-${key}-ob`,
            label: `${name} — OB ${fx.obPenalty} (disease)`,
            name: `${name} — OB ${fx.obPenalty} (disease)`,
            scaledTarget: "ob", scaledValue: Number(fx.obPenalty)
        });
    }
    return entries;
}

/**
 * Aggregate every disease state on an actor: the full
 * synthetic entry set plus the pooled activity penalty
 * (worst — most negative — wins, matching the pool's own
 * semantics; stat/DB/OB components stack additively because
 * the channel's aggregators sum them, exactly as stacked
 * spell debuffs do).
 */
export function aggregateDiseaseEntries(states, catalog) {
    const entries = [];
    let activityPenalty = 0;
    for (const state of Array.isArray(states) ? states : []) {
        if (!state || typeof state !== "object") continue;
        const record = catalog ? getDisease(catalog, state.diseaseKey) : null;
        for (const e of diseaseEffectEntries(state, record)) {
            entries.push(e);
            if (Number(e.diseaseActivityPenalty) < 0) {
                activityPenalty = Math.min(activityPenalty, Number(e.diseaseActivityPenalty));
            }
        }
    }
    return { entries, activityPenalty };
}

/**
 * Plan an idempotent sync of an actor's disease effects into
 * the live plumbing. Pure: given the current disease states,
 * spellEffects and actionPenalty pool, returns the next
 * values + change flags; the executor writes only what
 * changed.
 *
 * Pool rules (worst-wins, shared with crit/item penalties):
 *   - A TIMED pool (rounds > 0 — a crit or item penalty is
 *     running) is never touched; when it expires, the combat
 *     round tick restores the disease aggregate from the
 *     surviving entries (crit-conditions.js).
 *   - An untimed pool whose value is exactly what diseases
 *     were contributing tracks the new aggregate (worsen,
 *     improve, or clear on cure).
 *   - A worse untimed pool from another source stands,
 *     unless a disease is now worse still.
 */
export function planDiseaseEffectSync({ states = [], catalog = null, spellEffects = [], actionPenalty = null } = {}) {
    const fx = Array.isArray(spellEffects) ? spellEffects : [];
    const oldAgg = fx.reduce(
        (m, e) => (e?.source === "disease" ? Math.min(m, Number(e?.diseaseActivityPenalty) || 0) : m), 0);
    const { entries, activityPenalty: newAgg } = aggregateDiseaseEntries(states, catalog);
    const nextFx = [...fx.filter(e => e?.source !== "disease"), ...entries];
    const spellEffectsChanged = JSON.stringify(nextFx) !== JSON.stringify(fx);

    const cur = { value: Number(actionPenalty?.value) || 0, rounds: Number(actionPenalty?.rounds) || 0 };
    const next = { ...cur };
    if (cur.rounds <= 0) {
        if (newAgg < 0) {
            if (cur.value === oldAgg || newAgg < cur.value) next.value = newAgg;
        } else if (oldAgg < 0 && cur.value === oldAgg) {
            next.value = 0;
        }
    }
    const actionPenaltyChanged = next.value !== cur.value || next.rounds !== cur.rounds;
    return {
        spellEffects: nextFx,
        actionPenalty: next,
        spellEffectsChanged,
        actionPenaltyChanged,
        changed: spellEffectsChanged || actionPenaltyChanged,
        activityPenalty: newAgg
    };
}

/** Roll an "NdM" dice string. rng: () => [0,1) (injectable
 *  for the harness). Returns { total, rolls } or null. */
export function rollDiceString(dice, rng = Math.random) {
    const m = String(dice ?? "").trim().match(/^(\d+)\s*d\s*(\d+)$/i);
    if (!m) return null;
    const count = Math.max(1, parseInt(m[1], 10) || 1);
    const sides = Math.max(1, parseInt(m[2], 10) || 1);
    const rolls = [];
    let total = 0;
    for (let i = 0; i < count; i++) {
        const r = 1 + Math.floor(rng() * sides);
        rolls.push(r);
        total += r;
    }
    return { total, rolls };
}

/**
 * The per-interval concussion hit loss for a disease sitting
 * at `tier` right now: { dice, rolls, total } or null when
 * the tier states none. The progression executor calls this
 * AFTER the interval's RR outcome, with the tier the disease
 * occupies after any step (the same post-step convention as
 * the counter step values — flagged in the notes).
 */
export function intervalHitLoss(record, tier, rng = Math.random) {
    const fx = structuredTierEffects(record, tier);
    if (!fx?.hitsPerInterval) return null;
    const rolled = rollDiceString(fx.hitsPerInterval, rng);
    return rolled ? { dice: String(fx.hitsPerInterval), rolls: rolled.rolls, total: rolled.total } : null;
}
