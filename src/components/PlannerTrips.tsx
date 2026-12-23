import type { DayChoice, Planner, Trip, TripCompanion } from "../../shared/types.ts";
import { addDays, daysThere, freeExtension, planOf, tripDays, type PtoLedger, type TripDay, type WorkCalendar } from "../../shared/planner.ts";
import { dateRange, longDate, money, shortDate } from "../format.ts";
import { href } from "../router.ts";
import { deadlines, plural, type PlannerActions } from "./Planner.tsx";

export const STATE_LABEL: Record<TripDay["state"], string> = { off: "Day off", pto: "PTO", half: "Half PTO", work: "Working remotely", travel: "Working, then travelling", sick: "Sick day", "half-sick": "Half sick day" };
const NEXT: Record<DayChoice, DayChoice> = { pto: "half", half: "work", work: "pto" };

/** Days other included trips take up. */
export const blockedBy = (trips: Trip[], except?: Trip) =>
  new Set(trips.filter((t) => t.id !== except?.id && planOf(t).include).flatMap((t) => (planOf(t).leaveAfterWork ? [t.startDate] : []).concat(daysThere(t))));

function booking(trip: Trip): { label: string; tone: string } {
  const booked = trip.items.filter((i) => i.status === "booked");
  if (!booked.length) return { label: trip.items.length ? "Not booked" : "Just an idea", tone: "status-idea" };
  const missing = [
    !booked.some((i) => i.category === "flights") && trip.items.some((i) => i.category === "flights") && "flights",
    !booked.some((i) => i.category === "hotels") && trip.items.some((i) => i.category === "hotels") && "stay",
  ].filter(Boolean);
  return missing.length ? { label: `${missing.join(" & ")} not booked`, tone: "status-shortlisted" } : { label: `${booked.length} booked`, tone: "status-booked" };
}

const narrowDay = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "narrow", timeZone: "UTC" });

