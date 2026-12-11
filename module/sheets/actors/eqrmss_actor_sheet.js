// ============================================================
// EQRMSS Actor Sheet
// Foundry VTT V13 / V14
//
// ApplicationV2 DocumentSheet
//
// Responsibilities:
// - Sheet lifecycle
// - Helper initialization
// - Context pipeline
// - Template rendering
//
// Gameplay logic delegated to helpers.
// ============================================================

import { EQRMSSActorContextHelper } from "./helpers/actor-sheet-context.js";
import { EQRMSSActorTabsHelper } from "./helpers/actor-sheet-tabs.js";
import { EQRMSSActorInventoryHelper } from "./helpers/actor-sheet-inventory.js";
import { EQRMSSActorSkillsHelper } from "./helpers/actor-sheet-skills.js";
import { EQRMSSActorSpellsHelper } from "./helpers/actor-sheet-spells.js";
import { EQRMSSActorBardHelper } from "./helpers/actor-sheet-bard.js";
import { EQRMSSActorSignatureHelper } from "./helpers/actor-sheet-signature.js";
import { EQRMSSActorBandolierHelper } from "./helpers/actor-sheet-bandolier.js";
import { EQRMSSActorProgressionHelper } from "./helpers/actor-sheet-progression.js";
import { getItemEffect } from "../../data/item-effects/item-effect-loader.js";

// Ensure required Handlebars helpers exist (fallback)
if (typeof Handlebars !== "undefined") {
  if (!Handlebars.helpers?.add) Handlebars.registerHelper("add", (a,b)=>(Number(a)||0)+(Number(b)||0));
  if (!Handlebars.helpers?.keys) Handlebars.registerHelper("keys", (obj)=>Object.keys(obj||{}));
  // Resolve an item-effect id to its display name for item hover cards.
  if (!Handlebars.helpers?.itemEffectName) Handlebars.registerHelper("itemEffectName", (id)=>getItemEffect(id)?.name ?? id);
}

