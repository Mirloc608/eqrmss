// ============================================================
// EQRMSS Pet Actor Sheet
// ============================================================

import EQRMSSActorSheet, { promptUndiseaseLevel, promptExposureDisease } from "./eqrmss_actor_sheet.js";
import { diseaseDisplayRow } from "../../diseases/progression.js";
import { levelForXp, xpForLevel } from "../../progression/xp-engine.js";
import { EQRMSSActorTabsHelper } from "./helpers/actor-sheet-tabs.js";
import { dismissPet } from "../../spells/pets/summon-pet.js";
import {
    getPetSlots,
    getSlotForItem,
    equipPetItem,
    unequipPetItem,
    getPetDefense,
    getPetOB,
    getPetWeapon,
} from "../../spells/pets/pet-equipment.js";
import { PET_ATTACK_TABLES, petAttack, resolvePetTarget } from "../../spells/pets/pet-combat.js";
import { bondBonusesFor, bondBonusesForPet, profileIdForPet } from "../../spells/pets/pet-profile.js";

const { HandlebarsApplicationMixin, DocumentSheetV2 } = foundry.applications.api;

export default class EQRMSSPetSheet extends HandlebarsApplicationMixin(DocumentSheetV2) {

    static DEFAULT_OPTIONS = {
        classes: ["eqrmss", "sheet", "actor", "pet-sheet"],
        position: { width: 560, height: 400 },
        form: {
            closeOnSubmit: false,
            submitOnChange: true
        }
    };

    static PARTS = {
        form: {
            template: "systems/eqrmss/templates/sheets/actors/eqrmss_pet_sheet.html"
        }
    };

    get actor() {
        return this.document;
    }

