// The short result texts that precommit makes from the output of the tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripAnsi, SUMMARIES } from '../lib/summaries.mjs';

const { format, lint, firstLine, outdated, tests } = SUMMARIES;

test('stripAnsi removes colour codes and keeps the text', () => {
  assert.equal(stripAnsi('\x1b[1;32mok\x1b[0m done'), 'ok done');
});

test('format: lists the files prettier rewrote, not the unchanged ones', () => {
  assert.deepEqual(format('src/a.ts 12ms (unchanged)\nsrc/b.ts 3ms (unchanged)\n'), {
    text: 'all files formatted',
  });
  assert.deepEqual(format('src/a.ts 12ms\n\x1b[90msrc/b.ts 3ms (unchanged)\x1b[39m\n  src/c.ts 7ms\n'), {
    text: '2 file(s) reformatted',
    changed: ['src/a.ts', 'src/c.ts'],
  });
});

test('lint: oxlint and ESLint totals, single findings, unknown output', () => {
  assert.equal(lint('Found 2 warnings and 0 errors.\nFinished in 12ms').text, '2 warnings, 0 errors');
  assert.equal(lint('Found 1 warning and 1 error.').text, '1 warnings, 1 errors');
  assert.equal(lint('\x1b[31m✖ 5 problems (1 error, 4 warnings)\x1b[0m').text, '4 warnings, 1 errors');
  // oxlint in a pipe prints only the findings, ESLint without a total only rows.
  assert.equal(lint('a.js:1:2: warning no-unused-vars: x\nb.js:3:4: warning eqeqeq: y\n').text, '2 warnings');
  assert.equal(lint('/app/a.js\n  3:1  warning  Unexpected console  no-console\n').text, '1 warnings');
  assert.equal(lint('').text, 'no issues');
  // Output that matches no known tool is not claimed to be clean.
  assert.equal(lint('some other linter: all good').text, 'passed');
});

test('firstLine: the first line of the output, without colour and blank lines', () => {
  assert.equal(firstLine('\n\x1b[32m65 messages in sync (en, de)\x1b[0m\nmore\n').text, '65 messages in sync (en, de)');
});

test('tests: vitest count, with and without coverage, and other runners', () => {
  assert.equal(tests(' Test Files  3 passed (3)\n      Tests  18 passed (18)\n').text, '18 passed');
  assert.equal(tests('Tests  2 failed | 16 passed (18)').text, '2 failed | 16 passed');
  assert.equal(
    tests('Tests  18 passed (18)\nAll files  |   92.5 |    80 |\n').text,
    '18 passed · 92.5% coverage',
  );
  assert.equal(tests('ok 1 - something\n# pass 1').text, 'passed');
});

test('outdated: counts outdated and major updates, ignores npm noise before the JSON', () => {
  const report = {
    react: { current: '18.2.0', wanted: '18.3.1', latest: '19.0.0' },
    vite: { current: '5.1.0', wanted: '5.4.0', latest: '5.4.0' },
  };
  const result = outdated(`npm warn something\n${JSON.stringify(report)}`);
  assert.equal(result.text, '2 outdated (1 major)');
  assert.deepEqual(
    result.outdated.map((p) => [p.name, p.major]),
    [
      ['react', true],
      ['vite', false],
    ],
  );
  assert.deepEqual(outdated('{}'), { text: 'up to date', held: [] });
});

test('outdated: a package in several workspaces counts once per installed version', () => {
  const report = {
    zod: [
      { current: '3.22.0', wanted: '3.23.0', latest: '3.23.0' },
      { current: '3.22.0', wanted: '3.23.0', latest: '3.23.0' },
      { current: '3.20.0', wanted: '3.23.0', latest: '3.23.0' },
    ],
    // Not installed at all: there is no "current".
    lodash: { wanted: '4.17.21', latest: '4.17.21' },
  };
  const result = outdated(JSON.stringify(report));
  assert.equal(result.text, '3 outdated (0 major)');
  assert.deepEqual(
    result.outdated.map((p) => `${p.name} ${p.current}`),
    ['zod 3.22.0', 'zod 3.20.0', 'lodash missing'],
  );
});

test('outdated: held back packages are noted, but only when nothing in range is missing', () => {
  const config = { heldBack: { typescript: 'waiting for 6.x support', eslint: 'later' } };
  const report = {
    // At the newest version its range allows: held back on purpose.
    typescript: { current: '5.9.0', wanted: '5.9.0', latest: '6.0.0' },
    // A newer version inside the range exists, so it still counts as outdated.
    eslint: { current: '9.0.0', wanted: '9.5.0', latest: '10.0.0' },
  };
  const result = outdated(JSON.stringify(report), config);
  assert.equal(result.text, '1 outdated (1 major) · 1 held back');
  assert.deepEqual(
    result.held.map((p) => [p.name, p.held]),
    [['typescript', 'waiting for 6.x support']],
  );
  assert.equal(result.outdated[0].name, 'eslint');

  const onlyHeld = outdated(JSON.stringify({ typescript: report.typescript }), config);
  assert.equal(onlyHeld.text, 'up to date · 1 held back');
  assert.equal(onlyHeld.outdated, undefined);
});

test('outdated: no JSON or an npm error means the check could not run', () => {
  assert.deepEqual(outdated('npm error network'), { text: 'could not check (offline?)', unknown: true });
  assert.deepEqual(outdated('{"error":{"code":"ENOTFOUND"}}'), {
    text: 'could not check (offline?)',
    unknown: true,
  });
});
