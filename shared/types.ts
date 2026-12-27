// Types shared by the API server and the web client.

export type Category = "flights" | "hotels" | "activities" | "cars" | "dining";

export const CATEGORIES: Category[] = ["flights", "hotels", "activities", "cars", "dining"];

export interface Money {
  amount: number;
  currency: string;
}

// ---------- Search parameters ----------

export interface FlightSearch {
  origin: string;
  destination: string;
  departDate: string; // YYYY-MM-DD
  returnDate?: string;
  adults: number;
  cabin: "economy" | "premium" | "business" | "first";
  /** Only flights leaving in this window: [from hour, to hour), 0–24, local to the departure airport. */
  departWindow?: [number, number];
}

export interface HotelSearch {
  location: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  rooms: number;
}

export interface ActivitySearch {
  location: string;
  date?: string;
  category?: string;
}

export interface CarSearch {
  location: string;
  pickupDate: string;
  dropoffDate: string;
}

export interface DiningSearch {
  location: string;
  cuisine?: string;
  date?: string;
}

export interface SearchParamsMap {
  flights: FlightSearch;
  hotels: HotelSearch;
  activities: ActivitySearch;
  cars: CarSearch;
  dining: DiningSearch;
}

// ---------- Maps ----------

export interface GeoPoint {
  lat: number;
  lon: number;
  label?: string;
}

export interface RouteResult {
  durationMinutes: number;
  distanceKm: number;
  /** "osrm" = real road routing (OpenStreetMap), "google" = Google Maps, "estimate" = straight-line fallback. */
  source: "osrm" | "google" | "estimate";
  /** Simplified [lat, lon] path for drawing on a map. */
  geometry: [number, number][];
}

export interface GeoResult extends GeoPoint {
  label: string;
  detail: string;
}

export interface ExternalLink {
  label: string;
  url: string;
}

// ---------- Offers (search results) ----------

export interface FlightLeg {
  from: string;
  to: string;
  depart: string; // ISO datetime (local to departure city)
  arrive: string;
  durationMinutes: number;
  stops: number;
  stopCities: string[];
  carrier: string;
  flightNumber: string;
}

/**
 * A normalized search result. Every live provider maps its own
 * response into this shape so the UI never has to care where data came from.
 */
export interface Offer {
  id: string;
  category: Category;
  provider: string;
  title: string;
  subtitle: string;
  price: Money;
  /** Price unit shown next to the amount, e.g. "total", "per night". */
  priceUnit: string;
  /** The total cost used for budgeting. */
  totalPrice: Money;
  rating?: number; // 0-5
  reviewCount?: number;
  start?: string; // ISO datetime
  end?: string;
  location?: string;
  tags: string[];
  details: Record<string, string>;
  bookingUrl: string;
  imageHue?: number; // used to render a placeholder thumbnail
  imageUrl?: string;
  legs?: FlightLeg[];
  /** Map locations: airports for flights, the property for stays, etc. */
  points?: GeoPoint[];
  /** Time spent travelling (flights, transfers), used by the workshop. */
  durationMinutes?: number;
  /** The same search on other sites, for comparison shopping. */
  altLinks?: ExternalLink[];
  /** The same room priced by different booking sites (live hotel data only). */
  priceSources?: PriceSource[];
  /** Set when the hotel is in Chase's "The Edit" collection. */
  edit?: EditInfo;
}

export interface PriceSource {
  source: string;
  /** Total for the stay when known, otherwise per night (see `unit`). */
  amount: number;
  unit: "total" | "per night";
  link?: string;
  freeCancellation?: boolean;
}

export interface EditInfo {
  brand: string;
  region: string;
  /** Brand qualifies for the extra 2026 Select Hotels credit. */
  selectCredit: boolean;
}

/** A hotel from Chase's "The Edit" list (via edithotelsearch.com). */
export interface EditHotel extends EditInfo {
  name: string;
  location: string;
}

