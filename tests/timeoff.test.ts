import { describe, expect, it } from "vitest";
import { calendarMarks, plannerFrom, earnedPto, ptoAvailable, DEFAULT_PLAN, DEFAULT_PLANNER, planVisits, ptoCost, ptoLedger, ptoShortfall, ptoToPlan, sickLedger, spareBy, tripDays, workCalendar } from "../shared/planner.ts";
import { bestYear, breaksIn, longestBreaks, workLeft, type BreakSearch } from "../shared/timeoff.ts";
import type { Planner, Trip } from "../shared/types.ts";
import { withCompanions } from "../server/sharing.ts";
import { validatePlanner } from "../server/validate.ts";

const make = (patch: Partial<Planner> = {}) => {
  const planner = { ...DEFAULT_PLANNER, ...patch };
  return { planner, cal: workCalendar(planner, [2027]) };
};
const trip = (startDate: string, endDate: string, extra: Partial<Trip> = {}): Trip => ({
  id: "t", name: "Trip", startDate, endDate, origin: "", destination: "", travelers: 1, budget: 0, currency: "USD", notes: "", items: [], checklist: [], scenarios: [], createdAt: "", updatedAt: "", plan: DEFAULT_PLAN, ...extra,
});
const pto = (days: number, perMonth = 0) => ({ 2027: { days, perMonth, reserve: 0 } });
const search = (patch: Partial<BreakSearch> = {}): BreakSearch => ({ year: 2027, cal: make().cal, trips: [], mode: "off", from: "2026-12-01", ...patch });

describe("longest breaks", () => {
  it("finds the long weekends one PTO day makes", () => {
    const [best] = longestBreaks(1, search());
    expect(best.days).toBe(4);
    // Friday December 24 is the observed Christmas; December 31 the observed New Year's Day.
    expect(longestBreaks(4, search())[0]).toMatchObject({ start: "2027-12-24", end: "2028-01-02", days: 10, take: ["2027-12-27", "2027-12-28", "2027-12-29", "2027-12-30"] });
  });

  it("needs no PTO for work-from-home days when they count as time off", () => {
    // Friday to Monday is free, so Tuesday to Thursday joins two of them.
    expect(longestBreaks(3, search({ mode: "away" }))[0].days).toBeGreaterThanOrEqual(11);
    expect(longestBreaks(3, search())[0].days).toBeLessThan(11);
  });

  it("stays clear of trips, marked days and the past", () => {
    const { cal } = make({ daysOff: { "2027-12-28": "sick" } });
    const found = longestBreaks(4, search({ cal, trips: [trip("2027-07-06", "2027-07-09")], from: "2027-03-10" }));
    expect(found.every((b) => b.start >= "2027-03-10" && !b.take.includes("2027-12-28") && (b.end < "2027-07-06" || b.start > "2027-07-09"))).toBe(true);
  });
});

describe("best use of the year's PTO", () => {
  it("matches trying every combination", () => {
    const s = search({ from: "2027-08-20" });
    for (const [budget, minDays, gapDays] of [[2, 4, 0], [3, 4, 14], [5, 5, 0], [5, 4, 21], [6, 9, 7]]) {
      const daysAfter = (d: string) => new Date(Date.parse(d) + gapDays * 86_400_000).toISOString().slice(0, 10);
      const all = Array.from({ length: budget }, (_, i) => longestBreaks(i + 1, s)).flat().filter((b) => b.days >= minDays).sort((a, b) => a.start.localeCompare(b.start));
      const most = (from: string, left: number): number => all.filter((b) => b.start > from && b.pto <= left).reduce((max, b) => Math.max(max, b.days + most(daysAfter(b.end), left - b.pto)), 0);
      const plan = bestYear({ ...s, pto: budget, minDays, gapDays });
      expect(plan.slice(1).every((b, i) => b.start > daysAfter(plan[i].end))).toBe(true);
      expect(plan.reduce((sum, b) => sum + b.days, 0)).toBe(most("", budget));
      expect(plan.reduce((sum, b) => sum + b.pto, 0)).toBeLessThanOrEqual(budget);
    }
  });

  it("doesn't use PTO before it's earned, or that a later trip needs", () => {
    const { planner, cal } = make({ pto: pto(0, 1) });
    const trips = [trip("2027-10-11", "2027-10-15")];
    const ledger = ptoLedger(trips, planner, cal, 2027);
    const plan = bestYear({ ...search({ cal, trips }), pto: 11, minDays: 4, ptoUsableBy: spareBy(ledger, planner.pto[2027], 2027) });
    expect(plan.length).toBeGreaterThan(0);
    const daysOff = Object.fromEntries(plan.flatMap((b) => b.take).map((d) => [d, "pto" as const]));
    const after = make({ pto: pto(0, 1), daysOff });
    expect(ptoLedger(trips, after.planner, after.cal, 2027).shortOn).toBeUndefined();
  });
});

