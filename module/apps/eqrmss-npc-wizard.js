// ============================================================
// EQRMSS — NPC Wizard (2026-10-20 rework: 3 steps)
//
// Step 1 — Race: creature type + race (the level-1 template),
//   Life Status (Living shows sex; Undead swaps it for the
//   undead Form — Life Status build, 2026-12-04), name, sex.
// Step 2 — Build: role (Striker/Defender/Caster/Healer) or PC
//   class, plus target level. The finalizer simulates the build
//   level-by-level with PC rules.
// Step 3 — Specials & traits: a Spire-style page of independent
//   toggles (user ruling 2026-10-21 — free multi-toggle replaces
//   one pick per band). The available list is the union of the
//   PEQ band menus for the race/type up to the chosen level
//   (module/data/creatures/special-attacks.json).
// ============================================================

import { EQRMSSNPCFinalizer, npcMaxLevel } from "./eqrmss-npc-finalizer.js";
import { specialMenuUnion } from "./npc-build-engine.js";
import { loadDiseaseCatalog, diseasesForCarrierPick } from "../diseases/diseases.js";
import { formMenuForCreatureType } from "../utils/undead-forms.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

// Fallback if module/data/creatures/types.json is not installed yet.
const CREATURE_TYPE_FALLBACK = [
  { id: "sentient", name: "Sentient", sentient: true },
  { id: "animal", name: "Animal", sentient: false },
  { id: "undead", name: "Undead", sentient: false },
  { id: "insect", name: "Insect", sentient: false },
  { id: "plant", name: "Plant", sentient: false },
  { id: "construct", name: "Construct", sentient: false },
  { id: "dragon", name: "Dragon", sentient: false },
  { id: "elemental", name: "Elemental", sentient: false }
];

