// The member-count question at checkout, the plan chosen from it, the first-week check (warn, then pause), and moving up a plan in the middle of a period with Stripe faked.
import { createHmac } from "crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GymPlatformBilling } from "@/lib/gyms-schema";
import { tenantAccess } from "@/lib/tenant-billing";
import { checkoutBand, memberCheckOutcome, requiredBandFor, validDeclaredMembers } from "@/lib/tenant-member-check";

import { createFixture, GYM_B, type IapFixture } from "../helpers/iap-fixture";

const T = "2026-01-01T00:00:00.000Z";
const SECRET = "whsec_test_member_check";
const ids = (p: string) => ({ b50: `${p}50`, b100: `${p}100`, b150: `${p}150`, b300: `${p}300`, b500: `${p}500`, b501: `${p}501` });
const PRICES = JSON.stringify({ month: ids("price_m"), year: ids("price_y") });
const DAY_MS = 86_400_000;
let fx: IapFixture;
let calls: { method: string; url: string; body: string }[];

function gymB(billing?: GymPlatformBilling, extra: Record<string, unknown> = {}) {
  fx.db.createGym({
    id: GYM_B, slug: "gym-b", name: "Gym B", tagline: null, description: null, ownerUserId: fx.adminB.id, contactEmail: "b@example.test", contactPhone: null,
    addressLine: "", latitude: null, longitude: null, status: "active", createdAt: T, updatedAt: T,
    ...(billing ? { platformBilling: billing } : {}),
    ...extra,
  });
}

async function sub(userId: string, body: unknown) {
  const { POST } = await import("@/app/api/staff/gym/subscription/route");
  return POST(new NextRequest("http://localhost/api/staff/gym/subscription", { method: "POST", headers: { "Content-Type": "application/json", Cookie: fx.cookie(userId) }, body: JSON.stringify(body) }));
}

