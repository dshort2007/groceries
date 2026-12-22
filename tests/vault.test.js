// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { createVault, openVault, lock, unlock, makePassword } from '../js/vault.js';

const FAST = 1000; // rounds; the real number is far higher and slower

test('an entry can be read back with the right passphrase and not with a wrong one', async () => {
  const { key, settings } = await createVault('correct horse battery', FAST);
  const entry = { name: 'Electric company', username: 'dad@example.com', password: 'hunter2!' };
  const sealed = await lock(key, entry);

  // What gets stored gives nothing away.
  const stored = JSON.stringify({ settings, sealed });
  for (const secret of ['hunter2', 'Electric', 'dad@example.com', 'correct horse']) assert.ok(!stored.includes(secret), secret);

  const again = await openVault('correct horse battery', settings);
  assert.deepEqual(await unlock(again, sealed), entry);
  assert.equal(await openVault('wrong horse', settings), null);

  // A different vault's key can't open it, even with the same passphrase.
  const other = await createVault('correct horse battery', FAST);
  await assert.rejects(unlock(other.key, sealed));
  // Nor can it be read after being altered.
  await assert.rejects(unlock(key, { ...sealed, data: sealed.data.slice(0, -4) + 'AAAA' }));
});

test('the same entry is scrambled differently every time', async () => {
  const { key } = await createVault('p', FAST);
  const a = await lock(key, { password: 'same' });
  const b = await lock(key, { password: 'same' });
  assert.notEqual(a.data, b.data);
});

test('generated passwords are long, grouped and different each time', () => {
  const a = makePassword();
  assert.match(a, /^([a-zA-Z2-9]{5}-){3}[a-zA-Z2-9]{5}$/);
  assert.ok(!/[0O1lI]/.test(a));
  assert.notEqual(a, makePassword());
});
