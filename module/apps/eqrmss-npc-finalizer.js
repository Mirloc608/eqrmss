// ============================================================
// EQRMSS — NPC Finalizer (2026-10-20 rework: DP simulation)
//
// Builds NPCs with the SAME rules as a PC (user rulings,
// 2026-10-20), replacing the old one-shot average model:
//   Step 1 — race: level-1 template (temps at the average,
//     potentials rolled, chart rows for chart animals).
//   Step 2 — role (Striker/Defender/Caster/Healer, bought at
//     role-mapped profession costs) or PC class (bought at the
//     class's own costs, class purchase profile), plus target
//     level: npc-build-engine.js simulates level-by-level stat
//     gains + DP purchases; Body Development rolls grow base
//     hits to the racial cap (§3.8).
//   Step 3 — special attacks: one pick per 10-level band,
//     recorded on the actor (mechanics land with the PEQ menu
//     data); casting builds get curated per-band spell packages
//     instead of the full class catalog (user ruling B).
//
// Grants stay fail-soft: kit (mapped/actual class), band spell
// packages (starter sets as fallback), sim skills, and the
// natural-weapon attack package for non-sentients.
// ============================================================

import { EQRMSSExpansionManager } from "../expansions/expansion-manager.js";
import { extractRacialModifiers } from "../utils/actor/rmss-stats.js";
import { raceSexImagePath } from "../utils/race-sex-image.js";
import { raceFormImagePath, normalizeUndeadForm, UNDEAD_FORM_LABELS } from "../utils/race-form-image.js";
import { undeadPackageFor } from "../utils/undead-forms.js";
import { rmssRankBonus } from "../data/skills/rmss-rank-bonus.js";
import { displayName } from "../development/dp-engine.js";
import { simulateBuild, profileFor, buildCasts, spellClassFor, ROLE_PROFILES } from "./npc-build-engine.js";
import { loadDiseaseCatalog, carrierDiseaseFor } from "../diseases/diseases.js";

// Weapon template weaponType -> weapon priority key (build engine).
const WEAPON_TYPE_TO_CATEGORY = {
  "one-handed-edged": "oneHandedEdged",
  "one-handed-crushing": "oneHandedCrushing",
  "two-handed": "twoHanded",
  "missile": "bows",
  "thrown": "thrown",
  "polearm": "poleArms"
};

const NPC_SKILL_ICON = "systems/eqrmss/assets/icons/game/skills.svg";

/** NPC level ceiling: the PC level cap for the active expansion + 10
 *  (user ruling 2026-10-20). Falls back to the xp-engine's 125 base,
 *  same fail-open pattern. Under LS (PC cap 130) NPCs reach 140. */
export function npcMaxLevel() {
  let cap = 125;
  try { cap = EQRMSSExpansionManager.getLevelCap() ?? cap; } catch (e) { /* fail-open */ }
  return cap + 10;
}

/** Resolve one record from a keyed object or an array.
 *  Prefers the collection key, then scans records by _id/id/key/name
 *  (case-insensitive) so internal ids ("eqrmss-human") still resolve. */
function resolveRecord(collection, id) {
  if (!collection || id == null || id === "") return null;
  const sid = String(id);
  if (Array.isArray(collection)) {
    return collection.find(d =>
      [d?._id, d?.id, d?.key, d?.name].filter(v => v != null).map(String).includes(sid)
    ) ?? null;
  }
  if (collection[sid]) return collection[sid];
  const low = sid.toLowerCase();
  for (const r of Object.values(collection)) {
    if (!r) continue;
    const candidates = [r._id, r.id, r.key, r.name].filter(v => v != null).map(String);
    if (candidates.includes(sid) || candidates.some(c => c.toLowerCase() === low)) return r;
  }
  return null;
}

/** Race key matching module/data/races/base-hits.json ("dark-elf", …). */
function raceHitsKey(race) {
  const raw = String(race?.id ?? race?._id ?? "").toLowerCase().replace(/^eqrmss-/, "");
  if (raw) return raw;
  return String(race?.name ?? "").toLowerCase().trim().replace(/\s+/g, "-");
}

async function fetchJson(path) {
  try {
    const resp = await fetch(path);
    if (resp.ok) return await resp.json();
  } catch { /* fail-soft */ }
  return null;
}

/**
 * Weapon nouns for kit weapons, keyed by weaponTemplate — the granted
 * starter weapon is "<race set> <noun>" (Dreadscale Short Sword).
 */
const KIT_WEAPON_NOUNS = {
  short_sword: "Short Sword",
  dagger: "Dagger",
  club: "Club",
  battle_axe: "Great Axe",
  mace: "Mace",
  quarterstaff: "Quarterstaff",
  spear: "Spear"
};

/**
 * Resolve a kit entry's granted name under the race's starter-set
 * overrides. Armor overrides are full piece names ("Dreadscale
 * Breastplate"); the weapon override (slot "Primary") is the race's
 * set name and combines with the weapon's noun, so every class of a
 * race wields its set's weapon (Dreadscale Spear for an Iksar shaman,
 * Dreadscale Short Sword for an Iksar shadowknight). Falls back to
 * the entry's own name. Mirrors the character creation finalizer.
 */
