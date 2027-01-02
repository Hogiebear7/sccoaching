// The guide's food lists: ranked by amount in a typical portion, only everyday foods from the allowlist, unknown never counted as zero.
import { describe, expect, it } from "vitest";

import { ALLOWLIST, buildAllSources, per100, resolveAllowlist, topSources } from "../../scripts/lib/nutrition-guide-sources.mjs";
import guideSources from "@/lib/nutrition-guide-sources.json";
import { buildGuide } from "@/lib/nutrition-guide";

const food = (name: string, extra: Record<string, unknown> = {}) => ({ name, proteinG: 1, carbsG: 1, fatG: 1, fiberG: 1, micros: {}, ...extra });

describe("nutrition guide sources", () => {
  const list = [
    { side: "plant", name: "A", label: "Lentils", grams: 150, portion: "150 g", food: food("A", { micros: { ironMg: 3 } }) },
    { side: "plant", name: "B", label: "Spinach", grams: 80, portion: "80 g", food: food("B", { micros: { ironMg: 2 } }) },
    { side: "plant", name: "C", label: "Unknown iron", grams: 100, portion: "100 g", food: food("C", { micros: {} }) },
    { side: "animal", name: "D", label: "Beef", grams: 100, portion: "100 g", food: food("D", { micros: { ironMg: 2.5 } }) },
  ];

  it("ranks by amount in one portion, per side, and keeps the portion label", () => {
    const out = topSources(list, "ironMg", { decimals: 1 });
    expect(out.plant.map((f: { name: string }) => f.name)).toEqual(["Lentils", "Spinach"]);
    expect(out.plant[0]).toMatchObject({ portion: "150 g", amount: 4.5 });
    expect(out.animal.map((f: { name: string }) => f.name)).toEqual(["Beef"]);
  });

  it("never treats an unknown figure as zero and drops foods below the minimum", () => {
    expect(per100(food("x"), "ironMg")).toBeUndefined();
    expect(topSources(list, "ironMg", { minAmount: 3 }).plant.map((f: { name: string }) => f.name)).toEqual(["Lentils"]);
    expect(topSources(list, "ironMg").plant.some((f: { name: string }) => f.name === "Unknown iron")).toBe(false);
  });

  it("stops loudly when an allowlisted food is missing from CoFID", () => {
    expect(() => resolveAllowlist([food("Other")], [{ side: "plant", name: "Nope", label: "Nope", grams: 10, portion: "10 g" }])).toThrow(/Not in CoFID: Nope/);
    expect(() => buildAllSources([], ALLOWLIST)).toThrow(/Not in CoFID/);
  });

  it("keeps the allowlist to everyday foods with sensible portions", () => {
    for (const a of ALLOWLIST) {
      expect(["plant", "animal"]).toContain(a.side);
      expect(a.grams).toBeGreaterThan(0);
      expect(a.grams).toBeLessThanOrEqual(250);
      expect(a.name).not.toMatch(/homemade|takeaway|retail|dried, raw|flour|stuffing|human|seaweed|liver/i);
    }
  });

  it("ships a generated file whose foods are all in the guide and carry no invented zero amounts", () => {
    expect(guideSources.version).toBe(1);
    const guide = buildGuide();
    expect(guide.find((e) => e.key === "ironMg")?.plant.length).toBeGreaterThan(3);
    for (const e of guide) for (const f of [...e.plant, ...e.animal]) {
      expect(f.amount).toBeGreaterThan(0);
      expect(f.portion.length).toBeGreaterThan(0);
    }
    expect(guide.find((e) => e.key === "vitaminB12Ug")?.plant.every((f) => /fortified|Quorn|Tempeh|Soya drink|Tofu/i.test(f.name) || f.amount < 1)).toBe(true);
  });
});
