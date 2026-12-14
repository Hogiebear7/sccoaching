"use client";

// The forms behind each "Add" and "Edit" button on Memberships & Pricing. Each shows only what an owner needs; anything rarely touched sits under "More options".
import { useState } from "react";
import type { ReactNode } from "react";

import { CoverImageField } from "@/components/ui/CoverImageField";
import { ACCESS_TYPE_LABEL, ACCESS_TYPE_OPTIONS, BILLING_CHANNEL_LABEL, BILLING_CHANNEL_OPTIONS, DELIVERY_CHANNEL_LABEL, DELIVERY_CHANNEL_OPTIONS } from "@/lib/catalog";
import { OFFER_KIND_HELP, OFFER_KIND_LABEL, describeOffer, emptyOffer, offerOptionPayload, offerPackagePayload, validateOffer, type OfferInput, type OfferKind, type OfferRenews } from "@/lib/catalog-offer";
import type { AccessType, BillingChannel, ClassCategoryRecord, DeliveryChannel, MembershipBillingOptionRecord, MembershipCategoryRecord, MembershipPackageRecord } from "@/lib/db";

import { cleanPaymentLink } from "@/lib/payment-link";

import { PACKAGE_URL, PRICE_URL, post, type SaveResult } from "./catalog-requests";

const input =
  "w-full min-h-10 rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/20";
const labelCls = "mb-1 block text-sm font-medium text-foreground";
const hintCls = "mt-1 block text-xs leading-snug text-muted-foreground";
const KINDS: OfferKind[] = ["membership", "class_pack", "trial_pass", "single_class"];

type Save = (payload: Record<string, unknown>) => Promise<SaveResult>;

/** False for S&C. Any other gym: paid on payment links, or on its own connected Stripe account (no links to paste). */
export type PaidDirect = false | "links" | "connect";

/** Only for gyms that are paid directly (every gym but S&C): the page their members are sent to for this price. */
function PaymentLinkField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  return (
    <Field
      label="Your payment link for this price (optional)"
      hint="In your own Stripe, Revolut or SumUp, create a payment link for this exact amount, then paste it here. Members press Pay and the money goes straight to you. Left empty, they are told to pay at the gym."
    >
      <input type="url" inputMode="url" autoComplete="off" className={input} value={value} onChange={(e) => onChange(e.target.value)} placeholder="https://…" />
    </Field>
  );
}

function Field({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className={labelCls}>{label}</span>
      {children}
      {hint ? <span className={hintCls}>{hint}</span> : null}
    </label>
  );
}

function MoreOptions({ children }: { children: ReactNode }) {
  return (
    <details className="rounded-lg border border-border px-3 py-2">
      <summary className="cursor-pointer select-none py-1 text-sm font-medium text-muted-foreground">More options (you can usually leave these alone)</summary>
      <div className="space-y-3 pb-1 pt-3">{children}</div>
    </details>
  );
}

/** The frame every form sits in: a title, the fields, any problem in plain words, then Save and Cancel. */
function FormShell({ title, saveLabel, busy, problem, onSubmit, onCancel, children }: { title: string; saveLabel: string; busy: boolean; problem: string | null; onSubmit: () => void; onCancel: () => void; children: ReactNode }) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      aria-label={title}
      className="space-y-4 rounded-xl border-2 border-primary/50 bg-surface-1 p-4 text-left"
    >
      <h4 className="text-base font-semibold text-foreground">{title}</h4>
      {children}
      {problem ? (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className="btn-primary px-5 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-60">
          {busy ? "Saving…" : saveLabel}
        </button>
        <button type="button" onClick={onCancel} className="min-h-10 rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-accent">
          Cancel
        </button>
      </div>
    </form>
  );
}

function useSaving() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  async function submit(save: () => Promise<SaveResult>) {
    setBusy(true);
    setProblem(null);
    const result = await save();
    // On success the form is closed by the page; on failure it stays open with what was typed.
    if (!result.ok) setProblem(result.message);
    setBusy(false);
  }
  return { busy, problem, setProblem, submit };
}

