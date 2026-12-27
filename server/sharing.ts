import { DEFAULT_PLAN, DEFAULT_PLANNER, entryUses, ptoCost, ptoLedger, tripDays, workCalendar } from "../shared/planner.ts";
import { OWNER, type Planner, type Trip, type TripCompanion, type TripPlan } from "../shared/types.ts";

/**
 * Who can see a trip, and how it looks to each of them. Everyone on a trip
 * shares its dates, items, notes and checklist, but has their own plan (PTO
 * days and points). A stored trip keeps the owner's in `plan` and the others'
 * in `plans`; a trip sent to someone has only their own, as `plan`.
 */
export type StoredTrip = Trip & { plans?: Record<string, TripPlan> };

export const creatorOf = (trip: Trip) => trip.createdBy ?? OWNER;
export const peopleOn = (trip: Trip) => [creatorOf(trip), ...(trip.sharedWith ?? [])];
export const canSee = (trip: Trip, userId: string) => peopleOn(trip).includes(userId);

export function planFor(trip: StoredTrip, userId: string): TripPlan | undefined {
  const own = userId === OWNER ? trip.plan : trip.plans?.[userId];
  if (own || userId === creatorOf(trip)) return own;
  // Someone the trip was shared with starts from its travel times, but not its creator's PTO choices.
  const base = planFor(trip, creatorOf(trip));
  return { ...DEFAULT_PLAN, leaveAfterWork: base?.leaveAfterWork ?? false, backBeforeWork: base?.backBeforeWork ?? false };
}

export const withPlan = (trip: StoredTrip, userId: string, plan: TripPlan): StoredTrip =>
  userId === OWNER ? { ...trip, plan } : { ...trip, plans: { ...trip.plans, [userId]: plan } };

export function tripFor(trip: StoredTrip, userId: string): Trip {
  const { plans: _others, plan: _owners, ...rest } = trip;
  const plan = planFor(trip, userId);
  return plan ? { ...rest, plan } : rest;
}

/** What everyone else on each trip spends in PTO. Never their points, credits or other trips. */
export function withCompanions(all: StoredTrip[], userId: string, names: Map<string, string>, planners: Map<string, Planner>): Trip[] {
  const ledgers = new Map<string, ReturnType<typeof ptoLedger>>();
  return all.filter((t) => canSee(t, userId)).map((trip) => {
    const companions = peopleOn(trip).filter((id) => id !== userId && names.has(id)).map((id): TripCompanion => {
      const own = planners.get(id) ?? DEFAULT_PLANNER;
      // Their sick days stay private: the trip looks as it would without them.
      const planner = { ...own, sick: {}, earnedPto: {}, entries: own.entries.filter((e) => entryUses(e) !== "sick"), daysOff: Object.fromEntries(Object.entries(own.daysOff).filter(([, mark]) => mark === "pto" || mark === "half")) };
      const year = Number(trip.startDate.slice(0, 4));
      const cal = workCalendar(planner, [year, Number(trip.endDate.slice(0, 4))]);
      const theirs = tripFor(trip, id);
      const days = tripDays(theirs, cal);
      const key = `${id}:${year}`;
      const ledger = ledgers.get(key) ?? ptoLedger(all.filter((t) => canSee(t, id)).map((t) => tripFor(t, id)), planner, cal, year);
      ledgers.set(key, ledger);
      return { id, name: names.get(id)!, going: theirs.plan?.include ?? true, days, pto: ptoCost(days), left: ledger.rows.find((r) => r.trip.id === trip.id)?.left };
    });
    return { ...tripFor(trip, userId), ...(companions.length && { companions }) };
  });
}
