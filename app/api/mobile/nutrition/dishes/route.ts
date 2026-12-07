import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findUserById } from "@/lib/db";
import { listDishes } from "@/lib/dish-service";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { requireTenantAccess } from "@/lib/tenant-request";

// GET /api/mobile/nutrition/dishes — My saved dishes, each with its added-up nutrition. Free for everyone (built by hand); no AI involved.
export async function GET(request: NextRequest) {
  const session = verifyRequestSession(request);
  const me = session ? findUserById(session.userId) : undefined;
  if (!me) return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  const tenantLock = requireTenantAccess(me);
  if (tenantLock) return tenantLock;

  const result = listDishes(me);
  return NextResponse.json(result.body, { status: result.status });
}
