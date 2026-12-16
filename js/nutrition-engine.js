/* ============================================================================
   FYN Clinical Nutrition Engine
   - Curated IFCT 2017 (ICMR-NIN) + HealthifyMe + USDA SR Legacy Per-100g DB
   - Live Internet Fallback (USDA FoodData Central + OpenFoodFacts)
   - Clause-Isolated, Negation-Safe & Composite-Dish Recipe Parser
   - Medical Standard Dynamic Macro & Micronutrient Target Calculator
   ============================================================================ */

(function (global) {
  'use strict';

  const FYN_CLINICAL_FOODS = [
    // --- Dairy & Indian Proteins ---
    {
      id: 'paneer', name: 'Paneer (Fresh)', category: 'Protein & Dairy',
      kw: ['low fat paneer', 'low-fat paneer', 'fresh paneer', 'raw paneer', 'paneer', 'panner', 'paner', 'cottage cheese'],
      unitG: { g: 1, pcs: 30, cube: 15, cup: 150, katori: 150, serving: 100 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 265, p: 18.3, c: 3.0, f: 20.8, fib: 0.0, na: 22, k: 130, ca: 480, phos: 330, fe: 0.2, mg: 22, zn: 2.7, chol: 60, b12: 0.8, vitd: 10, sat: 13.0, unsat: 7.8, omega3: 0.1 }
    },
    {
      id: 'chaas', name: 'Homemade Chaas (Buttermilk)', category: 'Protein & Dairy',
      kw: ['homemade chaas', 'spiced chaas', 'masala chaas', 'chaas', 'chhaas', 'chach', 'buttermilk', 'mattha'],
      unitG: { ml: 1, g: 1, glass: 250, cup: 240, serving: 200 }, defaultQty: 200, defaultUnit: 'ml',
      per100: { cal: 20, p: 1.1, c: 1.6, f: 0.9, fib: 0.0, na: 85, k: 75, ca: 52, phos: 40, fe: 0.05, mg: 6, zn: 0.2, chol: 4, b12: 0.15, vitd: 1, sat: 0.55, unsat: 0.35, omega3: 0.01 }
    },
    {
      id: 'skyr', name: 'Skyr / High-Protein Yogurt', category: 'Protein & Dairy',
      kw: ['non-fat icelandic yogurt', 'icelandic yogurt', 'icelandic skyr', 'milky mist skyr', 'skyr yogurt', 'skyr yoghurt', 'skyr curd', 'skyr', 'skir'],
      unitG: { g: 1, ml: 1, cup: 240, bowl: 150, tbsp: 15, serving: 150 }, defaultQty: 150, defaultUnit: 'g',
      per100: { cal: 63, p: 11.0, c: 4.0, f: 0.2, fib: 0.0, na: 45, k: 150, ca: 110, phos: 150, fe: 0.1, mg: 11, zn: 0.5, chol: 5, b12: 0.5, vitd: 0, sat: 0.1, unsat: 0.1, omega3: 0.0 }
    },
    {
      id: 'greek_yogurt', name: 'Greek Yogurt / Hung Curd', category: 'Protein & Dairy',
      kw: ['greek yogurt', 'greek yoghurt', 'greek dahi', 'hung curd', 'strained yogurt', 'chakka dahi'],
      unitG: { g: 1, ml: 1, cup: 240, bowl: 150, tbsp: 15, serving: 150 }, defaultQty: 150, defaultUnit: 'g',
      per100: { cal: 97, p: 10.0, c: 4.0, f: 4.5, fib: 0.0, na: 40, k: 141, ca: 115, phos: 135, fe: 0.1, mg: 11, zn: 0.52, chol: 15, b12: 0.5, vitd: 2, sat: 2.8, unsat: 1.4, omega3: 0.02 }
    },
    {
      id: 'curd', name: 'Curd / Dahi', category: 'Protein & Dairy',
      kw: ['plain curd', 'homemade curd', 'curd', 'dahi', 'yogurt', 'yoghurt'],
      unitG: { g: 1, ml: 1, katori: 150, bowl: 150, cup: 240, tbsp: 15, tsp: 5 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 60, p: 3.5, c: 4.5, f: 3.0, fib: 0.0, na: 46, k: 155, ca: 149, phos: 93, fe: 0.1, mg: 12, zn: 0.59, chol: 13, b12: 0.4, vitd: 2, sat: 1.9, unsat: 1.0, omega3: 0.02 }
    },
    {
      id: 'toned_milk', name: 'Toned Milk (3% Fat)', category: 'Protein & Dairy',
      kw: ['double toned milk', 'amul taaza', 'amul toned milk', 'toned milk', 'low fat milk', 'skim milk', 'slim milk'],
      unitG: { ml: 1, g: 1, glass: 250, cup: 240, tbsp: 15, tsp: 5 }, defaultQty: 150, defaultUnit: 'ml',
      per100: { cal: 59, p: 3.0, c: 4.8, f: 3.0, fib: 0.0, na: 44, k: 145, ca: 120, phos: 93, fe: 0.03, mg: 11, zn: 0.4, chol: 10, b12: 0.45, vitd: 40, sat: 1.9, unsat: 1.0, omega3: 0.03 }
    },
    {
      id: 'full_cream_milk', name: 'Full-Cream Milk', category: 'Protein & Dairy',
      kw: ['full cream milk', 'full-cream milk', 'amul gold', 'buffalo milk'],
      unitG: { ml: 1, g: 1, glass: 250, cup: 240, tbsp: 15, tsp: 5 }, defaultQty: 150, defaultUnit: 'ml',
      per100: { cal: 87, p: 3.4, c: 4.9, f: 6.0, fib: 0.0, na: 44, k: 143, ca: 122, phos: 95, fe: 0.03, mg: 11, zn: 0.4, chol: 18, b12: 0.45, vitd: 40, sat: 3.8, unsat: 1.9, omega3: 0.04 }
    },
    {
      id: 'milk', name: 'Whole / Cow Milk', category: 'Protein & Dairy',
      kw: ['cow milk', 'whole milk', 'milk', 'doodh'],
      unitG: { ml: 1, g: 1, glass: 250, cup: 240, tbsp: 15, tsp: 5 }, defaultQty: 150, defaultUnit: 'ml',
      per100: { cal: 65, p: 3.3, c: 4.8, f: 3.6, fib: 0.0, na: 44, k: 143, ca: 120, phos: 93, fe: 0.03, mg: 11, zn: 0.4, chol: 12, b12: 0.45, vitd: 40, sat: 2.1, unsat: 1.2, omega3: 0.03 }
    },
    {
      id: 'whey', name: 'Avvatar Original Whey Protein', category: 'Supplements',
      kw: ['avvatar original whey', 'avvatar whey', 'avvatar', 'whey protein', 'protein powder', 'protein shake', 'whey'],
      unitG: { g: 1, scoop: 35, serving: 35, tbsp: 10 }, defaultQty: 1, defaultUnit: 'scoop',
      per100: { cal: 408, p: 80.0, c: 8.6, f: 6.0, fib: 0.0, na: 214, k: 400, ca: 486, phos: 314, fe: 0.85, mg: 71, zn: 1.14, chol: 16, b12: 3.4, vitd: 0, sat: 3.7, unsat: 2.3, omega3: 0.0 }
    },
    {
      id: 'mozzarella', name: 'Mozzarella / Cheese', category: 'Protein & Dairy',
      kw: ['mozzarella cheese', 'cheddar cheese', 'mozzarella', 'cheese'],
      unitG: { g: 1, slice: 20, cube: 20, tbsp: 8 }, defaultQty: 30, defaultUnit: 'g',
      per100: { cal: 280, p: 22.0, c: 2.2, f: 20.0, fib: 0.0, na: 627, k: 76, ca: 505, phos: 354, fe: 0.4, mg: 20, zn: 2.9, chol: 79, b12: 2.2, vitd: 16, sat: 13.0, unsat: 6.5, omega3: 0.1 }
    },

    // --- Eggs, Poultry & Meat ---
    {
      id: 'egg_white', name: 'Egg Whites', category: 'Eggs & Poultry',
      kw: ['boiled egg white', 'boiled egg whites', 'egg whites', 'egg white'],
      unitG: { g: 1, pcs: 33, piece: 33, egg: 33, large: 33 }, defaultQty: 2, defaultUnit: 'pcs',
      per100: { cal: 52, p: 10.9, c: 0.7, f: 0.2, fib: 0.0, na: 166, k: 163, ca: 7, phos: 15, fe: 0.08, mg: 11, zn: 0.03, chol: 0, b12: 0.09, vitd: 0, sat: 0.0, unsat: 0.1, omega3: 0.0 }
    },
    {
      id: 'whole_egg', name: 'Whole Eggs', category: 'Eggs & Poultry',
      kw: ['boiled whole egg', 'boiled whole eggs', 'boiled eggs', 'boiled egg', 'whole eggs', 'whole egg', 'eggs', 'egg', 'anda'],
      unitG: { g: 1, pcs: 50, piece: 50, egg: 50, large: 50, medium: 44 }, defaultQty: 2, defaultUnit: 'pcs',
      per100: { cal: 147, p: 12.6, c: 0.8, f: 9.9, fib: 0.0, na: 142, k: 138, ca: 56, phos: 198, fe: 1.75, mg: 12, zn: 1.29, chol: 372, b12: 1.1, vitd: 82, sat: 3.1, unsat: 6.2, omega3: 0.08 }
    },
    {
      id: 'chicken_thigh_cooked', name: 'Chicken Thigh (Boneless, Cooked)', category: 'Eggs & Poultry',
      canonicalKey: 'chicken_thigh_boneless_cooked',
      kw: ['cooked chicken thigh', 'grilled chicken thigh', 'roasted chicken thigh', 'air-fried chicken thigh'],
      unitG: { g: 1, pcs: 100, piece: 100, serving: 100 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 195, p: 25.0, c: 0.0, f: 10.2, fib: 0.0, na: 92, k: 250, ca: 12, phos: 195, fe: 1.0, mg: 25, zn: 2.1, chol: 95, b12: 0.45, vitd: 5, sat: 2.8, unsat: 6.5, omega3: 0.05 }
    },
    {
      id: 'chicken_thigh', name: 'Chicken Thigh (Boneless, Skinless, Raw)', category: 'Eggs & Poultry',
      canonicalKey: 'chicken_thigh_boneless_raw',
      kw: ['raw boneless skinless chicken thigh', 'boneless skinless chicken thigh', 'boneless chicken thigh', 'chicken thigh', 'chicken thighs', 'chicken tikka', 'garlic tikka'],
      unitG: { g: 1, pcs: 120, piece: 120, serving: 100 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 144, p: 19.6, c: 0.0, f: 7.1, fib: 0.0, na: 84, k: 240, ca: 10, phos: 180, fe: 0.9, mg: 23, zn: 1.9, chol: 83, b12: 0.4, vitd: 5, sat: 1.9, unsat: 4.5, omega3: 0.04 }
    },
    {
      id: 'chicken_raw', name: 'Chicken Breast (Raw)', category: 'Eggs & Poultry',
      canonicalKey: 'chicken_breast_raw',
      kw: ['raw chicken breast', 'raw boneless chicken breast', 'marinated chicken breast', 'raw chicken'],
      unitG: { g: 1, pcs: 150, piece: 150, serving: 100 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 120, p: 22.5, c: 0.0, f: 2.6, fib: 0.0, na: 65, k: 250, ca: 12, phos: 210, fe: 0.9, mg: 27, zn: 0.9, chol: 73, b12: 0.3, vitd: 5, sat: 0.7, unsat: 1.6, omega3: 0.04 }
    },
    {
      id: 'chicken', name: 'Chicken Breast (Cooked)', category: 'Eggs & Poultry',
      canonicalKey: 'chicken_breast_cooked',
      kw: ['cooked boneless chicken breast', 'cooked chicken breast', 'chicken breast', 'grilled chicken', 'boiled chicken', 'air-fried boneless chicken breast', 'chicken', 'murgh'],
      unitG: { g: 1, pcs: 150, piece: 150, serving: 100 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 165, p: 31.0, c: 0.0, f: 3.6, fib: 0.0, na: 74, k: 256, ca: 15, phos: 228, fe: 1.04, mg: 29, zn: 1.0, chol: 85, b12: 0.34, vitd: 5, sat: 1.0, unsat: 2.3, omega3: 0.05 }
    },

    // --- Indian Grains, Breads & Legumes ---
    {
      id: 'roti', name: 'Whole Wheat Chapati / Roti', category: 'Grains & Breads',
      kw: ['whole wheat chapati', 'whole-wheat chapati', 'wheat chapati', 'wheat roti', 'whole wheat roti', 'chapatti', 'chapati', 'phulka', 'fulka', 'roti'],
      unitG: { g: 1, pcs: 30, piece: 30, chapati: 30, roti: 30, medium: 35, small: 25, large: 45 }, defaultQty: 1, defaultUnit: 'pcs',
      per100: { cal: 297, p: 9.8, c: 59.5, f: 1.5, fib: 7.2, na: 320, k: 220, ca: 28, phos: 195, fe: 3.1, mg: 68, zn: 1.6, chol: 0, b12: 0, vitd: 0, sat: 0.3, unsat: 1.0, omega3: 0.04 }
    },
    {
      id: 'rice', name: 'Cooked Rice', category: 'Grains & Breads',
      kw: ['brown rice', 'steamed rice', 'boiled rice', 'white rice', 'basmati rice', 'rice', 'chawal'],
      unitG: { g: 1, katori: 150, bowl: 150, cup: 160, serving: 150 }, defaultQty: 150, defaultUnit: 'g',
      per100: { cal: 130, p: 2.7, c: 28.0, f: 0.3, fib: 0.4, na: 1, k: 35, ca: 10, phos: 43, fe: 0.2, mg: 12, zn: 0.49, chol: 0, b12: 0, vitd: 0, sat: 0.1, unsat: 0.15, omega3: 0.01 }
    },
    {
      id: 'oats', name: 'Rolled Oats (Dry)', category: 'Grains & Breads',
      kw: ['rolled oats', 'oatmeal', 'oats'],
      unitG: { g: 1, cup: 80, tbsp: 10, serving: 40 }, defaultQty: 40, defaultUnit: 'g',
      per100: { cal: 375, p: 13.0, c: 67.0, f: 7.0, fib: 10.1, na: 2, k: 362, ca: 54, phos: 410, fe: 4.72, mg: 138, zn: 3.64, chol: 0, b12: 0, vitd: 0, sat: 1.2, unsat: 5.1, omega3: 0.11 }
    },
    {
      id: 'hp_bread', name: 'High-Protein Bread', category: 'Grains & Breads',
      kw: ['high-protein bread', 'high protein bread', 'protein bread'],
      unitG: { g: 1, slice: 40, pcs: 40 }, defaultQty: 1, defaultUnit: 'slice',
      per100: { cal: 275, p: 25.0, c: 30.0, f: 5.0, fib: 8.8, na: 420, k: 240, ca: 85, phos: 210, fe: 3.5, mg: 65, zn: 1.8, chol: 0, b12: 0, vitd: 0, sat: 0.8, unsat: 3.8, omega3: 0.5 }
    },
    {
      id: 'bread', name: 'Whole Wheat Bread', category: 'Grains & Breads',
      kw: ['whole-wheat bread', 'whole wheat bread', 'brown bread', 'sourdough', 'bread', 'toast'],
      unitG: { g: 1, slice: 30, pcs: 30 }, defaultQty: 1, defaultUnit: 'slice',
      per100: { cal: 250, p: 8.5, c: 46.0, f: 3.2, fib: 5.0, na: 450, k: 180, ca: 75, phos: 130, fe: 2.5, mg: 48, zn: 1.1, chol: 0, b12: 0, vitd: 0, sat: 0.6, unsat: 2.2, omega3: 0.08 }
    },
    {
      id: 'protein_chef_bread', name: 'Protein Chef 5 Superfoods Bread', category: 'Grains & Breads',
      canonicalKey: 'protein_chef_5_superfoods_bread',
      kw: ['protein chef 5 superfoods bread', 'protein chef bread', '5 superfoods bread', 'protein chef'],
      unitG: { g: 1, slice: 36, pcs: 36 }, defaultQty: 108, defaultUnit: 'g',
      per100: { cal: 268, p: 24.5, c: 37.0, f: 4.2, fib: 7.4, na: 420, k: 240, ca: 95, phos: 180, fe: 3.2, mg: 65, zn: 1.5, chol: 0, b12: 0, vitd: 0, sat: 0.7, unsat: 3.1, omega3: 0.4 }
    },
    {
      id: 'makki_atta', name: 'Makki Ka Atta (Maize Flour)', category: 'Grains & Breads',
      canonicalKey: 'cornflour_makki_atta',
      kw: ['makki ka atta', 'makki atta', 'makki flour', 'maize flour', 'cornmeal'],
      unitG: { g: 1, tbsp: 8, tsp: 3 }, defaultQty: 15, defaultUnit: 'g',
      per100: { cal: 365, p: 4.0, c: 82.0, f: 1.5, fib: 3.5, na: 12, k: 220, ca: 10, phos: 150, fe: 2.0, mg: 85, zn: 1.2, chol: 0, b12: 0, vitd: 0, sat: 0.2, unsat: 1.1, omega3: 0.02 }
    },
    {
      id: 'cornflour', name: 'Cornflour / Cornstarch', category: 'Grains & Breads',
      kw: ['cornstarch', 'corn starch', 'cornflour', 'corn flour', 'arrowroot'],
      unitG: { g: 1, tbsp: 8, tsp: 3 }, defaultQty: 15, defaultUnit: 'g',
      per100: { cal: 381, p: 0.3, c: 91.3, f: 0.1, fib: 0.9, na: 9, k: 3, ca: 2, phos: 13, fe: 0.47, mg: 3, zn: 0.06, chol: 0, b12: 0, vitd: 0, sat: 0.01, unsat: 0.05, omega3: 0.0 }
    },
    {
      id: 'besan', name: 'Besan (Gram Flour)', category: 'Grains & Breads',
      kw: ['besan', 'gram flour', 'chickpea flour'],
      unitG: { g: 1, tbsp: 8, tsp: 3, katori: 100 }, defaultQty: 30, defaultUnit: 'g',
      per100: { cal: 387, p: 22.4, c: 57.8, f: 6.7, fib: 10.8, na: 64, k: 846, ca: 45, phos: 318, fe: 4.86, mg: 166, zn: 2.81, chol: 0, b12: 0, vitd: 0, sat: 0.7, unsat: 5.5, omega3: 0.1 }
    },
    {
      id: 'maida', name: 'Refined Wheat Flour / Maida', category: 'Grains & Breads',
      kw: ['all purpose flour', 'all-purpose flour', 'wheat flour', 'maida', 'atta'],
      unitG: { g: 1, tbsp: 8, tsp: 3, cup: 120 }, defaultQty: 30, defaultUnit: 'g',
      per100: { cal: 364, p: 10.3, c: 76.3, f: 1.0, fib: 2.7, na: 2, k: 107, ca: 15, phos: 108, fe: 1.17, mg: 22, zn: 0.7, chol: 0, b12: 0, vitd: 0, sat: 0.15, unsat: 0.65, omega3: 0.02 }
    },
    {
      id: 'quinoa', name: 'Cooked Quinoa', category: 'Grains & Breads',
      kw: ['cooked quinoa', 'quinoa'],
      unitG: { g: 1, cup: 185, bowl: 150 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 120, p: 4.4, c: 21.3, f: 1.9, fib: 2.8, na: 7, k: 172, ca: 17, phos: 152, fe: 1.49, mg: 64, zn: 1.09, chol: 0, b12: 0, vitd: 0, sat: 0.2, unsat: 1.5, omega3: 0.08 }
    },
    {
      id: 'soya', name: 'Soya Chunks (Boiled)', category: 'Legumes & Plant Protein',
      canonicalKey: 'soya_chunks_boiled',
      kw: ['soya chunks (boiled)', 'soya chunks boiled', 'boiled soya chunks', 'soaked soya chunks', 'cooked soya chunks', 'boiled soy chunks', 'soya boiled'],
      unitG: { g: 1, cup: 100, bowl: 100 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 115, p: 17.3, c: 6.7, f: 0.2, fib: 4.3, na: 12, k: 560, ca: 115, phos: 215, fe: 6.7, mg: 95, zn: 1.8, chol: 0, b12: 0, vitd: 0, sat: 0.04, unsat: 0.14, omega3: 0.02 }
    },
    {
      id: 'soya_dry', name: 'Soya Chunks (Dry)', category: 'Legumes & Plant Protein',
      canonicalKey: 'soya_chunks_dry',
      kw: ['dry soya chunks', 'soya chunks dry', 'raw soya chunks', 'soya chunks', 'soya chunk', 'soy chunks', 'soy chunk', 'nutrela', 'soya'],
      unitG: { g: 1, cup: 50, bowl: 50 }, defaultQty: 50, defaultUnit: 'g',
      per100: { cal: 345, p: 52.0, c: 20.0, f: 0.5, fib: 13.0, na: 36, k: 1680, ca: 345, phos: 645, fe: 20.0, mg: 285, zn: 5.4, chol: 0, b12: 0, vitd: 0, sat: 0.1, unsat: 0.4, omega3: 0.05 }
    },
    {
      id: 'tofu', name: 'Tofu (Firm / Silken)', category: 'Legumes & Plant Protein',
      kw: ['silken tofu', 'tofu'],
      unitG: { g: 1, pcs: 100, bowl: 100 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 95, p: 10.0, c: 2.0, f: 5.0, fib: 0.8, na: 10, k: 145, ca: 220, phos: 125, fe: 2.1, mg: 38, zn: 1.0, chol: 0, b12: 0, vitd: 0, sat: 0.7, unsat: 4.1, omega3: 0.3 }
    },
    {
      id: 'dal', name: 'Cooked Dal / Lentils', category: 'Legumes & Plant Protein',
      kw: ['moong dal', 'toor dal', 'arhar dal', 'masoor dal', 'dal tadka', 'yellow dal', 'lentils', 'lentil', 'dal'],
      unitG: { g: 1, katori: 150, bowl: 150, cup: 180 }, defaultQty: 150, defaultUnit: 'g',
      per100: { cal: 102, p: 6.0, c: 15.2, f: 1.8, fib: 3.1, na: 145, k: 245, ca: 24, phos: 95, fe: 1.8, mg: 32, zn: 0.9, chol: 0, b12: 0, vitd: 0, sat: 0.4, unsat: 1.2, omega3: 0.05 }
    },
    {
      id: 'rajma', name: 'Rajma Curry (Kidney Beans)', category: 'Legumes & Plant Protein',
      kw: ['rajma masala', 'boiled rajma', 'kidney beans', 'rajma'],
      unitG: { g: 1, katori: 150, bowl: 150 }, defaultQty: 150, defaultUnit: 'g',
      per100: { cal: 138, p: 7.4, c: 20.5, f: 2.9, fib: 5.8, na: 195, k: 340, ca: 42, phos: 125, fe: 2.4, mg: 41, zn: 1.0, chol: 0, b12: 0, vitd: 0, sat: 0.5, unsat: 2.2, omega3: 0.1 }
    },
    {
      id: 'chole', name: 'Chana / Chickpeas (Cooked)', category: 'Legumes & Plant Protein',
      kw: ['chana masala', 'boiled chickpeas', 'chickpeas', 'safed chana', 'chole', 'chana'],
      unitG: { g: 1, katori: 150, bowl: 150 }, defaultQty: 150, defaultUnit: 'g',
      per100: { cal: 156, p: 7.8, c: 24.0, f: 3.4, fib: 6.2, na: 210, k: 270, ca: 46, phos: 142, fe: 2.5, mg: 44, zn: 1.3, chol: 0, b12: 0, vitd: 0, sat: 0.5, unsat: 2.7, omega3: 0.06 }
    },

    // --- Cooking Fats & Oils ---
    {
      id: 'ghee', name: 'Desi Ghee', category: 'Fats & Oils',
      kw: ['desi ghee', 'cow ghee', 'pure ghee', 'deshi ghee', 'ghee'],
      unitG: { g: 1, tsp: 5, tbsp: 14 }, defaultQty: 5, defaultUnit: 'g',
      per100: { cal: 900, p: 0.0, c: 0.0, f: 99.8, fib: 0.0, na: 0, k: 0, ca: 4, phos: 0, fe: 0, mg: 0, zn: 0, chol: 256, b12: 0, vitd: 25, sat: 61.9, unsat: 32.4, omega3: 1.4 }
    },
    {
      id: 'mustard_oil', name: 'Mustard Oil / Cooking Oil', category: 'Fats & Oils',
      kw: ['mustard oil', 'sarso oil', 'olive oil', 'coconut oil', 'cooking oil', 'oil', 'butter'],
      unitG: { g: 1, ml: 0.92, tsp: 4.5, tbsp: 13.5 }, defaultQty: 5, defaultUnit: 'g',
      per100: { cal: 884, p: 0.0, c: 0.0, f: 100.0, fib: 0.0, na: 0, k: 0, ca: 0, phos: 0, fe: 0, mg: 0, zn: 0, chol: 0, b12: 0, vitd: 0, sat: 11.6, unsat: 82.0, omega3: 5.9 }
    },

    // --- Indian & Global Vegetables (Exact per-100g USDA/IFCT) ---
    {
      id: 'potato', name: 'Potato (Boiled / Cooked)', category: 'Vegetables',
      kw: ['boiled potato', 'potatoes', 'potato', 'aloo'],
      unitG: { g: 1, medium: 150, pcs: 150, small: 100 }, defaultQty: 50, defaultUnit: 'g',
      per100: { cal: 87, p: 1.9, c: 20.1, f: 0.1, fib: 1.8, na: 4, k: 379, ca: 5, phos: 44, fe: 0.31, mg: 22, zn: 0.3, chol: 0, b12: 0, vitd: 0, sat: 0.03, unsat: 0.05, omega3: 0.01 }
    },
    {
      id: 'sweet_potato', name: 'Sweet Potato', category: 'Vegetables',
      kw: ['sweet potato', 'shakarkandi'],
      unitG: { g: 1, medium: 130, pcs: 130 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 86, p: 1.6, c: 20.1, f: 0.1, fib: 3.0, na: 55, k: 337, ca: 30, phos: 47, fe: 0.61, mg: 25, zn: 0.3, chol: 0, b12: 0, vitd: 0, sat: 0.02, unsat: 0.04, omega3: 0.0 }
    },
    {
      id: 'carrot', name: 'Carrot (Gajar)', category: 'Vegetables',
      kw: ['carrots', 'carrot', 'gajar'],
      unitG: { g: 1, medium: 60, pcs: 60 }, defaultQty: 50, defaultUnit: 'g',
      per100: { cal: 41, p: 0.9, c: 9.6, f: 0.2, fib: 2.8, na: 69, k: 320, ca: 33, phos: 35, fe: 0.3, mg: 12, zn: 0.24, chol: 0, b12: 0, vitd: 0, sat: 0.04, unsat: 0.13, omega3: 0.0 }
    },
    {
      id: 'peas', name: 'Green Peas (Matar)', category: 'Vegetables',
      kw: ['green peas', 'green pea', 'peas', 'pea', 'matar'],
      unitG: { g: 1, tsp: 5, tbsp: 12, cup: 145, bowl: 100, pcs: 1 }, defaultQty: 30, defaultUnit: 'g',
      per100: { cal: 81, p: 5.4, c: 14.5, f: 0.4, fib: 5.7, na: 5, k: 244, ca: 25, phos: 108, fe: 1.47, mg: 33, zn: 1.24, chol: 0, b12: 0, vitd: 0, sat: 0.07, unsat: 0.22, omega3: 0.04 }
    },
    {
      id: 'cauliflower', name: 'Cauliflower (Gobi)', category: 'Vegetables',
      kw: ['cauliflower', 'cauli flower', 'gobhi', 'gobi'],
      unitG: { g: 1, pcs: 25, floret: 25, cup: 107 }, defaultQty: 50, defaultUnit: 'g',
      per100: { cal: 25, p: 1.9, c: 5.0, f: 0.3, fib: 2.0, na: 30, k: 299, ca: 22, phos: 44, fe: 0.42, mg: 15, zn: 0.27, chol: 0, b12: 0, vitd: 0, sat: 0.13, unsat: 0.15, omega3: 0.04 }
    },
    {
      id: 'capsicum', name: 'Capsicum (Bell Pepper)', category: 'Vegetables',
      kw: ['bell pepper', 'bell peppers', 'capsicum', 'shimla mirch'],
      unitG: { g: 1, pcs: 110, medium: 110 }, defaultQty: 40, defaultUnit: 'g',
      per100: { cal: 26, p: 1.0, c: 6.0, f: 0.3, fib: 2.0, na: 3, k: 211, ca: 10, phos: 26, fe: 0.43, mg: 12, zn: 0.25, chol: 0, b12: 0, vitd: 0, sat: 0.06, unsat: 0.16, omega3: 0.03 }
    },
    {
      id: 'radish', name: 'White Radish (Mooli)', category: 'Vegetables',
      kw: ['raw white radish', 'white radish', 'radish', 'mooli', 'daikon'],
      unitG: { g: 1, pcs: 120, slice: 10 }, defaultQty: 50, defaultUnit: 'g',
      per100: { cal: 16, p: 0.7, c: 3.4, f: 0.1, fib: 1.6, na: 39, k: 233, ca: 25, phos: 20, fe: 0.34, mg: 10, zn: 0.28, chol: 0, b12: 0, vitd: 0, sat: 0.03, unsat: 0.05, omega3: 0.02 }
    },
    {
      id: 'mix_sabzi', name: 'Mixed Veg Sabzi (Home-Cooked)', category: 'Vegetables',
      kw: ['mixed veg sabzi', 'mix veg sabzi', 'mixed vegetable sabzi', 'mix veg', 'mixed sautéed veggies', 'mixed veggies', 'sauteed vegetables', 'vegetables', 'veggies', 'veggie', 'sabzi'],
      unitG: { g: 1, katori: 150, bowl: 150, cup: 150 }, defaultQty: 150, defaultUnit: 'g',
      per100: { cal: 92, p: 2.3, c: 11.5, f: 4.1, fib: 2.8, na: 185, k: 260, ca: 28, phos: 45, fe: 0.7, mg: 18, zn: 0.35, chol: 0, b12: 0, vitd: 0, sat: 0.5, unsat: 3.3, omega3: 0.18 }
    },
    {
      id: 'mushroom', name: 'Mushrooms', category: 'Vegetables',
      kw: ['button mushrooms', 'mushrooms', 'mushroom', 'khumb'],
      unitG: { g: 1, pcs: 18, cup: 70 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 22, p: 3.1, c: 3.3, f: 0.3, fib: 1.0, na: 5, k: 318, ca: 3, phos: 86, fe: 0.5, mg: 9, zn: 0.52, chol: 0, b12: 0.04, vitd: 7, sat: 0.05, unsat: 0.16, omega3: 0.0 }
    },
    {
      id: 'tomato', name: 'Tomatoes', category: 'Vegetables',
      kw: ['tomatoes', 'tomato', 'tamatar'],
      unitG: { g: 1, pcs: 100, medium: 100 }, defaultQty: 80, defaultUnit: 'g',
      per100: { cal: 18, p: 0.9, c: 3.9, f: 0.2, fib: 1.2, na: 5, k: 237, ca: 10, phos: 24, fe: 0.27, mg: 11, zn: 0.17, chol: 0, b12: 0, vitd: 0, sat: 0.03, unsat: 0.12, omega3: 0.0 }
    },
    {
      id: 'chilli_sauce', name: 'Chilli Sauce (Indian / Asian)', category: 'Condiments & Sauces',
      kw: ['chilli sauce with ginger and garlic', 'chili sauce with ginger and garlic', 'red chilli sauce', 'green chilli sauce', 'chilli garlic sauce', 'chili garlic sauce', 'sweet chilli sauce', 'hot chilli sauce', 'chilli sauce', 'chili sauce', 'schezwan chutney', 'schezwan sauce', 'hot sauce', 'sriracha'],
      unitG: { g: 1, ml: 1, tbsp: 15, tsp: 5 }, defaultQty: 15, defaultUnit: 'g',
      per100: { cal: 95, p: 1.5, c: 21.0, f: 0.6, fib: 1.2, na: 1650, k: 185, ca: 18, phos: 26, fe: 0.7, mg: 14, zn: 0.2, chol: 0, b12: 0, vitd: 0, sat: 0.1, unsat: 0.4, omega3: 0.0 }
    },
    {
      id: 'soy_sauce', name: 'Soy Sauce (Dark / Light)', category: 'Condiments & Sauces',
      kw: ['dark soy sauce', 'light soy sauce', 'soya sauce', 'soy sauce'],
      unitG: { g: 1, ml: 1, tbsp: 16, tsp: 5 }, defaultQty: 10, defaultUnit: 'g',
      per100: { cal: 53, p: 8.1, c: 4.9, f: 0.6, fib: 0.8, na: 5493, k: 435, ca: 33, phos: 166, fe: 1.45, mg: 74, zn: 0.87, chol: 0, b12: 0, vitd: 0, sat: 0.08, unsat: 0.4, omega3: 0.0 }
    },
    {
      id: 'ginger_garlic', name: 'Ginger Garlic Paste', category: 'Condiments & Sauces',
      kw: ['ginger garlic paste', 'ginger-garlic paste', 'ginger and garlic paste', 'garlic ginger paste', 'ginger and garlic', 'garlic and ginger', 'fresh ginger', 'ginger', 'garlic', 'adrak', 'lehsun'],
      unitG: { g: 1, ml: 1, tbsp: 15, tsp: 5, clove: 3 }, defaultQty: 10, defaultUnit: 'g',
      per100: { cal: 95, p: 2.5, c: 20.5, f: 0.6, fib: 2.0, na: 320, k: 410, ca: 45, phos: 65, fe: 0.9, mg: 32, zn: 0.5, chol: 0, b12: 0, vitd: 0, sat: 0.1, unsat: 0.4, omega3: 0.02 }
    },
    {
      id: 'tomato_ketchup', name: 'Tomato Ketchup / Sauce', category: 'Condiments & Sauces',
      kw: ['tomato ketchup', 'tomato sauce', 'ketchup'],
      unitG: { g: 1, ml: 1, tbsp: 15, tsp: 5 }, defaultQty: 15, defaultUnit: 'g',
      per100: { cal: 112, p: 1.7, c: 25.8, f: 0.2, fib: 0.3, na: 907, k: 281, ca: 15, phos: 26, fe: 0.39, mg: 13, zn: 0.16, chol: 0, b12: 0, vitd: 0, sat: 0.03, unsat: 0.1, omega3: 0.0 }
    },
    {
      id: 'vinegar', name: 'Vinegar', category: 'Condiments & Sauces',
      kw: ['apple cider vinegar', 'white vinegar', 'rice vinegar', 'vinegar'],
      unitG: { ml: 1, g: 1, tbsp: 15, tsp: 5 }, defaultQty: 10, defaultUnit: 'ml',
      per100: { cal: 21, p: 0.0, c: 0.9, f: 0.0, fib: 0.0, na: 5, k: 73, ca: 7, phos: 8, fe: 0.2, mg: 5, zn: 0.04, chol: 0, b12: 0, vitd: 0, sat: 0.0, unsat: 0.0, omega3: 0.0 }
    },
    {
      id: 'spring_onion', name: 'Spring Onion (Scallions)', category: 'Vegetables',
      kw: ['spring onions', 'spring onion', 'scallions', 'green onion'],
      unitG: { g: 1, pcs: 15, tbsp: 6 }, defaultQty: 20, defaultUnit: 'g',
      per100: { cal: 32, p: 1.8, c: 7.3, f: 0.2, fib: 2.6, na: 16, k: 276, ca: 72, phos: 37, fe: 1.48, mg: 20, zn: 0.39, chol: 0, b12: 0, vitd: 0, sat: 0.03, unsat: 0.1, omega3: 0.01 }
    },
    {
      id: 'cabbage', name: 'Cabbage (Patta Gobi)', category: 'Vegetables',
      kw: ['shredded cabbage', 'cabbage', 'patta gobi'],
      unitG: { g: 1, cup: 90, bowl: 100 }, defaultQty: 60, defaultUnit: 'g',
      per100: { cal: 25, p: 1.3, c: 5.8, f: 0.1, fib: 2.5, na: 18, k: 170, ca: 40, phos: 26, fe: 0.47, mg: 12, zn: 0.18, chol: 0, b12: 0, vitd: 0, sat: 0.03, unsat: 0.05, omega3: 0.0 }
    },
    {
      id: 'onion', name: 'Onion (Pyaz)', category: 'Vegetables',
      kw: ['onions', 'onion', 'pyaz'],
      unitG: { g: 1, pcs: 90, medium: 90 }, defaultQty: 60, defaultUnit: 'g',
      per100: { cal: 40, p: 1.1, c: 9.3, f: 0.1, fib: 1.7, na: 4, k: 146, ca: 23, phos: 29, fe: 0.21, mg: 10, zn: 0.17, chol: 0, b12: 0, vitd: 0, sat: 0.04, unsat: 0.05, omega3: 0.0 }
    },
    {
      id: 'cucumber', name: 'Cucumber (Kheera)', category: 'Vegetables',
      kw: ['cucumbers', 'cucumber', 'kheera'],
      unitG: { g: 1, pcs: 150, medium: 150 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 15, p: 0.7, c: 3.6, f: 0.1, fib: 0.5, na: 2, k: 147, ca: 16, phos: 24, fe: 0.28, mg: 13, zn: 0.2, chol: 0, b12: 0, vitd: 0, sat: 0.04, unsat: 0.04, omega3: 0.0 }
    },
    {
      id: 'sweet_corn', name: 'Sweet Corn', category: 'Vegetables',
      kw: ['sweet corn', 'corn'],
      unitG: { g: 1, cup: 150, tbsp: 12 }, defaultQty: 50, defaultUnit: 'g',
      per100: { cal: 86, p: 3.3, c: 19.0, f: 1.2, fib: 2.4, na: 15, k: 270, ca: 2, phos: 89, fe: 0.52, mg: 37, zn: 0.45, chol: 0, b12: 0, vitd: 0, sat: 0.18, unsat: 0.9, omega3: 0.02 }
    },
    {
      id: 'green_beans', name: 'Green Beans', category: 'Vegetables',
      kw: ['french beans', 'green beans', 'beans', 'bean'],
      unitG: { g: 1, cup: 110, bowl: 100 }, defaultQty: 50, defaultUnit: 'g',
      per100: { cal: 31, p: 1.8, c: 7.0, f: 0.2, fib: 2.7, na: 6, k: 211, ca: 37, phos: 38, fe: 1.03, mg: 25, zn: 0.24, chol: 0, b12: 0, vitd: 0, sat: 0.05, unsat: 0.12, omega3: 0.04 }
    },
    {
      id: 'broccoli', name: 'Broccoli', category: 'Vegetables',
      kw: ['broccoli'],
      unitG: { g: 1, cup: 90, floret: 20, pcs: 25 }, defaultQty: 80, defaultUnit: 'g',
      per100: { cal: 34, p: 2.8, c: 6.6, f: 0.4, fib: 2.6, na: 33, k: 316, ca: 47, phos: 66, fe: 0.73, mg: 21, zn: 0.41, chol: 0, b12: 0, vitd: 0, sat: 0.04, unsat: 0.2, omega3: 0.02 }
    },
    {
      id: 'sarson_greens', name: 'Sarson Greens (Mustard Greens)', category: 'Vegetables',
      canonicalKey: 'sarson_palak_greens_raw',
      kw: ['sarson greens', 'sarson saag', 'sarson', 'mustard greens', 'saag'],
      unitG: { g: 1, cup: 30, bowl: 100 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 25, p: 2.8, c: 2.0, f: 0.4, fib: 2.6, na: 25, k: 384, ca: 115, phos: 58, fe: 1.6, mg: 32, zn: 0.25, chol: 0, b12: 0, vitd: 0, sat: 0.03, unsat: 0.2, omega3: 0.1 }
    },
    {
      id: 'spinach', name: 'Spinach (Palak)', category: 'Vegetables',
      canonicalKey: 'sarson_palak_greens_raw',
      kw: ['spinach', 'palak'],
      unitG: { g: 1, cup: 30, bowl: 100 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 25, p: 2.8, c: 2.0, f: 0.4, fib: 2.6, na: 79, k: 558, ca: 99, phos: 49, fe: 2.71, mg: 79, zn: 0.53, chol: 0, b12: 0, vitd: 0, sat: 0.06, unsat: 0.2, omega3: 0.14 }
    },
    {
      id: 'beetroot', name: 'Beetroot', category: 'Vegetables',
      kw: ['beetroot', 'beet'],
      unitG: { g: 1, pcs: 85, medium: 85 }, defaultQty: 80, defaultUnit: 'g',
      per100: { cal: 43, p: 1.6, c: 9.6, f: 0.2, fib: 2.8, na: 78, k: 325, ca: 16, phos: 40, fe: 0.8, mg: 23, zn: 0.35, chol: 0, b12: 0, vitd: 0, sat: 0.03, unsat: 0.1, omega3: 0.0 }
    },
    {
      id: 'lauki', name: 'Lauki (Bottle Gourd)', category: 'Vegetables',
      kw: ['bottle gourd', 'lauki', 'dudhi', 'ghiya'],
      unitG: { g: 1, bowl: 150, katori: 150 }, defaultQty: 150, defaultUnit: 'g',
      per100: { cal: 15, p: 0.6, c: 3.4, f: 0.0, fib: 1.1, na: 2, k: 150, ca: 26, phos: 13, fe: 0.2, mg: 11, zn: 0.7, chol: 0, b12: 0, vitd: 0, sat: 0.0, unsat: 0.0, omega3: 0.0 }
    },
    {
      id: 'salad', name: 'Fresh Green Salad', category: 'Vegetables',
      kw: ['green salad', 'kachumber', 'salad'],
      unitG: { g: 1, bowl: 150, plate: 150 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 20, p: 1.1, c: 4.0, f: 0.2, fib: 1.8, na: 12, k: 220, ca: 24, phos: 28, fe: 0.55, mg: 16, zn: 0.22, chol: 0, b12: 0, vitd: 0, sat: 0.03, unsat: 0.1, omega3: 0.02 }
    },

    // --- Seeds & Nuts (USDA SR Legacy Exact) ---
    {
      id: 'chia', name: 'Chia Seeds', category: 'Nuts & Seeds',
      kw: ['black chia seeds', 'chia seeds', 'chia seed', 'chia'],
      unitG: { g: 1, tsp: 5, tbsp: 12 }, defaultQty: 5, defaultUnit: 'g',
      per100: { cal: 486, p: 16.5, c: 42.1, f: 30.7, fib: 34.4, na: 16, k: 407, ca: 631, phos: 860, fe: 7.72, mg: 335, zn: 4.58, chol: 0, b12: 0, vitd: 0, sat: 3.33, unsat: 27.37, omega3: 17.83 }
    },
    {
      id: 'sesame', name: 'Sesame Seeds (Til)', category: 'Nuts & Seeds',
      kw: ['white sesame seeds', 'sesame seeds', 'sesame seed', 'sesame', 'til'],
      unitG: { g: 1, tsp: 5, tbsp: 12 }, defaultQty: 5, defaultUnit: 'g',
      per100: { cal: 573, p: 17.7, c: 23.4, f: 49.7, fib: 11.8, na: 11, k: 468, ca: 975, phos: 629, fe: 14.55, mg: 351, zn: 7.75, chol: 0, b12: 0, vitd: 0, sat: 6.96, unsat: 40.5, omega3: 0.38 }
    },
    {
      id: 'flax', name: 'Flaxseeds (Alsi)', category: 'Nuts & Seeds',
      kw: ['flax seeds', 'flaxseeds', 'flaxseed', 'alsi'],
      unitG: { g: 1, tsp: 5, tbsp: 10 }, defaultQty: 10, defaultUnit: 'g',
      per100: { cal: 534, p: 18.3, c: 28.9, f: 42.2, fib: 27.3, na: 30, k: 813, ca: 255, phos: 642, fe: 5.73, mg: 392, zn: 4.34, chol: 0, b12: 0, vitd: 0, sat: 3.7, unsat: 36.6, omega3: 22.8 }
    },
    {
      id: 'almonds', name: 'Almonds (Badam)', category: 'Nuts & Seeds',
      kw: ['almonds', 'almond', 'badam'],
      unitG: { g: 1, pcs: 1.2, piece: 1.2 }, defaultQty: 15, defaultUnit: 'g',
      per100: { cal: 579, p: 21.2, c: 21.6, f: 49.9, fib: 12.5, na: 1, k: 733, ca: 269, phos: 481, fe: 3.71, mg: 270, zn: 3.12, chol: 0, b12: 0, vitd: 0, sat: 3.8, unsat: 43.9, omega3: 0.0 }
    },
    {
      id: 'walnuts', name: 'Walnuts (Akhrot)', category: 'Nuts & Seeds',
      kw: ['walnuts', 'walnut', 'akhrot'],
      unitG: { g: 1, pcs: 4, half: 2.5 }, defaultQty: 15, defaultUnit: 'g',
      per100: { cal: 654, p: 15.2, c: 13.7, f: 65.2, fib: 6.7, na: 2, k: 441, ca: 98, phos: 346, fe: 2.91, mg: 158, zn: 3.09, chol: 0, b12: 0, vitd: 0, sat: 6.1, unsat: 56.1, omega3: 9.08 }
    },
    {
      id: 'peanuts', name: 'Peanuts / Peanut Butter', category: 'Nuts & Seeds',
      kw: ['peanut butter', 'salted peanuts', 'roasted peanuts', 'peanuts', 'peanut', 'mungfali'],
      unitG: { g: 1, tbsp: 16, tsp: 5.5, serving: 30 }, defaultQty: 30, defaultUnit: 'g',
      per100: { cal: 567, p: 25.8, c: 16.1, f: 49.2, fib: 8.5, na: 18, k: 705, ca: 92, phos: 376, fe: 4.58, mg: 168, zn: 3.27, chol: 0, b12: 0, vitd: 0, sat: 6.3, unsat: 40.0, omega3: 0.0 }
    },

    // --- Fruits ---
    {
      id: 'banana', name: 'Banana (Kela)', category: 'Fruits',
      kw: ['banana', 'kela'],
      unitG: { g: 1, pcs: 118, medium: 118, small: 95, large: 135 }, defaultQty: 1, defaultUnit: 'pcs',
      per100: { cal: 89, p: 1.1, c: 22.8, f: 0.3, fib: 2.6, na: 1, k: 358, ca: 5, phos: 22, fe: 0.26, mg: 27, zn: 0.15, chol: 0, b12: 0, vitd: 0, sat: 0.1, unsat: 0.1, omega3: 0.03 }
    },
    {
      id: 'apple', name: 'Apple (Seb)', category: 'Fruits',
      kw: ['apple', 'seb'],
      unitG: { g: 1, pcs: 150, medium: 150 }, defaultQty: 1, defaultUnit: 'pcs',
      per100: { cal: 52, p: 0.3, c: 13.8, f: 0.2, fib: 2.4, na: 1, k: 107, ca: 6, phos: 11, fe: 0.12, mg: 5, zn: 0.04, chol: 0, b12: 0, vitd: 0, sat: 0.03, unsat: 0.07, omega3: 0.01 }
    },
    {
      id: 'pomegranate', name: 'Pomegranate (Anar)', category: 'Fruits',
      kw: ['pomegranate', 'anar'],
      unitG: { g: 1, cup: 140, bowl: 120 }, defaultQty: 100, defaultUnit: 'g',
      per100: { cal: 83, p: 1.7, c: 18.7, f: 1.2, fib: 4.0, na: 3, k: 236, ca: 10, phos: 36, fe: 0.3, mg: 12, zn: 0.35, chol: 0, b12: 0, vitd: 0, sat: 0.12, unsat: 0.8, omega3: 0.0 }
    },
    {
      id: 'papaya', name: 'Papaya (Papita)', category: 'Fruits',
      kw: ['papaya', 'papita'],
      unitG: { g: 1, cup: 145, bowl: 150 }, defaultQty: 150, defaultUnit: 'g',
      per100: { cal: 43, p: 0.5, c: 10.8, f: 0.3, fib: 1.7, na: 8, k: 182, ca: 20, phos: 10, fe: 0.25, mg: 21, zn: 0.08, chol: 0, b12: 0, vitd: 0, sat: 0.08, unsat: 0.1, omega3: 0.02 }
    },

    // --- Indian Cooked Meals (HealthifyMe Standard) ---
    {
      id: 'poha', name: 'Kanda Poha', category: 'Cooked Indian Meals',
      kw: ['kanda poha', 'poha', 'flattened rice'],
      unitG: { g: 1, plate: 150, bowl: 150 }, defaultQty: 150, defaultUnit: 'g',
      per100: { cal: 158, p: 3.1, c: 28.5, f: 3.6, fib: 1.6, na: 220, k: 140, ca: 18, phos: 65, fe: 2.1, mg: 24, zn: 0.55, chol: 0, b12: 0, vitd: 0, sat: 0.5, unsat: 2.9, omega3: 0.05 }
    },
    {
      id: 'besan_chilla', name: 'Besan Chilla', category: 'Cooked Indian Meals',
      kw: ['besan chilla', 'chilla', 'cheela'],
      unitG: { g: 1, pcs: 65, piece: 65 }, defaultQty: 1, defaultUnit: 'pcs',
      per100: { cal: 215, p: 10.2, c: 25.0, f: 7.4, fib: 4.8, na: 210, k: 310, ca: 35, phos: 135, fe: 2.4, mg: 65, zn: 1.2, chol: 0, b12: 0, vitd: 0, sat: 1.0, unsat: 5.9, omega3: 0.1 }
    },
    {
      id: 'idli', name: 'Steamed Idli', category: 'Cooked Indian Meals',
      kw: ['idlis', 'idli'],
      unitG: { g: 1, pcs: 45, piece: 45 }, defaultQty: 2, defaultUnit: 'pcs',
      per100: { cal: 146, p: 4.5, c: 29.0, f: 0.8, fib: 1.4, na: 240, k: 95, ca: 18, phos: 60, fe: 0.9, mg: 22, zn: 0.45, chol: 0, b12: 0, vitd: 0, sat: 0.15, unsat: 0.55, omega3: 0.01 }
    },
    {
      id: 'dosa', name: 'Plain / Masala Dosa', category: 'Cooked Indian Meals',
      kw: ['masala dosa', 'plain dosa', 'sada dosa', 'dosa'],
      unitG: { g: 1, pcs: 100, piece: 100 }, defaultQty: 1, defaultUnit: 'pcs',
      per100: { cal: 178, p: 3.9, c: 28.5, f: 5.4, fib: 1.8, na: 295, k: 135, ca: 22, phos: 65, fe: 1.1, mg: 25, zn: 0.5, chol: 0, b12: 0, vitd: 0, sat: 0.9, unsat: 4.1, omega3: 0.04 }
    },

    // --- Zero-Cal Hydration ---
    {
      id: 'water', name: 'Plain Drinking Water', category: 'Hydration',
      kw: ['plain drinking water', 'drinking water', 'plain water', 'water'],
      unitG: { ml: 1, g: 1, glass: 250, cup: 240 }, defaultQty: 150, defaultUnit: 'ml',
      per100: { cal: 0, p: 0, c: 0, f: 0, fib: 0, na: 0, k: 0, ca: 0, phos: 0, fe: 0, mg: 0, zn: 0, chol: 0, b12: 0, vitd: 0, sat: 0, unsat: 0, omega3: 0 }
    }
  ];

  // Fast cache for USDA / OpenFoodFacts online lookups per browser session
  const ONLINE_FOOD_CACHE = {};

  function purgeStaleNutritionCaches() {
    Object.keys(ONLINE_FOOD_CACHE).forEach(k => delete ONLINE_FOOD_CACHE[k]);
    try {
      if (typeof localStorage !== 'undefined') {
        const toRemove = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (!k) continue;
          if (/food_cache|nutrition_cache|recipe_cache/i.test(k)) {
            toRemove.push(k);
          } else if (/fyn_failsafe_food|fyn_food_/i.test(k)) {
            const raw = localStorage.getItem(k) || '';
            if (/669/.test(raw) && /92/.test(raw) && /chicken/i.test(raw)) {
              toRemove.push(k);
            }
          }
        }
        toRemove.forEach(k => localStorage.removeItem(k));
      }
    } catch (_) {}
  }

  function isProteinConcentrateOrDrySoya(name) {
    const s = String(name || '').toLowerCase();
    const isProteinPowder = /\b(whey|casein|protein\s*(?:isolate|concentrate|powder|hydrolysate|blend)|avvatar|isopure|myprotein|optimum\s*nutrition|muscleblaze)\b/i.test(s);
    const isDrySoya = (/\b(?:dry|raw|uncooked|dehydrated)\b/i.test(s) && /\bsoya?\b/i.test(s)) ||
      /\bsoya?\s*(?:chunks?|granules?|protein\s*isolate|isolate|tvp|flour)\b/i.test(s) && !/\b(boiled|cooked|soaked)\b/i.test(s);
    return isProteinPowder || isDrySoya;
  }

  const VERIFIED_FOODS_PER_100G = {
    chicken_breast_cooked: { kcal: 165, protein_g: 31.0, net_carbs_g: 0, fat_g: 3.6, fiber_g: 0 },
    chicken_breast_raw: { kcal: 120, protein_g: 22.5, net_carbs_g: 0, fat_g: 2.6, fiber_g: 0 },
    chicken_thigh_boneless_raw: { kcal: 144, protein_g: 19.6, net_carbs_g: 0, fat_g: 7.1, fiber_g: 0 },
    chicken_thigh_boneless_cooked: { kcal: 195, protein_g: 25.0, net_carbs_g: 0, fat_g: 10.2, fiber_g: 0 },
    soya_chunks_dry: { kcal: 345, protein_g: 52.0, net_carbs_g: 20.0, fat_g: 0.5, fiber_g: 13.0 },
    soya_chunks_boiled: { kcal: 115, protein_g: 17.3, net_carbs_g: 6.7, fat_g: 0.2, fiber_g: 4.3 },
    paneer_homemade: { kcal: 296, protein_g: 18.3, net_carbs_g: 3.4, fat_g: 23.0, fiber_g: 0 },
    skyr_yogurt: { kcal: 63, protein_g: 11.0, net_carbs_g: 4.0, fat_g: 0.2, fiber_g: 0 },
    curd_buffalo_homemade: { kcal: 98, protein_g: 4.3, net_carbs_g: 4.7, fat_g: 6.9, fiber_g: 0 },
    egg_whole_boiled: { kcal: 155, protein_g: 12.6, net_carbs_g: 1.1, fat_g: 10.6, fiber_g: 0 },
    egg_white_boiled: { kcal: 52, protein_g: 10.9, net_carbs_g: 0.7, fat_g: 0.2, fiber_g: 0 },
    avvatar_whey_original: { kcal: 408.6, protein_g: 80.0, net_carbs_g: 8.6, fat_g: 6.0, fiber_g: 0 },
    protein_chef_5_superfoods_bread: { kcal: 268, protein_g: 24.5, net_carbs_g: 37.0, fat_g: 4.2, fiber_g: 7.4 },
    rice_white_cooked: { kcal: 130, protein_g: 2.7, net_carbs_g: 28.0, fat_g: 0.3, fiber_g: 0.4 },
    whole_wheat_chapati: { kcal: 240, protein_g: 7.8, net_carbs_g: 46.0, fat_g: 1.5, fiber_g: 6.5 },
    desi_ghee: { kcal: 900, protein_g: 0, net_carbs_g: 0, fat_g: 100.0, fiber_g: 0 },
    cooking_oil_mustard_coconut: { kcal: 884, protein_g: 0, net_carbs_g: 0, fat_g: 100.0, fiber_g: 0 },
    cornflour_makki_atta: { kcal: 365, protein_g: 4.0, net_carbs_g: 82.0, fat_g: 1.5, fiber_g: 3.5 },
    sarson_palak_greens_raw: { kcal: 25, protein_g: 2.8, net_carbs_g: 2.0, fat_g: 0.4, fiber_g: 2.6 }
  };

  function validateLineItemPer100(rawItem) {
    const item = { ...(rawItem || {}) };
    const cKey = String(item.canonical_food_key || '').trim();
    const verified = cKey && VERIFIED_FOODS_PER_100G[cKey] ? VERIFIED_FOODS_PER_100G[cKey] : null;
    const name = String(item.name || item.raw_phrase || item.ingredient || cKey || 'Ingredient').trim();
    const grams = Math.max(0, Number(item.grams ?? item.weight_g ?? 0) || 0);
    let kcal = Math.max(0, Number(verified?.kcal ?? item.kcal_per_100g ?? item.cal ?? 0) || 0);
    let protein = Math.max(0, Number(verified?.protein_g ?? item.protein_per_100g ?? item.p ?? 0) || 0);
    let carbs = Math.max(0, Number(verified?.net_carbs_g ?? item.carbs_per_100g ?? item.c ?? 0) || 0);
    let fat = Math.max(0, Number(verified?.fat_g ?? item.fat_per_100g ?? item.f ?? 0) || 0);
    let fiber = Math.max(0, Number(verified?.fiber_g ?? item.fiber_per_100g ?? item.fib ?? 0) || 0);

    // Biological Protein Ceiling:
    // >50g ONLY for avvatar_whey_original (whey powders) and soya_chunks_dry
    // <=25g for raw meats/paneer/eggs/bread; <=33g for cooked meats/fish
    const exemptHighProtein = cKey === 'avvatar_whey_original' || cKey === 'soya_chunks_dry' || isProteinConcentrateOrDrySoya(name);
    const isRawOrDairyOrBread = item.state === 'raw' || /\b(raw|paneer|egg|bread|tofu|curd|yogurt|skyr)\b/i.test(`${cKey} ${name}`);
    const maxProtCeiling = exemptHighProtein ? 95 : (isRawOrDairyOrBread ? 25 : 33);
    if (protein > maxProtCeiling) {
      protein = maxProtCeiling;
    }

    // Mass Conservation Check per 100g (sum of macros cannot exceed 105g per 100g)
    const macroSum100 = protein + carbs + fat + fiber;
    if (macroSum100 > 105) {
      const scale = 100 / macroSum100;
      protein = round1(protein * scale);
      carbs = round1(carbs * scale);
      fat = round1(fat * scale);
      fiber = round1(fiber * scale);
    }

    // Atwater Calorie Lock (per 100g)
    kcal = Math.round(protein * 4 + carbs * 4 + fat * 9 + fiber * 2);

    return {
      name,
      canonical_food_key: cKey || undefined,
      grams: round1(grams),
      kcal_per_100g: round1(kcal),
      protein_per_100g: round1(protein),
      carbs_per_100g: round1(carbs),
      fat_per_100g: round1(fat),
      fiber_per_100g: round1(fiber)
    };
  }

  function validateAndComputeMeal(items = []) {
    const validatedItems = [];
    const guardrailFlags = [];
    let totalP = 0, totalC = 0, totalF = 0, totalFib = 0, totalKcal = 0;

    for (const raw of (Array.isArray(items) ? items : [])) {
      const grams = Math.max(0, Number(raw.grams ?? raw.weight_g ?? 0) || 0);
      const expOv = raw.explicit_override;
      const isExplicit = Boolean(expOv && expOv.is_explicit && expOv.kcal != null);
      const cKey = String(raw.canonical_food_key || '').trim();
      const verified = cKey && VERIFIED_FOODS_PER_100G[cKey] ? VERIFIED_FOODS_PER_100G[cKey] : null;
      const fb = raw.fallback_per_100g || {};

      let pG = 0, cG = 0, fG = 0, fibG = 0, itemKcal = 0;
      if (isExplicit) {
        pG = Math.max(0, Number(expOv.protein_g ?? 0));
        cG = Math.max(0, Number(expOv.carbs_g ?? 0));
        fG = Math.max(0, Number(expOv.fat_g ?? 0));
        fibG = Math.max(0, Number(expOv.fiber_g ?? 0));
        itemKcal = Math.max(0, Math.round(Number(expOv.kcal ?? 0)));
      } else {
        const basePer100 = validateLineItemPer100({
          name: raw.raw_phrase || raw.name || cKey,
          canonical_food_key: cKey,
          state: raw.state,
          grams,
          kcal_per_100g: verified?.kcal ?? fb.kcal ?? raw.kcal_per_100g ?? 0,
          protein_per_100g: verified?.protein_g ?? fb.protein_g ?? raw.protein_per_100g ?? 0,
          carbs_per_100g: verified?.net_carbs_g ?? fb.net_carbs_g ?? raw.carbs_per_100g ?? 0,
          fat_per_100g: verified?.fat_g ?? fb.fat_g ?? raw.fat_per_100g ?? 0,
          fiber_per_100g: verified?.fiber_g ?? fb.fiber_g ?? raw.fiber_per_100g ?? 0
        });
        const factor = grams / 100;
        pG = basePer100.protein_per_100g * factor;
        cG = basePer100.carbs_per_100g * factor;
        fG = basePer100.fat_per_100g * factor;
        fibG = basePer100.fiber_per_100g * factor;
      }

      // Mass Conservation Check: P + C + F + Fib <= grams * 1.05
      const macroMass = pG + cG + fG + fibG;
      if (grams > 0 && macroMass > grams * 1.05) {
        guardrailFlags.push(`Mass conservation scaled ${raw.raw_phrase || cKey || 'item'} (${round1(macroMass)}g macros > ${grams}g weight)`);
        const scale = grams / macroMass;
        pG *= scale; cG *= scale; fG *= scale; fibG *= scale;
      }

      if (!isExplicit) {
        itemKcal = Math.round(pG * 4 + cG * 4 + fG * 9 + fibG * 2);
      }

      totalP += pG; totalC += cG; totalF += fG; totalFib += fibG; totalKcal += itemKcal;
      validatedItems.push({
        ...raw,
        grams: round1(grams),
        calories: itemKcal,
        protein: round1(pG),
        carbs: round1(cG),
        fat: round1(fG),
        fiber: round1(fibG)
      });
    }

    const finalP = round1(totalP);
    const finalC = round1(totalC);
    const finalF = round1(totalF);
    const finalFib = round1(totalFib);
    const anyExplicit = validatedItems.some(x => x.explicit_override?.is_explicit);
    const finalKcal = anyExplicit
      ? Math.round(totalKcal)
      : Math.round((finalP * 4) + (finalC * 4) + (finalF * 9) + (finalFib * 2));

    return {
      items: validatedItems,
      calories: finalKcal,
      protein: finalP,
      carbs: finalC,
      fat: finalF,
      fiber: finalFib,
      guardrail_flags: guardrailFlags
    };
  }

  function sumLineItemsDeterministically(lineItems = []) {
    let rawCal = 0, rawP = 0, rawC = 0, rawF = 0, rawFib = 0;
    const normalized = (Array.isArray(lineItems) ? lineItems : []).map(it => {
      const v = validateLineItemPer100(it);
      const factor = v.grams / 100;
      rawCal += factor * v.kcal_per_100g;
      rawP += factor * v.protein_per_100g;
      rawC += factor * v.carbs_per_100g;
      rawF += factor * v.fat_per_100g;
      rawFib += factor * v.fiber_per_100g;
      return v;
    });
    return {
      line_items: normalized,
      calories: Math.round(rawCal),
      protein: round1(rawP),
      carbs: round1(rawC),
      fat: round1(rawF),
      fiber: round1(rawFib)
    };
  }

  function round1(v) { return Math.round((Number(v) || 0) * 10) / 10; }
  function round2(v) { return Math.round((Number(v) || 0) * 100) / 100; }

  function damerauLevenshtein(a, b) {
    const s = String(a || '').toLowerCase();
    const t = String(b || '').toLowerCase();
    const m = s.length, n = t.length;
    if (m === 0) return n;
    if (n === 0) return m;
    const d = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 0; i <= m; i++) d[i][0] = i;
    for (let j = 0; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        const cost = s[i - 1] === t[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        }
      }
    }
    return d[m][n];
  }

  function normalizeTypoToken(tok) {
    return String(tok || '')
      .toLowerCase()
      .replace(/yoghurt/g, 'yogurt')
      .replace(/ph/g, 'f')
      .replace(/(.)\1+/g, '$1')
      .trim();
  }

  const FUZZY_SKIP_WORDS = new Set([
    'with', 'and', 'for', 'from', 'into', 'some', 'gram', 'grams', 'milligram', 'bowl', 'plate',
    'cup', 'glass', 'made', 'cooked', 'boiled', 'fresh', 'raw', 'chopped', 'sliced', 'mixed',
    'plain', 'lunch', 'dinner', 'breakfast', 'snack', 'meal', 'dish', 'water', 'food', 'plus',
    'also', 'very', 'then', 'about', 'weighing', 'using', 'only', 'half', 'quarter'
  ]);

  function scoreFoodAgainstQuery(food, rawQuery) {
    const q = String(rawQuery || '').toLowerCase().trim();
    if (!q || !food) return 0;
    let best = 0;
    const qTokens = q.replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
    const qNorm = normalizeTypoToken(q);

    for (const k of (food.kw || [])) {
      const kl = k.toLowerCase();
      if (q === kl) return 1000 + kl.length;
      const esc = kl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${esc}\\b`, 'i').test(q)) {
        best = Math.max(best, 500 + kl.length);
        continue;
      }
      if (kl.includes(q) && q.length >= 3) {
        best = Math.max(best, 320 + (q.length / kl.length) * 80 + (kl.startsWith(q) ? 45 : 0));
      }
      // Fuzzy spelling-mistake check per token / bigram
      const kTokens = kl.split(/\s+/);
      for (const qt of qTokens) {
        if (qt.length < 3 || FUZZY_SKIP_WORDS.has(qt)) continue;
        const qtNorm = normalizeTypoToken(qt);
        for (const kt of kTokens) {
          if (kt.length < 3) continue;
          if (kt.startsWith(qt) && qt.length >= 3) {
            best = Math.max(best, 260 + qt.length * 10);
          }
          const maxEd = qt.length >= 7 ? 2 : (qt.length >= 4 ? 1 : 0);
          const edRaw = damerauLevenshtein(qt, kt);
          const edNorm = damerauLevenshtein(qtNorm, normalizeTypoToken(kt));
          const ed = Math.min(edRaw, edNorm);
          if (maxEd > 0 && ed <= maxEd && Math.abs(qt.length - kt.length) <= 2) {
            best = Math.max(best, 220 - ed * 45 + Math.min(kt.length, 12));
          }
        }
      }
      // Multi-word fuzzy match (e.g. "skir yogut" vs "skyr yogurt")
      if (q.length >= 4 && kl.length >= 4 && Math.abs(q.length - kl.length) <= 3) {
        const med = Math.min(damerauLevenshtein(q, kl), damerauLevenshtein(qNorm, normalizeTypoToken(kl)));
        const lim = kl.length >= 8 ? 2 : 1;
        if (med <= lim) {
          best = Math.max(best, 240 - med * 40 + kl.length);
        }
      }
    }
    // Also score against food display name for UI autocomplete
    const fname = String(food.name || '').toLowerCase();
    if (fname.includes(q) && q.length >= 2) {
      best = Math.max(best, 340 + (fname.startsWith(q) ? 60 : 0) + (q.length / Math.max(1, fname.length)) * 50);
    }
    return best;
  }

  function fuzzyMatchLocalClinicalFood(query) {
    const q = String(query || '').toLowerCase().trim();
    if (!q || q.length < 3) return null;
    const isSpecializedDairy = /\b(skyr|skir|icelandic|greek|hung|strained)\b/i.test(q);
    let best = null;
    let bestScore = 175;
    for (const food of FYN_CLINICAL_FOODS) {
      if (food.id === 'curd' && isSpecializedDairy) continue;
      let sc = scoreFoodAgainstQuery(food, q);
      if (sc > 175 && (food.id === 'skyr' || food.id === 'greek_yogurt')) sc += 40;
      if (sc > bestScore) {
        best = food;
        bestScore = sc;
      }
    }
    return best;
  }

  function searchClinicalFoodsFuzzy(query, limit = 6) {
    const q = String(query || '').toLowerCase().trim();
    if (!q) return [];
    const scored = [];
    for (const food of FYN_CLINICAL_FOODS) {
      const sc = scoreFoodAgainstQuery(food, q);
      if (sc >= 175) scored.push({ food, score: sc });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map(x => x.food);
  }

  function matchLocalClinicalFood(query) {
    const q = String(query || '').toLowerCase().replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!q) return null;
    const isSpecializedDairy = /\b(skyr|skir|icelandic|greek|hung|strained)\b/i.test(q);
    let best = null;
    let bestScore = 0;
    for (const food of FYN_CLINICAL_FOODS) {
      if (food.id === 'curd' && isSpecializedDairy) continue;
      for (const k of food.kw) {
        const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${esc}\\b`, 'i').test(q)) {
          const specBoost = (food.id === 'skyr' || food.id === 'greek_yogurt') ? 40 : 0;
          const score = k.length + specBoost + (q === k ? 100 : 0);
          if (score > bestScore) {
            best = food;
            bestScore = score;
          }
        }
      }
    }
    if (best) return best;
    return fuzzyMatchLocalClinicalFood(q);
  }

  function resolveGramWeight(food, numVal, unitTok) {
    const num = Math.max(0, Number(numVal) || 0);
    const u = String(unitTok || '').toLowerCase().trim();
    const map = (food && food.unitG) || {};
    if (u === 'g' || u === 'gm' || u === 'gms' || u === 'gram' || u === 'grams') return num;
    if (u === 'ml') return num * (map.ml || 1);
    if (u === 'kg') return num * 1000;
    if (map[u]) return num * map[u];
    if (u === 'pcs' || u === 'pc' || u === 'piece' || u === 'pieces') return num * (map.pcs || map.piece || map.medium || 100);
    if (u === 'tsp') return num * (map.tsp || 5);
    if (u === 'tbsp') return num * (map.tbsp || 13);
    if (u === 'scoop' || u === 'scoops') return num * (map.scoop || 35);
    if (u === 'slice' || u === 'slices') return num * (map.slice || 30);
    if (u === 'katori') return num * (map.katori || 150);
    if (u === 'bowl' || u === 'bowls') return num * (map.bowl || 150);
    if (u === 'cup' || u === 'cups') return num * (map.cup || 150);
    if (u === 'glass') return num * (map.glass || 250);
    if (u === 'floret' || u === 'florets') return num * (map.floret || 25);
    if (u === 'serving' || u === 'servings') return num * (map.serving || 100);
    return num * (map.pcs || 100);
  }

  function scalePer100(per100, grams, labelName, qtyStr, sourceLabel = 'IFCT / HealthifyMe & USDA') {
    const factor = Math.max(0, Number(grams) || 0) / 100;
    const p = per100 || {};
    return {
      ingredient: labelName,
      quantity: qtyStr,
      weight_g: round1(grams),
      calories: Math.round((p.cal || 0) * factor),
      protein: round1((p.p || 0) * factor),
      carbs: round1((p.c || 0) * factor),
      fat: round1((p.f || 0) * factor),
      fiber: round1((p.fib || 0) * factor),
      source: sourceLabel,
      per100: { ...p },
      micros: {
        sodium_mg: Math.round((p.na || 0) * factor),
        potassium_mg: Math.round((p.k || 0) * factor),
        calcium_mg: Math.round((p.ca || 0) * factor),
        phosphorus_mg: Math.round((p.phos || 0) * factor),
        iron_mg: round2((p.fe || 0) * factor),
        magnesium_mg: Math.round((p.mg || 0) * factor),
        zinc_mg: round2((p.zn || 0) * factor),
        cholesterol_mg: Math.round((p.chol || 0) * factor),
        vitamin_b12_mcg: round2((p.b12 || 0) * factor),
        vitamin_d_iu: Math.round((p.vitd || 0) * factor),
        saturated_fat_g: round2((p.sat || (p.f || 0) * 0.35) * factor),
        unsaturated_fat_g: round2((p.unsat || (p.f || 0) * 0.65) * factor),
        omega3_g: round2((p.omega3 || 0) * factor)
      }
    };
  }

  const NON_FOOD_STOPWORDS = new Set([
    'had', 'ate', 'eat', 'eaten', 'took', 'drank', 'drink', 'made', 'make', 'cooked', 'cook',
    'prepared', 'consumed', 'added', 'used', 'got', 'was', 'were', 'have', 'with', 'into',
    'from', 'for', 'and', 'the', 'this', 'that', 'some', 'my', 'our', 'today', 'yesterday',
    'morning', 'evening', 'night', 'lunch', 'dinner', 'breakfast', 'snack', 'meal', 'dish',
    'food', 'bowl', 'plate', 'cup', 'glass', 'portion', 'serving', 'homemade', 'boneless',
    'air', 'fried', 'air-fried', 'pan-fried', 'stir-fried', 'tossed', 'coated', 'mixed',
    'roasted', 'grilled', 'boiled', 'steamed', 'baked', 'marinated', 'seasoned', 'garnished',
    'soaked', 'chopped', 'sliced', 'diced', 'crushed', 'ground', 'fresh', 'hot', 'cold', 'warm'
  ]);

  function isLikelyNonFoodFragment(q) {
    const tokens = String(q || '').toLowerCase().replace(/[^a-z\s-]/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return true;
    return tokens.every(t => NON_FOOD_STOPWORDS.has(t) || t.length < 3);
  }

  function matchesOnlineFoodName(queryName, candidateName) {
    const qTokens = String(queryName || '').toLowerCase().replace(/[^a-z\s]/g, ' ').trim().split(/\s+/).filter(t => t.length >= 3 && !NON_FOOD_STOPWORDS.has(t));
    if (!qTokens.length) return false;
    const cand = String(candidateName || '').toLowerCase();
    return qTokens.some(t => cand.includes(t));
  }

  async function fetchOnlineNutritionPer100(foodQuery) {
    const cleanQ = String(foodQuery || '').replace(/\d+(?:\.\d+)?\s*(?:g|gm|gms|grams|ml|pcs?|pieces?|tbsp|tsp|scoop|scoops|cup|cups|bowl|katori)\b/gi, '').trim();
    if (!cleanQ || cleanQ.length < 3 || isLikelyNonFoodFragment(cleanQ)) return null;
    const cacheKey = cleanQ.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(ONLINE_FOOD_CACHE, cacheKey)) {
      return ONLINE_FOOD_CACHE[cacheKey];
    }

    // 1. Live USDA FoodData Central Search API (100g standard macros + micros)
    try {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 3800) : null;
      const usdaUrl = `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=DEMO_KEY&pageSize=3&query=${encodeURIComponent(cleanQ)}`;
      const res = await fetch(usdaUrl, ctrl ? { signal: ctrl.signal } : undefined);
      if (timer) clearTimeout(timer);
      if (res.ok) {
        const json = await res.json();
        const hit = (json.foods || []).find(f => matchesOnlineFoodName(cleanQ, f.description));
        if (hit && Array.isArray(hit.foodNutrients)) {
          const getN = (names, unitFilter) => {
            for (const fn of hit.foodNutrients) {
              const nm = String(fn.nutrientName || '').toLowerCase();
              const un = String(fn.unitName || '').toLowerCase();
              if (names.some(n => nm.includes(n)) && (!unitFilter || un === unitFilter)) {
                return Number(fn.value || 0);
              }
            }
            return 0;
          };
          const per100 = {
            cal: Math.round(getN(['energy'], 'kcal') || getN(['energy']) || 0),
            p: round1(getN(['protein'])),
            c: round1(getN(['carbohydrate'])),
            f: round1(getN(['total lipid', 'fat'])),
            fib: round1(getN(['fiber'])),
            na: Math.round(getN(['sodium'])),
            k: Math.round(getN(['potassium'])),
            ca: Math.round(getN(['calcium'])),
            phos: Math.round(getN(['phosphorus'])),
            fe: round2(getN(['iron'])),
            mg: Math.round(getN(['magnesium'])),
            zn: round2(getN(['zinc'])),
            chol: Math.round(getN(['cholesterol'])),
            b12: round2(getN(['vitamin b-12', 'b12'])),
            vitd: Math.round(getN(['vitamin d'])),
            sat: round2(getN(['saturated'])),
            unsat: 0,
            omega3: 0
          };
          per100.unsat = round2(Math.max(0, per100.f - per100.sat));
          if (per100.cal > 0 || per100.p > 0 || per100.c > 0) {
            const out = { name: hit.description || cleanQ, per100, source: 'USDA FoodData Central (Live)' };
            ONLINE_FOOD_CACHE[cacheKey] = out;
            return out;
          }
        }
      }
    } catch (_) {}

    // 2. Fallback to OpenFoodFacts Live Search API
    try {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 3800) : null;
      const offUrl = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(cleanQ)}&search_simple=1&action=process&json=1&page_size=3`;
      const res = await fetch(offUrl, ctrl ? { signal: ctrl.signal } : undefined);
      if (timer) clearTimeout(timer);
      if (res.ok) {
        const json = await res.json();
        const prod = (json.products || []).find(p => p.nutriments && (p.nutriments['energy-kcal_100g'] || p.nutriments['energy-kcal']) && matchesOnlineFoodName(cleanQ, p.product_name));
        if (prod && prod.nutriments) {
          const n = prod.nutriments;
          const fTotal = round1(n.fat_100g || 0);
          const fSat = round2(n['saturated-fat_100g'] || fTotal * 0.35);
          const per100 = {
            cal: Math.round(n['energy-kcal_100g'] || 0),
            p: round1(n.proteins_100g || 0),
            c: round1(n.carbohydrates_100g || 0),
            f: fTotal,
            fib: round1(n.fiber_100g || 0),
            na: Math.round((n.sodium_100g || 0) * 1000),
            k: Math.round((n.potassium_100g || 0) * 1000),
            ca: Math.round((n.calcium_100g || 0) * 1000),
            phos: Math.round((n.phosphorus_100g || 0) * 1000),
            fe: round2((n.iron_100g || 0) * 1000),
            mg: Math.round((n.magnesium_100g || 0) * 1000),
            zn: round2((n.zinc_100g || 0) * 1000),
            chol: Math.round((n.cholesterol_100g || 0) * 1000),
            b12: 0,
            vitd: 0,
            sat: fSat,
            unsat: round2(Math.max(0, fTotal - fSat)),
            omega3: 0
          };
          if (per100.cal > 0) {
            const out = { name: prod.product_name || cleanQ, per100, source: 'OpenFoodFacts Live DB' };
            ONLINE_FOOD_CACHE[cacheKey] = out;
            return out;
          }
        }
      }
    } catch (_) {}

    ONLINE_FOOD_CACHE[cacheKey] = null;
    return null;
  }

  function normalizeVoiceText(rawText) {
    const wordMap = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', half: '0.5' };
    let text = String(rawText || '')
      .replace(/\b(?:note\s*:|do\s+not\b|don'?t\b)[^\n]*/gi, ' ')
      .replace(/\b(?:no|without|avoid|exclude|zero|skip)\s+(?:added\s+)?(?:milk|sugar|dairy|sweeteners?|toppings?|oil|ghee|butter|rice|bread|paneer|tofu|cheese|egg\s*whites?|whole\s*eggs?|eggs?|nuts?|honey|cream)\b/gi, ' ');
    text = text.toLowerCase();
    text = text.replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half)\b/g, m => wordMap[m] || m);
    text = text
      .replace(/(\d+(?:\.\d+)?)\s*(?:grms?|grams?|gms?|gm|g)\b\.?/gi, '$1 g ')
      .replace(/(\d+(?:\.\d+)?)\s*(?:ml)\b\.?/gi, '$1 ml ')
      .replace(/\((?![^)]*\d+\s*(?:g|ml|scoop|slice|piece|chapati|roti)\b)[^)]*\)/gi, ' ');
    return text.replace(/\s+/g, ' ').trim();
  }

  function toTitleCaseClean(s) {
    return String(s || '').trim().split(/\s+/).filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  }

  function extractContainerDishMeta(rawText) {
    const wordMap = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', half: '0.5' };
    let text = String(rawText || '')
      .replace(/\b(?:note\s*:|do\s+not\b|don'?t\b)[^\n]*/gi, ' ')
      .replace(/\b(?:no|without|avoid|exclude|zero|skip)\s+(?:added\s+)?(?:milk|sugar|dairy|sweeteners?|toppings?|oil|ghee|butter|rice|bread|paneer|tofu|cheese|egg\s*whites?|whole\s*eggs?|eggs?|nuts?|honey|cream)\b/gi, ' ')
      .replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half)\b/gi, m => wordMap[m.toLowerCase()] || m)
      .replace(/(\d+(?:\.\d+)?)\s*(?:grms?|grams?|gms?|gm|g)\b\.?/gi, '$1 g ')
      .replace(/(\d+(?:\.\d+)?)\s*(?:ml)\b\.?/gi, '$1 ml ')
      .replace(/\s+/g, ' ').trim();

    let detectedDishTitle = '';
    let detectedServingSize = '';
    let cleanedBody = text;

    const explicitWeightUnitRx = /\d+(?:\.\d+)?\s*(?:g|ml|kg|tsp|tbsp|scoop|scoops|slice|slices|pcs?|piece|pieces|katori|bowl|cup|glass|egg|roti|chapati)\b/i;
    const containerVolumeRx = /\b\d+(?:\.\d+)?\s*(?:ml|l|g|oz)?\s*(?:sized\s+|size\s+)?(?:bowl|katori|plate|cup|mug|glass|dabba|tiffin|container|box|pot|pan|kadhai|kadai|skillet|platter|serving)\b(?:\s+of\b)?/gi;

    const preambleRx = /^(?:(?:today|yesterday|this\s+morning|tonight|for\s+(?:breakfast|lunch|dinner|post-workout|pre-workout|snack))\s*,?\s*)*(?:(?:i\s+just|i\s+also|i|we)\s+)?(?:(?:had|ate|eat|eaten|took|drank|made|cooked|prepared|consumed)\s+)*(?:a|an|some|the|my)?\s*(?:(\d+(?:\.\d+)?)\s*(ml|g|katori|bowl|plate|cup|glass|serving)(?:\s+(?:bowl|plate|cup|katori|glass|serving))?\s+(?:of\s+)?)?([a-z0-9\s\-']+?)\s+\b(?:made\s+with|made\s+from|prepared\s+with|prepared\s+using|cooked\s+with|cooked\s+using|using|containing|with\s+ingredients)\b[:\s]*(.+)$/i;
    const pm = text.match(preambleRx);
    if (pm) {
      const cQty = pm[1] || '';
      const cUnit = (pm[2] || '').toLowerCase();
      const rawTitle = (pm[3] || '').trim();
      const restIngredients = (pm[4] || '').trim();
      const hasCommaBefore = /,\s*\d/.test(rawTitle);
      const hasExplicitWeightsAfter = explicitWeightUnitRx.test(restIngredients);

      if (!hasCommaBefore && hasExplicitWeightsAfter && rawTitle.length >= 3) {
        detectedDishTitle = toTitleCaseClean(rawTitle.replace(/^(?:of|a|an|my)\s+/i, ''));
        if (cQty && cUnit) {
          const headSlice = pm[0].slice(0, Math.max(0, pm[0].indexOf(rawTitle)));
          const contWord = /\bbowl\b/i.test(headSlice) ? 'bowl' : (/\bplate\b/i.test(headSlice) ? 'plate' : (/\bcup\b/i.test(headSlice) ? 'cup' : (/\bglass\b/i.test(headSlice) ? 'glass' : 'serving')));
          detectedServingSize = cUnit === 'ml' || cUnit === 'g' ? `1 ${contWord} (${cQty} ${cUnit})` : `${cQty} ${cUnit}`;
        }
        cleanedBody = restIngredients;
      }
    }

    // Requirement 2: Ignore ALL container/bowl volumes whenever explicit ingredient gram/ml quantities are present
    const bodyWithoutContainers = cleanedBody.replace(containerVolumeRx, ' ').replace(/\s+/g, ' ').trim();
    if (explicitWeightUnitRx.test(bodyWithoutContainers) && bodyWithoutContainers !== cleanedBody) {
      if (!detectedServingSize) {
        const cm = cleanedBody.match(containerVolumeRx);
        if (cm && cm[0]) detectedServingSize = cm[0].replace(/\s+of\b/i, '').trim();
      }
      cleanedBody = bodyWithoutContainers;
    }

    return { detectedDishTitle, detectedServingSize, cleanedBody };
  }

  function stripLeadingActionVerbs(clause) {
    let s = String(clause || '').trim();
    const leadRx = /^(?:(?:today|yesterday|for\s+(?:breakfast|lunch|dinner|post-workout|pre-workout|snack))\s*,?\s*|(?:i\s+just|i\s+also|i|we|my|and|with|plus|then|also|had|ate|eat|eaten|took|drank|drink|made|cooked|prepared|consumed|used|added|got|a|an|the|some|about|around|roughly|approx(?:imately)?|coated\s+in|tossed\s+(?:with|in)|air[- ]?fried\s+(?:and\s+)?(?:tossed\s+)?(?:with|in)?|pan[- ]?fried\s+(?:with|in)?|stir[- ]?fried\s+(?:with|in)?|cooked\s+(?:with|in)?|mixed\s+(?:with|in)?|roasted\s+(?:with|in)?|topped\s+(?:with|in)?|garnished\s+(?:with|in)?)\b[\s,:-]*)/i;
    for (let k = 0; k < 6; k++) {
      const next = s.replace(leadRx, '').trim();
      if (next === s) break;
      s = next;
    }
    return s;
  }

  function splitNutritionClauses(rawText, skipPreambleExtract = false) {
    let bodyText = skipPreambleExtract ? String(rawText || '') : extractContainerDishMeta(rawText).cleanedBody;
    // If prompt has a title/summary line ending with ":" followed by bulleted ingredients, drop the title summary line to avoid double-counting
    if (/\n\s*[-•*]/.test(bodyText)) {
      bodyText = bodyText.replace(/^[^\n]*\b(?:total\s+(?:raw|cooked|marinated)?\s*weight|ingredients?|recipe|breakdown)\b[^\n]*:\s*\n/i, '');
    }
    const clean = bodyText
      .replace(/\(\s*(?:not|no|without|zero|avoid|exclude)\b[^)]*\)/gi, ' ')
      .replace(/\b(?:note|cooking\s*method)\s*:[^\n]*/gi, ' ')
      .replace(/\b(?:do\s+not|don'?t)\b[^\n]*/gi, ' ')
      .replace(/\b(?:no|without|avoid|exclude|zero|skip)\s+(?:(?:extra|additional|added)\s+)*(?:(?:milk|sugar|dairy|sweeteners?|toppings?|oil|ghee|butter|rice|bread|paneer|tofu|cheese|egg\s*whites?|whole\s*eggs?|eggs?|nuts?|honey|cream)(?:\s*(?:,|or|and|\/)\s*)?)+/gi, ' ')
      .replace(/\d+(?:\.\d+)?\s*(?:grms?|grams?|gms?|gm|g)\s+[^(\n]*?\b(?:marinade|dressing|sauce|seasoning)\s*\(([^)]+)\)/gi, '$1');

    const wordMap = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', half: '0.5' };
    let norm = clean
      .replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half)\b/gi, m => wordMap[m.toLowerCase()] || m)
      .replace(/(\d+(?:\.\d+)?)\s*(?:grms?|grams?|gms?|gm|g)\b\.?/gi, '$1 g ')
      .replace(/(\d+(?:\.\d+)?)\s*(?:ml)\b\.?/gi, '$1 ml ')
      .replace(/\bfor\s+(?:breakfast|lunch|dinner|snack)\b\s*,?\s*(?:i\s+had|i\s+ate|had|ate)?\s*/gi, '')
      .replace(/\b(ginger)\s+and\s+(garlic)\b/gi, '$1__AND__$2')
      .replace(/\b(garlic)\s+and\s+(ginger)\b/gi, '$1__AND__$2')
      .replace(/,?\s*\b(?:coated|marinated|tossed|sauteed|sautéed|roasted|baked|grilled|boiled|steamed|mixed|blended|topped|garnished|seasoned|drizzled|air[- ]?fried|pan[- ]?fried|stir[- ]?fried)\b(?:\s+and\s+\b(?:air[- ]?fried|tossed|coated|cooked|mixed|roasted|baked)\b)*\s+(?:with|in|using|into|over|on)\b/gi, ', ');

    const compositeMarkers = [];
    norm = norm.replace(/(\d+(?:\.\d+)?\s*(?:g|ml|katori|bowl|cup)\s+(?:of\s+)?[^,;.\n]*?\b(?:made\s+with|made\s+from|prepared\s+with)\b[^.\n]*?(?:\b(?:cooked|pressure[- ]cooked|sauteed|sautéed|fried|boiled|made)\s+(?:in|with)\s+[a-z\s]+oil\b|[a-z\s]+oil\b|\bghee\b)?)(?=\s*,\s*\d|\s*,\s*and\s+\d|\s*\.|\s*$)/gi, (full) => {
      const afterPart = full.split(/\b(?:made\s+with|made\s+from|prepared\s+with)\b/i)[1] || '';
      if (/\d+(?:\.\d+)?\s*(?:g|ml|kg|tsp|tbsp|scoop|pcs|katori|bowl|cup)\b/i.test(afterPart)) {
        return full;
      }
      const idx = compositeMarkers.length;
      compositeMarkers.push(full.trim());
      return `\n__COMPOSITE_${idx}__\n`;
    });

    const parts = norm
      .split(/[\n;•—]+|(?:\s+-\s+)|(?:^\s*-\s*)|,\s*(?:and\s+)?|\s+\band\b\s+(?=\d)|\s+\b(?:with|plus)\b\s+(?=\d)/im)
      .map(s => stripLeadingActionVerbs(s.replace(/__AND__/g, ' and ').replace(/\s+/g, ' ').trim()))
      .filter(s => s && !isLikelyNonFoodFragment(s));

    return parts.map(p => {
      const m = p.match(/^__COMPOSITE_(\d+)__$/);
      if (m) return { type: 'composite', text: (compositeMarkers[Number(m[1])] || p).replace(/__AND__/g, ' and ') };
      return { type: 'single', text: p };
    });
  }

  function expandCompositeDish(clauseText) {
    const wtMatch = clauseText.match(/(\d+(?:\.\d+)?)\s*(g|ml|katori|bowl|cup)\b/i);
    if (!wtMatch) return null;
    const rawNum = parseFloat(wtMatch[1]) || 150;
    const rawUnit = wtMatch[2].toLowerCase();
    const totalGrams = rawUnit === 'g' || rawUnit === 'ml' ? rawNum : rawNum * 150;

    // Detect named sub-ingredients inside the composite description
    const afterMade = clauseText.split(/\b(?:made\s+with|made\s+from|prepared\s+with)\b/i)[1] || clauseText;
    const oilFoods = [];
    const baseFoods = [];
    const seenIds = new Set();

    // Sort longest keywords first across all curated foods
    for (const food of FYN_CLINICAL_FOODS) {
      if (food.id === 'mix_sabzi' || food.id === 'water' || food.id === 'salad') continue;
      const hit = food.kw.some(k => new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(afterMade));
      if (hit && !seenIds.has(food.id)) {
        seenIds.add(food.id);
        if (food.category === 'Fats & Oils') oilFoods.push(food);
        else baseFoods.push(food);
      }
    }

    if (baseFoods.length === 0) {
      const mixFood = FYN_CLINICAL_FOODS.find(f => f.id === 'mix_sabzi');
      return mixFood ? [scalePer100(mixFood.per100, totalGrams, mixFood.name, `${round1(totalGrams)}g`, 'IFCT / HealthifyMe Mixed Dish')] : null;
    }

    const oilGrams = oilFoods.length > 0 ? Math.min(8, Math.max(3, round1(totalGrams * 0.04))) : 0;
    const remainingG = Math.max(10, totalGrams - oilGrams);

    // Slight natural weight distribution (starchy root like potato slightly higher share than capsicum/peas)
    const rawWeights = baseFoods.map(f => (f.id === 'potato' || f.id === 'cauliflower' ? 1.3 : f.id === 'capsicum' ? 0.75 : 1.0));
    const weightSum = rawWeights.reduce((a, b) => a + b, 0) || 1;

    const results = [];
    let allocated = 0;
    baseFoods.forEach((food, idx) => {
      const g = idx === baseFoods.length - 1
        ? round1(remainingG - allocated)
        : Math.max(5, Math.round((remainingG * rawWeights[idx]) / weightSum));
      allocated += g;
      results.push(scalePer100(food.per100, Math.max(1, g), food.name, `${Math.max(1, g)}g`, 'IFCT / HealthifyMe Sabzi Split'));
    });

    if (oilFoods.length > 0) {
      const perOilG = round1(oilGrams / oilFoods.length);
      oilFoods.forEach(oil => {
        results.push(scalePer100(oil.per100, perOilG, oil.name, `${perOilG}g`, 'IFCT / HealthifyMe Cooking Oil'));
      });
    }
    return results;
  }

  function parseSingleFoodClause(clauseText) {
    const working = String(clauseText || '').trim();
    if (!working) return [];

    // 1. Check for explicit "weighing X g/ml" override (e.g. "1 whole wheat chapati weighing 58 g")
    const weighingMatch = working.match(/\bweighing\s+(\d+(?:\.\d+)?)\s*(g|ml)\b/i);

    const hits = [];
    let remainingText = working;
    const kwPairs = [];
    for (const food of FYN_CLINICAL_FOODS) {
      for (const k of food.kw) {
        kwPairs.push({ k, food });
      }
    }
    kwPairs.sort((a, b) => b.k.length - a.k.length);
    const seenFoodIds = new Set();
    const adjRx = '(?:(?:boiled|cooked|steamed|raw|fresh|homemade|chopped|diced|sliced|sauteed|sautéed|roasted|grilled|fried|air-fried|air fried|pan-fried|stir-fried|boneless|skinless|homestyle|spicy|crispy|shredded|plain|low-fat|low fat|whole-wheat|whole wheat|whole|dry|dried|soaked|overnight|sprouted|toasted|crushed|ground|powdered|hulled|salted|unsalted|toned|double toned|skimmed|skim|full-cream|full cream|sweetened|unsweetened|warm|chilled|cold|hot|lukewarm|organic|mixed|drained|dark|light|black|white|green|red|yellow|drinking)\\s+){0,6}';

    for (const pair of kwPairs) {
      const food = pair.food;
      if (seenFoodIds.has(food.id)) continue;
      if (food.id === 'curd' && (seenFoodIds.has('skyr') || seenFoodIds.has('greek_yogurt'))) continue;
      const escMatched = pair.k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (!new RegExp(`\\b${escMatched}\\b`, 'i').test(remainingText)) continue;
      seenFoodIds.add(food.id);
      const matchedKw = pair.k;

      let chosenNum = food.defaultQty || 100;
      let chosenUnit = food.defaultUnit || 'g';
      let explicitSpan = null;

      if (weighingMatch) {
        chosenNum = parseFloat(weighingMatch[1]);
        chosenUnit = weighingMatch[2].toLowerCase();
        explicitSpan = weighingMatch[0];
      } else {
        for (const k of food.kw) {
          const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const preRx = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(g|gm|gms|grams?|ml|kg|scoop|scoops|slice|slices|piece|pieces|pcs?|chapati|roti|katori|bowl|bowls|cup|cups|glass|tbsp|tsp|floret|florets|large|medium|small)?\\s*(?:of\\s+)?${adjRx}\\b${esc}\\b`, 'i');
          const flexPreRx = new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(g|gm|gms|grams?|ml|kg|scoop|scoops|slice|slices|piece|pieces|pcs?|chapati|roti|katori|bowl|bowls|cup|cups|glass|tbsp|tsp)\\s+(?:of\\s+)?(?:[a-z-]+\\s+){0,5}\\b${esc}\\b`, 'i');
          const postRx = new RegExp(`\\b${esc}\\b\\s*(?:\\([a-z\\s]+\\)\\s*)?(?::|-|about|weighing)?\\s*(\\d+(?:\\.\\d+)?)\\s*(g|gm|gms|grams?|ml|kg|scoop|scoops|slice|slices|piece|pieces|pcs?|katori|bowl|cup|tbsp|tsp)?`, 'i');
          const m = remainingText.match(preRx) || remainingText.match(flexPreRx) || remainingText.match(postRx);
          if (m) {
            chosenNum = parseFloat(m[1]) || chosenNum;
            let rawU = (m[2] || '').toLowerCase();
            if (['gm', 'gms', 'gram', 'grams'].includes(rawU)) rawU = 'g';
            chosenUnit = rawU || (chosenNum > 8 && food.unitG.g && !food.unitG.pcs ? 'g' : (food.defaultUnit || 'g'));
            if (chosenUnit === 'piece' || chosenUnit === 'pieces' || chosenUnit === 'pc') chosenUnit = 'pcs';
            if (chosenUnit === 'chapati' || chosenUnit === 'roti') chosenUnit = 'pcs';
            if (chosenUnit === 'scoops') chosenUnit = 'scoop';
            if (chosenUnit === 'slices') chosenUnit = 'slice';
            explicitSpan = m[0];
            break;
          }
        }
      }

      if (explicitSpan) {
        remainingText = remainingText.replace(explicitSpan, ' ');
      }
      const escHit = matchedKw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      remainingText = remainingText.replace(new RegExp(`\\b${escHit}\\b`, 'gi'), ' ');

      const grams = resolveGramWeight(food, chosenNum, chosenUnit);
      const dispUnit = (chosenUnit === 'g' || chosenUnit === 'ml') ? chosenUnit : ` ${chosenUnit}`;
      const qtyStr = `${Number.isInteger(chosenNum) ? chosenNum : +chosenNum.toFixed(1)}${dispUnit}`;
      hits.push({ ...scalePer100(food.per100, grams, food.name, qtyStr), foodId: food.id, _explicit: !!explicitSpan });
    }

    // Spelling-mistake / typo recovery pass on unmatched words in remainingText
    const cleanLeftover = remainingText.replace(/\s+/g, ' ').trim();
    if (cleanLeftover.length >= 4) {
      const segRx = /(\d+(?:\.\d+)?)\s*(g|gm|gms|grams?|ml|kg|scoop|scoops|slice|slices|piece|pieces|pcs?|chapati|roti|katori|bowl|bowls|cup|cups|glass|tbsp|tsp|floret|florets)?\s*(?:of\s+)?([a-zA-Z][a-zA-Z\s-]{2,28}?)(?=\s+\d|\s*,|\s+and\b|\s+with\b|$)/gi;
      let sm;
      while ((sm = segRx.exec(cleanLeftover)) !== null) {
        const candFoodTxt = sm[3].replace(/\b(and|with|of|in|fresh|raw|boiled|cooked|chopped)\b/gi, ' ').trim();
        if (candFoodTxt.length < 4) continue;
        const fuzzy = fuzzyMatchLocalClinicalFood(candFoodTxt);
        if (!fuzzy || seenFoodIds.has(fuzzy.id)) continue;
        seenFoodIds.add(fuzzy.id);
        let cNum = parseFloat(sm[1]) || fuzzy.defaultQty || 100;
        let cUnit = (sm[2] || '').toLowerCase();
        if (['gm', 'gms', 'gram', 'grams'].includes(cUnit)) cUnit = 'g';
        if (!cUnit) cUnit = (cNum > 8 && fuzzy.unitG.g && !fuzzy.unitG.pcs) ? 'g' : (fuzzy.defaultUnit || 'g');
        if (['piece', 'pieces', 'pc', 'chapati', 'roti'].includes(cUnit)) cUnit = 'pcs';
        const grams = resolveGramWeight(fuzzy, cNum, cUnit);
        const dispUnit = (cUnit === 'g' || cUnit === 'ml') ? cUnit : ` ${cUnit}`;
        const qtyStr = `${Number.isInteger(cNum) ? cNum : +cNum.toFixed(1)}${dispUnit}`;
        hits.push({ ...scalePer100(fuzzy.per100, grams, fuzzy.name, qtyStr), foodId: fuzzy.id, _explicit: true });
      }
      // If whole remaining clause is a single misspelled ingredient without a qty (e.g. "beetrot")
      if (hits.length === 0 && !/\d/.test(cleanLeftover)) {
        const fuzzySolo = fuzzyMatchLocalClinicalFood(cleanLeftover);
        if (fuzzySolo && !seenFoodIds.has(fuzzySolo.id)) {
          seenFoodIds.add(fuzzySolo.id);
          const cNum = fuzzySolo.defaultQty || 100;
          const cUnit = fuzzySolo.defaultUnit || 'g';
          const grams = resolveGramWeight(fuzzySolo, cNum, cUnit);
          const dispUnit = (cUnit === 'g' || cUnit === 'ml') ? cUnit : ` ${cUnit}`;
          hits.push({ ...scalePer100(fuzzySolo.per100, grams, fuzzySolo.name, `${cNum}${dispUnit}`), foodId: fuzzySolo.id, _explicit: false });
        }
      }
    }
    return hits;
  }

  function parseExplicitQtyUnit(rawQty) {
    const s = String(rawQty || '').toLowerCase().trim();
    if (!s) return null;
    const paren = s.match(/\((\d+(?:\.\d+)?)\s*(g|gm|gms|grams?|ml|kg|tsp|tbsp|scoop|scoops|pcs?)\)/i);
    const m = paren || s.match(/(\d+(?:\.\d+)?)\s*(g|gm|gms|grams?|ml|kg|scoop|scoops|slice|slices|piece|pieces|pcs?|katori|bowl|bowls|cup|cups|glass|tbsp|tsp|floret|florets|medium|large|small|serving)?\b/i);
    if (!m) return null;
    const num = parseFloat(m[1]);
    if (!(num > 0)) return null;
    let unit = (m[2] || '').toLowerCase();
    if (['gm', 'gms', 'gram', 'grams'].includes(unit)) unit = 'g';
    if (['piece', 'pieces', 'pc'].includes(unit)) unit = 'pcs';
    if (unit === 'scoops') unit = 'scoop';
    if (unit === 'slices') unit = 'slice';
    return { num, unit, hasExplicitUnit: !!m[2] };
  }

  function reconcileRecipeWithVoiceAndDb(analysis, voiceText = '') {
    if (!analysis || typeof analysis !== 'object') return analysis;
    const items = Array.isArray(analysis.ingredients_breakdown) ? analysis.ingredients_breakdown : [];
    if (items.length === 0) return analysis;

    // Extract explicit spoken weights keyed by clinical food id so user quantities ALWAYS override DB defaults
    const spokenByFoodId = {};
    if (voiceText) {
      const voiceClean = normalizeVoiceText(voiceText);
      const clauses = splitNutritionClauses(voiceClean);
      for (const cl of clauses) {
        if (cl.type !== 'single') continue;
        const parsedHits = parseSingleFoodClause(cl.text);
        for (const h of parsedHits) {
          if (h.foodId && h._explicit) {
            spokenByFoodId[h.foodId] = h;
          }
        }
      }
    }

    const microsSum = {
      sodium_mg: 0, potassium_mg: 0, calcium_mg: 0, phosphorus_mg: 0,
      iron_mg: 0, magnesium_mg: 0, zinc_mg: 0, cholesterol_mg: 0,
      vitamin_b12_mcg: 0, vitamin_d_iu: 0, saturated_fat_g: 0, unsaturated_fat_g: 0, omega3_g: 0
    };
    let totCal = 0, totP = 0, totC = 0, totF = 0, totFib = 0;

    const cleanedItems = items.filter(ing => {
      const nm = String(ing.ingredient || '').trim();
      if (!nm || isLikelyNonFoodFragment(nm)) return false;
      if (/^(?:i\s+)?(?:had|ate|made|cooked|for)\b/i.test(nm) && !matchLocalClinicalFood(nm)) return false;
      return true;
    });

    const vtLower = String(voiceText || '').toLowerCase();
    const hasSpokenChilliSauce = /\bchill?i\s+(?:garlic\s+)?sauce\b|\bchill?i\s+sauce\s+with\s+ginger/.test(vtLower);
    const updatedItems = cleanedItems.map(ing => {
      let matched = matchLocalClinicalFood(`${ing.ingredient || ''}`);
      if (hasSpokenChilliSauce && /\bgarlic\s+sauce\b/i.test(String(ing.ingredient || ''))) {
        matched = FYN_CLINICAL_FOODS.find(f => f.id === 'chilli_sauce') || matched;
      }
      const spokenOverride = matched ? spokenByFoodId[matched.id] : null;
      const parsedIng = parseExplicitQtyUnit(ing.quantity || '');
      const isLabelSource = /label|packag|ocr/i.test(String(ing.source || '')) && !matched;

      let grams = Number(ing.weight_g || 0);
      let qtyStr = ing.quantity || '';

      if (spokenOverride) {
        grams = spokenOverride.weight_g;
        qtyStr = spokenOverride.quantity;
      } else if (parsedIng && (parsedIng.hasExplicitUnit || !(grams > 0))) {
        const effUnit = parsedIng.unit || (matched?.unitG?.g && parsedIng.num > 8 ? 'g' : (matched?.defaultUnit || 'g'));
        grams = resolveGramWeight(matched || { unitG: {} }, parsedIng.num, effUnit);
        const dispU = (effUnit === 'g' || effUnit === 'ml') ? effUnit : ` ${effUnit}`;
        qtyStr = `${Number.isInteger(parsedIng.num) ? parsedIng.num : +parsedIng.num.toFixed(1)}${dispU}`;
      } else if (!(grams > 0) && matched) {
        grams = resolveGramWeight(matched, matched.defaultQty || 100, matched.defaultUnit || 'g');
        const du = (matched.defaultUnit === 'g' || matched.defaultUnit === 'ml') ? matched.defaultUnit : ` ${matched.defaultUnit}`;
        qtyStr = `${matched.defaultQty}${du}`;
      }

      if (matched && !isLabelSource) {
        const scaled = scalePer100(
          matched.per100,
          grams,
          matched.name || ing.ingredient,
          qtyStr,
          ing.source || 'IFCT & USDA Nutrition DB'
        );
        totCal += scaled.calories;
        totP += scaled.protein;
        totC += scaled.carbs;
        totF += scaled.fat;
        totFib += scaled.fiber;
        Object.keys(microsSum).forEach(mk => {
          microsSum[mk] += Number(scaled.micros?.[mk] || 0);
        });
        return {
          ...ing,
          ingredient: matched.id === 'toned_milk' || matched.id === 'full_cream_milk' ? matched.name : (ing.ingredient || matched.name),
          quantity: scaled.quantity,
          weight_g: scaled.weight_g,
          calories: scaled.calories,
          protein: scaled.protein,
          carbs: scaled.carbs,
          fat: scaled.fat,
          fiber: scaled.fiber,
          per100: scaled.per100,
          micros: scaled.micros
        };
      }

      totCal += Number(ing.calories || 0);
      totP += Number(ing.protein || 0);
      totC += Number(ing.carbs || 0);
      totF += Number(ing.fat || 0);
      totFib += Number(ing.fiber || 0);
      if (ing.micros) {
        Object.keys(microsSum).forEach(mk => {
          microsSum[mk] += Number(ing.micros[mk] || 0);
        });
      }
      return { ...ing, quantity: qtyStr || ing.quantity, weight_g: grams || ing.weight_g };
    });

    const hasComputedMicros = updatedItems.some(it => !!it.micros);
    if (hasComputedMicros) {
      Object.keys(microsSum).forEach(mk => {
        microsSum[mk] = mk.endsWith('_mg') && !['iron_mg', 'zinc_mg'].includes(mk)
          ? Math.round(microsSum[mk])
          : round2(microsSum[mk]);
      });
    }

    return {
      ...analysis,
      calories: Math.round(totCal),
      protein: round1(totP),
      carbs: round1(totC),
      fat: round1(totF),
      fiber: round1(totFib),
      micros: hasComputedMicros ? microsSum : analysis.micros,
      ingredients_breakdown: updatedItems
    };
  }

  function deriveMealTypeFromTimestamp(timeOrDate = null) {
    let hours = null;
    let mins = 0;
    if (typeof timeOrDate === 'string' && timeOrDate.trim()) {
      const m = timeOrDate.trim().match(/(\d{1,2}):(\d{2})/);
      if (m) {
        hours = parseInt(m[1], 10);
        mins = parseInt(m[2], 10);
      }
    }
    if (hours === null || isNaN(hours)) {
      const d = timeOrDate instanceof Date ? timeOrDate : (timeOrDate ? new Date(timeOrDate) : new Date());
      const valid = !isNaN(d.getTime()) ? d : new Date();
      hours = valid.getHours();
      mins = valid.getMinutes();
    }
    const totalMin = hours * 60 + mins;
    if (totalMin >= 5 * 60 && totalMin <= 11 * 60 + 59) return 'Breakfast';
    if (totalMin >= 12 * 60 && totalMin <= 16 * 60 + 59) return 'Lunch';
    if (totalMin >= 17 * 60 && totalMin <= 19 * 60 + 29) return 'Snack';
    return 'Dinner';
  }

  function computeDeterministicMealFromLineItems(rawLineItems, voiceText = '', defaultMealType = '', options = {}) {
    const hasLabelImages = !!options.hasLabelImages;
    const modelSource = options.source || 'ifct-usda-clinical-engine';
    const voiceClean = String(voiceText || '').trim();
    const meta = extractContainerDishMeta(voiceClean);

    const spokenByFoodId = {};
    if (voiceClean) {
      const clauses = splitNutritionClauses(meta.cleanedBody, true);
      for (const cl of clauses) {
        if (cl.type !== 'single') continue;
        const parsedHits = parseSingleFoodClause(cl.text);
        for (const h of parsedHits) {
          if (h.foodId && h._explicit) {
            spokenByFoodId[h.foodId] = h;
          }
        }
      }
    }

    const vtLower = voiceClean.toLowerCase();
    const hasSpokenChilliSauce = /\bchill?i\s+(?:garlic\s+)?sauce\b|\bchill?i\s+sauce\s+with\s+ginger/.test(vtLower);
    const items = (Array.isArray(rawLineItems) ? rawLineItems : []).filter(it => {
      const nm = String(it?.name || it?.ingredient || '').trim();
      if (!nm || isLikelyNonFoodFragment(nm)) return false;
      if (/^(?:\d+\s*(?:ml|l|g)?\s*)?(?:bowl|katori|plate|cup|container|serving)$/i.test(nm)) return false;
      if (/^(?:i\s+)?(?:had|ate|made|cooked|for)\b/i.test(nm) && !matchLocalClinicalFood(nm)) return false;
      return true;
    });

    const lineItems = [];
    const finalItems = [];
    const microsSum = {
      sodium_mg: 0, potassium_mg: 0, calcium_mg: 0, phosphorus_mg: 0,
      iron_mg: 0, magnesium_mg: 0, zinc_mg: 0, cholesterol_mg: 0,
      vitamin_b12_mcg: 0, vitamin_d_iu: 0, saturated_fat_g: 0, unsaturated_fat_g: 0, omega3_g: 0
    };
    let rawCal = 0, rawP = 0, rawC = 0, rawF = 0, rawFib = 0;

    for (const rawIt of items) {
      const origName = String(rawIt.canonical_food_key || rawIt.raw_phrase || rawIt.name || rawIt.ingredient || '').trim();
      let matched = matchLocalClinicalFood(origName) || (rawIt.raw_phrase ? matchLocalClinicalFood(rawIt.raw_phrase) : null);
      if (hasSpokenChilliSauce && /\bgarlic\s+sauce\b/i.test(origName)) {
        matched = FYN_CLINICAL_FOODS.find(f => f.id === 'chilli_sauce') || matched;
      }

      const spokenOverride = matched ? spokenByFoodId[matched.id] : null;
      let grams = Number(rawIt.grams ?? rawIt.weight_g ?? 0);
      if (spokenOverride && spokenOverride.weight_g > 0) {
        grams = spokenOverride.weight_g;
      } else if (!(grams > 0)) {
        const parsedIng = parseExplicitQtyUnit(rawIt.quantity || rawIt.raw_phrase || '');
        if (parsedIng) {
          const effUnit = parsedIng.unit || (matched?.unitG?.g && parsedIng.num > 8 ? 'g' : (matched?.defaultUnit || 'g'));
          grams = resolveGramWeight(matched || { unitG: {} }, parsedIng.num, effUnit);
        } else if (matched) {
          grams = resolveGramWeight(matched, matched.defaultQty || 100, matched.defaultUnit || 'g');
        } else {
          grams = 100;
        }
      }

      const expOv = rawIt.explicit_override;
      const hasExplicitMacroOv = Boolean(expOv && expOv.is_explicit && grams > 0 && expOv.kcal != null);
      const fb = rawIt.fallback_per_100g || {};
      const fbMicros = fb.micros || {};
      const mappedFbMicros = {
        ca: Number(fbMicros.ca_mg ?? 0),
        fe: Number(fbMicros.fe_mg ?? 0),
        mg: Number(fbMicros.mg_mg ?? 0),
        zn: Number(fbMicros.zn_mg ?? 0),
        na: Number(fbMicros.na_mg ?? 0),
        k: Number(fbMicros.k_mg ?? 0),
        phos: Number(fbMicros.phos_mg ?? 0),
        chol: Number(fbMicros.chol_mg ?? 0),
        b12: Number(fbMicros.b12_mcg ?? 0),
        vitd: Number(fbMicros.vitd_iu ?? 0)
      };

      const useLocalCalibratedPer100 = !hasExplicitMacroOv && matched && !hasLabelImages && !/label|packag|ocr/i.test(String(rawIt.source || ''));
      const rawPer100 = hasExplicitMacroOv ? {
        name: origName || rawIt.raw_phrase || 'Custom Ingredient',
        grams,
        kcal_per_100g: (Number(expOv.kcal || 0) * 100) / grams,
        protein_per_100g: (Number(expOv.protein_g || 0) * 100) / grams,
        carbs_per_100g: (Number(expOv.carbs_g || 0) * 100) / grams,
        fat_per_100g: (Number(expOv.fat_g || 0) * 100) / grams,
        fiber_per_100g: (Number(expOv.fiber_g || 0) * 100) / grams
      } : (useLocalCalibratedPer100 ? {
        name: origName || matched.name,
        grams,
        kcal_per_100g: matched.per100.cal,
        protein_per_100g: matched.per100.p,
        carbs_per_100g: matched.per100.c,
        fat_per_100g: matched.per100.f,
        fiber_per_100g: matched.per100.fib
      } : {
        name: origName,
        grams,
        kcal_per_100g: fb.kcal ?? rawIt.kcal_per_100g ?? rawIt.per100?.cal ?? (grams > 0 ? (Number(rawIt.calories || 0) * 100) / grams : 0),
        protein_per_100g: fb.protein_g ?? rawIt.protein_per_100g ?? rawIt.per100?.p ?? (grams > 0 ? (Number(rawIt.protein || 0) * 100) / grams : 0),
        carbs_per_100g: fb.net_carbs_g ?? rawIt.carbs_per_100g ?? rawIt.per100?.c ?? (grams > 0 ? (Number(rawIt.carbs || 0) * 100) / grams : 0),
        fat_per_100g: fb.fat_g ?? rawIt.fat_per_100g ?? rawIt.per100?.f ?? (grams > 0 ? (Number(rawIt.fat || 0) * 100) / grams : 0),
        fiber_per_100g: fb.fiber_g ?? rawIt.fiber_per_100g ?? rawIt.per100?.fib ?? (grams > 0 ? (Number(rawIt.fiber || 0) * 100) / grams : 0)
      });

      const capped = validateLineItemPer100(rawPer100);
      lineItems.push(capped);

      const mergedPer100 = {
        ...(matched?.per100 || {}),
        ...mappedFbMicros,
        ...(rawIt.per100 || {}),
        cal: capped.kcal_per_100g,
        p: capped.protein_per_100g,
        c: capped.carbs_per_100g,
        f: capped.fat_per_100g,
        fib: capped.fiber_per_100g
      };

      const factor = capped.grams / 100;
      rawCal += factor * capped.kcal_per_100g;
      rawP += factor * capped.protein_per_100g;
      rawC += factor * capped.carbs_per_100g;
      rawF += factor * capped.fat_per_100g;
      rawFib += factor * capped.fiber_per_100g;

      const displayName = (matched && (matched.id === 'toned_milk' || matched.id === 'full_cream_milk'))
        ? matched.name
        : (origName || (matched ? matched.name : 'Ingredient'));
      const qtyStr = spokenOverride?.quantity || `${Number.isInteger(capped.grams) ? capped.grams : capped.grams}g`;
      const scaled = scalePer100(mergedPer100, capped.grams, displayName, qtyStr, useLocalCalibratedPer100 ? 'IFCT & USDA Clinical DB' : (rawIt.source || 'AI Line-Item Calculation'));

      Object.keys(microsSum).forEach(mk => {
        microsSum[mk] += Number(scaled.micros?.[mk] || 0);
      });

      finalItems.push(scaled);
    }

    if (finalItems.length === 0) {
      const fb = validateLineItemPer100({
        name: 'Custom Prepared Dish',
        grams: 100,
        kcal_per_100g: 220,
        protein_per_100g: 10,
        carbs_per_100g: 26,
        fat_per_100g: 8,
        fiber_per_100g: 3
      });
      lineItems.push(fb);
      rawCal = 220; rawP = 10; rawC = 26; rawF = 8; rawFib = 3;
      const p100Fb = { cal: 220, p: 10, c: 26, f: 8, fib: 3, na: 180, k: 220, ca: 45, phos: 120, fe: 1.4, mg: 28, zn: 1.0, chol: 10, b12: 0.2, vitd: 0, sat: 2.5, unsat: 5.0, omega3: 0.1 };
      finalItems.push(scalePer100(p100Fb, 100, 'Custom Prepared Dish', '100g', 'Voice Instructions'));
      microsSum.sodium_mg = 180; microsSum.potassium_mg = 220; microsSum.calcium_mg = 45;
      microsSum.phosphorus_mg = 120; microsSum.iron_mg = 1.4; microsSum.magnesium_mg = 28; microsSum.zinc_mg = 1.0;
    }

    let mType = defaultMealType && defaultMealType !== 'auto'
      ? defaultMealType
      : deriveMealTypeFromTimestamp(options?.mealTime || options?.timestamp || new Date());
    if (/\bbreakfast\b/.test(vtLower)) mType = 'Breakfast';
    else if (/\bsnack\b/.test(vtLower)) mType = 'Snack';
    else if (/\bdinner\b/.test(vtLower)) mType = 'Dinner';
    else if (/\blunch\b/.test(vtLower)) mType = 'Lunch';

    const nonWaterNames = finalItems.filter(x => x.ingredient !== 'Plain Drinking Water').map(x => x.ingredient);
    let dishTitle = meta.detectedDishTitle || '';
    if (!dishTitle) {
      if (nonWaterNames.length === 1) {
        dishTitle = finalItems.some(x => x.ingredient === 'Plain Drinking Water') ? `${nonWaterNames[0]} Water` : nonWaterNames[0];
      } else if (nonWaterNames.length >= 2) {
        dishTitle = nonWaterNames.slice(0, 3).join(' & ');
      } else {
        dishTitle = 'Custom Meal';
      }
    }

    Object.keys(microsSum).forEach(mk => {
      microsSum[mk] = mk.endsWith('_mg') && !['iron_mg', 'zinc_mg'].includes(mk)
        ? Math.round(microsSum[mk])
        : round2(microsSum[mk]);
    });

    const totP = round1(rawP);
    const totC = round1(rawC);
    const totF = round1(rawF);
    const totFib = round1(rawFib);
    const anyExplicit = items.some(x => x?.explicit_override?.is_explicit);
    const totCal = anyExplicit
      ? Math.round(rawCal)
      : Math.round((totP * 4) + (totC * 4) + (totF * 9) + (totFib * 2));

    return {
      dish_name: dishTitle,
      meal_type: mType,
      serving_size: meta.detectedServingSize || '1 complete prepared serving',
      calories: totCal,
      protein: totP,
      carbs: totC,
      fat: totF,
      fiber: totFib,
      micros: microsSum,
      line_items: lineItems,
      ingredients_breakdown: finalItems,
      cooking_method_notes: voiceClean || 'Prepared according to user narration.',
      clinical_dietitian_summary: `Clinical total: ${totCal} kcal • ${totP}g Protein • ${totC}g Carbs • ${totF}g Fat • ${totFib}g Dietary Fiber.`,
      health_score: totP >= 25 || totFib >= 5 ? 9 : 8,
      _source: modelSource
    };
  }

  async function parseVoiceAndLabelsClient(images = [], voiceText = '', defaultMealType = 'Lunch', geminiKey = '') {
    const voiceClean = String(voiceText || '').trim();
    const hasLabelImages = Array.isArray(images) && images.length > 0;

    // 0. Fast-Path for Text/Voice-Only Recipes: try instant local IFCT-2017 / USDA DB first (< 5ms)
    if (!hasLabelImages && voiceClean) {
      const fastMeta = extractContainerDishMeta(voiceClean);
      const fastClauses = splitNutritionClauses(fastMeta.cleanedBody, true);
      const fastMap = {};
      const fastOrder = [];
      let hasUnmatchedFoodClause = false;

      const addFastItem = (item) => {
        const key = item.ingredient;
        if (fastMap[key]) {
          if (!fastMap[key]._explicit || item._explicit) fastMap[key] = item;
        } else {
          fastOrder.push(key);
          fastMap[key] = item;
        }
      };

      for (const cl of fastClauses) {
        if (cl.type === 'composite') {
          const subItems = expandCompositeDish(cl.text);
          if (subItems && subItems.length) {
            subItems.forEach(addFastItem);
            continue;
          }
        }
        const singles = parseSingleFoodClause(cl.text);
        if (singles.length > 0) {
          singles.forEach(addFastItem);
        } else if (cl.text.length > 2 && !isLikelyNonFoodFragment(cl.text)) {
          hasUnmatchedFoodClause = true;
        }
      }

      if (fastOrder.length > 0 && !hasUnmatchedFoodClause) {
        const nonWaterOrder = fastOrder.filter(n => n !== 'Plain Drinking Water');
        const fastLineItems = [];
        for (const key of fastOrder) {
          if (key === 'Plain Drinking Water' && nonWaterOrder.length > 0) continue;
          const it = fastMap[key];
          if (!it) continue;
          fastLineItems.push({
            name: it.ingredient,
            grams: Number(it.weight_g || 0),
            kcal_per_100g: it.per100?.cal ?? 0,
            protein_per_100g: it.per100?.p ?? 0,
            carbs_per_100g: it.per100?.c ?? 0,
            fat_per_100g: it.per100?.f ?? 0,
            fiber_per_100g: it.per100?.fib ?? 0,
            per100: it.per100,
            quantity: it.quantity,
            source: it.source
          });
        }
        if (fastLineItems.length > 0) {
          return computeDeterministicMealFromLineItems(fastLineItems, voiceClean, defaultMealType, {
            hasLabelImages: false,
            source: 'ifct-usda-clinical-fast'
          });
        }
      }
    }

    // 1. Try Live Gemini AI (with 7s timeout per request so UI never hangs)
    if (geminiKey && (hasLabelImages || voiceClean)) {
      try {
        const parts = [];
        const prompt = `You are an expert clinical Indian dietitian calibrated to IFCT 2017 (NIN), HealthifyMe & USDA FoodData Central.
