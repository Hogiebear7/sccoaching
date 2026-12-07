// Dishes (lib/dishes.ts): the rules for adding up a dish, partial vitamins and minerals, servings in steps of 0.25, tags and the scaler. Pure functions, no datastore.
import { describe, expect, it } from "vitest";

import {
  dishTotals,
  normaliseServings,
  parseIngredients,
  parseTags,
  perServing,
  scaleIngredients,
  withAutomaticTags,
  type DishIngredient,
} from "@/lib/dishes";

let n = 0;
const id = () => `i${++n}`;
const ing = (over: Partial<DishIngredient> & { cal?: number }): DishIngredient => ({
  id: id(),
  name: "Food",
  foodId: null,
  grams: 100,
  nutrition100g: { calories: over.cal ?? 100, proteinG: 10, carbsG: 20, fatG: 5 },
  ...over,
});

describe("adding up a dish", () => {
  it("scales each ingredient by its grams and sums calories and macros", () => {
    const t = dishTotals([ing({ grams: 200, cal: 150 }), ing({ grams: 50, cal: 100 })]);
    expect(t.calories).toBe(350); // 300 + 50
    expect(t.proteinG).toBe(25); // 20 + 5
    expect(t.carbsG).toBe(50);
    expect(t.fatG).toBe(12.5);
  });

  it("an empty dish adds up to zero, with nothing marked partial", () => {
    const t = dishTotals([]);
    expect(t.calories).toBe(0);
    expect(t.partialKeys).toEqual([]);
    expect(t.micros).toEqual({});
  });

  it("a nutrient only some ingredients list is a minimum and is marked partial, never presented as complete", () => {
    const withFibre = ing({ grams: 100 });
    withFibre.nutrition100g.fiberG = 4;
    const without = ing({ grams: 100 });
    const t = dishTotals([withFibre, without]);
    expect(t.fiberG).toBe(4);
    expect(t.partialKeys).toContain("fiberG");
  });

  it("a nutrient no ingredient lists is left out entirely (unknown is never zero)", () => {
    const t = dishTotals([ing({}), ing({})]);
    expect(t.fiberG).toBeUndefined();
    expect(t.sodiumMg).toBeUndefined();
    expect(Object.keys(t.micros)).toEqual([]);
  });

  it("vitamins and minerals are summed from the ingredients that list them and marked partial when others do not", () => {
    const a = ing({ grams: 200 });
    a.nutrition100g.micros = { ironMg: 1.5 } as never;
    const b = ing({ grams: 100 });
    const t = dishTotals([a, b]);
    expect((t.micros as Record<string, number>).ironMg).toBeCloseTo(3, 5);
    expect(t.partialKeys).toContain("ironMg");
    // When every ingredient lists it, it is complete.
    const c = ing({ grams: 100 });
    c.nutrition100g.micros = { ironMg: 1 } as never;
    expect(dishTotals([a, c]).partialKeys).not.toContain("ironMg");
  });

  it("one serving is the whole dish divided by the servings", () => {
    const whole = dishTotals([ing({ grams: 400, cal: 100 })]); // 400 cal
    expect(perServing(whole, 4).calories).toBe(100);
    expect(perServing(whole, 0.5).calories).toBe(800);
  });
});

describe("servings move in steps of 0.25", () => {
  it("rounds to the nearest 0.25 and stays inside 0.25 to 100", () => {
    expect(normaliseServings(1)).toBe(1);
    expect(normaliseServings(1.1)).toBe(1);
    expect(normaliseServings(1.2)).toBe(1.25);
    expect(normaliseServings(0.01)).toBe(0.25);
    expect(normaliseServings(250)).toBe(1); // out of range: the fallback
    expect(normaliseServings("two")).toBe(1);
    expect(normaliseServings(99.9)).toBe(100);
  });
});

describe("reading ingredients from a request", () => {
  it("accepts a good ingredient, generates an id, and rejects a bad one", () => {
    const ok = parseIngredients([{ name: " Pasta ", grams: 80, nutrition100g: { calories: 350, proteinG: 12, carbsG: 70, fatG: 2 } }], id);
    expect(ok).toHaveLength(1);
    expect(ok![0]).toMatchObject({ name: "Pasta", grams: 80, foodId: null });
    expect(ok![0].id).toBeTruthy();
    expect(parseIngredients([{ name: "", grams: 80, nutrition100g: { calories: 1, proteinG: 1, carbsG: 1, fatG: 1 } }], id)).toBeNull();
    expect(parseIngredients([{ name: "x", grams: 0, nutrition100g: { calories: 1, proteinG: 1, carbsG: 1, fatG: 1 } }], id)).toBeNull();
    expect(parseIngredients([{ name: "x", grams: 5, nutrition100g: { calories: -1, proteinG: 1, carbsG: 1, fatG: 1 } }], id)).toBeNull();
    expect(parseIngredients("nope", id)).toBeNull();
  });

  it("keeps only known optional nutrients and drops invented ones", () => {
    const r = parseIngredients([{ name: "x", grams: 5, nutrition100g: { calories: 1, proteinG: 1, carbsG: 1, fatG: 1, fiberG: 3, bogus: 9, micros: { ironMg: 2, nonsense: 5 } } }], id)!;
    expect(r[0].nutrition100g.fiberG).toBe(3);
    expect(JSON.stringify(r[0].nutrition100g)).not.toContain("bogus");
    expect(JSON.stringify(r[0].nutrition100g.micros)).not.toContain("nonsense");
  });
});

describe("tags", () => {
  it("keeps only the fixed pick-list values, once each", () => {
    expect(parseTags({ meal: ["breakfast", "breakfast", "brunch"], type: ["mains", "x"], diet: ["vegan"], collections: ["budget-friendly", "nope"] })).toEqual({
      meal: ["breakfast"],
      type: ["mains"],
      diet: ["vegan"],
      collections: ["budget-friendly"],
    });
    expect(parseTags(undefined)).toEqual({ meal: [], type: [], diet: [], collections: [] });
  });

  it("adds quick and easy by itself at 30 minutes or less, and not above", () => {
    const base = parseTags({});
    expect(withAutomaticTags(base, 30).collections).toContain("quick-easy");
    expect(withAutomaticTags(base, 31).collections).not.toContain("quick-easy");
    expect(withAutomaticTags(base, null).collections).not.toContain("quick-easy");
    expect(withAutomaticTags(parseTags({ collections: ["quick-easy"] }), 10).collections).toEqual(["quick-easy"]);
  });
});

describe("the serving scaler", () => {
  it("scales grams with the servings and leaves the per-100 g nutrition alone", () => {
    const base = [ing({ grams: 200 })];
    const doubled = scaleIngredients(base, 2, 4);
    expect(doubled[0].grams).toBe(400);
    expect(doubled[0].nutrition100g).toEqual(base[0].nutrition100g);
    expect(scaleIngredients(base, 2, 1)[0].grams).toBe(100);
  });
});
