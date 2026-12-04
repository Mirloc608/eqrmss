// ============================================================
// EQRMSS — Disease Transmission (Stage 2, 2026-12-02)
//
// Pure logic for transmission on attack. No Foundry globals:
// the combat wiring (module/combat/combat-rolls.js) gathers
// the attack facts, module/diseases/transmission-hook.js runs
// the canonical Disease RR and records the victim state, and
// everything decidable lives here so the whole matrix is
// harness-testable.
//
// Transmission law (David's rulings, 2026-12-02; subsystem
// §2.4 + spec rulings 1–6 as amended):
//   - Transmitters: living carriers transmit their picked
//     disease; zombies transmit Zombie Rot (always carried);
//     ghouls and vampires transmit the same as a living
//     creature. Decaying creatures NEVER transmit; all other
//     undead forms can carry but do not transmit by attack.
//     Constructs can never be diseased.
//   - Trigger: a hit with NATURAL MELEE WEAPONRY ONLY on a
//     TARGETED token. Untargeted hits never roll (17:38).
//   - Armor bypass (17:37): the disease RR fires only when
//     the attack bypasses the target's armor — a CRITICAL
//     HIT, or a hit on an UNARMORED SLOT/AREA. No crit onto
//     an armored area = no RR, however many hits land.
//   - Per-disease vectors NARROW the general rule (they can
//     only restrict it further, never widen it): Zombie Rot
//     needs a skin-breaking Crush/Bite/Claw critical, so an
//     unarmored-slot non-crit hit does NOT transmit it.
//   - Outcome: the victim's Disease RR (canonical Table 15.5
//     path) fails → failure margin sets the starting severity
//     tier (01–25 Mild, 26–50 Moderate, 51–100 Serious,
//     101+ Extreme), capped at the disease's Maximum
//     Severity, and assigns Disease Counters (§2.2 bands).
// ============================================================

import {
    getDisease, effectiveLevel, severityCountersFor,
    resolveDiseaseForm, SEVERITY_ORDER, ZOMBIE_ROT_KEY
} from "./diseases.js";
import { diseaseImmunityFor } from "./immunity.js";

// ------------------------------------------------------------
// Natural attack kinds
// ------------------------------------------------------------

// Natural-weapon template id (module/data/weapons/templates/
// natural.json) → attack kind. "slam" composes onto the
// Ram/Butt/Bash table — the Crush family for natural attacks
// (builder's call, 2026-12-02: a zombie's Slam is its crush
// attack for Zombie Rot's Crush/Bite/Claw vector).
const KIND_BY_TEMPLATE = {
    bite: "bite",
    claw: "claw",
    slam: "crush",
    gore: "gore",
    sting: "sting",
    grapple: "grapple"
};

/**
 * The natural attack kind of a weapon: "bite" | "claw" |
 * "crush" | "gore" | "sting" | "grapple" | "beak" | "other",
 * or null when the weapon is not a natural weapon at all.
 * Resolution order: weapon template id, then attack-table
 * name, then item name (legacy items without a template).
 */
export function naturalAttackKind({ weaponType = "", weaponTemplate = "", attackTable = "", weaponName = "" } = {}) {
    if (String(weaponType ?? "").toLowerCase() !== "natural") return null;
    const tpl = String(weaponTemplate ?? "").trim().toLowerCase();
    if (KIND_BY_TEMPLATE[tpl]) return KIND_BY_TEMPLATE[tpl];
    const text = `${attackTable} ${weaponName}`.toLowerCase();
    if (/talon|claw/.test(text)) return "claw";
    if (/bite/.test(text)) return "bite";
    if (/crush|ram|bash|slam|fist|butt|kick|trample|stomp|hoof/.test(text)) return "crush";
    if (/gore|horn|tusk/.test(text)) return "gore";
    if (/sting/.test(text)) return "sting";
    if (/grapple|grasp|envelop|swallow/.test(text)) return "grapple";
    if (/beak|pincher|peck/.test(text)) return "beak";
    return "other";
}

/** Natural MELEE weaponry only (missile natural attacks —
 *  none exist in the templates today — never transmit). */
export function isNaturalMeleeWeapon(facts = {}) {
    return naturalAttackKind(facts) != null && facts.missile !== true;
}

// ------------------------------------------------------------
// Armor bypass (ruling 2026-12-02 17:37)
// ------------------------------------------------------------

