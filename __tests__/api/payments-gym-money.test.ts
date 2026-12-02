// The money rules, end to end against a real throwaway datastore:
//   1. S&C's own Stripe checkout only ever takes money from S&C's members for S&C's packages. Every other gym is paid on its own link.
//   2. A bought pass books on its own, and only the class types ticked on its package.
//   3. Staff record a payment made directly to the gym.
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { MEMBER_SESSION_LIFETIME_MS, signSession } from "@/lib/session";

const h = vi.hoisted(() => ({ checkout: vi.fn(), portal: vi.fn() }));
vi.mock("@/lib/billing", async (actual) => ({
  ...(await actual<typeof import("@/lib/billing")>()),
  activeBillingProvider: () => "stripe",
  createCatalogCheckout: h.checkout,
  createMemberBillingPortal: h.portal,
}));
vi.mock("@/lib/push", () => ({ sendPush: vi.fn() }));
vi.mock("@/lib/booking-emails", () => ({ sendBookingConfirmationEmail: vi.fn() }));

const dir = mkdtempSync(path.join(tmpdir(), "gym-money-"));
const previousDataDir = process.env.DATA_DIR;
process.env.DATA_DIR = dir;

let db: typeof import("@/lib/db");
let payments: typeof import("@/lib/payments");

const NOW = "2026-01-01T00:00:00.000Z";
const PT = "personal_training";
const YOGA = "yoga";
const ids = {} as Record<"sncMember" | "aMember" | "aAdmin" | "sncAdmin" | "aCoach", string>;

function person(email: string, role: "member" | "admin" | "coach", gymId: string | null) {
  const user = db.createUserWithRole(email, "hash", role, gymId);
  db.saveProfile({ userId: user.id, fullName: email, emergencyContactName: "A Person", emergencyContactPhone: "+353 83 000 0000" } as never);
  return user.id;
}

function offer(id: string, gymId: string | null, type: "membership" | "pass", classTypes: string[], option: Record<string, unknown>) {
  db.saveMembershipCategory({ id: `cat-${id}`, gymId, name: id, slug: id, description: null, visible: true, sortOrder: 0, createdAt: NOW, updatedAt: NOW } as never);
  db.saveMembershipPackage({
    id: `pkg-${id}`, categoryId: `cat-${id}`, name: id, slug: id, shortDescription: null, fullDescription: null, packageType: type,
    sessionAllowanceType: type === "membership" ? "unlimited" : "single_use", sessionAllowanceCount: type === "membership" ? null : 1,
    eligibleClassTypes: classTypes, visible: true, sortOrder: 0, stripeProductId: null, deliveryChannel: "in_person", billingChannel: "stripe_web",
    accessType: type, createdAt: NOW, updatedAt: NOW,
  } as never);
  db.saveMembershipBillingOption({
    id: `opt-${id}`, packageId: `pkg-${id}`, name: id, billingType: type === "membership" ? "recurring" : "one_time",
    intervalUnit: type === "membership" ? "month" : null, intervalCount: type === "membership" ? 1 : null, amountCents: type === "membership" ? 50000 : 5000,
    currency: "eur", visible: true, sortOrder: 0, stripePriceId: null, createdAt: NOW, updatedAt: NOW, ...option,
  } as never);
}

let classNo = 0;
function klass(category: string, gymId: string | null = "gym-a") {
  const id = `class-${++classNo}`;
  const date = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  db.saveClass({ id, title: category, category, coachUserId: gymId ? ids.aCoach : ids.sncAdmin, gymId, date, startTime: "18:00", durationMins: 60, capacity: 5, createdAt: NOW, updatedAt: NOW } as never);
  return id;
}

async function post(route: string, userId: string, body: unknown, params?: Record<string, string>) {
  const { POST } = (await import(/* @vite-ignore */ route)) as { POST: (r: NextRequest, c?: unknown) => Promise<Response> };
  const request = new NextRequest("http://localhost/api", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: `session=${signSession({ userId }, MEMBER_SESSION_LIFETIME_MS)}` },
    body: JSON.stringify(body),
  });
  const res = await POST(request, params ? { params: Promise.resolve(params) } : undefined);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const CHECKOUT = "@/app/api/membership/checkout/route";
