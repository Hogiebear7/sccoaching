// A gym's own payment link on a price (pure, so the form and the server agree). Any provider's https page is allowed; nothing else is.
export const PAYMENT_LINK_MAX = 500;

export type PaymentLinkResult = { ok: true; value: string | null } | { ok: false; message: string };

const NOT_A_LINK = "That doesn't look like a payment link. Copy the whole link from Stripe, Revolut or SumUp. It starts with https://";

export function cleanPaymentLink(raw: unknown): PaymentLinkResult {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, message: NOT_A_LINK };
  const text = raw.trim();
  if (!text) return { ok: true, value: null };
  if (text.length > PAYMENT_LINK_MAX) return { ok: false, message: "That link is too long." };
  if (/\s/.test(text)) return { ok: false, message: NOT_A_LINK };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, message: NOT_A_LINK };
  }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) return { ok: false, message: NOT_A_LINK };
  return { ok: true, value: url.toString() };
}
