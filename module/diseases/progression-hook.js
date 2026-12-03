// ============================================================
// EQRMSS — Disease Progression Hook (Stage 3, 2026-12-02)
//
// Foundry-side executor for automatic disease progression.
// Called from the updateWorldTime hook (register-hooks.js,
// GM-only — the same guard as summoned-item expiry) so a
// time advance processes every world actor's diseases
// exactly once, on the GM's client. All decisions are pure
// logic (progression.js); this file only reads actors, rolls
// the canonical Disease RR, writes state back, and posts
// cards. It also carries the GM treatment surface used by
// the Buffs & Debuffs disease rows (care setting, Cure
// Disease grades, Undisease).
//
// Stage 4A (2026-12-02) adds the LIVE tier effects on top:
// after any state write this executor syncs the actor's
// synthetic disease entries in system.status.spellEffects +
// the shared actionPenalty pool (disease-effects.js holds
// the pure planner), and each progression interval rolls the
// current tier's hitsPerInterval through the normal hits
// track + checkHitThresholds.
//
// The progression RR is assembled EXACTLY as Stage 2's
// transmission RR (diseaseResistFor in transmission-hook.js
// — one shared formula), plus the state's standing care
// modifier (Module §5). No parallel resist formula.
// ============================================================

import { rrTargetNumber, rrOpenEnded } from "../spells/base-spell.js";
import { getDisease, effectiveLevel } from "./diseases.js";
import { diseaseCatalog, diseaseResistFor } from "./transmission-hook.js";
import {
    TIER_LABEL, ensureOnset, activateOnset, intervalsDue,
    applyProgressionOutcome, applyCureGrade, applyUndisease,
    careModifier, normalizeCare, CURE_GRADES, formatDuration
} from "./progression.js";
import { combatCard } from "../combat/chat-card.js";
import { planDiseaseEffectSync, intervalHitLoss } from "./disease-effects.js";

function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
}

function tierLabel(tier) {
    return TIER_LABEL[String(tier ?? "").toLowerCase()] ?? String(tier ?? "");
}

/** Persistent disease state normalizes to the world actor
 *  (the Stage 2 pattern: unlinked tokens resolve to base). */
function baseActorOf(actor) {
    return actor?.isToken
        ? (globalThis.game?.actors?.get(actor?.token?.actorId) ?? actor)
        : actor;
}

async function postDiseaseCard(actor, title, lines) {
    if (!lines.length || typeof ChatMessage === "undefined") return;
    try {
        await ChatMessage.create({
            content: combatCard("Disease", `<h3>${esc(title)}</h3>${lines.join("")}`),
            speaker: ChatMessage.getSpeaker({ actor })
        });
    } catch (e) {
        console.error("EQRMSS | disease card failed", e);
    }
}

// ------------------------------------------------------------
// One disease on one actor: onset + due intervals.
// Mutates `state` (a working copy owned by the caller) and
// returns { changed, remove, lines } — the caller writes the
// list back and posts the card.
// ------------------------------------------------------------

