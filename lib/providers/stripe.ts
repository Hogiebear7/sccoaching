// Stripe Merchant integration — REST via fetch, no SDK dependency (same
// zero-dep pattern as lib/providers/revolut.ts). Only lib/billing.ts may
// import from here. Secrets are read from env at call time and never leave
// the server.
//
// Correct-usage notes:
//  - One-off pass packs use Checkout Sessions in `payment` mode.
//  - Recurring memberships use Checkout Sessions in `subscription` mode
//    with inline recurring price_data.
//  - Every create call sends an Idempotency-Key derived from OUR internal
//    id, so a double submit that slips past the app's own duplicate guard
//    still cannot create two Stripe objects.
//  - metadata carries the internal purchase id on both the session and the
//    PaymentIntent, which is how refunds are correlated back.

import { getConfiguredAppUrl, getConfiguredStripeSecretKey } from "@/lib/app-config";

const STRIPE_API_BASE = "https://api.stripe.com/v1";

function getSecretKey(): string | null {
  const key = getConfiguredStripeSecretKey();
  return key ? key : null;
}

export function isStripeConfigured(): boolean {
  return getSecretKey() !== null;
}

function getCurrency(): string {
  return (process.env.STRIPE_CURRENCY ?? "eur").trim().toLowerCase();
}

function getAppBaseUrl(): string {
  return (getConfiguredAppUrl() ?? "http://localhost:3000").replace(/\/$/, "");
}

type StripeOk = { ok: true; sessionId: string; checkoutUrl: string };
type StripeErr = { ok: false; message: string };

/** The header that makes a call ON a gym's own Stripe account (lib/gym-stripe.ts). null = this platform's account. */
function onAccount(account: string | null | undefined): Record<string, string> {
  return account ? { "Stripe-Account": account } : {};
}

