// ============================================================
// CAST SPELL (Stages 2-3): the cast path from an actor's spell
// item. Resource is EQ mana (attributes.mana, EQ manaCost;
// ruling 2026-10-04). Directed (bolt) spells run through the
// weapon-attack engine — the spell is presented as a synthetic
// weapon carrying the derived attack table and the book's
// Directed Spells OB (caster level + Agility bonus + Directed
// Spells rank bonus).
// Heal spells restore hits and trigger the healing-magic hook
// (bleed stopped, death timer cleared).
//
// Stage 3 casting risk (Spell Law §10.9, full book modifier
// set): before anything is spent, the ESF gate sums the
// applicable modifications; a failed ESF roll sends the caster
// to the Spell Failure Table (15.7) and the mana is never spent
// (the book's "lose spell (but not pts.)" outcome). A passed
// ESF roll is noted on the cast card. A bolt table "F" cell is
// a natural failure, resolved inside the attack engine.
//
// Stage 4: hostile non-bolt spells (poison/disease damage,
// DoTs, controls, debuffs, lifetaps) resolve as base spell
// attacks — Base Attack Roll + Resistance Roll (module/spells/
// base-spell.js), effects landing in the condition tick.
//
// Stage 5: area-target elemental spells resolve on the ball
// attack tables with ONE shared Elemental Attack Roll per the
// user's ruling (module/spells/ball-spell.js); area base
// spells make one shared BAR cross-indexed per target.
//
// Phase 5: worn-effect focus modifiers (Mana Preservation,
// Spell Haste, Extended Range, ...) from
// module/spells/worn-cast-mods.js apply before the ESF gate
// and the mana spend: the reduced cost is what's deducted,
// and the applied modifiers are posted on the cast card.
// ============================================================

import { combatCard } from "../combat/chat-card.js";
import { classifySpell, directedSpellsOB, spellEffectsOf } from "./spell-mapping.js";
import { cureGradeForSpell } from "../diseases/cast-cure.js";
import { spellLineTemplateFor } from "../diseases/spell-line.js";
import { applySpellBuffs } from "./spell-buffs.js";
import { applyInvisibility, invisTypeOf, breakInvisibility, canSenseTarget } from "./invisibility.js";
import { applyLevitate } from "./levitate.js";
import { applyVampiric } from "./vampiric.js";
import { applyIllusion, applySeeInvisible, applyInfravision, applyUltravision } from "../item-effects/damage-pipeline.js";
import { applyTeleport } from "./teleport.js";
import { trackXPHealing, trackXPSpellPoints } from "../progression/xp-tracker.js";
import { summonItem } from "./summon.js";
import { applyMemblur } from "./memblur.js";
import { applyCannibalize, cannibalizeSpellRatio } from "./cannibalize.js";
import { applyPacify } from "./pacify.js";
import { applyFeignDeath, breakFeignDeath } from "./feign-death.js";
import { summonPet, swarmPetAsDot, isSwarmPet, isSwarmEffect, findCasterPet, dismissPet, summonFamiliar } from "./pets/summon-pet.js";
import { gatherWornCastMods } from "./worn-cast-mods.js";
import { esfGate, resolveSpellFailure } from "./spell-failure.js";
import {
    resolveBaseSpellAttack, applyBaseSpellEffect,
    d100, barLevelBonus, rangeModFor, rollAmount, durationRounds
} from "./base-spell.js";
import { resolveBallCast } from "./ball-spell.js";
import { rollWeaponAttack } from "../combat/combat-rolls.js";
import { resolveTableAttack, tableForElement } from "../combat/table-resolver.js";
import { applyHealingSpell, checkHitThresholds, activeStun } from "../combat/crit-conditions.js";
import {
    getCastTimeMode, waitRoundsFor, checkRange,
    storePendingCast, clearPendingCast,
    rollChannelingSave, fizzleSaveBonus
} from "./cast-timing.js";

const esc = (s) => globalThis.foundry?.utils?.escapeHTML
    ? globalThis.foundry.utils.escapeHTML(String(s ?? ""))
    : String(s ?? "");

function targetedActor() {
    const t = [...(globalThis.game?.user?.targets ?? [])][0];
    return t?.actor ?? null;
}

/** Every currently-targeted actor (ball spells and area base
 *  spells resolve against all of them). */
function targetedActors() {
    return [...(globalThis.game?.user?.targets ?? [])]
        .map(t => t?.actor)
        .filter(a => a && a !== undefined);
}

/** Blast radius in feet, from the spell's damage effect. */
export function blastRadiusFt(spellItem) {
    const effs = spellItem?.system?.effects ?? [];
    const dmg = effs.find(e => e?.type === "damage" && Number(e?.radius) > 0);
    return Number(dmg?.radius) || 0;
}

/** Everyone caught in a ball blast: every token within the
 *  spell's radius of the aim point — not just targeted tokens.
 *  Center-based measurement; returns null when the canvas is
 *  unavailable so the caller keeps the targeted list. */
function blastActors(aimActor, radiusFt) {
    const canvas = globalThis.canvas;
    const placeables = canvas?.tokens?.placeables ?? [];
    if (!aimActor || !(radiusFt > 0) || !placeables.length) return null;
    // Deterministic pixel math (no grid-API dependence): feet =
    // pixel distance / px-per-square * feet-per-square.
    const size = Number(canvas?.dimensions?.size) || 0;
    const dist = Number(canvas?.dimensions?.distance) || 0;
    if (!(size > 0) || !(dist > 0)) return null;
    const aimTok = placeables.find(t => t?.actor?.id === aimActor.id)
        ?? aimActor.getActiveTokens?.()?.[0] ?? null;
    const from = aimTok?.center;
    if (!from) return null;
    const seen = new Map();
    for (const t of placeables) {
        const a = t?.actor;
        const c = t?.center;
        if (!a || !c || seen.has(a.id)) continue;
        const feet = Math.hypot(c.x - from.x, c.y - from.y) / size * dist;
        if (feet <= radiusFt + 1e-6) seen.set(a.id, a);
    }
    // The aim point is always inside its own blast.
    if (!seen.has(aimActor.id)) seen.set(aimActor.id, aimActor);
    return seen.size ? [...seen.values()] : null;
}

/** The synthetic "weapon" a bolt cast rolls on the attack table. */
export function syntheticBoltWeapon(actor, spellItem, cls) {
    return {
        _id: spellItem.id ?? spellItem._id ?? "cast-spell",
        id: spellItem.id ?? spellItem._id ?? "cast-spell",
        name: spellItem.name ?? "spell",
        type: "weapon",
        system: {
            type: "spell",
            attackTable: cls.attackTable,
            // The spell's element rides the synthetic weapon so
            // the attack engine can apply the target's element
            // resistance as +DB (user ruling 2026-10-23; bolts
            // roll no Resistance Roll). "" for non-elemental.
            element: cls.element ?? "",
            obMod: directedSpellsOB(actor),
            damageMod: 0,
            criticalType: cls.critType ?? "",
            location: "equipped",
            equipped: true
        }
    };
}

/**
 * Mana-regen buffs (Clarity, the beastlord purity line) land as
 * timed regen entries ticking each round in tickConditions; a
 * heal-over-time component lands as hits regen the same way.
 * Other buff payloads stay announced-only.
 */