const BOOK = "@/app/api/bookings/create/route";
const CANCEL = "@/app/api/bookings/cancel/route";
const RECORD = "@/app/api/staff/members/[userId]/record-payment/route";
const PRICE = "@/app/api/staff/catalog/billing-options/route";
const PORTAL = "@/app/api/membership/billing-portal/route";

const record = (staff: string, member: string, option: string, requestId: string, extra: Record<string, unknown> = {}) =>
  post(RECORD, staff, { billingOptionId: option, requestId, ...extra }, { userId: member });

beforeAll(async () => {
  db = await import("@/lib/db");
  payments = await import("@/lib/payments");
  db.createGym({ id: "gym-a", slug: "gym-a", name: "Gym A", tagline: null, description: null, ownerUserId: "", contactEmail: "a@x.test", contactPhone: null, addressLine: "x", latitude: 0, longitude: 0, status: "active", createdAt: NOW, updatedAt: NOW } as never);
  ids.sncMember = person("snc-member@x.test", "member", null);
  ids.sncAdmin = person("snc-admin@x.test", "admin", null);
  ids.aMember = person("a-member@x.test", "member", "gym-a");
  ids.aAdmin = person("a-admin@x.test", "admin", "gym-a");
  ids.aCoach = person("a-coach@x.test", "coach", "gym-a");
  offer("snc-monthly", null, "membership", [], {});
  offer("a-pass", "gym-a", "pass", [PT], { paymentLinkUrl: "https://buy.stripe.com/gym-a-50" });
  offer("a-monthly", "gym-a", "membership", [PT], {});
  offer("a-any", "gym-a", "pass", [], {});
}, 60_000);

