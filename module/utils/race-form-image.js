/**
 * Undead-form race portraits for EQRMSS (Life Status build,
 * 2026-12-04).
 *
 * Under the flag model an undead NPC is a living base race plus
 * a Life Status flag; its portrait is the form portrait the
 * retired per-form bestiary record used to carry. This map is
 * that harvest: it was extracted from the 37 retiring records'
 * own `img` fields before their deletion (Life Status Design
 * §5, step 0), because the file naming is only MOSTLY regular
 * — decaying forms are prefix-named (decaying_bat.webp), the
 * horse's skeleton is skeletal-warhorse.webp, the wolf's ghost
 * is spirit-wolf.webp, the scaled wolf's decaying portrait is
 * hyphenated (decaying-scaled-wolf.webp), and the Pusling's
 * zombie portrait still lives at decaying_pusling.webp.
 *
 * Two harvested records have no entry here, by ruling:
 *   - elven-ghost: no living base race exists (the Elven Ghost
 *     was a generic stand-in; base + Ghost flag covers it, and
 *     the elven bases fall back until their own ghost art is
 *     generated).
 *   - froglok-ghoul: Ghoul is not a Form-menu entry (David's
 *     ruling, 2026-12-04), so froglok_ghoul.webp has no slot.
 *
 * Keyed by the base race key (the race record's key/id with
 * any "eqrmss-"/"npc-" prefix stripped — the same derivation
 * race-sex-image.js uses), then by form id. New form portraits
 * from the generation programme register here as they land.
 */

export const UNDEAD_FORM_IDS = [
  "zombie", "decaying", "ghost", "skeleton", "mummy", "desiccated", "vampire"
];

/** Display labels for the form ids (descriptor composition:
 *  "Zombie Human" reads like "Male Dwarf"). */
export const UNDEAD_FORM_LABELS = {
  zombie: "Zombie",
  decaying: "Decaying",
  ghost: "Ghost",
  skeleton: "Skeleton",
  mummy: "Mummy",
  desiccated: "Desiccated",
  vampire: "Vampire"
};

/** (base race key) -> { (form id) -> portrait path }. */
export const RACE_FORM_IMAGE_MAP = {
  "alaran": {
    "ghost": "systems/eqrmss/assets/races/alaran_ghost.webp",
    "zombie": "systems/eqrmss/assets/races/alaran_zombie.webp"
  },
  "bat": {
    "decaying": "systems/eqrmss/assets/races/decaying_bat.webp"
  },
  "chokidai": {
    "decaying": "systems/eqrmss/assets/races/decaying_chokidai.webp"
  },
  "dragon": {
    "skeleton": "systems/eqrmss/assets/races/dragon_skeleton.webp"
  },
  "drake": {
    "skeleton": "systems/eqrmss/assets/races/drake_skeleton.webp"
  },
  "drolvarg": {
    "ghost": "systems/eqrmss/assets/races/drolvarg_ghost.webp"
  },
  "elddar": {
    "mummy": "systems/eqrmss/assets/races/elddar_mummy.webp"
  },
  "froglok": {
    "ghost": "systems/eqrmss/assets/races/froglok_ghost.webp",
    "skeleton": "systems/eqrmss/assets/races/froglok_skeleton.webp"
  },
  "giant": {
    "ghost": "systems/eqrmss/assets/races/giant_ghost.webp",
    "zombie": "systems/eqrmss/assets/races/giant_zombie.webp"
  },
  "gorilla": {
    "decaying": "systems/eqrmss/assets/races/decaying_gorilla.webp"
  },
  "horse": {
    "skeleton": "systems/eqrmss/assets/races/skeletal-warhorse.webp"
  },
  "human": {
    "ghost": "systems/eqrmss/assets/races/human_ghost.webp",
    "zombie": "systems/eqrmss/assets/races/human_zombie.webp"
  },
  "iksar": {
    "ghost": "systems/eqrmss/assets/races/iksar_ghost.webp",
    "skeleton": "systems/eqrmss/assets/races/iksar_skeleton.webp"
  },
  "nightmare": {
    "ghost": "systems/eqrmss/assets/races/nightmare_ghost.webp"
  },
  "nihil": {
    "ghost": "systems/eqrmss/assets/races/nihil_ghost.webp"
  },
  "ogre": {
    "zombie": "systems/eqrmss/assets/races/ogre_zombie.webp"
  },
  "pusling": {
    "zombie": "systems/eqrmss/assets/races/decaying_pusling.webp"
  },
  "rat": {
    "decaying": "systems/eqrmss/assets/races/decaying_rat.webp"
  },
  "sarnak": {
    "ghost": "systems/eqrmss/assets/races/sarnak_ghost.webp",
    "skeleton": "systems/eqrmss/assets/races/sarnak_skeleton.webp"
  },
  "scaled-wolf": {
    "decaying": "systems/eqrmss/assets/races/decaying-scaled-wolf.webp"
  },
  "selyrah": {
    "ghost": "systems/eqrmss/assets/races/selyrah_ghost.webp"
  },
  "shissar": {
    "ghost": "systems/eqrmss/assets/races/shissar_ghost.webp"
  },
  "treant": {
    "decaying": "systems/eqrmss/assets/races/decaying_treant.webp"
  },
  "troll": {
    "zombie": "systems/eqrmss/assets/races/troll_zombie.webp"
  },
  "trusik": {
    "zombie": "systems/eqrmss/assets/races/trusik_zombie.webp"
  },
  "vah-shir": {
    "skeleton": "systems/eqrmss/assets/races/vah_shir_skeleton.webp"
  },
  "werewolf": {
    "ghost": "systems/eqrmss/assets/races/werewolf_ghost.webp"
  },
  "wolf": {
    "ghost": "systems/eqrmss/assets/races/spirit-wolf.webp"
  },
  "wyvern": {
    "skeleton": "systems/eqrmss/assets/races/wyvern_skeleton.webp"
  }
};

/** Normalise any stored or selected form value to its
 *  canonical lowercase form id, or null when unrecognised. */
export function normalizeUndeadForm(value) {
  if (value == null) return null;
  const key = String(value).trim().toLowerCase();
  return UNDEAD_FORM_IDS.includes(key) ? key : null;
}

/** The base race key the form map is keyed by: the record's
 *  key/id with any leading "eqrmss-"/"npc-" prefix stripped
 *  (npc-human -> human, matching the npc-* reuse rule the sex
 *  resolver applies). Null when the record carries no key. */
export function formMapKey(race) {
  const raw = race?.key ?? race?.id ?? race?._id;
  if (raw == null) return null;
  let key = String(raw).trim().toLowerCase().replace(/^eqrmss-/, "");
  if (key.startsWith("npc-")) key = key.slice(4);
  return key || null;
}

/**
 * The form portrait for a base race + undead form, or null
 * when the pair has no harvested/generated portrait (callers
 * fall back to the base race's own portrait, per David's
 * ruling on Open Question 1).
 */
export function raceFormImagePath(race, form) {
  const normalized = normalizeUndeadForm(form);
  if (!race || !normalized) return null;
  const key = formMapKey(race);
  if (!key) return null;
  return RACE_FORM_IMAGE_MAP[key]?.[normalized] ?? null;
}
