// Checks the meal planner's logic. Run with: npm test

import test from 'node:test';
import assert from 'node:assert/strict';
import { mealKey, parseIngredients, ingredientsToBuy } from '../js/meals.js';

test('ingredients are read from a typed list', () => {
  assert.deepEqual(parseIngredients(' tortillas, Cheddar;ground  beef\ncheddar ,, '), ['tortillas', 'Cheddar', 'ground beef']);
  assert.deepEqual(parseIngredients(''), []);
  assert.equal(mealKey('  Taco   Night '), 'taco night');
});

test('planned dinners say what to add to the grocery list', () => {
  const recipes = [
    { name: 'Tacos', ingredients: ['tortillas', 'cheddar', 'ground beef'] },
    { name: 'Chili', ingredients: ['Ground beef', 'beans', 'cornbread mix'] },
  ];
  const dinners = [
    { date: '2026-12-24', meal: 'tacos' },
    { date: '2026-12-22', meal: 'Chili' },
    { date: '2026-12-23', meal: 'Leftovers' }, // no recipe: needs nothing
    { date: '2026-12-26', meal: 'Tacos' }, // twice in a week: listed once
  ];
  const list = [{ name: 'Beans' }, { name: 'Cheddar', got: true }, { name: 'Milk' }];
  assert.deepEqual(ingredientsToBuy(dinners, recipes, list), [
    { name: 'Ground beef', meals: ['Chili', 'tacos'] },
    { name: 'cornbread mix', meals: ['Chili'] },
    { name: 'tortillas', meals: ['tacos'] },
  ]);
  assert.deepEqual(ingredientsToBuy([], recipes, list), []);
});
