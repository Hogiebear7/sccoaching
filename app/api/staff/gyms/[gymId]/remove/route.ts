import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { checkGymRemoval, removeGymCompletely } from "@/lib/gym-removal";
import { authorizeStaffRequest } from "@/lib/staff-auth";

// POST /api/staff/gyms/[gymId]/remove — remove a test gym completely (lib/gym-removal.ts). Platform operator only (gyms.moderate). Two steps in one route:
//   { } (no confirmName)            -> a preview: what would be deleted, or why it is refused. Nothing changes.
//   { confirmName: "<exact name>" } -> deletes, but only if the gym's exact name was typed.
// It never touches Stripe: the reply says to cancel the subscription there.
export async function POST(request: NextRequest, { params }: { params: Promise<{ gymId: string }> }) {
  const auth = authorizeStaffRequest(request, "gyms.moderate");
  if (!auth.ok) return auth.response;
  const { gymId } = await params;

  let confirmName: unknown;
  try {
    confirmName = ((await request.json()) as { confirmName?: unknown }).confirmName;
  } catch {
    confirmName = undefined;
  }

  const check = checkGymRemoval(gymId, auth.user);
  if (!check.ok) return NextResponse.json({ success: false, message: check.message }, { status: check.status });

  if (confirmName === undefined) {
    return NextResponse.json({ success: true, data: { preview: true, name: check.gym.name, summary: check.summary, stripeCustomerId: check.gym.stripeCustomerId } });
  }
  if (typeof confirmName !== "string" || confirmName !== check.gym.name) {
    return NextResponse.json({ success: false, message: "Type the gym's exact name to confirm." }, { status: 400 });
  }

  const result = await removeGymCompletely(gymId, auth.user);
  if (!result.ok) return NextResponse.json({ success: false, message: result.message }, { status: result.status });
  return NextResponse.json({
    success: true,
    message: `Removed "${check.gym.name}".${result.stripeCustomerId ? " Now cancel its subscription in Stripe so it does not renew." : ""}`,
    data: { preview: false, summary: result.summary, stripeCustomerId: result.stripeCustomerId, failedAccounts: result.failedAccounts },
  });
}
