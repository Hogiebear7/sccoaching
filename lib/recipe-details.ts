import type { RecipeRecord } from "./db";

const minutes = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 600 ? Math.round(v) : null);
const amount = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 20000 ? Math.round(v) : null);

/** The optional method, times and estimated nutrition of a saved recipe, from a request body. Anything missing or unusable is left out. */
export function parseRecipeDetails(body: Record<string, unknown>): Pick<RecipeRecord, "steps" | "prepMinutes" | "cookMinutes" | "nutrition"> {
  const out: Pick<RecipeRecord, "steps" | "prepMinutes" | "cookMinutes" | "nutrition"> = {};
  const steps = Array.isArray(body.steps)
    ? body.steps.filter((s): s is string => typeof s === "string" && s.trim().length > 0).slice(0, 20).map((s) => s.trim().slice(0, 400))
    : [];
  if (steps.length) out.steps = steps;
  const prep = minutes(body.prepMinutes);
  const cook = minutes(body.cookMinutes);
  if (prep !== null) out.prepMinutes = prep;
  if (cook !== null) out.cookMinutes = cook;
  const n = (body.nutrition ?? {}) as Record<string, unknown>;
  const [calories, proteinG, carbsG, fatG] = [amount(n.calories), amount(n.proteinG), amount(n.carbsG), amount(n.fatG)];
  if (calories !== null && proteinG !== null && carbsG !== null && fatG !== null) out.nutrition = { calories, proteinG, carbsG, fatG };
  return out;
}
