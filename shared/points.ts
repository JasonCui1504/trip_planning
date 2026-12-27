/**
 * Points optimizer: what Chase and Amex points become at each airline or hotel
 * program, and whether an award beats paying cash.
 *
 * Ratios are for a Chase Sapphire Reserve and a US Amex Gold, checked against
 * published partner lists on RATES_CHECKED. Banks change them, so re-check
 * here when they do.
 */
export const RATES_CHECKED = "2026-12-24";

export type CardId = "chase" | "amex";

export const CARDS: { id: CardId; name: string; points: string; match: RegExp }[] = [
  { id: "chase", name: "Sapphire Reserve", points: "Chase", match: /chase|sapphire|ultimate rewards/i },
  { id: "amex", name: "Amex Gold", points: "Amex", match: /amex|american express|membership rewards/i },
];

export interface LoyaltyProgram {
  id: string;
  name: string;
  kind: "air" | "hotel" | "portal";
  /** Program points received per card point. Missing when the card doesn't transfer there. */
  chase?: number;
  amex?: number;
  /** Amex charges its excise tax fee on transfers to US airlines. */
  usAirline?: boolean;
  /**
   * What one program point is typically worth, in cents: roughly the middle of
   * the values travel sites published in late 2026. Missing when none did.
   */
  average?: number;
  site: string;
}

export const PROGRAMS: LoyaltyProgram[] = [
  { id: "united", name: "United MileagePlus", kind: "air", chase: 1, average: 1.25, site: "https://www.united.com" },
  { id: "delta", name: "Delta SkyMiles", kind: "air", amex: 1, usAirline: true, average: 1.2, site: "https://www.delta.com" },
  { id: "southwest", name: "Southwest Rapid Rewards", kind: "air", chase: 1, average: 1.25, site: "https://www.southwest.com" },
  { id: "jetblue", name: "JetBlue TrueBlue", kind: "air", chase: 1, amex: 0.8, usAirline: true, average: 1.3, site: "https://www.jetblue.com" },
  { id: "aeroplan", name: "Air Canada Aeroplan", kind: "air", chase: 1, amex: 1, average: 1.45, site: "https://www.aircanada.com" },
  { id: "flyingblue", name: "Air France-KLM Flying Blue", kind: "air", chase: 1, amex: 1, average: 1.4, site: "https://www.flyingblue.com" },
  { id: "virgin", name: "Virgin Atlantic Flying Club", kind: "air", chase: 1, amex: 1, average: 1.35, site: "https://www.virginatlantic.com" },
  { id: "ba", name: "British Airways Club", kind: "air", chase: 1, amex: 1, average: 1.3, site: "https://www.britishairways.com" },
  { id: "iberia", name: "Iberia Club", kind: "air", chase: 1, amex: 1, average: 1.3, site: "https://www.iberia.com" },
  { id: "aerlingus", name: "Aer Lingus AerClub", kind: "air", chase: 1, amex: 1, average: 1.25, site: "https://www.aerlingus.com" },
  { id: "singapore", name: "Singapore KrisFlyer", kind: "air", chase: 1, amex: 1, average: 1.3, site: "https://www.singaporeair.com" },
  { id: "cathay", name: "Cathay Pacific Asia Miles", kind: "air", chase: 1, amex: 0.8, average: 1.3, site: "https://www.cathaypacific.com" },
  { id: "qantas", name: "Qantas Frequent Flyer", kind: "air", chase: 1, amex: 1, average: 1.4, site: "https://www.qantas.com" },
  { id: "ana", name: "ANA Mileage Club", kind: "air", amex: 1, average: 1.45, site: "https://www.ana.co.jp" },
  { id: "avianca", name: "Avianca LifeMiles", kind: "air", amex: 1, average: 1.3, site: "https://www.lifemiles.com" },
  { id: "qatar", name: "Qatar Airways Privilege Club", kind: "air", amex: 1, average: 1.35, site: "https://www.qatarairways.com" },
  { id: "emirates", name: "Emirates Skywards", kind: "air", amex: 0.8, average: 1.1, site: "https://www.emirates.com" },
  { id: "aeromexico", name: "Aeromexico Rewards", kind: "air", amex: 1.6, site: "https://www.aeromexico.com" },
  { id: "hyatt", name: "World of Hyatt", kind: "hotel", chase: 1, average: 1.6, site: "https://www.hyatt.com" },
  { id: "marriott", name: "Marriott Bonvoy", kind: "hotel", chase: 1, amex: 1, average: 0.7, site: "https://www.marriott.com" },
  { id: "hilton", name: "Hilton Honors", kind: "hotel", amex: 2, average: 0.4, site: "https://www.hilton.com" },
  { id: "ihg", name: "IHG One Rewards", kind: "hotel", chase: 1, average: 0.55, site: "https://www.ihg.com" },
  { id: "wyndham", name: "Wyndham Rewards", kind: "hotel", chase: 1, average: 0.6, site: "https://www.wyndhamhotels.com" },
  { id: "choice", name: "Choice Privileges", kind: "hotel", amex: 1, average: 0.7, site: "https://www.choicehotels.com" },
  { id: "lhw", name: "Leading Hotels of the World", kind: "hotel", amex: 0.25, average: 8, site: "https://www.lhw.com" },
  // Booking in Chase Travel spends points directly: no transfer, taxes included.
  { id: "chase-travel", name: "Chase Travel", kind: "portal", chase: 1, average: 1, site: "https://www.chase.com/travel" },
];

