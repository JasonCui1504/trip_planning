import { useState, type FormEvent } from "react";
import type { Planner, Trip } from "../../shared/types.ts";
import { addDays, DEFAULT_PLAN, planOf } from "../../shared/planner.ts";
import { today } from "../format.ts";
import { Modal } from "./Modal.tsx";
import type { PlannerActions } from "./Planner.tsx";

/** Dates, kind of trip and points: what the planner needs to know about a trip. */
export function PlannerTripModal({ trip, year, planner, actions, onNotes, onClose }: { trip: Trip | null; year: number; planner: Planner; actions: PlannerActions; onNotes: () => void; onClose: () => void }) {
  const start = [`${year}-01-02`, addDays(today(), 30)].sort()[1];
  const [name, setName] = useState(trip?.name ?? "");
  const [startDate, setStart] = useState(trip?.startDate ?? start);
  const [endDate, setEnd] = useState(trip?.endDate ?? addDays(start, 4));
  const [plan, setPlan] = useState(trip ? planOf(trip) : DEFAULT_PLAN);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (endDate < startDate) return setError("The last day must be on or after the first day.");
    if (trip) {
      actions.savePlan(trip, plan, { startDate, endDate });
      return onClose();
    }
    setBusy(true);
    try {
      const home = plan.kind === "home";
      const title = name.trim() || (home ? "Home" : "");
      await actions.addTrip({ name: title, origin: planner.base, destination: home ? planner.home || "Home" : title, startDate, endDate, travelers: 1, budget: 0, currency: "USD", plan });
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const setPoints = (programId: string, patch: { points?: number; spent?: boolean }) =>
    setPlan((p) => {
      const current = p.points.find((u) => u.programId === programId) ?? { programId, points: 0, spent: false };
      const next = { ...current, ...patch };
      return { ...p, points: [...p.points.filter((u) => u.programId !== programId), ...(next.points > 0 ? [next] : [])] };
    });

  return (
    <Modal title={trip ? trip.name : "Add a trip"} onClose={onClose}>
      <form className="form-grid" onSubmit={submit}>
        <label className="span-2">
          Kind of trip
          <select value={plan.kind} onChange={(e) => (e.target.value === "notes" ? onNotes() : setPlan({ ...plan, kind: e.target.value as "home" | "away" }))}>
            <option value="away">Somewhere else (weekdays use PTO)</option>
            <option value="home">Going home (work-from-home days are free)</option>
            {!trip && <option value="notes">Not a trip, just notes</option>}
          </select>
        </label>
        {!trip && (
          <label className="span-2">
            Where
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={plan.kind === "home" ? planner.home || "Home" : "Lisbon, a cabin weekend…"} required={plan.kind === "away"} autoFocus />
          </label>
        )}
        <label>
          Leave
          <input type="date" value={startDate} onChange={(e) => setStart(e.target.value)} required />
        </label>
        <label>
          Get back
          <input type="date" value={endDate} min={startDate} onChange={(e) => setEnd(e.target.value)} required />
        </label>
        <label className="check-row span-2">
          <input type="checkbox" checked={plan.leaveAfterWork} onChange={(e) => setPlan({ ...plan, leaveAfterWork: e.target.checked })} />
          I leave after work on the first day
        </label>
        <label className="check-row span-2">
          <input type="checkbox" checked={plan.backBeforeWork} onChange={(e) => setPlan({ ...plan, backBeforeWork: e.target.checked })} />
          I'm back before work on the last day
        </label>
        {planner.programs.length > 0 && (
          <fieldset className="span-2 points-fields">
            <legend>Points this trip needs</legend>
            {planner.programs.map((p) => {
              const use = plan.points.find((u) => u.programId === p.id);
              return (
                <div key={p.id} className="points-row">
                  <label>
                    {p.name}
                    <input type="number" min={0} step={500} value={use?.points || ""} placeholder="0" onChange={(e) => setPoints(p.id, { points: Math.max(0, Number(e.target.value) || 0) })} />
                  </label>
                  <label className="check-row">
                    <input type="checkbox" disabled={!use} checked={use?.spent ?? false} onChange={(e) => setPoints(p.id, { spent: e.target.checked })} />
                    Already taken from my balance
                  </label>
                </div>
              );
            })}
          </fieldset>
        )}
        {trip && <p className="muted small span-2">Bookings and cancellation dates are on the trip's own page, on each item.</p>}
        {error && <p className="error span-2">{error}</p>}
        <div className="form-actions span-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {trip ? "Save" : busy ? "Adding…" : "Add trip"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