describe("days on the calendar", () => {
  it("counts marked PTO once, and not on weekends, holidays or trip dates", () => {
    const { planner, cal } = make({ pto: pto(5), daysOff: { "2027-03-02": "pto", "2027-03-03": "half", "2027-03-06": "pto", "2027-05-31": "pto", "2027-06-08": "pto" } });
    const ledger = ptoLedger([trip("2027-06-07", "2027-06-11")], planner, cal, 2027);
    expect(ledger).toMatchObject({ used: 6.5, left: -1.5, shortOn: "2027-06-07" });
    expect(ptoShortfall(ledger)).toMatchObject({ short: 1.5, loose: 1.5, others: [] });
  });

  it("keeps sick days on their own balance, replacing a trip's PTO", () => {
    const { planner, cal } = make({ pto: pto(10), sick: { 2027: { days: 1, perMonth: 0 } }, daysOff: { "2027-06-08": "sick", "2027-06-09": "half-sick", "2027-06-12": "sick" } });
    const t = trip("2027-06-07", "2027-06-11");
    expect(ptoCost(tripDays(t, cal))).toBe(3.5);
    expect(sickLedger(planner, cal, 2027)).toEqual({ used: 1.5, left: -0.5, shortOn: "2027-06-09" });
    expect(ptoLedger([], planner, cal, 2027).used).toBe(0);
  });

  it("joins PTO, weekends and trips into breaks, and ends them at sick days", () => {
    const { cal } = make({ daysOff: { "2027-06-04": "pto", "2027-06-14": "sick" } });
    expect(breaksIn(2027, [trip("2027-06-07", "2027-06-11")], cal, "off")).toEqual([{ start: "2027-06-04", end: "2027-06-13", days: 10, pto: 6 }]);
  });

  it("leaves trips home as they were when nothing is marked", () => {
    const { cal } = make();
    expect(planVisits({ cal, from: "2027-01-02", to: "2027-12-31", year: 2027, maxDays: 14, visits: 2, pto: 3, gapDays: 28 }).length).toBe(2);
  });
});

it("never shows someone's sick days to the people on their trip", () => {
  const daysOff = { "2027-06-08": "sick", "2027-03-01": "sick", "2027-03-02": "pto" } as const;
  const owner = make({ pto: pto(10), sick: { 2027: { days: 3, perMonth: 0 } }, daysOff }).planner;
  const [seen] = withCompanions([trip("2027-06-07", "2027-06-11", { sharedWith: ["sam"] })], "sam", new Map([["owner", "Alex"], ["sam", "Sam"]]), new Map([["owner", owner]]));
  expect(JSON.stringify(seen)).not.toMatch(/sick/);
  expect(seen.companions).toEqual([expect.objectContaining({ pto: 5, left: 4 })]);
});

it("checks marked days before saving them", () => {
  const save = (b: object) => validatePlanner(b as Record<string, unknown>, DEFAULT_PLANNER);
  expect(save({ daysOff: { "2027-03-02": "half-sick" }, sick: { 2027: { days: 8, perMonth: 0.5 } } })).toMatchObject({ daysOff: { "2027-03-02": "half-sick" }, sick: { 2027: { days: 8, perMonth: 0.5 } } });
  for (const bad of [{ daysOff: { "2027-02-30": "pto" } }, { daysOff: { "2027-03-02": "holiday" } }, { daysOff: null }, { sick: { soon: { days: 1 } } }, { sick: { 2027: { days: -1 } } }]) expect(() => save(bad)).toThrow();
});

