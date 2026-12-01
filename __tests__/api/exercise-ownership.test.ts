// Everyone can see every exercise; only the gym that added one (and S&C) can change it. The shared Supabase library is S&C's to manage.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createFixture, GYM_B, type IapFixture } from "../helpers/iap-fixture";

const T = "2026-01-01T00:00:00.000Z";
let fx: IapFixture;

function post(url: string, userId: string, body: unknown) {
  return new NextRequest(`http://localhost${url}`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: fx.cookie(userId) }, body: JSON.stringify(body) });
}

async function save(userId: string, body: Record<string, unknown>) {
  const { POST } = await import("@/app/api/staff/exercises/route");
  return POST(post("/api/staff/exercises", userId, body));
}

beforeEach(async () => {
  fx = await createFixture();
  fx.db.createGym({
    id: GYM_B, slug: "gym-b", name: "Gym B", tagline: null, description: null, ownerUserId: fx.adminB.id, contactEmail: "b@example.test", contactPhone: null,
    addressLine: "", latitude: null, longitude: null, status: "active", createdAt: T, updatedAt: T,
  });
});
afterEach(() => fx.cleanup());

describe("who may change an exercise", () => {
  it("stamps a new exercise with the gym that added it, and everyone can still see it", async () => {
    expect((await save(fx.adminB.id, { name: "Gym B Sled Push", section: "lower_push" })).status).toBe(200);
    expect((await save(fx.adminA.id, { name: "S&C Box Jump", section: "lower_push" })).status).toBe(200);
    const all = fx.db.findExercises();
    expect(all.find((e) => e.name === "Gym B Sled Push")?.gymId).toBe(GYM_B);
    expect(all.find((e) => e.name === "S&C Box Jump")?.gymId ?? null).toBeNull();
    expect(all.map((e) => e.name)).toEqual(expect.arrayContaining(["Gym B Sled Push", "S&C Box Jump"]));
  });

  it("a gym can change and delete its own, but not S&C's", async () => {
    await save(fx.adminB.id, { name: "Gym B Sled Push", section: "lower_push" });
    await save(fx.adminA.id, { name: "S&C Box Jump", section: "lower_push" });
    const own = fx.db.findExercises().find((e) => e.name === "Gym B Sled Push")!;
    const sc = fx.db.findExercises().find((e) => e.name === "S&C Box Jump")!;

    expect((await save(fx.adminB.id, { id: own.id, name: "Gym B Sled Push v2", section: "lower_push" })).status).toBe(200);
    const refused = await save(fx.adminB.id, { id: sc.id, name: "Hacked", section: "lower_push" });
    expect(refused.status).toBe(403);
    expect(fx.db.findExerciseById(sc.id)?.name).toBe("S&C Box Jump");

    const { POST: del } = await import("@/app/api/staff/exercises/delete/route");
    expect((await del(post("/api/staff/exercises/delete", fx.adminB.id, { id: sc.id }))).status).toBe(403);
    expect(fx.db.findExerciseById(sc.id)).toBeDefined();
    expect((await del(post("/api/staff/exercises/delete", fx.adminB.id, { id: own.id }))).status).toBe(200);
  });

  it("S&C's own staff can change and delete any exercise, including another gym's", async () => {
    await save(fx.adminB.id, { name: "Gym B Sled Push", section: "lower_push" });
    const own = fx.db.findExercises().find((e) => e.name === "Gym B Sled Push")!;
    expect((await save(fx.adminA.id, { id: own.id, name: "Sled Push", section: "lower_push" })).status).toBe(200);
    expect(fx.db.findExerciseById(own.id)?.gymId).toBe(GYM_B); // an edit never changes who owns it
    const { POST: del } = await import("@/app/api/staff/exercises/delete/route");
    expect((await del(post("/api/staff/exercises/delete", fx.adminA.id, { id: own.id }))).status).toBe(200);
  });

  it("bulk delete only removes what the gym may change", async () => {
    await save(fx.adminB.id, { name: "Gym B Sled Push", section: "lower_push" });
    await save(fx.adminA.id, { name: "S&C Box Jump", section: "lower_push" });
    const ids = fx.db.findExercises().map((e) => e.id);
    const { POST: bulk } = await import("@/app/api/staff/exercises/bulk-delete/route");
    const res = await bulk(post("/api/staff/exercises/bulk-delete", fx.adminB.id, { ids }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.deletedCount).toBe(1);
    expect(json.skippedCount).toBe(ids.length - 1);
    expect(fx.db.findExercises().some((e) => e.name === "S&C Box Jump")).toBe(true);
    expect(fx.db.findExercises().some((e) => e.name === "Gym B Sled Push")).toBe(false);
  });
});

describe("the shared exercise library", () => {
  it("is not editable by a tenant gym's staff", async () => {
    const { PATCH, DELETE } = await import("@/app/api/staff/exercise-library/[id]/route");
    const ctx = { params: Promise.resolve({ id: "any-id" }) };
    const patch = await PATCH(new NextRequest("http://localhost/api/staff/exercise-library/any-id", { method: "PATCH", headers: { "Content-Type": "application/json", Cookie: fx.cookie(fx.adminB.id) }, body: JSON.stringify({ name: "x" }) }), ctx);
    expect(patch.status).toBe(403);
    expect((await patch.json()).message).toMatch(/managed by S&C/);
    const del = await DELETE(new NextRequest("http://localhost/api/staff/exercise-library/any-id", { method: "DELETE", headers: { Cookie: fx.cookie(fx.adminB.id) } }), ctx);
    expect(del.status).toBe(403);
  });
});
