import { useEffect, useState, type FormEvent } from "react";
import type { FlightSearch, HotelSearch, Offer, Planner } from "../../shared/types.ts";
import {
  AIRLINES,
  airlineValues,
  airlineName,
  awardFees,
  bonusFor,
  breakEven,
  CARDS,
  estimatePoints,
  hotelProgram,
  isUsAirport,
  PROGRAMS,
  programById,
  programsForAirline,
  QUICK_AIRLINES,
  quickCheck,
  rankPicks,
  rateAward,
  rateFor,
  RATES_CHECKED,
  redemptions,
  TRANSFER_STEP,
  US_AWARD_TAX,
  type CardId,
  type CashOption,
  type LoyaltyProgram,
  type Rating,
  type Redemption,
  type TransferBonus,
  type Wallet,
} from "../../shared/points.ts";
import { api } from "../api.ts";
import { addDays, daysBetween, longDate, money, shortDate, today } from "../format.ts";
import { Icon } from "../icons.tsx";
import { PlaceInput } from "./PlaceInput.tsx";

type Mode = "flights" | "hotels";

interface Saved {
  mode: Mode;
  target: Record<CardId, number>;
  bonuses: TransferBonus[];
  flight: FlightSearch;
  hotel: HotelSearch;
  /** Tax on an award flight for this route, when it's known. */
  flightFees?: number;
  options: Record<Mode, CashOption[]>;
}

const STORAGE_KEY = "tw:points";

function initial(): Saved {
  const start = addDays(today(), 30);
  const blank: Saved = {
    mode: "flights",
    target: { chase: 1.5, amex: 1.5 },
    bonuses: [],
    flight: { origin: "", destination: "", departDate: start, returnDate: addDays(start, 4), adults: 1, cabin: "economy" },
    hotel: { location: "", checkIn: start, checkOut: addDays(start, 3), guests: 2, rooms: 1 },
    options: { flights: [], hotels: [] },
  };
  try {
    return { ...blank, ...(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<Saved>) };
  } catch {
    return blank;
  }
}

