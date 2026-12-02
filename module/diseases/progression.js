// ============================================================
// EQRMSS — Disease Progression & Curing (Stage 3, 2026-12-02)
//
// Pure logic for automatic disease progression. No Foundry
// globals: the executor (progression-hook.js) reads world
// time and actors, rolls the canonical Disease RR, and posts
// cards; everything decidable lives here so the whole matrix
// is harness-testable. The victim state it operates on is the
// Stage 2 shape (transmission.js buildDiseaseState) stored at
// system.status.diseases on the victim's base actor; Stage 3
// extends entries in place with scheduling/care fields:
//   phase: "incubating" | "active"     (absent = incubating)
//   onsetAt: world-time the disease manifests (null until
//            the onset formula has been rolled once)
//   nextIntervalAt / intervalSeconds: the progression clock
//   care: { key, modifier }            (standing GM setting)
//   effectText: current tier's catalog text (set at onset
//            and on every tier change — display only)
//   terminal / terminalIntervalsLeft:  the runaway course
//   died: the terminal course ran out (a chat event was
//            posted; the actor is NOT auto-killed)
//
// Rules (David's Module document via subsystem §2.2/§2.3/§3,
// trigger model ruled 2026-12-02 17:54 — automatic on world-
// time advance):
//   - At each interval the victim rolls the Disease RR.
//     Success: tier steps DOWN one and counters fall by the
//     tier step value (Mild 1, Moderate 2, Serious 3,
//     Extreme 5). Failure: tier steps UP one (capped at the
//     disease's Maximum Severity) and counters rise by the
//     step value. Failure margin >= 100: +2 tiers.
//   - Reaching 0 counters, OR stepping down from Mild, cures.
//   - Counters >= 26: TERMINAL runaway — death follows in
//     2-7 intervals unless the counters are brought back
//     below 26 (a Critical-grade cure removes all).
//   - Which tier's step value applies: the tier the disease
//     is at AFTER the step (builder's call, per stage spec).
// ============================================================

import { SEVERITY_ORDER } from "./diseases.js";

export const TIER_LABEL = { mild: "Mild", moderate: "Moderate", serious: "Serious", extreme: "Extreme" };

/** Counters moved per progression step, by tier. */
export const TIER_STEP_VALUE = { mild: 1, moderate: 2, serious: 3, extreme: 5 };

/** Counters at or above this are a terminal runaway (§2.2's
 *  Extreme band is 16-25+; 26 is past the band). */
export const TERMINAL_COUNTERS = 26;

/** Catch-up cap: intervals processed per disease per world-
 *  time advance. A longer jump resyncs the clock instead of
 *  rolling a backlog (builder's call — flagged in notes). */
export const MAX_CATCHUP_INTERVALS = 24;

/** World-time seconds in one combat round (RMSS round). Only
 *  used for "Nd6 rounds" onset texts (Pox of Bertoxxulous);
 *  at this scale the onset is effectively immediate. */
export const ROUND_SECONDS = 10;

// ------------------------------------------------------------
// Care (Module §5): a standing setting on the disease state,
// read by the automatic progression roll — no prompts.
// ------------------------------------------------------------

export const CARE_LEVELS = {
    none: { key: "none", label: "No care", modifier: 0 },
    rest: { key: "rest", label: "Bed rest & food", modifier: 10 },
    healer: { key: "healer", label: "Healer attending", modifier: 20 },
    magical: { key: "magical", label: "Magical / herbal care", modifier: 30 },
    infirmary: { key: "infirmary", label: "Hospital / infirmary", modifier: 40 }
};

export const CARE_OPTIONS = Object.values(CARE_LEVELS);

export function careModifier(careKey) {
    return CARE_LEVELS[String(careKey ?? "none").toLowerCase()]?.modifier ?? 0;
}

export function normalizeCare(care) {
    const key = String(care?.key ?? "none").toLowerCase();
    const level = CARE_LEVELS[key] ?? CARE_LEVELS.none;
    return { key: level.key, modifier: level.modifier };
}

// ------------------------------------------------------------
// Duration texts: the catalog stores onset/interval as prose
// ("1d6 hours", "Immediate", "10 minutes (or 1 hour if
// lingering)"). The FIRST duration expression in the text is
// the operative one; parenthetical alternatives are GM calls.
// ------------------------------------------------------------