async function applyRegenBuff(caster, spellItem, durationFactor = 1) {
    const target = targetedActor() ?? caster;
    if (!target) return "";
    const canTouch = target.isOwner || globalThis.game?.user?.isGM;
    const name = spellItem?.name ?? "spell";
    const notes = [];
    for (const eff of spellEffectsOf(spellItem)) {
        if (!eff || typeof eff !== "object") continue;
        const isManaRegen = eff.type === "regen" && (eff.stat === "mana" || eff.pool === "mana");
        const isHot = eff.type === "heal" && Number(eff.duration) > 0;
        if (!isManaRegen && !isHot) continue;
        const amount = rollAmount(eff);
        const rounds = durationRounds(eff.duration);
        // Phase 5: Extended Enhancement stretches buff
        // durations; with no worn effects this is rounds.
        const effRounds = durationFactor === 1 ? rounds : Math.max(1, Math.round(rounds * durationFactor));
        if (!(amount > 0) || effRounds == null) continue;
        if (!canTouch) {
            notes.push(`Regen not applied — you don't control ${esc(target.name)}.`);
            continue;
        }
        const list = [...(Array.isArray(target.system?.status?.spellEffects) ? target.system.status.spellEffects : [])];
        if (isManaRegen) {
            list.push({
                kind: "regen",
                pool: "mana",
                amount, roundsLeft: effRounds,
                casterId: caster?.id ?? caster?._id ?? null,
                label: name, source: "spell"
            });
            notes.push(`${esc(target.name)} regenerates ${amount} mana/round for ${effRounds} rounds (${esc(name)}).`);
        } else {
            // Tables routing (2026-10-21 ruling): hits HoTs carry
            // their table + the caster's Directed Spells OB; each
            // tick heals the table's hits result (tickConditions).
            const { attackTable } = tableForElement(eff.element);
            const ob = directedSpellsOB(caster);
            list.push({
                kind: "regen",
                pool: "hits",
                amount: 0, table: attackTable, ob, roundsLeft: effRounds,
                casterId: caster?.id ?? caster?._id ?? null,
                label: name, source: "spell"
            });
            notes.push(`${esc(target.name)} regenerates on the ${attackTable} table at OB ${ob}/round for ${effRounds} rounds (${esc(name)}).`);
        }
        await target.update({ "system.status.spellEffects": list });
    }
    return notes.length ? `<p><em>${notes.join("<br>")}</em></p>` : "";
}

/**
 * Cast a spell from an actor's spell item. Returns a small
 * summary object; posts chat for every outcome.
 * opts: { prepRoundsShort } — preparation shortage for the ESF
 * sum (the cast path assumes book-standard preparation).
 */
/** One-line chat-card note of the worn focus modifiers that
 *  applied to this cast, or "" when none did. Follows the
 *  existing <p><em> note pattern. */
