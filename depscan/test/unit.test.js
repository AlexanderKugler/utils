'use strict';

// Tests for the pure functions in depscan.js, without starting a process.

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const depscan = require('../depscan.js');

test('parseArgs reads options in both forms and rejects bad values', () => {
  const args = depscan.parseArgs(['--min-severity=HIGH', '--timeout', '30', '--depth', '2', 'a', 'a']);
  assert.equal(args.minSeverity, 'high');
  assert.equal(args.timeout, 30);
  assert.equal(args.depth, 2);
  assert.deepEqual(args.dirs, [path.resolve('a')], 'duplicates are removed');
  assert.equal(depscan.parseArgs([]).timeout, 120);

  const exitCode = (argv) => {
    try {
      depscan.parseArgs(argv);
      return null;
    } catch (err) {
      return err.exitCode;
    }
  };
  assert.equal(exitCode(['--timeout', '-1']), depscan.EXIT.NO_LOCKFILE);
  assert.equal(exitCode(['--depth', '1.5']), depscan.EXIT.NO_LOCKFILE);
  assert.equal(exitCode(['--json=yes']), depscan.EXIT.NO_LOCKFILE);
  assert.equal(exitCode(['--out']), depscan.EXIT.NO_LOCKFILE);
  assert.equal(exitCode(['--nope']), depscan.EXIT.NO_LOCKFILE);
});

test('parseAuditOutput accepts npm 7+ output only', () => {
  assert.deepEqual(depscan.parseAuditOutput('{"vulnerabilities":{}}', '', 0), { vulnerabilities: {} });
  assert.throws(() => depscan.parseAuditOutput('{"advisories":{}}', '', 0), /npm 7 or newer/);
  assert.throws(() => depscan.parseAuditOutput('{"vulnerabilities":null}', '', 0), /unexpected format/);
  assert.throws(() => depscan.parseAuditOutput('', 'line 1\nnpm ERR! boom', 1), /exit status 1\)\.\nline 1\nnpm ERR! boom/);
  assert.throws(() => depscan.parseAuditOutput('{"error":{"code":"E403"}}', '', 1), /npm audit failed: E403/);
});

test('classifyFix tells automatic, major and missing fixes apart', () => {
  assert.deepEqual(depscan.classifyFix(true), { kind: 'auto' });
  assert.deepEqual(depscan.classifyFix({ name: 'a', version: '2.0.0', isSemVerMajor: false }), { kind: 'auto' });
  assert.deepEqual(depscan.classifyFix({ name: 'a', version: '2.0.0', isSemVerMajor: true }), {
    kind: 'major',
    name: 'a',
    version: '2.0.0',
    target: 'a@2.0.0',
  });
  assert.deepEqual(depscan.classifyFix(false), { kind: 'none' });
  assert.deepEqual(depscan.classifyFix(undefined), { kind: 'none' });
});

test('dedupeAdvisories keeps the worst entry per URL and normalizes fields', () => {
  const advisories = depscan.dedupeAdvisories([
    'other-package',
    null,
    { url: 'u1', title: 'A', severity: 'low' },
    { url: 'u1', title: 'A', severity: 'high' },
    { url: 'u2', title: 7, severity: 'weird' },
  ]);
  assert.deepEqual(
    advisories.map((a) => [a.url, a.title, a.severity]),
    [
      ['u1', 'A', 'high'],
      ['u2', null, 'info'],
    ],
  );
});

test('buildReport skips broken entries and derives missing severities', () => {
  const report = depscan.buildReport(
    {
      vulnerabilities: {
        bad: null,
        a: { via: [{ url: 'u', severity: 'moderate' }], nodes: ['node_modules/a'] },
        b: { name: 'b', severity: 'critical', via: ['a'], range: 5 },
      },
      metadata: { dependencies: { total: 3 } },
    },
    { packages: { 'node_modules/a': { version: '1.0.0' } } },
  );
  assert.deepEqual(
    report.findings.map((f) => [f.name, f.severity, f.range, f.installed, f.causes]),
    [
      ['b', 'critical', '-', [], ['a']],
      ['a', 'moderate', '-', ['1.0.0'], []],
    ],
  );
  assert.equal(report.scanned, 3);
});

test('rootCauses follows via chains and survives cycles', () => {
  const finding = (name, viaPackages, own = false) => ({ name, viaPackages, advisories: own ? [{}] : [] });
  const byName = new Map(
    [finding('braces', [], true), finding('micromatch', ['braces']), finding('x', ['y']), finding('y', ['x'])].map((f) => [f.name, f]),
  );
  assert.deepEqual(depscan.rootCauses(finding('chokidar', ['micromatch', 'braces']), byName), ['braces']);
  assert.deepEqual(depscan.rootCauses(byName.get('x'), byName), []);
  assert.deepEqual(depscan.rootCauses(finding('z', ['missing']), byName), ['missing']);
});

