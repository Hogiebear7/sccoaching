import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findGymById, saveGym } from "@/lib/db";
import { isPlatformGym } from "@/lib/gym-payments";
import { authorizeStaffRequest } from "@/lib/staff-auth";

const MAX_EUR = 5000;

// Sets one gym's own monthly AI limit: POST { eur: number } (whole or part euros), or { eur: null } to go back to the limit for its size band (lib/ai-gym-cap.ts).
// PLATFORM-ONLY: gyms.moderate is the platform_operator role alone, and the figure is never shown to the gym (it sees a percentage).
export async function POST(request: NextRequest, { params }: { params: Promise<{ gymId: string }> }) {
  const auth = authorizeStaffRequest(request, "gyms.moderate");
  if (!auth.ok) return auth.response;

  const { gymId } = await params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  const { eur } = (body ?? {}) as Record<string, unknown>;
  if (eur !== null && !(typeof eur === "number" && Number.isFinite(eur) && eur >= 0 && eur <= MAX_EUR)) {
    return NextResponse.json({ success: false, message: `Give an amount from 0 to ${MAX_EUR} euro, or leave it empty.` }, { status: 400 });
  }

  const gym = findGymById(gymId);
  if (!gym) return NextResponse.json({ success: false, message: "Gym not found." }, { status: 404 });
  if (isPlatformGym(gym.id)) return NextResponse.json({ success: false, message: "This limit is for other gyms only." }, { status: 409 });

  saveGym({ ...gym, aiCapEur: eur, updatedAt: new Date().toISOString() });
  return NextResponse.json({ success: true, message: eur === null ? "Back to the limit for its size." : `AI limit set to EUR ${eur} a month.` });
}