export interface SearchResponse {
  category: Category;
  provider: string;
  live: boolean;
  offers: Offer[];
  warnings: string[];
  /** Extra context from the provider, e.g. Google's "prices are low right now". */
  insights: string[];
  /** The same search on real booking sites. Shown when no live source is connected. */
  links: ExternalLink[];
}

// ---------- Trips ----------

export type ItemStatus = "idea" | "shortlisted" | "booked";

export interface TripItem {
  id: string;
  category: Category | "custom";
  status: ItemStatus;
  title: string;
  subtitle: string;
  start?: string;
  end?: string;
  location?: string;
  cost: Money;
  provider: string;
  bookingUrl?: string;
  confirmation?: string;
  notes?: string;
  details: Record<string, string>;
  /** The search result this item was saved from, if any. */
  offerId?: string;
  /** Extra points on the itinerary besides start/end, e.g. a return flight's departure. */
  moments?: { label: string; at: string }[];
  points?: GeoPoint[];
  durationMinutes?: number;
  altLinks?: ExternalLink[];
  /** Last day to cancel for a refund (YYYY-MM-DD). */
  cancelBy?: string;
  /** The id of the person who added it. */
  addedBy?: string;
  addedAt: string;
}

// ---------- Workshop scenarios ----------

export interface DriveLeg {
  id: string;
  from: GeoPoint & { label: string };
  to: GeoPoint & { label: string };
  durationMinutes: number;
  distanceKm: number;
  source: RouteResult["source"];
  geometry: [number, number][];
}

/**
 * One combination of options to try out, e.g. "Fly into LAX + rent a car" vs
 * "Fly into SFO + drive down". Items are references to saved trip items.
 */
export interface Scenario {
  id: string;
  name: string;
  itemIds: string[];
  drives: DriveLeg[];
  notes: string;
  /** This plan's own schedule: start/end times that differ from the saved item's. */
  times?: Record<string, ScheduleTime>;
  createdAt: string;
}

export interface ScheduleTime {
  start?: string;
  end?: string;
}

/**
 * The trip as one scenario sees it: only that scenario's pieces, with its own
 * schedule applied. Used for the plan's itinerary and to export a plan.
 */
export function applyScenario(trip: Trip, scenario: Scenario): Trip {
  const items = scenario.itemIds
    .map((id) => trip.items.find((i) => i.id === id))
    .filter((i): i is TripItem => Boolean(i))
    .map((i) => {
      const t = scenario.times?.[i.id];
      return t ? { ...i, start: t.start ?? i.start, end: t.end ?? i.end } : i;
    });
  return { ...trip, items };
}

// ---------- Price watch ----------

export interface PricePoint {
  date: string; // YYYY-MM-DD
  amount: number;
  available: boolean;
}