Analyze the user's packaging images and spoken/typed meal narration:
"${voiceClean || 'Ingredients from uploaded packaging labels.'}"

CRITICAL RULES:
1. Decompose the meal into individual base ingredients with exact grams ("grams") actually eaten.
2. Ignore container/serving volumes ("300 ml bowl", "1 katori", "1 plate") whenever explicit gram/ml weights for ingredients ("140g chicken", "15g cornflour") are present.
3. State defaults when unspecified: Default meat/poultry ("chicken breast 200g") to "cooked" unless the user writes "raw" or "marinated". Default "soya chunks" to "dry" unless "boiled" is stated (100g boiled ≈ 33g dry).
4. Respect explicit user macros: If the user writes exact macros or a note (e.g., "Custom Shake (35g): 143 kcal · P 28g · C 3g · F 2.1g" or "Calculate strictly for 200g raw marinated chicken thigh..."), set explicit_override.is_explicit = true and populate those exact values.
5. Use canonical_food_key from: chicken_breast_cooked, chicken_breast_raw, chicken_thigh_boneless_raw, chicken_thigh_boneless_cooked, soya_chunks_dry, soya_chunks_boiled, paneer_homemade, skyr_yogurt, curd_buffalo_homemade, egg_whole_boiled, egg_white_boiled, avvatar_whey_original, protein_chef_5_superfoods_bread, rice_white_cooked, whole_wheat_chapati, desi_ghee, cooking_oil_mustard_coconut, cornflour_makki_atta, sarson_palak_greens_raw (or a snake_case key).
6. For cooked meats/fish, protein_g per 100g MUST NEVER exceed 33g; for raw meats/paneer/eggs/bread, <= 25g; > 50g ONLY for avvatar_whey_original and soya_chunks_dry. Never output verbs or sentence fragments.

