// Joining a gym at website sign-up: by its code, by an emailed invite, or (with neither) S&C. REAL route, REAL temporary datastore, fake accounts.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createFixture, type IapFixture } from "../helpers/iap-fixture";

let fx: IapFixture;
beforeEach(async () => { fx = await createFixture(); });
afterEach(() => fx.cleanup());

const body = (email: string, extra: object = {}) => ({ email, password: "Tester-pass-123!", fullName: "Gym Joiner", phone: "0830000000", dateOfBirth: "1990-01-01", gender: "Male", primaryGoal: "Build Muscle", ...extra });
async function signUp(email: string, extra?: object) {
  const { POST } = await import("@/app/api/auth/signup/route");
  return POST(new NextRequest("http://localhost/api/auth/signup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body(email, extra)) }));
}
async function makeGym(over: object = {}) {
  const t = "2026-12-01T00:00:00.000Z";
  const gym = { id: "gym-other", slug: "other-gym", name: "Other Gym", tagline: null, description: null, ownerUserId: "x", contactEmail: "g@example.test", contactPhone: null, addressLine: "Somewhere", latitude: null, longitude: null, status: "active", createdAt: t, updatedAt: t, ...over };
  fx.db.saveGym(gym as never);
  const { gymSearchCode } = await import("@/lib/gym-search-code");
  return { gym, code: gymSearchCode(gym) };
}

describe("website sign-up and gyms", () => {
  it("puts the account in the gym whose code was given, typed any way", async () => {
    const { gym, code } = await makeGym();
    const res = await signUp("joiner@example.test", { gymCode: ` ${code.toUpperCase()} ` });
    expect(res.status).toBe(201);
    expect(fx.db.findUserByEmail("joiner@example.test")!.gymId).toBe(gym.id);
  });

  it("without a code or invite the account is S&C's", async () => {
    expect((await signUp("plain@example.test")).status).toBe(201);
    expect(fx.db.findUserByEmail("plain@example.test")!.gymId).toBeNull();
  });

  it("refuses a code that matches no gym, or a gym that isn't live, and creates nothing", async () => {
    const { code } = await makeGym({ status: "pending" });
    for (const gymCode of [code, "0000-0000", "nonsense"]) {
      expect((await signUp("nobody@example.test", { gymCode })).status).toBe(400);
    }
    expect(fx.db.findUserByEmail("nobody@example.test")).toBeUndefined();
  });

  it("search finds a live gym by name, address or code, and gives no contact details", async () => {
    const { code } = await makeGym({ name: "Béal Strength", addressLine: "Main Street, Trim", eircode: "C15 A2B3" });
    const { GET } = await import("@/app/api/gyms/search/route");
    const find = async (q: string) => (await (await GET(new NextRequest(`http://localhost/api/gyms/search?q=${encodeURIComponent(q)}`))).json()).data;
    for (const q of ["beal", "strength trim", "c15a2b3", code.toUpperCase()]) {
      expect(await find(q)).toEqual([{ code, name: "Béal Strength", area: "Main Street, Trim" }]);
    }
    for (const q of ["b", "nowhere", "strength dublin", ""]) expect(await find(q)).toEqual([]);
  });

  it("search leaves out gyms that are not live or not taking members, and S&C (the form offers it itself)", async () => {
    await makeGym({ id: "gym-a", slug: "a", name: "Hidden Gym", acceptingNewEnquiries: false });
    await makeGym({ id: "gym-b", slug: "b", name: "Waiting Gym", status: "pending" });
    const { searchSignupGyms } = await import("@/lib/signup-gym");
    expect(searchSignupGyms("gym")).toEqual([]);
    expect(searchSignupGyms("S&C Performance")).toEqual([]);
  });
});
