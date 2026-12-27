import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { NoteList, Planner as PlannerData, Trip, TripPlan } from "../../shared/types.ts";
import { daysThere, overlaps, planOf, ptoLedger, ptoShortfall, workCalendar } from "../../shared/planner.ts";
import { workLeft } from "../../shared/timeoff.ts";
import { api } from "../api.ts";
import { daysBetween, longDate, money, shortDate, today } from "../format.ts";
import { Icon } from "../icons.tsx";
import { NoteListModal } from "./CalendarNotes.tsx";
import { DaysOffCalendar } from "./DaysOffCalendar.tsx";
import { ExportModal } from "./ExportModal.tsx";
import { useRefresh } from "../people.tsx";
import { HomeFinder } from "./HomeFinder.tsx";
import { PlannerSettings } from "./PlannerSettings.tsx";
import { PlannerTripModal } from "./PlannerTripModal.tsx";
import { PlannerTrips } from "./PlannerTrips.tsx";
import { Credits, Points } from "./Rewards.tsx";

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Cancellation deadlines still ahead on booked items. */
export const deadlines = (trip: Trip) =>
  trip.items.filter((i) => i.status === "booked" && i.cancelBy && i.cancelBy >= today()).sort((a, b) => a.cancelBy!.localeCompare(b.cancelBy!));

export interface PlannerActions {
  savePlan: (trip: Trip, patch: Partial<TripPlan>, dates?: { startDate: string; endDate: string }) => void;
  saveSettings: (patch: Partial<PlannerData>) => Promise<void>;
  addTrip: (input: Parameters<typeof api.createTrip>[0]) => Promise<void>;
}

