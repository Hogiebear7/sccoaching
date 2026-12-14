import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { deleteTrainingTemplate } from "@/lib/db";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { requireTenantAccessForUserId } from "@/lib/tenant-request";

export async function POST(request: NextRequest) {
  const session = verifyRequestSession(request);
  if (!session) {
    return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  }
  const tenantLock = requireTenantAccessForUserId(session.userId);
  if (tenantLock) return tenantLock;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  const { id } = (body ?? {}) as Record<string, unknown>;
  if (typeof id !== "string" || !id) {
    return NextResponse.json({ success: false, message: "id is required." }, { status: 400 });
  }
  deleteTrainingTemplate(id, session.userId);
  return NextResponse.json({ success: true, message: "Removed." });
}
