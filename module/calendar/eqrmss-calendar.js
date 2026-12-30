// ============================================================
// EQRMSS Calendar — Norrath Reforged / Starpyre calendar
// Ruled 2026-12-21: canon 1,680-day year kept; ages counted in
// years, Norrathians age slowly; campaign opens 1 Blossoming,
// Year of Xegony, Year 1 of the Compact (epoch = founding of
// the Crescent Compact; day 1 = 1 Deepice, Year 1).
//
// Pure date logic has no Foundry dependencies and is unit
// tested by tools/calendar-harness.mjs. Foundry binding:
// registerEQRMSSCalendar() registers world settings and
// publishes game.eqrmss.calendar.
// ============================================================

export const DAYS_PER_TENDAY = 10;
export const TENDAYS_PER_MONTH = 14;
export const DAYS_PER_MONTH = DAYS_PER_TENDAY * TENDAYS_PER_MONTH; // 140
export const MONTHS_PER_YEAR = 12;
export const DAYS_PER_YEAR = DAYS_PER_MONTH * MONTHS_PER_YEAR;     // 1680

export const DAY_NAMES = [
  "Feastday", "Darkday", "Burnday", "Soulday", "Windday",
  "Steelday", "Spryday", "Moorday", "Brewday", "Mirthday"
];

export const MONTHS = [
  { name: "Deepice",     season: "Decay"   },
  { name: "Grayeven",    season: "Decay"   },
  { name: "Stargazing",  season: "Growth"  },
  { name: "Weeping",     season: "Growth"  },
  { name: "Blossoming",  season: "Growth"  },
  { name: "Oceansfull",  season: "Growth"  },
  { name: "Scorchedsky", season: "Harvest" },
  { name: "Warmstill",   season: "Harvest" },
  { name: "Busheldown",  season: "Harvest" },
  { name: "Lastleaf",    season: "Harvest" },
  { name: "Firstchill",  season: "Decay"   },
  { name: "Deadening",   season: "Decay"   }
];

// Four-year elemental quatrain, repeating from Year 1.
export const QUATRAIN = [
  { name: "Year of Xegony",       element: "Air",   resonance: "Sky" },
  { name: "Year of Fennin Ro",    element: "Fire",  resonance: "Doomfire" },
  { name: "Year of the Rathe",    element: "Earth", resonance: "Vegarlson" },
  { name: "Year of the Triumvirate", element: "Water", resonance: "Reef of Coirnav" }
];

// Observances: month index (0-based) + day-of-month range, inclusive.
export const HOLIDAYS = [
  { name: "Ledger Day",        month: 0,  from: 1,   to: 1   },
  { name: "Frostfell",         month: 0,  from: 61,  to: 70  },
  { name: "Erollisi's Day",    month: 1,  from: 71,  to: 80  },
  { name: "Brew Day",          month: 2,  from: 41,  to: 50  },
  { name: "Bristlebane's Day", month: 3,  from: 1,   to: 10  },
  { name: "Dragon Tithe Day",  month: 6,  from: 71,  to: 71  },
  { name: "Nights of the Dead", month: 9, from: 131, to: 140 },
  { name: "Nights of the Dead", month: 10, from: 1,  to: 70  }
];

// Moons. Luclin: 70-day cycle, full on day-of-month 35 and 105.
// Drinal: 96-day cycle, drifting against the months.
export const MOONS = [
  { name: "Luclin", cycle: 70, fullAt: 35 },
  { name: "Drinal", cycle: 96, fullAt: 48 }
];

const PHASE_NAMES = [
  "New", "Waxing Crescent", "First Quarter", "Waxing Gibbous",
  "Full", "Waning Gibbous", "Last Quarter", "Waning Crescent"
];

function moonPhase(moon, dayNumber) {
  const age = (((dayNumber - moon.fullAt) % moon.cycle) + moon.cycle) % moon.cycle;
  const frac = age / moon.cycle; // 0 = full
  const idx = Math.round(((frac + 0.5) % 1) * 8) % 8;
  return { name: moon.name, age, cycle: moon.cycle, phase: PHASE_NAMES[idx], full: age === 0 };
}

