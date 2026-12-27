import { describe, expect, it } from "vitest";
import { airlineName, AIRLINES, airlineValues, bonusFor, breakEven, estimatePoints, hotelProgram, programById, PROGRAMS, programsForAirline, QUICK_AIRLINES, quickCheck, rankPicks, rateAward, rateFor, redemptions, type CashOption, type Wallet } from "../shared/points.ts";

const wallet: Wallet = { target: { chase: 1.5, amex: 1.5 }, balance: {} };
const day = "2027-02-01"; // after the built-in bonuses
const p = (id: string) => programById(id)!;

describe("transfer rates", () => {
  it("covers every partner of each card", () => {
    const partners = PROGRAMS.filter((x) => x.kind !== "portal");
    expect(partners.filter((x) => x.chase)).toHaveLength(16);
    expect(partners.filter((x) => x.amex)).toHaveLength(20);
    expect(rateFor("chase", p("delta"), [], day)).toBeUndefined();
    expect(rateFor("amex", p("united"), [], day)).toBeUndefined();
  });

  it("applies a bonus through its last day, and prefers one you added", () => {
    expect(rateFor("chase", p("virgin"), [], "2026-12-30")).toBe(1.4);
    expect(rateFor("chase", p("virgin"), [], "2026-12-31")).toBe(1);
    const mine = [{ card: "chase" as const, program: "virgin", percent: 50, ends: "2026-12-29" }];
    expect(bonusFor("chase", "virgin", mine, "2026-12-29")?.percent).toBe(50);
    expect(bonusFor("chase", "virgin", mine, "2026-12-30")?.percent).toBe(40);
  });

  it("only names programs that exist", () => {
    for (const a of AIRLINES) for (const id of programsForAirline(a)) expect(programById(id), `${a}: ${id}`).toBeDefined();
  });
});

describe("points or cash", () => {
  it("says to use points at or above the target value", () => {
    const [good] = redemptions(411.2, { points: 20_000, fees: 11.2 }, p("united"), wallet, [], day);
    expect(good).toMatchObject({ card: "chase", transfer: 20_000, transferFee: 0, worthIt: true });
    expect(good.cents).toBeCloseTo(2);
    const [bad] = redemptions(211.2, { points: 20_000, fees: 11.2 }, p("united"), wallet, [], day);
    expect(bad.worthIt).toBe(false);
  });

  it("counts Amex's fee for US airlines, up to $99", () => {
    expect(redemptions(500, { points: 50_000, fees: 0 }, p("delta"), wallet, [], day)[0].transferFee).toBeCloseTo(30);
    expect(redemptions(5000, { points: 300_000, fees: 0 }, p("delta"), wallet, [], day)[0].transferFee).toBe(99);
    expect(redemptions(500, { points: 50_000, fees: 0 }, p("ana"), wallet, [], day)[0].transferFee).toBe(0);
  });

  it("rounds transfers up to 1,000s without floating point extras", () => {
    expect(redemptions(500, { points: 26_000, fees: 0 }, p("hilton"), wallet, [], "2026-12-24")[0]).toMatchObject({ cardPoints: 10_000, transfer: 10_000 });
    expect(redemptions(500, { points: 20_100, fees: 0 }, p("hyatt"), wallet, [], day)[0].transfer).toBe(21_000);
  });

  it("picks the cheaper card, or the one with enough points", () => {
    const award = { points: 20_000, fees: 0 };
    expect(redemptions(500, award, p("jetblue"), wallet, [], day)[0].card).toBe("chase");
    const lowChase: Wallet = { ...wallet, balance: { chase: 5_000, amex: 90_000 } };
    expect(redemptions(500, award, p("jetblue"), lowChase, [], day)[0]).toMatchObject({ card: "amex", short: 0 });
    expect(redemptions(500, award, p("united"), lowChase, [], day)[0].short).toBe(15_000);
  });

  it("gives a limit that agrees with the verdict", () => {
    for (const [id, cash] of [["united", 324], ["delta", 324], ["delta", 9000], ["jetblue", 200], ["hilton", 400]] as const) {
      const limit = breakEven(cash, 11.2, p(id), wallet, [], day);
      const worth = (points: number) => redemptions(cash, { points, fees: 11.2 }, p(id), wallet, [], day).some((r) => r.worthIt);
      expect(worth(limit), `${id} at ${limit}`).toBe(true);
      expect(worth(limit + 5), `${id} above ${limit}`).toBe(false);
    }
    expect(breakEven(5, 11.2, p("united"), wallet, [], day)).toBe(0);
  });

  it("ranks priced awards and waits for unknown fees", () => {
    const option = (id: string, cash: number, awards: CashOption["awards"]): CashOption => ({ id, name: id, detail: "", cash, programs: ["united", "chase-travel"], awards });
    const options = [option("a", 400, { united: { points: 20_000 } }), option("b", 400, { united: { points: 15_000, fees: 6 } }), option("c", 300, {})];
    expect(rankPicks(options, 11.2, wallet, [], day).map((x) => x.option.id)).toEqual(["b", "a"]);
    expect(rankPicks(options, undefined, wallet, [], day).map((x) => x.option.id)).toEqual(["b"]);
  });
});