describe("calendar entries and notes", () => {
  const entry = { id: "e", categoryId: "holiday", name: "Lunar New Year", start: "2027-02-08", end: "2027-02-09", uses: "off" as const };
  const noteLists = [{ id: "l", name: "Surgery", categoryId: "medical", notes: [{ id: "a", text: "Quiet at work", start: "2027-03-01", end: "2027-03-03" }, { id: "b", text: "Ask about recovery" }] }];

  it("needs no PTO for an entry you have off, and leaves other days alone", () => {
    const week = trip("2027-02-08", "2027-02-12");
    expect(ptoCost(tripDays(week, make({ entries: [entry] }).cal))).toBe(3);
    expect(ptoCost(tripDays(week, make({ entries: [{ ...entry, uses: "none" }], noteLists }).cal))).toBe(5);
  });

  it("takes a medical entry's workdays from sick days, not its weekend", () => {
    // Wednesday to Tuesday, as first saved with only `dayOff`.
    const surgery = { id: "s", categoryId: "medical", name: "Surgery", start: "2027-04-14", end: "2027-04-20", dayOff: true };
    const { planner, cal } = make({ entries: [surgery], sick: { 2027: { days: 8, perMonth: 0 } }, pto: pto(10) });
    expect(sickLedger(planner, cal, 2027)).toMatchObject({ used: 5, left: 3 });
    expect(ptoLedger([], planner, cal, 2027).used).toBe(0);
    expect([...calendarMarks(planner).keys()]).toEqual(["2027-04-14", "2027-04-15", "2027-04-16", "2027-04-19", "2027-04-20"]);
    expect(cal.holidays.has("2027-04-17")).toBe(false);
    const asPto = make({ entries: [{ ...surgery, uses: "pto" }], pto: pto(10) });
    expect(ptoLedger([], asPto.planner, asPto.cal, 2027).used).toBe(5);
    const [seen] = withCompanions([trip("2027-04-12", "2027-04-16", { sharedWith: ["sam"] })], "sam", new Map([["owner", "Alex"], ["sam", "Sam"]]), new Map([["owner", planner]]));
    expect(JSON.stringify(seen)).not.toMatch(/sick/);
    expect(seen.companions).toEqual([expect.objectContaining({ pto: 5 })]);
  });

  it("puts entries and dated notes on the calendar", () => {
    const marks = calendarMarks(make({ entries: [entry], noteLists }).planner);
    expect([...marks.keys()].sort()).toEqual(["2027-02-08", "2027-02-09", "2027-03-01", "2027-03-02", "2027-03-03"]);
    expect(marks.get("2027-03-02")).toEqual([{ id: "a", categoryId: "medical", label: "Surgery: Quiet at work" }]);
  });

  it("keeps them private on shared trips", () => {
    const planner = make({ entries: [entry], noteLists }).planner;
    const seen = withCompanions([trip("2027-02-08", "2027-03-05", { sharedWith: ["sam"] })], "sam", new Map([["owner", "Alex"], ["sam", "Sam"]]), new Map([["owner", planner]]));
    expect(JSON.stringify(seen)).not.toMatch(/Lunar|Surgery|Quiet|medical/);
  });

  it("checks them before saving", () => {
    const save = (b: object) => validatePlanner(b as Record<string, unknown>, DEFAULT_PLANNER);
    expect(save({ entries: [entry], noteLists })).toMatchObject({ entries: [entry], noteLists, categories: DEFAULT_PLANNER.categories });
    for (const bad of [{ entries: [{ ...entry, end: "2027-02-01" }] }, { entries: [{ ...entry, end: "2029-02-01" }] }, { entries: [{ ...entry, name: "" }] }, { entries: [{ ...entry, uses: "vacation" }] }, { categories: [] }, { categories: [{ name: "X", color: "url(x)" }] }, { noteLists: [{ name: "", categoryId: "medical" }] }]) expect(() => save(bad)).toThrow();
  });
});

