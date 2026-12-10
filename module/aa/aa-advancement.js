// ============================================================
// EQRMSS AA Advancement
//
// Alternate Advancement purchased with AA points (real-EQ style).
//
// - AA points are an actor currency: system.aa.points (unspent),
//   system.aa.spent (lifetime), system.aa.abilities [{id, rank}].
// - Points are granted by the GM (sheet control + game.eqrmss.aa API).
//   Future earn sources (AA XP conversion) can call grantPoints.
// - purchaseRank() validates class, level, prerequisites, max rank,
//   and affordability, then deducts points and records the rank.
//
// AA definitions come from the runtime AA catalog
// (game.eqrmss.aas.byId), already expansion-gated by the AA loader.
//
// Foundry VTT V13 / V14 Compatible
// ============================================================

const AA_STATE_DEFAULTS = {
    points: 0,
    spent: 0,
    abilities: []
};

export class EQRMSSAAAdvancement {

    // ========================================================
    // STATE
    // ========================================================

    static getAAState(actor) {
        const s = actor?.system?.aa ?? {};
        return {
            points: Math.max(0, Math.floor(Number(s.points) || 0)),
            spent: Math.max(0, Math.floor(Number(s.spent) || 0)),
            abilities: Array.isArray(s.abilities)
                ? s.abilities
                      .filter(a => a && typeof a.id === "string")
                      .map(a => ({ id: a.id, rank: Math.max(0, Math.floor(Number(a.rank) || 0)) }))
                : []
        };
    }

    static getPurchasedRank(actor, aaId) {
        const entry = this.getAAState(actor).abilities.find(a => a.id === aaId);
        return entry ? entry.rank : 0;
    }

    // ========================================================
    // CATALOG
    // ========================================================

    static getAADef(aaId) {
        return game?.eqrmss?.aas?.byId?.[aaId] ?? null;
    }

    static getProfession(actor) {
        return (
            actor?.system?.fixed_info?.profession ??
            actor?.system?.origin?.classId ??
            null
        );
    }

    static getLevel(actor) {
        return (
            Math.floor(Number(
                actor?.system?.attributes?.level?.value ??
                actor?.system?.character?.level ??
                1
            )) || 1
        );
    }

    /**
     * All AAs usable by a profession: class-specific plus general
     * (classes: []). The runtime catalog is already expansion-gated.
     */
    static getClassAAs(profession) {
        const byClass = game?.eqrmss?.aas?.byClass ?? {};
        const specific = profession ? (byClass[profession] ?? []) : [];
        const general = byClass.all ?? [];
        const seen = new Set();
        const out = [];
        for (const aa of [...specific, ...general]) {
            if (!aa?.id || seen.has(aa.id)) continue;
            seen.add(aa.id);
            out.push(aa);
        }
        return out;
    }

    // ========================================================
    // DISPLAY GROUPING (AA tab, mirrors the spell tab's
    // functional categories: collapsible groups, numbered rows)
    // ========================================================

    /**
     * AA tab display groups, in presentation order. Assignment is
     * first-match-wins via getAADisplayGroup(); empty groups are
     * omitted from the sheet.
     */
    static AA_DISPLAY_GROUPS = [
        "General",
        "Archetype",
        "Class",
        "Special",
        "Focus",
        "Clickies",
        "Tradeskill"
    ];

    /**
     * Assign an AA definition to one display group.
     * - Tradeskill: tradeskill-skill AAs (any category).
     * - Focus: spell-focus AAs, matched by name.
     * - Clickies: activated AAs with a direct "Cast:" effect line
     *   (proc lines like "Cast: X on Spell Use" do not count).
     * - Special: mercenary AAs (special-purpose, non-player).
     * - General / Archetype / Class: by data category.
     */
    static getAADisplayGroup(def) {
        const sys = def?.system ?? {};
        const name = def?.name ?? "";
        if (/alchemy|baking|blacksmith|brew|fletch|jewel|pottery|tailor|tinker|salvage|research/i.test(name))
            return "Tradeskill";
        if (/focus/i.test(name)) return "Focus";
        const fxLines = (sys.ranks ?? []).flatMap(r =>
            Array.isArray(r?.effects) ? r.effects : []
        );
        const isClicky = (sys.activation === "activated") &&
            fxLines.some(l => /^Cast: /i.test(l) && !/on Spell Use/i.test(l));
        if (isClicky) return "Clickies";
        if ((sys.category ?? "") === "mercenary") return "Special";
        const cat = (sys.category ?? "").toLowerCase();
        if (cat === "archetype") return "Archetype";
        if (cat === "class") return "Class";
        return "General";
    }

    // ========================================================
    // ELIGIBILITY
    // ========================================================

