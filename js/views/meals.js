// The meal planner: a week of dinners (and breakfasts and lunches, if the
// family plans those), who's cooking, and what each one needs from the store. Whatever isn't on the grocery list yet can be added
// to it in one tap. The logic is in js/meals.js.
//
// Two kinds of record:
//   dinner  one planned meal: { date, slot, meal, cook }. `slot` is
//           'breakfast', 'lunch' or 'dinner' (dinner when it's missing).
//   meal    something the family makes, with its ingredients and amounts,
//           remembered so it only has to be typed once:
//           { name, ingredients: [{ name, qty, unit }] }

import { h, rerender } from '../ui.js';
import { today, addDays } from '../money.js';
import { mealKey, parseIngredients, ingredientsToBuy, ingredientLabel } from '../meals.js';
import { stableId } from '../storage.js';
import * as db from '../db.js';

let start = today(); // first of the seven days on screen

// Ids are worked out from the date or the meal's name, so two people
// planning the same night on two phones edit one record, not two.
const SLOTS = [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner']];
const slotOf = (planned) => planned.slot || 'dinner';
const dinnerId = (date, slot = 'dinner') => stableId((slot === 'dinner' ? 'dinner:' : slot + ':') + date);
// Which meals the family plans besides dinner. Shared, like the budget's
// week-or-month choice, so everyone sees the same planner.
const MEAL_SETTINGS = '00000000-0000-4000-8000-000000000011';
const extraSlots = () => db.get(MEAL_SETTINGS)?.slots || [];
const recipeId = (name) => stableId('meal:' + mealKey(name));

const dayName = (date) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
const shortDate = (date) => new Date(date + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// Tonight's dinner, for the overview. Null when nothing is planned.
export function dinnerOn(date) {
  const d = db.get(dinnerId(date));
  return d?.meal ? d : null;
}

function setDinner(date, slot, changes) {
  const existing = db.get(dinnerId(date, slot)) || { id: dinnerId(date, slot), date, slot, meal: '', cook: '' };
  const next = { ...existing, ...changes };
  // An emptied night is removed, not kept as a blank.
  if (!next.meal && !next.cook) db.remove(next.id);
  else db.put('dinner', next);
  rerender();
}

// One meal on one day: what it is, who's cooking, what it needs.
function renderSlot(date, slot, label, planned, recipes) {
  const recipe = planned?.meal ? recipes.get(mealKey(planned.meal)) : null;
  return [
    h(
      'div',
      { class: 'fields' },
      h('label', { class: 'field meal-name' }, h('span', {}, label), h('input', { type: 'text', value: planned?.meal || '', list: 'meals', placeholder: 'Nothing planned', data: { key: `meal-${slot}-${date}` }, onchange: (e) => setDinner(date, slot, { meal: recipes.get(mealKey(e.target.value))?.name || e.target.value.trim() }) })),
      h('label', { class: 'field' }, h('span', {}, 'Cooking'), h('input', { type: 'text', value: planned?.cook || '', list: 'cooks', placeholder: 'Anyone', data: { key: `cook-${slot}-${date}` }, onchange: (e) => setDinner(date, slot, { cook: e.target.value.trim() }) }))
    ),
    // What it takes to make. Saved with the meal, so next time it's planned
    // the ingredients are already there.
    planned?.meal &&
      h(
        'label',
        { class: 'field' },
        h('span', {}, 'What it needs from the store'),
        h('input', {
          type: 'text',
          value: (recipe?.ingredients || []).map(ingredientLabel).join(', '),
          placeholder: 'e.g. 2 lb ground beef, tortillas, 3 onions',
          data: { key: `ing-${slot}-${date}` },
          onchange: (e) => {
            db.put('meal', { ...recipe, id: recipeId(planned.meal), name: recipe?.name || planned.meal, ingredients: parseIngredients(e.target.value) });
            rerender();
          },
        })
      ),
  ];
}

function renderDay(date, plannedBySlot, slots, recipes, now) {
  return h(
    'div',
    { class: 'tx meal-day' + (date === now ? ' tonight' : '') },
    h('div', { class: 'tx-line' }, h('strong', {}, date === now ? 'Today' : dayName(date)), h('span', { class: 'muted small' }, shortDate(date))),
    // A meal that's planned always shows, even if its kind is switched off.
    SLOTS.filter(([slot]) => slots.includes(slot) || plannedBySlot.get(slot)?.meal).map(([slot, label]) => renderSlot(date, slot, label, plannedBySlot.get(slot), recipes))
  );
}

export function renderMeals() {
  const now = today();
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const end = days[6];
  const dinners = db.all('dinner');
  const byDate = new Map();
  for (const d of dinners) (byDate.get(d.date) || byDate.set(d.date, new Map()).get(d.date)).set(slotOf(d), d);
  const extras = extraSlots();
  const slots = [...extras, 'dinner'];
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
  const upcoming = dinners.filter((d) => d.meal && d.date >= now && d.date >= start && d.date <= end);
  const toBuy = ingredientsToBuy(upcoming, saved, db.all('gitem'));
  const shopping = h(
    'div',
    { class: 'card' },
    h('div', { class: 'list-head' }, h('h2', {}, 'For the grocery list'), toBuy.length > 0 && h('span', { class: 'muted' }, String(toBuy.length))),
    toBuy.length === 0
      ? h('p', { class: 'muted' }, upcoming.length === 0 ? 'Plan a meal and list what it needs, and anything missing from the grocery list shows up here.' : 'Everything these meals need is already on the grocery list, or no ingredients are listed yet.')
      : [
          toBuy.map((i) => h('div', { class: 'tx-line meal-buy' }, h('span', {}, ingredientLabel(i)), h('span', { class: 'muted small' }, i.meals.join(', ')))),
          h(
            'div',
            { class: 'button-row' },
            h(
              'button',
              {
                class: 'primary',
                onclick: () => {
                  toBuy.forEach((i, n) => db.put('gitem', { name: i.name, qty: i.qty, unit: i.unit, sort: Date.now() + n, prices: {} }));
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
    // Dinner is always planned; breakfast and lunch are there for the asking.
    h(
      'div',
      { class: 'budget-tools' },
      h('span', { class: 'muted small' }, 'Also plan'),
      h(
        'span',
        { class: 'mode-pick' },
        SLOTS.filter(([slot]) => slot !== 'dinner').map(([slot, label]) => {
          const on = extras.includes(slot);
          return h('button', { class: 'chip plain' + (on ? ' on' : ''), 'aria-pressed': String(on), onclick: () => { db.put('settings', { ...db.get(MEAL_SETTINGS), id: MEAL_SETTINGS, slots: on ? extras.filter((x) => x !== slot) : [...extras, slot] }); rerender(); } }, label);
        })
      )
    ),
    h('div', { class: 'card' }, days.map((date) => renderDay(date, byDate.get(date) || new Map(), slots, recipes, now))),
    shopping,
    h('p', { class: 'muted small' }, 'Type a meal once with what it needs, and it\'s remembered: next time, pick it from the suggestions and the ingredients come with it. Put the amount first, like "2 lb ground beef" or "3 onions"; planning a meal twice doubles it. Things already on the grocery list aren\'t added twice.'),
    h('datalist', { id: 'meals' }, saved.map((r) => r.name).sort().map((name) => h('option', { value: name }))),
    h('datalist', { id: 'cooks' }, cooks.map((name) => h('option', { value: name })))
  ];
}
