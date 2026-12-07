import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findUserById } from "@/lib/db";
import { photoIdForViewer } from "@/lib/dish-service";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { photoResponse } from "@/lib/recipe-photo-store";
import { requireTenantAccess } from "@/lib/tenant-request";

// GET /api/mobile/nutrition/shared-recipes/photo?id=… — the photo on a shared recipe the member is allowed to see (same rules as the recipe itself). Browsing is free.
export async function GET(request: NextRequest) {
  const session = verifyRequestSession(request);
  const me = session ? findUserById(session.userId) : undefined;
  if (!me) return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  const tenantLock = requireTenantAccess(me);
  if (tenantLock) return tenantLock;

  const photoId = photoIdForViewer(me, "shared", new URL(request.url).searchParams.get("id") ?? "");
  if (!photoId) return new Response("Not found", { status: 404 });
  return photoResponse(photoId);
}
