import { randomUUID } from "node:crypto";
import { OWNER, type Planner, type PriceGrid, type Trip, type Watch } from "../shared/types.ts";
import type { Member } from "./auth.ts";
import { upgradeTrip, type Store } from "./db.ts";

/**
 * Store backed by Upstash Redis over its REST API, for hosting on Vercel
 * (where the filesystem doesn't persist). Vercel's Upstash integration sets
 * KV_REST_API_URL / KV_REST_API_TOKEN; plain Upstash uses the UPSTASH_* names.
 *
 * Layout: hashes "tw:trips", "tw:watches" and "tw:grids" (id → JSON),
 * and "tw:members"; the "tw:planner" string (JSON) for the owner and
 * "tw:planner:<id>" for everyone else; "tw:lock:<key>"; and "tw:cache:<key>" strings holding { value, savedAt }.
 */

export interface RedisConfig {
  url: string;
  token: string;
}

export function redisConfigFromEnv(env = process.env): RedisConfig | null {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

const TRIPS = "tw:trips";
const WATCHES = "tw:watches";
const GRIDS = "tw:grids";
const MEMBERS = "tw:members";
const plannerKey = (userId: string) => (userId === OWNER ? "tw:planner" : `tw:planner:${userId}`);

const LOCK_MS = 10_000;
/** Releases a lock only if it's still ours. */
const UNLOCK = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end";

export class RedisStore implements Store {
  constructor(
    private config: RedisConfig,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  private async command<T>(...args: (string | number)[]): Promise<T> {
    const res = await this.fetchImpl(this.config.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.config.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    const data = (await res.json().catch(() => ({}))) as { result?: T; error?: string };
    if (!res.ok || data.error) throw new Error(`Redis ${args[0]} failed: ${data.error ?? res.status}`);
    return data.result as T;
  }

  /** HGETALL comes back as a flat [field, value, field, value…] list. */
  private async values<T>(hash: string): Promise<T[]> {
    const flat = (await this.command<string[] | null>("HGETALL", hash)) ?? [];
    const out: T[] = [];
    for (let i = 1; i < flat.length; i += 2) out.push(JSON.parse(flat[i]) as T);
    return out;
  }

  private async one<T>(hash: string, id: string): Promise<T | undefined> {
    const raw = await this.command<string | null>("HGET", hash, id);
    return raw ? (JSON.parse(raw) as T) : undefined;
  }

  async list() {
    return (await this.values<Trip>(TRIPS)).map(upgradeTrip).sort((a, b) => a.startDate.localeCompare(b.startDate));
  }

  async get(id: string) {
    const trip = await this.one<Trip>(TRIPS, id);
    return trip && upgradeTrip(trip);
  }

  async save(trip: Trip) {
    await this.command("HSET", TRIPS, trip.id, JSON.stringify(trip));
    return trip;
  }

  async remove(id: string) {
    return (await this.command<number>("HDEL", TRIPS, id)) > 0;
  }

  async listWatches() {
    return (await this.values<Watch>(WATCHES)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  getWatch(id: string) {
    return this.one<Watch>(WATCHES, id);
  }

  async saveWatch(watch: Watch) {
    await this.command("HSET", WATCHES, watch.id, JSON.stringify(watch));
    return watch;
  }

  async removeWatch(id: string) {
    return (await this.command<number>("HDEL", WATCHES, id)) > 0;
  }

  async listGrids() {
    return (await this.values<PriceGrid>(GRIDS)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  getGrid(id: string) {
    return this.one<PriceGrid>(GRIDS, id);
  }

  async saveGrid(grid: PriceGrid) {
    await this.command("HSET", GRIDS, grid.id, JSON.stringify(grid));
    return grid;
  }

  async removeGrid(id: string) {
    return (await this.command<number>("HDEL", GRIDS, id)) > 0;
  }

  async getPlanner(userId: string) {
    const raw = await this.command<string | null>("GET", plannerKey(userId));
    return raw ? (JSON.parse(raw) as Planner) : undefined;
  }

  async savePlanner(userId: string, planner: Planner) {
    await this.command("SET", plannerKey(userId), JSON.stringify(planner));
    return planner;
  }

  async listMembers() {
    return (await this.values<Member>(MEMBERS)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  getMember(id: string) {
    return this.one<Member>(MEMBERS, id);
  }

  async saveMember(member: Member) {
    await this.command("HSET", MEMBERS, member.id, JSON.stringify(member));
    return member;
  }

  async withLock<T>(key: string, work: () => Promise<T>): Promise<T> {
    const name = `tw:lock:${key}`;
    const token = randomUUID();
    const giveUp = Date.now() + LOCK_MS;
    // The lock expires by itself, so a crashed request can't hold it forever.
    while ((await this.command<string | null>("SET", name, token, "NX", "PX", LOCK_MS)) !== "OK") {
      if (Date.now() > giveUp) throw new Error(`Timed out waiting for ${name}`);
      await new Promise((r) => setTimeout(r, 60 + Math.random() * 60));
    }
    try {
      return await work();
    } finally {
      await this.command("EVAL", UNLOCK, 1, name, token).catch(() => {});
    }
  }

  async getCache(key: string) {
    const raw = await this.command<string | null>("GET", `tw:cache:${key}`);
    return raw ? (JSON.parse(raw) as { value: string; savedAt: number }) : null;
  }

  async setCache(key: string, value: string) {
    await this.command("SET", `tw:cache:${key}`, JSON.stringify({ value, savedAt: Date.now() }));
  }
}