function kitEntryName(entry, overrides) {
  const override = entry.slot ? overrides[entry.slot] : null;
  if (!override) return entry.name;
  if (entry.type !== "weapon") return override;
  const noun = KIT_WEAPON_NOUNS[entry.weaponTemplate]
    ?? String(entry.name ?? "").replace(/^Worn \S+ /, "");
  return noun ? `${override} ${noun}` : override;
}

export class EQRMSSNPCFinalizer {

  constructor({ name = "", sex = "", lifeStatus = "living", form = "", raceId = "", classId = "", level = 1, creatureType = "sentient",
                buildMode = "", role = "", specialPicks = [], diseaseKey = "" } = {}) {
    this.name = String(name ?? "").trim();
    this.sex = String(sex ?? "");
    // Life Status (2026-12-04): "undead" + a form id turns the
    // living base race into an undead NPC — the actor is
    // stamped creatureType "undead", carries the lifeStatus /
    // undeadForm flags, wears the form portrait, and receives
    // the undead package at the final step. creatureType here
    // stays the BASE race's type: an undead sentient keeps its
    // living build options (classes, starter kit) by ruling.
    this.lifeStatus = String(lifeStatus ?? "living").toLowerCase() === "undead" ? "undead" : "living";
    this.undeadForm = this.lifeStatus === "undead" ? (normalizeUndeadForm(form) ?? "") : "";
    this.raceId = String(raceId ?? "");
    this.classId = String(classId ?? "");
    this.level = Math.min(npcMaxLevel(), Math.max(1, Math.floor(Number(level) || 1)));
    this.creatureType = String(creatureType ?? "sentient").toLowerCase();
    // Build mode: explicit, else class when a class was picked.
    this.buildMode = buildMode ? String(buildMode).toLowerCase()
      : (this.classId ? "class" : "role");
    this.role = String(role ?? "striker").toLowerCase();
    this.specialPicks = Array.isArray(specialPicks) ? specialPicks.filter(Boolean).map(String) : [];
    // Disease carrier pick (Stage 1, 2026-12-02): a catalog key
    // from the wizard, or "" for no pick. Validated against the
    // carrier law at finalize time (constructs never, zombies
    // default to Zombie Rot, pick filtered by level).
    this.diseaseKey = String(diseaseKey ?? "").trim().toLowerCase();
    this._kitWeaponType = "";
  }

