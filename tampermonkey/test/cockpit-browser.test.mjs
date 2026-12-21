// Settings in several browser tabs, link patterns and detected requests, with a small stand-in for the browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../sales-cloud-cockpit/custom/sales-cloud-cockpit.js', import.meta.url), 'utf8');
const ID = '3f2b8c14-7d5e-4a91-b6c0-91e4d27fa853';
const OTHER = '22222222-7d5e-4a91-b6c0-91e4d27fa853';
const quotes = '/api/v1/sales-quote-service/salesQuotes';
const plain = (value) => JSON.parse(JSON.stringify(value));
const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

function createStorage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

// One browser tab. Tabs share their settings through `localStorage`.
function openTab(more = {}) {
  const context = {
    module: { exports: {} }, URL, structuredClone, performance,
    location: { href: 'https://example.test/go/home', pathname: '/go/home', search: '', hash: '' },
    localStorage: createStorage(),
    requestAnimationFrame: () => {},
    ...more,
  };
  context.window = context;
  vm.runInNewContext(source, context);
  return context.module.exports;
}

test('settings: saving in one tab keeps what another tab has set', () => {
  const localStorage = createStorage();
  const a = openTab({ localStorage });
  const b = openTab({ localStorage });
  a.saveSettings({ environment: 'PROD' });
  b.saveSettings({ size: 'Large' });
  assert.equal(b.settings.environment, 'PROD');
  assert.equal(openTab({ localStorage }).settings.environment, 'PROD');
});

test('settings: a full storage does not undo a setting', () => {
  const localStorage = { getItem: () => '{"environment":"TEST"}', setItem: () => { throw new Error('full'); } };
  const tab = openTab({ localStorage });
  tab.saveSettings({ environment: 'PROD' });
  tab.saveSettings({ size: 'Large' });
  assert.equal(tab.settings.environment, 'PROD');
});

test('writes: lists stay known after a save and for large records', async () => {
  for (const extra of [{}, { text: 'x'.repeat(600000) }]) {
    const tab = openTab();
    const post = (path) => tab.writeOf('POST', `${quotes}/${ID}/${path}`);
    assert.equal(post('notes'), null);
    tab.recordResponse({ method: 'GET', url: `https://example.test${quotes}/${ID}` }, 200, () => JSON.stringify({ value: { id: ID, displayId: '1', notes: [], ...extra } }));
    await settled();
    assert.equal(post('notes').part, 'notes');
    tab.recordResponse({ method: 'POST', url: `https://example.test${quotes}/${ID}/notes` }, 201, () => '{"value":{}}');
    await settled();
    assert.equal(tab.entities.get(ID).json, null);
    assert.equal(post('notes').part, 'notes');
    assert.equal(post('submit'), null);
  }
});

test('links: a pattern keeps the path and the parameter with the ID', () => {
  const { linkTemplate } = openTab();
  assert.equal(linkTemplate(`/go/detail/salesquote?nodeid=${ID}&displayId=10482`, ID), '/go/detail/salesquote?nodeid={id}');
  assert.equal(linkTemplate(`/go/detail/salesquote?tab=items&nodeid=${ID.toUpperCase()}#items`, ID), '/go/detail/salesquote?nodeid={id}');
  assert.equal(linkTemplate(`/quotes/${ID}/view?back=/quotes/${ID}`, ID), '/quotes/{id}/view?back=/quotes/{id}');
  assert.equal(linkTemplate(`/ui?lang=en#/quote/${ID}?x=1`, ID), '/ui#/quote/{id}');
});

test('requests: the fallback only takes successful requests from before the start', () => {
  let report;
  class PerformanceObserver {
    constructor(callback) { report = callback; }
    observe() {}
  }
  const tab = openTab({ PerformanceObserver, performance: { now: () => 100 } });
  tab.watchResourceTimings();
  const entry = (id, more) => ({ initiatorType: 'fetch', name: `https://example.test${quotes}/${id}`, startTime: 50, responseStatus: 200, ...more });
  report({ getEntries: () => [entry(OTHER, { responseStatus: 404 }), entry(OTHER, { startTime: 150 }), entry(ID)] });
  assert.deepEqual([...tab.entities.keys()], [ID]);
});

test('requests: the page cannot change the known values of an XHR answer', async () => {
  class XMLHttpRequest extends EventTarget {
    open() { this.readyState = 1; }
    send() {
      this.readyState = 4;
      this.status = 200;
      this.response = { value: { id: ID, displayId: '1', status: 'OPEN' } };
      for (const name of ['readystatechange', 'load', 'loadend']) {
        this.dispatchEvent(new Event(name));
      }
    }
    setRequestHeader() {}
    abort() {}
    getResponseHeader() { return 'application/json'; }
  }
  const tab = openTab({ XMLHttpRequest });
  tab.installInterceptors();
  const xhr = new XMLHttpRequest();
  xhr.responseType = 'json';
  xhr.open('GET', `${quotes}/${ID}`);
  xhr.addEventListener('load', () => { xhr.response.value.status = 'WON'; });
  xhr.send();
  await settled();
  const change = tab.changesOf(tab.writeOf('PATCH', `${quotes}/${ID}`), '{"status":"WON"}');
  assert.deepEqual(plain(change), [{ path: 'status', before: 'OPEN', after: 'WON' }]);
});
