import { useState, type FormEvent } from "react";
import type { Planner } from "../../shared/types.ts";
import { holidayMap, US_HOLIDAYS } from "../../shared/planner.ts";
import { shortDate } from "../format.ts";
import { Modal } from "./Modal.tsx";
import { PlaceInput } from "./PlaceInput.tsx";
import type { PlannerActions } from "./Planner.tsx";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function PlannerSettings({ year, planner, actions, onClose }: { year: number; planner: Planner; actions: PlannerActions; onClose: () => void }) {
  const [form, setForm] = useState(planner);
  const saved = planner.pto[year];
  const [pto, setPto] = useState({ days: saved ? String(saved.days) : "", perMonth: String(saved?.perMonth ?? 0), reserve: String(saved?.reserve ?? 0) });
  const savedSick = planner.sick[year];
  const [sick, setSick] = useState({ days: savedSick ? String(savedSick.days) : "", perMonth: String(savedSick?.perMonth ?? 0) });
  const [extra, setExtra] = useState({ date: "", name: "" });
  const [error, setError] = useState("");
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const years = { ...form.pto };
    if (pto.days === "") delete years[year];
    else years[year] = { days: Number(pto.days), perMonth: Number(pto.perMonth) || 0, reserve: Number(pto.reserve) || 0 };
    const sickYears = { ...form.sick };
    if (sick.days === "") delete sickYears[year];
    else sickYears[year] = { days: Number(sick.days), perMonth: Number(sick.perMonth) || 0 };
    // A day typed but not yet added still counts.
    const extraHolidays = extra.date ? [...form.extraHolidays, extra] : form.extraHolidays;
    try {
      await actions.saveSettings({ home: form.home, base: form.base, wfhDays: form.wfhDays, holidays: form.holidays, extraHolidays, pto: years, sick: sickYears });
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  /** The day this holiday is taken in the year being planned. */
  const dayOff = (key: string) => [...holidayMap({ ...form, holidays: [key], extraHolidays: [], entries: [] }, [year]).keys()].filter((d) => d.startsWith(`${year}-`)).map(shortDate).join(", ");

  return (
    <Modal title={`PTO & work days, ${year}`} onClose={onClose}>
      <form className="form-grid" onSubmit={submit}>
        <label>
          PTO days on Jan 1
          <input type="number" min={0} step={0.5} value={pto.days} placeholder="Not counting carry-over" onChange={(e) => setPto({ ...pto, days: e.target.value })} autoFocus />
        </label>
        <label>
          Earned each month
          <input type="number" min={0} step={0.01} value={pto.perMonth} onChange={(e) => setPto({ ...pto, perMonth: e.target.value })} />
        </label>
        <label>
          Keep in reserve
          <input type="number" min={0} step={0.5} value={pto.reserve} onChange={(e) => setPto({ ...pto, reserve: e.target.value })} />
        </label>
        <p className="muted small">Leave "Earned each month" at 0 if you get all your days on January 1.</p>
        <label>
          Sick days on Jan 1
          <input type="number" min={0} step={0.5} value={sick.days} placeholder="Including carry-over" onChange={(e) => setSick({ ...sick, days: e.target.value })} />
        </label>
        <label>
          Sick days earned each month
          <input type="number" min={0} step={0.01} value={sick.perMonth} onChange={(e) => setSick({ ...sick, perMonth: e.target.value })} />
        </label>
        <div className="span-2">
          <span className="field-label">Work-from-home days</span>
          <div className="weekday-chips">
            {[1, 2, 3, 4, 5].map((d) => (
              <button type="button" key={d} className={`chip ${form.wfhDays.includes(d) ? "active" : ""}`} aria-pressed={form.wfhDays.includes(d)} onClick={() => setForm({ ...form, wfhDays: toggle(form.wfhDays, d) })}>
                {WEEKDAYS[d]}
              </button>
            ))}
          </div>
        </div>
        <label>
          Home is
          <PlaceInput value={form.home} onChange={(home) => setForm({ ...form, home })} placeholder="City or airport" />
        </label>
        <label>
          You leave from
          <PlaceInput value={form.base} onChange={(base) => setForm({ ...form, base })} placeholder="City or airport" />
        </label>
        <div className="span-2">
          <span className="field-label">Paid holidays you get</span>
          <div className="holiday-list">
            {US_HOLIDAYS.map((h) => (
              <label key={h.key} className="check-row">
                <input type="checkbox" checked={form.holidays.includes(h.key)} onChange={() => setForm({ ...form, holidays: toggle(form.holidays, h.key) })} />
                <span>
                  {h.name} <span className="muted">{dayOff(h.key)}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
        <div className="span-2">
          <span className="field-label">Other company days off</span>
          {form.extraHolidays.map((h, i) => (
            <p key={i} className="small">
              {shortDate(h.date)}, {h.date.slice(0, 4)}: {h.name}{" "}
              <button type="button" className="link-btn" onClick={() => setForm({ ...form, extraHolidays: form.extraHolidays.filter((_, x) => x !== i) })}>
                Remove
              </button>
            </p>
          ))}
          <div className="inline-add">
            <input type="date" aria-label="Date" value={extra.date} onChange={(e) => setExtra({ ...extra, date: e.target.value })} />
            <input aria-label="Name" value={extra.name} placeholder="Office closed" onChange={(e) => setExtra({ ...extra, name: e.target.value })} />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!extra.date}
              onClick={() => {
                setForm({ ...form, extraHolidays: [...form.extraHolidays, { ...extra, name: extra.name || "Day off" }] });
                setExtra({ date: "", name: "" });
              }}
            >
              Add
            </button>
          </div>
        </div>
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