async function processOneDisease(actor, state, record, now) {
    const lines = [];
    let changed = false;
    const name = record.name ?? state.name ?? state.diseaseKey;

    // ---- Onset scheduling (Stage 2 stored the formula as
    // text; roll it once and persist the due time). ----
    if (state.phase !== "active" && !state.died) {
        if (ensureOnset(state)) changed = true;
        if (Number.isFinite(Number(state.onsetAt)) && now >= Number(state.onsetAt)) {
            activateOnset(state, record);
            changed = true;
            lines.push(`<p><strong>${esc(name)}</strong> manifests — ${esc(tierLabel(state.severityTier))}, ${state.counters} Disease Counter${state.counters === 1 ? "" : "s"}.</p>`);
            if (state.effectText) lines.push(`<p><em>${esc(state.effectText)}</em></p>`);
        }
    }

    // ---- Intervals ----
    if (state.phase === "active" && !state.died) {
        const due = intervalsDue(state, now);
        const diseaseLevel = Number(state.diseaseLevel) || effectiveLevel(record);
        const victimLevel = Number(actor.system?.attributes?.level?.value) || 1;
        for (let i = 0; i < due.count; i++) {
            const need = rrTargetNumber(diseaseLevel, victimLevel);
            const rr = await rrOpenEnded();
            const resistParts = diseaseResistFor(actor, record);
            const care = normalizeCare(state.care);
            const resist = resistParts.total + care.modifier;
            const total = rr.total + resist;
            const failMargin = need - total;
            const success = failMargin <= 0;
            const careNote = care.modifier ? ` (incl. +${care.modifier} ${esc(CARE_LABEL[care.key] ?? "care")})` : "";
            const resistNote = resistParts.perDisease ? ` (incl. +${resistParts.perDisease} vs ${esc(name)})` : "";
            lines.push(`<p><strong>Progression roll — ${esc(name)}</strong>: ${rr.rolls.join(", ")} = ${rr.total} + ${resist} disease resist${resistNote}${careNote} = <strong>${total}</strong> vs ${need} (disease level ${diseaseLevel} vs level ${victimLevel}) — <strong>${success ? "SUCCESS" : `FAILED by ${failMargin}`}</strong>.</p>`);

            const outcome = applyProgressionOutcome(state, record, { success, failMargin });
            changed = true;
            for (const ev of outcome.events) lines.push(eventLine(name, ev, state));
            // Advance the clock one interval per roll.
            state.nextIntervalAt = (Number(state.nextIntervalAt) || now) + (Number(state.intervalSeconds) || 0);
            if (outcome.cured) return { changed, remove: true, lines };
            if (outcome.died) break;
            // Stage 4A: per-interval concussion hit loss,
            // rolled at the tier the disease sits at AFTER
            // this tick's step (the post-step convention the
            // counter step values already use).
            await applyIntervalHitLoss(actor, state, record, lines);
        }
        if (due.resync && !state.died) {
            // The catch-up cap bit: drop the remaining backlog
            // rather than rolling it (builder's call).
            state.nextIntervalAt = now + (Number(state.intervalSeconds) || 0);
            changed = true;
            lines.push(`<p><em>Time jump: interval backlog beyond the catch-up cap was skipped; the next check is in ${esc(formatDuration(state.intervalSeconds))}.</em></p>`);
        }
    }

    return { changed, remove: false, lines };
}

// ------------------------------------------------------------
// Stage 4A — live tier effects: per-interval hit loss and
// the spellEffects / actionPenalty sync.
// ------------------------------------------------------------

/**
 * Roll the current tier's hitsPerInterval and apply it as
 * concussion hits taken (system.hits.value is damage taken
 * in this system), then hand off to the system's own
 * threshold handling — unconscious / dying / soul timer —
 * via checkHitThresholds (dynamic import, the same pattern
 * damage-pipeline.js uses for crit-conditions).
 */
async function applyIntervalHitLoss(actor, state, record, lines) {
    const loss = intervalHitLoss(record, state.severityTier);
    if (!loss) return;
    const name = record.name ?? state.name ?? state.diseaseKey;
    const before = Number(actor.system?.hits?.value) || 0;
    const after = before + loss.total;
    try {
        await actor.update({ "system.hits.value": after });
    } catch (e) {
        console.error(`EQRMSS | disease hit-loss write failed for ${actor.name}`, e);
        return;
    }
    lines.push(`<p>${esc(name)} festers: ${loss.dice} (${loss.rolls.join(" + ")}) = <strong>${loss.total}</strong> concussion hit${loss.total === 1 ? "" : "s"} lost — ${before} → ${after} taken.</p>`);
    try {
        const { checkHitThresholds } = await import("../combat/crit-conditions.js");
        await checkHitThresholds(actor);
    } catch (e) {
        console.error("EQRMSS | disease hit-loss threshold check failed", e);
    }
}

/**
 * Idempotent recompute of one actor's live disease effects
 * from its current disease states (disease-effects.js plans;
 * this writes). Called wherever disease state is written:
 * progression, treatments, and once at world ready for
 * actors with pre-existing states (the entries are
 * persistent data, so the ready pass is a safety net, not
 * the mechanism). Returns true when a write happened.
 */
export async function syncDiseaseEffects(actor, catalog = null) {
    const base = baseActorOf(actor);
    if (!base) return false;
    const cat = catalog ?? await diseaseCatalog();
    if (!cat) return false;
    const plan = planDiseaseEffectSync({
        states: base.system?.status?.diseases ?? [],
        catalog: cat,
        spellEffects: base.system?.status?.spellEffects,
        actionPenalty: base.system?.status?.actionPenalty
    });
    if (!plan.changed) return false;
    const updates = {};
    if (plan.spellEffectsChanged) updates["system.status.spellEffects"] = plan.spellEffects;
    if (plan.actionPenaltyChanged) updates["system.status.actionPenalty"] = plan.actionPenalty;
    await base.update(updates);
    return true;
}

/** World-load safety net (GM client): re-sync every actor
 *  that carries disease states or leftover disease entries. */