async function createCheckoutSession(
  params: Record<string, string>,
  idempotencyKey: string,
  account: string | null = null
): Promise<StripeOk | StripeErr> {
  const secretKey = getSecretKey();
  if (!secretKey) return { ok: false, message: "Stripe is not configured." };

  try {
    const res = await fetch(`${STRIPE_API_BASE}/checkout/sessions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Idempotency-Key": idempotencyKey,
        ...onAccount(account),
      },
      body: new URLSearchParams(params).toString(),
    });

    if (!res.ok) {
      const errorBody = await res.text().catch(() => "");
      return {
        ok: false,
        message: `Stripe session creation failed (${res.status}): ${errorBody.slice(0, 200)}`,
      };
    }

    const data = (await res.json()) as { id?: string; url?: string };
    if (!data.id || !data.url) {
      return { ok: false, message: "Stripe response was missing a session id or URL." };
    }
    return { ok: true, sessionId: data.id, checkoutUrl: data.url };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Stripe request failed.",
    };
  }
}

// One-off class pass pack: Checkout Session in `payment` mode. The purchase
// id rides on the session, its metadata, and the PaymentIntent metadata.
export async function createStripePassCheckout(input: {
  amountCents: number;
  productName: string;
  purchaseId: string;
  customerEmail: string;
}): Promise<StripeOk | StripeErr> {
  const base = getAppBaseUrl();
  return createCheckoutSession(
    {
      mode: "payment",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": getCurrency(),
      "line_items[0][price_data][unit_amount]": String(input.amountCents),
      "line_items[0][price_data][product_data][name]": input.productName,
      client_reference_id: input.purchaseId,
      "metadata[purchase_id]": input.purchaseId,
      "payment_intent_data[metadata][purchase_id]": input.purchaseId,
      customer_email: input.customerEmail,
      success_url: `${base}/dashboard/membership?passes=pending`,
      cancel_url: `${base}/dashboard/membership?passes=cancelled`,
    },
    `pass:${input.purchaseId}`
  );
}

// Recurring membership: Checkout Session in `subscription` mode. The
// subscription id itself only exists after payment and arrives via the
// checkout.session.completed webhook.
export async function createStripeSubscriptionCheckout(input: {
  amountCents: number;
  planName: string;
  interval: "month" | "year";
  /** Stripe recurring interval_count — 3 with interval "month" = quarterly. */
  intervalCount?: number;
  internalReference: string;
  customerEmail: string;
}): Promise<StripeOk | StripeErr> {
  const base = getAppBaseUrl();
  return createCheckoutSession(
    {
      mode: "subscription",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": getCurrency(),
      "line_items[0][price_data][unit_amount]": String(input.amountCents),
      "line_items[0][price_data][recurring][interval]": input.interval,
      "line_items[0][price_data][recurring][interval_count]": String(input.intervalCount ?? 1),
      "line_items[0][price_data][product_data][name]": input.planName,
      client_reference_id: input.internalReference,
      "metadata[internal_ref]": input.internalReference,
      "subscription_data[metadata][internal_ref]": input.internalReference,
      customer_email: input.customerEmail,
      success_url: `${base}/dashboard/membership?membership=pending`,
      cancel_url: `${base}/dashboard/membership?membership=cancelled`,
    },
    `sub:${input.internalReference}`
  );
}

// Catalog checkout (Category → Package → Billing Option). The line-item is
// resolved upstream by lib/billing.ts `resolveCheckoutLineItem` — either a
// stored Stripe price id or inline price_data — so this function stays a thin
// mode/metadata shell and the price-vs-inline decision lives in ONE place.
export async function createStripeCatalogCheckout(input: {
  mode: "subscription" | "payment";
  /** Pre-resolved `line_items[0][...]` params (price id OR price_data). */
  lineItemParams: Record<string, string>;
  /** Our internal id — pending subscription setup-order id, or purchase id. */
  reference: string;
  customerEmail: string;
  /** The gym's own account the payment is made on, or null for this platform's account. No application fee is ever added. */
  account: string | null;
  /** Subscriptions only: save the card now and take the first payment at this time (epoch seconds, at least 48 hours ahead). */
  trialEnd?: number | null;
}): Promise<StripeOk | StripeErr> {
  const base = getAppBaseUrl();
  const isSubscription = input.mode === "subscription";

  const metadata: Record<string, string> = isSubscription
    ? {
        "metadata[internal_ref]": input.reference,
        "subscription_data[metadata][internal_ref]": input.reference,
      }
    : {
        "metadata[purchase_id]": input.reference,
        "payment_intent_data[metadata][purchase_id]": input.reference,
      };

  return createCheckoutSession(
    {
      mode: input.mode,
      ...input.lineItemParams,
      client_reference_id: input.reference,
      ...metadata,
      ...(isSubscription && input.trialEnd
        ? {
            "subscription_data[trial_end]": String(input.trialEnd),
            // Stripe words a delayed first payment as a free trial; this says what it really is.
            "custom_text[submit][message]": `Nothing is charged today. Your first payment is taken on ${new Date(input.trialEnd * 1000).toLocaleDateString("en-IE", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Dublin" })}, and your membership starts then.`,
          }
        : {}),
      customer_email: input.customerEmail,
      success_url: `${base}/dashboard/membership?membership=pending`,
      cancel_url: `${base}/dashboard/membership?membership=cancelled`,
    },
    `${isSubscription ? "catsub" : "catbuy"}:${input.reference}`,
    input.account
  );
}

// One appointment at a gym (lib/treatments.ts): paid once, on the gym's own account only, with no application fee. The page closes itself after
// half an hour, as long as the time is held for.
export async function createStripeTreatmentCheckout(input: {
  amountCents: number;
  productName: string;
  bookingId: string;
  customerEmail: string;
  account: string;
  expiresAt: number;
  /** Booked from the phone app: the browser it pays in isn't signed in, so it comes back to a page that doesn't need to be. */
  fromApp?: boolean;
}): Promise<StripeOk | StripeErr> {
  const base = getAppBaseUrl();
  const back = `${base}${input.fromApp ? "/treatments-paid" : "/dashboard/treatments"}`;
  return createCheckoutSession(
    {
      mode: "payment",
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": getCurrency(),
      "line_items[0][price_data][unit_amount]": String(input.amountCents),
      "line_items[0][price_data][product_data][name]": input.productName,
      client_reference_id: input.bookingId,
      "metadata[treatment_booking_id]": input.bookingId,
      "payment_intent_data[metadata][treatment_booking_id]": input.bookingId,
      customer_email: input.customerEmail,
      expires_at: String(input.expiresAt),
      success_url: `${back}?paid=pending`,
      cancel_url: `${back}?paid=cancelled`,
    },
    `treatment:${input.bookingId}`,
    input.account
  );
}

