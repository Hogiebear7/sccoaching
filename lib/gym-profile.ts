// A gym's own public details: tagline, description, address and the address replies go to. Pure rules (no database, no network) so they can be tested.
// The reply address can be ANY email address, including a free one such as Gmail: it is only where members' replies are sent, never an address we send FROM
// (sending from a domain the gym does not control is what needs the "own domain" set-up, lib/gym-email-domain.ts).

export const TAGLINE_MAX = 80;
export const DESCRIPTION_MAX = 600;
export const ADDRESS_MAX = 200;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type GymProfileInput = { tagline: string | null; description: string | null; contactEmail: string; addressLine: string };

function text(value: unknown): string | null {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : null;
}

/** Reads what the gym typed. Blank tagline or description means "not written yet" (null). The reply email and the address are required. */
export function readGymProfile(body: unknown): { ok: true; profile: GymProfileInput } | { ok: false; message: string } {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const tagline = text(b.tagline) ?? "";
  const description = text(b.description) ?? "";
  const contactEmail = text(b.contactEmail) ?? "";
  const addressLine = text(b.addressLine) ?? "";
  if (tagline.length > TAGLINE_MAX) return { ok: false, message: `Keep the tagline to ${TAGLINE_MAX} characters or fewer.` };
  if (description.length > DESCRIPTION_MAX) return { ok: false, message: `Keep the description to ${DESCRIPTION_MAX} characters or fewer.` };
  if (!EMAIL_RE.test(contactEmail)) return { ok: false, message: "Enter the email address where member replies should go, for example you@gmail.com." };
  if (!addressLine) return { ok: false, message: "Enter your gym's address so members nearby can find you." };
  if (addressLine.length > ADDRESS_MAX) return { ok: false, message: `Keep the address to ${ADDRESS_MAX} characters or fewer.` };
  return { ok: true, profile: { tagline: tagline || null, description: description || null, contactEmail, addressLine } };
}
