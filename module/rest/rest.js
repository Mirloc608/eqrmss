// ============================================================
// EQRMSS Rest System (David's rulings, 2026-12-29)
// GM declares party-wide rest from the GM Screen Rest tab.
//   Short rest (30 min): clock +0.5h, spell-swap window open,
//     loot boxes openable, mana +3xlevel, exhaustion full, NO HP.
//   Long rest (8 hours): clock +8h (midnight rolls calendarDay),
//     spell swap + boxes open, HP +8xlevel (hits taken reduced,
//     floor 0), mana +48xlevel, exhaustion full.
// Rest state: world setting eqrmss/restState = none|short|long.
// Characters only; dead don't regen; bleeding/stun unchanged;
// starting combat auto-ends rest. Player Rest button removed —
// GM declaration is the only rest.
// ============================================================

import { exhaustionMaxFor } from "../combat/subdue.js";
import { advanceClock, formatHour } from "../calendar/eqrmss-calendar.js";

export { advanceClock, formatHour };

export const REST_KINDS = {
    short: { label: "Short Rest", hours: 0.5, manaPerLevel: 3, hpPerLevel: 0 },
    long:  { label: "Long Rest",  hours: 8,   manaPerLevel: 48, hpPerLevel: 8 }
};

/**
 * Pure recovery computation for one character.
 * input: {level, manaValue, manaMax, hitsTaken, exhaustionMax, dead}
 * Returns {updates, manaGained, hpHealed, exhaustionRestored} where
 * updates uses Foundry dotted paths. Dead characters: no updates.
 */
export function computeRestRecovery(input, kind) {
    const rate = REST_KINDS[kind];
    const none = { updates: {}, manaGained: 0, hpHealed: 0, exhaustionRestored: false };
    if (!rate || input?.dead) return none;
    const level = Math.max(1, Math.floor(Number(input.level) || 1));
    const updates = {};

    const manaMax = Math.max(0, Number(input.manaMax) || 0);
    const manaCur = Math.max(0, Number(input.manaValue) || 0);
    const manaNext = manaMax > 0
        ? Math.min(manaMax, manaCur + rate.manaPerLevel * level)
        : manaCur;
    if (manaNext !== manaCur) updates["system.attributes.mana.value"] = manaNext;

    const hitsTaken = Math.max(0, Number(input.hitsTaken) || 0);
    const hitsNext = Math.max(0, hitsTaken - rate.hpPerLevel * level);
    if (hitsNext !== hitsTaken) updates["system.hits.value"] = hitsNext;

    const exMax = Number(input.exhaustionMax) || 0;
    if (exMax > 0) {
        updates["system.exhaustion.value"] = exMax;
        updates["system.exhaustion.max"] = exMax;
    }
    if (input.exhausted) updates["system.status.exhausted"] = false;
    if (input.subdueDoubled) updates["system.status.subdueDoubled"] = false;

    return {
        updates,
        manaGained: manaNext - manaCur,
        hpHealed: hitsTaken - hitsNext,
        exhaustionRestored: exMax > 0
    };
}

// ------------------------------------------------------------
// Foundry binding
// ------------------------------------------------------------

export function restState() {
    try {
        const v = game.settings.get("eqrmss", "restState");
        return v === "short" || v === "long" ? v : "none";
    } catch (e) { return "none"; }
}

export function isResting() {
    return restState() !== "none";
}

export function registerRest() {
    game.settings.register("eqrmss", "restState", {
        name: "Rest State",
        hint: "Party rest state declared by the GM from the GM Screen Rest tab: none, short, or long. Gates spell swapping and loot-box opening.",
        scope: "world",
        config: false,
        type: String,
        default: "none"
    });

    // Starting combat auto-ends any declared rest (GM client writes).
    Hooks.on("createCombat", () => {
        if (!game.user?.isGM) return;
        if (isResting()) {
            game.settings.set("eqrmss", "restState", "none")
                .catch(e => console.error("EQRMSS | rest auto-end on combat failed", e));
            ui.notifications?.info("EQRMSS | Combat started — rest ended.");
        }
    });

    game.eqrmss = game.eqrmss || {};
    game.eqrmss.rest = { restState, isResting, declareRest, endRest, REST_KINDS };
    console.log("EQRMSS | Rest system registered");
}

