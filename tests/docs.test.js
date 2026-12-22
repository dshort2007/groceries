// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { safeFileName, nameFromFile, sizeLabel, expiryState, groupDocs } from '../js/docs.js';

test('file names are made safe to store, keeping the ending', () => {
  assert.equal(safeFileName('Car insurance (2027).pdf'), 'Car-insurance-2027.pdf');
  assert.equal(safeFileName('../../etc/passwd'), 'etcpasswd');
  assert.equal(safeFileName('📄'), 'file');
  assert.equal(nameFromFile('IMG_2041.jpeg'), 'IMG 2041');
  assert.equal(sizeLabel(2621440), '2.5 MB');
  assert.equal(sizeLabel(4096), '4 KB');
});

test('documents are grouped by category, searched, and flagged near expiry', () => {
  const docs = [
    { name: 'Passport', category: 'IDs', who: 'Dad', expires: '2027-01-15' },
    { name: 'Car insurance card', category: 'Car', expires: '2026-12-01' },
    { name: 'Field trip form', category: '', who: 'Kid 1' },
    { name: 'Birth certificate', category: 'IDs', who: 'Kid 1' },
  ];
  assert.deepEqual(groupDocs(docs).map(([name, list]) => [name, list.map((d) => d.name)]), [
    ['Car', ['Car insurance card']],
    ['IDs', ['Birth certificate', 'Passport']],
    ['Other', ['Field trip form']],
  ]);
  assert.deepEqual(groupDocs(docs, 'kid 1').flatMap(([, list]) => list.map((d) => d.name)), ['Birth certificate', 'Field trip form']);
  assert.equal(expiryState(docs[0], '2026-12-22'), 'soon');
  assert.equal(expiryState(docs[1], '2026-12-22'), 'expired');
  assert.equal(expiryState(docs[3], '2026-12-22'), '');
});
