import request from "supertest";
import { describe, expect, it } from "vitest";
import { CATEGORIES, gridCells, offerToItem, type Offer, type PriceGrid, type SearchResponse, type Trip, type TripItem } from "../shared/types.ts";
import { createApp } from "../server/app.ts";
import { config } from "../server/config.ts";
import { TripStore } from "../server/db.ts";
import { createAuth } from "../server/auth.ts";
import { createEditCatalog, parseEditPage, sameHotel } from "../server/edit.ts";
import { RedisStore } from "../server/redis.ts";
import { createMaps, decodePolyline } from "../server/maps.ts";
import { editPage } from "./fixtures/edit.ts";
import { googleFlights } from "./fixtures/serpapi.ts";
import { hotelsComHotelRegions, hotelsComRegions, hotelsComSearch } from "./fixtures/hotelscom.ts";
import { buildPlan, travelBudgetBase, tripsInPage } from "../server/travelBudget.ts";
import { destinationOf, variantsOf } from "../src/scenario.ts";
import { createRegistry } from "../server/providers/index.ts";
import type { Scenario, Watch } from "../shared/types.ts";

const noKeys = Object.fromEntries(Object.keys(config.keys).map((k) => [k, ""])) as typeof config.keys;
const fakeEdit = () => createEditCatalog({ fetch: async () => new Response(editPage) });
const makeApp = (today = () => "2027-01-10") => {
  const edit = fakeEdit();
  return createApp({ store: new TripStore(null), registry: createRegistry(noKeys, { edit }), maps: createMaps({ offline: true }), edit, today });
};

/** An app whose live providers are on, answered by canned SerpApi and Hotels.com responses. */
function makeLiveApp(today = () => "2027-01-10") {
  const calls: { url: URL; headers: Headers }[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, headers: new Headers(init?.headers) });
    if (url.host === "serpapi.com") return new Response(JSON.stringify(googleFlights));
    if (url.pathname === "/v2/regions") return new Response(JSON.stringify(url.searchParams.get("query")!.includes("Andaz") ? hotelsComHotelRegions : hotelsComRegions));
    if (url.pathname === "/v2/hotels/search") return new Response(JSON.stringify(hotelsComSearch));
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const edit = fakeEdit();
  const registry = createRegistry({ ...noKeys, SERPAPI_API_KEY: "test-key", RAPIDAPI_KEY: "rapid-key" }, { fetch: fetchImpl, edit });
  return { app: createApp({ store: new TripStore(null), registry, maps: createMaps({ offline: true }), edit, today }), calls };
}

const tripInput = { name: "Tokyo spring", origin: "New York", destination: "Tokyo", startDate: "2027-04-01", endDate: "2027-04-08", travelers: 2, budget: 6000, currency: "USD" };

const searches = {
  flights: { origin: "JFK", destination: "Tokyo", departDate: "2027-04-01", returnDate: "2027-04-08", adults: 2, cabin: "economy" },
  hotels: { location: "Tokyo", checkIn: "2027-04-01", checkOut: "2027-04-08", guests: 2, rooms: 1 },
  activities: { location: "Tokyo", date: "2027-04-02" },
  cars: { location: "Tokyo", pickupDate: "2027-04-01", dropoffDate: "2027-04-08" },
  dining: { location: "Tokyo", date: "2027-04-02" },
};