const UNIT_SECONDS = {
    round: ROUND_SECONDS, rounds: ROUND_SECONDS,
    minute: 60, minutes: 60, min: 60,
    hour: 3600, hours: 3600, hr: 3600,
    day: 86400, days: 86400,
    week: 604800, weeks: 604800
};

/**
 * Parse a catalog duration text.
 * Returns { kind: "immediate" } |
 *         { kind: "dice", count, sides, unitSeconds } |
 *         { kind: "fixed", seconds } |
 *         null (no duration in the text — e.g. null onset on
 *         a draft row, or an unparseable string).
 */
export function parseDurationText(text) {
    if (text == null) return null;
    const t = String(text).trim().toLowerCase();
    if (!t) return null;
    if (t.startsWith("immediate")) return { kind: "immediate" };
    const dice = t.match(/(\d+)\s*d\s*(\d+)\s*(rounds?|minutes?|min|hours?|hr|days?|weeks?)/);
    if (dice) {
        return {
            kind: "dice",
            count: Math.max(1, parseInt(dice[1], 10) || 1),
            sides: Math.max(1, parseInt(dice[2], 10) || 1),
            unitSeconds: UNIT_SECONDS[dice[3]] ?? 3600
        };
    }
    const fixed = t.match(/(\d+)\s*(rounds?|minutes?|min|hours?|hr|days?|weeks?)/);
    if (fixed) {
        return { kind: "fixed", seconds: (parseInt(fixed[1], 10) || 0) * (UNIT_SECONDS[fixed[2]] ?? 3600) };
    }
    return null;
}

/** Roll a parsed duration into seconds. rng: () => [0,1)
 *  (injectable for the harness; defaults to Math.random). */
export function rollDurationSeconds(parsed, rng = Math.random) {
    if (!parsed) return null;
    if (parsed.kind === "immediate") return 0;
    if (parsed.kind === "fixed") return parsed.seconds;
    if (parsed.kind === "dice") {
        let sum = 0;
        for (let i = 0; i < parsed.count; i++) sum += 1 + Math.floor(rng() * parsed.sides);
        return sum * parsed.unitSeconds;
    }
    return null;
}

/** Parse + roll a duration text in one call (null when the
 *  text carries no duration). */
export function durationSeconds(text, rng = Math.random) {
    return rollDurationSeconds(parseDurationText(text), rng);
}

// ------------------------------------------------------------
// Tier stepping
// ------------------------------------------------------------

/** Step a tier by delta (+ up / - down), capped at the
 *  disease's Maximum Severity and floored at Mild. Stepping
 *  down from Mild cures: { tier: null, cured: true }. */
export function stepTier(tier, delta, maxSeverity) {
    const order = SEVERITY_ORDER;
    const idx = order.indexOf(String(tier ?? "mild").toLowerCase());
    const cap = order.indexOf(String(maxSeverity ?? "extreme").toLowerCase());
    const capIdx = cap < 0 ? order.length - 1 : cap;
    if (idx < 0) return { tier: "mild", cured: false };
    const next = idx + (Number(delta) || 0);
    if (next < 0) return { tier: null, cured: true };
    return { tier: order[Math.min(next, capIdx)], cured: false };
}

// ------------------------------------------------------------
// Scheduling: onset + interval clock
// ------------------------------------------------------------

/**
 * Fill in a state's onset due-time if it has not been rolled
 * yet (Stage 2 stored the onset as catalog TEXT — "1d6
 * hours" — not a due time; Stage 3 rolls it once, here, at
 * first processing and persists the result). A state with no
 * onset text (draft rows) or "Immediate" onsets at exposure.
 * Mutates and returns the state, or returns null when the
 * state needed no change.
 */
export function ensureOnset(state, rng = Math.random) {
    if (!state || state.phase === "active") return null;
    if (Number.isFinite(Number(state.onsetAt))) return null;
    const rolled = durationSeconds(state.onset, rng);
    const base = Number.isFinite(Number(state.exposedAt)) ? Number(state.exposedAt) : 0;
    state.onsetAt = base + (rolled ?? 0);
    return state;
}

/**
 * Activate an incubating state whose onset time has arrived:
 * phase becomes active, the current tier's catalog effect
 * text is pinned for display, and the first interval is
 * scheduled from the onset time. The interval is parsed (and
 * rolled, if it were ever dice-based) ONCE and stored as
 * intervalSeconds; a disease with no interval text gets no
 * clock (nextIntervalAt stays null — GM adjudicates).
 * Mutates and returns the state.
 */