function ClassTypePicker({ classCategories, selected, onChange }: { classCategories: ClassCategoryRecord[]; selected: string[]; onChange: (next: string[]) => void }) {
  if (classCategories.length === 0) return null;
  return (
    <fieldset>
      <span className={labelCls}>Which classes can they book?</span>
      <div className="flex flex-wrap gap-1.5">
        {classCategories.map((c) => {
          const on = selected.includes(c.slug);
          return (
            <button key={c.slug} type="button" aria-pressed={on} onClick={() => onChange(on ? selected.filter((s) => s !== c.slug) : [...selected, c.slug])} className={`min-h-9 rounded-full border px-3 py-1 text-sm transition ${on ? "border-primary bg-primary/10 font-semibold text-primary" : "border-border text-muted-foreground hover:border-primary"}`}>
              {on ? "✓ " : ""}
              {c.name}
            </button>
          );
        })}
      </div>
      <span className={hintCls}>{selected.length === 0 ? "None picked, so they can book every class." : "Only the ticked classes."}</span>
    </fieldset>
  );
}

export function CategoryForm({ category, position, onSave, onCancel }: { category?: MembershipCategoryRecord; position: number; onSave: Save; onCancel: () => void }) {
  const [name, setName] = useState(category?.name ?? "");
  const [description, setDescription] = useState(category?.description ?? "");
  const [sortOrder, setSortOrder] = useState(String(category?.sortOrder ?? position));
  const [imageUrl, setImageUrl] = useState<string | null>(category?.imageUrl ?? null);
  const [imageAlt, setImageAlt] = useState(category?.imageAlt ?? "");
  const { busy, problem, setProblem, submit } = useSaving();

  return (
    <FormShell
      title={category ? `Edit category: ${category.name}` : "New category"}
      saveLabel={category ? "Save changes" : "Add category"}
      busy={busy}
      problem={problem}
      onCancel={onCancel}
      onSubmit={() => {
        if (!name.trim()) return setProblem("Give the category a name, for example “Semi-Private PT”.");
        void submit(() => onSave({ id: category?.id, name, description, sortOrder: Number(sortOrder), visible: category?.visible ?? true, imageUrl, imageAlt }));
      }}
    >
      <Field label="Category name" hint="The heading members see first.">
        <input autoFocus className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Semi-Private PT" />
      </Field>
      <Field label="Short description (optional)">
        <input className={input} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Small group coaching with a plan written for you" />
      </Field>
      <CoverImageField seed={category?.id ?? name} label={name || undefined} value={imageUrl} onChange={setImageUrl} alt={imageAlt} onAltChange={setImageAlt} hint="Optional photo for the category card." />
      <MoreOptions>
        <Field label="Position in the list" hint="Lower numbers show first.">
          <input type="number" className={`${input} max-w-32`} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
        </Field>
      </MoreOptions>
    </FormShell>
  );
}

