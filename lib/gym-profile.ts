// A gym's own public details: tagline, description, address and the address replies go to. Pure rules (no database, no network) so they can be tested.
// The reply address can be ANY email address, including a free one such as Gmail: it is only where members' replies are sent, never an address we send FROM
// (sending from a domain the gym does not control is what needs the "own domain" set-up, lib/gym-email-domain.ts).

export const TAGLINE_MAX = 80;
export const DESCRIPTION_MAX = 600;
export const ADDRESS_MAX = 200;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const PHONE_MAX = 30;
// An Eircode: a routing key (a letter and two digits, or D6W) then four more letters and digits, written like A65 F4E2. Only the letters Eircode uses are allowed.
const EIRCODE_RE = /^(?:[ACDEFHKNPRTVWXY][0-9]{2}|D6W)\s?[0-9ACDEFHKNPRTVWXY]{4}$/i;
/** An Eircode tidied to "A65 F4E2", or null when it is not one. */
export function readEircode(input: string): string | null {
  const t = input.trim();
  if (!EIRCODE_RE.test(t)) return null;
  const compact = t.replace(/\s+/g, "").toUpperCase();
  return `${compact.slice(0, 3)} ${compact.slice(3)}`;
}
const PHONE_RE = /^[0-9+()\-.\s]{6,30}$/;

export type GymProfileInput = {
  tagline: string | null;
  description: string | null;
  contactEmail: string;
  addressLine: string;
  eircode: string | null;
  contactPhone: string | null;
  hideContactEmail: boolean;
  hideContactPhone: boolean;
};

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
  const contactPhone = text(b.contactPhone) ?? "";
  const eircodeRaw = text(b.eircode) ?? "";
  const hideContactEmail = b.hideContactEmail === true;
  const hideContactPhone = b.hideContactPhone === true;
  if (tagline.length > TAGLINE_MAX) return { ok: false, message: `Keep the tagline to ${TAGLINE_MAX} characters or fewer.` };
  if (description.length > DESCRIPTION_MAX) return { ok: false, message: `Keep the description to ${DESCRIPTION_MAX} characters or fewer.` };
  if (!EMAIL_RE.test(contactEmail)) return { ok: false, message: "Enter the email address where member replies should go, for example you@gmail.com." };
  if (!addressLine) return { ok: false, message: "Enter your gym's address so members nearby can find you." };
  if (addressLine.length > ADDRESS_MAX) return { ok: false, message: `Keep the address to ${ADDRESS_MAX} characters or fewer.` };
  const eircode = eircodeRaw ? readEircode(eircodeRaw) : null;
  if (eircodeRaw && !eircode) return { ok: false, message: "That does not look like an Eircode. It is 7 characters, like A65 F4E2." };
  if (contactPhone && !PHONE_RE.test(contactPhone)) return { ok: false, message: "Enter a phone number using digits, spaces and + ( ) - only, for example +353 87 123 4567." };
  // The gym may hide its email or its phone number in the public gym search, but not both: members must always have a way to reach it.
  if (hideContactEmail && hideContactPhone) return { ok: false, message: "Keep either your email or your phone number showing in the gym search. You can hide one, not both." };
  if (hideContactEmail && !contactPhone) return { ok: false, message: "Add a phone number before hiding your email, so members still have a way to reach you." };
  if (hideContactPhone && !contactPhone) return { ok: true, profile: { tagline: tagline || null, description: description || null, contactEmail, addressLine, eircode, contactPhone: null, hideContactEmail, hideContactPhone: false } };
  return { ok: true, profile: { tagline: tagline || null, description: description || null, contactEmail, addressLine, eircode, contactPhone: contactPhone || null, hideContactEmail, hideContactPhone } };
}

/**
 * What the public gym search may show for a gym: the email and phone it has not hidden. At least one is always shown: if both were somehow hidden, or the only shown one is empty, the
 * email is shown. An empty string stands for "no email shown" (older app builds expect a string there).
 */
export function publicContact(gym: { contactEmail: string; contactPhone: string | null; hideContactEmail?: boolean; hideContactPhone?: boolean }): { contactEmail: string; contactPhone: string | null } {
  const phoneShown = !gym.hideContactPhone && !!gym.contactPhone;
  const emailShown = !gym.hideContactEmail || !phoneShown;
  return { contactEmail: emailShown ? gym.contactEmail : "", contactPhone: gym.hideContactPhone ? null : gym.contactPhone };
}