describe("search", () => {
  for (const category of CATEGORIES) {
    it(`shows no made-up ${category} results without a live source, only links to real sites`, async () => {
      const res = await request(makeApp()).post(`/api/search/${category}`).send(searches[category]).expect(200);
      const body = res.body as SearchResponse;
      expect(body).toMatchObject({ live: false, provider: "Not connected", offers: [] });
      expect(body.warnings[0]).toMatch(/No live data source/);
      expect(body.links.length).toBeGreaterThan(1);
      for (const link of body.links) expect(link.url).toMatch(/^https:\/\//);
    });
  }

  it("rejects bad input", async () => {
    const app = makeApp();
    await request(app).post("/api/search/hotels").send({ ...searches.hotels, checkOut: "2027-03-01" }).expect(400);
    await request(app).post("/api/search/flights").send({ ...searches.flights, departDate: "soon" }).expect(400);
    await request(app).post("/api/search/boats").send({}).expect(404);
  });

  it("reports every category as not connected without keys", async () => {
    const res = await request(makeApp()).get("/api/providers").expect(200);
    expect(res.body).toHaveLength(CATEGORIES.length);
    expect(res.body.every((p: { live: boolean; provider: string }) => !p.live && p.provider === "Not connected")).toBe(true);
  });

  it("reports flights and stays as live with a SerpApi key", async () => {
    const res = await request(makeLiveApp().app).get("/api/providers").expect(200);
    expect(res.body.filter((p: { live: boolean }) => p.live).map((p: { category: string }) => p.category)).toEqual(["flights", "hotels"]);
  });
});

describe("trips", () => {
  it("creates, updates and deletes a trip with items", async () => {
    const { app } = makeLiveApp();
    const created = (await request(app).post("/api/trips").send(tripInput).expect(201)).body as Trip;
    expect(created.checklist.length).toBeGreaterThan(0);

    const search = await request(app).post("/api/search/hotels").send(searches.hotels);
    const offer = search.body.offers[0] as Offer;
    const item = (await request(app).post(`/api/trips/${created.id}/items`).send(offerToItem(offer, created.travelers)).expect(201)).body;
    expect(item.cost.amount).toBe(offer.totalPrice.amount);
    expect(item.offerId).toBe(offer.id);

    await request(app).patch(`/api/trips/${created.id}/items/${item.id}`).send({ status: "booked", confirmation: "XYZ" }).expect(200);
    await request(app).patch(`/api/trips/${created.id}`).send({ notes: "Bring adapters", budget: 7000 }).expect(200);

    const trip = (await request(app).get(`/api/trips/${created.id}`).expect(200)).body as Trip;
    expect(trip.items[0]).toMatchObject({ status: "booked", confirmation: "XYZ" });
    expect(trip.notes).toBe("Bring adapters");
    expect(trip.budget).toBe(7000);

    await request(app).delete(`/api/trips/${created.id}/items/${item.id}`).expect(204);
    await request(app).delete(`/api/trips/${created.id}`).expect(204);
    await request(app).get(`/api/trips/${created.id}`).expect(404);
  });

  it("validates trips and items", async () => {
    const app = makeApp();
    await request(app).post("/api/trips").send({ ...tripInput, endDate: "2027-03-01" }).expect(400);
    await request(app).post("/api/trips").send({ ...tripInput, destination: "" }).expect(400);
    const trip = (await request(app).post("/api/trips").send(tripInput)).body as Trip;
    await request(app).post(`/api/trips/${trip.id}/items`).send({ category: "custom" }).expect(400);
    await request(app).post(`/api/trips/${trip.id}/items`).send({ category: "custom", title: "Train", status: "maybe" }).expect(400);
    await request(app).post(`/api/trips/${trip.id}/items`).send({ category: "custom", title: "Train to Kyoto", cost: { amount: 120 } }).expect(201);
  });
});

describe("itinerary data", () => {
  it("keeps the return flight's departure as a timeline moment", () => {
    const leg = (from: string, to: string, depart: string) => ({ from, to, depart, arrive: depart, durationMinutes: 780, stops: 0, stopCities: [], carrier: "ANA", flightNumber: "NH 9" });
    const offer: Offer = {
      id: "f1",
      category: "flights",
      provider: "Google Flights",
      title: "ANA · Nonstop",
      subtitle: "JFK → NRT → JFK",
      price: { amount: 900, currency: "USD" },
      priceUnit: "round trip / person",
      totalPrice: { amount: 1800, currency: "USD" },
      tags: [],
      details: {},
      bookingUrl: "https://www.google.com/travel/flights",
      legs: [leg("JFK", "NRT", "2027-04-01T11:00"), leg("NRT", "JFK", "2027-04-08T17:00")],
    };
    expect(offerToItem(offer, 2).moments).toEqual([{ label: "Return flight NRT → JFK", at: "2027-04-08T17:00" }]);
  });
});

describe("maps", () => {
  it("estimates a drive when offline", async () => {
    const res = await request(makeApp())
      .post("/api/geo/route")
      .send({ points: [{ lat: 35.77, lon: 140.39 }, { lat: 35.6762, lon: 139.6503 }] })
      .expect(200);
    expect(res.body.source).toBe("estimate");
    expect(res.body.distanceKm).toBeGreaterThan(60);
    expect(res.body.durationMinutes).toBeGreaterThan(40);
  });

  it("geocodes known cities without the network", async () => {
    const res = await request(makeApp()).get("/api/geo/search?q=Lisbon").expect(200);
    expect(res.body[0]).toMatchObject({ label: "Lisbon" });
  });

  it("rejects bad route input", async () => {
    await request(makeApp()).post("/api/geo/route").send({ points: [{ lat: 1, lon: 2 }] }).expect(400);
    await request(makeApp()).post("/api/geo/route").send({ points: [{ lat: 200, lon: 2 }, { lat: 1, lon: 2 }] }).expect(400);
  });

  it("decodes Google polylines", () => {
    expect(decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@")).toEqual([[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
  });
});

describe("price watch", () => {
  it("records one price per day and survives repeated checks", async () => {
    let day = "2027-01-10";
    const { app } = makeLiveApp(() => day);
    const offer = (await request(app).post("/api/search/flights").send(searches.flights)).body.offers[0] as Offer;
    const watch = (await request(app).post("/api/watches").send({ category: "flights", params: searches.flights, offerId: offer.id }).expect(201)).body as Watch;
    expect(watch.history).toEqual([{ date: day, amount: offer.totalPrice.amount, available: true }]);

    // Watching the same option again returns the existing watch.
    const again = await request(app).post("/api/watches").send({ category: "flights", params: searches.flights, offerId: offer.id }).expect(200);
    expect(again.body.id).toBe(watch.id);

    for (day of ["2027-01-11", "2027-01-12", "2027-01-12"]) await request(app).post("/api/watches/refresh").expect(200);
    const [updated] = (await request(app).get("/api/watches")).body as Watch[];
    expect(updated.history.map((h) => h.date)).toEqual(["2027-01-10", "2027-01-11", "2027-01-12"]);
    expect(updated.history.every((h) => h.available && h.amount === offer.totalPrice.amount)).toBe(true);

    await request(app).delete(`/api/watches/${watch.id}`).expect(204);
    expect((await request(app).get("/api/watches")).body).toEqual([]);
  });

  it("refuses to watch something that isn't in the results", async () => {
    await request(makeLiveApp().app).post("/api/watches").send({ category: "hotels", params: searches.hotels, offerId: "nope" }).expect(404);
  });
});

describe("scenarios", () => {
  it("saves scenarios and prunes removed items", async () => {
    const { app } = makeLiveApp();
    const trip = (await request(app).post("/api/trips").send(tripInput)).body as Trip;
    const offer = (await request(app).post("/api/search/flights").send(searches.flights)).body.offers[0] as Offer;
    const item = (await request(app).post(`/api/trips/${trip.id}/items`).send(offerToItem(offer, 2))).body;
    expect(item.points).toHaveLength(2);
    expect(item.durationMinutes).toBeGreaterThan(0);

    const scenario = {
      name: "Fly + drive",
      itemIds: [item.id, "missing"],
      drives: [{ from: { lat: 35.77, lon: 140.39, label: "NRT" }, to: { lat: 35.67, lon: 139.65, label: "Hotel" }, durationMinutes: 75, distanceKm: 70, source: "osrm", geometry: [] }],
    };
    const saved = (await request(app).patch(`/api/trips/${trip.id}`).send({ scenarios: [scenario] }).expect(200)).body as Trip;
    expect(saved.scenarios[0]).toMatchObject({ name: "Fly + drive", itemIds: [item.id] });
    expect(saved.scenarios[0].drives[0].id).toBeTruthy();

    await request(app).delete(`/api/trips/${trip.id}/items/${item.id}`).expect(204);
    const after = (await request(app).get(`/api/trips/${trip.id}`)).body as Trip;
    expect((after.scenarios as Scenario[])[0].itemIds).toEqual([]);

    await request(app).patch(`/api/trips/${trip.id}`).send({ scenarios: [{ name: "" }] }).expect(400);
  });
});

describe("price grids", () => {
  const flightGrid = { kind: "flights", name: "Bay Area", origins: "sfo, SFO", destinations: ["NRT"], dates: ["2027-04-01", "2027-04-02"], nights: 7, travelers: 2, cabin: "economy" };

  it("checks every route × date and records the cheapest, nonstop and Google's view", async () => {
    const { app, calls } = makeLiveApp();
    const grid = (await request(app).post("/api/grids").send(flightGrid).expect(201)).body as PriceGrid;
    expect(grid.origins).toEqual(["SFO"]); // de-duplicated and upper-cased
    const keys = gridCells(grid).map((c) => c.key);
    expect(keys).toEqual(["SFO|NRT|2027-04-01", "SFO|NRT|2027-04-02"]);

    const checked = (await request(app).post(`/api/grids/${grid.id}/check`).send({ keys }).expect(200)).body as PriceGrid;
    const cell = checked.cells["SFO|NRT|2027-04-01"];
    // The one-stop is cheapest; the nonstop's price is kept alongside.
    expect(cell.history).toEqual([{ date: "2027-01-10", low: 1420, alt: 1840 }]);
    expect(cell.options.map((o) => [o.title, o.stops])).toEqual([["Alaska + Japan Airlines · 1 stop", 1], ["United · Nonstop", 0]]);
    expect(cell).toMatchObject({ level: "low", typical: [1500, 2300] });
    expect(cell.googleHistory!.map((p) => p.amount)).toEqual([1980, 1910, 1840]);
    const serp = calls.filter((c) => c.url.host === "serpapi.com");
    expect(serp.map((c) => c.url.searchParams.get("return_date"))).toEqual(["2027-04-08", "2027-04-09"]);

    await request(app).post(`/api/grids/${grid.id}/check`).send({ keys: [] }).expect(400);
  });

  it("compares hotel areas with the median and the cheapest Chase Edit stay", async () => {
    const { app } = makeLiveApp();
    const grid = (await request(app).post("/api/grids").send({ kind: "hotels", destinations: ["Tokyo"], dates: ["2027-04-01"], nights: 7, travelers: 2 }).expect(201)).body as PriceGrid;
    const checked = (await request(app).post(`/api/grids/${grid.id}/check`).send({ keys: ["Tokyo|2027-04-01"] })).body as PriceGrid;
    const cell = checked.cells["Tokyo|2027-04-01"];
    expect(cell.history[0]).toEqual({ date: "2027-01-10", low: 1002, alt: 4270, median: 2636 });
    // Enough is kept to save the stay to a trip from the grid.
    expect(cell.options.find((o) => o.edit)).toMatchObject({ title: "Andaz Tokyo Toranomon Hills", edit: { brand: "Hyatt" }, start: "2027-04-01T15:00", provider: "Hotels.com" });
  });

  it("keeps a point per check day and keeps results through edits", async () => {
    let day = "2027-01-10";
    const { app } = makeLiveApp(() => day);
    const grid = (await request(app).post("/api/grids").send(flightGrid)).body as PriceGrid;
    const keys = ["SFO|NRT|2027-04-01"];
    await request(app).post(`/api/grids/${grid.id}/check`).send({ keys });
    await request(app).post(`/api/grids/${grid.id}/check`).send({ keys }); // same day: replaces, doesn't add
    day = "2027-01-13";
    await request(app).post(`/api/grids/${grid.id}/check`).send({ keys });

    const edited = (await request(app).patch(`/api/grids/${grid.id}`).send({ dates: ["2027-04-01", "2027-04-05"] }).expect(200)).body as PriceGrid;
    expect(Object.keys(edited.cells)).toEqual(["SFO|NRT|2027-04-01"]);
    expect(edited.cells["SFO|NRT|2027-04-01"].history.map((h) => h.date)).toEqual(["2027-01-10", "2027-01-13"]);
  });

  it("keeps grids within the free quotas and reports failures on the cell", async () => {
    const app = makeApp();
    const big = { ...flightGrid, origins: ["BWI", "DCA", "IAD"], destinations: ["SFO", "SJC", "OAK"], dates: ["2027-04-01", "2027-04-02", "2027-04-03", "2027-04-04", "2027-04-05"] };
    expect((await request(app).post("/api/grids").send(big).expect(400)).body.error).toMatch(/45 searches per check/);
    const grid = (await request(app).post("/api/grids").send(flightGrid)).body as PriceGrid;
    const checked = (await request(app).post(`/api/grids/${grid.id}/check`).send({ keys: ["SFO|NRT|2027-04-01"] })).body as PriceGrid;
    expect(checked.cells["SFO|NRT|2027-04-01"]).toMatchObject({ history: [], error: "No live flight source is connected" });
    await request(app).delete(`/api/grids/${grid.id}`).expect(204);
    await request(app).get(`/api/grids/${grid.id}`).expect(404);
  });

  it("watches one route every Thursday evening for the next 12 weeks, rolling forward", async () => {
    let day = "2027-01-10"; // a Sunday
    const { app, calls } = makeLiveApp(() => day);
    const body = { kind: "flights", name: "DC → Bay Area", origins: "IAD, DCA, BWI", destinations: "SFO, OAK, SJC", combineAirports: true, repeat: { weekdays: [4], weeks: 12 }, departWindow: [17, 24], nights: 0 };
    const grid = (await request(app).post("/api/grids").send(body).expect(201)).body as PriceGrid;
    expect(grid.dates).toHaveLength(12);
    expect(grid.dates[0]).toBe("2027-01-14");
    expect(grid.dates.at(-1)).toBe("2027-04-01");
    // All nine airport pairs in one search per Thursday.
    const specs = gridCells(grid);
    expect(specs).toHaveLength(12);
    expect(specs[0]).toMatchObject({ key: "IAD,DCA,BWI|SFO,OAK,SJC|2027-01-14", row: "IAD/DCA/BWI → SFO/OAK/SJC" });

    await request(app).post(`/api/grids/${grid.id}/check`).send({ keys: [specs[0].key] }).expect(200);
    const serp = calls.find((c) => c.url.host === "serpapi.com")!.url.searchParams;
    expect([serp.get("departure_id"), serp.get("arrival_id"), serp.get("outbound_times"), serp.get("type")]).toEqual(["IAD,DCA,BWI", "SFO,OAK,SJC", "17,23", "2"]);

    // A week and a bit later the first Thursday has passed: it drops off, a new one is added, and its old cell goes on the next save.
    day = "2027-01-18";
    const later = (await request(app).get(`/api/grids/${grid.id}`)).body as PriceGrid;
    expect([later.dates[0], later.dates.at(-1), later.dates.length]).toEqual(["2027-01-21", "2027-04-08", 12]);
    const rechecked = (await request(app).post(`/api/grids/${grid.id}/check`).send({ keys: [`IAD,DCA,BWI|SFO,OAK,SJC|2027-01-21`] })).body as PriceGrid;
    expect(Object.keys(rechecked.cells)).toEqual(["IAD,DCA,BWI|SFO,OAK,SJC|2027-01-21"]);

    // Switching back to picked dates, and bad input.
    const picked = (await request(app).patch(`/api/grids/${grid.id}`).send({ repeat: null, dates: ["2027-02-04"] }).expect(200)).body as PriceGrid;
    expect([picked.repeat, picked.dates]).toEqual([undefined, ["2027-02-04"]]);
    await request(app).post("/api/grids").send({ ...body, repeat: { weekdays: [], weeks: 12 } }).expect(400);
    await request(app).post("/api/grids").send({ ...body, departWindow: [18, 17] }).expect(400);
    // Any time of day sends no time filter.
    const anyTime = (await request(app).post("/api/grids").send({ ...body, departWindow: [0, 24] })).body as PriceGrid;
    expect(anyTime.departWindow).toBeUndefined();
  });
});

describe("connection check", () => {
  it("reports SerpApi searches left and whether Hotels.com answers", async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.host === "serpapi.com") return new Response(JSON.stringify({ plan_name: "Free Plan", searches_per_month: 250, plan_searches_left: 231 }));
      return new Response(JSON.stringify({ message: "You are not subscribed to this API." }), { status: 403 });
    }) as typeof fetch;
    const edit = fakeEdit();
    const app = createApp({ store: new TripStore(null), registry: createRegistry(noKeys, { edit }), maps: createMaps({ offline: true }), edit, keys: { ...noKeys, SERPAPI_API_KEY: "k", RAPIDAPI_KEY: "r" }, providerFetch: fetchImpl });
    const res = await request(app).get("/api/providers/check").expect(200);
    expect(res.body).toEqual([
      { name: "SerpApi (Google Flights)", configured: true, ok: true, detail: "Free Plan: 231 of 250 searches left this month" },
      { name: "Hotels.com (RapidAPI)", configured: true, ok: false, detail: "You are not subscribed to this API." },
    ]);
    expect((await request(app).get("/api/providers/usage").expect(200)).body).toEqual({ configured: true, left: 231, limit: 250, plan: "Free Plan" });
    expect((await request(makeApp()).get("/api/providers/usage")).body).toEqual({ configured: false });
    const none = await request(makeApp()).get("/api/providers/check");
    expect(none.body.every((r: { configured: boolean }) => !r.configured)).toBe(true);
  });
});

