// Builds the plant and animal food-source lists for the nutrition guide from CoFID foods (see lib/nutrition-guide.ts). Pure: no files, no datastore, so it is unit-tested
// (__tests__/lib/nutrition-guide-sources.test.ts). The script that runs it is scripts/build-nutrition-guide-sources.mjs.
//
// Which foods appear is a short hand-picked list of everyday whole foods (ALLOWLIST below: the exact CoFID name, a friendly label, plant or animal, and a typical portion). Every figure
// comes from CoFID, never typed by hand. Picking by hand keeps dried shrimps, flours, stuffing mix, human milk and raw fish out of a member's shopping list. Offal, seaweed, herbs and
// spices are left out on purpose (NOTES). A food that CoFID does not list (flax, chia and hemp seeds, nutritional yeast) is not here; the guide says so rather than inventing values.

export const NOTES = {
  seaweed: "Seaweed is left out: its iodine swings from tiny to far too much, and CoFID's B12 figures for it are not a usable vegan source.",
  offal: "Liver and other offal are left out: very high in vitamin A, which is not advised in pregnancy.",
  herbs: "Herbs and spices are left out: nobody eats a portion large enough to matter.",
};


const P = "plant";
const A = "animal";
const g = (side, name, label, grams, portion) => ({ side, name, label, grams, portion });

