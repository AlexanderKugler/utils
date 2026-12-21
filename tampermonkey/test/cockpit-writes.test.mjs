// API names on the page, last change and the question before writes on PROD, loaded without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../sales-cloud-cockpit/custom/sales-cloud-cockpit.js', import.meta.url), 'utf8');
const context = { module: { exports: {} }, URL, location: { href: 'https://example.test/' } };
vm.runInNewContext(source, context);
const { nameField, listFields, lastChange, writeOf } = context.module.exports;

const ID = '3f2b8c14-7d5e-4a91-b6c0-91e4d27fa853';
const fields = listFields({
  displayId: '10482',
  status: 'OPEN',
  ownerName: 'Kim Example',
  creatorName: 'Kim Example',
  totalNetAmount: { content: 48250.5 },
  items: [{ quantity: 2, netAmount: 31800 }, { quantity: 2, netAmount: 4950.5 }],
});
const name = (text, label) => {
  const hit = nameField(fields, text, label);
  return hit && `${hit.path}${hit.sure ? '' : ' ?'}`;
};

test('names: a value that occurs once', () => {
  assert.equal(name('48,250.50 EUR'), 'totalNetAmount.content');
  assert.equal(name('31,800.00 EUR', 'Net amount'), 'items[0].netAmount');
});

test('names: a short value needs a matching label', () => {
  assert.equal(name('Open'), null);
  assert.equal(name('Open', 'Status'), 'status');
});

test('names: the same field in several rows', () => {
  assert.equal(name('2', 'Quantity'), 'items[].quantity');
});

test('names: equally good fields are marked or dropped', () => {
  assert.equal(name('Kim Example'), null);
  assert.equal(name('Kim Example', 'Name'), 'ownerName ?');
  assert.equal(name('Kim Example', 'Owner name'), 'ownerName');
  const twins = listFields({ billTo: { name: 'Kim Example' }, shipTo: { name: 'Kim Example' } });
  assert.equal(nameField(twins, 'Kim Example', 'Name').sure, false);
});

test('names: label texts and unknown values get none', () => {
  assert.equal(name('Quantity'), null);
  assert.equal(name('Something else'), null);
});

test('last change: date and name, IDs are not names', () => {
  const change = lastChange({ value: { adminData: { updatedOn: '2026-12-18T15:41:07Z', updatedByName: 'Kim Example' } } });
  assert.equal(change.date.toISOString(), '2026-12-18T15:41:07.000Z');
  assert.equal(change.by, 'Kim Example');
  assert.equal(lastChange({ value: { adminData: { updatedOn: '2026-12-18T15:41:07Z', updatedBy: ID } } }).by, null);
  assert.equal(lastChange({ value: { displayId: '1' } }), null);
});

test('writes: saving, creating and deleting records', () => {
  const base = '/sap/c4c/api/v1/sales-quote-service/salesQuotes';
  assert.equal(writeOf('PATCH', `${base}/${ID}`).kind, 'save');
  assert.equal(writeOf('PUT', `${base}/${ID}/items/${ID}`).id, ID);
  assert.equal(writeOf('DELETE', `${base}/${ID}?x=1`).kind, 'delete');
  assert.equal(writeOf('POST', base).kind, 'create');
});

test('writes: reads, searches and actions are not writes', () => {
  const base = '/api/v1/sales-quote-service/salesQuotes';
  assert.equal(writeOf('GET', `${base}/${ID}`), null);
  assert.equal(writeOf('POST', `${base}/search`), null);
  assert.equal(writeOf('POST', `${base}/${ID}/submit`), null);
  assert.equal(writeOf('POST', '/api/v1/log-service/events'), null);
});

const { hiddenFields, diffFields } = context.module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));

test('hidden fields: filled fields that no text shows', () => {
  const record = listFields({ displayId: '10482', status: 'IN_PROCESS', note: '', owner: null, source: 'WEB', account: { name: 'Example Waterworks', displayId: '1000234' }, priority: 2 });
  const texts = [
    { text: 'In Process', label: 'Status' },
    { text: 'Example Waterworks (1000234)', label: 'Account' },
    { text: '2', label: 'Line' },
  ];
  assert.deepEqual(plain(hiddenFields(record, texts)).map((f) => f.path), ['displayId', 'source', 'priority']);
});

test('changes: only what the request contains is compared', () => {
  const before = { status: 'OPEN', name: 'Pump', amount: { content: 5 }, items: [{ id: 'a', quantity: 1 }, { id: 'b', quantity: 2 }] };
  assert.deepEqual(plain(diffFields(before, { status: 'WON' })), [{ path: 'status', before: 'OPEN', after: 'WON' }]);
  assert.deepEqual(plain(diffFields(before, { ...before, amount: { content: 6 } })), [{ path: 'amount.content', before: 5, after: 6 }]);
});

