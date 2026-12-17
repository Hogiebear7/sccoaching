import { readFile } from "fs/promises";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findUserById } from "@/lib/db";
import { hasAccess } from "@/lib/member-access";
import { resolveMemberAccessForUser } from "@/lib/membership-entitlement";
import { findGuide, guideFilePath, verifyGuideLink } from "@/lib/guides";
import { verifyRequestSession } from "@/lib/mobile-auth";
import { requireTenantAccess } from "@/lib/tenant-request";

// One S&C guide as a PDF. The files are not in public, so they can only be reached through here:
//   - a signed-in PAID member of the primary gym (App Subscription or gym Membership; the website, which sends the sign-in cookie), or
//   - a short-lived signed link from /api/mobile/resources/guides (the app's in-app browser cannot send the sign-in).
// Anything else gets the same plain 404 as a guide that does not exist, so nobody can probe for the files. Search engines are told not to index it.
// GET /api/guides/energy-balance
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const guide = findGuide(id);
  const notFound = () => new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  if (!guide) return notFound();

  const link = verifyGuideLink(id, request.nextUrl.searchParams.get("e"), request.nextUrl.searchParams.get("s"));
  if (!link) {
    const userId = verifyRequestSession(request)?.userId ?? null;
    const user = userId ? findUserById(userId) : undefined;
    if (!user || user.gymId) return notFound();
    if (requireTenantAccess(user)) return notFound();
    if (!hasAccess(resolveMemberAccessForUser(user.id), "guides")) return notFound();
  }

  let bytes: Buffer;
  try {
    bytes = await readFile(guideFilePath(guide));
  } catch {
    return notFound();
  }
  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="SC-guide-${guide.id}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
    },
  });
}