/** Someone else's days on a shared trip. Only they can change them. */
function Companion({ companion: c }: { companion: TripCompanion }) {
  return (
    <div className="companion">
      <span className="small muted">
        {c.name}: {c.going ? `${plural(c.pto, "PTO day")}${c.left === undefined ? "" : c.left < 0 && c.pto > 0 ? `, ${-c.left} short` : `, ${Math.max(0, c.left)} left after`}` : "not in their plan"}
      </span>
      {c.going && (
        <div className="day-strip day-strip-small">
          {c.days.map((d) => (
            <span key={d.date} className={`day-chip day-${d.state}`} title={`${c.name}, ${longDate(d.date)}: ${STATE_LABEL[d.state]}`}>
              {narrowDay(d.date)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function PlannerTrips({ trips, planner, ledger, cal, actions, onEdit, onExport }: { trips: Trip[]; planner: Planner; ledger: PtoLedger; cal: WorkCalendar; actions: PlannerActions; onEdit: (trip: Trip) => void; onExport: (trip: Trip) => void }) {
  return (
    <section className="card planner-trips">
      <h2>Trips</h2>
      <p className="muted small">Untick a trip to see the year without it. Click a workday to switch it between PTO, half a day, and working remotely.</p>
      {!trips.length && <p className="muted empty">No trips this year yet. Add one, or pick dates to go home below.</p>}
      <div className="planner-list">
        {trips.map((trip) => {
          const plan = planOf(trip);
          const row = ledger.rows.find((r) => r.trip.id === trip.id);
          const days = tripDays(trip, cal);
          const cost = days.reduce((s, d) => s + d.pto, 0);
          const status = booking(trip);
          const deadline = deadlines(trip)[0];
          const free = freeExtension(trip, cal, blockedBy(trips, trip));
          const couldWork = plan.kind === "away" ? days.filter((d) => d.type === "wfh" && d.state === "pto") : [];
          const points = plan.points.flatMap((u) => {
            const program = planner.programs.find((p) => p.id === u.programId);
            return program && u.points ? [`${u.points.toLocaleString()} ${program.name}${u.spent ? " (spent)" : ""}`] : [];
          });
          const credits = planner.credits.filter((c) => c.tripId === trip.id && !c.used);
          return (
            <article key={trip.id} className={`planner-trip ${plan.include ? "" : "excluded"}`}>
              <input type="checkbox" checked={plan.include} aria-label={`Include ${trip.name} in the plan`} onChange={(e) => actions.savePlan(trip, { include: e.target.checked })} />
              <div className="planner-trip-main">
                <div className="planner-trip-title">
                  <h3>
                    <a href={href({ page: "trip", id: trip.id, tab: "search" })}>{trip.name}</a>
                  </h3>
                  <span className={`status-chip ${status.tone}`}>{status.label}</span>
                  {plan.kind === "home" && <span className="tag">Home, {plural(daysThere(trip).length, "day")}</span>}
                </div>
                <p className="muted small">{dateRange(trip.startDate, trip.endDate)}</p>
                <div className="day-strip">
                  {days.map((d) => {
                    const label = `${longDate(d.date)}: ${cal.holidays.get(d.date) ?? STATE_LABEL[d.state]}`;
                    const text = narrowDay(d.date);
                    const fixed = d.state !== "pto" && d.state !== "half" && d.state !== "work";
                    return fixed ? (
                      <span key={d.date} className={`day-chip day-${d.state}`} title={d.state.includes("sick") ? `${label}. Change it on the calendar.` : label} role="img" aria-label={label}>
                        {text}
                      </span>
                    ) : (
                      <button
                        key={d.date}
                        className={`day-chip day-${d.state}`}
                        title={`${label}. Click to change.`}
                        aria-label={`${label}. Change.`}
                        onClick={() => actions.savePlan(trip, { days: { ...plan.days, [d.date]: NEXT[d.state as DayChoice] } })}
                      >
                        {text}
                      </button>
                    );
                  })}
                </div>
                {trip.companions?.map((c) => (
                  <Companion key={c.id} companion={c} />
                ))}
                {(deadline || points.length > 0 || credits.length > 0) && (
                  <p className="planner-trip-facts small muted">
                    {deadline && (
                      <span>
                        Cancel {deadline.title} by <strong>{shortDate(deadline.cancelBy!)}</strong>
                      </span>
                    )}
                    {points.length > 0 && <span>{points.join(", ")}</span>}
                    {credits.map((c) => (
                      <span key={c.id}>
                        {c.name} ({money(c.amount)})
                      </span>
                    ))}
                  </p>
                )}
                {plan.include && free.before + free.after > 0 && (
                  <p className="small planner-tip">
                    You could be home {plural(free.before + free.after, "more day")} for no PTO.{" "}
                    <button className="link-btn" onClick={() => actions.savePlan(trip, {}, { startDate: addDays(trip.startDate, -free.before), endDate: addDays(trip.endDate, free.after) })}>
                      Change to {dateRange(addDays(trip.startDate, -free.before), addDays(trip.endDate, free.after))}
                    </button>
                  </p>
                )}
                {plan.include && couldWork.length > 0 && (
                  <p className="small planner-tip">
                    Working remotely on {couldWork.map((d) => shortDate(d.date)).join(", ")} would save {plural(couldWork.length, "PTO day")}.
                  </p>
                )}
              </div>
              <div className="planner-trip-cost">
                <span className="stat-value">{cost}</span>
                <span className="muted small">PTO {cost === 1 ? "day" : "days"}</span>
                {row?.left !== undefined && <span className={`small ${row.left < 0 && row.cost > 0 ? "error" : "muted"}`}>{row.left < 0 ? `${-row.left} short` : `${row.left} left after`}</span>}
              </div>
              <div className="planner-trip-buttons">
                <button className="btn btn-ghost btn-sm" onClick={() => onEdit(trip)}>
                  Edit
                </button>
                <button className="btn btn-ghost btn-sm" title="Create this trip on the travel budget" onClick={() => onExport(trip)}>
                  Export
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
