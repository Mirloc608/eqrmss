// ============================================================
// SPELL BUFFS (2026-10-07). Spell buff effects (type: "buff")
// apply as timed spellEffects entries with source "spell",
// using the same EQRMSS scaling as bard songs (EQ÷10, min 1,
// AC 1:1 to DB). Mirrors module/spells/songs.js getSongModifiers.
// ============================================================

import { scaleSongValue, checkBuffStacking } from "./songs.js";
import { durationRounds, rollAmount } from "./base-spell.js";
import { spellEffectsOf } from "./spell-mapping.js";
import { applyStatusEffect, hasteSlowExclusion, dispelHaste, baseActorOf } from "./status-wiring.js";

const esc = (s) => globalThis.foundry?.utils?.escapeHTML
    ? globalThis.foundry.utils.escapeHTML(String(s ?? ""))
    : String(s ?? "");

/**
 * Sum active spell buff modifiers for an actor.
 * Reads system.status.spellEffects entries with source "spell".
 * Returns { statBonuses: {str: 4}, db: 2, movement: 0, mana: 0, hits: 0 }.
 * Mirrors getSongModifiers() in songs.js.
 */
export function getSpellModifiers(actor) {
    const out = { statBonuses: {}, db: 0, movement: 0, mana: 0, hits: 0, ob: 0, haste: 0, slow: 0, resists: {} };
    const fx = actor?.system?.status?.spellEffects;
    if (!Array.isArray(fx)) return out;
    for (const e of fx) {
        // Stage 4A: disease synthetic entries (source "disease")
        // ride this same channel — their stat/DB/OB components
        // aggregate exactly like spell debuffs.
        if (e?.source !== "spell" && e?.source !== "disease") continue;
        // Skip regen entries (they tick, not buff)
        if (e?.kind === "regen") continue;
        const target = e?.scaledTarget;
        const val = Number(e?.scaledValue) || 0;
        if (!target || !val) continue;
        if (target === "statBonus" && e?.scaledStat) {
            const k = String(e.scaledStat).toLowerCase();
            out.statBonuses[k] = (out.statBonuses[k] || 0) + val;
        } else if (target === "db") out.db += val;
        else if (target === "movement") out.movement += val;
        else if (target === "mana") out.mana += val;
        else if (target === "hits" || target === "hp") out.hits += val;
        else if (target === "ob") out.ob += val;
        else if (target === "haste") out.haste += val;
        else if (target === "slow") out.slow += val;
        else if (target.startsWith("resist-")) {
            const elem = target.slice(7);
            out.resists[elem] = (out.resists[elem] || 0) + val;
        }
    }
    return out;
}

/**
 * Apply spell buff effects (type: "buff") as timed spellEffects entries.
 * Uses rollAmount() for min/max ranges, scaleSongValue() for EQRMSS scaling.
 * Returns HTML notes for the chat card.
 */
