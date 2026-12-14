import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import { createFixture, type IapFixture } from "../helpers/iap-fixture";

let f: IapFixture;
beforeEach(async () => {
  f = await createFixture();
});
afterEach(() => f.cleanup());

async function call(route: string, userId: string, body: unknown) {
  const mod = await import(`../../app/api/mobile/nutrition/${route}/route`);
  const req = new NextRequest(`http://localhost/api/mobile/nutrition/${route}`, { method: "POST", headers: { Cookie: f.cookie(userId) }, body: JSON.stringify(body) });
  return (await mod.POST(req)) as Response;
}

describe("editing a favourite", () => {
  it("changes it for its owner only", async () => {
    f.db.createFoodFavorite({ id: "fav1", userId: f.memberA.id, mealType: "snack", name: "Shake", calories: 100, proteinG: 20, carbsG: 4, fatG: 1, servingLabel: "1 scoop", servingGrams: 25, createdAt: "2026-12-01T00:00:00.000Z" });
    expect((await call("food/favorites/update", f.memberB.id, { id: "fav1", name: "Mine now" })).status).toBe(404);
    expect((await call("food/favorites/update", f.memberA.id, { id: "fav1", scale: 2, mealType: "lunch" })).status).toBe(200);
    expect(f.db.findFoodFavoriteById("fav1")).toMatchObject({ name: "Shake", calories: 200, proteinG: 40, servingGrams: 50, mealType: "lunch" });
  });
});

describe("adding the method to a saved recipe", () => {
  it("keeps the recipe and adds steps and times, for its owner only", async () => {
    f.db.saveRecipe({ id: "r1", userId: f.memberA.id, title: "Dahl", ingredients: [], notes: "Nice", source: "meal-suggest", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" });
    expect((await call("recipes/update", f.memberB.id, { id: "r1", steps: ["x"] })).status).toBe(404);
    expect((await call("recipes/update", f.memberA.id, { id: "r1", steps: ["Simmer."], prepMinutes: 5, cookMinutes: 25, nutrition: { calories: 1 } })).status).toBe(200);
    const saved = f.db.findRecipeById("r1")!;
    expect(saved).toMatchObject({ title: "Dahl", notes: "Nice", steps: ["Simmer."], prepMinutes: 5, cookMinutes: 25 });
    expect(saved.nutrition).toBeUndefined();
  });
});

describe("editing a saved recipe", () => {
  it("changes and clears parts, but never the name or ingredients to nothing", async () => {
    f.db.saveRecipe({ id: "r2", userId: f.memberA.id, title: "Soup", ingredients: [{ displayText: "Leeks", normalizedName: null, quantity: null, unit: null }], notes: "Old", source: "manual", steps: ["Boil."], prepMinutes: 5, cookMinutes: 20, createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z" });
    expect((await call("recipes/update", f.memberA.id, { id: "r2", title: " " })).status).toBe(400);
    expect((await call("recipes/update", f.memberA.id, { id: "r2", ingredients: [] })).status).toBe(400);
    const res = await call("recipes/update", f.memberA.id, { id: "r2", title: "Leek soup", ingredients: [{ displayText: "2 leeks" }], steps: [], notes: "", prepMinutes: 10, cookMinutes: null });
    expect(res.status).toBe(200);
    const saved = f.db.findRecipeById("r2")!;
    expect(saved).toMatchObject({ title: "Leek soup", notes: null, prepMinutes: 10 });
    expect(saved.ingredients[0].displayText).toBe("2 leeks");
    expect(saved.steps).toBeUndefined();
    expect(saved.cookMinutes).toBeUndefined();
  });
});
