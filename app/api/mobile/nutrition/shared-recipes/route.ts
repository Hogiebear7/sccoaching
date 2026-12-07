import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findUserById } from "@/lib/db";
import { listSharedRecipes } from "@/lib/dish-service";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { requireTenantAccess } from "@/lib/tenant-request";

// GET /api/mobile/nutrition/shared-recipes — Recipes shared in my gym community and in my groups. Browsing is free.
export async function GET(request: NextRequest) {
  const session = verifyRequestSession(request);
  const me = session ? findUserById(session.userId) : undefined;
  if (!me) return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  const tenantLock = requireTenantAccess(me);
  if (tenantLock) return tenantLock;

  const result = listSharedRecipes(me, new URL(request.url).searchParams);
  return NextResponse.json(result.body, { status: result.status });
}
