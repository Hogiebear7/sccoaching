// A gym taking card payments automatically on its OWN Stripe account (Stripe Connect). SERVER-ONLY.
//
// Off unless STRIPE_CONNECT_ENABLED is exactly "true" AND both the Stripe key and the connected-accounts webhook secret are set: without
// the webhook a member could pay and get nothing, so it counts as part of the switch. While off, gyms use payment links (lib/payment-link.ts).
import { getConfiguredAppUrl, getConfiguredStripeSecretKey } from "./app-config";
import { findGymById, findGyms, saveGym } from "./db";
import { isPlatformGym } from "./gym-payments";
import type { GymRecord } from "./gyms-schema";
import { createConnectedAccount, createOnboardingLink, readCardPaymentsActive } from "./providers/stripe-connect";

export function connectWebhookSecret(): string | null {
  return process.env.STRIPE_CONNECT_WEBHOOK_SECRET?.trim() || null;
}

export function stripeConnectEnabled(): boolean {
  return process.env.STRIPE_CONNECT_ENABLED?.trim() === "true" && !!getConfiguredStripeSecretKey() && !!connectWebhookSecret();
}

export type GymStripeStatus = "none" | "unfinished" | "ready";

export function gymStripeStatus(gym: Pick<GymRecord, "stripeConnect"> | undefined): GymStripeStatus {
  if (!gym?.stripeConnect) return "none";
  return gym.stripeConnect.cardPaymentsActive ? "ready" : "unfinished";
}

/** How a member of this gym is shown the way to pay. S&C: its own checkout (both names null). */
export function memberPaymentView<T extends { paymentLinkUrl?: string | null }>(gymId: string | null | undefined, options: T[]): { payDirectTo: string | null; paidTo: string | null; billingOptions: T[] } {
  if (!gymId || isPlatformGym(gymId)) return { payDirectTo: null, paidTo: null, billingOptions: options };
  const name = findGymById(gymId)?.name ?? "your gym";
  if (!stripeConnectEnabled()) return { payDirectTo: name, paidTo: null, billingOptions: options };
  if (gymCheckoutAccount(gymId)) return { payDirectTo: null, paidTo: name, billingOptions: options };
  // Automatic payments are on and this gym hasn't finished connecting: paid at the gym, old links not offered (as checkout enforces).
  return { payDirectTo: name, paidTo: null, billingOptions: options.map((o) => ({ ...o, paymentLinkUrl: null })) };
}

/** The account a gym's member pays on, or null when this gym can't take card payments automatically. Never S&C's own gym. */
export function gymCheckoutAccount(gymId: string | null | undefined): string | null {
  if (!gymId || isPlatformGym(gymId)) return null;
  const gym = findGymById(gymId);
  return gym && gymStripeStatus(gym) === "ready" ? gym.stripeConnect!.accountId : null;
}

export function findGymByStripeAccount(accountId: string): GymRecord | undefined {
  return findGyms().find((g) => g.stripeConnect?.accountId === accountId && !isPlatformGym(g.id));
}

/** Asks Stripe whether the account can take payments yet, and remembers the answer. */
export async function refreshGymStripe(gymId: string): Promise<GymStripeStatus> {
  const gym = findGymById(gymId);
  if (!gym?.stripeConnect) return "none";
  const active = await readCardPaymentsActive(gym.stripeConnect.accountId);
  if (active === null) return gymStripeStatus(gym);
  // Stripe was awaited: write onto the gym as it is NOW.
  const fresh = findGymById(gymId);
  if (!fresh?.stripeConnect) return "none";
  const now = new Date().toISOString();
  saveGym({ ...fresh, stripeConnect: { ...fresh.stripeConnect, cardPaymentsActive: active, checkedAt: now }, updatedAt: now });
  return active ? "ready" : "unfinished";
}

/** The gym's status for its own pages: Stripe is asked again while it isn't ready, on the way back from Stripe, and once a day after that. */
export async function currentGymStripeStatus(gymId: string, returning: boolean): Promise<GymStripeStatus> {
  const gym = findGymById(gymId);
  const status = gymStripeStatus(gym);
  if (status === "none") return status;
  const checkedAt = gym!.stripeConnect!.checkedAt;
  const stale = !checkedAt || Date.now() - Date.parse(checkedAt) > 86_400_000;
  return status === "unfinished" || returning || stale ? refreshGymStripe(gymId) : status;
}

/** Makes the gym's Stripe account (once) and returns the address of Stripe's sign-up pages for it. */
export async function startGymStripeSetup(gymId: string, fallbackEmail: string): Promise<{ ok: true; url: string } | { ok: false }> {
  const gym = findGymById(gymId);
  if (!gym || isPlatformGym(gymId)) return { ok: false };
  let accountId = gym.stripeConnect?.accountId ?? null;
  if (!accountId) {
    accountId = await createConnectedAccount({ gymId, gymName: gym.name, contactEmail: gym.contactEmail || fallbackEmail });
    if (!accountId) return { ok: false };
    const fresh = findGymById(gymId);
    if (!fresh) return { ok: false };
    // Another press may have saved one while Stripe was answering: the first saved account stays.
    if (fresh.stripeConnect) accountId = fresh.stripeConnect.accountId;
    else {
      const now = new Date().toISOString();
      saveGym({ ...fresh, stripeConnect: { accountId, cardPaymentsActive: false, startedAt: now, checkedAt: null }, updatedAt: now });
    }
  }
  const base = (getConfiguredAppUrl() ?? "http://localhost:3000").replace(/\/$/, "");
  const url = await createOnboardingLink({ accountId, returnUrl: `${base}/staff/catalog?stripe=return`, refreshUrl: `${base}/staff/catalog?stripe=again` });
  return url ? { ok: true, url } : { ok: false };
}
