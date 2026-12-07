import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findUserById } from "@/lib/db";
import { leaveList } from "@/lib/dish-service";
import { requireFeature } from "@/lib/member-access-response";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { requireTenantAccess } from "@/lib/tenant-request";

// POST /api/mobile/nutrition/shared-lists/[id]/leave — Leave the list. The owner leaving closes it.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = verifyRequestSession(request);
  const me = session ? findUserById(session.userId) : undefined;
  if (!me) return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  const tenantLock = requireTenantAccess(me);
  if (tenantLock) return tenantLock;
  const upgrade = requireFeature(me.id, "sharedShoppingList");
  if (upgrade) return upgrade;

  const { id } = await params;
  const result = leaveList(me, id);
  return NextResponse.json(result.body, { status: result.status });
}
