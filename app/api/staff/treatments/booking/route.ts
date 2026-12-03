import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { resolveStaffTenantRequest } from "@/lib/tenant-request";
import { staffTreatmentAction } from "@/lib/treatments";

// A gym's own admin cancels or refunds one of its own appointments.
export async function POST(request: NextRequest) {
  const tenant = resolveStaffTenantRequest(request, "catalog.manage");
  if (!tenant.ok) return tenant.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  const result = await staffTreatmentAction(tenant.user.gymId, body);
  if (!result.ok) return NextResponse.json({ success: false, message: result.message }, { status: result.status });
  return NextResponse.json({ success: true, message: result.message });
}
