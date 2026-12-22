import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  addDays, bestStays, daysThere, DEFAULT_PLAN, DEFAULT_PLANNER, freeExtension, holidayMap, overlaps, planVisits, ptoCost, ptoLedger, ptoShortfall, spareBy, stayToTrip, tripDays, workCalendar,
  type HomeSearch,
} from "../shared/planner.ts";
import type { Planner, Trip, TripPlan } from "../shared/types.ts";
import { createApp } from "../server/app.ts";
import { TripStore } from "../server/db.ts";
import { createEditCatalog } from "../server/edit.ts";
import { createMaps } from "../server/maps.ts";
import { createRegistry } from "../server/providers/index.ts";
import { config } from "../server/config.ts";

const planner = (patch: Partial<Planner> = {}): Planner => ({ ...DEFAULT_PLANNER, ...patch });
const cal = workCalendar(planner(), [2027]);
const trip = (name: string, startDate: string, endDate: string, plan: Partial<TripPlan> = {}): Trip => ({
  id: name, name, startDate, endDate, origin: "", destination: name, travelers: 1, budget: 0, currency: "USD", notes: "", items: [], checklist: [], scenarios: [], createdAt: "", updatedAt: "",
  plan: { ...DEFAULT_PLAN, ...plan },
});
const year: HomeSearch = { cal, from: "2027-01-02", to: "2027-12-31", year: 2027, maxDays: 30 };

