import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findWeeklyTrainingScheduleByUserId, saveWeeklyTrainingSchedule } from "@/lib/db";
import { requireFeature } from "@/lib/member-access-response";
import type { WeeklyTrainingSession } from "@/lib/profile-schema";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { requireTenantAccessForUserId } from "@/lib/tenant-request";
import { mondayOfWeek } from "@/lib/weekly-training";

// Ticks this week's occurrence of one planned session as done or skipped, or clears the tick.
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
  const { sessionId, status } = (body ?? {}) as Record<string, unknown>;
  if (typeof sessionId !== "string" || (status !== "done" && status !== "skipped" && status !== null)) {
    return NextResponse.json({ success: false, message: "sessionId and status are required." }, { status: 400 });
  }
  const schedule = findWeeklyTrainingScheduleByUserId(session.userId);
  if (!schedule?.sessions.some((s) => s.id === sessionId)) {
    return NextResponse.json({ success: false, message: "Save the session first." }, { status: 404 });
  }
  const mark: WeeklyTrainingSession["mark"] = status ? { weekOf: mondayOfWeek(new Date().toISOString().slice(0, 10)), status } : null;
  saveWeeklyTrainingSchedule({ ...schedule, sessions: schedule.sessions.map((s) => (s.id === sessionId ? { ...s, mark } : s)) });
  return NextResponse.json({ success: true, data: { sessionId, mark } });
}
