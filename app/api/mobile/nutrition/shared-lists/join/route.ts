import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findUserById } from "@/lib/db";
import { joinList } from "@/lib/dish-service";
import { requireFeature } from "@/lib/member-access-response";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { requireTenantAccess } from "@/lib/tenant-request";

// POST /api/mobile/nutrition/shared-lists/join — Join a shared shopping list with its code.
export async function POST(request: NextRequest) {
  const session = verifyRequestSession(request);
  const me = session ? findUserById(session.userId) : undefined;
  if (!me) return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  const tenantLock = requireTenantAccess(me);
  if (tenantLock) return tenantLock;
  const upgrade = requireFeature(me.id, "sharedShoppingList");
  if (upgrade) return upgrade;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }

  const result = joinList(me, (body ?? {}) as Record<string, unknown>);
  return NextResponse.json(result.body, { status: result.status });
}