/** A new package and its first price in one go (lib/catalog-offer.ts), so a package never starts out with nothing to pay. */
export function NewPackageForm({ categoryId, categoryName, position, classCategories, paidDirect = false, onDone, onCancel }: { paidDirect?: PaidDirect; categoryId: string; categoryName: string; position: number; classCategories: ClassCategoryRecord[]; onDone: (packageId: string, message: string, ok: boolean) => void; onCancel: () => void }) {
  const [offer, setOffer] = useState<OfferInput>(emptyOffer("membership"));
  const [paymentLink, setPaymentLink] = useState("");
  const { busy, problem, setProblem, submit } = useSaving();
  const set = (patch: Partial<OfferInput>) => setOffer((o) => ({ ...o, ...patch }));
  const pickKind = (kind: OfferKind) => setOffer((o) => ({ ...emptyOffer(kind), name: o.name, description: o.description, priceEur: o.priceEur, eligibleSlugs: o.eligibleSlugs, visible: o.visible }));
  const typeNames = classCategories.filter((c) => offer.eligibleSlugs.includes(c.slug)).map((c) => c.name);
  const needsCount = offer.kind === "class_pack" || offer.kind === "trial_pass" || (offer.kind === "membership" && !offer.unlimited);

  async function create(): Promise<SaveResult> {
    const pkg = await post(PACKAGE_URL, offerPackagePayload(offer, categoryId, position));
    if (!pkg.ok || !pkg.id) return pkg.ok ? { ok: false, message: "Something went wrong.", id: null } : pkg;
    const price = await post(PRICE_URL, { ...offerOptionPayload(offer, pkg.id), ...(paidDirect === "links" ? { paymentLinkUrl: paymentLink } : {}) });
    if (!price.ok) onDone(pkg.id, `The package was added but its price was not saved: ${price.message} Press “Add a price” on it.`, false);
    else onDone(pkg.id, `${offer.name.trim()} added. ${offer.visible ? "Members can see it now." : "It is hidden until you show it."}`, true);
    return { ok: true, message: "", id: pkg.id };
  }

  return (
    <FormShell
      title={`New package in ${categoryName}`}
      saveLabel="Add package"
      busy={busy}
      problem={problem}
      onCancel={onCancel}
      onSubmit={() => {
        const issue = validateOffer(offer);
        if (issue) return setProblem(issue);
        // Checked before anything is saved, so a mistyped link doesn't leave a package without its price.
        const link = cleanPaymentLink(paidDirect === "links" ? paymentLink : "");
        if (!link.ok) return setProblem(link.message);
        void submit(create);
      }}
    >
      <fieldset>
        <span className={labelCls}>What are you selling?</span>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {KINDS.map((k) => (
            <button key={k} type="button" aria-pressed={offer.kind === k} onClick={() => pickKind(k)} className={`min-h-11 rounded-lg border px-3 py-2 text-sm transition ${offer.kind === k ? "border-primary bg-primary/10 font-semibold text-primary" : "border-border text-muted-foreground hover:border-primary"}`}>
              {OFFER_KIND_LABEL[k]}
            </button>
          ))}
        </div>
        <span className={hintCls}>{OFFER_KIND_HELP[offer.kind]}</span>
      </fieldset>

      <Field label="Package name">
        <input autoFocus className={input} value={offer.name} onChange={(e) => set({ name: e.target.value })} placeholder={offer.kind === "membership" ? "e.g. Unlimited membership" : offer.kind === "trial_pass" ? "e.g. 3 class trial pass" : offer.kind === "single_class" ? "e.g. Drop-in class" : "e.g. 10 class pack"} />
      </Field>
      <Field label="One line about it (optional)">
        <input className={input} value={offer.description} onChange={(e) => set({ description: e.target.value })} placeholder="e.g. Try our small group sessions before you commit" />
      </Field>

      <div className="grid gap-3 sm:grid-cols-2">
        {offer.kind === "membership" ? (
          <Field label="How many classes?">
            <select className={input} value={offer.unlimited ? "all" : "set"} onChange={(e) => set({ unlimited: e.target.value === "all", classCount: e.target.value === "all" ? "" : offer.classCount || "8" })}>
              <option value="all">Unlimited</option>
              <option value="set">A set number</option>
            </select>
          </Field>
        ) : null}
        {needsCount ? (
          <Field label="Number of classes">
            <input type="number" min={1} max={1000} className={input} value={offer.classCount} onChange={(e) => set({ classCount: e.target.value })} />
          </Field>
        ) : null}
        <Field label="Price (€)">
          <input type="number" min={0} step="0.01" inputMode="decimal" className={input} value={offer.priceEur} onChange={(e) => set({ priceEur: e.target.value })} placeholder="e.g. 160" />
        </Field>
        {offer.kind === "membership" ? (
          <Field label="Members pay">
            <select className={input} value={offer.renews} onChange={(e) => set({ renews: e.target.value as OfferRenews })}>
              <option value="monthly">Every month</option>
              <option value="quarterly">Every 3 months</option>
              <option value="annual">Every year</option>
            </select>
          </Field>
        ) : null}
      </div>

      <ClassTypePicker classCategories={classCategories} selected={offer.eligibleSlugs} onChange={(eligibleSlugs) => set({ eligibleSlugs })} />

      {paidDirect === "links" ? <PaymentLinkField value={paymentLink} onChange={setPaymentLink} /> : null}

      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="checkbox" className="h-4 w-4" checked={offer.visible} onChange={(e) => set({ visible: e.target.checked })} />
        Show it to members straight away
      </label>

      <p role="status" className="rounded-lg bg-primary/[0.07] px-3 py-2 text-sm text-foreground">
        {describeOffer(offer, typeNames)}
      </p>
    </FormShell>
  );
}

