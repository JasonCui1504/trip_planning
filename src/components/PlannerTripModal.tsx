import { useState, type FormEvent } from "react";
import type { Planner, Trip } from "../../shared/types.ts";
import { planOf } from "../../shared/planner.ts";
import { Modal } from "./Modal.tsx";
import type { PlannerActions } from "./Planner.tsx";

/** Dates, kind of trip and points: what the planner needs to know about a trip. */
export function PlannerTripModal({ trip, planner, actions, onClose }: { trip: Trip; planner: Planner; actions: PlannerActions; onClose: () => void }) {
  const [startDate, setStart] = useState(trip.startDate);
  const [endDate, setEnd] = useState(trip.endDate);
  const [plan, setPlan] = useState(planOf(trip));
  const [error, setError] = useState("");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (endDate < startDate) return setError("The last day must be on or after the first day.");
    actions.savePlan(trip, plan, { startDate, endDate });
    onClose();
  };

  const setPoints = (programId: string, patch: { points?: number; spent?: boolean }) =>
    setPlan((p) => {
      const current = p.points.find((u) => u.programId === programId) ?? { programId, points: 0, spent: false };
      const next = { ...current, ...patch };
      return { ...p, points: [...p.points.filter((u) => u.programId !== programId), ...(next.points > 0 ? [next] : [])] };
    });

  return (
    <Modal title={trip.name} onClose={onClose}>
      <form className="form-grid" onSubmit={submit}>
        <label className="span-2">
          Kind of trip
          <select value={plan.kind} onChange={(e) => setPlan({ ...plan, kind: e.target.value as "home" | "away" })}>
            <option value="away">Somewhere else (weekdays use PTO)</option>
            <option value="home">Going home (work-from-home days are free)</option>
          </select>
        </label>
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
        <p className="muted small span-2">Bookings and cancellation dates are on the trip's own page, on each item.</p>
        {error && <p className="error span-2">{error}</p>}
        <div className="form-actions span-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary">Save</button>
        </div>
      </form>
    </Modal>
  );
}
