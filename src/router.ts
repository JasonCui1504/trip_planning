import { useEffect, useState } from "react";

export type WorkspaceTab = "search" | "workshop" | "itinerary" | "budget" | "checklist";

export type Route = { page: "home" } | { page: "watch" } | { page: "setup" } | { page: "planner" } | { page: "points" } | { page: "people" } | { page: "join"; token: string } | { page: "prices"; id?: string } | { page: "trip"; id: string; tab: WorkspaceTab };

const TABS: WorkspaceTab[] = ["search", "workshop", "itinerary", "budget", "checklist"];

function parse(hash: string): Route {
  const [, page, id, tab] = hash.replace(/^#/, "").split("/");
  if (page === "watch") return { page: "watch" };
  if (page === "setup") return { page: "setup" };
  if (page === "people") return { page: "people" };
  if (page === "join" && id) return { page: "join", token: id };
  if (page === "points") return { page: "points" };
  if (page === "planner") return { page: "planner" };
  if (page === "prices") return { page: "prices", id: id || undefined };
  if (page === "trip" && id) return { page: "trip", id, tab: TABS.includes(tab as WorkspaceTab) ? (tab as WorkspaceTab) : "search" };
  return { page: "home" };
}

export function href(route: Route): string {
  if (route.page === "home") return "#/";
  if (route.page === "watch") return "#/watch";
  if (route.page === "setup") return "#/setup";
  if (route.page === "people") return "#/people";
  if (route.page === "join") return `#/join/${route.token}`;
  if (route.page === "points") return "#/points";
  if (route.page === "planner") return "#/planner";
  if (route.page === "prices") return route.id ? `#/prices/${route.id}` : "#/prices";
  return `#/trip/${route.id}/${route.tab}`;
}

export function navigate(route: Route) {
  window.location.hash = href(route);
}

/** Where the app opens: the Planner on a phone (same width as the phone styles), Trips anywhere else. */
export const startPage = (): Route => (window.matchMedia("(max-width: 640px)").matches ? { page: "planner" } : { page: "home" });

/** Goes to the start page when the address doesn't name one. Replaces it, so Back still leaves the app. */
export function openStartPage() {
  if (!window.location.hash) window.location.replace(href(startPage()));
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parse(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parse(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}
