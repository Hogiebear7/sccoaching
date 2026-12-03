// Workplace gyms (owner decision 2026-12-03): anyone registered can see the timetable and book events open to everyone, but only paid gym members
// book classes, get the full app and count towards the gym's price band, unless the company pays for everyone.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { MEMBER_SESSION_LIFETIME_MS, signSession } from "@/lib/session";

vi.mock("@/lib/push", () => ({ sendPush: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => {}) }));

const dir = mkdtempSync(path.join(tmpdir(), "open-events-"));
const saved = { ...process.env };
Object.assign(process.env, { DATA_DIR: dir, GYM_MEMBERSHIP_INCLUDES_APP: "true", PARQ_REQUIRED: "true" });

let db: typeof import("@/lib/db");
const NOW = "2026-01-01T00:00:00.000Z";
const ids = {} as Record<"admin" | "operator" | "paid" | "visitor" | "plainAdmin" | "plainMember", string>;
const date = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);

function person(email: string, role: "member" | "admin" | "platform_operator", gymId: string | null) {
  const user = db.createUserWithRole(email, "hash", role, gymId);
  db.saveProfile({ userId: user.id, fullName: email, emergencyContactName: "A Person", emergencyContactPhone: "+353 83 000 0000" } as never);
  return user.id;
}

async function post(route: string, userId: string, body: unknown, params?: Record<string, string>) {
  const { POST } = (await import(/* @vite-ignore */ route)) as { POST: (r: NextRequest, c?: unknown) => Promise<Response> };
  const res = await POST(
    new NextRequest("http://localhost/api", { method: "POST", headers: { "Content-Type": "application/json", Cookie: `session=${signSession({ userId }, MEMBER_SESSION_LIFETIME_MS)}` }, body: JSON.stringify(body) }),
    params ? { params: Promise.resolve(params) } : undefined,
  );
  return { status: res.status, body: (await res.json()) as { message: string; code?: string } };
}

const BOOK = "@/app/api/bookings/create/route";
const CANCEL = "@/app/api/bookings/cancel/route";
const CLASSES = "@/app/api/staff/classes/route";
const SERIES = "@/app/api/staff/classes/series/update/route";
const UNLOCK = "@/app/api/staff/gyms/[gymId]/workplace/route";

const classes = (title: string) => db.findClasses().filter((c) => c.title === title);
const form = (title: string, more: Record<string, unknown> = {}) => ({ title, category: "talk", date, startTime: "10:00", durationMins: 60, capacity: 10, ...more });
const bookingFor = (userId: string, classId: string) => db.findBookingsByUserId(userId).find((b) => b.classId === classId);
const used = () => db.findSubscriptionByUserId(ids.paid)!.sessionsUsedThisPeriod;

beforeAll(async () => {
  db = await import("@/lib/db");
  for (const [id, workplaceAllowed] of [["work", true], ["plain", false]] as const) {
    db.saveGym({ id, name: id, slug: id, status: "approved", createdAt: NOW, updatedAt: NOW, workplaceAllowed } as never);
    db.saveClassCategory({ id: `type-${id}`, gymId: id, name: "Talk", slug: id === "work" ? "talk" : "plain-talk", createdAt: NOW, updatedAt: NOW });
    db.saveMembershipCategory({ id: `cat-${id}`, gymId: id, name: id, slug: id, description: null, visible: true, sortOrder: 0, createdAt: NOW, updatedAt: NOW } as never);
    db.saveMembershipPackage({
      id: `pkg-${id}`, categoryId: `cat-${id}`, name: id, slug: id, shortDescription: null, fullDescription: null, packageType: "membership", sessionAllowanceType: "limited",
      sessionAllowanceCount: 8, eligibleClassTypes: [], visible: true, sortOrder: 0, stripeProductId: null, deliveryChannel: "in_person", billingChannel: "stripe_web", accessType: "membership", createdAt: NOW, updatedAt: NOW,
    } as never);
  }
  ids.admin = person("admin@work.test", "admin", "work");
  ids.operator = person("operator@snc.test", "platform_operator", null);
  ids.paid = person("paid@work.test", "member", "work");
  ids.visitor = person("visitor@work.test", "member", "work");
  ids.plainAdmin = person("admin@plain.test", "admin", "plain");
  ids.plainMember = person("member@plain.test", "member", "plain");
  db.saveSubscription({ id: "sub-paid", userId: ids.paid, packageId: "pkg-work", status: "active", provider: "none", currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000).toISOString(), sessionsUsedThisPeriod: 0, createdAt: NOW, updatedAt: NOW } as never);
});

afterAll(() => {
  process.env = saved;
  rmSync(dir, { recursive: true, force: true });
});

