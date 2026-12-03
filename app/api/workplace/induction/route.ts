import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findClassById } from "@/lib/db";
import { sameGymAsStaff } from "@/lib/gym-scope";
import { resolveTenantRequest } from "@/lib/tenant-request";
import { bookInduction, cancelInduction } from "@/lib/workplace";

// A new member of a workplace gym books, moves or cancels their induction (lib/workplace.ts). Any first payment still to come follows it.
export async function POST(request: NextRequest) {
  const tenant = resolveTenantRequest(request);
  if (!tenant.ok) return tenant.response;
  const { user } = tenant;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  const { classId, cancel } = (body ?? {}) as Record<string, unknown>;

  if (cancel !== true) {
    const classRecord = typeof classId === "string" ? findClassById(classId) : undefined;
    // Another gym's class reads exactly like a missing one.
    if (!classRecord?.coachUserId || !sameGymAsStaff(user, classRecord.coachUserId)) {
      return NextResponse.json({ success: false, message: "That induction date is no longer available." }, { status: 404 });
    }
  }

  const result = cancel === true ? await cancelInduction(user) : await bookInduction(user, classId as string);
  if (!result.ok) return NextResponse.json({ success: false, code: result.code, message: result.message }, { status: result.status });
  return NextResponse.json({ success: true, message: result.message });
}
