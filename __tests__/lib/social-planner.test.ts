import { describe, expect, it } from "vitest";

import { checkPlannerInput, defaultPlanner } from "@/lib/social-planner";
import { isRealDate, isRealTime, itemsInMonth, monthGrid, planSummaryText, sortItems } from "@/lib/planner-shared";

describe("planner-shared", () => {
  it("lays January 2027 out Monday first with four leading blanks (1 Jan is a Friday)", () => {
    const weeks = monthGrid(2027, 0);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks[0].filter((d) => !d.inMonth)).toHaveLength(4);
    expect(weeks[0][4]).toMatchObject({ date: "2027-01-01", inMonth: true });
    expect(weeks.flat().filter((d) => d.inMonth)).toHaveLength(31);
  });

  it("handles a month that starts on Monday without leading blanks (February 2027)", () => {
    const weeks = monthGrid(2027, 1);
    expect(weeks[0][0]).toMatchObject({ date: "2027-02-01", inMonth: true });
    expect(weeks).toHaveLength(4);
  });

  it("checks dates and times", () => {
    expect(isRealDate("2027-02-29")).toBe(false);
    expect(isRealDate("2028-02-29")).toBe(true);
    expect(isRealDate("2027-1-1")).toBe(false);
    expect(isRealTime("")).toBe(true);
    expect(isRealTime("19:00")).toBe(true);
    expect(isRealTime("24:00")).toBe(false);
  });

  it("sorts by date then time, and untimed first", () => {
    const base = defaultPlanner()[0];
    const a = { ...base, id: "a", date: "2027-03-01", time: "19:00", title: "b" };
    const b = { ...base, id: "b", date: "2027-03-01", time: "", title: "a" };
    const c = { ...base, id: "c", date: "2027-02-28", time: "23:00", title: "c" };
    expect(sortItems([a, b, c]).map((i) => i.id)).toEqual(["c", "b", "a"]);
  });
});

describe("starting list", () => {
  const list = defaultPlanner();

  it("has unique ids and only valid dates, times and values", () => {
    expect(new Set(list.map((i) => i.id)).size).toBe(list.length);
    for (const i of list) {
      expect(isRealDate(i.date)).toBe(true);
      expect(isRealTime(i.time)).toBe(true);
      expect(checkPlannerInput(i).ok).toBe(true);
    }
  });

  it("holds the seven January posts that are already scheduled in Meta", () => {
    const scheduled = itemsInMonth(list, 2027, 0).filter((i) => i.kind === "post" && i.status === "scheduled");
    expect(scheduled.map((i) => i.date)).toEqual(["2027-01-01", "2027-01-04", "2027-01-06", "2027-01-08", "2027-01-10", "2027-01-11", "2027-01-25"]);
  });

  it("never mentions the old offers or em dashes", () => {
    const text = JSON.stringify(list);
    expect(text).not.toMatch(/160|31 Jan|3-class/);
    expect(text).not.toContain("\u2014");
  });
});

describe("checkPlannerInput", () => {
  const ok = { kind: "post", title: "Over 50s", date: "2027-01-17", time: "19:00", format: "carousel", status: "idea" };

  it("accepts a good post", () => {
    expect(checkPlannerInput(ok)).toMatchObject({ ok: true, value: { kind: "post", title: "Over 50s", format: "carousel", status: "idea" } });
  });

  it("refuses an empty title, a fake date and a bad time", () => {
    expect(checkPlannerInput({ ...ok, title: "  " })).toMatchObject({ ok: false });
    expect(checkPlannerInput({ ...ok, date: "2027-02-30" })).toMatchObject({ ok: false });
    expect(checkPlannerInput({ ...ok, time: "7pm" })).toMatchObject({ ok: false });
  });

  it("falls back to safe values for unknown format, status and kind", () => {
    const r = checkPlannerInput({ ...ok, format: "tiktok", status: "live", kind: "other" });
    expect(r).toMatchObject({ ok: true, value: { kind: "post", format: "single", status: "idea" } });
  });

  it("refuses a caption over 2,200 characters", () => {
    expect(checkPlannerInput({ ...ok, caption: "x".repeat(2201) })).toMatchObject({ ok: false });
  });
});

describe("planSummaryText", () => {
  it("lists what is coming up and counts what is waiting", () => {
    const text = planSummaryText(defaultPlanner(), "2027-01-01", 30);
    expect(text).toContain("POST (Single picture, Scheduled) Day one. Not day one hundred.");
    expect(text).toContain("Waiting for approval:");
    expect(text).not.toContain("2027-03-");
  });
});

describe("key dates for 2027", () => {
  const dates = defaultPlanner().filter((i) => i.kind === "date");
  const dayOf = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay(); // 0 = Sunday

  it("has at least one key date in every month of 2027", () => {
    for (let m = 1; m <= 12; m++) {
      const prefix = `2027-${String(m).padStart(2, "0")}`;
      expect(dates.some((d) => d.date.startsWith(prefix)), prefix).toBe(true);
    }
  });

  it("puts the moving dates on the right weekday", () => {
    const at = (title: string) => dates.find((d) => d.title.startsWith(title))!.date;
    expect(dayOf(at("Good Friday"))).toBe(5);
    expect(dayOf(at("Easter Sunday"))).toBe(0);
    expect(dayOf(at("Easter Monday"))).toBe(1);
    expect(dayOf(at("Mother's Day"))).toBe(0);
    expect(dayOf(at("Father's Day"))).toBe(0);
    expect(dayOf(at("Black Friday"))).toBe(5);
    expect(dayOf(at("Blue Monday"))).toBe(1);
    expect(dayOf(at("Pancake Tuesday"))).toBe(2);
    expect(dayOf(at("May bank holiday"))).toBe(1);
    expect(dayOf(at("June bank holiday"))).toBe(1);
    expect(dayOf(at("August bank holiday"))).toBe(1);
    expect(dayOf(at("October bank holiday"))).toBe(1);
  });

  it("has a post planned for each of the four weekly slots through January", () => {
    const jan = defaultPlanner().filter((i) => i.kind === "post" && i.date.startsWith("2027-01"));
    for (const d of ["2027-01-03", "2027-01-18", "2027-01-24", "2027-01-31"]) expect(jan.some((p) => p.date === d), d).toBe(true);
  });
});