    async _prepareContext(options) {
        const context = await super._prepareContext(options);
        const system = this.actor.system ?? {};
        const pet = system.pet ?? {};
        const scaling = pet.scaling ?? {};

        // Owner name from flag (summonPet stores flags.eqrmss.ownerId)
        let ownerName = "—";
        try {
            const ownerId = pet.owner ?? this.actor.getFlag("eqrmss", "ownerId");
            const owner = ownerId ? game.actors.get(ownerId) : null;
            if (owner) ownerName = owner.name;
        } catch { /* ignore */ }

        // Pet XP bar (2026-11-06): the growth profile lives on the
        // OWNER (system.petProfiles, keyed by the summon spell's
        // pet key — per-tier since 2026-12-03); combat pets only —
        // familiars do not grow. Level mirrors the owner's XP
        // curve, capped at the owner's level.
        let petXp = null;
        let petBond = null;
        if (pet.petType === "combat") {
            try {
                const ownerId = pet.owner ?? this.actor.getFlag("eqrmss", "ownerId");
                const owner = ownerId ? game.actors.get(ownerId) : null;
                const profileId = profileIdForPet(this.actor);
                const prof = owner?.system?.petProfiles?.[profileId];
                if (owner && prof) {
                    const xp = Math.max(0, Math.floor(Number(prof.xp) || 0));
                    const lvl = Math.max(1, Math.min(levelForXp(xp),
                        Number(owner.system?.attributes?.level?.value) || 1));
                    const cur = xpForLevel(lvl);
                    const next = xpForLevel(lvl + 1);
                    petXp = {
                        xp,
                        level: lvl,
                        next,
                        pct: next > cur
                            ? Math.max(0, Math.min(100, Math.round((xp - cur) / (next - cur) * 100)))
                            : 100,
                    };
                    // Pet Bonding Stage 2 (2026-12-02): the bond
                    // line under the XP bar — tier derived from
                    // points, buffs listed in one line (plan
                    // display rule, David 2026-11-07).
                    const bb = bondBonusesFor(prof);
                    const roman = ["", "I", "II", "III", "IV"][bb.tier] ?? "";
                    const line = bb.tier === 0
                        ? `Unbonded (${bb.bond} pts — Tier I at ${bb.nextAt})`
                        : bb.nextAt != null
                            ? `Tier ${roman} — ${bb.name} (${bb.bond} pts, next tier at ${bb.nextAt})`
                            : `Tier ${roman} — ${bb.name} (${bb.bond} pts — bond complete)`;
                    const buffParts = [];
                    if (bb.db > 0) buffParts.push(`+${bb.db} DB`);
                    if (bb.ob > 0) buffParts.push(`+${bb.ob} OB`);
                    if (bb.resist > 0) buffParts.push(`+${bb.resist} all resists`);
                    if (bb.tier >= 4) buffParts.push("Shared senses: owner +5 Perception while this pet is out");
                    petBond = {
                        bond: bb.bond,
                        tier: bb.tier,
                        line,
                        buffs: buffParts.join(" · "),
                    };
                }
            } catch { /* ignore */ }
        }

        const hitsMax = Number(system.hits?.max) || 0;
        const hitsTaken = Number(system.hits?.value) || 0;

        // Buffs & Debuffs (2026-10-08): same sources as the PC Status
        // tab — ActiveEffects + timed spellEffects + DoTs. Read-only
        // display (no dismiss buttons on the pet sheet).
        const buffs = [];
        const debuffs = [];
        for (const effect of this.actor?.effects ?? []) {
            if (effect.disabled) continue;
            const entry = { name: effect.name ?? "Unnamed Effect" };
            if (effect.flags?.eqrmss?.category === "debuff") debuffs.push(entry);
            else buffs.push(entry);
        }
        const timed = system.status?.spellEffects;
        if (Array.isArray(timed)) {
            for (const e of timed) {
                const label = e?.name ?? e?.label ?? "Timed Effect";
                const rounds = Number(e?.roundsLeft ?? e?.rounds ?? 0);
                const roundsTxt = rounds > 0 ? ` (${rounds} rounds)` : "";
                const entry = { name: `${label}${roundsTxt}` };
                if (e?.category === "debuff") debuffs.push(entry);
                else buffs.push(entry);
            }
        }
        const dots = system.status?.dots;
        if (Array.isArray(dots)) {
            for (const d of dots) {
                const dmg = d?.max ?? d?.min ?? 0;
                const rounds = Number(d?.roundsLeft ?? 0);
                debuffs.push({ name: `${d?.name ?? "Damage over time"} (${dmg}/round${rounds > 0 ? `, ${rounds} rounds` : ""})` });
            }
        }

        // Equipment (2026-10-08): simple slot-based inventory.
        const slots = getPetSlots(this.actor).map((slot) => {
            const equipped = [...(this.actor.items ?? [])].find(
                (i) => i.system?.equipped === true && i.system?.petSlot === slot.id
            ) ?? null;
            return {
                ...slot,
                item: equipped ? { id: equipped.id, name: equipped.name, img: equipped.img } : null,
            };
        });
        const inventory = [...(this.actor.items ?? [])]
            .filter((i) => i.system?.equipped !== true)
            .map((i) => {
                const slot = getSlotForItem(this.actor, i);
                return {
                    id: i.id,
                    name: i.name,
                    img: i.img,
                    type: i.type,
                    slotId: slot?.id ?? null,
                    slotLabel: slot?.label ?? null,
                    canEquip: !!slot,
                };
            });

        // Diseases (Stage 4A, 2026-12-02): pets progress on the
        // world-time hook like any actor, but this sheet builds
        // its own context — mirror the player sheet's rows here.
        // States live on the BASE actor (Stage 2 pattern), so a
        // token pet resolves to it. isGM is set at the ROOT of
        // this context (the pet context has no items.isGM) so
        // the template's {{#if ../isGM}} guard genuinely
        // resolves — the Stage 3 cure-button bug was that guard
        // reading a root isGM the player context never set.
        const diseaseBase = this.actor?.isToken
            ? (globalThis.game?.actors?.get(this.actor?.token?.actorId) ?? this.actor)
            : this.actor;
        const diseaseNow = Number(globalThis.game?.time?.worldTime) || 0;
        const diseases = (Array.isArray(diseaseBase?.system?.status?.diseases)
            ? diseaseBase.system.status.diseases
            : []).map(s => diseaseDisplayRow(s, diseaseNow));

        return {
            ...context,
            actor: this.actor,
            system,
            pet,
            isGM: !!globalThis.game?.user?.isGM,
            diseases,
            ownerName,
            petLevel: Number(system.attributes?.level?.value) || 1,
            petXp,
            petBond,
            // 2026-10-08 (familiars): non-combat pets hide the Combat tab.
            isFamiliar: pet.petType === "familiar",
            hitsTaken,
            hitsMax,
            hitsRemaining: hitsMax - hitsTaken,
            petDefense: getPetDefense(this.actor),
            petOB: getPetOB(this.actor),
            creatureType: system.details?.creatureType ?? pet.family ?? "—",
            buffs,
            debuffs,
            equipSlots: slots,
            equipInventory: inventory,
            attackForms: this._buildAttackForms(scaling, pet),
        };
    }

