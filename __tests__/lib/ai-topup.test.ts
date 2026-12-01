// AI allowance top-ups (lib/ai-topup.ts): the pure rules, the credit-aware spending check and settle in the real datastore, S&C's own Stripe webhook that adds the credit, and the
// route that starts the payment. Amounts are TEST values; USD and EUR are 1:1 here (AI_USD_PER_EUR=1) so the arithmetic is readable.
import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  creditCentsFor,
  creditState,
  overflowDrawUsd,
  TOPUP_MAX_EUR,
  TOPUP_MIN_EUR,
  topUpExpiresAt,
  validTopUpEur,
  topUpMinEur,
  type AiTopUp,
  type AiTopUpDraw,
} from "@/lib/ai-topup";

import { createFixture, GYM_B, type IapFixture } from "../helpers/iap-fixture";

const DAY = 86_400_000;
const WINDOW = 30 * DAY;
const T = "2026-01-01T00:00:00.000Z";
const SECRET = "whsec_topup_test_secret";
let fx: IapFixture;

const iso = (ms: number) => new Date(ms).toISOString();
const topUp = (over: Partial<AiTopUp> = {}): AiTopUp => ({ id: "t1", gymId: "g", paymentRef: "cs_1", paidCents: 10000, creditCents: 7500, createdAt: iso(0), expiresAt: iso(60 * DAY), ...over });
const draw = (usd: number, atMs: number, id = `d${atMs}`): AiTopUpDraw => ({ id, gymId: "g", usd, createdAt: iso(atMs) });

describe("the rules", () => {
  it("accepts whole euros from 5 to 500 and nothing else", () => {
    for (const ok of [5, 10, 20, 50, 100, 500]) expect(validTopUpEur(ok)).toBe(true);
    for (const bad of [4, 501, 0, -10, 10.5, NaN, Infinity, "20", null, undefined]) expect(validTopUpEur(bad)).toBe(false);
    expect([TOPUP_MIN_EUR, TOPUP_MAX_EUR]).toEqual([5, 500]);
  });

  it("the minimum can be lowered to 1 to 4 for a small real test, but never raised or set to nonsense", () => {
    expect(topUpMinEur({})).toBe(5);
    expect(topUpMinEur({ TENANT_AI_TOPUP_MIN_EUR: "1" })).toBe(1);
    expect(topUpMinEur({ TENANT_AI_TOPUP_MIN_EUR: "3" })).toBe(3);
    for (const bad of ["0", "-1", "6", "100", "abc", "1.5", ""]) expect(topUpMinEur({ TENANT_AI_TOPUP_MIN_EUR: bad })).toBe(5);
  });

  it("turns 75% of what was paid into credit, never rounding up", () => {
    expect(creditCentsFor(10000)).toBe(7500);
    expect(creditCentsFor(1000)).toBe(750);
    expect(creditCentsFor(500)).toBe(375);
    expect(creditCentsFor(999)).toBe(749); // 749.25 down
  });

  it("lasts until the end of the FOLLOWING 30-day cycle, counted from the gym's first paid day", () => {
    const first = Date.parse("2026-01-01T00:00:00.000Z");
    // Bought on day 12 of cycle one: valid to the end of cycle two (day 60).
    expect(topUpExpiresAt(iso(first), first + 12 * DAY)).toBe(iso(first + 60 * DAY));
    // Bought on the very first day: still the end of the NEXT cycle.
    expect(topUpExpiresAt(iso(first), first)).toBe(iso(first + 60 * DAY));
    // Bought on day 29: still cycle one, so valid to day 60.
    expect(topUpExpiresAt(iso(first), first + 29 * DAY)).toBe(iso(first + 60 * DAY));
    // Bought on day 30 (cycle two starts): valid to the end of cycle three (day 90).
    expect(topUpExpiresAt(iso(first), first + 30 * DAY)).toBe(iso(first + 90 * DAY));
    // No paid days yet, or a clock before the first payment: no expiry to give.
    expect(topUpExpiresAt(undefined, first)).toBeNull();
    expect(topUpExpiresAt(iso(first), first - DAY)).toBeNull();
  });

  it("takes only the overflow of a call beyond the base allowance from credit", () => {
    expect(overflowDrawUsd(5, 3, 10)).toBe(0); // inside the allowance
    expect(overflowDrawUsd(9, 3, 10)).toBe(2); // crosses the line: 2 is over
    expect(overflowDrawUsd(12, 3, 10)).toBe(3); // already over: all of it
  });
});

