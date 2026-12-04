// ============================================================
// EQRMSS — Undead forms (Life Status build, 2026-12-04)
//
// The single home for the flag model's form data:
//   - the Form menus by race class (David's unlife law);
//   - the RMSS undead power Class (I–VI) by form — ONE table,
//     the only place the mapping lives;
//   - the undead package the NPC finalizer stamps at the
//     final step: one package for all undead, the Class and
//     the form's nature (corporeal / incorporeal, mindless /
//     intelligent) varying.
//
// David's framework (Life Status Design, Addendum 2, ruling
// 2): Class I minor corporeal (basic Skeletons, Zombies);
// Class II–III stronger corporeal and minor incorporeal
// (Ghouls, Wights, Ghosts, Minor/Lesser Specters); Class IV–V
// powerful spirits and major undead (Wraiths, Major Specters,
// standard Vampires); Class VI apex (Liches, Greater
// Vampires). Where the ladder names a range, the table takes
// its lower bound; every choice is listed in the build
// report for David to correct.
//
// Package mechanics, from the same ruling: pain and stun
// immunity; no bleeding; immune to criticals that target
// living biology (asphyxiation, nerve, organ failure);
// mid/high-tier undead (Class II+) require silver, magic,
// mithril, or holy weapons to harm, and Class I takes normal
// weapon damage; incorporeal undead are immune to
// non-magical physical attacks; mindless undead are immune
// to mental attacks, illusions, and emotion/presence spells
// (intelligent undead are susceptible unless warded).
// Destruction: at zero concussion hits the form drops and
// regenerates 1 hit/minute; at the death threshold (total
// hits + Constitution equivalent) it fragments and
// regenerates 1 hit/10 minutes; the remains must be burned,
// dissolved in acid, or consecrated for permanent
// destruction; damage from Holy or Undead-Slaying weapons
// cannot be regenerated and destroys outright.
//
// Traits that exist in the special-attacks catalog are
// granted by their real catalog ids (the finalizer grants
// them through the same feature-item path as step-3 picks,
// so hasSpecialTrait consumers read them unchanged).
// Mechanics with no engine behind them yet — regeneration
// rates, fragmentation, the harm requirement — are stamped
// as DATA on the actor (flags.eqrmss.undead) for future
// consumers; nothing here pretends an engine exists.
// ============================================================

import { normalizeUndeadForm, UNDEAD_FORM_LABELS } from "./race-form-image.js";

/** Form menus by race class (David's unlife law; Addendum 3
 *  adds Vampire as a form for sentients only). */
export const SENTIENT_FORM_MENU = ["ghost", "skeleton", "zombie", "mummy", "vampire"];
export const NON_SENTIENT_FORM_MENU = ["ghost", "skeleton", "decaying", "desiccated"];

/** RMSS undead power Class by form — the single table. */
export const UNDEAD_CLASS_BY_FORM = {
  skeleton: 1,   // Class I: basic Skeletons (David's ladder)
  zombie: 1,     // Class I: basic Zombies (David's ladder)
  decaying: 1,   // Class I: the non-sentient zombie-slot corpse, minor corporeal
  ghost: 2,      // Class II–III: minor incorporeal — lower bound
  mummy: 2,      // Class II–III: stronger corporeal — lower bound
  desiccated: 2, // Desiccated IS the Mummy (Addendum 2, ruling 3)
  vampire: 4     // Class IV–V: standard Vampires — lower bound
};

const ROMAN = ["I", "II", "III", "IV", "V", "VI"];
export function undeadClassRoman(undeadClass) {
  return ROMAN[Math.max(1, Math.min(6, Number(undeadClass) || 1)) - 1];
}

/** Mindless forms (David's framework names skeletons and
 *  zombies; the decaying is the non-sentient corpse slot and
 *  is mindless by construction). Intelligent forms — ghost,
 *  mummy, desiccated, vampire — take no mental immunities. */
export const MINDLESS_FORMS = ["skeleton", "zombie", "decaying"];

/** Catalog trait ids the package wires, by component. The
 *  mental set is the catalog's emotion/presence family —
 *  fear, charm, mesmerize (the same control-immunity family
 *  the byType.undead band menus draw from). */