export async function syncAllDiseaseEffects() {
    if (typeof game === "undefined" || !game.user?.isGM || !game.actors) return;
    const catalog = await diseaseCatalog();
    if (!catalog) return;
    for (const actor of game.actors) {
        const hasStates = Array.isArray(actor.system?.status?.diseases) && actor.system.status.diseases.length > 0;
        const hasEntries = (actor.system?.status?.spellEffects ?? []).some(e => e?.source === "disease");
        if (!hasStates && !hasEntries) continue;
        try {
            await syncDiseaseEffects(actor, catalog);
        } catch (e) {
            console.error(`EQRMSS | disease effect sync failed for ${actor.name}`, e);
        }
    }
}

const CARE_LABEL = {
    none: "no care", rest: "bed rest & food", healer: "healer attending",
    magical: "magical / herbal care", infirmary: "hospital / infirmary"
};

function eventLine(name, ev, state) {
    switch (ev.type) {
        case "step": {
            const dir = ev.direction === "down" ? "improves" : "worsens";
            return `<p>${esc(name)} ${dir}: ${esc(tierLabel(ev.from))} → <strong>${esc(tierLabel(ev.to))}</strong>; counters ${ev.countersFrom} → <strong>${ev.countersTo}</strong>.${state.effectText ? `<br><em>${esc(state.effectText)}</em>` : ""}</p>`;
        }
        case "cured":
            return `<p><strong>${esc(name)} is cured.</strong> The disease runs its course and breaks.</p>`;
        case "terminal-start":
            return `<p><strong style="color: #b00;">${esc(name)} turns TERMINAL</strong> — ${ev.countersTo} counters. Without a cure that brings it below 26 counters, death follows within ${ev.intervals} intervals.</p>`;
        case "terminal-cleared":
            return `<p>${esc(name)} is no longer terminal (${ev.countersTo} counters).</p>`;
        case "terminal-tick":
            return `<p><em>${esc(name)} remains terminal — ${ev.left} interval${ev.left === 1 ? "" : "s"} remain.</em></p>`;
        case "died":
            return `<p><strong style="color: #b00;">${esc(name)} claims its victim.</strong> The terminal course has run out — the victim dies of the disease. (Reanimation, where the disease carries it, is the GM's to enact.)</p>`;
        default:
            return "";
    }
}

// ------------------------------------------------------------
// The world-time entry point (GM client only — the hook in
// register-hooks.js already guards; this re-checks so a
// direct caller can never double-process).
// ------------------------------------------------------------

export async function processDiseaseProgression(worldTime) {
    if (typeof game === "undefined" || !game.user?.isGM || !game.actors) return;
    const now = Number(worldTime ?? game.time?.worldTime ?? 0);
    if (!Number.isFinite(now)) return;
    const catalog = await diseaseCatalog();
    if (!catalog) return;

    for (const actor of game.actors) {
        const diseases = actor.system?.status?.diseases;
        if (!Array.isArray(diseases) || !diseases.length) continue;
        const list = diseases.map(d => (d && typeof d === "object") ? { ...d } : d);
        let changed = false;
        const pendingCards = [];
        for (let i = 0; i < list.length; i++) {
            const state = list[i];
            if (!state || typeof state !== "object" || state.died) continue;
            const record = getDisease(catalog, state.diseaseKey);
            if (!record) continue;
            try {
                const res = await processOneDisease(actor, state, record, now);
                if (res.changed) changed = true;
                if (res.remove) list[i] = null;
                if (res.lines.length) {
                    pendingCards.push({ title: `${record.name ?? state.name} — ${actor.name}`, lines: res.lines });
                }
            } catch (e) {
                console.error(`EQRMSS | disease progression failed for ${actor.name} (${state.diseaseKey})`, e);
            }
        }
        const kept = list.filter(Boolean);
        if (changed) {
            try {
                await actor.update({ "system.status.diseases": kept });
            } catch (e) {
                console.error(`EQRMSS | disease state write failed for ${actor.name}`, e);
                continue;
            }
            // Stage 4A: state moved (onset, step, cure, death)
            // — re-derive the live tier effects from it.
            try {
                await syncDiseaseEffects(actor, catalog);
            } catch (e) {
                console.error(`EQRMSS | disease effect sync failed for ${actor.name}`, e);
            }
        }
        for (const card of pendingCards) await postDiseaseCard(actor, card.title, card.lines);
    }
}

// ------------------------------------------------------------
// GM treatment surface (Buffs & Debuffs disease rows)
// ------------------------------------------------------------