Respond ONLY with a valid JSON object matching this exact schema (NEVER output summed meal calories or summed meal macros, no markdown):
{
  "items": [
    {
      "raw_phrase": "string",
      "canonical_food_key": "string",
      "grams": 0,
      "state": "raw | cooked | dry | boiled | as_packaged",
      "explicit_override": {
        "is_explicit": false,
        "kcal": null,
        "protein_g": null,
        "carbs_g": null,
        "fat_g": null,
        "fiber_g": null
      },
      "fallback_per_100g": {
        "kcal": 0,
        "protein_g": 0,
        "net_carbs_g": 0,
        "fat_g": 0,
        "fiber_g": 0,
        "micros": { "ca_mg": 0, "fe_mg": 0, "mg_mg": 0, "zn_mg": 0, "na_mg": 0, "k_mg": 0, "phos_mg": 0, "chol_mg": 0, "b12_mcg": 0, "vitd_iu": 0 }
      }
    }
  ]
}`;
        parts.push({ text: prompt });
        for (const img of (images || [])) {
          let b64 = typeof img === 'string' ? img : (img.data || '');
          let mimeType = img.mimeType || 'image/jpeg';
          if (b64.startsWith('data:')) {
            const mm = b64.match(/^data:([^;]+);base64,/);
            if (mm) mimeType = mm[1];
            b64 = b64.replace(/^data:[^;]+;base64,/, '');
          }
          if (b64) parts.push({ inlineData: { mimeType, data: b64 } });
        }

        for (const modelName of ACTIVE_GEMINI_MODELS.slice(0, 2)) {
          const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const tId = ctrl ? setTimeout(() => ctrl.abort(), 7000) : null;
          let resp;
          try {
            resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${geminiKey}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ contents: [{ parts }], generationConfig: { temperature: 0.1, responseMimeType: 'application/json' } }),
              ...(ctrl ? { signal: ctrl.signal } : {})
            });
          } finally {
            if (tId) clearTimeout(tId);
          }
          if (resp.ok) {
            const resJson = await resp.json();
            const raw = resJson.candidates?.[0]?.content?.parts?.[0]?.text || '';
            const cleanJson = raw.replace(/^```json\s*|\s*```$/g, '').trim();
            const parsed = JSON.parse(cleanJson);
            const rawArray = Array.isArray(parsed?.items) ? parsed.items : (Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.line_items) ? parsed.line_items : (Array.isArray(parsed?.ingredients_breakdown) ? parsed.ingredients_breakdown : null)));
            if (Array.isArray(rawArray) && rawArray.length > 0) {
              const deterministic = computeDeterministicMealFromLineItems(rawArray, voiceClean, defaultMealType, {
                hasLabelImages,
                source: `gemini-recipe-ai (${modelName})`
              });
              if (deterministic.calories < 3500) {
                return deterministic;
              }
            }
          }
        }
      } catch (e) {
        console.warn('[Gemini AI Fallback]:', e);
      }
    }

    // 2. Curated IFCT + Clause-Isolated Parser + Live USDA/OpenFoodFacts Online Fallback
    const meta = extractContainerDishMeta(voiceClean);
    const clauses = splitNutritionClauses(meta.cleanedBody, true);
    const entryMap = {};
    const order = [];

    const addItem = (item) => {
      const key = item.ingredient;
      if (entryMap[key]) {
        if (!entryMap[key]._explicit || item._explicit) {
          entryMap[key] = item;
        }
      } else {
        order.push(key);
        entryMap[key] = item;
      }
    };

    for (const cl of clauses) {
      if (cl.type === 'composite') {
        const subItems = expandCompositeDish(cl.text);
        if (subItems && subItems.length) {
          subItems.forEach(addItem);
          continue;
        }
      }
      const singles = parseSingleFoodClause(cl.text);
      if (singles.length > 0) {
        singles.forEach(addItem);
      } else if (cl.text.length > 2 && !isLikelyNonFoodFragment(cl.text)) {
        const qtyM = cl.text.match(/(\d+(?:\.\d+)?)\s*(g|ml|tsp|tbsp|scoop|pcs?)?\s*(?:of\s+)?(.+)/i);
        const qNum = qtyM ? parseFloat(qtyM[1]) : 100;
        const qUnit = qtyM && qtyM[2] ? qtyM[2].toLowerCase() : 'g';
        const qName = stripLeadingActionVerbs((qtyM ? qtyM[3] : cl.text).replace(/\bof\b/gi, '').trim());
        if (qName.length >= 3 && !isLikelyNonFoodFragment(qName)) {
          const online = await fetchOnlineNutritionPer100(qName);
          if (online) {
            const grams = resolveGramWeight({ unitG: { g: 1, ml: 1, tsp: 5, tbsp: 13, scoop: 35, pcs: 100 } }, qNum, qUnit);
            addItem(scalePer100(online.per100, grams, online.name, `${qNum}${qUnit}`, online.source));
          }
        }
      }
    }

    const nonWaterOrder = order.filter(n => n !== 'Plain Drinking Water');
    const localLineItems = [];
    for (const key of order) {
      if (key === 'Plain Drinking Water' && nonWaterOrder.length > 0) continue;
      const it = entryMap[key];
      if (!it) continue;
      localLineItems.push({
        name: it.ingredient,
        grams: Number(it.weight_g || 0),
        kcal_per_100g: it.per100?.cal ?? 0,
        protein_per_100g: it.per100?.p ?? 0,
        carbs_per_100g: it.per100?.c ?? 0,
        fat_per_100g: it.per100?.f ?? 0,
        fiber_per_100g: it.per100?.fib ?? 0,
        per100: it.per100,
        quantity: it.quantity,
        source: it.source
      });
    }

    return computeDeterministicMealFromLineItems(localLineItems, voiceClean, defaultMealType, {
      hasLabelImages: false,
      source: 'ifct-usda-clinical-engine'
    });
  }

  // Clinical Medical Standard Target Calculator (Weight, Calorie Target & Medical History Aware)
  function computeClinicalNutritionTargets({ calories = 2150, weightKg = 74, goalWeightKg = 74, heightCm = 175, burnKcal = 500, medicalHistory = '', savedTargets = {} } = {}) {
    const cal = Math.max(1000, Math.round(Number(calories) || 2150));
    const curW = Math.max(35, Number(weightKg) || 74);
    const goalW = Math.max(35, Number(goalWeightKg) || curW);
    const refWeight = curW > goalW * 1.15 ? (goalW + (curW - goalW) * 0.35) : curW;
    const med = String(medicalHistory || '').toLowerCase();

    // IOM / ICMR-NIN / AHA Standards:
    // Fiber: 14g per 1,000 kcal (minimum 25g, e.g. 2150 kcal = 30g/day)
    const fiber = Math.max(25, Math.round((cal / 1000) * 14));
    // Protein: ~1.6g/kg adjusted reference weight (bounded 22%-34% of calories)
    const medProt = Math.min(Math.round((cal * 0.34) / 4), Math.max(Math.round((cal * 0.22) / 4), Math.round(refWeight * 1.65)));
    // Healthy Fats: 27% of calories
    const medFat = Math.max(40, Math.round((cal * 0.27) / 9));
    // Carbs: remaining calorie budget
    const medCarbs = Math.max(80, Math.round((cal - medProt * 4 - medFat * 9) / 4));
    // Water: 35 ml/kg adjusted weight + exercise sweat allowance (min 2500ml)
    const waterMl = Math.max(2500, Math.round(refWeight * 35 + (Number(burnKcal) || 500) * 0.8));

    // Medical Micronutrient RDAs (ICMR-NIN & USDA DRI)
    const hasBpFlag = /hypertension|high bp|blood pressure/.test(med);
    const hasCholFlag = /cholesterol|lipid|triglyceride|fatty liver/.test(med);
    const hasAnemiaFlag = /anemia|low iron|ferritin/.test(med);
    const hasBoneFlag = /osteop|calcium|vit d|vitamin d|joint/.test(med);

    const rdas = {
      sodium: hasBpFlag ? 1500 : 2000,
      cholesterol: hasCholFlag ? 200 : 300,
      calcium: hasBoneFlag ? 1200 : 1000,
      magnesium: Math.round(Math.max(400, Math.min(440, refWeight * 4.8))),
      zinc: 17,
      iron: hasAnemiaFlag ? 29 : 19,
      potassium: Math.max(3500, Math.round(cal * 1.65)),
      phosphorus: 700,
      b12: 2.4,
      omega3: 1.6
    };

    return {
      calories: cal,
      protein: Number(savedTargets.protein) > 0 ? Math.round(Number(savedTargets.protein)) : medProt,
      carbs: Number(savedTargets.carbs) > 0 ? Math.round(Number(savedTargets.carbs)) : medCarbs,
      fat: Number(savedTargets.fat) > 0 ? Math.round(Number(savedTargets.fat)) : medFat,
      fiber: Number(savedTargets.fiber) > 0 ? Math.round(Number(savedTargets.fiber)) : fiber,
      water_ml: Number(savedTargets.water_ml) > 0 ? Math.round(Number(savedTargets.water_ml)) : waterMl,
      recommended_protein: medProt,
      recommended_carbs: medCarbs,
      recommended_fat: medFat,
      recommended_fiber: fiber,
      recommended_water_ml: waterMl,
      rdas
    };
  }

  const ACTIVE_GEMINI_MODELS = [
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash',
    'gemini-4-hydrogen',
    'gemini-3.8-flash'
  ];

  async function callGeminiText(promptText, geminiKey, { systemInstruction = '', temperature = 0.25, maxOutputTokens = 1400, timeoutMs = 12000 } = {}) {
    const key = String(geminiKey || '').trim();
    if (!key) return { ok: false, error: 'No Gemini API key configured.' };
    let lastError = 'Gemini request failed.';
    for (const modelName of ACTIVE_GEMINI_MODELS.slice(0, 2)) {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const tId = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
      try {
        const body = {
          contents: [{ role: 'user', parts: [{ text: promptText }] }],
          generationConfig: { temperature, maxOutputTokens }
        };
        if (systemInstruction) {
          body.systemInstruction = { parts: [{ text: systemInstruction }] };
        }
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${key}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          ...(ctrl ? { signal: ctrl.signal } : {})
        });
        if (res.ok) {
          const json = await res.json();
          const txt = json?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (txt) return { ok: true, model: modelName, text: txt.trim() };
        } else {
          const errJson = await res.json().catch(() => ({}));
          lastError = errJson?.error?.message || `HTTP ${res.status} on ${modelName}`;
          if (res.status === 400 || res.status === 401 || res.status === 403) break;
        }
      } catch (e) {
        lastError = e?.name === 'AbortError' ? `Timed out after ${Math.round(timeoutMs / 1000)}s on ${modelName}` : (e?.message || String(e));
      } finally {
        if (tId) clearTimeout(tId);
      }
    }
    return { ok: false, error: lastError };
  }

  async function testGeminiConnection(geminiKey) {
    return await callGeminiText('Reply strictly with "FYN Gemini Connected".', geminiKey, { temperature: 0, maxOutputTokens: 30 });
  }

  const UNIVERSAL_SEARCH_CACHE = {};

  async function universalSearchFoodsClient(query, geminiKey = '') {
    const qClean = String(query || '').replace(/\s+/g, ' ').trim();
    if (qClean.length < 2) return [];
    const ckey = qClean.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(UNIVERSAL_SEARCH_CACHE, ckey)) {
      return UNIVERSAL_SEARCH_CACHE[ckey];
    }

    const results = [];
    const seen = new Set();
    const key = String(geminiKey || '').trim();

    if (key) {
      const prompt = `You are an expert Indian & global nutrition search engine (IFCT 2017, HealthifyMe, USDA FoodData Central).
