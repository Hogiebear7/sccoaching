import { parseGymAiCaps } from "@/lib/ai-gym-cap";
import { findGyms } from "@/lib/db";
import { requireStaffPage } from "@/lib/staff-auth";
import { tenantAccess } from "@/lib/tenant-billing";
import { tenantLockoutEnabled } from "@/lib/tenant-lockout";
import { TENANT_BANDS } from "@/lib/tenant-pricing";
import { refundableUntil } from "@/lib/tenant-subscription";
import { TenantsTable, type TenantRow } from "./TenantsTable";

// Tenant gyms and their platform subscription (docs/tenant-lockout-2026-11.md). Platform operator only (gyms.moderate). Shows where each gym stands and lets the
// operator record what it has paid, its grace period, its payment link and its Stripe customer id. It takes no money and deletes nothing; nothing is ever locked unless the
// server's TENANT_LOCKOUT_ENABLED switch is on, and this page says whether it is.
export default async function StaffTenantsPage() {
  await requireStaffPage("gyms.moderate");
  const now = new Date();
  const bandCaps = parseGymAiCaps(process.env.AI_TENANT_GYM_CAPS_EUR);
  const rows: TenantRow[] = findGyms()
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((g) => {
      const a = tenantAccess(g, now);
      return {
        id: g.id,
        name: g.name,
        slug: g.slug,
        status: g.status,
        contactEmail: g.contactEmail,
        state: a.state,
        paidThrough: g.platformBilling?.paidThrough ?? "",
        graceEndsOn: a.graceEndsOn,
        graceDays: g.platformBilling?.graceDays ?? null,
        payUrl: g.platformBilling?.payUrl ?? "",
        stripeCustomerId: g.platformBilling?.stripeCustomerId ?? "",
        billed: !!g.platformBilling,
        workplaceAllowed: g.workplaceAllowed === true,
        workplaceOn: !!g.workplace?.enabled,
        fullAppForAll: g.fullAppForAll === true,
        aiCapEur: typeof g.aiCapEur === "number" ? g.aiCapEur : null,
        aiBandEur: bandCaps ? bandCaps[g.platformBilling?.band ?? TENANT_BANDS[0].key] : null,
        refundUntil: refundableUntil(g.platformBilling?.firstPaidAt),
      };
    });
  return <TenantsTable rows={rows} lockoutEnabled={tenantLockoutEnabled()} />;
}