const { DocumentSheetV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Undisease caster-level prompt (Stage 3 disease treatment).
 * Follows the cauterize prompt pattern: DialogV2.input with a
 * JSON-string return; null when the GM cancels or no dialog
 * API is available.
 */
export async function promptUndiseaseLevel() {
    const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
    const promptFn = DialogV2?.input ?? DialogV2?.prompt;
    if (!promptFn) return null;
    try {
        const result = await promptFn.call(DialogV2, {
            window: { title: "Undisease" },
            content: `
                <div class="form-group">
                    <label>Caster level</label>
                    <input type="number" name="casterLevel" value="5" min="1" step="1">
                </div>
                <p class="hint">Undisease rolls the Disease RR (caster level vs disease level); on a success it strips counters = caster level x 3 + margin tier. Level 16+ strips all counters.</p>`,
            ok: {
                label: "Cast Undisease",
                callback: (event, button, dialog) => {
                    const form = dialog?.element ?? button?.form;
                    const input = form?.querySelector?.('input[name="casterLevel"]');
                    return JSON.stringify({ casterLevel: Math.max(1, Math.floor(Number(input?.value) || 1)) });
                }
            }
        });
        if (result == null) return null;
        return JSON.parse(result).casterLevel ?? null;
    } catch (e) {
        console.warn("EQRMSS | Undisease prompt failed", e);
        return null;
    }
}

/**
 * Prompt the GM to pick an environmental disease for an
 * exposure (Stage 4D, 2026-12-02). Follows the Undisease
 * prompt pattern above (DialogV2.input). `options` are
 * catalog records from exposure.js environmentalDiseases()
 * — the set is derived from the records' own vectorKind
 * data, never hand-listed here. Returns the picked disease
 * key, or null on cancel / no dialog API / no options.
 */
export async function promptExposureDisease(options) {
    const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
    const promptFn = DialogV2?.input ?? DialogV2?.prompt;
    if (!promptFn || !Array.isArray(options) || !options.length) return null;
    const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
    try {
        const result = await promptFn.call(DialogV2, {
            window: { title: "Expose to Disease" },
            content: `
                <div class="form-group">
                    <label>Environmental disease</label>
                    <select name="diseaseKey">
                        ${options.map(r => `<option value="${escHtml(r.key)}">${escHtml(r.name ?? r.key)} (level ${r.level ?? "?"})</option>`).join("")}
                    </select>
                </div>
                <p class="hint">Exposure rolls the Disease RR (disease level vs the victim's level, plus their disease resistance). A failure infects — natural exposures incubate at the disease's listed onset before symptoms manifest. Immune creatures (ghosts, constructs, skeletons and their kin) cannot be infected.</p>`,
            ok: {
                label: "Expose",
                callback: (event, button, dialog) => {
                    const form = dialog?.element ?? button?.form;
                    const select = form?.querySelector?.('select[name="diseaseKey"]');
                    return JSON.stringify({ diseaseKey: select?.value ?? "" });
                }
            }
        });
        if (result == null) return null;
        return JSON.parse(result).diseaseKey || null;
    } catch (e) {
        console.warn("EQRMSS | exposure prompt failed", e);
        return null;
    }
}

// ============================================================
// ACTOR SHEET
// ============================================================

export default class EQRMSSActorSheet extends HandlebarsApplicationMixin(DocumentSheetV2) {

    constructor(...args) {
        super(...args);

        // Helper modules
        this.contextHelper      = new EQRMSSActorContextHelper(this);
        this.tabsHelper         = new EQRMSSActorTabsHelper(this);
        this.inventoryHelper    = new EQRMSSActorInventoryHelper(this);
        this.skillsHelper       = new EQRMSSActorSkillsHelper(this);
        this.spellsHelper       = new EQRMSSActorSpellsHelper(this);
        this.bardHelper         = new EQRMSSActorBardHelper(this);
        this.signatureHelper    = new EQRMSSActorSignatureHelper(this);
        this.bandolierHelper    = new EQRMSSActorBandolierHelper(this);
        this.progressionHelper  = new EQRMSSActorProgressionHelper(this);
    }

    // ============================================================
    // DOCUMENT
    // ============================================================

    get actor() {
        return this.document;
    }

    // ============================================================
    // APPLICATION OPTIONS
    // ============================================================

    static DEFAULT_OPTIONS = {
        classes: ["eqrmss", "sheet", "actor", "player-sheet"],

        position: {
            width: 1200,
            height: 950
        },

        form: {
            closeOnSubmit: false,
            submitOnChange: true
        },

        actions: {
            levelUp: EQRMSSActorSheet.#onLevelUp,
            syncProgression: EQRMSSActorSheet.#onSyncProgression
        }
    };

    // ============================================================
    // TEMPLATE PARTS
    // ============================================================

    static PARTS = {
        form: {
            template: "systems/eqrmss/templates/sheets/actors/eqrmss_player_sheet.html"
        }
    };

    // ============================================================
    // CONTEXT PIPELINE
    // ============================================================

    async _prepareContext(options) {
        const context = await super._prepareContext(options);
        const prepared = await this.contextHelper.prepare(context);
        // Paw icon visibility: only show when the character has an active pet.
        // (Same ownership query as the paw click handler below.)
        try {
            const actorId = this.actor?.id;
            prepared.hasPet = !!actorId && game.actors.some(a =>
                a?.type === "pet" &&
                (a?.system?.pet?.owner === actorId || a?.getFlag("eqrmss", "ownerId") === actorId)
            );
        } catch (err) { prepared.hasPet = false; }
        return prepared;
    }

    // ============================================================
    // RENDER
    // ============================================================

    async _onRender(context, options) {
        await super._onRender(context, options);

        this.tabsHelper.activate();
        this.inventoryHelper.activate();
        this.skillsHelper.activate();
        this.spellsHelper.activate();
        this.bardHelper.activate();

        // ------------------------------------------------------------
        // PORTRAIT PICKER — click the portrait to choose an image
        // (the template carries data-edit="img" but V2 needs the
        // handler wired explicitly). The header circle shows the
        // actor's token image when one is set (top-down icon,
        // David 2026-12-11), so the picker edits whichever image
        // is displayed: data-portrait-source="token" updates the
        // prototype token texture, otherwise actor.img as before.
        // ------------------------------------------------------------
        try {
            const portrait = this.element?.querySelector("[data-edit='img']");
            if (portrait && !portrait.dataset.eqrmssPortraitWired) {
                portrait.dataset.eqrmssPortraitWired = "1";
                portrait.style.cursor = "pointer";
                const isToken = portrait.dataset.portraitSource === "token";
                portrait.title = isToken
                    ? "Click to change token image"
                    : "Click to change portrait";
                portrait.addEventListener("click", ev => {
                    ev.preventDefault();
                    if (!this.isEditable) return;
                    new foundry.applications.apps.FilePicker.implementation({
                        type: "image",
                        current: isToken
                            ? this.actor?.prototypeToken?.texture?.src
                            : this.actor?.img,
                        callback: async path => {
                            await this.actor?.update(isToken
                                ? { "prototypeToken.texture.src": path }
                                : { img: path });
                        },
                    }).browse();
                });
            }
        } catch (e) {
            console.warn("EQRMSS | portrait picker wiring failed", e);
        }

        // ------------------------------------------------------------
        // PET BUTTON (header) — opens the character's active pet sheet
        // ------------------------------------------------------------
        const html = this.element;
            this.signatureHelper?.activateListeners(html);
            this.bandolierHelper?.activateListeners(html);


        html.querySelectorAll(".pet-manager-open").forEach(el => el.addEventListener("click", ev => {
            ev.preventDefault();
            const pet = game.actors.find(a =>
                a?.type === "pet" &&
                (a?.system?.pet?.owner === this.actor.id || a?.getFlag("eqrmss", "ownerId") === this.actor.id)
            );
            if (pet) pet.sheet.render(true);
            else ui.notifications.info("No active pet.");
        }));

        // ------------------------------------------------------------
        // BUFFS & DEBUFFS (Status tab)
        // ------------------------------------------------------------
        // Name links back to the originating spell; buffs can be
        // dismissed by the player, debuffs only via curative spells.
        html.querySelectorAll(".buff-debuff-open").forEach(el => el.addEventListener("click", async ev => {
            ev.preventDefault();
            const origin = el.dataset.origin;
            if (origin) {
                try {
                    const doc = await fromUuid(origin);
                    if (doc?.sheet) { doc.sheet.render(true); return; }
                } catch (err) { /* fall through to effect sheet */ }
            }
            const effect = this.actor?.effects?.get(el.dataset.effectId);
            effect?.sheet?.render(true);
        }));

        html.querySelectorAll(".buff-remove").forEach(el => el.addEventListener("click", async ev => {
            ev.preventDefault();
            ev.stopPropagation();
            const effect = this.actor?.effects?.get(el.dataset.effectId);
            if (effect) { await effect.delete(); return; }
            const timedId = el.dataset.timedId;
            const timedSource = el.dataset.timedSource;
            const groupId = el.dataset.groupId;
            if (timedId || timedSource || groupId) {
                // Unlinked tokens (2026-10-09): resolve to base actor where
                // spellEffects are stored (matches applyBuff fix).
                const baseActor = this.actor?.isToken
                    ? (globalThis.game?.actors?.get(this.actor?.token?.actorId) ?? this.actor)
                    : this.actor;
                const list = [...(baseActor?.system?.status?.spellEffects ?? [])];
                const kept = list.filter(e => {
                    // Group dismiss (2026-10-07): remove all effects from the
                    // same spell/song, not just the clicked entry.
                    if (groupId) {
                        const eGroup = e?.spellId ?? e?.songId ?? null;
                        if (eGroup && eGroup === groupId) return false;
                    }
                    const id = e?.id ?? e?.name ?? e?.label;
                    if (timedId && id === timedId) return false;
                    // Only use timedSource as fallback when no groupId
                    // (prevents removing all spells when dismissing one).
                    if (!groupId && timedSource && e?.source === timedSource) return false;
                    return true;
                });
                const removed = list.filter(e => !kept.includes(e));
                if (removed.some(e => e?.category === "debuff" && e?.snareValue != null)) {
                    await baseActor.update({ "system.movement.snarePenalty": 0 });
                }
                await baseActor.update({ "system.status.spellEffects": kept });
            }
        }));

        // ------------------------------------------------------------
        // DISEASES (Status tab, Stage 3, 2026-12-02)
        // ------------------------------------------------------------
        // GM treatment surface for the disease rows: standing
        // care select, Cure Disease grades, Undisease. Disease
        // states live on the base actor (Stage 2 pattern), so
        // resolve it the same way the buff-remove handler does.
        const diseaseBaseActor = () => this.actor?.isToken
            ? (globalThis.game?.actors?.get(this.actor?.token?.actorId) ?? this.actor)
            : this.actor;

        html.querySelectorAll(".disease-care-select").forEach(el => el.addEventListener("change", async ev => {
            ev.preventDefault();
            if (!game.user?.isGM) return;
            try {
                const { setDiseaseCare } = await import("../../diseases/progression-hook.js");
                await setDiseaseCare(diseaseBaseActor(), el.dataset.diseaseKey, el.value);
            } catch (e) { console.error("EQRMSS | disease care set failed", e); }
        }));

        html.querySelectorAll(".disease-treat-grade").forEach(el => el.addEventListener("click", async ev => {
            ev.preventDefault();
            ev.stopPropagation();
            if (!game.user?.isGM) return;
            try {
                const { applyDiseaseTreatment } = await import("../../diseases/progression-hook.js");
                const note = await applyDiseaseTreatment(diseaseBaseActor(), el.dataset.diseaseKey, { kind: "grade", grade: el.dataset.grade });
                if (note) ui.notifications?.info(note);
            } catch (e) { console.error("EQRMSS | disease treatment failed", e); }
        }));

        html.querySelectorAll(".disease-treat-undisease").forEach(el => el.addEventListener("click", async ev => {
            ev.preventDefault();
            ev.stopPropagation();
            if (!game.user?.isGM) return;
            const casterLevel = await promptUndiseaseLevel();
            if (casterLevel == null) return;
            try {
                const { applyDiseaseTreatment } = await import("../../diseases/progression-hook.js");
                const note = await applyDiseaseTreatment(diseaseBaseActor(), el.dataset.diseaseKey, { kind: "undisease", casterLevel });
                if (note) ui.notifications?.info(note);
            } catch (e) { console.error("EQRMSS | Undisease failed", e); }
        }));

        // Disease exposure (Stage 4D): the GM invokes an
        // environmental exposure for THIS sheet's actor —
        // pick from the catalog's environmental diseases
        // (derived from the records' vectorKind data), then
        // applyExposure rolls the Disease RR and posts the
        // card. The exported executor is the engine; this
        // button is only its testable surface.
        html.querySelectorAll(".disease-expose").forEach(el => el.addEventListener("click", async ev => {
            ev.preventDefault();
            ev.stopPropagation();
            if (!game.user?.isGM) return;
            try {
                const { diseaseCatalog } = await import("../../diseases/transmission-hook.js");
                const { environmentalDiseases } = await import("../../diseases/exposure.js");
                const catalog = await diseaseCatalog();
                const options = catalog ? environmentalDiseases(catalog) : [];
                if (!options.length) {
                    ui.notifications?.warn("No environmental diseases in the catalog.");
                    return;
                }
                const diseaseKey = await promptExposureDisease(options);
                if (!diseaseKey) return;
                const { applyExposure } = await import("../../diseases/progression-hook.js");
                const note = await applyExposure(diseaseBaseActor(), diseaseKey);
                if (note) ui.notifications?.info(note);
            } catch (e) { console.error("EQRMSS | disease exposure failed", e); }
        }));
    }

    // ============================================================
    // FORM UPDATE
    // ============================================================

    async _onSubmitForm(formConfig, event) {
        await super._onSubmitForm(formConfig, event);
    }

    // ============================================================
    // PROGRESSION ACTIONS (ApplicationV2 Static Handlers)
    // ============================================================

    static async #onLevelUp(event, target) {
        event.preventDefault();
        await this.progressionHelper.levelUp();
    }

    static async #onSyncProgression(event, target) {
        event.preventDefault();
        await this.progressionHelper.syncProgression();
    }

    // ============================================================
    // CLOSE
    // ============================================================

    async _onClose(options) {
        await super._onClose(options);
    }
}
