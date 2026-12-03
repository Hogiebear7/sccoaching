// Provider-neutral billing surface. App code (API routes, UI) should only
// import from this file, never from lib/providers/* directly — that keeps
// provider-specific payload shapes contained to one place.
//
// Every call says whose Stripe account it is made on (stripeAccount): null is S&C's OWN account, for S&C's own members only; anything else
// is a gym's own account (lib/gym-stripe.ts). createCatalogCheckout has exactly one caller (app/api/membership/checkout), which decides this
// from the signed-in member: see lib/gym-payments.ts.

import type {
  BillingProvider,
  MembershipBillingOptionRecord,
} from "./db";
import {
  isRevolutConfigured,
} from "./providers/revolut";
import { isRevolutWebhookConfigured } from "./providers/revolut-webhook";
import {
  cancelStripeSubscription,
  createStripeCatalogCheckout,
  createStripeMemberPortal,
  isStripeConfigured,
  pauseStripeSubscription,
  resumeStripeSubscription,
} from "./providers/stripe";
import { isStripeWebhookConfigured } from "./providers/stripe-webhook";

// Stripe is the primary provider; Revolut remains as a configured fallback
// so existing sandbox setups keep working. Selection is by configuration:
// whichever provider has its secret key set wins, Stripe first.
export function activeBillingProvider(): BillingProvider {
  if (isStripeConfigured()) return "stripe";
  if (isRevolutConfigured()) return "revolut";
  return "none";
}

export function isBillingProviderConfigured(): boolean {
  return activeBillingProvider() !== "none";
}

// A provider can be "half-configured" — checkout works (secret key set) but
// the webhook can't be verified (signing secret missing), so subscriptions
// would get stuck "pending" forever with no visible cause. Surfaced to
// staff on the Plans page so this doesn't fail silently in a live setup.
export function getBillingConfigurationStatus(): {
  checkoutConfigured: boolean;
  webhookConfigured: boolean;
} {
  const provider = activeBillingProvider();
  return {
    checkoutConfigured: provider !== "none",
    webhookConfigured:
      provider === "stripe"
        ? isStripeWebhookConfigured()
        : provider === "revolut"
          ? isRevolutWebhookConfigured()
          : false,
  };
}

// Plan pricing is denominated in EUR throughout the app.
export function formatPriceCents(priceCents: number): string {
  return `€${(priceCents / 100).toFixed(2)}`;
}

// How long a "pending" checkout (created but never paid) is treated as
// still in progress before a member is allowed to retry. Without this, an
// abandoned checkout would lock a member out of that plan forever, since
// only a webhook event can otherwise move status off "pending".
export const PENDING_CHECKOUT_STALE_AFTER_MS = 30 * 60 * 1000;

export function isPendingCheckoutStale(updatedAt: string): boolean {
  return Date.now() - new Date(updatedAt).getTime() > PENDING_CHECKOUT_STALE_AFTER_MS;
}

// ── Catalog checkout: the ONE place the price-vs-inline decision lives ──
//
// A billing option is turned into Stripe line-item params here so no route
// duplicates this logic. Stored stripePriceId wins (the Product+Price model
// we want in production); otherwise we build inline price_data straight from
// the option record so local/sandbox works with zero Stripe dashboard setup.
// To later REQUIRE price ids everywhere, delete the inline branch and reject
// options without an id — callers don't change.
function getCurrencyFor(option: MembershipBillingOptionRecord): string {
  return (option.currency || process.env.STRIPE_CURRENCY || "eur").trim().toLowerCase();
}

export function resolveCheckoutLineItem(input: {
  option: MembershipBillingOptionRecord;
  productName: string;
}): { mode: "subscription" | "payment"; lineItemParams: Record<string, string>; usedPriceId: boolean } {
  const { option } = input;
  const mode = option.billingType === "recurring" ? "subscription" : "payment";

  // Preferred path: a real Stripe Price id.
  if (option.stripePriceId && option.stripePriceId.trim()) {
    return {
      mode,
      usedPriceId: true,
      lineItemParams: {
        "line_items[0][price]": option.stripePriceId.trim(),
        "line_items[0][quantity]": "1",
      },
    };
  }

  // Fallback path: inline price_data derived from the option record.
  const params: Record<string, string> = {
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": getCurrencyFor(option),
    "line_items[0][price_data][unit_amount]": String(option.amountCents),
    "line_items[0][price_data][product_data][name]": input.productName,
  };
  if (option.billingType === "recurring") {
    params["line_items[0][price_data][recurring][interval]"] =
      option.intervalUnit === "year" ? "year" : "month";
    params["line_items[0][price_data][recurring][interval_count]"] = String(
      option.intervalCount ?? 1
    );
  }
  return { mode, usedPriceId: false, lineItemParams: params };
}

