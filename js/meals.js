// The meal planner's logic: no screen code, so it can be tested
// (see tests/meals.test.js).

// The same meal or ingredient however it's typed: "Tacos " and "tacos".
export const mealKey = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');

// Units the grocery list knows, and the ways people type them.
const UNIT_WORDS = [
  [/^fl\.? ?oz\.?\s+/i, 'fl oz'],
  [/^(lbs?|pounds?)\.?\s+/i, 'lb'],
  [/^(oz|ounces?)\.?\s+/i, 'oz'],
  [/^(gal|gallons?)\.?\s+/i, 'gal'],
  [/^(ct|count)\.?\s+/i, 'ct'],
];

// One ingredient as typed: "2 lb ground beef" -> { name: 'ground beef',
// qty: 2, unit: 'lb' }. No number means one; no unit means "each".
export function parseIngredient(text) {
  let rest = String(text || '').trim().replace(/\s+/g, ' ');
  let qty = 1;
  let unit = 'each';
  const number = rest.match(/^(\d+(?:\.\d+)?|\.\d+)(?:\s*x)?\s+/i); // a space after it, so 7up stays a name
  if (number && rest.length > number[0].length) {
    qty = parseFloat(number[1]);
    rest = rest.slice(number[0].length);
    for (const [pattern, name] of UNIT_WORDS) {
      const found = rest.match(pattern);
      if (found && rest.length > found[0].length) {
        unit = name;
        rest = rest.slice(found[0].length);
        break;
      }
    }
  }
  return rest ? { name: rest, qty: qty > 0 ? qty : 1, unit } : null;
}

// "2 lb ground beef, tortillas; 3 cheddar" -> a list of ingredients.
// Commas, semicolons or new lines separate; a repeat adds to the first.
export function parseIngredients(text) {
  const out = new Map();
  for (const piece of String(text || '').split(/[,;\n]/)) {
    const item = parseIngredient(piece);
    if (!item) continue;
    const key = mealKey(item.name);
    if (out.has(key) && out.get(key).unit === item.unit) out.get(key).qty += item.qty;
    else if (!out.has(key)) out.set(key, item);
  }
  return [...out.values()];
}

// An ingredient as saved. Older meals kept just the name.
export const asIngredient = (i) => (typeof i === 'string' ? { name: i, qty: 1, unit: 'each' } : { name: i.name, qty: Number(i.qty) > 0 ? Number(i.qty) : 1, unit: i.unit || 'each' });

// The way it reads in a box or a list: "2 lb ground beef", "tortillas".
export function ingredientLabel(i) {
  const { name, qty, unit } = asIngredient(i);
  if (unit === 'each') return qty === 1 ? name : `${qty} ${name}`;
  return `${qty} ${unit} ${name}`;
}

// What the planned meals need that isn't on the grocery list yet.
// `planned` are { date, meal }, `recipes` are { name, ingredients },
// `groceryItems` are the list's { name }. An item already on the list is
// left alone, ticked off or not: ticked means it's bought. Amounts add up
// when a meal is planned twice or two meals share an ingredient (if they
// measure it differently, the first one's amount is kept).
// Returns [{ name, qty, unit, meals: [the meals that need it] }], in
// first-needed order.
export function ingredientsToBuy(planned, recipes, groceryItems) {
  const byMeal = new Map(recipes.map((r) => [mealKey(r.name), r.ingredients || []]));
  const onList = new Set(groceryItems.map((i) => mealKey(i.name)));
  const needed = new Map();
  for (const p of [...planned].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    for (const raw of byMeal.get(mealKey(p.meal)) || []) {
      const item = asIngredient(raw);
      const key = mealKey(item.name);
      if (onList.has(key)) continue;
      const entry = needed.get(key);
      if (!entry) needed.set(key, { ...item, meals: [p.meal] });
      else {
        if (entry.unit === item.unit) entry.qty = Math.round((entry.qty + item.qty) * 100) / 100;
        if (!entry.meals.some((m) => mealKey(m) === mealKey(p.meal))) entry.meals.push(p.meal);
      }
    }
  }
  return [...needed.values()];
}
