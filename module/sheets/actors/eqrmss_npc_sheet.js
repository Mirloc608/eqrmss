// ============================================================
// EQRMSS NPC Actor Sheet
// Foundry VTT V13 ApplicationV2
// Extends EQRMSSActorSheet
// Ornate NPC sheet: name banner, Hits/AT/DB medallions, conditions,
// attack buttons, combat controls. Drop to equip.
// ============================================================

import EQRMSSActorSheet
    from "./eqrmss_actor_sheet.js";

import { structuralAreasFor, structuralDamageOf, structuralRating } from "../../combat/hit-locations.js";

export default class EQRMSSNPCSheet
    extends EQRMSSActorSheet
{

    static DEFAULT_OPTIONS = {

        classes:[
            "eqrmss",
            "sheet",
            "actor",
            "npc"
        ],

        window:{
            title:
                "EQRMSS NPC Sheet"
        },

        position:{
            width: 560,
            height: 700
        }

    };

    static PARTS = {

        form:{

            template:
            "systems/eqrmss/templates/sheets/actors/eqrmss_npc_sheet.html"

        }

    };

    async _prepareContext(options) {
        const context = await super._prepareContext(options);
        const actor = this.document;
        // Hit Points display = remaining (2026-12-29 ruling); stored
        // system.hits.value is concussion hits TAKEN.
        context.hitsRemaining = (Number(actor.system?.hits?.max) || 0)
            - (Number(actor.system?.hits?.value) || 0);
        // Damage by Location (§4.15): structural damage per body area.
        context.structuralAreas = structuralAreasFor(actor).map(a => {
            const damage = structuralDamageOf(actor, a.key);
            const sr = structuralRating(actor, a.bam);
            return {
                key: a.key, name: a.name, damage,
                srLabel: sr == null ? "—" : String(sr),
                inactive: sr != null && damage >= sr
            };
        });
        return context;
    }

    async _onRender(context, options) {
        await super._onRender(context, options);
        const html = this.element;
        if (!html) return;

        // Force the sheet size on the window element. Foundry restores a
        // saved window position for document sheets, overriding the class
        // default — set the inline height directly so it actually sticks.
        html.style.setProperty("width", "560px", "important");
        html.style.setProperty("height", "700px", "important");
        html.style.setProperty("max-height", "700px", "important");
        requestAnimationFrame(() => {
            try { this.setPosition({ width: 560, height: 700 }); } catch (e) {}
            html.style.setProperty("height", "700px", "important");
        });

        // Hit Points input shows REMAINING; convert back to hits taken
        // for storage (system.hits.value). Unclamped below zero so
        // dying depth stays visible/editable.
        html.querySelectorAll(".npc-hits-input").forEach(el => el.addEventListener("change", ev => {
            const remaining = Number(ev.currentTarget.value);
            if (!Number.isFinite(remaining)) return;
            const max = Number(this.actor.system?.hits?.max) || 0;
            this.actor.update({ "system.hits.value": max - remaining });
        }));

        html.querySelectorAll(".attack-roll").forEach(el => el.addEventListener("click", ev => {
            ev.preventDefault();
            this._onAttackRoll(ev.currentTarget.dataset.itemId);
        }));

        html.querySelectorAll(".parry-declare").forEach(el => el.addEventListener("click", ev => {
            ev.preventDefault();
            this._onParryDeclare(ev.currentTarget.dataset.itemId);
        }));

        html.querySelectorAll(".missile-parry-declare").forEach(el => el.addEventListener("click", ev => {
            ev.preventDefault();
            this._onMissileParryDeclare(ev.currentTarget.dataset.itemId);
        }));

        html.querySelectorAll(".cqc-toggle").forEach(el => el.addEventListener("click", ev => {
            ev.preventDefault();
            this._onCQCToggle();
        }));

        html.querySelectorAll(".cauterize-wound").forEach(el => el.addEventListener("click", ev => {
            ev.preventDefault();
            this._onCauterize();
        }));

        html.querySelectorAll(".stance-select").forEach(el => el.addEventListener("change", ev => {
            this.actor.update({ "system.status.stance": ev.currentTarget.value || "" });
        }));

        html.querySelectorAll(".attack-speed-select").forEach(el => el.addEventListener("change", ev => {
            this.actor.update({ "system.status.attackSpeed": ev.currentTarget.value || "" });
        }));

        html.querySelectorAll(".subdue-toggle").forEach(el => el.addEventListener("change", ev => {
            this.actor.update({ "system.status.subduing": !!ev.currentTarget.checked });
        }));

        html.querySelectorAll(".rac-select").forEach(el => el.addEventListener("change", ev => {
            const key = ev.currentTarget.dataset.key;
            if (!["height", "width", "weaponSpace"].includes(key)) return;
            this.actor.update({ [`system.status.restrictedArea.${key}`]: ev.currentTarget.value || "" });
        }));

        // Situational modifiers (§4.2): declared per combatant.
        html.querySelectorAll(".sit-select").forEach(el => el.addEventListener("change", ev => {
            const key = ev.currentTarget.dataset.key;
            if (!["charge", "ground", "weaponLength", "advance", "foesAlone", "alliesOnFoe"].includes(key)) return;
            this.actor.update({ [`system.status.situational.${key}`]: ev.currentTarget.value || "" });
        }));

        html.querySelectorAll(".sit-check").forEach(el => el.addEventListener("change", ev => {
            const key = ev.currentTarget.dataset.key;
            if (!["opportunity", "unstableGround", "temperature", "brawlScuffle"].includes(key)) return;
            this.actor.update({ [`system.status.situational.${key}`]: !!ev.currentTarget.checked });
        }));

        html.querySelectorAll(".unbalanced-toggle").forEach(el => el.addEventListener("change", ev => {
            this.actor.update({ "system.status.unbalanced": !!ev.currentTarget.checked });
        }));

        // Damage by Location (§4.15): attacker toggle + structural damage edits.
        html.querySelectorAll(".hitloc-toggle").forEach(el => el.addEventListener("change", ev => {
            this.actor.update({ "system.status.useHitLocations": !!ev.currentTarget.checked });
        }));
        html.querySelectorAll(".structural-input").forEach(el => el.addEventListener("change", ev => {
            const key = ev.currentTarget.dataset.key;
            if (!key) return;
            this.actor.update({ [`system.status.structural.${key}`]: Math.max(0, Number(ev.currentTarget.value) || 0) });
        }));

        if (!this._npcDropBound) {
            html.addEventListener("dragover", ev => ev.preventDefault());
            html.addEventListener("drop", ev => this._onDrop(ev));
            this._npcDropBound = true;
        }
    }

    async _onAttackRoll(itemId) {
        const item = this.actor.items.get(itemId);
        if (!item || item.type !== "weapon") {
            ui.notifications.error(`Unknown weapon: ${itemId}`);
            return;
        }
        try {
            const { rollWeaponAttack } = await import("../../combat/combat-rolls.js");
            await rollWeaponAttack(this.actor, item);
        } catch (e) {
            console.error("EQRMSS | NPC attack roll failed", e);
            ui.notifications.error(`Attack roll failed: ${e.message}`);
        }
    }

    async _onParryDeclare(itemId) {
        const item = this.actor.items.get(itemId);
        if (!item || item.type !== "weapon") {
            ui.notifications.error(`Unknown weapon: ${itemId}`);
            return;
        }
        try {
            const { declareParry } = await import("../../combat/crit-conditions.js");
            await declareParry(this.actor, item);
        } catch (e) {
            console.error("EQRMSS | NPC parry declaration failed", e);
            ui.notifications.error(`Parry declaration failed: ${e.message}`);
        }
    }

    async _onMissileParryDeclare(itemId) {
        const item = this.actor.items.get(itemId);
        if (!item || item.type !== "weapon") {
            ui.notifications.error(`Unknown weapon: ${itemId}`);
            return;
        }
        try {
            const { declareMissileParry } = await import("../../combat/crit-conditions.js");
            await declareMissileParry(this.actor, item);
        } catch (e) {
            console.error("EQRMSS | NPC missile parry declaration failed", e);
            ui.notifications.error(`Missile parry declaration failed: ${e.message}`);
        }
    }

    async _onCQCToggle() {
        try {
            const { declareCloseQuarters } = await import("../../combat/crit-conditions.js");
            await declareCloseQuarters(this.actor);
        } catch (e) {
            console.error("EQRMSS | NPC close-quarters toggle failed", e);
            ui.notifications.error(`Close-quarters toggle failed: ${e.message}`);
        }
    }

    async _onCauterize() {
        try {
            const { cauterizeWound } = await import("../../combat/cauterize.js");
            await cauterizeWound(this.actor);
        } catch (e) {
            console.error("EQRMSS | NPC cauterize failed", e);
            ui.notifications.error(`Cauterize failed: ${e.message}`);
        }
    }

    async _onDrop(event) {
        event.preventDefault();
        const actor = this.document;
        if (!actor) return;
        try {
            const data = this._getDropData(event);
            if (!data || data.type !== "Item") return;
            const item = await fromUuid(data.uuid);
            if (!item || item.parent === actor) return;
            const itemData = item.toObject();
            if (itemData.type === "weapon" || itemData.type === "armor" || itemData.type === "shield") {
                itemData.system.equipped = true;
            }
            await actor.createEmbeddedDocuments("Item", [itemData]);
            ui.notifications.info(`${item.name} equipped.`);
        } catch (err) {
            console.error("EQRMSS | NPC drop failed", err);
        }
    }

    _getDropData(event) {
        try {
            const te = foundry?.applications?.ux?.TextEditor?.implementation;
            if (te?.getDragEventData) return te.getDragEventData(event);
        } catch (err) {}
        try {
            if (typeof TextEditor !== "undefined" && TextEditor?.getDragEventData) {
                return TextEditor.getDragEventData(event);
            }
        } catch (err) {}
        try {
            const raw = event?.dataTransfer?.getData("text/plain");
            if (raw) return JSON.parse(raw);
        } catch (err) {}
        return null;
    }

}