describe("workshop plans", () => {
  it("keeps each plan's own schedule, dropping bad or stale entries", async () => {
    const app = makeApp();
    const trip = (await request(app).post("/api/trips").send(tripInput)).body as Trip;
    const dinner = (await request(app).post(`/api/trips/${trip.id}/items`).send({ category: "dining", title: "Sushi", start: "2027-04-02T19:00" })).body as TripItem;
    const scenarios = [
      { name: "Plan A", itemIds: [dinner.id], drives: [] },
      { name: "Plan B", itemIds: [dinner.id], drives: [], times: { [dinner.id]: { start: "2027-04-05T20:00", end: "soon" }, ghost: { start: "2027-04-01T10:00" } } },
    ];
    const saved = (await request(app).patch(`/api/trips/${trip.id}`).send({ scenarios }).expect(200)).body as Trip;
    expect(saved.scenarios[0].times).toEqual({});
    expect(saved.scenarios[1].times).toEqual({ [dinner.id]: { start: "2027-04-05T20:00" } });
    // The saved item itself doesn't move.
    expect(saved.items[0].start).toBe("2027-04-02T19:00");
  });

  it("makes one plan per flight and names where each goes", () => {
    const flight = (id: string, to: string) => ({ id, category: "flights", title: `Fly to ${to}`, location: `SFO → ${to}` }) as TripItem;
    const hotel = { id: "h", category: "hotels", title: "Hotel", location: "Shinjuku, Tokyo" } as TripItem;
    const t = { items: [flight("f1", "NRT"), flight("f2", "KIX"), hotel] } as Trip;
    const base = { id: "a", name: "Plan A", itemIds: ["f1", "h"], drives: [], notes: "", createdAt: "" };
    const variants = variantsOf(base, t, "flights");
    expect(variants.map((v) => v.itemIds)).toEqual([["h", "f1"], ["h", "f2"]]);
    expect(variants.map((v) => destinationOf(v.itemIds.map((id) => t.items.find((i) => i.id === id)!)))).toEqual(["NRT", "KIX"]);
    expect(destinationOf([hotel])).toBe("Shinjuku, Tokyo");
  });

  it("shows why a live search failed instead of a bare error", async () => {
    const failing = (async () => new Response(JSON.stringify({ error: "Invalid API key." }), { status: 401 })) as unknown as typeof fetch;
    const edit = fakeEdit();
    const app = createApp({ store: new TripStore(null), registry: createRegistry({ ...noKeys, SERPAPI_API_KEY: "bad" }, { fetch: failing, edit }), maps: createMaps({ offline: true }), edit });
    const res = await request(app).post("/api/search/flights").send(searches.flights).expect(502);
    expect(res.body.error).toBe("Google Flights (SerpApi) search failed: SerpApi: Invalid API key.");
  });
});

