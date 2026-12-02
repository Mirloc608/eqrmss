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
  return `systems/eqrmss/assets/races/${stem}-${normalized}.png`;
}
