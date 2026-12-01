// Finding a gym from its 8-character code: signed-in members only, only an approved gym, and only the contact details the gym has not hidden.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { gymSearchCode } from "@/lib/gym-search-code";

import { createFixture, GYM_B, type IapFixture } from "../helpers/iap-fixture";

const T = "2026-01-01T00:00:00.000Z";
let fx: IapFixture;

async function lookup(code: string, userId: string | null = fx.memberA.id) {
  const { GET } = await import("@/app/api/mobile/gyms/by-code/route");
  return GET(new NextRequest(`http://localhost/api/mobile/gyms/by-code?code=${encodeURIComponent(code)}`, { headers: userId ? { Cookie: fx.cookie(userId) } : {} }));
}

function addGym(extra: Record<string, unknown> = {}) {
  fx.db.createGym({
    id: GYM_B, slug: "gym-b", name: "Gym B", tagline: "Hello", description: null, ownerUserId: fx.adminB.id, contactEmail: "owner@gmail.com", contactPhone: "0871234567",
    addressLine: "1 Main St", latitude: null, longitude: null, status: "active", createdAt: T, updatedAt: T, ...extra,
  });
}

beforeEach(async () => {
  fx = await createFixture();
});
afterEach(() => fx.cleanup());

describe("GET /api/mobile/gyms/by-code", () => {
  it("needs a signed-in person", async () => {
    addGym();
    expect((await lookup(gymSearchCode({ id: GYM_B }), null)).status).toBe(401);
  });

  it("finds an approved gym by its code, even one with no map position, in any case and with or without the dash", async () => {
    addGym({ eircode: "A65 F4E2" });
    const code = gymSearchCode({ id: GYM_B });
    for (const typed of [code, code.toUpperCase(), code.replace("-", "")]) {
      const res = await lookup(typed);
      expect(res.status).toBe(200);
      expect((await res.json()).data).toMatchObject({ name: "Gym B", slug: "gym-b", eircode: "A65 F4E2", contactEmail: "owner@gmail.com", contactPhone: "0871234567" });
    }
  });

  it("shows only the contact details the gym has not hidden", async () => {
    addGym({ hideContactEmail: true });
    const json = await (await lookup(gymSearchCode({ id: GYM_B }))).json();
    expect(json.data.contactEmail).toBe("");
    expect(json.data.contactPhone).toBe("0871234567");
  });

  it("does not find a gym that is not approved or is not taking enquiries", async () => {
    addGym({ status: "pending" });
    expect((await lookup(gymSearchCode({ id: GYM_B }))).status).toBe(404);
    fx.db.saveGym({ ...fx.db.findGymById(GYM_B)!, status: "active", acceptingNewEnquiries: false });
    expect((await lookup(gymSearchCode({ id: GYM_B }))).status).toBe(404);
  });

  it("says plainly when the code is wrong or not a code", async () => {
    addGym();
    expect((await lookup("0000-0000")).status).toBe(404);
    const bad = await lookup("nope");
    expect(bad.status).toBe(400);
    expect((await bad.json()).message).toMatch(/8 characters/);
  });

  it("limits guessing", async () => {
    addGym();
    let last = 200;
    for (let i = 0; i < 22; i += 1) last = (await lookup("0000-0001")).status;
    expect(last).toBe(429);
  });
});