// §4.15 hit-location key → armor slots (module/data/armor/
// locations.json ids) that cover it; any one worn piece in a
// listed slot covers the location. An empty list means the
// system has NO armor slot for that area (creature tail) —
// the area is unarmored by construction. Groin reads waist/
// legs and abdomen chest/waist (builder's mapping onto the
// slot list, 2026-12-02).
export const HIT_LOCATION_ARMOR_SLOTS = {
    head: ["head"],
    neck: ["neck"],
    torso: ["chest"],
    abdomen: ["chest", "waist"],
    groin: ["waist", "legs"],
    upperArmR: ["arms"], upperArmL: ["arms"],
    elbowR: ["arms"], elbowL: ["arms"],
    lowerArmR: ["arms", "wrist"], lowerArmL: ["arms", "wrist"],
    handR: ["hands"], handL: ["hands"],
    upperLegR: ["legs"], upperLegL: ["legs"],
    kneeR: ["legs"], kneeL: ["legs"],
    lowerLegR: ["legs"], lowerLegL: ["legs"],
    footR: ["feet"], footL: ["feet"],
    tail: [],
    appendageFR: ["arms"], appendageFL: ["arms"],
    appendageRR: ["arms"], appendageRL: ["arms"],
    upperLegFR: ["legs"], upperLegFL: ["legs"],
    upperLegRR: ["legs"], upperLegRL: ["legs"],
    lowerLegFR: ["legs"], lowerLegFL: ["legs"],
    lowerLegRR: ["legs"], lowerLegRL: ["legs"],
    kneeFR: ["legs"], kneeFL: ["legs"],
    kneeRR: ["legs"], kneeRL: ["legs"],
    beakSnout: ["head"]
};

/**
 * Is this hit location covered by worn armor?
 * Returns true (covered), false (known unarmored), or null
 * (location unknown to the map — no honest answer).
 * coveredSlots: armorLocation/slot ids of the target's WORN
 * armor pieces.
 */
export function hitLocationCovered(locationKey, coveredSlots) {
    if (locationKey == null) return null;
    const slots = HIT_LOCATION_ARMOR_SLOTS[String(locationKey)];
    if (!slots) return null;
    if (!slots.length) return false;
    const worn = new Set((coveredSlots ?? []).map(s => String(s).toLowerCase()));
    return slots.some(s => worn.has(s));
}

/**
 * Armor bypass for one resolved attack.
 * Facts: { hasCrit, hitLocationKey, coveredSlots,
 *          targetArmorType } (targetArmorType = the AT number
 * the attack resolved against; 1 = no armor).
 * Returns { bypass, via: "crit" | "unarmored-slot" | null }.
 *
 * The crit path is complete. The unarmored-slot path is
 * honest about its inputs: hit locations exist only when
 * the attack resolved with one (§4.15 random-location mode
 * or a called shot). Without a location, slot coverage is
 * knowable only when the target wears NO armor at all and
 * resolved at AT 1 — then every area is unarmored. A target
 * wearing any armor, hit at an unknown location, is treated
 * as armored (no bypass): the conservative reading of the
 * ruling, never a fabricated slot.
 */
export function armorBypassFor(facts = {}) {
    if (facts.hasCrit) return { bypass: true, via: "crit" };
    const covered = hitLocationCovered(facts.hitLocationKey, facts.coveredSlots);
    if (covered === false) return { bypass: true, via: "unarmored-slot" };
    if (covered === null
        && facts.hitLocationKey == null
        && (facts.coveredSlots?.length ?? 0) === 0
        && facts.targetArmorType != null && Number(facts.targetArmorType) <= 1) {
        return { bypass: true, via: "unarmored-slot" };
    }
    return { bypass: false, via: null };
}

// ------------------------------------------------------------
// Carrier → transmitter resolution (§2.4)
// ------------------------------------------------------------

/**
 * Resolve whether an attacker transmits a disease by attack,
 * and which one. Input facts come off the attacker actor:
 * { creatureType, raceKey, raceName, storedDiseased, form }
 * where storedDiseased is the Stage 1 designation
 * (system.details.diseased = { diseaseKey, source }, absent
 * = healthy) and form is the Life Status flag's undeadForm
 * when the attacker carries one (2026-12-04 — it wins over
 * the legacy race key/name parse). The catalog may be null —
 * the zombie-form default still resolves (its record is then
 * null and the caller fails soft); a stored pick cannot be
 * validated without the catalog and does not transmit.
 *
 * Returns { transmits, diseaseKey, source, form, record,
 *           reason } — reason names the gate that stopped it:
 * "construct" | "not-carrier" | "unknown-disease" |
 * "not-carriable" | "catalog-unavailable" | "carry-only".
 */
