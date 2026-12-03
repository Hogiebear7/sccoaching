import { NextResponse } from "next/server";

import { checkClientRateLimit } from "@/lib/client-ip";
import { gymForSignupCode } from "@/lib/signup-gym";

// GET /api/mobile/gyms/signup-code?code=1a2b-3c4d — the name of the gym a code belongs to, so someone creating an account in the app can check it
// before filling everything in. No account yet, so no session: only the name is given, and guessing is limited per client.
export async function GET(request: Request) {
  const rate = checkClientRateLimit(request, "signup-gym-code", 20, 10 * 60 * 1000);
  if (!rate.allowed) return NextResponse.json({ success: false, message: "Too many tries. Wait a few minutes and try again." }, { status: 429, headers: { "Retry-After": String(rate.retryAfterSecs) } });
  const gym = gymForSignupCode(new URL(request.url).searchParams.get("code"));
  if (!gym) return NextResponse.json({ success: false, message: "No gym matches that gym code. Check it and try again." }, { status: 404 });
  return NextResponse.json({ success: true, data: { name: gym.name } });
}