describe("events open to everyone", () => {
  it("can only be made by a workplace gym", async () => {
    expect((await post(CLASSES, ids.admin, form("Talk", { openToAll: true }))).status).toBe(200);
    expect((await post(CLASSES, ids.admin, form("Spin"))).status).toBe(200);
    expect((await post(CLASSES, ids.plainAdmin, form("Plain", { category: "plain-talk", openToAll: true }))).status).toBe(200);
    expect(classes("Talk")[0].openToAll).toBe(true);
    expect(classes("Spin")[0].openToAll).toBeUndefined();
    expect(classes("Plain")[0].openToAll).toBeUndefined();
    expect((await post(BOOK, ids.plainMember, { classId: classes("Plain")[0].id })).status).toBe(403);
  });

  it("can be booked without a membership or health check; classes still can't", async () => {
    expect((await post(BOOK, ids.visitor, { classId: classes("Talk")[0].id })).status).toBe(201);
    expect(bookingFor(ids.visitor, classes("Talk")[0].id)!.noCharge).toBe(true);
    const refused = await post(BOOK, ids.visitor, { classId: classes("Spin")[0].id });
    expect(refused.status).toBe(403);
  });

  it("takes nothing from a member's plan, and gives nothing back on cancelling", async () => {
    // A gym member is still asked for the health check.
    expect((await post(BOOK, ids.paid, { classId: classes("Talk")[0].id })).body.code).toBe("parq_required");
    delete process.env.PARQ_REQUIRED;
    expect((await post(BOOK, ids.paid, { classId: classes("Spin")[0].id })).status).toBe(201);
    expect(used()).toBe(1);
    expect((await post(BOOK, ids.paid, { classId: classes("Talk")[0].id })).status).toBe(201);
    expect(used()).toBe(1);
    const cancelled = await post(CANCEL, ids.paid, { bookingId: bookingFor(ids.paid, classes("Talk")[0].id)!.id });
    expect(cancelled.body.message).toBe("Booking cancelled.");
    expect(used()).toBe(1);
  });

  it("shows as bookable on the timetable the app uses", async () => {
    const { getScheduleData } = await import("@/lib/schedule-data");
    const list = getScheduleData(ids.visitor)!.classes;
    expect(list.find((c) => c.title === "Talk")).toMatchObject({ openToAll: true, blockReason: null });
    expect(list.find((c) => c.title === "Spin")!.blockReason).toBeTruthy();
  });

  it("keeps a repeating class's details, and can be switched for all of it", async () => {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    await post(CLASSES, ids.admin, form("Weekly", { repeat: "weekly", weekdays: [weekday], description: "Bring a mat", location: "Room 2", colour: "#14b8a6", openToAll: true }));
    expect(classes("Weekly")[0]).toMatchObject({ openToAll: true, description: "Bring a mat", location: "Room 2", colour: "#14b8a6" });
    const seriesId = classes("Weekly")[0].seriesId!;
    expect((await post(SERIES, ids.admin, { id: seriesId, mode: "apply", changes: { openToAll: false } })).status).toBe(200);
    expect(classes("Weekly").every((c) => c.openToAll === false)).toBe(true);
  });
});

describe("full app access and the price band", () => {
  it("counts only paid gym members, who alone have the full app", async () => {
    const { platformMemberCount } = await import("@/lib/platform-members");
    const { resolveMemberAccessForUser } = await import("@/lib/membership-entitlement");
    expect(platformMemberCount("work")).toBe(1);
    expect(platformMemberCount("plain")).toBe(1);
    expect(resolveMemberAccessForUser(ids.paid)).toEqual({ gymMembership: true, digital: true });
    expect(resolveMemberAccessForUser(ids.visitor)).toEqual({ gymMembership: false, digital: false });
  });

  it("lets only the platform operator give everyone the full app, and then everyone counts", async () => {
    const { platformMemberCount } = await import("@/lib/platform-members");
    const { resolveMemberAccessForUser, digitalIncludedWithGym } = await import("@/lib/membership-entitlement");
    expect((await post(UNLOCK, ids.admin, { fullApp: true }, { gymId: "work" })).status).toBe(403);
    expect((await post(UNLOCK, ids.operator, { fullApp: true }, { gymId: "plain" })).status).toBe(409);
    expect((await post(UNLOCK, ids.operator, { fullApp: true }, { gymId: "work" })).status).toBe(200);
    expect(platformMemberCount("work")).toBe(2);
    expect(resolveMemberAccessForUser(ids.visitor)).toEqual({ gymMembership: false, digital: true });
    expect(digitalIncludedWithGym(ids.visitor)).toBe(true);
    // Locking workplace sign-ups ends it.
    await post(UNLOCK, ids.operator, { allowed: false }, { gymId: "work" });
    expect(resolveMemberAccessForUser(ids.visitor).digital).toBe(false);
  });
});