export function transmitterFor(input = {}, catalog = null) {
    const { creatureType = "", raceKey = "", raceName = "", storedDiseased = null, form: inputForm = null } = input ?? {};
    const type = String(creatureType ?? "").toLowerCase();
    const form = type === "undead" ? resolveDiseaseForm({ form: inputForm, raceKey, raceName }) : null;
    const base = { transmits: false, diseaseKey: null, source: null, form, record: null, reason: null };

    // Constructs can never be diseased (ruling 5).
    if (type === "construct") return { ...base, reason: "construct" };

    let diseaseKey = null;
    let source = null;
    if (form === "zombie") {
        // Zombies carry Zombie Rot — and only Zombie Rot —
        // inherently; a stored pick is overridden (§2.4).
        diseaseKey = ZOMBIE_ROT_KEY;
        source = "zombie-form";
    } else if (storedDiseased?.diseaseKey) {
        diseaseKey = String(storedDiseased.diseaseKey).trim().toLowerCase();
        source = storedDiseased.source ?? "gm-pick";
    }
    if (!diseaseKey) return { ...base, reason: "not-carrier" };

    let record = null;
    if (catalog) {
        record = getDisease(catalog, diseaseKey);
        if (!record) return { ...base, diseaseKey, source, reason: "unknown-disease" };
        if (record.kind !== "disease") return { ...base, diseaseKey, source, record, reason: "not-carriable" };
    } else if (form !== "zombie") {
        return { ...base, diseaseKey, source, reason: "catalog-unavailable" };
    }

    // Transmitter gating (§2.4): decaying never transmits;
    // undead forms other than zombie/ghoul/vampire carry
    // only. Living carriers (any non-undead, non-construct
    // type) transmit their disease.
    if (form === "decaying") return { ...base, diseaseKey, source, record, reason: "carry-only" };
    if (type === "undead" && form !== "zombie" && form !== "ghoul" && form !== "vampire") {
        return { ...base, diseaseKey, source, record, reason: "carry-only" };
    }
    return { transmits: true, diseaseKey, source, form, record, reason: null };
}

// ------------------------------------------------------------
// Per-disease vector (narrows the general rule)
// ------------------------------------------------------------

/**
 * Does the disease's own vector permit transmission by THIS
 * attack? Called only after the general gates pass (natural
 * melee, targeted, armor bypass) — a vector can narrow the
 * general rule, never widen it.
 * Facts: { attackKind, hasCrit, critTypes, causesBleeding,
 *          concussionHits } (critTypes = crit-table type
 * letters, S/P/K/…; concussionHits = hits actually dealt).
 * Returns { ok, reason }.
 */
export function vectorAllows(record, facts = {}) {
    const kind = String(record?.vectorKind ?? "general").toLowerCase();
    const attackKind = facts.attackKind ?? null;
    switch (kind) {
        case "general":
            return { ok: true, reason: null };
        case "critical-wound":
            // Zombie Rot: a Crush, Bite, or Claw critical that
            // breaks the skin (causes bleeding or hits). An
            // unarmored-slot non-crit hit does NOT transmit.
            if (!facts.hasCrit) return { ok: false, reason: "vector-requires-critical" };
            if (!["crush", "bite", "claw"].includes(attackKind)) return { ok: false, reason: "vector-weapon" };
            if (!facts.causesBleeding && !(Number(facts.concussionHits) > 0)) return { ok: false, reason: "vector-no-wound" };
            return { ok: true, reason: null };
        case "claw-bite-critical":
            // Ghoul Root: any Claw or Bite critical.
            if (!facts.hasCrit) return { ok: false, reason: "vector-requires-critical" };
            if (!["claw", "bite"].includes(attackKind)) return { ok: false, reason: "vector-weapon" };
            return { ok: true, reason: null };
        case "bite":
            // Karana Rabies: bite attacks delivering at least
            // 1 concussion hit (the general bypass gate has
            // already passed).
            if (attackKind !== "bite") return { ok: false, reason: "vector-weapon" };
            if (!(Number(facts.concussionHits) >= 1)) return { ok: false, reason: "vector-no-wound" };
            return { ok: true, reason: null };
        case "critical-bleeding":
            // Qeynos Sewer Rot: any Puncture, Bite, or Slash
            // critical that causes bleeding. ("In filth-ridden
            // areas" is a GM-adjudicated circumstance, not
            // attack data — not gated here.)
            if (!facts.hasCrit) return { ok: false, reason: "vector-requires-critical" };
            if (!facts.causesBleeding) return { ok: false, reason: "vector-no-wound" };
            if (!(facts.critTypes ?? []).some(t => ["S", "P"].includes(String(t).toUpperCase()))
                && attackKind !== "bite") {
                return { ok: false, reason: "vector-weapon" };
            }
            return { ok: true, reason: null };
        default:
            // environmental / spell / breath / multiple /
            // anything unrecognised: not transmitted by a
            // natural melee attack event.
            return { ok: false, reason: "vector-not-attack" };
    }
}

