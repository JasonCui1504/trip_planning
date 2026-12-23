import { randomUUID } from "node:crypto";
import { US_HOLIDAYS } from "../shared/planner.ts";
import type { Category, DayChoice, DayMark, Planner, SearchParamsMap, TripInput, TripPlan } from "../shared/types.ts";
import { isValidDate } from "./dates.ts";

export class ValidationError extends Error {}

type Body = Record<string, unknown>;

const str = (body: Body, key: string, required = true): string => {
  const value = body[key];
  if (typeof value === "string" && value.trim()) return value.trim();
  if (required) throw new ValidationError(`"${key}" is required`);
  return "";
};

const date = (body: Body, key: string, required = true): string => {
  const value = body[key];
  if (isValidDate(value)) return value;
  if (!required && (value === undefined || value === "" || value === null)) return "";
  throw new ValidationError(`"${key}" must be a date like 2026-05-01`);
};

const int = (body: Body, key: string, fallback: number, min = 1, max = 20): number => {
  const value = body[key] === undefined || body[key] === "" ? fallback : Number(body[key]);
  if (!Number.isInteger(value) || value < min || value > max) throw new ValidationError(`"${key}" must be a whole number between ${min} and ${max}`);
  return value;
};

const ordered = (start: string, end: string, startKey: string, endKey: string) => {
  if (end && start && end < start) throw new ValidationError(`"${endKey}" must be on or after "${startKey}"`);
};

const CABINS = ["economy", "premium", "business", "first"] as const;

export const searchValidators: { [C in Category]: (body: Body) => SearchParamsMap[C] } = {
  flights: (b) => {
    const cabin = (b.cabin ?? "economy") as SearchParamsMap["flights"]["cabin"];
    if (!CABINS.includes(cabin)) throw new ValidationError(`"cabin" must be one of ${CABINS.join(", ")}`);
    const departDate = date(b, "departDate");
    const returnDate = date(b, "returnDate", false) || undefined;
    ordered(departDate, returnDate ?? "", "departDate", "returnDate");
    return { origin: str(b, "origin"), destination: str(b, "destination"), departDate, returnDate, adults: int(b, "adults", 1, 1, 9), cabin };
  },
  hotels: (b) => {
    const checkIn = date(b, "checkIn");
    const checkOut = date(b, "checkOut");
    if (checkOut <= checkIn) throw new ValidationError(`"checkOut" must be after "checkIn"`);
    return { location: str(b, "location"), checkIn, checkOut, guests: int(b, "guests", 2, 1, 16), rooms: int(b, "rooms", 1, 1, 8) };
  },
  activities: (b) => ({ location: str(b, "location"), date: date(b, "date", false) || undefined, category: str(b, "category", false) || undefined }),
  cars: (b) => {
    const pickupDate = date(b, "pickupDate");
    const dropoffDate = date(b, "dropoffDate");
    ordered(pickupDate, dropoffDate, "pickupDate", "dropoffDate");
    return { location: str(b, "location"), pickupDate, dropoffDate };
  },
  dining: (b) => ({ location: str(b, "location"), cuisine: str(b, "cuisine", false) || undefined, date: date(b, "date", false) || undefined }),
};

export function validateTripInput(b: Body, partial = false): Partial<TripInput> {
  const out: Partial<TripInput> = {};
  const has = (k: string) => !partial || b[k] !== undefined;
  if (has("name")) out.name = str(b, "name");
  if (has("destination")) out.destination = str(b, "destination");
  if (has("origin")) out.origin = str(b, "origin", false);
  if (has("startDate")) out.startDate = date(b, "startDate");
  if (has("endDate")) out.endDate = date(b, "endDate");
  if (has("travelers")) out.travelers = int(b, "travelers", 1, 1, 20);
  if (has("budget")) out.budget = int(b, "budget", 0, 0, 10_000_000);
  if (has("currency")) out.currency = str(b, "currency", false) || "USD";
  return out;
}

// ----- Planner -----

const list = (value: unknown, key: string): Body[] => {
  if (!Array.isArray(value) || value.length > 200 || value.some((v) => typeof v !== "object" || v === null)) throw new ValidationError(`"${key}" must be a list`);
  return value as Body[];
};

const num = (body: Body, key: string, max: number): number => {
  const value = Number(body[key] ?? 0);
  if (!Number.isFinite(value) || value < 0 || value > max) throw new ValidationError(`"${key}" must be a number between 0 and ${max.toLocaleString("en-US")}`);
  return value;
};

