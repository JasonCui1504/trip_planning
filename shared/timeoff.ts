// Time off as breaks: how long each run of days off is, and where a PTO day
// buys the longest one. Pure functions, no I/O.

import type { Planner, Trip } from "./types.ts";
import { addDays, eachDay, isWorkday, planOf, sickOn, tripDays, workCalendar, type TripDay, type WorkCalendar } from "./planner.ts";

/** What counts as time off: no work at all, or also days you'd work from home. */
export type OffMode = "off" | "away";

/** Days off in a row, `start` and `end` included. */
export interface Break {
  start: string;
  end: string;
  days: number;
  /** The PTO in it. */
  pto: number;
}

const included = (trips: Trip[]) => trips.filter((t) => planOf(t).include);
const isFree = (cal: WorkCalendar, mode: OffMode, date: string) => !isWorkday(cal, date) || (mode === "away" && cal.type(date) === "wfh");

/** Every date the plan's trips cover. */
export function tripDates(trips: Trip[], cal: WorkCalendar): Map<string, { trip: Trip; day: TripDay }[]> {
  const out = new Map<string, { trip: Trip; day: TripDay }[]>();
  for (const trip of included(trips)) for (const day of tripDays(trip, cal)) out.set(day.date, [...(out.get(day.date) ?? []), { trip, day }]);
  return out;
}

/** The year's breaks that use PTO, in order. Recovering from surgery isn't a break, so sick days end one. */
export function breaksIn(year: number, trips: Trip[], cal: WorkCalendar, mode: OffMode): Break[] {
  const onTrip = tripDates(trips, cal);
  const ptoOn = (date: string) => {
    const trip = onTrip.get(date);
    if (trip) return Math.max(...trip.map((t) => t.day.pto));
    if (!isWorkday(cal, date)) return 0;
    return cal.marks[date] === "pto" ? 1 : cal.marks[date] === "half" ? 0.5 : 0;
  };
  const isOff = (date: string) => {
    if (sickOn(cal, date) || cal.gone(date)) return false;
    if (isFree(cal, mode, date) || ptoOn(date) === 1) return true;
    // Away on a trip, even if working.
    return mode === "away" && (onTrip.get(date)?.some((t) => t.day.state !== "travel") ?? false);
  };
  const out: Break[] = [];
  let run: Break | undefined;
  let inYear = false;
  // A break can start in the last days of the year before, or run into the next one.
  for (const date of eachDay(`${year - 1}-12-18`, `${year + 1}-01-15`)) {
    if (!isOff(date)) {
      if (run && run.pto > 0 && inYear) out.push(run);
      run = undefined;
      inYear = false;
      continue;
    }
    const pto = ptoOn(date);
    run = run ? { ...run, end: date, days: run.days + 1, pto: run.pto + pto } : { start: date, end: date, days: 1, pto };
    if (pto && date.startsWith(`${year}-`)) inYear = true;
  }
  return out;
}

export interface BreakSearch {
  year: number;
  cal: WorkCalendar;
  trips: Trip[];
  mode: OffMode;
  /** The first day that can still be taken off. */
  from: string;
}

/** A break you could take, and the workdays to take as PTO for it. */
export interface BreakOption extends Break {
  take: string[];
}

interface Wall {
  date: string;
  /** Already spoken for by a trip or a mark. */
  taken: boolean;
}

/** The days that end a break unless taken off: workdays, and days already planned. */
function walls({ year, cal, trips, mode, from }: BreakSearch): Wall[] {
  const onTrip = tripDates(trips, cal);
  const first = [from, `${year - 1}-12-18`].sort()[1];
  const days = eachDay(first, `${year + 1}-01-15`)
    .map((date) => ({ date, taken: onTrip.has(date) || cal.gone(date) || (isWorkday(cal, date) && date in cal.marks) }))
    .filter((d) => d.taken || !isFree(cal, mode, d.date));
  return [{ date: addDays(first, -1), taken: false }, ...days];
}