/** Everyday foods the guide may show. `name` is the exact CoFID 2021 food name; the script stops if one is missing. */
export const ALLOWLIST = [
  g(P, "Lentils, red, split, dried, boiled in unsalted water", "Red lentils, boiled", 150, "150 g cooked"),
  g(P, "Lentils, green and brown, whole, dried, boiled in unsalted water", "Green or brown lentils, boiled", 150, "150 g cooked"),
  g(P, "Beans, chick peas, Kabuli, whole, dried, boiled in unsalted water", "Chickpeas, boiled", 150, "150 g cooked"),
  g(P, "Beans, red kidney, dried, boiled in unsalted water", "Kidney beans, boiled", 150, "150 g cooked"),
  g(P, "Beans, blackeye, whole, dried, boiled in unsalted water", "Black-eyed beans, boiled", 150, "150 g cooked"),
  g(P, "Beans, haricot, whole, dried, boiled in unsalted water", "Haricot beans, boiled", 150, "150 g cooked"),
  g(P, "Baked beans, canned in tomato sauce", "Baked beans", 135, "half a can (135 g)"),
  g(P, "Beans, soya, dried, boiled in unsalted water", "Soya beans, boiled", 150, "150 g cooked"),
  g(P, "Tofu, soya bean, steamed", "Tofu", 100, "100 g"),
  g(P, "Tempeh", "Tempeh", 100, "100 g"),
  g(P, "Quorn, pieces, as purchased", "Quorn pieces", 100, "100 g"),
  g(P, "Peas, boiled in unsalted water", "Peas, boiled", 80, "80 g"),
  g(P, "Spinach, mature, boiled in unsalted water", "Spinach, boiled", 80, "80 g"),
  g(P, "Curly kale, boiled in unsalted water", "Kale, boiled", 80, "80 g"),
  g(P, "Broccoli, green, boiled in unsalted water", "Broccoli, boiled", 80, "80 g"),
  g(P, "Spring greens, boiled in unsalted water", "Spring greens, boiled", 80, "80 g"),
  g(P, "Pak choi, steamed", "Pak choi, steamed", 80, "80 g"),
  g(P, "Brussels sprouts, boiled in unsalted water", "Brussels sprouts, boiled", 80, "80 g"),
  g(P, "Cauliflower, boiled in unsalted water", "Cauliflower, boiled", 80, "80 g"),
  g(P, "Carrots, old, boiled in unsalted water", "Carrots, boiled", 80, "80 g"),
  g(P, "Beetroot, cooked in unsalted water", "Beetroot, cooked", 80, "80 g"),
  g(P, "Asparagus, steamed", "Asparagus, steamed", 80, "80 g"),
  g(P, "Pepper, capsicum, red, raw", "Red pepper, raw", 80, "half a pepper (80 g)"),
  g(P, "Tomatoes, cherry, raw", "Cherry tomatoes", 80, "a handful (80 g)"),
  g(P, "Mushrooms, white, raw", "Mushrooms, raw", 80, "80 g"),
  g(P, "Rocket, raw", "Rocket", 30, "a handful (30 g)"),
  g(P, "Sweet potato, baked", "Sweet potato, baked", 150, "1 medium (150 g)"),
  g(P, "Potatoes, old, baked, flesh and skin", "Baked potato, with skin", 180, "1 medium (180 g)"),
  g(P, "Kiwi fruit, flesh only, raw", "Kiwi fruit", 120, "2 kiwis (120 g)"),
  g(P, "Oranges, flesh only", "Orange", 130, "1 orange (130 g)"),
  g(P, "Strawberries, raw", "Strawberries", 80, "80 g"),
  g(P, "Blackcurrants, raw", "Blackcurrants", 80, "80 g"),
  g(P, "Bananas, flesh only", "Banana", 120, "1 banana (120 g)"),
  g(P, "Avocado, Hass, flesh only", "Avocado", 80, "half an avocado (80 g)"),
  g(P, "Apricots, ready-to-eat, semi-dried", "Dried apricots", 40, "a small handful (40 g)"),
  g(P, "Figs, ready-to-eat, semi-dried", "Dried figs", 40, "a small handful (40 g)"),
  g(P, "Dates, dried, flesh and skin", "Dates", 30, "3 dates (30 g)"),
  g(P, "Prunes, flesh and skin", "Prunes", 40, "4 prunes (40 g)"),
  g(P, "Porridge oats, unfortified", "Porridge oats", 40, "a bowl of porridge (40 g dry)"),
  g(P, "Quinoa, raw", "Quinoa", 60, "60 g dry"),
  g(P, "Rice, brown, wholegrain, boiled in unsalted water", "Brown rice, boiled", 150, "150 g cooked"),
  g(P, "Bread, wholemeal, average", "Wholemeal bread", 72, "2 slices (72 g)"),
  g(P, "Breakfast cereal, bran flakes, fortified", "Bran flakes, fortified", 40, "a bowl (40 g)"),
  g(P, "Pumpkin seeds", "Pumpkin seeds", 30, "a small handful (30 g)"),
  g(P, "Sunflower seeds", "Sunflower seeds", 30, "a small handful (30 g)"),
  g(P, "Sesame seeds", "Sesame seeds", 15, "1 tablespoon (15 g)"),
  g(P, "Tahini paste", "Tahini", 15, "1 tablespoon (15 g)"),
  g(P, "Almonds, whole kernels", "Almonds", 30, "a small handful (30 g)"),
  g(P, "Walnuts, kernel only", "Walnuts", 30, "a small handful (30 g)"),
  g(P, "Brazil nuts, kernel only", "Brazil nuts", 10, "2 nuts (10 g)"),
  g(P, "Cashew nuts, kernel only, plain", "Cashew nuts", 30, "a small handful (30 g)"),
  g(P, "Hazelnuts, kernel only", "Hazelnuts", 30, "a small handful (30 g)"),
  g(P, "Peanuts, kernel only, plain, unsalted", "Peanuts", 30, "a small handful (30 g)"),
  g(P, "Peanut butter, smooth", "Peanut butter", 30, "2 tablespoons (30 g)"),
  g(P, "Oil, olive", "Olive oil", 10, "1 dessertspoon (10 g)"),
  g(P, "Oil, rapeseed", "Rapeseed oil", 10, "1 dessertspoon (10 g)"),
  g(P, "Milk, soya, non-dairy alternative to milk, unsweetened, fortified", "Soya drink, fortified", 200, "a glass (200 ml)"),
  g(A, "Beef, rump steak, grilled, lean only", "Beef rump steak, grilled, lean", 100, "100 g cooked"),
  g(A, "Chicken, breast, grilled without skin, meat only", "Chicken breast, grilled", 100, "100 g cooked"),
  g(A, "Turkey, breast, fillet, grilled, meat only", "Turkey breast, grilled", 100, "100 g cooked"),
  g(A, "Pork, loin chops, grilled, lean", "Pork loin chop, grilled, lean", 100, "100 g cooked"),
  g(A, "Lamb, leg joint, roasted, lean", "Lamb leg, roasted, lean", 100, "100 g cooked"),
  g(A, "Salmon, farmed, flesh only, baked", "Salmon, baked", 100, "100 g cooked"),
  g(A, "Mackerel, flesh only, grilled", "Mackerel, grilled", 100, "100 g cooked"),
  g(A, "Herring, flesh only, grilled", "Herring, grilled", 100, "100 g cooked"),
  g(A, "Trout, brown, steamed", "Trout, steamed", 100, "100 g cooked"),
  g(A, "Sardines, canned in olive oil, drained", "Sardines in olive oil, drained", 100, "100 g (1 small tin)"),
  g(A, "Sardines, canned in tomato sauce, whole contents", "Sardines in tomato sauce", 100, "100 g (1 small tin)"),
  g(A, "Cod, flesh only, baked", "Cod, baked", 100, "100 g cooked"),
  g(A, "Haddock, flesh only, grilled", "Haddock, grilled", 100, "100 g cooked"),
  g(A, "Tuna, canned in brine, drained", "Tuna in brine, drained", 100, "100 g (1 tin)"),
  g(A, "Prawns, king, purchased cooked", "King prawns, cooked", 100, "100 g"),
  g(A, "Mussels, purchased cooked", "Mussels, cooked", 100, "100 g"),
  g(A, "Oysters, raw", "Oysters", 100, "6 oysters (100 g)"),
  g(A, "Eggs, chicken, whole, boiled", "Eggs, boiled", 120, "2 eggs (120 g)"),
  g(A, "Milk, semi-skimmed, pasteurised, average", "Semi-skimmed milk", 200, "a glass (200 ml)"),
  g(A, "Cheese, Cheddar, English", "Cheddar cheese", 30, "a matchbox (30 g)"),
  g(A, "Cheese, Mozzarella, fresh", "Mozzarella", 30, "30 g"),
  g(A, "Cheese, cottage, plain", "Cottage cheese", 100, "100 g"),
  g(A, "Yogurt, whole milk, plain", "Plain yoghurt", 125, "a small pot (125 g)"),
];

