// Removing a gym completely, for the platform operator (owner decision 2026-12-01, plan: remove-test-gym-plan-2026-12-01.md). Meant for TEST gyms: it refuses S&C's own gym, the operator's own
// gym, any gym with more than MAX_MEMBERS_FOR_REMOVAL member accounts or with a member who has paid for anything, and a gym with a platform operator account. It never touches Stripe (the operator
// cancels the subscription and releases or refunds payments there), and never touches another gym. Server-only.
import { createNotification, deleteUserAndOwnedRecords, findGymById, findPurchasesByUserId, findAllUserIdsOfGym, findUserById, removeGymSetup } from "@/lib/db";
import { removeGymEmailDomain } from "@/lib/gym-email-domain-sync";
import { removeGymLogo } from "@/lib/gym-logo-store";
import { PRIMARY_GYM_SLUG } from "@/lib/primary-gym";
import { randomUUID } from "crypto";

export const MAX_MEMBERS_FOR_REMOVAL = 10;

export type GymRemovalCheck =
  | { ok: true; gym: { id: string; name: string; slug: string; stripeCustomerId: string | null }; summary: Record<string, number> }
  | { ok: false; status: number; message: string };

/** What removing this gym would delete, or why it is refused. Changes nothing. */
export function checkGymRemoval(gymId: string, actor: { gymId?: string | null }): GymRemovalCheck {
  const gym = findGymById(gymId);
  if (!gym) return { ok: false, status: 404, message: "Gym not found." };
  const isOwnGym = actor.gymId ? gym.id === actor.gymId : gym.slug === PRIMARY_GYM_SLUG;
  if (gym.slug === PRIMARY_GYM_SLUG || isOwnGym) return { ok: false, status: 403, message: "S&C's own gym, and your own gym, can never be removed." };

  const userIds = findAllUserIdsOfGym(gym.id);
  const users = userIds.map((id) => findUserById(id)).filter((u): u is NonNullable<typeof u> => !!u);
  if (users.some((u) => u.role === "platform_operator")) return { ok: false, status: 403, message: "This gym has a platform operator account, so it cannot be removed." };
  const members = users.filter((u) => u.role === "member");
  if (members.length > MAX_MEMBERS_FOR_REMOVAL) {
    return { ok: false, status: 403, message: `This gym has ${members.length} members. Only a test gym with ${MAX_MEMBERS_FOR_REMOVAL} or fewer can be removed here.` };
  }
  if (members.some((m) => findPurchasesByUserId(m.id).some((p) => p.status === "paid"))) {
    return { ok: false, status: 403, message: "A member of this gym has paid for something, so it looks like a real gym. It cannot be removed here." };
  }

  const summary = removeGymSetup(gym.id, { dryRun: true });
  if (!summary) return { ok: false, status: 404, message: "Gym not found." };
  return { ok: true, gym: { id: gym.id, name: gym.name, slug: gym.slug, stripeCustomerId: gym.platformBilling?.stripeCustomerId ?? gym.pendingStripeCustomerId ?? null }, summary };
}

/** Removes the gym: its email domain registration (best effort), its setup in one write, then each of its accounts, then its logo. Everything is re-checked here, on the gym as it is now. */
export async function removeGymCompletely(gymId: string, actor: { id: string; gymId?: string | null }): Promise<{ ok: true; summary: Record<string, number>; stripeCustomerId: string | null; failedAccounts: number } | { ok: false; status: number; message: string }> {
  const check = checkGymRemoval(gymId, actor);
  if (!check.ok) return check;
  const gym = findGymById(gymId)!;
  const userIds = findAllUserIdsOfGym(gym.id);

  if (gym.emailDomain) await removeGymEmailDomain(gym).catch(() => undefined);
  const summary = removeGymSetup(gym.id);
  if (!summary) return { ok: false, status: 404, message: "Gym not found." };

  let failedAccounts = 0;
  for (const id of userIds) {
    try {
      deleteUserAndOwnedRecords(id);
    } catch (e) {
      failedAccounts += 1;
      console.error("[gym removal] could not delete an account of the removed gym:", e instanceof Error ? e.message : e);
    }
  }
  removeGymLogo(gym.id);

  // The record of who removed what and when: a notification to the operator, and a line in the server log.
  const text = `Removed gym "${gym.name}" (${gym.slug}). ${Object.entries(summary).map(([k, v]) => `${v} ${k}`).join(", ")}.${failedAccounts ? ` ${failedAccounts} account(s) could not be deleted.` : ""}`;
  console.warn("[gym removal]", actor.id, text);
  createNotification({ id: randomUUID(), userId: actor.id, type: "tenant_go_live", title: "A gym was removed", body: text, readAt: null, linkHref: "/staff/tenants", dedupeKey: `gym-removed:${gym.id}`, createdAt: new Date().toISOString() });
  return { ok: true, summary, stripeCustomerId: check.gym.stripeCustomerId, failedAccounts };
}
