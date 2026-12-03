// Workplace gyms (lib/workplace.ts), run through the real routes against a throwaway datastore with a pretend Stripe. What must hold: nothing
// changes for a gym that has not switched it on; details lock once confirmed; nobody sees or buys a price for a different answer; a new member
// books only their induction until a coach ticks it; the first monthly payment waits for the induction and follows it; the starter list holds
// only people who attended AND paid; leavers are listed so their access can be removed.
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { MEMBER_SESSION_LIFETIME_MS, signSession } from "@/lib/session";

vi.mock("@/lib/push", () => ({ sendPush: vi.fn() }));
vi.mock("@/lib/booking-emails", () => ({ sendBookingConfirmationEmail: vi.fn() }));
const mail: { to: string; subject: string; text: string; attachments?: { filename: string; content: string }[] }[] = [];
let mailFails = false;
vi.mock("@/lib/email", async () => ({
  sendEmail: vi.fn(async (m: { to: string; subject: string; text: string; dedupeKey: string; attachments?: { filename: string; content: string }[] }) => {
    if (mailFails) return;
    mail.push(m);
    const db = await import("@/lib/db");
    db.recordEmailSend({ id: `send-${mail.length}`, at: new Date().toISOString(), to: m.to, kind: "workplace-report", dedupeKey: m.dedupeKey, resendId: null });
  }),
}));

const dir = mkdtempSync(path.join(tmpdir(), "workplace-"));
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
delete process.env.PARQ_REQUIRED;

type Call = { method: string; url: string; body: URLSearchParams };
const calls: Call[] = [];
let sessions = 0;
const stripe = vi.fn(async (input: string | URL, init?: RequestInit) => {
  const url = String(input);
  calls.push({ method: init?.method ?? "GET", url, body: new URLSearchParams(String(init?.body ?? "")) });
  if (url.endsWith("/v1/checkout/sessions")) return new Response(JSON.stringify({ id: `cs_${++sessions}`, url: `https://checkout.stripe.com/c/${sessions}` }), { status: 200 });
  return new Response("{}", { status: 200 });
});

let db: typeof import("@/lib/db");
let wp: typeof import("@/lib/workplace");
let report: typeof import("@/lib/workplace-report");
const NOW = "2026-01-01T00:00:00.000Z";
const DAY = 86_400_000;
const ids = {} as Record<"admin" | "coach" | "ann" | "bob" | "cat" | "dan" | "otherCoach" | "sncAdmin" | "old", string>;

function person(email: string, name: string, role: "member" | "admin" | "coach", gymId: string | null) {
  const user = db.createUserWithRole(email, "hash", role, gymId);
  db.saveProfile({ userId: user.id, fullName: name, emergencyContactName: "A Person", emergencyContactPhone: "+353 83 000 0000" } as never);
  return user.id;
}

function offer(id: string, type: "membership" | "pass") {
  db.saveMembershipCategory({ id: `cat-${id}`, gymId: "work", name: id, slug: id, description: null, visible: true, sortOrder: 0, createdAt: NOW, updatedAt: NOW } as never);
  db.saveMembershipPackage({
    id: `pkg-${id}`, categoryId: `cat-${id}`, name: id, slug: id, shortDescription: null, fullDescription: null, packageType: type,
    sessionAllowanceType: type === "membership" ? "unlimited" : "single_use", sessionAllowanceCount: type === "membership" ? null : 1,
    eligibleClassTypes: [], visible: true, sortOrder: 0, stripeProductId: null, deliveryChannel: "in_person", billingChannel: "stripe_web",
    accessType: type, createdAt: NOW, updatedAt: NOW,
  } as never);
  db.saveMembershipBillingOption({
    id: `opt-${id}`, packageId: `pkg-${id}`, name: id, billingType: type === "membership" ? "recurring" : "one_time",
    intervalUnit: type === "membership" ? "month" : null, intervalCount: type === "membership" ? 1 : null, amountCents: 3000,
    currency: "eur", visible: true, sortOrder: 0, stripePriceId: null, createdAt: NOW, updatedAt: NOW,
  } as never);
}

