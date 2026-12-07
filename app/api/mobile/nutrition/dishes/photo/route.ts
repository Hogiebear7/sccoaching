import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findUserById } from "@/lib/db";
import { photoIdForViewer, setDishPhoto } from "@/lib/dish-service";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { photoResponse } from "@/lib/recipe-photo-store";
import { requireTenantAccess } from "@/lib/tenant-request";

// GET  /api/mobile/nutrition/dishes/photo?id=… — the photo on one of my own dishes.
// POST /api/mobile/nutrition/dishes/photo — { id, image } add or replace (image is a JPEG/PNG/WebP data URL); { id, image: null } removes it. Free for everyone.
export async function GET(request: NextRequest) {
  const session = verifyRequestSession(request);
  const me = session ? findUserById(session.userId) : undefined;
  if (!me) return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  const tenantLock = requireTenantAccess(me);
  if (tenantLock) return tenantLock;

  const photoId = photoIdForViewer(me, "dish", new URL(request.url).searchParams.get("id") ?? "");
  if (!photoId) return new Response("Not found", { status: 404 });
  return photoResponse(photoId);
}

export async function POST(request: NextRequest) {
  const session = verifyRequestSession(request);
  const me = session ? findUserById(session.userId) : undefined;
  if (!me) return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  const tenantLock = requireTenantAccess(me);
  if (tenantLock) return tenantLock;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  const result = setDishPhoto(me, (body ?? {}) as Record<string, unknown>);
  return NextResponse.json(result.body, { status: result.status });
}