const cents = (n: number) => `${n.toFixed(2)}¢`;
const dollars = (n: number) => (Number.isInteger(n) ? money(n) : `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const pointsOf = (card: CardId) => CARDS.find((c) => c.id === card)!.points;
const newId = () => Math.random().toString(36).slice(2);

/** The cheapest fare on each airline. Tickets that mix airlines can't be booked as one award, so they're left out. */
function flightOptions(offers: Offer[]): CashOption[] {
  const cheapest = new Map<string, Offer>();
  for (const o of offers) {
    const carrier = o.legs?.[0]?.carrier;
    if (!carrier || carrier.includes(" + ")) continue;
    const name = airlineName(carrier);
    if (o.totalPrice.amount < (cheapest.get(name)?.totalPrice.amount ?? Infinity)) cheapest.set(name, o);
  }
  return [...cheapest].map(([name, o]) => {
    const leg = o.legs![0];
    return {
      id: newId(),
      name,
      detail: `${leg.from} to ${leg.to}, ${leg.stops ? `${leg.stops} stop${leg.stops > 1 ? "s" : ""}` : "nonstop"}, leaves ${leg.depart.slice(11, 16)}`,
      cash: o.totalPrice.amount,
      link: o.bookingUrl,
      programs: programsForAirline(name),
      awards: {},
    };
  });
}

function hotelOptions(offers: Offer[]): CashOption[] {
  return offers.flatMap((o) => {
    const program = hotelProgram(o.title);
    return program ? [{ id: newId(), name: o.title, detail: o.location ?? "", cash: o.totalPrice.amount, link: o.bookingUrl, programs: [program, "chase-travel"], awards: {} }] : [];
  });
}

/** What a US award costs in tax, or undefined for a route that leaves the US (or an airport we don't know). */
async function knownFees(flight: FlightSearch): Promise<number | undefined> {
  const inUs = async (text: string) => {
    if (isUsAirport(text)) return true;
    const place = (await api.places(text).catch(() => [])).find((p) => [p.city, p.code].some((x) => x.toLowerCase() === text.trim().toLowerCase()));
    return place?.country === "United States";
  };
  const airports = [flight.origin, flight.destination].flatMap((t) => t.split(",")).filter((t) => t.trim());
  const all = await Promise.all(airports.map(inUs));
  return airports.length > 1 && all.every(Boolean) ? US_AWARD_TAX * (flight.returnDate ? 2 : 1) * flight.adults : undefined;
}

export function PointsOptimizer() {
  const [saved, setSaved] = useState(initial);
  const [planner, setPlanner] = useState<Planner | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const { mode } = saved;
  const options = saved.options[mode];
  const date = today();

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch {
      // Private browsing: the page still works, it just isn't remembered.
    }
  }, [saved]);
  useEffect(() => {
    api.planner().then(setPlanner).catch((e: Error) => setError(e.message));
  }, []);

  const update = (patch: Partial<Saved>) => setSaved((s) => ({ ...s, ...patch }));
  const setOptions = (m: Mode, change: (list: CashOption[]) => CashOption[]) => setSaved((s) => ({ ...s, options: { ...s.options, [m]: change(s.options[m]) } }));
  const patchOption = (id: string, patch: Partial<CashOption>) => setOptions(mode, (list) => list.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  const switchMode = (m: Mode) => {
    update({ mode: m });
    setMessage("");
    setError("");
  };

  const programFor = (card: CardId) => planner?.programs.find((p) => CARDS.find((c) => c.id === card)!.match.test(p.name));
  const wallet: Wallet = { target: saved.target, balance: { chase: programFor("chase")?.balance, amex: programFor("amex")?.balance } };

  const saveBalance = async (card: CardId, balance: number) => {
    if (!planner) return;
    const existing = programFor(card);
    const name = card === "chase" ? "Chase Ultimate Rewards" : "Amex Membership Rewards";
    const programs = existing ? planner.programs.map((p) => (p === existing ? { ...p, balance } : p)) : [...planner.programs, { name, balance }];
    try {
      setPlanner(await api.updatePlanner({ programs: programs as Planner["programs"] }));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const search = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (mode === "flights") {
        const flight = { ...saved.flight, returnDate: saved.flight.returnDate || undefined };
        const [res, flightFees] = await Promise.all([api.search("flights", flight), knownFees(flight)]);
        const found = flightOptions(res.offers).sort((a, b) => a.cash - b.cash);
        setSaved((s) => ({ ...s, flightFees, options: { ...s.options, flights: found } }));
        if (!found.length) setMessage(res.live ? "No single-airline fares came back. Try other dates, or add a fare yourself below." : "Live fares aren't connected. Add the cash price yourself below.");
      } else {
        const res = await api.search("hotels", saved.hotel);
        const found = hotelOptions(res.offers).sort((a, b) => a.cash - b.cash);
        setOptions("hotels", () => found);
        const skipped = res.offers.length - found.length;
        if (!res.live) setMessage("Live hotel prices aren't connected. Add the cash price yourself below.");
        else if (!found.length) setMessage("None of these hotels belong to a program your cards transfer to. You can add one yourself below.");
        else if (skipped) setMessage(`${skipped} hotel${skipped > 1 ? "s" : ""} left out: not recognised as part of a program your cards transfer to.`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const addManual = async (option: CashOption) => {
    if (mode === "flights") update({ flightFees: await knownFees(saved.flight) });
    setOptions(mode, (list) => [...list, option]);
  };

  const fees = mode === "flights" ? saved.flightFees : 0;
  const people = mode === "flights" ? saved.flight.adults : 1;

  return (
    <div className="planner points-page">
      <div className="planner-head">
        <div>
          <h1>Points optimizer</h1>
          <p className="muted">Compare the cash price with an award, and see when moving points is worth it.</p>
        </div>
      </div>

      <QuickCheck wallet={wallet} bonuses={saved.bonuses} date={date} />

      <PointsToMoney />

      <section className="card">
        <h2 className="section-title">Your points</h2>
        <div className="points-cards">
          {CARDS.map((c) => (
            <div key={c.id} className="points-card">
              <h3>{c.name}</h3>
              <div className="search-form">
                <label>
                  Points balance
                  <input
                    key={wallet.balance[c.id] ?? "none"}
                    type="number"
                    min={0}
                    defaultValue={wallet.balance[c.id]}
                    disabled={!planner}
                    placeholder="Not set"
                    onBlur={(e) => e.target.value !== "" && Number(e.target.value) !== wallet.balance[c.id] && void saveBalance(c.id, Math.max(0, Math.round(Number(e.target.value))))}
                  />
                </label>
                <label>
                  Worth using at (¢ per point)
                  <input type="number" min={0.1} max={10} step={0.1} value={saved.target[c.id]} onChange={(e) => Number(e.target.value) > 0 && update({ target: { ...saved.target, [c.id]: Number(e.target.value) } })} />
                </label>
              </div>
            </div>
          ))}
        </div>
        <p className="muted small">Balances are shared with the Planner. An award counts as worth it when each point saves you at least this much cash. Raise it to save points for better trips, lower it to use them sooner.</p>
      </section>

      <section className="card points-search">
        <div className="chips" role="group" aria-label="What to compare">
          <button type="button" className={`chip ${mode === "flights" ? "active" : ""}`} aria-pressed={mode === "flights"} onClick={() => switchMode("flights")}>
            Flights
          </button>
          <button type="button" className={`chip ${mode === "hotels" ? "active" : ""}`} aria-pressed={mode === "hotels"} onClick={() => switchMode("hotels")}>
            Hotels
          </button>
        </div>
        <form className="search-form" onSubmit={search}>
          {mode === "flights" ? <FlightFields value={saved.flight} onChange={(flight) => update({ flight })} /> : <HotelFields value={saved.hotel} onChange={(hotel) => update({ hotel })} />}
          <button className="btn btn-primary" disabled={busy}>
            <Icon name="search" size={14} /> {busy ? "Searching…" : "Get cash prices"}
          </button>
        </form>
        {error && <p className="error">{error}</p>}
        {message && <p className="notice">{message}</p>}
      </section>

      {options.length > 0 && <Verdict mode={mode} options={options} fees={fees} wallet={wallet} bonuses={saved.bonuses} date={date} />}

      <section className="card">
        <h2 className="section-title">Cash or points</h2>
        {options.length > 0 && (
          <p className="muted small">
            Rows marked “estimate” guess the award price from what that program's points are worth on average. Look up the real price on the program's site and type it in {mode === "flights" ? `(${people > 1 ? `total for all ${people} travelers` : "whole trip"})` : "(whole stay, all rooms)"}.
            {mode === "flights" && fees === undefined && " This route may leave the US, so also enter the taxes and fees the airline shows."}
          </p>
        )}
        {options.map((o) => (
          <OptionRows key={o.id} option={o} fees={fees} wallet={wallet} bonuses={saved.bonuses} date={date} onChange={(patch) => patchOption(o.id, patch)} onRemove={() => setOptions(mode, (list) => list.filter((x) => x.id !== o.id))} />
        ))}
        {options.length > 0 && (
          <p className="muted small">
            <strong>Deal</strong> compares an award with what that program's points usually get: Excellent is 50% or more above average, Good 15% or more above, Average within 15%, Bad anything lower. <strong>Verdict</strong> compares it with cash at your own value per point, so a good deal in a low-value program can still say Pay cash.
          </p>
        )}
        <ManualAdd key={mode} mode={mode} onAdd={(o) => void addManual(o)} />
      </section>

      <Converter bonuses={saved.bonuses} date={date} onBonuses={(bonuses) => update({ bonuses })} />
    </div>
  );
}

function FlightFields({ value, onChange }: { value: FlightSearch; onChange: (v: FlightSearch) => void }) {
  const set = (patch: Partial<FlightSearch>) => onChange({ ...value, ...patch });
  return (
    <>
      <label className="grow">
        From
        <PlaceInput value={value.origin} onChange={(origin) => set({ origin })} placeholder="IAD" required />
      </label>
      <label className="grow">
        To
        <PlaceInput value={value.destination} onChange={(destination) => set({ destination })} placeholder="SFO" required />
      </label>
      <label>
        Depart
        <input type="date" value={value.departDate} min={today()} required onChange={(e) => set({ departDate: e.target.value })} />
      </label>
      <label>
        Return (optional)
        <input type="date" value={value.returnDate ?? ""} min={value.departDate} onChange={(e) => set({ returnDate: e.target.value || undefined })} />
      </label>
      <label className="narrow">
        Adults
        <input type="number" min={1} max={9} value={value.adults} onChange={(e) => set({ adults: Math.max(1, Number(e.target.value)) })} />
      </label>
      <label className="narrow">
        Cabin
        <select value={value.cabin} onChange={(e) => set({ cabin: e.target.value as FlightSearch["cabin"] })}>
          <option value="economy">Economy</option>
          <option value="premium">Premium</option>
          <option value="business">Business</option>
          <option value="first">First</option>
        </select>
      </label>
    </>
  );
}

function HotelFields({ value, onChange }: { value: HotelSearch; onChange: (v: HotelSearch) => void }) {
  const set = (patch: Partial<HotelSearch>) => onChange({ ...value, ...patch });
  return (
    <>
      <label className="grow">
        City or hotel
        <PlaceInput value={value.location} onChange={(location) => set({ location })} placeholder="San Francisco" required />
      </label>
      <label>
        Check-in
        <input type="date" value={value.checkIn} min={today()} required onChange={(e) => set({ checkIn: e.target.value, ...(e.target.value && daysBetween(e.target.value, value.checkOut) < 1 && { checkOut: addDays(e.target.value, 1) }) })} />
      </label>
      <label>
        Check-out
        <input type="date" value={value.checkOut} min={value.checkIn && addDays(value.checkIn, 1)} required onChange={(e) => set({ checkOut: e.target.value })} />
      </label>
      <label className="narrow">
        Guests
        <input type="number" min={1} max={16} value={value.guests} onChange={(e) => set({ guests: Math.max(1, Number(e.target.value)) })} />
      </label>
      <label className="narrow">
        Rooms
        <input type="number" min={1} max={8} value={value.rooms} onChange={(e) => set({ rooms: Math.max(1, Number(e.target.value)) })} />
      </label>
    </>
  );
}

/** One flight, typed in: cash price against points plus a fee. */
function QuickCheck({ wallet, bonuses, date }: Omit<Context, "fees">) {
  const [airline, setAirline] = useState(QUICK_AIRLINES[0].name);
  const [cash, setCash] = useState("");
  const [points, setPoints] = useState("");
  const [fee, setFee] = useState(String(US_AWARD_TAX.toFixed(2)));
  const { program: id, average } = QUICK_AIRLINES.find((a) => a.name === airline)!;
  const program = id ? programById(id) : undefined;
  const award = { points: Number(points), fees: Number(fee) || 0 };
  const result = quickCheck(Number(cash), award, average);
  const card = program && redemptions(Number(cash), award, program, wallet, bonuses, date)[0];

  return (
    <section className="card">
      <h2 className="section-title">Is it worth it?</h2>
      <div className="search-form">
        <label>
          Airline
          <select value={airline} onChange={(e) => setAirline(e.target.value)}>
            {QUICK_AIRLINES.map((a) => (
              <option key={a.name}>{a.name}</option>
            ))}
          </select>
        </label>
        <label>
          Cash price $
          <input type="number" min={0} step="any" inputMode="decimal" placeholder="150" value={cash} onChange={(e) => setCash(e.target.value)} />
        </label>
        <label>
          Points price
          <input type="number" min={0} inputMode="numeric" placeholder="9000" value={points} onChange={(e) => setPoints(e.target.value)} />
        </label>
        <label>
          Fee with points $
          <input type="number" min={0} step="any" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} />
        </label>
      </div>
      <div className="quick-result" role="status">
        {result ? (
          <>
            <p className="quick-verdict">
              <strong className={result.verdict === "Worth it" ? "quick-yes" : result.verdict === "About even" ? "warn-text" : "error"}>{result.verdict}</strong>
              <span className={`status-chip rating-${result.rating.toLowerCase()}`}>{result.rating}</span>
            </p>
            <p>
              {result.cents > 0 ? `Each point saves you ${cents(result.cents)}. ${airline} points usually get about ${cents(average)}, so this flight is worth up to ${result.fairPoints.toLocaleString()} points.` : "The fee alone costs as much as the cash fare."}
            </p>
            {card && result.cents > 0 && (
              <p className="muted small">
                Moving {pointsOf(card.card)} points for this gets {cents(card.cents)} each{card.transferFee > 0 && ` after Amex's ${dollars(card.transferFee)} fee`}, {card.worthIt ? "at or above" : "below"} the {cents(wallet.target[card.card])} you set below.
              </p>
            )}
            {!program && <p className="muted small">Neither of your cards transfers to {airline}, so this is only for points you already have there.</p>}
          </>
        ) : (
          <p className="muted">Enter the cash price and the points price, both for the same flight.</p>
        )}
      </div>
    </section>
  );
}

