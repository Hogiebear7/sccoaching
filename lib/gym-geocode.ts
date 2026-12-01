// Turns a gym's typed address into map coordinates, so members nearby can find it. Same free OpenStreetMap lookup (Nominatim) the app's find-a-gym search uses
// (app/api/mobile/gyms/geocode); only the address the gym itself typed is sent. Returns null when nothing is found or the service is down: the caller keeps the gym
// without coordinates and tells the owner to add the town and save again.
const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const USER_AGENT = "SCPerformanceCoachingApp/1.0 (+https://sandccoaching.com)";

async function lookup(query: string): Promise<{ latitude: number; longitude: number } | null> {
  try {
    const res = await fetch(`${NOMINATIM_URL}?q=${encodeURIComponent(query)}&format=json&limit=1`, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const results = (await res.json()) as { lat?: string; lon?: string }[];
    const first = results[0];
    const latitude = Number(first?.lat);
    const longitude = Number(first?.lon);
    return Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null;
  } catch {
    return null;
  }
}

/** Tries the address with the Eircode first (when there is one), then the address on its own. */
export async function geocodeAddress(address: string, eircode?: string | null): Promise<{ latitude: number; longitude: number } | null> {
  if (eircode) {
    const exact = await lookup(`${address}, ${eircode}`);
    if (exact) return exact;
  }
  return lookup(address);
}
