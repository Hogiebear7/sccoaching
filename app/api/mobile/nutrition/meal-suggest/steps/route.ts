import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { buildDietaryContextBlock } from "@/lib/ai-context";
import { generateMealGuide, isAiConfigured } from "@/lib/ai";
import { requireAiConsent } from "@/lib/ai-consent";
import { findProfileByUserId, findUserById } from "@/lib/db";
import { hasAccess } from "@/lib/member-access";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { aiAllowanceRefusal, aiFailureResponse } from "@/lib/ai-allowance-response";
import { resolveMemberAccessForUser } from "@/lib/membership-entitlement";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireTenantAccess } from "@/lib/tenant-request";

// Own key namespace, own budget — same discipline as the nutrition coach
// chat route, kept separate so features don't share a rate limit.
const GUIDE_RATE_LIMIT = 15;
const GUIDE_RATE_WINDOW_MS = 10 * 60 * 1000;

export async function POST(request: NextRequest) {
  const sessionUserId = verifyRequestSession(request)?.userId ?? null;

  if (!sessionUserId) {
    return NextResponse.json(
      { success: false, configured: false, message: "You must be signed in." },
      { status: 401 }
    );
  }

  const user = findUserById(sessionUserId);

  if (!user) {
    return NextResponse.json(
      { success: false, configured: false, message: "You must be signed in." },
      { status: 401 }
    );
  }

  const tenantLock = requireTenantAccess(user);
  if (tenantLock) return tenantLock;

  // The More Tools section is hidden for the Free tier in the apps; this is the server-side half, so hiding it is not the only thing standing between a Free account and a
  // paid AI feature (the same pattern as programme generation and tracker import).
  if (!hasAccess(resolveMemberAccessForUser(user.id), "nutritionMoreTools")) {
    return NextResponse.json({ success: false, configured: true, message: "Meal suggestions need the App Subscription." }, { status: 403 });
  }

  // A bounded AI allowance, checked before anything is sent to the provider (lib/ai-allowance.ts).
  const allowanceRefusal = aiAllowanceRefusal(user.id);
  if (allowanceRefusal) return allowanceRefusal;

  if (!isAiConfigured()) {
    return NextResponse.json(
      { success: false, configured: false, message: "Meal suggestions aren't available right now." },
      { status: 503 }
    );
  }

  // Nothing is read from the request or sent to the AI provider until this member has allowed it (lib/ai-consent.ts).
  const consentRequired = requireAiConsent(user.id);
  if (consentRequired) return consentRequired;

  const rate = checkRateLimit(`ai-meal-guide:${user.id}`, GUIDE_RATE_LIMIT, GUIDE_RATE_WINDOW_MS);
  if (!rate.allowed) {
    return NextResponse.json(
      {
        success: false,
        configured: true,
        message: `You're requesting suggestions quickly — try again in about ${rate.retryAfterSecs > 60 ? `${Math.ceil(rate.retryAfterSecs / 60)} min` : `${rate.retryAfterSecs}s`}.`,
      },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSecs) } }
    );
  }

  const profile = findProfileByUserId(user.id);
  if (!profile) {
    return NextResponse.json(
      { success: false, configured: true, message: "No profile found for this account." },
      { status: 404 }
    );
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, configured: true, message: "Invalid JSON body." }, { status: 400 });
  }

  const { title, description, ingredients, addition } = (body ?? {}) as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const list = Array.isArray(ingredients) ? ingredients.map((i) => text(i, 100)).filter(Boolean).slice(0, 20) : [];

  if (!text(title, 100) || list.length === 0) {
    return NextResponse.json({ success: false, configured: true, message: "Pick a meal idea first." }, { status: 400 });
  }

  try {
    const guide = await generateMealGuide({
      title: text(title, 100),
      description: text(description, 300),
      ingredients: list,
      addition: text(addition, 200) || null,
      dietaryContext: buildDietaryContextBlock(profile),
      userId: user.id,
    });
    if (!guide) {
      return NextResponse.json({ success: false, configured: true, message: "Couldn't write the steps. Please try again." }, { status: 502 });
    }
    return NextResponse.json({ success: true, configured: true, guide });
  } catch (err) {
    const refused = aiFailureResponse(err);
    if (refused) return refused;
    console.error("Meal guide generation failed:", err);
    return NextResponse.json({ success: false, configured: true, message: "Couldn't write the steps right now. Please try again." }, { status: 502 });
  }
}
