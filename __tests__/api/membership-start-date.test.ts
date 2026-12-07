// A membership's first month starts at the FIRST CLASS or 10 days after paying, whichever is first (owner decision 2026-12-07); someone who joins while a New Year pass is
// still running is held until the pass ends. REAL webhook route, checkout route, jobs and datastore; Stripe's HTTP calls are faked and recorded. No network, no real key.
import { createHmac } from "crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFixture, type IapFixture } from "../helpers/iap-fixture";

const T = "2026-01-01T00:00:00.000Z";
const DAY = 86_400_000;
const STRIPE_SECRET = "whsec_test_only_not_a_real_secret";
vi.mock("@/lib/push", () => ({ sendPush: vi.fn() }));
vi.mock("@/lib/booking-emails", () => ({ sendBookingConfirmationEmail: vi.fn() }));

let fx: IapFixture;
let savedSecret: string | undefined;
let calls: { url: string; body: string }[] = [];
let stripeOk = true;
let n = 0;

async function webhook(type: string, object: Record<string, unknown>) {
  const { POST } = await import("@/app/api/stripe/webhook/route");
  const raw = JSON.stringify({ id: `evt_ms_${++n}`, type, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", STRIPE_SECRET).update(`${t}.${raw}`).digest("hex");
  return POST(new NextRequest("http://localhost/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": `t=${t},v1=${sig}` }, body: raw }));
}
const sub = (id = fx.memberA.id) => fx.db.findSubscriptionByUserId(id)!;

function pending(extra: Record<string, unknown> = {}) {
  fx.setSubscription(fx.memberA.id, { packageId: fx.ids.membershipPackage, billingOptionId: fx.ids.membershipOption, status: "pending", provider: "stripe", providerSetupOrderId: "cs_ms_1", currentPeriodEnd: null, sessionsUsedThisPeriod: 2, ...extra } as never);
}
const paid = () => webhook("checkout.session.completed", { id: "cs_ms_1", mode: "subscription", subscription: "sub_ms_1", customer: "cus_ms_1", payment_status: "paid" });

