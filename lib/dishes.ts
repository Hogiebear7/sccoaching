// Dishes: a meal saved as a list of ingredients, each with its own nutrition, added up on demand (owner request 2026-12-07, plan: dishes-sharing-shopping-plan-2026-12-07.md).
// Pure functions only, so the rules (sums, partial vitamins and minerals, tags, limits) are testable without the datastore.
//
// An ingredient keeps its nutrition PER 100 g as it was on the day it was added, plus the grams used. That is the same snapshot convention favourites use:
// a later correction to the food catalogue never silently changes a member's dish. The dish total is always computed from the ingredients, never stored.
import { MICRONUTRIENTS, hasAnyMicros, parseMicros, scaleMicros, sumMicros, type MicroMap, type MicroTotal } from "./micronutrients";

export const MAX_DISH_INGREDIENTS = 60;
export const MAX_DISH_STEPS = 40;

/** Servings move in steps of 0.25 (owner request 2026-12-07). */
export const SERVING_STEP = 0.25;
export const MAX_SERVINGS = 100;

// The pick-lists a member tags a dish or recipe with. Fixed lists, never free text, so filters stay clean. "quick-easy" is also given automatically from the time.
export const MEAL_TAGS = ["breakfast", "lunch", "dinner", "snack"] as const;
export const TYPE_TAGS = ["starters", "mains", "soups", "baking-sweet", "baking-savoury", "drinks-juices", "desserts-treats", "salads", "sides", "sauces-dips", "snacks-bars"] as const;
export const DIET_TAGS = ["vegetarian", "vegan", "gluten-free", "dairy-free", "high-protein", "low-carb", "pescatarian", "nut-free", "egg-free"] as const;
export const COLLECTION_TAGS = ["quick-easy", "entertaining", "nourish", "budget-friendly", "homemade-basics", "meal-prep", "one-pot", "air-fryer", "slow-cooker", "post-workout", "family-favourites"] as const;
export const QUICK_EASY_MAX_MINUTES = 30;

export interface DishTags {
  meal: string[];
  type: string[];
  diet: string[];
  collections: string[];
}

export const EMPTY_TAGS: DishTags = { meal: [], type: [], diet: [], collections: [] };

export interface Nutrition100g {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG?: number;
  sugarG?: number;
  sodiumMg?: number;
  saturatedFatG?: number;
  micros?: MicroMap;
}

export interface DishIngredient {
  id: string;
  name: string;
  /** The catalogue food it came from, when it did (lets the app offer "swap this food"). Null for an ingredient typed by hand. */
  foodId: string | null;
  grams: number;
  nutrition100g: Nutrition100g;
}

export interface NutritionTotals {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG?: number;
  sugarG?: number;
  sodiumMg?: number;
  saturatedFatG?: number;
  micros: MicroMap;
  /** Nutrients that only some ingredients list: the total for these is a minimum, never presented as complete. */
  partialKeys: string[];
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const num = (v: unknown, min: number, max: number): number | null => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : null);

function optionalNutrient(v: unknown, max: number): number | undefined {
  const n = num(v, 0, max);
  return n === null ? undefined : n;
}

export function parseNutrition100g(raw: unknown): Nutrition100g | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const calories = num(r.calories, 0, 1000);
  const proteinG = num(r.proteinG, 0, 100);
  const carbsG = num(r.carbsG, 0, 100);
  const fatG = num(r.fatG, 0, 100);
  if (calories === null || proteinG === null || carbsG === null || fatG === null) return null;
  const out: Nutrition100g = { calories, proteinG, carbsG, fatG };
  const fiberG = optionalNutrient(r.fiberG, 100);
  const sugarG = optionalNutrient(r.sugarG, 100);
  const sodiumMg = optionalNutrient(r.sodiumMg, 40000);
  const saturatedFatG = optionalNutrient(r.saturatedFatG, 100);
  if (fiberG !== undefined) out.fiberG = fiberG;
  if (sugarG !== undefined) out.sugarG = sugarG;
  if (sodiumMg !== undefined) out.sodiumMg = sodiumMg;
  if (saturatedFatG !== undefined) out.saturatedFatG = saturatedFatG;
  const micros = parseMicros(r.micros);
  if (hasAnyMicros(micros)) out.micros = micros;
  return out;
}

export function parseIngredient(raw: unknown, newId: () => string): DishIngredient | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === "string" ? r.name.trim().slice(0, 120) : "";
  const grams = num(r.grams, 0.1, 20000);
  const nutrition100g = parseNutrition100g(r.nutrition100g);
  if (!name || grams === null || !nutrition100g) return null;
  return {
    id: typeof r.id === "string" && r.id.trim() ? r.id.trim().slice(0, 80) : newId(),
    name,
    foodId: typeof r.foodId === "string" && r.foodId.trim() ? r.foodId.trim().slice(0, 80) : null,
    grams,
    nutrition100g,
  };
}

export function parseIngredients(raw: unknown, newId: () => string): DishIngredient[] | null {
  if (!Array.isArray(raw)) return null;
  const out: DishIngredient[] = [];
  for (const item of raw.slice(0, MAX_DISH_INGREDIENTS)) {
    const ing = parseIngredient(item, newId);
    if (!ing) return null;
    out.push(ing);
  }
  return out;
}

