// The Planner's year boiled down for showing somewhere else (the tasks app's
// Planner view): balances, each day, trips and lists, already worked out.
// Pure functions, no I/O.

import { calendarMarks, daysThere, eachDay, entryUses, isWorkday, overlaps, planOf, ptoCost, ptoLedger, ptoShortfall, sickLedger, tripDays, workCalendar } from "./planner.ts";
import { breaksIn, tripDates, type Break } from "./timeoff.ts";
import { CATEGORY_COLORS, type EntryUse, type Planner, type Trip, type TripDay } from "./types.ts";

export const STATE_LABEL: Record<TripDay["state"], string> = { off: "Day off", pto: "PTO", half: "Half PTO", work: "Working remotely", travel: "Working, then travelling", sick: "Sick day", "half-sick": "Half sick day" };

export function bookingStatus(trip: Trip): { label: string; tone: string } {
  const booked = trip.items.filter((i) => i.status === "booked");
  if (!booked.length) return { label: trip.items.length ? "Not booked" : "Just an idea", tone: "status-idea" };
  const missing = [
    !booked.some((i) => i.category === "flights") && trip.items.some((i) => i.category === "flights") && "flights",
    !booked.some((i) => i.category === "hotels") && trip.items.some((i) => i.category === "hotels") && "stay",
  ].filter(Boolean);
  return missing.length ? { label: `${missing.join(" & ")} not booked`, tone: "status-shortlisted" } : { label: `${booked.length} booked`, tone: "status-booked" };
}

export interface YearDay {
  date: string;
  /** What fills the day: a trip's day, or PTO/sick marked outside one. */
  state?: TripDay["state"];
  holiday?: string;
  wfh?: boolean;
  /** Everything on the day in words. */
  label: string;
  /** Colors of the categories with an entry or note that day. */
  bars: string[];
  /** The ones in `bars` to draw as an outline around the day instead of filling it. */
  boxes?: string[];
}

export interface YearView {
  year: number;
  pto: { used: number; left?: number; shortOn?: string };
  sick: { used: number; left?: number; shortOn?: string };
  daysHome: number;
  /** Trips that don't fit the PTO or each other. */
  warnings: string[];
  /** Only days with something on them; the rest are plain workdays and weekends. */
  days: YearDay[];
  holidays: { date: string; name: string }[];
  /** `box`: drawn as an outline. */
  categories: { name: string; color: string; box?: boolean }[];
  /** `included` is false for a trip unticked in the Planner. */
  trips: { id: string; name: string; startDate: string; endDate: string; included: boolean; pto: number; left?: number; status: string }[];
  entries: { id: string; name: string; category: string; color: string; start: string; end: string; uses: EntryUse }[];
  breaks: Break[];
  notes: { id: string; name: string; color: string; notes: { id: string; text: string; start?: string; end?: string }[] }[];
  points: { id: string; name: string; balance: number; left: number }[];
  /** Unused and not expired. */
  credits: { id: string; name: string; amount: number; expires: string; trip?: string }[];
}

export function yearView(planner: Planner, trips: Trip[], year: number, today: string): YearView {
  const [first, last] = [`${year}-01-01`, `${year}-12-31`];
  const cal = workCalendar(planner, [year]);
  const ledger = ptoLedger(trips, planner, cal, year);
  const inYear = trips.filter((t) => t.startDate <= last && t.endDate >= first).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const onTrip = tripDates(trips, cal);
  const marks = calendarMarks(planner);
  const color = (id: string) => CATEGORY_COLORS[planner.categories.find((c) => c.id === id)?.color ?? "grey"];
  const short = ptoShortfall(ledger);

  const days = eachDay(first, last).flatMap((date): YearDay[] => {
    const on = onTrip.get(date) ?? [];
    const holiday = cal.holidays.get(date);
    const state = on[0]?.day.state ?? (isWorkday(cal, date) ? cal.marks[date] : undefined);
    const wfh = !on.length && !state && cal.type(date) === "wfh";
    const extra = marks.get(date) ?? [];
    if (!state && !holiday && !wfh && !extra.length) return [];
    const words = [
      holiday,
      ...(on.length ? on.map(({ trip, day }) => `${trip.name} (${STATE_LABEL[day.state]})`) : [state && STATE_LABEL[state]]),
      wfh && "Work-from-home day",
      ...extra.map((x) => x.label !== holiday && x.label),
    ];
    const boxed = extra.some((x) => x.categoryId === "flights");
    return [{ date, state, holiday, wfh: wfh || undefined, label: words.filter(Boolean).join(", "), bars: [...new Set(extra.filter((x) => x.categoryId !== "wfh").map((x) => color(x.categoryId)))], boxes: boxed ? [color("flights")] : undefined }];
  });

  return {
    year,
    pto: { used: ledger.used, left: ledger.left, shortOn: ledger.shortOn },
    sick: sickLedger(planner, cal, year),
    daysHome: new Set(inYear.filter((t) => planOf(t).include && planOf(t).kind === "home").flatMap(daysThere)).size,
    warnings: [
      ...(short ? [`${short.trip.name} is ${short.short} PTO ${short.short === 1 ? "day" : "days"} short.`] : []),
      ...overlaps(inYear).map(([a, b]) => `${a.name} and ${b.name} overlap.`),
    ],
    days,
    holidays: [...cal.holidays].filter(([date]) => date >= first && date <= last).map(([date, name]) => ({ date, name })).sort((a, b) => a.date.localeCompare(b.date)),
    categories: planner.categories.map((c) => ({ name: c.name, color: CATEGORY_COLORS[c.color], box: c.id === "flights" || undefined })),
    trips: inYear.map((t) => ({
      id: t.id, name: t.name, startDate: t.startDate, endDate: t.endDate, included: planOf(t).include,
      pto: ptoCost(tripDays(t, cal)), left: ledger.rows.find((r) => r.trip.id === t.id)?.left, status: bookingStatus(t).label,
    })),
    entries: planner.entries
      .filter((e) => e.start <= last && e.end >= first)
      .sort((a, b) => a.start.localeCompare(b.start))
      .map((e) => ({ id: e.id, name: e.name, category: planner.categories.find((c) => c.id === e.categoryId)?.name ?? "", color: color(e.categoryId), start: e.start, end: e.end, uses: entryUses(e) })),
    breaks: breaksIn(year, trips, cal, "off"),
    notes: planner.noteLists.map((l) => ({ id: l.id, name: l.name, color: color(l.categoryId), notes: l.notes })),
    points: planner.programs.map((p) => ({
      id: p.id, name: p.name, balance: p.balance,
      left: p.balance - trips.filter((t) => planOf(t).include && t.endDate >= today).flatMap((t) => planOf(t).points).filter((u) => u.programId === p.id && !u.spent).reduce((s, u) => s + u.points, 0),
    })),
    credits: planner.credits
      .filter((c) => !c.used && c.expires >= today)
      .sort((a, b) => a.expires.localeCompare(b.expires))
      .map((c) => ({ id: c.id, name: c.name, amount: c.amount, expires: c.expires, trip: trips.find((t) => t.id === c.tripId)?.name })),
  };
}
