import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findGymById, saveGym } from "@/lib/db";
import { isPlatformGym } from "@/lib/gym-payments";
import { authorizeStaffRequest } from "@/lib/staff-auth";

// Unlocks (or locks again) workplace sign-ups for one gym: POST { allowed: boolean }. Unlocking only lets that gym's own admin see the
// "Workplace sign-ups" page; nothing changes for its members until the admin switches it on there. Locking keeps the gym's settings and
// members' answers, and stops the feature until unlocked again.
//
// POST { fullApp: boolean } instead says whether the company pays for everyone registered to have the full app (they then all count towards the price band).
//
// PLATFORM-ONLY: gyms.moderate is the platform_operator role alone, so no gym can unlock it for itself.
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
  const { allowed, fullApp } = (body ?? {}) as Record<string, unknown>;
  if (typeof fullApp === "boolean") {
    const target = findGymById(gymId);
    if (!target) return NextResponse.json({ success: false, message: "Gym not found." }, { status: 404 });
    if (!target.workplaceAllowed) return NextResponse.json({ success: false, message: "Unlock workplace sign-ups for this gym first." }, { status: 409 });
    saveGym({ ...target, fullAppForAll: fullApp, updatedAt: new Date().toISOString() });
    return NextResponse.json({ success: true, message: fullApp ? "Everyone registered now has the full app, and counts towards the price band." : "Only paid gym members have the full app now." });
  }
  if (typeof allowed !== "boolean") return NextResponse.json({ success: false, message: "allowed must be true or false." }, { status: 400 });

  const gym = findGymById(gymId);
  if (!gym) return NextResponse.json({ success: false, message: "Gym not found." }, { status: 404 });
  if (isPlatformGym(gym.id)) return NextResponse.json({ success: false, message: "Workplace sign-ups are for other gyms only." }, { status: 409 });

  saveGym({ ...gym, workplaceAllowed: allowed, updatedAt: new Date().toISOString() });
  return NextResponse.json({ success: true, message: allowed ? "Unlocked. The gym's admin can now switch it on." : "Locked again." });
}