const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;

/** One value per 100 g from a CoFID food for a guide key (macro or micronutrient). Unknown is undefined, never zero. */
export function per100(food, key) {
  const macro = { protein: "proteinG", carbohydrate: "carbsG", fat: "fatG", fibre: "fiberG" }[key];
  const v = macro ? food[macro] : food.micros?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** Looks each allowlist entry up by exact CoFID name. Throws listing every name that is missing, so a renamed food never silently drops out. */
export function resolveAllowlist(foods, allowlist = ALLOWLIST) {
  const byName = new Map(foods.map((f) => [f.name, f]));
  const missing = allowlist.filter((a) => !byName.has(a.name)).map((a) => a.name);
  if (missing.length) throw new Error(`Not in CoFID: ${missing.join("; ")}`);
  return allowlist.map((a) => ({ ...a, food: byName.get(a.name) }));
}

/**
 * The top foods for one key, per side, ranked by the amount in one typical portion. A food must list the nutrient (unknown is never zero) and give at least `minAmount`
 * in a portion, so a list never pads with foods that hardly contain it. Fat leaves out nothing here because the allowlist has no butter or lard.
 */
export function topSources(resolved, key, { limit = 6, decimals = 1, minAmount = 0 } = {}) {
  const out = { plant: [], animal: [] };
  for (const side of ["plant", "animal"]) {
    out[side] = resolved
      .filter((r) => r.side === side)
      .map((r) => {
        const v = per100(r.food, key);
        return v === undefined ? null : { name: r.label, portion: r.portion, amount: round((v * r.grams) / 100, decimals), foodId: null };
      })
      .filter((c) => c && c.amount > 0 && c.amount >= minAmount)
      .sort((x, y) => y.amount - x.amount)
      .slice(0, limit);
  }
  return out;
}

/** Number of decimals and the smallest useful amount per portion for each key. */
export const KEY_RULES = {
  protein: { decimals: 1, minAmount: 5 },
  carbohydrate: { decimals: 0, minAmount: 8 },
  fat: { decimals: 1, minAmount: 5 },
  fibre: { decimals: 1, minAmount: 2 },
  ironMg: { decimals: 1, minAmount: 1.5 },
  calciumMg: { decimals: 0, minAmount: 80 },
  magnesiumMg: { decimals: 0, minAmount: 40 },
  potassiumMg: { decimals: 0, minAmount: 300 },
  zincMg: { decimals: 1, minAmount: 1.5 },
  iodineUg: { decimals: 0, minAmount: 15 },
  seleniumUg: { decimals: 0, minAmount: 10 },
  vitaminAUg: { decimals: 0, minAmount: 100 },
  vitaminCMg: { decimals: 0, minAmount: 15 },
  vitaminDUg: { decimals: 1, minAmount: 0.5 },
  vitaminEMg: { decimals: 1, minAmount: 1 },
  vitaminKUg: { decimals: 0, minAmount: 15 },
  vitaminB12Ug: { decimals: 1, minAmount: 0.3 },
  folateUg: { decimals: 0, minAmount: 40 },
  omega3G: { decimals: 2, minAmount: 0.2 },
};

export function buildAllSources(foods, allowlist = ALLOWLIST) {
  const resolved = resolveAllowlist(foods, allowlist);
  const result = {};
  for (const [key, rule] of Object.entries(KEY_RULES)) result[key] = topSources(resolved, key, rule);
  return result;
}