// Cancels a member's previous provider subscription after a switch confirms.
// Provider-neutral surface; only Stripe is implemented (the only provider with
// live recurring subscriptions here). Manual ("none") subs have no external
// subscription to cancel — the app record is simply replaced. Best-effort;
// returns the error for logging without throwing.
export async function cancelProviderSubscription(input: {
  provider: BillingProvider;
  providerSubscriptionId: string;
  stripeAccount: string | null;
}): Promise<{ ok: boolean; message: string | null }> {
  if (input.provider !== "stripe") return { ok: true, message: null };
  const result = await cancelStripeSubscription(input.providerSubscriptionId, input.stripeAccount);
  return result.ok ? { ok: true, message: null } : { ok: false, message: result.message };
}

// Pause/resume are Stripe-only at the provider level — other providers (or
// manual/no provider) have no live billing to touch, so they no-op success.
// Access is still blocked locally either way: it's driven by subscription
// status, not by whether a provider call happened.
export async function pauseProviderSubscription(input: {
  provider: BillingProvider;
  providerSubscriptionId: string;
  resumesAtUnixSeconds: number;
  stripeAccount: string | null;
}): Promise<{ ok: boolean; message: string | null }> {
  if (input.provider !== "stripe") return { ok: true, message: null };
  const result = await pauseStripeSubscription(input.providerSubscriptionId, input.resumesAtUnixSeconds, input.stripeAccount);
  return result.ok ? { ok: true, message: null } : { ok: false, message: result.message };
}

export async function resumeProviderSubscription(input: {
  provider: BillingProvider;
  providerSubscriptionId: string;
  stripeAccount: string | null;
}): Promise<{ ok: boolean; message: string | null }> {
  if (input.provider !== "stripe") return { ok: true, message: null };
  const result = await resumeStripeSubscription(input.providerSubscriptionId, input.stripeAccount);
  return result.ok ? { ok: true, message: null } : { ok: false, message: result.message };
}

export interface CatalogCheckoutResult {
  provider: BillingProvider;
  mode: "subscription" | "payment";
  /** Stripe checkout session id (stored as setup-order id / provider order id). */
  sessionId: string | null;
  checkoutUrl: string | null;
  error: string | null;
}

// Creates the hosted checkout for a catalog billing option. Recurring →
// subscription mode; one-time → payment mode. Stripe only (the catalog is a
// Stripe-first surface); returns a "not configured" error otherwise.
export async function createCatalogCheckout(input: {
  member: { id: string; email: string };
  option: MembershipBillingOptionRecord;
  productName: string;
  /** Pending subscription setup-order id (recurring) or purchase id (one-time). */
  reference: string;
  stripeAccount: string | null;
  /** Subscriptions only: take the first payment then instead of now (epoch seconds). */
  trialEnd?: number | null;
}): Promise<CatalogCheckoutResult> {
  const provider = activeBillingProvider();

  if (provider !== "stripe") {
    return {
      provider,
      mode: input.option.billingType === "recurring" ? "subscription" : "payment",
      sessionId: null,
      checkoutUrl: null,
      error: "Online checkout isn't configured.",
    };
  }

  const { mode, lineItemParams, usedPriceId } = resolveCheckoutLineItem({
    // A stored Stripe price id belongs to S&C's account; it means nothing, and is never sent, on a gym's.
    option: input.stripeAccount ? { ...input.option, stripePriceId: null } : input.option,
    productName: input.productName,
  });

  if (!usedPriceId) {
    console.info("[catalog checkout] no stripePriceId on option, using inline price_data", {
      optionId: input.option.id,
    });
  }

  const result = await createStripeCatalogCheckout({
    mode,
    lineItemParams,
    reference: input.reference,
    customerEmail: input.member.email,
    account: input.stripeAccount,
    trialEnd: input.trialEnd ?? null,
  });

  if (!result.ok) {
    return { provider: "stripe", mode, sessionId: null, checkoutUrl: null, error: result.message };
  }
  return { provider: "stripe", mode, sessionId: result.sessionId, checkoutUrl: result.checkoutUrl, error: null };
}

/** Stripe's own page where a member changes their card or cancels. The caller has already checked whose subscription it is. */
export async function createMemberBillingPortal(input: { customerId: string | null; subscriptionId: string | null; returnPath: string; stripeAccount: string | null; gymName: string }): Promise<{ ok: true; url: string } | { ok: false }> {
  if (activeBillingProvider() !== "stripe") return { ok: false };
  const { stripeAccount, ...rest } = input;
  return createStripeMemberPortal({ ...rest, account: stripeAccount });
}