export function Planner() {
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [planner, setPlanner] = useState<PlannerData | null>(null);
  const [error, setError] = useState("");
  // In December you're planning next year.
  const [year, setYear] = useState(() => Number(today().slice(0, 4)) + (today().slice(5, 7) === "12" ? 1 : 0));
  const [settings, setSettings] = useState(false);
  const [editing, setEditing] = useState<Trip | "new" | null>(null);
  const [notes, setNotes] = useState<NoteList | "new" | null>(null);
  const [exporting, setExporting] = useState<Trip | null>(null);
  // Saves run one at a time, so quick clicks can't land out of order.
  const pending = useRef(0);
  const version = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const load = useCallback(async () => {
    const before = version.current;
    const [t, p] = await Promise.all([api.trips(), api.planner()]);
    // Skip it if something was saved in the meantime; the next refresh catches up.
    if (pending.current || version.current !== before) return;
    setTrips(t);
    setPlanner(p);
  }, []);
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);
  useRefresh(load);

  const enqueue = (work: () => Promise<unknown>) => {
    setError("");
    pending.current++;
    version.current++;
    const run = queue.current.then(work).finally(() => pending.current--);
    queue.current = run.catch(async (e) => {
      setError(`Couldn't save: ${(e as Error).message}`);
      await load().catch(() => {});
    });
    return run;
  };

  const actions: PlannerActions = {
    savePlan: (trip, patch, dates) => {
      const plan = { ...planOf(trip), ...patch };
      setTrips((list) => list && list.map((t) => (t.id === trip.id ? { ...t, ...dates, plan } : t)));
      enqueue(() => api.updateTrip(trip.id, { plan, ...dates })).catch(() => {});
    },
    saveSettings: async (patch) => {
      await enqueue(async () => setPlanner(await api.updatePlanner(patch)));
    },
    addTrip: async (input) => {
      await enqueue(async () => {
        const trip = await api.createTrip(input);
        setTrips((list) => [...(list ?? []), trip]);
      });
    },
  };

  const cal = useMemo(() => planner && workCalendar(planner, [year]), [planner, year]);

  if (!trips || !planner || !cal) return error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>;

  const inYear = trips.filter((t) => t.startDate <= `${year}-12-31` && t.endDate >= `${year}-01-01`).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const ledger = ptoLedger(trips, planner, cal, year);
  const homeDays = new Set(inYear.filter((t) => planOf(t).include && planOf(t).kind === "home").flatMap(daysThere)).size;
  const next = trips.flatMap((t) => deadlines(t).map((item) => ({ trip: t, item }))).sort((a, b) => a.item.cancelBy!.localeCompare(b.item.cancelBy!))[0];
  const work = workLeft(planner, trips, today(), year);
  const workUntil = `${work.quitting ? "Until you quit" : "Through"} ${longDate(work.until)}`;
  const openCredits = planner.credits.filter((c) => !c.used && c.expires >= today()).sort((a, b) => a.expires.localeCompare(b.expires));

  return (
    <div className="planner">
      <div className="planner-head">
        <div>
          <span className="eyebrow">Planner</span>
          <h1>Your year of trips</h1>
        </div>
        <div className="planner-head-actions">
          <div className="chips" role="group" aria-label="Year">
            {[...new Set([Number(today().slice(0, 4)), Number(today().slice(0, 4)) + 1, year])].map((y) => (
              <button key={y} className={`chip ${y === year ? "active" : ""}`} aria-pressed={y === year} onClick={() => setYear(y)}>
                {y}
              </button>
            ))}
          </div>
          <button className="btn btn-secondary" onClick={() => setSettings(true)}>
            PTO & work days
          </button>
          <button className="btn btn-primary" onClick={() => setEditing("new")}>
            <Icon name="plus" size={14} /> Add a trip
          </button>
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}

      <section className="planner-tiles">
        <div className="card stat">
          <span className="stat-label">In-person days left</span>
          <span className="stat-value">{work.inPerson}</span>
          <span className="muted small">{workUntil}</span>
        </div>
        <div className="card stat">
          <span className="stat-label">Work days left</span>
          <span className="stat-value">{work.total}</span>
          <span className="muted small">{work.total - work.inPerson} of them from home or remote</span>
        </div>
        <div className="card stat">
          <span className="stat-label">PTO left in {year}</span>
          {ledger.left === undefined ? (
            <button className="link-btn tile-link" onClick={() => setSettings(true)}>
              Enter your PTO
            </button>
          ) : (
            <span className={`stat-value ${ledger.left < 0 ? "error" : ""}`}>{ledger.left < 0 ? `${plural(-ledger.left, "day")} short` : plural(ledger.left, "day")}</span>
          )}
          <span className="muted small">{plural(ledger.used, "day")} planned</span>
        </div>
        <div className="card stat">
          <span className="stat-label">Days home</span>
          <span className="stat-value">{homeDays}</span>
          <span className="muted small">{plural(ledger.rows.filter((r) => planOf(r.trip).kind === "home").length, "trip")} home in {year}</span>
        </div>
        <div className="card stat">
          <span className="stat-label">Next cancellation deadline</span>
          <span className="stat-value">{next ? shortDate(next.item.cancelBy!) : "None"}</span>
          <span className="muted small">{next ? `${next.item.title}, ${next.trip.name}` : "Set one on any booked item"}</span>
        </div>
        <div className="card stat">
          <span className="stat-label">Unused credits</span>
          <span className="stat-value">{money(openCredits.reduce((s, c) => s + c.amount, 0))}</span>
          <span className="muted small">{openCredits[0] ? `${openCredits[0].name} expires ${shortDate(openCredits[0].expires)}` : "No open credits"}</span>
        </div>
      </section>

      <Conflicts trips={trips} inYear={inYear} planner={planner} short={ptoShortfall(ledger)} actions={actions} />

      <DaysOffCalendar year={year} trips={trips} planner={planner} actions={actions} onSettings={() => setSettings(true)} onNotes={setNotes} />
      <PlannerTrips trips={inYear} planner={planner} ledger={ledger} cal={cal} actions={actions} onEdit={setEditing} onExport={setExporting} />
      <HomeFinder key={year} year={year} trips={trips} planner={planner} ledger={ledger} cal={cal} actions={actions} />
      <div className="planner-rewards">
        <Points planner={planner} trips={trips} actions={actions} />
        <Credits planner={planner} trips={trips} actions={actions} />
      </div>

      {settings && <PlannerSettings year={year} planner={planner} actions={actions} onClose={() => setSettings(false)} />}
      {exporting && <ExportModal trip={exporting} asNew onDone={(done) => setTrips((list) => list && list.map((t) => (t.id === done.id ? { ...t, ...done } : t)))} onClose={() => setExporting(null)} />}
      {editing && <PlannerTripModal trip={editing === "new" ? null : editing} year={year} planner={planner} actions={actions} onNotes={() => (setEditing(null), setNotes("new"))} onClose={() => setEditing(null)} />}
      {notes && <NoteListModal list={notes === "new" ? null : notes} planner={planner} actions={actions} onClose={() => setNotes(null)} />}
    </div>
  );
}