// ------------------------------------------------------------
// The full transmission decision
// ------------------------------------------------------------

/**
 * Decide whether one resolved attack transmits a disease.
 * ctx: {
 *   attacker: { creatureType, raceKey, raceName, storedDiseased },
 *   victim:   { creatureType, raceKey, raceName, family }
 *             (Stage 4C: the immunity gate's identity —
 *             immunity.js victimIdentityOf assembles it),
 *   weapon:   { weaponType, weaponTemplate, attackTable, weaponName, missile },
 *   targeted, hasCrit, critTypes, causesBleeding, concussionHits,
 *   hitLocationKey, coveredSlots, targetArmorType
 * }
 * Returns { transmit, reason, diseaseKey, record, via,
 *           attackKind } — on transmit, record is the catalog
 * record and via names the bypass route.
 */
export function transmissionDecision(ctx = {}, catalog = null) {
    const no = (reason, extra = {}) => ({ transmit: false, reason, diseaseKey: null, record: null, via: null, attackKind: null, ...extra });

    // Victim immunity (David, 2026-12-02; §2.4 / spec
    // ruling 7): ghosts, spectres, constructs, clockworks,
    // skeletons and banshees cannot be infected — the gate
    // runs before everything else, so no Disease RR is
    // ever rolled for them (Stage 4C, immunity.js).
    const immunity = diseaseImmunityFor(ctx.victim ?? {});
    if (immunity.immune) return no("victim-immune", { form: immunity.form, immunity: immunity.reason });

    const transmitter = transmitterFor(ctx.attacker ?? {}, catalog);
    if (!transmitter.transmits) return no(transmitter.reason ?? "not-carrier", { form: transmitter.form });

    const attackKind = naturalAttackKind(ctx.weapon ?? {});
    if (attackKind == null) return no("not-natural-weapon", { diseaseKey: transmitter.diseaseKey });
    if (ctx.weapon?.missile === true) return no("missile", { diseaseKey: transmitter.diseaseKey });

    // Untargeted hits never roll (ruling 2026-12-02 17:38):
    // transmission resolves only on targeted, applied hits.
    if (!ctx.targeted) return no("untargeted", { diseaseKey: transmitter.diseaseKey });

    const bypass = armorBypassFor(ctx);
    if (!bypass.bypass) return no("no-bypass", { diseaseKey: transmitter.diseaseKey, attackKind });

    const vector = vectorAllows(transmitter.record, {
        attackKind,
        hasCrit: !!ctx.hasCrit,
        critTypes: ctx.critTypes ?? [],
        causesBleeding: !!ctx.causesBleeding,
        concussionHits: Number(ctx.concussionHits) || 0
    });
    if (!vector.ok) return no(vector.reason, { diseaseKey: transmitter.diseaseKey, attackKind });

    return {
        transmit: true,
        reason: null,
        diseaseKey: transmitter.diseaseKey,
        record: transmitter.record,
        via: bypass.via,
        attackKind
    };
}

// ------------------------------------------------------------
// RR outcome: failure margin → severity + counters (§2.2)
// ------------------------------------------------------------

// Failure-margin bands (§2.2): start margin → [end margin,
// tier]. Extreme is open-ended; its counters mapping uses a
// notional band end of 150 (the net-roll cap scale).
const MARGIN_BANDS = [
    { start: 1, end: 25, tier: "mild" },
    { start: 26, end: 50, tier: "moderate" },
    { start: 51, end: 100, tier: "serious" },
    { start: 101, end: 150, tier: "extreme" }
];

/** Severity tier for an RR failure margin; null when the
 *  margin is not a failure (<= 0 = the victim resisted). */
