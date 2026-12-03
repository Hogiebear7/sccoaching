import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { resolveTenantRequest } from "@/lib/tenant-request";
import { cancelOwnTreatment } from "@/lib/treatments";

// A member cancels their own appointment.
export async function POST(request: NextRequest) {
  const tenant = resolveTenantRequest(request);
  if (!tenant.ok) return tenant.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  const result = await cancelOwnTreatment(tenant.user, (body as { bookingId?: unknown } | null)?.bookingId);
  if (!result.ok) return NextResponse.json({ success: false, message: result.message }, { status: result.status });
  return NextResponse.json({ success: true, message: result.message });
}