  /** The creature type stamped on the actor: "undead" for an
   *  undead NPC (ruling 4), the base race's own type otherwise.
   *  Build decisions (kit, attack package, weapon resolution)
   *  keep reading this.creatureType — the base type — so an
   *  undead sentient keeps its living options (ruling 5). */
  #stampedCreatureType() {
    return this.lifeStatus === "undead" ? "undead" : this.creatureType;
  }

  async finalize() {
    const race = resolveRecord(game?.eqrmss?.races, this.raceId);
    const classMode = this.buildMode === "class";
    const cls = classMode && this.classId
      ? resolveRecord(game?.eqrmss?.classes, this.classId) : null;

    if (!race || (classMode && this.classId && !cls)) {
      ui.notifications.error("Race or class data is missing — cannot create NPC.");
      return null;
    }

    try {
      const spec = { buildMode: this.buildMode, role: this.role, classId: this.classId };
      const profile = profileFor(spec);
      // The class whose costs/kit/spells this build uses: the real
      // class in class mode, the role-mapped profession otherwise.
      const effectiveClassId = classMode ? this.classId : profile.costsClass;
      const effectiveCls = cls ?? resolveRecord(game?.eqrmss?.classes, effectiveClassId);

      const costsData = await fetchJson("systems/eqrmss/module/data/skills/class-development-costs.json");
      const costs = costsData?.classes?.[profile.costsClass] ?? {};

      const hitsRec = await this.#raceHitsRecord(race);

      // Kit weapon category must be known before the sim spends DP.
      const weaponKey = await this.#resolveWeaponKey(effectiveClassId, race);

      const sim = simulateBuild({
        race,
        hitDie: hitsRec.hitDie,
        maxBaseHits: hitsRec.maxBaseHits,
        costs,
        profile,
        weaponKey,
        targetLevel: this.level
      });

      // Disease carrier state (Stage 1, 2026-12-02): resolved
      // from the carrier law, fail-soft like every other grant —
      // a catalog that fails to load never blocks creation, it
      // just leaves a GM pick unapplied (zombie-form default
      // and the construct exclusion do not need the catalog).
      const diseaseCatalog = await loadDiseaseCatalog();
      const carrier = carrierDiseaseFor({
        creatureType: this.#stampedCreatureType(),
        raceKey: raceHitsKey(race),
        raceName: race.name,
        level: this.level,
        pickedKey: this.diseaseKey,
        // The flag's form, passed explicitly: the base race
        // key encodes no form for the legacy parse to find.
        form: this.undeadForm || null
      }, diseaseCatalog);
      if (carrier.rejected) {
        console.warn(`EQRMSS | NPC build | disease pick "${carrier.rejected}" not applied (${carrier.reason})`);
      }

      const stats = this.#buildStats(race, sim);
      const buildLabel = classMode
        ? (cls?.name ?? this.classId)
        : `${ROLE_PROFILES[this.role]?.name ?? this.role} (${effectiveCls?.name ?? profile.costsClass})`;

      // Default portrait: living NPCs take the sex-specific
      // race portrait for the chosen sex (legacy "other"
      // normalises to androgynous); undead NPCs take the
      // form portrait from the harvested form map. Both fall
      // back to the race's own image (David's ruling on the
      // fallback: the base race's portrait).
      const portrait = this.lifeStatus === "undead"
        ? (raceFormImagePath(race, this.undeadForm) ?? race.img ?? null)
        : (raceSexImagePath(race, this.sex) ?? race.img ?? null);

      // Descriptor (Addendum 2, ruling 10): the field that
      // holds the sex for the living holds the FORM for the
      // undead, so "Zombie Human" composes like "Male Dwarf".
      const descriptor = this.lifeStatus === "undead"
        ? (UNDEAD_FORM_LABELS[this.undeadForm] ?? this.sex)
        : this.sex;

      // The undead package (class + stamped mechanics) is
      // computed once and written into the actor flags below;
      // its catalog traits are granted as items after creation.
      const undeadPkg = this.lifeStatus === "undead" ? undeadPackageFor(this.undeadForm) : null;

      const actorData = {
        name: this.name || `Unnamed ${buildLabel} ${race.name}`,
        type: "npc",

        // Default portrait + token texture: the sex-specific race image
        ...(portrait ? {
          img: portrait,
          prototypeToken: { texture: { src: portrait } }
        } : {}),
        system: {
          gender: descriptor,
          stats,
          hits: { base: sim.baseHits, value: 0, stun: 0, bleeding: 0 },
          character: { level: this.level, experience: 0, developmentPoints: sim.dpLeftover },
          attributes: { level: { value: this.level } },
          origin: { classId: effectiveClassId },
          fixed_info: {
            race: race.name,
            profession: effectiveCls?.name ?? "",
            sex: descriptor,
            realm: effectiveCls?.realm ?? ""
          },
          details: {
            // An NPC elected undead IS undead and is stamped
            // as such (Addendum 2, ruling 4): the existing
            // disease gates read this field and engage
            // unchanged, taking the form from the flag.
            creatureType: this.#stampedCreatureType(),
            // Carrier designation (absent = healthy, per the
            // disease spec): { diseaseKey, source } where source
            // is "zombie-form" (inherent) or "gm-pick".
            ...(carrier.diseased ? {
              diseased: { diseaseKey: carrier.diseaseKey, source: carrier.source }
            } : {})
          }
        },
        flags: {
          eqrmss: {
            createdByNPCWizard: true,
            raceId: race._id ?? race.id,
            classId: effectiveCls?._id ?? effectiveCls?.id ?? null,
            creatureType: this.#stampedCreatureType(),
            baseCreatureType: this.creatureType,
            lifeStatus: this.lifeStatus,
            ...(this.lifeStatus === "undead" ? {
              undeadForm: this.undeadForm,
              ...(undeadPkg ? {
                undeadClass: undeadPkg.undeadClass,
                undead: undeadPkg.stamped
              } : {})
            } : {}),
            npcLevel: this.level,
            npcBuild: {
              mode: this.buildMode,
              role: classMode ? null : this.role,
              costsClass: profile.costsClass,
              specialAttacks: this.specialPicks
            },
            // Chart defenses/size/MS/AQ: the defense derivation applies
            // chart AT/DB from these flags on every actor prepare.
            ...(race.chart ? { chartStats: {
              size: race.chart.size ?? null,
              at: race.chart.at ?? null,
              db: race.chart.db ?? null,
              ms: race.chart.ms ?? null,
              aq: race.chart.aq ?? null
            } } : {})
          }
        }
      };

      const actor = await Actor.create(actorData, { renderSheet: true });
      if (!actor) {
        ui.notifications.error("Failed to create NPC.");
        return null;
      }

      // Kit first: it captures the weapon type (already resolved
      // for the sim; the grant composes the same kit).
      await this.#grantStarterKit(actor, effectiveCls, race, effectiveClassId);
      if (buildCasts(spec)) {
        const granted = await this.#grantBandSpells(actor, spellClassFor(spec));
        if (!granted && effectiveCls) await this.#grantStartingSpells(actor, effectiveCls, effectiveClassId);
      } else if (effectiveCls && classMode) {
        await this.#grantStartingSpells(actor, effectiveCls, effectiveClassId);
      }
      await this.#grantSimSkills(actor, sim);
      await this.#grantSpecialAttacks(actor);
      if (undeadPkg) await this.#grantUndeadPackage(actor, undeadPkg);
      if (this.creatureType !== "sentient") {
        await this.#grantAttackPackage(actor, race);
      }

      ui.notifications.info(`NPC "${actor.name}" created (level ${this.level} ${race.name} ${buildLabel}, ${sim.baseHits} base hits, ${sim.dpLeftover} DP unspent).`);
      console.log("EQRMSS | NPC build finalized", { actor, sim });
      return actor;
    }
    catch (error) {
      console.error("EQRMSS | NPC build failed", error);
      ui.notifications.error(`NPC creation failed: ${error.message}`);
      return null;
    }
  }

  // ------------------------------------------------------------
  // STATS — sim temps/potentials + racial modifiers, in the
  // actor shape the derived-values pipeline reads (total/temp).
  // ------------------------------------------------------------

  #buildStats(race, sim) {
    const modifiers = extractRacialModifiers(race);
    const stats = {};
    for (const [key, s] of Object.entries(sim.stats)) {
      const racialMod = Number(modifiers[key] ?? 0) || 0;
      stats[key] = {
        temp: s.temp,
        potential: s.potential,
        basic_bonus: Math.floor((s.temp - 50) / 5),
        racial_bonus: racialMod,
        special_bonus: 0,
        total: s.temp + racialMod
      };
    }
    return stats;
  }

  /** Racial hit die + base-hits cap (base-hits.json), defaults d10/150. */
  async #raceHitsRecord(race) {
    const data = await fetchJson("systems/eqrmss/module/data/races/base-hits.json");
    const rec = data?.races?.[raceHitsKey(race)];
    return {
      hitDie: Number(rec?.hitDie) || 10,
      maxBaseHits: Number(rec?.maxBaseHits) || 150
    };
  }

  /** Resolve the kit weapon's category for the sim's weapon
   *  priority (sentients with a kit only). Returns "weapon:<cat>". */
  async #resolveWeaponKey(kitClassId, race) {
    if (this.creatureType !== "sentient" || !kitClassId) return null;
    const data = await fetchJson("systems/eqrmss/module/data/starter-kits.json");
    const kit = data?.[kitClassId];
    const entry = (kit?.items ?? []).find(i => i.type === "weapon" && i.weaponTemplate);
    if (!entry) return null;
    const composed = this.#composeKitWeapon(entry);
    const cat = WEAPON_TYPE_TO_CATEGORY[composed.weaponType];
    return cat ? `weapon:${cat}` : null;
  }

  // ------------------------------------------------------------
  // SIM SKILLS — every skill the simulation bought, granted at
  // its simulated rank total.
  // ------------------------------------------------------------

  async #grantSimSkills(actor, sim) {
    try {
      if (!sim.skills.length) return;
      const items = sim.skills.map(s => {
        const rankBonus = rmssRankBonus(s.ranks);
        return {
          name: displayName(s.key),
          type: "skill",
          img: NPC_SKILL_ICON,
          system: {
            slug: s.key,
            category: s.group,
            statsString: "",
            cost: s.cost ?? "",
            ranks: s.ranks,
            rankBonus,
            statBonus: 0,
            profBonus: 0,
            specialBonus: 0,
            bonus: rankBonus,
            favorite: false,
            description: `NPC build (${s.ranks} rank${s.ranks === 1 ? "" : "s"}).`
          },
          flags: { eqrmss: { fromNPCWizard: true } }
        };
      });
      await actor.createEmbeddedDocuments("Item", items);
      console.log(`EQRMSS | NPC build | granted ${items.length} simulated skills`, items.map(i => i.name));
    } catch (error) {
      console.warn("EQRMSS | NPC build | skill grant failed (non-blocking)", error);
    }
  }

  // ------------------------------------------------------------
  // SPECIAL ATTACKS — the step-3 band picks, granted as feature
  // items (informational: name + EQ behavior from the PEQ menu
  // catalog). Combat handlers for individual specials are a
  // later wiring pass. Fail-soft.
  // ------------------------------------------------------------

  async #grantSpecialAttacks(actor) {
    try {
      if (!this.specialPicks.length) return;
      const data = await fetchJson("systems/eqrmss/module/data/creatures/special-attacks.json");
      const catalog = data?.catalog ?? {};
      const items = [];
      for (const id of this.specialPicks) {
        const entry = catalog[id];
        if (!entry) {
          console.warn(`EQRMSS | NPC build | unknown special attack "${id}" — skipped`);
          continue;
        }
        items.push({
          name: entry.name,
          type: "feature",
          img: "systems/eqrmss/assets/icons/game/ability.webp",
          system: {
            description: entry.desc ?? "",
            source: "npc-wizard",
            category: "special-attack",
            granted: true
          },
          flags: { eqrmss: { fromNPCWizard: true, specialAttack: id, specialKind: entry.kind ?? "attack" } }
        });
      }
      if (items.length) {
        const created = await actor.createEmbeddedDocuments("Item", items);
        console.log(`EQRMSS | NPC build | granted ${created.length} special attack(s)`, created.map(i => i.name));
        if (created.length < items.length) {
          console.warn(`EQRMSS | NPC build | ${items.length - created.length} special attack(s) failed to create`);
        }
      }
    } catch (error) {
      console.warn("EQRMSS | NPC build | special attack grant failed (non-blocking)", error);
    }
  }

  // ------------------------------------------------------------
  // UNDEAD PACKAGE — the final-step stamp for an undead NPC
  // (Life Status build, 2026-12-04): ONE package for all
  // undead, the RMSS Class varying by form (module/utils/
  // undead-forms.js is the single table). The package's
  // catalog traits are granted as feature items through the
  // same shape as step-3 picks (so hasSpecialTrait reads
  // them), skipping any the GM already toggled in step 3;
  // the package itself lands as one feature item carrying
  // the Class and the full text. Mechanics with no engine
  // (regeneration, fragmentation, harm requirement) were
  // stamped as actor flag data at creation — not faked here.
  // Fail-soft like every other grant.
  // ------------------------------------------------------------

  async #grantUndeadPackage(actor, pkg) {
    try {
      const data = await fetchJson("systems/eqrmss/module/data/creatures/special-attacks.json");
      const catalog = data?.catalog ?? {};
      const items = [];
      for (const id of pkg.traitIds) {
        if (this.specialPicks.includes(id)) continue; // already granted from step 3
        const entry = catalog[id];
        if (!entry) {
          console.warn(`EQRMSS | NPC build | undead package trait "${id}" not in catalog — skipped`);
          continue;
        }
        items.push({
          name: entry.name,
          type: "feature",
          img: "systems/eqrmss/assets/icons/game/ability.webp",
          system: {
            description: entry.desc ?? "",
            source: "npc-wizard",
            category: "special-attack",
            granted: true
          },
          flags: { eqrmss: { fromNPCWizard: true, specialAttack: id, specialKind: entry.kind ?? "trait", undeadPackage: true } }
        });
      }
      items.push({
        name: `Undead — Class ${pkg.undeadClassRoman}`,
        type: "feature",
        img: "systems/eqrmss/assets/icons/game/ability.webp",
        system: {
          description: pkg.description,
          source: "npc-wizard",
          category: "undead-package",
          granted: true
        },
        flags: { eqrmss: { fromNPCWizard: true, undeadPackage: true, undeadClass: pkg.undeadClass, undeadForm: pkg.form } }
      });
      const created = await actor.createEmbeddedDocuments("Item", items);
      console.log(`EQRMSS | NPC build | granted undead package (Class ${pkg.undeadClassRoman} ${pkg.form}: ${pkg.traitIds.join(", ")})`, created.map(i => i.name));
    } catch (error) {
      console.warn("EQRMSS | NPC build | undead package grant failed (non-blocking)", error);
    }
  }

  // ------------------------------------------------------------
  // BAND SPELL PACKAGES — curated per-band spell sets (user
  // ruling B) from module/data/spells/npc-band-packages.json:
  // { <classId>: { bands: { "1": [names], "2": [names], ... } } }
  // Each band's list is the COMPLETE spellbook at that band
  // (best version of each line), so only the NPC's own band is
  // granted — nearest lower band when its own is absent.
  // Returns true when at least one spell was granted.
  // ------------------------------------------------------------

  async #grantBandSpells(actor, spellClassId) {
    try {
      if (!spellClassId) return false;
      const data = await fetchJson("systems/eqrmss/module/data/spells/npc-band-packages.json");
      const bands = data?.[spellClassId]?.bands ?? null;
      if (!bands) return false;
      let names = null;
      for (let b = Math.ceil(this.level / 10); b >= 1; b--) {
        if (Array.isArray(bands[String(b)]) && bands[String(b)].length) {
          names = bands[String(b)];
          break;
        }
      }
      if (!names) return false;

      const granted = await this.#grantSpellsByName(actor, spellClassId, names);
      if (granted) console.log(`EQRMSS | NPC build | granted ${granted} band-package spell(s) for ${spellClassId} (level ${this.level})`);
      return granted > 0;
    } catch (error) {
      console.warn("EQRMSS | NPC build | band spell grant failed (non-blocking)", error);
      return false;
    }
  }

  /** Grant spell/song documents by name from the class pools. */
  async #grantSpellsByName(actor, classKey, names) {
    if (!names?.length) return 0;
    const spellPool = game?.eqrmss?.spells?.[classKey] ?? [];
    const songPool = CONFIG?.EQRMSS?.songs ?? [];
    const items = [];
    for (const name of names) {
      const doc =
        spellPool.find(s => s?.name === name) ??
        songPool.find(s => s?.name === name);
      if (!doc) {
        console.warn(`EQRMSS | NPC build | spell/song not found: "${name}" (${classKey})`);
        continue;
      }
      items.push(spellItemFromDoc(doc));
    }
    if (items.length) await actor.createEmbeddedDocuments("Item", items);
    return items.length;
  }

  // ------------------------------------------------------------
  // STARTER KIT — adapted from the character finalizer: class
  // kit items (weapons composed at grant time), race overrides,
  // starting money. Fail-soft.
  // ------------------------------------------------------------

  async #grantStarterKit(actor, cls, race, kitClassId) {
    try {
      if (!cls || this.creatureType !== "sentient") return;
      const key = String(kitClassId || "").toLowerCase();
      if (!key) return;

      const data = await fetchJson("systems/eqrmss/module/data/starter-kits.json") ?? {};
      const kit = data[key];
      if (!kit) {
        console.warn(`EQRMSS | NPC build | no starter kit for class "${key}"`);
        return;
      }

      const raceKey =
        String(race?.id ?? race?._id ?? "").toLowerCase().replace(/^eqrmss-/, "") ||
        String(race?.name ?? "").toLowerCase();
      // Race-wide renames, with class-scoped renames ("<race>:<class>")
      // winning per slot — mirrors the character creation finalizer.
      const allOverrides = data.raceOverrides ?? {};
      const overrides = { ...(allOverrides[raceKey] ?? {}), ...(allOverrides[`${raceKey}:${key}`] ?? {}) };

      const items = [];
      for (const entry of kit.items ?? []) {
        const name = kitEntryName(entry, overrides);
        const item = { name, type: entry.type };
        const system = {};
        if (entry.slot) system.slot = entry.slot;
        if (entry.equipped) system.equipped = true;
        if (entry.type === "consumable") {
          system.item = {
            category: null, rarity: "common", quality: "normal", weight: 0, value: 0,
            stackable: (entry.quantity ?? 1) > 1, quantity: entry.quantity ?? 1
          };
          system.consumable = {
            category: entry.category ?? "food",
            charges: entry.charges ?? 1,
            maxCharges: entry.charges ?? 1,
            consumeOnUse: true
          };
        }
        if (entry.type === "weapon" && entry.weaponTemplate) {
          const composed = this.#composeKitWeapon(entry);
          if (composed.weaponType) this._kitWeaponType = composed.weaponType;
          Object.assign(system, composed);
          delete system.weaponType; // internal only; the item keeps `type`
        }
        if (entry.type === "armor") {
          for (const k of ["at", "maneuverPenalty", "weight", "armorMaterial", "armorCondition", "notes"]) {
            if (entry[k] !== undefined) system[k] = entry[k];
          }
          // Identity fields (slot assignment + category) from the
          // armor composer, mirroring the character creation
          // finalizer; the entry's declared stats stay authoritative.
          const identity = this.#composeKitArmor(entry);
          if (Object.keys(identity).length) {
            Object.assign(system, identity);
            delete system.slot;
          }
        }
        if (entry.type === "armor" || entry.type === "weapon") {
          // Gear evolution (Stage 2): kit gear is the vessel — form 1
          // of the class's evolution line.
          system.evolution = {
            line: key, form: 1, combines: 0,
            bakedDb: 0, bakedOb: 0, augments: [],
            ...(entry.type === "armor" ? { set: "starter" } : {})
          };
        }
        if (Object.keys(system).length) item.system = system;
        items.push(item);
      }

      if (items.length) {
        await actor.createEmbeddedDocuments("Item", items);
        console.log(`EQRMSS | NPC build | granted starter kit (${key})`, items.map(i => i.name));
      }

      // Starting money: roll the kit's cp die (no wizard Equipment step).
      const money = kit.money ?? {};
      const gp = Math.floor(Number(money.gp) || 0);
      let cp = 0;
      if (typeof money.cp === "string" && money.cp.includes("d")) {
        try { cp = (await new Roll(money.cp).evaluate()).total ?? 0; }
        catch { cp = 0; }
      } else {
        cp = Math.floor(Number(money.cp) || 0);
      }
      await actor.update({
        "system.wealth": { pp: Math.floor(Number(money.pp) || 0), gp, sp: 0, cp }
      });
    } catch (error) {
      console.warn("EQRMSS | NPC build | starter kit grant failed (non-blocking)", error);
    }
  }

  #composeKitWeapon(entry) {
    try {
      const weapons = game.eqrmss?.weapons;
      if (!weapons?.compose) return {};
      const composed = weapons.compose(
        entry.weaponTemplate,
        entry.material ?? "steel",
        entry.condition ?? "normal",
        entry.infusedDamageType ?? null
      );
      const breakageStr = composed.breakage
        ? composed.breakage.join("-") +
          (composed.breakageMod ? ` (${composed.breakageMod >= 0 ? "+" : ""}${composed.breakageMod})` : "")
        : "";
      const system = {
        weaponTemplate: composed.templateId,
        material: composed.materialId,
        condition: composed.conditionId,
        type: composed.weaponType,
        weaponType: composed.weaponType,
        weight: composed.weight,
        cost: composed.cost,
        prod_time: composed.prodTime,
        breakage_range: breakageStr,
        strength: composed.strength != null ? String(composed.strength) : "",
        fumble_range: composed.fumble,
        obMod: composed.obMod,
        damageMod: composed.damageMod
      };
      if (composed.attackTable != null) system.attackTable = composed.attackTable;
      if (composed.length != null) system.length = composed.length;
      if (composed.criticalType != null) system.criticalType = composed.criticalType;
      if (composed.notes != null) system.notes = composed.notes;
      // Weapon properties (2026-10-23): Infused damage type, magic
      // flag, template class list — persisted when provided.
      if (composed.damageType != null) system.damageType = composed.damageType;
      if (composed.magicWeapon != null) system.magicWeapon = composed.magicWeapon;
      if (composed.classes != null) system.classes = composed.classes;
      return system;
    } catch (error) {
      console.warn("EQRMSS | NPC build | kit weapon compose failed (non-blocking)", error);
      return {};
    }
  }

  /** Validate a kit armor piece against the armor composer and
   *  return its identity fields (location, category, material,
   *  condition, quality, thickness). Stats are NOT taken from the
   *  compose — kit entries declare their own. Mirrors the character
   *  creation finalizer. Fail-soft: {} when unavailable/invalid. */
  #composeKitArmor(entry) {
    try {
      const armor = game.eqrmss?.armor;
      if (!armor?.compose) return {};
      const materialId = String(entry.armorMaterial ?? "");
      const locationId = String(entry.slot ?? "").toLowerCase();
      if (!materialId || !locationId) return {};
      let categoryId = String(entry.armorCategory ?? "");
      if (!categoryId) {
        const mat = (armor.options?.().materials ?? []).find(m => m.id === materialId);
        categoryId = String((mat?.categories ?? [])[0] ?? "");
      }
      if (!categoryId) return {};
      const composed = armor.compose(locationId, categoryId, materialId, String(entry.armorCondition ?? "normal"));
      return {
        armorLocation: composed.locationId,
        armorCategory: composed.categoryId,
        armorMaterial: composed.materialId,
        armorCondition: composed.conditionId,
        armorQuality: composed.qualityId,
        armorThickness: composed.thicknessId
      };
    } catch (error) {
      console.warn("EQRMSS | NPC build | kit armor compose failed (non-blocking)", error);
      return {};
    }
  }

  // ------------------------------------------------------------
  // STARTER SPELLS/SONGS — the fixed class sets from
  // starting-spells.json. Fallback for casting builds when no
  // band packages exist yet; primary path for non-caster class
  // builds. Fail-soft.
  // ------------------------------------------------------------

  async #grantStartingSpells(actor, cls, classKey) {
    try {
      if (!cls) return;
      const key = String(classKey || "").toLowerCase();
      if (!key) return;
      const data = await fetchJson("systems/eqrmss/module/data/spells/starting-spells.json");
      const names = data?.[key] ?? [];
      if (!names.length) return;
      const granted = await this.#grantSpellsByName(actor, key, names);
      console.log(`EQRMSS | NPC build | granted ${granted} starting spell(s)/song(s)`);
    } catch (error) {
      console.warn("EQRMSS | NPC build | starting spell grant failed (non-blocking)", error);
    }
  }

  // ------------------------------------------------------------
  // ATTACK PACKAGE — natural-weapon items (composed from
  // natural templates) plus one Natural Weapons skill at level
  // ranks, so attacks flow through the normal combat rolls.
  // Fail-soft. (Unchanged from the quick-build finalizer.)
  // ------------------------------------------------------------

  async #grantAttackPackage(actor, race) {
    try {
      const raceKey = raceHitsKey(race);
      const data = await fetchJson("systems/eqrmss/module/data/creatures/attack-packages.json") ?? {};
      const pkg = data?.packages?.[raceKey] ?? data?.typeDefaults?.[this.creatureType] ?? null;
      const attacks = pkg?.attacks ?? [];
      if (!attacks.length) {
        console.log(`EQRMSS | NPC build | no attack package for race "${raceKey}" (type ${this.creatureType})`);
        return;
      }

      const weapons = game?.eqrmss?.weapons;
      const items = [];
      // Chart OBs are totals: the engine adds the Natural Weapons skill bonus
      // at the wizard's level, so each weapon carries chart OB minus the rank
      // bonus at CHART level. At chart level the engine total matches the chart
      // exactly; higher wizard levels scale OB through skill ranks.
      const chartLevel = Math.max(1, Math.floor(Number(race?.chart?.level) || this.level));
      const rankBonusAtChart = rmssRankBonus(chartLevel);
      for (const atk of attacks) {
        const templateId = String(atk?.weapon ?? "").trim();
        if (!templateId) {
          console.log(`EQRMSS | NPC build | attack "${atk?.name}" has no natural-weapon template yet — recorded but not granted (${atk?.chartAttack ?? ""})`);
          continue;
        }
        const chartOb = (atk?.ob != null && atk.ob !== "") ? Number(atk.ob) : null;
        const obMod = chartOb != null ? chartOb - rankBonusAtChart : (Number(atk?.obMod) || 0);
        const system = { type: "natural", equipped: true };
        try {
          // steel/normal are the compose baselines: neutral name, neutral mods.
          const composed = weapons?.compose?.(templateId);
          if (composed) {
            system.weaponTemplate = composed.templateId;
            system.material = composed.materialId;
            system.condition = composed.conditionId;
            system.type = composed.weaponType; // "natural"
            system.weight = composed.weight;
            system.obMod = (Number(composed.obMod) || 0) + obMod;
            if (composed.damageMod) system.damageMod = composed.damageMod;
            if (composed.attackTable != null) system.attackTable = composed.attackTable;
            if (composed.criticalType != null) system.criticalType = composed.criticalType;
            if (composed.fumble != null) system.fumble_range = composed.fumble;
            if (composed.length) system.length = composed.length;
          } else {
            system.obMod = obMod;
          }
        } catch (error) {
          console.warn(`EQRMSS | NPC build | natural weapon compose failed for "${templateId}" (non-blocking)`, error);
          system.obMod = obMod;
        }
        // Claw Law (AL&CL 11.1): the attack size selects the attack table's
        // maximum-result threshold at roll time.
        const atkSize = String(atk?.attackSize ?? "").trim().toUpperCase();
        if (["T", "S", "M", "L", "H"].includes(atkSize)) system.attackSize = atkSize;
        items.push({
          name: String(atk?.name ?? templateId),
          type: "weapon",
          system,
          flags: { eqrmss: { fromNPCWizard: true, attackPackage: true } }
        });
      }

      const level = this.level;
      const rankBonus = rmssRankBonus(level);
      items.push({
        name: "Natural Weapons",
        type: "skill",
        img: NPC_SKILL_ICON,
        system: {
          slug: "naturalWeapons",
          category: "Weapon",
          statsString: "",
          cost: "",
          ranks: level,
          rankBonus,
          statBonus: 0,
          profBonus: 0,
          specialBonus: 0,
          bonus: rankBonus,
          favorite: false,
          description: `NPC build (${level} rank${level === 1 ? "" : "s"}).`
        },
        flags: { eqrmss: { fromNPCWizard: true } }
      });

      if (!items.length) return;
      await actor.createEmbeddedDocuments("Item", items);
      console.log(`EQRMSS | NPC build | granted attack package (${attacks.length} natural weapon(s) + skill)`, items.map(i => i.name));
    } catch (error) {
      console.warn("EQRMSS | NPC build | attack package grant failed (non-blocking)", error);
    }
  }
}

