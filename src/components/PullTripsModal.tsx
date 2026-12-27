import { useEffect, useState, type FormEvent } from "react";
import type { Planner, PulledTrip, Trip } from "../../shared/types.ts";
import { api } from "../api.ts";
import { dateRange, today } from "../format.ts";
import { Modal } from "./Modal.tsx";
import type { PlannerActions } from "./Planner.tsx";

/**
 * Pick trips from the travel budget to draw on the calendar. A login typed here is used once.
 * Its fields opt out of autofill: the browser would put in this site's password, not the travel budget's.
 */
export function PullTripsModal({ trips, planner, actions, onClose }: { trips: Trip[]; planner: Planner; actions: PlannerActions; onClose: () => void }) {
  const [savedLogin, setSavedLogin] = useState<boolean | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [found, setFound] = useState<PulledTrip[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api.travelBudget().then((info) => setSavedLogin(info.savedLogin)).catch((e) => setError(e.message));
  }, []);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // A trip exported from here is already on the calendar as itself.
  const exported = new Set(trips.flatMap((t) => (t.travelBudget ? [t.travelBudget.tripId] : [])));
  const find = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const list = await api.travelBudgetTrips(savedLogin ? {} : { username, password }).catch((err: Error) => {
        // The login saved on the server may be out of date, so let them type one.
        if (savedLogin) setSavedLogin(false);
        throw savedLogin ? new Error(`${err.message}. That was the login saved on the server; you can type yours instead.`) : err;
      });
      const before = new Set(planner.pulledTrips.map((t) => t.id));
      setPicked(new Set(list.filter((t) => (before.size ? before.has(t.id) : t.end >= today() && !exported.has(t.id))).map((t) => t.id)));
      setFound(list);
    });
  };
  const save = (pulledTrips: PulledTrip[]) =>
    run(async () => {
      await actions.saveSettings({ pulledTrips });
      onClose();
    });
  const toggle = (id: number) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };

  return (
    <Modal title="Travel budget trips" onClose={onClose}>
      {found ? (
        <form
          className="form-grid"
          onSubmit={(e) => {
            e.preventDefault();
            save(found.filter((t) => picked.has(t.id)));
          }}
        >
          {found.length === 0 && <p className="muted span-2">There are no trips on your travel budget yet.</p>}
          <div className="pull-list span-2">
            {found.map((t) => (
              <label key={t.id} className="check-row">
                <input type="checkbox" checked={picked.has(t.id)} onChange={() => toggle(t.id)} />
                <span>
                  {t.name}
                  <span className="muted small">
                    {dateRange(t.start, t.end)}
                    {exported.has(t.id) && " · sent from here"}
                  </span>
                </span>
              </label>
            ))}
          </div>
          {error && <p className="error span-2">{error}</p>}
          <div className="form-actions span-2">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={busy}>
              Show on calendar
            </button>
          </div>
        </form>
      ) : (
        <form className="form-grid" onSubmit={find}>
          <p className="muted span-2">Draws trips from your travel budget as a green line on the calendar. They don't use PTO. Pull again if their dates change.</p>
          {savedLogin === false && (
            <>
              <p className="muted small span-2">Use your travel.jascui.com login, not the one for this site.</p>
              <label>
                Travel budget username
                <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" autoCapitalize="none" required />
              </label>
              <label>
                Travel budget password
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
              </label>
            </>
          )}
          {error && <p className="error span-2">{error}</p>}
          <div className="form-actions span-2">
            {planner.pulledTrips.length > 0 && (
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => save([])}>
                Remove from calendar
              </button>
            )}
            <button className="btn btn-primary" disabled={busy || savedLogin === null}>
              {busy ? "Finding trips…" : "Find trips"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
