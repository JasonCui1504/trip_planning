import { useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import type { CalendarEntry, DayMark, NoteList, Planner, Trip, TripDay } from "../../shared/types.ts";
import { addDays, calendarMarks, carriedPto, DEFAULT_EARNED, defaultUse, eachDay, earnedPto, entryDays, entryUses, firstQuit, isWorkday, planOf, ptoAvailable, ptoFor, ptoLedger, ptoToPlan, sickLedger, spareBy, weekday, workCalendar } from "../../shared/planner.ts";
import { bestYear, breaksIn, longestBreaks, tripDates, workLeft, type Break, type BreakOption, type OffMode } from "../../shared/timeoff.ts";
import { STATE_LABEL } from "../../shared/yearView.ts";
import { dateRange, longDate, shortDate, today } from "../format.ts";
import { Icon } from "../icons.tsx";
import { CategoriesModal, CategoryDot, categoryLook, colorOf, datesLabel, EntryModal } from "./CalendarNotes.tsx";
import { plural, type PlannerActions } from "./Planner.tsx";

type Brush = DayMark | "clear";
const BRUSHES: { key: Brush; label: string }[] = [
  { key: "pto", label: "PTO" },
  { key: "half", label: "Half PTO" },
  { key: "sick", label: "Sick day" },
  { key: "half-sick", label: "Half sick day" },
  { key: "clear", label: "Clear" },
];
const MARK_LABEL: Record<DayMark, string> = { pto: "PTO", half: "Half PTO", sick: "Sick day", "half-sick": "Half sick day" };
/** What each kind of day is colored, to share a day with categories. Matches the .day-* styles. */
const STATE_COLORS: Record<TripDay["state"], string[]> = {
  off: [],
  pto: ["var(--day-pto)"],
  half: ["var(--day-pto)", "var(--day-work)"],
  work: ["var(--day-work)"],
  travel: [],
  sick: ["var(--day-sick)"],
  "half-sick": ["var(--surface-2)", "var(--day-sick)"],
};
/** Equal diagonal stripes, one per color. */
const split = (colors: string[]) => `linear-gradient(135deg, ${colors.map((c, i) => `${c} ${(i / colors.length) * 100}% ${((i + 1) / colors.length) * 100}%`).join(", ")})`;
const isSick = (brush: Brush) => brush === "sick" || brush === "half-sick";

const perPto = (b: Break) => `${(b.days / b.pto).toFixed(1)} days`;

/** The year's days off, to try out and then save. Until saved, nothing outside this section changes. */
export function DaysOffCalendar({ year, trips, planner, actions, onSettings, onNotes }: { year: number; trips: Trip[]; planner: Planner; actions: PlannerActions; onSettings: () => void; onNotes: (list: NoteList | "new") => void }) {
  const [draft, setDraft] = useState<Planner["daysOff"] | null>(null);
  const [brush, setBrush] = useState<Brush>("pto");
  // A category picked to add entries with, instead of a kind of day off.
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [entry, setEntry] = useState<CalendarEntry | null>(null);
  const [categories, setCategories] = useState(false);
  const calendar = useRef<HTMLElement>(null);
  // Phones are for viewing: one month at a time, or the whole year to pick a month from.
  const [month, setMonth] = useState(() => (today().startsWith(`${year}-`) ? Number(today().slice(5, 7)) - 1 : 0));
  const [wholeYear, setWholeYear] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const turn = (by: number) => setMonth((m) => Math.min(11, Math.max(0, m + by)));
  const [mode, setMode] = useState<OffMode>("off");
  const [range, setRange] = useState({ from: "", to: "" });
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  const marks = draft ?? planner.daysOff;
  const { cal, onTrip, ledger, sick, breaks, work } = useMemo(() => {
    const trying = { ...planner, daysOff: marks };
    const cal = workCalendar(trying, [year]);
    return { cal, onTrip: tripDates(trips, cal), ledger: ptoLedger(trips, trying, cal, year), sick: sickLedger(trying, cal, year), breaks: breaksIn(year, trips, cal, mode), work: workLeft(trying, trips, today(), year) };
  }, [planner, marks, trips, year, mode]);

  const category = planner.categories.find((c) => c.id === categoryId);
  const extras = useMemo(() => calendarMarks(planner), [planner]);
  // What the year has on it, so a phone's legend can leave out the rest.
  const used = new Set<string>([
    ...Object.entries(cal.marks).filter(([d]) => d.startsWith(`${year}-`)).map(([, m]) => m),
    ...[...onTrip.values()].flatMap((on) => on.map((x) => x.day.state)),
    ...[...extras].filter(([d]) => d.startsWith(`${year}-`)).flatMap(([, marks]) => marks.map((x) => x.categoryId)),
    ...(planner.wfhDays.length ? ["wfh"] : []),
  ]);
  const addEntry = (start: string, end: string) => category && setEntry({ id: crypto.randomUUID(), categoryId: category.id, name: "", start, end, uses: defaultUse(category.id) });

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
    if (category) {
      const existing = planner.entries.find((e) => e.categoryId === category.id && e.start <= date && e.end >= date);
      if (existing) return setEntry(existing);
      if (category.id !== "wfh") return addEntry(date, date);
      // These come one day at a time, so there's nothing to fill in.
      if (cal.type(date) !== "office") return setMessage(`${longDate(date)} isn't an in-person day.`);
      actions.saveSettings({ entries: [...planner.entries, { id: crypto.randomUUID(), categoryId: "wfh", name: category.name, start: date, end: date, uses: "wfh" }] }).catch(() => {});
      return;
    }
    // A day off that comes from an entry is changed on the entry.
    const from = !marks[date] && (brush === "clear" || brush === cal.marks[date]) && planner.entries.find((e) => entryUses(e) === cal.marks[date] && entryDays(e).includes(date));
    if (from) return setEntry(from);
    const clear = marks[date] === brush || (onTrip.has(date) && !isSick(brush));
    paint([date], clear ? "clear" : brush);
  };
  const block = (e: FormEvent) => {
    e.preventDefault();
    if (category) return addEntry(range.from, range.to);
    const dates = eachDay(range.from, range.to).filter((d) => canMark(d, brush) && (marks[d] || cal.marks[d] !== brush) && (brush !== "clear" || marks[d]) && (isSick(brush) || brush === "clear" || !onTrip.has(d)));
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
    <div title={`${b.used} used`}>
      <span className="stat-label">{label}</span>
      {b.left === undefined ? (
        <button className="link-btn tile-link" onClick={onSettings}>
          Enter your days
        </button>
      ) : (
        <span className={`stat-value ${b.left < 0 ? "error" : ""}`}>{b.left < 0 ? `${-b.left} over` : b.left}</span>
      )}
      {b.shortOn && <span className="error small">Runs out {shortDate(b.shortOn)}</span>}
    </div>
  );
  /** A note's dates, what they'd take, and a button to try them as sick days. */
  const noteDates = (start: string, end: string) => {
    const dates = eachDay(start, end);
    const inYear = dates.every((d) => d.startsWith(`${year}-`));
    const work = dates.filter((d) => isWorkday(cal, d));
    const clashes = [...new Set(dates.flatMap((d) => (onTrip.get(d) ?? []).map((t) => t.trip.name)))];
    const marked = work.length > 0 && work.every((d) => marks[d] === "sick");
    return (
      <div className="note-dates small muted">
        <span>
          {datesLabel(start, end)}
          {inYear && `, ${plural(work.length, "workday")}`}
          {clashes.length > 0 && <span className="error">, overlaps {clashes.join(", ")}</span>}
        </span>
        {inYear && work.length > 0 && (
          <button
            className="link-btn"
            onClick={() => {
              paint(work, marked ? "clear" : "sick");
              setMessage(marked ? `Cleared ${plural(work.length, "sick day")}.` : `Marked ${plural(work.length, "workday")} as sick.`);
              calendar.current?.scrollIntoView({ behavior: "smooth" });
            }}
          >
            {marked ? "Clear these sick days" : "Try as sick days"}
          </button>
        )}
      </div>
    );
  };
  const longest = breaks.reduce<Break | undefined>((best, b) => (!best || b.days > best.days ? b : best), undefined);
  const now = today();

  return (
    <>
      <section ref={calendar} className="card days-off" aria-label="Days off calendar">
        <h2>Days off in {year}</h2>
        <div className="calendar-key">
          <div className="calendar-legend small muted">
            {BRUSHES.map((b) => (
              <button key={b.key} className={used.has(b.key) ? undefined : "legend-unused"} aria-pressed={!category && b.key === brush} title={b.key === "clear" ? "Click days to clear them" : `Click workdays to mark them: ${b.label}`} onClick={() => (setBrush(b.key), setCategoryId(null))}>
                {b.key !== "clear" && <i className={`day-${b.key}`} />} {b.label}
              </button>
            ))}
            {planner.categories.map((c) => (
              <button key={c.id} className={used.has(c.id) ? undefined : "legend-unused"} aria-pressed={c.id === categoryId} title={`Click a day to add or edit: ${c.name}`} onClick={() => setCategoryId(c.id)}>
                <i {...categoryLook(c.id, colorOf(planner, c.id))} /> {c.name}
              </button>
            ))}
            {planner.pulledTrips.length > 0 && <span><i className="cal-line" /> Travel budget trip</span>}
            <span><i className="cal-holiday" /> Paid holiday</span>
            <span><i className="cal-weekend" /> Weekend</span>
          </div>
          <button className="link-btn small" onClick={() => setCategories(true)}>
            Edit categories
          </button>
        </div>

        <h3 className="phone-heading">Your days</h3>
        <div className="days-off-tools">
          <form className="inline-add block-range" onSubmit={block}>
            <input type="date" aria-label="First day" value={range.from} onChange={(e) => setRange({ from: e.target.value, to: range.to < e.target.value ? e.target.value : range.to })} required />
            <span className="muted small">to</span>
            <input type="date" aria-label="Last day" value={range.to} min={range.from} max={range.from ? addDays(range.from, 366) : undefined} onChange={(e) => setRange({ ...range, to: e.target.value })} required />
            <button className="btn btn-secondary btn-sm">{category ? "Add these dates" : brush === "clear" ? "Clear these dates" : "Block out"}</button>
          </form>
          <div className="work-left" title={`From today ${work.quitting ? "until you quit on" : "through"} ${longDate(work.until)}, without PTO, sick days and holidays`}>
            <div>
              <span className="stat-label">In-person days left</span>
              <span className="stat-value">{work.inPerson}</span>
            </div>
            <div>
              <span className="stat-label">Work days left</span>
              <span className="stat-value">{work.total}</span>
            </div>
          </div>
        </div>

        <PtoSource year={year} planner={planner} actions={actions} onSettings={onSettings} />
        <div className="days-off-balance">
          {balance("PTO left", ledger)}
          {ledger.carried.days > 0 && (
            <div>
              <span className="stat-label">{ledger.carried.expires < now ? "Carried over, expired" : `Carried over, use by ${shortDate(ledger.carried.expires)}`}</span>
              <span className="stat-value">{ledger.carried.left}</span>
            </div>
          )}
          {balance("Sick days left", sick)}
          <div title={longest && dateRange(longest.start, longest.end)}>
            <span className="stat-label">Longest break</span>
            <span className="stat-value">{longest ? plural(longest.days, "day") : "None"}</span>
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

        <div className="month-nav">
          <button className="icon-btn" aria-label="Previous month" disabled={month === 0 || wholeYear} onClick={() => turn(-1)}>
            <Icon name="left" />
          </button>
          <strong aria-live="polite">{wholeYear ? year : `${monthName(year, month)} ${year}`}</strong>
          <button className="icon-btn" aria-label="Next month" disabled={month === 11 || wholeYear} onClick={() => turn(1)}>
            <Icon name="right" />
          </button>
          <button className="chip" aria-pressed={wholeYear} onClick={() => setWholeYear(!wholeYear)}>
            {wholeYear ? "Month" : "Year"}
          </button>
        </div>
        <div
          className={`year-calendar ${wholeYear ? "phone-year" : "phone-month"}`}
          onTouchStart={(e) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY })}
          onTouchEnd={(e) => {
            const from = touch.current;
            touch.current = null;
            if (!from || wholeYear) return;
            const [x, y] = [e.changedTouches[0].clientX - from.x, e.changedTouches[0].clientY - from.y];
            if (Math.abs(x) > 60 && Math.abs(x) > 2 * Math.abs(y)) turn(x < 0 ? 1 : -1);
          }}
        >
          {Array.from({ length: 12 }, (_, m) => {
            const first = `${year}-${String(m + 1).padStart(2, "0")}-01`;
            const last = new Date(Date.UTC(year, m + 1, 0)).toISOString().slice(0, 10);
            return (
              <div key={m} className={`cal-month ${m === month ? "current" : ""}`} onClick={wholeYear ? () => (setMonth(m), setWholeYear(false)) : undefined}>
                <h3>{monthName(year, m)}</h3>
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
                    const mark = isWorkday(cal, date) && !on.length ? cal.marks[date] : undefined;
                    const extra = extras.get(date) ?? [];
                    const pulled = planner.pulledTrips.filter((t) => t.start <= date && date <= t.end);
                    const what = [holiday, mark && MARK_LABEL[mark], ...on.map(({ trip, day }) => `${trip.name} (${STATE_LABEL[day.state]})`), !on.length && !mark && type === "wfh" && "Work-from-home day", ...extra.map((x) => x.label !== holiday && x.label), ...pulled.map((t) => `${t.name} (travel budget)`)].filter(Boolean).join(", ");
                    const label = `${longDate(date)}${what ? `: ${what}` : ""}`;
                    const state = on.length ? on[0].day.state : mark;
                    // Every day worked from home looks the same: usual, planned, or on a trip.
                    const home = state ? state === "work" : type === "office" && extra.some((x) => x.categoryId === "wfh");
                    const colors = [...new Set(extra.filter((x) => x.categoryId !== "wfh" && x.categoryId !== "flights").map((x) => colorOf(planner, x.categoryId)))];
                    const flight = extra.some((x) => x.categoryId === "flights");
                    const props = {
                      style: { ...(flight && { "--flight": colorOf(planner, "flights") }), ...(i === 0 && { gridColumnStart: weekday(date) + 1 }), ...(colors.length > 0 && { background: split([...(state && !home ? STATE_COLORS[state] : []), ...colors]) }) },
                      className: ["cal-day", home ? "cal-wfh" : state && state !== "off" ? `day-${state}` : `cal-${type}`, colors.length > 0 && "cal-filled", holiday && "cal-holiday", flight && "cal-flight", date === now && "cal-today", pulled.length > 0 && "cal-pulled", (pulled.some((t) => date === t.start) || (pulled.length > 0 && (date === first || weekday(date) === 0))) && "cal-pulled-start", pulled.some((t) => date < t.end) && date < last && weekday(date) < 6 && "cal-pulled-on"].filter(Boolean).join(" "),
                      title: label,
                    };
                    return category || canMark(date, brush) ? (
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

        <MonthList month={`${year}-${String(month + 1).padStart(2, "0")}`} hidden={wholeYear} planner={planner} trips={trips} cal={cal} />

        {breaks.length > 0 && (
          <>
            <div className="your-breaks">
              <h3 className="breaks-title">Your breaks</h3>
              <BreakTable breaks={breaks} />
              <ul className="month-list break-list">
                {breaks.map((b) => (
                  <li key={b.start}>
                    <span>{b.start === b.end ? shortDate(b.start) : `${shortDate(b.start)} – ${shortDate(b.end)}`}</span>
                    <span className="muted small">
                      {plural(b.days, "day")} off, {b.pto} PTO
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
        {entry && <EntryModal entry={entry} planner={planner} actions={actions} onClose={() => setEntry(null)} />}
        {categories && <CategoriesModal planner={planner} actions={actions} onClose={() => setCategories(false)} />}
      </section>

      <section className="card note-lists" aria-label="Notes">
        <div className="calendar-head">
          <h2>Notes</h2>
          <button className="btn btn-secondary btn-sm" onClick={() => onNotes("new")}>
            <Icon name="plus" size={13} /> Add notes
          </button>
        </div>
        <p className="muted small">For plans that aren't trips, such as dates that could work for a surgery. Only you can see these.</p>
        {planner.noteLists.map((list) => (
          <article key={list.id} className="note-list">
            <div className="note-list-head">
              <CategoryDot id={list.categoryId} color={colorOf(planner, list.categoryId)} />
              <h3>{list.name}</h3>
              <button className="btn btn-ghost btn-sm" aria-label={`Edit ${list.name}`} onClick={() => onNotes(list)}>
                Edit
              </button>
            </div>
            <ul>
              {list.notes.map((n) => (
                <li key={n.id}>
                  {n.text && <p className="note-text">{n.text}</p>}
                  {n.start && noteDates(n.start, n.end ?? n.start)}
                </li>
              ))}
            </ul>
          </article>
        ))}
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

const monthName = (year: number, month: number) => new Date(Date.UTC(year, month, 1)).toLocaleDateString(undefined, { month: "long", timeZone: "UTC" });

/** What's in a month, by name: a phone can't hover over a day to see. */
function MonthList({ month, hidden, planner, trips, cal }: { month: string; hidden: boolean; planner: Planner; trips: Trip[]; cal: ReturnType<typeof workCalendar> }) {
  const inMonth = (start: string, end: string) => start.slice(0, 7) <= month && end.slice(0, 7) >= month;
  const named = new Set(planner.entries.map((e) => e.name));
  // Days marked by hand; an entry's own days are listed with it.
  const marked = Object.keys(MARK_LABEL).flatMap((m) => {
    const mark = m as DayMark;
    const days = Object.keys(cal.marks).filter((d) => d.startsWith(month) && cal.marks[d] === mark && isWorkday(cal, d) && !planner.entries.some((e) => entryUses(e) === mark && entryDays(e).includes(d))).sort();
    return days.length ? [{ key: mark, start: days[0], dates: days.map(shortDate).join(", "), name: MARK_LABEL[mark], look: { style: { background: split(STATE_COLORS[mark]) } } }] : [];
  });
  const rows = [
    ...planner.entries.filter((e) => inMonth(e.start, e.end)).map((e) => ({ key: e.id, start: e.start, dates: datesLabel(e.start, e.end), name: e.name, look: categoryLook(e.categoryId, colorOf(planner, e.categoryId)) })),
    ...planner.noteLists.flatMap((l) => l.notes.filter((n) => n.start && inMonth(n.start, n.end ?? n.start)).map((n) => ({ key: n.id, start: n.start!, dates: datesLabel(n.start!, n.end ?? n.start!), name: n.text ? `${l.name}: ${n.text}` : l.name, look: categoryLook(l.categoryId, colorOf(planner, l.categoryId)) }))),
    ...trips.filter((t) => planOf(t).include && inMonth(t.startDate, t.endDate)).map((t) => ({ key: t.id, start: t.startDate, dates: datesLabel(t.startDate, t.endDate), name: t.name, look: { style: { background: "var(--muted)" } } })),
    ...planner.pulledTrips.filter((t) => inMonth(t.start, t.end)).map((t) => ({ key: `pulled-${t.id}`, start: t.start, dates: datesLabel(t.start, t.end), name: t.name, look: { className: "cal-line" } })),
    ...[...cal.holidays].filter(([d, name]) => d.startsWith(month) && !named.has(name)).map(([d, name]) => ({ key: d, start: d, dates: longDate(d), name, look: { className: "cal-holiday" } })),
    ...marked,
  ].sort((a, b) => a.start.localeCompare(b.start));
  if (hidden || !rows.length) return null;
  return (
    <ul className="month-list" aria-label="In this month">
      {rows.map((r) => (
        <li key={r.key}>
          <i {...r.look} />
          <span>{r.name}</span>
          <span className="muted small">{r.dates.replace(`, ${month.slice(0, 4)}`, "")}</span>
        </li>
      ))}
    </ul>
  );
}

/** Which PTO the year is planned with: the entered days, or what's earned by the first quitting date. */
function PtoSource({ year, planner, actions, onSettings }: { year: number; planner: Planner; actions: PlannerActions; onSettings: () => void }) {
  const earned = planner.earnedPto[year] ?? DEFAULT_EARNED;
  const quit = firstQuit(planner, year);
  const entered = planner.pto[year];
  const total = (p: Parameters<typeof ptoAvailable>[0]) => ptoAvailable(p, `${year}-12-31`);
  const save = (patch: Partial<typeof earned>) => actions.saveSettings({ earnedPto: { ...planner.earnedPto, [year]: { ...earned, ...patch } } }).catch(() => {});
  const carried = carriedPto(planner, year);
  const saveCarried = (patch: Partial<typeof carried>) => actions.saveSettings({ carriedPto: { ...planner.carriedPto, [year]: { ...carried, ...patch } } }).catch(() => {});
  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => e.key === "Enter" && e.currentTarget.blur();
  const field = (label: string, key: "days" | "perMonth") => (
    <label>
      {label}
      <input
        key={earned[key]}
        type="number"
        min={0}
        max={key === "days" ? 366 : 31}
        step={0.01}
        defaultValue={earned[key]}
        onBlur={(e) => {
          if (!e.target.checkValidity()) return void (e.target.value = String(earned[key]));
          if (Number(e.target.value) !== earned[key]) save({ [key]: Number(e.target.value) });
        }}
        onKeyDown={onEnter}
      />
    </label>
  );
  return (
    <div className="pto-source">
      <div className="chips" role="group" aria-label="PTO to plan with">
        <button className={`chip ${earned.use ? "" : "active"}`} aria-pressed={!earned.use} onClick={() => save({ use: false })}>
          PTO I entered{entered && `: ${total(entered)}`}
        </button>
        <button className={`chip ${earned.use ? "active" : ""}`} aria-pressed={earned.use} title={`${quit ? "Stops at your first quitting date" : "The whole year"}. Each month's days count once the month ends.`} onClick={() => save({ use: true })}>
          Earned {quit ? `by ${shortDate(quit)}` : "this year"}: {total(earnedPto(planner, year))}
        </button>
      </div>
      {!earned.use && !entered && (
        <button className="link-btn small" onClick={onSettings}>
          Enter your PTO
        </button>
      )}
      <div className="pto-source-fields">
        {earned.use && field("Earned each month", "perMonth")}
        {/* Carried-over days have their own field; this is only for a balance entered before that. */}
        {earned.use && earned.days > 0 && field("Already saved on Jan 1", "days")}
        <label title="On top of the PTO above, and used first">
          Carried over
          <input
            key={carried.days}
            type="number"
            min={0}
            max={366}
            step={0.01}
            defaultValue={carried.days}
            onBlur={(e) => {
              if (!e.target.checkValidity()) return void (e.target.value = String(carried.days));
              if (Number(e.target.value) !== carried.days) saveCarried({ days: Number(e.target.value) });
            }}
            onKeyDown={onEnter}
          />
        </label>
        <label>
          Expires
          <input
            key={carried.expires}
            type="date"
            min={`${year}-01-01`}
            max={`${year}-12-31`}
            defaultValue={carried.expires}
            onBlur={(e) => {
              if (!e.target.value || !e.target.checkValidity()) return void (e.target.value = carried.expires);
              if (e.target.value !== carried.expires) saveCarried({ expires: e.target.value });
            }}
            onKeyDown={onEnter}
          />
        </label>
      </div>
    </div>
  );
}

function BreakTable<T extends Break>({ breaks, action }: { breaks: T[]; action?: (b: T) => ReactNode }) {
  return (
    <div className="table-scroll">
      <table className="stay-table break-table">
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
  const spare = ptoToPlan(ledger, addDays(today(), 1));
  const pto = ptoInput ?? Math.min(spare ?? 10, 30);
  const search = { year, cal, trips, mode, from: addDays(today(), 1) };

  const ladder = useMemo(() => (view === "one" ? Array.from({ length: STEPS }, (_, i) => longestBreaks(i + 1, search)) : []), [view, year, cal, trips, mode]);
  const plan = useMemo(() => {
    const allowance = ptoFor(planner, year);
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
