// Pay first (lib/tenant-live.ts), against the isolated datastore and the real routes: an unpaid gym's owner can make the profile and nothing else, its gym code creates no accounts,
// and only the platform operator can give one gym its own AI limit.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFixture, GYM_B, type IapFixture } from "../helpers/iap-fixture";

const T = "2026-01-01T00:00:00.000Z";
let fx: IapFixture;
let operatorId: string;

function makeGymB(paid: boolean) {
  fx.db.createGym({
    id: GYM_B, slug: "gym-b", name: "Gym B", tagline: null, description: null, ownerUserId: fx.adminB.id, contactEmail: "b@example.test", contactPhone: null,
    addressLine: "", latitude: null, longitude: null, status: "active", createdAt: T, updatedAt: T,
    ...(paid ? { platformBilling: { paidThrough: "2099-01-01" } } : {}),
  });
}

async function staffRequest(userId: string, options: { allowNotLive?: boolean; allowWhenLocked?: boolean } = {}) {
  const { resolveStaffTenantRequest } = await import("@/lib/tenant-request");
  return resolveStaffTenantRequest(new NextRequest("http://localhost/api/x", { headers: { Cookie: fx.cookie(userId) } }), "gym.manageBranding", options);
}

async function setAiLimit(actorId: string, eur: unknown) {
  const mod = await import("@/app/api/staff/gyms/[gymId]/ai-limit/route");
  return mod.POST(
    new NextRequest(`http://localhost/api/staff/gyms/${GYM_B}/ai-limit`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: fx.cookie(actorId) }, body: JSON.stringify({ eur }) }),
    { params: Promise.resolve({ gymId: GYM_B }) }
  );
}

beforeEach(async () => {
  fx = await createFixture();
  operatorId = fx.db.createUserWithRole("operator@example.test", "x", "platform_operator", null).id;
});
afterEach(() => vi.unstubAllEnvs());

describe("an unpaid gym", () => {
  it("lets its owner make the profile and pay, and refuses everything else", async () => {
    vi.stubEnv("TENANT_PAYMENT_GATE_ENABLED", "true");
    makeGymB(false);
    expect((await staffRequest(fx.adminB.id, { allowNotLive: true })).ok).toBe(true);
    expect((await staffRequest(fx.adminB.id, { allowWhenLocked: true })).ok).toBe(true);
    const other = await staffRequest(fx.adminB.id);
    expect(other.ok).toBe(false);
    if (!other.ok) expect(other.response.status).toBe(423);
    const { userInUnpaidGym } = await import("@/lib/tenant-lockout");
    expect(userInUnpaidGym(fx.db.findUserById(fx.adminB.id))).toBe(true);
    expect(userInUnpaidGym(fx.db.findUserById(operatorId))).toBe(false);
  });

  it("opens completely once paid, and nothing changes with the switch off", async () => {
    makeGymB(false);
    expect((await staffRequest(fx.adminB.id)).ok).toBe(true);
    vi.stubEnv("TENANT_PAYMENT_GATE_ENABLED", "true");
    const gym = fx.db.findGymById(GYM_B)!;
    fx.db.saveGym({ ...gym, platformBilling: { paidThrough: "2099-01-01" } });
    expect((await staffRequest(fx.adminB.id)).ok).toBe(true);
  });

  it("has a gym code that creates no accounts until it has paid", async () => {
    makeGymB(false);
    const { gymSearchCode } = await import("@/lib/gym-search-code");
    const { gymForSignupCode } = await import("@/lib/signup-gym");
    const code = gymSearchCode(fx.db.findGymById(GYM_B)!);
    expect(gymForSignupCode(code)?.gymId).toBe(GYM_B);
    vi.stubEnv("TENANT_PAYMENT_GATE_ENABLED", "true");
    expect(gymForSignupCode(code)).toBeNull();
  });
});

describe("a gym's own AI limit", () => {
  it("is set only by the platform operator and replaces the size limit", async () => {
    makeGymB(true);
    expect((await setAiLimit(fx.adminB.id, 500)).status).toBe(403);
    expect((await setAiLimit(operatorId, -1)).status).toBe(400);
    expect((await setAiLimit(operatorId, "500")).status).toBe(400);
    expect((await setAiLimit(operatorId, 500)).status).toBe(200);
    const { gymAiCapUsd, tenantGymAiCap } = await import("@/lib/ai-gym-cap");
    const { aiUsdPerEur } = await import("@/lib/ai-allowance");
    expect(gymAiCapUsd(fx.db.findGymById(GYM_B)!)).toBe(500 * aiUsdPerEur());
    expect(tenantGymAiCap(fx.adminB.id)?.usd).toBe(500 * aiUsdPerEur());
    expect((await setAiLimit(operatorId, null)).status).toBe(200);
    expect(tenantGymAiCap(fx.adminB.id)).toBeNull(); // no size limits set here
  });
});
