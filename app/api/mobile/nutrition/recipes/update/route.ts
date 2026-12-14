import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findRecipeById, findUserById, saveRecipe } from "@/lib/db";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { editRecipe } from "@/lib/recipe-details";
import { requireTenantAccess } from "@/lib/tenant-request";

// Edits a recipe the member saved: name, ingredients, method, times, nutrition and notes.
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
  const existing = typeof input.id === "string" ? findRecipeById(input.id) : undefined;
  if (!existing || existing.userId !== user.id) {
    return NextResponse.json({ success: false, message: "Recipe not found." }, { status: 404 });
  }

  const edited = editRecipe(existing, input);
  if (!edited.ok) {
    return NextResponse.json({ success: false, message: edited.message }, { status: 400 });
  }

  const recipe = { ...edited.value, updatedAt: new Date().toISOString() };
  saveRecipe(recipe);

  return NextResponse.json({ success: true, message: "Saved.", data: recipe });
}