/** Build a spell/song item from a catalog document (shared shape
 *  with the old quick-build grant). */
function spellItemFromDoc(doc) {
  if (doc.type === "song") {
    const perf = doc.performance ?? {};
    const targ = doc.targeting ?? {};
    const stack = doc.stacking ?? {};
    return {
      name: doc.name,
      type: "song",
      img: doc.img ?? "systems/eqrmss/assets/icons/game/musical-notes.svg",
      system: {
        level: doc.level_required ?? 1,
        active: false,
        favorite: false,
        description: doc.description ?? "",
        activation: perf.activation ?? "",
        maintained: !!perf.maintained,
        pulse: perf.pulse_interval ?? "",
        targetType: targ.type ?? "",
        range: targ.range ?? "",
        targets: targ.targets ?? "",
        stacking: stack.group ?? "",
        effects: JSON.parse(JSON.stringify(doc.effects ?? [])),
        effectsSummary: (doc.effects ?? []).map(songEffectSummary)
      }
    };
  }
  return {
    name: doc.name,
    type: "spell",
    img: doc.img ?? "icons/svg/book.svg",
    system: {
      rank: 1,
      favorite: false,
      memorized: false,
      spell_list: (doc.system ?? {}).class ?? "",
      level: (doc.system ?? {}).level ?? 1,
      area_of_effect: (doc.system ?? {}).radius ?? "",
      duration: (doc.system ?? {}).duration ?? "",
      range: (doc.system ?? {}).range ?? "",
      type: (doc.system ?? {}).school ?? "",
      description: (doc.system ?? {}).description ?? "",
      castTime: (doc.system ?? {}).castTime ?? "",
      manaCost: (doc.system ?? {}).manaCost ?? "",
      target: (doc.system ?? {}).target ?? "",
      resist: (doc.system ?? {}).resist ?? ""
    }
  };
}

