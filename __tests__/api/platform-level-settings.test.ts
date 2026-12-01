// A new gym is completely separate from S&C: the platform-wide settings, the background jobs and the shared food-catalog moderation belong to S&C's own staff and the platform operator.
// A gym's own admin gets a refusal; S&C's own admin still works.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createFixture, GYM_B, type IapFixture } from "../helpers/iap-fixture";

const T = "2026-01-01T00:00:00.000Z";
let fx: IapFixture;

function post(url: string, userId: string, body: unknown) {
  return new NextRequest(`http://localhost${url}`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: fx.cookie(userId) }, body: JSON.stringify(body) });
}
function get(url: string, userId: string) {
  return new NextRequest(`http://localhost${url}`, { method: "GET", headers: { Cookie: fx.cookie(userId) } });
}

beforeEach(async () => {
  fx = await createFixture();
  fx.db.createGym({
    id: GYM_B, slug: "gym-b", name: "Gym B", tagline: null, description: null, ownerUserId: fx.adminB.id, contactEmail: "b@example.test", contactPhone: null,
    addressLine: "", latitude: null, longitude: null, status: "active", createdAt: T, updatedAt: T,
  });
});
afterEach(() => fx.cleanup());

describe("platform-wide email settings", () => {
  it("refuses a tenant gym's admin and still lets S&C's own admin switch one", async () => {
    const { POST } = await import("@/app/api/staff/settings/emails/route");
    const type = fx.db.TRANSACTIONAL_EMAIL_TYPES[0];
    const refused = await POST(post("/api/staff/settings/emails", fx.adminB.id, { type, enabled: false }));
    expect(refused.status).toBe(403);
    expect((await refused.json()).message).toMatch(/platform team/);
    expect(fx.db.getTransactionalEmailSettings()[type]).not.toBe(false);

    const ok = await POST(post("/api/staff/settings/emails", fx.adminA.id, { type, enabled: false }));
    expect(ok.status).toBe(200);
    expect(fx.db.getTransactionalEmailSettings()[type]).toBe(false);
  });
});

describe("platform-wide readiness alert setting", () => {
  it("refuses a tenant gym's admin and still lets S&C's own admin change it", async () => {
    const { POST } = await import("@/app/api/staff/settings/readiness-alert/route");
    const before = fx.db.getReadinessAlertSettings();
    const refused = await POST(post("/api/staff/settings/readiness-alert", fx.adminB.id, { enabled: !before.enabled, threshold: 33 }));
    expect(refused.status).toBe(403);
    expect(fx.db.getReadinessAlertSettings()).toEqual(before);

    const ok = await POST(post("/api/staff/settings/readiness-alert", fx.adminA.id, { enabled: true, threshold: 33 }));
    expect(ok.status).toBe(200);
    expect(fx.db.getReadinessAlertSettings()).toEqual({ enabled: true, threshold: 33 });
  });
});

describe("the shared food catalog queue", () => {
  it("is not reachable by a tenant gym's admin, from the app routes", async () => {
    const submissions = await import("@/app/api/mobile/staff/nutrition/submissions/route");
    const moderation = await import("@/app/api/mobile/staff/nutrition/moderation/route");
    expect((await submissions.GET(get("/api/mobile/staff/nutrition/submissions", fx.adminB.id))).status).toBe(403);
    expect((await moderation.GET(get("/api/mobile/staff/nutrition/moderation", fx.adminB.id))).status).toBe(403);
    expect((await submissions.GET(get("/api/mobile/staff/nutrition/submissions", fx.adminA.id))).status).toBe(200);
    expect((await moderation.GET(get("/api/mobile/staff/nutrition/moderation", fx.adminA.id))).status).toBe(200);
  });
});
