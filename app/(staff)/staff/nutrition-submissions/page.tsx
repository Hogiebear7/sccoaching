import { findAllFoodSubmissions, findFoodById, findProfileByUserId, findUserById } from "@/lib/db";
import { notFound } from "next/navigation";

import { isPlatformLevelStaff } from "@/lib/gym-scope";
import { requireStaffPage } from "@/lib/staff-auth";
import { NutritionSubmissionsView } from "./NutritionSubmissionsView";

export default async function StaffNutritionSubmissionsPage() {
  const staff = await requireStaffPage("foodCatalog.manage");
  // The shared food catalog is moderated by S&C's own staff and the platform operator, not by a tenant gym.
  if (!isPlatformLevelStaff(staff)) notFound();

  const submissions = findAllFoodSubmissions().map((s) => {
    const food = findFoodById("custom", s.customFoodId);
    const user = findUserById(s.userId);
    const profile = findProfileByUserId(s.userId);
    return {
      ...s,
      food: food
        ? {
            id: food.id,
            name: food.name,
            brandName: food.brandName,
            barcode: food.barcode,
            nutrition100g: food.nutrition100g,
            defaultServing: food.defaultServing,
          }
        : null,
      submitterEmail: user?.email ?? "Unknown member",
      submitterName: profile?.fullName ?? null,
    };
  });

  return <NutritionSubmissionsView submissions={submissions} />;
}
