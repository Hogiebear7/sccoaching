import { allCampaigns, campaignStatus, longDate } from "@/lib/campaigns";
import { requireStaffPage } from "@/lib/staff-auth";
import { CampaignsView, type CampaignRow } from "./CampaignsView";

export const dynamic = "force-dynamic";

// What the S&C homepage says about a limited offer, and when. Platform operator only (gyms.moderate). The package itself, its price and its sale dates are in
// Staff > Catalog; a campaign changes the wording only, so the same package can be "Christmas special", "New Year special", "Easter special" and so on.
export default async function StaffCampaignsPage() {
  await requireStaffPage("gyms.moderate");
  const now = new Date();
  const rows: CampaignRow[] = allCampaigns().map((c) => ({ ...c, status: campaignStatus(c, now), fromLabel: longDate(c.from), untilLabel: longDate(c.until) }));
  return <CampaignsView rows={rows} />;
}
