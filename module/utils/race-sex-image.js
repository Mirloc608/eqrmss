/**
 * Sex-specific race portraits for EQRMSS.
 *
 * Every playable race ships three full-body portraits under
 * assets/races/, one per sex:
 *
 *   systems/eqrmss/assets/races/<race_stem>-male.png
 *   systems/eqrmss/assets/races/<race_stem>-female.png
 *   systems/eqrmss/assets/races/<race_stem>-androgynous.png
 *
 * <race_stem> is the race key with hyphens replaced by underscores
 * (dark-elf -> dark_elf). The paired male/female image remains the
 * race record's own `img` and is the fallback whenever no sex is
 * recognised.
 *
 * The three sexes are Male / Female / Androgynous (David ruling,
 * 2026-12-01). The legacy stored value "other" is the pre-ruling
 * name for the third sex and normalises to "androgynous" so existing
 * characters keep working without a migration.
 */

export const RACE_SEXES = ["male", "female", "androgynous"];

/**
 * Stems (race key, hyphens as underscores) that actually ship
 * sex-specific portraits in assets/races/: the 16 playable races
 * plus the 80 sentient creature races. Any other race resolves to
 * null here and callers fall back to the race record's own img.
 * The npc-* bestiary variants of the playable races reuse the
 * playable portraits (see raceSexImagePath).
 */
export const RACE_SEX_IMAGE_STEMS = new Set([
  "akheva", "alaran", "amygdalan", "aneuk", "barbarian", "bazu",
  "bellikos", "bixie", "brownie", "bubonian_underling", "burynai", "centaur",
  "cliknar_soldier", "cliknar_worker", "coldain", "dark_elf", "demon_vulture", "djinn",
  "drachnid", "draglock", "dragorn", "drakkin", "drolvarg", "dwarf",
  "elddar", "erudite", "evil_eye", "fairy", "faun", "froglok",
  "galorian", "genari", "giant", "gigyn", "girplan", "gnoll",
  "gnome", "goblin", "grimling", "hadal", "hag", "half_elf",
  "halfling", "high_elf", "hraquis", "human", "huvul", "ikaav",
  "iksar", "ixt", "jokester", "kerran", "kobold", "kyv",
  "lightning_warrior", "lizard_man", "luggald", "luggalds", "mastruq", "mermaid",
  "minotaur", "mutna", "nekhon", "nightmare_gargoyle", "nightmare_goblin", "nihil",
  "nilborien", "noc", "nymph", "ogre", "ogre_npc_male", "orc",
  "othmir", "pixie", "pusling", "ra_tuk", "ratman", "recondite",
  "recuso", "sand_elf", "sarnak", "satyr", "scrykin", "shissar",
  "siren", "sphinx", "stormrider", "succubus", "swinetor", "taelosian",
  "taneth", "tegi", "telmira", "thought_horror", "tizmak", "tranquilion",
  "troll", "trusik", "ukun", "vah_shir", "valorian", "wereorc",
  "werewolf", "wood_elf", "wretch", "wrulon", "yeti",
]);

/**
 * Normalise any stored or selected sex value to its canonical
 * lowercase form: "male" | "female" | "androgynous", or null when
 * the value is empty or unrecognised. Case-insensitive; the legacy
 * value "other" maps to "androgynous".
 */
export function normalizeSex(value) {
  if (value == null) return null;
  const key = String(value).trim().toLowerCase();
  if (key === "other") return "androgynous";
  return RACE_SEXES.includes(key) ? key : null;
}

/**
 * Canonical sex-specific portrait path for a race record, or null
 * when the sex is unrecognised or the race carries no usable key/id.
 * The stem comes from race.key, falling back to race.id / race._id
 * with any leading "eqrmss-" prefix stripped.
 */
export function raceSexImagePath(race, sex) {
  const normalized = normalizeSex(sex);
  if (!race || !normalized) return null;
  const raw = race.key ?? race.id ?? race._id;
  if (raw == null) return null;
  const stem = String(raw)
    .trim()
    .toLowerCase()
    .replace(/^eqrmss-/, "")
    .replace(/-/g, "_");
  if (!stem) return null;
  let resolved = stem;
  if (resolved.startsWith("npc_")) {
    const base = resolved.slice(4);
    if (RACE_SEX_IMAGE_STEMS.has(base)) resolved = base;
  }
  if (!RACE_SEX_IMAGE_STEMS.has(resolved)) return null;
  return `systems/eqrmss/assets/races/${resolved}-${normalized}.png`;
}
