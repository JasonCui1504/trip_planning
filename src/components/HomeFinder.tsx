import { useMemo, useState } from "react";
import type { Planner, Trip } from "../../shared/types.ts";
import { addDays, bestStays, daysThere, eachDay, planOf, planVisits, ptoFor, sickOn, spareBy, stayToTrip, type HomeSearch, type HomeWindow, type PtoLedger, type WorkCalendar } from "../../shared/planner.ts";
import { longDate, today } from "../format.ts";
import { plural, type PlannerActions } from "./Planner.tsx";
import { blockedBy } from "./PlannerTrips.tsx";

const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

export function HomeFinder({ year, trips, planner, ledger, cal, actions }: { year: number; trips: Trip[]; planner: Planner; ledger: PtoLedger; cal: WorkCalendar; actions: PlannerActions }) {
  // You fly the evening before, so the first possible day home is tomorrow.
  const earliest = [`${year}-01-01`, addDays(today(), 1)].sort()[1];
  const [mode, setMode] = useState<"year" | "one">("year");
  const [from, setFrom] = useState(earliest);
  const [to, setTo] = useState(`${year}-12-31`);
  const [maxDays, setMaxDays] = useState(14);
  const [visits, setVisits] = useState(4);
  const [gapWeeks, setGapWeeks] = useState(4);
  const spare = ledger.left === undefined ? undefined : Math.max(0, Math.floor(ledger.left));
  const [ptoInput, setPto] = useState<number | null>(null);
  const pto = ptoInput ?? Math.min(spare ?? 3, 30);
  const [onePto, setOnePto] = useState(3);
  const [adding, setAdding] = useState(false);

  const valid = from >= earliest && to <= `${year}-12-31` && from <= to;
  // Sick days are for recovering, not flying.
  const blocked = useMemo(() => new Set([...blockedBy(trips), ...Object.keys(cal.marks).filter((d) => sickOn(cal, d) > 0)]), [trips, cal]);
  const search: HomeSearch = { cal, from, to, year, maxDays, blocked };
  const ptoYear = ptoFor(planner, year);

  const plan = useMemo(() => {
    if (mode !== "year" || !valid) return [];
    // Keep the same spacing from trips home that are already in the plan.
    const spaced = new Set(blocked);
    for (const t of trips)
      if (planOf(t).include && planOf(t).kind === "home") {
        const there = daysThere(t);
        if (there.length) for (const d of eachDay(addDays(there[0], -gapWeeks * 7), addDays(there[there.length - 1], gapWeeks * 7))) spaced.add(d);
      }
    return planVisits({ ...search, blocked: spaced, visits, pto, gapDays: gapWeeks * 7, ptoUsableBy: ptoYear && spareBy(ledger, ptoYear, year) });
  }, [mode, valid, blocked, trips, cal, from, to, maxDays, visits, pto, gapWeeks, planner, ledger]);

  // What each extra PTO day buys on a single trip.
  const byPto = useMemo(() => (mode === "one" && valid ? Array.from({ length: 7 }, (_, n) => ({ n, stays: bestStays(n, search) })) : []), [mode, valid, blocked, cal, from, to, maxDays]);

  const add = async (stays: HomeWindow[]) => {
    setAdding(true);
    try {
      for (const w of stays) {
        const destination = planner.home || "Home";
        const month = new Date(`${w.start}T00:00:00Z`).toLocaleDateString(undefined, { month: "long", timeZone: "UTC" });
        await actions.addTrip({ name: `Home in ${month}`, origin: planner.base, destination, travelers: 1, budget: 0, currency: "USD", ...stayToTrip(w) });
      }
    } catch {
      // The page shows the error.
    } finally {
      setAdding(false);
    }
  };

  const number = (label: string, value: number, set: (n: number) => void, min: number, max: number) => (
    <label>
      {label}
      <input type="number" min={min} max={max} value={value} onChange={(e) => set(Math.min(max, Math.max(min, Math.floor(Number(e.target.value)) || 0)))} />
    </label>
  );

  const table = (stays: HomeWindow[]) => (
    <div className="table-scroll">
      <table className="stay-table">
        <thead>
          <tr>
            <th>Fly out after work</th>
            <th>Head back, evening</th>
            <th className="num">Days home</th>
            <th className="num">PTO</th>
            <th className="num">Working from home</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {stays.map((w) => {
            const holidays = eachDay(w.start, w.end).flatMap((d) => cal.holidays.get(d) ?? []);
            return (
              <tr key={w.start}>
                <td title={longDate(addDays(w.start, -1))}>{day(addDays(w.start, -1))}</td>
                <td>
                  {day(w.end)}
                  {holidays.length > 0 && <span className="muted small"> · {holidays.join(", ")}</span>}
                </td>
                <td className="num">
                  <strong>{w.days}</strong>
                </td>
                <td className="num">{w.pto}</td>
                <td className="num">{w.wfh}</td>
                <td className="num">
                  <button className="btn btn-secondary btn-sm" disabled={adding} onClick={() => add([w])}>
                    Add
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const chosen = byPto[onePto]?.stays ?? [];
  return (
    <section className="card home-finder">
      <div className="calendar-head">
        <h2>Most days at home</h2>
        <div className="chips" role="group" aria-label="What to plan">
          <button className={`chip ${mode === "year" ? "active" : ""}`} aria-pressed={mode === "year"} onClick={() => setMode("year")}>
            Several trips
          </button>
          <button className={`chip ${mode === "one" ? "active" : ""}`} aria-pressed={mode === "one"} onClick={() => setMode("one")}>
            One trip
          </button>
        </div>
      </div>
      <p className="muted small">Assumes you fly after work and work remotely on your work-from-home days, so only the other weekdays use PTO. Trips in your plan and sick days are skipped.</p>
      <div className="search-form">
        <label>
          From
          <input type="date" value={from} min={earliest} max={to} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={to} min={from} max={`${year}-12-31`} onChange={(e) => setTo(e.target.value)} />
        </label>
        {mode === "year" && number("Trips home", visits, setVisits, 1, 12)}
        {mode === "year" && number("PTO to spend", pto, setPto, 0, 30)}
        {mode === "year" && number("Weeks between", gapWeeks, setGapWeeks, 0, 26)}
        {number("Longest stay (days)", maxDays, setMaxDays, 3, 30)}
      </div>
      {!valid && <p className="error">Pick dates between {day(earliest)} and Dec 31.</p>}

      {mode === "year" && valid && (
        <>
          {spare !== undefined && pto > spare && <p className="notice">Your trips leave {plural(spare, "PTO day")}, so the plan uses no more than that.</p>}
          {plan.length === 0 ? (
            <p className="muted empty">Nothing fits. Try more dates or fewer weeks between trips.</p>
          ) : (
            <>
              <p className="finder-result">
                <strong>{plural(plan.reduce((s, w) => s + w.days, 0), "day")} home</strong> over {plural(plan.length, "trip")} for {plural(plan.reduce((s, w) => s + w.pto, 0), "PTO day")}
                {plan.length < visits && <span className="muted"> ({visits} trips don't fit)</span>}
              </p>
              {table(plan)}
              <div className="form-actions">
                <button className="btn btn-primary" disabled={adding} onClick={() => add(plan)}>
                  {adding ? "Adding…" : plan.length === 1 ? "Add this trip" : `Add all ${plan.length} trips`}
                </button>
              </div>
            </>
          )}
        </>
      )}

      {mode === "one" && valid && (
        <>
          <div className="pto-ladder" role="group" aria-label="PTO days to spend">
            {byPto.map(({ n, stays }) => (
              <button key={n} className={`pto-step ${n === onePto ? "active" : ""}`} aria-pressed={n === onePto} onClick={() => setOnePto(n)}>
                <span className="muted small">{n} PTO</span>
                <strong>{stays[0] ? plural(stays[0].days, "day") : "–"}</strong>
              </button>
            ))}
          </div>
          {chosen.length ? table(chosen.slice(0, 8)) : <p className="muted empty">No free stretch of 3 days or more in these dates.</p>}
        </>
      )}
    </section>
  );
}