describe("live providers (SerpApi flights, Hotels.com stays)", () => {
  it("maps Google Flights results and price insights", async () => {
    const { app, calls } = makeLiveApp();
    const res = await request(app).post("/api/search/flights").send({ ...searches.flights, origin: "San Francisco", destination: "NRT" }).expect(200);
    const body = res.body as SearchResponse;
    expect(body.live).toBe(true);
    expect(body.provider).toBe("Google Flights (SerpApi)");
    expect(calls[0].url.searchParams.get("departure_id")).toBe("SFO");
    expect(calls[0].url.searchParams.get("type")).toBe("1");
    expect(body.offers).toHaveLength(2);
    const [nonstop, oneStop] = body.offers;
    expect(nonstop).toMatchObject({ title: "United · Nonstop", totalPrice: { amount: 1840 }, price: { amount: 920 }, durationMinutes: 690 });
    expect(nonstop.legs![0]).toMatchObject({ from: "SFO", to: "NRT", depart: "2027-04-01T11:05", arrive: "2027-04-02T14:35", stops: 0 });
    expect(nonstop.tags).toContain("Google best");
    expect(oneStop.legs![0]).toMatchObject({ stops: 1, stopCities: ["SEA"], carrier: "Alaska + Japan Airlines" });
    expect(body.insights[0]).toMatch(/low right now \(usually \$1,500–\$2,300\)/);
  });

  it("asks for an airport code when it can't work one out", async () => {
    const { app } = makeLiveApp();
    const res = await request(app).post("/api/search/flights").send({ ...searches.flights, origin: "Atlantis" }).expect(400);
    expect(res.body.error).toMatch(/airport code/);
  });

  it("maps Hotels.com results with Chase Edit badges", async () => {
    const { app, calls } = makeLiveApp();
    const res = await request(app).post("/api/search/hotels").send(searches.hotels).expect(200);
    const body = res.body as SearchResponse;
    expect(body).toMatchObject({ live: true, provider: "Hotels.com" });
    expect(calls.every((c) => c.url.host === "hotels-com-provider.p.rapidapi.com")).toBe(true);
    // The region lookup may already be cached from an earlier search.
    const search = calls.find((c) => c.url.pathname === "/v2/hotels/search")!;
    expect(search.headers.get("x-rapidapi-key")).toBe("rapid-key");
    expect(search.url.searchParams.get("region_id")).toBe("179900");
    expect(search.url.searchParams.get("checkin_date")).toBe("2027-04-01");

    const [gracery, andaz, ...rest] = body.offers;
    expect(rest).toHaveLength(0); // the property without a rate is dropped
    expect(gracery).toMatchObject({ title: "Hotel Gracery Shinjuku", price: { amount: 140 }, totalPrice: { amount: 1002 }, rating: 4.3, location: "Shinjuku, Tokyo" });
    expect(gracery.bookingUrl).toBe("https://www.hotels.com/h1167834.Hotel-Information?chkin=2027-04-01&chkout=2027-04-08&rm1=a2");
    expect(gracery.edit).toBeUndefined();
    expect(andaz.totalPrice.amount).toBe(610 * 7);
    expect(andaz.edit).toMatchObject({ brand: "Hyatt", selectCredit: false });
    expect(andaz.tags.slice(0, 2)).toEqual(["Chase Edit", "Free cancellation"]);
    expect(andaz.points![0]).toMatchObject({ lat: 35.6672, lon: 139.7497 });
  });

  it("puts a hotel searched for by name first", async () => {
    const { app } = makeLiveApp();
    const res = await request(app).post("/api/search/hotels").send({ ...searches.hotels, location: "Andaz Tokyo, Tokyo" }).expect(200);
    expect((res.body as SearchResponse).offers[0]).toMatchObject({ title: "Andaz Tokyo Toranomon Hills" });
    expect((res.body as SearchResponse).offers[0].tags).toContain("Matches your search");
  });

  it("price-watches live results across days", async () => {
    const { app } = makeLiveApp();
    const offer = (await request(app).post("/api/search/hotels").send(searches.hotels)).body.offers[0] as Offer;
    const watch = (await request(app).post("/api/watches").send({ category: "hotels", params: searches.hotels, offerId: offer.id }).expect(201)).body as Watch;
    expect(watch.provider).toBe("Hotels.com");
    const [refreshed] = (await request(app).post("/api/watches/refresh").expect(200)).body as Watch[];
    expect(refreshed.history.at(-1)).toMatchObject({ amount: 1002, available: true });
  });
});