/** What an amount of points is usually worth in dollars, at every airline. */
function PointsToMoney() {
  const [amount, setAmount] = useState("10000");
  const rows = airlineValues(Math.max(0, Number(amount) || 0));
  const half = Math.ceil(rows.length / 2);

  return (
    <section className="card">
      <h2 className="section-title">Points to money</h2>
      <label className="inline">
        Airline points
        <input type="number" min={0} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      <div className="points-convert">
        {[rows.slice(0, half), rows.slice(half)].map((part, i) => (
          <div key={i} className="table-scroll">
            <table className="stay-table">
              <thead>
                <tr>
                  <th>Airline</th>
                  <th className="num">Per point</th>
                  <th className="num">Worth about</th>
                </tr>
              </thead>
              <tbody>
                {part.map((r) => (
                  <tr key={r.name}>
                    <td>{r.name}</td>
                    <td className="num">{r.average ? cents(r.average) : <span className="muted">Unknown</span>}</td>
                    <td className="num">{r.worth === undefined ? <span className="muted">Unknown</span> : <strong>{dollars(r.worth)}</strong>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <p className="muted small">Based on what each airline's points usually get toward flights, not a cash-out price. A given flight can be better or worse.</p>
    </section>
  );
}

interface Context {
  fees: number | undefined;
  wallet: Wallet;
  bonuses: TransferBonus[];
  date: string;
}

/** The headline: the best award priced so far, and whether it beats cash. */
function Verdict({ mode, options, fees, wallet, bonuses, date }: Context & { mode: Mode; options: CashOption[] }) {
  const picks = rankPicks(options, fees, wallet, bonuses, date);
  const good = picks.filter((p) => p.best.worthIt);
  // Hotels aren't interchangeable, so the best one is the one whose points go furthest, not the cheapest.
  const top = mode === "flights" ? good[0] : [...good].sort((a, b) => Number(Boolean(a.best.short)) - Number(Boolean(b.best.short)) || b.best.cents - a.best.cents)[0];
  const cheapest = options.reduce((a, b) => (b.cash < a.cash ? b : a));

  if (!picks.length)
    return (
      <section className="card points-verdict" role="status">
        <strong>No award priced yet</strong>
        <p>The rows below use averages for now. Look for an award at or under “Worth it up to”, then type its price in to see if it beats cash.</p>
      </section>
    );
  if (!top)
    return (
      <section className="card points-verdict verdict-cash" role="status">
        <strong>Pay cash and keep your points</strong>
        <p>
          The best award you've entered gets {cents(Math.max(...picks.map((p) => p.best.cents)))} per point, below what you want for them.
          {mode === "flights" && ` The cheapest fare is ${dollars(cheapest.cash)} on ${cheapest.name}.`}
        </p>
      </section>
    );

  const { option, program, best } = top;
  if (mode === "flights" && cheapest.cash < best.effectiveCost)
    return (
      <section className="card points-verdict verdict-cash" role="status">
        <strong>
          Pay cash on {cheapest.name}: {dollars(cheapest.cash)}
        </strong>
        <p>
          Points beat {option.name}'s own {dollars(option.cash)} fare ({cents(best.cents)} per point), but this fare still costs you less than {best.cardPoints.toLocaleString()} {pointsOf(best.card)} points.
        </p>
      </section>
    );
  const due = option.awards[program.id]?.fees ?? awardFees(program, undefined, fees) ?? 0;
  const rating = rateAward(option.cash, { points: option.awards[program.id].points, fees: due }, program);
  return (
    <section className="card points-verdict verdict-points" role="status">
      {rating && <span className={`status-chip points-verdict-rating rating-${rating.toLowerCase()}`}>{rating} deal</span>}
      <strong>
        {program.kind === "portal"
          ? `Use ${best.cardPoints.toLocaleString()} Chase points in Chase Travel for ${option.name}`
          : `Move ${best.transfer.toLocaleString()} ${pointsOf(best.card)} points to ${program.name} for ${option.name}`}
      </strong>
      <p>
        You pay {dollars(due + best.transferFee)} instead of {dollars(option.cash)}, so each point is worth {cents(best.cents)}.
      </p>
      {Boolean(best.short) && <p className="warn-text">You're {best.short!.toLocaleString()} points short.</p>}
      {program.kind !== "portal" && <p className="muted small">Check the award is still available before you transfer. Transfers can't be undone.</p>}
    </section>
  );
}

/** One airline fare or hotel, with a row for each program that can book it. */
function OptionRows({ option, fees, wallet, bonuses, date, onChange, onRemove }: Context & { option: CashOption; onChange: (patch: Partial<CashOption>) => void; onRemove: () => void }) {
  const [all, setAll] = useState(false);
  const programs = option.programs.map(programById).filter((p): p is LoyaltyProgram => p !== undefined);
  const transferable = programs.filter((p) => p.kind !== "portal");
  // The first program, Chase Travel and anything already priced. The rest are one click away.
  const shown = all ? programs : programs.filter((p) => p === transferable[0] || p.kind === "portal" || option.awards[p.id]);
  const hidden = programs.length - shown.length;

  const setAward = (id: string, key: "points" | "fees", text: string) => {
    const value = text === "" ? undefined : Math.max(0, Number(text));
    const next = { ...(option.awards[id] ?? { points: 0 }), [key]: value ?? (key === "points" ? 0 : undefined) };
    const awards = { ...option.awards, [id]: next };
    if (!next.points && next.fees === undefined) delete awards[id];
    onChange({ awards });
  };

  return (
    <div className="points-option">
      <div className="points-option-head">
        <div>
          <h3>{option.name}</h3>
          <span className="muted small">{option.detail}</span>
        </div>
        <label className="inline">
          Cash $
          <input type="number" min={0} step="any" value={option.cash || ""} onChange={(e) => onChange({ cash: Math.max(0, Number(e.target.value)) })} />
        </label>
        {option.link && (
          <a className="small" href={option.link} target="_blank" rel="noreferrer">
            See fare <Icon name="external" size={12} />
          </a>
        )}
        <button className="icon-btn" aria-label={`Remove ${option.name}`} onClick={onRemove}>
          <Icon name="trash" size={14} />
        </button>
      </div>
      {!transferable.length && <p className="muted small">Neither card transfers to a program that books this.</p>}
      <div className="table-scroll">
        <table className="stay-table points-table">
          <thead>
            <tr>
              <th>Book with</th>
              <th className="num">Worth it up to</th>
              <th>Award price</th>
              <th>Taxes & fees</th>
              <th>Uses</th>
              <th className="num">Per point</th>
              <th>Deal</th>
              <th>Verdict</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => {
              const typed = option.awards[p.id];
              const due = awardFees(p, typed?.fees, fees);
              const real = Boolean(typed?.points);
              const waiting = real && due === undefined;
              // Fees we don't know are left out of an estimate, and the row says so.
              const estimate = estimatePoints(option.cash, due ?? 0, p);
              const award = { points: real ? typed!.points : (estimate ?? 0), fees: due ?? 0 };
              const results = waiting ? [] : redemptions(option.cash, award, p, wallet, bonuses, date);
              const limit = due === undefined ? undefined : breakEven(option.cash, due, p, wallet, bonuses, date);
              return (
                <tr key={p.id}>
                  <td>
                    <a href={p.site} target="_blank" rel="noreferrer">
                      {p.name}
                    </a>
                  </td>
                  <td className="num">{limit === undefined ? <span className="muted">Needs fees</span> : limit.toLocaleString()}</td>
                  <td>
                    <input aria-label={`${p.name} award price in points for ${option.name}`} type="number" min={0} step={100} placeholder={estimate ? `~${estimate.toLocaleString()}` : "Points"} value={typed?.points || ""} onChange={(e) => setAward(p.id, "points", e.target.value)} />
                  </td>
                  <td>
                    <input className="points-fees" aria-label={`${p.name} taxes and fees in dollars for ${option.name}`} type="number" min={0} step="any" placeholder={awardFees(p, undefined, fees)?.toFixed(2) ?? "$"} value={typed?.fees ?? ""} onChange={(e) => setAward(p.id, "fees", e.target.value)} />
                  </td>
                  <Result results={results} portal={p.kind === "portal"} waiting={waiting} rating={rateAward(option.cash, award, p)} estimate={!real && (due === undefined ? "Estimate, before fees" : "Estimate")} />
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {(hidden > 0 || all) && (
        <button className="link-btn small" onClick={() => setAll(!all)}>
          {all ? "Show fewer programs" : `Show ${hidden} partner program${hidden > 1 ? "s" : ""} that may also book this`}
        </button>
      )}
    </div>
  );
}

function Result({ results, portal, waiting, rating, estimate }: { results: Redemption[]; portal: boolean; waiting: boolean; rating?: Rating; estimate: string | false }) {
  const [best, other] = results;
  if (!best)
    return (
      <>
        <td className="muted">{waiting ? "Enter fees" : "–"}</td>
        <td className="num muted">–</td>
        <td className="muted">–</td>
        <td className="muted">–</td>
      </>
    );
  const about = estimate ? "~" : "";
  return (
    <>
      <td>
        {about}
        {(portal ? best.cardPoints : best.transfer).toLocaleString()} {pointsOf(best.card)}
        {best.transferFee > 0 && <span className="muted small points-sub">+ {dollars(best.transferFee)} Amex fee</span>}
        {other && (
          <span className="muted small points-sub">
            or {other.transfer.toLocaleString()} {pointsOf(other.card)}
          </span>
        )}
        {Boolean(best.short) && <span className="warn-text small points-sub">{best.short!.toLocaleString()} short</span>}
      </td>
      <td className="num">
        {about}
        {cents(best.cents)}
      </td>
      <td>
        {rating ? <span className={`status-chip rating-${rating.toLowerCase()}`}>{rating}</span> : <span className="muted small">No average</span>}
        {estimate && <span className="muted small points-sub">{estimate}</span>}
      </td>
      <td>
        <span className={`status-chip ${best.worthIt ? "status-booked" : "status-shortlisted"}`}>{best.worthIt ? "Use points" : "Pay cash"}</span>
      </td>
    </>
  );
}

function ManualAdd({ mode, onAdd }: { mode: Mode; onAdd: (option: CashOption) => void }) {
  const flights = mode === "flights";
  const [choice, setChoice] = useState(flights ? "United" : "hyatt");
  const [name, setName] = useState("");
  const [cash, setCash] = useState("");
  const hotels = PROGRAMS.filter((p) => p.kind === "hotel");
  return (
    <form
      className="search-form points-add"
      onSubmit={(e) => {
        e.preventDefault();
        onAdd({
          id: newId(),
          name: flights ? choice : name.trim() || programById(choice)!.name,
          detail: "Added by you",
          cash: Number(cash),
          programs: flights ? programsForAirline(choice) : [choice, "chase-travel"],
          awards: {},
        });
        setCash("");
        setName("");
      }}
    >
      <label>
        {flights ? "Airline" : "Program"}
        <select value={choice} onChange={(e) => setChoice(e.target.value)}>
          {flights
            ? AIRLINES.map((a) => <option key={a}>{a}</option>)
            : hotels.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
        </select>
      </label>
      {!flights && (
        <label className="grow">
          Hotel (optional)
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <label>
        {flights ? "Total fare $" : "Total with taxes $"}
        <input type="number" min={1} step="any" value={cash} onChange={(e) => setCash(e.target.value)} required />
      </label>
      <button className="btn btn-secondary">
        <Icon name="plus" size={14} /> Add {flights ? "a fare" : "a hotel"}
      </button>
    </form>
  );
}

/** What an amount of card points becomes at every partner, plus the bonuses you've added. */
function Converter({ bonuses, date, onBonuses }: { bonuses: TransferBonus[]; date: string; onBonuses: (b: TransferBonus[]) => void }) {
  const [amount, setAmount] = useState(10_000);
  const [form, setForm] = useState({ card: "chase" as CardId, program: "united", percent: "", ends: "" });
  const partners = PROGRAMS.filter((p) => p.kind !== "portal");
  const choices = partners.filter((p) => p[form.card]);
  const transfer = Math.floor(amount / TRANSFER_STEP) * TRANSFER_STEP;

  const cell = (p: LoyaltyProgram, card: CardId) => {
    const rate = rateFor(card, p, bonuses, date);
    if (!rate) return <span className="muted">Not a partner</span>;
    const bonus = bonusFor(card, p.id, bonuses, date);
    return (
      <>
        {Math.floor(Number((transfer * rate).toFixed(4))).toLocaleString()}
        {bonus && (
          <span className="tag tag-hot points-bonus">
            +{bonus.percent}% until {shortDate(bonus.ends)}
          </span>
        )}
      </>
    );
  };

  return (
    <section className="card">
      <h2 className="section-title">Conversion calculator</h2>
      <label className="inline">
        Card points to move
        <input type="number" min={0} step={TRANSFER_STEP} value={amount || ""} onChange={(e) => setAmount(Math.max(0, Number(e.target.value)))} />
      </label>
      {transfer !== amount && <p className="muted small">Transfers go in steps of 1,000, so this shows {transfer.toLocaleString()}.</p>}
      <div className="points-convert">
        {(["air", "hotel"] as const).map((kind) => (
          <div key={kind} className="table-scroll">
            <table className="stay-table">
              <thead>
                <tr>
                  <th>{kind === "air" ? "Airline program" : "Hotel program"}</th>
                  <th className="num">Average value</th>
                  <th>From Chase</th>
                  <th>From Amex</th>
                </tr>
              </thead>
              <tbody>
                {partners
                  .filter((p) => p.kind === kind)
                  .map((p) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td className="num">{p.average ? cents(p.average) : <span className="muted">Unknown</span>}</td>
                      <td>{cell(p, "chase")}</td>
                      <td>{cell(p, "amex")}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>

      <h3 className="points-bonus-title">Transfer bonuses</h3>
      <p className="muted small">Banks run these for a few weeks at a time. Add one when you see it and every comparison uses it until it ends.</p>
      {bonuses.map((b, i) => (
        <div key={i} className="points-bonus-row small">
          <span className={b.ends < date ? "muted" : ""}>
            {pointsOf(b.card)} to {programById(b.program)?.name}: +{b.percent}%, {b.ends < date ? "ended" : "ends"} {shortDate(b.ends)}
          </span>
          <button className="icon-btn" aria-label={`Remove ${programById(b.program)?.name} bonus`} onClick={() => onBonuses(bonuses.filter((_, j) => j !== i))}>
            <Icon name="trash" size={14} />
          </button>
        </div>
      ))}
      <form
        className="search-form"
        onSubmit={(e) => {
          e.preventDefault();
          const bonus = { ...form, percent: Number(form.percent) };
          onBonuses([...bonuses.filter((b) => b.card !== bonus.card || b.program !== bonus.program), bonus]);
          setForm({ ...form, percent: "", ends: "" });
        }}
      >
        <label>
          From
          <select
            value={form.card}
            onChange={(e) => {
              const card = e.target.value as CardId;
              setForm({ ...form, card, program: programById(form.program)?.[card] ? form.program : partners.find((p) => p[card])!.id });
            }}
          >
            {CARDS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.points}
              </option>
            ))}
          </select>
        </label>
        <label className="grow">
          To
          <select value={form.program} onChange={(e) => setForm({ ...form, program: e.target.value })}>
            {choices.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="narrow">
          Bonus %
          <input type="number" min={1} max={200} value={form.percent} onChange={(e) => setForm({ ...form, percent: e.target.value })} required />
        </label>
        <label>
          Last day
          <input type="date" min={date} value={form.ends} onChange={(e) => setForm({ ...form, ends: e.target.value })} required />
        </label>
        <button className="btn btn-secondary">Add bonus</button>
      </form>
      <p className="muted small">Ratios and average values checked {longDate(RATES_CHECKED)}. Averages are the rough middle of what travel sites publish. Confirm the ratio on the bank's transfer page before you move points.</p>
    </section>
  );
}
