// The pure helpers of the userscript, loaded without a browser: without `document` the
// script only hands them over through `module.exports` and does nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../scalable-capital-percent-view.js', import.meta.url), 'utf8');
const context = { module: { exports: {} } };
vm.runInNewContext(source, context);
const h = context.module.exports;

test('without a browser the script only exports its helpers', () => {
  assert.equal(typeof h.percentOf, 'function');
  assert.equal(typeof h.norm, 'function');
});

test('norm: every minus and dash becomes "-", non-breaking spaces become spaces', () => {
  for (const minus of ['\u2010', '\u2012', '\u2013', '\u2014', '\u2015', '\u2212', '\uFE63', '\uFF0D']) {
    assert.equal(h.norm(`${minus}13,36\u00A0€`), '-13,36 €', `U+${minus.codePointAt(0).toString(16)}`);
  }
  assert.equal(h.norm('1\u202F234'), '1 234');
  assert.equal(h.norm(null), '');
});

test('German numbers and percentages', () => {
  assert.equal(h.parseDe('38.974,26'), 38974.26);
  assert.equal(h.parseDe('200,00'), 200);
  assert.equal(h.fmtPct(0.034), '+0,03 %');
  assert.equal(h.fmtPct(-1.254), '-1,25 %');
  assert.equal(h.fmtPct(0), '+0,00 %');
});

test('amounts: with and without €, with sign', () => {
  assert.equal(h.AMOUNT.exec('-11,31 €')[1], '-11,31');
  assert.equal(h.AMOUNT.exec('+38.974,26 €')[1], '+38.974,26');
  assert.equal(h.AMOUNT.exec('200,00')[2], undefined);
  assert.equal(h.AMOUNT.exec('38.972'), null, 'the integer part of the headline number is no amount');
  assert.equal(h.AMOUNT.exec('1.23,45 €'), null);
});

test('minus before an amount, but not from a longer number', () => {
  assert.ok(h.minusBefore('-13,36 € Heute', '13,36'));
  assert.ok(h.minusBefore('Heute - 13,36 €', '13,36'));
  assert.ok(!h.minusBefore('-1.234,56 €', '234,56'), 'the minus belongs to 1.234,56');
  assert.ok(!h.minusBefore('-13,361', '13,36'));
  assert.ok(!h.minusBefore('+13,36 €', '13,36'));
});

test('percent: change relative to the value at the start of the period', () => {
  // 10.000 € now, +500 € in the period: started at 9.500 €, so +5,26 %.
  assert.equal(h.fmtPct(h.percentOf(500, 10000)), '+5,26 %');
  assert.equal(h.fmtPct(h.percentOf(-500, 10000)), '-4,76 %');
  // A "change" of more than half the portfolio is the portfolio value itself, not a return.
  assert.equal(h.percentOf(9000, 10000), null);
  assert.equal(h.percentOf(10000, 10000), null);
});