describe("holidays", () => {
  it("puts 2027's holidays on the days they're taken", () => {
    const all = holidayMap(planner({ holidays: ["mlk", "memorial", "july-4", "labor", "thanksgiving", "christmas", "new-year", "juneteenth"] }), [2027]);
    const of2027 = [...all.keys()].filter((d) => d.startsWith("2027")).sort();
    // Juneteenth, Christmas and New Year's Day 2028 fall on Saturdays; July 4 on a Sunday.
    expect(of2027).toEqual(["2027-01-01", "2027-01-18", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24", "2027-12-31"]);
  });
});

describe("PTO cost", () => {
  it("lets a trip home use work-from-home days, but not a trip elsewhere", () => {
    // Thursday evening to Monday.
    expect(ptoCost(tripDays(trip("home", "2027-03-04", "2027-03-08", { kind: "home", leaveAfterWork: true }), cal))).toBe(0);
    expect(ptoCost(tripDays(trip("away", "2027-03-04", "2027-03-08", { leaveAfterWork: true }), cal))).toBe(2);
  });

  it("follows per-day choices, half days and holidays", () => {
    const t = trip("away", "2027-05-28", "2027-06-01", { days: { "2027-05-28": "work", "2027-06-01": "half" } });
    // Fri worked, Memorial Day off, half of Tuesday.
    expect(ptoCost(tripDays(t, cal))).toBe(0.5);
  });

  it("splits a trip over New Year between the two years", () => {
    const days = tripDays(trip("ny", "2026-12-28", "2027-01-05"), cal);
    expect([ptoCost(days, 2026), ptoCost(days, 2027)]).toEqual([4, 2]);
  });
});

describe("the year's PTO", () => {
  const p = planner({ pto: { 2027: { days: 5, perMonth: 0, reserve: 0 } } });
  const march = trip("March", "2027-03-20", "2027-03-22"); // 1 day
  const june = trip("June", "2027-06-07", "2027-06-11"); // 5 days

  it("shows that a long weekend in March costs a day needed in June", () => {
    const short = ptoShortfall(ptoLedger([june, march], p, cal, 2027))!;
    expect(short).toMatchObject({ trip: { name: "June" }, short: 1, others: [{ trip: { name: "March" }, cost: 1, enough: true }] });
    expect(ptoShortfall(ptoLedger([june, { ...march, plan: { ...march.plan!, include: false } }], p, cal, 2027))).toBeNull();
  });

  it("counts only the days earned by the time of the trip", () => {
    const earning = planner({ pto: { 2027: { days: 0, perMonth: 1, reserve: 0 } } });
    const ledger = ptoLedger([march, june], earning, cal, 2027);
    expect(ledger.rows.map((r) => r.left)).toEqual([1, -1]);
    expect(ledger.left).toBe(5);
    // One spare in early March, but using it would leave June even shorter.
    expect(spareBy(ledger, earning.pto[2027], 2027)("2027-03-01")).toBe(-1);
    expect(spareBy(ledger, earning.pto[2027], 2027)("2027-10-01")).toBe(3);
  });

  it("finds trips whose dates overlap, allowing back-to-back ones", () => {
    const names = (list: Trip[]) => overlaps(list).map((p) => p.map((t) => t.name));
    expect(names([trip("a", "2027-03-20", "2027-03-24"), trip("b", "2027-03-22", "2027-03-29")])).toEqual([["a", "b"]]);
    expect(names([trip("a", "2027-03-20", "2027-03-24"), trip("b", "2027-03-24", "2027-03-29", { leaveAfterWork: true })])).toEqual([]);
  });
});

describe("days at home", () => {
  it("gets 4 days for no PTO and 11 for 3, thanks to work-from-home Mondays and Fridays", () => {
    const march = { ...year, from: "2027-03-01", to: "2027-04-30" };
    expect(bestStays(0, march)[0]).toMatchObject({ days: 4, pto: 0, wfh: 2 });
    expect(bestStays(3, march)[0]).toMatchObject({ days: 11, pto: 3, wfh: 4 });
  });

  it("finds the free extra day at Thanksgiving, and runs past New Year at no cost", () => {
    expect(bestStays(0, { ...year, to: "2027-12-01" })[0]).toMatchObject({ start: "2027-11-25", end: "2027-11-29", days: 5 });
    expect(bestStays(0, { ...year, from: "2027-12-30" })[0]).toMatchObject({ start: "2027-12-31", end: "2028-01-03", pto: 0 });
  });

  it("stays clear of other trips, including the evening you'd fly", () => {
    const blocked = new Set(["2027-03-11"]);
    expect(bestStays(0, { ...year, from: "2027-03-12", to: "2027-03-15", blocked })).toMatchObject([{ start: "2027-03-13" }]);
  });

  it("round-trips a stay into a trip with the same cost and days", () => {
    for (const pto of [0, 2, 3]) {
      const stay = bestStays(pto, year)[0];
      const t = { ...trip("home", "", ""), ...stayToTrip(stay) };
      expect(ptoCost(tripDays(t, cal), 2027)).toBe(stay.pto);
      expect(daysThere(t)).toHaveLength(stay.days);
      expect(freeExtension(t, cal, new Set())).toEqual({ before: 0, after: 0 });
    }
  });

  it("points out free days a trip home leaves unused", () => {
    // Friday evening to Sunday: could leave Thursday evening and stay Monday.
    const t = trip("home", "2027-03-05", "2027-03-07", { kind: "home", leaveAfterWork: true });
    expect(freeExtension(t, cal, new Set())).toEqual({ before: 1, after: 1 });
  });

  it("matches a brute-force search when spreading PTO over several visits", () => {
    const s = { ...year, from: "2027-05-20", to: "2027-07-12", maxDays: 12 };
    const gapDays = 7;
    const stays: { start: string; end: string; days: number; pto: number }[] = [];
    for (let a = s.from; a <= s.to; a = addDays(a, 1)) {
      let pto = 0;
      for (let n = 1; n <= s.maxDays; n++) {
        const end = addDays(a, n - 1);
        if (end > s.to) break;
        if (cal.type(end) === "office") pto++;
        if (n >= 3) stays.push({ start: a, end, days: n, pto });
      }
    }
    for (const budget of [0, 1, 3, 5]) {
      let best = 0;
      for (const a of stays) if (a.pto <= budget) {
        best = Math.max(best, a.days);
        for (const b of stays) if (b.start > addDays(a.end, gapDays) && a.pto + b.pto <= budget) best = Math.max(best, a.days + b.days);
      }
      const got = planVisits({ ...s, visits: 2, pto: budget, gapDays });
      expect(got.reduce((n, w) => n + w.days, 0)).toBe(best);
      expect(got.reduce((n, w) => n + w.pto, 0)).toBeLessThanOrEqual(budget);
      if (got.length === 2) expect(got[1].start > addDays(got[0].end, gapDays)).toBe(true);
    }
  });

  it("doesn't use PTO before it's earned", () => {
    const got = planVisits({ ...year, visits: 1, pto: 3, gapDays: 0, ptoUsableBy: (d) => (d < "2027-10-01" ? 0 : 3) });
    expect(got[0].start >= "2027-10-01").toBe(true);
    expect(got[0].pto).toBe(3);
  });
});

describe("planner API", () => {
  const noKeys = Object.fromEntries(Object.keys(config.keys).map((k) => [k, ""])) as typeof config.keys;
  const makeApp = () => {
    const edit = createEditCatalog({ fetch: async () => new Response("") });
    return createApp({ store: new TripStore(null), registry: createRegistry(noKeys, { edit }), maps: createMaps({ offline: true }), edit });
  };

  it("starts with Monday and Friday at home, and saves only what changed", async () => {
    const app = makeApp();
    expect((await request(app).get("/api/planner").expect(200)).body).toMatchObject({ wfhDays: [1, 5], pto: {} });
    await request(app).patch("/api/planner").send({ pto: { 2027: { days: 15, perMonth: 0, reserve: 2 } } }).expect(200);
    await request(app).patch("/api/planner").send({ credits: [{ name: "Hotel credit", amount: 100, expires: "2027-06-30" }] }).expect(200);
    const saved = (await request(app).get("/api/planner")).body as Planner;
    expect(saved.pto[2027].days).toBe(15);
    expect(saved.credits[0]).toMatchObject({ id: expect.any(String), used: false });
  });

  it("rejects bad input", async () => {
    const app = makeApp();
    await request(app).patch("/api/planner").send({ wfhDays: [9] }).expect(400);
    await request(app).patch("/api/planner").send({ credits: [{ name: "x", expires: "soon" }] }).expect(400);
    await request(app).patch("/api/planner").send({ pto: { 2027: { days: -1 } } }).expect(400);
  });

  it("saves a trip's plan and an item's cancellation deadline", async () => {
    const app = makeApp();
    const plan = { kind: "home", include: true, leaveAfterWork: true, backBeforeWork: false, days: { "2027-03-09": "half" }, points: [] };
    const t = (await request(app).post("/api/trips").send({ name: "Home", destination: "Home", startDate: "2027-03-04", endDate: "2027-03-09", plan }).expect(201)).body as Trip;
    expect(t.plan).toEqual(plan);
    await request(app).patch(`/api/trips/${t.id}`).send({ plan: { ...plan, days: { "2027-03-09": "nap" } } }).expect(400);
    const url = `/api/trips/${t.id}/items`;
    const item = (await request(app).post(url).send({ category: "hotels", title: "Inn", cancelBy: "2027-03-01" }).expect(201)).body;
    expect(item.cancelBy).toBe("2027-03-01");
    expect((await request(app).patch(`${url}/${item.id}`).send({ cancelBy: "" }).expect(200)).body.cancelBy).toBeUndefined();
    await request(app).post(url).send({ category: "hotels", title: "Inn", cancelBy: "soon" }).expect(400);
  });
});
