import request from "supertest";
import { describe, expect, it } from "vitest";
import type { Person, Planner, Trip } from "../shared/types.ts";
import { createApp } from "../server/app.ts";
import { createAuth } from "../server/auth.ts";
import { config } from "../server/config.ts";
import { TripStore } from "../server/db.ts";
import { createEditCatalog } from "../server/edit.ts";
import { createMaps } from "../server/maps.ts";
import { createRegistry } from "../server/providers/index.ts";
import { RedisStore } from "../server/redis.ts";

const noKeys = Object.fromEntries(Object.keys(config.keys).map((k) => [k, ""])) as typeof config.keys;
const OWNER_PASSWORD = "correct horse";
const plan = { kind: "away", include: true, leaveAfterWork: false, backBeforeWork: false, days: {}, points: [{ programId: "secret-miles", points: 5000, spent: false }] };

async function setup({ now = Date.now } = {}) {
  const edit = createEditCatalog({ fetch: async () => new Response("") });
  const store = new TripStore(null);
  const app = createApp({
    store, edit, registry: createRegistry(noKeys, { edit }), maps: createMaps({ offline: true }), auth: createAuth({ password: OWNER_PASSWORD, now }),
    travelBudget: { url: "https://travel.jascui.test", username: "owner", password: "pw", fetch: (async () => new Response("{}", { status: 500 })) as typeof fetch },
  });
  const cookieOf = (res: request.Response) => res.headers["set-cookie"][0].split(";")[0];
  /** Requests as one signed-in person. */
  const as = (cookie: string) => {
    const call = (method: "get" | "post" | "patch" | "put" | "delete") => (url: string, body?: object) => request(app)[method](url).set("Cookie", cookie).send(body);
    return { get: call("get"), post: call("post"), patch: call("patch"), put: call("put"), delete: call("delete") };
  };
  const owner = as(cookieOf(await request(app).post("/api/login").send({ password: OWNER_PASSWORD })));
  const join = async (name: string) => {
    const { id, token } = (await owner.post("/api/people", { name }).expect(201)).body as Person & { token: string };
    const res = await request(app).post("/api/join").send({ token, password: `${name} password` }).expect(200);
    return { id, token, ...as(cookieOf(res)) };
  };
  const trip = async (who: { post: typeof owner.post }, name: string, extra = {}) =>
    (await who.post("/api/trips", { name, destination: name, startDate: "2027-06-07", endDate: "2027-06-11", plan, ...extra }).expect(201)).body as Trip;
  return { app, store, owner, join, trip };
}