export const programById = (id: string) => PROGRAMS.find((p) => p.id === id);

/** A temporary transfer bonus. It stops counting after `ends`. */
export interface TransferBonus {
  card: CardId;
  program: string;
  percent: number;
  ends: string; // YYYY-MM-DD, last day
}

export const KNOWN_BONUSES: TransferBonus[] = [
  { card: "chase", program: "virgin", percent: 40, ends: "2026-12-30" },
  { card: "amex", program: "hilton", percent: 30, ends: "2026-12-31" },
];

/** The bonus running on `date`. A bonus you added replaces the built-in one. */
export function bonusFor(card: CardId, program: string, bonuses: TransferBonus[], date: string): TransferBonus | undefined {
  return [...bonuses, ...KNOWN_BONUSES].find((b) => b.card === card && b.program === program && b.ends >= date);
}

/** Program points received per card point today, bonus included. */
export function rateFor(card: CardId, program: LoyaltyProgram, bonuses: TransferBonus[], date: string): number | undefined {
  const base = program[card];
  return base && (base * (100 + (bonusFor(card, program.id, bonuses, date)?.percent ?? 0))) / 100;
}

/** Transfers go in steps of 1,000 card points. */
export const TRANSFER_STEP = 1000;
const FEE_PER_POINT = 0.0006;
const FEE_CAP = 99;

export interface Wallet {
  /** The least you'll accept for one point, in cents. */
  target: Record<CardId, number>;
  /** Missing when you haven't entered it. */
  balance: Partial<Record<CardId, number>>;
}

export interface Award {
  /** Program points for everyone. */
  points: number;
  /** Cash still due with the award, for everyone. */
  fees: number;
}

export interface Redemption {
  card: CardId;
  /** Card points the award uses. */
  cardPoints: number;
  /** Card points to move, rounded up to what the bank allows. */
  transfer: number;
  /** Amex's fee for transfers to US airlines. */
  transferFee: number;
  /** What each card point buys, in cents, after fees. */
  cents: number;
  worthIt: boolean;
  /** What the award costs with your points counted at their target value. */
  effectiveCost: number;
  /** Points you're missing. Undefined when the balance isn't known. */
  short?: number;
}

const amexFee = (card: CardId, program: LoyaltyProgram) => card === "amex" && program.usAirline;