describe("what credit is left", () => {
  it("starts as the full credit and goes down by what was drawn", () => {
    const s = creditState([topUp()], [draw(2, 5 * DAY)], 10 * DAY, 1, WINDOW);
    expect(s.availableEur).toBeCloseTo(73);
    expect(s.active).toHaveLength(1);
  });

  it("uses the soonest-to-expire top-up first", () => {
    const early = topUp({ id: "early", creditCents: 1000, expiresAt: iso(40 * DAY) });
    const late = topUp({ id: "late", creditCents: 1000, expiresAt: iso(70 * DAY) });
    const s = creditState([late, early], [draw(4, DAY)], 2 * DAY, 1, WINDOW);
    expect(s.active.find((a) => a.id === "early")?.remainingEur).toBeCloseTo(6);
    expect(s.active.find((a) => a.id === "late")?.remainingEur).toBeCloseTo(10);
  });

  it("loses whatever is left of a top-up once it expires, and does not touch a top-up that was not valid yet", () => {
    const s = creditState([topUp({ expiresAt: iso(60 * DAY) })], [draw(2, DAY)], 61 * DAY, 1, WINDOW);
    expect(s.availableEur).toBe(0);
    expect(s.active).toHaveLength(0);
    const later = topUp({ id: "later", createdAt: iso(20 * DAY), expiresAt: iso(80 * DAY), creditCents: 1000 });
    // A draw on day 1 cannot come out of a top-up bought on day 20.
    expect(creditState([later], [draw(5, DAY)], 25 * DAY, 1, WINDOW).availableEur).toBeCloseTo(10);
  });

  it("does not give credit back when the use that drew it ages out of the 30 days", () => {
    const s = creditState([topUp({ expiresAt: iso(200 * DAY) })], [draw(2, DAY)], 40 * DAY, 1, WINDOW);
    expect(s.availableEur).toBeCloseTo(73);
    expect(s.usedInWindowUsd).toBe(0); // out of the window, so it no longer lifts the ceiling
    expect(creditState([topUp({ expiresAt: iso(200 * DAY) })], [draw(2, 20 * DAY)], 40 * DAY, 1, WINDOW).usedInWindowUsd).toBe(2);
  });
});

function gymB() {
  fx.db.createGym({
    id: GYM_B, slug: "gym-b", name: "Gym B", tagline: null, description: null, ownerUserId: fx.adminB.id, contactEmail: "b@example.test", contactPhone: null,
    addressLine: "", latitude: null, longitude: null, status: "active", createdAt: T, updatedAt: T,
    platformBilling: { paidThrough: "2099-01-01", stripeCustomerId: "cus_GYMB0001", firstPaidAt: iso(Date.now() - 10 * DAY), band: "b50" },
  });
}
function spend(userId: string, usd: number, ageMs = 0) {
  fx.db.createAiUsageLog({ id: `l_${Math.random()}`, userId, feature: "coach_chat", model: "m", inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0, costUsd: usd, allowanceKind: "free", createdAt: iso(Date.now() - ageMs) } as never);
}
const CAP = { gymId: GYM_B, usd: 10, topUp: { usdPerEur: 1 } };
function reserve(userId: string, reserveUsd: number, gymPool: typeof CAP | { gymId: string; usd: number }) {
  return fx.db.reserveAiBudget({ userId, feature: "coach_chat", kind: "free", reserveUsd, budgetUsd: 100000, windowMs: WINDOW, gymPool, ttlMs: 60_000 });
}
function buy(over: Partial<AiTopUp> = {}) {
  return fx.db.addAiTopUp({ id: `t_${Math.random()}`, gymId: GYM_B, paymentRef: `cs_${Math.random()}`, paidCents: 10000, creditCents: 7500, createdAt: iso(Date.now() - DAY), expiresAt: iso(Date.now() + 50 * DAY), ...over });
}

