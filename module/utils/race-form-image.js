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
    "mummy": "systems/eqrmss/assets/races/alaran_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/alaran_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/alaran_zombie.webp"
  },
  "bat": {
    "decaying": "systems/eqrmss/assets/races/decaying_bat.webp",
    "desiccated": "systems/eqrmss/assets/races/bat_desiccated.webp",
    "ghost": "systems/eqrmss/assets/races/bat_ghost.webp",
    "skeleton": "systems/eqrmss/assets/races/bat_skeleton.webp"
  },
  "chokidai": {
    "decaying": "systems/eqrmss/assets/races/decaying_chokidai.webp",
    "desiccated": "systems/eqrmss/assets/races/chokidai_desiccated.webp",
    "ghost": "systems/eqrmss/assets/races/chokidai_ghost.webp",
    "skeleton": "systems/eqrmss/assets/races/chokidai_skeleton.webp"
  },
  "dragon": {
    "ghost": "systems/eqrmss/assets/races/dragon_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/dragon_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/dragon_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/dragon_zombie.webp"
  },
  "drake": {
    "ghost": "systems/eqrmss/assets/races/drake_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/drake_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/drake_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/drake_zombie.webp"
  },
  "drolvarg": {
    "ghost": "systems/eqrmss/assets/races/drolvarg_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/drolvarg_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/drolvarg_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/drolvarg_zombie.webp"
  },
  "elddar": {
    "ghost": "systems/eqrmss/assets/races/elddar_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/elddar_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/elddar_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/elddar_zombie.webp"
  },
  "froglok": {
    "ghost": "systems/eqrmss/assets/races/froglok_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/froglok_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/froglok_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/froglok_zombie.webp"
  },
  "giant": {
    "ghost": "systems/eqrmss/assets/races/giant_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/giant_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/giant_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/giant_zombie.webp"
  },
  "gorilla": {
    "decaying": "systems/eqrmss/assets/races/decaying_gorilla.webp",
    "ghost": "systems/eqrmss/assets/races/gorilla_ghost.webp",
    "skeleton": "systems/eqrmss/assets/races/gorilla_skeleton.webp"
  },
  "horse": {
    "desiccated": "systems/eqrmss/assets/races/horse_desiccated.webp",
    "ghost": "systems/eqrmss/assets/races/horse_ghost.webp",
    "skeleton": "systems/eqrmss/assets/races/skeletal-warhorse.webp"
  },
  "human": {
    "ghost": "systems/eqrmss/assets/races/human_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/human_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/human_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/human_zombie.webp"
  },
  "iksar": {
    "ghost": "systems/eqrmss/assets/races/iksar_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/iksar_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/iksar_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/iksar_zombie.webp"
  },
  "nightmare": {
    "decaying": "systems/eqrmss/assets/races/decaying_nightmare.webp",
    "desiccated": "systems/eqrmss/assets/races/nightmare_desiccated.webp",
    "ghost": "systems/eqrmss/assets/races/nightmare_ghost.webp",
    "skeleton": "systems/eqrmss/assets/races/nightmare_skeleton.webp"
  },
  "nihil": {
    "ghost": "systems/eqrmss/assets/races/nihil_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/nihil_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/nihil_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/nihil_zombie.webp"
  },
  "ogre": {
    "ghost": "systems/eqrmss/assets/races/ogre_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/ogre_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/ogre_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/ogre_zombie.webp"
  },
  "pusling": {
    "ghost": "systems/eqrmss/assets/races/pusling_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/pusling_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/pusling_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/decaying_pusling.webp"
  },
  "rat": {
    "decaying": "systems/eqrmss/assets/races/decaying_rat.webp",
    "desiccated": "systems/eqrmss/assets/races/rat_desiccated.webp",
    "ghost": "systems/eqrmss/assets/races/rat_ghost.webp",
    "skeleton": "systems/eqrmss/assets/races/rat_skeleton.webp"
  },
  "sarnak": {
    "ghost": "systems/eqrmss/assets/races/sarnak_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/sarnak_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/sarnak_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/sarnak_zombie.webp"
  },
  "scaled-wolf": {
    "decaying": "systems/eqrmss/assets/races/decaying-scaled-wolf.webp",
    "desiccated": "systems/eqrmss/assets/races/scaled-wolf_desiccated.webp",
    "ghost": "systems/eqrmss/assets/races/scaled-wolf_ghost.webp",
    "skeleton": "systems/eqrmss/assets/races/scaled-wolf_skeleton.webp"
  },
  "selyrah": {
    "decaying": "systems/eqrmss/assets/races/decaying_selyrah.webp",
    "desiccated": "systems/eqrmss/assets/races/selyrah_desiccated.webp",
    "ghost": "systems/eqrmss/assets/races/selyrah_ghost.webp",
    "skeleton": "systems/eqrmss/assets/races/selyrah_skeleton.webp"
  },
  "shissar": {
    "ghost": "systems/eqrmss/assets/races/shissar_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/shissar_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/shissar_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/shissar_zombie.webp"
  },
  "treant": {
    "decaying": "systems/eqrmss/assets/races/decaying_treant.webp",
    "desiccated": "systems/eqrmss/assets/races/treant_desiccated.webp",
    "ghost": "systems/eqrmss/assets/races/treant_ghost.webp",
    "skeleton": "systems/eqrmss/assets/races/treant_skeleton.webp"
  },
  "troll": {
    "ghost": "systems/eqrmss/assets/races/troll_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/troll_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/troll_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/troll_zombie.webp"
  },
  "trusik": {
    "ghost": "systems/eqrmss/assets/races/trusik_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/trusik_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/trusik_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/trusik_zombie.webp"
  },
  "vah-shir": {
    "ghost": "systems/eqrmss/assets/races/vah-shir_ghost.webp",
    "skeleton": "systems/eqrmss/assets/races/vah_shir_skeleton.webp"
  },
  "werewolf": {
    "ghost": "systems/eqrmss/assets/races/werewolf_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/werewolf_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/werewolf_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/werewolf_zombie.webp"
  },
  "wolf": {
    "decaying": "systems/eqrmss/assets/races/decaying_wolf.webp",
    "desiccated": "systems/eqrmss/assets/races/wolf_desiccated.webp",
    "ghost": "systems/eqrmss/assets/races/spirit-wolf.webp",
    "skeleton": "systems/eqrmss/assets/races/wolf_skeleton.webp"
  },
  "wyvern": {
    "ghost": "systems/eqrmss/assets/races/wyvern_ghost.webp",
    "mummy": "systems/eqrmss/assets/races/wyvern_mummy.webp",
    "skeleton": "systems/eqrmss/assets/races/wyvern_skeleton.webp",
    "zombie": "systems/eqrmss/assets/races/wyvern_zombie.webp"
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