/** Every card that can pay for this award, best first. A card with enough points goes before one without. */
export function redemptions(cash: number, award: Award, program: LoyaltyProgram, wallet: Wallet, bonuses: TransferBonus[], date: string): Redemption[] {
  if (!(cash > 0) || !(award.points > 0)) return [];
  return CARDS.flatMap(({ id: card }) => {
    const rate = rateFor(card, program, bonuses, date);
    if (!rate) return [];
    // Trim floating point noise before rounding up, so 26,000 at 2.6 is 10,000 and not 10,001.
    const cardPoints = Math.ceil(Number((award.points / rate).toFixed(4)));
    const transfer = program.kind === "portal" ? cardPoints : Math.ceil(cardPoints / TRANSFER_STEP) * TRANSFER_STEP;
    const transferFee = amexFee(card, program) ? Math.min(FEE_CAP, cardPoints * FEE_PER_POINT) : 0;
    const cents = ((cash - award.fees - transferFee) / cardPoints) * 100;
    const target = wallet.target[card];
    const balance = wallet.balance[card];
    return [
      {
        card,
        cardPoints,
        transfer,
        transferFee,
        cents,
        worthIt: cents >= target,
        effectiveCost: award.fees + transferFee + (cardPoints * target) / 100,
        short: balance === undefined ? undefined : Math.max(0, transfer - balance),
      },
    ];
  }).sort((a, b) => Number(Boolean(a.short)) - Number(Boolean(b.short)) || a.effectiveCost - b.effectiveCost);
}

/** The most program points an award can cost and still beat cash, using whichever card allows more. */
export function breakEven(cash: number, fees: number, program: LoyaltyProgram, wallet: Wallet, bonuses: TransferBonus[], date: string): number {
  const limits = CARDS.map(({ id: card }) => {
    const rate = rateFor(card, program, bonuses, date);
    if (!rate) return 0;
    const value = wallet.target[card] / 100;
    const left = cash - fees;
    let points = left / value;
    if (amexFee(card, program)) {
      points = left / (value + FEE_PER_POINT);
      if (points * FEE_PER_POINT > FEE_CAP) points = (left - FEE_CAP) / value;
    }
    return Math.floor(Math.floor(points) * rate);
  });
  return Math.max(0, ...limits);
}

export type Rating = "Excellent" | "Good" | "Average" | "Bad";

/** How an award compares with what the program's points usually get. */
export function rateAward(cash: number, award: Award, program: LoyaltyProgram): Rating | undefined {
  if (!program.average || !(award.points > 0)) return undefined;
  return ratingFor((((cash - award.fees) / award.points) * 100) / program.average);
}

const ratingFor = (ratio: number): Rating => (ratio >= 1.5 ? "Excellent" : ratio >= 1.15 ? "Good" : ratio >= 0.85 ? "Average" : "Bad");

/** A likely award price from the program's average value, for programs that don't publish one. */
export function estimatePoints(cash: number, fees: number, program: LoyaltyProgram): number | undefined {
  if (!program.average || cash <= fees) return undefined;
  return Math.round((cash - fees) / program.average) * 100;
}

// ---------- Which programs book what ----------

const STAR = ["united", "aeroplan", "avianca", "ana", "singapore"];
const ONEWORLD = ["ba", "iberia", "cathay", "qantas", "qatar"];
const SKYTEAM = ["flyingblue", "delta", "virgin"];
const own = (id: string, list: string[]) => [id, ...list.filter((x) => x !== id)];

/** Programs that sell seats on each airline, its own first. Partners don't get every flight. */
const AIRLINE_PROGRAMS: Record<string, string[]> = {
  United: [...STAR, "jetblue"],
  Delta: own("delta", SKYTEAM),
  Southwest: ["southwest"],
  JetBlue: ["jetblue", "united", "qatar"],
  American: ONEWORLD,
  Alaska: ONEWORLD.filter((p) => p !== "iberia"),
  "Air Canada": own("aeroplan", STAR),
  "Air France": SKYTEAM,
  KLM: SKYTEAM,
  "Virgin Atlantic": own("virgin", SKYTEAM),
  "British Airways": ONEWORLD,
  Iberia: own("iberia", ONEWORLD),
  "Aer Lingus": ["aerlingus", "ba", "iberia"],
  Lufthansa: STAR,
  SWISS: STAR,
  Austrian: STAR,
  "Brussels Airlines": STAR,
  "TAP Air Portugal": STAR,
  "Turkish Airlines": STAR,
  ANA: own("ana", STAR),
  "Singapore Airlines": own("singapore", STAR),
  "EVA Air": STAR,
  Avianca: own("avianca", STAR),
  "Copa Airlines": STAR,
  "Korean Air": SKYTEAM,
  Aeromexico: own("aeromexico", SKYTEAM),
  "Japan Airlines": ONEWORLD,
  "Cathay Pacific": own("cathay", ONEWORLD),
  Qantas: own("qantas", ONEWORLD),
  "Qatar Airways": own("qatar", ONEWORLD),
  Finnair: ONEWORLD,
  Emirates: ["emirates", "qantas"],
};