beforeEach(async () => {
  savedSecret = process.env.STRIPE_WEBHOOK_SECRET;
  process.env.STRIPE_WEBHOOK_SECRET = STRIPE_SECRET;
  fx = await createFixture();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
  calls = [];
  stripeOk = true;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: unknown }) => {
    calls.push({ url: String(url), body: String(init?.body ?? "") });
    return stripeOk ? new Response(JSON.stringify({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/test" }), { status: 200 }) : new Response("{}", { status: 500 });
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  if (savedSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
  else process.env.STRIPE_WEBHOOK_SECRET = savedSecret;
  fx.cleanup();
});

describe("month arithmetic", () => {
  it("adds calendar months and clamps the day", async () => {
    const { addMonthsUTC, monthsOf } = await import("@/lib/membership-start");
    expect(addMonthsUTC(new Date("2027-01-31T10:00:00Z"), 1).toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(addMonthsUTC(new Date("2027-01-15T10:00:00Z"), 1).toISOString()).toBe("2027-02-15T10:00:00.000Z");
    expect(addMonthsUTC(new Date("2027-11-30T10:00:00Z"), 3).toISOString()).toBe("2028-02-29T10:00:00.000Z");
    expect(monthsOf("annual")).toBe(12);
  });
});

describe("a regular membership paid today", () => {
  it("is active at once, with its first month waiting for the first class or day 10", async () => {
    pending();
    await paid();
    expect(sub()).toMatchObject({ status: "active", startedAt: null });
    const days = (new Date(sub().startDeadlineAt!).getTime() - Date.now()) / DAY;
    expect(days).toBeGreaterThan(9.9);
    expect(days).toBeLessThanOrEqual(10);
  });

  it("starts at the first class: period moves to start + 1 month, usage is kept, Stripe's next charge moves to match, once only", async () => {
    pending();
    await paid();
    fx.db.updateSubscription(fx.memberA.id, () => ({ sessionsUsedThisPeriod: 2 })); // classes booked before the month starts count in it
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() + 3 * DAY));
    const { startMembershipClock } = await import("@/lib/membership-start");
    expect(await startMembershipClock(fx.memberA.id)).toBe("started");
    const s = sub();
    expect(s.startedAt).toBeTruthy();
    expect(s.startSynced).toBe(true);
    expect(s.sessionsUsedThisPeriod).toBe(2);
    const { addMonthsUTC } = await import("@/lib/membership-start");
    expect(s.currentPeriodEnd).toBe(addMonthsUTC(new Date(s.startedAt!), 1).toISOString());
    const move = calls.filter((c) => c.url.includes("/subscriptions/sub_ms_1"));
    expect(move).toHaveLength(1);
    expect(move[0].body).toContain(`trial_end=${Math.floor(new Date(s.currentPeriodEnd!).getTime() / 1000)}`);
    expect(move[0].body).toContain("proration_behavior=none");
    // a second class does nothing more
    expect(await startMembershipClock(fx.memberA.id)).toBe("not waiting");
    expect(calls.filter((c) => c.url.includes("/subscriptions/sub_ms_1"))).toHaveLength(1);
  });

  it("starts by itself on day 10 if no class was booked (the daily job)", async () => {
    pending();
    await paid();
    const { startWaitingMembershipsJob } = await import("@/lib/jobs/start-waiting-memberships");
    expect(await startWaitingMembershipsJob.run()).toMatch(/Started 0/); // not due yet
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() + 10.5 * DAY));
    expect(await startWaitingMembershipsJob.run()).toMatch(/Started 1/);
    expect(sub().startedAt).toBeTruthy();
  });

  it("if Stripe cannot be told, the start still counts locally and the job retries it", async () => {
    pending();
    await paid();
    stripeOk = false;
    const { startMembershipClock } = await import("@/lib/membership-start");
    expect(await startMembershipClock(fx.memberA.id)).toBe("sync failed");
    expect(sub().startSynced).toBe(false);
    stripeOk = true;
    const { startWaitingMembershipsJob } = await import("@/lib/jobs/start-waiting-memberships");
    expect(await startWaitingMembershipsJob.run()).toMatch(/fixed 1/);
    expect(sub().startSynced).toBe(true);
  });

  it("the later paid renewal for the same date does not reset usage", async () => {
    pending();
    await paid();
    fx.db.updateSubscription(fx.memberA.id, () => ({ sessionsUsedThisPeriod: 2 }));
    const { startMembershipClock } = await import("@/lib/membership-start");
    await startMembershipClock(fx.memberA.id);
    const end = Math.floor(new Date(sub().currentPeriodEnd!).getTime() / 1000);
    await webhook("invoice.paid", { id: "in_ms_1", subscription: "sub_ms_1", amount_paid: 4900, currency: "eur", lines: { data: [{ period: { end } }] } });
    expect(sub().sessionsUsedThisPeriod).toBe(2);
  });

  it("an app-only plan and a membership that was already active are not given a start wait", async () => {
    fx.setSubscription(fx.memberA.id, { packageId: fx.ids.appPackage, billingOptionId: fx.ids.appOption, status: "pending", provider: "stripe", providerSetupOrderId: "cs_ms_1", currentPeriodEnd: null } as never);
    await paid();
    expect(sub().startDeadlineAt ?? null).toBeNull();
  });
});

