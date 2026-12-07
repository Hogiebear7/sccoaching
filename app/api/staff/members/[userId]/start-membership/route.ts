import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findUserById } from "@/lib/db";
import { sameGym } from "@/lib/gym-scope";
import { startHeldMembershipNow } from "@/lib/membership-start";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { can } from "@/lib/permissions";
import { recordStaffAction } from "@/lib/staff-actions";
import { requireTenantAccess } from "@/lib/tenant-request";

// POST /api/staff/members/[userId]/start-membership. The member joined a membership while their New Year pass was still running, so it is held until the pass ends. Their
// pass has finished early; this starts the membership now: Stripe takes the first payment straight away and the membership becomes active.
export async function POST(request: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  const sessionUserId = verifyRequestSession(request)?.userId ?? null;
  if (!sessionUserId) return NextResponse.json({ success: false, message: "You must be signed in to manage memberships." }, { status: 401 });

  const staffUser = findUserById(sessionUserId);
  if (!staffUser || !can(staffUser.role, "members.billing")) return NextResponse.json({ success: false, message: "Only staff can manage memberships." }, { status: 403 });

  const tenantLock = requireTenantAccess(staffUser);
  if (tenantLock) return tenantLock;

  const { userId } = await params;
  const member = findUserById(userId);
  if (!member || !sameGym(staffUser, member)) return NextResponse.json({ success: false, message: "Member not found." }, { status: 404 });

  const result = await startHeldMembershipNow(member.id);
  if (!result.ok) return NextResponse.json({ success: false, message: result.message }, { status: 409 });
  recordStaffAction(staffUser, member, "membership_started_early");
  return NextResponse.json({ success: true, message: "Membership started. The first payment is being taken now." }, { status: 200 });
}
