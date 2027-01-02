import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findUserById, saveSocialUpdate } from "@/lib/db";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { can, isPlatformOperator } from "@/lib/permissions";
import { checkSocialUpdateInput, isEmptySocialUpdate } from "@/lib/social-update";
import { requireTenantAccess } from "@/lib/tenant-request";

// POST /api/staff/social-update. A gym manager types in their own gym's social media figures for one month (posts, reach, new followers, a highlight) for the monthly
// report email. Always the acting manager's own gym, taken from their account (the platform owner's is S&C's own gym, gymId null). All four empty clears the month.
export async function POST(request: NextRequest) {
  const sessionUserId = verifyRequestSession(request)?.userId ?? null;
  const staffUser = sessionUserId ? findUserById(sessionUserId) : undefined;
  if (!staffUser || staffUser.archivedAt) return NextResponse.json({ success: false, message: "You must be signed in." }, { status: 401 });
  const tenantLock = requireTenantAccess(staffUser);
  if (tenantLock) return tenantLock;
  if (!can(staffUser.role, "reports.view")) return NextResponse.json({ success: false, message: "You don't have permission to do that." }, { status: 403 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  const checked = checkSocialUpdateInput(body);
  if (!checked.ok) return NextResponse.json({ success: false, message: checked.message }, { status: 400 });

  const gymId = isPlatformOperator(staffUser.role) ? null : staffUser.gymId ?? null;
  const record = { gymId, month: checked.month, posts: checked.posts, reach: checked.reach, newFollowers: checked.newFollowers, highlight: checked.highlight, updatedAt: new Date().toISOString(), updatedBy: staffUser.id };
  saveSocialUpdate(gymId, checked.month, isEmptySocialUpdate(record) ? null : record);
  return NextResponse.json({ success: true, message: isEmptySocialUpdate(record) ? "Cleared." : "Saved." }, { status: 200 });
}