/** A saved search result whose price is re-checked every day. */
export interface Watch {
  id: string;
  category: Category;
  tripId?: string;
  params: SearchParamsMap[Category];
  offerId: string;
  title: string;
  subtitle: string;
  provider: string;
  bookingUrl: string;
  currency: string;
  history: PricePoint[];
  createdAt: string;
  lastChecked?: string;
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface Trip {
  id: string;
  name: string;
  origin: string;
  destination: string;
  startDate: string;
  endDate: string;
  travelers: number;
  budget: number;
  currency: string;
  notes: string;
  items: TripItem[];
  checklist: ChecklistItem[];
  scenarios: Scenario[];
  /** Where this trip was last exported on the travel budget (travel.jascui.com). */
  travelBudget?: TravelBudgetLink;
  /** How this trip uses your PTO and points (the Planner page). Everyone on a trip has their own. */
  plan?: TripPlan;
  /** Who made it (a person's id); missing = the owner. */
  createdBy?: string;
  /** The other people who can see and edit it. */
  sharedWith?: string[];
  /** The others' PTO on this trip. Filled in when trips are listed, not stored. */
  companions?: TripCompanion[];
  createdAt: string;
  updatedAt: string;
}

/** The id of the person whose app this is. */
export const OWNER = "owner";

export interface User {
  id: string;
  name: string;
  owner: boolean;
}

export interface Person {
  id: string;
  name: string;
  /** Only the owner sees this. */
  access?: "active" | "invited" | "none";
}

export interface TripCompanion {
  id: string;
  name: string;
  /** Whether it's in their plan. */
  going: boolean;
  days: TripDay[];
  pto: number;
  /** PTO they'd have left after it; missing until they enter their PTO. */
  left?: number;
}

export type DayType = "weekend" | "holiday" | "wfh" | "office";

export interface TripDay {
  date: string;
  type: DayType;
  /** "off" = weekend or holiday; "work" = working remotely; "travel" = working, then or before travelling. */
  state: "off" | "pto" | "half" | "work" | "travel" | "sick" | "half-sick";
  pto: number;
}

/** What a trip day costs when it differs from the default: a full PTO day, half a day, or working that day. */
export type DayChoice = "pto" | "half" | "work";

export interface TripPlan {
  /** "home" trips can use work-from-home days without PTO; "away" trips take them as PTO unless you say otherwise. */
  kind: "home" | "away";
  /** Counted in the plan. Turn off to see the year without this trip. */
  include: boolean;
  /** You work the first day and leave that evening, so it costs nothing. */
  leaveAfterWork: boolean;
  /** You land before work on the last day (e.g. a red-eye), so it costs nothing. */
  backBeforeWork: boolean;
  days: Record<string, DayChoice>;
  points: PointsUse[];
}

export interface PointsUse {
  programId: string;
  points: number;
  /** Already taken out of the program's balance. */
  spent: boolean;
}

export interface PtoYear {
  /** Days available on January 1, including carry-over. */
  days: number;
  /** Days earned at the end of each month (0 if you get them all up front). */
  perMonth: number;
  /** Days to keep back, e.g. for sick days. */
  reserve: number;
  /** Days are earned only up to this date, the last one worked. Month-ends count on the day itself. */
  until?: string;
}

/** PTO brought over from the year before, on top of the year's own, that's lost if not used in time. */
export interface CarriedPto {
  days: number;
  /** The last day it can be used. */
  expires: string;
}

/** PTO worked out from what's earned by the first quitting date, next to the PTO entered by hand. */
export interface EarnedPto {
  /** Count this instead of the entered PTO. */
  use: boolean;
  /** Already saved up on January 1. */
  days: number;
  perMonth: number;
}

export interface PointsProgram {
  id: string;
  name: string;
  balance: number;
}

export interface CardCredit {
  id: string;
  name: string;
  amount: number;
  expires: string;
  /** The trip it's set aside for. */
  tripId?: string;
  used: boolean;
}

/** A workday taken off on the Planner's calendar. */
export type DayMark = "pto" | "half" | "sick" | "half-sick";

/** What a calendar category can be colored. Working from home is drawn as an outline instead. */
export const CATEGORY_COLORS = { blue: "#3987e5", green: "#2fb380", orange: "#f97316", cyan: "#4cc3d9", red: "#e5604d", pink: "#ec7fb4", lime: "#b5d64c", white: "#f4f6f4", grey: "#8b9690" } as const;
export type CategoryColor = keyof typeof CATEGORY_COLORS;

export interface CalendarCategory {
  id: string;
  name: string;
  color: CategoryColor;
}

/** Something marked on the calendar that isn't a trip: a holiday, a quitting date. */
export interface CalendarEntry {
  id: string;
  categoryId: string;
  name: string;
  /** Both included; the same date for one day. */
  start: string;
  end: string;
  /** What its workdays use. Read it with entryUses: entries from before this existed only have `dayOff`. */
  uses?: EntryUse;
  dayOff?: boolean;
}

/** "none" = only a marker; "off" = a paid day off that uses nothing; "wfh" = worked, but not in person; or sick days or PTO. */
export type EntryUse = "none" | "off" | "wfh" | "sick" | "pto";

export interface PlannerNote {
  id: string;
  text: string;
  /** Set together, or not at all. */
  start?: string;
  end?: string;
}

/** A plan that's only typed notes. It's no trip: it uses no PTO and can't be shared. */
export interface NoteList {
  id: string;
  name: string;
  categoryId: string;
  notes: PlannerNote[];
}

/** Everything the Planner page needs besides the trips themselves. */
export interface Planner {
  /** Where "going home" is, and where you leave from. */
  home: string;
  base: string;
  /** Work-from-home weekdays (0 = Sunday). */
  wfhDays: number[];
  /** Which US holidays your employer gives (keys from US_HOLIDAYS). */
  holidays: string[];
  extraHolidays: { date: string; name: string }[];
  /** By year, e.g. "2027". Missing until you enter it. */
  pto: Record<string, PtoYear>;
  /** By year. Never shown to anyone else: it would give away a quitting date. */
  earnedPto: Record<string, EarnedPto>;
  /** By year. */
  carriedPto: Record<string, CarriedPto>;
  /** Sick days by year, a balance of their own. Never shown to anyone else. */
  sick: Record<string, { days: number; perMonth: number }>;
  /** Days marked on the calendar, by date. A trip's own PTO isn't here, only days outside trips and sick days. */
  daysOff: Record<string, DayMark>;
  /** Kinds of calendar entries and notes, and what's in them. Never shown to anyone else. */
  categories: CalendarCategory[];
  entries: CalendarEntry[];
  noteLists: NoteList[];
  /** Travel budget trips drawn on the calendar as a box. They use no PTO, and only change when pulled again. */
  pulledTrips: PulledTrip[];
  programs: PointsProgram[];
  credits: CardCredit[];
}

/** A trip on the travel budget: its id there, name and dates. */
export interface PulledTrip {
  id: number;
  name: string;
  start: string;
  end: string;
}

/** What an export wrote to the travel budget, so the next export can replace it. */
export interface TravelBudgetLink {
  tripId: number;
  url: string;
  eventIds: number[];
  ideaIds: number[];
  /** Days whose stay or car fields the export filled. */
  days: string[];
  exportedAt: string;
}

export type TripInput = Pick<
  Trip,
  "name" | "origin" | "destination" | "startDate" | "endDate" | "travelers" | "budget" | "currency"
>;

export interface ProviderStatus {
  category: Category;
  /** The live source in use, or "Not connected". */
  provider: string;
  live: boolean;
  /** Env vars that would enable a live provider for this category. */
  envKeys: string[];
}

export interface Place {
  code: string;
  city: string;
  country: string;
  airport: string;
}

/**
 * Turn a search result into an item that can be saved on a trip. Per-person
 * prices are multiplied out so the trip budget reflects the whole party.
 */
export function offerToItem(offer: Offer, travelers: number, status: ItemStatus = "shortlisted"): Omit<TripItem, "id" | "addedAt"> {
  const perPerson = offer.category === "activities" || offer.category === "dining";
  const cost = perPerson
    ? { amount: offer.totalPrice.amount * Math.max(1, travelers), currency: offer.totalPrice.currency }
    : offer.totalPrice;
  return {
    category: offer.category,
    status,
    title: offer.title,
    subtitle: offer.subtitle,
    start: offer.start,
    end: offer.end,
    location: offer.location,
    cost,
    provider: offer.provider,
    bookingUrl: offer.bookingUrl,
    details: offer.details,
    offerId: offer.id,
    moments: offer.legs?.slice(1).map((leg) => ({ label: `Return flight ${leg.from} → ${leg.to}`, at: leg.depart })),
    points: offer.points,
    durationMinutes: offer.durationMinutes,
    altLinks: offer.altLinks,
  };
}

// ---------- Price grids (the Prices dashboard) ----------

/**
 * A set of searches compared side by side and re-checked whenever you press Check: every
 * origin × destination × departure date for flights, or every location × stay
 * for hotels. Each combination is one cell.
 */
export interface PriceGrid {
  id: string;
  name: string;
  kind: "flights" | "hotels";
  /** Flights: departure airports. */
  origins: string[];
  /** Flights: arrival airports. Hotels: the places to compare (cities, neighbourhoods). */
  destinations: string[];
  /** Flights: departure dates. Hotels: check-in dates. */
  dates: string[];
  /** Nights until the return flight / check-out; 0 = one-way flight. */
  nights: number;
  /** Flights: adults. Hotels: guests. */
  travelers: number;
  rooms: number;
  cabin: FlightSearch["cabin"];
  /**
   * Rolling dates instead of fixed ones: every chosen weekday (0 = Sunday) over the
   * next `weeks` weeks, counted from the day you check. When set, `dates` is filled
   * in from it by the server each time the grid is read.
   */
  repeat?: GridRepeat;
  /** Flights: only flights leaving in this window, [from hour, to hour). */
  departWindow?: [number, number];
  /** Flights: search all origins → all destinations as one route (one search per date) instead of every pair. */
  combineAirports?: boolean;
  cells: Record<string, GridCell>;
  createdAt: string;
}

export interface GridRepeat {
  weekdays: number[];
  weeks: number;
}

/** The dates a repeating grid covers, starting today. */
export function repeatDates(repeat: GridRepeat, today: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < repeat.weeks * 7; i++) {
    const date = addDaysTo(today, i);
    if (repeat.weekdays.includes(new Date(`${date}T00:00:00Z`).getUTCDay())) out.push(date);
  }
  return out;
}

