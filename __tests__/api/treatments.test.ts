// Treatments at a workplace gym (lib/treatments.ts), run through the real routes against a throwaway datastore with a pretend Stripe. What
// must hold: only an unlocked gym has them; people pay the price for their own answer into their own gym's Stripe account; a time is held
// while they pay and can't be sold twice; cancelling with notice refunds by itself; a failed refund is tried again; nothing crosses gyms.
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { MEMBER_SESSION_LIFETIME_MS, signSession } from "@/lib/session";
import { addDays, daySlots, periodKey } from "@/lib/treatments-shared";

vi.mock("@/lib/push", () => ({ sendPush: vi.fn() }));
const mail: { to: string; subject: string; text: string; attachments?: { filename: string; content: string }[] }[] = [];
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn(async (m: (typeof mail)[number]) => {
    mail.push(m);
  }),
}));

const dir = mkdtempSync(path.join(tmpdir(), "treatments-"));
const saved = { ...process.env };
const SECRET = "whsec_connect_test";
Object.assign(process.env, {
  DATA_DIR: dir,
  STRIPE_SECRET_KEY: "sk_test_pretend",
  STRIPE_WEBHOOK_SECRET: "whsec_platform_test",
  STRIPE_CONNECT_WEBHOOK_SECRET: SECRET,
  STRIPE_CONNECT_ENABLED: "true",
  APP_URL: "https://example.test",
});

type Call = { url: string; body: URLSearchParams; account: string | null };
const calls: Call[] = [];
let sessions = 0;
let refundsFail = false;
const stripe = vi.fn(async (input: string | URL, init?: RequestInit) => {
  const url = String(input);
  calls.push({ url, body: new URLSearchParams(String(init?.body ?? "")), account: (init?.headers as Record<string, string>)?.["Stripe-Account"] ?? null });
  if (url.endsWith("/v1/checkout/sessions")) return new Response(JSON.stringify({ id: `cs_${++sessions}`, url: `https://checkout.stripe.com/c/${sessions}` }), { status: 200 });
  if (url.endsWith("/v1/refunds") && refundsFail) return new Response(JSON.stringify({ error: { code: "balance_insufficient" } }), { status: 400 });
  return new Response("{}", { status: 200 });
});

let db: typeof import("@/lib/db");
let tr: typeof import("@/lib/treatments");
const NOW = "2026-01-01T00:00:00.000Z";
const ids = {} as Record<"admin" | "ann" | "bob" | "otherAdmin" | "outsider" | "sncAdmin", string>;

function person(email: string, name: string, role: "member" | "admin", gymId: string | null) {
  const user = db.createUserWithRole(email, "hash", role, gymId);
  db.saveProfile({ userId: user.id, fullName: name } as never);
  return user.id;
}

async function post(route: string, userId: string, body: unknown) {
  const { POST } = (await import(/* @vite-ignore */ route)) as { POST: (r: NextRequest) => Promise<Response> };
  const res = await POST(new NextRequest("http://localhost/api", { method: "POST", headers: { "Content-Type": "application/json", Cookie: `session=${signSession({ userId }, MEMBER_SESSION_LIFETIME_MS)}` }, body: JSON.stringify(body) }));
  return { status: res.status, body: (await res.json()) as { message: string; code?: string; data?: { checkoutUrl: string | null } } };
}

