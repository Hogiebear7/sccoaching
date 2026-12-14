import { describe, expect, it } from "vitest";

import { parseMealGuide, parseMealSuggestions } from "@/lib/ai";
import type { FoodEntryRecord } from "@/lib/db";
import { editFoodEntry } from "@/lib/nutrition-diary";

const entry: FoodEntryRecord = { id: "e1", userId: "u1", date: "2026-12-14", mealType: "lunch", name: "Oats", calories: 300, proteinG: 10, carbsG: 50, fatG: 6, fiberG: 4, sodiumMg: 100, quantity: 2, createdAt: "2026-12-14T12:00:00.000Z" };

describe("editing a logged food", () => {
  it("scales everything that depends on the amount", () => {
    const r = editFoodEntry(entry, { scale: 1.5 });
    expect(r.ok && r.value).toMatchObject({ calories: 450, proteinG: 15, carbsG: 75, fatG: 9, fiberG: 6, sodiumMg: 150, quantity: 3, id: "e1", createdAt: entry.createdAt });
  });

  it("changes the meal or a number and leaves the rest", () => {
    const r = editFoodEntry(entry, { mealType: "dinner", calories: 320 });
    expect(r.ok && r.value).toMatchObject({ mealType: "dinner", calories: 320, proteinG: 10 });
    expect(r.ok && "sugarG" in r.value).toBe(false); // unknown stays unknown
  });

  it("refuses nonsense", () => {
    for (const body of [{ scale: 0 }, { scale: 99 }, { calories: -1 }, { mealType: "brunch" }, { name: "  " }]) expect(editFoodEntry(entry, body).ok).toBe(false);
  });
});

describe("meal ideas and their steps", () => {
  it("reads the time, and leaves it empty when not given", () => {
    const [a, b] = parseMealSuggestions(JSON.stringify([{ title: "Omelette", estimatedMinutes: 12 }, { title: "Toast" }]));
    expect(a.estimatedMinutes).toBe(12);
    expect(b.estimatedMinutes).toBeNull();
  });

  it("reads a guide and refuses one with no steps", () => {
    expect(parseMealGuide('```json\n{"ingredients":["2 eggs"],"steps":["Beat the eggs."],"prepMinutes":3,"cookMinutes":5}\n```')).toEqual({ ingredients: ["2 eggs"], steps: ["Beat the eggs."], prepMinutes: 3, cookMinutes: 5, nutrition: null });
    expect(parseMealGuide('{"steps":["x"],"calories":430,"proteinG":14,"carbsG":88,"fatG":4}')?.nutrition).toEqual({ calories: 430, proteinG: 14, carbsG: 88, fatG: 4 });
    expect(parseMealGuide('{"ingredients":["2 eggs"],"steps":[]}')).toBeNull();
    expect(parseMealGuide("Sorry")).toBeNull();
  });
});