export function severityForMargin(margin) {
    const m = Math.floor(Number(margin) || 0);
    if (m <= 0) return null;
    return MARGIN_BANDS.find(b => m >= b.start && m <= b.end)?.tier
        ?? (m > 150 ? "extreme" : null);
}

/** Starting severity: the margin's tier capped at the
 *  disease's Maximum Severity. */
export function startingSeverity(record, margin) {
    const tier = severityForMargin(margin);
    if (!tier) return null;
    const cap = SEVERITY_ORDER.indexOf(String(record?.maxSeverity ?? "").toLowerCase());
    if (cap < 0) return tier;
    return SEVERITY_ORDER[Math.min(SEVERITY_ORDER.indexOf(tier), cap)];
}

/**
 * Disease Counters for a starting tier, deterministically
 * within the §2.2 band: the failure margin's position inside
 * its margin band maps linearly onto the counters band
 * (band minimum at the band's first margin, maximum at its
 * last). Builder's call (2026-12-02): §2.2 gives ranges, no
 * assignment rule; margin position is the one deterministic
 * signal the RR already produced — no extra die is rolled.
 */
export function countersForTier(catalog, tier, margin) {
    const band = severityCountersFor(catalog, tier);
    if (!band) return null;
    const mb = MARGIN_BANDS.find(b => b.tier === tier);
    if (!mb) return band.min;
    const pos = Math.min(1, Math.max(0, (Math.floor(Number(margin) || 0) - mb.start) / (mb.end - mb.start)));
    return band.min + Math.round(pos * (band.max - band.min));
}

// ------------------------------------------------------------
// Per-disease resistance modifiers (§2.1 / §5.4)
// ------------------------------------------------------------

/**
 * The catalog's per-disease resist bonus for this victim
 * (e.g. Innothule Swamp Fever: troll/ogre +30). Matches the
 * record's resistModifiers keys against the victim's race
 * key segments and race-name words. Returns the largest
 * matching modifier, or 0.
 */
export function perDiseaseResistBonus(record, victimRaceKey = "", victimRaceName = "") {
    const mods = record?.resistModifiers;
    if (!mods || typeof mods !== "object") return 0;
    const candidates = new Set();
    for (const seg of String(victimRaceKey ?? "").toLowerCase().split(/[^a-z]+/)) {
        if (seg) candidates.add(seg);
    }
    for (const word of String(victimRaceName ?? "").toLowerCase().split(/[^a-z]+/)) {
        if (word) candidates.add(word);
    }
    let best = 0;
    for (const [key, value] of Object.entries(mods)) {
        if (candidates.has(String(key).toLowerCase())) {
            best = Math.max(best, Number(value) || 0);
        }
    }
    return best;
}

// ------------------------------------------------------------
// Victim disease state (Stage 3 progresses it)
// ------------------------------------------------------------

/**
 * The victim-side disease state record, stored as one entry
 * of the victim actor's system.status.diseases list (the
 * system's status-condition pattern: stun pool, bleed,
 * prone, structural — diseases get their own list so Stage 3
 * progression/curing works on disease data, not on timed
 * spell-effect entries). Stage 2 records; Stage 3 owns
 * onset timers, interval RRs, and sheet display.
 */
export function buildDiseaseState(record, { severityTier, counters, attackerName = "", attackerId = "", exposedAt = null, diseaseLevel = undefined, displayName = undefined } = {}) {
    return {
        diseaseKey: record?.key ?? null,
        name: displayName ?? record?.name ?? record?.key ?? "Disease",
        diseaseLevel: diseaseLevel !== undefined ? diseaseLevel : effectiveLevel(record),
        severityTier: severityTier ?? null,
        counters: counters ?? null,
        source: { attackerName: attackerName ?? "", attackerId: attackerId ?? "" },
        exposedAt: exposedAt ?? null,
        onset: record?.onset ?? null,
        interval: record?.interval ?? null
    };
}

/**
 * Add a disease state to a victim's existing list. One entry
 * per disease: a victim already carrying the same disease
 * keeps the existing state (Stage 2 does not stack or
 * refresh infections — Stage 3 / GM adjudication owns that).
 * Returns { list, added }.
 */
export function addDiseaseState(existingList, state) {
    const list = Array.isArray(existingList) ? [...existingList] : [];
    if (!state?.diseaseKey) return { list, added: false };
    if (list.some(e => e?.diseaseKey === state.diseaseKey)) return { list, added: false };
    list.push(state);
    return { list, added: true };
}
