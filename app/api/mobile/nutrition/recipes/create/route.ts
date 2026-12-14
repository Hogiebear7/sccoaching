import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findRecipesByUserId, findUserById, saveRecipe, type RecipeRecord } from "@/lib/db";
import { FREE_SAVED_MEAL_LIMIT } from "@/lib/member-access";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { requireUnderFreeLimit } from "@/lib/member-access-response";
import { parseIngredients, parseRecipeDetails } from "@/lib/recipe-details";
import { requireTenantAccess } from "@/lib/tenant-request";

export async function POST(request: NextRequest) {
  const userId = verifyRequestSession(request)?.userId ?? null;
  const user = userId ? findUserById(userId) : undefined;

  if (!user) {
    return NextResponse.json({ success: false, message: "Not signed in." }, { status: 401 });
  }

  const tenantLock = requireTenantAccess(user);
  if (tenantLock) return tenantLock;

  const overLimit = requireUnderFreeLimit(user.id, "unlimitedSavedMeals", findRecipesByUserId(user.id).length, FREE_SAVED_MEAL_LIMIT, "saved recipes");
  if (overLimit) return overLimit;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }

  const { title, ingredients, notes, source } = (body ?? {}) as Record<string, unknown>;

  if (typeof title !== "string" || !title.trim()) {
    return NextResponse.json({ success: false, message: "Recipe name is required." }, { status: 400 });
  }

  const parsedIngredients = parseIngredients(ingredients);

  if (parsedIngredients.length === 0) {
    return NextResponse.json({ success: false, message: "Add at least one ingredient." }, { status: 400 });
  }

  const now = new Date().toISOString();
  const recipe: RecipeRecord = {
    id: randomUUID(),
    userId: user.id,
    title: title.trim().slice(0, 100),
    ingredients: parsedIngredients,
    notes: typeof notes === "string" && notes.trim() ? notes.trim().slice(0, 500) : null,
    source: source === "meal-suggest" ? "meal-suggest" : "manual",
    ...parseRecipeDetails((body ?? {}) as Record<string, unknown>),
    createdAt: now,
    updatedAt: now,
  };

  saveRecipe(recipe);

  return NextResponse.json({ success: true, message: "Recipe saved.", data: recipe }, { status: 200 });
}
