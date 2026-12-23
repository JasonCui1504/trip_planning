import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import type { DayMark, Planner, Trip } from "../../shared/types.ts";
import { addDays, eachDay, isWorkday, ptoLedger, sickLedger, spareBy, weekday, workCalendar } from "../../shared/planner.ts";
import { bestYear, breaksIn, longestBreaks, tripDates, type Break, type BreakOption, type OffMode } from "../../shared/timeoff.ts";
import { dateRange, longDate, shortDate, today } from "../format.ts";
import { plural, type PlannerActions } from "./Planner.tsx";
import { STATE_LABEL } from "./PlannerTrips.tsx";

type Brush = DayMark | "clear";
const BRUSHES: { key: Brush; label: string }[] = [
  { key: "pto", label: "PTO" },
  { key: "half", label: "Half PTO" },
  { key: "sick", label: "Sick day" },
  { key: "half-sick", label: "Half sick day" },
  { key: "clear", label: "Clear" },
];
const MARK_LABEL: Record<DayMark, string> = { pto: "PTO", half: "Half PTO", sick: "Sick day", "half-sick": "Half sick day" };
const isSick = (brush: Brush) => brush === "sick" || brush === "half-sick";

const perPto = (b: Break) => `${(b.days / b.pto).toFixed(1)} days`;

