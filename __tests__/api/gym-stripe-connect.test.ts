// Automatic payments on a gym's OWN Stripe account, run through the real routes against a real throwaway datastore with a pretend Stripe
// (global fetch). What must hold: a gym member's payment is made on that gym's account with no cut taken; it gives them what they bought
// with nothing recorded by hand; a gym's account can never touch anyone outside that gym; S&C's own books and checkout are unaffected.
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { MEMBER_SESSION_LIFETIME_MS, signSession } from "@/lib/session";

vi.mock("@/lib/push", () => ({ sendPush: vi.fn() }));
vi.mock("@/lib/booking-emails", () => ({ sendBookingConfirmationEmail: vi.fn() }));

const dir = mkdtempSync(path.join(tmpdir(), "gym-connect-"));
const saved = { ...process.env };
const SECRETS = { connect: "whsec_connect_test", platform: "whsec_platform_test" };
Object.assign(process.env, {
  DATA_DIR: dir,
  STRIPE_SECRET_KEY: "sk_test_pretend",
  STRIPE_WEBHOOK_SECRET: SECRETS.platform,
  STRIPE_CONNECT_WEBHOOK_SECRET: SECRETS.connect,
  STRIPE_CONNECT_ENABLED: "true",
  APP_URL: "https://example.test",
});

type Call = { method: string; url: string; account: string | null; body: string };
const calls: Call[] = [];
let cardPayments = "restricted";
let sessions = 0;
let accounts = 0;
const stripe = vi.fn(async (input: string | URL, init?: RequestInit) => {
  const url = String(input);
  const headers = (init?.headers ?? {}) as Record<string, string>;
  calls.push({ method: init?.method ?? "GET", url, account: headers["Stripe-Account"] ?? null, body: String(init?.body ?? "") });
  const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
  if (url.endsWith("/v2/core/accounts")) return json({ id: `acct_gym${++accounts}` });
  if (url.endsWith("/v2/core/account_links")) return json({ url: "https://accounts.stripe.com/r/x" });
  if (url.includes("/v2/core/accounts/")) return json({ configuration: { merchant: { capabilities: { card_payments: { status: cardPayments } } } } });
  if (url.endsWith("/v1/checkout/sessions")) return json({ id: `cs_${++sessions}`, url: `https://checkout.stripe.com/c/${sessions}` });
  if (url.includes("/billing_portal/configurations")) return json(init?.method === "POST" ? { id: "bpc_1" } : { data: [] });
  if (url.includes("/billing_portal/sessions")) return json({ url: "https://billing.stripe.com/p/x" });
  return json({});
});

let db: typeof import("@/lib/db");
let payments: typeof import("@/lib/payments");
const NOW = "2026-01-01T00:00:00.000Z";
const ids = {} as Record<"sncMember" | "aMember" | "aAdmin" | "aCoach" | "bMember" | "bAdmin" | "sncAdmin", string>;

function person(email: string, role: "member" | "admin" | "coach", gymId: string | null) {
  const user = db.createUserWithRole(email, "hash", role, gymId);
  db.saveProfile({ userId: user.id, fullName: email, emergencyContactName: "A Person", emergencyContactPhone: "+353 83 000 0000" } as never);
  return user.id;
}

function offer(id: string, gymId: string | null, type: "membership" | "pass", stripePriceId: string | null = null) {
  db.saveMembershipCategory({ id: `cat-${id}`, gymId, name: id, slug: id, description: null, visible: true, sortOrder: 0, createdAt: NOW, updatedAt: NOW } as never);
  db.saveMembershipPackage({
    id: `pkg-${id}`, categoryId: `cat-${id}`, name: id, slug: id, shortDescription: null, fullDescription: null, packageType: type,
    sessionAllowanceType: type === "membership" ? "unlimited" : "single_use", sessionAllowanceCount: type === "membership" ? null : 1,
    eligibleClassTypes: [], visible: true, sortOrder: 0, stripeProductId: null, deliveryChannel: "in_person", billingChannel: "stripe_web",
    accessType: type, createdAt: NOW, updatedAt: NOW,
  } as never);
  db.saveMembershipBillingOption({
    id: `opt-${id}`, packageId: `pkg-${id}`, name: id, billingType: type === "membership" ? "recurring" : "one_time",
    intervalUnit: type === "membership" ? "month" : null, intervalCount: type === "membership" ? 1 : null, amountCents: 5000,
    currency: "eur", visible: true, sortOrder: 0, stripePriceId, paymentLinkUrl: "https://buy.stripe.com/old-link", createdAt: NOW, updatedAt: NOW,
  } as never);
}

