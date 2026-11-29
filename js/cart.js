// Getting prices out of an online cart with the help of a chatbot the
// family already has (ChatGPT, Claude...). The app writes the instructions,
// the person gives them to the chatbot along with a screenshot of the cart,
// and pastes the chatbot's reply back in. Nothing here talks to a server.

// The instructions to paste into the chatbot. List items are numbered so
// the reply can point at them without long ids.
export function cartPrompt(storeName, items) {
  const list = items.length ? items.map((item, i) => `${i + 1}. ${item.name}`).join('\n') : '(nothing on it yet)';
  return `The attached screenshot(s) show my online grocery cart at ${storeName}. List every product in the cart.

Reply with ONLY a JSON array inside a code block, and no other text. One object per product, like this:
[{"name": "Large eggs", "price": 2.5, "qty": 2, "size": "12 ct", "item": 1}]

- name: what the product is, in plain words.
- price: the price of ONE package as it will be charged. Use the current or sale price, not a crossed-out one. If a line shows 2 for a total of $5.00, the price is 2.5.
- qty: how many are in the cart.
- size: the package size if it's shown, as written ("12 ct", "1 gal", "16 oz"), otherwise "".
- item: the number of the matching item on my grocery list below, or 0 if none clearly matches. Match on what the product is, not the exact wording.

Leave out fees, tax, totals, tips, and suggested products that aren't in the cart. List each product once, even if it shows in more than one screenshot.

My grocery list:
${list}`;
}

const number = (value) => {
  const n = typeof value === 'number' ? value : parseFloat(String(value ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

// Reads the chatbot's reply. `items` must be the same list, in the same
// order, that went into the instructions. Returns the products found, each
// matched to a list item's id or ''. Throws a plain-language error when the
// reply isn't the list that was asked for.
export function parseCartReply(text, items) {
  // Chatbots wrap the answer in a code block and sometimes add a sentence
  // or curly quotes; take whatever sits between the first [ and the last ].
  const tidy = String(text || '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  const start = tidy.indexOf('[');
  const end = tidy.lastIndexOf(']');
  let rows;
  try {
    rows = JSON.parse(tidy.slice(start, end + 1));
  } catch {
    rows = null;
  }
  if (start < 0 || !Array.isArray(rows)) {
    throw new Error("That doesn't look like the chatbot's reply. Copy its whole answer (the block starting with [ and ending with ]) and paste it again.");
  }
  return rows
    .filter((row) => row && typeof row === 'object' && number(row.price) > 0)
    .map((row) => {
      const name = String(row.name || 'Item').slice(0, 120);
      return {
        receiptText: name,
        name,
        price: Math.round(number(row.price) * 100) / 100,
        quantity: number(row.qty) > 0 ? number(row.qty) : 1,
        size: String(row.size || '').slice(0, 40),
        itemId: items[Math.round(number(row.item)) - 1]?.id || '',
      };
    });
}