export function PackageForm({ pkg, classCategories, paidDirect = false, onSave, onCancel }: { paidDirect?: PaidDirect; pkg: MembershipPackageRecord; classCategories: ClassCategoryRecord[]; onSave: Save; onCancel: () => void }) {
  const [name, setName] = useState(pkg.name);
  const [shortDescription, setShort] = useState(pkg.shortDescription ?? "");
  const [packageType, setType] = useState(pkg.packageType);
  const [allowanceType, setAllowanceType] = useState(pkg.sessionAllowanceType);
  const [count, setCount] = useState(pkg.sessionAllowanceCount != null ? String(pkg.sessionAllowanceCount) : "");
  const [eligible, setEligible] = useState<string[]>(pkg.eligibleClassTypes);
  const [sortOrder, setSortOrder] = useState(String(pkg.sortOrder));
  const [stripeProductId, setStripeProductId] = useState(pkg.stripeProductId ?? "");
  const [imageUrl, setImageUrl] = useState<string | null>(pkg.imageUrl ?? null);
  const [imageAlt, setImageAlt] = useState(pkg.imageAlt ?? "");
  const [deliveryChannel, setDeliveryChannel] = useState<DeliveryChannel>(pkg.deliveryChannel);
  const [billingChannel, setBillingChannel] = useState<BillingChannel>(pkg.billingChannel);
  const [accessType, setAccessType] = useState<AccessType>(pkg.accessType);
  const [introOnly, setIntroOnly] = useState(pkg.introOnly ?? false);
  const [newMembersOnly, setNewMembersOnly] = useState(pkg.newMembersOnly ?? false);
  const [availableFrom, setAvailableFrom] = useState(pkg.availableFrom ?? "");
  const [availableUntil, setAvailableUntil] = useState(pkg.availableUntil ?? "");
  const [validityDays, setValidityDays] = useState(pkg.passValidityDays != null ? String(pkg.passValidityDays) : "");
  const [startsAtFirst, setStartsAtFirst] = useState(pkg.passStartsAtFirstSession ?? false);
  const [startWithin, setStartWithin] = useState(pkg.passStartWithinDays != null ? String(Math.min(pkg.passStartWithinDays, 10)) : "10");
  const { busy, problem, setProblem, submit } = useSaving();

  return (
    <FormShell
      title={`Edit package: ${pkg.name}`}
      saveLabel="Save changes"
      busy={busy}
      problem={problem}
      onCancel={onCancel}
      onSubmit={() => {
        if (!name.trim()) return setProblem("Give the package a name.");
        void submit(() =>
          onSave({
            id: pkg.id, categoryId: pkg.categoryId, name, shortDescription, fullDescription: pkg.fullDescription, packageType,
            sessionAllowanceType: allowanceType,
            sessionAllowanceCount: allowanceType === "fixed_count" ? Number(count) : null,
            eligibleClassTypes: eligible, visible: pkg.visible, sortOrder: Number(sortOrder), stripeProductId, imageUrl, imageAlt,
            deliveryChannel, billingChannel, accessType, introOnly: packageType === "pass" && introOnly,
            newMembersOnly, availableFrom: availableFrom || null, availableUntil: availableUntil || null,
            passValidityDays: validityDays ? Number(validityDays) : null, passStartsAtFirstSession: startsAtFirst, passStartWithinDays: startWithin ? Number(startWithin) : null,
          })
        );
      }}
    >
      <Field label="Package name">
        <input autoFocus className={input} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="One line about it (optional)">
        <input className={input} value={shortDescription} onChange={(e) => setShort(e.target.value)} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Kind">
          <select className={input} value={packageType} onChange={(e) => setType(e.target.value as typeof packageType)}>
            <option value="membership">Membership (renews)</option>
            <option value="pass">Pass (paid once)</option>
            <option value="top_up">Extra classes (paid once)</option>
          </select>
        </Field>
        <Field label="How many classes?">
          <select className={input} value={allowanceType} onChange={(e) => setAllowanceType(e.target.value as typeof allowanceType)}>
            <option value="unlimited">Unlimited</option>
            <option value="fixed_count">A set number</option>
            <option value="single_use">Just one</option>
          </select>
        </Field>
        {allowanceType === "fixed_count" ? (
          <Field label="Number of classes">
            <input type="number" min={1} className={input} value={count} onChange={(e) => setCount(e.target.value)} placeholder="e.g. 12" />
          </Field>
        ) : null}
      </div>
      {packageType === "pass" ? (
        <label className="flex items-start gap-2 text-sm text-foreground">
          <input type="checkbox" className="mt-0.5 h-4 w-4" checked={introOnly} onChange={(e) => setIntroOnly(e.target.checked)} />
          <span>
            <strong>Trial pass.</strong> Each person can buy it once, and only before they have had a membership.
          </span>
        </label>
      ) : null}
      {packageType === "pass" ? (
        <div className="grid gap-3 rounded-lg border border-border p-3">
          <p className="text-sm font-semibold text-foreground">Special offer settings (all optional)</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="On sale from" hint="Leave empty to sell it all the time.">
              <input type="date" className={input} value={availableFrom} onChange={(e) => setAvailableFrom(e.target.value)} />
            </Field>
            <Field label="On sale until (this day included)">
              <input type="date" className={input} value={availableUntil} onChange={(e) => setAvailableUntil(e.target.value)} />
            </Field>
          </div>
          <label className="flex items-start gap-2 text-sm text-foreground">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={newMembersOnly} onChange={(e) => setNewMembersOnly(e.target.checked)} />
            <span>
              <strong>New people only.</strong> Only someone who has never had a membership can buy it, once. Someone who bought a trial pass can still buy it.
            </span>
          </label>
          <Field label="Days the classes can be used" hint="Leave empty for no end date. The New Year pass is 42 days (6 weeks).">
            <input type="number" min={1} max={730} className={`${input} max-w-32`} value={validityDays} onChange={(e) => setValidityDays(e.target.value)} />
          </Field>
          <label className="flex items-start gap-2 text-sm text-foreground">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={startsAtFirst} onChange={(e) => setStartsAtFirst(e.target.checked)} />
            <span>
              <strong>The days start at their first class</strong>, not on the day they pay.
            </span>
          </label>
          {startsAtFirst ? (
            <Field label="Start anyway after (days of paying)" hint="The days start at the first class booked, or after this many days, whichever comes first. 10 at most.">
              <input type="number" min={1} max={10} className={`${input} max-w-32`} value={startWithin} onChange={(e) => setStartWithin(e.target.value)} />
            </Field>
          ) : null}
        </div>
      ) : null}
      <ClassTypePicker classCategories={classCategories} selected={eligible} onChange={setEligible} />
      <MoreOptions>
        <CoverImageField seed={pkg.id} label={name || undefined} value={imageUrl} onChange={setImageUrl} alt={imageAlt} onAltChange={setImageAlt} hint="Optional photo for this package." />
        <Field label="Position in the list" hint="Lower numbers show first.">
          <input type="number" className={`${input} max-w-32`} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
        </Field>
        {paidDirect ? null : (
          <Field label="Stripe product ID" hint="Only if your payment person asked you to link it.">
            <input className={input} value={stripeProductId} onChange={(e) => setStripeProductId(e.target.value)} placeholder="prod_…" />
          </Field>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Where it is used">
            <select className={input} value={deliveryChannel} onChange={(e) => setDeliveryChannel(e.target.value as DeliveryChannel)}>
              {DELIVERY_CHANNEL_OPTIONS.map((c) => <option key={c} value={c}>{DELIVERY_CHANNEL_LABEL[c]}</option>)}
            </select>
          </Field>
          <Field label="Paid through">
            <select className={input} value={billingChannel} onChange={(e) => setBillingChannel(e.target.value as BillingChannel)}>
              {BILLING_CHANNEL_OPTIONS.map((c) => <option key={c} value={c}>{BILLING_CHANNEL_LABEL[c]}</option>)}
            </select>
          </Field>
          <Field label="Counted as">
            <select className={input} value={accessType} onChange={(e) => setAccessType(e.target.value as AccessType)}>
              {ACCESS_TYPE_OPTIONS.map((c) => <option key={c} value={c}>{ACCESS_TYPE_LABEL[c]}</option>)}
            </select>
          </Field>
        </div>
        <p className="text-xs text-muted-foreground">These three are labels for your finance reports. They do not change how anyone pays.</p>
      </MoreOptions>
    </FormShell>
  );
}

type HowPaid = "monthly" | "quarterly" | "annual" | "once" | "other";
const HOW_PAID_NAME: Record<Exclude<HowPaid, "other">, string> = { monthly: "Monthly", quarterly: "Every 3 months", annual: "Yearly", once: "One-off payment" };

function howPaid(option?: MembershipBillingOptionRecord, defaultOnce = false): HowPaid {
  if (!option) return defaultOnce ? "once" : "monthly";
  if (option.billingType === "one_time") return "once";
  if (option.intervalUnit === "year" && option.intervalCount === 1) return "annual";
  if (option.intervalUnit === "month" && option.intervalCount === 3) return "quarterly";
  if (option.intervalUnit === "month" && option.intervalCount === 1) return "monthly";
  return "other";
}

export function PriceForm({ pkg, option, position, paidDirect = false, audiences = [], onSave, onCancel }: { paidDirect?: PaidDirect; /** Workplace gyms: the answers a price can be limited to. */ audiences?: string[]; pkg: MembershipPackageRecord; option?: MembershipBillingOptionRecord; position: number; onSave: Save; onCancel: () => void }) {
  const [how, setHow] = useState<HowPaid>(howPaid(option, pkg.packageType !== "membership"));
  const [priceEur, setPriceEur] = useState(option ? (option.amountCents / 100).toFixed(2) : "");
  const [name, setName] = useState(option?.name ?? "");
  const [currency, setCurrency] = useState((option?.currency ?? "eur").toUpperCase());
  const [sortOrder, setSortOrder] = useState(String(option?.sortOrder ?? position));
  const [stripePriceId, setStripePriceId] = useState(option?.stripePriceId ?? "");
  const [paymentLink, setPaymentLink] = useState(option?.paymentLinkUrl ?? "");
  const [audience, setAudience] = useState(option?.audience ?? "");
  const { busy, problem, setProblem, submit } = useSaving();

  function cadence() {
    if (how === "once") return { billingType: "one_time", intervalUnit: null, intervalCount: null };
    if (how === "annual") return { billingType: "recurring", intervalUnit: "year", intervalCount: 1 };
    if (how === "quarterly") return { billingType: "recurring", intervalUnit: "month", intervalCount: 3 };
    if (how === "other" && option) return { billingType: "recurring", intervalUnit: option.intervalUnit, intervalCount: option.intervalCount };
    return { billingType: "recurring", intervalUnit: "month", intervalCount: 1 };
  }
  const defaultName = how === "other" ? option?.name ?? "Subscription" : HOW_PAID_NAME[how];
  // A name that was only ever the automatic one follows the choice above it.
  const automatic = !name.trim() || Object.values(HOW_PAID_NAME).includes(name.trim());

  return (
    <FormShell
      title={option ? `Edit price for ${pkg.name}` : `New price for ${pkg.name}`}
      saveLabel={option ? "Save changes" : "Add price"}
      busy={busy}
      problem={problem}
      onCancel={onCancel}
      onSubmit={() => {
        if (!(Number(priceEur) > 0)) return setProblem("Enter a price above 0, for example 160.");
        const link = cleanPaymentLink(paidDirect === "links" ? paymentLink : "");
        if (!link.ok) return setProblem(link.message);
        void submit(() =>
          onSave({ id: option?.id, packageId: pkg.id, name: automatic ? defaultName : name.trim(), ...cadence(), priceEur: String(priceEur), currency: currency.trim().toLowerCase() || "eur", visible: option?.visible ?? true, sortOrder: Number(sortOrder), stripePriceId, ...(paidDirect === "links" ? { paymentLinkUrl: paymentLink } : {}), ...(audiences.length > 0 ? { audience: audience || null } : {}) })
        );
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Price (€)">
          <input autoFocus type="number" min={0} step="0.01" inputMode="decimal" className={input} value={priceEur} onChange={(e) => setPriceEur(e.target.value)} placeholder="e.g. 160" />
        </Field>
        <Field label="Members pay" hint={how === "once" ? "A single payment. Nothing renews." : "A subscription. It renews until the member cancels."}>
          <select className={input} value={how} onChange={(e) => setHow(e.target.value as HowPaid)}>
            <option value="monthly">Every month</option>
            <option value="quarterly">Every 3 months</option>
            <option value="annual">Every year</option>
            <option value="once">Once</option>
            {howPaid(option) === "other" ? <option value="other">Every {option?.intervalCount} {option?.intervalUnit}s (as now)</option> : null}
          </select>
        </Field>
      </div>
      {audiences.length > 0 ? (
        <Field label="Who is this price for?" hint="From your workplace sign-up question. People who answered differently never see it.">
          <select className={input} value={audience} onChange={(e) => setAudience(e.target.value)}>
            <option value="">Everyone</option>
            {audiences.map((a) => (
              <option key={a} value={a}>Only: {a}</option>
            ))}
          </select>
        </Field>
      ) : null}
      {paidDirect === "links" ? <PaymentLinkField value={paymentLink} onChange={setPaymentLink} /> : null}
      <MoreOptions>
        <Field label="Your own name for this price" hint="Left blank, it is named after how often members pay.">
          <input className={input} value={automatic ? "" : name} onChange={(e) => setName(e.target.value)} placeholder={defaultName} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Currency" hint="EUR for euro.">
            <input className={input} value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} maxLength={3} />
          </Field>
          <Field label="Position in the list" hint="Lower numbers show first.">
            <input type="number" className={input} value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
          </Field>
        </div>
        {paidDirect ? null : (
          <Field label="Stripe price ID" hint="Only if your payment person gave you one. It then charges that exact Stripe price instead of the amount above.">
            <input className={input} value={stripePriceId} onChange={(e) => setStripePriceId(e.target.value)} placeholder="price_…" />
          </Field>
        )}
      </MoreOptions>
    </FormShell>
  );
}