let events = 0;
async function stripeSays(type: string, object: Record<string, unknown>, account = "acct_work") {
  const { POST } = await import("@/app/api/webhooks/stripe-connect/route");
  const raw = JSON.stringify({ id: `evt_t${++events}`, livemode: false, account, type, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  const signature = `t=${t},v1=${createHmac("sha256", SECRET).update(`${t}.${raw}`).digest("hex")}`;
  const res = await POST(new NextRequest("http://localhost/hook", { method: "POST", headers: { "stripe-signature": signature }, body: raw }));
  expect(res.status).toBe(200);
}

const BOOK = "@/app/api/treatments/book/route";
const CANCEL = "@/app/api/treatments/cancel/route";
const SAVE = "@/app/api/staff/treatments/route";
const RULES = "@/app/api/staff/treatments/settings/route";
const STAFF_ACT = "@/app/api/staff/treatments/booking/route";

const today = new Date().toISOString().slice(0, 10);
const DAY1 = addDays(today, 5);
const SOON = addDays(today, 1);

const form = (more: Record<string, unknown> = {}) => ({
  name: "Physio",
  providerName: "Pat Physio",
  providerEmail: "pat@provider.test",
  durationMins: 30,
  prices: [{ audience: "Contractor", cents: 4000 }, { audience: "Staff", cents: 0 }],
  freeLimit: { count: 1, period: "year" },
  weekly: [],
  dates: [DAY1, SOON, addDays(today, 8)].map((date) => ({ date, from: "10:00", to: "12:00" })),
  blocked: [],
  active: true,
  location: "Room 4",
  ...more,
});

let treatmentId = "";
const bookings = () => db.findTreatmentBookingsByGym("work");
const latest = () => bookings().at(-1)!;
const book = (userId: string, startTime: string, priceCents: number, date = DAY1) => post(BOOK, userId, { treatmentId, date, startTime, priceCents });
const paidEvent = (id: string, more: Record<string, unknown> = {}) => ({ id: "cs_x", mode: "payment", payment_status: "paid", payment_intent: `pi_${id}`, amount_total: 4000, metadata: { treatment_booking_id: id }, ...more });
const refunds = () => calls.filter((c) => c.url.endsWith("/v1/refunds"));

beforeAll(async () => {
  vi.stubGlobal("fetch", stripe);
  db = await import("@/lib/db");
  tr = await import("@/lib/treatments");
  const gym = (id: string, allowed: boolean, account: string) =>
    db.saveGym({
      id, name: id === "work" ? "Works Gym" : "Other Gym", slug: id, status: "approved", createdAt: NOW, updatedAt: NOW, workplaceAllowed: allowed,
      stripeConnect: { accountId: account, cardPaymentsActive: true, checkedAt: new Date().toISOString(), createdAt: NOW },
      workplace: { enabled: true, enabledAt: NOW, questions: [{ id: "status", label: "Employment status", type: "choice", options: ["Contractor", "Staff"], setsPrice: true }], inductionClassType: "", warning: "w", report: { emails: [], days: [], times: [] } },
    } as never);
  gym("work", true, "acct_work");
  gym("other", true, "acct_other");
  ids.admin = person("admin@w.test", "Admin", "admin", "work");
  ids.ann = person("ann@w.test", "Ann Contractor", "member", "work");
  ids.bob = person("bob@w.test", "Bob Staff", "member", "work");
  ids.otherAdmin = person("admin@o.test", "Other Admin", "admin", "other");
  ids.outsider = person("out@o.test", "Outsider", "member", "other");
  ids.sncAdmin = person("admin@snc.test", "Primary", "admin", null);
  for (const [userId, gymId, status] of [[ids.ann, "work", "Contractor"], [ids.bob, "work", "Staff"], [ids.outsider, "other", "Staff"]] as const) {
    db.saveWorkplaceMember({ userId, gymId, answers: { status }, confirmedAt: NOW, warningText: "w", inductionExempt: true, changes: [], paidAt: null });
  }
});

afterAll(() => {
  vi.unstubAllGlobals();
  process.env = saved;
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  mail.length = 0;
  calls.length = 0;
  refundsFail = false;
});

describe("working out free times", () => {
  const t = { durationMins: 30, weekly: [{ day: 1, from: "09:00", to: "10:30" }], dates: [{ date: "2026-03-02", from: "09:15", to: "11:15" }], blocked: [{ from: "2026-03-09", to: "2026-03-15" }] };

  it("never offers two times that run into each other, and nothing on blocked days", () => {
    expect(daySlots(t, "2026-03-02", [])).toEqual(["09:00", "09:30", "10:00", "10:45"]);
    expect(daySlots(t, "2026-03-09", [])).toEqual([]);
    expect(daySlots(t, "2026-03-16", [{ date: "2026-03-16", startTime: "09:30", durationMins: 30 }])).toEqual(["09:00", "10:00"]);
  });

  it("counts weeks from Monday", () => {
    expect(periodKey("2026-03-08", "week")).toBe("2026-03-02");
    expect(periodKey("2026-03-08", "month")).toBe("2026-03");
  });
});

describe("setting up", () => {
  it("is refused for S&C's own gym", async () => {
    expect((await post(SAVE, ids.sncAdmin, form())).status).toBe(404);
  });

  it("a gym's admin adds a treatment to their own gym; a member and another gym's admin can't change it", async () => {
    expect((await post(SAVE, ids.ann, form())).status).toBe(403);
    expect((await post(SAVE, ids.admin, form())).status).toBe(200);
    treatmentId = db.findTreatmentsByGym("work")[0].id;
    expect((await post(SAVE, ids.otherAdmin, form({ id: treatmentId, prices: [{ audience: "Staff", cents: 0 }] }))).status).toBe(404);
    expect((await post(SAVE, ids.otherAdmin, { removeId: treatmentId })).status).toBe(404);
  });

  it("refuses a price for an answer the gym doesn't offer, and protects an answer a treatment uses", async () => {
    expect((await post(SAVE, ids.admin, form({ prices: [{ audience: "Visitor", cents: 0 }] }))).status).toBe(400);
    const { saveWorkplaceSettings } = await import("@/lib/workplace-settings");
    const settings = db.findGymById("work")!.workplace!;
    const result = saveWorkplaceSettings("work", { ...settings, questions: [{ id: "status", label: "Employment status", type: "choice", options: ["Staff", "Intern"], setsPrice: true }] });
    expect(result.ok).toBe(false);
  });
});

describe("booking", () => {
  it("someone from another gym can't book it", async () => {
    expect((await book(ids.outsider, "10:00", 0)).status).toBe(404);
  });

  it("holds a paid time, takes the money on the gym's own account, and books it when payment arrives", async () => {
    expect((await book(ids.ann, "10:00", 0)).status).toBe(409); // not Ann's price
    const res = await book(ids.ann, "10:00", 4000);
    expect(res.body.data?.checkoutUrl).toMatch(/checkout\.stripe\.com/);
    const checkout = calls.at(-1)!;
    expect(checkout.account).toBe("acct_work");
    expect(checkout.body.get("line_items[0][price_data][unit_amount]")).toBe("4000");
    expect([...checkout.body.keys()].some((k) => k.includes("application_fee"))).toBe(false);
    expect(latest().status).toBe("held");
    expect((await book(ids.bob, "10:00", 0)).status).toBe(409); // held for Ann

    const id = latest().id;
    await stripeSays("checkout.session.completed", paidEvent(id), "acct_other");
    expect(latest().status).toBe("held"); // another gym's account can't touch it
    await stripeSays("checkout.session.completed", paidEvent(id));
    expect(latest()).toMatchObject({ status: "booked", paymentIntent: `pi_${id}` });
    expect(mail.map((m) => m.to).sort()).toEqual(["ann@w.test", "pat@provider.test"]);
    expect(mail.find((m) => m.to === "ann@w.test")!.attachments?.[0].filename).toBe("appointment.ics");
  });

  it("cancelled with notice: refunded by itself, from the gym's account", async () => {
    const id = latest().id;
    expect((await post(CANCEL, ids.bob, { bookingId: id })).status).toBe(404);
    expect((await post(CANCEL, ids.ann, { bookingId: id })).status).toBe(200);
    expect(refunds()).toHaveLength(1);
    expect(refunds()[0].account).toBe("acct_work");
    expect(latest()).toMatchObject({ status: "cancelled", refund: "refunded" });
  });

  it("cancelled too late: no refund, unless the gym gives one", async () => {
    expect((await post(RULES, ids.admin, { noticeHours: 72, policyNote: "Ask at the desk." })).status).toBe(200);
    await book(ids.ann, "10:00", 4000, SOON);
    const id = latest().id;
    await stripeSays("checkout.session.completed", paidEvent(id));
    const res = await post(CANCEL, ids.ann, { bookingId: id });
    expect(res.body.message).toMatch(/too close/);
    expect(refunds()).toHaveLength(0);
    expect((await post(STAFF_ACT, ids.otherAdmin, { bookingId: id, action: "refund" })).status).toBe(404);
    expect((await post(STAFF_ACT, ids.admin, { bookingId: id, action: "refund" })).status).toBe(200);
    expect(latest().refund).toBe("refunded");
  });

  it("a refund that fails stays owed and is made by the next check", async () => {
    await book(ids.ann, "10:30", 4000);
    const id = latest().id;
    await stripeSays("checkout.session.completed", paidEvent(id));
    refundsFail = true;
    expect((await post(STAFF_ACT, ids.admin, { bookingId: id, action: "cancel_refund" })).body.message).toMatch(/keep trying/);
    expect(latest().refund).toBe("due");
    refundsFail = false;
    expect(await tr.sweepTreatments()).toMatchObject({ refunded: 1 });
    expect(latest().refund).toBe("refunded");
  });

  it("payment arriving after the time went to someone else is refunded, not double booked", async () => {
    await book(ids.ann, "11:00", 4000);
    const annId = latest().id;
    db.updateTreatmentBooking(annId, () => ({ holdExpiresAt: new Date(Date.now() - 1000).toISOString() }));
    expect((await book(ids.bob, "11:00", 0)).status).toBe(200);
    const bobId = latest().id;
    await stripeSays("checkout.session.completed", paidEvent(annId));
    expect(db.findTreatmentBooking(annId)).toMatchObject({ status: "cancelled", refund: "refunded" });
    expect(db.findTreatmentBooking(bobId)!.status).toBe("booked");
  });

  it("keeps to the free limit, and counts a late cancellation", async () => {
    expect((await book(ids.bob, "11:30", 0)).body.message).toMatch(/once a year/);
    const bobs = bookings().find((b) => b.userId === ids.bob && b.status === "booked")!;
    await post(CANCEL, ids.bob, { bookingId: bobs.id });
    // Five days off with 72 hours' notice asked for: in time, so the free one is theirs to use again.
    expect((await book(ids.bob, "11:30", 0)).status).toBe(200);
    await post(CANCEL, ids.bob, { bookingId: latest().id });
    expect((await book(ids.bob, "10:00", 0, SOON)).status).toBe(200);
    await post(CANCEL, ids.bob, { bookingId: latest().id });
    if (addDays(today, 8).slice(0, 4) === SOON.slice(0, 4)) expect((await book(ids.bob, "10:00", 0, addDays(today, 8))).status).toBe(409);
  });

  it("an abandoned payment page gives the time back", async () => {
    await book(ids.ann, "11:30", 4000);
    await stripeSays("checkout.session.expired", { id: "cs_y", metadata: { treatment_booking_id: latest().id } });
    expect(latest().status).toBe("cancelled");
  });

  it("a treatment with appointments is switched off rather than removed", async () => {
    expect((await post(SAVE, ids.admin, { removeId: treatmentId })).status).toBe(409);
  });
});

describe("the phone app", () => {
  const view = async (userId: string) => {
    const { GET } = await import("@/app/api/mobile/treatments/route");
    const res = await GET(new NextRequest("http://localhost/api", { headers: { Cookie: `session=${signSession({ userId }, MEMBER_SESSION_LIFETIME_MS)}` } }));
    return (await res.json()) as { data: { gymName: string; hasDetails: boolean; detailsForm: { questions: unknown[]; warning: string } | null } | null };
  };

  it("shows its own gym's treatments, and asks for details first from someone new", async () => {
    expect((await view(ids.bob)).data).toMatchObject({ gymName: "Works Gym", hasDetails: true, detailsForm: null });
    const newcomer = person("new@w.test", "New Starter", "member", "work");
    expect((await view(newcomer)).data).toMatchObject({ hasDetails: false, detailsForm: { warning: "w" } });
    expect((await view(ids.sncAdmin)).data).toBeNull();
    const { getScheduleData } = await import("@/lib/schedule-data");
    expect(getScheduleData(ids.bob)!.offersTreatments).toBe(true);
    expect(getScheduleData(ids.sncAdmin)!.offersTreatments).toBe(false);
  });

  it("comes back from paying to a page that needs no sign-in", async () => {
    const day = addDays(today, 8);
    const dee = person("dee@w.test", "Dee Staff", "member", "work");
    db.saveWorkplaceMember({ userId: dee, gymId: "work", answers: { status: "Contractor" }, confirmedAt: NOW, warningText: "w", inductionExempt: true, changes: [], paidAt: null });
    const free = db.findTreatmentsByGym("work")[0];
    const price = free.prices.find((p) => p.audience === "Contractor")!.cents;
    const res = await post(BOOK, dee, { treatmentId, date: day, startTime: "10:00", priceCents: price, fromApp: true });
    expect(res.status).toBeLessThan(300);
    expect(calls.at(-1)!.body.get("success_url")).toBe("https://example.test/treatments-paid?paid=pending");
    expect(calls.at(-1)!.body.get("cancel_url")).toBe("https://example.test/treatments-paid?paid=cancelled");
  });

  it("can check a gym code before there is an account", async () => {
    const { GET } = await import("@/app/api/mobile/gyms/signup-code/route");
    const { gymSearchCode } = await import("@/lib/gym-search-code");
    db.saveGym({ ...db.findGymById("work")!, status: "active" });
    const look = async (code: string) => {
      const res = await GET(new Request(`http://localhost/api/mobile/gyms/signup-code?code=${code}`));
      return { status: res.status, body: (await res.json()) as { data?: { name: string } } };
    };
    expect((await look("zzzz-zzzz")).status).toBe(404);
    expect((await look(gymSearchCode({ id: "work" }))).body.data).toEqual({ name: "Works Gym" });
  });

  it("creates an account in the gym the code names, and refuses a wrong code", async () => {
    const { POST } = await import("@/app/api/mobile/auth/signup/route");
    const { gymSearchCode } = await import("@/lib/gym-search-code");
    const join = async (email: string, gymCode: string) =>
      (await POST(new Request("http://localhost/api/mobile/auth/signup", { method: "POST", body: JSON.stringify({ email, gymCode, password: "Passw0rd!x", fullName: "App Person", phone: "083 000 0000", dateOfBirth: "1990-01-01", gender: "Male", primaryGoal: "General Health" }) }))).status;
    expect(await join("wrong@app.test", "zzzz-zzzz")).toBe(400);
    expect(db.findUserByEmail("wrong@app.test")).toBeUndefined();
    expect(await join("right@app.test", gymSearchCode({ id: "work" }))).toBe(201);
    expect(db.findUserByEmail("right@app.test")!.gymId).toBe("work");
  });
});

describe("deleting an account", () => {
  it("keeps a paid appointment without the account and drops the rest", () => {
    const paidBefore = bookings().filter((b) => b.userId === ids.ann && b.paidAt).length;
    db.deleteUserAndOwnedRecords(ids.ann);
    expect(bookings().filter((b) => b.userId === ids.ann)).toHaveLength(0);
    expect(bookings().filter((b) => b.userId.startsWith("deleted:"))).toHaveLength(paidBefore);
  });
});
