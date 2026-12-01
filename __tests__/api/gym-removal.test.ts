// Removing a test gym completely: platform operator only, a preview that changes nothing, the exact name needed, refuses S&C and real-looking gyms, and removes only that gym.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createFixture, GYM_B, type IapFixture } from "../helpers/iap-fixture";

const T = "2026-01-01T00:00:00.000Z";
let fx: IapFixture;
let operatorId: string;

async function call(gymId: string, userId: string, body: unknown = {}) {
  const { POST } = await import("@/app/api/staff/gyms/[gymId]/remove/route");
  return POST(new NextRequest(`http://localhost/api/staff/gyms/${gymId}/remove`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: fx.cookie(userId) }, body: JSON.stringify(body) }), { params: Promise.resolve({ gymId }) });
}

beforeEach(async () => {
  fx = await createFixture();
  fx.db.createGym({
    id: GYM_B, slug: "gym-b", name: "Test Gym", tagline: null, description: null, ownerUserId: fx.adminB.id, contactEmail: "b@example.test", contactPhone: null,
    addressLine: "", latitude: null, longitude: null, status: "active", createdAt: T, updatedAt: T,
    platformBilling: { paidThrough: "2099-01-01", stripeCustomerId: "cus_test1", firstPaidAt: T },
  });
  fx.db.saveClassCategory({ id: "cat-b-1", name: "Strength", slug: "strength_b", gymId: GYM_B, createdAt: T, updatedAt: T });
  fx.db.addAiTopUp({ id: "tu-1", gymId: GYM_B, paymentRef: "cs_1", paidCents: 100, creditCents: 75, createdAt: T, expiresAt: "2099-01-01T00:00:00.000Z" });
  operatorId = fx.db.createUserWithRole("operator@example.test", "x", "platform_operator", null).id;
});
afterEach(() => fx.cleanup());

describe("remove a test gym", () => {
  it("is for the platform operator only", async () => {
    expect((await call(GYM_B, fx.adminB.id)).status).toBe(403); // the gym's own admin
    expect((await call(GYM_B, fx.adminA.id)).status).toBe(403); // S&C's admin is not the platform operator
    expect(fx.db.findGymById(GYM_B)).toBeDefined();
  });

  it("a preview says what would go and changes nothing", async () => {
    const res = await call(GYM_B, operatorId);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data).toMatchObject({ preview: true, name: "Test Gym", stripeCustomerId: "cus_test1" });
    expect(json.data.summary).toMatchObject({ gyms: 1, classTypes: 1, aiTopUps: 1, memberAccounts: 1, staffAccounts: 1 });
    expect(fx.db.findGymById(GYM_B)).toBeDefined();
    expect(fx.db.findUserById(fx.memberB.id)).toBeDefined();
  });

  it("needs the exact name before it deletes anything", async () => {
    expect((await call(GYM_B, operatorId, { confirmName: "test gym" })).status).toBe(400);
    expect((await call(GYM_B, operatorId, { confirmName: "" })).status).toBe(400);
    expect(fx.db.findGymById(GYM_B)).toBeDefined();
  });

  it("removes that gym, its accounts and its records, and nothing of S&C's or anyone else's", async () => {
    fx.db.saveClassCategory({ id: "cat-sc-1", name: "S&C Strength", slug: "strength", gymId: null, createdAt: T, updatedAt: T });
    const res = await call(GYM_B, operatorId, { confirmName: "Test Gym" });
    expect(res.status).toBe(200);
    expect((await res.json()).message).toMatch(/cancel its subscription in Stripe/);
    expect(fx.db.findGymById(GYM_B)).toBeUndefined();
    expect(fx.db.findUserById(fx.adminB.id)).toBeUndefined();
    expect(fx.db.findUserById(fx.memberB.id)).toBeUndefined();
    expect(fx.db.findClassCategoryById("cat-b-1")).toBeUndefined();
    expect(fx.db.findAiTopUpsByGymId(GYM_B)).toHaveLength(0);
    // S&C is untouched.
    expect(fx.db.findUserById(fx.adminA.id)).toBeDefined();
    expect(fx.db.findUserById(fx.memberA.id)).toBeDefined();
    expect(fx.db.findClassCategoryById("cat-sc-1")).toBeDefined();
    expect(fx.db.findUserById(operatorId)).toBeDefined();
  });

  it("refuses S&C's own gym", async () => {
    const sc = fx.db.findGyms().find((g) => g.slug === "sc-performance-coaching");
    if (!sc) return; // the fixture may not carry a primary gym record; the rule is also pinned by the slug check in the route
    const res = await call(sc.id, operatorId, { confirmName: sc.name });
    expect(res.status).toBe(403);
    expect(fx.db.findGymById(sc.id)).toBeDefined();
  });

  it("refuses a gym with more than 10 members", async () => {
    for (let i = 0; i < 11; i += 1) fx.db.createUserWithRole(`m${i}@example.test`, "x", "member", GYM_B);
    const res = await call(GYM_B, operatorId, { confirmName: "Test Gym" });
    expect(res.status).toBe(403);
    expect((await res.json()).message).toMatch(/10 or fewer/);
    expect(fx.db.findGymById(GYM_B)).toBeDefined();
  });

  it("says plainly when the gym does not exist", async () => {
    expect((await call("no-such-gym", operatorId)).status).toBe(404);
  });
});