const id = (body: Body) => (typeof body.id === "string" && body.id ? body.id : randomUUID());

const DAY_MARKS: DayMark[] = ["pto", "half", "sick", "half-sick"];
const DAY_CHOICES: DayChoice[] = ["pto", "half", "work"];

export function validatePlan(value: unknown): TripPlan {
  if (typeof value !== "object" || value === null) throw new ValidationError(`"plan" must be an object`);
  const b = value as Body;
  if (b.kind !== "home" && b.kind !== "away") throw new ValidationError(`"plan.kind" must be home or away`);
  const days: TripPlan["days"] = {};
  for (const [day, choice] of Object.entries((b.days ?? {}) as Body)) {
    if (!isValidDate(day) || !DAY_CHOICES.includes(choice as DayChoice)) throw new ValidationError(`"plan.days" must map dates to ${DAY_CHOICES.join(", ")}`);
    days[day] = choice as DayChoice;
  }
  return {
    kind: b.kind,
    include: b.include !== false,
    leaveAfterWork: b.leaveAfterWork === true,
    backBeforeWork: b.backBeforeWork === true,
    days,
    points: list(b.points ?? [], "plan.points").map((p) => ({ programId: str(p, "programId"), points: num(p, "points", 100_000_000), spent: p.spent === true })),
  };
}

function byYear<T>(value: unknown, key: string, read: (year: Body) => T): Record<string, T> {
  if (typeof value !== "object" || value === null) throw new ValidationError(`"${key}" must be an object`);
  return Object.fromEntries(
    Object.entries(value as Record<string, Body>).map(([year, y]) => {
      if (!/^\d{4}$/.test(year) || typeof y !== "object" || y === null) throw new ValidationError(`"${key}" must map years to days`);
      return [year, read(y)];
    }),
  );
}

/** Changes the parts of the planner that are in the request and keeps the rest. */
export function validatePlanner(b: Body, existing: Planner): Planner {
  const next = { ...existing };
  if (b.home !== undefined) next.home = str(b, "home", false);
  if (b.base !== undefined) next.base = str(b, "base", false);
  if (b.wfhDays !== undefined) {
    if (!Array.isArray(b.wfhDays) || b.wfhDays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new ValidationError(`"wfhDays" must be a list of weekdays (0–6)`);
    next.wfhDays = [...new Set(b.wfhDays as number[])];
  }
  if (b.holidays !== undefined) {
    const known = US_HOLIDAYS.map((h) => h.key);
    if (!Array.isArray(b.holidays) || b.holidays.some((h) => !known.includes(h))) throw new ValidationError(`"holidays" must be a list of ${known.join(", ")}`);
    next.holidays = [...new Set(b.holidays as string[])];
  }
  if (b.extraHolidays !== undefined) next.extraHolidays = list(b.extraHolidays, "extraHolidays").map((h) => ({ date: date(h, "date"), name: str(h, "name", false) || "Day off" }));
  if (b.pto !== undefined) next.pto = byYear(b.pto, "pto", (y) => ({ days: num(y, "days", 366), perMonth: num(y, "perMonth", 31), reserve: num(y, "reserve", 366) }));
  if (b.sick !== undefined) next.sick = byYear(b.sick, "sick", (y) => ({ days: num(y, "days", 366), perMonth: num(y, "perMonth", 31) }));
  if (b.daysOff !== undefined) {
    const entries = typeof b.daysOff === "object" && b.daysOff !== null ? Object.entries(b.daysOff) : undefined;
    if (!entries || entries.length > 2000 || entries.some(([day, mark]) => !isValidDate(day) || !DAY_MARKS.includes(mark))) throw new ValidationError(`"daysOff" must map dates to ${DAY_MARKS.join(", ")}`);
    next.daysOff = Object.fromEntries(entries) as Planner["daysOff"];
  }
  if (b.programs !== undefined) next.programs = list(b.programs, "programs").map((p) => ({ id: id(p), name: str(p, "name"), balance: num(p, "balance", 100_000_000) }));
  if (b.credits !== undefined) {
    next.credits = list(b.credits, "credits").map((c) => ({
      id: id(c),
      name: str(c, "name"),
      amount: num(c, "amount", 1_000_000),
      expires: date(c, "expires"),
      ...(typeof c.tripId === "string" && c.tripId && { tripId: c.tripId }),
      used: c.used === true,
    }));
  }
  return next;
}
