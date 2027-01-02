// The nutrition guide: every tracked nutrient and macro has an entry with honest vegan wording, and no food list is ever invented.
import { describe, expect, it } from "vitest";

import { MICRO_KEYS } from "@/lib/micronutrients";
import { buildGuide, findGuideEntry, GUIDE_DISCLAIMER } from "@/lib/nutrition-guide";

describe("nutrition guide", () => {
  const guide = buildGuide();

  it("covers four macros and all fifteen tracked vitamins, minerals and omega-3, once each", () => {
    const keys = guide.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of ["protein", "carbohydrate", "fat", "fibre", ...MICRO_KEYS]) expect(keys).toContain(k);
    expect(guide).toHaveLength(19);
  });

  it("gives every entry plain wording, a reference amount and a vegan note", () => {
    for (const e of guide) {
      expect(e.whatItDoes.length).toBeGreaterThan(20);
      expect(e.reference.length).toBeGreaterThan(10);
      expect(e.veganNote.length).toBeGreaterThan(20);
      expect(e.takeCare.length).toBeGreaterThan(5);
      expect(["easy", "plan", "supplement"]).toContain(e.veganEase);
    }
  });

  it("says plainly that B12 and vitamin D need a fortified food or supplement, and never calls them easy", () => {
    expect(findGuideEntry("vitaminB12Ug")?.veganEase).toBe("supplement");
    expect(findGuideEntry("vitaminB12Ug")?.veganNote).toMatch(/fortified/i);
    expect(findGuideEntry("vitaminDUg")?.veganEase).toBe("supplement");
    expect(findGuideEntry("iodineUg")?.veganEase).not.toBe("easy");
  });

  it("uses the tracked unit for each micronutrient and never shows a food that has no amount", () => {
    expect(findGuideEntry("ironMg")?.unit).toBe("mg");
    expect(findGuideEntry("vitaminB12Ug")?.unit).toBe("µg");
    expect(findGuideEntry("omega3G")?.unit).toBe("g");
    for (const e of guide) for (const f of [...e.plant, ...e.animal]) expect(f.amount).toBeGreaterThan(0);
  });

  it("carries the general-guidance disclaimer", () => {
    expect(GUIDE_DISCLAIMER).toMatch(/General guidance only/);
    expect(GUIDE_DISCLAIMER).toMatch(/GP or a dietitian/);
  });
});
