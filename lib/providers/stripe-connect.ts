// Stripe Connect (Accounts v2): a gym's OWN Stripe account, set up from this site. Raw fetch, no SDK, like lib/providers/stripe.ts.
//
// The account is configured so that:
//  - the gym has the full Stripe Dashboard and runs its own money;
//  - Stripe takes its fees straight from the gym ("fees_collector": "stripe");
//  - Stripe, not this platform, answers for the gym's losses ("losses_collector": "stripe").
// Payments are then made ON the gym's account (the Stripe-Account header in lib/providers/stripe.ts) with no application fee, so no money
// from a gym's member ever reaches the platform's balance. These two responsibilities are fixed by Stripe at creation.
//
// Only lib/gym-stripe.ts may import from here.
import { getConfiguredStripeSecretKey } from "@/lib/app-config";

const STRIPE_V2 = "https://api.stripe.com/v2/core";
const STRIPE_V2_VERSION = "2026-11-18.endive";

type Json = Record<string, unknown>;

async function call(method: "GET" | "POST", path: string, body?: Json, idempotencyKey?: string): Promise<Json | null> {
  const key = getConfiguredStripeSecretKey();
  if (!key) return null;
  try {
    const res = await fetch(`${STRIPE_V2}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        "Stripe-Version": STRIPE_V2_VERSION,
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.warn(`[stripe connect] ${method} ${path.split("?")[0]} failed (${res.status}): ${detail.slice(0, 300)}`);
      return null;
    }
    return (await res.json()) as Json;
  } catch {
    return null;
  }
}

export async function createConnectedAccount(input: { gymId: string; gymName: string; contactEmail: string }): Promise<string | null> {
  const account = await call(
    "POST",
    "/accounts",
    {
      contact_email: input.contactEmail,
      display_name: input.gymName,
      dashboard: "full",
      identity: { country: "ie" },
      configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
      defaults: { currency: "eur", responsibilities: { fees_collector: "stripe", losses_collector: "stripe" } },
    },
    `connect-account:${input.gymId}`
  );
  const id = account?.id;
  return typeof id === "string" && id.startsWith("acct_") ? id : null;
}

/** Stripe's own sign-up pages for that account. The address works once and for a few minutes. */
export async function createOnboardingLink(input: { accountId: string; returnUrl: string; refreshUrl: string }): Promise<string | null> {
  const link = await call("POST", "/account_links", {
    account: input.accountId,
    use_case: {
      type: "account_onboarding",
      account_onboarding: { return_url: input.returnUrl, refresh_url: input.refreshUrl, collection_options: { fields: "eventually_due" } },
    },
  });
  const url = link?.url;
  return typeof url === "string" && url.startsWith("https://") ? url : null;
}

/** Whether the account can take card payments yet. null = Stripe could not be asked. */
export async function readCardPaymentsActive(accountId: string): Promise<boolean | null> {
  const account = await call("GET", `/accounts/${encodeURIComponent(accountId)}?include[0]=configuration.merchant&include[1]=requirements`);
  if (!account) return null;
  const configuration = account.configuration as { merchant?: { capabilities?: { card_payments?: { status?: unknown } } } } | undefined;
  return configuration?.merchant?.capabilities?.card_payments?.status === "active";
}