async function post(route: string, userId: string, body: unknown) {
  const { POST } = (await import(/* @vite-ignore */ route)) as { POST: (r: NextRequest) => Promise<Response> };
  const res = await POST(new NextRequest("http://localhost/api", { method: "POST", headers: { "Content-Type": "application/json", Cookie: `session=${signSession({ userId }, MEMBER_SESSION_LIFETIME_MS)}` }, body: JSON.stringify(body) }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

let events = 0;
async function webhook(which: "connect" | "platform", event: Record<string, unknown>, secret: string = SECRETS[which]) {
  const route = which === "connect" ? "@/app/api/webhooks/stripe-connect/route" : "@/app/api/stripe/webhook/route";
  const { POST } = (await import(/* @vite-ignore */ route)) as { POST: (r: NextRequest) => Promise<Response> };
  const raw = JSON.stringify({ id: `evt_${++events}`, livemode: false, ...event });
  const t = Math.floor(Date.now() / 1000);
  const signature = `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`;
  const res = await POST(new NextRequest("http://localhost/hook", { method: "POST", headers: { "stripe-signature": signature }, body: raw }));
  return { status: res.status, body: (await res.json()) as { message?: string } };
}

const paid = (account: string | undefined, sessionId: string, more: Record<string, unknown> = {}) => ({
  type: "checkout.session.completed",
  ...(account ? { account } : {}),
  data: { object: { id: sessionId, mode: "payment", payment_status: "paid", payment_intent: `pi_${sessionId}`, ...more } },
});
const subscribed = (account: string, sessionId: string, subscription: string) => ({
  type: "checkout.session.completed",
  account,
  data: { object: { id: sessionId, mode: "subscription", subscription, customer: "cus_a" } },
});

const CHECKOUT = "@/app/api/membership/checkout/route";
const CONNECT = "@/app/api/staff/gym/stripe-connect/route";
const PORTAL = "@/app/api/membership/billing-portal/route";
const lastCheckout = () => calls.filter((c) => c.url.endsWith("/v1/checkout/sessions")).at(-1)!;

beforeAll(async () => {
  vi.stubGlobal("fetch", stripe);
  db = await import("@/lib/db");
  payments = await import("@/lib/payments");
  for (const [id, name] of [["gym-a", "Gym A"], ["gym-b", "Gym B"]]) {
    db.createGym({ id, slug: id, name, tagline: null, description: null, ownerUserId: "", contactEmail: `${id}@x.test`, contactPhone: null, addressLine: "x", latitude: 0, longitude: 0, status: "active", createdAt: NOW, updatedAt: NOW });
  }
  ids.sncMember = person("snc-member@x.test", "member", null);
  ids.sncAdmin = person("snc-admin@x.test", "admin", null);
  ids.aMember = person("a-member@x.test", "member", "gym-a");
  ids.aAdmin = person("a-admin@x.test", "admin", "gym-a");
  ids.aCoach = person("a-coach@x.test", "coach", "gym-a");
  ids.bMember = person("b-member@x.test", "member", "gym-b");
  ids.bAdmin = person("b-admin@x.test", "admin", "gym-b");
  offer("snc", null, "pass", "price_snc");
  offer("a-pass", "gym-a", "pass", "price_must_not_travel");
  offer("a-monthly", "gym-a", "membership");
  offer("b-pass", "gym-b", "pass");
}, 60_000);

afterAll(() => {
  vi.unstubAllGlobals();
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  calls.length = 0;
});

describe("Connect Stripe", () => {
  it("makes one account per gym, with the gym paying Stripe's fees and Stripe carrying its losses", async () => {
    const res = await post(CONNECT, ids.aAdmin, {});
    expect(res.body.url).toBe("https://accounts.stripe.com/r/x");
    const created = JSON.parse(calls.find((c) => c.url.endsWith("/v2/core/accounts"))!.body);
    expect(created.dashboard).toBe("full");
    expect(created.defaults.responsibilities).toEqual({ fees_collector: "stripe", losses_collector: "stripe" });
    await post(CONNECT, ids.aAdmin, {});
    expect(accounts).toBe(1);
    expect(db.findGymById("gym-a")!.stripeConnect!.accountId).toBe("acct_gym1");
  });

  it("is for that gym's owner or admin only, never S&C's own gym or a member", async () => {
    expect((await post(CONNECT, ids.sncAdmin, {})).status).toBe(403);
    expect((await post(CONNECT, ids.aMember, {})).status).toBe(403);
    expect((await post(CONNECT, ids.aCoach, {})).status).toBe(403);
  });

  it("sends members to pay at the gym until Stripe says the account can take cards", async () => {
    const res = await post(CHECKOUT, ids.aMember, { billingOptionId: "opt-a-pass" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("pay_at_gym");
    expect(calls.some((c) => c.url.includes("checkout"))).toBe(false);
    cardPayments = "active";
    const { refreshGymStripe } = await import("@/lib/gym-stripe");
    expect(await refreshGymStripe("gym-a")).toBe("ready");
    await post(CONNECT, ids.bAdmin, {});
    expect(await refreshGymStripe("gym-b")).toBe("ready");
  });
});

describe("a gym member paying by card", () => {
  it("is charged on the gym's own account, with no cut and none of S&C's price ids", async () => {
    const res = await post(CHECKOUT, ids.aMember, { billingOptionId: "opt-a-pass" });
    expect(res.status).toBe(200);
    expect(res.body.external).toBeUndefined();
    const call = lastCheckout();
    expect(call.account).toBe("acct_gym1");
    expect(call.body).not.toContain("price_must_not_travel");
    expect(call.body).not.toMatch(/application_fee|transfer_data|on_behalf_of/);
  });

  it("gets nothing from S&C's webhook, another gym's account, a pretend-money event or a bad signature", async () => {
    const sessionId = db.findPurchasesByUserId(ids.aMember)[0].providerOrderId!;
    expect((await webhook("platform", paid(undefined, sessionId))).body.message).toMatch(/no matching purchase/i);
    expect((await webhook("platform", paid("acct_gym1", sessionId))).body.message).toMatch(/ignored/i);
    expect((await webhook("connect", paid("acct_gym2", sessionId))).body.message).toMatch(/no matching purchase/i);
    expect((await webhook("connect", paid("acct_nobody", sessionId))).body.message).toMatch(/unknown account/i);
    expect((await webhook("connect", { ...paid("acct_gym1", sessionId), livemode: true })).body.message).toMatch(/wrong mode/i);
    expect((await webhook("connect", paid("acct_gym1", sessionId), SECRETS.platform)).status).toBe(401);
    expect(payments.purchasedPassBalance(ids.aMember)).toBe(0);
  });

  it("gets their pass by itself when their gym's account confirms it", async () => {
    const sessionId = db.findPurchasesByUserId(ids.aMember)[0].providerOrderId!;
    expect((await webhook("connect", paid("acct_gym1", sessionId))).status).toBe(200);
    expect(payments.purchasedPassBalance(ids.aMember)).toBe(1);
  });

  it("gets a monthly membership that renews, goes overdue and ends by itself, none of it in S&C's books", async () => {
    await post(CHECKOUT, ids.aMember, { billingOptionId: "opt-a-monthly" });
    expect(lastCheckout().account).toBe("acct_gym1");
    const pending = db.findSubscriptionByUserId(ids.aMember)!;
    await webhook("connect", subscribed("acct_gym1", pending.providerSetupOrderId!, "sub_a"));
    expect(db.findSubscriptionByUserId(ids.aMember)).toMatchObject({ status: "active", provider: "stripe", providerSubscriptionId: "sub_a", providerAccountId: "acct_gym1" });

    const end = Math.floor(Date.now() / 1000) + 90 * 86_400;
    await webhook("connect", { type: "invoice.paid", account: "acct_gym1", data: { object: { id: "in_1", subscription: "sub_a", amount_paid: 5000, currency: "eur", lines: { data: [{ period: { end } }] } } } });
    expect(db.findSubscriptionByUserId(ids.aMember)!.currentPeriodEnd).toBe(new Date(end * 1000).toISOString());
    expect(db.findAllRevenueEvents()).toHaveLength(0);

    // Another gym's account, or S&C's endpoint, naming this subscription changes nothing.
    await webhook("connect", { type: "customer.subscription.deleted", account: "acct_gym2", data: { object: { id: "sub_a" } } });
    await webhook("platform", { type: "customer.subscription.deleted", data: { object: { id: "sub_a" } } });
    expect(db.findSubscriptionByUserId(ids.aMember)!.status).toBe("active");

    await webhook("connect", { type: "invoice.payment_failed", account: "acct_gym1", data: { object: { subscription: "sub_a" } } });
    expect(db.findSubscriptionByUserId(ids.aMember)!.status).toBe("past_due");
  });

  it("shows a cancellation booked on Stripe, and takes it away if it is undone, without touching access", async () => {
    const { bookedCancellation } = await import("@/lib/booked-cancellation");
    const row = () => db.findSubscriptionByUserId(ids.aMember)!;
    const end = Math.floor(Date.now() / 1000) + 30 * 86_400;
    const updated = (account: string, created: number, object: Record<string, unknown>) =>
      webhook("connect", { type: "customer.subscription.updated", account, created, data: { object: { id: "sub_a", ...object } } });

    await updated("acct_gym2", 100, { cancel_at_period_end: true, cancel_at: end });
    expect(bookedCancellation(row())).toBeNull();

    await updated("acct_gym1", 200, { cancel_at_period_end: true, cancel_at: end });
    expect(bookedCancellation(row())).toEqual({ endsAt: new Date(end * 1000).toISOString() });
    expect(row().status).toBe("past_due");

    // A change Stripe made earlier but delivered late does not win.
    await updated("acct_gym1", 150, { cancel_at_period_end: false, cancel_at: null });
    expect(bookedCancellation(row())).not.toBeNull();

    // With no date from Stripe, the paid-up date is shown. A new subscription never inherits the old one's cancellation.
    await updated("acct_gym1", 300, { cancel_at_period_end: true });
    expect(bookedCancellation(row())).toEqual({ endsAt: row().currentPeriodEnd });
    expect(bookedCancellation({ ...row(), providerSubscriptionId: "sub_next" })).toBeNull();

    await updated("acct_gym1", 400, { cancel_at_period_end: false, cancel_at: null });
    expect(bookedCancellation(row())).toBeNull();
  });

  it("manages their card on their gym's account", async () => {
    const res = await post(PORTAL, ids.aMember, {});
    expect(res.body.url).toBe("https://billing.stripe.com/p/x");
    const portal = calls.filter((c) => c.url.includes("billing_portal"));
    expect(portal.every((c) => c.account === "acct_gym1")).toBe(true);
    expect(decodeURIComponent(portal.find((c) => c.method === "POST")!.body.replace(/\+/g, " "))).toContain("Gym A: your membership");
  });

  it("has their card subscription stopped on that account when staff end the membership", async () => {
    const { grantMemberTier } = await import("@/lib/tier-grant");
    await grantMemberTier(ids.aMember, "free" as never);
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.account)).toEqual(["acct_gym1"]);
    // The row still says where that subscription lives.
    expect(db.findSubscriptionByUserId(ids.aMember)!.providerAccountId).toBe("acct_gym1");
  });

  it("cannot be reached by another gym's account even while their payment is still pending", async () => {
    await post(CHECKOUT, ids.bMember, { billingOptionId: "opt-b-pass" });
    const sessionId = db.findPurchasesByUserId(ids.bMember)[0].providerOrderId!;
    await webhook("connect", paid("acct_gym1", sessionId, { metadata: { purchase_id: db.findPurchasesByUserId(ids.bMember)[0].id } }));
    expect(payments.purchasedPassBalance(ids.bMember)).toBe(0);
  });
});

describe("S&C's own members", () => {
  it("still pay S&C, on S&C's account, and a gym's account can't touch their payment", async () => {
    await post(CHECKOUT, ids.sncMember, { billingOptionId: "opt-snc" });
    expect(lastCheckout().account).toBeNull();
    expect(lastCheckout().body).toContain("price_snc");
    const sessionId = db.findPurchasesByUserId(ids.sncMember)[0].providerOrderId!;
    await webhook("connect", paid("acct_gym1", sessionId));
    expect(payments.purchasedPassBalance(ids.sncMember)).toBe(0);
    await webhook("platform", paid(undefined, sessionId));
    expect(payments.purchasedPassBalance(ids.sncMember)).toBe(1);
  });
});

describe("what a member is shown", () => {
  it("is the gym's name for card payment once connected, pay at the gym before that, and nothing new for S&C", async () => {
    const { memberPaymentView } = await import("@/lib/gym-stripe");
    const options = [{ paymentLinkUrl: "https://buy.stripe.com/old-link" }];
    expect(memberPaymentView("gym-a", options)).toEqual({ payDirectTo: null, paidTo: "Gym A", billingOptions: options });
    expect(memberPaymentView(null, options)).toEqual({ payDirectTo: null, paidTo: null, billingOptions: options });
    const gym = db.findGymById("gym-b")!;
    db.saveGym({ ...gym, stripeConnect: { ...gym.stripeConnect!, cardPaymentsActive: false } });
    expect(memberPaymentView("gym-b", options)).toEqual({ payDirectTo: "Gym B", paidTo: null, billingOptions: [{ paymentLinkUrl: null }] });
    expect((await post(CHECKOUT, ids.bMember, { billingOptionId: "opt-b-pass" })).body.code).toBe("pay_at_gym");
    db.saveGym(gym);
  });
});

describe("with automatic payments switched off", () => {
  it("goes back to the gym's payment link and refuses new Stripe sign-ups", async () => {
    process.env.STRIPE_CONNECT_ENABLED = "false";
    try {
      expect((await post(CHECKOUT, ids.bMember, { billingOptionId: "opt-b-pass" })).body).toMatchObject({ external: true, checkoutUrl: "https://buy.stripe.com/old-link" });
      expect((await post(CONNECT, ids.aAdmin, {})).status).toBe(503);
    } finally {
      process.env.STRIPE_CONNECT_ENABLED = "true";
    }
  });
});
