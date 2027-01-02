// Monthly social figures on a real temporary datastore: each gym's own, never another's; a re-save replaces; an empty save clears; other months and gyms are untouched.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createFixture, type IapFixture } from "../helpers/iap-fixture";

let fx: IapFixture;
let managerA: string;
let managerB: string;

async function post(userId: string, body: unknown) {
  const mod = await import("@/app/api/staff/social-update/route");
  return mod.POST(new NextRequest("http://localhost/api/staff/social-update", { method: "POST", headers: { "Content-Type": "application/json", Cookie: fx.cookie(userId) }, body: JSON.stringify(body) }));
}

beforeEach(async () => {
  fx = await createFixture();
  managerA = fx.db.createUserWithRole("a@example.test", "x", "admin_manager", "gym-a").id;
  managerB = fx.db.createUserWithRole("b@example.test", "x", "admin_manager", "gym-b").id;
});
afterEach(() => fx.cleanup());

describe("social update datastore", () => {
  it("keeps each gym's figures separate, replaces on re-save, and clears on empty", async () => {
    const db = await import("@/lib/db");
    expect((await post(managerA, { month: "2026-10", posts: 5, reach: 100 })).status).toBe(200);
    expect((await post(managerB, { month: "2026-10", posts: 9 })).status).toBe(200);
    expect((await post(managerA, { month: "2026-09", posts: 1 })).status).toBe(200);
    expect(db.findSocialUpdate("gym-a", "2026-10")).toMatchObject({ posts: 5, reach: 100, gymId: "gym-a" });
    expect(db.findSocialUpdate("gym-b", "2026-10")).toMatchObject({ posts: 9, reach: null });
    expect(db.findSocialUpdate(null, "2026-10")).toBeUndefined();

    await post(managerA, { month: "2026-10", posts: 6 });
    expect(db.findSocialUpdate("gym-a", "2026-10")).toMatchObject({ posts: 6, reach: null });

    await post(managerA, { month: "2026-10" });
    expect(db.findSocialUpdate("gym-a", "2026-10")).toBeUndefined();
    expect(db.findSocialUpdate("gym-a", "2026-09")).toMatchObject({ posts: 1 });
    expect(db.findSocialUpdate("gym-b", "2026-10")).toMatchObject({ posts: 9 });
  });
});
