// The meal planner's logic: no screen code, so it can be tested
// (see tests/meals.test.js).

// The same meal or ingredient however it's typed: "Tacos " and "tacos".
export const mealKey = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');

// "tortillas, cheddar; ground beef" -> ['tortillas', 'cheddar', 'ground beef'].
// Commas, semicolons or new lines separate; repeats are dropped.
export function parseIngredients(text) {
  const seen = new Set();
  const out = [];
  for (const piece of String(text || '').split(/[,;\n]/)) {
    const name = piece.trim().replace(/\s+/g, ' ');
    if (!name || seen.has(mealKey(name))) continue;
    seen.add(mealKey(name));
    out.push(name);
  }
  return out;
}

// What the planned dinners need that isn't on the grocery list yet.
// `dinners` are { date, meal }, `recipes` are { name, ingredients },
// `groceryItems` are the list's { name, got }. An item already on the list
// counts whether or not it's been ticked off: ticked means it's bought.
// Returns [{ name, meals: [the dinners that need it] }], in first-needed order.
export function ingredientsToBuy(dinners, recipes, groceryItems) {
  const byMeal = new Map(recipes.map((r) => [mealKey(r.name), r.ingredients || []]));
  const onList = new Set(groceryItems.map((i) => mealKey(i.name)));
  const needed = new Map();
  for (const d of [...dinners].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    for (const name of byMeal.get(mealKey(d.meal)) || []) {
      const key = mealKey(name);
      if (onList.has(key)) continue;
      if (!needed.has(key)) needed.set(key, { name, meals: [] });
      if (!needed.get(key).meals.some((m) => mealKey(m) === mealKey(d.meal))) needed.get(key).meals.push(d.meal);
    }
  }
  return [...needed.values()];
}
