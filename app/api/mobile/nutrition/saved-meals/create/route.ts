import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { createSavedMeal, findFoodEntryById, findSavedMealsByUserId, findUserById, type SavedMealItem } from "@/lib/db";
import { FREE_SAVED_MEAL_LIMIT } from "@/lib/member-access";
import { requireUnderFreeLimit } from "@/lib/member-access-response";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { requireTenantAccess } from "@/lib/tenant-request";

const MAX_ITEMS = 30;
const MAX_SAVED = 100;

// Saves foods already in the member's diary as one named meal.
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

  const { name, entryIds } = (body ?? {}) as Record<string, unknown>;
  if (typeof name !== "string" || !name.trim()) {
    return NextResponse.json({ success: false, message: "Give the meal a name." }, { status: 400 });
  }
  const ids = Array.isArray(entryIds) ? entryIds.filter((i): i is string => typeof i === "string").slice(0, MAX_ITEMS) : [];
  const items: SavedMealItem[] = [];
  for (const id of ids) {
    const entry = findFoodEntryById(id);
    if (!entry || entry.userId !== user.id) continue;
    const { id: _id, userId: _userId, date: _date, mealType: _mealType, createdAt: _createdAt, ...item } = entry;
    items.push(item);
  }
  if (items.length === 0) {
    return NextResponse.json({ success: false, message: "There's nothing to save in that meal." }, { status: 400 });
  }

  const have = findSavedMealsByUserId(user.id).length;
  const overLimit = requireUnderFreeLimit(user.id, "unlimitedSavedMeals", have, FREE_SAVED_MEAL_LIMIT, "saved meals");
  if (overLimit) return overLimit;
  if (have >= MAX_SAVED) {
    return NextResponse.json({ success: false, message: `You can keep up to ${MAX_SAVED} saved meals. Delete one first.` }, { status: 400 });
  }

  const meal = { id: randomUUID(), userId: user.id, name: name.trim().slice(0, 80), items, createdAt: new Date().toISOString() };
  createSavedMeal(meal);

  return NextResponse.json({ success: true, message: "Meal saved.", data: meal }, { status: 201 });
}