/** Servings: a multiple of 0.25 between 0.25 and 100. Anything else is rounded to the nearest step. */
export function normaliseServings(raw: unknown, fallback = 1): number {
  const n = num(raw, 0.01, MAX_SERVINGS);
  if (n === null) return fallback;
  const stepped = Math.round(n / SERVING_STEP) * SERVING_STEP;
  return Math.min(MAX_SERVINGS, Math.max(SERVING_STEP, stepped));
}

function pickList(raw: unknown, allowed: readonly string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) if (typeof v === "string" && allowed.includes(v) && !out.includes(v)) out.push(v);
  return out;
}

export function parseTags(raw: unknown): DishTags {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    meal: pickList(r.meal, MEAL_TAGS),
    type: pickList(r.type, TYPE_TAGS),
    diet: pickList(r.diet, DIET_TAGS),
    collections: pickList(r.collections, COLLECTION_TAGS),
  };
}

/** "Quick and easy" is added by itself when the total time is 30 minutes or less, so members do not have to remember it. */
export function withAutomaticTags(tags: DishTags, totalMinutes: number | null): DishTags {
  const collections = [...tags.collections];
  if (totalMinutes !== null && totalMinutes > 0 && totalMinutes <= QUICK_EASY_MAX_MINUTES && !collections.includes("quick-easy")) collections.push("quick-easy");
  return { ...tags, collections };
}

/** The whole dish: every ingredient scaled to its grams and added up. */
export function dishTotals(ingredients: readonly DishIngredient[]): NutritionTotals {
  let calories = 0;
  let proteinG = 0;
  let carbsG = 0;
  let fatG = 0;
  const extra = { fiberG: 0, sugarG: 0, sodiumMg: 0, saturatedFatG: 0 };
  const listed = { fiberG: 0, sugarG: 0, sodiumMg: 0, saturatedFatG: 0 };
  const microEntries: { micros: MicroMap }[] = [];
  for (const ing of ingredients) {
    const f = ing.grams / 100;
    const n = ing.nutrition100g;
    calories += n.calories * f;
    proteinG += n.proteinG * f;
    carbsG += n.carbsG * f;
    fatG += n.fatG * f;
    for (const k of ["fiberG", "sugarG", "sodiumMg", "saturatedFatG"] as const) {
      const v = n[k];
      if (typeof v === "number") {
        extra[k] += v * f;
        listed[k] += 1;
      }
    }
    microEntries.push({ micros: scaleMicros(n.micros, f) });
  }
  const count = ingredients.length;
  const partialKeys: string[] = [];
  const out: NutritionTotals = { calories: Math.round(calories), proteinG: round1(proteinG), carbsG: round1(carbsG), fatG: round1(fatG), micros: {}, partialKeys };
  for (const k of ["fiberG", "sugarG", "sodiumMg", "saturatedFatG"] as const) {
    if (listed[k] === 0) continue;
    out[k] = k === "sodiumMg" ? Math.round(extra[k]) : round1(extra[k]);
    if (listed[k] < count) partialKeys.push(k);
  }
  if (count > 0) {
    const totals: MicroTotal[] = sumMicros(microEntries);
    for (const t of totals) {
      if (t.listedBy === 0) continue;
      out.micros[t.key] = t.total;
      if (t.atLeast) partialKeys.push(t.key);
    }
  }
  return out;
}

/** One serving of a dish (the whole dish divided by how many servings it makes). */
export function perServing(totals: NutritionTotals, servings: number): NutritionTotals {
  const s = servings > 0 ? servings : 1;
  const out: NutritionTotals = {
    calories: Math.round(totals.calories / s),
    proteinG: round1(totals.proteinG / s),
    carbsG: round1(totals.carbsG / s),
    fatG: round1(totals.fatG / s),
    micros: {},
    partialKeys: [...totals.partialKeys],
  };
  for (const k of ["fiberG", "sugarG", "saturatedFatG"] as const) if (typeof totals[k] === "number") out[k] = round1((totals[k] as number) / s);
  if (typeof totals.sodiumMg === "number") out.sodiumMg = Math.round(totals.sodiumMg / s);
  for (const def of MICRONUTRIENTS) {
    const v = totals.micros[def.key];
    if (typeof v === "number") {
      const f = 10 ** def.decimals;
      out.micros[def.key] = Math.round((v / s) * f) / f;
    }
  }
  return out;
}

/** The ingredients of a recipe at a different number of servings (the serving scaler on the recipe screen). Grams scale; per-100 g nutrition does not. */
export function scaleIngredients(ingredients: readonly DishIngredient[], fromServings: number, toServings: number): DishIngredient[] {
  const factor = fromServings > 0 ? toServings / fromServings : 1;
  return ingredients.map((i) => ({ ...i, grams: Math.round(i.grams * factor * 10) / 10 }));
}

export type DishSaveMode = "update" | "variant";

export function parseSaveMode(raw: unknown): DishSaveMode | null {
  return raw === "update" || raw === "variant" ? raw : null;
}

export function parseSteps(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, MAX_DISH_STEPS)
    .map((s) => (typeof s === "string" ? s.trim().slice(0, 600) : ""))
    .filter(Boolean);
}

export function parseMinutes(raw: unknown): number | null {
  const n = num(raw, 1, 1440);
  return n === null ? null : Math.round(n);
}
