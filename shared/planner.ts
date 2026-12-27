// The planner's arithmetic: what each trip costs in PTO, whether the year adds
// up, and which dates give the most days at home. Pure functions, no I/O.

import type { CalendarCategory, CalendarEntry, DayMark, DayType, CarriedPto, EarnedPto, EntryUse, Planner, PtoYear, Trip, TripDay, TripPlan } from "./types.ts";

export type { DayType, TripDay };

export const addDays = (date: string, n: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const weekday = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();
export const eachDay = (start: string, end: string): string[] => {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
};

// ---------- Holidays ----------

/** nth weekday of a month (month 1–12); n = -1 for the last one. */
function nth(year: number, month: number, day: number, n: number): string {
  if (n < 0) {
    const last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    return addDays(last, -((weekday(last) - day + 7) % 7));
  }
  const first = `${year}-${String(month).padStart(2, "0")}-01`;
  return addDays(first, ((day - weekday(first) + 7) % 7) + (n - 1) * 7);
}

export const US_HOLIDAYS: { key: string; name: string; on: (year: number) => string }[] = [
  { key: "new-year", name: "New Year's Day", on: (y) => `${y}-01-01` },
  { key: "mlk", name: "MLK Day", on: (y) => nth(y, 1, 1, 3) },
  { key: "presidents", name: "Presidents' Day", on: (y) => nth(y, 2, 1, 3) },
  { key: "memorial", name: "Memorial Day", on: (y) => nth(y, 5, 1, -1) },
  { key: "juneteenth", name: "Juneteenth", on: (y) => `${y}-06-19` },
  { key: "july-4", name: "Independence Day", on: (y) => `${y}-07-04` },
  { key: "labor", name: "Labor Day", on: (y) => nth(y, 9, 1, 1) },
  { key: "columbus", name: "Columbus / Indigenous Peoples' Day", on: (y) => nth(y, 10, 1, 2) },
  { key: "veterans", name: "Veterans Day", on: (y) => `${y}-11-11` },
  { key: "thanksgiving", name: "Thanksgiving", on: (y) => nth(y, 11, 4, 4) },
  { key: "day-after-thanksgiving", name: "Day after Thanksgiving", on: (y) => addDays(nth(y, 11, 4, 4), 1) },
  { key: "christmas-eve", name: "Christmas Eve", on: (y) => `${y}-12-24` },
  { key: "christmas", name: "Christmas Day", on: (y) => `${y}-12-25` },
];

/** Weekend holidays are taken on the nearest weekday: Saturday's on Friday, Sunday's on Monday. */
const observed = (date: string) => addDays(date, weekday(date) === 6 ? -1 : weekday(date) === 0 ? 1 : 0);

const isWeekend = (date: string) => weekday(date) === 0 || weekday(date) === 6;

/** What a new entry in a category starts out using. */
export const defaultUse = (categoryId: string): EntryUse => (categoryId === "wfh" ? "wfh" : categoryId === "holiday" ? "off" : categoryId === "medical" ? "sick" : "none");

export const entryUses = (e: Pick<CalendarEntry, "uses" | "dayOff" | "categoryId">): EntryUse => e.uses ?? (e.dayOff ? (e.categoryId === "medical" ? "sick" : "off") : "none");

/** The days an entry covers. Time off skips the weekends inside it, unless it's only a weekend. */
export function entryDays(e: CalendarEntry): string[] {
  const days = eachDay(e.start, e.end);
  const weekdays = days.filter((d) => !isWeekend(d));
  return entryUses(e) === "none" || !weekdays.length ? days : weekdays;
}

/** Paid holidays as the days you actually get off, date → name. */
export function holidayMap(planner: Planner, years: number[]): Map<string, string> {
  const out = new Map<string, string>();
  // One year either side: a Saturday New Year's Day is observed on December 31.
  for (const year of new Set(years.flatMap((y) => [y - 1, y, y + 1])))
    for (const h of US_HOLIDAYS)
      if (planner.holidays.includes(h.key)) {
        const actual = h.on(year);
        const day = observed(actual);
        const name = day === actual ? h.name : `${h.name} (observed)`;
        // Christmas Eve and an observed Christmas can land on the same day.
        out.set(day, out.has(day) ? `${out.get(day)}, ${name}` : name);
      }
  for (const h of planner.extraHolidays) out.set(h.date, h.name);
  for (const e of planner.entries) if (entryUses(e) === "off") for (const day of entryDays(e)) if (!out.has(day)) out.set(day, e.name);
  return out;
}

export const DEFAULT_PLANNER: Planner = {
  home: "",
  base: "",
  wfhDays: [1, 5],
  // The six nearly every US employer gives; the rest are opt-in so PTO isn't undercounted.
  holidays: ["new-year", "memorial", "july-4", "labor", "thanksgiving", "christmas"],
  extraHolidays: [],
  pto: {},
  earnedPto: {},
  carriedPto: {},
  sick: {},
  daysOff: {},
  categories: [
    { id: "wfh", name: "Work from home", color: "blue" },
    { id: "holiday", name: "Holiday", color: "cyan" },
    { id: "quitting", name: "Quitting date", color: "red" },
    { id: "medical", name: "Medical", color: "pink" },
    { id: "volunteer", name: "Volunteer", color: "green" },
    { id: "flights", name: "Flights", color: "orange" },
  ],
  entries: [],
  noteLists: [],
  pulledTrips: [],
  programs: [],
  credits: [],
};

/** Categories every planner has, also ones saved before these existed. They can be renamed but not removed. */
export const BUILT_IN_CATEGORIES = ["wfh", "volunteer", "flights"];

/** A saved planner with anything it's missing filled in. */
export function plannerFrom(saved?: Partial<Planner>): Planner {
  const planner = { ...DEFAULT_PLANNER, ...saved };
  // Someone's own "Volunteer" will do, but the built-in "Work from home" changes how days count and "Flights" is drawn as a box.
  const has = (b: CalendarCategory) => planner.categories.some((c) => c.id === b.id || (b.id === "volunteer" && c.name.trim().toLowerCase() === b.name.toLowerCase()));
  const missing = DEFAULT_PLANNER.categories.filter((c) => BUILT_IN_CATEGORIES.includes(c.id) && !has(c));
  return missing.length ? { ...planner, categories: [...planner.categories, ...missing] } : planner;
}

export const DEFAULT_PLAN: TripPlan = { kind: "away", include: true, leaveAfterWork: false, backBeforeWork: false, days: {}, points: [] };
export const planOf = (trip: Pick<Trip, "plan">): TripPlan => trip.plan ?? DEFAULT_PLAN;

/** Calendar entries and dated notes by date, for drawing on the calendar. */
export function calendarMarks(planner: Planner): Map<string, { id: string; categoryId: string; label: string }[]> {
  const out = new Map<string, { id: string; categoryId: string; label: string }[]>();
  const add = (days: string[], mark: { id: string; categoryId: string; label: string }) => {
    for (const day of days) out.set(day, [...(out.get(day) ?? []), mark]);
  };
  for (const e of planner.entries) add(entryDays(e), { id: e.id, categoryId: e.categoryId, label: e.name });
  for (const l of planner.noteLists)
    for (const n of l.notes) if (n.start) add(eachDay(n.start, n.end ?? n.start), { id: n.id, categoryId: l.categoryId, label: n.text ? `${l.name}: ${n.text}` : l.name });
  return out;
}

// ---------- What each day is ----------

export interface WorkCalendar {
  type: (date: string) => DayType;
  /** Planned from home by a calendar entry, rather than by the weekday. */
  remote: (date: string) => boolean;
  holidays: Map<string, string>;
  marks: Record<string, DayMark>;
  /** After the last day worked, so there's nothing to take time off from. */
  gone: (date: string) => boolean;
}

const PTO_OF: Record<DayMark, number> = { pto: 1, half: 0.5, sick: 0, "half-sick": 0 };
const SICK_OF: Record<DayMark, number> = { pto: 0, half: 0, sick: 1, "half-sick": 0.5 };

/** Whether a date would be a normal working day, at home or in the office. */
export const isWorkday = (cal: WorkCalendar, date: string) => !cal.gone(date) && (cal.type(date) === "office" || cal.type(date) === "wfh");

/** How much of a date is taken sick. Marks on weekends and holidays count for nothing. */
export const sickOn = (cal: WorkCalendar, date: string) => (cal.marks[date] && isWorkday(cal, date) ? SICK_OF[cal.marks[date]] : 0);

export function workCalendar(planner: Planner, years: number[]): WorkCalendar {
  const holidays = holidayMap(planner, years);
  const marks: Record<string, DayMark> = {};
  const remote = new Set(planner.entries.filter((e) => entryUses(e) === "wfh").flatMap(entryDays));
  for (const e of planner.entries) {
    const use = entryUses(e);
    if (use === "sick" || use === "pto") for (const day of entryDays(e)) marks[day] = use;
  }
  return {
    holidays,
    remote: (date) => remote.has(date),
    gone: (date) => {
      const until = planner.earnedPto[date.slice(0, 4)]?.use && firstQuit(planner, Number(date.slice(0, 4)));
      return Boolean(until && date > until);
    },
    // A day marked by hand wins over an entry.
    marks: { ...marks, ...planner.daysOff },
    type: (date) => {
      const day = weekday(date);
      if (isWeekend(date)) return "weekend";
      if (holidays.has(date)) return "holiday";
      return planner.wfhDays.includes(day) || remote.has(date) ? "wfh" : "office";
    },
  };
}

export function tripDays(trip: Pick<Trip, "startDate" | "endDate" | "plan">, cal: WorkCalendar): TripDay[] {
  const plan = planOf(trip);
  return eachDay(trip.startDate, trip.endDate).map((date) => {
    const type = cal.type(date);
    const day = (state: TripDay["state"], pto = 0): TripDay => ({ date, type, state, pto });
    if (type === "weekend" || type === "holiday" || cal.gone(date)) return day("off");
    const sick = sickOn(cal, date);
    if (sick === 1) return day("sick");
    if ((plan.leaveAfterWork && date === trip.startDate) || (plan.backBeforeWork && date === trip.endDate)) return day("travel");
    const choice = plan.days[date] ?? ((plan.kind === "home" && type === "wfh") || cal.remote(date) ? "work" : "pto");
    if (sick) return day("half-sick", choice === "work" ? 0 : 0.5);
    return choice === "work" ? day("work") : choice === "half" ? day("half", 0.5) : day("pto", 1);
  });
}

export const ptoCost = (days: TripDay[], year?: number) => days.reduce((sum, d) => sum + (year === undefined || d.date.startsWith(`${year}-`) ? d.pto : 0), 0);

/** Full days spent at the destination: not the evening you leave after work, nor the morning you're back. */
export function daysThere(trip: Pick<Trip, "startDate" | "endDate" | "plan">): string[] {
  const plan = planOf(trip);
  return eachDay(plan.leaveAfterWork ? addDays(trip.startDate, 1) : trip.startDate, plan.backBeforeWork ? addDays(trip.endDate, -1) : trip.endDate);
}

// ---------- The year's PTO ----------

/** 1.67 a month doesn't add up exactly in floating point. */
const round = (n: number) => Math.round(n * 100) / 100;

export const DEFAULT_EARNED: EarnedPto = { use: false, days: 0, perMonth: 1.67 };

/** The first quitting date marked in a year. */
export const firstQuit = (planner: Planner, year: number): string | undefined =>
  planner.entries.filter((e) => e.categoryId === "quitting" && e.start.startsWith(`${year}-`)).map((e) => e.start).sort()[0];

/** What's earned over a year, or up to the first quitting date in it. */
export function earnedPto(planner: Planner, year: number): PtoYear {
  const { days, perMonth } = planner.earnedPto[year] ?? DEFAULT_EARNED;
  return { days, perMonth, reserve: 0, until: firstQuit(planner, year) ?? `${year}-12-31` };
}

/** The PTO the year is planned with: what's been entered, or what's earned if that's switched on. */
export const ptoFor = (planner: Planner, year: number): PtoYear | undefined => (planner.earnedPto[year]?.use ? earnedPto(planner, year) : planner.pto[year]);

export const carriedPto = (planner: Planner, year: number): CarriedPto => planner.carriedPto[year] ?? { days: 0, expires: `${year}-03-31` };

/** PTO you can use on a date: January 1's days, plus what's been earned since, less the reserve. */
export function ptoAvailable(pto: PtoYear, date: string): number {
  const by = pto.until && date > pto.until ? pto.until : date;
  const monthDone = pto.until !== undefined && addDays(by, 1).endsWith("-01");
  return round(pto.days + pto.perMonth * (Number(by.slice(5, 7)) - (monthDone ? 0 : 1)) - pto.reserve);
}

export interface LedgerRow {
  trip: Trip;
  cost: number;
  /** Left after this trip, counting only what's earned by then. Undefined until the year's PTO is entered. */
  left?: number;
}

export interface PtoLedger {
  rows: LedgerRow[];
  /** PTO marked on the calendar outside any trip. */
  loose: { date: string; cost: number }[];
  /** The first date the PTO doesn't stretch to. */
  shortOn?: string;
  used: number;
  /** By December, everything earned less everything planned. Carried-over days still unused aren't in it. */
  left?: number;
  /** Carried-over days, which are used before any others, and how many the plan leaves to use by then. */
  carried: CarriedPto & { left: number };
}

/** PTO that can still be planned from a date on: carried-over days count until they expire. */
export const ptoToPlan = (ledger: PtoLedger, from: string): number | undefined =>
  ledger.left === undefined ? undefined : Math.max(0, Math.floor(ledger.left + (from <= ledger.carried.expires ? ledger.carried.left : 0)));

export function ptoLedger(trips: Trip[], planner: Planner, cal: WorkCalendar, year: number): PtoLedger {
  const pto = ptoFor(planner, year);
  const included = trips.filter((t) => planOf(t).include && t.startDate <= `${year}-12-31` && t.endDate >= `${year}-01-01`);
  // On a trip's dates the trip decides, so a day is never paid for twice.
  const loose = Object.entries(cal.marks)
    .filter(([date, mark]) => PTO_OF[mark] && date.startsWith(`${year}-`) && isWorkday(cal, date) && !included.some((t) => t.startDate <= date && t.endDate >= date))
    .map(([date, mark]) => ({ date, cost: PTO_OF[mark] }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const carried = carriedPto(planner, year);
  let used = 0;
  // Used while the carried-over days last.
  let early = 0;
  let shortOn: string | undefined;
  const rows: LedgerRow[] = [];
  const events: { date: string; cost: number; early: number; trip?: Trip }[] = [
    ...included.map((trip) => {
      const days = tripDays(trip, cal);
      return { trip, date: trip.startDate < `${year}-01-01` ? `${year}-01-01` : trip.startDate, cost: ptoCost(days, year), early: ptoCost(days.filter((d) => d.date <= carried.expires), year) };
    }),
    ...loose.map((d) => ({ ...d, early: d.date <= carried.expires ? d.cost : 0 })),
  ];
  for (const { date, cost, early: before, trip } of events.sort((a, b) => a.date.localeCompare(b.date))) {
    used += cost;
    early += before;
    // Once they've expired, only the carried-over days already used count.
    const extra = date <= carried.expires && before === cost ? carried.days : Math.min(carried.days, early);
    const left = pto && round(ptoAvailable(pto, date) + extra - used);
    if (cost > 0 && left !== undefined && left < 0) shortOn ??= date;
    if (trip) rows.push({ trip, cost, left });
  }
  const spent = Math.min(carried.days, early);
  return { rows, loose, shortOn, used, left: pto && round(ptoAvailable(pto, `${year}-12-31`) + spent - used), carried: { ...carried, left: round(carried.days - spent) } };
}

/** The year's sick days: used, left by December, and the first date they don't stretch to. */
export function sickLedger(planner: Planner, cal: WorkCalendar, year: number): { used: number; left?: number; shortOn?: string } {
  const sick = planner.sick[year] && { ...planner.sick[year], reserve: 0 };
  let used = 0;
  let shortOn: string | undefined;
  for (const date of Object.keys(cal.marks).filter((d) => d.startsWith(`${year}-`)).sort()) {
    const amount = sickOn(cal, date);
    used += amount;
    if (sick && amount && ptoAvailable(sick, date) < used) shortOn ??= date;
  }
  return { used, left: sick && ptoAvailable(sick, `${year}-12-31`) - used, shortOn };
}

/**
 * The first trip the PTO doesn't stretch to, and each other trip up to that
 * point whose days would help cover it.
 */
export function ptoShortfall(ledger: PtoLedger): { trip: Trip; short: number; loose: number; others: { trip: Trip; cost: number; enough: boolean }[] } | null {
  const i = ledger.rows.findIndex((r) => r.cost > 0 && r.left !== undefined && r.left < 0);
  if (i < 0) return null;
  const short = -ledger.rows[i].left!;
  return {
    trip: ledger.rows[i].trip,
    short,
    loose: ledger.loose.filter((d) => d.date <= ledger.rows[i].trip.startDate).reduce((s, d) => s + d.cost, 0),
    others: ledger.rows.slice(0, i).filter((r) => r.cost > 0).map((r) => ({ trip: r.trip, cost: r.cost, enough: r.cost >= short })),
  };
}

/** Pairs of trips in the plan that can't both happen because their dates overlap. */
export function overlaps(trips: Trip[]): [Trip, Trip][] {
  const list = trips.filter((t) => planOf(t).include).sort((a, b) => a.startDate.localeCompare(b.startDate));
  return list.flatMap((a, i) => list.slice(i + 1).filter((b) => b.startDate < a.endDate || b.startDate === a.startDate || (b.startDate === a.endDate && !planOf(b).leaveAfterWork)).map((b): [Trip, Trip] => [a, b]));
}

// ---------- Most days at home ----------

/** A stay at home. You fly the evening before `start` (after work) and leave on the evening of `end`. */
export interface HomeWindow {
  start: string;
  end: string;
  days: number;
  pto: number;
  /** Days you'd be working from home rather than off. */
  wfh: number;
}

export interface HomeSearch {
  cal: WorkCalendar;
  from: string;
  to: string;
  /** PTO comes out of this year; a stay can run past it only on days that cost nothing. */
  year: number;
  maxDays: number;
  /** Days already taken by other trips. */
  blocked?: Set<string>;
}

const MIN_STAY = 3;

/** Stays starting on `start` worth considering, by PTO used: the longest for each amount, up to `maxPto`. */
function staysFrom(start: string, maxPto: number, s: HomeSearch): HomeWindow[] {
  const out = new Map<number, HomeWindow>();
  const last = s.to === `${s.year}-12-31` ? addDays(s.to, 7) : s.to;
  if (s.blocked?.has(addDays(start, -1))) return [];
  let pto = 0;
  let wfh = 0;
  let day = start;
  for (let days = 1; days <= s.maxDays; days++, day = addDays(day, 1)) {
    if (day > last || s.blocked?.has(day) || s.cal.gone(day)) break;
    const type = s.cal.type(day);
    if (type === "wfh") wfh++;
    if (type === "office") {
      if (day > `${s.year}-12-31` || pto + 1 > maxPto) break;
      pto++;
    }
    if (days >= MIN_STAY) out.set(pto, { start, end: day, days, pto, wfh });
  }
  return [...out.values()];
}

const better = (a: HomeWindow, b: HomeWindow) => b.days - a.days || a.pto - b.pto || a.wfh - b.wfh || a.start.localeCompare(b.start);

/** The longest stays for up to `pto` days, best first, without overlapping dates. */
export function bestStays(pto: number, search: HomeSearch): HomeWindow[] {
  const all: HomeWindow[] = [];
  for (let d = search.from; d <= search.to; d = addDays(d, 1)) all.push(...staysFrom(d, pto, search));
  const picked: HomeWindow[] = [];
  for (const w of all.sort(better)) if (!picked.some((p) => w.start <= p.end && w.end >= p.start)) picked.push(w);
  return picked;
}

/**
 * Spread `pto` days over up to `visits` trips home for the most days there,
 * then the least PTO, then the fewest working days. Exact, not greedy: it
 * tries every combination (dynamic programming from the end of the year back).
 */
export function planVisits(search: HomeSearch & { visits: number; pto: number; gapDays: number; ptoUsableBy?: (date: string) => number }): HomeWindow[] {
  const { visits, gapDays, ptoUsableBy = () => Infinity } = search;
  const budget = Math.max(0, Math.floor(search.pto));
  const dates = search.from <= search.to ? eachDay(search.from, search.to) : [];
  const width = budget + 1;
  type Best = { score: number; stay?: HomeWindow; next?: Best };
  const none: Best = { score: 0 };
  // table[i][v * width + p]: best from dates[i] on, with v visits left and p PTO used.
  const table: Best[][] = new Array(dates.length + 1);
  table[dates.length] = new Array((visits + 1) * width).fill(none);
  for (let i = dates.length - 1; i >= 0; i--) {
    const stays = staysFrom(dates[i], budget, search);
    const usable = ptoUsableBy(dates[i]);
    const row = table[i + 1].slice();
    for (let v = 1; v <= visits; v++)
      for (let p = 0; p <= budget; p++)
        for (const stay of stays) {
          const after = p + stay.pto;
          if (after > budget || (stay.pto > 0 && after > usable)) continue;
          const next = table[Math.min(dates.length, i + stay.days + gapDays)][(v - 1) * width + after];
          const score = stay.days * 1_000_000 - stay.pto * 1_000 - stay.wfh + next.score;
          // >= so that ties go to the earlier date.
          if (score >= row[v * width + p].score) row[v * width + p] = { score, stay, next };
        }
    table[i] = row;
  }
  const out: HomeWindow[] = [];
  for (let b: Best | undefined = table[0][visits * width]; b?.stay; b = b.next) out.push(b.stay);
  return out;
}

/**
 * How much more PTO could be used by a date without leaving a trip already in
 * the plan short, now or later in the year.
 */
export function spareBy(ledger: PtoLedger, pto: PtoYear, year: number): (date: string) => number {
  return (date) => {
    const events = [...ledger.rows.map((r) => ({ date: r.trip.startDate, cost: r.cost })), ...ledger.loose].filter((e) => e.cost > 0);
    const usedBy = (d: string) => events.filter((e) => e.date <= d).reduce((s, e) => s + e.cost, 0);
    const usedBefore = usedBy(date);
    // PTO added before they expire uses up carried-over days first.
    const extra = ledger.carried.days - (date <= ledger.carried.expires ? 0 : ledger.carried.left);
    const later = events.filter((e) => e.date > date).map((e) => ptoAvailable(pto, e.date) - usedBy(e.date));
    return extra + Math.min(ptoAvailable(pto, date) - usedBefore, ...later, ptoAvailable(pto, `${year}-12-31`) - ledger.used);
  };
}

/** Days you could add to a trip home without using any PTO. */
export function freeExtension(trip: Trip, cal: WorkCalendar, blocked: Set<string>): { before: number; after: number } {
  const plan = planOf(trip);
  if (plan.kind !== "home") return { before: 0, after: 0 };
  const free = (d: string) => cal.type(d) !== "office" && !blocked.has(d);
  const count = (from: string, step: number) => {
    let n = 0;
    while (n < 10 && free(addDays(from, step * (n + 1)))) n++;
    return n;
  };
  const first = plan.leaveAfterWork ? addDays(trip.startDate, 1) : trip.startDate;
  return { before: count(first, -1), after: plan.backBeforeWork ? 0 : count(trip.endDate, 1) };
}

/** A stay at home as a trip: fly after work the evening before, home through the last evening. */
export const stayToTrip = (w: HomeWindow): { startDate: string; endDate: string; plan: TripPlan } => ({
  startDate: addDays(w.start, -1),
  endDate: w.end,
  plan: { ...DEFAULT_PLAN, kind: "home", leaveAfterWork: true },
});
