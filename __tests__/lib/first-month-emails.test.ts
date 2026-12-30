import { describe, expect, it } from "vitest";

import { firstMonthEmail, FIRST_MONTH_STEP_IDS } from "@/lib/comms-copy";
import { FIRST_MONTH_STEPS, nextFirstMonthStep } from "@/lib/first-month-emails";
import { isFirstMonthPackage, isNewYearPackage, type NewYearState } from "@/lib/new-year-emails";

const PAID = "2027-01-04T10:00:00.000Z";
const START = "2027-01-10T10:00:00.000Z";
const at = (base: string, days: number) => new Date(Date.parse(base) + days * 86_400_000);
const state = (p: Partial<NewYearState>): NewYearState => ({ paidAtISO: PAID, startedAtISO: START, hasMembership: false, sent: new Set(), now: at(START, 0), ...p });
const next = (s: NewYearState) => nextFirstMonthStep({ ...s, total: 30, left: 20, endISO: null });

describe("which pass gets which emails", () => {
  it("a one-month new-people pass is the first month; a 6-week one is the New Year pass; never both", () => {
    const month = { passStartsAtFirstSession: true, newMembersOnly: true, passValidityDays: 30 };
    const sixWeeks = { passStartsAtFirstSession: true, newMembersOnly: true, passValidityDays: 42 };
    expect(isFirstMonthPackage(month)).toBe(true);
    expect(isNewYearPackage(month)).toBe(false);
    expect(isFirstMonthPackage(sixWeeks)).toBe(false);
    expect(isNewYearPackage(sixWeeks)).toBe(true);
  });

  it("a pass with no length set stays a New Year pass, and an ordinary pass gets neither", () => {
    expect(isNewYearPackage({ passStartsAtFirstSession: true, newMembersOnly: true })).toBe(true);
    expect(isFirstMonthPackage({ passStartsAtFirstSession: true, newMembersOnly: true })).toBe(false);
    expect(isFirstMonthPackage({ passValidityDays: 30 })).toBe(false);
    expect(isFirstMonthPackage(undefined)).toBe(false);
  });
});

describe("first-month email timing", () => {
  it("sends the welcome on purchase, once", () => {
    expect(next(state({ startedAtISO: null, now: at(PAID, 0) }))?.id).toBe("fm-welcome");
    expect(next(state({ startedAtISO: null, now: at(PAID, 0), sent: new Set(["fm-welcome"]) }))).toBeNull();
  });

  it("nudges to book after a week, only if they have not booked", () => {
    const sent = new Set(["fm-welcome"]);
    expect(next(state({ startedAtISO: null, sent, now: at(PAID, 7) }))?.id).toBe("fm-ready-to-book");
    expect(next(state({ startedAtISO: START, sent, now: at(PAID, 7) }))).toBeNull();
  });

  it("then follows the month from the first class: week 1, halfway, one week left, last day, follow-up", () => {
    const sent = new Set<string>(["fm-welcome", "fm-ready-to-book"]);
    const due = (days: number) => next(state({ sent, now: at(START, days) }))?.id ?? null;
    expect(due(6)).toBeNull();
    expect(due(7)).toBe("fm-first-week");
    sent.add("fm-first-week");
    expect(due(14)).toBe("fm-halfway");
    sent.add("fm-halfway");
    expect(due(21)).toBe("fm-one-week-left");
    sent.add("fm-one-week-left");
    expect(due(29)).toBe("fm-last-day");
    sent.add("fm-last-day");
    expect(due(36)).toBe("fm-follow-up");
  });

  it("stops the membership pushes once they have joined, but not the friendly ones", () => {
    const sent = new Set(["fm-welcome", "fm-ready-to-book", "fm-first-week", "fm-halfway"]);
    expect(next(state({ sent, hasMembership: true, now: at(START, 21) }))).toBeNull();
    expect(next(state({ sent: new Set(["fm-welcome"]), hasMembership: true, now: at(START, 14) }))?.id).toBe("fm-halfway");
  });

  it("has a step for every id", () => {
    expect(FIRST_MONTH_STEPS.map((s) => s.id).sort()).toEqual([...FIRST_MONTH_STEP_IDS].sort());
  });
});

describe("first-month email wording", () => {
  const ctx = { name: "Sam Byrne", unsubscribeUrl: "https://x.test/u", parqOn: true, used: 9, left: 21, total: 30, endDate: "9 February 2027" };

  it("every step builds, signed from Conor, with the unsubscribe link, and never mentions the 16-session pass", () => {
    for (const id of FIRST_MONTH_STEP_IDS) {
      const e = firstMonthEmail(id, ctx);
      expect(e, id).not.toBeNull();
      expect(e!.text).toContain("Hi Sam,");
      expect(e!.text).toContain("Conor");
      expect(e!.text).toContain("https://x.test/u");
      expect(e!.text).not.toMatch(/16 sessions|6 weeks|six weeks|New Year pass/);
    }
  });

  it("halfway and one-week-left show the real numbers and end date", () => {
    expect(firstMonthEmail("fm-halfway", ctx)!.text).toContain("Sessions so far: 9");
    expect(firstMonthEmail("fm-halfway", ctx)!.text).toContain("9 February 2027");
    expect(firstMonthEmail("fm-one-week-left", ctx)!.text).toContain("9 sessions");
  });

  it("the health-check line only appears when it is switched on", () => {
    expect(firstMonthEmail("fm-welcome", ctx)!.text).toContain("health check");
    expect(firstMonthEmail("fm-welcome", { ...ctx, parqOn: false })!.text).not.toContain("health check");
  });

  it("an unknown step is refused", () => {
    expect(firstMonthEmail("nope", ctx)).toBeNull();
  });
});