/** What doesn't fit together, and which trips could give. */
function Conflicts({ trips, inYear, planner, short, actions }: { trips: Trip[]; inYear: Trip[]; planner: PlannerData; short: ReturnType<typeof ptoShortfall>; actions: PlannerActions }) {
  const skip = (trip: Trip) => (
    <button key={trip.id} className="btn btn-ghost btn-sm" onClick={() => actions.savePlan(trip, { include: false })}>
      Try without {trip.name}
    </button>
  );
  const clashes = overlaps(inYear);
  const included = trips.filter((t) => planOf(t).include && t.endDate >= today());
  const overdrawn = planner.programs
    .map((p) => ({ program: p, users: included.filter((t) => planOf(t).points.some((u) => u.programId === p.id && !u.spent && u.points > 0)) }))
    .map((x) => ({ ...x, over: x.users.flatMap((t) => planOf(t).points).filter((u) => u.programId === x.program.id && !u.spent).reduce((s, u) => s + u.points, 0) - x.program.balance }))
    .filter((x) => x.over > 0);
  const credits = planner.credits.filter((c) => !c.used && c.expires >= today()).flatMap((c) => {
    const trip = trips.find((t) => t.id === c.tripId);
    if (trip && planOf(trip).include && trip.startDate > c.expires) return [{ c, text: `expires ${shortDate(c.expires)}, before ${trip.name} starts. Check whether it counts when you book or when you travel.` }];
    if ((!trip || !planOf(trip).include) && daysBetween(today(), c.expires) <= 60) return [{ c, text: `expires in ${plural(daysBetween(today(), c.expires), "day")} and no planned trip uses it.` }];
    return [];
  });
  const dropped = trips.filter((t) => !planOf(t).include && t.endDate >= today() && deadlines(t).length > 0);
  if (!short && !clashes.length && !overdrawn.length && !credits.length && !dropped.length) return null;

  return (
    <section className="conflicts" aria-label="Conflicts">
      {short && (
        <div className="conflict">
          <p>
            <strong>
              {short.trip.name} is {plural(short.short, "PTO day")} short.
            </strong>{" "}
            {short.loose > 0 && `Days off on the calendar before it use ${plural(short.loose, "day")}. `}
            {short.others.length
              ? `Earlier trips use ${short.others.map((o) => `${plural(o.cost, "day")} (${o.trip.name})`).join(", ")}. ${short.others.some((o) => o.enough) ? "" : "No single one of them covers it."}`
              : short.loose > 0
                ? ""
                : "No earlier trip is using PTO, so it needs to be shorter or later."}
          </p>
          <div className="conflict-actions">{[...short.others.filter((o) => o.enough || !short.others.some((x) => x.enough)).map((o) => o.trip), short.trip].map(skip)}</div>
        </div>
      )}
      {clashes.map(([a, b]) => (
        <div className="conflict" key={a.id + b.id}>
          <p>
            <strong>
              {a.name} and {b.name} overlap.
            </strong>{" "}
            Compare the year with only one of them.
          </p>
          <div className="conflict-actions">{[a, b].map(skip)}</div>
        </div>
      ))}
      {overdrawn.map(({ program, users, over }) => (
        <div className="conflict" key={program.id}>
          <p>
            <strong>
              {program.name}: {over.toLocaleString()} points short.
            </strong>{" "}
            Planned for {users.map((t) => t.name).join(", ")}.
          </p>
          <div className="conflict-actions">{users.map(skip)}</div>
        </div>
      ))}
      {credits.map(({ c, text }) => (
        <div className="conflict" key={c.id}>
          <p>
            <strong>
              {c.name} ({money(c.amount)})
            </strong>{" "}
            {text}
          </p>
        </div>
      ))}
      {dropped.map((t) => (
        <div className="conflict" key={t.id}>
          <p>
            <strong>{t.name} is out of the plan but still booked.</strong> Cancel {deadlines(t)[0].title} by {shortDate(deadlines(t)[0].cancelBy!)} if you won't go.
          </p>
        </div>
      ))}
    </section>
  );
}
