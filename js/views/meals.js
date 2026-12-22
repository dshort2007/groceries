// The meal planner: a week of dinners, who's cooking, and what each one
// needs from the store. Whatever isn't on the grocery list yet can be added
// to it in one tap. The logic is in js/meals.js.
//
// Two kinds of record:
//   dinner  what's planned for one date: { date, meal, cook }
//   meal    a dinner the family makes, with its ingredients, remembered so
//           it only has to be typed once: { name, ingredients: [...] }

import { h, rerender } from '../ui.js';
import { today, addDays } from '../money.js';
import { mealKey, parseIngredients, ingredientsToBuy } from '../meals.js';
import { stableId } from '../storage.js';
import * as db from '../db.js';

let start = today(); // first of the seven days on screen

// Ids are worked out from the date or the meal's name, so two people
// planning the same night on two phones edit one record, not two.
const dinnerId = (date) => stableId('dinner:' + date);
const recipeId = (name) => stableId('meal:' + mealKey(name));

const dayName = (date) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
const shortDate = (date) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// Tonight's dinner, for the overview. Null when nothing is planned.
export function dinnerOn(date) {
  const d = db.get(dinnerId(date));
  return d?.meal ? d : null;
}

function setDinner(date, changes) {
  const existing = db.get(dinnerId(date)) || { id: dinnerId(date), date, meal: '', cook: '' };
  const next = { ...existing, ...changes };
  // An emptied night is removed, not kept as a blank.
  if (!next.meal && !next.cook) db.remove(next.id);
  else db.put('dinner', next);
  rerender();
}

function renderDay(date, dinner, recipes, now) {
  const recipe = dinner?.meal ? recipes.get(mealKey(dinner.meal)) : null;
  return h(
    'div',
    { class: 'tx meal-day' + (date === now ? ' tonight' : '') },
    h('div', { class: 'tx-line' }, h('strong', {}, date === now ? 'Tonight' : dayName(date)), h('span', { class: 'muted small' }, shortDate(date))),
    h(
      'div',
      { class: 'fields' },
      h('label', { class: 'field meal-name' }, h('span', {}, 'Dinner'), h('input', { type: 'text', value: dinner?.meal || '', list: 'meals', placeholder: 'Nothing planned', data: { key: `meal-${date}` }, onchange: (e) => setDinner(date, { meal: recipes.get(mealKey(e.target.value))?.name || e.target.value.trim() }) })),
      h('label', { class: 'field' }, h('span', {}, 'Cooking'), h('input', { type: 'text', value: dinner?.cook || '', list: 'cooks', placeholder: 'Anyone', data: { key: `cook-${date}` }, onchange: (e) => setDinner(date, { cook: e.target.value.trim() }) }))
    ),
    // What it takes to make. Saved with the meal, so next time it's planned
    // the ingredients are already there.
    dinner?.meal &&
      h(
        'label',
        { class: 'field' },
        h('span', {}, 'What it needs from the store'),
        h('input', {
          type: 'text',
          value: (recipe?.ingredients || []).join(', '),
          placeholder: 'e.g. tortillas, cheddar, ground beef',
          data: { key: `ing-${date}` },
          onchange: (e) => {
            db.put('meal', { ...recipe, id: recipeId(dinner.meal), name: recipe?.name || dinner.meal, ingredients: parseIngredients(e.target.value) });
            rerender();
          },
        })
      )
  );
}

export function renderMeals() {
  const now = today();
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const end = days[6];
  const dinners = db.all('dinner');
  const byDate = new Map(dinners.map((d) => [d.date, d]));
  const saved = db.all('meal');
  const recipes = new Map(saved.map((r) => [mealKey(r.name), r]));
  const cooks = [...new Set(dinners.map((d) => d.cook).filter(Boolean))].sort();

  const nav = h(
    'div',
    { class: 'week-nav' },
    h('button', { 'aria-label': 'Earlier week', onclick: () => { start = addDays(start, -7); rerender(); } }, '‹'),
    h('div', {}, h('strong', {}, `${shortDate(start)} – ${shortDate(end)}`), start !== now && h('button', { class: 'link', onclick: () => { start = today(); rerender(); } }, 'This week')),
    h('button', { 'aria-label': 'Later week', onclick: () => { start = addDays(start, 7); rerender(); } }, '›')
  );

  // What the dinners on screen need that the grocery list doesn't have.
  // Past nights are left out: that dinner's been eaten.
  const upcoming = days.filter((date) => date >= now).map((date) => byDate.get(date)).filter((d) => d?.meal);
  const toBuy = ingredientsToBuy(upcoming, saved, db.all('gitem'));
  const shopping = h(
    'div',
    { class: 'card' },
    h('div', { class: 'list-head' }, h('h2', {}, 'For the grocery list'), toBuy.length > 0 && h('span', { class: 'muted' }, String(toBuy.length))),
    toBuy.length === 0
      ? h('p', { class: 'muted' }, upcoming.length === 0 ? 'Plan a dinner and list what it needs, and anything missing from the grocery list shows up here.' : 'Everything these dinners need is already on the grocery list, or no ingredients are listed yet.')
      : [
          toBuy.map((i) => h('div', { class: 'tx-line meal-buy' }, h('span', {}, i.name), h('span', { class: 'muted small' }, i.meals.join(', ')))),
          h(
            'div',
            { class: 'button-row' },
            h(
              'button',
              {
                class: 'primary',
                onclick: () => {
                  toBuy.forEach((i, n) => db.put('gitem', { name: i.name, qty: 1, unit: 'each', sort: Date.now() + n, prices: {} }));
                  rerender();
                },
              },
              `Add ${toBuy.length === 1 ? 'it' : `all ${toBuy.length}`} to the grocery list`
            )
          ),
        ]
  );

  return [
    nav,
    h('div', { class: 'card' }, days.map((date) => renderDay(date, byDate.get(date), recipes, now))),
    shopping,
    h('p', { class: 'muted small' }, 'Type a dinner once with what it needs, and it\'s remembered: next time, pick it from the suggestions and the ingredients come with it. Things already on the grocery list aren\'t added twice.'),
    h('datalist', { id: 'meals' }, saved.map((r) => r.name).sort().map((name) => h('option', { value: name }))),
    h('datalist', { id: 'cooks' }, cooks.map((name) => h('option', { value: name })))
  ];
}
