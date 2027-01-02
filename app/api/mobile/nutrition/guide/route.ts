import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findUserById } from "@/lib/db";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { buildGuide, GUIDE_CREDIT, GUIDE_DISCLAIMER } from "@/lib/nutrition-guide";
import { requireTenantAccess } from "@/lib/tenant-request";

// GET /api/mobile/nutrition/guide. The nutrition guide (macros, minerals, vitamins, omega-3): what each does, a typical adult amount, how easy it is on a vegan diet, and plant and animal food
// sources. The same for every member, so it is read-only and touches no member data; it still needs a signed-in member like the rest of Nutrition.
export async function GET(request: NextRequest) {
  const userId = verifyRequestSession(request)?.userId ?? null;
  const user = userId ? findUserById(userId) : undefined;
  if (!user) return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });

  const tenantLock = requireTenantAccess(user);
  if (tenantLock) return tenantLock;

  return NextResponse.json({ success: true, data: { entries: buildGuide(), disclaimer: GUIDE_DISCLAIMER, credit: GUIDE_CREDIT } });
}
