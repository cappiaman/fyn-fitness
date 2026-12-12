/**
 * FYN Health — Outing Restaurant & Cafe Nutrition Database (India Official FSSAI / Brand Charts)
 * Covers: McDonald's India, Burger King India, Domino's India, KFC India, Subway India, Blue Tokai Coffee Roasters
 */
(function (global) {
  'use strict';

  const OUTING_BRANDS = [
    "All",
    "McDonald's",
    "Burger King",
    "Domino's",
    "KFC",
    "Subway",
    "Blue Tokai"
  ];

  // Subway 6-inch & Salad optional add-on deltas (Official Subway India Cheese / Sauce charts)
  const SUBWAY_ADDONS = [
    { id: 'cheese', label: '+ Cheese Slice', cal: 45, p: 2.8, c: 0.4, f: 3.6, fib: 0.0, na: 180 },
    { id: 'mayo', label: '+ Mayo / Chipotle', cal: 95, p: 0.2, c: 1.2, f: 10.1, fib: 0.0, na: 140 },
    { id: 'sweet', label: '+ Sweet Onion / Mustard', cal: 40, p: 0.2, c: 9.2, f: 0.2, fib: 0.2, na: 120 }
  ];

  const FYN_OUTING_MENU_DB = [
    // =========================================================================
    // 1. McDONALD'S INDIA
    // =========================================================================
    {
      id: 'mcd_mcspicy_chicken', brand: "McDonald's", name: 'McSpicy Chicken Burger',
      serving: '1 burger (186g)', weight_g: 186, unit: 'burger', meal_type: 'Lunch',
      cal: 481, p: 22.0, c: 39.2, f: 25.4, fib: 2.6, na: 904,
      notes: 'McDonald\'s India Official Chart • Crispy spicy chicken thigh patty with lettuce & creamy dressing'
    },
    {
      id: 'mcd_mcchicken', brand: "McDonald's", name: 'McChicken Burger',
      serving: '1 burger (173g)', weight_g: 173, unit: 'burger', meal_type: 'Lunch',
      cal: 431, p: 15.0, c: 41.2, f: 22.6, fib: 2.2, na: 750,
      notes: 'McDonald\'s India Official Chart • Breaded chicken patty, shredded lettuce & classic mayo'
    },
    {
      id: 'mcd_maharaja_mac_chicken', brand: "McDonald's", name: 'Chicken Maharaja Mac',
      serving: '1 burger (290g)', weight_g: 290, unit: 'burger', meal_type: 'Dinner',
      cal: 689, p: 34.0, c: 55.4, f: 36.2, fib: 3.8, na: 1380,
      notes: 'McDonald\'s India Official Chart • Double grilled chicken patties, cheese slice, jalapenos & habanero sauce'
    },
    {
      id: 'mcd_mcaloo_tikki', brand: "McDonald's", name: 'McAloo Tikki Burger',
      serving: '1 burger (146g)', weight_g: 146, unit: 'burger', meal_type: 'Snack',
      cal: 353, p: 8.0, c: 46.5, f: 14.5, fib: 3.4, na: 512,
      notes: 'McDonald\'s India Official Chart • Potato-pea spiced patty with sweet tomato-mayo sauce'
    },
    {
      id: 'mcd_mcveggie', brand: "McDonald's", name: 'McVeggie Burger',
      serving: '1 burger (169g)', weight_g: 169, unit: 'burger', meal_type: 'Lunch',
      cal: 426, p: 9.0, c: 52.0, f: 19.6, fib: 3.8, na: 706,
      notes: 'McDonald\'s India Official Chart • Crispy mixed-veg patty with shredded lettuce & veg mayo'
    },
    {
      id: 'mcd_nuggets_6', brand: "McDonald's", name: 'Chicken McNuggets (6 pcs)',
      serving: '6 pcs (96g)', weight_g: 96, unit: 'order', meal_type: 'Snack',
      cal: 255, p: 15.0, c: 16.2, f: 14.3, fib: 0.9, na: 540,
      notes: 'McDonald\'s India Official Chart • Excluding dipping sauce'
    },
    {
      id: 'mcd_nuggets_9', brand: "McDonald's", name: 'Chicken McNuggets (9 pcs)',
      serving: '9 pcs (144g)', weight_g: 144, unit: 'order', meal_type: 'Dinner',
      cal: 383, p: 22.5, c: 24.3, f: 21.5, fib: 1.4, na: 810,
      notes: 'McDonald\'s India Official Chart • Excluding dipping sauce'
    },
    {
      id: 'mcd_filet_o_fish', brand: "McDonald's", name: 'Filet-O-Fish Burger',
      serving: '1 burger (136g)', weight_g: 136, unit: 'burger', meal_type: 'Lunch',
      cal: 388, p: 15.0, c: 37.8, f: 19.2, fib: 1.5, na: 602,
      notes: 'McDonald\'s India Official Chart • Steamed bun, crisp fish fillet, half cheese slice & tartar sauce'
    },
    {
      id: 'mcd_fries_reg', brand: "McDonald's", name: 'French Fries (Regular)',
      serving: '1 regular pack (82g)', weight_g: 82, unit: 'pack', meal_type: 'Snack',
      cal: 254, p: 3.7, c: 33.4, f: 11.8, fib: 3.0, na: 245,
      notes: 'McDonald\'s India Official Chart • Lightly salted golden fries'
    },
    {
      id: 'mcd_fries_med', brand: "McDonald's", name: 'French Fries (Medium)',
      serving: '1 medium pack (114g)', weight_g: 114, unit: 'pack', meal_type: 'Snack',
      cal: 343, p: 5.0, c: 45.2, f: 15.8, fib: 4.1, na: 330,
      notes: 'McDonald\'s India Official Chart • Standard medium salted fries'
    },
    {
      id: 'mcd_coke_zero', brand: "McDonald's", name: 'Coke Zero (Medium)',
      serving: '400ml', weight_g: 400, unit: 'cup', meal_type: 'Snack',
      cal: 1, p: 0.0, c: 0.0, f: 0.0, fib: 0.0, na: 35,
      notes: 'Zero sugar, zero calories • Great diet-friendly outing drink'
    },
    {
      id: 'mcd_cappuccino', brand: "McDonald's", name: 'McCafé Cappuccino (Regular, No Sugar)',
      serving: '240ml', weight_g: 240, unit: 'cup', meal_type: 'Breakfast',
      cal: 112, p: 5.8, c: 8.6, f: 6.0, fib: 0.0, na: 78,
      notes: 'Espresso + steamed whole dairy milk, unsweetened'
    },

    // =========================================================================
    // 2. BURGER KING INDIA
    // =========================================================================
    {
      id: 'bk_chicken_whopper', brand: 'Burger King', name: 'Chicken Whopper',
      serving: '1 burger (318g)', weight_g: 318, unit: 'burger', meal_type: 'Dinner',
      cal: 764, p: 40.8, c: 58.2, f: 39.4, fib: 3.6, na: 1030,
      notes: 'Burger King India Official Chart • Flame-grilled chicken patty on 5-inch sesame bun'
    },
    {
      id: 'bk_veg_whopper', brand: 'Burger King', name: 'Veg Whopper',
      serving: '1 burger (285g)', weight_g: 285, unit: 'burger', meal_type: 'Dinner',
      cal: 681, p: 16.0, c: 79.4, f: 32.8, fib: 5.2, na: 760,
      notes: 'Burger King India Official Chart • Crispy veg patty, tomatoes, onions & pickles'
    },
    {
      id: 'bk_crispy_chicken', brand: 'Burger King', name: 'Crispy Chicken Burger',
      serving: '1 burger (140g)', weight_g: 140, unit: 'burger', meal_type: 'Lunch',
      cal: 382, p: 14.2, c: 38.6, f: 18.8, fib: 2.0, na: 748,
      notes: 'Burger King India Official Chart • Crispy fried chicken patty & classic mayo'
    },
    {
      id: 'bk_crispy_veg', brand: 'Burger King', name: 'Crispy Veg Burger',
      serving: '1 burger (137g)', weight_g: 137, unit: 'burger', meal_type: 'Snack',
      cal: 362, p: 8.4, c: 48.2, f: 14.8, fib: 3.2, na: 798,
      notes: 'Burger King India Official Chart • Value crispy veg burger'
    },
    {
      id: 'bk_fiery_chicken', brand: 'Burger King', name: 'Fiery Chicken Burger',
      serving: '1 burger (195g)', weight_g: 195, unit: 'burger', meal_type: 'Lunch',
      cal: 512, p: 23.5, c: 44.0, f: 26.8, fib: 2.4, na: 1085,
      notes: 'Burger King India Official Chart • Spicy breaded chicken fillet, lettuce & fiery sauce'
    },
    {
      id: 'bk_tandoor_grill', brand: 'Burger King', name: 'Chicken Tandoor Grill Burger',
      serving: '1 burger (210g)', weight_g: 210, unit: 'burger', meal_type: 'Lunch',
      cal: 468, p: 27.6, c: 42.5, f: 20.4, fib: 2.6, na: 890,
      notes: 'Burger King India Official Chart • Flame-grilled tandoori chicken fillet with lower fat than fried'
    },
    {
      id: 'bk_grilled_wings', brand: 'Burger King', name: 'Grilled Chicken Wings (4 pcs)',
      serving: '4 pcs (140g)', weight_g: 140, unit: 'order', meal_type: 'Snack',
      cal: 335, p: 28.0, c: 4.2, f: 22.8, fib: 0.4, na: 448,
      notes: 'Burger King India Official Chart • High protein low-carb wing option'
    },
    {
      id: 'bk_peri_peri_fries', brand: 'Burger King', name: 'Peri Peri Fries (Medium)',
      serving: '1 medium pack (125g)', weight_g: 125, unit: 'pack', meal_type: 'Snack',
      cal: 388, p: 5.4, c: 48.6, f: 18.9, fib: 4.2, na: 685,
      notes: 'Burger King India Official Chart • Salted fries tossed in spicy peri-peri seasoning'
    },

    // =========================================================================
    // 3. DOMINO'S INDIA (Both Per-Slice AND Full Regular / Medium Pizzas)
    // =========================================================================
    {
      id: 'dom_margherita_slice', brand: "Domino's", name: 'Margherita Pizza (1 Slice - Regular Hand Tossed)',
      serving: '1 slice (55g)', weight_g: 55, unit: 'slice', meal_type: 'Dinner',
      cal: 88, p: 3.0, c: 12.0, f: 3.2, fib: 0.8, na: 172,
      notes: 'Domino\'s India Hand Tossed Regular (1 of 4 slices) • Select 2x/3x above for multiple slices'
    },
    {
      id: 'dom_margherita_reg', brand: "Domino's", name: 'Margherita Pizza — Full Regular (4 Slices)',
      serving: '1 Regular pizza (220g)', weight_g: 220, unit: 'pizza', meal_type: 'Dinner',
      cal: 352, p: 12.0, c: 48.0, f: 12.8, fib: 3.2, na: 688,
      notes: 'Domino\'s India Full Regular Hand Tossed (4 slices)'
    },
    {
      id: 'dom_margherita_med', brand: "Domino's", name: 'Margherita Pizza — Full Medium (6 Slices)',
      serving: '1 Medium pizza (345g)', weight_g: 345, unit: 'pizza', meal_type: 'Dinner',
      cal: 528, p: 18.0, c: 72.0, f: 19.2, fib: 4.8, na: 1032,
      notes: 'Domino\'s India Full Medium Hand Tossed (6 slices)'
    },
    {
      id: 'dom_farmhouse_slice', brand: "Domino's", name: 'Farmhouse Pizza (1 Slice - Regular Hand Tossed)',
      serving: '1 slice (64g)', weight_g: 64, unit: 'slice', meal_type: 'Dinner',
      cal: 106, p: 3.9, c: 13.4, f: 4.0, fib: 1.2, na: 205,
      notes: 'Domino\'s India Hand Tossed (Onion, capsicum, tomato, mushroom)'
    },
    {
      id: 'dom_farmhouse_reg', brand: "Domino's", name: 'Farmhouse Pizza — Full Regular (4 Slices)',
      serving: '1 Regular pizza (256g)', weight_g: 256, unit: 'pizza', meal_type: 'Dinner',
      cal: 424, p: 15.6, c: 53.6, f: 16.0, fib: 4.8, na: 820,
      notes: 'Domino\'s India Full Regular Farmhouse Hand Tossed'
    },
    {
      id: 'dom_farmhouse_med', brand: "Domino's", name: 'Farmhouse Pizza — Full Medium (6 Slices)',
      serving: '1 Medium pizza (410g)', weight_g: 410, unit: 'pizza', meal_type: 'Dinner',
      cal: 678, p: 24.8, c: 85.8, f: 25.6, fib: 7.6, na: 1310,
      notes: 'Domino\'s India Full Medium Farmhouse Hand Tossed'
    },
    {
      id: 'dom_peppy_paneer_slice', brand: "Domino's", name: 'Peppy Paneer Pizza (1 Slice - Regular Hand Tossed)',
      serving: '1 slice (66g)', weight_g: 66, unit: 'slice', meal_type: 'Dinner',
      cal: 124, p: 5.1, c: 13.8, f: 5.3, fib: 1.1, na: 238,
      notes: 'Domino\'s India Hand Tossed (Paneer, crisp capsicum, red paprika)'
    },
    {
      id: 'dom_peppy_paneer_reg', brand: "Domino's", name: 'Peppy Paneer Pizza — Full Regular (4 Slices)',
      serving: '1 Regular pizza (264g)', weight_g: 264, unit: 'pizza', meal_type: 'Dinner',
      cal: 496, p: 20.4, c: 55.2, f: 21.2, fib: 4.4, na: 952,
      notes: 'Domino\'s India Full Regular Peppy Paneer Hand Tossed'
    },
    {
      id: 'dom_peppy_paneer_med', brand: "Domino's", name: 'Peppy Paneer Pizza — Full Medium (6 Slices)',
      serving: '1 Medium pizza (420g)', weight_g: 420, unit: 'pizza', meal_type: 'Dinner',
      cal: 786, p: 32.4, c: 87.6, f: 33.6, fib: 7.0, na: 1510,
      notes: 'Domino\'s India Full Medium Peppy Paneer Hand Tossed'
    },
    {
      id: 'dom_paneer_makhani_slice', brand: "Domino's", name: 'Paneer Makhani Pizza (1 Slice - Regular Hand Tossed)',
      serving: '1 slice (68g)', weight_g: 68, unit: 'slice', meal_type: 'Dinner',
      cal: 132, p: 4.8, c: 14.5, f: 6.0, fib: 1.0, na: 255,
      notes: 'Domino\'s India Hand Tossed (Spiced makhani sauce, paneer, capsicum)'
    },
    {
      id: 'dom_paneer_makhani_reg', brand: "Domino's", name: 'Paneer Makhani Pizza — Full Regular (4 Slices)',
      serving: '1 Regular pizza (272g)', weight_g: 272, unit: 'pizza', meal_type: 'Dinner',
      cal: 528, p: 19.2, c: 58.0, f: 24.0, fib: 4.0, na: 1020,
      notes: 'Domino\'s India Full Regular Paneer Makhani Hand Tossed'
    },
    {
      id: 'dom_paneer_makhani_med', brand: "Domino's", name: 'Paneer Makhani Pizza — Full Medium (6 Slices)',
      serving: '1 Medium pizza (435g)', weight_g: 435, unit: 'pizza', meal_type: 'Dinner',
      cal: 834, p: 30.2, c: 91.8, f: 37.8, fib: 6.4, na: 1620,
      notes: 'Domino\'s India Full Medium Paneer Makhani Hand Tossed'
    },
    {
      id: 'dom_bbq_chicken_slice', brand: "Domino's", name: 'Pepper Barbecue Chicken (1 Slice - Regular Hand Tossed)',
      serving: '1 slice (64g)', weight_g: 64, unit: 'slice', meal_type: 'Dinner',
      cal: 118, p: 5.8, c: 13.2, f: 4.6, fib: 0.9, na: 245,
      notes: 'Domino\'s India Hand Tossed • Leanest Domino\'s chicken pizza option per slice'
    },
    {
      id: 'dom_bbq_chicken_reg', brand: "Domino's", name: 'Pepper Barbecue Chicken — Full Regular (4 Slices)',
      serving: '1 Regular pizza (256g)', weight_g: 256, unit: 'pizza', meal_type: 'Dinner',
      cal: 472, p: 23.2, c: 52.8, f: 18.4, fib: 3.6, na: 980,
      notes: 'Domino\'s India Full Regular Pepper BBQ Chicken Hand Tossed'
    },
    {
      id: 'dom_bbq_chicken_med', brand: "Domino's", name: 'Pepper Barbecue Chicken — Full Medium (6 Slices)',
      serving: '1 Medium pizza (410g)', weight_g: 410, unit: 'pizza', meal_type: 'Dinner',
      cal: 756, p: 37.2, c: 84.6, f: 29.4, fib: 5.8, na: 1568,
      notes: 'Domino\'s India Full Medium Pepper BBQ Chicken Hand Tossed'
    },
    {
      id: 'dom_dominator_slice', brand: "Domino's", name: 'Chicken Dominator (1 Slice - Regular Hand Tossed)',
      serving: '1 slice (78g)', weight_g: 78, unit: 'slice', meal_type: 'Dinner',
      cal: 178, p: 9.5, c: 13.6, f: 9.4, fib: 0.9, na: 378,
      notes: 'Domino\'s India Hand Tossed (Double pepper BBQ chicken, peri-peri, tikka, grilled rashers)'
    },
    {
      id: 'dom_dominator_reg', brand: "Domino's", name: 'Chicken Dominator — Full Regular (4 Slices)',
      serving: '1 Regular pizza (312g)', weight_g: 312, unit: 'pizza', meal_type: 'Dinner',
      cal: 712, p: 38.0, c: 54.4, f: 37.6, fib: 3.6, na: 1512,
      notes: 'Domino\'s India Full Regular Chicken Dominator Hand Tossed'
    },
    {
      id: 'dom_dominator_med', brand: "Domino's", name: 'Chicken Dominator — Full Medium (6 Slices)',
      serving: '1 Medium pizza (495g)', weight_g: 495, unit: 'pizza', meal_type: 'Dinner',
      cal: 1128, p: 60.2, c: 86.4, f: 59.4, fib: 5.7, na: 2395,
      notes: 'Domino\'s India Full Medium Chicken Dominator Hand Tossed'
    },
    {
      id: 'dom_golden_delight_slice', brand: "Domino's", name: 'Chicken Golden Delight (1 Slice - Regular Hand Tossed)',
      serving: '1 slice (70g)', weight_g: 70, unit: 'slice', meal_type: 'Dinner',
      cal: 134, p: 6.4, c: 13.5, f: 5.9, fib: 1.0, na: 268,
      notes: 'Domino\'s India Hand Tossed (Double BBQ chicken, golden corn & cheese)'
    },
    {
      id: 'dom_golden_delight_reg', brand: "Domino's", name: 'Chicken Golden Delight — Full Regular (4 Slices)',
      serving: '1 Regular pizza (280g)', weight_g: 280, unit: 'pizza', meal_type: 'Dinner',
      cal: 536, p: 25.6, c: 54.0, f: 23.6, fib: 4.0, na: 1072,
      notes: 'Domino\'s India Full Regular Chicken Golden Delight Hand Tossed'
    },
    {
      id: 'dom_golden_delight_med', brand: "Domino's", name: 'Chicken Golden Delight — Full Medium (6 Slices)',
      serving: '1 Medium pizza (445g)', weight_g: 445, unit: 'pizza', meal_type: 'Dinner',
      cal: 852, p: 40.6, c: 85.8, f: 37.4, fib: 6.4, na: 1705,
      notes: 'Domino\'s India Full Medium Chicken Golden Delight Hand Tossed'
    },
    {
      id: 'dom_stuffed_garlic_bread', brand: "Domino's", name: 'Stuffed Garlic Breadsticks (Full Order / 2 pcs)',
      serving: '1 order / 2 pcs (150g)', weight_g: 150, unit: 'order', meal_type: 'Snack',
      cal: 384, p: 10.6, c: 45.2, f: 17.8, fib: 2.6, na: 590,
      notes: 'Domino\'s India Official Chart • Sweet corn, jalapenos & cheese inside garlic butter bread (use 0.5x for 1 pc)'
    },

    // =========================================================================
    // 4. KFC INDIA
    // =========================================================================
    {
      id: 'kfc_smoky_red_1pc', brand: 'KFC', name: 'Smoky Red Grilled Chicken (1 pc)',
      serving: '1 piece (115g)', weight_g: 115, unit: 'piece', meal_type: 'Lunch',
      cal: 171, p: 21.0, c: 1.2, f: 9.0, fib: 0.2, na: 235,
      notes: 'KFC India Official Chart • Highest protein-to-calorie outing choice (12.3g P / 100 kcal!)'
    },
    {
      id: 'kfc_hot_crispy_1pc', brand: 'KFC', name: 'Hot & Crispy Chicken (1 pc)',
      serving: '1 piece (125g)', weight_g: 125, unit: 'piece', meal_type: 'Dinner',
      cal: 320, p: 19.0, c: 14.5, f: 20.6, fib: 0.8, na: 780,
      notes: 'KFC India Official Chart • Classic breaded fried bone-in piece'
    },
    {
      id: 'kfc_classic_zinger', brand: 'KFC', name: 'Classic Zinger Burger',
      serving: '1 burger (195g)', weight_g: 195, unit: 'burger', meal_type: 'Lunch',
      cal: 462, p: 22.0, c: 41.8, f: 23.2, fib: 2.2, na: 1050,
      notes: 'KFC India Official Chart • Crispy Zinger chicken fillet, lettuce & mayo in sesame bun'
    },
    {
      id: 'kfc_tandoori_zinger', brand: 'KFC', name: 'Tandoori Zinger Burger',
      serving: '1 burger (205g)', weight_g: 205, unit: 'burger', meal_type: 'Lunch',
      cal: 488, p: 23.4, c: 43.2, f: 24.6, fib: 2.4, na: 1120,
      notes: 'KFC India Official Chart • Zinger fillet with tandoori spiced mayo'
    },
    {
      id: 'kfc_popcorn_reg', brand: 'KFC', name: 'Chicken Popcorn (Regular)',
      serving: '1 regular pack (85g)', weight_g: 85, unit: 'pack', meal_type: 'Snack',
      cal: 248, p: 14.2, c: 15.8, f: 14.1, fib: 1.0, na: 645,
      notes: 'KFC India Official Chart • Bite-sized crispy boneless chicken'
    },
    {
      id: 'kfc_popcorn_med', brand: 'KFC', name: 'Chicken Popcorn (Medium)',
      serving: '1 medium pack (125g)', weight_g: 125, unit: 'pack', meal_type: 'Snack',
      cal: 364, p: 20.8, c: 23.2, f: 20.7, fib: 1.4, na: 948,
      notes: 'KFC India Official Chart • Medium portion seasoned crispy chicken popcorn'
    },
    {
      id: 'kfc_hot_wings_4', brand: 'KFC', name: 'Hot Wings (4 pcs)',
      serving: '4 pcs (120g)', weight_g: 120, unit: 'order', meal_type: 'Snack',
      cal: 312, p: 18.6, c: 14.0, f: 20.2, fib: 0.8, na: 790,
      notes: 'KFC India Official Chart • 4 spicy fried chicken wings'
    },
    {
      id: 'kfc_rice_bowlz_classic', brand: 'KFC', name: 'Classic Chicken Rice Bowlz',
      serving: '1 bowl (275g)', weight_g: 275, unit: 'bowl', meal_type: 'Lunch',
      cal: 518, p: 21.5, c: 68.4, f: 17.2, fib: 2.6, na: 1140,
      notes: 'KFC India Official Chart • Spiced rice with popcorn chicken & classic gravy'
    },
    {
      id: 'kfc_rice_bowlz_smoky', brand: 'KFC', name: 'Smoky Grilled Chicken Rice Bowlz',
      serving: '1 bowl (275g)', weight_g: 275, unit: 'bowl', meal_type: 'Lunch',
      cal: 445, p: 24.0, c: 62.0, f: 11.2, fib: 2.4, na: 890,
      notes: 'KFC India Official Chart • Spiced rice topped with grilled smoky chicken'
    },

    // =========================================================================
    // 5. SUBWAY INDIA (Standard 6" Multigrain + Base Veggies & Salad Bowls)
    // =========================================================================
    {
      id: 'sub_roasted_chicken_6', brand: 'Subway', name: 'Roasted Chicken Strips 6" Sub (Multigrain)',
      serving: '6-inch sub (224g)', weight_g: 224, unit: 'sub', meal_type: 'Lunch',
      cal: 301, p: 22.5, c: 45.8, f: 3.4, fib: 4.6, na: 610, isSubway: true,
      notes: 'Base: Multigrain bread + lettuce, tomato, cucumber, onion, capsicum (no mayo/cheese — toggle add-ons above)'
    },
    {
      id: 'sub_tandoori_chicken_6', brand: 'Subway', name: 'Tandoori Chicken 6" Sub (Multigrain)',
      serving: '6-inch sub (232g)', weight_g: 232, unit: 'sub', meal_type: 'Lunch',
      cal: 336, p: 23.8, c: 46.5, f: 6.2, fib: 4.6, na: 760, isSubway: true,
      notes: 'Base: Multigrain bread + base veggies (no extra sauces/cheese — toggle add-ons above)'
    },
    {
      id: 'sub_chicken_teriyaki_6', brand: 'Subway', name: 'Chicken Teriyaki 6" Sub (Multigrain)',
      serving: '6-inch sub (238g)', weight_g: 238, unit: 'sub', meal_type: 'Lunch',
      cal: 348, p: 23.2, c: 53.0, f: 4.8, fib: 4.8, na: 840, isSubway: true,
      notes: 'Base: Multigrain bread + veggies + teriyaki glaze (no mayo/cheese — toggle add-ons above)'
    },
    {
      id: 'sub_paneer_tikka_6', brand: 'Subway', name: 'Paneer Tikka 6" Sub (Multigrain)',
      serving: '6-inch sub (224g)', weight_g: 224, unit: 'sub', meal_type: 'Lunch',
      cal: 394, p: 16.4, c: 48.2, f: 15.0, fib: 4.9, na: 740, isSubway: true,
      notes: 'Base: Multigrain bread + veggies (excluding extra mayo/cheese — toggle add-ons above)'
    },
    {
      id: 'sub_veggie_delite_6', brand: 'Subway', name: 'Veggie Delite 6" Sub (Multigrain)',
      serving: '6-inch sub (182g)', weight_g: 182, unit: 'sub', meal_type: 'Lunch',
      cal: 228, p: 8.4, c: 41.2, f: 2.8, fib: 4.8, na: 315, isSubway: true,
      notes: 'Base: Multigrain bread + crisp veggies (lowest-cal 6" sandwich)'
    },
    {
      id: 'sub_tuna_6', brand: 'Subway', name: 'Tuna 6" Sub (Multigrain)',
      serving: '6-inch sub (234g)', weight_g: 234, unit: 'sub', meal_type: 'Lunch',
      cal: 418, p: 20.6, c: 43.4, f: 17.8, fib: 4.5, na: 790, isSubway: true,
      notes: 'Base: Multigrain bread + veggies + light-mayo blended tuna'
    },
    {
      id: 'sub_roasted_chicken_salad', brand: 'Subway', name: 'Roasted Chicken Strips Salad Bowl',
      serving: '1 salad bowl (260g)', weight_g: 260, unit: 'bowl', meal_type: 'Dinner',
      cal: 168, p: 20.2, c: 11.4, f: 4.2, fib: 4.2, na: 510, isSubway: true,
      notes: 'No bread • Roasted chicken strips over base salad greens (toggle dressing/cheese above)'
    },
    {
      id: 'sub_tandoori_chicken_salad', brand: 'Subway', name: 'Tandoori Chicken Salad Bowl',
      serving: '1 salad bowl (265g)', weight_g: 265, unit: 'bowl', meal_type: 'Dinner',
      cal: 202, p: 21.5, c: 12.2, f: 7.0, fib: 4.2, na: 650, isSubway: true,
      notes: 'No bread • Spiced tandoori chicken strips over fresh veggies'
    },
    {
      id: 'sub_chicken_teriyaki_salad', brand: 'Subway', name: 'Chicken Teriyaki Salad Bowl',
      serving: '1 salad bowl (270g)', weight_g: 270, unit: 'bowl', meal_type: 'Dinner',
      cal: 214, p: 20.8, c: 18.8, f: 5.4, fib: 4.4, na: 720, isSubway: true,
      notes: 'No bread • Glazed chicken strips over crisp lettuce, peppers, cucumber, tomato'
    },
    {
      id: 'sub_paneer_tikka_salad', brand: 'Subway', name: 'Paneer Tikka Salad Bowl',
      serving: '1 salad bowl (260g)', weight_g: 260, unit: 'bowl', meal_type: 'Dinner',
      cal: 258, p: 14.0, c: 13.8, f: 15.6, fib: 4.5, na: 630, isSubway: true,
      notes: 'No bread • Marinated paneer cubes over base salad veggies'
    },
    {
      id: 'sub_veggie_delite_salad', brand: 'Subway', name: 'Veggie Delite Salad Bowl',
      serving: '1 salad bowl (210g)', weight_g: 210, unit: 'bowl', meal_type: 'Dinner',
      cal: 88, p: 3.4, c: 14.6, f: 1.2, fib: 4.6, na: 185, isSubway: true,
      notes: 'No bread • Ultra-light veggie bowl (toggle dressing if desired)'
    },
    {
      id: 'sub_tuna_salad', brand: 'Subway', name: 'Tuna Salad Bowl',
      serving: '1 salad bowl (265g)', weight_g: 265, unit: 'bowl', meal_type: 'Dinner',
      cal: 282, p: 18.2, c: 9.2, f: 18.4, fib: 4.0, na: 680, isSubway: true,
      notes: 'No bread • High-protein low-carb mayo-blended tuna over veggies'
    },

    // =========================================================================
    // 6. BLUE TOKAI COFFEE ROASTERS
    // =========================================================================
    {
      id: 'bt_iced_americano', brand: 'Blue Tokai', name: 'Iced Americano (Unsweetened)',
      serving: '350ml', weight_g: 350, unit: 'cup', meal_type: 'Snack',
      cal: 10, p: 0.5, c: 1.8, f: 0.0, fib: 0.0, na: 10,
      notes: 'Double espresso over cold water & ice • Zero sugar'
    },
    {
      id: 'bt_hot_americano', brand: 'Blue Tokai', name: 'Hot Americano (Unsweetened)',
      serving: '250ml', weight_g: 250, unit: 'cup', meal_type: 'Breakfast',
      cal: 8, p: 0.4, c: 1.4, f: 0.0, fib: 0.0, na: 8,
      notes: 'Double espresso + hot water • Practically zero calories'
    },
    {
      id: 'bt_cold_brew', brand: 'Blue Tokai', name: 'Classic Cold Brew (Black)',
      serving: '250ml', weight_g: 250, unit: 'cup', meal_type: 'Snack',
      cal: 15, p: 0.9, c: 2.0, f: 0.4, fib: 0.0, na: 12,
      notes: 'Blue Tokai 18-hour slow-steeped specialty coffee, unsweetened'
    },
    {
      id: 'bt_cortado', brand: 'Blue Tokai', name: 'Cortado (Whole / Standard Milk)',
      serving: '150ml', weight_g: 150, unit: 'cup', meal_type: 'Snack',
      cal: 72, p: 3.4, c: 5.2, f: 4.0, fib: 0.0, na: 45,
      notes: 'Equal parts double espresso & lightly textured milk, no sugar'
    },
    {
      id: 'bt_capp_skim', brand: 'Blue Tokai', name: 'Cappuccino — Skim Milk (No Sugar)',
      serving: '240ml', weight_g: 240, unit: 'cup', meal_type: 'Breakfast',
      cal: 74, p: 6.4, c: 10.2, f: 0.6, fib: 0.0, na: 92,
      notes: 'Double shot + steamed skimmed milk (~0.2% fat) • Lean high-protein coffee'
    },
    {
      id: 'bt_capp_toned', brand: 'Blue Tokai', name: 'Cappuccino — Toned Milk (3% Fat, No Sugar)',
      serving: '240ml', weight_g: 240, unit: 'cup', meal_type: 'Breakfast',
      cal: 112, p: 5.8, c: 9.4, f: 5.6, fib: 0.0, na: 84,
      notes: 'Double shot + steamed 3% toned dairy milk (59 kcal/100ml milk base)'
    },
    {
      id: 'bt_capp_oat', brand: 'Blue Tokai', name: 'Cappuccino — Oat Milk (No Sugar)',
      serving: '240ml', weight_g: 240, unit: 'cup', meal_type: 'Breakfast',
      cal: 128, p: 2.6, c: 16.8, f: 5.4, fib: 1.6, na: 98,
      notes: 'Double shot + barista oat milk • Dairy-free'
    },
    {
      id: 'bt_iced_latte', brand: 'Blue Tokai', name: 'Iced Latte (Toned Milk, No Sugar)',
      serving: '300ml', weight_g: 300, unit: 'cup', meal_type: 'Snack',
      cal: 132, p: 6.8, c: 11.2, f: 6.4, fib: 0.0, na: 96,
      notes: 'Double espresso + chilled toned milk + ice, unsweetened'
    },
    {
      id: 'bt_vietnamese', brand: 'Blue Tokai', name: 'Vietnamese Style Iced Coffee',
      serving: '300ml', weight_g: 300, unit: 'cup', meal_type: 'Snack',
      cal: 218, p: 4.8, c: 34.6, f: 6.4, fib: 0.0, na: 82,
      notes: 'Strong brew chilled over sweetened condensed milk'
    },
    {
      id: 'bt_sourdough_cheese_toast', brand: 'Blue Tokai', name: 'Sourdough Cheese Toast',
      serving: '1 portion (165g)', weight_g: 165, unit: 'serving', meal_type: 'Breakfast',
      cal: 412, p: 15.8, c: 42.0, f: 19.6, fib: 2.8, na: 680,
      notes: 'Blue Tokai Bakery sourdough toast melted with cheddar/mozzarella & herbs'
    },
    {
      id: 'bt_chicken_pesto_sandwich', brand: 'Blue Tokai', name: 'Chicken Pesto Sourdough Sandwich',
      serving: '1 sandwich (225g)', weight_g: 225, unit: 'sandwich', meal_type: 'Lunch',
      cal: 518, p: 28.4, c: 44.6, f: 24.2, fib: 3.4, na: 890,
      notes: 'Blue Tokai Cafe • Pulled/roasted chicken, basil pesto & cheese on artisan sourdough'
    },
    {
      id: 'bt_croissant', brand: 'Blue Tokai', name: 'Butter Croissant',
      serving: '1 piece (75g)', weight_g: 75, unit: 'piece', meal_type: 'Breakfast',
      cal: 296, p: 6.2, c: 32.4, f: 15.8, fib: 1.6, na: 295,
      notes: 'Classic laminated French butter croissant'
    }
  ];

  global.FYN_OUTING_BRANDS = OUTING_BRANDS;
  global.FYN_SUBWAY_ADDONS = SUBWAY_ADDONS;
  global.FYN_OUTING_MENU_DB = FYN_OUTING_MENU_DB;
})(typeof window !== 'undefined' ? window : globalThis);
