import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findFoodFavoriteById, findUserById, updateFoodFavorite } from "@/lib/db";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { editFoodEntry } from "@/lib/nutrition-diary";
import { requireTenantAccess } from "@/lib/tenant-request";

// Changes a favourite for good: amount, meal, name or numbers. Only the member who saved it.
export async function POST(request: NextRequest) {
  const userId = verifyRequestSession(request)?.userId ?? null;
  const user = userId ? findUserById(userId) : undefined;

  if (!user) {
    return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  }

  const tenantLock = requireTenantAccess(user);
  if (tenantLock) return tenantLock;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }

  const input = (body ?? {}) as Record<string, unknown>;
  const existing = typeof input.id === "string" ? findFoodFavoriteById(input.id) : undefined;
  if (!existing || existing.userId !== user.id) {
    return NextResponse.json({ success: false, message: "Favourite not found." }, { status: 404 });
  }

  const edited = editFoodEntry(existing, input);
  if (!edited.ok) {
    return NextResponse.json({ success: false, message: edited.message }, { status: 400 });
  }

  updateFoodFavorite(edited.value);

  return NextResponse.json({ success: true, message: "Saved.", data: edited.value });
}
