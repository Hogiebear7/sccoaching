// Which gym a person is joining when they create an account on the website. The gym is set once, when the account is made, and never moved afterwards, so it has to be
// right at sign-up: either an emailed invite (lib/invites.ts) or the gym's 8-character code (lib/gym-search-code.ts). With neither, the account belongs to S&C.
import { findGymById, findGyms, findInviteByToken } from "./db";
import { findGymBySearchCode, gymSearchCode, readSearchCode } from "./gym-search-code";
import { resolveInviteGymId } from "./invites";
import { PRIMARY_GYM_FALLBACK, PRIMARY_GYM_SLUG, withPrimaryGym } from "./primary-gym";

export interface SignupGym {
  /** Null is S&C itself (the existing "no gym id means the primary gym" rule). */
  gymId: string | null;
  name: string;
}

export const GYM_SEARCH_MIN = 2;
const GYM_SEARCH_MAX_RESULTS = 8;

/** One gym someone can pick at sign-up. Only what is needed to recognise and join it: no contact details. */
export interface SignupGymChoice {
  code: string;
  name: string;
  area: string;
}

// Only a gym that is live and taking new members, the same rule the app's gym search uses.
const openGyms = () => withPrimaryGym(findGyms()).filter((g) => g.status === "active" && g.acceptingNewEnquiries !== false);
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const choice = (g: { id: string; name: string; addressLine: string }): SignupGymChoice => ({ code: gymSearchCode(g), name: g.name, area: g.addressLine });

/** Gyms other than S&C (which the form offers on its own) matching a gym code, or every word typed against the name, address and Eircode. Names that start with the text come first. */
export function searchSignupGyms(query: unknown): SignupGymChoice[] {
  if (typeof query !== "string") return [];
  const typed = plain(query).trim();
  if (typed.length < GYM_SEARCH_MIN || typed.length > 80) return [];
  const gyms = openGyms().filter((g) => g.slug !== PRIMARY_GYM_SLUG);
  const byCode = findGymBySearchCode(gyms, query);
  if (byCode) return [choice(byCode)];
  const words = typed.split(/\s+/);
  return gyms
    .filter((g) => {
      const haystack = plain(`${g.name} ${g.addressLine} ${g.eircode ?? ""} ${(g.eircode ?? "").replace(/\s+/g, "")}`);
      return words.every((w) => haystack.includes(w));
    })
    .sort((a, b) => Number(plain(b.name).startsWith(typed)) - Number(plain(a.name).startsWith(typed)) || a.name.localeCompare(b.name))
    .slice(0, GYM_SEARCH_MAX_RESULTS)
    .map(choice);
}

/** The gym a typed or linked code belongs to, or null. */
export function gymForSignupCode(code: unknown): SignupGym | null {
  if (!readSearchCode(code)) return null;
  const gym = findGymBySearchCode(openGyms(), code);
  if (!gym) return null;
  return { gymId: gym.slug === PRIMARY_GYM_SLUG ? null : gym.id, name: gym.name };
}

/** What to show someone who opened an invite link: the inviting gym and the invited address. Null when the invite can no longer be used. */
export function signupInviteDetails(token: string): (SignupGym & { email: string }) | null {
  const invite = findInviteByToken(token);
  if (!invite) return null;
  const resolved = resolveInviteGymId(token, invite.email);
  if (resolved.kind !== "valid") return null;
  const gym = resolved.gymId ? findGymById(resolved.gymId) : undefined;
  return { gymId: resolved.gymId, name: gym?.name ?? PRIMARY_GYM_FALLBACK.name, email: invite.email };
}
