import { createContext, useContext, useEffect, useRef } from "react";
import { OWNER, type Person, type Trip, type User } from "../shared/types.ts";

interface People {
  me: User;
  people: Person[];
  reload: () => Promise<void>;
}

export const PeopleContext = createContext<People>({ me: { id: OWNER, name: "Owner", owner: true }, people: [], reload: async () => {} });
export const usePeople = () => useContext(PeopleContext);

export const creatorOf = (trip: Trip) => trip.createdBy ?? OWNER;

/** Names of the others on a trip, e.g. "Sam and Alex"; "" when it's only you. */
export function useOthersOn() {
  const { me, people } = usePeople();
  return (trip: Trip) => {
    const names = [creatorOf(trip), ...(trip.sharedWith ?? [])].filter((id) => id !== me.id).flatMap((id) => people.find((p) => p.id === id)?.name ?? []);
    return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : (names[0] ?? "");
  };
}

const EVERY_MS = 15_000;

/** Fetch again every so often and on returning to the tab, to pick up other people's changes. */
export function useRefresh(refresh: () => Promise<unknown>, on = true) {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    if (!on) return;
    // A missed refresh isn't worth an error; the next one catches up.
    const run = () => document.visibilityState === "visible" && void latest.current().catch(() => {});
    const timer = setInterval(run, EVERY_MS);
    document.addEventListener("visibilitychange", run);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [on]);
}