    static checkEligibility(actor, aaDef) {
        if (!aaDef) return { ok: false, reason: "Unknown AA." };

        const sys = aaDef.system ?? {};
        const profession = this.getProfession(actor);
        const classes = sys.classes ?? [];

        if (classes.length > 0 && profession && !classes.includes(profession)) {
            return { ok: false, reason: "Not available to your class." };
        }

        const level = this.getLevel(actor);
        const levelRequired = Number(sys.levelRequired ?? 1);
        if (level < levelRequired) {
            return { ok: false, reason: `Requires level ${levelRequired}.` };
        }

        // Prerequisites: supports "aa-id" or { id, rank }. Current
        // dataset has none; handled defensively for future data.
        for (const pre of sys.prerequisites ?? []) {
            const preId = typeof pre === "string" ? pre : pre?.id;
            const preRank = typeof pre === "object" ? Math.max(1, Math.floor(Number(pre.rank) || 1)) : 1;
            if (!preId || this.getPurchasedRank(actor, preId) < preRank) {
                return { ok: false, reason: "Missing prerequisite." };
            }
        }

        const currentRank = this.getPurchasedRank(actor, aaDef.id);
        const maxRanks = Math.max(1, Math.floor(Number(sys.maxRanks ?? 1)));
        if (currentRank >= maxRanks) {
            return { ok: false, reason: "Already at max rank." };
        }

        return { ok: true, currentRank, maxRanks };
    }

    /** Cost of the NEXT rank, given the current rank (0-based index).
     * Returns null when no cost is defined; 0 means explicitly free. */
    static getCost(aaDef, currentRank) {
        const costs = aaDef?.system?.costPerRank ?? [];
        if (currentRank >= costs.length) return null;
        const raw = costs[currentRank];
        if (raw == null) return null;
        return Math.max(0, Math.floor(Number(raw) || 0));
    }

    static getAvailableAAs(actor) {
        const profession = this.getProfession(actor);
        const state = this.getAAState(actor);
        const actorLevel = this.getLevel(actor);
        return this.getClassAAs(profession)
            .map(def => {
                const check = this.checkEligibility(actor, def);
                const currentRank = this.getPurchasedRank(actor, def.id);
                const cost = check.ok ? this.getCost(def, check.currentRank) : null;
                // AA descriptions (2026-10-08): pass through for sheet display.
                // nextRank = the rank being purchased (0-indexed by currentRank).
                const ranks = def.system?.ranks ?? [];
                const nextRankDef = ranks[currentRank] ?? null;
                return {
                    id: def.id,
                    name: def.name,
                    category: def.system?.category ?? "",
                    displayGroup: this.getAADisplayGroup(def),
                    levelRequired: Number(def.system?.levelRequired ?? 1),
                    maxRanks: Math.max(1, Math.floor(Number(def.system?.maxRanks ?? 1))),
                    currentRank,
                    cost,
                    eligible: check.ok,
                    affordable: check.ok && cost != null && state.points >= cost,
                    reason: check.reason ?? null,
                    description: def.system?.description ?? "",
                    nextRank: nextRankDef ? {
                        rank: Number(nextRankDef.rank ?? currentRank + 1),
                        description: nextRankDef.description ?? "",
                        effects: Array.isArray(nextRankDef.effects) ? nextRankDef.effects : []
                    } : null
                };
            })
            // Hide AAs above the actor's level (2026-10-08): a level 20
            // should not see 50 level-55 AAs. Purchased AAs stay visible.
            .filter(aa => aa.currentRank > 0 || aa.levelRequired <= actorLevel)
            .sort((a, b) =>
                (a.levelRequired - b.levelRequired) ||
                a.name.localeCompare(b.name)
            );
    }

    static getPurchasedAAs(actor) {
        return this.getAAState(actor).abilities.map(entry => {
            const def = this.getAADef(entry.id);
            // AA descriptions (2026-10-08): rankInfo = current rank's data.
            const ranks = def?.system?.ranks ?? [];
            const rankDef = ranks[Math.max(0, entry.rank - 1)] ?? null;
            return {
                id: entry.id,
                rank: entry.rank,
                name: def?.name ?? entry.id,
                category: def?.system?.category ?? "",
                displayGroup: def ? this.getAADisplayGroup(def) : "General",
                maxRanks: Math.max(1, Math.floor(Number(def?.system?.maxRanks ?? 1))),
                levelRequired: Number(def?.system?.levelRequired ?? 1),
                description: def?.system?.description ?? "",
                activation: def?.system?.activation ?? "passive",
                rankInfo: rankDef ? {
                    rank: Number(rankDef.rank ?? entry.rank),
                    description: rankDef.description ?? "",
                    effects: Array.isArray(rankDef.effects) ? rankDef.effects : []
                } : null
            };
        });
    }

    // ========================================================
    // ECONOMY
    // ========================================================

