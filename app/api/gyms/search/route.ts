import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { checkClientRateLimit } from "@/lib/client-ip";
import { searchSignupGyms } from "@/lib/signup-gym";

const SEARCH_LIMIT = 80;
const SEARCH_WINDOW_MS = 10 * 60 * 1000;

// GET /api/gyms/search?q=name, town, Eircode or gym code — used by the website sign-up form, before an account exists. Returns each gym's name, address and gym code only.
export async function GET(request: NextRequest) {
  const rate = checkClientRateLimit(request, "signup-gym-search", SEARCH_LIMIT, SEARCH_WINDOW_MS);
  if (!rate.allowed) {
    return NextResponse.json({ success: false, message: "Too many searches. Wait a few minutes and try again." }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSecs) } });
  }

  return NextResponse.json({ success: true, data: searchSignupGyms(request.nextUrl.searchParams.get("q")) });
}