export const AIRLINES = Object.keys(AIRLINE_PROGRAMS);

/** Our name for an airline Google Flights lists ("JAL" and "Japan Airlines" are the same), or the name as given. */
export function airlineName(carrier: string): string {
  const c = carrier.trim().toLowerCase();
  if (c === "jal") return "Japan Airlines";
  if (c === "aeroméxico") return "Aeromexico";
  if (c.startsWith("all nippon")) return "ANA";
  if (c === "tap portugal") return "TAP Air Portugal";
  return AIRLINES.find((a) => c === a.toLowerCase() || c === `${a.toLowerCase()} airlines` || c === `${a.toLowerCase()} air lines`) ?? carrier.trim();
}

export const programsForAirline = (airline: string): string[] => [...(AIRLINE_PROGRAMS[airline] ?? []), "chase-travel"];

/** Order matters: "Hyatt Place" before "Place"-like names, and Hilton's "Tru" needs its full name. */
const HOTEL_BRANDS: [string, RegExp][] = [
  ["hyatt", /\b(hyatt|andaz|alila|thompson|miraval|destination by hyatt|caption by hyatt)\b/i],
  ["hilton", /\b(hilton|doubletree|hampton (inn|by)|embassy suites|homewood suites|home2|waldorf astoria|conrad|curio collection|tapestry collection|canopy by|tru by|motto by|signia)\b/i],
  ["marriott", /\b(marriott|sheraton|westin|w hotel|st\.? regis|ritz-carlton|jw|renaissance|le m[ée]ridien|courtyard|fairfield|residence inn|springhill|towneplace|aloft|moxy|ac hotel|autograph collection|tribute portfolio|luxury collection|element by|four points|gaylord|delta hotels|the edition)\b/i],
  ["ihg", /\b(ihg|intercontinental|holiday inn|crowne plaza|kimpton|hotel indigo|staybridge|candlewood|even hotels?|avid hotels?|voco|regent|six senses|vignette collection)\b/i],
  ["wyndham", /\b(wyndham|la quinta|days inn|super 8|ramada|microtel|travelodge|howard johnson|baymont|wingate|hawthorn)\b/i],
  ["choice", /\b(choice hotels|comfort (inn|suites)|quality inn|cambria|ascend|clarion|sleep inn|econo ?lodge|rodeway|mainstay|radisson|country inn)\b/i],
];

/** The loyalty program a hotel belongs to, judged from its name. */
export const hotelProgram = (name: string): string | undefined => HOTEL_BRANDS.find(([, re]) => re.test(name))?.[0];

// ---------- One search's options ----------

export interface CashOption {
  id: string;
  /** Airline, or hotel name. */
  name: string;
  detail: string;
  /** Price for everyone, whole trip or stay. */
  cash: number;
  link?: string;
  programs: string[];
  /** Award prices typed in, by program. Fees are missing until known. */
  awards: Record<string, { points: number; fees?: number }>;
}

export interface Pick {
  option: CashOption;
  program: LoyaltyProgram;
  best: Redemption;
}

/** Every award that has been priced, cheapest first with points counted at their target value. */
export function rankPicks(options: CashOption[], defaultFees: number | undefined, wallet: Wallet, bonuses: TransferBonus[], date: string): Pick[] {
  return options
    .flatMap((option) =>
      option.programs.flatMap((id) => {
        const program = programById(id);
        const typed = option.awards[id];
        const fees = program && awardFees(program, typed?.fees, defaultFees);
        if (!program || !typed || fees === undefined) return [];
        const [best] = redemptions(option.cash, { points: typed.points, fees }, program, wallet, bonuses, date);
        return best ? [{ option, program, best }] : [];
      }),
    )
    .sort((a, b) => Number(Boolean(a.best.short)) - Number(Boolean(b.best.short)) || a.best.effectiveCost - b.best.effectiveCost);
}