describe("the spending check with credit", () => {
  beforeEach(async () => {
    fx = await createFixture();
    vi.stubEnv("AI_USD_PER_EUR", "1");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fx.cleanup();
  });

  it("a gym with no credit is held to its base allowance, with or without the top-up setting", async () => {
    gymB();
    spend(fx.memberB.id, 9.5);
    expect((await reserve(fx.memberB.id, 2, CAP)).ok).toBe(false);
    expect((await reserve(fx.memberB.id, 2, { gymId: GYM_B, usd: 10 })).ok).toBe(false);
  });

  it("credit raises the ceiling by what it holds", async () => {
    gymB();
    buy(); // 75
    spend(fx.memberB.id, 9.5);
    expect((await reserve(fx.memberB.id, 60, CAP)).ok).toBe(true);
    const over = await reserve(fx.memberB.id, 70, CAP); // 9.5 + 60 held + 70 > 10 + 75
    expect(over.ok).toBe(false);
  });

  it("credit is ignored when the gym pool does not carry the top-up setting (switch off)", async () => {
    gymB();
    buy();
    spend(fx.memberB.id, 9.5);
    expect((await reserve(fx.memberB.id, 2, { gymId: GYM_B, usd: 10 })).ok).toBe(false);
  });

  it("expired credit gives nothing", async () => {
    gymB();
    buy({ createdAt: iso(Date.now() - 70 * DAY), expiresAt: iso(Date.now() - DAY) });
    spend(fx.memberB.id, 9.5);
    expect((await reserve(fx.memberB.id, 2, CAP)).ok).toBe(false);
  });

  it("settling a call that goes past the base allowance draws the overflow from credit, once", async () => {
    gymB();
    buy();
    spend(fx.memberB.id, 9);
    const hold = await reserve(fx.memberB.id, 3, CAP);
    expect(hold.ok).toBe(true);
    const log = { id: "l_call", userId: fx.memberB.id, feature: "coach_chat", model: "m", inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0, costUsd: 3, allowanceKind: "free", createdAt: iso(Date.now()) } as never;
    fx.db.settleAiReservation((hold as { id: string }).id, log, { gymId: GYM_B, baseUsd: 10 });
    const draws = fx.db.findAiTopUpDrawsByGymId(GYM_B);
    expect(draws).toHaveLength(1);
    expect(draws[0].usd).toBeCloseTo(2);
    // A second settle of the same hold changes nothing (it is already gone, nothing to record).
    fx.db.settleAiReservation((hold as { id: string }).id, null, { gymId: GYM_B, baseUsd: 10 });
    expect(fx.db.findAiTopUpDrawsByGymId(GYM_B)).toHaveLength(1);
    // 12 used, 2 of it from credit: 73 left, ceiling 10 + 73 + 2 = 85, so 72 more fits and 74 does not.
    expect((await reserve(fx.memberB.id, 72, CAP)).ok).toBe(true);
  });

  it("a call inside the base allowance draws nothing", async () => {
    gymB();
    buy();
    const hold = await reserve(fx.memberB.id, 1, CAP);
    const log = { id: "l_small", userId: fx.memberB.id, feature: "coach_chat", model: "m", inputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 0, costUsd: 1, allowanceKind: "free", createdAt: iso(Date.now()) } as never;
    fx.db.settleAiReservation((hold as { id: string }).id, log, { gymId: GYM_B, baseUsd: 10 });
    expect(fx.db.findAiTopUpDrawsByGymId(GYM_B)).toHaveLength(0);
  });

  it("each payment adds credit once", async () => {
    gymB();
    expect(buy({ paymentRef: "cs_same" }).created).toBe(true);
    expect(buy({ paymentRef: "cs_same" }).created).toBe(false);
    expect(fx.db.findAiTopUpsByGymId(GYM_B)).toHaveLength(1);
  });

  it("the usage view refills the bar with credit and lists what is left, only while the switch is on", async () => {
    gymB();
    vi.stubEnv("AI_TENANT_GYM_CAPS_EUR", JSON.stringify({ b50: 10, b100: 20, b150: 30, b300: 40, b500: 50, b501: 60 }));
    spend(fx.memberB.id, 10);
    const { gymAiUsage } = await import("@/lib/ai-gym-cap");
    expect(gymAiUsage(GYM_B)?.share).toBeCloseTo(1);
    buy();
    vi.stubEnv("TENANT_AI_TOPUP_ENABLED", "true");
    const view = gymAiUsage(GYM_B);
    expect(view?.share).toBeCloseTo(10 / 85);
    expect(view?.credit?.percentLeft).toBe(100); // a percentage only, never the euro value of the credit
    expect(JSON.stringify(view?.credit)).not.toMatch(/75|Eur/);
    vi.stubEnv("TENANT_AI_TOPUP_ENABLED", "false");
    expect(gymAiUsage(GYM_B)?.share).toBeCloseTo(1);
  });
});