async function invoicePaid(id: string, customer: string, extra: Record<string, unknown> = {}) {
  const { POST } = await import("@/app/api/webhooks/tenant-billing/route");
  const now = Math.floor(Date.now() / 1000);
  const raw = JSON.stringify({ id: `evt_${id}`, type: "invoice.paid", data: { object: { id: `in_${id}`, customer, ...extra, lines: { data: [{ period: { start: now, end: now + 30 * 86_400 } }] } } } });
  const sig = createHmac("sha256", SECRET).update(`${now}.${raw}`).digest("hex");
  return POST(new NextRequest("http://localhost/api/webhooks/tenant-billing", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": `t=${now},v1=${sig}` }, body: raw }));
}

beforeEach(async () => {
  fx = await createFixture();
  calls = [];
  vi.stubEnv("TENANT_BILLING_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
  vi.stubEnv("TENANT_PRICES", PRICES);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      calls.push({ method: init?.method ?? "GET", url, body: String(init?.body ?? "") });
      if (url.endsWith("/customers")) return new Response(JSON.stringify({ id: "cus_member1" }), { status: 200 });
      if (url.endsWith("/checkout/sessions")) return new Response(JSON.stringify({ url: "https://checkout.stripe.com/c/pay/test" }), { status: 200 });
      if (url.includes("/subscriptions?")) return new Response(JSON.stringify({ data: [{ id: "sub_1", items: { data: [{ id: "si_1" }] } }] }), { status: 200 });
      if (url.includes("/subscriptions/sub_1")) return new Response(JSON.stringify({ id: "sub_1" }), { status: 200 });
      return new Response("{}", { status: 404 });
    })
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fx.cleanup();
});

describe("the rules", () => {
  it("only applies when a gym is more than 25% above what it said AND in a higher band than it paid for", () => {
    expect(requiredBandFor(50, "b50", 62)).toBeNull(); // within 25%
    expect(requiredBandFor(50, "b50", 63)).toBe("b100"); // over 25% and in the next band
    expect(requiredBandFor(60, "b100", 74)).toBeNull(); // over 25% of 60 but still inside the band it paid for
    expect(requiredBandFor(50, "b50", 120)).toBe("b150");
    expect(requiredBandFor(170, "b300", 200)).toBeNull();
  });

  it("prices a new gym on the bigger of what it said and the members it already has", () => {
    expect(checkoutBand(170, 0)).toBe("b300");
    expect(checkoutBand(20, 120)).toBe("b150");
    expect(checkoutBand(0, 0)).toBe("b50");
  });

  it("accepts a whole number of members only", () => {
    for (const ok of [0, 1, 170, 100000]) expect(validDeclaredMembers(ok)).toBe(true);
    for (const bad of [-1, 1.5, 100001, "170", null, undefined, NaN]) expect(validDeclaredMembers(bad)).toBe(false);
  });

  describe("the first week: readings on day 6, 7 and 8", () => {
    const first = "2026-12-01T10:00:00.000Z";
    const at = (day: number) => new Date(new Date(first).getTime() + day * DAY_MS + 60_000);
    const base: GymPlatformBilling = { paidThrough: "2099-01-01", firstPaidAt: first, band: "b50", declaredMembers: 50 };
    const run = (billing: GymPlatformBilling, live: number, day: number) => memberCheckOutcome(billing, { live, peak: live }, at(day));
    const withState = (check: NonNullable<GymPlatformBilling["memberCheck"]>): GymPlatformBilling => ({ ...base, memberCheck: check });

    it("does nothing before day 6", () => {
      for (const day of [0, 3, 5]) expect(run(base, 200, day).kind).toBe("none");
    });

    it("notes the day-6 reading and does not warn on it", () => {
      const high = run(base, 120, 6);
      expect(high).toMatchObject({ kind: "set", check: { status: "watching", day6High: true }, notify: null });
      const low = run(base, 55, 6);
      expect(low).toMatchObject({ kind: "set", check: { status: "watching", day6High: false }, notify: null });
    });

    it("warns on day 7 whenever the gym is over the line, whatever day 6 said", () => {
      const afterHigh = run(withState({ status: "watching", checkedAt: first, day6High: true }), 120, 7);
      expect(afterHigh).toMatchObject({ kind: "set", check: { status: "warned", requiredBand: "b150", source: "first-week" }, notify: "warned" });
      const afterLow = run(withState({ status: "watching", checkedAt: first, day6High: false }), 120, 7);
      expect(afterLow).toMatchObject({ kind: "set", check: { status: "warned" }, notify: "warned" });
    });

    it("high on day 6 but not on day 7: waits and reads once more on day 8", () => {
      const watching = withState({ status: "watching", checkedAt: first, day6High: true });
      expect(run(watching, 55, 7).kind).toBe("none"); // not high on day 7: nothing yet
      expect(run(watching, 120, 8)).toMatchObject({ kind: "set", check: { status: "warned" }, notify: "warned" }); // high again on day 8
      expect(run(watching, 55, 8)).toMatchObject({ kind: "set", check: { status: "ok" }, notify: null }); // not high on day 7 or 8: carries on as normal
    });

    it("not high on day 6 or day 7: fine straight away", () => {
      const watching = withState({ status: "watching", checkedAt: first, day6High: false });
      expect(run(watching, 55, 7)).toMatchObject({ kind: "set", check: { status: "ok" }, notify: null });
    });

    it("a gym that was not read on day 6 (a missed day) is judged on the day it is first read from day 7", () => {
      expect(run(base, 120, 9)).toMatchObject({ kind: "set", check: { status: "warned" } });
      expect(run(base, 55, 9)).toMatchObject({ kind: "set", check: { status: "ok" } });
    });
  });

  it("a gym that never said how many members it has is never checked", () => {
    const billing: GymPlatformBilling = { paidThrough: "2099-01-01", firstPaidAt: "2026-01-01T00:00:00.000Z", band: "b50" };
    expect(memberCheckOutcome(billing, 500, new Date("2026-12-08T10:00:00.000Z")).kind).toBe("none");
  });

  it("pauses a gym that is still warned after the deadline, and a locked gym reports why", () => {
    const warnedAt = "2026-12-08T10:00:00.000Z";
    const lockAt = new Date(new Date(warnedAt).getTime() + 7 * DAY_MS).toISOString();
    const billing: GymPlatformBilling = {
      paidThrough: "2099-01-01", firstPaidAt: "2026-12-01T10:00:00.000Z", band: "b50", declaredMembers: 50,
      memberCheck: { status: "warned", checkedAt: warnedAt, warnedAt, lockAt, count: 120, requiredBand: "b150" },
    };
    expect(memberCheckOutcome(billing, 120, new Date("2026-12-14T10:00:00.000Z")).kind === "set" && memberCheckOutcome(billing, 120, new Date("2026-12-14T10:00:00.000Z"))).toMatchObject({ check: { status: "warned" }, notify: null });
    const late = memberCheckOutcome(billing, 120, new Date("2026-12-16T10:00:00.000Z"));
    expect(late).toMatchObject({ kind: "set", check: { status: "locked" }, notify: "locked" });
    const lockedBilling = { ...billing, memberCheck: { ...billing.memberCheck!, status: "locked" as const } };
    expect(tenantAccess({ platformBilling: lockedBilling }, new Date("2026-12-17T10:00:00.000Z"))).toMatchObject({ state: "locked", reason: "members" });
    // Moving up fixes it, whatever the state.
    const moved = memberCheckOutcome({ ...lockedBilling, band: "b150" }, 120, new Date("2026-12-17T10:00:00.000Z"));
    expect(moved).toMatchObject({ kind: "set", check: { status: "resolved" } });
    // Taking members off does not clear it: the count is the busiest day of the period, which the job passes in.
    expect(memberCheckOutcome(lockedBilling, 120, new Date("2026-12-17T10:00:00.000Z"))).toMatchObject({ kind: "set", check: { status: "locked" } });
  });
});

describe("yearly plans: a monthly check on the day of the month the gym first paid", () => {
  const first = "2026-12-01T10:00:00.000Z";
  const yearly: GymPlatformBilling = { paidThrough: "2027-12-01", firstPaidAt: first, band: "b50", interval: "year", declaredMembers: 50, memberCheck: { status: "ok", checkedAt: first } };

  it("warns when the year's busiest two-days-in-a-row count is in a bigger band, and moving up resolves it", () => {
    const march = new Date("2027-03-01T12:00:00.000Z");
    const out = memberCheckOutcome(yearly, { live: 40, peak: 120 }, march);
    expect(out).toMatchObject({ kind: "set", check: { status: "warned", requiredBand: "b150", source: "yearly", count: 120 }, notify: "warned" });
    const warned = (out as { check: NonNullable<GymPlatformBilling["memberCheck"]> }).check;
    // Taking members off does not clear a yearly warning: it is the year's peak.
    expect(memberCheckOutcome({ ...yearly, memberCheck: warned }, { live: 40, peak: 120 }, new Date("2027-03-02T12:00:00.000Z"))).toMatchObject({ kind: "set", check: { status: "warned" } });
    // Moving up fixes it.
    expect(memberCheckOutcome({ ...yearly, band: "b150", memberCheck: warned }, { live: 40, peak: 120 }, new Date("2027-03-02T12:00:00.000Z"))).toMatchObject({ kind: "set", check: { status: "resolved" } });
    // And it is paused if the 7 days pass.
    expect(memberCheckOutcome({ ...yearly, memberCheck: warned }, { live: 40, peak: 120 }, new Date("2027-03-09T12:00:00.000Z"))).toMatchObject({ kind: "set", check: { status: "locked" }, notify: "locked" });
  });

  it("checks once a month, only from the day of the month it first paid, and not in the first month", () => {
    expect(memberCheckOutcome(yearly, { live: 40, peak: 120 }, new Date("2026-12-20T12:00:00.000Z")).kind).toBe("none"); // first month
    expect(memberCheckOutcome({ ...yearly, firstPaidAt: "2026-12-15T10:00:00.000Z" }, { live: 40, peak: 120 }, new Date("2027-03-10T12:00:00.000Z")).kind).toBe("none"); // before the 15th
    const quiet = memberCheckOutcome(yearly, { live: 40, peak: 45 }, new Date("2027-03-01T12:00:00.000Z"));
    expect(quiet).toMatchObject({ kind: "set", check: { status: "ok", yearlyCheckedMonth: "2027-03" }, notify: null });
    const done = (quiet as { check: NonNullable<GymPlatformBilling["memberCheck"]> }).check;
    expect(memberCheckOutcome({ ...yearly, memberCheck: done }, { live: 40, peak: 120 }, new Date("2027-03-20T12:00:00.000Z")).kind).toBe("none"); // already checked this month
    expect(memberCheckOutcome({ ...yearly, memberCheck: done }, { live: 40, peak: 120 }, new Date("2027-04-01T12:00:00.000Z"))).toMatchObject({ kind: "set", check: { status: "warned" } });
  });

  it("does not apply to monthly plans", () => {
    expect(memberCheckOutcome({ ...yearly, interval: "month" }, { live: 40, peak: 120 }, new Date("2027-03-01T12:00:00.000Z")).kind).toBe("none");
  });
});

describe("checkout asks how many members", () => {
  it("refuses to start without a member count when plans by size are on", async () => {
    gymB();
    const res = await sub(fx.adminB.id, { action: "checkout" });
    expect(res.status).toBe(400);
    expect((await res.json()).message).toMatch(/how many members/i);
    expect(calls.some((c) => c.url.endsWith("/checkout/sessions"))).toBe(false);
  });

  it("prices on what the gym says (170 members is the 151 to 300 plan) and remembers it for the first payment", async () => {
    gymB();
    const res = await sub(fx.adminB.id, { action: "checkout", memberCount: 170 });
    expect(res.status).toBe(200);
    const checkout = calls.find((c) => c.url.endsWith("/checkout/sessions"))!;
    expect(checkout.body).toContain("price_m300");
    expect(fx.db.findGymById(GYM_B)?.pendingDeclaredMembers).toBe(170);
  });

  it("does not ask a gym that is already paying", async () => {
    gymB({ paidThrough: "2099-01-01", stripeCustomerId: "cus_member1", band: "b50", interval: "month" });
    const res = await sub(fx.adminB.id, { action: "checkout" });
    expect(res.status).toBe(200);
  });

  it("the first payment records the plan from what the gym said, and keeps the number", async () => {
    gymB(undefined, { pendingStripeCustomerId: "cus_member1", pendingDeclaredMembers: 170 });
    await invoicePaid("first", "cus_member1");
    const gym = fx.db.findGymById(GYM_B)!;
    expect(gym.platformBilling?.band).toBe("b300");
    expect(gym.platformBilling?.declaredMembers).toBe(170);
    expect(gym.pendingDeclaredMembers).toBeUndefined();
  });
});

describe("moving up a plan in the middle of a period", () => {
  const paying: GymPlatformBilling = {
    paidThrough: "2099-01-01", stripeCustomerId: "cus_member1", band: "b50", interval: "month", firstPaidAt: "2026-12-01T10:00:00.000Z", declaredMembers: 50,
    memberHighWater: { peak: 70, since: "2026-12-01" },
  };

  it("charges the difference at once, keeps the billing date, and clears the warning", async () => {
    gymB({ ...paying, memberCheck: { status: "warned", checkedAt: T, warnedAt: T, lockAt: T, count: 70, requiredBand: "b100" } });
    const res = await sub(fx.adminB.id, { action: "upgrade" });
    expect(res.status).toBe(200);
    const change = calls.find((c) => c.method === "POST" && c.url.includes("/subscriptions/sub_1"))!;
    expect(change.body).toContain("price_m100");
    expect(change.body).toContain("proration_behavior=always_invoice");
    expect(change.body).toContain("payment_behavior=error_if_incomplete");
    expect(change.body).not.toContain("billing_cycle_anchor");
    const gym = fx.db.findGymById(GYM_B)!;
    expect(gym.platformBilling?.band).toBe("b100");
    expect(gym.platformBilling?.memberCheck?.status).toBe("resolved");
    expect(gym.platformBilling?.paidThrough).toBe("2099-01-01");
  });

  it("refuses when the plan already covers the members", async () => {
    gymB({ ...paying, memberHighWater: { peak: 40, since: "2026-12-01" } });
    const res = await sub(fx.adminB.id, { action: "upgrade" });
    expect(res.status).toBe(400);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("changes nothing when the card cannot pay", async () => {
    gymB(paying);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
        calls.push({ method: init?.method ?? "GET", url, body: String(init?.body ?? "") });
        if (url.includes("/subscriptions?")) return new Response(JSON.stringify({ data: [{ id: "sub_1", items: { data: [{ id: "si_1" }] } }] }), { status: 200 });
        return new Response("{}", { status: 402 });
      })
    );
    const res = await sub(fx.adminB.id, { action: "upgrade" });
    expect(res.status).toBe(402);
    expect(fx.db.findGymById(GYM_B)?.platformBilling?.band).toBe("b50");
  });

  it("the invoice for the plan change is not treated as a renewal", async () => {
    gymB({ ...paying, paidThrough: "2026-12-31" });
    await invoicePaid("upgrade", "cus_member1", { billing_reason: "subscription_update" });
    const billing = fx.db.findGymById(GYM_B)?.platformBilling;
    expect(billing?.paidThrough).toBe("2026-12-31");
    expect(billing?.memberHighWater?.peak).toBe(70);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });
});

