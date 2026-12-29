import request from "supertest";
import { describe, expect, it } from "vitest";
import { DEFAULT_PLAN, DEFAULT_PLANNER } from "../shared/planner.ts";
import type { Planner, Trip } from "../shared/types.ts";
import { yearView, type YearView } from "../shared/yearView.ts";
import { createApp } from "../server/app.ts";
import { createAuth } from "../server/auth.ts";
import { config } from "../server/config.ts";
import { TripStore } from "../server/db.ts";
import { createEditCatalog } from "../server/edit.ts";
import { createMaps } from "../server/maps.ts";
import { createRegistry } from "../server/providers/index.ts";

const trip = (name: string, startDate: string, endDate: string, plan = {}): Trip => ({
  id: name, name, startDate, endDate, origin: "", destination: name, travelers: 1, budget: 0, currency: "USD", notes: "", items: [], checklist: [], scenarios: [], createdAt: "", updatedAt: "",
  plan: { ...DEFAULT_PLAN, ...plan },
});

describe("the year for the tasks app", () => {
  const planner: Planner = {
    ...DEFAULT_PLANNER,
    pto: { 2027: { days: 6, perMonth: 0, reserve: 0 } },
    sick: { 2027: { days: 5, perMonth: 0 } },
    daysOff: { "2027-03-02": "pto", "2027-03-06": "pto" }, // a Tuesday, and a Saturday that costs nothing
    entries: [
      { id: "a", categoryId: "medical", name: "Checkup", start: "2027-04-06", end: "2027-04-06", uses: "sick" },
      { id: "b", categoryId: "holiday", name: "Company day", start: "2027-08-04", end: "2027-08-04", uses: "off" },
      { id: "c", categoryId: "flights", name: "BOS to GRU", start: "2027-03-02", end: "2027-03-02", uses: "none" },
    ],
    credits: [
      { id: "old", name: "Expired", amount: 50, expires: "2026-12-31", used: false },
      { id: "new", name: "Hotel", amount: 100, expires: "2027-06-30", used: false, tripId: "June" },
    ],
  };
  const v = yearView(planner, [trip("June", "2027-06-07", "2027-06-11"), trip("Maybe", "2027-09-13", "2027-09-14", { include: false }), trip("July", "2027-07-12", "2027-07-13")], 2027, "2027-01-02");
  const day = (date: string) => v.days.find((d) => d.date === date);

  it("adds up PTO and sick days, and says which trip is short", () => {
    expect(v.pto).toEqual({ used: 8, left: -2, shortOn: "2027-07-12" });
    expect(v.sick).toMatchObject({ used: 1, left: 4 });
    expect(v.warnings).toEqual(["July is 2 PTO days short."]);
    expect(v.trips.map((t) => [t.name, t.included, t.pto, t.left])).toEqual([["June", true, 5, 0], ["July", true, 2, -2], ["Maybe", false, 2, undefined]]);
  });

  it("describes each day that has something on it", () => {
    expect(day("2027-03-02")).toMatchObject({ state: "pto", label: "PTO, BOS to GRU", bars: ["#f97316"], boxes: ["#f97316"] });
    expect(day("2027-03-06")).toBeUndefined();
    expect(day("2027-04-06")).toMatchObject({ state: "sick", label: "Sick day, Checkup", bars: ["#ec7fb4"] });
    expect(day("2027-04-06")!.boxes).toBeUndefined();
    expect(v.categories.filter((c) => c.box).map((c) => c.name)).toEqual(["Flights"]);
    expect(day("2027-06-08")).toMatchObject({ state: "pto", label: "June (PTO)" });
    expect(day("2027-08-04")).toMatchObject({ holiday: "Company day", label: "Company day" });
    expect(day("2027-09-14")).toBeUndefined(); // unticked trip
    expect(day("2027-09-13")).toMatchObject({ wfh: true, label: "Work-from-home day" });
  });

  it("lists the year's holidays and the credits still open", () => {
    expect(v.holidays).toContainEqual({ date: "2027-08-04", name: "Company day" });
    expect(v.holidays.every((h) => h.date.startsWith("2027-"))).toBe(true);
    expect(v.credits).toEqual([{ id: "new", name: "Hotel", amount: 100, expires: "2027-06-30", trip: "June" }]);
  });

  it("is only for someone signed in, and shows only their own", async () => {
    const edit = createEditCatalog({ fetch: async () => new Response("") });
    const noKeys = Object.fromEntries(Object.keys(config.keys).map((k) => [k, ""])) as typeof config.keys;
    const app = createApp({ store: new TripStore(null), edit, registry: createRegistry(noKeys, { edit }), maps: createMaps({ offline: true }), auth: createAuth({ password: "correct horse" }) });
    await request(app).get("/api/planner/year/2027").expect(401);
    const cookieOf = (res: request.Response) => res.headers["set-cookie"][0].split(";")[0];
    const owner = cookieOf(await request(app).post("/api/login").send({ password: "correct horse" }));
    const { token } = (await request(app).post("/api/people").set("Cookie", owner).send({ name: "Sam" })).body;
    const sam = cookieOf(await request(app).post("/api/join").send({ token, password: "sams password" }));
    await request(app).patch("/api/planner").set("Cookie", owner).send({ daysOff: { "2027-03-02": "sick" } }).expect(200);
    await request(app).post("/api/trips").set("Cookie", owner).send({ name: "Private", destination: "X", startDate: "2027-06-07", endDate: "2027-06-11" }).expect(201);
    const read = async (cookie: string) => (await request(app).get("/api/planner/year/2027").set("Cookie", cookie).expect(200)).body as YearView;
    expect(await read(owner)).toMatchObject({ sick: { used: 1 }, trips: [{ name: "Private" }] });
    expect(await read(sam)).toMatchObject({ sick: { used: 0 }, trips: [] });
    await request(app).get("/api/planner/year/27").set("Cookie", owner).expect(400);
  });
});
