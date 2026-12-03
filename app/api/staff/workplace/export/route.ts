import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { gymLocalDateString } from "@/lib/class-time";
import { resolveStaffTenantRequest } from "@/lib/tenant-request";
import { refreshStarters, workplaceGym } from "@/lib/workplace";
import { buildStarterWorkbook } from "@/lib/workplace-report";

// Downloads the acting admin's own gym's starter spreadsheet.
export async function GET(request: NextRequest) {
  const tenant = resolveStaffTenantRequest(request, "catalog.manage");
  if (!tenant.ok) return tenant.response;
  const gym = workplaceGym(tenant.user.gymId ?? null);
  if (!gym) return NextResponse.json({ success: false, message: "Workplace sign-ups are not switched on." }, { status: 404 });

  refreshStarters(gym);
  const file = await buildStarterWorkbook(gym);
  return new NextResponse(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="sign-ups-${gymLocalDateString(new Date())}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