describe("export to the travel budget", () => {
  const item = (fields: Partial<TripItem>): TripItem => ({
    id: Math.random().toString(36).slice(2),
    category: "custom",
    status: "shortlisted",
    title: "Item",
    subtitle: "",
    cost: { amount: 0, currency: "USD" },
    provider: "Manual entry",
    details: {},
    addedAt: "2027-01-01T00:00:00Z",
    ...fields,
  });
  const trip: Trip = {
    id: "t1",
    name: "Tokyo spring",
    origin: "New York",
    destination: "Tokyo",
    startDate: "2027-04-01",
    endDate: "2027-04-04",
    travelers: 2,
    budget: 6000,
    currency: "USD",
    notes: "",
    checklist: [],
    scenarios: [],
    createdAt: "",
    updatedAt: "",
    items: [
      item({ category: "flights", status: "booked", title: "ANA · Nonstop", start: "2027-04-01T11:05", end: "2027-04-02T14:35", cost: { amount: 1800, currency: "USD" }, confirmation: "ABC123", moments: [{ label: "Return flight NRT → JFK", at: "2027-04-05T17:20" }] }),
      item({ category: "hotels", status: "booked", title: "Andaz Tokyo", start: "2027-04-02T15:00", end: "2027-04-04T11:00", location: "Toranomon, Tokyo", bookingUrl: "https://www.hotels.com/h13304906.Hotel-Information" }),
      item({ category: "hotels", status: "shortlisted", title: "Backup hotel", start: "2027-04-02T15:00", end: "2027-04-05T11:00" }),
      item({ category: "cars", status: "shortlisted", title: "Toyota Yaris", start: "2027-04-03T09:00", end: "2027-04-04T09:00", cost: { amount: 120, currency: "USD" } }),
      item({ category: "activities", title: "teamLab Planets", start: "2027-04-03T10:10", cost: { amount: 70, currency: "USD" }, durationMinutes: 120 }),
      item({ category: "dining", status: "idea", title: "Sushi Saito", cost: { amount: 400, currency: "USD" } }),
      item({ title: "JR Pass" }),
    ],
  };

  it("maps a trip onto events, days and ideas", () => {
    const plan = buildPlan(trip);
    // Widened to cover the return flight on the 5th.
    expect(plan.trip).toEqual({ name: "Tokyo spring", start_date: "2027-04-01", end_date: "2027-04-05" });
    expect(plan.events.map((e) => [e.date, e.start_hour, e.end_hour, e.status, e.title])).toEqual([
      ["2027-04-01", 11, 24, "transit", "ANA · Nonstop"], // overnight: runs to midnight
      ["2027-04-03", 10, 12, "not_booked", "teamLab Planets"],
      ["2027-04-05", 17, 18, "transit", "Return flight NRT → JFK · ANA · Nonstop"],
    ]);
    expect(plan.events[0].notes).toContain("Confirmation: ABC123");
    // The booked stay wins its nights; the backup only fills the night it alone covers.
    expect(plan.days.map((d) => [d.date, d.accommodation ?? "", d.accommodation_status ?? "", d.car ?? ""])).toEqual([
      ["2027-04-02", "Andaz Tokyo", "CONFIRMED", ""],
      ["2027-04-03", "Andaz Tokyo", "CONFIRMED", "Toyota Yaris"],
      ["2027-04-04", "Backup hotel", "", "Toyota Yaris"],
    ]);
    expect(plan.days[0].stay_address).toBe("Toranomon, Tokyo");
    expect(plan.ideas).toEqual(["Sushi Saito — $400", "JR Pass"]);
    expect(plan.doc).toContain("- [x] ANA · Nonstop — $1,800 — conf ABC123");
  });

  /** The travel budget's Trips page as Next.js sends it: JSON in script pushes, split anywhere, with "<" escaped. */
  const tripsPage = (trips: object[]) => {
    const data = `1:["$","div",null,{"trips":["not","these"]}]\n2:["$","$L17",null,${JSON.stringify({ trips, today: "2027-01-01" })}]\n`;
    const push = (text: string) => `<script nonce="x">self.__next_f.push(${JSON.stringify([1, text]).replace(/</g, "\\u003c")})</script>`;
    return `<html><script>(self.__next_f=self.__next_f||[]).push([0])</script>${push(data.slice(0, 90))}${push(data.slice(90))}</html>`;
  };

  it("reads the trips in the travel budget's Trips page", () => {
    const row = { id: 7, name: 'Ski "Tahoe" ]</script> 日本', start_date: "2027-02-04", end_date: "2027-02-07", done: false, doc: "[x] \\", spent: 0 };
    expect(tripsInPage(tripsPage([row, { ...row, id: 8, name: "$$5 trip" }]))).toEqual([
      { id: 7, name: row.name, start: "2027-02-04", end: "2027-02-07" },
      { id: 8, name: "$5 trip", start: "2027-02-04", end: "2027-02-07" },
    ]);
    expect(tripsInPage(tripsPage([]))).toEqual([]);
    expect(() => tripsInPage("<html>Something else</html>")).toThrow("may have changed");
  });

  it("lists travel budget trips and keeps the picked ones on the planner", async () => {
    const { db, fetchImpl } = fakeTravelBudget();
    db.trips.set(2, { name: "Later", start_date: "2027-05-20", end_date: "2027-06-02" });
    db.trips.set(1, { name: "Sooner", start_date: "2027-02-04", end_date: "2027-02-07" });
    const app = makeExportApp(fetchImpl);
    await request(app).post("/api/travel-budget/trips").send({}).expect(400);
    expect((await request(app).post("/api/travel-budget/trips").send({ username: "jason", password: "nope" }).expect(502)).body.error).toContain("Invalid username or password");
    const list = (await request(app).post("/api/travel-budget/trips").send({ username: "jason", password: "pw" }).expect(200)).body;
    expect(list).toEqual([
      { id: 1, name: "Sooner", start: "2027-02-04", end: "2027-02-07" },
      { id: 2, name: "Later", start: "2027-05-20", end: "2027-06-02" },
    ]);
    expect((await request(app).patch("/api/planner").send({ pulledTrips: list }).expect(200)).body.pulledTrips).toEqual(list);
    await request(app).patch("/api/planner").send({ pulledTrips: [{ ...list[0], end: "2027-02-01" }] }).expect(400);
  });

  /** A stand-in for travel.jascui.com's API routes, with the same login and validation rules. */
  function fakeTravelBudget() {
    const db = { trips: new Map<number, Record<string, unknown>>(), events: new Map<number, Record<string, unknown>>(), ideas: new Map<number, Record<string, unknown>>(), days: new Map<string, Record<string, unknown>>() };
    let nextId = 1;
    const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (url.pathname === "/api/auth") {
        return body.username === "jason" && body.password === "pw" ? json({ ok: true }, 200, { "Set-Cookie": "travel_session=jason:1:abc; HttpOnly; Path=/" }) : json({ error: "Invalid username or password" }, 401);
      }
      if (new Headers(init?.headers).get("Cookie") !== "travel_session=jason:1:abc") return json({ error: "Unauthorized" }, 401);
      if (url.pathname === "/trips") return new Response(tripsPage([...db.trips].map(([id, t]) => ({ id, ...t }))));
      if (url.pathname.startsWith("/trips/")) return new Response("", { status: db.trips.has(Number(url.pathname.split("/")[2])) ? 200 : 404 });
      const [, , table, id] = url.pathname.split("/");
      if (table === "days") {
        if (!db.trips.has(body.trip_id)) return json({ error: "That person or trip doesn't exist" }, 400);
        const key = `${body.trip_id}:${body.date}`;
        db.days.set(key, { ...db.days.get(key), ...body });
        return json({ ok: true });
      }
      const rows = table === "trips" ? db.trips : table === "events" ? db.events : db.ideas;
      if (method === "POST") {
        if (table !== "trips" && !db.trips.has(body.trip_id)) return json({ error: "That person or trip doesn't exist" }, 400);
        const newId = nextId++;
        rows.set(newId, body);
        return json({ id: newId }, 201);
      }
      if (method === "PUT") rows.set(Number(id), { ...rows.get(Number(id)), ...body });
      if (method === "DELETE") rows.delete(Number(id));
      return json({ ok: true });
    }) as typeof fetch;
    return { db, fetchImpl };
  }

  const makeExportApp = (fetchImpl: typeof fetch, login: { username?: string; password?: string } = {}) => {
    const edit = fakeEdit();
    return createApp({ store: new TripStore(null), registry: createRegistry(noKeys, { edit }), maps: createMaps({ offline: true }), edit, travelBudget: { url: "https://travel.jascui.test", fetch: fetchImpl, ...login } });
  };

  it("sends an old jascui.com travel budget URL to travel.jascui.com", () => {
    expect(travelBudgetBase("https://www.jascui.com/")).toBe("https://travel.jascui.com");
    expect(travelBudgetBase("https://jascui.com")).toBe("https://travel.jascui.com");
    expect(travelBudgetBase("https://travel.jascui.com/")).toBe("https://travel.jascui.com");
    expect(travelBudgetBase("http://localhost:3200")).toBe("http://localhost:3200");
  });

  it("creates the trip, then replaces only what it wrote on re-export", async () => {
    const { db, fetchImpl } = fakeTravelBudget();
    const app = makeExportApp(fetchImpl);
    expect((await request(app).get("/api/travel-budget").expect(200)).body).toEqual({ url: "https://travel.jascui.test", savedLogin: false });
    const created = (await request(app).post("/api/trips").send({ ...tripInput, startDate: "2027-04-01", endDate: "2027-04-04" })).body as Trip;
    const hotel = (await request(app).post(`/api/trips/${created.id}/items`).send({ category: "hotels", title: "Andaz Tokyo", status: "booked", start: "2027-04-02T15:00", end: "2027-04-04T11:00" })).body as TripItem;
    await request(app).post(`/api/trips/${created.id}/items`).send({ category: "activities", title: "teamLab", start: "2027-04-03T10:00" });
    await request(app).post(`/api/trips/${created.id}/items`).send({ category: "custom", title: "JR Pass", status: "idea" });

    const first = (await request(app).post(`/api/trips/${created.id}/export/travel-budget`).send({ username: "jason", password: "pw" }).expect(200)).body as Trip;
    expect(first.travelBudget).toMatchObject({ url: `https://travel.jascui.test/trips/${first.travelBudget!.tripId}`, days: ["2027-04-02", "2027-04-03"] });
    expect(db.trips.get(first.travelBudget!.tripId)).toMatchObject({ name: "Tokyo spring", start_date: "2027-04-01", doc: expect.stringContaining("## From Trip Workshop") });
    expect([...db.events.values()]).toEqual([expect.objectContaining({ title: "teamLab", date: "2027-04-03", start_hour: 10, end_hour: 13, status: "not_booked" })]);
    expect([...db.ideas.values()]).toEqual([expect.objectContaining({ text: "JR Pass" })]);
    expect(db.days.get(`${first.travelBudget!.tripId}:2027-04-03`)).toMatchObject({ accommodation: "Andaz Tokyo", accommodation_status: "CONFIRMED" });

    // Something added by hand on the travel budget survives a re-export.
    db.events.set(999, { trip_id: first.travelBudget!.tripId, title: "Dinner with Ken" });
    await request(app).patch(`/api/trips/${created.id}/items/${hotel.id}`).send({ end: "2027-04-03T11:00" });
    const second = (await request(app).post(`/api/trips/${created.id}/export/travel-budget`).send({ username: "jason", password: "pw" }).expect(200)).body as Trip;
    expect(second.travelBudget!.tripId).toBe(first.travelBudget!.tripId);
    expect(db.trips.size).toBe(1);
    expect([...db.events.values()].map((e) => e.title).sort()).toEqual(["Dinner with Ken", "teamLab"]);
    expect(db.ideas.size).toBe(1);
    expect(db.days.get(`${first.travelBudget!.tripId}:2027-04-03`)).toMatchObject({ accommodation: "", accommodation_status: "" });

    // Deleted on the site since: the next export makes a new trip.
    db.trips.clear();
    const third = (await request(app).post(`/api/trips/${created.id}/export/travel-budget`).send({ username: "jason", password: "pw" }).expect(200)).body as Trip;
    expect(third.travelBudget!.tripId).not.toBe(first.travelBudget!.tripId);
    expect(db.trips.size).toBe(1);
  });

  it("exports as a new trip without touching what's there, and leaves nothing behind if it fails", async () => {
    const { db, fetchImpl } = fakeTravelBudget();
    let failIdeas = false;
    const writes: string[] = [];
    const app = makeExportApp((async (input: string, init?: RequestInit) => {
      const path = new URL(input).pathname;
      if (path !== "/api/auth") writes.push(`${init?.method ?? "GET"} ${path}`);
      return failIdeas && path === "/api/ideas" ? new Response("{}", { status: 500 }) : fetchImpl(input, init);
    }) as typeof fetch, { username: "jason", password: "pw" });
    const t = (await request(app).post("/api/trips").send({ ...tripInput, plan: { kind: "away", include: true, points: [{ programId: "secret-miles", points: 5000 }] } })).body as Trip;
    await request(app).post(`/api/trips/${t.id}/items`).send({ category: "custom", title: "JR Pass", status: "idea" });
    const url = `/api/trips/${t.id}/export/travel-budget`;

    const first = (await request(app).post(url).send({ asNew: true }).expect(200)).body as Trip;
    const before = structuredClone(db.trips.get(first.travelBudget!.tripId));
    expect(JSON.stringify([...db.trips.values()])).not.toContain("secret-miles");
    writes.length = 0;
    const second = (await request(app).post(url).send({ asNew: true }).expect(200)).body as Trip;
    expect(second.travelBudget!.tripId).not.toBe(first.travelBudget!.tripId);
    expect(db.trips.get(first.travelBudget!.tripId)).toEqual(before);
    expect(writes).toEqual(["POST /api/trips", `PUT /api/trips/${second.travelBudget!.tripId}`, "POST /api/ideas"]);

    failIdeas = true;
    const failed = await request(app).post(url).send({ asNew: true }).expect(502);
    expect(failed.body.error).toMatch(/Nothing was added/);
    expect(db.trips.size).toBe(2);
    expect(((await request(app).get(`/api/trips/${t.id}`)).body as Trip).travelBudget!.tripId).toBe(second.travelBudget!.tripId);
  });

  it("exports one Workshop plan with its own schedule", async () => {
    const { db, fetchImpl } = fakeTravelBudget();
    const app = makeExportApp(fetchImpl, { username: "jason", password: "pw" });
    const t = (await request(app).post("/api/trips").send(tripInput)).body as Trip;
    const a = (await request(app).post(`/api/trips/${t.id}/items`).send({ category: "activities", title: "teamLab", start: "2027-04-03T10:00" })).body as TripItem;
    await request(app).post(`/api/trips/${t.id}/items`).send({ category: "activities", title: "Not in this plan", start: "2027-04-04T10:00" });
    const withPlan = (await request(app).patch(`/api/trips/${t.id}`).send({ scenarios: [{ name: "Plan B", itemIds: [a.id], drives: [], times: { [a.id]: { start: "2027-04-06T14:00" } } }] })).body as Trip;
    await request(app).post(`/api/trips/${t.id}/export/travel-budget`).send({ scenarioId: withPlan.scenarios[0].id }).expect(200);
    expect([...db.trips.values()][0]).toMatchObject({ name: "Tokyo spring · Plan B" });
    expect([...db.events.values()]).toEqual([expect.objectContaining({ title: "teamLab", date: "2027-04-06", start_hour: 14 })]);
    await request(app).post(`/api/trips/${t.id}/export/travel-budget`).send({ scenarioId: "gone" }).expect(404);
  });

  it("uses a login saved on the server and reports a bad one", async () => {
    const { fetchImpl } = fakeTravelBudget();
    const saved = makeExportApp(fetchImpl, { username: "jason", password: "pw" });
    expect((await request(saved).get("/api/travel-budget")).body.savedLogin).toBe(true);
    const t = (await request(saved).post("/api/trips").send(tripInput)).body as Trip;
    await request(saved).post(`/api/trips/${t.id}/export/travel-budget`).send({}).expect(200);

    const app = makeExportApp(fetchImpl);
    const u = (await request(app).post("/api/trips").send(tripInput)).body as Trip;
    await request(app).post(`/api/trips/${u.id}/export/travel-budget`).send({}).expect(400);
    const bad = await request(app).post(`/api/trips/${u.id}/export/travel-budget`).send({ username: "jason", password: "nope" }).expect(502);
    expect(bad.body.error).toMatch(/sign-in failed: Invalid username or password/);
  });
});