export function activateOnset(state, record, rng = Math.random) {
    state.phase = "active";
    state.effectText = record?.tierEffects?.[state.severityTier] ?? null;
    const secs = durationSeconds(state.interval ?? record?.interval, rng);
    state.intervalSeconds = secs != null && secs > 0 ? secs : null;
    state.nextIntervalAt = state.intervalSeconds != null
        ? (Number(state.onsetAt) || 0) + state.intervalSeconds
        : null;
    return state;
}

/** How many progression intervals are due at `now`:
 *  { count, resync } — count is capped at
 *  MAX_CATCHUP_INTERVALS; resync is true when the cap bit
 *  and the remaining backlog should be discarded. */
export function intervalsDue(state, now) {
    if (!state || state.phase !== "active") return { count: 0, resync: false };
    const next = Number(state.nextIntervalAt);
    const step = Number(state.intervalSeconds);
    if (!Number.isFinite(next) || !Number.isFinite(step) || step <= 0) return { count: 0, resync: false };
    if (Number(now) < next) return { count: 0, resync: false };
    const raw = Math.floor((Number(now) - next) / step) + 1;
    if (raw > MAX_CATCHUP_INTERVALS) return { count: MAX_CATCHUP_INTERVALS, resync: true };
    return { count: raw, resync: false };
}

/** Terminal course length: death follows in 2-7 intervals
 *  (Module §4.2). Rolled once when the runaway begins. */
export function rollTerminalIntervals(rng = Math.random) {
    return 2 + Math.floor(rng() * 6);
}

// ------------------------------------------------------------
// Progression outcome (one interval's Disease RR)
// ------------------------------------------------------------

/**
 * Apply one progression RR outcome to an active state.
 * Input: { success, failMargin } — failMargin = need - total
 * (positive on failure; >= 100 is the catastrophic +2-tier
 * failure). record supplies maxSeverity and tierEffects.
 *
 * Movement (builder's reconciliation, flagged in the notes):
 * tier and counters BOTH move on every interval, by the
 * step value of the tier the disease occupies AFTER the
 * step. Cure has two doors, exactly as §2.3 writes them:
 * counters reach 0, OR a success steps down from Mild.
 * Terminal is a counters condition (>= 26) whatever the
 * tier; leaving terminal is likewise by counters (< 26).
 *
 * Returns { state, cured, died, events } — state is the
 * mutated input (or the same object when cured/died; the
 * executor removes / keeps it per the flags). Events are
 * machine-readable facts for the chat card:
 *   { type: "step", from, to, countersFrom, countersTo }
 *   { type: "cured" } | { type: "terminal-start", intervals }
 *   { type: "terminal-cleared" } | { type: "terminal-tick", left }
 *   { type: "died" }
 */
