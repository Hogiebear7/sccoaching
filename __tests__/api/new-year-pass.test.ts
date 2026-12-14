// The New Year special: a pass on sale between two Dublin dates, for people who have never had a membership, whose 6 weeks start at the FIRST class booked.
// Real datastore and checkout route, Stripe faked. Proves: dates are enforced by checkout (not only hidden), a trial-pass buyer may buy it but a past member or someone
// who already bought it may not, the clock starts at the first booking, the start deadline ends an unused pass, and an ordinary pass is untouched.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFixture, type IapFixture } from "../helpers/iap-fixture";

const T = "2026-01-01T00:00:00.000Z";
let fx: IapFixture;

function seedCatalog() {
  fx.db.saveMembershipCategory({ id: "cat1", gymId: null, name: "Classes", slug: "classes", description: null, sortOrder: 0, visible: true, createdAt: T, updatedAt: T } as never);
  const base = { categoryId: "cat1", shortDescription: null, fullDescription: null, sessionAllowanceType: "fixed_count", eligibleClassTypes: [], visible: true, sortOrder: 0, stripeProductId: null, deliveryChannel: "in_person", createdAt: T, updatedAt: T };
  fx.db.saveMembershipPackage({ ...base, id: "pkg_ny", name: "New Year 16", slug: "ny", packageType: "pass", sessionAllowanceCount: 16, newMembersOnly: true, availableFrom: "2026-12-28", availableUntil: "2027-01-31", passValidityDays: 42, passStartsAtFirstSession: true, passStartWithinDays: 60 } as never);
  fx.db.saveMembershipPackage({ ...base, id: "pkg_trial", name: "3-Class Trial Pass", slug: "trial", packageType: "pass", sessionAllowanceCount: 3, introOnly: true } as never);
  fx.db.saveMembershipPackage({ ...base, id: "pkg_pass", name: "10-Class Pass", slug: "ten", packageType: "pass", sessionAllowanceCount: 10 } as never);
  const opt = { packageId: "", name: "One-off", billingType: "one_time", intervalUnit: null, intervalCount: null, currency: "eur", visible: true, sortOrder: 0, stripePriceId: null, createdAt: T, updatedAt: T };
  fx.db.saveMembershipBillingOption({ ...opt, id: "opt_ny", packageId: "pkg_ny", amountCents: 16000 } as never);
  fx.db.saveMembershipBillingOption({ ...opt, id: "opt_pass", packageId: "pkg_pass", amountCents: 9000 } as never);
}

function paidPurchase(userId: string, productId: string, kind: "pass_pack" | "membership" = "pass_pack", status = "paid") {
  fx.db.savePurchase({ id: `p_${Math.random()}`, userId, kind, productId, description: "x", amountCents: 5000, status, provider: "stripe", providerOrderId: null, providerPaymentRef: null, checkoutUrl: null, idempotencyKey: `k_${Math.random()}`, createdAt: T, updatedAt: T } as never);
}

async function checkout(userId: string, billingOptionId: string) {
  const { POST } = await import("@/app/api/membership/checkout/route");
  return POST(new NextRequest("http://localhost/api/membership/checkout", { method: "POST", headers: { "Content-Type": "application/json", Cookie: fx.cookie(userId) }, body: JSON.stringify({ billingOptionId }) }));
}

beforeEach(async () => {
  fx = await createFixture();
  seedCatalog();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/test" }), { status: 200 })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fx.cleanup();
});

describe("sale dates (Dublin)", () => {
  it("is on sale from the first day to the last day, both included, and off outside", async () => {
    const { onSaleNow, dublinDate } = await import("@/lib/limited-offer");
    const pkg = { availableFrom: "2026-12-28", availableUntil: "2027-01-31" };
    expect(onSaleNow(pkg, new Date("2026-12-27T23:30:00Z"))).toBe(false); // 27 Dec in Dublin (winter = UTC)
    expect(onSaleNow(pkg, new Date("2026-12-28T00:00:00Z"))).toBe(true);
    expect(onSaleNow(pkg, new Date("2027-01-31T23:59:00Z"))).toBe(true);
    expect(onSaleNow(pkg, new Date("2027-02-01T00:00:00Z"))).toBe(false);
    expect(onSaleNow({}, new Date("2030-01-01T00:00:00Z"))).toBe(true); // no dates = always
    expect(dublinDate(new Date("2026-07-01T23:30:00Z"))).toBe("2026-07-02"); // summer time is an hour ahead
  });

  it("checkout refuses it before the sale, even though the screen is bypassed, and allows it during the sale", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T10:00:00Z"));
    const early = await checkout(fx.memberA.id, "opt_ny");
    expect(early.status).toBe(409);
    expect((await early.json()).message).toMatch(/isn't on sale/);
    vi.setSystemTime(new Date("2027-01-05T10:00:00Z"));
    expect((await checkout(fx.memberA.id, "opt_ny")).status).toBe(200);
    vi.setSystemTime(new Date("2027-02-02T10:00:00Z"));
    expect((await checkout(fx.memberA.id, "opt_ny")).status).toBe(409);
  });
});