describe("Chase Edit list", () => {
  it("parses the edithotelsearch.com page", () => {
    const hotels = parseEditPage(editPage);
    expect(hotels).toHaveLength(3);
    expect(hotels.find((h) => h.brand === "IHG")!.selectCredit).toBe(true);
    expect(hotels.find((h) => h.brand === "Hyatt")!.selectCredit).toBe(false);
    expect(() => parseEditPage("<html></html>")).toThrow(/format may have changed/);
  });

  it("matches hotel names loosely but not wrongly", () => {
    expect(sameHotel("Andaz Tokyo Toranomon Hills", "Andaz Tokyo")).toBe(true);
    expect(sameHotel("InterContinental Tokyo Bay", "Hotel InterContinental Tokyo Bay")).toBe(true);
    expect(sameHotel("Andaz Tokyo Toranomon Hills", "Hotel Gracery Shinjuku")).toBe(false);
    expect(sameHotel("Four Seasons Hotel Tokyo at Marunouchi", "Four Seasons Hotel Tokyo at Otemachi")).toBe(false);
  });

  it("lists Edit hotels for a destination", async () => {
    const res = await request(makeApp()).get("/api/edit?location=Tokyo").expect(200);
    expect(res.body.total).toBe(3);
    expect(res.body.hotels.map((h: { name: string }) => h.name)).toEqual(["Andaz Tokyo Toranomon Hills", "InterContinental Tokyo Bay"]);
    await request(makeApp()).get("/api/edit").expect(400);
  });
});

