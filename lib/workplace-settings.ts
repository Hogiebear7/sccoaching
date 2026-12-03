// Saving a gym's workplace sign-up settings, and the checks a price's "who is it for" must pass. SERVER-ONLY.
import { randomUUID } from "crypto";

import { findClassCategories, findGymById, findMembershipBillingOptions, findMembershipCategories, findMembershipPackages, findTreatmentsByGym, findWorkplaceMembersByGym, saveGym } from "./db";
import { isPlatformGym } from "./gym-payments";
import { sameGym } from "./gym-scope";
import { gymCheckoutAccount, stripeConnectEnabled } from "./gym-stripe";
import { dueReportSlot } from "./workplace-report";
import { checkWorkplaceSettings, priceQuestion, type WorkplaceSettings } from "./workplace-shared";

/** The prices of this gym's own packages that are limited to one answer. */
function limitedPrices(gymId: string) {
  const categoryIds = new Set(findMembershipCategories().filter((c) => c.gymId === gymId).map((c) => c.id));
  const packageIds = new Set(findMembershipPackages().filter((p) => categoryIds.has(p.categoryId)).map((p) => p.id));
  return findMembershipBillingOptions().filter((o) => packageIds.has(o.packageId) && !!o.audience);
}

/** The class types a gym can pick its induction from. */
export function gymClassTypes(gymId: string): { slug: string; name: string }[] {
  return findClassCategories()
    .filter((c) => sameGym({ gymId }, c))
    .map((c) => ({ slug: c.slug, name: c.name }));
}

/** Why automatic payments aren't ready for this gym, or null when they are. */
export function paymentsNotReady(gymId: string): string | null {
  if (stripeConnectEnabled() && gymCheckoutAccount(gymId)) return null;
  return "Connect Stripe on Memberships & Pricing first, so card payments are taken automatically.";
}

export function saveWorkplaceSettings(gymId: string | null, input: unknown, now = new Date()): { ok: true; message: string } | { ok: false; status: number; message: string } {
  const gym = gymId && !isPlatformGym(gymId) ? findGymById(gymId) : undefined;
  if (!gym?.workplaceAllowed) return { ok: false, status: 404, message: "Workplace sign-ups aren't available for this gym." };
  const checked = checkWorkplaceSettings(input, () => randomUUID());
  if (!checked.ok) return { ok: false, status: 400, message: checked.message };
  const next = checked.value;

  if (next.inductionClassType && !gymClassTypes(gym.id).some((c) => c.slug === next.inductionClassType)) {
    return { ok: false, status: 400, message: "Choose one of your own class types for the induction." };
  }
  if (next.enabled && !gym.workplace?.enabled) {
    const notReady = paymentsNotReady(gym.id);
    if (notReady) return { ok: false, status: 409, message: notReady };
  }

  // An answer that prices or members rely on can't be taken away underneath them.
  const question = priceQuestion(next);
  const offered = new Set(question?.options ?? []);
  const lostPrice = limitedPrices(gym.id).find((o) => !offered.has(o.audience!));
  if (lostPrice) return { ok: false, status: 409, message: `A price is limited to "${lostPrice.audience}". Change that price on Memberships & Pricing before removing the answer.` };
  const treatment = findTreatmentsByGym(gym.id).find((t) => t.prices.some((p) => p.audience !== null && !offered.has(p.audience)));
  if (treatment) return { ok: false, status: 409, message: `The treatment "${treatment.name}" has a price for an answer you are removing. Change it under Treatments first.` };
  const before = gym.workplace ? priceQuestion(gym.workplace) : null;
  if (before) {
    const lost = findWorkplaceMembersByGym(gym.id).map((r) => (r.removedName ? "" : r.answers[before.id])).find((a) => a && !offered.has(a));
    if (lost) return { ok: false, status: 409, message: `Members have answered "${lost}". Change their details before removing that answer.` };
  }

  const settings: WorkplaceSettings = { ...next, enabledAt: gym.workplace?.enabledAt ?? (next.enabled ? now.toISOString() : null), lastReportSlot: gym.workplace?.lastReportSlot ?? null };
  // A new or changed email timetable starts from its next time, not from one that has already passed today.
  if (JSON.stringify(gym.workplace?.report) !== JSON.stringify(settings.report)) settings.lastReportSlot = dueReportSlot(settings, now) ?? settings.lastReportSlot;
  saveGym({ ...gym, workplace: settings, updatedAt: now.toISOString() });
  return { ok: true, message: settings.enabled ? "Saved. Workplace sign-ups are on." : "Saved. Workplace sign-ups are off." };
}

/** Checks the "who is this price for" choice on a price. */
export function checkPriceAudience(gymId: string | null, audience: unknown): { ok: true; value: string | null } | { ok: false; message: string } {
  if (audience === null || audience === "") return { ok: true, value: null };
  const gym = gymId && !isPlatformGym(gymId) ? findGymById(gymId) : undefined;
  const question = gym?.workplaceAllowed && gym.workplace ? priceQuestion(gym.workplace) : null;
  if (typeof audience !== "string" || !question?.options.includes(audience)) return { ok: false, message: "Choose who this price is for from the list." };
  return { ok: true, value: audience };
}