describe("earned PTO", () => {
  const quit = (id: string, start: string) => ({ id, categoryId: "quitting", name: "Quit", start, end: start, uses: "none" as const });
  const earned = { 2027: { use: true, days: 0, perMonth: 1.67 } };
  const entries = [quit("b", "2027-09-30"), quit("a", "2027-06-15")];
  const total = (patch: Partial<Planner>) => ptoAvailable(earnedPto(make(patch).planner, 2027), "2027-12-31");

  it("stops at the first quitting date and counts only finished months", () => {
    expect(total({})).toBe(20.04);
    expect(total({ entries })).toBe(8.35);
    expect(total({ entries: [entries[0]] })).toBe(15.03);
    expect(total({ entries: [quit("c", "2026-06-15")] })).toBe(20.04);
  });

  it("replaces the entered PTO only when switched on", () => {
    const trips = [trip("2027-05-03", "2027-05-07"), trip("2027-07-05", "2027-07-09", { id: "after" })];
    const run = (patch: Partial<Planner>) => { const { planner, cal } = make({ pto: pto(20), entries, ...patch }); return ptoLedger(trips, planner, cal, 2027); };
    expect(run({})).toMatchObject({ used: 9, left: 11 });
    const on = run({ earnedPto: earned });
    // By May 3 four months are earned (6.68); after quitting, nothing is spent.
    expect(on).toMatchObject({ used: 5, left: 3.35 });
    expect(on.rows.map((r) => [r.cost, r.left])).toEqual([[5, 1.68], [0, 3.35]]);
  });

  it("suggests no breaks after quitting", () => {
    const { cal } = make({ entries, earnedPto: earned });
    for (const b of longestBreaks(2, search({ cal }))) expect(b.end <= "2027-06-15").toBe(true);
  });

  it("stays private on shared trips", () => {
    const { planner } = make({ pto: pto(20), entries, earnedPto: earned });
    const [seen] = withCompanions([trip("2027-07-05", "2027-07-09", { sharedWith: ["sam"] })], "sam", new Map([["owner", "Alex"], ["sam", "Sam"]]), new Map([["owner", planner]]));
    expect(seen.companions).toEqual([expect.objectContaining({ pto: 4, left: 16 })]);
  });

  it("checks it before saving", () => {
    expect(validatePlanner({ earnedPto: earned }, DEFAULT_PLANNER).earnedPto).toEqual(earned);
    expect(() => validatePlanner({ earnedPto: { 2027: { perMonth: -1 } } }, DEFAULT_PLANNER)).toThrow();
  });
});

describe("work days left", () => {
  const quit = { id: "q", categoryId: "quitting", name: "Quit", start: "2027-06-11", end: "2027-06-11", uses: "none" as const };
  // Monday May 31 (Memorial Day) to Friday June 11; Mondays and Fridays are from home.
  const left = (patch: Partial<Planner> = {}, trips: Trip[] = []) => workLeft(make({ entries: [quit], ...patch }).planner, trips, "2027-05-31", 2027);

  it("counts to the next quitting date without weekends and holidays", () => {
    expect(left()).toEqual({ inPerson: 6, total: 9, until: "2027-06-11", quitting: true });
    expect(left({ entries: [quit, { ...quit, id: "old", start: "2027-05-01", end: "2027-05-01" }] }).total).toBe(9);
    expect(left({ entries: [] })).toMatchObject({ until: "2027-12-31", quitting: false });
  });

  it("leaves out PTO and sick days, and half of a half day", () => {
    const sick = { id: "s", categoryId: "medical", name: "Surgery", start: "2027-06-10", end: "2027-06-11", uses: "sick" as const };
    expect(left({ entries: [quit, sick], daysOff: { "2027-06-01": "pto", "2027-06-02": "half", "2027-06-03": "half-sick" } })).toMatchObject({ inPerson: 3, total: 5 });
  });

  it("counts remote work on a trip as work, but not in person", () => {
    const plan = { ...DEFAULT_PLAN, leaveAfterWork: true, days: { "2027-06-09": "work" as const } };
    // In the office Tuesday, remote Wednesday, PTO Thursday.
    expect(left({}, [trip("2027-06-08", "2027-06-10", { plan })])).toMatchObject({ inPerson: 4, total: 8 });
    expect(left({}, [trip("2027-06-08", "2027-06-10", { plan: { ...plan, include: false } })]).total).toBe(9);
  });

  it("counts across the new year", () => {
    // Monday to Thursday, then New Year's Day off, then Monday and Tuesday.
    expect(workLeft(make({ entries: [{ ...quit, start: "2027-01-05" }] }).planner, [], "2026-12-28", 2026)).toMatchObject({ inPerson: 4, total: 6 });
  });
});

