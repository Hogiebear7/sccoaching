"use client";

// Memberships & Pricing. Three levels, each with its own obvious "Add" button where the new thing will appear: a category (a heading), the packages
// inside it, and each package's prices. One form is open at a time. Beside the list, "What members see" shows the real member page.
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import { formatPriceCents } from "@/lib/billing";
import { describePackageAllowance, formatBillingOptionCadence } from "@/lib/catalog";
import type { ClassCategoryRecord, MembershipBillingOptionRecord, MembershipCategoryRecord, MembershipPackageRecord } from "@/lib/db";
import type { GymStripeStatus } from "@/lib/gym-stripe";

import { CategoryForm, NewPackageForm, PackageForm, PriceForm, type PaidDirect } from "./CatalogForms";
import { CATEGORY_URL, PACKAGE_URL, PRICE_URL, nextPosition, packagePayload, post, pricePayload, type SaveResult } from "./catalog-requests";
import { MemberPreview, type PreviewFocus } from "./MemberPreview";
import { StripeConnectPanel } from "./StripeConnectPanel";

export function CatalogView({
  categories,
  packages,
  billingOptions,
  classCategories,
  ownPublicSite = false,
  paidDirect = false,
  stripe = null,
  audiences = [],
}: {
  categories: MembershipCategoryRecord[];
  packages: MembershipPackageRecord[];
  billingOptions: MembershipBillingOptionRecord[];
  classCategories: ClassCategoryRecord[];
  /** S&C only: its public website has its own written prices, which this page does not change. */
  ownPublicSite?: boolean;
  /** Every gym but S&C is paid directly (lib/gym-payments.ts): on its own payment links, or on its connected Stripe account. */
  paidDirect?: PaidDirect;
  stripe?: { status: GymStripeStatus; canConnect: boolean } | null;
  /** Workplace gyms: the answers a price can be limited to (lib/workplace.ts). */
  audiences?: string[];
}) {
  const router = useRouter();
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const [focus, setFocus] = useState<PreviewFocus>({ categoryId: null, packageId: null, version: 0 });

  // Good news clears itself; a problem stays until it is read.
  useEffect(() => {
    if (!notice?.ok) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  /** After anything changes: say so, reload the list, and refresh the preview on the thing that changed. */
  function changed(ok: boolean, message: string, at?: { categoryId?: string | null; packageId?: string | null }) {
    // The server calls a price a "billing option"; this page never does.
    setNotice({ ok, message: message.replace(/billing option/gi, (m) => (m.startsWith("B") ? "Price" : "price")) });
    setFocus((f) => ({ categoryId: at?.categoryId ?? null, packageId: at?.packageId ?? null, version: f.version + 1 }));
    router.refresh();
  }

  const saver = (url: string, at: { categoryId?: string | null; packageId?: string | null }, after?: (result: SaveResult) => void) => async (payload: Record<string, unknown>) => {
    const result = await post(url, payload);
    if (result.ok) {
      setForm(null);
      changed(true, result.message, at);
      after?.(result);
    }
    return result;
  };

  async function act(url: string, body: unknown, at?: { categoryId?: string | null; packageId?: string | null }) {
    const result = await post(url, body);
    changed(result.ok, result.message, at);
  }

  // A copy of a package and its prices, hidden from members until it has been checked: the quickest way to make "a bit like that one".
  async function copyPackage(pkg: MembershipPackageRecord, options: MembershipBillingOptionRecord[]) {
    const created = await post(PACKAGE_URL, { ...packagePayload(pkg, { name: `${pkg.name} (copy)`, visible: false }), id: undefined, introOnly: false, imageUrl: pkg.imageUrl ?? null, imageAlt: pkg.imageAlt ?? null });
    if (!created.ok || !created.id) return changed(false, created.message);
    for (const opt of options) {
      const r = await post(PRICE_URL, { ...pricePayload(opt, { packageId: created.id }), id: undefined });
      if (!r.ok) return changed(false, `The copy was made but one price was not copied: ${r.message}`);
    }
    changed(true, `${pkg.name} copied. The copy is hidden until you show it.${pkg.introOnly ? " (A copy is never a trial pass until you tick that.)" : ""}`, { categoryId: pkg.categoryId });
  }

  const toggle = (id: string) => setClosed((s) => {
    const next = new Set(s);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  return (
    <div className="mx-auto max-w-[1400px]">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-display mt-1 text-[28px] leading-tight">Memberships &amp; pricing</h2>
          <p className="mt-1 text-sm text-muted-foreground">Set up what members can buy, in three steps.</p>
        </div>
        <button type="button" onClick={() => setForm("new-category")} className="btn-primary min-h-11 px-5 py-2.5 text-sm">
          + Add category
        </button>
      </div>

      <ol className="mt-4 grid gap-3 sm:grid-cols-3">
        <Step n={1} title="Add a category" text="A heading, such as “Semi-Private PT” or “Classes”." />
        <Step n={2} title="Add a package inside it" text="What the member gets, such as “12 classes a month”." />
        <Step n={3} title="Set its prices" text="How they pay: monthly, yearly or once. A package can have several." />
      </ol>

      {stripe ? <StripeConnectPanel status={stripe.status} canConnect={stripe.canConnect} /> : null}

      {paidDirect === "links" ? (
        <section aria-label="How members pay you" className="mt-3 rounded-xl border border-primary/40 bg-primary/[0.06] px-4 py-3 text-sm leading-relaxed">
          <h3 className="font-semibold">How members pay you</h3>
          <p className="mt-1 text-muted-foreground">
            The money goes straight into your own account. We never receive it or hold it. For each price: create a payment link in your own Stripe, Revolut or
            SumUp, then press Edit on the price and paste it in. When you see a payment arrive, open that member under Members and press “Record payment”, which gives
            them their membership or passes.
          </p>
        </section>
      ) : null}

      <div className="mt-6 grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-5">
          {form === "new-category" ? (
            <CategoryForm
              position={nextPosition(categories)}
              onCancel={() => setForm(null)}
              onSave={saver(CATEGORY_URL, {}, (r) => {
                // Straight on to step 2: an empty category is no use to a member.
                if (r.id) setForm(`new-package:${r.id}`);
              })}
            />
          ) : null}

          {categories.length === 0 && form !== "new-category" ? (
            <div className="panel p-8 text-center">
              <p className="text-base font-semibold">Nothing here yet</p>
              <p className="mt-1 text-sm text-muted-foreground">Start with a category. You will be asked for its first package straight after.</p>
              <button type="button" onClick={() => setForm("new-category")} className="btn-primary mt-4 px-5 py-2.5 text-sm">
                + Add your first category
              </button>
            </div>
          ) : null}

          {categories.map((cat) => {
            const catPackages = packages.filter((p) => p.categoryId === cat.id);
            const open = !closed.has(cat.id) || form === `new-package:${cat.id}`;
            const empty = !catPackages.some((p) => p.visible);
            return (
              <section key={cat.id} aria-label={`Category ${cat.name}`} className="panel p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <button type="button" aria-expanded={open} onClick={() => toggle(cat.id)} className="min-w-0 text-left">
                    <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">Category</span>
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-xl font-semibold">{cat.name}</span>
                      <Chevron open={open} />
                      <Status shown={cat.visible} why={!cat.visible ? "Hidden from members" : empty ? "Members see “Coming soon”" : "Members can see this"} warn={cat.visible && empty} />
                    </span>
                  </button>
                  <Actions
                    what="category"
                    visible={cat.visible}
                    onEdit={() => setForm(`category:${cat.id}`)}
                    onToggle={() => act(CATEGORY_URL, { id: cat.id, name: cat.name, description: cat.description, sortOrder: cat.sortOrder, visible: !cat.visible }, { categoryId: cat.visible ? null : cat.id })}
                    onDelete={() => act("/api/staff/catalog/categories/delete", { id: cat.id })}
                  />
                </div>

                {form === `category:${cat.id}` ? (
                  <div className="mt-4">
                    <CategoryForm category={cat} position={cat.sortOrder} onCancel={() => setForm(null)} onSave={saver(CATEGORY_URL, { categoryId: cat.id })} />
                  </div>
                ) : null}

                {open ? (
                  <div className="mt-4 space-y-3 border-t border-border pt-4">
                    {catPackages.map((pkg) => {
                      const prices = billingOptions.filter((o) => o.packageId === pkg.id);
                      const at = { categoryId: cat.id, packageId: pkg.id };
                      const state = packageState(cat, pkg, prices);
                      return (
                        <article key={pkg.id} aria-label={`Package ${pkg.name}`} className="rounded-xl border border-border bg-surface-1 p-4">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Package</p>
                              <p className="flex flex-wrap items-center gap-2">
                                <span className="text-base font-semibold">{pkg.name}</span>
                                <Status shown={state.shown} why={state.label} warn={state.warn} />
                              </p>
                              <p className="mt-0.5 text-sm text-muted-foreground">
                                {describePackageAllowance(pkg)}
                                {pkg.introOnly ? " · Trial pass, once per person" : ""}
                                {pkg.deliveryChannel === "app_only" ? " · Phone app subscription" : ""}
                              </p>
                            </div>
                            <Actions
                              what="package"
                              visible={pkg.visible}
                              onEdit={() => setForm(`package:${pkg.id}`)}
                              onToggle={() => act(PACKAGE_URL, packagePayload(pkg, { visible: !pkg.visible }), pkg.visible ? { categoryId: cat.id } : at)}
                              onCopy={() => copyPackage(pkg, prices)}
                              onDelete={() => act("/api/staff/catalog/packages/delete", { id: pkg.id }, { categoryId: cat.id })}
                            />
                          </div>

                          {form === `package:${pkg.id}` ? (
                            <div className="mt-3">
                              <PackageForm paidDirect={paidDirect} pkg={pkg} classCategories={classCategories} onCancel={() => setForm(null)} onSave={saver(PACKAGE_URL, at)} />
                            </div>
                          ) : null}

                          <div className="mt-3 space-y-2">
                            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Prices</p>
                            {prices.map((opt) => (
                              <div key={opt.id}>
                                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
                                  <p className="flex flex-wrap items-baseline gap-x-2">
                                    <span className="text-lg font-semibold tabular-nums">
                                      {formatPriceCents(opt.amountCents)}
                                      {opt.currency && opt.currency !== "eur" ? ` ${opt.currency.toUpperCase()}` : ""}
                                    </span>
                                    <span className="text-sm text-muted-foreground">{opt.billingType === "one_time" ? "paid once" : formatBillingOptionCadence(opt)}</span>
                                    <span className="text-sm text-foreground">{opt.name}</span>
                                    {!opt.visible ? <Status shown={false} why="Hidden" /> : null}
                                    {opt.audience ? <span className="text-sm font-medium text-foreground">Only: {opt.audience}</span> : null}
                                    {paidDirect === "links" && pkg.deliveryChannel !== "app_only" ? (
                                      opt.paymentLinkUrl ? <Status shown why="Payment link added" /> : <Status shown={false} why="No payment link: pay at the gym" warn />
                                    ) : null}
                                  </p>
                                  <Actions
                                    what="price"
                                    visible={opt.visible}
                                    onEdit={() => setForm(`price:${opt.id}`)}
                                    onToggle={() => act(PRICE_URL, pricePayload(opt, { visible: !opt.visible }), at)}
                                    onDelete={() => act("/api/staff/catalog/billing-options/delete", { id: opt.id }, at)}
                                  />
                                </div>
                                {form === `price:${opt.id}` ? (
                                  <div className="mt-2">
                                    <PriceForm audiences={audiences} paidDirect={paidDirect} pkg={pkg} option={opt} position={opt.sortOrder} onCancel={() => setForm(null)} onSave={saver(PRICE_URL, at)} />
                                  </div>
                                ) : null}
                              </div>
                            ))}
                            {form === `new-price:${pkg.id}` ? (
                              <PriceForm audiences={audiences} paidDirect={paidDirect} pkg={pkg} position={nextPosition(prices)} onCancel={() => setForm(null)} onSave={saver(PRICE_URL, at)} />
                            ) : (
                              <AddButton onClick={() => setForm(`new-price:${pkg.id}`)}>+ Add a price or subscription</AddButton>
                            )}
                          </div>
                        </article>
                      );
                    })}

                    {form === `new-package:${cat.id}` ? (
                      <NewPackageForm
                        paidDirect={paidDirect}
                        categoryId={cat.id}
                        categoryName={cat.name}
                        position={nextPosition(catPackages)}
                        classCategories={classCategories}
                        onCancel={() => setForm(null)}
                        onDone={(packageId, message, ok) => {
                          setForm(null);
                          changed(ok, message, { categoryId: cat.id, packageId });
                        }}
                      />
                    ) : (
                      <AddButton large onClick={() => setForm(`new-package:${cat.id}`)}>+ Add a package to {cat.name}</AddButton>
                    )}
                  </div>
                ) : null}
              </section>
            );
          })}

          {categories.length > 0 ? <AddButton large onClick={() => { setForm("new-category"); window.scrollTo({ top: 0, behavior: "smooth" }); document.querySelector("main")?.scrollTo({ top: 0, behavior: "smooth" }); }}>+ Add another category</AddButton> : null}
          <p className="text-xs text-muted-foreground">“Hide” takes something off the members&apos; page without losing it. Something a member is still using cannot be deleted, so hide it instead.</p>
        </div>

        <MemberPreview focus={focus} ownPublicSite={ownPublicSite} />
      </div>

      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4 xl:justify-end xl:pr-8">
        {notice ? (
          <div className={`pointer-events-auto flex max-w-xl items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm shadow-lg ${notice.ok ? "border-primary/40 text-foreground" : "border-destructive/50 text-destructive"}`}>
            <span>{notice.message}</span>
            <button type="button" onClick={() => setNotice(null)} className="font-semibold underline underline-offset-4">
              OK
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Whether members can see a package and, if not (or not usefully), why, in plain words. */
function packageState(category: MembershipCategoryRecord, pkg: MembershipPackageRecord, prices: MembershipBillingOptionRecord[]): { shown: boolean; warn: boolean; label: string } {
  if (!pkg.visible) return { shown: false, warn: false, label: "Hidden from members" };
  if (!category.visible) return { shown: false, warn: false, label: "Hidden, because its category is hidden" };
  if (prices.length === 0) return { shown: true, warn: true, label: "No price yet, so nobody can buy it" };
  if (!prices.some((p) => p.visible)) return { shown: true, warn: true, label: "Its prices are hidden, so nobody can buy it" };
  return { shown: true, warn: false, label: "Members can buy this" };
}

function Step({ n, title, text }: { n: number; title: string; text: string }) {
  return (
    <li className="flex gap-3 rounded-xl border border-border bg-card px-4 py-3">
      <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">{n}</span>
      <span>
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-xs leading-snug text-muted-foreground">{text}</span>
      </span>
    </li>
  );
}

function Status({ shown, why, warn = false }: { shown: boolean; why: string; warn?: boolean }) {
  const tone = warn ? "border-gold/40 bg-gold/[0.12] text-gold" : shown ? "border-[var(--success)]/40 bg-[var(--success-weak)] text-[var(--success)]" : "border-border bg-muted text-muted-foreground";
  return <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{why}</span>;
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`h-4 w-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}>
      <path d="M19 9l-7 7-7-7" />
    </svg>
  );
}

function AddButton({ onClick, large = false, children }: { onClick: () => void; large?: boolean; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={`w-full rounded-xl border-2 border-dashed border-primary/40 text-sm font-semibold text-primary transition hover:border-primary hover:bg-primary/[0.05] ${large ? "min-h-14 px-4 py-3" : "min-h-10 px-3 py-2"}`}>
      {children}
    </button>
  );
}

function Actions({ what, visible, onEdit, onToggle, onCopy, onDelete }: { what: "category" | "package" | "price"; visible: boolean; onEdit: () => void; onToggle: () => void; onCopy?: () => void; onDelete: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const plain = "min-h-9 rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-foreground transition hover:bg-accent";
  if (confirming) {
    return (
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <span className="text-sm font-medium text-destructive">Delete this {what} for good?</span>
        <button type="button" onClick={() => { setConfirming(false); onDelete(); }} className="min-h-9 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-sm font-semibold text-destructive">Yes, delete</button>
        <button type="button" onClick={() => setConfirming(false)} className={plain}>Keep it</button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      <button type="button" onClick={onEdit} className={`${plain} border-primary/40 font-semibold`}>Edit</button>
      <button type="button" onClick={onToggle} className={plain}>{visible ? "Hide" : "Show"}</button>
      {onCopy ? <button type="button" onClick={onCopy} className={plain}>Copy</button> : null}
      <button type="button" onClick={() => setConfirming(true)} className="min-h-9 rounded-lg px-3 py-1.5 text-sm font-medium text-destructive transition hover:bg-destructive/10">Delete</button>
    </div>
  );
}