describe("the daily check", () => {
  // The fixture gym has one member; this adds more so the real count on the day is what the check sees.
  function addMembers(n: number) {
    for (let i = 0; i < n; i += 1) fx.db.createUserWithRole(`extra${i}@example.test`, "x", "member", GYM_B);
  }

  it("warns a gym once, then pauses it when the week is up and it has not moved", async () => {
    const eightDaysAgo = new Date(Date.now() - 8 * DAY_MS).toISOString();
    gymB({ paidThrough: "2099-01-01", stripeCustomerId: "cus_member1", band: "b50", interval: "month", firstPaidAt: eightDaysAgo, declaredMembers: 50, memberHighWater: { peak: 70, since: "2026-12-01" } });
    addMembers(69); // 70 members on the day
    const { tenantMemberCheckJob } = await import("@/lib/jobs/tenant-member-check");

    expect(await tenantMemberCheckJob.run()).toMatch(/Warned 1 gym/);
    let check = fx.db.findGymById(GYM_B)?.platformBilling?.memberCheck;
    expect(check?.status).toBe("warned");
    expect(check?.requiredBand).toBe("b100");
    const note = fx.db.findNotificationByDedupeKey(fx.adminB.id, `tenant-member-check:${GYM_B}:warned:${check?.warnedAt}`);
    expect(note?.body).toContain("info@sandccoaching.com");
    expect(note?.body).toMatch(/renewal date does not change/);

    // Running again the same day changes nothing and does not warn twice.
    expect(await tenantMemberCheckJob.run()).toMatch(/No gym needed/);

    // The week passes.
    const gym = fx.db.findGymById(GYM_B)!;
    fx.db.saveGym({ ...gym, platformBilling: { ...gym.platformBilling!, memberCheck: { ...check!, lockAt: new Date(Date.now() - 1000).toISOString() } } });
    expect(await tenantMemberCheckJob.run()).toMatch(/paused 1/);
    check = fx.db.findGymById(GYM_B)?.platformBilling?.memberCheck;
    expect(check?.status).toBe("locked");
    expect(tenantAccess(fx.db.findGymById(GYM_B), new Date())).toMatchObject({ state: "locked", reason: "members" });
  });

  it("leaves a gym alone when it is within 25% of what it said", async () => {
    const eightDaysAgo = new Date(Date.now() - 8 * DAY_MS).toISOString();
    gymB({ paidThrough: "2099-01-01", stripeCustomerId: "cus_member1", band: "b50", interval: "month", firstPaidAt: eightDaysAgo, declaredMembers: 50, memberHighWater: { peak: 55, since: "2026-12-01" } });
    addMembers(54); // 55 members on the day
    const { tenantMemberCheckJob } = await import("@/lib/jobs/tenant-member-check");
    await tenantMemberCheckJob.run();
    expect(fx.db.findGymById(GYM_B)?.platformBilling?.memberCheck?.status).toBe("ok");
  });

  it("does nothing unless plans by size are on", async () => {
    vi.stubEnv("TENANT_PRICES", "");
    const { tenantMemberCheckJob } = await import("@/lib/jobs/tenant-member-check");
    expect(await tenantMemberCheckJob.run()).toMatch(/not switched on/);
  });
});
