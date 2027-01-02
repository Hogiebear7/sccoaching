# Nutrition guide (server side), January 2027

What it is: a read-only guide for members covering protein, carbohydrate, fat, fibre, seven minerals, seven vitamins and omega-3. Each entry says what it does, a typical adult amount (UK/EU bodies), how easy it is on a vegan diet (easy / needs a little planning / needs a fortified food or supplement), and plant and animal food sources side by side with the amount in a typical portion.

- Route: `GET /api/mobile/nutrition/guide` (signed-in member, tenant lock applies, touches no member data).
- Content: `lib/nutrition-guide.ts`. Food lists: `lib/nutrition-guide-sources.json`, generated, never typed by hand.
- Regenerate: `node scripts/build-nutrition-guide-sources.mjs --cofid path/to/McCance_Widdowsons_Composition_of_Foods_Integrated_Dataset_2021..xlsx` (public UKHSA workbook, Open Government Licence v3.0; it is not stored in the repo).
- Foods shown are a hand-picked list of everyday whole foods (`ALLOWLIST` in `scripts/lib/nutrition-guide-sources.mjs`); the generator stops if a name is missing from CoFID. Offal, seaweed, herbs and spices are left out on purpose. Flax, chia, hemp and nutritional yeast are not in CoFID, so no figures are shown for them; the vegan notes mention them in words only.
- Every page carries: "General guidance only..." (pregnancy, breastfeeding, conditions, medication: GP or dietitian).

Not done yet (next PRs): mobile screens, "add to shopping list" from a nutrient page, "meals high in this" (meal-suggest focus nutrient and plant-first), "Add ingredients to shopping list" and "Save meal" on every meal idea.

Going live: server PR only; needs the owner's backup MATCH line and "merge it". No datastore change.