describe("password login", () => {
  const makeAuthed = () => {
    const edit = fakeEdit();
    return createApp({
      store: new TripStore(null),
      registry: createRegistry(noKeys, { edit }),
      maps: createMaps({ offline: true }),
      edit,
      auth: createAuth({ password: "correct horse" }),
    });
  };

  it("keeps the API closed until you log in", async () => {
    const app = makeAuthed();
    expect((await request(app).get("/api/session")).body).toEqual({ authRequired: true, authenticated: false });
    await request(app).get("/api/trips").expect(401);
    await request(app).get("/api/health").expect(200);
    await request(app).post("/api/login").send({ password: "wrong" }).expect(401);

    const login = await request(app).post("/api/login").send({ password: "correct horse" }).expect(200);
    const cookie = login.headers["set-cookie"][0].split(";")[0];
    expect(login.headers["set-cookie"][0]).toMatch(/HttpOnly; SameSite=Lax/);
    await request(app).get("/api/trips").set("Cookie", cookie).expect(200);
    await request(app).get("/api/trips").set("Cookie", `${cookie.slice(0, -2)}xx`).expect(401);
    await request(app).get("/api/trips").set("Cookie", "tw_session=99999999999999.forged").expect(401);
  });

  it("rate-limits password guessing", async () => {
    const app = makeAuthed();
    for (let i = 0; i < 10; i++) await request(app).post("/api/login").send({ password: `guess${i}` }).expect(401);
    await request(app).post("/api/login").send({ password: "correct horse" }).expect(429);
  });

  it("has no scheduled price checks to call", async () => {
    await request(makeApp()).get("/api/cron/watch").expect(404);
  });
});