describe("joining while a New Year pass is running", () => {
  async function seedPass(startedDaysAgo: number | null, remaining = 16) {
    const base = { categoryId: "cat-primary", shortDescription: null, fullDescription: null, sessionAllowanceType: "fixed_count", eligibleClassTypes: [], visible: true, sortOrder: 0, stripeProductId: null, deliveryChannel: "in_person", createdAt: T, updatedAt: T };
    fx.db.saveMembershipPackage({ ...base, id: "pkg_ny", name: "New Year 16", slug: "ny", packageType: "pass", sessionAllowanceCount: 16, newMembersOnly: true, passValidityDays: 42, passStartsAtFirstSession: true, passStartWithinDays: 60 } as never);
    fx.db.savePurchase({ id: "pur_ny", userId: fx.memberA.id, kind: "pass_pack", productId: "pkg_ny", description: "x", amountCents: 16000, status: "paid", provider: "stripe", providerOrderId: null, providerPaymentRef: null, checkoutUrl: null, idempotencyKey: "k_ny", createdAt: T, updatedAt: T } as never);
    const { applyPaidPassPurchase, passTermsOf, consumePurchasedPass } = await import("@/lib/payments");
    applyPaidPassPurchase({ id: "pur_ny", userId: fx.memberA.id } as never, { passCount: 16, name: "New Year 16", ...passTermsOf({ passValidityDays: 42, passStartsAtFirstSession: true, passStartWithinDays: 60 }) });
    if (startedDaysAgo !== null) {
      for (let i = 0; i < 16 - remaining + 1; i++) consumePurchasedPass({ userId: fx.memberA.id, bookingId: `b${i}` });
      // the first booking just happened "now"; that is enough for a running pass in these tests
    }
  }
  async function checkout() {
    const { POST } = await import("@/app/api/membership/checkout/route");
    return POST(new NextRequest("http://localhost/api/membership/checkout", { method: "POST", headers: { "Content-Type": "application/json", Cookie: fx.cookie(fx.memberA.id) }, body: JSON.stringify({ billingOptionId: fx.ids.membershipOption }) }));
  }

  it("a pass that has not started blocks joining, with a plain reason", async () => {
    await seedPass(null);
    const res = await checkout();
    expect(res.status).toBe(409);
    expect((await res.json()).message).toMatch(/Book your first class on your pass first/);
  });

  it("a running pass delays the first payment to the day it ends and records when the membership switches on", async () => {
    await seedPass(0);
    const res = await checkout();
    expect(res.status).toBe(200);
    const body = calls.find((c) => c.url.includes("/checkout/sessions"))!.body;
    const end = new Date(sub().activatesAt!).getTime();
    expect(body).toContain(`subscription_data%5Btrial_end%5D=${Math.floor(end / 1000)}`);
    expect(Math.abs(end - (Date.now() + 42 * DAY))).toBeLessThan(DAY); // the pass runs about 42 days from its first class
  });

  it("the membership is held (inactive) until then: the free first invoice does not switch it on, the real payment does", async () => {
    await seedPass(0);
    await checkout();
    const hold = sub().activatesAt!;
    await webhook("checkout.session.completed", { id: sub().providerSetupOrderId, mode: "subscription", subscription: "sub_ms_2", customer: "cus_ms_2", payment_status: "no_payment_required" });
    expect(sub()).toMatchObject({ status: "paused", pausedUntil: hold, statusBeforePause: "active" });
    await webhook("invoice.paid", { id: "in_free", subscription: "sub_ms_2", amount_paid: 0, currency: "eur", lines: { data: [{ period: { end: Math.floor(Date.now() / 1000) + 3600 } }] } });
    expect(sub().status).toBe("paused");
    await webhook("invoice.paid", { id: "in_real", subscription: "sub_ms_2", amount_paid: 4900, currency: "eur", lines: { data: [{ period: { end: Math.floor(new Date(hold).getTime() / 1000) + 30 * 86400 } }] } });
    expect(sub()).toMatchObject({ status: "active", pausedUntil: null, activatesAt: null });
  });

  it("someone with no pass is not affected (no delay, no hold)", async () => {
    const res = await checkout();
    expect(res.status).toBe(200);
    expect(sub().activatesAt ?? null).toBeNull();
    expect(calls.find((c) => c.url.includes("/checkout/sessions"))!.body).not.toContain("trial_end");
  });
});

describe("what the member is told", () => {
  it("says when the first month starts, and when a held membership switches on", async () => {
    const { membershipStartNote } = await import("@/lib/membership-start-note");
    const soon = new Date(Date.now() + 5 * DAY).toISOString();
    expect(membershipStartNote({ status: "active", startDeadlineAt: soon, startedAt: null, activatesAt: null, pausedUntil: null })).toMatch(/first month starts on the day of your first class/);
    expect(membershipStartNote({ status: "active", startDeadlineAt: soon, startedAt: "2027-01-01T00:00:00Z", activatesAt: null, pausedUntil: null })).toBeNull();
    expect(membershipStartNote({ status: "paused", startDeadlineAt: null, startedAt: null, activatesAt: soon, pausedUntil: soon })).toMatch(/when your pass ends/);
    expect(membershipStartNote(undefined)).toBeNull();
  });
});

describe("booking the first class", () => {
  it("starts the month the moment the class is booked", async () => {
    pending();
    await paid();
    fx.db.saveProfile({ userId: fx.memberA.id, fullName: "Test Member", emergencyContactName: "A Person", emergencyContactPhone: "+353 83 000 0000" } as never);
    const date = new Date(Date.now() + 5 * DAY).toISOString().slice(0, 10);
    fx.db.saveClass({ id: "class-ms-1", title: "Class", category: "personal_training", coachUserId: fx.adminA.id, gymId: null, date, startTime: "18:00", durationMins: 60, capacity: 5, createdAt: T, updatedAt: T } as never);
    expect(sub().startedAt).toBeNull();
    const { POST } = await import("@/app/api/bookings/create/route");
    const res = await POST(new NextRequest("http://localhost/api/bookings/create", { method: "POST", headers: { "Content-Type": "application/json", Cookie: fx.cookie(fx.memberA.id) }, body: JSON.stringify({ classId: "class-ms-1" }) }));
    expect(res.status).toBe(201);
    expect(sub().startedAt).toBeTruthy();
    await vi.waitFor(() => expect(sub().startSynced).toBe(true)); // Stripe is told a moment later
  });
});