/**
 * Convert an absolute day number (1 = 1 Deepice, Year 1 of the Compact)
 * to a calendar date.
 */
export function dateFromDayNumber(dayNumber) {
  const n = Math.max(1, Math.floor(dayNumber));
  const zero = n - 1;
  const year = Math.floor(zero / DAYS_PER_YEAR) + 1;
  const dayOfYear = (zero % DAYS_PER_YEAR) + 1;
  const monthIndex = Math.floor((dayOfYear - 1) / DAYS_PER_MONTH);
  const dayOfMonth = ((dayOfYear - 1) % DAYS_PER_MONTH) + 1;
  const month = MONTHS[monthIndex];
  const quatrain = QUATRAIN[(year - 1) % QUATRAIN.length];
  const moons = MOONS.map(m => moonPhase(m, n));
  return {
    dayNumber: n,
    year,
    quatrain: quatrain.name,
    element: quatrain.element,
    resonance: quatrain.resonance,
    monthIndex,
    month: month.name,
    season: month.season,
    dayOfMonth,
    dayOfYear,
    tenday: Math.floor((dayOfMonth - 1) / DAYS_PER_TENDAY) + 1,
    dayName: DAY_NAMES[(dayOfMonth - 1) % DAYS_PER_TENDAY],
    moons,
    doubleBright: moons.every(m => m.full),
    holidays: HOLIDAYS
      .filter(h => h.month === monthIndex && dayOfMonth >= h.from && dayOfMonth <= h.to)
      .map(h => h.name)
  };
}

/** Inverse of dateFromDayNumber. monthIndex is 0-based. */
export function dayNumberFromDate({ year = 1, monthIndex = 0, dayOfMonth = 1 } = {}) {
  const y = Math.max(1, Math.floor(year));
  const m = Math.min(MONTHS_PER_YEAR - 1, Math.max(0, Math.floor(monthIndex)));
  const d = Math.min(DAYS_PER_MONTH, Math.max(1, Math.floor(dayOfMonth)));
  return (y - 1) * DAYS_PER_YEAR + m * DAYS_PER_MONTH + d;
}

/** Campaign opening: 1 Blossoming, Year of Xegony, Year 1 of the Compact. */
export const CAMPAIGN_START_DAY = dayNumberFromDate({ year: 1, monthIndex: 4, dayOfMonth: 1 }); // 561

export function formatDate(date, { short = false } = {}) {
  const base = `${date.dayOfMonth} ${date.month}`;
  if (short) return `${base}, ${date.quatrain.replace("Year of ", "")}`;
  return `${base}, ${date.quatrain}, Year ${date.year} of the Compact`;
}

/** Pure clock math: advance fractional hour, report midnight crossings. */
export function advanceClock(hour, deltaHours) {
  const start = Number.isFinite(Number(hour)) ? Number(hour) : 8;
  const total = start + (Number(deltaHours) || 0);
  const days = Math.floor(total / 24);
  const next = ((total % 24) + 24) % 24;
  return { hour: next, days };
}

/** Pure: "8:00", "13:30", "0:05" from a fractional hour. */
export function formatHour(hour) {
  const h = ((Number(hour) || 0) % 24 + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60 + 1e-9);
  return `${hh}:${String(mm).padStart(2, "0")}`;
}

export function describeDate(date) {
  const bits = [
    `${formatDate(date)} (${date.dayName}, ${date.season})`,
    date.moons.map(m => `${m.name}: ${m.phase}`).join(" · ")
  ];
  if (date.doubleBright) bits.push("Double Bright — planar resonances flare.");
  if (date.holidays.length) bits.push(`Observance: ${[...new Set(date.holidays)].join(", ")}`);
  return bits.join("\n");
}

// ============================================================
// Foundry binding
// ============================================================