/** Take the `n` workdays from walls[i] on; undefined if one isn't available or the break would run into days already planned. */
function option(list: Wall[], i: number, n: number, year: number): BreakOption | undefined {
  const [before, after] = [list[i - 1], list[i + n]];
  if (!before || !after || before.taken || after.taken) return undefined;
  const take = list.slice(i, i + n);
  if (take.some((w) => w.taken || !w.date.startsWith(`${year}-`))) return undefined;
  const start = addDays(before.date, 1);
  const end = addDays(after.date, -1);
  return { start, end, days: Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1, pto: n, take: take.map((w) => w.date) };
}

/** The longest breaks for exactly `pto` days, best first, then earliest. */
export function longestBreaks(pto: number, search: BreakSearch): BreakOption[] {
  const list = walls(search);
  return list
    .flatMap((_, i) => option(list, i, pto, search.year) ?? [])
    .sort((a, b) => b.days - a.days || a.start.localeCompare(b.start));
}

/**
 * Up to `pto` days spread over the year for the most days in breaks of at
 * least `minDays`, with `gapDays` or more between them, then the least PTO.
 * Tries every combination.
 */
export function bestYear(search: BreakSearch & { pto: number; minDays: number; gapDays?: number; ptoUsableBy?: (date: string) => number }): BreakOption[] {
  const { minDays, year, gapDays = 0, ptoUsableBy = () => Infinity } = search;
  const budget = Math.max(0, Math.floor(search.pto));
  const list = walls(search);
  type Best = { score: number; pick?: BreakOption; next?: Best };
  const none: Best = { score: 0 };
  // table[i][p]: best from walls[i] on, with p PTO already used.
  const table: Best[][] = [];
  for (let i = list.length; i < list.length + budget + 2; i++) table[i] = new Array(budget + 1).fill(none);
  for (let i = list.length - 1; i >= 0; i--) {
    table[i] = table[i + 1].slice();
    const usable = ptoUsableBy(list[i].date);
    for (let n = 1; n <= budget; n++) {
      const pick = option(list, i, n, year);
      if (!pick || pick.days < minDays) continue;
      // At least one workday separates two breaks, or they'd be one.
      let after = i + n + 1;
      while (after < list.length && Date.parse(list[after - 1].date) - Date.parse(pick.end) < gapDays * 86_400_000) after++;
      for (let used = 0; used + n <= budget; used++) {
        if (used + n > usable) break;
        const next = table[after][used + n];
        const score = pick.days * 1000 - n + next.score;
        if (score >= table[i][used].score) table[i][used] = { score, pick, next };
      }
    }
  }
  const out: BreakOption[] = [];
  for (let b: Best | undefined = table[0][0]; b?.pick; b = b.next) out.push(b.pick);
  return out;
}

export interface WorkLeft {
  /** Days in the office. */
  inPerson: number;
  /** Every day worked: in the office, from home, or remotely on a trip. */
  total: number;
  /** The last day counted. */
  until: string;
  /** Whether that's a quitting date rather than the end of the year. */
  quitting: boolean;
}

/**
 * Days still to work from `from` (included) to the next quitting date, or to
 * the end of `year` without one. Leaves out weekends, holidays, PTO and sick
 * days; a half day off leaves half a day.
 */
export function workLeft(planner: Planner, trips: Trip[], from: string, year: number): WorkLeft {
  const quit = planner.entries.filter((e) => e.categoryId === "quitting" && e.start >= from).map((e) => e.start).sort()[0];
  const until = quit ?? `${year}-12-31`;
  const years: number[] = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(until.slice(0, 4)); y++) years.push(y);
  const cal = workCalendar(planner, years);
  const onTrip = tripDates(trips, cal);
  let inPerson = 0;
  let total = 0;
  for (const date of eachDay(from, until)) {
    if (!isWorkday(cal, date)) continue;
    const trip = onTrip.get(date)?.map((t) => t.day);
    const mark = cal.marks[date];
    const worked = trip ? Math.min(...trip.map((d) => 1 - d.pto - sickOn(cal, date))) : mark === "pto" ? 0 : mark === "half" ? 0.5 : 1 - sickOn(cal, date);
    total += worked;
    // On a trip you're only at work on the day you leave afterwards or are back in time for.
    if (cal.type(date) === "office" && (trip?.every((d) => d.state === "travel") ?? true)) inPerson += worked;
  }
  return { inPerson, total, until, quitting: quit !== undefined };
}
