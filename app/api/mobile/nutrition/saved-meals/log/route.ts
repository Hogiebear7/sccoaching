import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findSavedMealsByUserId, findUserById, saveFoodEntries, type FoodEntryRecord } from "@/lib/db";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { parseMealType } from "@/lib/nutrition-diary";
import { requireTenantAccess } from "@/lib/tenant-request";

// Puts every food of a saved meal into the diary.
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

  const { id, date, mealType } = (body ?? {}) as Record<string, unknown>;
  const meal = parseMealType(mealType);
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !meal) {
    return NextResponse.json({ success: false, message: "A date and a meal are required." }, { status: 400 });
  }
  const saved = findSavedMealsByUserId(user.id).find((m) => m.id === id);
  if (!saved) {
    return NextResponse.json({ success: false, message: "Saved meal not found." }, { status: 404 });
  }

  const now = new Date().toISOString();
  const entries: FoodEntryRecord[] = saved.items.map((item) => ({ ...item, id: randomUUID(), userId: user.id, date, mealType: meal, createdAt: now }));
  saveFoodEntries(entries);

  return NextResponse.json({ success: true, message: "Logged.", added: entries.length }, { status: 201 });
}