describe("invites", () => {
  it("lets someone pick a password once, then sign in by name", async () => {
    const { app, owner, join } = await setup();
    const sam = await join("Sam");
    expect((await sam.get("/api/session")).body.user).toEqual({ id: sam.id, name: "Sam", owner: false });
    await request(app).get(`/api/join/${sam.token}`).expect(404);
    await request(app).post("/api/join").send({ token: sam.token, password: "another password" }).expect(404);
    await request(app).post("/api/login").send({ name: "sam", password: "Sam password" }).expect(200);
    await request(app).post("/api/login").send({ name: "Sam", password: OWNER_PASSWORD }).expect(401);
    await request(app).post("/api/login").send({ name: "Nobody", password: OWNER_PASSWORD }).expect(401);
    await owner.post("/api/people", { name: "SAM" }).expect(400);
    await owner.patch("/api/people/me", { name: "Pat" }).expect(200);
    await request(app).post("/api/login").send({ name: "Pat", password: OWNER_PASSWORD }).expect(200);
    await request(app).post("/api/login").send({ password: OWNER_PASSWORD }).expect(200);
  });

  it("rejects short passwords, expired and replaced links, and made-up sessions", async () => {
    let time = Date.now();
    const { app, owner } = await setup({ now: () => time });
    const first = (await owner.post("/api/people", { name: "Sam" })).body;
    await request(app).post("/api/join").send({ token: first.token, password: "short" }).expect(400);
    const second = (await owner.post(`/api/people/${first.id}/invite`)).body;
    await request(app).get(`/api/join/${first.token}`).expect(404);
    expect((await request(app).get(`/api/join/${second.token}`).expect(200)).body).toEqual({ name: "Sam" });
    time += 8 * 86_400_000;
    await request(app).get(`/api/join/${second.token}`).expect(404);
    for (const forged of [`${first.id}.99999999999999.forged`, "owner.99999999999999.forged"]) await request(app).get("/api/trips").set("Cookie", `tw_session=${forged}`).expect(401);
  });

  it("signs people out when their access is removed", async () => {
    const { app, owner, join } = await setup();
    const sam = await join("Sam");
    await owner.delete(`/api/people/${sam.id}`).expect(204);
    await sam.get("/api/trips").expect(401);
    await request(app).post("/api/login").send({ name: "Sam", password: "Sam password" }).expect(401);
    expect((await owner.get("/api/people")).body).toContainEqual({ id: sam.id, name: "Sam", access: "none" });
  });

  it("keeps the owner's tools and secrets to the owner", async () => {
    const { owner, join, trip } = await setup();
    const sam = await join("Sam");
    for (const url of ["/api/grids", "/api/watches", "/api/providers/check", "/api/providers/usage"]) await sam.get(url).expect(403);
    await sam.post("/api/people", { name: "Friend" }).expect(403);
    await sam.post(`/api/people/${sam.id}/invite`).expect(403);
    const people = JSON.stringify([(await sam.get("/api/people")).body, (await owner.get("/api/people")).body]);
    expect(people).not.toMatch(/password|hash|invite"/);
    // The travel budget login saved on the server isn't theirs to use.
    const t = await trip(owner, "Lisbon");
    await owner.put(`/api/trips/${t.id}/share`, { people: [sam.id] }).expect(200);
    expect((await sam.get("/api/travel-budget")).body.savedLogin).toBe(false);
    await sam.post(`/api/trips/${t.id}/export/travel-budget`, {}).expect(400);
    await sam.post("/api/travel-budget/trips", {}).expect(400);
  });
});

describe("shared trips", () => {
  it("shows people only the trips shared with them", async () => {
    const { owner, join, trip } = await setup();
    const sam = await join("Sam");
    const t = await trip(owner, "Lisbon");
    expect((await sam.get("/api/trips")).body).toEqual([]);
    const url = `/api/trips/${t.id}`;
    for (const res of [sam.get(url), sam.patch(url, { name: "x" }), sam.delete(url), sam.put(`${url}/share`, { people: [sam.id] }), sam.post(`${url}/items`, { category: "custom", title: "x" }), sam.post(`${url}/export/travel-budget`, { username: "a", password: "b" })]) await res.expect(404);

    await owner.put(`${url}/share`, { people: [sam.id] }).expect(200);
    const item = (await sam.post(`${url}/items`, { category: "custom", title: "Tram 28", status: "idea" }).expect(201)).body;
    expect(item.addedBy).toBe(sam.id);
    await sam.patch(url, { notes: "hi" }).expect(200);
    // Editing is shared; deleting and sharing stay with whoever made it.
    await sam.delete(url).expect(403);
    await sam.put(`${url}/share`, { people: [] }).expect(403);

    const own = await trip(sam, "Sam's trip");
    await owner.get(`/api/trips/${own.id}`).expect(404);
    await sam.put(`/api/trips/${own.id}/share`, { people: ["owner"] }).expect(200);
    await owner.get(`/api/trips/${own.id}`).expect(200);

    await owner.put(`${url}/share`, { people: [] }).expect(200);
    await sam.get(url).expect(404);
  });

  it("gives everyone their own PTO, and shows it to each other without points or other trips", async () => {
    const { owner, join, trip } = await setup();
    const sam = await join("Sam");
    await owner.patch("/api/planner", { pto: { 2027: { days: 10, perMonth: 0, reserve: 0 } } });
    await sam.patch("/api/planner", { pto: { 2027: { days: 5, perMonth: 0, reserve: 0 } }, wfhDays: [3], programs: [{ name: "sams-miles", balance: 1 }] });
    expect(((await owner.get("/api/planner")).body as Planner).pto[2027].days).toBe(10);
    await trip(sam, "Private to Sam", { startDate: "2027-02-01", endDate: "2027-02-02" });
    const t = await trip(owner, "Lisbon");
    await owner.put(`/api/trips/${t.id}/share`, { people: [sam.id] });
    await sam.patch(`/api/trips/${t.id}`, { plan: { ...plan, points: [], days: { "2027-06-09": "work" } } }).expect(200);

    const [mine] = (await owner.get("/api/trips")).body as Trip[];
    expect(mine.plan!.days).toEqual({});
    // 5 days, less 2 for the private trip and 4 for this one.
    expect(mine.companions).toEqual([expect.objectContaining({ name: "Sam", going: true, pto: 4, left: -1 })]);
    const theirs = ((await sam.get("/api/trips")).body as Trip[]).find((x) => x.id === t.id)!;
    expect(theirs.plan!.days).toEqual({ "2027-06-09": "work" });
    expect(theirs.companions).toEqual([expect.objectContaining({ id: "owner", pto: 5, left: 5 })]);

    const seenBySam = JSON.stringify([(await sam.get("/api/trips")).body, (await sam.get(`/api/trips/${t.id}`)).body, (await sam.patch(`/api/trips/${t.id}`, { name: "Lisbon" })).body]);
    expect(seenBySam).not.toContain('"plans"');
    expect(theirs.plan!.points).toEqual([]);
    expect(JSON.stringify(theirs)).not.toContain("secret-miles");
    expect(JSON.stringify(mine)).not.toMatch(/sams-miles|Private to Sam/);
  });

  it("keeps every change when people save at the same moment", async () => {
    const { owner, join, trip } = await setup();
    const sam = await join("Sam");
    const t = await trip(owner, "Lisbon");
    await owner.put(`/api/trips/${t.id}/share`, { people: [sam.id] });
    await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? owner : sam).post(`/api/trips/${t.id}/items`, { category: "custom", title: `Idea ${i}` }).expect(201)));
    expect(((await owner.get(`/api/trips/${t.id}`)).body as Trip).items).toHaveLength(10);
  });

  it("refuses to overwrite notes or lists someone else changed", async () => {
    const { owner, join, trip } = await setup();
    const sam = await join("Sam");
    const t = await trip(owner, "Lisbon");
    const url = `/api/trips/${t.id}`;
    await owner.put(`${url}/share`, { people: [sam.id] });
    await sam.patch(url, { notes: "Sam's", base: { notes: "" } }).expect(200);
    await owner.patch(url, { notes: "Mine", base: { notes: "" } }).expect(409);
    await owner.patch(url, { notes: "Both", base: { notes: "Sam's" } }).expect(200);
    await sam.patch(url, { checklist: [], base: { checklist: t.checklist } }).expect(200);
    const res = await owner.patch(url, { checklist: [...t.checklist, { text: "Pack" }], base: { checklist: t.checklist } }).expect(409);
    expect(res.body.error).toMatch(/Someone else just changed the checklist/);
  });
});

describe("Redis lock", () => {
  it("runs one change at a time and releases only its own lock", async () => {
    const db = new Map<string, string>();
    const store = new RedisStore({ url: "https://redis.test", token: "t" }, (async (_url: unknown, init?: RequestInit) => {
      const [cmd, ...args] = JSON.parse(String(init!.body)) as string[];
      let result: unknown = null;
      if (cmd === "SET" && !db.has(args[0])) result = (db.set(args[0], args[1]), "OK");
      if (cmd === "EVAL" && db.get(args[2]) === args[3]) result = (db.delete(args[2]), 1);
      return new Response(JSON.stringify({ result }));
    }) as typeof fetch);
    let running = 0;
    let most = 0;
    const work = async () => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
    };
    await Promise.all([store.withLock("a", work), store.withLock("a", work), store.withLock("a", work)]);
    await expect(store.withLock("a", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(most).toBe(1);
    expect(db.size).toBe(0);
  });
});
