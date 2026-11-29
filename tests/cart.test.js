// Checks the instructions written for a chatbot and how its reply is read.
// Run with: npm test

import test from 'node:test';
import assert from 'node:assert/strict';
import { cartPrompt, parseCartReply } from '../js/cart.js';

const items = [{ id: 'eggs', name: 'Eggs' }, { id: 'milk', name: 'Milk' }];

test('the instructions name the store and number the list', () => {
  const prompt = cartPrompt('Walmart', items);
  assert.match(prompt, /cart at Walmart/);
  assert.match(prompt, /1\. Eggs\n2\. Milk$/);
  assert.match(prompt, /JSON array/);
  assert.match(cartPrompt('Aldi', []), /nothing on it yet/);
});

test("reads a chatbot's reply, code block and chatter included", () => {
  const reply = 'Here you go:\n```json\n[\n {"name": "Great Value Large Eggs", "price": 2.5, "qty": 2, "size": "12 ct", "item": 1},\n {"name": "Bananas", "price": "$1.37", "qty": 1, "size": "", "item": 0},\n {"name": "Free sample", "price": 0, "qty": 1, "size": "", "item": 0},\n {"name": "Mystery", "price": 3.129, "qty": 0, "size": "", "item": 9}\n]\n```\nLet me know if you need anything else!';
  assert.deepEqual(parseCartReply(reply, items), [
    { receiptText: 'Great Value Large Eggs', name: 'Great Value Large Eggs', price: 2.5, quantity: 2, size: '12 ct', itemId: 'eggs' },
    { receiptText: 'Bananas', name: 'Bananas', price: 1.37, quantity: 1, size: '', itemId: '' },
    { receiptText: 'Mystery', name: 'Mystery', price: 3.13, quantity: 1, size: '', itemId: '' }, // a number that isn't on the list is dropped
  ]);
  // Curly quotes, as some apps paste them.
  assert.equal(parseCartReply('[{“name”: “Milk”, “price”: 3.19, “qty”: 1, “size”: “1 gal”, “item”: 2}]', items)[0].itemId, 'milk');
  assert.deepEqual(parseCartReply('[]', items), []);
});

test('says so plainly when the paste is not a reply', () => {
  assert.throws(() => parseCartReply('Sure! I can help with that.', items), /doesn't look like/);
  assert.throws(() => parseCartReply('[{"name": "Eggs", "price": 2.5', items), /doesn't look like/);
  assert.throws(() => parseCartReply('', items), /doesn't look like/);
});