/** Set the standing care level on one disease state. */
export async function setDiseaseCare(actor, diseaseKey, careKey) {
    const base = baseActorOf(actor);
    if (!base) return false;
    const list = [...(base.system?.status?.diseases ?? [])];
    const idx = list.findIndex(d => d?.diseaseKey === diseaseKey);
    if (idx < 0) return false;
    list[idx] = { ...list[idx], care: normalizeCare({ key: careKey }) };
    await base.update({ "system.status.diseases": list });
    return true;
}

/**
 * Apply a treatment action to one disease state:
 *   { kind: "grade", grade: "minor"|"moderate"|"serious"|"critical" }
 *   { kind: "undisease", casterLevel } — rolls the Disease
 *   RR as the spell's resolution (spell level vs disease
 *   level; the disease gets no resist — the margin feeds
 *   the §2.5 conversion). Posts its own chat card.
 * Returns a short result string for the sheet to surface.
 */
export async function applyDiseaseTreatment(actor, diseaseKey, action = {}) {
    const base = baseActorOf(actor);
    if (!base) return "No actor.";
    const catalog = await diseaseCatalog();
    const record = catalog ? getDisease(catalog, diseaseKey) : null;
    const list = [...(base.system?.status?.diseases ?? [])];
    const idx = list.findIndex(d => d?.diseaseKey === diseaseKey);
    if (idx < 0) return "Disease not found on this actor.";
    const state = { ...list[idx] };
    const name = record?.name ?? state.name ?? diseaseKey;
    const lines = [];

    let res;
    if (action.kind === "undisease") {
        const casterLevel = Math.max(1, Math.floor(Number(action.casterLevel) || 1));
        const diseaseLevel = Number(state.diseaseLevel) || effectiveLevel(record) || 1;
        const need = rrTargetNumber(casterLevel, diseaseLevel);
        const rr = await rrOpenEnded();
        const margin = rr.total - need;
        lines.push(`<p><strong>Undisease</strong> (caster level ${casterLevel}) vs ${esc(name)} (level ${diseaseLevel}): ${rr.rolls.join(", ")} = <strong>${rr.total}</strong> vs ${need} — ${margin > 0 ? `<strong>margin ${margin}</strong>` : "<strong>the spell fails to bite</strong>"}.</p>`);
        res = applyUndisease(state, { spellLevel: casterLevel, margin });
        if (res.removalComputed === Number.POSITIVE_INFINITY) {
            lines.push(`<p>Undisease at level ${casterLevel} purges <strong>all</strong> Disease Counters.</p>`);
        } else if (res.removed > 0) {
            lines.push(`<p>Undisease strips <strong>${res.removed}</strong> Disease Counter${res.removed === 1 ? "" : "s"} (${state.counters + res.removed} → ${state.counters}).</p>`);
        }
    } else {
        const grade = CURE_GRADES[String(action.grade ?? "").toLowerCase()];
        if (!grade) return "Unknown cure grade.";
        res = applyCureGrade(state, grade.key);
        if (res.blocked) {
            await postDiseaseCard(base, `${name} — ${base.name}`, [
                `<p><strong>${esc(grade.label)}</strong> cannot treat a <strong>terminal</strong> disease — only a Critical-grade cure (or Undisease) can.</p>`
            ]);
            return `${grade.label} cannot treat a terminal disease.`;
        }
        lines.push(`<p><strong>${esc(grade.label)}</strong> strips <strong>${res.removed}</strong> Disease Counter${res.removed === 1 ? "" : "s"} (${state.counters + res.removed} → ${state.counters}).</p>`);
    }

    if (res.cured) {
        list.splice(idx, 1);
        lines.push(`<p><strong>${esc(name)} is cured.</strong></p>`);
        await base.update({ "system.status.diseases": list });
        await syncDiseaseEffects(base, catalog);
        await postDiseaseCard(base, `${name} — ${base.name}`, lines);
        return `${name} cured.`;
    }
    if (res.terminalCleared) {
        lines.push(`<p>${esc(name)} is no longer terminal (${state.counters} counters).</p>`);
    }
    if (res.removed === 0 && action.kind !== "undisease") {
        lines.push(`<p><em>No counters to remove.</em></p>`);
    }
    list[idx] = state;
    await base.update({ "system.status.diseases": list });
    await syncDiseaseEffects(base, catalog);
    await postDiseaseCard(base, `${name} — ${base.name}`, lines);
    return `${name}: ${state.counters} counters remain.`;
}