User search query (may contain spelling mistakes): "${qClean}"

Return up to 6 universal relatable dishes/foods matching this query (spelling-corrected).
Decompose EACH dish into realistic base ingredient line_items with exact grams and per-100g nutrients (protein_per_100g capped <= 35g unless whey protein isolate/powder or dry soya chunks). NEVER compute meal totals.
Respond ONLY with a valid JSON array:
[
  {
    "name": string,
    "meal_type": "Breakfast" | "Lunch" | "Dinner" | "Snack",
    "notes": string,
    "line_items": [
      {"name": string, "grams": number, "kcal_per_100g": number, "protein_per_100g": number, "carbs_per_100g": number, "fat_per_100g": number, "fiber_per_100g": number}
    ]
  }
]`;
      for (const modelName of ACTIVE_GEMINI_MODELS) {
        try {
          const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${key}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.15, responseMimeType: 'application/json' } })
          });
          if (!resp.ok) continue;
          const json = await resp.json();
          const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          const cleanJson = raw.replace(/^```json\s*|\s*```$/g, '').trim();
          const arr = JSON.parse(cleanJson);
          if (Array.isArray(arr) && arr.length > 0) {
            for (const entry of arr.slice(0, 6)) {
              if (!entry || !entry.name || !Array.isArray(entry.line_items) || entry.line_items.length === 0) continue;
              const det = computeDeterministicMealFromLineItems(entry.line_items, '', entry.meal_type || 'Lunch', { source: `Google Gemini (${modelName})` });
              const dname = String(entry.name).trim();
              const dk = dname.toLowerCase();
              if (seen.has(dk)) continue;
              seen.add(dk);
              results.push({
                name: dname,
                rawName: dname,
                cal: det.calories,
                p: det.protein,
                c: det.carbs,
                f: det.fat,
                fib: det.fiber,
                type: entry.meal_type || det.meal_type || 'Lunch',
                category: 'Google AI Universal Search',
                notes: entry.notes || det.clinical_dietitian_summary,
                kind: 'universal',
                badge: 'GOOGLE AI',
                line_items: det.line_items
              });
            }
            if (results.length > 0) break;
          }
        } catch (_) {}
      }
    }

    if (results.length < 5) {
      const cleanQ = qClean.replace(/\d+(?:\.\d+)?\s*(?:g|gm|gms|grams|ml|pcs?|pieces?|tbsp|tsp|scoop|scoops|cup|cups|bowl|katori)\b/gi, '').trim();
      if (cleanQ.length >= 2) {
        try {
          const r = await fetch(`https://api.nal.usda.gov/fdc/v1/foods/search?api_key=DEMO_KEY&pageSize=6&query=${encodeURIComponent(cleanQ)}`);
          if (r.ok) {
            const j = await r.json();
            for (const hit of (j?.foods || [])) {
              const desc = String(hit.description || '').trim();
              if (!desc || !onlineNameMatchesQuery(cleanQ, desc)) continue;
              const dk = desc.toLowerCase();
              if (seen.has(dk)) continue;
              const getN = (names, unit) => {
                const f = (hit.foodNutrients || []).find(n => {
                  const nm = String(n.nutrientName || '').toLowerCase();
                  const un = String(n.unitName || '').toLowerCase();
                  return names.some(x => nm.includes(x)) && (!unit || un === unit);
                });
                return f ? Number(f.value || 0) : 0;
              };
              const calV = Math.round(getN(['energy'], 'kcal') || getN(['energy']));
              const pV = round1(getN(['protein']));
              const cV = round1(getN(['carbohydrate']));
              const fV = round1(getN(['total lipid', 'fat']));
              const fibV = round1(getN(['fiber']));
              if (calV <= 0 && pV <= 0 && cV <= 0 && fV <= 0) continue;
              seen.add(dk);
              const niceName = desc === desc.toUpperCase() ? toTitleCaseClean(desc.toLowerCase()) : desc;
              const li = validateLineItemPer100({ name: niceName, grams: 100, kcal_per_100g: calV, protein_per_100g: pV, carbs_per_100g: cV, fat_per_100g: fV, fiber_per_100g: fibV });
              results.push({
                name: `${li.name} (100g)`,
                rawName: li.name,
                cal: Math.round(li.kcal_per_100g),
                p: li.protein_per_100g,
                c: li.carbs_per_100g,
                f: li.fat_per_100g,
                fib: li.fiber_per_100g,
                type: 'Lunch',
                category: 'USDA Global DB',
                notes: `USDA FoodData Central • ${Math.round(li.kcal_per_100g)} kcal/100g`,
                kind: 'universal',
                badge: 'USDA GLOBAL',
                line_items: [li]
              });
              if (results.length >= 6) break;
            }
          }
        } catch (_) {}

        if (results.length < 5) {
          try {
            const r2 = await fetch(`https://world.openfoodfacts.org/cgi/search.pl?search_simple=1&action=process&json=1&page_size=6&search_terms=${encodeURIComponent(cleanQ)}`);
            if (r2.ok) {
              const j2 = await r2.json();
              for (const prod of (j2?.products || [])) {
                const pname = String(prod.product_name || '').trim();
                const nut = prod.nutriments || {};
                const calV = Math.round(Number(nut['energy-kcal_100g'] || 0));
                if (!pname || calV <= 0 || !onlineNameMatchesQuery(cleanQ, pname)) continue;
                const dk = pname.toLowerCase();
                if (seen.has(dk)) continue;
                seen.add(dk);
                const li = validateLineItemPer100({
                  name: pname,
                  grams: 100,
                  kcal_per_100g: calV,
                  protein_per_100g: round1(nut.proteins_100g || 0),
                  carbs_per_100g: round1(nut.carbohydrates_100g || 0),
                  fat_per_100g: round1(nut.fat_100g || 0),
                  fiber_per_100g: round1(nut.fiber_100g || 0)
                });
                const brand = String(prod.brands || '').split(',')[0].trim();
                results.push({
                  name: `${li.name} (100g)`,
                  rawName: li.name,
                  cal: Math.round(li.kcal_per_100g),
                  p: li.protein_per_100g,
                  c: li.carbs_per_100g,
                  f: li.fat_per_100g,
                  fib: li.fiber_per_100g,
                  type: 'Snack',
                  category: 'OpenFoodFacts Global',
                  notes: `OpenFoodFacts${brand ? ' • ' + brand : ''} • 100g`,
                  kind: 'universal',
                  badge: 'GLOBAL DB',
                  line_items: [li]
                });
                if (results.length >= 6) break;
              }
            }
          } catch (_) {}
        }
      }
    }

    if (results.length > 0) UNIVERSAL_SEARCH_CACHE[ckey] = results;
    return results;
  }

  global.FYN_NUTRITION_ENGINE = {
    ACTIVE_GEMINI_MODELS,
    FOODS: FYN_CLINICAL_FOODS,
    purgeStaleNutritionCaches,
    isProteinConcentrateOrDrySoya,
    validateLineItemPer100,
    sumLineItemsDeterministically,
    computeDeterministicMealFromLineItems,
    matchLocalClinicalFood,
    fuzzyMatchLocalClinicalFood,
    searchClinicalFoodsFuzzy,
    damerauLevenshtein,
    resolveGramWeight,
    scalePer100,
    fetchOnlineNutritionPer100,
    universalSearchFoodsClient,
    normalizeVoiceText,
    extractContainerDishMeta,
    splitNutritionClauses,
    reconcileRecipeWithVoiceAndDb,
    parseVoiceAndLabelsClient,
    VERIFIED_FOODS_PER_100G,
    validateAndComputeMeal,
    deriveMealTypeFromTimestamp,
    computeClinicalNutritionTargets,
    callGeminiText,
    testGeminiConnection
  };
  purgeStaleNutritionCaches();
})(typeof window !== 'undefined' ? window : globalThis);