const TRAIT_STUN = "stun-immunity";
const TRAITS_MINDLESS = ["fear-immunity", "charm-immunity", "mez-immunity"];
const TRAIT_INCORPOREAL = "melee-immunity-except-magical";

/**
 * The race class a creature type belongs to for Life Status
 * purposes:
 *   "sentient"     -> sentient Form menu
 *   "non-sentient" -> non-sentient Form menu
 *   "non-living"   -> no Undead option (constructs, elementals)
 *   "undead"       -> already undead (the standalone archetypes;
 *                     the wizard picker no longer offers them)
 * Dragons are sentient (Addendum 2, ruling 6).
 */
export function raceClassForCreatureType(creatureType) {
  switch (String(creatureType ?? "").toLowerCase()) {
    case "sentient":
    case "dragon":
      return "sentient";
    case "animal":
    case "insect":
    case "plant":
      return "non-sentient";
    case "construct":
    case "elemental":
      return "non-living";
    case "undead":
      return "undead";
    default:
      return "non-sentient";
  }
}

/** The Form menu for a race's creature type: an array of
 *  { id, label } in menu order, or null when the race cannot
 *  be undead at all (non-living / already undead). */
export function formMenuForCreatureType(creatureType) {
  const cls = raceClassForCreatureType(creatureType);
  const ids = cls === "sentient" ? SENTIENT_FORM_MENU
    : cls === "non-sentient" ? NON_SENTIENT_FORM_MENU
    : null;
  if (!ids) return null;
  return ids.map(id => ({ id, label: UNDEAD_FORM_LABELS[id] }));
}

/**
 * The undead package for one form. Returns null for an
 * unrecognised form. `traitIds` are special-attacks.json
 * catalog ids to grant as feature items; everything else is
 * stamped data (see the header: no engine is faked).
 */
export function undeadPackageFor(form) {
  const normalized = normalizeUndeadForm(form);
  if (!normalized) return null;
  const undeadClass = UNDEAD_CLASS_BY_FORM[normalized];
  const incorporeal = normalized === "ghost";
  const mindless = MINDLESS_FORMS.includes(normalized);

  const traitIds = [TRAIT_STUN];
  if (mindless) traitIds.push(...TRAITS_MINDLESS);
  if (incorporeal) traitIds.push(TRAIT_INCORPOREAL);

  const label = UNDEAD_FORM_LABELS[normalized];
  const roman = undeadClassRoman(undeadClass);
  const lines = [
    `${label} — Undead Class ${roman}.`,
    "Does not feel pain and ignores stun results. Does not bleed; immune to critical effects that target living biology (asphyxiation, nerve and organ damage)."
  ];
  if (mindless) {
    lines.push("Mindless: immune to mental attacks, illusions, and emotion/presence-based spells.");
  }
  if (incorporeal) {
    lines.push("Incorporeal: immune to non-magical physical attacks.");
  }
  if (undeadClass >= 2) {
    lines.push("Can be harmed only by silver, magic, mithril, or holy weapons.");
  }
  lines.push(
    "At zero concussion hits the form drops and regenerates 1 hit per minute; fragmented at its death threshold, it regenerates 1 hit per 10 minutes. " +
    "Permanent destruction requires the remains be burned, dissolved in acid, or consecrated. Damage from Holy or Undead-Slaying weapons cannot be regenerated."
  );

  return {
    form: normalized,
    label,
    undeadClass,
    undeadClassRoman: roman,
    incorporeal,
    mindless,
    traitIds,
    /** Stamped-data mechanics (no engine consumes these yet). */
    stamped: {
      form: normalized,
      undeadClass,
      incorporeal,
      mindless,
      noBleeding: true,
      livingBiologyCritImmunity: true,
      harmRequirement: undeadClass >= 2 ? "silver, magic, mithril, or holy weapons" : null,
      regeneration: {
        hitsPerMinute: 1,
        fragmentedHitsPer10Minutes: 1,
        holyDamageIrrecoverable: true,
        permanentDestruction: ["burning", "acid", "consecration"]
      }
    },
    description: lines.join(" ")
  };
}