/** Gives the whole of one payment back, on the account it was paid into. Already refunded counts as done. */
export async function refundStripePayment(paymentIntent: string, account: string, key: string): Promise<boolean> {
  const secretKey = getSecretKey();
  if (!secretKey) return false;
  try {
    const res = await fetch(`${STRIPE_API_BASE}/refunds`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secretKey}`, "Content-Type": "application/x-www-form-urlencoded", "Idempotency-Key": key, ...onAccount(account) },
      body: new URLSearchParams({ payment_intent: paymentIntent }).toString(),
    });
    if (res.ok) return true;
    const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
    if (body?.error?.code === "charge_already_refunded") return true;
    console.warn(`[stripe] refund failed (${res.status})`);
    return false;
  } catch {
    return false;
  }
}

// Pauses billing on a Stripe subscription (POST /v1/subscriptions/{id} with
// pause_collection). behavior "void" means Stripe generates no invoices at
// all for the paused period — nothing to reconcile when it resumes.
// resumesAt is a unix timestamp; Stripe automatically clears pause_collection
// and resumes billing at that time on its own, independent of our own
// resume-paused-memberships job (which exists to flip OUR local status back).
export async function pauseStripeSubscription(
  subscriptionId: string,
  resumesAtUnixSeconds: number,
  account: string | null = null
): Promise<{ ok: true } | { ok: false; message: string }> {
  const secretKey = getSecretKey();
  if (!secretKey) return { ok: false, message: "Stripe is not configured." };

  try {
    const res = await fetch(`${STRIPE_API_BASE}/subscriptions/${encodeURIComponent(subscriptionId)}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        ...onAccount(account),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        "pause_collection[behavior]": "void",
        "pause_collection[resumes_at]": String(resumesAtUnixSeconds),
      }).toString(),
    });
    if (res.ok) return { ok: true };
    if (res.status === 404) return { ok: true }; // nothing left to pause
    const body = await res.text().catch(() => "");
    return { ok: false, message: `Stripe pause failed (${res.status}): ${body.slice(0, 200)}` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Stripe pause request failed." };
  }
}