describe("S&C's Stripe confirms a top-up", () => {
  beforeEach(async () => {
    fx = await createFixture();
    vi.stubEnv("TENANT_BILLING_WEBHOOK_SECRET", SECRET);
    gymB();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fx.cleanup();
  });

  async function webhook(event: unknown) {
    const mod = await import("@/app/api/webhooks/tenant-billing/route");
    const raw = JSON.stringify(event);
    const ts = Math.floor(Date.now() / 1000);
    const sig = createHmac("sha256", SECRET).update(`${ts}.${raw}`).digest("hex");
    return mod.POST(new NextRequest("http://localhost/api/webhooks/tenant-billing", { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": `t=${ts},v1=${sig}` }, body: raw }));
  }
  const session = (eventId: string, over: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) => ({
    id: eventId,
    type: "checkout.session.completed",
    data: { object: { id: `cs_${eventId}`, mode: "payment", payment_status: "paid", currency: "eur", customer: "cus_GYMB0001", amount_subtotal: 10000, metadata: { kind: "ai_topup", gym_id: GYM_B, ...meta }, ...over } },
  });

  it("adds 75% of what Stripe says was paid, valid to the end of the following cycle", async () => {
    expect((await webhook(session("evt_1"))).status).toBe(200);
    const [t] = fx.db.findAiTopUpsByGymId(GYM_B);
    expect(t).toMatchObject({ paidCents: 10000, creditCents: 7500, paymentRef: "cs_evt_1" });
    const first = Date.parse(fx.db.findGymById(GYM_B)!.platformBilling!.firstPaidAt!);
    expect(t.expiresAt).toBe(iso(first + 60 * DAY)); // bought ~10 days into cycle one
  });

  it("adds credit once even if Stripe delivers the same payment twice (two event ids)", async () => {
    await webhook(session("evt_a", { id: "cs_same" }));
    await webhook(session("evt_b", { id: "cs_same" }));
    expect(fx.db.findAiTopUpsByGymId(GYM_B)).toHaveLength(1);
  });

  it("ignores a top-up that is unpaid, in another currency, out of range, for an unknown customer, or for a different gym than the customer's", async () => {
    await webhook(session("evt_u", { payment_status: "unpaid" }));
    await webhook(session("evt_c", { currency: "usd" }));
    await webhook(session("evt_lo", { amount_subtotal: 400 }));
    await webhook(session("evt_hi", { amount_subtotal: 50100 }));
    await webhook(session("evt_cust", { customer: "cus_NOBODY001" }));
    await webhook(session("evt_gym", {}, { gym_id: "some-other-gym" }));
    await webhook(session("evt_kind", {}, { kind: "something_else" }));
    expect(fx.db.findAiTopUpsByGymId(GYM_B)).toHaveLength(0);
  });

  it("does not let the top-up's own invoice move the paid-through date", async () => {
    const before = fx.db.findGymById(GYM_B)!.platformBilling!.paidThrough;
    const res = await webhook({ id: "evt_inv", type: "invoice.paid", data: { object: { id: "in_topup", customer: "cus_GYMB0001", metadata: { kind: "ai_topup" }, lines: { data: [{ period: { start: 1, end: 4_102_444_800 } }] } } } });
    expect(res.status).toBe(200);
    expect(fx.db.findGymById(GYM_B)!.platformBilling!.paidThrough).toBe(before);
  });
});

describe("the route that starts a top-up payment", () => {
  beforeEach(async () => {
    fx = await createFixture();
    gymB();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fx.cleanup();
  });

  async function call(userId: string, body: unknown) {
    const mod = await import("@/app/api/staff/gym/ai-topup/route");
    return mod.POST(new NextRequest("http://localhost/api/staff/gym/ai-topup", { method: "POST", headers: { "Content-Type": "application/json", Cookie: fx.cookie(userId) }, body: JSON.stringify(body) }));
  }

  it("is not there while the switch is off", async () => {
    expect((await call(fx.adminB.id, { amountEur: 20 })).status).toBe(404);
  });

  it("checks the amount, the gym and the payment set-up, then returns the Stripe page", async () => {
    vi.stubEnv("TENANT_AI_TOPUP_ENABLED", "true");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
    vi.stubEnv("TENANT_PLATFORM_PRICE_ID", "price_x");
    expect((await call(fx.adminB.id, { amountEur: 4 })).status).toBe(400);
    expect((await call(fx.adminB.id, { amountEur: 12.5 })).status).toBe(400);
    expect((await call(fx.adminA.id, { amountEur: 20 })).status).toBe(403); // S&C's own gym
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ url: "https://checkout.stripe.com/c/pay/cs_test_1" }), { status: 200 }));
    const res = await call(fx.adminB.id, { amountEur: 20 });
    expect(res.status).toBe(200);
    expect((await res.json()).data.url).toBe("https://checkout.stripe.com/c/pay/cs_test_1");
    const sent = String((fetchMock.mock.calls[0][1] as { body: string }).body);
    expect(sent).toContain("unit_amount%5D=2000");
    expect(sent).toContain("customer=cus_GYMB0001");
    expect(sent).toContain("metadata%5Bkind%5D=ai_topup");
    expect(fx.db.findAiTopUpsByGymId(GYM_B)).toHaveLength(0); // nothing credited until Stripe confirms
  });
});
