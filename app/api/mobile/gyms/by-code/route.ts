import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findGyms } from "@/lib/db";
import { withPrimaryGym } from "@/lib/primary-gym";
import { publicContact } from "@/lib/gym-profile";
import { findGymBySearchCode, readSearchCode } from "@/lib/gym-search-code";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { checkRateLimit } from "@/lib/rate-limit";

// GET /api/mobile/gyms/by-code?code=1a2b-3c4d — find one gym from its 8-character gym code (lib/gym-search-code.ts). Signed-in members only, like the nearby search, and only an approved,
// live gym that is taking enquiries is returned, with the same public details as the nearby list (only the contact methods the gym has not hidden). Guessing is limited per person.
const GUESS_LIMIT = 20;
const GUESS_WINDOW_MS = 10 * 60 * 1000;

export async function GET(request: NextRequest) {
  const userId = verifyRequestSession(request)?.userId ?? null;
  if (!userId) return NextResponse.json({ success: false, message: "You must be signed in." }, { status: 401 });

  const rate = checkRateLimit(`gym-code:${userId}`, GUESS_LIMIT, GUESS_WINDOW_MS);
  if (!rate.allowed) return NextResponse.json({ success: false, message: "Too many tries. Wait a few minutes and try again." }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSecs) } });

  const code = request.nextUrl.searchParams.get("code");
  if (!readSearchCode(code)) return NextResponse.json({ success: false, message: "A gym code has 8 characters, like 1a2b-3c4d." }, { status: 400 });

  const gym = findGymBySearchCode(withPrimaryGym(findGyms()).filter((g) => g.status === "active" && g.acceptingNewEnquiries !== false), code);
  if (!gym) return NextResponse.json({ success: false, message: "No gym matches that code. Check it and try again." }, { status: 404 });

  return NextResponse.json({
    success: true,
    data: { id: gym.id, slug: gym.slug, name: gym.name, tagline: gym.tagline, addressLine: gym.addressLine, eircode: gym.eircode ?? null, distanceKm: null, recommended: false, ...publicContact(gym) },
  });
}