describe("carried-over PTO", () => {
  const carriedPto = { 2027: { days: 5, expires: "2027-03-31" } };
  const run = (trips: Trip[], patch: Partial<Planner> = {}) => { const { planner, cal } = make({ pto: pto(10), carriedPto, ...patch }); return ptoLedger(trips, planner, cal, 2027); };

  it("is used first, and lost when it isn't", () => {
    expect(run([])).toMatchObject({ left: 10, carried: { left: 5 } });
    expect(run([trip("2027-03-02", "2027-03-04")])).toMatchObject({ used: 3, left: 10, carried: { left: 2 } });
    expect(run([trip("2027-03-01", "2027-03-09")])).toMatchObject({ used: 7, left: 8, carried: { left: 0 } });
    expect(run([trip("2027-04-06", "2027-04-08")])).toMatchObject({ used: 3, left: 7, carried: { left: 5 } });
  });

  it("covers only the part of a trip before it expires", () => {
    // Tuesday and Wednesday carried over, Thursday and Friday not.
    const across = run([trip("2027-03-30", "2027-04-02")], { pto: pto(1) });
    expect(across).toMatchObject({ used: 4, left: -1, carried: { left: 3 }, shortOn: "2027-03-30" });
  });

  it("covers early days before this year's are earned", () => {
    const january = { daysOff: { "2027-01-19": "pto", "2027-02-16": "pto" } as const, earnedPto: { 2027: { use: true, days: 0, perMonth: 1.67 } } };
    expect(run([], { ...january, carriedPto: {} }).shortOn).toBe("2027-01-19");
    expect(run([], january)).toMatchObject({ shortOn: undefined, left: 20.04, carried: { left: 3 } });
  });

  it("can be planned only until it expires", () => {
    const ledger = run([trip("2027-04-06", "2027-04-08")]);
    expect([ptoToPlan(ledger, "2027-03-01"), ptoToPlan(ledger, "2027-04-01")]).toEqual([12, 7]);
    const spare = spareBy(ledger, pto(10)[2027], 2027);
    expect([spare("2027-02-01"), spare("2027-05-03")]).toEqual([12, 7]);
  });

  it("checks it before saving", () => {
    expect(validatePlanner({ carriedPto }, DEFAULT_PLANNER).carriedPto).toEqual(carriedPto);
    expect(() => validatePlanner({ carriedPto: { 2027: { days: 5, expires: "March" } } }, DEFAULT_PLANNER)).toThrow();
  });
});

describe("planned work-from-home days", () => {
  // Tuesday to Thursday, normally in person.
  const home = { id: "w", categoryId: "wfh", name: "Work from home", start: "2027-06-08", end: "2027-06-10", uses: "wfh" as const };
  const quit = { id: "q", categoryId: "quitting", name: "Quit", start: "2027-06-11", end: "2027-06-11", uses: "none" as const };

  it("are worked, but not in person", () => {
    const left = (entries: Planner["entries"]) => workLeft(make({ entries }).planner, [], "2027-06-07", 2027);
    expect(left([quit])).toMatchObject({ inPerson: 3, total: 5 });
    expect(left([quit, home])).toMatchObject({ inPerson: 0, total: 5 });
  });

  it("need no PTO on a trip, unless the trip says so", () => {
    const { cal } = make({ entries: [home] });
    const away = trip("2027-06-08", "2027-06-11");
    expect(tripDays(away, cal).map((d) => d.state)).toEqual(["work", "work", "work", "pto"]);
    expect(ptoCost(tripDays({ ...away, plan: { ...DEFAULT_PLAN, days: { "2027-06-09": "pto" } } }, cal))).toBe(2);
  });

  it("are a category in planners saved before there was one", () => {
    const saved = { categories: [{ id: "m", name: "MCAT", color: "lime" as const }] };
    expect(plannerFrom(saved).categories.map((c) => c.id)).toEqual(["m", "wfh", "volunteer", "flights"]);
    expect(plannerFrom(plannerFrom(saved)).categories).toHaveLength(4);
    expect(plannerFrom({ categories: [{ id: "mine", name: "volunteer", color: "red" }] }).categories.map((c) => c.id)).toEqual(["mine", "wfh", "flights"]);
    expect(plannerFrom()).toEqual(DEFAULT_PLANNER);
  });
});
