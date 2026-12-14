import type { RecipeIngredientEntry, RecipeRecord } from "./db";

const MAX_INGREDIENTS = 60;

function parseIngredient(raw: unknown): RecipeIngredientEntry | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const displayText = typeof r.displayText === "string" ? r.displayText.trim().slice(0, 200) : "";
  if (!displayText) return null;
  return {
    displayText,
    normalizedName: typeof r.normalizedName === "string" && r.normalizedName.trim() ? r.normalizedName.trim().slice(0, 200) : null,
    quantity: typeof r.quantity === "number" && Number.isFinite(r.quantity) && r.quantity > 0 ? r.quantity : null,
    unit: typeof r.unit === "string" && r.unit.trim() ? r.unit.trim().slice(0, 20) : null,
  };
}

export function parseIngredients(value: unknown): RecipeIngredientEntry[] {
  return Array.isArray(value) ? value.slice(0, MAX_INGREDIENTS).map(parseIngredient).filter((i): i is RecipeIngredientEntry => i !== null) : [];
}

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

/**
 * A saved recipe after its owner edits it. Anything not sent stays; an empty list of steps, an empty note or a null time removes that part.
 * The name and the ingredients can be changed but not emptied.
 */
export function editRecipe(recipe: RecipeRecord, body: Record<string, unknown>): { ok: true; value: RecipeRecord } | { ok: false; message: string } {
  const next: RecipeRecord = { ...recipe, ...parseRecipeDetails(body) };
  if (body.title !== undefined) {
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 100) : "";
    if (!title) return { ok: false, message: "Recipe name is required." };
    next.title = title;
  }
  if (body.ingredients !== undefined) {
    const ingredients = parseIngredients(body.ingredients);
    if (ingredients.length === 0) return { ok: false, message: "Add at least one ingredient." };
    next.ingredients = ingredients;
  }
  if (body.notes !== undefined) next.notes = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim().slice(0, 500) : null;
  if (Array.isArray(body.steps) && !parseRecipeDetails(body).steps) delete next.steps;
  if (body.prepMinutes === null) delete next.prepMinutes;
  if (body.cookMinutes === null) delete next.cookMinutes;
  return { ok: true, value: next };
}