test('filterReport hides findings below the minimum severity', () => {
  const report = { findings: [{ severity: 'high' }, { severity: 'low' }], scanned: 2 };
  const filtered = depscan.filterReport(report, 'moderate');
  assert.equal(filtered.findings.length, 1);
  assert.equal(filtered.hidden, 1);
  assert.equal(filtered.counts.high, 1);
  assert.equal(depscan.filterReport(report, null).hidden, 0);
});

test('summarizeFixes and bundleUpdates group major updates', () => {
  const major = (name, version) => ({ kind: 'major', name, version, target: `${name}@${version}` });
  const { auto, majors, none } = depscan.summarizeFixes([
    { name: 'a', fix: { kind: 'auto' } },
    { name: 'b', fix: major('@angular/core', '20.0.0') },
    { name: 'c', fix: major('@angular/core', '20.0.0') },
    { name: 'd', fix: major('@angular/cli', '20.0.0') },
    { name: 'e', fix: major('karma', '6.0.0') },
    { name: 'f', fix: { kind: 'none' } },
  ]);
  assert.equal(auto, 1);
  assert.deepEqual(none, ['f']);
  assert.deepEqual(depscan.bundleUpdates(majors), [
    { label: '@angular/*@20.0.0', count: 3, members: ['core', 'cli'] },
    { label: 'karma@6.0.0', count: 1, members: [] },
  ]);
});

test('resolveTargets finds projects and reports missing ones', () => {
  const missing = path.join(os.tmpdir(), 'depscan-unit-does-not-exist');
  const { targets, multi } = depscan.resolveTargets([missing], 3);
  assert.equal(targets.length, 1);
  assert.match(targets[0].error.message, /Directory not found/);
  assert.equal(multi, false);
});

test('shellPath quotes only what the shell would change', () => {
  const home = os.homedir();
  assert.equal(depscan.shellPath('/srv/app-1.2'), '/srv/app-1.2');
  assert.equal(depscan.shellPath(path.join(home, 'projects', 'app')), '~/projects/app');
  assert.equal(depscan.shellPath(path.join(home, 'My Projects', 'app')), "~/'My Projects/app'");
  assert.equal(depscan.shellPath("/srv/it's"), String.raw`'/srv/it'\''s'`);

  // The shell turns it back into the same directory.
  for (const dir of ['/tmp/a b', "/tmp/it's", '/tmp/$(echo x)', '/tmp/a;b', '/tmp/*']) {
    const result = spawnSync('sh', ['-c', `printf %s ${depscan.shellPath(dir)}`], { encoding: 'utf8' });
    assert.equal(result.stdout, dir);
  }
});

test('truncate and truncateStart keep the width', () => {
  assert.equal(depscan.truncate('abcdef', 4), 'abc…');
  assert.equal(depscan.truncateStart('abcdef', 4), '…def');
  assert.equal(depscan.truncateStart('abc', 4), 'abc');
  assert.equal(depscan.truncateStart('abcdef', 1), '…');
});

test('wrapTokens wraps at the width and ignores ANSI codes', () => {
  assert.deepEqual(depscan.wrapTokens('ab', ['cd', 'ef', 'gh'], 8, 2), ['ab cd ef', '  gh']);
  const red = (text) => `\x1b[31m${text}\x1b[0m`;
  assert.deepEqual(depscan.wrapTokens('ab', [red('cd'), red('ef')], 8, 2).length, 1);
  // A first token that does not fit stays on the first line rather than leaving it empty.
  assert.deepEqual(depscan.wrapTokens('ab', ['a-very-long-token'], 8, 2), ['ab a-very-long-token']);
});

test('fitColumns shrinks by priority, then by slack', () => {
  const columns = [
    { width: 10, min: 5 },
    { width: 20, min: 10, priority: 1 },
    { width: 10, min: 4 },
  ];
  // 40 + 2 gaps of 2 = 44; fitting into 40 takes 4 from the priority column.
  assert.deepEqual(depscan.fitColumns(columns, 40), [10, 16, 10]);
  // Past its minimum, the column with the most slack shrinks next, so the
  // others shrink evenly.
  assert.deepEqual(depscan.fitColumns(columns, 30), [8, 10, 8]);
  assert.equal(depscan.fitColumns(columns, 10), null);
});

test('formatLine pads, aligns and truncates cells', () => {
  const { cell, formatLine } = depscan;
  assert.equal(formatLine([cell('a'), cell('1'), cell('x')], [3, 3, 3], ['left', 'right', 'center']), 'a      1   x');
  assert.equal(formatLine([cell('abcdef'), cell('z')], [4, 1]), 'abc…  z');
});