describe("Redis store", () => {
  /** Minimal in-memory stand-in for Upstash's REST API. */
  function fakeUpstash() {
    const db = new Map<string, Map<string, string> | string>();
    return (async (_url: string | URL | Request, init?: RequestInit) => {
      const [cmd, key, ...rest] = JSON.parse(String(init!.body)) as string[];
      const hash = (db.get(key) as Map<string, string>) ?? new Map<string, string>();
      const result =
        cmd === "HSET" ? (db.set(key, hash.set(rest[0], rest[1])), 1)
        : cmd === "HGET" ? hash.get(rest[0]) ?? null
        : cmd === "HGETALL" ? [...hash].flat()
        : cmd === "HDEL" ? (hash.delete(rest[0]) ? 1 : 0)
        : cmd === "SET" ? (db.set(key, rest[0]), "OK")
        : cmd === "GET" ? (typeof db.get(key) === "string" ? db.get(key) : null)
        : null;
      return new Response(JSON.stringify({ result }));
    }) as typeof fetch;
  }

  it("runs the whole trip flow on Redis", async () => {
    const store = new RedisStore({ url: "https://redis.test", token: "t" }, fakeUpstash());
    const edit = createEditCatalog({ cache: store, fetch: async () => new Response(editPage) });
    const app = createApp({ store, registry: createRegistry(noKeys, { edit }), maps: createMaps({ offline: true }), edit, today: () => "2027-01-10" });
    const trip = (await request(app).post("/api/trips").send(tripInput).expect(201)).body as Trip;
    await request(app).patch(`/api/trips/${trip.id}`).send({ notes: "hello" }).expect(200);
    expect((await request(app).get("/api/trips")).body[0]).toMatchObject({ id: trip.id, notes: "hello", scenarios: [] });
    await request(app).get("/api/edit?location=Tokyo").expect(200);
    expect(await store.getCache("edit-hotels")).toMatchObject({ value: expect.stringContaining("Andaz") });
    await request(app).delete(`/api/trips/${trip.id}`).expect(204);
    expect((await request(app).get("/api/trips")).body).toEqual([]);
  });
});