test('changes: items are matched by ID', () => {
  const before = { items: [{ id: 'a', quantity: 1 }, { id: 'b', quantity: 2 }] };
  assert.deepEqual(plain(diffFields(before, { items: [{ id: 'b', quantity: 3 }] })), [
    { path: 'items[0].quantity', before: 2, after: 3 },
    { path: 'items[0]', before: 'a, 1', note: 'removed' },
  ]);
});

const { changesOf, describeWrite, graceKey, entities } = context.module.exports;
const ITEM = '11111111-7d5e-4a91-b6c0-91e4d27fa853';
const OTHER = '22222222-7d5e-4a91-b6c0-91e4d27fa853';
const quote = '/api/v1/sales-quote-service/salesQuotes';

function withRecord(value, run) {
  entities.set(ID, { type: 'salesQuotes', id: ID, displayId: '10482', name: 'Pump station', json: value && { value } });
  try {
    run();
  } finally {
    entities.clear();
  }
}

test('changes: a replaced item is listed as removed', () => {
  const before = { items: [{ id: 'a', product: 'Pump' }, { id: 'b', product: 'Valve' }] };
  const found = plain(diffFields(before, { items: [{ id: 'a', product: 'Pump' }, { id: 'c', product: 'Pipe' }] }));
  assert.deepEqual(found.at(-1), { path: 'items[1]', before: 'b, Valve', note: 'removed' });
  assert.equal(found.filter((change) => change.note).length, 1);
  assert.deepEqual(plain(diffFields({ tags: ['x', 'y'] }, { tags: ['x'] })), [{ path: 'tags[1]', before: 'y', note: 'removed' }]);
});

test('changes: a new item without an ID does not hide the one it replaces', () => {
  const found = plain(diffFields({ items: [{ id: 'b', product: 'Valve' }] }, { items: [{ product: 'Pipe' }] }));
  assert.deepEqual(found, [{ path: 'items[0].product', after: 'Pipe' }, { path: 'items[0]', before: 'b, Valve', note: 'removed' }]);
});

test('changes: a cleared object names its old values', () => {
  assert.deepEqual(plain(diffFields({ account: { id: '1', name: 'Example', note: '' } }, { account: null })), [
    { path: 'account.id', before: '1', after: null },
    { path: 'account.name', before: 'Example', after: null },
  ]);
});

test('changes: fields left out count only when the whole record is sent', () => {
  withRecord({ status: 'OPEN', note: 'Call back', empty: null }, () => {
    const body = JSON.stringify({ status: 'OPEN' });
    assert.deepEqual(plain(changesOf(writeOf('PATCH', `${quote}/${ID}`), body)), []);
    assert.deepEqual(plain(changesOf(writeOf('PUT', `${quote}/${ID}`), body)), [{ path: 'note', before: 'Call back', note: 'not sent' }]);
  });
});

test('changes: cleared fields are listed when the old values are unknown', () => {
  withRecord(null, () => {
    const body = JSON.stringify({ note: null, text: '', items: [] });
    assert.deepEqual(plain(changesOf(writeOf('PATCH', `${quote}/${ID}`), body)), [
      { path: 'note', after: null }, { path: 'text', after: '' }, { path: 'items', after: null },
    ]);
  });
});

test('writes: adding an entry to a record is a write, an action is not', () => {
  withRecord({ notes: [], status: 'OPEN' }, () => {
    assert.equal(writeOf('POST', `${quote}/${ID}/items`).part, 'items');
    assert.equal(writeOf('POST', `${quote}/${ID}/notes`).kind, 'create');
    assert.equal(writeOf('POST', `${quote}/${ID}/submit`), null);
    assert.equal(writeOf('POST', `${quote}/${ID}/status`), null);
  });
});

test('writes: the question names the entry and its record', () => {
  withRecord({ items: [{ id: ITEM, lineNumber: 10, product: 'PMP-200' }] }, () => {
    const name = (method, path = '') => describeWrite(writeOf(method, `${quote}/${ID}${path}`));
    const record = name('DELETE');
    assert.match(record, /10482 – Pump station$/);
    assert.equal(name('DELETE', `/items/${ITEM}`), `items (10, PMP-200) of ${record}`);
    assert.equal(name('DELETE', `/items/${OTHER}`).startsWith('items (22222222'), true);
    assert.equal(name('DELETE', '/items/10'), `items/10 of ${record}`);
    assert.equal(name('POST', '/items'), `items (new entry) of ${record}`);
  });
});

test('writes: an answer never covers deleting a whole record', () => {
  assert.equal(graceKey(writeOf('DELETE', `${quote}/${ID}`)), null);
  assert.equal(graceKey(writeOf('DELETE', `${quote}/${ID}/items/${ITEM}`)), `delete ${ID}`);
  assert.equal(graceKey(writeOf('PATCH', `${quote}/${ID}`)), 'save');
});
