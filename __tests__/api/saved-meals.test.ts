import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import { createFixture, type IapFixture } from "../helpers/iap-fixture";

let f: IapFixture;
beforeEach(async () => {
  f = await createFixture();
});
afterEach(() => f.cleanup());

async function call(route: string, method: "GET" | "POST", userId: string | null, body?: unknown) {
  const mod = await import(`../../app/api/mobile/nutrition/${route}/route`);
  const req = new NextRequest(`http://localhost/api/mobile/nutrition/${route}`, {
    method,
    headers: userId ? { Cookie: f.cookie(userId) } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return (await mod[method](req)) as Response;
}

function entry(id: string, userId: string, name: string) {
  f.db.saveFoodEntry({ id, userId, date: "2026-12-01", mealType: "breakfast", name, calories: 200, proteinG: 10, carbsG: 20, fatG: 5, fiberG: 3, createdAt: "2026-12-01T08:00:00.000Z" });
}

describe("saved meals", () => {
  it("saves a meal from the diary and logs every food of it again", async () => {
    entry("e1", f.memberA.id, "Porridge");
    entry("e2", f.memberA.id, "Banana");
    const created = await call("saved-meals/create", "POST", f.memberA.id, { name: "Usual breakfast", entryIds: ["e1", "e2"] });
    expect(created.status).toBe(201);
    const id = (await created.json()).data.id;

    const logged = await call("saved-meals/log", "POST", f.memberA.id, { id, date: "2026-12-14", mealType: "lunch" });
    expect((await logged.json()).added).toBe(2);
    const today = f.db.findFoodEntriesByUserId(f.memberA.id).filter((e) => e.date === "2026-12-14");
    expect(today.map((e) => e.name).sort()).toEqual(["Banana", "Porridge"]);
    expect(today.every((e) => e.mealType === "lunch" && e.fiberG === 3)).toBe(true);
  });

  it("is private to the member who saved it", async () => {
    entry("e1", f.memberA.id, "Porridge");
    const stolen = await call("saved-meals/create", "POST", f.memberB.id, { name: "Not mine", entryIds: ["e1"] });
    expect(stolen.status).toBe(400);
    const created = await call("saved-meals/create", "POST", f.memberA.id, { name: "Mine", entryIds: ["e1"] });
    const id = (await created.json()).data.id;
    expect((await call("saved-meals/log", "POST", f.memberB.id, { id, date: "2026-12-14", mealType: "lunch" })).status).toBe(404);
    await call("saved-meals/delete", "POST", f.memberB.id, { id });
    expect(((await (await call("saved-meals", "GET", f.memberA.id)).json()).data as unknown[]).length).toBe(1);
    expect((await call("saved-meals", "GET", null)).status).toBe(401);
  });
});