    /**
     * Build the attack-forms list for the Combat tab: one row for the
     * natural attack plus the equipped weapon (if any). Mirrors the
     * resolution logic in pet-combat.js syntheticPetWeapon() (display only).
     */
    _buildAttackForms(scaling, pet) {
        // 2026-10-08 (familiars): no combat skills — no attack forms.
        if (pet?.petType === "familiar") return [];
        const forms = [];
        const actor = this.actor;
        const family = pet?.family ?? actor?.system?.details?.creatureType ?? "animal";
        const buffs = pet?.buffs ?? {};
        // Mirror syntheticPetWeapon: scaling OB + the live bond OB.
        const ob = (Number(scaling?.ob) || 0) + bondBonusesForPet(actor).ob;
        const critSteps = Number(buffs.critSteps) || 0;
        const bonusAttacks = Number(buffs.bonusAttacks) || 0;
        const isMagical = pet?.isMagical ?? true;

        // Natural attack (family table)
        const tableName = PET_ATTACK_TABLES[family] ?? "Armored Fist";
        const notes = [];
        if (isMagical) notes.push("Magical");
        if (critSteps > 0) notes.push(`Crit +${critSteps}`);
        forms.push({
            name: `${actor?.name ?? "Pet"}'s Attack`,
            kind: "Natural",
            attackKind: "natural",
            ob,
            table: tableName,
            attacks: 1 + bonusAttacks,
            notes: notes.join(", ") || "—",
        });

        // Equipped weapon (pet-equipment.js)
        try {
            const equipped = getPetWeapon(actor);
            if (equipped) {
                const sys = equipped.system ?? {};
                const bonuses = sys.bonuses ?? {};
                const wNotes = [];
                if (isMagical) wNotes.push("Magical");
                if (critSteps > 0) wNotes.push(`Crit +${critSteps}`);
                if (Number(bonuses.damageBonus)) wNotes.push(`Dmg +${bonuses.damageBonus}`);
                forms.push({
                    name: equipped.name ?? "Weapon",
                    kind: "Weapon",
                    attackKind: "weapon",
                    ob: ob + (Number(bonuses.attackBonus) || 0),
                    table: sys.attackTable ?? tableName,
                    attacks: 1 + bonusAttacks,
                    notes: wNotes.join(", ") || "—",
                });
            }
        } catch { /* display-only; ignore */ }

        return forms;
    }

