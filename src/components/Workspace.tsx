import { useCallback, useEffect, useRef, useState } from "react";
import { offerToItem, type Category, type ItemStatus, type Offer, type SearchResponse, type Trip, type TripInput, type TripItem } from "../../shared/types.ts";
import { api, ApiError, type NewItem } from "../api.ts";
import { dateRange, daysBetween, money } from "../format.ts";
import { Icon, type IconName } from "../icons.tsx";
import { creatorOf, useOthersOn, usePeople, useRefresh } from "../people.tsx";
import { href, navigate, type WorkspaceTab } from "../router.ts";
import { Budget } from "./Budget.tsx";
import { Checklist } from "./Checklist.tsx";
import { ExportModal } from "./ExportModal.tsx";
import { Itinerary } from "./Itinerary.tsx";
import { ItemModal } from "./ItemModal.tsx";
import { Modal } from "./Modal.tsx";
import { ShareModal } from "./People.tsx";
import { SearchPanel, type SearchState } from "./SearchPanel.tsx";
import { TripBoard } from "./TripBoard.tsx";
import { TripForm } from "./TripForm.tsx";
import { Workshop } from "./Workshop.tsx";

const TABS: { id: WorkspaceTab; label: string; icon: IconName }[] = [
  { id: "search", label: "Search & save", icon: "search" },
  { id: "workshop", label: "Workshop", icon: "route" },
  { id: "itinerary", label: "Itinerary", icon: "calendar" },
  { id: "budget", label: "Budget", icon: "wallet" },
  { id: "checklist", label: "Checklist & notes", icon: "list" },
];

export interface NewItemPreset {
  preset: Partial<Pick<TripItem, "start" | "end" | "status">>;
}

export interface TripActions {
  saveOffer: (offer: Offer, status?: ItemStatus, extra?: Partial<TripItem>) => Promise<void>;
  addItem: (item: Partial<NewItem>) => Promise<void>;
  updateItem: (itemId: string, patch: Partial<TripItem>) => Promise<void>;
  deleteItem: (itemId: string) => Promise<void>;
  updateTrip: (patch: Partial<Trip>) => Promise<void>;
  /** Open an item, or a new one with some of it filled in. */
  editItem: (item: TripItem | NewItemPreset) => void;
  /** Send the trip, or one Workshop plan, to the travel budget. */
  exportPlan: (scenarioId?: string) => void;
}

