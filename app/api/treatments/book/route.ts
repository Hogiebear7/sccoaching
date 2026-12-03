import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { resolveTenantRequest } from "@/lib/tenant-request";
import { bookTreatment } from "@/lib/treatments";

// A member books a treatment. The member and gym come from the session (lib/treatments.ts).
export async function POST(request: NextRequest) {
  const tenant = resolveTenantRequest(request);
  if (!tenant.ok) return tenant.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  const result = await bookTreatment(tenant.user, body);
  if (!result.ok) return NextResponse.json({ success: false, message: result.message, code: result.code }, { status: result.status });
  return NextResponse.json({ success: true, message: result.message, data: { checkoutUrl: result.checkoutUrl ?? null } });
}
