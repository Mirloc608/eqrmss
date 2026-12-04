// ============================================================
// EQRMSS — Diseases (Stage 1, 2026-12-02)
//
// Catalog access + carrier validation for the disease
// subsystem. The catalog data lives in
// module/data/diseases/diseases.json (source of record:
// Disease-Subsystem.md — §5 ruled profiles, §4 spell-line
// archetypes, §8 builder's-draft rows flagged status "draft").
//
// This module is deliberately free of Foundry globals at
// import time: every function takes the normalized catalog
// (see normalizeCatalog) as an argument, so the rules can be
// exercised outside the game (build harness) and fail-soft
// inside it. loadDiseaseCatalog is the only async piece.
//
// Carrier law (David's rulings, 2026-12-02):
//   - Any living creature and any undead form can be flagged
//     diseased; constructs can NEVER be diseased.
//   - The GM pick is filtered by level: disease level must be
//     <= creature level.
//   - All zombies carry Zombie Rot — and only Zombie Rot —
//     regardless of level; no flag or pick needed. The
//     exemption applies to the carrier, not the RR.
//   - Spell-line templates are caster-inflicted, never a
//     creature-carried pick.
// ============================================================

export const DISEASE_CATALOG_PATH = "systems/eqrmss/module/data/diseases/diseases.json";

export const ZOMBIE_ROT_KEY = "zombie-rot";

/** Severity tiers in progression order (RMSS framework). */
export const SEVERITY_ORDER = ["mild", "moderate", "serious", "extreme"];

/** Global severity → Disease Counters bands (subsystem §2.2):
 *  the initial RR failure margin sets the starting tier and
 *  the counter range magical curing works against. */
export const SEVERITY_COUNTERS = {
  mild: { min: 1, max: 3 },
  moderate: { min: 4, max: 8 },
  serious: { min: 9, max: 15 },
  extreme: { min: 16, max: 25, plus: true }
};

/** Undead forms recognised in race keys/names ('<Race> <Form>'
 *  naming law, 2026-12-02). Only zombie/decaying/ghoul/vampire
 *  carry disease-law weight today; the rest are reported so
 *  later stages can key off the same parse. */
const UNDEAD_FORMS = [
  "zombie", "ghoul", "vampire", "skeleton", "ghost", "mummy",
  "spectre", "wraith", "lich", "revenant", "banshee", "shade", "spirit",
  "desiccated"
];

/**
 * Normalize a raw diseases.json payload (or an array of
 * records) into { diseases: { key: record }, severityCounters }.
 * Returns an empty catalog for unusable input — callers treat
 * a missing catalog as "no diseases available", never a crash.
 */
export function normalizeCatalog(raw) {
  const empty = { diseases: {}, severityCounters: { ...SEVERITY_COUNTERS } };
  if (!raw || typeof raw !== "object") return empty;
  const diseases = {};
  const add = (rec) => {
    if (!rec || typeof rec !== "object") return;
    const key = String(rec.key ?? rec.id ?? "").trim().toLowerCase();
    if (!key) return;
    diseases[key] = { ...rec, key };
  };
  if (Array.isArray(raw)) raw.forEach(add);
  else if (raw.diseases && typeof raw.diseases === "object") {
    if (Array.isArray(raw.diseases)) raw.diseases.forEach(add);
    else for (const [k, rec] of Object.entries(raw.diseases)) {
      add({ key: k, ...(rec && typeof rec === "object" ? rec : {}) });
    }
  }
  const counters = (raw.severityCounters && typeof raw.severityCounters === "object")
    ? raw.severityCounters : SEVERITY_COUNTERS;
  return { diseases, severityCounters: counters };
}

/** Fetch + normalize the catalog. Fail-soft: null on any error
 *  (missing file, bad JSON, no fetch available). */
export async function loadDiseaseCatalog(fetchImpl) {
  const doFetch = fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== "function") return null;
  try {
    const resp = await doFetch(DISEASE_CATALOG_PATH);
    if (!resp?.ok) return null;
    return normalizeCatalog(await resp.json());
  } catch { return null; }
}

export function getDisease(catalog, key) {
  if (!catalog?.diseases || key == null) return null;
  return catalog.diseases[String(key).trim().toLowerCase()] ?? null;
}

/** All records, sorted by kind, then level (scalable last),
 *  then name. Drafts are included unless includeDrafts=false. */
export function listDiseases(catalog, { kind = null, includeDrafts = true } = {}) {
  if (!catalog?.diseases) return [];
  return Object.values(catalog.diseases)
    .filter(d => d && (includeDrafts || d.status !== "draft"))
    .filter(d => !kind || d.kind === kind)
    .sort((a, b) =>
      String(a.kind).localeCompare(String(b.kind)) ||
      (effectiveLevel(a) ?? Number.MAX_SAFE_INTEGER) - (effectiveLevel(b) ?? Number.MAX_SAFE_INTEGER) ||
      String(a.name).localeCompare(String(b.name)));
}

/** The numeric level a record rolls/filters at. Scalable
 *  spell lines have no fixed level (null); "15+"-style floors
 *  are stored as their numeric floor in `level`. */
