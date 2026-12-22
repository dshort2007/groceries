// Checks the meal planner's logic. Run with: npm test

import test from 'node:test';
import assert from 'node:assert/strict';
import { mealKey, parseIngredient, parseIngredients, ingredientLabel, ingredientsToBuy } from '../js/meals.js';

test('an ingredient is read with its amount', () => {
  assert.deepEqual(parseIngredient('2 lb ground beef'), { name: 'ground beef', qty: 2, unit: 'lb' });
  assert.deepEqual(parseIngredient('tortillas'), { name: 'tortillas', qty: 1, unit: 'each' });
  assert.deepEqual(parseIngredient('3 onions'), { name: 'onions', qty: 3, unit: 'each' });
  assert.deepEqual(parseIngredient('1.5 lbs chicken'), { name: 'chicken', qty: 1.5, unit: 'lb' });
  assert.deepEqual(parseIngredient('16 oz pasta'), { name: 'pasta', qty: 16, unit: 'oz' });
  assert.deepEqual(parseIngredient('2 x cheddar'), { name: 'cheddar', qty: 2, unit: 'each' });
  assert.deepEqual(parseIngredient('1 gal milk'), { name: 'milk', qty: 1, unit: 'gal' });
  // A name that only looks like an amount or a unit is left alone.
  assert.deepEqual(parseIngredient('7up'), { name: '7up', qty: 1, unit: 'each' });
  assert.deepEqual(parseIngredient('2 oz'), { name: 'oz', qty: 2, unit: 'each' });
  assert.equal(parseIngredient('  '), null);
});

test('ingredients are read from a typed list and shown the same way', () => {
  const list = parseIngredients(' tortillas, 2 Cheddar;1 lb ground  beef\n1 cheddar ,, ');
  assert.deepEqual(list, [{ name: 'tortillas', qty: 1, unit: 'each' }, { name: 'Cheddar', qty: 3, unit: 'each' }, { name: 'ground beef', qty: 1, unit: 'lb' }]);
  assert.equal(list.map(ingredientLabel).join(', '), 'tortillas, 3 Cheddar, 1 lb ground beef');
  assert.equal(ingredientLabel('beans'), 'beans'); // an older meal, saved as just a name
  assert.deepEqual(parseIngredients(''), []);
  assert.equal(mealKey('  Taco   Night '), 'taco night');
});

test('planned meals say what to add to the grocery list, and how much', () => {
  const recipes = [
    { name: 'Tacos', ingredients: [{ name: 'tortillas', qty: 1, unit: 'each' }, { name: 'cheddar', qty: 1, unit: 'each' }, { name: 'ground beef', qty: 1, unit: 'lb' }] },
    { name: 'Chili', ingredients: [{ name: 'Ground beef', qty: 2, unit: 'lb' }, 'beans', 'cornbread mix'] },
    { name: 'Pancakes', ingredients: [{ name: 'syrup', qty: 1, unit: 'each' }] },
  ];
  const planned = [
    { date: '2026-12-24', meal: 'tacos', slot: 'dinner' },
    { date: '2026-12-22', meal: 'Chili', slot: 'dinner' },
    { date: '2026-12-23', meal: 'Leftovers', slot: 'lunch' }, // no recipe: needs nothing
    { date: '2026-12-26', meal: 'Tacos', slot: 'dinner' }, // twice in a week: amounts double
    { date: '2026-12-26', meal: 'Pancakes', slot: 'breakfast' },
  ];
  const list = [{ name: 'Beans' }, { name: 'Cheddar', got: true }, { name: 'Milk' }];
  assert.deepEqual(ingredientsToBuy(planned, recipes, list), [
    { name: 'Ground beef', qty: 4, unit: 'lb', meals: ['Chili', 'tacos'] },
    { name: 'cornbread mix', qty: 1, unit: 'each', meals: ['Chili'] },
    { name: 'tortillas', qty: 2, unit: 'each', meals: ['tacos'] },
    { name: 'syrup', qty: 1, unit: 'each', meals: ['Pancakes'] },
  ]);
  assert.deepEqual(ingredientsToBuy([], recipes, list), []);
});
