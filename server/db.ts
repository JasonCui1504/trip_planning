import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { OWNER, type Planner, type PriceGrid, type Trip, type Watch } from "../shared/types.ts";
import type { Member, MemberStore } from "./auth.ts";

/** Small cached blobs (e.g. the Chase Edit hotel list), with when they were saved. */
export interface CacheStore {
  getCache(key: string): Promise<{ value: string; savedAt: number } | null>;
  setCache(key: string, value: string): Promise<void>;
}

/** Where trips and price watches live: a JSON file locally, Redis when hosted. */
export interface Store extends CacheStore, MemberStore {
  /** Runs one change at a time per key, so two people saving at once don't undo each other. */
  withLock<T>(key: string, work: () => Promise<T>): Promise<T>;
  list(): Promise<Trip[]>;
  get(id: string): Promise<Trip | undefined>;
  save(trip: Trip): Promise<Trip>;
  remove(id: string): Promise<boolean>;
  listWatches(): Promise<Watch[]>;
  getWatch(id: string): Promise<Watch | undefined>;
  saveWatch(watch: Watch): Promise<Watch>;
  removeWatch(id: string): Promise<boolean>;
  listGrids(): Promise<PriceGrid[]>;
  getGrid(id: string): Promise<PriceGrid | undefined>;
  saveGrid(grid: PriceGrid): Promise<PriceGrid>;
  removeGrid(id: string): Promise<boolean>;
  /** Each person has their own planner. */
  getPlanner(userId: string): Promise<Planner | undefined>;
  savePlanner(userId: string, planner: Planner): Promise<Planner>;
}

/** Older records predate some fields; fill in defaults. */
export const upgradeTrip = (trip: Trip): Trip => ({ ...trip, scenarios: trip.scenarios ?? [] });

/**
 * A tiny JSON-file store for running on your own machine. Pass `null` for an
 * in-memory store (tests).
 */
export class TripStore implements Store {
  private cache = new Map<string, { value: string; savedAt: number }>();
  private trips = new Map<string, Trip>();
  private watches = new Map<string, Watch>();
  private grids = new Map<string, PriceGrid>();
  private planners = new Map<string, Planner>();
  private members = new Map<string, Member>();
  private locks = new Map<string, Promise<unknown>>();
  private loaded: Promise<void> | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(private file: string | null) {}

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      if (!this.file) return;
      try {
        const raw = JSON.parse(await readFile(this.file, "utf8")) as { trips?: Trip[]; watches?: Watch[]; grids?: PriceGrid[]; planner?: Planner; planners?: Record<string, Planner>; members?: Member[] };
        for (const trip of raw.trips ?? []) this.trips.set(trip.id, upgradeTrip(trip));
        for (const watch of raw.watches ?? []) this.watches.set(watch.id, watch);
        for (const grid of raw.grids ?? []) this.grids.set(grid.id, grid);
        // `planner` is from before there were several people.
        for (const [id, planner] of Object.entries({ ...(raw.planner && { [OWNER]: raw.planner }), ...raw.planners })) this.planners.set(id, planner);
        for (const member of raw.members ?? []) this.members.set(member.id, member);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      }
    })();
    return this.loaded;
  }

  private persist(): Promise<void> {
    const file = this.file;
    if (!file) return Promise.resolve();
    const snapshot = JSON.stringify({ trips: [...this.trips.values()], watches: [...this.watches.values()], grids: [...this.grids.values()], planners: Object.fromEntries(this.planners), members: [...this.members.values()] }, null, 2);
    // Serialize writes and write-then-rename so a crash never leaves a half file.
    this.writing = this.writing.then(async () => {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(`${file}.tmp`, snapshot);
      await rename(`${file}.tmp`, file);
    });
    return this.writing;
  }

  async list(): Promise<Trip[]> {
    await this.load();
    return [...this.trips.values()].sort((a, b) => a.startDate.localeCompare(b.startDate));
  }

  async get(id: string): Promise<Trip | undefined> {
    await this.load();
    return this.trips.get(id);
  }

  async save(trip: Trip): Promise<Trip> {
    await this.load();
    this.trips.set(trip.id, trip);
    await this.persist();
    return trip;
  }

  async remove(id: string): Promise<boolean> {
    await this.load();
    const existed = this.trips.delete(id);
    if (existed) await this.persist();
    return existed;
  }

  async listWatches(): Promise<Watch[]> {
    await this.load();
    return [...this.watches.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async getWatch(id: string): Promise<Watch | undefined> {
    await this.load();
    return this.watches.get(id);
  }

  async saveWatch(watch: Watch): Promise<Watch> {
    await this.load();
    this.watches.set(watch.id, watch);
    await this.persist();
    return watch;
  }

  async removeWatch(id: string): Promise<boolean> {
    await this.load();
    const existed = this.watches.delete(id);
    if (existed) await this.persist();
    return existed;
  }

  async listGrids(): Promise<PriceGrid[]> {
    await this.load();
    return [...this.grids.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async getGrid(id: string): Promise<PriceGrid | undefined> {
    await this.load();
    return this.grids.get(id);
  }

  async saveGrid(grid: PriceGrid): Promise<PriceGrid> {
    await this.load();
    this.grids.set(grid.id, grid);
    await this.persist();
    return grid;
  }

  async removeGrid(id: string): Promise<boolean> {
    await this.load();
    const existed = this.grids.delete(id);
    if (existed) await this.persist();
    return existed;
  }

  async getPlanner(userId: string): Promise<Planner | undefined> {
    await this.load();
    return this.planners.get(userId);
  }

  async savePlanner(userId: string, planner: Planner): Promise<Planner> {
    await this.load();
    this.planners.set(userId, planner);
    await this.persist();
    return planner;
  }

  async listMembers(): Promise<Member[]> {
    await this.load();
    return [...this.members.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async getMember(id: string): Promise<Member | undefined> {
    await this.load();
    return this.members.get(id);
  }

  async saveMember(member: Member): Promise<Member> {
    await this.load();
    this.members.set(member.id, member);
    await this.persist();
    return member;
  }

  withLock<T>(key: string, work: () => Promise<T>): Promise<T> {
    const run = (this.locks.get(key) ?? Promise.resolve()).then(work, work);
    this.locks.set(key, run);
    const done = () => void (this.locks.get(key) === run && this.locks.delete(key));
    run.then(done, done);
    return run;
  }

  async getCache(key: string) {
    if (!this.file) return this.cache.get(key) ?? null;
    try {
      const file = this.cacheFile(key);
      const [info, value] = await Promise.all([stat(file), readFile(file, "utf8")]);
      return { value, savedAt: info.mtimeMs };
    } catch {
      return null;
    }
  }

  async setCache(key: string, value: string) {
    if (!this.file) return void this.cache.set(key, { value, savedAt: Date.now() });
    const file = this.cacheFile(key);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, value);
  }

  private cacheFile(key: string) {
    return join(dirname(this.file!), `cache-${key.replace(/[^a-z0-9-]/gi, "_")}.json`);
  }
}