/** Fees typed in, or the default. Hotels and Chase Travel owe nothing extra unless you say so. */
export const awardFees = (program: LoyaltyProgram, typed: number | undefined, defaultFees: number | undefined) => typed ?? (program.kind === "air" ? defaultFees : 0);

const US_AIRPORTS = new Set(
  "ABQ ALB ANC ATL AUS BDL BHM BNA BOI BOS BUF BUR BWI BZN CHS CLE CLT CMH COS CVG DAL DAY DCA DEN DFW DSM DTW ELP EUG EWR FAI FAT FLL GEG GRR GSO GSP HNL HOU HPN IAD IAH ICT IND ISP ITO JAC JAN JAX JFK KOA LAS LAX LGA LGB LIH LIT MCI MCO MDW MEM MHT MIA MKE MSN MSP MSY MYR OAK OGG OKC OMA ONT ORD ORF PBI PDX PHL PHX PIT PSP PVD PWM RDU RIC RNO ROC RSW SAN SAT SAV SBA SDF SEA SFO SJC SLC SMF SNA SRQ STL SYR TPA TUL TUS TYS".split(" "),
);
export const isUsAirport = (code: string) => US_AIRPORTS.has(code.trim().toUpperCase());

/** TSA's security fee, the tax on a one-way award inside the US. Abroad it varies too much to guess. */
export const US_AWARD_TAX = 5.6;

// ---------- Quick check ----------

/** US airlines for the quick check. American, Frontier and Alaska aren't transfer partners of either card, so they only have an average. */
export const QUICK_AIRLINES: { name: string; program?: string; average: number }[] = [
  ...[["Southwest", "southwest"], ["United", "united"], ["Delta", "delta"]].map(([name, program]) => ({ name, program, average: programById(program)!.average! })),
  { name: "American", average: 1.4 },
  { name: "Frontier", average: 1.1 },
  { name: "JetBlue", program: "jetblue", average: programById("jetblue")!.average! },
  { name: "Alaska", average: 1.5 },
];

export interface QuickResult {
  /** Cash saved per point, in cents. */
  cents: number;
  verdict: "Worth it" | "About even" | "Not worth it";
  rating: Rating;
  /** The most points this fare is worth at the airline's average. */
  fairPoints: number;
}

/** Whether using an airline's points beats cash, judged by what those points usually get. */
export function quickCheck(cash: number, award: Award, average: number): QuickResult | undefined {
  if (!(cash > 0) || !(award.points > 0)) return undefined;
  const cents = ((cash - award.fees) / award.points) * 100;
  return {
    cents,
    verdict: cents >= average ? "Worth it" : cents >= average * 0.85 ? "About even" : "Not worth it",
    rating: ratingFor(cents / average),
    fairPoints: Math.max(0, Math.floor(((cash - award.fees) / average) * 100)),
  };
}

// ---------- Points to money ----------

const OFF_CARD_NAMES: Record<string, string> = { American: "American AAdvantage", Frontier: "Frontier Miles", Alaska: "Alaska Atmos Rewards" };

export interface PointsValue {
  name: string;
  /** Cents per point. Missing when no typical value is published. */
  average?: number;
  /** What the points usually buy, in dollars. */
  worth?: number;
}

/** What a number of points is worth at every airline we know, the most valuable first. */
export function airlineValues(points: number): PointsValue[] {
  return [
    ...PROGRAMS.filter((p) => p.kind === "air").map(({ name, average }) => ({ name, average })),
    ...QUICK_AIRLINES.filter((a) => !a.program).map((a) => ({ name: OFF_CARD_NAMES[a.name] ?? a.name, average: a.average })),
  ]
    .map((a) => ({ ...a, worth: a.average && Math.round(points * a.average) / 100 }))
    .sort((a, b) => (b.average ?? 0) - (a.average ?? 0) || a.name.localeCompare(b.name));
}