export interface GridOption {
  title: string;
  subtitle: string;
  total: number;
  /** Per night for stays, per person for flights. */
  unitPrice: number;
  unit: string;
  tags: string[];
  bookingUrl: string;
  rating?: number;
  durationMinutes?: number;
  stops?: number;
  edit?: EditInfo;
  /** Kept so the option can be saved to a trip with its times and map points. */
  start?: string;
  end?: string;
  location?: string;
  points?: GeoPoint[];
  provider?: string;
}

export interface GridPoint {
  date: string;
  /** Cheapest option that day. */
  low: number;
  /** Flights: cheapest nonstop. Hotels: cheapest Chase Edit stay. */
  alt?: number;
  /** Hotels: median of the results, to tell a cheap area from one cheap outlier. */
  median?: number;
}

export interface GridCell {
  /** One point per day this cell was checked. */
  history: GridPoint[];
  /** The cheapest few options from the latest check. */
  options: GridOption[];
  /** Flights: Google's own view of this route, from the same search. */
  level?: string;
  typical?: [number, number];
  googleHistory?: PricePoint[];
  error?: string;
  checkedAt?: string;
}

export interface GridCellSpec {
  key: string;
  /** Row label: "BWI → SFO" or the hotel location. */
  row: string;
  date: string;
  params: FlightSearch | HotelSearch;
}

