// The field matching of the Sales Cloud Cockpit, loaded without a browser: without `document`
// the script only hands it over through `module.exports`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../sales-cloud-cockpit/custom/sales-cloud-cockpit.js', import.meta.url), 'utf8');
const context = { module: { exports: {} }, URL };
vm.runInNewContext(source, context);
const { findFields } = context.module.exports;

const record = {
  value: {
    displayId: '10482',
    name: 'Pump station retrofit, phase 2',
    status: 'IN_PROCESS',
    isBlocked: false,
    isArchived: false,
    validTo: '2027-01-31',
    probability: 65,
    externalReference: null,
    account: { displayId: '1000234', name: 'Example Waterworks' },
    totalNetAmount: { content: 48250.5, currencyCode: 'EUR' },
    totalGrossAmount: { content: 1234, currencyCode: 'EUR' },
    items: [{ lineNumber: 10, quantity: 2 }, { lineNumber: 20, quantity: 10 }],
    adminData: { updatedOn: '2026-12-18T15:41:07Z' },
  },
};
const paths = (text, label) => [...findFields(record, text, label)].map((hit) => hit.path);

test('text, without the response wrapper in the path', () => {
  assert.deepEqual(paths('Pump station retrofit, phase 2'), ['name']);
  assert.deepEqual(paths('  pump station\n retrofit, phase 2 '), ['name']);
});

test('status code in its displayed form', () => {
  assert.deepEqual(paths('In Process'), ['status']);
});

test('amounts with English and German formatting', () => {
  for (const text of ['48,250.50 EUR', '48.250,50 EUR', '48.250,50 €', '€48,250.50', 'EUR 48,250.50', '48250.5', "48'250.50"]) {
    assert.deepEqual(paths(text), ['totalNetAmount.content'], text);
  }
  assert.deepEqual(paths('1.234'), ['totalGrossAmount.content'], 'German thousands');
  assert.deepEqual(paths('65 %'), ['probability']);
});

test('dates in several notations', () => {
  for (const text of ['01/31/2027', '31.01.2027', '31.1.27', 'Jan 31, 2027', '31. Januar 2027', '2027-01-31']) {
    assert.deepEqual(paths(text), ['validTo'], text);
  }
  assert.deepEqual(paths('18. Dez. 2026'), ['adminData.updatedOn']);
});

test('the label on the page decides between equal values', () => {
  assert.equal(paths('10', 'Quantity 10')[0], 'items[1].quantity');
  assert.equal(paths('10', 'Line number 10')[0], 'items[0].lineNumber');
  assert.equal(paths('EUR', 'Total gross amount')[0], 'totalGrossAmount.currencyCode');
});

test('yes and no only count with a matching label', () => {
  assert.deepEqual(paths('No', 'Blocked No'), ['isBlocked']);
  assert.deepEqual(paths('No'), []);
});

test('two fields shown together, and a shortened text', () => {
  assert.deepEqual(paths('Example Waterworks (1000234)').sort(), ['account.displayId', 'account.name']);
  assert.deepEqual(paths('Pump station ret…'), ['name']);
});

test('clicking the label itself', () => {
  assert.deepEqual(paths('Valid to'), ['validTo']);
  assert.deepEqual(paths('External Reference'), ['externalReference'], 'also finds empty fields');
});

test('no match', () => {
  assert.deepEqual(paths('21.7 %'), []);
  assert.deepEqual(paths(''), []);
  assert.deepEqual(paths('–'), []);
});
