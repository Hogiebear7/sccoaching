import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { resolveTenantRequest } from "@/lib/tenant-request";
import { confirmDetails } from "@/lib/workplace";

// A member of a workplace gym gives their details and confirms them, once (lib/workplace.ts). The member and gym come from the session.
export async function POST(request: NextRequest) {
  const tenant = resolveTenantRequest(request);
  if (!tenant.ok) return tenant.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  const { answers, agreed } = (body ?? {}) as Record<string, unknown>;
  const result = confirmDetails(tenant.user, answers, agreed === true);
  if (!result.ok) return NextResponse.json({ success: false, message: result.message }, { status: result.status });
  return NextResponse.json({ success: true, message: result.message });
}
