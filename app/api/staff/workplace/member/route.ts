import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { loadTenantUser, resolveStaffTenantRequest, tenantNotFoundResponse } from "@/lib/tenant-request";
import { staffSetDetails } from "@/lib/workplace";

// A coach or admin sets or corrects a member's locked workplace details; each change records who made it (lib/workplace.ts).
export async function POST(request: NextRequest) {
  const tenant = resolveStaffTenantRequest(request, "members.edit");
  if (!tenant.ok) return tenant.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  const { userId, answers } = (body ?? {}) as Record<string, unknown>;
  const member = loadTenantUser(tenant.ctx, typeof userId === "string" ? userId : null);
  if (!member || member.role !== "member") return tenantNotFoundResponse("Member not found.");

  const result = staffSetDetails(tenant.user, member, answers);
  if (!result.ok) return NextResponse.json({ success: false, message: result.message }, { status: result.status });
  return NextResponse.json({ success: true, message: result.message });
}
