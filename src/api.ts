import type {
  Category,
  EditHotel,
  GeoPoint,
  GeoResult,
  Offer,
  Person,
  Place,
  PulledTrip,
  Planner,
  PriceGrid,
  ProviderStatus,
  RouteResult,
  SearchParamsMap,
  SearchResponse,
  Trip,
  TripInput,
  TripItem,
  TripPlan,
  User,
  Watch,
} from "../shared/types.ts";

export const UNAUTHORIZED_EVENT = "tw:unauthorized";
/** Fired after anything that may have used SerpApi searches, so the counter in the top bar refreshes. */
export const USAGE_EVENT = "tw:usage";
export const usageChanged = () => window.dispatchEvent(new Event(USAGE_EVENT));

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** What the page last loaded, so the server can tell if someone else changed it since. */
export type TripBase = Pick<Trip, "notes" | "checklist" | "scenarios">;

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  // Session expired or never logged in: let the app show the login screen.
  if (res.status === 401 && !url.startsWith("/api/login")) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status);
  return data as T;
}

export type NewItem = Omit<TripItem, "id" | "addedAt">;

export const api = {
  session: () => request<{ authRequired: boolean; authenticated: boolean; user?: User }>("GET", "/api/session"),
  login: (name: string, password: string) => request<{ ok: true }>("POST", "/api/login", { name, password }),
  invite: (token: string) => request<{ name: string }>("GET", `/api/join/${encodeURIComponent(token)}`),
  join: (token: string, password: string) => request<{ ok: true }>("POST", "/api/join", { token, password }),
  people: () => request<Person[]>("GET", "/api/people"),
  renameMe: (name: string) => request<Person>("PATCH", "/api/people/me", { name }),
  addPerson: (name: string) => request<Person & { token: string }>("POST", "/api/people", { name }),
  reinvite: (id: string) => request<{ token: string }>("POST", `/api/people/${id}/invite`),
  removeAccess: (id: string) => request<void>("DELETE", `/api/people/${id}`),
  shareTrip: (id: string, people: string[]) => request<Trip>("PUT", `/api/trips/${id}/share`, { people }),
  logout: () => request<{ ok: true }>("POST", "/api/logout"),

  providers: () => request<ProviderStatus[]>("GET", "/api/providers"),
  checkConnections: () => request<ConnectionStatus[]>("GET", "/api/providers/check"),
  usage: () => request<SerpApiUsage>("GET", "/api/providers/usage"),
  places: (q: string) => request<Place[]>("GET", `/api/places?q=${encodeURIComponent(q)}`),
  search: <C extends Category>(category: C, params: SearchParamsMap[C]) =>
    request<SearchResponse>("POST", `/api/search/${category}`, params).finally(() => category === "flights" && usageChanged()),

  trips: () => request<Trip[]>("GET", "/api/trips"),
  trip: (id: string) => request<Trip>("GET", `/api/trips/${id}`),
  createTrip: (input: TripInput & { plan?: TripPlan }) => request<Trip>("POST", "/api/trips", input),
  updateTrip: (id: string, patch: Partial<Trip> & { base?: Partial<TripBase> }) => request<Trip>("PATCH", `/api/trips/${id}`, patch),
  deleteTrip: (id: string) => request<void>("DELETE", `/api/trips/${id}`),
  planner: () => request<Planner>("GET", "/api/planner"),
  updatePlanner: (patch: Partial<Planner>) => request<Planner>("PATCH", "/api/planner", patch),
  travelBudget: () => request<{ url: string; savedLogin: boolean }>("GET", "/api/travel-budget"),
  travelBudgetTrips: (login: { username?: string; password?: string }) => request<PulledTrip[]>("POST", "/api/travel-budget/trips", login),
  exportTravelBudget: (id: string, login: { username?: string; password?: string; scenarioId?: string; asNew?: boolean }) =>
    request<Trip>("POST", `/api/trips/${id}/export/travel-budget`, login),

  addItem: (tripId: string, item: Partial<NewItem>) => request<TripItem>("POST", `/api/trips/${tripId}/items`, item),
  updateItem: (tripId: string, itemId: string, patch: Partial<TripItem>) =>
    request<TripItem>("PATCH", `/api/trips/${tripId}/items/${itemId}`, patch),
  deleteItem: (tripId: string, itemId: string) => request<void>("DELETE", `/api/trips/${tripId}/items/${itemId}`),

  geocode: (q: string) => request<GeoResult[]>("GET", `/api/geo/search?q=${encodeURIComponent(q)}`),
  route: (points: GeoPoint[]) => request<RouteResult>("POST", "/api/geo/route", { points }),

  editHotels: (location: string) =>
    request<{ hotels: EditHotel[]; total: number; fetchedAt: string | null; source: string }>("GET", `/api/edit?location=${encodeURIComponent(location)}`),

  grids: () => request<PriceGrid[]>("GET", "/api/grids"),
  grid: (id: string) => request<PriceGrid>("GET", `/api/grids/${id}`),
  createGrid: (grid: Partial<PriceGrid>) => request<PriceGrid>("POST", "/api/grids", grid),
  updateGrid: (id: string, patch: Partial<PriceGrid>) => request<PriceGrid>("PATCH", `/api/grids/${id}`, patch),
  deleteGrid: (id: string) => request<void>("DELETE", `/api/grids/${id}`),
  checkGrid: (id: string, keys: string[]) => request<PriceGrid>("POST", `/api/grids/${id}/check`, { keys }),

  watches: () => request<Watch[]>("GET", "/api/watches"),
  watch: <C extends Category>(category: C, params: SearchParamsMap[C], offerId: string, tripId?: string) =>
    request<Watch>("POST", "/api/watches", { category, params, offerId, tripId }).finally(usageChanged),
  refreshWatches: () => request<Watch[]>("POST", "/api/watches/refresh").finally(usageChanged),
  unwatch: (id: string) => request<void>("DELETE", `/api/watches/${id}`),
};

export type { Offer };
export interface ConnectionStatus {
  name: string;
  configured: boolean;
  ok: boolean;
  detail: string;
}

export interface SerpApiUsage {
  configured: boolean;
  left?: number;
  limit?: number;
  plan?: string;
  error?: string;
}