/** The year's days off, to try out and then save. Until saved, nothing outside this section changes. */
export function DaysOffCalendar({ year, trips, planner, actions, onSettings }: { year: number; trips: Trip[]; planner: Planner; actions: PlannerActions; onSettings: () => void }) {
  const [draft, setDraft] = useState<Planner["daysOff"] | null>(null);
  const [brush, setBrush] = useState<Brush>("pto");
  const [mode, setMode] = useState<OffMode>("off");
  const [range, setRange] = useState({ from: "", to: "" });
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  const marks = draft ?? planner.daysOff;
  const { cal, onTrip, ledger, sick, breaks } = useMemo(() => {
    const trying = { ...planner, daysOff: marks };
    const cal = workCalendar(trying, [year]);
    return { cal, onTrip: tripDates(trips, cal), ledger: ptoLedger(trips, trying, cal, year), sick: sickLedger(trying, cal, year), breaks: breaksIn(year, trips, cal, mode) };
  }, [planner, marks, trips, year, mode]);

  /** Trips set their own PTO, so only sick days can go on top of one. */
  const canMark = (date: string, with_: Brush) => isWorkday(cal, date) && (!onTrip.has(date) || isSick(with_) || marks[date] !== undefined);
  const paint = (dates: string[], with_: Brush) => {
    const next = { ...marks };
    for (const date of dates)
      if (with_ === "clear") delete next[date];
      else next[date] = with_;
    const same = Object.keys(next).length === Object.keys(planner.daysOff).length && Object.entries(next).every(([d, m]) => planner.daysOff[d] === m);
    setDraft(same ? null : next);
  };
  const click = (date: string) => {
    setMessage("");
    const clear = marks[date] === brush || (onTrip.has(date) && !isSick(brush));
    paint([date], clear ? "clear" : brush);
  };
  const block = (e: FormEvent) => {
    e.preventDefault();
    const dates = eachDay(range.from, range.to).filter((d) => canMark(d, brush) && (brush !== "clear" || marks[d]) && (isSick(brush) || brush === "clear" || !onTrip.has(d)));
    paint(dates, brush);
    setMessage(brush === "clear" ? `Cleared ${plural(dates.length, "day")}.` : `Marked ${plural(dates.length, "workday")} as ${{ pto: "PTO", half: "half PTO", sick: "sick", "half-sick": "half sick" }[brush]}.`);
  };
  const save = async () => {
    setSaving(true);
    try {
      await actions.saveSettings({ daysOff: marks });
      setDraft(null);
      setMessage("Saved.");
    } catch {
      // The page shows the error; the draft stays.
    } finally {
      setSaving(false);
    }
  };

  const balance = (label: string, b: { used: number; left?: number; shortOn?: string }) => (
    <div>
      <span className="stat-label">{label}</span>
      {b.left === undefined ? (
        <button className="link-btn tile-link" onClick={onSettings}>
          Enter your days
        </button>
      ) : (
        <span className={`stat-value ${b.left < 0 ? "error" : ""}`}>{b.left < 0 ? `${-b.left} over` : b.left}</span>
      )}
      <span className="muted small">
        {b.used} used{b.shortOn && <span className="error">, runs out {shortDate(b.shortOn)}</span>}
      </span>
    </div>
  );
  const longest = breaks.reduce<Break | undefined>((best, b) => (!best || b.days > best.days ? b : best), undefined);
  const now = today();

  return (
    <>
      <section className="card days-off" aria-label="Days off calendar">
        <div className="calendar-head">
          <h2>Days off in {year}</h2>
          <ul className="calendar-legend small muted">
            <li><i className="day-pto" /> PTO</li>
            <li><i className="day-sick" /> Sick</li>
            <li><i className="day-off" /> Trip, day off</li>
            <li><i className="day-work" /> Trip, working</li>
            <li><i className="cal-holiday" /> Paid holiday</li>
            <li><i className="cal-wfh" /> Work-from-home day</li>
          </ul>
        </div>
        <p className="muted small">Pick a kind of day, then click workdays to add or remove it. A trip's own PTO is set under Trips.</p>

        <div className="days-off-tools">
          <div className="chips" role="group" aria-label="Kind of day">
            {BRUSHES.map((b) => (
              <button key={b.key} className={`chip ${b.key === brush ? "active" : ""}`} aria-pressed={b.key === brush} onClick={() => setBrush(b.key)}>
                {b.key !== "clear" && <i className={`brush-dot day-${b.key}`} />} {b.label}
              </button>
            ))}
          </div>
          <form className="inline-add block-range" onSubmit={block}>
            <input type="date" aria-label="First day" value={range.from} onChange={(e) => setRange({ from: e.target.value, to: range.to < e.target.value ? e.target.value : range.to })} required />
            <span className="muted small">to</span>
            <input type="date" aria-label="Last day" value={range.to} min={range.from} max={range.from ? addDays(range.from, 366) : undefined} onChange={(e) => setRange({ ...range, to: e.target.value })} required />
            <button className="btn btn-secondary btn-sm">{brush === "clear" ? "Clear these dates" : "Block out"}</button>
          </form>
        </div>

        <div className="days-off-balance">
          {balance("PTO left", ledger)}
          {balance("Sick days left", sick)}
          <div>
            <span className="stat-label">Longest break</span>
            <span className="stat-value">{longest ? plural(longest.days, "day") : "None"}</span>
            <span className="muted small">{longest ? dateRange(longest.start, longest.end) : "Add some PTO"}</span>
          </div>
        </div>
        {sick.shortOn && <p className="notice">Your sick days don't cover all of this. Ask your employer about medical leave or short-term disability, or mark some of the days as PTO.</p>}
        <div className="days-off-save" role="status">
          {draft ? (
            <>
              <span>{message} Just trying this out; the rest of the Planner hasn't changed.</span>
              <button className="btn btn-ghost btn-sm" disabled={saving} onClick={() => (setDraft(null), setMessage(""))}>
                Undo changes
              </button>
              <button className="btn btn-primary btn-sm" disabled={saving} onClick={save}>
                Save to plan
              </button>
            </>
          ) : (
            message && <span className="muted small">{message}</span>
          )}
        </div>

        <div className="year-calendar">
          {Array.from({ length: 12 }, (_, m) => {
            const first = `${year}-${String(m + 1).padStart(2, "0")}-01`;
            const last = new Date(Date.UTC(year, m + 1, 0)).toISOString().slice(0, 10);
            return (
              <div key={m} className="cal-month">
                <h3>{new Date(`${first}T00:00:00Z`).toLocaleDateString(undefined, { month: "long", timeZone: "UTC" })}</h3>
                <div className="cal-days">
                  {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
                    <span key={`h${i}`} className="cal-weekday" aria-hidden="true">
                      {d}
                    </span>
                  ))}
                  {eachDay(first, last).map((date, i) => {
                    const on = onTrip.get(date) ?? [];
                    const type = cal.type(date);
                    const holiday = cal.holidays.get(date);
                    const mark = isWorkday(cal, date) && !on.length ? marks[date] : undefined;
                    const what = [holiday, mark && MARK_LABEL[mark], ...on.map(({ trip, day }) => `${trip.name} (${STATE_LABEL[day.state]})`), !on.length && !mark && type === "wfh" && "Work-from-home day"].filter(Boolean).join(", ");
                    const label = `${longDate(date)}${what ? `: ${what}` : ""}`;
                    const props = {
                      style: i === 0 ? { gridColumnStart: weekday(date) + 1 } : undefined,
                      className: ["cal-day", on.length ? `day-${on[0].day.state}` : mark ? `day-${mark}` : `cal-${type}`, holiday && "cal-holiday", date === now && "cal-today"].filter(Boolean).join(" "),
                      title: label,
                    };
                    return canMark(date, brush) ? (
                      <button key={date} {...props} aria-label={label} onClick={() => click(date)}>
                        {i + 1}
                      </button>
                    ) : (
                      <span key={date} {...props}>
                        {i + 1}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {breaks.length > 0 && (
          <>
            <h3 className="breaks-title">Your breaks</h3>
            <BreakTable breaks={breaks} />
          </>
        )}
      </section>

      <BestUse
        key={year}
        year={year}
        trips={trips}
        planner={planner}
        ledger={ledger}
        cal={cal}
        mode={mode}
        setMode={setMode}
        onTry={(options) => {
          setMessage("");
          paint(options.flatMap((o) => o.take), "pto");
        }}
      />
    </>
  );
}

function BreakTable<T extends Break>({ breaks, action }: { breaks: T[]; action?: (b: T) => ReactNode }) {
  return (
    <div className="table-scroll">
      <table className="stay-table">
        <thead>
          <tr>
            <th>Dates</th>
            <th className="num">Days off in a row</th>
            <th className="num">PTO</th>
            <th className="num">Per PTO day</th>
            {action && <th />}
          </tr>
        </thead>
        <tbody>
          {breaks.map((b) => (
            <tr key={b.start}>
              <td title={`${longDate(b.start)} – ${longDate(b.end)}`}>{dateRange(b.start, b.end)}</td>
              <td className="num">
                <strong>{b.days}</strong>
              </td>
              <td className="num">{b.pto}</td>
              <td className="num">{perPto(b)}</td>
              {action && <td className="num">{action(b)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const STEPS = 10;

/** Where PTO buys the most days off in a row, around what's already on the calendar. */
function BestUse({ year, trips, planner, ledger, cal, mode, setMode, onTry }: { year: number; trips: Trip[]; planner: Planner; ledger: ReturnType<typeof ptoLedger>; cal: ReturnType<typeof workCalendar>; mode: OffMode; setMode: (m: OffMode) => void; onTry: (options: BreakOption[]) => void }) {
  const [view, setView] = useState<"one" | "year">("one");
  const [step, setStep] = useState(1);
  const [ptoInput, setPto] = useState<number | null>(null);
  const [minDays, setMinDays] = useState(4);
  const [gapWeeks, setGapWeeks] = useState(3);
  const spare = ledger.left === undefined ? undefined : Math.max(0, Math.floor(ledger.left));
  const pto = ptoInput ?? Math.min(spare ?? 10, 30);
  const search = { year, cal, trips, mode, from: addDays(today(), 1) };

  const ladder = useMemo(() => (view === "one" ? Array.from({ length: STEPS }, (_, i) => longestBreaks(i + 1, search)) : []), [view, year, cal, trips, mode]);
  const plan = useMemo(() => {
    const allowance = planner.pto[year];
    return view === "year" ? bestYear({ ...search, pto, minDays, gapDays: gapWeeks * 7, ptoUsableBy: allowance && spareBy(ledger, allowance, year) }) : [];
  }, [view, year, cal, trips, mode, pto, minDays, gapWeeks, planner, ledger]);

  const tryIt = (b: BreakOption) => (
    <button className="btn btn-secondary btn-sm" onClick={() => onTry([b])}>
      Try it
    </button>
  );
  const options = ladder[step - 1] ?? [];

  return (
    <section className="card home-finder" aria-label="Most time off for your PTO">
      <div className="calendar-head">
        <h2>Most time off for your PTO</h2>
        <div className="chips" role="group" aria-label="What to plan">
          <button className={`chip ${view === "one" ? "active" : ""}`} aria-pressed={view === "one"} onClick={() => setView("one")}>
            One break
          </button>
          <button className={`chip ${view === "year" ? "active" : ""}`} aria-pressed={view === "year"} onClick={() => setView("year")}>
            Whole year
          </button>
        </div>
      </div>
      <p className="muted small">Uses weekends and paid holidays around the PTO, and leaves your trips and the days already marked alone. Try it puts the days on the calendar above.</p>
      <div className="search-form">
        <label>
          Count as time off
          <select value={mode} onChange={(e) => setMode(e.target.value as OffMode)}>
            <option value="off">Only days with no work</option>
            <option value="away">Work-from-home days too</option>
          </select>
        </label>
        {view === "year" && (
          <>
            <label>
              PTO to spend
              <input type="number" min={0} max={30} value={pto} onChange={(e) => setPto(Math.min(30, Math.max(0, Math.floor(Number(e.target.value)) || 0)))} />
            </label>
            <label>
              Breaks of at least
              <select value={minDays} onChange={(e) => setMinDays(Number(e.target.value))}>
                {[4, 5, 7, 9, 14].map((n) => (
                  <option key={n} value={n}>
                    {n} days
                  </option>
                ))}
              </select>
            </label>
            <label>
              Weeks between
              <input type="number" min={0} max={26} value={gapWeeks} onChange={(e) => setGapWeeks(Math.min(26, Math.max(0, Math.floor(Number(e.target.value)) || 0)))} />
            </label>
          </>
        )}
      </div>

      {view === "one" && (
        <>
          <div className="pto-ladder" role="group" aria-label="PTO days to spend">
            {ladder.map((found, i) => (
              <button key={i} className={`pto-step ${i + 1 === step ? "active" : ""}`} aria-pressed={i + 1 === step} onClick={() => setStep(i + 1)}>
                <span className="muted small">{i + 1} PTO</span>
                <strong>{found[0] ? plural(found[0].days, "day") : "–"}</strong>
              </button>
            ))}
          </div>
          {spare !== undefined && step > spare && <p className="notice">You have {plural(spare, "PTO day")} left.</p>}
          {options.length ? <BreakTable breaks={options.slice(0, 8)} action={tryIt} /> : <p className="muted empty">Nothing left in {year} for that many days.</p>}
        </>
      )}

      {view === "year" &&
        (plan.length ? (
          <>
            {spare !== undefined && pto > spare && <p className="notice">You have {plural(spare, "PTO day")} left, so this uses no more than that.</p>}
            <p className="finder-result">
              <strong>{plural(plan.reduce((s, b) => s + b.days, 0), "day")} off</strong> in {plural(plan.length, "break")} for {plural(plan.reduce((s, b) => s + b.pto, 0), "PTO day")}
            </p>
            <BreakTable breaks={plan} action={tryIt} />
            <div className="form-actions">
              <button className="btn btn-primary" onClick={() => onTry(plan)}>
                Try all of these
              </button>
            </div>
          </>
        ) : (
          <p className="muted empty">Nothing fits. Try more PTO, shorter breaks, or fewer weeks between them.</p>
        ))}
    </section>
  );
}