    /**
     * Grant AA points. Called by the GM sheet control; also the public
     * API for future earn sources (AA XP conversion, quest rewards).
     * Permission is the caller's responsibility.
     */
    /**
     * Auto-grant AA ranks based on character level.
     * For AAs with system.autoGrant=true, grants all ranks whose
     * grantLevel <= actor level. Called on level-up and character creation.
     * @returns {Array} List of {aaId, aaName, rank} granted.
     */
    static async autoGrantRanks(actor) {
        if (!actor) return [];
        // Stage 5: AA catalog is deferred past ready; wait for it so a
        // level-up in the first seconds cannot silently grant nothing.
        try { await game?.eqrmss?.aasReady; } catch (e) { /* fail-soft */ }
        const level = this.getLevel(actor);
        const state = this.getAAState(actor);
        const granted = [];

        // Check all AA definitions for auto-grant
        const allDefs = Object.values(game?.eqrmss?.aas?.byId ?? {});
        for (const def of allDefs) {
            if (!def?.system?.autoGrant) continue;
            const ranks = def.system.ranks ?? [];
            const currentRank = this.getPurchasedRank(actor, def.id);

            // Find highest rank the actor qualifies for
            let targetRank = currentRank;
            for (const r of ranks) {
                const grantLevel = Number(r.grantLevel ?? 999);
                if (grantLevel <= level && r.rank > targetRank) {
                    targetRank = r.rank;
                }
            }

            if (targetRank > currentRank) {
                const abilities = state.abilities.map(a => ({ ...a }));
                const entry = abilities.find(a => a.id === def.id);
                if (entry) entry.rank = targetRank;
                else abilities.push({ id: def.id, rank: targetRank });

                await actor.update({
                    "system.aa": {
                        points: state.points,
                        spent: state.spent,
                        abilities
                    }
                });
                // Refresh state for next iteration
                Object.assign(state, this.getAAState(actor));
                granted.push({ aaId: def.id, aaName: def.name, rank: targetRank });
            }
        }
        return granted;
    }

    static async grantPoints(actor, amount, { reason } = {}) {
        amount = Math.floor(Number(amount));
        if (!actor) return { ok: false, reason: "No actor." };
        if (!Number.isFinite(amount) || amount <= 0) {
            return { ok: false, reason: "Amount must be a positive whole number." };
        }

        const state = this.getAAState(actor);
        const next = {
            points: state.points + amount,
            spent: state.spent,
            abilities: state.abilities
        };

        await actor.update({ "system.aa": next });

        ui.notifications?.info(
            `EQRMSS | Granted ${amount} AA point(s)` +
            (reason ? ` (${reason})` : "") +
            ` to ${actor.name}. Balance: ${next.points}.`
        );
        return { ok: true, points: next.points };
    }

    /**
     * Purchase the next rank of an AA. Validates eligibility and
     * affordability, deducts points, records the rank.
     */
    static async purchaseRank(actor, aaId) {
        if (!actor) return { ok: false, reason: "No actor." };
        // Stage 5: wait for the deferred AA catalog (see autoGrantRanks).
        try { await game?.eqrmss?.aasReady; } catch (e) { /* fail-soft */ }

        const def = this.getAADef(aaId);
        if (!def) {
            const r = { ok: false, reason: "Unknown AA." };
            ui.notifications?.warn(`EQRMSS | ${r.reason}`);
            return r;
        }

        const check = this.checkEligibility(actor, def);
        if (!check.ok) {
            ui.notifications?.warn(`EQRMSS | Cannot purchase ${def.name}: ${check.reason}`);
            return check;
        }

        const cost = this.getCost(def, check.currentRank);
        if (cost == null) {
            const r = { ok: false, reason: "This rank has no defined cost." };
            ui.notifications?.warn(`EQRMSS | ${r.reason}`);
            return r;
        }

        const state = this.getAAState(actor);
        if (state.points < cost) {
            const r = { ok: false, reason: `Needs ${cost} AA points (have ${state.points}).` };
            ui.notifications?.warn(`EQRMSS | ${r.reason}`);
            return r;
        }

        const abilities = state.abilities.map(a => ({ ...a }));
        const entry = abilities.find(a => a.id === aaId);
        if (entry) entry.rank = check.currentRank + 1;
        else abilities.push({ id: aaId, rank: 1 });

        await actor.update({
            "system.aa": {
                points: state.points - cost,
                spent: state.spent + cost,
                abilities
            }
        });

        ui.notifications?.info(
            `EQRMSS | ${actor.name} purchased ${def.name} ` +
            `rank ${check.currentRank + 1}/${check.maxRanks} for ${cost} AA point(s).`
        );
        return { ok: true, rank: check.currentRank + 1 };
    }
}

export default EQRMSSAAAdvancement;