afterAll(() => {
  if (previousDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previousDataDir;
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  h.checkout.mockReset();
  h.checkout.mockResolvedValue({ provider: "stripe", mode: "payment", sessionId: "cs_1", checkoutUrl: "https://checkout.stripe.com/x", error: null });
  h.portal.mockReset();
  h.portal.mockResolvedValue({ ok: true, url: "https://billing.stripe.com/x" });
});

describe("S&C's Stripe never takes another gym's money", () => {
  it("sends another gym's member to that gym's own link, creating no Stripe checkout and no records", async () => {
    const res = await post(CHECKOUT, ids.aMember, { billingOptionId: "opt-a-pass" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ external: true, checkoutUrl: "https://buy.stripe.com/gym-a-50" });
    expect(h.checkout).not.toHaveBeenCalled();
    expect(db.findPurchasesByUserId(ids.aMember)).toHaveLength(0);
    expect(db.findSubscriptionByUserId(ids.aMember)).toBeUndefined();
  });

  it("tells the member to pay at the gym when the price has no link", async () => {
    const res = await post(CHECKOUT, ids.aMember, { billingOptionId: "opt-a-monthly" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("pay_at_gym");
    expect(h.checkout).not.toHaveBeenCalled();
    expect(db.findSubscriptionByUserId(ids.aMember)).toBeUndefined();
  });

  it("still takes S&C's own members through the built-in checkout", async () => {
    const res = await post(CHECKOUT, ids.sncMember, { billingOptionId: "opt-snc-monthly" });
    expect(res.status).toBe(200);
    expect(h.checkout).toHaveBeenCalledTimes(1);
  });

  it("does not let one gym's member buy another gym's price", async () => {
    expect((await post(CHECKOUT, ids.sncMember, { billingOptionId: "opt-a-pass" })).status).toBe(404);
    expect((await post(CHECKOUT, ids.aMember, { billingOptionId: "opt-snc-monthly" })).status).toBe(404);
    expect(h.checkout).not.toHaveBeenCalled();
  });

  it("has exactly one way into the built-in checkout, the route that checks the gym first", () => {
    const callers: string[] = [];
    const walk = (folder: string) => {
      for (const name of readdirSync(folder)) {
        const full = path.join(folder, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name) && /createCatalogCheckout|createStripeCatalogCheckout/.test(readFileSync(full, "utf8"))) callers.push(full.replace(/\\/g, "/"));
      }
    };
    walk("app");
    walk("lib");
    expect(callers.sort()).toEqual(["app/api/membership/checkout/route.ts", "lib/billing.ts", "lib/providers/stripe.ts"]);
  });
});

describe("a gym's own payment link", () => {
  const price = (staff: string, id: string, extra: Record<string, unknown>) =>
    post(PRICE, staff, { id: `opt-${id}`, packageId: `pkg-${id}`, name: id, billingType: "recurring", intervalUnit: "month", intervalCount: 1, priceEur: "500", ...extra });

  it("is saved for a gym, which can never attach one of S&C's Stripe price ids", async () => {
    const res = await price(ids.aAdmin, "a-monthly", { paymentLinkUrl: " https://pay.sumup.com/b2c/ABC ", stripePriceId: "price_snc" });
    expect(res.status).toBe(200);
    expect(db.findMembershipBillingOptionById("opt-a-monthly")).toMatchObject({ paymentLinkUrl: "https://pay.sumup.com/b2c/ABC", stripePriceId: null });
  });

  it("is kept when an edit doesn't mention it, and warns when the amount changes under it", async () => {
    const res = await price(ids.aAdmin, "a-monthly", { priceEur: "520" });
    expect(res.body.message).toMatch(/payment link charges the new amount/i);
    expect(db.findMembershipBillingOptionById("opt-a-monthly")?.paymentLinkUrl).toBe("https://pay.sumup.com/b2c/ABC");
  });

  it("must be a secure web page", async () => {
    for (const bad of ["http://pay.example.com/x", "javascript:alert(1)", "buy.stripe.com/x", "https://user:pw@pay.example.com/x"]) {
      expect((await price(ids.aAdmin, "a-monthly", { paymentLinkUrl: bad })).status).toBe(400);
    }
    expect(db.findMembershipBillingOptionById("opt-a-monthly")?.paymentLinkUrl).toBe("https://pay.sumup.com/b2c/ABC");
    expect((await price(ids.aAdmin, "a-monthly", { paymentLinkUrl: "" })).status).toBe(200);
    expect(db.findMembershipBillingOptionById("opt-a-monthly")?.paymentLinkUrl).toBeNull();
  });

  it("is not stored on S&C's own prices, which use the built-in checkout", async () => {
    await price(ids.sncAdmin, "snc-monthly", { paymentLinkUrl: "https://buy.stripe.com/x" });
    expect(db.findMembershipBillingOptionById("opt-snc-monthly")?.paymentLinkUrl).toBeNull();
  });
});

describe("recording a payment, then booking with it", () => {
  it("blocks booking before anything is paid", async () => {
    const res = await post(BOOK, ids.aMember, { classId: klass(PT) });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/membership or class pass/i);
  });

  it("adds one pass, once, however many times the button is pressed", async () => {
    expect((await record(ids.aAdmin, ids.aMember, "opt-a-pass", "request-0001")).status).toBe(200);
    expect((await record(ids.aAdmin, ids.aMember, "opt-a-pass", "request-0001")).body.message).toMatch(/already recorded/i);
    expect(payments.purchasedPassBalance(ids.aMember)).toBe(1);
  });

  it("refuses another gym's staff, and a member recording their own", async () => {
    expect((await record(ids.sncAdmin, ids.aMember, "opt-a-pass", "request-0002")).status).toBe(404);
    expect((await record(ids.aMember, ids.aMember, "opt-a-pass", "request-0003")).status).toBe(403);
    expect((await record(ids.aAdmin, ids.aMember, "opt-snc-monthly", "request-0004")).status).toBe(404);
    expect(payments.purchasedPassBalance(ids.aMember)).toBe(1);
  });

  it("never lets a personal training pass book another kind of class", async () => {
    const res = await post(BOOK, ids.aMember, { classId: klass(YOGA) });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/can't be used for this type of class/i);
    expect(payments.purchasedPassBalance(ids.aMember)).toBe(1);
  });

  it("books personal training on the pass alone, and gives it back on an early cancellation", async () => {
    const classId = klass(PT);
    expect((await post(BOOK, ids.aMember, { classId })).status).toBe(201);
    expect(payments.purchasedPassBalance(ids.aMember)).toBe(0);
    const booking = db.findBookingsByUserId(ids.aMember).find((b) => b.classId === classId)!;
    expect((await post(CANCEL, ids.aMember, { bookingId: booking.id })).status).toBe(200);
    expect(payments.purchasedPassBalance(ids.aMember, new Date(), PT)).toBe(1);
  });

  it("spends the pass that fits the class, not simply the oldest", async () => {
    await record(ids.aAdmin, ids.aMember, "opt-a-any", "request-0005"); // newer, books anything
    expect((await post(BOOK, ids.aMember, { classId: klass(YOGA) })).status).toBe(201);
    expect(payments.purchasedPassBalance(ids.aMember, new Date(), PT)).toBe(1);
    expect(payments.purchasedPassBalance(ids.aMember, new Date(), YOGA)).toBe(0);
  });

  it("makes a monthly membership active for a month, stacking an early payment, with nothing written into S&C's books", async () => {
    expect((await record(ids.aAdmin, ids.aMember, "opt-a-monthly", "request-0006")).status).toBe(200);
    const first = db.findSubscriptionByUserId(ids.aMember)!;
    expect(first).toMatchObject({ status: "active", provider: "none", packageId: "pkg-a-monthly" });
    const days = (new Date(first.currentPeriodEnd!).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(27);
    expect(days).toBeLessThan(32);
    await record(ids.aAdmin, ids.aMember, "opt-a-monthly", "request-0006");
    expect(db.findSubscriptionByUserId(ids.aMember)!.currentPeriodEnd).toBe(first.currentPeriodEnd);
    await record(ids.aAdmin, ids.aMember, "opt-a-monthly", "request-0007");
    expect(new Date(db.findSubscriptionByUserId(ids.aMember)!.currentPeriodEnd!).getTime()).toBeGreaterThan(new Date(first.currentPeriodEnd!).getTime() + 27 * 86_400_000);
    expect(db.findAllFinanceLedgerEntries()).toHaveLength(0);
  });

  it("uses a pass for a class the membership doesn't include", async () => {
    await record(ids.aAdmin, ids.aMember, "opt-a-any", "request-0008");
    const before = db.findSubscriptionByUserId(ids.aMember)!.sessionsUsedThisPeriod;
    expect((await post(BOOK, ids.aMember, { classId: klass(YOGA) })).status).toBe(201);
    expect(payments.purchasedPassBalance(ids.aMember, new Date(), YOGA)).toBe(0);
    expect(db.findSubscriptionByUserId(ids.aMember)!.sessionsUsedThisPeriod).toBe(before);
  });

  it("writes S&C's own recorded payments into S&C's books, and keeps other gyms' pass sales out of them", async () => {
    expect((await record(ids.sncAdmin, ids.sncMember, "opt-snc-monthly", "request-0009")).status).toBe(200);
    expect(db.findAllFinanceLedgerEntries()).toHaveLength(1);
    const { buildFinanceLedgerLines } = await import("@/lib/finance");
    const lines = buildFinanceLedgerLines();
    expect(db.findAllPurchases().filter((p) => p.userId === ids.aMember && p.kind === "pass_pack").length).toBeGreaterThan(0);
    expect(lines.some((l) => l.memberId === ids.aMember)).toBe(false);
    expect(lines.some((l) => l.memberId === ids.sncMember)).toBe(true);
  });
});

describe("what one gym sells never gates another's members", () => {
  it("leaves a gym with nothing set up on open booking", async () => {
    const { membershipIsRequired } = await import("@/lib/membership");
    expect(membershipIsRequired({ gymId: "gym-empty" })).toBe(false);
    expect(membershipIsRequired({ gymId: "gym-a" })).toBe(true);
    expect(membershipIsRequired({ gymId: null })).toBe(true);
  });
});

describe("Manage my card or cancel", () => {
  it("opens for an S&C member with a card subscription only", async () => {
    expect((await post(PORTAL, ids.sncMember, {})).status).toBe(409); // recorded by staff, no card
    db.saveSubscription({ ...db.findSubscriptionByUserId(ids.sncMember)!, provider: "stripe", providerCustomerId: "cus_1", providerSubscriptionId: "sub_1" });
    const res = await post(PORTAL, ids.sncMember, {});
    expect(res.body.url).toBe("https://billing.stripe.com/x");
    expect(h.portal).toHaveBeenCalledWith({ customerId: "cus_1", subscriptionId: "sub_1", returnPath: "/dashboard/membership", stripeAccount: null, gymName: "S&C Performance Coaching" });
  });

  it("never opens S&C's Stripe for another gym's member", async () => {
    db.saveSubscription({ ...db.findSubscriptionByUserId(ids.aMember)!, provider: "stripe", providerCustomerId: "cus_2", providerSubscriptionId: "sub_2" });
    expect((await post(PORTAL, ids.aMember, {})).status).toBe(409);
    expect(h.portal).not.toHaveBeenCalled();
  });
});
