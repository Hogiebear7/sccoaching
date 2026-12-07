import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findUserById } from "@/lib/db";
import { createList, listMyLists } from "@/lib/dish-service";
import { requireFeature } from "@/lib/member-access-response";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { requireTenantAccess } from "@/lib/tenant-request";

// GET  /api/mobile/nutrition/shared-lists — the shopping lists I am on.
// POST /api/mobile/nutrition/shared-lists — { name? } make one (I become its owner and get the code to hand out). Up to 5 people per list. App tier.
export async function GET(request: NextRequest) {
  const session = verifyRequestSession(request);
  const me = session ? findUserById(session.userId) : undefined;
  if (!me) return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  const tenantLock = requireTenantAccess(me);
  if (tenantLock) return tenantLock;
  const upgrade = requireFeature(me.id, "sharedShoppingList");
  if (upgrade) return upgrade;

  const result = listMyLists(me);
  return NextResponse.json(result.body, { status: result.status });
}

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

  const result = createList(me, (body ?? {}) as Record<string, unknown>);
  return NextResponse.json(result.body, { status: result.status });
}
