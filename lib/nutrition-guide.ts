// Nutrition guide content: what each macro, vitamin and mineral does, a typical adult reference amount, and how easy it is to get on a vegan diet. The food-source lists (plant and animal,
// with the amount in a typical portion) are generated from the published UK food table (McCance and Widdowson's CoFID 2021, Open Government Licence v3.0) by
// scripts/build-nutrition-guide-sources.mjs into lib/nutrition-guide-sources.json, so no food value is typed by hand or guessed.
//
// General guidance only. Reference amounts are typical adult values from UK and EU bodies (NHS, SACN, EFSA), not personal advice. Pregnancy, breastfeeding, illness and medication all
// change what a person needs, and the app says so next to every amount.
import sourcesJson from "./nutrition-guide-sources.json";
import { MICRONUTRIENTS, type MicroKey } from "./micronutrients";

export type GuideKey = "protein" | "carbohydrate" | "fat" | "fibre" | MicroKey;
export type GuideGroup = "macro" | "mineral" | "vitamin" | "fat";

/** How easy it is to reach a typical amount on a vegan diet. Never overstated: "plan" and "supplement" are said plainly. */
export type VeganEase = "easy" | "plan" | "supplement";

export interface GuideFood {
  /** Name as shown in the food library. */
  name: string;
  /** A typical portion in words and grams, for example "Lentils, cooked, 150 g". */
  portion: string;
  /** Amount of the nutrient in that portion, in the nutrient's unit. */
  amount: number;
  /** Food library id when the food exists there, so "log it" and "add to shopping list" use the same row. */
  foodId: string | null;
}

export interface GuideEntry {
  key: GuideKey;
  name: string;
  group: GuideGroup;
  unit: string;
  whatItDoes: string;
  /** Typical adult reference amount, in words. */
  reference: string;
  veganEase: VeganEase;
  /** Plain wording on getting it on a vegan diet, shown with the ease label. */
  veganNote: string;
  /** Other groups for whom this needs more attention, in plain words. */
  takeCare: string;
  plant: GuideFood[];
  animal: GuideFood[];
  /** Shown under a short or empty list so it is never read as "there is nothing". */
  listNote: string | null;
}

export const GUIDE_DISCLAIMER =
  "General guidance only. Amounts are typical adult values from UK and EU health bodies, not personal advice. If you have a health condition, are pregnant or breastfeeding, take medication or are coming back from an injury, check with your GP or a dietitian first.";

type Base = Omit<GuideEntry, "plant" | "animal" | "unit" | "listNote"> & { unit?: string };

