import { describe, expect, it } from "vitest";

import { firstMonthEmail, journeyEmail, tailoredBlocks } from "@/lib/comms-copy";
import { chooseHealthLine, type EmailAudience } from "@/lib/email-audience";

const NOW = new Date("2027-01-10T10:00:00Z");
const base = { gender: "Female", pregnant: false, birthDateISO: null, menopause: false, cycleTrackingEnabled: false, now: NOW };

describe("which health line a person gets", () => {
  it("women with nothing else selected are invited to the cycle tracker", () => {
    expect(chooseHealthLine(base)).toBe("cycle");
  });
  it("pregnancy, or a baby under 12 months, beats everything else", () => {
    expect(chooseHealthLine({ ...base, pregnant: true, menopause: true })).toBe("pregnancy");
    expect(chooseHealthLine({ ...base, birthDateISO: "2026-08-01" })).toBe("pregnancy");
    expect(chooseHealthLine({ ...base, birthDateISO: "2025-01-01" })).toBe("cycle");
  });
  it("menopause beats the cycle line", () => {
    expect(chooseHealthLine({ ...base, menopause: true })).toBe("menopause");
  });
  it("someone already using the tracker is not invited again, and men and others get no health line", () => {
    expect(chooseHealthLine({ ...base, cycleTrackingEnabled: true })).toBeNull();
    expect(chooseHealthLine({ ...base, gender: "Male" })).toBeNull();
    expect(chooseHealthLine({ ...base, gender: "Other" })).toBeNull();
  });
});

describe("the extra paragraphs", () => {
  const a = (p: Partial<EmailAudience>): EmailAudience => ({ goal: null, sport: null, health: null, ...p });
  const text = (blocks: { p?: string }[]) => blocks.map((b) => b.p).join(" ");

  it("no audience, or nothing to say, leaves the standard email", () => {
    expect(tailoredBlocks(undefined)).toEqual([]);
    expect(tailoredBlocks(a({}))).toEqual([]);
  });
  it("a goal line, then at most one health line, never saying the person is pregnant or on the menopause", () => {
    const blocks = tailoredBlocks(a({ goal: "Build Muscle", health: "pregnancy" }));
    expect(blocks).toHaveLength(2);
    expect(text(blocks)).toContain("General guidance only, not medical advice.");
    expect(text(blocks)).not.toMatch(/you are pregnant|you're pregnant|you are going through/i);
  });
  it("names the sport only when they gave one", () => {
    expect(text(tailoredBlocks(a({ goal: "Sports Performance", sport: "hockey" })))).toContain("play hockey");
    expect(text(tailoredBlocks(a({ goal: "Sports Performance" })))).toContain("which sport");
  });
  it("no em dashes, and the welcome emails carry the lines while a later email does not", () => {
    const aud = a({ goal: "Weight Loss", health: "cycle" });
    expect(text(tailoredBlocks(aud))).not.toContain("\u2014");
    const ctx = { name: "Sam Ryan", unsubscribeUrl: "https://x/u", parqOn: false, used: 0, left: 5, total: 5, endDate: "", audience: aud };
    expect(firstMonthEmail("fm-welcome", ctx)?.text).toContain("optional cycle tracker");
    expect(firstMonthEmail("fm-halfway", ctx)?.text).not.toContain("optional cycle tracker");
    expect(journeyEmail("gym-welcome", ctx)?.text).toContain("weight loss");
    expect(journeyEmail("gym-welcome", { ...ctx, audience: undefined })?.text).not.toContain("weight loss");
  });
});