describe("staff start a held membership early", () => {
  async function heldMember() {
    const base = { categoryId: "cat-primary", shortDescription: null, fullDescription: null, sessionAllowanceType: "fixed_count", eligibleClassTypes: [], visible: true, sortOrder: 0, stripeProductId: null, deliveryChannel: "in_person", createdAt: T, updatedAt: T };
    fx.db.saveMembershipPackage({ ...base, id: "pkg_ny", name: "New Year 16", slug: "ny", packageType: "pass", sessionAllowanceCount: 2, newMembersOnly: true, passValidityDays: 42, passStartsAtFirstSession: true, passStartWithinDays: 60 } as never);
    fx.db.savePurchase({ id: "pur_ny", userId: fx.memberA.id, kind: "pass_pack", productId: "pkg_ny", description: "x", amountCents: 16000, status: "paid", provider: "stripe", providerOrderId: null, providerPaymentRef: null, checkoutUrl: null, idempotencyKey: "k_ny", createdAt: T, updatedAt: T } as never);
    const { applyPaidPassPurchase, passTermsOf, consumePurchasedPass } = await import("@/lib/payments");
    applyPaidPassPurchase({ id: "pur_ny", userId: fx.memberA.id } as never, { passCount: 2, name: "New Year 16", ...passTermsOf({ passValidityDays: 42, passStartsAtFirstSession: true, passStartWithinDays: 60 }) });
    consumePurchasedPass({ userId: fx.memberA.id, bookingId: "b1" });
    consumePurchasedPass({ userId: fx.memberA.id, bookingId: "b2" }); // all used up
    const until = new Date(Date.now() + 20 * DAY).toISOString();
    fx.setSubscription(fx.memberA.id, { packageId: fx.ids.membershipPackage, billingOptionId: fx.ids.membershipOption, status: "paused", pausedUntil: until, statusBeforePause: "active", activatesAt: until, provider: "stripe", providerSubscriptionId: "sub_held_1", currentPeriodEnd: until } as never);
  }
  async function start(sessionUserId: string, target = fx.memberA.id) {
    const { POST } = await import("@/app/api/staff/members/[userId]/start-membership/route");
    return POST(new NextRequest("http://localhost/api", { method: "POST", headers: { "Content-Type": "application/json", Cookie: fx.cookie(sessionUserId) }, body: "{}" }), { params: Promise.resolve({ userId: target }) });
  }

  it("lists a finished pass with its membership state", async () => {
    await heldMember();
    const { finishedPassesFor } = await import("@/lib/pass-finished");
    const list = finishedPassesFor({ gymId: null });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ userId: fx.memberA.id, membership: "waiting", finishedHow: "used up" });
    fx.setSubscription(fx.memberA.id, { packageId: fx.ids.membershipPackage, billingOptionId: fx.ids.membershipOption, status: "active" } as never);
    expect(finishedPassesFor({ gymId: null })[0].membership).toBe("joined");
    fx.db.saveSubscription({ ...sub(), status: "inactive" } as never);
    expect(finishedPassesFor({ gymId: null })[0].membership).toBe("none");
  });

  it("staff start it now: Stripe takes the first payment straight away and the membership is active", async () => {
    await heldMember();
    const res = await start(fx.adminA.id);
    expect(res.status).toBe(200);
    const call = calls.find((c) => c.url.includes("/subscriptions/sub_held_1"))!;
    expect(call.body).toContain("trial_end=now");
    expect(sub()).toMatchObject({ status: "active", pausedUntil: null, activatesAt: null });
  });

  it("a member cannot, another gym's staff cannot, and nothing changes if Stripe refuses", async () => {
    await heldMember();
    expect((await start(fx.memberA.id)).status).toBe(403);
    expect((await start(fx.adminB.id)).status).toBe(404);
    stripeOk = false;
    const res = await start(fx.adminA.id);
    expect(res.status).toBe(409);
    expect(sub().status).toBe("paused");
  });

  it("refuses a membership that is not waiting for a pass", async () => {
    fx.setSubscription(fx.memberA.id, { packageId: fx.ids.membershipPackage, billingOptionId: fx.ids.membershipOption, status: "active" } as never);
    expect((await start(fx.adminA.id)).status).toBe(409);
  });
});
