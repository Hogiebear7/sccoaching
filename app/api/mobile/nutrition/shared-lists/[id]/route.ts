import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findUserById } from "@/lib/db";
import { getList } from "@/lib/dish-service";
import { requireFeature } from "@/lib/member-access-response";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { requireTenantAccess } from "@/lib/tenant-request";

// GET /api/mobile/nutrition/shared-lists/[id] — The list with its people and items (polled while the screen is open). Not on the list = not found.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = verifyRequestSession(request);
  const me = session ? findUserById(session.userId) : undefined;
  if (!me) return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  const tenantLock = requireTenantAccess(me);
  if (tenantLock) return tenantLock;
  const upgrade = requireFeature(me.id, "sharedShoppingList");
  if (upgrade) return upgrade;

  const { id } = await params;
  const result = getList(me, id);
  return NextResponse.json(result.body, { status: result.status });
}
