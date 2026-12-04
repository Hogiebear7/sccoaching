import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { findGymById, saveGym } from "@/lib/db";
import { geocodeAddress } from "@/lib/gym-geocode";
import { readGymProfile } from "@/lib/gym-profile";
import { resolveStaffTenantRequest } from "@/lib/tenant-request";

// PUT /api/staff/gym/profile { tagline, description, contactEmail, contactPhone, hideContactEmail, hideContactPhone, addressLine, eircode } — a gym's own owner or admin sets its public details and where member replies go (any email
// address, Gmail included). The gym is always the acting staff member's own (from their account, never the request). A new address is looked up on the map; if it cannot be
// found the gym is kept without coordinates and told to add the town, rather than keeping coordinates that no longer match.
export async function PUT(request: NextRequest) {
  const auth = resolveStaffTenantRequest(request, "gym.manageBranding", { allowNotLive: true });
  if (!auth.ok) return auth.response;
  if (!auth.user.gymId) return NextResponse.json({ success: false, message: "S&C's own gym details are managed by the platform team." }, { status: 403 });
  const gym = findGymById(auth.user.gymId);
  if (!gym) return NextResponse.json({ success: false, message: "No gym found for this account." }, { status: 404 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }
  const read = readGymProfile(body);
  if (!read.ok) return NextResponse.json({ success: false, message: read.message }, { status: 400 });
  const p = read.profile;

  let latitude = gym.latitude;
  let longitude = gym.longitude;
  let located = latitude !== null && longitude !== null;
  let approximate = false;
  if (p.addressLine !== gym.addressLine || (p.eircode ?? null) !== (gym.eircode ?? null) || !located) {
    const found = await geocodeAddress(p.addressLine, p.eircode);
    latitude = found?.latitude ?? null;
    longitude = found?.longitude ?? null;
    located = found !== null;
    approximate = found !== null && !found.exact;
  }

  // The gym may have changed while the map lookup ran: apply the details to the gym as it is now.
  const fresh = findGymById(gym.id) ?? gym;
  saveGym({ ...fresh, tagline: p.tagline, description: p.description, contactEmail: p.contactEmail, contactPhone: p.contactPhone, hideContactEmail: p.hideContactEmail, hideContactPhone: p.hideContactPhone, addressLine: p.addressLine, eircode: p.eircode, latitude, longitude, updatedAt: new Date().toISOString() });
  return NextResponse.json({
    success: true,
    message: !located
      ? "Saved, but we could not find that address on the map. Add the town or county, then save again."
      : approximate
        ? "Saved. We could not find your exact house, so we placed your gym on your street or in your town. That is enough for members nearby to find you. Add your Eircode for an exact spot."
        : "Saved.",
    data: { located },
  });
}