const dateIn = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
function addClass(id: string, category: string, days: number, coach = ids.coach, gymId = "work") {
  db.saveClass({ id, title: id, category, coachUserId: coach, gymId, date: dateIn(days), startTime: "10:00", durationMins: 60, capacity: 10, seriesId: null, createdAt: NOW, updatedAt: NOW } as never);
}

async function post(route: string, userId: string, body: unknown) {
  const { POST } = (await import(/* @vite-ignore */ route)) as { POST: (r: NextRequest) => Promise<Response> };
  const res = await POST(new NextRequest("http://localhost/api", { method: "POST", headers: { "Content-Type": "application/json", Cookie: `session=${signSession({ userId }, MEMBER_SESSION_LIFETIME_MS)}` }, body: JSON.stringify(body) }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

async function download(userId: string) {
  const { GET } = await import("@/app/api/staff/workplace/export/route");
  return GET(new NextRequest("http://localhost/api", { headers: { Cookie: `session=${signSession({ userId }, MEMBER_SESSION_LIFETIME_MS)}` } }));
}

let events = 0;
async function stripeSays(type: string, object: Record<string, unknown>) {
  const { POST } = await import("@/app/api/webhooks/stripe-connect/route");
  const raw = JSON.stringify({ id: `evt_${++events}`, livemode: false, account: "acct_work", type, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  const signature = `t=${t},v1=${createHmac("sha256", SECRET).update(`${t}.${raw}`).digest("hex")}`;
  expect((await POST(new NextRequest("http://localhost/hook", { method: "POST", headers: { "stripe-signature": signature }, body: raw }))).status).toBe(200);
}

const CHECKOUT = "@/app/api/membership/checkout/route";
const DETAILS = "@/app/api/workplace/details/route";
const INDUCTION = "@/app/api/workplace/induction/route";
const SETTINGS = "@/app/api/staff/workplace/settings/route";
const STAFF_MEMBER = "@/app/api/staff/workplace/member/route";
const PRICES = "@/app/api/staff/catalog/billing-options/route";
const BOOK = "@/app/api/bookings/create/route";
const CANCEL = "@/app/api/bookings/cancel/route";
const ATTEND = "@/app/api/staff/bookings/attendance/route";

const lastCheckout = () => calls.filter((c) => c.url.endsWith("/v1/checkout/sessions")).at(-1)!;
const bookingFor = (userId: string, classId: string) => db.findBookingsByUserId(userId).find((b) => b.classId === classId)!;
const record = (userId: string) => db.findWorkplaceMember(userId)!;
const gym = () => wp.workplaceGym("work")!;

const settings = (more: Record<string, unknown> = {}) => ({
  enabled: true,
  questions: [
    { id: "badge", label: "Badge number", type: "text", onePerPerson: true },
    { id: "status", label: "Employment status", type: "choice", options: ["Full-time employee", "Contractor"], setsPrice: true },
  ],
  inductionClassType: "work-induction",
  warning: "",
  report: { emails: ["security@work.test"], days: [0, 1, 2, 3, 4, 5, 6], times: ["00:00"] },
  ...more,
});
const price = (id: string, audience: string | null) => ({ id: `opt-${id}`, packageId: `pkg-${id}`, name: id, billingType: id === "day" ? "one_time" : "recurring", intervalUnit: id === "day" ? null : "month", intervalCount: id === "day" ? null : 1, priceEur: "30", audience });

/** Confirms details, books the induction and pays for the monthly price up to Stripe accepting the card. */
async function join(userId: string, badge: string, classId: string, subscription: string) {
  expect((await post(DETAILS, userId, { answers: { badge, status: "Full-time employee" }, agreed: true })).status).toBe(200);
  expect((await post(INDUCTION, userId, { classId })).status).toBe(200);
  expect((await post(CHECKOUT, userId, { billingOptionId: "opt-staff" })).status).toBe(200);
  const trial = !!lastCheckout().body.get("subscription_data[trial_end]");
  await stripeSays("checkout.session.completed", { id: db.findSubscriptionByUserId(userId)!.providerSetupOrderId, mode: "subscription", subscription, customer: `cus_${subscription}`, payment_status: trial ? "no_payment_required" : "paid" });
}

beforeAll(async () => {
  vi.stubGlobal("fetch", stripe);
  db = await import("@/lib/db");
  wp = await import("@/lib/workplace");
  report = await import("@/lib/workplace-report");
  for (const [id, account] of [["work", "acct_work"], ["other", "acct_other"]]) {
    db.createGym({ id, slug: id, name: id === "work" ? "Works Gym" : "Other", tagline: null, description: null, ownerUserId: "", contactEmail: `${id}@x.test`, contactPhone: null, addressLine: "x", latitude: 0, longitude: 0, status: "active", workplaceAllowed: id === "work", stripeConnect: { accountId: account, cardPaymentsActive: true, startedAt: NOW, checkedAt: NOW }, createdAt: NOW, updatedAt: NOW });
  }
  ids.admin = person("admin@work.test", "Wanda Admin", "admin", "work");
  ids.coach = person("coach@work.test", "Colm Coach", "coach", "work");
  ids.ann = person("ann@work.test", "Ann Able", "member", "work");
  ids.bob = person("bob@work.test", "Bob Burke", "member", "work");
  ids.cat = person("cat@work.test", "Cat Cole", "member", "work");
  ids.dan = person("dan@work.test", "Dan Daly", "member", "work");
  ids.old = person("old@work.test", "Olive Old", "member", "work");
  ids.otherCoach = person("coach@other.test", "Oz", "coach", "other");
  ids.sncAdmin = person("admin@snc.test", "S", "admin", null);
  db.saveClassCategory({ id: "ct-ind", name: "Induction", slug: "work-induction", gymId: "work" } as never);
  db.saveClassCategory({ id: "ct-gym", name: "Circuits", slug: "work-circuits", gymId: "work" } as never);
  offer("staff", "membership");
  offer("contract", "membership");
  offer("day", "pass");
  addClass("ind-10", "work-induction", 10);
  addClass("ind-20", "work-induction", 20);
  addClass("ind-1", "work-induction", 1);
  addClass("circuits", "work-circuits", 30);
  addClass("elsewhere", "work-induction", 10, ids.otherCoach, "other");
  // Joined before the gym switched anything on.
  db.saveSubscription({ userId: ids.old, packageId: "pkg-staff", billingOptionId: "opt-staff", status: "active", pausedUntil: null, statusBeforePause: null, provider: "none", providerCustomerId: null, providerSubscriptionId: null, providerSetupOrderId: null, currentPeriodEnd: new Date(Date.now() + 20 * DAY).toISOString(), lastWebhookEventAt: null, sessionsUsedThisPeriod: 0, extraSessionGrants: [], periodLapsedNotifiedAt: null, createdAt: NOW, updatedAt: NOW } as never);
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

describe("setting it up", () => {
  it("is off until the gym's own admin switches it on, and is not for S&C", async () => {
    expect(wp.memberWorkplaceView(db.findUserById(ids.ann)!)).toBeNull();
    expect(wp.inductionBlock(db.findUserById(ids.ann)!, "work-circuits")).toBeNull();
    expect((await post(SETTINGS, ids.coach, settings())).status).toBe(403);
    expect((await post(SETTINGS, ids.ann, settings())).status).toBe(403);
    expect((await post(SETTINGS, ids.sncAdmin, settings())).status).toBe(404);
    expect((await post(SETTINGS, ids.admin, settings({ inductionClassType: "nope" }))).status).toBe(400);
    expect((await post(SETTINGS, ids.admin, settings())).status).toBe(200);
    expect(gym().workplace.warning).toMatch(/without refund/);
  });

  it("limits a price to one answer from the gym's own list", async () => {
    expect((await post(PRICES, ids.admin, price("staff", "Astronaut"))).status).toBe(400);
    expect((await post(PRICES, ids.admin, price("staff", "Full-time employee"))).status).toBe(200);
    expect((await post(PRICES, ids.admin, price("contract", "Contractor"))).status).toBe(200);
    // The answer can't be removed from under the price.
    const without = settings();
    (without.questions as { options?: string[] }[])[1].options = ["Full-time employee", "Visitor"];
    expect((await post(SETTINGS, ids.admin, without)).status).toBe(409);
  });
});

describe("a new member", () => {
  it("must confirm their details before buying anything, once, with their own badge number", async () => {
    expect(wp.memberWorkplaceView(db.findUserById(ids.ann)!)!.showPrices).toBe(false);
    expect((await post(CHECKOUT, ids.ann, { billingOptionId: "opt-staff" })).body.code).toBe("workplace_details");
    const answers = { badge: "A100", status: "Full-time employee" };
    expect((await post(DETAILS, ids.ann, { answers, agreed: false })).status).toBe(400);
    expect((await post(DETAILS, ids.ann, { answers: { ...answers, status: "Boss" }, agreed: true })).status).toBe(400);
    expect((await post(DETAILS, ids.ann, { answers, agreed: true })).status).toBe(200);
    expect((await post(DETAILS, ids.ann, { answers: { ...answers, status: "Contractor" }, agreed: true })).status).toBe(409);
    expect(record(ids.ann).answers.status).toBe("Full-time employee");
    expect((await post(DETAILS, ids.bob, { answers: { badge: "a100", status: "Contractor" }, agreed: true })).status).toBe(409);
  });

  it("only gets their own price, and only after picking an induction", async () => {
    expect((await post(CHECKOUT, ids.ann, { billingOptionId: "opt-contract" })).status).toBe(404);
    expect(wp.priceOfferedTo({ audience: "Contractor" }, db.findUserById(ids.ann)!)).toBe(false);
    expect((await post(CHECKOUT, ids.ann, { billingOptionId: "opt-staff" })).body.code).toBe("workplace_induction");
    expect((await post(BOOK, ids.ann, { classId: "circuits" })).status).toBe(403);
    expect((await post(BOOK, ids.ann, { classId: "ind-10" })).status).toBe(403);
    expect((await post(INDUCTION, ids.ann, { classId: "elsewhere" })).status).toBe(404);
    expect((await post(INDUCTION, ids.ann, { classId: "circuits" })).status).toBe(404);
    expect((await post(INDUCTION, ids.ann, { classId: "ind-10" })).status).toBe(200);
    expect(wp.memberWorkplaceView(db.findUserById(ids.ann)!)!.showPrices).toBe(true);
    expect((await post(CANCEL, ids.ann, { bookingId: bookingFor(ids.ann, "ind-10").id })).status).toBe(409);
  });

  it("saves a card now and is first charged on the induction date, which follows a move", async () => {
    expect((await post(CHECKOUT, ids.ann, { billingOptionId: "opt-staff" })).status).toBe(200);
    const trialEnd = Number(lastCheckout().body.get("subscription_data[trial_end]"));
    const induction = new Date(record(ids.ann).induction!.startsAt).getTime();
    expect(trialEnd).toBe(induction / 1000);
    await stripeSays("checkout.session.completed", { id: db.findSubscriptionByUserId(ids.ann)!.providerSetupOrderId, mode: "subscription", subscription: "sub_ann", customer: "cus_ann", payment_status: "no_payment_required" });
    expect(db.findSubscriptionByUserId(ids.ann)).toMatchObject({ status: "active", currentPeriodEnd: new Date(induction + DAY).toISOString() });
    expect(record(ids.ann).paidAt ?? null).toBeNull();
    expect((await post(BOOK, ids.ann, { classId: "circuits" })).status).toBe(403);

    calls.length = 0;
    expect((await post(INDUCTION, ids.ann, { classId: "ind-20" })).status).toBe(200);
    expect(db.findBookingsByUserId(ids.ann).map((b) => b.classId)).toEqual(["ind-20"]);
    const moved = calls.find((c) => c.url.endsWith("/subscriptions/sub_ann"))!;
    expect(Number(moved.body.get("trial_end"))).toBe(new Date(record(ids.ann).induction!.startsAt).getTime() / 1000);
  });

  it("is on the starter list only once they have attended and paid", async () => {
    expect((await post(ATTEND, ids.coach, { bookingId: bookingFor(ids.ann, "ind-20").id, attended: true })).status).toBe(200);
    expect(record(ids.ann).startDate ?? null).toBeNull();
    await stripeSays("invoice.paid", { id: "in_0", subscription: "sub_ann", amount_paid: 0, lines: { data: [] } });
    wp.refreshStarters(gym());
    expect(report.listedPeople(gym())).toHaveLength(0);
    await stripeSays("invoice.paid", { id: "in_1", subscription: "sub_ann", amount_paid: 3000, lines: { data: [{ period: { end: Math.floor((Date.now() + 50 * DAY) / 1000) } }] } });
    wp.refreshStarters(gym());
    expect(record(ids.ann).startDate).toBe(dateIn(20));
    expect((await post(BOOK, ids.ann, { classId: "circuits" })).status).toBe(201);
  });

  it("is charged straight away when the induction is less than two days off", async () => {
    await join(ids.bob, "B200", "ind-1", "sub_bob");
    expect(lastCheckout().body.get("subscription_data[trial_end]")).toBeNull();
    expect(record(ids.bob).paidAt).toBeTruthy();
    wp.refreshStarters(gym());
    expect(record(ids.bob).startDate ?? null).toBeNull();
  });

  it("is never charged for an induction taken off them before its date", async () => {
    await join(ids.cat, "C300", "ind-10", "sub_cat");
    db.deleteBooking(bookingFor(ids.cat, "ind-10").id);
    calls.length = 0;
    expect(await wp.reconcileFirstPayment(ids.cat)).toBe("cancelled");
    expect(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/subscriptions/sub_cat"))).toBe(true);
    expect(db.findSubscriptionByUserId(ids.cat)!.status).toBe("canceled");
  });

  it("loses an unpaid induction place after a day", async () => {
    expect((await post(DETAILS, ids.dan, { answers: { badge: "D400", status: "Contractor" }, agreed: true })).status).toBe(200);
    expect((await post(INDUCTION, ids.dan, { classId: "ind-10" })).status).toBe(200);
    expect(wp.releaseUnpaidHolds(gym())).toBe(0);
    expect(wp.releaseUnpaidHolds(gym(), Date.now() + 2 * DAY)).toBe(1);
    expect(db.findBookingsByUserId(ids.dan)).toHaveLength(0);
  });
});

describe("someone who had already joined", () => {
  it("is asked for details but not an induction", async () => {
    expect((await post(DETAILS, ids.old, { answers: { badge: "O1", status: "Full-time employee" }, agreed: true })).status).toBe(200);
    const view = wp.memberWorkplaceView(db.findUserById(ids.old)!)!;
    expect(view).toMatchObject({ needsInduction: false, showPrices: true });
  });
});

describe("staff changes", () => {
  it("lets a coach of the same gym change details, keeping who and when", async () => {
    const answers = { badge: "A101", status: "Full-time employee" };
    expect((await post(STAFF_MEMBER, ids.otherCoach, { userId: ids.ann, answers })).status).toBe(404);
    expect((await post(STAFF_MEMBER, ids.ann, { userId: ids.ann, answers })).status).toBe(403);
    expect((await post(STAFF_MEMBER, ids.coach, { userId: ids.ann, answers })).status).toBe(200);
    expect(record(ids.ann).changes).toMatchObject([{ byUserId: ids.coach, byName: "Colm Coach", changes: ["Badge number: A100 → A101"] }]);
  });
});

describe("the spreadsheet and email", () => {
  const sheets = async (data: Buffer | ArrayBuffer) => {
    const { default: ExcelJS } = await import("exceljs");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(data as never);
    return book.worksheets.map((s) => ({ name: s.name, rows: (s.getSheetValues() as unknown[][]).slice(2).map((r) => r.slice(1)) }));
  };
  const tomorrow = () => new Date(Date.now() + DAY);

  it("has every starter, a tab for each month and a leavers tab, for the gym's admin only", async () => {
    expect((await download(ids.coach)).status).toBe(403);
    expect((await download(ids.sncAdmin)).status).toBe(404);
    const res = await download(ids.admin);
    expect(res.status).toBe(200);
    const book = await sheets(await res.arrayBuffer());
    const month = report.monthTabName(dateIn(20));
    expect(book.map((s) => s.name)).toContain(month);
    expect(book[0].name).toBe("All sign-ups");
    expect(book.at(-1)!.name).toBe("Leavers");
    expect(book.find((s) => s.name === month)!.rows.map((r) => r.slice(0, 3))).toContainEqual(["Ann Able", "A101", "Full-time employee"]);
    expect(book[0].rows.map((r) => r[0]).sort()).toEqual(["Ann Able", "Olive Old"]);
  });

  it("emails only what is new, retries a failed send, and sends nothing when there is nothing", async () => {
    mailFails = true;
    expect(await report.sendDueStarterReport(gym(), tomorrow())).toBe("failed");
    expect(record(ids.ann).startReportedAt ?? null).toBeNull();
    mailFails = false;
    expect(await report.sendDueStarterReport(gym(), tomorrow())).toBe("sent");
    expect(mail.at(-1)!.text).toContain("New starters (2)");
    expect(mail.at(-1)!.attachments).toHaveLength(1);
    expect(await report.sendDueStarterReport(gym(), tomorrow())).toBe("not_due");
    expect(await report.sendDueStarterReport(gym(), new Date(Date.now() + 2 * DAY))).toBe("nothing_new");
    expect(mail).toHaveLength(1);
  });

  it("lists someone whose membership ends as a leaver, even if they then delete their account", async () => {
    await stripeSays("customer.subscription.deleted", { id: "sub_ann" });
    wp.refreshStarters(gym());
    expect(record(ids.ann).leftDate).toBeTruthy();
    db.deleteUserAndOwnedRecords(ids.ann);
    expect(db.findWorkplaceMember(ids.ann)).toBeUndefined();
    expect(report.pendingReport(gym()).leavers.map((p) => p.name)).toEqual(["Ann Able"]);
    expect(await report.sendDueStarterReport(gym(), new Date(Date.now() + 3 * DAY))).toBe("sent");
    expect(mail.at(-1)!.text).toContain("Leavers: remove their access (1)");
    expect(report.listedPeople(gym()).map((p) => p.name)).toEqual(["Olive Old"]);
  });

  it("goes back to ordinary sign-up when switched off, without offering a limited price to everyone", async () => {
    expect((await post(SETTINGS, ids.admin, settings({ enabled: false }))).status).toBe(200);
    expect(wp.memberWorkplaceView(db.findUserById(ids.dan)!)).toBeNull();
    expect((await post(CHECKOUT, ids.dan, { billingOptionId: "opt-staff" })).status).toBe(404);
    expect((await post(CHECKOUT, ids.dan, { billingOptionId: "opt-day" })).status).toBe(200);
  });
});

describe("unlocking", () => {
  it("can't be switched on for a gym the platform has not unlocked, and locking stops it without losing anything", async () => {
    expect((await post(SETTINGS, ids.otherCoach, settings())).status).not.toBe(200);
    expect(wp.workplaceUnlocked("other")).toBe(false);
    const before = db.findGymById("work")!;
    const work = { ...before, workplace: { ...before.workplace!, enabled: true } };
    db.saveGym({ ...work, workplaceAllowed: false });
    expect(wp.workplaceGym("work")).toBeNull();
    db.saveGym({ ...work, workplaceAllowed: true });
    expect(wp.workplaceGym("work")?.workplace.questions).toEqual(work.workplace?.questions);
  });

  it("is unlocked only by the platform operator", async () => {
    const operator = db.createUserWithRole("operator@platform.test", "hash", "platform_operator", null).id;
    const { POST } = await import("@/app/api/staff/gyms/[gymId]/workplace/route");
    const call = (userId: string, gymId: string) => POST(new NextRequest("http://localhost/api", { method: "POST", headers: { "Content-Type": "application/json", Cookie: `session=${signSession({ userId }, MEMBER_SESSION_LIFETIME_MS)}` }, body: JSON.stringify({ allowed: true }) }), { params: Promise.resolve({ gymId }) });
    expect((await call(ids.admin, "other")).status).toBe(403);
    expect(db.findGymById("other")?.workplaceAllowed).toBe(false);
    expect((await call(operator, "other")).status).toBe(200);
    expect(db.findGymById("other")?.workplaceAllowed).toBe(true);
    expect(wp.workplaceGym("other")).toBeNull();
  });
});
