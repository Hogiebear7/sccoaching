// What members see on their Membership page, for the staff "What members see" box on Memberships & Pricing. It is the real member component with
// payments switched off, filtered the way a brand-new member of this gym gets it (app/(dashboard)/dashboard/membership/page.tsx).
import type { Metadata } from "next";
import type { CSSProperties } from "react";

import { CatalogBrowser } from "@/app/(dashboard)/dashboard/membership/CatalogBrowser";
import { findGymById, findMembershipBillingOptions, findMembershipCategories, findMembershipPackages } from "@/lib/db";
import { resolveBranding } from "@/lib/gym-branding";
import { memberPaymentView } from "@/lib/gym-stripe";
import { isGlobalCatalogPackage, sameGym } from "@/lib/gym-scope";
import { PRIMARY_GYM_SLUG } from "@/lib/primary-gym";
import { requireStaffPage } from "@/lib/staff-auth";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Membership preview", robots: { index: false, follow: false } };

export default async function CatalogPreviewPage({ searchParams }: { searchParams: Promise<{ c?: string; p?: string }> }) {
  const me = await requireStaffPage("catalog.manage");
  const { c, p } = await searchParams;

  const allCategories = findMembershipCategories();
  const packages = findMembershipPackages().filter((pkg) => {
    if (!pkg.visible) return false;
    if (isGlobalCatalogPackage(pkg)) return true;
    const category = allCategories.find((cat) => cat.id === pkg.categoryId);
    return !!category && sameGym(me, category);
  });
  const packageIds = new Set(packages.map((pkg) => pkg.id));
  const billingOptions = findMembershipBillingOptions().filter((o) => o.visible && packageIds.has(o.packageId));
  const shownCategoryIds = new Set([...allCategories.filter((cat) => sameGym(me, cat)).map((cat) => cat.id), ...packages.map((pkg) => pkg.categoryId)]);
  const categories = allCategories.filter((cat) => cat.visible && shownCategoryIds.has(cat.id));

  const ownGym = me.gymId ? findGymById(me.gymId) : undefined;
  const brand = ownGym && ownGym.slug !== PRIMARY_GYM_SLUG ? resolveBranding(ownGym) : null;
  const brandStyle = brand?.custom ? ({ "--primary": brand.accentColor, "--accent-primary": brand.accentColor, "--primary-foreground": brand.onAccent } as CSSProperties) : undefined;

  const startCategory = categories.find((cat) => cat.id === c)?.id ?? null;
  const startPackage = startCategory ? packages.find((pkg) => pkg.id === p && pkg.categoryId === startCategory)?.id ?? null : null;

  const payment = memberPaymentView(me.gymId, billingOptions);

  return (
    <div data-member-app="" data-palette="gold" data-theme="navy" style={brandStyle} className="min-h-screen bg-background p-4 text-foreground">
      <h1 className="text-headline mb-4 text-[34px]">Membership</h1>
      <CatalogBrowser
        preview
        initialCategoryId={startCategory}
        initialPackageId={startPackage}
        categories={categories}
        packages={packages}
        billingOptions={payment.billingOptions}
        currentPackageId={null}
        currentBillingOptionId={null}
        payDirectTo={payment.payDirectTo}
        paidTo={payment.paidTo}
      />
    </div>
  );
}
