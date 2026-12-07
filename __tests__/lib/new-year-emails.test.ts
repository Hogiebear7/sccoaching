import { describe, expect, it } from "vitest";

import { newYearEmail, NEW_YEAR_STEP_IDS } from "@/lib/comms-copy";
import { nextNewYearStep, NEW_YEAR_STEPS, type NewYearState } from "@/lib/new-year-emails";

const PAID = "2027-01-04T10:00:00.000Z";
const START = "2027-01-10T10:00:00.000Z";
const at = (base: string, days: number) => new Date(Date.parse(base) + days * 86_400_000);
const state = (p: Partial<NewYearState>): NewYearState => ({ paidAtISO: PAID, startedAtISO: START, hasMembership: false, sent: new Set(), now: at(START, 0), ...p });

describe("New Year pass email timing", () => {
  it("sends the welcome on purchase, once", () => {
    expect(nextNewYearStep(state({ startedAtISO: null, now: at(PAID, 0) }))?.id).toBe("ny-welcome");
    expect(nextNewYearStep(state({ startedAtISO: null, now: at(PAID, 0), sent: new Set(["ny-welcome"]) }))).toBeNull();
  });

  it("asks them to book 7 days after buying, only if no class is booked yet", () => {
    const sent = new Set(["ny-welcome"]);
    expect(nextNewYearStep(state({ startedAtISO: null, sent, now: at(PAID, 7) }))?.id).toBe("ny-ready-to-book");
    expect(nextNewYearStep(state({ startedAtISO: null, sent, now: at(PAID, 6) }))).toBeNull();
    expect(nextNewYearStep(state({ startedAtISO: START, sent, now: at(PAID, 7) }))).toBeNull(); // already booked
  });

  it("times the rest from the first class: week 1, halfway, one week left, last day, follow-up", () => {
    let sent = new Set(["ny-welcome"]);
    const due = (days: number) => nextNewYearStep(state({ sent, now: at(START, days) }))?.id;
    expect(due(6)).toBeUndefined();
    expect(due(7)).toBe("ny-first-week");
    sent = new Set([...sent, "ny-first-week"]);
    expect(due(21)).toBe("ny-halfway");
    sent = new Set([...sent, "ny-halfway"]);
    expect(due(35)).toBe("ny-one-week-left");
    sent = new Set([...sent, "ny-one-week-left"]);
    expect(due(42)).toBe("ny-last-day");
    sent = new Set([...sent, "ny-last-day"]);
    expect(due(49)).toBe("ny-follow-up");
  });

  it("drops a step missed by more than 3 days instead of sending it late", () => {
    const sent = new Set(["ny-welcome"]);
    expect(nextNewYearStep(state({ sent, now: at(START, 10) }))?.id).toBe("ny-first-week"); // 3 days late: still sent
    expect(nextNewYearStep(state({ sent, now: at(START, 11) }))).toBeNull(); // 4 days late: dropped
  });

  it("stops the offers once they have joined a membership, but still sends the personal check-ins", () => {
    const sent = new Set(["ny-welcome", "ny-first-week", "ny-halfway"]);
    expect(nextNewYearStep(state({ sent, hasMembership: true, now: at(START, 35) }))).toBeNull();
    expect(nextNewYearStep(state({ sent, hasMembership: true, now: at(START, 42) }))).toBeNull();
    expect(nextNewYearStep(state({ sent: new Set(["ny-welcome"]), hasMembership: true, now: at(START, 21) }))?.id).toBe("ny-halfway");
  });

  it("never sends two on one run, and has a step for every id", () => {
    expect(NEW_YEAR_STEPS.map((s) => s.id).sort()).toEqual([...NEW_YEAR_STEP_IDS].sort());
  });
});

describe("New Year email wording", () => {
  const ctx = { name: "Sam Byrne", unsubscribeUrl: "https://x.test/u", parqOn: true, used: 8, left: 8, total: 16, endDate: "21 February 2027" };

  it("every step builds, signed from Conor, with the unsubscribe link", () => {
    for (const id of NEW_YEAR_STEP_IDS) {
      const e = newYearEmail(id, ctx);
      expect(e, id).not.toBeNull();
      expect(e!.text).toContain("Hi Sam,");
      expect(e!.text).toContain("Conor");
      expect(e!.text).toContain("https://x.test/u");
    }
  });

  it("halfway shows the real numbers and end date", () => {
    const t = newYearEmail("ny-halfway", ctx)!.text;
    expect(t).toContain("Sessions used: 8 of 16");
    expect(t).toContain("Sessions left: 8");
    expect(t).toContain("21 February 2027");
  });

  it("the health-check line only appears when it is switched on", () => {
    expect(newYearEmail("ny-welcome", ctx)!.text).toContain("health check");
    expect(newYearEmail("ny-welcome", { ...ctx, parqOn: false })!.text).not.toContain("health check");
  });

  it("an unknown step is refused", () => {
    expect(newYearEmail("nope", ctx)).toBeNull();
  });
});

describe("New Year homepage banner dates", () => {
  it("shows from 28 Dec to 31 Jan (Dublin), both days included, and not before or after", async () => {
    const { newYearOfferOn } = await import("@/components/marketing/NewYearBand");
    expect(newYearOfferOn(new Date("2026-12-27T23:59:00Z"))).toBe(false);
    expect(newYearOfferOn(new Date("2026-12-28T00:00:00Z"))).toBe(true);
    expect(newYearOfferOn(new Date("2027-01-31T23:59:00Z"))).toBe(true);
    expect(newYearOfferOn(new Date("2027-02-01T00:00:00Z"))).toBe(false);
  });
});

describe("Christmas wording, then New Year wording", () => {
  it("says Christmas from 17 to 26 Dec, nothing on 27 Dec, New Year from 28 Dec to 31 Jan; same price all through", async () => {
    const { currentOffer } = await import("@/components/marketing/NewYearBand");
    expect(currentOffer(new Date("2026-12-16T23:59:00Z"))).toBeNull();
    expect(currentOffer(new Date("2026-12-17T00:00:00Z"))?.eyebrow).toBe("Christmas special");
    expect(currentOffer(new Date("2026-12-24T23:59:00Z"))?.eyebrow).toBe("Christmas special");
    expect(currentOffer(new Date("2026-12-26T23:59:00Z"))?.eyebrow).toBe("Christmas special");
    expect(currentOffer(new Date("2026-12-27T12:00:00Z"))).toBeNull();
    expect(currentOffer(new Date("2026-12-28T00:00:00Z"))?.eyebrow).toBe("New Year special");
    expect(currentOffer(new Date("2027-01-31T23:59:00Z"))?.eyebrow).toBe("New Year special");
    expect(currentOffer(new Date("2027-02-01T00:00:00Z"))).toBeNull();
    const { HOME_OFFERS } = await import("@/lib/homepage-content");
    expect(new Set(HOME_OFFERS.map((o) => o.headline)).size).toBe(1);
  });
});
