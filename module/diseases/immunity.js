// ============================================================
// EQRMSS — Disease Victim Immunity (Stage 4C, 2026-12-02)
//
// Pure logic for the victim-side immunity ruling (David,
// 2026-12-02; subsystem §2.4 + spec ruling 7): ghosts,
// spectres, constructs, clockworks, skeletons, and banshees
// CANNOT be infected by or suffer disease — no flesh to
// rot. Stage 4D (David, 2026-12-02 21:34) extends the
// undead-form gate to the ghost synonyms revenant, spirit
// and shade, and the exposure path (Stage 4D, exposure.js)
// reads this same gate. No Disease RR is rolled for them and no state is
// applied, on EITHER infection path (attack transmission,
// Stage 2; spell-line casting, Stage 4C). An immune creature
// that somehow already carries disease states does not
// suffer them either: the progression executor and the
// world-ready safety net clear them (progression-hook.js).
//
// This is a VICTIM-side ruling only. It says nothing about
// the carrier law (diseases.js): whether a form can be
// flagged diseased / carry is untouched, exactly as ruled.
//
// Detection is grounded in the identity data actors already
// carry — the same fields the carrier law and the
// transmission hook read:
//   - creatureType: system.details.creatureType (NPCs and
//     pets both store it there), else the eqrmss
//     "creatureType" flag, else the Foundry actor type.
//   - raceKey: the eqrmss "raceId" flag (creature/NPC
//     actors), else the "petCreatureId" flag (summoned
//     pets store their bestiary creature id there).
//   - raceName: system.fixed_info.race; for pet actors,
//     whose name IS their creature name ("Skeleton"), the
//     actor name stands in.
//   - pet family: system.pet.family (belt-and-braces for
//     summoned constructs — a golem pet's details.creature
//     Type already reads "construct").
// Undead forms are resolved by the carrier law's own
// resolver (resolveDiseaseForm in diseases.js — the actor's
// eqrmss "undeadForm" flag first, the key/name parse as the
// legacy path) so the two can never drift.
// ============================================================

import { resolveDiseaseForm } from "./diseases.js";

/** Undead forms immune under the ruling. The four forms
 *  David named in the original ruling, plus — Stage 4D
 *  (David, 2026-12-02 21:34) — the ghost-synonym forms
 *  revenant / spirit / shade: the undead law treats them
 *  as synonyms of ghost, and David ruled they carry the
 *  immunity too. Wraiths, liches and mummies remain NOT
 *  gated (never named). */
export const IMMUNE_UNDEAD_FORMS = ["ghost", "spectre", "skeleton", "banshee", "revenant", "spirit", "shade"];

/**
 * Assemble the victim identity the immunity gate reads,
 * from a live actor (or an actor-shaped object — the
 * harness feeds fakes). Every read fails soft.
 */
export function victimIdentityOf(actor) {
    if (!actor || typeof actor !== "object") {
        return { creatureType: "", raceKey: "", raceName: "", family: "", undeadForm: "" };
    }
    const flag = (key) => {
        try { return actor.getFlag?.("eqrmss", key) ?? ""; } catch { return ""; }
    };
    return {
        creatureType: String(
            actor.system?.details?.creatureType
            ?? flag("creatureType")
            ?? actor.type
            ?? ""
        ).toLowerCase(),
        raceKey: String(flag("raceId") || flag("petCreatureId") || ""),
        raceName: String(
            actor.system?.fixed_info?.race
            ?? (actor.type === "pet" ? (actor.name ?? "") : "")
            ?? ""
        ),
        family: String(actor.system?.pet?.family ?? "").toLowerCase(),
        // Life Status build (2026-12-04): the flag-stamped
        // undead form, when the actor carries one. It wins
        // over the race key/name parse in diseaseImmunityFor.
        undeadForm: String(flag("undeadForm") || "").toLowerCase()
    };
}

/**
 * The immunity verdict for one victim identity.
 * Returns { immune, reason, form } — reason names the rule
 * that fired: "construct" | "clockwork" | "form-ghost" |
 * "form-spectre" | "form-skeleton" | "form-banshee" |
 * "form-revenant" | "form-spirit" | "form-shade";
 * form is the parsed undead form when one was involved.
 *
 * Rules, in order:
 *   1. Constructs: creatureType "construct" (the bestiary
 *      files every clockwork under construct too), or a
 *      summoned pet whose family is "construct".
 *   2. Clockworks: "clockwork" anywhere in the race key or
 *      race name, whatever the creatureType — a clockwork
 *      is a construct by construction, even if a record
 *      ever types it otherwise.
 *   3. Undead forms: creatureType "undead" whose parsed
 *      form is ghost / spectre / skeleton / banshee /
 *      revenant / spirit / shade (the last three are the
 *      ghost synonyms, added by David's 2026-12-02 21:34
 *      ruling, Stage 4D).
 * Everything else — the living, zombies, ghouls, vampires,
 * decaying and the unlisted undead forms — can be infected.
 */
export function diseaseImmunityFor(identity = {}) {
    const type = String(identity?.creatureType ?? "").toLowerCase();
    const family = String(identity?.family ?? "").toLowerCase();
    const raceKey = String(identity?.raceKey ?? "");
    const raceName = String(identity?.raceName ?? "");
    const no = { immune: false, reason: null, form: null };

    if (type === "construct" || family === "construct") {
        return { immune: true, reason: "construct", form: null };
    }
    if (/clockwork/i.test(raceKey) || /clockwork/i.test(raceName)) {
        return { immune: true, reason: "clockwork", form: null };
    }
    if (type === "undead") {
        // The flag's form wins; the key/name parse is the
        // legacy path. Desiccated resolves to Mummy inside
        // resolveDiseaseForm (the same form under disease
        // law) — mummies are not gated, so desiccated victims
        // are not gated either.
        const form = resolveDiseaseForm({ form: identity?.undeadForm, raceKey, raceName });
        if (form && IMMUNE_UNDEAD_FORMS.includes(form)) {
            return { immune: true, reason: `form-${form}`, form };
        }
        return { ...no, form };
    }
    return no;
}

/**
 * Plan the clearing of an immune actor's disease states
 * ("cannot SUFFER disease" — David's ruling, 2026-12-02):
 * an immune actor's state list is emptied wholesale. The
 * executor (progression-hook.js) writes the empty list and
 * runs the Stage 4A effect sync, which removes the
 * synthetic disease entries and releases the action-penalty
 * pool contribution. Non-immune actors and empty lists are
 * returned untouched.
 * Returns { states, cleared, changed } — cleared holds the
 * removed states' display names for the chat card.
 */
export function planImmuneStateClearing(identity, states) {
    const list = Array.isArray(states) ? states : [];
    const verdict = diseaseImmunityFor(identity);
    if (!verdict.immune || !list.length) {
        return { states: [...list], cleared: [], changed: false };
    }
    return {
        states: [],
        cleared: list.map(s => s?.name ?? s?.diseaseKey ?? "Disease"),
        changed: true
    };
}
