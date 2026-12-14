import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findTrainingTemplatesByUserId, saveTrainingTemplate } from "@/lib/db";
import { requireFeature } from "@/lib/member-access-response";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { requireTenantAccessForUserId } from "@/lib/tenant-request";
import { normalizeSessions } from "@/lib/weekly-training-sessions";

const MAX_TEMPLATES = 10;

export async function GET(request: NextRequest) {
  const session = verifyRequestSession(request);
  if (!session) {
    return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  }
  const tenantLock = requireTenantAccessForUserId(session.userId);
  if (tenantLock) return tenantLock;
  const locked = requireFeature(session.userId, "weeklyPlanner");
  if (locked) return locked;

  return NextResponse.json({ success: true, data: findTrainingTemplatesByUserId(session.userId) });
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
  const { name: rawName, sessions: rawSessions } = (body ?? {}) as Record<string, unknown>;
  const name = typeof rawName === "string" ? rawName.trim().slice(0, 40) : "";
  if (!name) {
    return NextResponse.json({ success: false, message: "Give the template a name." }, { status: 400 });
  }
  // Only the plan itself is kept: ids, weeks and booking or programme links belong to the week it was saved from.
  const sessions = normalizeSessions(rawSessions, "", new Map(), new Map(), new Map()).map(
    ({ dayOfWeek, label, activityType, timeOfDay, intensity, notes, estimatedDurationMins, startTime, remind }) => ({
      dayOfWeek, label, activityType, timeOfDay, intensity, notes, estimatedDurationMins,
      ...(startTime ? { startTime, remind } : {}),
    })
  );
  if (sessions.length === 0) {
    return NextResponse.json({ success: false, message: "Add a session before saving a template." }, { status: 400 });
  }
  const existing = findTrainingTemplatesByUserId(session.userId);
  if (existing.length >= MAX_TEMPLATES && !existing.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
    return NextResponse.json({ success: false, message: `You can keep ${MAX_TEMPLATES} templates. Delete one first.` }, { status: 400 });
  }

  const record = { id: crypto.randomUUID(), userId: session.userId, name, sessions, createdAt: new Date().toISOString() };
  saveTrainingTemplate(record);
  return NextResponse.json({ success: true, data: record }, { status: 201 });
}
