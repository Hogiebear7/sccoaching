import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import {
  findWeeklyTrainingScheduleByUserId,
  saveWeeklyTrainingSchedule,
} from "@/lib/db";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { activeWeeklySessions, mondayOfWeek } from "@/lib/weekly-training";
import { requireFeature } from "@/lib/member-access-response";
import { normalizeSessions } from "@/lib/weekly-training-sessions";
import { requireTenantAccessForUserId } from "@/lib/tenant-request";

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function GET(request: NextRequest) {
  const session = verifyRequestSession(request);
  if (!session) {
    return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  }

  const tenantLock = requireTenantAccessForUserId(session.userId);
  if (tenantLock) return tenantLock;

  const locked = requireFeature(session.userId, "weeklyPlanner");
  if (locked) return locked;

  const schedule = findWeeklyTrainingScheduleByUserId(session.userId);
  // A tick belongs to one week; last week's is not shown against this week's session.
  const monday = mondayOfWeek(todayISO());
  const sessions = activeWeeklySessions(schedule?.sessions ?? [], todayISO()).map((s) => (s.mark && s.mark.weekOf !== monday ? { ...s, mark: null } : s));

  return NextResponse.json({
    success: true,
    data: { sessions, updatedAt: schedule?.updatedAt ?? null },
  });
}

export async function POST(request: NextRequest) {
  const session = verifyRequestSession(request);
  if (!session) {
    return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  }

  const tenantLock = requireTenantAccessForUserId(session.userId);
  if (tenantLock) return tenantLock;

  const locked = requireFeature(session.userId, "weeklyPlanner");
  if (locked) return locked;

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }

  if (typeof body !== "object" || body === null) {
    return NextResponse.json({ success: false, message: "Sessions are required." }, { status: 400 });
  }

  const existing = findWeeklyTrainingScheduleByUserId(session.userId);
  const existingWeekOfById = new Map((existing?.sessions ?? []).map((s) => [s.id, s.weekOf]));
  const existingSourceBookingIdById = new Map((existing?.sessions ?? []).map((s) => [s.id, s.sourceBookingId]));
  const existingSourceProgramIdById = new Map((existing?.sessions ?? []).map((s) => [s.id, s.sourceProgramId]));
  const currentWeekMonday = mondayOfWeek(todayISO());
  const sessions = normalizeSessions(
    (body as { sessions?: unknown }).sessions,
    currentWeekMonday,
    existingWeekOfById,
    existingSourceBookingIdById,
    existingSourceProgramIdById,
    new Map((existing?.sessions ?? []).map((s) => [s.id, s]))
  );
  const now = new Date().toISOString();

  saveWeeklyTrainingSchedule({ userId: session.userId, sessions, updatedAt: now });

  return NextResponse.json({ success: true, data: { sessions, updatedAt: now } });
}