export async function applySpellBuffs(caster, spellItem, target, durationFactor = 1) {
    if (!target) return "";
    // Effects register on the passed (token) actor — see baseActorOf.
    target = baseActorOf(target);
    const canTouch = target.isOwner || globalThis.game?.user?.isGM;
    const name = spellItem?.name ?? "spell";
    const notes = [];

    // Get effects via spellEffectsOf (falls back to catalog)
    const effects = spellEffectsOf(spellItem) ?? [];

    const _spellId = spellItem?.id ?? spellItem?._id ?? "";

    // Pre-check: all-or-nothing (2026-10-07). If ANY buff is blocked,
    // the entire spell is blocked.
    const buffEffects = [];
    for (const eff of effects) {
        if (!eff || typeof eff !== "object") continue;
        const effType = String(eff.type ?? "").toLowerCase();
        // Movement effects (e.g., Spirit of Wolf) are buffs too (2026-10-07)
        // Debuffs alongside buffs (e.g., Berserker Strength AGI tradeoff)
        // are applied as negative buffs, not hostile attacks (2026-10-07)
        if (effType !== "buff" && effType !== "movement" && effType !== "debuff") continue;
        // Movement type has no stat field — derive from type
        const stat = effType === "movement" ? "movement" : String(eff.stat ?? "").toLowerCase();
        if (stat.endsWith("-cap")) continue;
        const rawValue = rollAmount(eff);
        if (!Number.isFinite(rawValue) || rawValue === 0) continue;
        const scaleStat = stat === "hp-max" ? "hp" : stat;
        const scaled = scaleSongValue(scaleStat, rawValue);
        // Debuffs (2026-10-07): preserve negative sign, min magnitude 1.
        // scaleSongValue can return 0 for small negatives (e.g., -4 ÷ 10).
        if (rawValue < 0 && scaled.value >= 0) {
            scaled.value = -1;
        }
        // ATK (2026-10-07, Option A): EQ÷10 to OB
        if (stat === "atk") {
            scaled.target = "ob";
            scaled.stat = "ob";
            const v = Math.round(rawValue / 10);
            scaled.value = v === 0 ? (rawValue < 0 ? -1 : 1) : v;
        }
        // Haste (2026-10-07): percentage, used as-is (no scaling)
        if (stat === "haste") {
            scaled.target = "haste";
            scaled.stat = "haste";
            const v = Math.round(rawValue);
            scaled.value = v === 0 ? (rawValue < 0 ? -1 : 1) : v;
        }
        // Slow (2026-10-07): percentage, used as-is (opposes haste)
        if (stat === "slow") {
            scaled.target = "slow";
            scaled.stat = "slow";
            const v = Math.round(rawValue);
            scaled.value = v === 0 ? (rawValue < 0 ? -1 : 1) : v;
        }
        // Absorb (2026-10-07): flat pool, NO EQ÷10 scaling. Creates
        // system.status.absorb instead of a spellEffects entry.
        if (stat === "absorb") {
            scaled.target = "absorb";
            scaled.stat = null;
            scaled.value = Math.max(1, Math.round(rawValue));
        }
        // Damage shield (2026-11-05): flat SIGNED amount, NO EQ÷10
        // scaling — the sign is the reverse marker (Mark of Karn).
        // Routed through the item-effects pipeline in the apply loop
        // below, which stamps system.status.damageShield; no
        // spellEffects entry is created.
        if (stat === "damage-shield") {
            scaled.target = "damage-shield";
            scaled.stat = null;
            scaled.value = rawValue;
        }
        // Resists (2026-10-07): EQ÷10, min 1. Creates spellEffects entries
        // with scaledTarget "resist-<element>", read by getTargetModifiers.
        if (stat.startsWith("resist-")) {
            scaled.target = stat;
            scaled.stat = null;
            scaled.value = Math.max(1, Math.round(rawValue / 10));
        }

        const stack = checkBuffStacking(target, scaled.target, scaled.stat, scaled.value, _spellId);
        if (stack.action === "block") {
            let bdesc = stat.toUpperCase();
            if (scaled.target === "db") bdesc = "Defense";
            notes.push(`${esc(target.name)}: ${esc(name)} blocked by stronger ${esc(stack.blockedBy)} — entire spell blocked.`);
            return notes.join("");
        }
        buffEffects.push({ eff, stat, rawValue, scaled, stack });
    }

    for (const { eff, stat, rawValue, scaled, stack } of buffEffects) {
        if (!eff || typeof eff !== "object") continue;
        const effType2 = String(eff.type ?? "").toLowerCase();
        if (effType2 !== "buff" && effType2 !== "movement" && effType2 !== "debuff") continue;

        // Stacking replace already checked; block handled in pre-check.

        const rounds = durationRounds(eff.duration) ?? 10;
        const effRounds = durationFactor === 1 ? rounds : Math.max(1, Math.round(rounds * durationFactor));

        if (!canTouch) {
            notes.push(`Buff not applied — you don't control ${esc(target.name)}.`);
            continue;
        }

        // Human-readable description (2026-10-07: AC → Defense, not "AC buff")
        // Sign helper: negatives show "-1", positives show "+1" (2026-10-07)
        const sgn = (v) => `${v < 0 ? "−" : "+"}${Math.abs(v)}`;
        let desc = "";
        if (scaled.target === "db") desc = `Defense ${sgn(scaled.value)}`;
        else if (scaled.target === "movement") desc = `Movement ${sgn(scaled.value)}`;
        else if (scaled.target === "statBonus") {
            const rmss = { str: "ST", sta: "CO", agi: "AG", dex: "QU", wis: "EM", int: "ME", cha: "PR" }[scaled.stat] ?? scaled.stat.toUpperCase();
            desc = `${rmss} ${sgn(scaled.value)}`;
        } else if (scaled.target === "hp" || scaled.target === "hits") desc = `Max HP ${sgn(scaled.value)}`;
        else if (scaled.target === "mana") desc = `Max Mana ${sgn(scaled.value)}`;
        else if (scaled.target === "haste") desc = `Haste ${sgn(scaled.value)}%`;
        else if (scaled.target === "slow") desc = `Slow ${sgn(scaled.value)}%`;
        else if (scaled.target?.startsWith("resist-")) {
            const elem = scaled.target.slice(7);
            desc = `Resist ${elem.charAt(0).toUpperCase() + elem.slice(1)} ${sgn(scaled.value)}`;
        }
        else desc = `${stat.toUpperCase()} ${sgn(scaled.value)}`;

        // Absorb creates system.status.absorb pool, not a spellEffects entry
        if (scaled.target === "absorb") {
            const existing = target.system?.status?.absorb;
            const existingAmount = Number(existing?.amount) || 0;
            if (existingAmount >= scaled.value) {
                notes.push(`${esc(target.name)}: absorb blocked by stronger existing pool (${existingAmount}).`);
                continue;
            }
            const rounds = durationRounds(eff.duration) ?? 10;
            const effRounds = durationFactor === 1 ? rounds : Math.max(1, Math.round(rounds * durationFactor));
            if (!canTouch) {
                notes.push(`Buff not applied — you don't control ${esc(target.name)}.`);
                continue;
            }
            await target.update({ "system.status.absorb": {
                amount: scaled.value,
                roundsLeft: effRounds,
                source: name
            }});
            notes.push(`${esc(target.name)}: absorbs ${scaled.value} damage for ${effRounds} rounds (${esc(name)}).`);
            continue;
        }
        // Damage shield (2026-11-05): the item-effects pipeline is
        // the single writer of system.status.damageShield (Stage 3),
        // so spell shields resolve identically to item shields —
        // table + caster OB stamped at application, sign = reverse.
        // effRounds already carries the seconds→rounds conversion
        // (and any duration factor) from the top of this loop.
        if (scaled.target === "damage-shield") {
            const { applyEffectPayload } = await import("../item-effects/damage-pipeline.js");
            const slug = String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
            const results = await applyEffectPayload({
                payload: [{ type: "damageshield", amount: rawValue, element: String(eff.element ?? ""), rounds: effRounds }],
                caster, target, source: `spell:${slug}`
            });
            for (const r of results ?? []) {
                for (const n of r?.notes ?? []) notes.push(`${esc(target.name)}: ${esc(n)}.`);
            }
            continue;
        }
        let list = [...(Array.isArray(target.system?.status?.spellEffects) ? target.system.status.spellEffects : [])];
        // Haste/Slow mutual exclusion (2026-10-12): slow dispels haste,
        // haste bounces off slowed targets. Worn effects exempt.
        if (scaled.target === "haste" || scaled.target === "slow") {
            const verdict = hasteSlowExclusion(target, scaled.target, "spell");
            if (verdict === "bounce") {
                notes.push(`${esc(target.name)}: haste bounces — slowed (${esc(name)}).`);
                continue;
            }
            if (verdict === "dispel") {
                const cleared = await dispelHaste(target);
                if (cleared) notes.push(`${esc(target.name)}: slow dispels haste (${esc(name)}).`);
                // Re-read the list post-dispel so the push below lands on fresh state.
                list = [...(Array.isArray(target.system?.status?.spellEffects) ? target.system.status.spellEffects : [])];
            }
        }
        if (stack.action === "replace" && stack.replaceIds?.length) {
            const idSet = new Set(stack.replaceIds);
            list = list.filter(e => {
                const eid = e?.spellId ?? e?.songId ?? null;
                return !(eid && idSet.has(eid));
            });
            notes.push(`${esc(target.name)}: replaces entire buff source (${esc(name)}).`);
        }
        list.push({
            label: `${name} — ${desc} (spell)`,
            source: "spell",
            kind: "buff",
            stat: stat,
            scaledTarget: scaled.target,
            scaledStat: scaled.stat ?? null,
            scaledValue: scaled.value,
            roundsLeft: effRounds,
            casterId: caster?.id ?? "",
            spellId: spellItem?.id ?? spellItem?._id ?? "",
            spell: name
        });
        await target.update({ "system.status.spellEffects": list });

        // Hasted/slowed visual indicators (2026-10-07): tie token marker to buff.
        if (scaled.target === "haste" && scaled.value > 0) {
            await applyStatusEffect(target, "hasted", `${name} (Haste)`, effRounds, "icons/svg/lightning.svg", { source: "spell" });
        } else if (scaled.target === "slow" && scaled.value > 0) {
            await applyStatusEffect(target, "slowed", `${name} (Slow)`, effRounds, "icons/svg/net.svg", { source: "spell" });
        }

        notes.push(`${esc(target.name)}: ${desc} for ${effRounds} rounds (${esc(name)}).`);
    }

    return notes.length ? `<p><em>${notes.join("<br>")}</em></p>` : "";
}
