// Size-based pricing rules: the four bands, the price setting, and above all that removing members before the end of a period and adding them back afterwards cannot lower
// the band (the band for the next period comes from the highest count seen, not the count on renewal day).
import { describe, expect, it } from "vitest";

import { bandForCount, bandForNextPeriod, bandNotice, parseTenantPrices, recordMemberCount, startNewPeriod } from "@/lib/tenant-pricing";

const ids = (p: string) => ({ b50: `${p}50`, b100: `${p}100`, b150: `${p}150`, b300: `${p}300`, b500: `${p}500`, b501: `${p}501` });
const VALID = JSON.stringify({ month: ids("price_m"), year: ids("price_y") });

describe("bands", () => {
  it("up to 50, 51 to 100, 101 to 150, 151 to 300, 301 to 500, more than 500", () => {
    const at = (n: number) => bandForCount(n);
    expect([at(0), at(1), at(50)]).toEqual(["b50", "b50", "b50"]);
    expect([at(51), at(100)]).toEqual(["b100", "b100"]);
    expect([at(101), at(150)]).toEqual(["b150", "b150"]);
    expect([at(151), at(300)]).toEqual(["b300", "b300"]);
    expect([at(301), at(500)]).toEqual(["b500", "b500"]);
    expect([at(501), at(5000)]).toEqual(["b501", "b501"]);
  });
});

describe("the price setting", () => {
  it("needs all twelve Stripe price ids, in the right shape", () => {
    expect(parseTenantPrices(VALID)?.year.b300).toBe("price_y300");
    expect(parseTenantPrices(undefined)).toBeNull();
    expect(parseTenantPrices("not json")).toBeNull();
    expect(parseTenantPrices(JSON.stringify({ month: ids("price_m") }))).toBeNull();
    expect(parseTenantPrices(JSON.stringify({ month: ids("price_m"), year: { ...ids("price_y"), b500: "oops" } }))).toBeNull();
  });
});

describe("keeping a gym on the right band", () => {
  it("the peak only goes up within a period", () => {
    let hw = recordMemberCount(undefined, 48, "2026-12-01");
    hw = recordMemberCount(hw, 55, "2026-12-10");
    hw = recordMemberCount(hw, 55, "2026-12-11"); // held a second day, so it counts
    hw = recordMemberCount(hw, 30, "2026-12-29");
    expect(hw.peak).toBe(55);
    expect(hw.since).toBe("2026-12-01");
  });

  it("removing members just before renewal does not lower the next band", () => {
    let hw = recordMemberCount(undefined, 60, "2026-12-01"); // 60 members: band 51-100
    hw = recordMemberCount(hw, 60, "2026-12-02");
    hw = recordMemberCount(hw, 45, "2026-12-30"); // trims to 45 on the last day
    expect(bandForNextPeriod(hw, 45)).toBe("b100"); // still billed as 51-100
  });

  it("the band does come down when the whole period stayed lower", () => {
    const next = startNewPeriod(60, "2027-01-01");
    let hw = recordMemberCount(next, 44, "2027-01-15");
    hw = recordMemberCount(hw, 40, "2027-01-30");
    expect(hw.peak).toBe(60); // the period started at 60, so that is its peak
    const fresh = startNewPeriod(44, "2027-02-01");
    expect(bandForNextPeriod(recordMemberCount(fresh, 40, "2027-02-20"), 40)).toBe("b50");
  });

  it("a single busy day does not count, but the same number on the next day does", () => {
    let hw = recordMemberCount(startNewPeriod(40, "2026-12-01"), 40, "2026-12-02");
    hw = recordMemberCount(hw, 70, "2026-12-10"); // one day at 70
    hw = recordMemberCount(hw, 42, "2026-12-11"); // back down: only 42 held on both days, so the spike never counts as 70
    expect(hw.peak).toBe(42);
    expect(bandForNextPeriod(hw, 42)).toBe("b50");
    hw = recordMemberCount(hw, 70, "2026-12-12");
    hw = recordMemberCount(hw, 70, "2026-12-13"); // 70 two days running
    expect(hw.peak).toBe(70);
    expect(bandForNextPeriod(hw, 42)).toBe("b100");
  });

  it("running the daily job twice in one day cannot count one day as two", () => {
    let hw = recordMemberCount(startNewPeriod(40, "2026-12-01"), 40, "2026-12-02");
    hw = recordMemberCount(hw, 80, "2026-12-10");
    hw = recordMemberCount(hw, 80, "2026-12-10");
    expect(hw.peak).toBe(40);
  });

  it("the band goes up straight away when the live count is above the recorded peak", () => {
    expect(bandForNextPeriod({ peak: 48, since: "2026-12-01" }, 52)).toBe("b100");
  });
});

describe("plan notices", () => {
  it("approach at 90% of the limit, crossed above it, nothing for the top band", () => {
    expect(bandNotice("b50", 44)).toBeNull();
    expect(bandNotice("b50", 45)).toBe("approach");
    expect(bandNotice("b50", 50)).toBe("approach");
    expect(bandNotice("b50", 51)).toBe("crossed");
    expect(bandNotice("b100", 90)).toBe("approach");
    expect(bandNotice("b150", 135)).toBe("approach");
    expect(bandNotice("b150", 150)).toBe("approach");
    expect(bandNotice("b150", 151)).toBe("crossed");
    expect(bandNotice("b300", 270)).toBe("approach");
    expect(bandNotice("b500", 450)).toBe("approach");
    expect(bandNotice("b500", 501)).toBe("crossed");
    expect(bandNotice("b501", 5000)).toBeNull();
  });
});