const BASES: Base[] = [
  // Macros
  { key: "protein", name: "Protein", group: "macro", unit: "g", whatItDoes: "Builds and repairs muscle, skin and enzymes, and keeps you full. Training raises how much you benefit from it.", reference: "At least 0.8 g per kg of body weight a day; people who train regularly often aim for about 1.4 to 2.0 g per kg.", veganEase: "easy", veganNote: "Easy. Beans, lentils, tofu, tempeh, soya products, seitan, peas, oats, nuts and seeds all count. Eating a mix across the day covers every amino acid.", takeCare: "Older adults and anyone recovering from injury or illness often need the higher end." },
  { key: "carbohydrate", name: "Carbohydrate", group: "macro", unit: "g", whatItDoes: "Your main fuel for training and for the brain. Wholegrain and whole-food sources also bring fibre and many vitamins.", reference: "Roughly 45 to 60 per cent of energy for most adults; more on heavy training days.", veganEase: "easy", veganNote: "Easy. Oats, rice, potatoes, bread, pasta, fruit, beans and lentils.", takeCare: "People with diabetes should follow their own medical plan." },
  { key: "fat", name: "Fat", group: "macro", unit: "g", whatItDoes: "Needed for hormones, cell walls, and absorbing vitamins A, D, E and K. It is the most calorie-dense nutrient.", reference: "Roughly 20 to 35 per cent of energy, mostly unsaturated.", veganEase: "easy", veganNote: "Easy. Olive and rapeseed oil, nuts, seeds, avocado, tahini and soya.", takeCare: "Very low fat intakes make it harder to absorb fat-soluble vitamins." },
  { key: "fibre", name: "Fibre", group: "macro", unit: "g", whatItDoes: "Keeps digestion regular, helps manage cholesterol and blood sugar, and feeds gut bacteria.", reference: "About 30 g a day for adults.", veganEase: "easy", veganNote: "Easy, and vegan diets usually land above the average. Build up slowly and drink enough water if you are raising it.", takeCare: "A sudden big increase can cause bloating; go gradually." },
  // Minerals
  { key: "ironMg", name: "Iron", group: "mineral", whatItDoes: "Carries oxygen in the blood. Low iron means tiredness and poorer training.", reference: "About 8.7 mg a day for men and 14.8 mg for women aged 19 to 50 (UK).", veganEase: "easy", veganNote: "Easy to reach. Plant iron is absorbed less well than iron from meat, so aim a little higher, eat vitamin C foods (peppers, citrus, berries) with the meal, and keep tea and coffee away from it.", takeCare: "Women who menstruate, teenagers, pregnancy, and endurance athletes. Do not take iron supplements unless a doctor says you need them." },
  { key: "calciumMg", name: "Calcium", group: "mineral", whatItDoes: "Builds bones and teeth, and helps muscles and nerves work.", reference: "About 700 mg a day for adults (UK).", veganEase: "plan", veganNote: "Easy with a little planning: calcium-fortified plant drinks and yoghurts, calcium-set tofu, kale, pak choi, broccoli, tahini, almonds and fortified bread. Check the label says calcium.", takeCare: "Teenagers, women after the menopause, and over 50s." },
  { key: "magnesiumMg", name: "Magnesium", group: "mineral", whatItDoes: "Helps muscles relax and contract, energy release, and sleep.", reference: "About 300 mg a day for men and 270 mg for women (UK).", veganEase: "easy", veganNote: "Easy. Pumpkin seeds, nuts, oats, wholegrains, beans, leafy greens and dark chocolate are all high.", takeCare: "Heavy sweating and high alcohol intake lower levels." },
  { key: "potassiumMg", name: "Potassium", group: "mineral", whatItDoes: "Helps nerves and muscles work and balances salt and fluid in the body.", reference: "About 3,500 mg a day for adults (UK).", veganEase: "easy", veganNote: "Easy. Potatoes, sweet potatoes, bananas, beans, lentils, spinach and tomatoes.", takeCare: "People on certain blood pressure or kidney medicines should ask their doctor before changing intake." },
  { key: "zincMg", name: "Zinc", group: "mineral", whatItDoes: "Supports immune function, wound healing and hormone production.", reference: "About 9.5 mg a day for men and 7 mg for women (UK).", veganEase: "easy", veganNote: "Easy to reach. Plant zinc is absorbed less well, so soaking beans and grains, sourdough bread and eating plenty of pumpkin seeds, nuts, tofu and wholegrains helps.", takeCare: "Heavy sweating and low-protein diets can lower it." },
  { key: "iodineUg", name: "Iodine", group: "mineral", whatItDoes: "Makes thyroid hormones, which set how fast the body uses energy.", reference: "About 140 µg a day for adults (UK).", veganEase: "plan", veganNote: "Needs attention on a vegan diet because plant foods vary widely with the soil. Iodised salt (in small amounts), iodine-fortified plant drinks, and a multivitamin with iodine cover it. Seaweed varies a lot and kelp can give too much, so use it sparingly.", takeCare: "Pregnancy and breastfeeding raise needs. People with thyroid conditions should take advice." },
  { key: "seleniumUg", name: "Selenium", group: "mineral", whatItDoes: "Protects cells from damage and supports the thyroid and immune system.", reference: "About 75 µg a day for men and 60 µg for women (UK).", veganEase: "easy", veganNote: "Easy. One to two Brazil nuts a day is usually enough. Do not eat them by the handful, as too much selenium is harmful.", takeCare: "Soil selenium varies, so intakes vary by where food is grown." },
  // Vitamins
  { key: "vitaminAUg", name: "Vitamin A", group: "vitamin", whatItDoes: "Supports vision, skin and immunity.", reference: "About 700 µg a day for men and 600 µg for women (UK).", veganEase: "easy", veganNote: "Easy. Vegan diets get it as beta-carotene from carrots, sweet potato, pumpkin, spinach, kale and red peppers, which the body converts.", takeCare: "Avoid vitamin A supplements and liver in pregnancy unless advised." },
  { key: "vitaminCMg", name: "Vitamin C", group: "vitamin", whatItDoes: "Helps wound healing and immunity, and improves iron absorption from plant foods.", reference: "About 40 mg a day for adults (UK).", veganEase: "easy", veganNote: "Easy. Peppers, citrus, kiwi, berries, broccoli and potatoes.", takeCare: "Smokers need more." },
  { key: "vitaminDUg", name: "Vitamin D", group: "vitamin", whatItDoes: "Helps the body absorb calcium and supports bones, muscles and immunity.", reference: "About 10 µg a day is the commonly advised amount, and in Ireland and the UK most people cannot make enough from sunlight between October and March.", veganEase: "supplement", veganNote: "Hard from food for everyone, vegan or not, in the Irish winter. Fortified plant drinks, cereals and spreads help; most people rely on a vitamin D supplement (D2, or vegan D3 from lichen) from autumn to spring.", takeCare: "Older adults, people with darker skin, and anyone who is indoors most of the day." },
  { key: "vitaminEMg", name: "Vitamin E", group: "vitamin", whatItDoes: "An antioxidant that protects cell walls.", reference: "About 4 mg a day for men and 3 mg for women (UK safe intake).", veganEase: "easy", veganNote: "Easy. Sunflower seeds, almonds, hazelnuts, wheat germ, and vegetable oils such as sunflower and rapeseed.", takeCare: "Very low fat diets can make it hard to get enough." },
  { key: "vitaminKUg", name: "Vitamin K", group: "vitamin", whatItDoes: "Needed for blood clotting and bone health.", reference: "About 1 µg per kg of body weight a day (UK).", veganEase: "easy", veganNote: "Easy. Kale, spinach, broccoli, cabbage, sprouts and herbs are very high.", takeCare: "People on blood thinners such as warfarin must keep their intake steady and follow their doctor's advice." },
  { key: "vitaminB12Ug", name: "Vitamin B12", group: "vitamin", whatItDoes: "Needed for nerves, red blood cells and DNA. A shortage can cause tiredness and, over time, nerve damage.", reference: "About 1.5 µg a day for adults (UK).", veganEase: "supplement", veganNote: "Plants do not contain a reliable source of B12. On a vegan diet it is simple but not optional: use fortified foods every day (fortified nutritional yeast, plant drinks, cereals, yeast extract) or a B12 supplement or multivitamin. Check the label says B12, because plain nutritional yeast has none.", takeCare: "Everyone following a vegan diet, people over 50, and people on some diabetes or reflux medicines." },
  { key: "folateUg", name: "Folate", group: "vitamin", whatItDoes: "Needed to make new cells and DNA. Important before and during pregnancy.", reference: "About 200 µg a day for adults (UK). Anyone trying to conceive or in early pregnancy is advised to take a 400 µg supplement.", veganEase: "easy", veganNote: "Easy. Lentils, chickpeas, beans, leafy greens, asparagus, broccoli and fortified breakfast cereals.", takeCare: "Pregnancy planning and pregnancy." },
  // Omega-3
  { key: "omega3G", name: "Omega-3", group: "fat", whatItDoes: "Supports heart, brain and joint health. The long-chain forms (EPA and DHA) do most of the work.", reference: "About 250 mg of EPA plus DHA a day (EFSA), which two fish portions a week usually provide, one of them oily.", veganEase: "plan", veganNote: "Easy to get the plant form (ALA) from ground flax seeds, chia, hemp seeds and walnuts. The body converts only a small share of ALA to EPA and DHA, so people who want those directly can use an algae-oil supplement, which is vegan.", takeCare: "Pregnancy and breastfeeding: ask your GP or dietitian about DHA." },
];