export function effectiveLevel(record) {
  if (!record) return null;
  const n = Number(record.level);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Severity tiers a record can actually reach: every tier up
 *  to and including its Maximum Severity cap. */
export function reachableTiers(record) {
  const cap = SEVERITY_ORDER.indexOf(String(record?.maxSeverity ?? "").toLowerCase());
  if (cap < 0) return [];
  return SEVERITY_ORDER.slice(0, cap + 1);
}

/** Disease Counters band for a starting severity tier. */
export function severityCountersFor(catalog, tier) {
  const t = String(tier ?? "").toLowerCase();
  return catalog?.severityCounters?.[t] ?? SEVERITY_COUNTERS[t] ?? null;
}

/**
 * The GM carrier pick list for a creature of the given level:
 * creature-carried diseases (kind "disease") whose level is
 * <= the creature level. Spell-line templates are excluded —
 * they are caster-inflicted, not carried. Drafts are included
 * (and stay flagged status "draft" on the record) so the GM
 * sees the whole catalog the design docs carry.
 */
export function diseasesForCarrierPick(catalog, creatureLevel, { includeDrafts = true } = {}) {
  const lvl = Math.max(1, Math.floor(Number(creatureLevel) || 1));
  return listDiseases(catalog, { kind: "disease", includeDrafts })
    .filter(d => {
      const dl = effectiveLevel(d);
      return dl != null && dl <= lvl;
    });
}

/**
 * Parse the undead form out of a race key or name
 * ('<Race> <Form>' naming law): "alaran-zombie" → "zombie",
 * "decaying-rat" → "decaying", "froglok-ghoul" → "ghoul".
 * Returns null when no form is encoded.
 */
export function undeadFormOf(raceKey, raceName) {
  const key = String(raceKey ?? "").toLowerCase().replace(/^eqrmss-/, "");
  if (key.startsWith("decaying-") || key === "decaying") return "decaying";
  if (key.startsWith("spirit-")) return "spirit";
  for (const form of UNDEAD_FORMS) {
    if (key === form || key.endsWith(`-${form}`)) return form;
  }
  const words = String(raceName ?? "").toLowerCase().split(/[^a-z]+/).filter(Boolean);
  if (words[0] === "decaying") return "decaying";
  for (const form of UNDEAD_FORMS) {
    if (words[0] === form || words[words.length - 1] === form) return form;
  }
  return null;
}

/**
 * The disease-law form of an undead creature (Life Status
 * build, 2026-12-04): an explicitly supplied form — the
 * actor's eqrmss "undeadForm" flag, or the creation input —
 * wins; the race key/name parse (undeadFormOf) is the legacy
 * path for actors built from the retired form records.
 * Desiccated reads as Mummy: the two are the same form under
 * disease law (David's ruling, 2026-12-04).
 */
export function resolveDiseaseForm({ form = null, raceKey = "", raceName = "" } = {}) {
  const explicit = String(form ?? "").trim().toLowerCase();
  const resolved = explicit || undeadFormOf(raceKey, raceName);
  return resolved === "desiccated" ? "mummy" : resolved;
}

/**
 * Resolve a creature's carrier state from the creation inputs.
 *
 * Input: { creatureType, raceKey, raceName, level, pickedKey,
 *          form } — form is the Life Status flag's form when
 * the caller has one (2026-12-04); the key/name parse remains
 * as the legacy fallback.
 * plus the normalized catalog (may be null — the zombie-form
 * default and the construct exclusion do not need it; a GM
 * pick cannot be validated without it and is rejected).
 *
 * Returns { diseased, diseaseKey, source, form, rejected, reason }:
 *   source "zombie-form" — inherent Zombie Rot (no pick);
 *   source "gm-pick"     — validated GM selection;
 *   diseased false       — healthy, or a pick was rejected
 *                          (see rejected + reason).
 */
export function carrierDiseaseFor(input = {}, catalog = null) {
  const {
    creatureType = "", raceKey = "", raceName = "",
    level = 1, pickedKey = "", form: inputForm = null
  } = input ?? {};
  const type = String(creatureType ?? "").toLowerCase();
  const form = type === "undead" ? resolveDiseaseForm({ form: inputForm, raceKey, raceName }) : null;
  const pick = String(pickedKey ?? "").trim().toLowerCase();
  const base = { diseased: false, diseaseKey: null, source: null, form, rejected: null, reason: null };

  // Constructs can never be diseased (ruling 5).
  if (type === "construct") {
    return { ...base, rejected: pick || null, reason: "construct" };
  }

  // Zombies carry Zombie Rot — and only Zombie Rot — at any
  // level (rulings 4 + 6). A pick, if one was somehow made,
  // is overridden by the form default.
  if (form === "zombie") {
    return { diseased: true, diseaseKey: ZOMBIE_ROT_KEY, source: "zombie-form", form, rejected: null, reason: null };
  }

  if (!pick) return { ...base, reason: "no-pick" };

  if (!catalog) return { ...base, rejected: pick, reason: "catalog-unavailable" };

  const rec = getDisease(catalog, pick);
  if (!rec) return { ...base, rejected: pick, reason: "unknown-disease" };
  if (rec.kind !== "disease") return { ...base, rejected: pick, reason: "not-carriable" };

  const dl = effectiveLevel(rec);
  const lvl = Math.max(1, Math.floor(Number(level) || 1));
  if (dl != null && dl > lvl) return { ...base, rejected: pick, reason: "level-filter" };

  return { diseased: true, diseaseKey: pick, source: "gm-pick", form, rejected: null, reason: null };
}