export function registerEQRMSSCalendar() {
  game.settings.register("eqrmss", "calendarDay", {
    name: "Calendar Day (absolute)",
    hint: "Current day number in the Reforged calendar. Day 1 = 1 Deepice, Year 1 of the Compact; campaign start (1 Blossoming) = 561.",
    scope: "world",
    config: false,
    type: Number,
    default: CAMPAIGN_START_DAY
  });

  // Hour-of-day clock (rest system, ruled 2026-12-29): fractional
  // hours allowed (30-minute short rest = +0.5). Rests advance it;
  // crossing midnight rolls calendarDay.
  game.settings.register("eqrmss", "calendarHour", {
    name: "Calendar Hour (0-24)",
    hint: "Current hour of day in the Reforged calendar. Advanced by GM-declared rests and the GM Screen Rest tab controls.",
    scope: "world",
    config: false,
    type: Number,
    default: 8
  });

  game.settings.register("eqrmss", "calendarShowChip", {
    name: "Show Calendar Chip",
    hint: "Show the current in-world date as a chip at the bottom of the screen. Click it for details (GM: opens the calendar dialog).",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => renderCalendarChip()
  });

  game.settings.register("eqrmss", "calendarAnnounce", {
    name: "Announce Calendar Changes",
    hint: "Post a chat message when the GM advances or sets the calendar date.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  const api = {
    DAYS_PER_YEAR, DAYS_PER_MONTH, MONTHS, DAY_NAMES, QUATRAIN, HOLIDAYS, MOONS,
    CAMPAIGN_START_DAY,
    dateFromDayNumber, dayNumberFromDate, formatDate, describeDate,

    /** Current in-world date. */
    today() {
      return dateFromDayNumber(game.settings.get("eqrmss", "calendarDay"));
    },

    /** Current hour of day (fractional, 0-24). */
    hour() {
      const h = Number(game.settings.get("eqrmss", "calendarHour"));
      return Number.isFinite(h) ? ((h % 24) + 24) % 24 : 8;
    },

    formatHour,

    /**
     * Advance the hour clock; midnight crossings roll calendarDay
     * forward. GM only. Returns {hour, days}.
     */
    async advanceHours(deltaHours, { announce = false } = {}) {
      if (!game.user.isGM) {
        ui.notifications.warn("EQRMSS Calendar | Only the GM can advance the clock.");
        return { hour: api.hour(), days: 0 };
      }
      const res = advanceClock(api.hour(), deltaHours);
      await game.settings.set("eqrmss", "calendarHour", res.hour);
      if (res.days !== 0) await api.advance(res.days, { announce });
      else renderCalendarChip();
      return res;
    },

    /** Advance (or rewind, negative) the calendar. GM only. */
    async advance(days = 1, { announce = null } = {}) {
      if (!game.user.isGM) {
        ui.notifications.warn("EQRMSS Calendar | Only the GM can advance the calendar.");
        return api.today();
      }
      const next = Math.max(1, game.settings.get("eqrmss", "calendarDay") + Math.floor(days));
      await game.settings.set("eqrmss", "calendarDay", next);
      const date = dateFromDayNumber(next);
      Hooks.callAll("eqrmssCalendarChanged", date);
      const doAnnounce = announce ?? game.settings.get("eqrmss", "calendarAnnounce");
      if (doAnnounce) {
        await ChatMessage.create({
          speaker: { alias: "Calendar" },
          content: `<p><strong>${formatDate(date)}</strong></p><p>${describeDate(date).split("\n").slice(1).join("<br>")}</p>`
        });
      }
      return date;
    },

    /** Set an absolute date. GM only. monthIndex is 0-based. */
    async setDate({ year, monthIndex, dayOfMonth } = {}, opts = {}) {
      const target = dayNumberFromDate({ year, monthIndex, dayOfMonth });
      const current = game.settings.get("eqrmss", "calendarDay");
      return api.advance(target - current, opts);
    },

    /** GM dialog: advance by tendays/months or jump to a date. */
    async openDialog() {
      if (!game.user.isGM) {
        ui.notifications.info(`EQRMSS Calendar | ${describeDate(api.today())}`);
        return;
      }
      const today = api.today();
      const monthOptions = MONTHS.map((m, i) =>
        `<option value="${i}" ${i === today.monthIndex ? "selected" : ""}>${m.name} (${m.season})</option>`).join("");
      const content = `
        <p><strong>${formatDate(today)}</strong><br>${describeDate(today).split("\n").slice(1).join("<br>")}</p>
        <div class="form-group"><label>Advance days</label>
          <input type="number" name="advance" value="10" step="1"></div>
        <hr>
        <div class="form-group"><label>Set year</label>
          <input type="number" name="year" value="${today.year}" min="1"></div>
        <div class="form-group"><label>Set month</label>
          <select name="month">${monthOptions}</select></div>
        <div class="form-group"><label>Set day</label>
          <input type="number" name="day" value="${today.dayOfMonth}" min="1" max="140"></div>`;
      const result = await foundry.applications.api.DialogV2.prompt({
        window: { title: "EQRMSS Calendar" },
        content,
        ok: {
          label: "Apply",
          callback: (event, button) => {
            const fd = new FormData(button.form);
            return {
              advance: Number(fd.get("advance") ?? 0),
              year: Number(fd.get("year") ?? today.year),
              monthIndex: Number(fd.get("month") ?? today.monthIndex),
              dayOfMonth: Number(fd.get("day") ?? today.dayOfMonth)
            };
          }
        }
      }).catch(() => null);
      if (!result) return;
      const target = dayNumberFromDate(result);
      if (target !== today.dayNumber) {
        await api.setDate(result);
      } else if (result.advance) {
        await api.advance(result.advance);
      }
    }
  };

  game.eqrmss = game.eqrmss || {};
  game.eqrmss.calendar = api;
  console.log(`EQRMSS | Calendar registered — today is ${formatDate(api.today())}`);

  // UI chip: present for everyone, click opens dialog (GM) or info.
  Hooks.once("ready", () => renderCalendarChip());
  Hooks.on("eqrmssCalendarChanged", () => renderCalendarChip());
  Hooks.on("updateSetting", (setting) => {
    if (setting?.key === "eqrmss.calendarDay" || setting?.key === "eqrmss.calendarHour") renderCalendarChip();
  });
  return api;
}

/**
 * Render (or refresh) the persistent date chip at bottom-center,
 * above the hotbar. Parchment styling lives in
 * styles/eqrmss-calendar.css.
 */
export function renderCalendarChip() {
  try {
    const api = game.eqrmss?.calendar;
    if (!api) return;
    let chip = document.querySelector("#eqrmss-calendar-chip");
    if (!game.settings.get("eqrmss", "calendarShowChip")) {
      chip?.remove();
      return;
    }
    const date = api.today();
    if (!chip) {
      chip = document.createElement("button");
      chip.id = "eqrmss-calendar-chip";
      chip.type = "button";
      chip.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        game.eqrmss?.calendar?.openDialog();
      });
      document.body.appendChild(chip);
      console.log("EQRMSS | Calendar chip injected");
    }
    const moons = date.moons.map(m => `${m.name} ${m.phase}`).join(" · ");
    const holiday = date.holidays.length
      ? ` <span class="eqrmss-cal-holiday">${[...new Set(date.holidays)].join(", ")}</span>` : "";
    const bright = date.doubleBright ? ` <span class="eqrmss-cal-bright">Double Bright</span>` : "";
    chip.innerHTML =
      `<i class="fas fa-calendar-alt"></i> <strong>${formatDate(date, { short: true })}</strong>` +
      `<span class="eqrmss-cal-sub">${formatHour(api.hour())} · ${date.dayName} · ${date.season} · ${moons}</span>${holiday}${bright}`;
    chip.title = `${describeDate(date)}\nYear ${date.year} of the Compact — click for ${game.user.isGM ? "calendar controls" : "details"}`;
  } catch (e) {
    console.warn("EQRMSS | Calendar chip render failed", e);
  }
}