/** Short human-readable summary line for one song effect record. */
function songEffectSummary(e) {
  const base = e?.value?.base ?? e?.value;
  const plus = (typeof base === "number" && base > 0) ? "+" : "";
  const dur = e?.duration ? ` (${e.duration} rounds)` : "";
  const ot = e?.over_time ? ` over ${e.over_time.duration} rounds` : "";
  switch (e?.type) {
    case "modifier": return `${String(e.stat ?? "").toUpperCase()} ${plus}${base ?? ""}${dur}`.trim();
    case "damage": return `Damage ${plus}${base ?? ""}${e.element ? " " + e.element : ""}${ot}${e.condition ? " if " + e.condition : ""}`.trim();
    case "heal": return `Heal ${plus}${base ?? ""}${dur}`.trim();
    case "regen": return `Regen ${e.stat ?? ""} ${plus}${base ?? ""}${dur}`.trim();
    case "utility": return `Utility: ${e.effect ?? ""}`.trim();
    case "control": return `Control: ${e.condition ?? ""}${dur}`.trim();
    case "invisibility": return `Invisibility${e.variant ? " (" + e.variant + ")" : ""}`.trim();
    case "debuff": return `Debuff: ${e.effect ?? ""} ${plus}${base ?? ""}${dur}`.trim();
    case "cure": return `Cure: ${e.effect ?? ""}`.trim();
    case "summon": return `Summon: ${e.pet ?? e.effect ?? ""}`.trim();
    default: return String(e?.type ?? "effect");
  }
}