const ROLES = [
  { id: "striker", name: "Striker", desc: "High OB, high damage. Buys at Warrior costs." },
  { id: "defender", name: "Defender", desc: "High DB, meat shield. Buys at Warrior costs." },
  { id: "caster", name: "Caster", desc: "Magic-focused offense. Buys at Wizard costs." },
  { id: "healer", name: "Healer", desc: "Healing and support. Buys at Cleric costs." }
];

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export class EQRMSSNPCWizard extends HandlebarsApplicationMixin(ApplicationV2) {

  constructor(options = {}) {
    super(options);
    this.creatureType = "sentient";
    this.lifeStatus = "living"; // "living" | "undead" (Life Status build)
    this.undeadForm = ""; // form id when lifeStatus is "undead"
    this.step = 1;
    this._allRaces = [];
    this._specialData = null; // lazily fetched special-attacks.json
    this._specialPicks = new Set(); // step-3 toggles, kept across Back/Next
    this._diseaseCatalog = null; // lazily loaded disease catalog (Stage 1)
    this._diseaseCatalogTried = false;
    this._diseasePick = ""; // step-3 disease carrier pick, kept across Back/Next
  }

  static DEFAULT_OPTIONS = {
    id: "eqrmss-npc-wizard",
    classes: ["eqrmss", "eqrmss-npc-wizard"],
    tag: "form",
    window: {
      title: "Create NPC",
      icon: "fas fa-hat-wizard",
      resizable: true
    },
    position: { width: 460, height: "auto" }
  };

  static PARTS = {
    form: {
      template: "systems/eqrmss/templates/apps/npc-wizard/eqrmss-npc-wizard.html"
    }
  };

  /** game.eqrmss.races / classes are keyed objects; the form wants arrays.
   *  The option value is the COLLECTION KEY ("human"), which is what the
   *  finalizer resolves — record ids ("eqrmss-human") differ.
   *  Races also carry creatureType (defaults to "sentient"). */
  static #asList(collection) {
    if (!collection) return [];
    const entries = Array.isArray(collection)
      ? collection.map(r => [String(r?._id ?? r?.id ?? ""), r])
      : Object.entries(collection);
    return entries
      .filter(([, r]) => r && (r.name || r.id))
      .map(([key, r]) => ({
        id: key,
        name: String(r.name ?? r.id ?? key),
        creatureType: String(r.creatureType ?? "sentient").toLowerCase()
      }))
      .filter(r => r.id)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async #loadCreatureTypes() {
    try {
      const resp = await fetch("systems/eqrmss/module/data/creatures/types.json");
      if (resp.ok) {
        const types = (await resp.json())?.types ?? {};
        const list = Object.entries(types).map(([id, t]) => ({
          id,
          name: String(t?.name ?? id),
          sentient: !!t?.sentient
        }));
        if (list.length) return list;
      }
    } catch { /* fall through to fallback */ }
    return CREATURE_TYPE_FALLBACK;
  }

  async #loadSpecialData() {
    if (this._specialData) return this._specialData;
    try {
      const resp = await fetch("systems/eqrmss/module/data/creatures/special-attacks.json");
      if (resp.ok) this._specialData = await resp.json();
    } catch { /* fail-soft */ }
    this._specialData ??= {};
    return this._specialData;
  }

  async #loadDiseases() {
    if (!this._diseaseCatalogTried) {
      this._diseaseCatalogTried = true;
      try { this._diseaseCatalog = await loadDiseaseCatalog(); }
      catch { this._diseaseCatalog = null; /* fail-soft */ }
    }
    return this._diseaseCatalog;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    this._allRaces = EQRMSSNPCWizard.#asList(game?.eqrmss?.races);
    // The picker drops undead entirely (David's ruling,
    // 2026-12-04): undead is a flag, not a race — no Undead
    // creature type is offered, so neither the form records
    // nor the standalone archetypes can be picked as a race.
    context.creatureTypes = (await this.#loadCreatureTypes())
      .filter(t => t.id !== "undead");
    if (!context.creatureTypes.some(t => t.id === this.creatureType)) {
      this.creatureType = "sentient";
    }
    context.creatureType = this.creatureType;
    context.isSentient = this.creatureType === "sentient";
    context.races = this._allRaces.filter(r => r.creatureType === this.creatureType);
    context.classes = EQRMSSNPCWizard.#asList(game?.eqrmss?.classes);
    context.roles = ROLES;
    context.npcMaxLevel = npcMaxLevel();
    return context;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const form = this.element?.querySelector("form.eqrmss-npc-wizard-form");
    if (form && !form.dataset.wired) {
      form.dataset.wired = "1";
      form.addEventListener("submit", this.#onSubmit.bind(this));
    }
    const wire = (sel, ev, fn) => {
      const el = this.element?.querySelector(sel);
      if (el && !el.dataset.wired) { el.dataset.wired = "1"; el.addEventListener(ev, fn); }
    };
    wire("[name=creatureType]", "change", (e) => {
      this.creatureType = e.target.value || "sentient";
      this.#syncTypeUI();
    });
    wire("[name=race]", "change", () => this.#syncLifeStatusUI());
    wire("[name=lifeStatus]", "change", (e) => {
      this.lifeStatus = e.target.value === "undead" ? "undead" : "living";
      this.#syncLifeStatusUI();
    });
    wire("[name=form]", "change", (e) => { this.undeadForm = e.target.value || ""; });
    wire("#npc-next-1", "click", () => { if (this.#validateStep1()) this.#gotoStep(2); });
    wire("#npc-back-2", "click", () => this.#gotoStep(1));
    wire("#npc-next-2", "click", async () => { if (this.#validateStep2()) { await this.#buildSpecialStep(); this.#gotoStep(3); } });
    wire("#npc-back-3", "click", () => this.#gotoStep(2));
    // Step-3 toggles are rendered dynamically; one delegated
    // listener on the static host keeps the pick set in step
    // with the checkboxes so Back/Next preserves selections.
    const bandsHost = this.element?.querySelector("#npc-special-bands");
    if (bandsHost && !bandsHost.dataset.wired) {
      bandsHost.dataset.wired = "1";
      bandsHost.addEventListener("change", (e) => {
        const input = e.target?.closest?.("input[name='special_pick']");
        if (!input) return;
        if (input.checked) this._specialPicks.add(input.value);
        else this._specialPicks.delete(input.value);
      });
    }
    this.element?.querySelectorAll("[name=buildMode]").forEach(el => {
      if (!el.dataset.wired) { el.dataset.wired = "1"; el.addEventListener("change", () => this.#syncBuildModeUI()); }
    });
    this.#syncTypeUI();
    this.#syncBuildModeUI();
    this.#syncLifeStatusUI();
    this.#gotoStep(this.step);
  }

  #gotoStep(n) {
    this.step = n;
    for (const s of [1, 2, 3]) {
      const sec = this.element?.querySelector(`[data-step="${s}"]`);
      if (sec) sec.style.display = s === n ? "" : "none";
    }
    const title = this.element?.querySelector(".eqrmss-npc-wizard-step-title");
    if (title) title.textContent = `Step ${n} of 3 — ${["Race", "Role & Level", "Specials & Traits"][n - 1]}`;
  }

  /** Show/hide the class option and re-filter the race list in place
   *  (no full re-render, so name/level/sex entries are preserved). */
  #syncTypeUI() {
    const root = this.element;
    if (!root) return;
    const raceSel = root.querySelector("[name=race]");
    if (raceSel) {
      const prev = raceSel.value;
      const matches = this._allRaces.filter(r => r.creatureType === this.creatureType);
      let html = `<option value="">— select —</option>`;
      if (!matches.length) {
        html += `<option value="" disabled>No ${escapeHtml(this.creatureType)} races installed yet</option>`;
      } else {
        html += matches.map(r =>
          `<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)}</option>`).join("");
      }
      raceSel.innerHTML = html;
      if (matches.some(r => r.id === prev)) raceSel.value = prev;
    }
    this.#syncBuildModeUI();
    this.#syncLifeStatusUI();
  }

  /** Life Status (2026-12-04): Living shows the Sex control;
   *  Undead swaps it for the Form control, whose menu is
   *  filtered by the selected race's class (David's unlife
   *  law — sentient races get Ghost/Skeleton/Zombie/Mummy/
   *  Vampire, non-sentient creatures Ghost/Skeleton/Decaying/
   *  Desiccated). Non-living races (constructs, elementals)
   *  cannot be undead: Life Status is locked to Living. Runs
   *  in place, in the style of #syncTypeUI, so step-1 entries
   *  survive. */
  #syncLifeStatusUI() {
    const root = this.element;
    if (!root) return;
    const raceId = this.#formValue("race");
    const race = this._allRaces.find(r => r.id === raceId) ?? null;
    const menu = race ? formMenuForCreatureType(race.creatureType) : null;

    const statusSel = root.querySelector("[name=lifeStatus]");
    const undeadOption = statusSel?.querySelector('option[value="undead"]');
    if (undeadOption) undeadOption.disabled = !menu;
    if (!menu && this.lifeStatus === "undead") this.lifeStatus = "living";
    if (statusSel) statusSel.value = this.lifeStatus;

    const undead = this.lifeStatus === "undead" && !!menu;
    const sexRow = root.querySelector("#npc-sex-row");
    const formRow = root.querySelector("#npc-form-row");
    if (sexRow) sexRow.style.display = undead ? "none" : "";
    if (formRow) formRow.style.display = undead ? "" : "none";

    const formSel = root.querySelector("[name=form]");
    if (formSel) {
      if (undead) {
        const prev = this.undeadForm;
        formSel.innerHTML =
          `<option value="">— select —</option>` +
          menu.map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.label)}</option>`).join("");
        formSel.value = menu.some(f => f.id === prev) ? prev : "";
        this.undeadForm = formSel.value || "";
      } else {
        this.undeadForm = "";
        formSel.value = "";
      }
    }
  }

  /** Role vs class rows; class mode is sentient-only. */
  #syncBuildModeUI() {
    const root = this.element;
    if (!root) return;
    const sentient = this.creatureType === "sentient";
    const classRadio = root.querySelector("[name=buildMode][value=class]");
    if (classRadio) {
      classRadio.disabled = !sentient;
      if (!sentient && classRadio.checked) {
        const roleRadio = root.querySelector("[name=buildMode][value=role]");
        if (roleRadio) roleRadio.checked = true;
      }
    }
    const mode = root.querySelector("[name=buildMode]:checked")?.value ?? "role";
    const roleRow = root.querySelector("#npc-role-row");
    const classRow = root.querySelector("#npc-class-row");
    if (roleRow) roleRow.style.display = mode === "role" ? "" : "none";
    if (classRow) classRow.style.display = mode === "class" ? "" : "none";
  }

  #formValue(name) {
    return this.element?.querySelector(`[name="${name}"]`)?.value ?? "";
  }

  #validateStep1() {
    if (!this.#formValue("race")) {
      ui.notifications.warn("Pick a race first.");
      return false;
    }
    if (this.lifeStatus === "undead" && !this.undeadForm) {
      ui.notifications.warn("Pick an undead form, or switch Life Status back to Living.");
      return false;
    }
    return true;
  }

  #validateStep2() {
    const mode = this.element?.querySelector("[name=buildMode]:checked")?.value ?? "role";
    if (mode === "class" && !this.#formValue("class")) {
      ui.notifications.warn("Pick a class, or switch to a role build.");
      return false;
    }
    const level = Number(this.#formValue("level")) || 0;
    const maxLevel = npcMaxLevel();
    if (level < 1 || level > maxLevel) {
      ui.notifications.warn(`Level must be 1–${maxLevel}.`);
      return false;
    }
    return true;
  }

  /** Populate step 3 (2026-10-21, Spire-style): the union of the
   *  PEQ band menus up to the chosen level, rendered as two
   *  toggle grids — Special Attacks and Traits & Immunities.
   *  Every toggle is independent; selections persist on the
   *  instance across Back/Next and are pruned when a race or
   *  level change makes a pick unavailable. */
  async #buildSpecialStep() {
    const host = this.element?.querySelector("#npc-special-bands");
    if (!host) return;
    const data = await this.#loadSpecialData();
    const raceId = this.#formValue("race");
    const raceKey = String(raceId ?? "").toLowerCase().replace(/^eqrmss-/, "");
    const level = Math.min(npcMaxLevel(), Math.max(1, Number(this.#formValue("level")) || 1));
    let { attacks, traits } = specialMenuUnion(data, { raceKey, creatureType: this.creatureType, level });
    // Life Status (2026-12-04): an Undead NPC also draws from
    // the byType.undead band menus — the undead menu follows
    // the flag, not the race's own creature type (Design §4).
    if (this.lifeStatus === "undead") {
      const extra = specialMenuUnion(data, { raceKey, creatureType: "undead", level });
      const seen = new Set([...attacks, ...traits].map(e => e.id));
      for (const e of extra.attacks) if (!seen.has(e.id)) { attacks.push(e); seen.add(e.id); }
      for (const e of extra.traits) if (!seen.has(e.id)) { traits.push(e); seen.add(e.id); }
    }

    const available = new Set([...attacks, ...traits].map(e => e.id));
    this._specialPicks = new Set([...this._specialPicks].filter(id => available.has(id)));

    const group = (title, entries) => !entries.length ? "" :
      `<div class="eqrmss-special-group"><h4>${escapeHtml(title)}</h4><div class="eqrmss-special-grid">` +
      entries.map(e =>
        `<label class="eqrmss-special-toggle" title="${escapeHtml(e.desc)}">` +
        `<input type="checkbox" name="special_pick" value="${escapeHtml(e.id)}"${this._specialPicks.has(e.id) ? " checked" : ""}>` +
        `<span class="eqrmss-special-dot"></span>` +
        `<span class="eqrmss-special-name">${escapeHtml(e.name)}</span></label>`
      ).join("") +
      `</div></div>`;
    const html = group("Special Attacks", attacks) + group("Traits & Immunities", traits);
    host.innerHTML = html
      ? html
      : `<p class="eqrmss-npc-wizard-hint">No special-attack menu data for this race yet — the NPC is created without specials.</p>`;
    await this.#buildDiseaseRow(raceKey, level);
  }

  /** Step-3 disease carrier row (Stage 1, 2026-12-02): the GM
   *  pick from the disease catalog, filtered to disease level
   *  <= creature level. Constructs get no row (they can never
   *  be diseased); zombie-form undead get no pick (they carry
   *  Zombie Rot inherently). The finalizer re-validates the
   *  pick against the same carrier law, so this row is a
   *  convenience, never the only gate. */
  async #buildDiseaseRow(raceKey, level) {
    const host = this.element?.querySelector("#npc-disease-row");
    if (!host) return;
    // Life Status (2026-12-04): the form comes from the step-1
    // flag, not from parsing the race key — the race is the
    // living base now, and its key encodes no form.
    const form = this.lifeStatus === "undead" ? (this.undeadForm || null) : null;

    if (this.creatureType === "construct") {
      this._diseasePick = "";
      host.innerHTML = `<p class="eqrmss-npc-wizard-hint">Disease: constructs cannot be diseased.</p>`;
      return;
    }
    if (form === "zombie") {
      this._diseasePick = "";
      host.innerHTML = `<p class="eqrmss-npc-wizard-hint">Disease: zombie form — carries <strong>Zombie Rot</strong> inherently (no pick).</p>`;
      return;
    }

    const catalog = await this.#loadDiseases();
    if (!catalog) {
      this._diseasePick = "";
      host.innerHTML = `<p class="eqrmss-npc-wizard-hint">Disease: catalog unavailable — the NPC is created healthy.</p>`;
      return;
    }

    const options = diseasesForCarrierPick(catalog, level);
    if (this._diseasePick && !options.some(d => d.key === this._diseasePick)) {
      this._diseasePick = "";
    }
    host.innerHTML =
      `<div class="form-group"><label for="npc-disease">Disease (carrier)</label>` +
      `<select id="npc-disease" name="disease">` +
      `<option value="">— healthy (no disease) —</option>` +
      options.map(d =>
        `<option value="${escapeHtml(d.key)}"${d.key === this._diseasePick ? " selected" : ""}>` +
        `${escapeHtml(d.name)} — level ${d.level}${d.status === "draft" ? " (draft)" : ""}</option>`
      ).join("") +
      `</select>` +
      `<p class="eqrmss-npc-wizard-hint">Optional. The pick list is filtered to diseases of this creature's level or lower.</p></div>`;
    const sel = host.querySelector("[name=disease]");
    if (sel) sel.addEventListener("change", (e) => { this._diseasePick = e.target.value || ""; });
  }

  async #onSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);

    const creatureType = String(data.get("creatureType") ?? "sentient").toLowerCase();
    const buildMode = String(data.get("buildMode") ?? "role").toLowerCase();
    const raceId = String(data.get("race") ?? "").trim();
    if (!raceId) {
      ui.notifications.warn("Pick a race first.");
      return;
    }

    const specialPicks = data.getAll("special_pick").map(String).filter(Boolean);

    const finalizer = new EQRMSSNPCFinalizer({
      name: String(data.get("name") ?? ""),
      sex: String(data.get("sex") ?? ""),
      lifeStatus: this.lifeStatus,
      form: this.lifeStatus === "undead" ? this.undeadForm : "",
      raceId,
      classId: buildMode === "class" ? String(data.get("class") ?? "").trim() : "",
      level: Number(data.get("level")) || 1,
      creatureType,
      buildMode,
      role: String(data.get("role") ?? "striker"),
      specialPicks,
      diseaseKey: this._diseasePick || String(data.get("disease") ?? "")
    });

    await this.close();
    await finalizer.finalize();
  }
}