function wornNoteFor(worn, spellItem, baseCost, cost) {
    if (!worn.applied.length) return "";
    const r2 = (n) => Math.round(n * 100) / 100;
    const bits = [];
    const seen = new Set();
    for (const a of worn.applied) {
        const key = `${a.family}:${a.axis}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (a.axis === "mana") bits.push(`${esc(a.name)} (mana ${baseCost} → ${cost})`);
        else if (a.axis === "cast") {
            const ct = Number(spellItem?.system?.castTime);
            bits.push(Number.isFinite(ct)
                ? `${esc(a.name)} (cast ${ct}s → ${r2(ct * worn.castFactor)}s)`
                : `${esc(a.name)} (cast time ×${r2(worn.castFactor)})`);
        }
        else if (a.axis === "range") {
            const r = Number(spellItem?.system?.range);
            bits.push(Number.isFinite(r)
                ? `${esc(a.name)} (range ${r} → ${Math.round(r * worn.rangeFactor)})`
                : `${esc(a.name)} (range ×${r2(worn.rangeFactor)})`);
        }
        else if (a.axis === "duration") bits.push(`${esc(a.name)} (duration ×${r2(worn.durationFactor)})`);
        else if (a.axis === "healing") bits.push(`${esc(a.name)} (healing ×${r2(worn.healingFactor)})`);
    }
    return `<p><em>Worn focus: ${bits.join("; ")}.</em></p>`;
}

/**
 * Public cast entry: runs the cast, then fires trigger-cast sub-spells
 * on a successful, non-delayed cast. Delayed-fire casts fire their
 * triggers at resolution (fireDelayedCast routes through this wrapper).
 */
export async function castSpell(actor, spellItem, opts = {}) {
    const res = await castSpellInner(actor, spellItem, opts);
    const depth = Number(opts?.triggerDepth) || 0;
    if (res?.ok && !res?.delayed && depth < 3) {
        const { fireTriggers } = await import("./trigger-cast.js");
        await fireTriggers(actor, spellItem, opts);
    }
    return res;
}

async function castSpellInner(actor, spellItem, opts = {}) {
    if (!actor || !spellItem) return { ok: false, reason: "missing" };
    // Feign Death (2026-10-07): taking any action breaks the feign —
    // the character stands up to act, then the action proceeds.
    // (Skipped when the spell being cast IS Feign Death: re-feigning
    // while already down is a no-op handled by applyFeignDeath.)
    const isFeignSpell = (spellEffectsOf(spellItem) ?? []).some(e =>
        String(e?.effect ?? "").toLowerCase() === "feign-death");
    if (!isFeignSpell) await breakFeignDeath(actor, "casting");
    // Invisibility (2026-10-07): casting any spell breaks the
    // caster's invisibility BEFORE the action resolves — even if
    // the cast later fails at the ESF gate or on mana.
    await breakInvisibility(actor, "casting");
    const name = spellItem.name ?? "spell";
    const cls = classifySpell(spellItem);
    // Cannibalize spells (2026-10-19): HP -> mana via Live ratios,
    // not the fixed data effects. Formula: 2 x level HP, ratio by spell.
    const cannRatio = cannibalizeSpellRatio(name);
    if (cannRatio != null) {
        const res = await applyCannibalize(actor, cannRatio, name);
        if (!res.ok) {
            ui.notifications?.warn(`EQRMSS | ${res.reason}`);
            return { ok: false, reason: res.reason };
        }
        await ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor }),
            content: res.note
        });
        return { ok: true, kind: "cannibalize", hpCost: res.hpCost, manaGained: res.manaGained };
    }
    // Phase 5: worn-effect focus modifiers (deduped
    // highest-rank-wins per family) gather BEFORE the ESF gate
    // and the mana spend, so the reduced cost is what the
    // mana check and the spend below see. With no worn effects
    // every factor is 1 and this block is a no-op.
    const worn = gatherWornCastMods(actor, spellItem, cls);
    const baseCost = Math.max(0, Number(spellItem.system?.manaCost) || 0);
    let cost = worn.manaFactor === 1 ? baseCost : Math.max(0, Math.round(baseCost * worn.manaFactor));
    // Era Capstones (2026-10-09): apply mana efficiency from active capstone buffs.
    // Modifier target "mana-efficiency" with value = % reduction (e.g., 20 = -20% cost).
    try {
        const effects = actor.system?.status?.spellEffects || [];
        let efficiency = 0;
        for (const e of effects) {
            if (e.source !== "capstone") continue;
            for (const m of (e.modifiers || [])) {
                if (m.target === "mana-efficiency") efficiency += Number(m.value) || 0;
            }
        }
        if (efficiency > 0 && cost > 0) {
            cost = Math.max(0, Math.round(cost * (1 - efficiency / 100)));
        }
    } catch (e) { /* non-fatal */ }
    const wornNote = wornNoteFor(worn, spellItem, baseCost, cost);
    // Compact factor summary attached to the success returns so
    // a future cast-timer / range check can consume it.
    const mods = {
        manaFactor: worn.manaFactor, castFactor: worn.castFactor,
        rangeFactor: worn.rangeFactor, durationFactor: worn.durationFactor,
        healingFactor: worn.healingFactor
    };
    const pool = actor.system?.attributes?.mana ?? { value: 0, max: 0 };
    const before = Number(pool.value) || 0;

    // ---- Delayed fire (Option A): ESF passed and mana spent at declaration.
    // Skip checks/gate/spend; resolve with stored targets.
    let delayedTargets = null;
    let skipToResolution = false;
    if (opts._delayedFire) {
        delayedTargets = Array.isArray(opts._delayedTargets) ? opts._delayedTargets : [];
        // No-op the mana spend (already spent at declaration)
        skipToResolution = true;
    }

    if (!skipToResolution && cost > before) {
        ui.notifications?.warn(`${actor.name} cannot cast ${name}: needs ${cost} mana, has ${before}.`);
        return { ok: false, reason: "mana" };
    }

    // Targets are required before anything else for base and
    // ball spells (checked before the ESF gate so a missing
    // target never triggers a failure roll). Area base spells
    // and balls resolve against every targeted token.
    let baseTargets = [];
    if (cls.kind === "base") {
        baseTargets = delayedTargets ?? targetedActors().filter(t => t !== actor);
        if (!baseTargets.length) {
            ui.notifications?.warn(`${actor.name} cannot cast ${name}: base spells need a target other than the caster.`);
            return { ok: false, reason: "target" };
        }
    }
    let ballTargets = [];
    if (cls.kind === "ball") {
        ballTargets = delayedTargets ?? targetedActors();
        if (!ballTargets.length) {
            ui.notifications?.warn(`${actor.name} cannot cast ${name}: ball spells need at least one targeted token.`);
            return { ok: false, reason: "target" };
        }
    }

    // Swarm spells (2026-10-08): require a valid target up front, before
    // the ESF gate and mana spend — a misclick refuses the cast instead
    // of burning mana on a swarm that cannot be summoned.
    const hasSwarm = (spellEffectsOf(spellItem) ?? []).some(e => isSwarmEffect(e));
    if (hasSwarm && !skipToResolution) {
        const swarmTgt = (delayedTargets ?? targetedActors())[0] ?? targetedActor();
        if (!swarmTgt) {
            ui.notifications?.warn(`${actor.name} cannot cast ${name}: swarm spells need a target.`);
            return { ok: false, reason: "target" };
        }
    }

    // ---- Vision check (2026-10-08): targeted attack spells go through
    // canSenseTarget() — a target the caster cannot sense (invisible and
    // fooled by type, with no see-invisible) cannot be aimed at.
    // Unsensible targets are dropped; if none remain the cast is refused
    // here, before the ESF gate (no roll, no mana), mirroring the melee
    // invisibility rule in combat-rolls.
    // (skipped for delayed fire — targets locked at declaration)
    if (!skipToResolution) {
        const unsensible = (t) => !!t && !canSenseTarget(actor, t);
        if (cls.kind === "bolt") {
            const tgt = targetedActor();
            if (unsensible(tgt)) {
                ui.notifications?.warn(`${actor.name} cannot see ${tgt.name} (invisible).`);
                return { ok: false, reason: "sense" };
            }
        } else if (cls.kind === "base") {
            baseTargets = baseTargets.filter(t => !unsensible(t));
            if (!baseTargets.length) {
                ui.notifications?.warn(`${actor.name} cannot see the target (invisible).`);
                return { ok: false, reason: "sense" };
            }
        } else if (cls.kind === "ball") {
            ballTargets = ballTargets.filter(t => !unsensible(t));
            if (!ballTargets.length) {
                ui.notifications?.warn(`${actor.name} cannot see the target (invisible).`);
                return { ok: false, reason: "sense" };
            }
        }
    }

    // Displaced-spell landing (Table 15.7): the failure path needs
    // the target token for the book-directed start point.
    let displaceCtx = null;
    {
        const casterTok = actor.getActiveTokens?.()?.[0] ?? null;
        let targetTok = null;
        if (cls.kind === "bolt") targetTok = [...(globalThis.game?.user?.targets ?? [])][0] ?? null;
        else if (cls.kind === "base") targetTok = baseTargets[0]?.getActiveTokens?.()?.[0] ?? null;
        else if (cls.kind === "ball") targetTok = ballTargets[0]?.getActiveTokens?.()?.[0] ?? null;
        if (targetTok) displaceCtx = { kind: cls.kind, targetToken: targetTok, casterToken: casterTok };
    }

    // ---- Range check (before ESF: out-of-range never triggers a failure roll) ----
    // (skipped for delayed fire — checked at declaration)
    if (!skipToResolution) {
        const rangeTargets = cls.kind === "base" ? baseTargets
            : cls.kind === "ball" ? ballTargets
            : cls.kind === "bolt" ? [targetedActor()].filter(Boolean)
            : [targetedActor() ?? actor].filter(Boolean);
        const rangeCheck = checkRange(actor, spellItem, rangeTargets, worn.rangeFactor);
        if (!rangeCheck.ok) {
            ui.notifications?.warn(`${actor.name} cannot cast ${name}: ${rangeCheck.detail}`);
            return { ok: false, reason: "range", detail: rangeCheck.detail };
        }
    }

    // ---- Ready-spell check (user ruling 2026-10-06): spells not in
    // the caster's ready list suffer the ESF short-preparation penalty
    // (+25, 1 round short), regardless of cast time. Ready spells are
    // managed on the Spells tab (out of combat only).
    let prepRoundsShort = Number(opts.prepRoundsShort) || 0;
    {
        const spellId = spellItem.id ?? spellItem._id;
        const readySpells = actor.system?.status?.readySpells ?? [];
        if (spellId && !readySpells.includes(spellId)) {
            prepRoundsShort = Math.max(prepRoundsShort, 1);
        }
    }

    // ---- Cast-while-stunned (user ruling 2026-10-05): a stunned
    // caster refuses attack spells BEFORE the ESF gate — no roll,
    // no mana spent. Non-attack spells (buffs, heals, utility) are
    // still allowed while stunned.
    // (skipped for delayed fire — a stun that lands while waiting
    // interrupts the pending cast via cast-timing instead)
    if (!skipToResolution) {
        const stun = activeStun(actor.system?.status?.stun);
        const isAttackSpell = cls.kind === "bolt" || cls.kind === "base" || cls.kind === "ball";
        if (stun && isAttackSpell) {
            ui.notifications?.warn(`${actor.name} is stunned and cannot cast ${name}.`);
            return { ok: false, reason: "stun" };
        }
    }

    // ---- Already casting (user ruling 2026-10-13): declaring a second
    // spell while a delayed cast is pending would overwrite
    // system.status.pendingCast and silently eat the first spell's mana.
    // Refuse BEFORE the ESF gate — no roll, no mana spent, pending cast
    // untouched. (skipped for delayed fire — the pending cast clears
    // before it resolves, and trigger-cast sub-spells re-enter here)
    if (!skipToResolution) {
        // Unlinked tokens: pendingCast lives on the base actor.
        const baseActor = actor?.isToken
            ? (globalThis.game?.actors?.get(actor?.token?.actorId) ?? actor)
            : actor;
        const pending = baseActor?.system?.status?.pendingCast;
        if (pending && typeof pending.roundsLeft === "number") {
            ui.notifications?.warn(`${actor.name} is already casting ${pending.spellName || "a spell"} — wait for it to fire.`);
            return { ok: false, reason: "already-casting" };
        }
    }

    // ---- ESF gate (before the mana is spent) ----
    // (skipped for delayed fire — passed at declaration)
    const gate = skipToResolution ? { required: false, passed: true }
        : await esfGate(actor, spellItem, {
        attackSpell: cls.kind === "bolt" || cls.kind === "base" || cls.kind === "ball",
        prepRoundsShort,
        displace: displaceCtx
    });
    if (gate.required && !gate.passed) {
        return { ok: false, reason: "esf", esf: gate.esf.total, failure: gate.failure?.entry ?? null };
    }
    const esfNote = skipToResolution ? "" : (gate.required ? `<p><em>${esc(gate.note)}</em></p>` : "");

    // ---- Cast time enforcement (GM setting: rounds / instant / off) ----
    // (skipped for delayed fire — already handled at declaration)
    const castMode = skipToResolution ? "off" : getCastTimeMode();
    if (castMode === "instant") {
        // Option B: fizzle if the caster took damage this round
        if (actor.system?.status?.damagedThisRound) {
            // Era Capstones (2026-10-09): no-interrupt prevents fizzle.
            let noInterrupt = false;
            try {
                const effects = actor.system?.status?.spellEffects || [];
                for (const e of effects) {
                    if (e.source !== "capstone") continue;
                    for (const m of (e.modifiers || [])) {
                        if (m.target === "no-interrupt") { noInterrupt = true; break; }
                    }
                    if (noInterrupt) break;
                }
            } catch (e) { /* non-fatal */ }
            if (!noInterrupt) {
                // Channeling fizzle save (user ruling 2026-11-06):
                // damage taken this round no longer auto-fizzles.
                // The caster rolls Channeling with a +25 save bonus;
                // AA "fizzle-save" modifiers add further.
                const save = await rollChannelingSave(actor, { bonus: 25 + fizzleSaveBonus(actor) });
                if (!save.success) {
                    await ChatMessage.create({
                        speaker: ChatMessage.getSpeaker({ actor }),
                        content: `<p><em>${esc(actor.name)} tries to cast ${esc(name)} but is reeling from damage — the spell fizzles! (${save.roll} vs ${save.chance}% Channeling save; no mana spent)</em></p>`
                    });
                    return { ok: false, reason: "interrupted", mode: "instant" };
                }
                await ChatMessage.create({
                    speaker: ChatMessage.getSpeaker({ actor }),
                    content: `<p><em>${esc(actor.name)} holds concentration despite the damage (${save.roll} vs ${save.chance}% Channeling save) — ${esc(name)} proceeds.</em></p>`
                });
            }
            // no-interrupt: cast proceeds despite damage
        }
    } else if (castMode === "rounds") {
        // Option A: delayed casting for longer spells
        const waitRounds = waitRoundsFor(spellItem, worn.castFactor);
        if (waitRounds > 1) {
            // Spend mana upfront, store pending, fire after (waitRounds - 1) full rounds
            const delayRounds = waitRounds - 1;
            const pendingTargetIds = (cls.kind === "base" ? baseTargets
                : cls.kind === "ball" ? ballTargets
                : [targetedActor()].filter(Boolean)
            ).map(t => t.id).filter(Boolean);
            // Spend mana now (duplicate of spendMana to avoid closure issues)
            if (cost > 0) {
                const derivedMax = Number(actor.system?.derived?.manaMax) || Number(pool.max) || 0;
                await actor.update({
                    "system.attributes.mana.value": before - cost,
                    "system.attributes.mana.max": Math.max(Number(pool.max) || 0, derivedMax)
                });
            }
            await storePendingCast(actor, spellItem, pendingTargetIds, opts, delayRounds);
            const castSecs = (Number(spellItem.system?.castTime) || 0) * (worn.castFactor || 1);
            await ChatMessage.create({
                speaker: ChatMessage.getSpeaker({ actor }),
                content: combatCard("Spellcasting", `
                    <h2>${esc(actor.name)} begins casting ${esc(name)}</h2>
                    ${esfNote}${wornNote}
                    <p><em>Cast time ${Math.round(castSecs * 10) / 10}s — fires in ${delayRounds} round${delayRounds === 1 ? "" : "s"}. Mana ${before} → ${before - cost}.</em></p>`)
            });
            return { ok: true, kind: cls.kind, delayed: true, waitRounds: delayRounds, mods };
        }
        // waitRounds <= 1: cast immediately (fall through)
    }
    // mode "off": no cast-time enforcement (fall through)

    const spendMana = async () => {
        if (skipToResolution) return; // already spent at declaration
        if (cost <= 0) return;
        // Persist the derived max with the spend: prepare only lifts
        // the in-memory pool, so without a stored max the lift would
        // re-apply on top of the spent value at the next prepare.
        const derivedMax = Number(actor.system?.derived?.manaMax) || Number(pool.max) || 0;
        await actor.update({
            "system.attributes.mana.value": before - cost,
            "system.attributes.mana.max": Math.max(Number(pool.max) || 0, derivedMax)
        });
    };
    // Reclaim Energy appends the restored amount below, so this is let.
    // Triggered sub-casts cost no mana (the parent cast paid).
    let manaNote = opts._triggered ? ""
        : skipToResolution ? " (mana spent at declaration)"
        : cost > 0 ? ` Mana ${before} → ${before - cost}.` : "";

    if (cls.kind === "bolt") {
        await spendMana();
        const synthetic = syntheticBoltWeapon(actor, spellItem, cls);
        // Bolt casts have no final card of their own (the
        // attack engine posts next), so the worn note rides the
        // ESF pre-card, posted when either note is non-empty.
        if (esfNote || wornNote) {
            await ChatMessage.create({
                speaker: ChatMessage.getSpeaker({ actor }),
                content: combatCard("Spellcasting", `
                    <h2>${esc(actor.name)} casts ${esc(name)}</h2>
                    ${esfNote}${wornNote}`)
            });
        }
        await rollWeaponAttack(actor, synthetic, { forcedCritType: cls.critType });
        return { ok: true, kind: "bolt", attackTable: cls.attackTable, mods };
    }

    if (cls.kind === "heal") {
        await spendMana();
        const target = targetedActor() ?? actor;
        const canTouch = target.isOwner || game.user?.isGM;
        let healLine = "";
        // Spells with both heal and buffs (e.g., Inner Fire) apply buffs too (2026-10-07 fix).
        const healBuffNote = await applySpellBuffs(actor, spellItem, target, worn.durationFactor);
        // Tables routing (2026-10-21 ruling): the heal amount is
        // the table's hits result at the caster's Directed Spells
        // OB — no DB, AT 1 column, no table crits (healing is not
        // an attack on armor). The Phase 5 Improved Healing
        // factor still scales the result. Falls back to the EQ
        // amount only when the tables are not loaded.
        // Always round (2026-10-07 fix: fractional heals left float garbage).
        const healEffect = spellEffectsOf(spellItem).find(e => e?.type === "heal") ?? {};
        const healRes = resolveTableAttack({ element: healEffect.element, ob: directedSpellsOB(actor), target, allowCrit: false, noDefense: true, atOverride: 1 });
        const healAmount = Math.round((healRes ? healRes.total : cls.amount) * (worn.healingFactor || 1));
        const healTableNote = healRes ? ` (${healRes.table} table: roll ${healRes.roll} + OB ${healRes.ob} = ${healRes.net} → ${healRes.hits} hits)` : "";
        if (canTouch) {
            // Per ruling, ANY direct healing magic stops bleeding and
            // clears the death timer; then hits are restored.
            await applyHealingSpell(target);
            const cur = Number(target.system?.hits?.value) || 0;
            const restored = Math.min(healAmount, cur);
            await target.update({ "system.hits.value": Math.round(cur - restored) });
            await checkHitThresholds(target);
            // XP tracking (2026-10-25 ruling): healing earns on par
            // with offensive casting — record hits actually restored.
            if (restored > 0) { try { await trackXPHealing(actor, restored); } catch (e) { /* non-fatal */ } }
            healLine = `<p><em>${esc(target.name)} recovers ${restored} hits (${cur} → ${cur - restored})${healTableNote}.</em></p>`;
            // Healing aggro (2026-10-08): mobs with the heal target on
            // their hate list gain hate towards the healer.
            if (restored > 0 && target.id !== actor.id) {
                try {
                    const { recordHealAggro } = await import("./memblur.js");
                    await recordHealAggro(actor, target, restored);
                } catch (e) { /* non-fatal */ }
            }
        } else {
            healLine = `<p><em>Healing not applied — you don't control ${esc(target.name)}.</em></p>`;
        }
        await ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor }),
            content: combatCard("Spellcasting", `
                <h2>${esc(actor.name)} casts ${esc(name)} on ${esc(target.name)}</h2>
                ${healLine}${healBuffNote}${esfNote}${wornNote}<p><em>${manaNote.trim()}</em></p>`)
        });
        // Era Capstones (2026-10-09): check triggered capstone effects on heal.
        try {
            const { checkCapstoneTriggers } = await import("../combat/capstone-effects.js");
            const triggerNotes = await checkCapstoneTriggers(actor, "spellCast", {
                spellType: "heal",
                spell: spellItem,
                healAmount,
                spellTarget: target
            });
            if (triggerNotes.length) {
                await ChatMessage.create({
                    speaker: ChatMessage.getSpeaker({ actor }),
                    content: `<div class="eqrmss-trigger">${triggerNotes.join("<br>")}</div>`
                });
            }
        } catch (e) { console.warn("Trigger check failed:", e); }
        return { ok: true, kind: "heal", amount: healAmount, mods };
    }

    if (cls.kind === "base") {
        await spendMana();
        if (esfNote) {
            await ChatMessage.create({
                speaker: ChatMessage.getSpeaker({ actor }),
                content: combatCard("Spellcasting", `
                    <h2>${esc(actor.name)} casts ${esc(name)}</h2>
                    ${esfNote}`)
            });
        }
        // Area base spells make ONE Base Attack Roll, cross-
        // indexed per target; single-target base spells roll
        // inside resolveBaseSpellAttack as before.
        let sharedBar = null;
        if (baseTargets.length > 1) {
            const natural = await d100(opts.rollD100);
            if (natural <= 2) {
                await resolveSpellFailure(actor, spellItem, {
                    section: "attack", esfTotal: 0, rollD100: opts.rollD100,
                    headerHtml: `<p><strong>Base attack roll ${natural}</strong> — automatic spell failure (Spell Law 8.3).</p>`
                });
                return { ok: true, kind: "base", failed: true };
            }
            const coverMod = opts.cover === "full" ? -20 : opts.cover === "partial" ? -10 : 0;
            sharedBar = {
                natural,
                modified: natural + barLevelBonus(actor) + rangeModFor(opts.rangeFeet)
                    + coverMod + (opts.staticTarget ? 10 : 0)
            };
        }
        let body = "";
        const applied = [];
        for (const baseTarget of baseTargets) {
            const res = await resolveBaseSpellAttack(actor, spellItem, baseTarget, {
                rangeFeet: opts.rangeFeet, cover: opts.cover, staticTarget: opts.staticTarget,
                willing: opts.willing, rrMod: opts.rrMod, rollD100: opts.rollD100, sharedBar
            });
            if (res.failed) return { ok: true, kind: "base", failed: true };
            let effectNote = "";
            if (!res.resisted) {
                effectNote = (baseTarget.isOwner || game.user?.isGM)
                    ? await applyBaseSpellEffect(actor, baseTarget, cls, spellItem)
                    : `<p><em>Effect not applied — you don't control ${esc(baseTarget.name)}.</em></p>`;
                // Debuff aggro (2026-10-08): hostile debuffs record hate.
                if (cls.subtype === "debuff" && baseTarget.id !== actor.id) {
                    try {
                        const { recordAggro } = await import("./memblur.js");
                        await recordAggro(baseTarget, actor, { debuffs: 1 });
                    } catch (e) { /* non-fatal */ }
                }
                // Memblur secondary (2026-10-07): base spells (e.g., mez) with a
                // memory-blur effect apply it after the primary effect resolves.
                // Base spells return early and never reach the announced-cast
                // fallthrough, so this must be handled here.
                if (baseTarget.isOwner || game.user?.isGM) {
                    const memblurEffs = (spellEffectsOf(spellItem) ?? []).filter(e =>
                        String(e?.effect ?? "").toLowerCase() === "memory-blur");
                    for (const eff of memblurEffs) {
                        const chance = Number(eff?.amount) || 50;
                        effectNote += await applyMemblur(actor, baseTarget, chance, name);
                    }
                }
                // Spell-line disease infection (Stage 4C, 2026-12-02):
                // a mapped disease-line spell (module/diseases/
                // spell-line.js) whose target failed THIS roll also
                // lays down a disease state from the line's catalog
                // template. No second RR — the failure margin of the
                // roll just resolved drives the §2.2 machinery. The
                // spell's ordinary effects above are untouched; the
                // disease state is in addition. Immune targets
                // (ghosts / spectres / constructs / clockworks /
                // skeletons / banshees) take no state and no line.
                if (spellLineTemplateFor(name)) {
                    try {
                        const { applyCastDiseaseInfection } = await import("../diseases/progression-hook.js");
                        effectNote += await applyCastDiseaseInfection(actor, baseTarget, spellItem, {
                            margin: (Number(res.rr?.need) || 0) - (Number(res.rr?.total) || 0)
                        });
                    } catch (e) { console.error("EQRMSS | cast disease infection failed", e); }
                }
            }
            body += `<h3>${esc(baseTarget.name)}</h3>${res.html}${effectNote}`;
            applied.push({ target: baseTarget.name, resisted: res.resisted });
        }
        await ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor }),
            content: combatCard("Base Spell Attack", `
                <h2>${esc(actor.name)} casts ${esc(name)}${baseTargets.length > 1 ? ` (${baseTargets.length} targets)` : ` on ${esc(baseTargets[0].name)}`}</h2>
                ${body}${wornNote}<p><em>${manaNote.trim()}</em></p>`)
        });
        // Era Capstones (2026-10-09): check triggered capstone effects on base spell cast.
        try {
            const { checkCapstoneTriggers } = await import("../combat/capstone-effects.js");
            const spellName = String(name || "").toLowerCase();
            const spellText = String(spellItem?.system?.description || "").toLowerCase();
            const combined = spellName + " " + spellText;
            let spellType = "";
            if (combined.includes("mez") || combined.includes("mesmer")) spellType = "mez";
            else if (combined.includes("stun")) spellType = "stun";
            else if (combined.includes("charm")) spellType = "charm";
            console.log(`EQRMSS | Trigger check: spell="${name}", detected type="${spellType}", triggers on actor:`, actor.system?.status?.triggers?.length || 0);
            if (spellType) {
                const triggerNotes = await checkCapstoneTriggers(actor, "spellCast", { spellType, spell: spellItem });
                if (triggerNotes.length) {
                    await ChatMessage.create({
                        speaker: ChatMessage.getSpeaker({ actor }),
                        content: `<div class="eqrmss-trigger">${triggerNotes.join("<br>")}</div>`
                    });
                }
            }
        } catch (e) { console.error("EQRMSS | capstone trigger check failed", e); }
        // XP (2026-10-25 ruling): a support/control base cast (mez,
        // slow, debuff) that lands on at least one target earns Spell
        // Points equal to the mana spent. Pure support only — a cast
        // carrying damage/dot/lifetap effects earns through those.
        if ((cls.subtype === "control" || cls.subtype === "debuff") && cost > 0 && !opts._triggered
            && applied.some(a => !a.resisted)
            && !(spellEffectsOf(spellItem) ?? []).some(e => ["damage", "dot", "lifetap"].includes(String(e?.type ?? "").toLowerCase()))) {
            try { await trackXPSpellPoints(actor, cost); } catch (e) { /* non-fatal */ }
        }
        return { ok: true, kind: "base", targets: applied, resisted: baseTargets.length === 1 ? applied[0].resisted : undefined, mods };
    }

    if (cls.kind === "ball") {
        await spendMana();
        if (esfNote) {
            await ChatMessage.create({
                speaker: ChatMessage.getSpeaker({ actor }),
                content: combatCard("Spellcasting", `
                    <h2>${esc(actor.name)} casts ${esc(name)}</h2>
                    ${esfNote}`)
            });
        }
        const aimActor = ballTargets[0] ?? null;
        const centerId = opts.centerId ?? aimActor?.id ?? null;
        // The blast catches everyone in the radius, not just the
        // targeted tokens: sweep the canvas around the aim point.
        const swept = blastActors(aimActor, blastRadiusFt(spellItem));
        const blastList = swept ?? ballTargets;
        const res = await resolveBallCast(actor, spellItem, blastList, {
            table: cls.attackTable, critType: cls.critType
        }, {
            rangeFeet: opts.rangeFeet, centerId,
            coverMod: opts.cover === "full" ? -60 : opts.cover === "partial" ? -30 : 0,
            rollD100: opts.rollD100
        });
        if (res.failed && res.error) {
            ui.notifications?.warn(res.error);
            return { ok: false, reason: "table" };
        }
        if (res.failed) return { ok: true, kind: "ball", failed: true };
        await ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor }),
            content: combatCard("Ball Spell", `
                <h2>${esc(actor.name)} casts ${esc(name)} (${blastList.length} in the blast)</h2>
                ${res.html}${wornNote}<p><em>${manaNote.trim()}</em></p>`)
        });
        return { ok: true, kind: "ball", mods };
    }

    // Announced cast (buff/utilities and later-stage tracks land
    // their mechanics in later stages; the mana economy is live).
    await spendMana();
    const regenNote = await applyRegenBuff(actor, spellItem, worn.durationFactor);
    let buffTarget = targetedActor() ?? actor;
    // Pet-targeted spells (2026-10-09): Tiny Companion and similar declare
    // "target": "pet" — redirect to the caster's active pet.
    if (String(spellItem?.system?.target ?? "").toLowerCase() === "pet") {
        try {
            const { findCasterPet } = await import("./pets/summon-pet.js");
            buffTarget = findCasterPet(actor) ?? buffTarget;
        } catch { /* fall back to targeted/caster */ }
    }
    const buffNote = await applySpellBuffs(actor, spellItem, buffTarget, worn.durationFactor);
    // XP (2026-10-25 ruling): a buff/support cast that lands earns
    // Spell Points equal to the mana spent. Pure support only — a
    // cast carrying damage/heal/dot/lifetap effects earns through
    // those tracks instead (no double-dip).
    if (cost > 0 && !opts._triggered && buffNote && !buffNote.includes("entire spell blocked")) {
        const _xpTypes = (spellEffectsOf(spellItem) ?? []).map(e => String(e?.type ?? "").toLowerCase());
        const _isSupport = _xpTypes.some(t => ["buff", "movement", "debuff"].includes(t))
            && !_xpTypes.some(t => ["damage", "heal", "dot", "lifetap"].includes(t));
        if (_isSupport) { try { await trackXPSpellPoints(actor, cost); } catch (e) { /* non-fatal */ } }
    }
    // Debuff aggro (2026-10-08): hostile debuffs via the announced path
    // record hate (self-buffs with tradeoff debuffs do not).
    if (buffTarget.id !== actor.id) {
        const hasDebuff = (spellEffectsOf(spellItem) ?? []).some(e =>
            String(e?.type ?? "").toLowerCase() === "debuff");
        if (hasDebuff) {
            try {
                const { recordAggro } = await import("./memblur.js");
                await recordAggro(buffTarget, actor, { debuffs: 1 });
            } catch (e) { /* non-fatal */ }
        }
    }
    // Invisibility (2026-10-07): wire to Foundry's native `invisible` status.
    let invisNote = "";
    for (const eff of spellEffectsOf(spellItem) ?? []) {
        if (String(eff?.type ?? "").toLowerCase() !== "invisibility") continue;
        const itype = invisTypeOf(eff);
        const rounds = durationRounds(eff.duration) ?? 200;
        invisNote += await applyInvisibility(buffTarget, name, itype, rounds);
    }
    // Levitate (2026-10-07): wire to `flying` status.
    let levNote = "";
    for (const eff of spellEffectsOf(spellItem) ?? []) {
        if (String(eff?.type ?? "").toLowerCase() !== "levitate") continue;
        const rounds = durationRounds(eff.duration) ?? 200;
        levNote += await applyLevitate(buffTarget, name, rounds);
    }
    // Vampiric Embrace (2026-10-08): melee lifetap proc buff. Necro data:
    // {type:"utility", effect:"melee-proc-vampiric-embrace", duration:450s}.
    // SK data: {type:"proc", name:"Vampiric Embrace"}. Durations are
    // seconds — convert to rounds; the EQ duration curve is level-scaled
    // (17 rounds @L7 → 75 @L65), so the caster's level is passed and the
    // spell-data duration acts as a cap. NOTE: procChance is not in the
    // source data (EQ only says "a chance"); amount (12) is real EQ data
    // (see module/spells/vampiric.js), procChance remains a placeholder
    // flagged for EQ canon review.
    let vampiricNote = "";
    const vampiricEffs = (spellEffectsOf(spellItem) ?? []).filter(e => {
        const k = String(e?.effect ?? "").toLowerCase();
        if (k === "melee-proc-vampiric-embrace") return true;
        if (String(e?.type ?? "").toLowerCase() === "proc" && /vampiric/i.test(String(e?.name ?? ""))) return true;
        return false;
    });
    if (vampiricEffs.length) {
        if (!(buffTarget.isOwner || globalThis.game?.user?.isGM)) {
            vampiricNote = `<p><em>Vampiric Embrace not applied — you don't control ${esc(buffTarget.name)}.</em></p>`;
        } else {
            const vampiricCasterLevel = Number(actor?.system?.attributes?.level?.value) || 1;
            for (const eff of vampiricEffs) {
                const rounds = durationRounds(eff.duration) ?? 75;
                vampiricNote += `<p><em>${esc(await applyVampiric(buffTarget, {
                    procChance: eff?.procChance, amount: eff?.amount, percent: eff?.percent,
                    rounds, casterLevel: vampiricCasterLevel, sourceName: name
                }))}</em></p>`;
            }
        }
    }
    // Illusion (2026-10-07): racial appearance illusion, same mechanics
    // as illusion clickies. Spell durations are seconds — convert to rounds.
    // Lich (2026-10-08): also handles necromancer skeletal/specter form
    // utility effects (cast-skeletal-form, cast-specter-form, etc.),
    // mapping them to the skeleton/specter illusion.
    let illusionNote = "";
    const illusionEffs = (spellEffectsOf(spellItem) ?? []).filter(e => {
        const t = String(e?.type ?? "").toLowerCase();
        if (t === "illusion") return true;
        const fx = String(e?.effect ?? "").toLowerCase();
        return t === "utility" && fx.startsWith("cast-") && fx.endsWith("-form");
    });
    if (illusionEffs.length) {
        if (!(buffTarget.isOwner || globalThis.game?.user?.isGM)) {
            illusionNote = `<p><em>Illusion not applied — you don't control ${esc(buffTarget.name)}.</em></p>`;
        } else {
            for (const eff of illusionEffs) {
                const rounds = durationRounds(eff.duration) ?? 360;
                const fx = String(eff?.effect ?? "").toLowerCase();
                let race = eff.race ?? eff.form;
                let displayName = eff.displayName;
                if (!race && fx.startsWith("cast-") && fx.endsWith("-form")) {
                    // Necromancer lich forms: specter vs skeletal variants.
                    if (fx.includes("specter")) {
                        race = "specter";
                    } else {
                        race = "skeleton";
                    }
                    displayName = displayName ?? (race === "specter" ? "Specter" : "Skeleton");
                }
                const res = await applyIllusion({ effect: { ...eff, race, displayName, rounds }, target: buffTarget, source: name });
                illusionNote += `<p><em>${esc(buffTarget.name)}: ${esc(res.notes.join(" "))}</em></p>`;
            }
        }
    }
    // Teleport (2026-10-07): EQ teleport/gate/translocate/evac/bind mechanics.
    // Spell data uses effect names: teleport-self, teleport, teleport-group,
    // teleport-anchor, teleport-to-caster, translocate, translocate-bind,
    // translocate-bind-group, evacuate-group, evacuate-self, evacuate-single,
    // gate, bind, bind-affinity.
    let teleportNote = "";
    const teleportEffs = (spellEffectsOf(spellItem) ?? []).filter(e => {
        const k = String(e?.effect ?? "").toLowerCase();
        return ["teleport-self", "teleport", "teleport-group", "teleport-anchor",
            "teleport-to-caster", "translocate", "translocate-bind",
            "translocate-bind-group", "evacuate-group", "evacuate-self",
            "evacuate-single", "gate", "bind", "bind-affinity"].includes(k);
    });
    if (teleportEffs.length) {
        for (const eff of teleportEffs) {
            teleportNote += await applyTeleport({ effect: eff, caster: actor, target: buffTarget, spellName: name });
        }
    }
    // Summon Item (2026-10-07): EQ summon-item spells create Item documents
    // on the caster. Spell data uses effect: "summon-item" with item/quantity.
    let summonNote = "";
    const summonEffs = (spellEffectsOf(spellItem) ?? []).filter(e =>
        String(e?.effect ?? "").toLowerCase() === "summon-item");
    if (summonEffs.length) {
        for (const eff of summonEffs) {
            summonNote += await summonItem({
                caster: buffTarget,
                itemId: eff.item,
                quantity: eff.quantity,
                intoBag: eff.intoBag,
                spellName: name,
            });
        }
    }
    const note = cls.kind === "later" ? esc(cls.reason) : "no mechanical payload";
    // Vision (2026-10-07): see-invisible, infravision, ultravision.
    // Spell data uses type "vision" or type "utility" with an effect field;
    // durations are seconds — convert to rounds.
    let visionNote = "";
    const visionEffs = (spellEffectsOf(spellItem) ?? []).filter(e =>
        ["see-invisible", "infravision", "ultravision"].includes(String(e?.effect ?? "").toLowerCase()));
    if (visionEffs.length) {
        if (!(buffTarget.isOwner || globalThis.game?.user?.isGM)) {
            visionNote = `<p><em>Vision not applied — you don't control ${esc(buffTarget.name)}.</em></p>`;
        } else {
            for (const eff of visionEffs) {
                const rounds = durationRounds(eff.duration) ?? 270;
                const vtype = String(eff.effect ?? "").toLowerCase();
                const handler = vtype === "see-invisible" ? applySeeInvisible
                    : vtype === "infravision" ? applyInfravision : applyUltravision;
                const res = await handler({ effect: { ...eff, rounds }, target: buffTarget, source: name });
                visionNote += `<p><em>${esc(buffTarget.name)}: ${esc(res.notes.join(" "))}</em></p>`;
            }
        }
    }
    // Memblur (2026-10-07): EQ memory-blur. Spell data uses
    // { type: "control", effect: "memory-blur", amount: <chance %> }.
    // On success the target forgets the caster (removed from aggro).
    let memblurNote = "";
    const memblurEffs = (spellEffectsOf(spellItem) ?? []).filter(e =>
        String(e?.effect ?? "").toLowerCase() === "memory-blur");
    if (memblurEffs.length) {
        for (const eff of memblurEffs) {
            const chance = Number(eff?.amount) || 50;
            memblurNote += await applyMemblur(actor, buffTarget, chance, name);
        }
    }
    // Pacify (2026-10-07): EQ Pacify/Soothe/Lull. Spell data uses
    // { type: "control", effect: "pacify", duration: <seconds> } or
    // { type: "utility", effect: "pacify", duration: <seconds> }.
    // Halves existing aggro and blocks new aggro while active.
    let pacifyNote = "";
    const pacifyEffs = (spellEffectsOf(spellItem) ?? []).filter(e =>
        String(e?.effect ?? "").toLowerCase() === "pacify");
    if (pacifyEffs.length) {
        for (const eff of pacifyEffs) {
            const rounds = durationRounds(eff?.duration) ?? 7;
            pacifyNote += await applyPacify(actor, buffTarget, { rounds, sourceName: name });
        }
    }
    // Feign Death (2026-10-07): EQ Feign Death. Spell data uses
    // { type: "control", effect: "feign-death", amount: <chance %> }
    // (necromancer) or { type: "utility", effect: "feign-death",
    // successRate: <n> } (shadowknight). Always self-targeted: the
    // caster falls prone and is wiped from every aggro record.
    let feignNote = "";
    const feignEffs = (spellEffectsOf(spellItem) ?? []).filter(e =>
        String(e?.effect ?? "").toLowerCase() === "feign-death");
    if (feignEffs.length) {
        for (const eff of feignEffs) {
            const chance = Number(eff?.amount) || Number(eff?.successRate) || 87;
            feignNote += await applyFeignDeath(actor, { chance, sourceName: name });
        }
    }
    // Faction (2026-10-07): Enchanter Alliance line. Spell data uses
    // { type: "utility", effect: "increase-faction", amount: <n> }.
    // Improves the caster's standing with the target's faction.
    let factionNote = "";
    const factionEffs = (spellEffectsOf(spellItem) ?? []).filter(e =>
        String(e?.effect ?? "").toLowerCase() === "increase-faction");
    if (factionEffs.length) {
        const { modifyFaction } = await import("../utils/faction/faction.js");
        for (const eff of factionEffs) {
            const amount = Number(eff?.amount) || 100;
            const factionId = buffTarget?.system?.npc?.faction ?? null;
            if (!factionId) {
                factionNote += `<p><em>${esc(buffTarget?.name ?? "Target")} has no faction.</em></p>`;
            } else {
                const note = await modifyFaction(actor, factionId, amount);
                factionNote += `<p><em>${esc(note)} (${esc(name)})</em></p>`;
            }
        }
    }
    // Dispel (2026-10-07): EQ Cancel Magic / dispel. Spell data uses
    // { type: "utility", effect: "dispel", amount: <n> },
    // { type: "utility", effect: "dispel-magic", amount: <n> },
    // { type: "utility", effect: "cancel-magic", rank: <n> },
    // { type: "utility", effect: "dispel-beneficial", amount: <n> },
    // { type: "utility", effect: "dispel-detrimental", amount: <n> }.
    // Removes magical effects from the target.
    let dispelNote = "";
    const dispelEffs = (spellEffectsOf(spellItem) ?? []).filter(e => {
        const fx = String(e?.effect ?? "").toLowerCase();
        return fx === "dispel" || fx === "dispel-magic" || fx === "cancel-magic"
            || fx === "dispel-beneficial" || fx === "dispel-detrimental";
    });
    if (dispelEffs.length) {
        const { applyDispel } = await import("./dispel.js");
        for (const eff of dispelEffs) {
            const fx = String(eff?.effect ?? "").toLowerCase();
            const count = Number(eff?.amount) || Number(eff?.strength) || Number(eff?.rank) || 1;
            const mode = fx === "dispel-beneficial" ? "beneficial"
                : fx === "dispel-detrimental" ? "detrimental" : "all";
            dispelNote += await applyDispel(actor, buffTarget, { count, mode, sourceName: name });
        }
    }
    // Identify (2026-10-08): EQ Identify. Spell data uses
    // { type: "utility", effect: "identify" } or
    // { type: "utility", effect: "identify-item" }.
    // Reveals magical information about the item the target is holding.
    let identifyNote = "";
    const identifyEffs = (spellEffectsOf(spellItem) ?? []).filter(e => {
        const fx = String(e?.effect ?? "").toLowerCase();
        return fx === "identify" || fx === "identify-item";
    });
    if (identifyEffs.length) {
        const { applyIdentify } = await import("./identify.js");
        for (const eff of identifyEffs) {
            identifyNote += await applyIdentify(actor, buffTarget, { sourceName: name });
        }
    }
    // Shrink (2026-10-08): EQ size reduction. Spell data uses
    // { type: "utility", effect: "shrink", amount: <pct> } (amount may be
    // negative in some files — the magnitude is the reduction percent).
    // Reduces the target's token scale; restored on expiry.
    let shrinkNote = "";
    const shrinkEffs = (spellEffectsOf(spellItem) ?? []).filter(e =>
        String(e?.type ?? "").toLowerCase() === "utility" &&
        String(e?.effect ?? "").toLowerCase() === "shrink");
    if (shrinkEffs.length) {
        if (!(buffTarget.isOwner || globalThis.game?.user?.isGM)) {
            shrinkNote = `<p><em>Shrink not applied — you don't control ${esc(buffTarget.name)}.</em></p>`;
        } else {
            const { applyShrink } = await import("./shrink.js");
            for (const eff of shrinkEffs) {
                const rounds = durationRounds(eff.duration) ?? 270;
                shrinkNote += await applyShrink(buffTarget, {
                    scalePct: eff?.amount ?? eff?.percent ?? 34,
                    rounds, sourceName: name
                });
            }
        }
    }
    // Warder Buffs (2026-10-08): Beastlord "Spirit of X" and "X at the Moon"
    // spells buff the active warder instead of summoning.
    let warderNote = "";
    const warderEffs = (spellEffectsOf(spellItem) ?? []).filter(e =>
        String(e?.type ?? "").toLowerCase() === "warder-buff");
    if (warderEffs.length) {
        const { applyWarderBuff } = await import("./pets/warder-buff.js");
        for (const eff of warderEffs) {
            warderNote += await applyWarderBuff(actor, eff, name);
        }
    }
    // Pet Summoning (2026-10-08): summon-pet spells create pet actors.
    // Two shapes: {type:"summon-pet", pet:"<id>"} (magician/necro/beastlord/
    // enchanter) and {type:"utility", effect:"summon-pet", pet:"<id>"}
    // (shaman). Swarm pets (pet ID starts with "swarm-") are DoTs, not
    // pet actors, per user decision 2026-10-08.
    let petNote = "";
    const petEffs = (spellEffectsOf(spellItem) ?? []).filter(e => {
        if (String(e?.type ?? "").toLowerCase() === "summon-pet") return true;
        return String(e?.type ?? "").toLowerCase() === "utility" &&
            String(e?.effect ?? "").toLowerCase() === "summon-pet";
    });
    if (petEffs.length) {
        const manaCost = Number(spellItem?.system?.manaCost) || 0;
        // Pet level = spell level for mag/ench/necro (2026-10-08 ruling)
        const spellLevel = Number(spellItem?.system?.level) || 1;
        for (const eff of petEffs) {
            const petId = eff?.pet;
            if (!petId) {
                petNote += `<p><em>Pet summon failed: no pet ID in spell data.</em></p>`;
                continue;
            }
            if (isSwarmEffect(eff)) {
                // Swarm pets are DoTs, not pet actors — and require a
                // valid target (EQ behavior, 2026-10-08). Data duration
                // is seconds; count is explicit per spell (Rage of Zomm
                // x1) or 3-5 random.
                const swarmTarget = targetedActor();
                const swarmDuration = durationRounds(eff?.duration) ?? 3;
                const swarmCount = eff?.count != null ? Number(eff.count) : null;
                petNote += await swarmPetAsDot(actor, swarmTarget, petId, swarmDuration, name, spellLevel, swarmCount);
            } else {
                petNote += await summonPet(actor, petId, name, manaCost, spellLevel);
            }
        }
    }
    // Familiars (2026-10-08): { type: "utility", effect: "summon-familiar",
    // familiar: "<tier>" } (wizard Minor/Lesser/Familiar/Greater Familiar).
    // Non-combat pets (petType "familiar"): visible companion, no combat turn,
    // no initiative, no stance controls. The spell's own buff effects apply to
    // the caster via the standard buff pipeline.
    let familiarNote = "";
    const familiarEffs = (spellEffectsOf(spellItem) ?? []).filter(e =>
        String(e?.type ?? "").toLowerCase() === "utility" &&
        String(e?.effect ?? "").toLowerCase() === "summon-familiar");
    if (familiarEffs.length) {
        const manaCost = Number(spellItem?.system?.manaCost) || 0;
        const spellLevel = Number(spellItem?.system?.level) || 1;
        for (const eff of familiarEffs) {
            familiarNote += await summonFamiliar(actor, eff?.familiar ?? "standard", name, manaCost, spellLevel);
        }
    }
    // Reclaim Energy (2026-10-08): { type: "utility", effect: "reclaim-pet-mana" }.
    // Restores 75% of the mana cost spent to summon the caster's active pet,
    // then dismisses the pet. Warder/summon-cost-0 pets still dissipate.
    let reclaimNote = "";
    const reclaimEffs = (spellEffectsOf(spellItem) ?? []).filter(e =>
        String(e?.type ?? "").toLowerCase() === "utility" &&
        String(e?.effect ?? "").toLowerCase() === "reclaim-pet-mana");
    if (reclaimEffs.length) {
        const pet = findCasterPet(actor);
        if (!pet) {
            reclaimNote = `<p><em>${esc(actor.name)} has no pet to reclaim energy from.</em></p>`;
        } else {
            const petCost = Number(pet?.system?.pet?.summonManaCost) || 0;
            const restored = Math.floor(petCost * 0.75);
            // Fresh read: the `pool`/`before` captured at the top of
            // castSpell predate spendMana(), so they are stale here.
            // (2026-10-08: the old code clamped with Math.min(max, ...)
            // where max could read as 0, silently zeroing the restore.)
            const manaSys = actor?.system?.attributes?.mana ?? {};
            const curValue = Number(manaSys?.value) || 0;
            const storedMax = Number(manaSys?.max) || 0;
            const derivedMax = Number(actor?.system?.derived?.manaMax) || 0;
            const effMax = storedMax > 0 ? storedMax : derivedMax;
            const target = effMax > 0 ? Math.min(effMax, curValue + restored) : curValue + restored;
            console.log(`EQRMSS | reclaim-pet-mana: ${actor?.name} cur=${curValue} storedMax=${storedMax} derivedMax=${derivedMax} restored=${restored} -> target=${target}`);
            try {
                await actor.update({ "system.attributes.mana.value": target });
                console.log(`EQRMSS | reclaim-pet-mana: post-update value=${actor?.system?.attributes?.mana?.value}`);
            } catch (err) {
                console.warn("EQRMSS | reclaim-pet-mana: mana restore failed:", err);
            }
            const dismissNote = await dismissPet(pet, "dissipates as its energy is reclaimed");
            reclaimNote = `${dismissNote}<p><em>${esc(actor.name)} reclaims ${restored} mana from ${esc(pet.name)} (75% of ${petCost}).</em></p>`;
            manaNote += ` Reclaimed ${restored} mana (now ${target}).`;
        }
    }
    // Disease curing (Stage 4B, 2026-12-02): a mapped Cure
    // Disease-family spell strips Disease Counters from the
    // target's disease STATES through the Stage 3 treatment
    // engine (module/diseases/cast-cure.js holds the name ->
    // grade mapping; progression-hook.js executes). This is
    // the cast surface for the same grades the sheet buttons
    // apply — no second removal implementation. Unmapped
    // spells and disease-free targets produce no note; the
    // cure components' existing behavior (nothing in this
    // flow; DoT removal only in the item-effects pipeline)
    // is untouched.
    let diseaseCureNote = "";
    if (cureGradeForSpell(name)) {
        try {
            const { applyCastDiseaseCure } = await import("../diseases/progression-hook.js");
            diseaseCureNote = await applyCastDiseaseCure(buffTarget, spellItem);
        } catch (e) { console.error("EQRMSS | cast disease cure failed", e); }
    }
    // Suppress the "announced" line if the buff/regen/invis/levitate/illusion/
    // teleport/summon/vision/memblur/pacify/faction/dispel/feign/vampiric/identify/shrink/pet pipeline already produced output (2026-10-07: redundant when buffs
    // applied or were blocked by stacking — the pipeline's own message says
    // what happened).
    const announcedLine = (regenNote || buffNote || invisNote || levNote || illusionNote || teleportNote || summonNote || visionNote || memblurNote || pacifyNote || factionNote || dispelNote || feignNote || vampiricNote || identifyNote || shrinkNote || warderNote || petNote || familiarNote || reclaimNote || diseaseCureNote)
        ? ""
        : `<p><em>Cast announced — ${note}.</em></p>`;
    await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: combatCard("Spellcasting", `
            <h2>${esc(actor.name)} casts ${esc(name)}</h2>
            ${esfNote}${wornNote}${regenNote}${buffNote}${invisNote}${levNote}${illusionNote}${teleportNote}${summonNote}${visionNote}${memblurNote}${pacifyNote}${factionNote}${dispelNote}${feignNote}${vampiricNote}${identifyNote}${shrinkNote}${warderNote}${petNote}${familiarNote}${reclaimNote}${diseaseCureNote}${announcedLine}<p><em>${manaNote.trim()}</em></p>`)
    });
    // Era Capstones (2026-10-09): check triggered capstone effects on spell cast.
    // Detects mez/stun/charm from spell name and effect text.
    try {
        const { checkCapstoneTriggers } = await import("../combat/capstone-effects.js");
        const spellName = String(name || "").toLowerCase();
        const spellText = String(spellItem?.system?.description || "").toLowerCase();
        const combined = spellName + " " + spellText;
        let spellType = "";
        if (combined.includes("mez") || combined.includes("mesmer")) spellType = "mez";
        else if (combined.includes("stun")) spellType = "stun";
        else if (combined.includes("charm")) spellType = "charm";
        console.log(`EQRMSS | Trigger check: spell="${name}", detected type="${spellType}", triggers on actor:`, actor.system?.status?.triggers?.length || 0);
        if (spellType) {
            const triggerNotes = await checkCapstoneTriggers(actor, "spellCast", { spellType, spell: spellItem });
            if (triggerNotes.length) {
                await ChatMessage.create({
                    speaker: ChatMessage.getSpeaker({ actor }),
                    content: `<div class="eqrmss-trigger">${triggerNotes.join("<br>")}</div>`
                });
            }
        }
    } catch (e) { console.error("EQRMSS | capstone trigger check failed", e); }
    return { ok: true, kind: cls.kind, mods };
}

/**
 * Fire a delayed (Option A) pending cast.
 * The ESF gate passed and mana was spent at declaration time;
 * this skips straight to resolution with the stored targets.
 */
export async function fireDelayedCast(actor, pending) {
    if (!actor || !pending?.spellItemId) return { ok: false, reason: "missing" };
    const spellItem = actor.items?.get(pending.spellItemId);
    if (!spellItem) {
        await globalThis.ChatMessage?.create({
            speaker: globalThis.ChatMessage.getSpeaker({ actor }),
            content: `<p><em>${actor.name}'s ${pending.spellName || "spell"} fizzles — the spell is gone!</em></p>`
        });
        return { ok: false, reason: "spell-gone" };
    }
    // Resolve stored target IDs to actors
    const targetActors = (pending.targetIds ?? [])
        .map(id => globalThis.game?.actors?.get(id))
        .filter(Boolean);
    // Re-invoke castSpell in "resolve-only" mode: skips target/range/
    // ESF/mana (done at declaration), goes straight to the kind branch.
    return castSpell(actor, spellItem, {
        ...(pending.opts ?? {}),
        _delayedFire: true,
        _delayedTargets: targetActors
    });
}
