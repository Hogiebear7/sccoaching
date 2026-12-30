// Which gym a person is joining when they create an account on the website. The gym is set once, when the account is made, and never moved afterwards, so it has to be
// right at sign-up. The website offers no choice of gym: another gym is joined only through that gym's own emailed invite (lib/invites.ts) or its sign-up link, which carries
// its 8-character code (lib/gym-search-code.ts). With neither, the account belongs to S&C.
import { gymNotLive } from "./tenant-live";
import { findGymById, findGyms, findInviteByToken } from "./db";
import { findGymBySearchCode, readSearchCode } from "./gym-search-code";
import { resolveInviteGymId } from "./invites";
import { PRIMARY_GYM_FALLBACK, PRIMARY_GYM_SLUG, withPrimaryGym } from "./primary-gym";

export interface SignupGym {
  /** Null is S&C itself (the existing "no gym id means the primary gym" rule). */
  gymId: string | null;
  name: string;
}

/** The gym a linked code belongs to, or null. Only a gym that is live and taking new members, the same rule the app's gym search uses. S&C itself is never held back by the new-gym payment gate (it has no payment record to show). */
export function gymForSignupCode(code: unknown): SignupGym | null {
  if (!readSearchCode(code)) return null;
  const open = withPrimaryGym(findGyms()).filter((g) => g.status === "active" && g.acceptingNewEnquiries !== false && (g.slug === PRIMARY_GYM_SLUG || !gymNotLive(g)));
  const gym = findGymBySearchCode(open, code);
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