// Clears pause_collection so billing resumes immediately, for a staff-driven
// early resume (member's own action, or an admin ending the pause early).
export async function resumeStripeSubscription(
  subscriptionId: string,
  account: string | null = null
): Promise<{ ok: true } | { ok: false; message: string }> {
  const secretKey = getSecretKey();
  if (!secretKey) return { ok: false, message: "Stripe is not configured." };

  try {
    const res = await fetch(`${STRIPE_API_BASE}/subscriptions/${encodeURIComponent(subscriptionId)}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        ...onAccount(account),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      // An empty value for a hash-type param clears it in Stripe's API.
      body: new URLSearchParams({ "pause_collection": "" }).toString(),
    });
    if (res.ok) return { ok: true };
    if (res.status === 404) return { ok: true };
    const body = await res.text().catch(() => "");
    return { ok: false, message: `Stripe resume failed (${res.status}): ${body.slice(0, 200)}` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Stripe resume request failed." };
  }
}

// Cancels a Stripe subscription immediately (DELETE /v1/subscriptions/{id}).
// Used when a switch is confirmed, so the member's PREVIOUS subscription can't
// keep billing alongside the new one. Best-effort by design: the caller has
// already promoted the new membership, so a cancel failure must not undo that —
// it's logged for staff to reconcile. Treats "already cancelled / not found"
// as success (idempotent under webhook retries).
export async function cancelStripeSubscription(
  subscriptionId: string,
  account: string | null = null
): Promise<{ ok: true } | { ok: false; message: string }> {
  const secretKey = getSecretKey();
  if (!secretKey) return { ok: false, message: "Stripe is not configured." };

  try {
    const res = await fetch(`${STRIPE_API_BASE}/subscriptions/${encodeURIComponent(subscriptionId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${secretKey}`, ...onAccount(account) },
    });
    if (res.ok) return { ok: true };
    // Already gone (404) or already cancelled — nothing left to bill.
    if (res.status === 404) return { ok: true };
    const body = await res.text().catch(() => "");
    if (body.includes("No such subscription") || body.includes("already been canceled")) {
      return { ok: true };
    }
    return { ok: false, message: `Stripe cancel failed (${res.status}): ${body.slice(0, 200)}` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Stripe cancel request failed." };
  }
}

/** Moves the date of a subscription's first payment (a workplace induction that was moved). Epoch seconds, in the future. */
export async function updateStripeTrialEnd(subscriptionId: string, trialEndUnixSeconds: number, account: string | null): Promise<boolean> {
  const result = await stripeCall("POST", `/subscriptions/${encodeURIComponent(subscriptionId)}`, { trial_end: String(trialEndUnixSeconds), proration_behavior: "none" }, undefined, account);
  return result !== null;
}

/** Ends a delayed first payment now, so the first payment is taken straight away (a membership held until a pass ends, started early by staff). */
export async function startStripeSubscriptionNow(subscriptionId: string, account: string | null): Promise<boolean> {
  const result = await stripeCall("POST", `/subscriptions/${encodeURIComponent(subscriptionId)}`, { trial_end: "now", proration_behavior: "none" }, undefined, account);
  return result !== null;
}

// ── The member's own card and cancellation page (Stripe's Billing Portal) ─────────────────────────────
// The account's default portal page belongs to gyms paying for the platform (lib/tenant-subscription.ts), so members get their own,
// made once and found again by its metadata: change the card, see receipts, cancel at the end of the paid period. Nothing else.
const MEMBER_PORTAL_KIND = "member_membership";

type StripeJson = Record<string, unknown>;

async function stripeCall(method: "GET" | "POST", path: string, params?: Record<string, string>, idempotencyKey?: string, account: string | null = null): Promise<StripeJson | null> {
  const secretKey = getSecretKey();
  if (!secretKey) return null;
  try {
    const res = await fetch(`${STRIPE_API_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${secretKey}`,
        ...onAccount(account),
        ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        ...onAccount(account),
      },
      ...(params ? { body: new URLSearchParams(params).toString() } : {}),
    });
    if (!res.ok) {
      console.warn(`[stripe] ${method} ${path.split("?")[0]} failed (${res.status})`);
      return null;
    }
    return (await res.json()) as StripeJson;
  } catch {
    return null;
  }
}

async function memberPortalConfigurationId(account: string | null, headline: string): Promise<string | null> {
  const list = await stripeCall("GET", "/billing_portal/configurations?active=true&limit=100", undefined, undefined, account);
  if (!list) return null;
  const found = ((list.data ?? []) as Array<{ id?: string; metadata?: Record<string, string> }>).find((c) => c.metadata?.kind === MEMBER_PORTAL_KIND);
  if (found?.id) return found.id;
  const made = await stripeCall(
    "POST",
    "/billing_portal/configurations",
    {
      "business_profile[headline]": headline,
      "features[payment_method_update][enabled]": "true",
      "features[invoice_history][enabled]": "true",
      "features[subscription_cancel][enabled]": "true",
      "features[subscription_cancel][mode]": "at_period_end",
      "metadata[kind]": MEMBER_PORTAL_KIND,
    },
    "member-portal-configuration-v1",
    account
  );
  return typeof made?.id === "string" ? made.id : null;
}

export async function createStripeMemberPortal(input: { customerId: string | null; subscriptionId: string | null; returnPath: string; account: string | null; gymName: string }): Promise<{ ok: true; url: string } | { ok: false }> {
  let customer = input.customerId;
  if (!customer && input.subscriptionId) {
    const sub = await stripeCall("GET", `/subscriptions/${encodeURIComponent(input.subscriptionId)}`, undefined, undefined, input.account);
    customer = typeof sub?.customer === "string" ? sub.customer : null;
  }
  if (!customer) return { ok: false };
  const configuration = await memberPortalConfigurationId(input.account, `${input.gymName}: your membership`);
  // Never the default page: on this platform's account it is worded for gyms and their platform plan.
  if (!configuration) return { ok: false };
  const session = await stripeCall("POST", "/billing_portal/sessions", { customer, configuration, return_url: `${getAppBaseUrl()}${input.returnPath}` }, undefined, input.account);
  const url = session?.url;
  return typeof url === "string" && url.startsWith("https://") ? { ok: true, url } : { ok: false };
}