const addDaysTo = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Every cell of a grid, with the search it runs. */
export function gridCells(grid: PriceGrid): GridCellSpec[] {
  const out: GridCellSpec[] = [];
  for (const date of grid.dates) {
    if (grid.kind === "flights") {
      const flight = (origin: string, destination: string): FlightSearch => ({
        origin,
        destination,
        departDate: date,
        returnDate: grid.nights > 0 ? addDaysTo(date, grid.nights) : undefined,
        adults: grid.travelers,
        cabin: grid.cabin,
        ...(grid.departWindow && { departWindow: grid.departWindow }),
      });
      if (grid.combineAirports) {
        // Google Flights takes several airports on each side in one search.
        const origin = grid.origins.join(",");
        const destination = grid.destinations.join(",");
        out.push({ key: `${origin}|${destination}|${date}`, row: `${grid.origins.join("/")} → ${grid.destinations.join("/")}`, date, params: flight(origin, destination) });
      } else
        for (const origin of grid.origins)
          for (const destination of grid.destinations)
            out.push({ key: `${origin}|${destination}|${date}`, row: `${origin} → ${destination}`, date, params: flight(origin, destination) });
    } else {
      for (const location of grid.destinations) {
        const params: HotelSearch = { location, checkIn: date, checkOut: addDaysTo(date, Math.max(1, grid.nights)), guests: grid.travelers, rooms: grid.rooms };
        out.push({ key: `${location}|${date}`, row: location, date, params });
      }
    }
  }
  return out;
}