export async function endRest({ announce = true } = {}) {
    if (!game.user?.isGM) return false;
    await game.settings.set("eqrmss", "restState", "none");
    if (announce) {
        await ChatMessage.create({
            speaker: { alias: "Rest" },
            content: `<p><em>The party breaks camp — rest ended. Spell swapping and loot boxes are closed again.</em></p>`
        });
    }
    return true;
}

/**
 * Declare a party-wide rest. GM only; blocked while combat is active.
 * Applies recovery to every living character, advances the hour
 * clock (rolling the calendar day past midnight), refreshes rest
 * capstones, sets the rest state, posts one summary card.
 */
export async function declareRest(kind) {
    const rate = REST_KINDS[kind];
    if (!rate) return false;
    if (!game.user?.isGM) {
        ui.notifications?.warn("EQRMSS | Only the GM can declare a rest.");
        return false;
    }
    if (game.combat?.started) {
        ui.notifications?.warn("EQRMSS | Cannot declare a rest while combat is active.");
        return false;
    }

    const characters = (game.actors ?? []).filter(a => a.type === "character");
    const lines = [];
    let refreshCapstones = null;
    try {
        ({ refreshCapstones } = await import("../combat/capstones.js"));
    } catch (e) { console.error("EQRMSS | capstone module load failed", e); }

    for (const actor of characters) {
        const dead = actor.system?.status?.dead === true;
        const manaMax = Number(actor.system?.derived?.manaMax)
            || Number(actor.system?.attributes?.mana?.max) || 0;
        const rec = computeRestRecovery({
            level: actor.system?.attributes?.level?.value,
            manaValue: actor.system?.attributes?.mana?.value,
            manaMax,
            hitsTaken: actor.system?.hits?.value,
            exhaustionMax: exhaustionMaxFor(actor),
            exhausted: actor.system?.status?.exhausted === true,
            subdueDoubled: actor.system?.status?.subdueDoubled === true,
            dead
        }, kind);
        if (dead) {
            lines.push(`<li>${actor.name}: dead — no recovery.</li>`);
            continue;
        }
        if (Object.keys(rec.updates).length) await actor.update(rec.updates);
        if (refreshCapstones) {
            try { await refreshCapstones(actor, "rest"); }
            catch (e) { console.error(`EQRMSS | capstone rest refresh failed for ${actor.name}`, e); }
        }
        const bits = [];
        if (rec.hpHealed > 0) bits.push(`+${rec.hpHealed} HP`);
        if (rec.manaGained > 0) bits.push(`+${rec.manaGained} mana`);
        if (rec.exhaustionRestored) bits.push("exhaustion restored");
        lines.push(`<li>${actor.name}: ${bits.length ? bits.join(", ") : "already rested"}.</li>`);
    }

    // Advance the hour clock; midnight crossings roll the calendar
    // day (announce suppressed — this card carries the new date).
    let when = "";
    const cal = game.eqrmss?.calendar;
    if (cal?.advanceHours) {
        const res = await cal.advanceHours(rate.hours, { announce: false });
        when = `<p>${cal.formatDate(cal.today())} — ${formatHour(res.hour)}.</p>`;
    }

    await game.settings.set("eqrmss", "restState", kind);
    await ChatMessage.create({
        speaker: { alias: "Rest" },
        content: `<p><strong>${rate.label}</strong> — the party rests ${kind === "short" ? "30 minutes" : "8 hours"}. `
            + `Spell swapping and loot boxes are open until the GM ends the rest.</p>`
            + (lines.length ? `<ul>${lines.join("")}</ul>` : "")
            + when
    });
    return true;
}