describe("who can buy it", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-05T10:00:00Z"));
  });

  it("a trial-pass buyer who never joined may buy it", async () => {
    paidPurchase(fx.memberA.id, "pkg_trial");
    expect((await checkout(fx.memberA.id, "opt_ny")).status).toBe(200);
  });

  it("someone who has had a membership may not", async () => {
    paidPurchase(fx.memberA.id, "pkg_pass", "membership");
    const res = await checkout(fx.memberA.id, "opt_ny");
    expect(res.status).toBe(409);
    expect((await res.json()).message).toMatch(/not been a member/);
  });

  it("someone who already paid for it may not buy it again, but a refunded one does not count", async () => {
    paidPurchase(fx.memberA.id, "pkg_ny", "pass_pack", "refunded");
    expect((await checkout(fx.memberA.id, "opt_ny")).status).toBe(200);
    paidPurchase(fx.memberA.id, "pkg_ny");
    expect((await checkout(fx.memberA.id, "opt_ny")).status).toBe(409);
  });

  it("an ordinary pass is never affected", async () => {
    paidPurchase(fx.memberA.id, "pkg_pass", "membership");
    expect((await checkout(fx.memberA.id, "opt_pass")).status).toBe(200);
  });
});

describe("the 6 weeks start at the first booking, or 10 days after buying", () => {
  const pkg = { passValidityDays: 42, passStartsAtFirstSession: true, passStartWithinDays: 10 };

  async function credit(userId: string, at: string) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(at));
    const { applyPaidPassPurchase, passTermsOf } = await import("@/lib/payments");
    expect(applyPaidPassPurchase({ id: `pur_${userId}`, userId } as never, { passCount: 16, name: "New Year 16", ...passTermsOf(pkg) })).toBe(true);
  }
  async function book(userId: string, bookingId: string, at: string) {
    vi.setSystemTime(new Date(at));
    const { consumePurchasedPass } = await import("@/lib/payments");
    return consumePurchasedPass({ userId, bookingId });
  }

  const pool = async () => (await import("@/lib/payments")).purchasedPassPools(fx.memberA.id)[0];

  it("with nothing booked it starts by itself 10 days after buying, and ends 6 weeks after that", async () => {
    await credit(fx.memberA.id, "2027-01-04T10:00:00Z");
    expect((await pool()).startedAt).toBeNull();
    expect((await pool()).expiresAt).toBe("2027-02-25T10:00:00.000Z");
    vi.setSystemTime(new Date("2027-01-15T10:00:00Z"));
    expect((await pool()).startedAt).toBe("2027-01-14T10:00:00.000Z");
    const { purchasedPassBalance } = await import("@/lib/payments");
    expect(purchasedPassBalance(fx.memberA.id, new Date("2027-02-24T00:00:00Z"))).toBe(16);
    expect(purchasedPassBalance(fx.memberA.id, new Date("2027-02-26T00:00:00Z"))).toBe(0);
  });

  it("a booking inside the 10 days starts the clock then, and a second booking does not move it", async () => {
    await credit(fx.memberA.id, "2027-01-04T10:00:00Z");
    expect(await book(fx.memberA.id, "b1", "2027-01-08T09:00:00Z")).toBe(true);
    await book(fx.memberA.id, "b2", "2027-02-10T09:00:00Z");
    expect((await pool()).startedAt).toBe("2027-01-08T09:00:00.000Z");
    expect((await pool()).expiresAt).toBe("2027-02-19T09:00:00.000Z");
  });

  it("a first booking after day 10 does not move the end date", async () => {
    await credit(fx.memberA.id, "2027-01-04T10:00:00Z");
    expect(await book(fx.memberA.id, "b1", "2027-01-20T09:00:00Z")).toBe(true);
    expect((await pool()).expiresAt).toBe("2027-02-25T10:00:00.000Z");
  });

  it("cancelling the only booking puts the clock back to the 10-day rule", async () => {
    await credit(fx.memberA.id, "2027-01-04T10:00:00Z");
    await book(fx.memberA.id, "b1", "2027-01-05T09:00:00Z");
    const { reversePassConsumption } = await import("@/lib/payments");
    reversePassConsumption("b1");
    expect((await pool()).startedAt).toBeNull();
    expect((await pool()).expiresAt).toBe("2027-02-25T10:00:00.000Z");
    expect((await pool()).remaining).toBe(16);
  });

  it("a package that still says 60 days is held to 10", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-04T10:00:00Z"));
    const { applyPaidPassPurchase, passTermsOf } = await import("@/lib/payments");
    applyPaidPassPurchase({ id: "pur_old", userId: fx.memberA.id } as never, { passCount: 16, name: "NY", ...passTermsOf({ ...pkg, passStartWithinDays: 60 }) });
    expect((await pool()).expiresAt).toBe("2027-02-25T10:00:00.000Z");
  });

  it("an ordinary pass (no terms) never expires and is unchanged", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-04T10:00:00Z"));
    const { applyPaidPassPurchase, passTermsOf, purchasedPassPools } = await import("@/lib/payments");
    applyPaidPassPurchase({ id: "pur_plain", userId: fx.memberB.id } as never, { passCount: 10, name: "10 Class", ...passTermsOf({}) });
    expect(purchasedPassPools(fx.memberB.id)[0].expiresAt).toBeNull();
  });
});
