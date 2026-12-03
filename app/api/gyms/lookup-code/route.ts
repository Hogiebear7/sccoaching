import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { checkClientRateLimit } from "@/lib/client-ip";
import { gymForSignupCode } from "@/lib/signup-gym";

const GUESS_LIMIT = 30;
const GUESS_WINDOW_MS = 10 * 60 * 1000;

// GET /api/gyms/lookup-code?code=1a2b-3c4d — used by the website sign-up form, before an account exists, to show which gym a code belongs to. It returns the gym's name only.
export async function GET(request: NextRequest) {
  const rate = checkClientRateLimit(request, "signup-gym-code", GUESS_LIMIT, GUESS_WINDOW_MS);
  if (!rate.allowed) {
    return NextResponse.json({ success: false, message: "Too many tries. Wait a few minutes and try again." }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSecs) } });
  }

  const gym = gymForSignupCode(request.nextUrl.searchParams.get("code"));
  if (!gym) return NextResponse.json({ success: false, message: "No gym matches that code. Check it and try again." }, { status: 404 });

  return NextResponse.json({ success: true, data: { name: gym.name } });
}