    async _onRender(context, options) {
        await super._onRender(context, options);

        // Tabs (2026-10-08): the pet sheet extends DocumentSheetV2 directly
        // (not EQRMSSActorSheet), so the shared tabs helper must be wired
        // here explicitly. Without this, tab clicks are never bound.
        try {
            new EQRMSSActorTabsHelper(this).activate();
        } catch (err) {
            console.warn("EQRMSS | pet sheet tabs failed:", err);
        }

        const html = this.element;
        const actor = this.actor;

        // Command buttons: Attack / Guard / Follow
        html.querySelectorAll(".pet-command").forEach(el => el.addEventListener("click", async ev => {
            ev.preventDefault();
            // 2026-10-08 (familiars): no stance controls.
            if (actor?.system?.pet?.petType === "familiar") return;
            const command = el.dataset.command;
            if (!command) return;
            try {
                await actor.update({ "system.pet.command": command });
                ui.notifications.info(`${actor.name} commanded to ${command}.`);
            } catch (err) {
                console.warn("EQRMSS | pet command failed:", err);
                ui.notifications.warn(`Could not command ${actor.name}.`);
            }
        }));

        // Dismiss button: delete the pet actor and its tokens
        html.querySelectorAll(".pet-dismiss").forEach(el => el.addEventListener("click", async ev => {
            ev.preventDefault();
            const confirmed = await foundry.applications.api.DialogV2.confirm({
                window: { title: "Dismiss Pet" },
                content: `<p>Dismiss <strong>${actor.name}</strong>? This cannot be undone.</p>`
            });
            if (!confirmed) return;
            try {
                const petName = actor.name;
                await dismissPet(actor, "has been dismissed");
                ui.notifications.info(`${petName} dismissed.`);
            } catch (err) {
                console.warn("EQRMSS | pet dismiss failed:", err);
                ui.notifications.warn(`Could not dismiss ${actor.name}.`);
            }
        }));

        // Attack buttons (Combat tab): roll the selected attack form.
        // Target: the user's currently targeted token first; otherwise
        // fall back to command-based resolution (attack → owner's target /
        // nearest hostile, guard → biggest threat).
        html.querySelectorAll(".pet-attack-btn").forEach(el => el.addEventListener("click", async ev => {
            ev.preventDefault();
            // 2026-10-08 (familiars): no combat skills.
            if (actor?.system?.pet?.petType === "familiar") {
                ui.notifications?.warn(`${actor.name} is a familiar and cannot attack.`);
                return;
            }
            const attackKind = el.dataset.attackKind ?? "natural";
            let targetActor = null;
            try {
                const targeted = [...(globalThis.game?.user?.targets ?? [])][0] ?? null;
                if (targeted?.actor && !targeted.actor.system?.status?.dead) targetActor = targeted.actor;
            } catch { /* ignore */ }
            if (!targetActor) {
                try {
                    const ownerId = actor.system?.pet?.owner ?? actor.getFlag("eqrmss", "ownerId");
                    const owner = ownerId ? globalThis.game?.actors?.get(ownerId) : null;
                    targetActor = resolvePetTarget(actor, owner, null);
                } catch { /* ignore */ }
            }
            if (!targetActor) {
                ui.notifications?.warn(`${actor.name} has no target — target a token first or set stance to Attack.`);
                return;
            }
            try {
                await petAttack(actor, targetActor, attackKind);
            } catch (err) {
                console.warn("EQRMSS | pet attack button failed:", err);
                ui.notifications?.warn(`Could not attack with ${actor.name}.`);
            }
        }));

        // Equipment: equip / unequip buttons
        html.querySelectorAll(".pet-equip").forEach(el => el.addEventListener("click", async ev => {
            ev.preventDefault();
            const itemId = el.dataset.itemId;
            const slotId = el.dataset.slotId || null;
            if (!itemId) return;
            await equipPetItem(actor, itemId, slotId);
        }));
        html.querySelectorAll(".pet-unequip").forEach(el => el.addEventListener("click", async ev => {
            ev.preventDefault();
            const itemId = el.dataset.itemId;
            if (!itemId) return;
            await unequipPetItem(actor, itemId);
        }));

        // Diseases (Stage 4A): this sheet does NOT inherit the
        // base actor sheet's _onRender, so the GM treatment
        // handlers are wired here with the same shapes (care
        // select, Cure Disease grades, Undisease). States live
        // on the base actor — resolve it like the base sheet.
        const diseaseBaseActor = () => actor?.isToken
            ? (globalThis.game?.actors?.get(actor?.token?.actorId) ?? actor)
            : actor;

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

        // Disease exposure (Stage 4D): same GM-invoked
        // environmental exposure as the base sheet — pick
        // from the catalog's environmental diseases, then
        // applyExposure rolls the Disease RR for this pet.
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

        // Drag & drop: drop an Item onto the sheet to add it to the pet
        if (!this._petDropBound) {
            html.addEventListener("dragover", ev => ev.preventDefault());
            html.addEventListener("drop", ev => this._onPetDrop(ev));
            this._petDropBound = true;
        }
    }

    async _onPetDrop(event) {
        event.preventDefault();
        const actor = this.document;
        if (!actor) return;
        try {
            const dt = event.dataTransfer;
            const raw = dt?.getData("text/plain") ?? "";
            if (!raw) return;
            const data = JSON.parse(raw);
            if (data?.type !== "Item" || !data?.uuid) return;
            const item = await fromUuid(data.uuid);
            if (!item) return;
            // Copy onto the pet (don't move from another actor)
            if (item.parent !== actor) {
                const itemData = item.toObject();
                await actor.createEmbeddedDocuments("Item", [itemData]);
                ui.notifications.info(`${item.name} added to ${actor.name}.`);
            }
        } catch (err) {
            console.warn("EQRMSS | pet drop failed:", err);
        }
    }
}
