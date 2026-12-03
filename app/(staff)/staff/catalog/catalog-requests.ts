// The requests Memberships & Pricing sends, and the shapes it sends them in.
import type { MembershipBillingOptionRecord, MembershipPackageRecord } from "@/lib/db";

export type SaveResult = { ok: boolean; message: string; id: string | null };

export async function post(url: string, body: unknown): Promise<SaveResult> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => null)) as { message?: string; data?: { id?: string } } | null;
    return { ok: res.ok, message: data?.message ?? (res.ok ? "Saved." : "Something went wrong."), id: data?.data?.id ?? null };
  } catch {
    return { ok: false, message: "Could not reach the server. Please try again.", id: null };
  }
}

export const CATEGORY_URL = "/api/staff/catalog/categories";
export const PACKAGE_URL = "/api/staff/catalog/packages";
export const PRICE_URL = "/api/staff/catalog/billing-options";

export function packagePayload(pkg: MembershipPackageRecord, overrides: Record<string, unknown>) {
  return {
    id: pkg.id,
    categoryId: pkg.categoryId,
    name: pkg.name,
    shortDescription: pkg.shortDescription,
    fullDescription: pkg.fullDescription,
    packageType: pkg.packageType,
    sessionAllowanceType: pkg.sessionAllowanceType,
    sessionAllowanceCount: pkg.sessionAllowanceCount,
    eligibleClassTypes: pkg.eligibleClassTypes,
    visible: pkg.visible,
    sortOrder: pkg.sortOrder,
    stripeProductId: pkg.stripeProductId,
    deliveryChannel: pkg.deliveryChannel,
    billingChannel: pkg.billingChannel,
    accessType: pkg.accessType,
    introOnly: pkg.introOnly ?? false,
    ...overrides,
  };
}

export function pricePayload(opt: MembershipBillingOptionRecord, overrides: Record<string, unknown>) {
  return {
    id: opt.id,
    packageId: opt.packageId,
    name: opt.name,
    billingType: opt.billingType,
    intervalUnit: opt.intervalUnit,
    intervalCount: opt.intervalCount,
    priceEur: (opt.amountCents / 100).toFixed(2),
    currency: opt.currency,
    visible: opt.visible,
    sortOrder: opt.sortOrder,
    stripePriceId: opt.stripePriceId,
    paymentLinkUrl: opt.paymentLinkUrl ?? null,
    audience: opt.audience ?? null,
    ...overrides,
  };
}

/** Where a new item goes: after the ones already there. */
export const nextPosition = (items: { sortOrder: number }[]) => (items.length === 0 ? 0 : Math.max(...items.map((i) => i.sortOrder)) + 1);
