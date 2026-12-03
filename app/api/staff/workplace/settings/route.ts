import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { resolveStaffTenantRequest } from "@/lib/tenant-request";
import { saveWorkplaceSettings } from "@/lib/workplace-settings";

// A gym's own admin sets up workplace sign-ups for their own gym (lib/workplace-settings.ts). No gym id is accepted from the request.
export async function POST(request: NextRequest) {
  const tenant = resolveStaffTenantRequest(request, "catalog.manage");
  if (!tenant.ok) return tenant.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  const result = saveWorkplaceSettings(tenant.user.gymId ?? null, body);
  if (!result.ok) return NextResponse.json({ success: false, message: result.message }, { status: result.status });
  return NextResponse.json({ success: true, message: result.message });
}
