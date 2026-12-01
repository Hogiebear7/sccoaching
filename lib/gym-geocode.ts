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

const PAUSE_MS = 1100; // the free map service asks for no more than one request a second

/** From the most exact to the least: the whole address, without the house number, then the street, town and county, then just the town and county. */
export function addressAttempts(address: string, eircode?: string | null): { query: string; exact: boolean }[] {
  const parts = address.split(",").map((p) => p.trim()).filter(Boolean);
  const list: { query: string; exact: boolean }[] = [];
  const add = (query: string, exact: boolean) => {
    const q = query.trim();
    if (q && !list.some((x) => x.query.toLowerCase() === q.toLowerCase())) list.push({ query: q, exact });
  };
  if (eircode) add(`${address}, ${eircode}`, true);
  add(address, true);
  const noNumber = parts.map((p, i) => (i === 0 ? p.replace(/^(?:no\.?\s*)?\d+[a-z]?(?:\s*[-/]\s*\d+[a-z]?)?\s+/i, "") : p));
  add(noNumber.join(", "), false);
  if (parts.length > 3) add(parts.slice(-3).join(", "), false);
  if (parts.length > 2) add(parts.slice(-2).join(", "), false);
  return list.slice(0, 5);
}

/** Tries the attempts above in turn and stops at the first that the map knows. `exact` is false when the gym was placed by its street or town rather than its exact address. */
export async function geocodeAddress(address: string, eircode?: string | null): Promise<{ latitude: number; longitude: number; exact: boolean } | null> {
  const attempts = addressAttempts(address, eircode);
  for (let i = 0; i < attempts.length; i += 1) {
    if (i > 0) await new Promise((r) => setTimeout(r, PAUSE_MS));
    const found = await lookup(attempts[i].query);
    if (found) return { ...found, exact: attempts[i].exact };
  }
  return null;
}