export function applyProgressionOutcome(state, record, { success, failMargin = 0 } = {}, rng = Math.random) {
    const events = [];
    const out = { state, cured: false, died: false, events };
    if (!state || state.died) return out;
    const maxSeverity = record?.maxSeverity ?? "extreme";
    const countersFrom = Math.max(0, Number(state.counters) || 0);
    const tierFrom = String(state.severityTier ?? "mild").toLowerCase();
    const wasTerminal = state.terminal === true;

    if (success) {
        const stepped = stepTier(tierFrom, -1, maxSeverity);
        if (stepped.cured) {
            // Stepping down from Mild cures outright (§2.3),
            // whatever counters remained.
            out.cured = true;
            events.push({ type: "cured", via: "step-down", countersFrom });
            return out;
        }
        const stepValue = TIER_STEP_VALUE[stepped.tier] ?? 1;
        state.severityTier = stepped.tier;
        state.counters = countersFrom - stepValue;
        state.effectText = record?.tierEffects?.[stepped.tier] ?? state.effectText ?? null;
        events.push({ type: "step", direction: "down", from: tierFrom, to: stepped.tier, countersFrom, countersTo: state.counters, stepValue });
        if (state.counters <= 0) {
            out.cured = true;
            events.push({ type: "cured", via: "counters", countersFrom });
            return out;
        }
    } else {
        const margin = Math.max(0, Math.floor(Number(failMargin) || 0));
        const steps = margin >= 100 ? 2 : 1;
        const stepped = stepTier(tierFrom, steps, maxSeverity);
        const stepValue = TIER_STEP_VALUE[stepped.tier] ?? 1;
        state.severityTier = stepped.tier;
        state.counters = countersFrom + stepValue;
        state.effectText = record?.tierEffects?.[stepped.tier] ?? state.effectText ?? null;
        events.push({ type: "step", direction: "up", from: tierFrom, to: stepped.tier, countersFrom, countersTo: state.counters, stepValue, steps });
        if (state.counters >= TERMINAL_COUNTERS && !wasTerminal) {
            state.terminal = true;
            state.terminalIntervalsLeft = rollTerminalIntervals(rng);
            events.push({ type: "terminal-start", intervals: state.terminalIntervalsLeft, countersTo: state.counters });
        }
    }

    // Leaving terminal is by counters, however it happens
    // (progression success or a cure — the cure path calls
    // this same reconciliation via applyCounterRemoval).
    if (state.terminal && state.counters < TERMINAL_COUNTERS) {
        state.terminal = false;
        state.terminalIntervalsLeft = null;
        events.push({ type: "terminal-cleared", countersTo: state.counters });
        return out;
    }

    // The terminal course runs on each interval the disease
    // REMAINS terminal after the outcome — not on the
    // interval that made it terminal (its countdown was
    // just set). On exhaustion the victim dies of the
    // disease: an event for the card; killing the actor
    // (and Zombie Rot's reanimation) stays a GM act.
    if (state.terminal && wasTerminal) {
        state.terminalIntervalsLeft = Math.max(0, (Number(state.terminalIntervalsLeft) || 0) - 1);
        if (state.terminalIntervalsLeft <= 0) {
            state.died = true;
            out.died = true;
            events.push({ type: "died" });
        } else {
            events.push({ type: "terminal-tick", left: state.terminalIntervalsLeft });
        }
    }
    return out;
}

// ------------------------------------------------------------
// Curing (counters primary; Undisease converts — §2.5)
// ------------------------------------------------------------

/** Cure Disease grades (Module cure family): the counters
 *  each grade removes, capped at the counters present.
 *  Critical removes all — and is the only grade that can
 *  treat a TERMINAL disease. */
export const CURE_GRADES = {
    minor: { key: "minor", label: "Cure Disease — Minor", cap: 5 },
    moderate: { key: "moderate", label: "Cure Disease — Moderate", cap: 12 },
    serious: { key: "serious", label: "Cure Disease — Serious", cap: 20 },
    critical: { key: "critical", label: "Cure Disease — Critical", cap: Number.POSITIVE_INFINITY }
};

/**
 * Remove `amount` counters from a state (shared by the
 * grades and Undisease). Terminal diseases refuse treatment
 * unless canTreatTerminal; a removal that brings counters
 * below 26 clears the terminal runaway; removal to <= 0
 * cures. Tier is NOT moved by counter removal alone (the
 * next progression RR re-steps from the standing tier —
 * flagged in the notes against §3.2's per-5-counters drop).
 * Returns { state, removed, cured, blocked, terminalCleared }.
 */
export function applyCounterRemoval(state, amount, { canTreatTerminal = false } = {}) {
    const out = { state, removed: 0, cured: false, blocked: false, terminalCleared: false };
    if (!state || state.died) return out;
    if (state.terminal && !canTreatTerminal) { out.blocked = true; return out; }
    const before = Math.max(0, Number(state.counters) || 0);
    const removed = Math.max(0, Math.min(before, Math.floor(Number(amount) || 0)));
    state.counters = before - removed;
    out.removed = removed;
    if (state.counters <= 0) { out.cured = true; return out; }
    if (state.terminal && state.counters < TERMINAL_COUNTERS) {
        state.terminal = false;
        state.terminalIntervalsLeft = null;
        out.terminalCleared = true;
    }
    return out;
}

/** Apply a Cure Disease grade by key. */
export function applyCureGrade(state, gradeKey) {
    const grade = CURE_GRADES[String(gradeKey ?? "").toLowerCase()];
    if (!grade) return { state, removed: 0, cured: false, blocked: false, terminalCleared: false, grade: null };
    const res = applyCounterRemoval(state, grade.cap, { canTreatTerminal: grade.key === "critical" });
    return { ...res, grade };
}

