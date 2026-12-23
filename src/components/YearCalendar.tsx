import type { Trip } from "../../shared/types.ts";
import { eachDay, planOf, tripDays, weekday, type TripDay, type WorkCalendar } from "../../shared/planner.ts";
import { longDate, today } from "../format.ts";
import { STATE_LABEL } from "./PlannerTrips.tsx";

/** The whole year at a glance: which days each planned trip takes, and how. */
export function YearCalendar({ year, trips, cal }: { year: number; trips: Trip[]; cal: WorkCalendar }) {
  const byDate = new Map<string, { trip: Trip; day: TripDay }[]>();
  for (const trip of trips)
    if (planOf(trip).include) for (const day of tripDays(trip, cal)) byDate.set(day.date, [...(byDate.get(day.date) ?? []), { trip, day }]);
  const now = today();

  return (
    <section className="card">
      <div className="calendar-head">
        <h2>{year} at a glance</h2>
        <ul className="calendar-legend small muted">
          <li><i className="day-off" /> Trip, day off</li>
          <li><i className="day-pto" /> Trip, PTO</li>
          <li><i className="day-work" /> Trip, working</li>
          <li><i className="cal-holiday" /> Paid holiday</li>
          <li><i className="cal-wfh" /> Work-from-home day</li>
        </ul>
      </div>
      <div className="year-calendar">
        {Array.from({ length: 12 }, (_, m) => {
          const first = `${year}-${String(m + 1).padStart(2, "0")}-01`;
          const last = new Date(Date.UTC(year, m + 1, 0)).toISOString().slice(0, 10);
          return (
            <div key={m} className="cal-month">
              <h3>{new Date(`${first}T00:00:00Z`).toLocaleDateString(undefined, { month: "long", timeZone: "UTC" })}</h3>
              <div className="cal-days">
                {eachDay(first, last).map((date, i) => {
                  const on = byDate.get(date) ?? [];
                  const type = cal.type(date);
                  const holiday = cal.holidays.get(date);
                  const what = [holiday, ...on.map(({ trip, day }) => `${trip.name} (${STATE_LABEL[day.state]})`), !on.length && type === "wfh" && "Work-from-home day"].filter(Boolean).join(", ");
                  return (
                    <span
                      key={date}
                      style={i === 0 ? { gridColumnStart: weekday(date) + 1 } : undefined}
                      className={["cal-day", on.length ? `day-${on[0].day.state}` : `cal-${type}`, holiday && "cal-holiday", date === now && "cal-today"].filter(Boolean).join(" ")}
                      title={`${longDate(date)}${what ? `: ${what}` : ""}`}
                    >
                      {i + 1}
                    </span>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