describe("compared with the program's average", () => {
  it("estimates an award price, which rates as average", () => {
    const points = estimatePoints(311.2, 11.2, p("delta"))!;
    expect(points).toBe(25_000);
    for (const program of PROGRAMS.filter((x) => x.average)) expect(rateAward(400, { points: estimatePoints(400, 0, program)!, fees: 0 }, program), program.id).toBe("Average");
    expect(estimatePoints(300, 0, p("aeromexico"))).toBeUndefined();
    expect(estimatePoints(5, 11.2, p("delta"))).toBeUndefined();
  });

  it("rates from excellent to bad", () => {
    const rate = (points: number) => rateAward(300, { points, fees: 0 }, p("delta"));
    expect([15_000, 20_000, 25_000, 40_000].map(rate)).toEqual(["Excellent", "Good", "Average", "Bad"]);
    expect(rateAward(300, { points: 10_000, fees: 0 }, p("aeromexico"))).toBeUndefined();
  });
});

describe("quick check", () => {
  const average = (name: string) => QUICK_AIRLINES.find((a) => a.name === name)!.average;
  it("judges a typed-in flight by the airline's average", () => {
    const southwest = quickCheck(150, { points: 9_000, fees: 5 }, average("Southwest"))!;
    expect(southwest).toMatchObject({ verdict: "Worth it", rating: "Good", fairPoints: 11_600 });
    expect(southwest.cents).toBeCloseTo(1.61);
    expect(quickCheck(150, { points: 12_000, fees: 5 }, average("Southwest"))!.verdict).toBe("About even");
    expect(quickCheck(150, { points: 20_000, fees: 5 }, average("American"))!.verdict).toBe("Not worth it");
    expect(quickCheck(20, { points: 5_000, fees: 25 }, average("Frontier"))).toMatchObject({ verdict: "Not worth it", fairPoints: 0 });
    expect(quickCheck(0, { points: 5_000, fees: 0 }, 1)).toBeUndefined();
  });
});

describe("matching names", () => {
  it("recognises airlines and hotel brands", () => {
    expect(airlineName("Delta")).toBe("Delta");
    expect(airlineName("United Airlines")).toBe("United");
    expect(airlineName("JAL")).toBe("Japan Airlines");
    expect(airlineName("Frontier")).toBe("Frontier");
    expect(programsForAirline("Frontier")).toEqual(["chase-travel"]);
    expect(hotelProgram("Andaz Tokyo Toranomon Hills")).toBe("hyatt");
    expect(hotelProgram("DoubleTree by Hilton San Francisco")).toBe("hilton");
    expect(hotelProgram("Courtyard by Marriott Oakland")).toBe("marriott");
    expect(hotelProgram("Holiday Inn Express & Suites")).toBe("ihg");
    expect(hotelProgram("The Little Inn")).toBeUndefined();
  });
});

describe("points to money", () => {
  it("values an amount at every airline, most valuable first", () => {
    const rows = airlineValues(12_345);
    expect(rows).toHaveLength(PROGRAMS.filter((x) => x.kind === "air").length + QUICK_AIRLINES.filter((a) => !a.program).length);
    expect(rows[0]).toEqual({ name: "Alaska Atmos Rewards", average: 1.5, worth: 185.18 });
    expect(rows.find((r) => r.name === "Delta SkyMiles")!.worth).toBe(148.14);
    expect(rows.at(-1)).toEqual({ name: "Aeromexico Rewards", average: undefined, worth: undefined });
    expect(airlineValues(0)[0].worth).toBe(0);
  });
});
