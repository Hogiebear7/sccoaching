import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findUserById } from "@/lib/db";
import { shareDish } from "@/lib/dish-service";
import { requireGroupAccess } from "@/lib/community-groups";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { requireTenantAccess } from "@/lib/tenant-request";

// POST /api/mobile/nutrition/shared-recipes/share — Share a copy of one of my dishes with my community or one of my groups. App tier + 18+.
export async function POST(request: NextRequest) {
  const session = verifyRequestSession(request);
  const me = session ? findUserById(session.userId) : undefined;
  if (!me) return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  const tenantLock = requireTenantAccess(me);
  if (tenantLock) return tenantLock;
  const blocked = requireGroupAccess(me.id);
  if (blocked) return blocked;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }

  const result = shareDish(me, (body ?? {}) as Record<string, unknown>);
  return NextResponse.json(result.body, { status: result.status });
}