/** Undisease margin band index: 01-25 -> 0, 26-50 -> 1,
 *  51-100 -> 2, 101+ -> 3. */
export function undiseaseMarginTier(margin) {
    const m = Math.floor(Number(margin) || 0);
    if (m <= 0) return -1;
    if (m <= 25) return 0;
    if (m <= 50) return 1;
    if (m <= 100) return 2;
    return 3;
}

/**
 * Undisease counter removal (§2.5 conversion): spell level
 * x 3 + margin tier bonus. Level 16+ removes all (returned
 * as Infinity). A failed RR (margin <= 0) removes nothing.
 */
export function undiseaseCountersRemoved(spellLevel, margin) {
    const level = Math.max(0, Math.floor(Number(spellLevel) || 0));
    const tier = undiseaseMarginTier(margin);
    if (tier < 0) return 0;
    if (level >= 16) return Number.POSITIVE_INFINITY;
    return level * 3 + tier;
}

/** Apply an Undisease resolution: spellLevel + the RR
 *  success margin. Undisease is the high-end purge — it can
 *  treat a terminal disease (a partial removal that brings
 *  counters below 26 clears the runaway; see
 *  applyCounterRemoval). */
export function applyUndisease(state, { spellLevel, margin } = {}) {
    const removed = undiseaseCountersRemoved(spellLevel, margin);
    const res = applyCounterRemoval(state, removed === Number.POSITIVE_INFINITY ? Number.MAX_SAFE_INTEGER : removed, { canTreatTerminal: true });
    return { ...res, removalComputed: removed };
}

// ------------------------------------------------------------
// Display helpers (sheet rows)
// ------------------------------------------------------------

/** "2d 3h" / "5h 12m" / "45m" / "30s" / "now". */
export function formatDuration(totalSeconds) {
    let s = Math.max(0, Math.round(Number(totalSeconds) || 0));
    if (s <= 0) return "now";
    const d = Math.floor(s / 86400); s -= d * 86400;
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    const parts = [];
    if (d) parts.push(`${d}d`);
    if (h) parts.push(`${h}h`);
    if (m) parts.push(`${m}m`);
    if (!parts.length || (s && parts.length < 2)) parts.push(`${s}s`);
    return parts.slice(0, 2).join(" ");
}

/**
 * The Buffs & Debuffs disease row for one state, computed
 * from the state alone + current world time (the sheet does
 * not load the catalog; Stage 3 pins the tier's effect text
 * onto the state itself at onset / tier change).
 */
export function diseaseDisplayRow(state, now) {
    const nowN = Number(now) || 0;
    const care = normalizeCare(state?.care);
    const tier = String(state?.severityTier ?? "mild").toLowerCase();
    let statusText;
    let nextDueText = null;
    if (state?.died) {
        statusText = "Died of the disease";
    } else if (state?.phase !== "active") {
        statusText = Number.isFinite(Number(state?.onsetAt))
            ? `Incubating — onset in ${formatDuration(Number(state.onsetAt) - nowN)}`
            : "Incubating — onset pending";
    } else if (state?.terminal) {
        statusText = `Terminal — ${Number(state.terminalIntervalsLeft) || 0} interval${Number(state.terminalIntervalsLeft) === 1 ? "" : "s"} remain`;
    } else {
        statusText = `Active — ${TIER_LABEL[tier] ?? tier}`;
    }
    if (state?.phase === "active" && !state?.died && Number.isFinite(Number(state?.nextIntervalAt))) {
        nextDueText = `next check in ${formatDuration(Number(state.nextIntervalAt) - nowN)}`;
    }
    return {
        key: state?.diseaseKey ?? "",
        name: state?.name ?? state?.diseaseKey ?? "Disease",
        tierLabel: TIER_LABEL[tier] ?? tier,
        counters: Math.max(0, Number(state?.counters) || 0),
        statusText,
        nextDueText,
        effectText: state?.phase === "active" ? (state?.effectText ?? null) : null,
        careKey: care.key,
        careOptions: CARE_OPTIONS.map(o => ({ key: o.key, label: o.label, modifier: o.modifier, selected: o.key === care.key })),
        terminal: state?.terminal === true,
        died: state?.died === true,
        incubating: state?.phase !== "active" && state?.died !== true
    };
}