type SourceFile = Partial<Record<GuideKey, { plant?: GuideFood[]; animal?: GuideFood[] }>>;
const SOURCES = sourcesJson as unknown as { version?: number; credit?: string; foods?: SourceFile };

const microUnit = (key: GuideKey): string => MICRONUTRIENTS.find((m) => m.key === key)?.unit ?? "g";

/** The full guide, with the generated food lists merged in. A nutrient with no generated list yet has empty lists (the app shows "Food list coming soon"), never invented foods. */
export function buildGuide(): GuideEntry[] {
  return BASES.map((b) => {
    const src = SOURCES.foods?.[b.key];
    const plant = src?.plant ?? [];
    const animal = src?.animal ?? [];
    const listNote =
      plant.length < 3 && b.veganEase !== "easy"
        ? "The UK food table lists few reliable plant figures for this one, so the list is short. Read the note above for what works on a vegan diet."
        : plant.length === 0 || animal.length === 0
          ? "Nothing in the everyday foods we list reaches a useful amount for this one."
          : null;
    return { ...b, unit: b.unit ?? microUnit(b.key), plant, animal, listNote };
  });
}

export function findGuideEntry(key: string): GuideEntry | undefined {
  return buildGuide().find((e) => e.key === key);
}

export const GUIDE_CREDIT =
  SOURCES.credit ?? "Food values: McCance and Widdowson's Composition of Foods Integrated Dataset (CoFID) 2021, UK Health Security Agency, Open Government Licence v3.0.";
