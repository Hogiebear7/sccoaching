// A class's optional description, and where it takes place: a room name, or a Teams/Zoom (or any other) link for an online session.
// Both are typed into one "Room or online link" box. Safe to import from the browser.
// An online link is only ever given to people who are booked in (and to staff); see placeForViewer.

export const MAX_DESCRIPTION = 1000;
export const MAX_PLACE = 600;

const WEB_ADDRESS = /^https?:\/\/[^\s<>"']+$/i;
// "zoom.us/j/123" or "teams.microsoft.com/..." pasted without the https:// in front.
const BARE_ADDRESS = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}\/[^\s<>"']*$/i;

/** The link, if what is in the box is a web address; otherwise null (it is a room). */
export function onlineLink(place: string | null | undefined): string | null {
  const value = (place ?? "").trim();
  return WEB_ADDRESS.test(value) ? value : null;
}

type Field = { ok: true; value: string | null | undefined } | { ok: false; message: string };

/** undefined = not sent, so keep what is there; null = cleared. */
export function resolveDescriptionInput(input: unknown): Field {
  if (input === undefined) return { ok: true, value: undefined };
  if (input === null) return { ok: true, value: null };
  if (typeof input !== "string") return { ok: false, message: "That description isn't valid." };
  const value = input.replace(/\r\n?/g, "\n").trim();
  if (value.length > MAX_DESCRIPTION) return { ok: false, message: `Keep the description under ${MAX_DESCRIPTION} characters.` };
  return { ok: true, value: value || null };
}

export function resolvePlaceInput(input: unknown): Field {
  if (input === undefined) return { ok: true, value: undefined };
  if (input === null) return { ok: true, value: null };
  if (typeof input !== "string") return { ok: false, message: "That room or link isn't valid." };
  let value = input.replace(/\s+/g, " ").trim();
  if (BARE_ADDRESS.test(value)) value = `https://${value}`;
  if (value.length > MAX_PLACE) return { ok: false, message: "That room or link is too long." };
  if (/https?:\/\//i.test(value) && !onlineLink(value)) return { ok: false, message: "For an online class, put just the link in the box, with nothing else." };
  return { ok: true, value: value || null };
}

export interface ViewerPlace {
  /** The room, or the link for someone who is booked in. Null when there is nothing to show them. */
  location: string | null;
  isOnline: boolean;
}

/** What a member may see: rooms are public to the gym's members, links only once booked. */
export function placeForViewer(place: string | null | undefined, booked: boolean): ViewerPlace {
  const link = onlineLink(place);
  if (link) return { location: booked ? link : null, isOnline: true };
  return { location: place?.trim() || null, isOnline: false };
}