export function Workspace({ id, tab }: { id: string; tab: WorkspaceTab }) {
  const [trip, setTrip] = useState<Trip | null>(null);
  const [error, setError] = useState("");
  const [editingTrip, setEditingTrip] = useState(false);
  // null = closed; "" = the whole trip; otherwise a Workshop plan's id.
  const [exporting, setExporting] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<TripItem | NewItemPreset | null>(null);
  const [sharing, setSharing] = useState(false);
  const [notice, setNotice] = useState("");
  const { me } = usePeople();
  const othersOn = useOthersOn();
  // Search state lives here so results survive switching tabs.
  const [search, setSearch] = useState<SearchState>({ category: "flights", params: {}, results: {} as Partial<Record<Category, SearchResponse>> });

  // Saves run one at a time. While any is waiting, the page keeps showing your
  // version, and `server` holds what was last loaded or saved.
  const server = useRef<Trip | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(0);
  const version = useRef(0);

  const show = useCallback((next: Trip) => {
    server.current = next;
    setTrip(next);
  }, []);
  const reload = useCallback(async () => {
    const before = version.current;
    const next = await api.trip(id);
    // Skip it if something was saved in the meantime: that save loads the trip again.
    if (pending.current === 0 && version.current === before) show(next);
  }, [id, show]);
  useRefresh(reload);

  useEffect(() => {
    reload().catch((e) => setError(e.message));
  }, [reload]);

  if (error) {
    return (
      <div className="card empty">
        <p className="error">{error}</p>
        <a href={href({ page: "home" })}>Back to trips</a>
      </div>
    );
  }
  if (!trip) return <p className="muted empty">Loading trip…</p>;

  const run = async (op: () => Promise<unknown>) => {
    pending.current++;
    version.current++;
    setNotice("");
    const work = queue.current.then(op);
    queue.current = work.catch(() => {});
    try {
      await work;
    } finally {
      pending.current--;
      if (pending.current === 0) await reload();
    }
  };

  const actions: TripActions = {
    saveOffer: (offer, status = "shortlisted", extra) => run(() => api.addItem(trip.id, { ...offerToItem(offer, trip.travelers, status), ...extra })),
    addItem: (item) => run(() => api.addItem(trip.id, item)),
    updateItem: (itemId, patch) => run(() => api.updateItem(trip.id, itemId, patch)),
    deleteItem: (itemId) => run(() => api.deleteItem(trip.id, itemId)),
    updateTrip: async (patch) => {
      setTrip((t) => t && { ...t, ...patch });
      try {
        await run(async () => {
          const base = Object.fromEntries((["notes", "checklist", "scenarios"] as const).filter((k) => patch[k] !== undefined).map((k) => [k, server.current![k]]));
          server.current = await api.updateTrip(trip.id, { ...patch, base });
        });
      } catch (e) {
        // Notes keep your draft and ask; for the rest, show the latest and say so.
        if (!(e instanceof ApiError) || e.status !== 409 || patch.notes !== undefined) throw e;
        setNotice(e.message);
      }
    },
    editItem: setEditingItem,
    exportPlan: (scenarioId) => setExporting(scenarioId ?? ""),
  };

  const booked = trip.items.filter((i) => i.status === "booked");
  const bookedTotal = booked.reduce((s, i) => s + i.cost.amount, 0);
  const nights = daysBetween(trip.startDate, trip.endDate);
  const pct = trip.budget ? Math.min(100, (bookedTotal / trip.budget) * 100) : 0;

  return (
    <div className="workspace">
      <section className="trip-header card">
        <div className="trip-header-main">
          <a className="back-link" href={href({ page: "home" })}>
            <Icon name="arrowLeft" size={14} /> All trips
          </a>
          <h1>{trip.name}</h1>
          <p className="muted">
            {trip.origin ? `${trip.origin} → ` : ""}
            {trip.destination} · {dateRange(trip.startDate, trip.endDate)} · {nights} night{nights === 1 ? "" : "s"} · {trip.travelers} traveler
            {trip.travelers === 1 ? "" : "s"}
            {othersOn(trip) && ` · with ${othersOn(trip)}`}
          </p>
        </div>
        <div className="trip-header-stats">
          <div className="stat">
            <span className="stat-value">{trip.items.length}</span>
            <span className="stat-label">saved</span>
          </div>
          <div className="stat">
            <span className="stat-value">{booked.length}</span>
            <span className="stat-label">booked</span>
          </div>
          <div className="stat stat-budget">
            <span className="stat-value">{money(bookedTotal, trip.currency)}</span>
            <span className="stat-label">{trip.budget ? `of ${money(trip.budget, trip.currency)} budget` : "booked so far"}</span>
            {trip.budget > 0 && (
              <span className="meter">
                <span className={bookedTotal > trip.budget ? "meter-fill over" : "meter-fill"} style={{ width: `${pct}%` }} />
              </span>
            )}
          </div>
          <div className="trip-header-actions">
            {creatorOf(trip) === me.id && (
              <button className="btn btn-ghost" onClick={() => setSharing(true)}>
                <Icon name="users" size={14} /> Share
              </button>
            )}
            <button className="btn btn-ghost" onClick={() => setEditingTrip(true)}>
              Edit trip
            </button>
            <button className="btn btn-secondary" onClick={() => setExporting("")}>
              <Icon name="external" size={14} /> Export to travel budget
            </button>
          </div>
        </div>
      </section>

      {notice && <p className="notice" role="alert">{notice}</p>}

      <nav className="tabs" aria-label="Trip sections">
        {TABS.map((t) => (
          <a key={t.id} href={href({ page: "trip", id: trip.id, tab: t.id })} className={`tab ${tab === t.id ? "active" : ""}`}>
            <Icon name={t.icon} size={16} /> {t.label}
          </a>
        ))}
      </nav>

      {tab === "search" && (
        <div className="split">
          <SearchPanel trip={trip} state={search} setState={setSearch} actions={actions} />
          <TripBoard trip={trip} actions={actions} />
        </div>
      )}
      {tab === "workshop" && <Workshop trip={trip} actions={actions} />}
      {tab === "itinerary" && <Itinerary trip={trip} actions={actions} />}
      {tab === "budget" && <Budget trip={trip} actions={actions} />}
      {tab === "checklist" && <Checklist trip={trip} actions={actions} />}

      {editingTrip && (
        <Modal title="Edit trip" onClose={() => setEditingTrip(false)}>
          <TripForm
            initial={tripInput(trip)}
            submitLabel="Save changes"
            onCancel={() => setEditingTrip(false)}
            onSubmit={async (input) => {
              await api.updateTrip(trip.id, input);
              await reload();
              setEditingTrip(false);
            }}
          />
          {creatorOf(trip) === me.id && <div className="danger-zone">
            <button
              className="btn btn-danger"
              onClick={async () => {
                if (!confirm(`Delete "${trip.name}" and everything saved on it?`)) return;
                await api.deleteTrip(trip.id);
                navigate({ page: "home" });
              }}
            >
              <Icon name="trash" size={16} /> Delete trip
            </button>
          </div>}
        </Modal>
      )}

      {exporting !== null && <ExportModal trip={trip} plan={exporting} onDone={show} onClose={() => setExporting(null)} />}

      {sharing && <ShareModal trip={trip} onDone={show} onClose={() => setSharing(false)} />}

      {editingItem && <ItemModal trip={trip} item={"preset" in editingItem ? null : editingItem} preset={"preset" in editingItem ? editingItem.preset : undefined} actions={actions} onClose={() => setEditingItem(null)} />}
    </div>
  );
}

function tripInput(trip: Trip): TripInput {
  const { name, origin, destination, startDate, endDate, travelers, budget, currency } = trip;
  return { name, origin, destination, startDate, endDate, travelers, budget, currency };
}
