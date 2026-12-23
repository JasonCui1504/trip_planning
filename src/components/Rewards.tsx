import { useState, type FormEvent } from "react";
import type { Planner, Trip } from "../../shared/types.ts";
import { planOf } from "../../shared/planner.ts";
import { daysBetween, longDate, money, today } from "../format.ts";
import { Icon } from "../icons.tsx";
import { plural, type PlannerActions } from "./Planner.tsx";

interface Props {
  planner: Planner;
  trips: Trip[];
  actions: PlannerActions;
}

/** Saving failures are shown at the top of the page. */
const quietly = (p: Promise<void>) => void p.catch(() => {});

export function Points({ planner, trips, actions }: Props) {
  const [name, setName] = useState("");
  const [balance, setBalance] = useState("");
  const save = (programs: Partial<Planner["programs"][number]>[]) => actions.saveSettings({ programs: programs as Planner["programs"] });

  const add = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await save([...planner.programs, { name, balance: Number(balance) || 0 }]);
      setName("");
      setBalance("");
    } catch {}
  };

  return (
    <section className="card">
      <h2>Points</h2>
      {!planner.programs.length && <p className="muted small">Add each program's balance, then set what a trip needs with Edit.</p>}
      <ul className="reward-list">
        {planner.programs.map((p) => {
          const uses = trips
            .filter((t) => planOf(t).include && t.endDate >= today())
            .flatMap((t) => planOf(t).points.filter((u) => u.programId === p.id && !u.spent).map((u) => ({ trip: t, points: u.points })));
          const left = p.balance - uses.reduce((s, u) => s + u.points, 0);
          return (
            <li key={p.id}>
              <div>
                <strong>{p.name}</strong>
                <span className="muted small">{uses.length ? uses.map((u) => `${u.trip.name}: ${u.points.toLocaleString()}`).join(", ") : "Not used by any trip"}</span>
              </div>
              <div className="reward-number">
                <span className={left < 0 ? "error" : ""}>{left < 0 ? `${(-left).toLocaleString()} short` : `${left.toLocaleString()} left`}</span>
                <label className="reward-balance small">
                  Balance
                  <input
                    key={p.balance}
                    type="number"
                    min={0}
                    defaultValue={p.balance}
                    onBlur={(e) => Number(e.target.value) !== p.balance && quietly(save(planner.programs.map((x) => (x.id === p.id ? { ...x, balance: Math.max(0, Number(e.target.value) || 0) } : x))))}
                  />
                </label>
              </div>
              <button className="icon-btn" aria-label={`Remove ${p.name}`} onClick={() => confirm(`Remove ${p.name}?`) && quietly(save(planner.programs.filter((x) => x.id !== p.id)))}>
                <Icon name="trash" size={14} />
              </button>
            </li>
          );
        })}
      </ul>
      <form className="inline-add" onSubmit={add}>
        <input aria-label="Program" value={name} onChange={(e) => setName(e.target.value)} placeholder="Program" required />
        <input aria-label="Balance" type="number" min={0} value={balance} onChange={(e) => setBalance(e.target.value)} placeholder="Balance" required />
        <button className="btn btn-secondary btn-sm">Add</button>
      </form>
    </section>
  );
}

export function Credits({ planner, trips, actions }: Props) {
  const blank = { name: "", amount: "", expires: "" };
  const [form, setForm] = useState(blank);
  const save = (credits: Partial<Planner["credits"][number]>[]) => actions.saveSettings({ credits: credits as Planner["credits"] });
  const upcoming = trips.filter((t) => t.endDate >= today()).sort((a, b) => a.startDate.localeCompare(b.startDate));

  const add = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await save([...planner.credits, { name: form.name, amount: Number(form.amount) || 0, expires: form.expires }]);
      setForm(blank);
    } catch {}
  };
  const patch = (id: string, change: Partial<Planner["credits"][number]>) => quietly(save(planner.credits.map((c) => (c.id === id ? { ...c, ...change } : c))));

  return (
    <section className="card">
      <h2>Card credits</h2>
      {!planner.credits.length && <p className="muted small">Add a credit with its expiry date, then set it aside for one trip. If it renews twice a year, add one for each half.</p>}
      <ul className="reward-list">
        {[...planner.credits]
          .sort((a, b) => Number(a.used) - Number(b.used) || a.expires.localeCompare(b.expires))
          .map((c) => {
            const days = daysBetween(today(), c.expires);
            return (
              <li key={c.id} className={c.used || days < 0 ? "excluded" : ""}>
                <div>
                  <strong>
                    {c.name}, {money(c.amount)}
                  </strong>
                  <span className={`small ${!c.used && days >= 0 && days <= 60 ? "warn-text" : "muted"}`}>
                    {c.used ? "Used" : days < 0 ? `Expired ${longDate(c.expires)}` : `Expires ${longDate(c.expires)} (${days === 0 ? "today" : plural(days, "day")})`}
                  </span>
                </div>
                <div className="reward-controls">
                  <select aria-label={`Trip for ${c.name}`} value={upcoming.some((t) => t.id === c.tripId) ? c.tripId : ""} disabled={c.used} onChange={(e) => patch(c.id, { tripId: e.target.value })}>
                    <option value="">No trip</option>
                    {upcoming.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  <label className="check-row">
                    <input type="checkbox" checked={c.used} onChange={(e) => patch(c.id, { used: e.target.checked })} /> Used
                  </label>
                </div>
                <button className="icon-btn" aria-label={`Remove ${c.name}`} onClick={() => confirm(`Remove ${c.name}?`) && quietly(save(planner.credits.filter((x) => x.id !== c.id)))}>
                  <Icon name="trash" size={14} />
                </button>
              </li>
            );
          })}
      </ul>
      <form className="inline-add" onSubmit={add}>
        <input aria-label="Credit" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Hotel credit" required />
        <input aria-label="Amount in dollars" type="number" min={0} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="$" required />
        <input aria-label="Expires" title="Expires" type="date" value={form.expires} onChange={(e) => setForm({ ...form, expires: e.target.value })} required />
        <button className="btn btn-secondary btn-sm">Add</button>
      </form>
    </section>
  );
}
