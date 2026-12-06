'use strict';

// These tests put test/stub/npm first on PATH, so depscan talks to a fake
// `npm audit` that prints fixture files instead of contacting the registry.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DEPSCAN = path.join(__dirname, '..', 'depscan.js');
const STUB_DIR = path.join(__dirname, 'stub');
const FIXTURES = path.join(__dirname, 'fixtures');
const NODE_DIR = path.dirname(process.execPath);
const ANSI = /\x1b\[/;

// Every temporary folder the tests create, removed again at the end.
const tempDirs = [];
function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
test.after(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

// Creates a fake project. With `audit`, the stub answers with that fixture
// for this project only, so several projects can return different results.
function makeProject({ lockfile = true, audit, parent, name } = {}) {
  const dir = parent ? path.join(parent, name) : tempDir('depscan-test-');
  fs.mkdirSync(dir, { recursive: true });
  if (lockfile) fs.writeFileSync(path.join(dir, 'package-lock.json'), '{"lockfileVersion": 3}\n');
  if (audit) fs.copyFileSync(path.join(FIXTURES, audit), path.join(dir, 'stub-audit.json'));
  return dir;
}

function makeWorkspace() {
  const root = tempDir('depscan-workspace-');
  makeProject({ parent: root, name: 'api', audit: 'vulnerable.json' });
  makeProject({ parent: root, name: 'web', audit: 'clean.json' });
  makeProject({ parent: root, name: 'notes', lockfile: false });
  makeProject({ parent: path.join(root, 'web'), name: 'node_modules', audit: 'vulnerable.json' });
  makeProject({ parent: path.join(root, 'group'), name: 'nested', audit: 'clean.json' });
  // The usual customer layout: projects/<customer>/<frontend|backend>.
  makeProject({ parent: path.join(root, 'kunde-a'), name: 'frontend', audit: 'vulnerable.json' });
  makeProject({ parent: path.join(root, 'kunde-a'), name: 'backend', audit: 'clean.json' });
  makeProject({ parent: path.join(root, 'deep', 'a', 'b'), name: 'too-deep', audit: 'clean.json' });
  return root;
}

function run(args, env = {}, { pathDirs = [STUB_DIR, NODE_DIR] } = {}) {
  const cleanEnv = { ...process.env };
  delete cleanEnv.FORCE_COLOR;
  delete cleanEnv.NO_COLOR;
  delete cleanEnv.COLUMNS;
  delete cleanEnv.DEPSCAN_LINKS;
  const result = spawnSync(process.execPath, [DEPSCAN, ...args], {
    encoding: 'utf8',
    env: { ...cleanEnv, PATH: pathDirs.join(path.delimiter), ...env },
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function fixture(name) {
  return { DEPSCAN_STUB_FIXTURE: path.join(FIXTURES, name) };
}

// Parses the rows of the findings tables. Everything left of the PACKAGE
// column is the severity, which is printed only on the first row of each
// group, so rows inherit it from the row above. The other cells are separated
// by at least two spaces (no cell is ever empty).
function tableRows(stdout) {
  const rows = [];
  let packageColumn = null;
  let severity = null;
  for (const line of stdout.split('\n')) {
    if (/^ {2}SEVERITY\s/.test(line)) {
      packageColumn = line.indexOf('PACKAGE');
      continue;
    }
    if (packageColumn === null) continue;
    const [name, count, type, ...rest] = line.slice(packageColumn).trim().split(/\s{2,}/);
    if (!/^\d+$/.test(count || '') || !/^(direct|transitive)$/.test(type || '')) {
      if (!line.startsWith(' ')) packageColumn = null;
      continue;
    }
    severity = line.slice(0, packageColumn).trim() || severity;
    rows.push({ severity, name, count: Number(count), type, rest: rest.join('  '), line });
  }
  return rows;
}

function jsonFindings(args, env) {
  return JSON.parse(run(['--json', ...args], env).stdout).projects[0].findings;
}

test('sorts findings by severity, then by name', () => {
  const findings = jsonFindings([makeProject()], fixture('vulnerable.json'));
  assert.deepEqual(findings.map((f) => f.name), ['lodash', 'body-parser', 'express', 'semver', 'undici', 'minimist']);

  const { code, stdout } = run([makeProject()], fixture('vulnerable.json'));
  assert.equal(code, 1);
  const rows = tableRows(stdout);
  assert.deepEqual(rows.map((row) => row.name), ['lodash', 'body-parser', 'semver', 'undici', 'minimist']);
  assert.deepEqual(rows.map((row) => row.severity), ['CRITICAL', 'HIGH', 'MODERATE', 'MODERATE', 'LOW']);
});

test('prints each severity only once per group', () => {
  const { stdout } = run([makeProject()], fixture('vulnerable.json'));
  assert.equal(stdout.match(/^ {2}MODERATE\s/gm).length, 1);
  assert.match(stdout, /^ {12}undici\s/m);
});

test('deduplicates advisories by URL and picks the worst one', () => {
  const findings = jsonFindings([makeProject()], fixture('vulnerable.json'));
  const undici = findings.find((f) => f.name === 'undici');
  assert.equal(undici.advisoryCount, 2);
  assert.match(undici.worstAdvisory.title, /^Use of Insufficiently Random Values/);
  assert.equal(undici.worstAdvisory.url, 'https://github.com/advisories/GHSA-c76h-2ccp-4975');
  const lodash = findings.find((f) => f.name === 'lodash');
  assert.equal(lodash.advisoryCount, 2);
  assert.equal(lodash.worstAdvisory.title, 'Prototype Pollution in lodash');

  const rows = tableRows(run([makeProject()], { ...fixture('vulnerable.json'), COLUMNS: '250' }).stdout);
  const row = rows.find((r) => r.name === 'undici');
  assert.equal(row.count, 2);
  assert.match(row.rest, /Use of Insufficiently Random Values in undici\s+https:\/\/github\.com\/advisories\/GHSA-c76h-2ccp-4975$/);
});

test('shows type and fix per row', () => {
  const rows = tableRows(run([makeProject()], { ...fixture('vulnerable.json'), COLUMNS: '250' }).stdout);
  const byName = (name) => rows.find((row) => row.name === name);
  assert.equal(byName('lodash').type, 'direct');
  assert.equal(byName('body-parser').type, 'transitive');
  assert.match(byName('lodash').rest, /✓ audit fix/);
  assert.match(byName('body-parser').rest, /▲ express@5\.1\.0/);
  assert.match(byName('minimist').rest, /✗ no fix/);

  const findings = jsonFindings([makeProject()], fixture('vulnerable.json'));
  assert.equal(findings.find((f) => f.name === 'express').fix, 'express@5.1.0 (major)');
  assert.equal(findings.find((f) => f.name === 'minimist').fix, 'no fix available');
});

test('lists packages that are only affected through dependencies below the table', () => {
  const { stdout } = run([makeProject()], fixture('vulnerable.json'));
  assert.equal(tableRows(stdout).find((row) => row.name === 'express'), undefined);
  assert.match(stdout, /^ {2}Also affected {2}express \(via body-parser\)$/m);

  const express = jsonFindings([makeProject()], fixture('vulnerable.json')).find((f) => f.name === 'express');
  assert.deepEqual(express.via, ['body-parser']);
  assert.equal(express.advisoryCount, 0);
});

test('summarizes how to fix the findings', () => {
  const { stdout } = run([makeProject()], fixture('vulnerable.json'));
  assert.match(
    stdout,
    /^ {2}Fix {12}npm audit fix {10}3 packages\n {17}express@5\.1\.0 \(major\) {2}2 packages\n {17}no fix yet {13}1 package {3}minimist\n\n {2}Scanned 842 packages\.\n {2}Tip: If npm audit fix changes nothing, run npm update first:/m,
  );
});

test('shows the counts from npm audit in the banner and the scanned packages at the end', () => {
  const { stdout } = run([makeProject()], fixture('vulnerable.json'));
  assert.match(stdout, /^┃ .* 1 critical, 2 high, 2 moderate, 1 low ┃$/m);
  assert.match(stdout, /^ {2}Scanned 842 packages\.$/m);
  assert.doesNotMatch(stdout, /Found \d+ vulnerable/, 'the banner has the counts already');
});

test('fits into 120 columns by moving links to their own line', () => {
  const { stdout } = run([makeProject()], fixture('vulnerable.json'));
  for (const line of stdout.split('\n')) assert.ok(line.length <= 120, `line too long (${line.length}): ${line}`);
  assert.doesNotMatch(stdout, /LINK/);
  assert.match(stdout, /^\s+https:\/\/github\.com\/advisories\/GHSA-jf85-cpcp-j695$/m);
});

test('puts links in their own column when the terminal is wide enough', () => {
  const { stdout } = run([makeProject()], { ...fixture('vulnerable.json'), COLUMNS: '250' });
  assert.match(stdout, /\sADVISORY\s+LINK$/m);
});

test('shows a clickable icon in the LINK column where the terminal supports it', () => {
  const { stdout } = run([makeProject()], { ...fixture('vulnerable.json'), DEPSCAN_LINKS: 'icon' });
  assert.match(stdout, /\sADVISORY\s+LINK$/m);
  // Only the icon is linked, not the padding before it.
  assert.match(stdout, /Prototype Pollution in lodash +\x1b\]8;;https:\/\/github\.com\/advisories\/GHSA-jf85-cpcp-j695\x1b\\↗\x1b\]8;;\x1b\\$/m);
  assert.doesNotMatch(stdout, /\x1b\]8;;[^\x1b]*\x1b\\Prototype/, 'the title itself is plain text');
});

test('uses colors only when forced or on a TTY', () => {
  assert.doesNotMatch(run([makeProject()], fixture('vulnerable.json')).stdout, ANSI);
  assert.match(run([makeProject()], { ...fixture('vulnerable.json'), FORCE_COLOR: '1' }).stdout, ANSI);
});

test('reports a clean project with exit code 0', () => {
  const { code, stdout } = run([makeProject()], fixture('clean.json'));
  assert.equal(code, 0);
  assert.match(stdout, /^No known vulnerabilities found\.$/m);
  assert.match(stdout, /Scanned 120 packages\./);
});

test('scans the current directory when no argument is given', () => {
  const dir = makeProject();
  const result = spawnSync(process.execPath, [DEPSCAN], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, PATH: [STUB_DIR, NODE_DIR].join(path.delimiter), ...fixture('clean.json') },
  });
  assert.equal(result.status, 0);
});

test('exits with 2 when package-lock.json is missing', () => {
  const { code, stderr } = run([makeProject({ lockfile: false })], fixture('clean.json'));
  assert.equal(code, 2);
  assert.match(stderr, /No package-lock\.json found/);
});

test('exits with 2 when the directory does not exist', () => {
  const { code, stderr } = run([path.join(os.tmpdir(), 'depscan-does-not-exist')]);
  assert.equal(code, 2);
  assert.match(stderr, /Directory not found/);
});

test('exits with 3 when npm cannot be started', () => {
  const emptyDir = tempDir('depscan-nopath-');
  const { code, stderr } = run([makeProject()], {}, { pathDirs: [emptyDir] });
  assert.equal(code, 3);
  assert.match(stderr, /Could not start npm/);
});

test('exits with 3 when npm output is not JSON', () => {
  const { code, stderr } = run([makeProject()], {
    DEPSCAN_STUB_OUTPUT: 'npm ERR! something went wrong',
    DEPSCAN_STUB_STDERR: 'npm ERR! code EAUDITNOLOCK',
    DEPSCAN_STUB_EXIT: '1',
  });
  assert.equal(code, 3);
  assert.match(stderr, /did not return valid JSON/);
  assert.match(stderr, /EAUDITNOLOCK/);
});

test('exits with 3 when npm reports an error in its JSON', () => {
  const { code, stderr } = run([makeProject()], { ...fixture('npm-error.json'), DEPSCAN_STUB_EXIT: '1' });
  assert.equal(code, 3);
  assert.match(stderr, /npm audit failed: request to https:\/\/registry\.npmjs\.org/);
});

test('--min-severity hides lower findings and bases the exit code on what is shown', () => {
  const high = run(['--min-severity', 'high', makeProject()], fixture('vulnerable.json'));
  assert.equal(high.code, 1);
  assert.deepEqual(tableRows(high.stdout).map((row) => row.name), ['lodash', 'body-parser']);
  assert.match(high.stdout, /^ {2}Also affected {2}express \(via body-parser\)$/m);
  assert.match(high.stdout, / 1 critical, 2 high ┃$/m);
  assert.match(high.stdout, /^ {2}Scanned 842 packages\. 3 more below high hidden\.$/m);

  const critical = run(['--min-severity=critical', makeProject()], fixture('vulnerable.json'));
  assert.equal(tableRows(critical.stdout).length, 1);

  const onlyLow = run(['--min-severity', 'critical', makeProject({ audit: 'vulnerable.json' })]);
  assert.equal(onlyLow.code, 1);
});

test('--min-severity exits with 0 when everything is filtered out', () => {
  const dir = makeProject();
  fs.writeFileSync(
    path.join(dir, 'stub-audit.json'),
    JSON.stringify({
      vulnerabilities: {
        minimist: { name: 'minimist', severity: 'low', isDirect: false, via: [{ title: 'Prototype Pollution', url: 'https://example.com/a', severity: 'low' }], range: '<1', fixAvailable: true },
      },
      metadata: { dependencies: { total: 10 } },
    }),
  );
  const { code, stdout } = run(['--min-severity', 'high', dir]);
  assert.equal(code, 0);
  assert.match(stdout, /No known vulnerabilities at or above high found \(1 below high hidden\)\./);
});

test('rejects an invalid --min-severity with exit code 2', () => {
  const { code, stderr } = run(['--min-severity', 'urgent', makeProject()]);
  assert.equal(code, 2);
  assert.match(stderr, /Invalid severity "urgent"/);
});

test('--json prints machine-readable output', () => {
  const { code, stdout } = run(['--json', makeProject()], fixture('vulnerable.json'));
  assert.equal(code, 1);
  const data = JSON.parse(stdout);
  assert.equal(data.projects.length, 1);
  const [project] = data.projects;
  assert.equal(project.status, 'vulnerable');
  assert.equal(project.scanned, 842);
  assert.deepEqual(project.findings.map((f) => f.name), ['lodash', 'body-parser', 'express', 'semver', 'undici', 'minimist']);

  const undici = project.findings.find((f) => f.name === 'undici');
  assert.equal(undici.advisoryCount, 2);
  assert.equal(undici.worstAdvisory.url, 'https://github.com/advisories/GHSA-c76h-2ccp-4975');
  const express = project.findings.find((f) => f.name === 'express');
  assert.deepEqual(express.via, ['body-parser']);
  assert.equal(express.worstAdvisory, null);
  assert.equal(express.fix, 'express@5.1.0 (major)');

  assert.deepEqual(data.summary.counts, { critical: 1, high: 2, moderate: 2, low: 1, info: 0 });
});

test('--json respects --min-severity and reports errors per project', () => {
  const data = JSON.parse(run(['--json', '--min-severity', 'high', makeProject()], fixture('vulnerable.json')).stdout);
  assert.equal(data.minSeverity, 'high');
  assert.equal(data.projects[0].findings.length, 3);
  assert.equal(data.projects[0].hidden, 3);

  const failed = run(['--json', makeProject({ lockfile: false })]);
  assert.equal(failed.code, 2);
  assert.equal(JSON.parse(failed.stdout).projects[0].status, 'error');
});

test('--out writes a Markdown report next to the terminal output', () => {
  const out = path.join(makeProject({ lockfile: false }), 'report.md');
  const { code, stdout, stderr } = run(['--out', out, makeProject()], fixture('vulnerable.json'));
  assert.equal(code, 1);
  assert.match(stdout, /^ {2}SEVERITY\s+PACKAGE/m);
  assert.match(stderr, /Report written to/);

  const md = fs.readFileSync(out, 'utf8');
  assert.match(md, /^# depscan report$/m);
  assert.match(md, /^\| Severity \| Package \| Count \| Installed \| Affected \| Type \| Fix \| Worst advisory \|$/m);
  assert.match(md, /\| CRITICAL \| lodash \| 2 \| - \| <=4\.17\.20 \| direct \| npm audit fix \| \[Prototype Pollution in lodash\]\(https:\/\/github\.com\/advisories\/GHSA-jf85-cpcp-j695\) \|/);
  assert.match(md, /\| HIGH \| express \| - \| - \| .* \| via body-parser \|/);
});

test('--out shows installed versions and sorts the overview by risk', () => {
  const clean = makeProject({ audit: 'clean.json' });
  const vulnerable = makeProject({ audit: 'vulnerable.json' });
  fs.writeFileSync(
    path.join(vulnerable, 'package-lock.json'),
    JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/lodash': { version: '4.17.15' } } }),
  );
  const audit = JSON.parse(fs.readFileSync(path.join(vulnerable, 'stub-audit.json'), 'utf8'));
  audit.vulnerabilities.lodash.nodes = ['node_modules/lodash'];
  fs.writeFileSync(path.join(vulnerable, 'stub-audit.json'), JSON.stringify(audit));

  const out = path.join(tempDir('depscan-out-'), 'report.md');
  run(['--out', out, clean, vulnerable]);
  const md = fs.readFileSync(out, 'utf8');
  assert.match(md, /\| CRITICAL \| lodash \| 2 \| 4\.17\.15 \| <=4\.17\.20 \|/);
  const overview = md.split('## Overview')[1];
  assert.ok(overview.indexOf('vulnerable') < overview.indexOf('| ok |'), 'the vulnerable project comes first');
});

test('exits with 4 when the --out file cannot be written', () => {
  const out = path.join(tempDir('depscan-out-'), 'missing-folder', 'report.md');
  const { code, stderr } = run(['--out', out, makeProject()], fixture('vulnerable.json'));
  assert.equal(code, 4);
  assert.match(stderr, /Could not write/);
});

test('--out escapes pipes in version ranges', () => {
  const dir = makeProject();
  fs.writeFileSync(
    path.join(dir, 'stub-audit.json'),
    JSON.stringify({
      vulnerabilities: {
        pkg: { name: 'pkg', severity: 'high', isDirect: true, via: [{ title: 'Bad', url: 'https://example.com/b', severity: 'high' }], range: '<1.2.3 || >=2.0.0 <2.1.0', fixAvailable: true },
      },
      metadata: { dependencies: { total: 1 } },
    }),
  );
  const out = path.join(dir, 'report.md');
  run(['--out', out, dir]);
  assert.match(fs.readFileSync(out, 'utf8'), /<1\.2\.3 \\\|\\\| >=2\.0\.0 <2\.1\.0/);
});

test('scans several directories and prints an overview', () => {
  const vulnerable = makeProject({ audit: 'vulnerable.json' });
  const clean = makeProject({ audit: 'clean.json' });
  const { code, stdout } = run([vulnerable, clean]);
  assert.equal(code, 1);
  assert.match(stdout, /^┃ Overview +┃$/m);
  assert.match(stdout, /^ {2}PROJECT\s+PACKAGES\s+CRITICAL\s+HIGH\s+MODERATE\s+LOW\s+STATUS$/m);
  assert.match(stdout, /\s842\s+1\s+2\s+2\s+1\s+✗ vulnerable$/m);
  assert.match(stdout, /\s120\s+·\s+·\s+·\s+·\s+✓ clean$/m);
  assert.match(stdout, /^ {2}Total \(2 projects\)\s+962\s+1\s+2\s+2\s+1$/m);
  assert.match(stdout, /Found 6 vulnerable packages in 1 of 2 projects\./);
  assert.equal(stdout.match(/^┏/gm).length, 2, 'only the vulnerable project gets its own table');
});

test('sorts the overview by risk', () => {
  const clean = makeProject({ audit: 'clean.json' });
  const vulnerable = makeProject({ audit: 'vulnerable.json' });
  const { stdout } = run([clean, vulnerable]);
  const overview = stdout.split('┃ Overview')[1];
  assert.ok(overview.indexOf(' 842 ') < overview.indexOf('✓ clean'));
});

test('uses the highest exit code across several directories', () => {
  const clean = makeProject({ audit: 'clean.json' });
  const missing = makeProject({ lockfile: false });
  const { code, stdout, stderr } = run([clean, missing]);
  assert.equal(code, 2);
  assert.match(stdout, /✗ no lockfile$/m);
  assert.match(stdout, /1 project could not be scanned/);
  assert.match(stderr, /No package-lock\.json found/);

  const broken = makeProject();
  fs.writeFileSync(path.join(broken, 'stub-audit.json'), 'not json');
  assert.equal(run([clean, missing, broken]).code, 3);
});

test('scans every project inside a folder', () => {
  const root = makeWorkspace();
  const { code, stdout } = run([root], { COLUMNS: '120' });
  assert.equal(code, 1);
  const projects = stdout
    .split('┃ Overview')[1]
    .split('\n')
    .filter((line) => /^ {2}\S+ {2,}[\d,]+ {2,}/.test(line) && !line.includes('Total'))
    .map((line) => line.trim().split(/\s{2,}/)[0]);
  assert.deepEqual(projects, ['api', 'kunde-a/frontend', 'group/nested', 'kunde-a/backend', 'web']);
  assert.match(stdout, /^┃ 1\/2 {2}api +1 critical, 2 high, 2 moderate, 1 low ┃$/m);
  assert.match(stdout, /^┃ 2\/2 {2}kunde-a\/frontend +1 critical, 2 high, 2 moderate, 1 low ┃$/m);
  assert.match(stdout, /minimist\n\n\n┏/, 'projects are separated by two blank lines');
  assert.doesNotMatch(stdout, /Scanned 842/, 'the overview has the package counts');
  assert.doesNotMatch(stdout, /Tip:/, 'the next steps run npm update already');
  assert.match(stdout, /Skipped 2 folders without package-lock\.json\./);
  for (const line of stdout.split('\n')) assert.ok(line.length <= 120, `line too long (${line.length}): ${line}`);
});

test('--depth limits how deep projects are searched', () => {
  const root = makeWorkspace();
  const names = (args) =>
    JSON.parse(run(['--json', ...args, root]).stdout).projects.map((project) => path.relative(root, project.directory));

  assert.deepEqual(names(['--depth', '1']), ['api', 'web']);
  assert.equal(JSON.parse(run(['--json', '--depth', '1', root]).stdout).summary.skipped, 4);
  assert.deepEqual(names([]), ['api', path.join('group', 'nested'), path.join('kunde-a', 'backend'), path.join('kunde-a', 'frontend'), 'web']);
  assert.deepEqual(names(['--depth', '4']), [
    'api',
    path.join('deep', 'a', 'b', 'too-deep'),
    path.join('group', 'nested'),
    path.join('kunde-a', 'backend'),
    path.join('kunde-a', 'frontend'),
    'web',
  ]);
});

test('exits with 2 when a folder contains no projects', () => {
  const root = tempDir('depscan-empty-');
  fs.mkdirSync(path.join(root, 'docs'));
  const { code, stderr } = run([root]);
  assert.equal(code, 2);
  assert.match(stderr, /No package-lock\.json found in .* or its subfolders/);
});

test('shows the installed versions from the lockfile', () => {
  const dir = makeProject({ audit: 'vulnerable.json' });
  fs.writeFileSync(
    path.join(dir, 'package-lock.json'),
    JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': { name: 'app' },
        'node_modules/lodash': { version: '4.17.15' },
        'node_modules/undici': { version: '5.20.0' },
        'node_modules/jest/node_modules/undici': { version: '6.1.0' },
      },
    }),
  );
  const audit = JSON.parse(fs.readFileSync(path.join(dir, 'stub-audit.json'), 'utf8'));
  audit.vulnerabilities.undici.nodes = ['node_modules/undici', 'node_modules/jest/node_modules/undici'];
  fs.writeFileSync(path.join(dir, 'stub-audit.json'), JSON.stringify(audit));

  const { stdout } = run([dir], { COLUMNS: '250' });
  assert.match(stdout, /\sINSTALLED\s/);
  assert.match(tableRows(stdout).find((row) => row.name === 'lodash').rest, /^4\.17\.15\s/);
  assert.match(tableRows(stdout).find((row) => row.name === 'undici').rest, /^5\.20\.0, 6\.1\.0\s/);
  // Packages missing from the lockfile fall back to the affected range.
  assert.match(tableRows(stdout).find((row) => row.name === 'semver').rest, /^7\.0\.0 - 7\.5\.1\s/);

  const findings = JSON.parse(run(['--json', dir]).stdout).projects[0].findings;
  assert.deepEqual(findings.find((f) => f.name === 'undici').installed, ['5.20.0', '6.1.0']);
});

test('shows the FIX column even when npm audit fix resolves everything', () => {
  const dir = makeProject();
  fs.writeFileSync(
    path.join(dir, 'stub-audit.json'),
    JSON.stringify({
      vulnerabilities: {
        a: { name: 'a', severity: 'high', isDirect: true, via: [{ title: 'A', url: 'https://example.com/a', severity: 'high' }], range: '<1', fixAvailable: true },
        b: { name: 'b', severity: 'low', isDirect: false, via: [{ title: 'B', url: 'https://example.com/b', severity: 'low' }], range: '<2', fixAvailable: { name: 'b', version: '2.0.1', isSemVerMajor: false } },
      },
      metadata: { dependencies: { total: 5 } },
    }),
  );
  const { stdout } = run([dir]);
  assert.match(stdout, /\sFIX\s/);
  assert.match(stdout, /^ {2}Fix {12}npm audit fix {2}2 packages$/m);
  assert.match(stdout, /^ {2}Tip: If npm audit fix changes nothing, run npm update first/m);
});

test('keeps severity groups together and shows counts in the heading', () => {
  const { stdout } = run([makeProject()], { ...fixture('vulnerable.json'), COLUMNS: '250' });
  assert.doesNotMatch(stdout, /\n\n {2}(HIGH|MODERATE|LOW)\s/, 'no blank lines between severity groups');
  assert.match(stdout, /\n {2}HIGH\s/);
  assert.match(stdout.split('\n')[0], /^┏━+┓$/);
  assert.match(stdout.split('\n')[1], / 1 critical, 2 high, 2 moderate, 1 low ┃$/);
});

test('prints copy-paste next steps for several projects', () => {
  const root = makeWorkspace();
  const { stdout } = run([root], { COLUMNS: '250' });
  assert.match(stdout, /^ {2}Next steps$/m);
  assert.match(
    stdout,
    /^ {4}api: fixes 3 of 6 according to npm, then update express@5\.1\.0 \(major\)\n {6}cd \S+\/api && npm update && npm audit fix$/m,
  );
  assert.doesNotMatch(stdout, /cd \S+web &&/, 'clean projects need no step');
  assert.doesNotMatch(stdout, /npm audit fix\s+#/, 'no comment after the command, which zsh would pass on to npm');

  // In a narrow terminal, a command that does not fit is split with a backslash.
  const narrow = run([root], { COLUMNS: '60' }).stdout;
  assert.match(narrow, /^ {6}cd \S+\/kunde-a\/frontend && \\\n {8}npm update && npm audit fix$/m);
});

test('quotes paths in the next steps so they can be pasted into a shell', () => {
  const parent = tempDir('depscan-quote-');
  const dir = makeProject({ parent, name: "it's my $(app)", audit: 'vulnerable.json' });
  makeProject({ parent, name: 'clean', audit: 'clean.json' });
  const { stdout } = run([parent], { COLUMNS: '250' });
  const command = stdout.match(/^ {6}(cd .*) && npm update && npm audit fix$/m)[1];
  const shell = spawnSync('sh', ['-c', `${command} && pwd`], { encoding: 'utf8' });
  assert.equal(shell.status, 0, shell.stderr);
  assert.equal(shell.stdout.trim(), dir);
});

test('shows severity badges only with colors', () => {
  const root = makeWorkspace();
  const colored = run([root], { FORCE_COLOR: '1' }).stdout;
  assert.match(colored, /\x1b\[1;97;45m CRITICAL \x1b\[0m/);
  assert.doesNotMatch(colored, /█/, 'no bars in the overview');
  const plain = run([root]).stdout;
  assert.match(plain, /^ {2}CRITICAL\s+lodash/m);
});

test('shows the full table for every project when scanning several projects', () => {
  const root = makeWorkspace();
  const { stdout } = run([root]);
  assert.equal(stdout.match(/^ {2}SEVERITY\s+PACKAGE/gm).length, 2);
});

test('wraps long package lists without leaving anything out', () => {
  const dir = makeProject();
  const vulnerabilities = {};
  for (let i = 0; i < 40; i++) {
    const name = `package-with-a-long-name-${String(i).padStart(2, '0')}`;
    vulnerabilities[name] = { name, severity: 'high', isDirect: false, via: ['root'], range: '*', fixAvailable: true };
  }
  vulnerabilities.root = { name: 'root', severity: 'high', isDirect: true, via: [{ title: 'Bad', url: 'https://example.com/r', severity: 'high' }], range: '*', fixAvailable: true };
  fs.writeFileSync(path.join(dir, 'stub-audit.json'), JSON.stringify({ vulnerabilities, metadata: { dependencies: { total: 50 } } }));

  const { stdout } = run([dir]);
  for (let i = 0; i < 40; i++) assert.match(stdout, new RegExp(`package-with-a-long-name-${String(i).padStart(2, '0')}`));
  assert.doesNotMatch(stdout, /more$/m);
  for (const line of stdout.split('\n')) assert.ok(line.length <= 120, `line too long (${line.length}): ${line}`);
  assert.match(stdout, /^ {2}Also affected {2}package-with-a-long-name-00, package-with-a-long-name-01,/m, 'one line per cause');
  assert.match(stdout, /^ {19}package-with-a-long-name-\d\d,/m, 'continuation lines are indented');
  assert.equal(stdout.match(/via root/g).length, 1);
});

test('explains through which vulnerable packages others are affected', () => {
  const dir = makeProject();
  const advisory = (name) => ({ name, severity: 'high', isDirect: false, via: [{ title: name, url: `https://example.com/${name}`, severity: 'high' }], range: '*', fixAvailable: true });
  const viaOnly = (name, via) => ({ name, severity: 'high', isDirect: false, via, range: '*', fixAvailable: true });
  const vulnerabilities = {
    braces: advisory('braces'),
    pacote: advisory('pacote'),
    micromatch: viaOnly('micromatch', ['braces']),
    chokidar: viaOnly('chokidar', ['micromatch']),
    karma: viaOnly('karma', ['chokidar', 'braces']),
    '@angular/cli': viaOnly('@angular/cli', ['pacote']),
  };
  fs.writeFileSync(path.join(dir, 'stub-audit.json'), JSON.stringify({ vulnerabilities, metadata: { dependencies: { total: 20 } } }));

  const { stdout } = run([dir]);
  // Chains are followed to the package with its own advisory.
  assert.match(stdout, /^ {2}Also affected {2}chokidar, karma, micromatch \(via braces\)$/m);
  assert.match(stdout, /^ {17}@angular\/cli \(via pacote\)$/m);

  const findings = JSON.parse(run(['--json', dir]).stdout).projects[0].findings;
  assert.deepEqual(findings.find((f) => f.name === 'chokidar').causes, ['braces']);
});

test('bundles major updates of one family to the same version', () => {
  const dir = makeProject();
  const major = (name, target, version) => ({
    name,
    severity: 'high',
    isDirect: true,
    via: [{ title: name, url: `https://example.com/${name}`, severity: 'high' }],
    range: '*',
    fixAvailable: { name: target, version, isSemVerMajor: true },
  });
  const vulnerabilities = {
    a: major('a', '@angular/cli', '22.2.3'),
    b: major('b', '@angular/cli', '22.2.3'),
    c: major('c', '@angular/core', '22.2.3'),
    d: major('d', '@angular/common', '22.2.3'),
    e: major('e', '@angular/animations', '20.1.8'),
    f: major('f', 'karma', '4.0.0'),
  };
  fs.writeFileSync(path.join(dir, 'stub-audit.json'), JSON.stringify({ vulnerabilities, metadata: { dependencies: { total: 20 } } }));

  const { stdout } = run([dir]);
  assert.match(stdout, /^ {2}Fix {12}@angular\/\*@22\.2\.3 \(major\) +4 packages {2}cli, common, core$/m);
  assert.match(stdout, /^ {17}@angular\/animations@20\.1\.8 \(major\) +1 package$/m);
  assert.match(stdout, /^ {17}karma@4\.0\.0 \(major\) +1 package$/m);
});

test('centers the COUNT, TYPE and INSTALLED columns', () => {
  const { stdout } = run([makeProject()], { ...fixture('vulnerable.json'), COLUMNS: '250' });
  const lines = stdout.split('\n');
  const header = lines.find((line) => line.startsWith('  SEVERITY'));
  const lodash = lines.find((line) => /\slodash\s/.test(line));
  // "direct" (6) centered under a 10 wide TYPE column starts 2 columns in.
  assert.equal(lodash.indexOf('direct'), header.indexOf('TYPE') - 3 + 2);
  // "2" centered under "COUNT" sits under its middle letter.
  assert.equal(lodash.indexOf(' 2 ') + 1, header.indexOf('COUNT') + 2);
});

test('--version matches package.json', () => {
  const { version } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(run(['--version']).stdout.trim(), version);
});

function overviewNames(stdout) {
  return stdout
    .split('┃ Overview')[1]
    .split('\n')
    .filter((line) => /(vulnerable|clean)$/.test(line))
    .map((line) => line.trim().split(/\s{2,}/)[0]);
}

test('tells projects with the same name apart when scanning several folders', () => {
  const parent = tempDir('depscan-names-');
  makeProject({ parent: path.join(parent, 'kunde-a'), name: 'api', audit: 'vulnerable.json' });
  makeProject({ parent: path.join(parent, 'kunde-b'), name: 'api', audit: 'clean.json' });
  const { stdout } = run([path.join(parent, 'kunde-a'), path.join(parent, 'kunde-b')]);
  assert.deepEqual(overviewNames(stdout), ['kunde-a/api', 'kunde-b/api']);

  // Folders with the same name fall back to the full path.
  const other = tempDir('depscan-names-');
  makeProject({ parent: path.join(other, 'kunde-a'), name: 'api', audit: 'clean.json' });
  const names = overviewNames(run([path.join(parent, 'kunde-a'), path.join(other, 'kunde-a')]).stdout);
  assert.equal(names.length, 2);
  assert.notEqual(names[0], names[1]);
  assert.ok(names.every((name) => name.endsWith('kunde-a/api')));
});

test('keeps the short name of a project that is also given on its own', () => {
  const root = makeWorkspace();
  const { stdout } = run([root, path.join(root, 'api')]);
  assert.ok(overviewNames(stdout).includes(`${path.basename(root)}/api`));
  assert.equal(overviewNames(stdout).length, 5);
});

test('fits the overview and banners into the terminal with long project names', () => {
  const long = 'a-project-with-a-really-long-name-'.repeat(4);
  const parent = tempDir('depscan-long-');
  makeProject({ parent, name: `${long}1`, audit: 'vulnerable.json' });
  makeProject({ parent, name: `${long}2`, audit: 'clean.json' });
  const { stdout } = run([path.join(parent, `${long}1`), path.join(parent, `${long}2`)]);
  // The next steps show the full path, which a copy-paste command needs.
  for (const line of stdout.split('Next steps')[0].split('\n')) {
    assert.ok(line.length <= 120, `line too long (${line.length}): ${line}`);
  }
  assert.match(stdout, /^ {2}…\S*name-1 /m, 'long names keep their end');
});

test('copes with npm output that lacks fields', () => {
  const root = tempDir('depscan-odd-');
  makeProject({ parent: root, name: 'good', audit: 'clean.json' });
  const odd = makeProject({ parent: root, name: 'odd' });
  fs.writeFileSync(
    path.join(odd, 'stub-audit.json'),
    JSON.stringify({
      vulnerabilities: {
        broken: null,
        x: { via: [{ title: 42, url: 'https://example.com/x', severity: 'high' }] },
        y: { name: 'y', severity: 'urgent', via: [{}] },
      },
      metadata: {},
    }),
  );
  const { code, stdout, stderr } = run([root]);
  assert.equal(code, 1, stderr);
  assert.doesNotMatch(stderr, /unexpected error/);
  const findings = JSON.parse(run(['--json', odd]).stdout).projects[0].findings;
  assert.deepEqual(findings.map((f) => [f.name, f.severity]), [['x', 'high'], ['y', 'info']]);
  assert.match(stdout, /✓ clean$/m, 'the other project is still scanned');
});

test('stops npm audit after --timeout', () => {
  const started = Date.now();
  const { code, stderr } = run(['--timeout', '0.3', makeProject()], { ...fixture('clean.json'), DEPSCAN_STUB_DELAY: '10000' });
  assert.equal(code, 3);
  assert.match(stderr, /did not finish within 0\.3s/);
  assert.ok(Date.now() - started < 5000, 'does not wait for npm');
  assert.match(run(['--timeout', '0', makeProject()]).stderr, /Invalid timeout "0"/);
});

test('--json prints JSON even when the run stops early', () => {
  const emptyDir = tempDir('depscan-nopath-');
  const fatal = run(['--json', makeProject()], {}, { pathDirs: [emptyDir] });
  assert.equal(fatal.code, 3);
  assert.equal(JSON.parse(fatal.stdout).error.exitCode, 3);

  const usage = run(['--json', '--depth', 'x']);
  assert.equal(usage.code, 2);
  assert.match(JSON.parse(usage.stdout).error.message, /Invalid depth/);
});

test('stops quietly when the output is piped into a command that exits early', () => {
  const root = makeWorkspace();
  const env = { ...process.env, PATH: [STUB_DIR, NODE_DIR, '/usr/bin', '/bin'].join(path.delimiter) };
  const result = spawnSync('sh', ['-c', `"${process.execPath}" "${DEPSCAN}" "${root}" | head -1 >/dev/null`], { encoding: 'utf8', env });
  assert.doesNotMatch(result.stderr, /EPIPE|unexpected error/);
});

test('gives every project the width of the widest table', () => {
  const parent = tempDir('depscan-width-');
  makeProject({ parent, name: 'wide', audit: 'vulnerable.json' });
  const narrow = makeProject({ parent, name: 'narrow' });
  fs.writeFileSync(
    path.join(narrow, 'stub-audit.json'),
    JSON.stringify({
      vulnerabilities: {
        a: { name: 'a', severity: 'high', isDirect: true, via: [{ title: 'Short', url: 'https://example.com/a', severity: 'high' }], range: '<1', fixAvailable: true },
      },
      metadata: { dependencies: { total: 1 } },
    }),
  );
  const { stdout } = run([parent], { COLUMNS: '250', DEPSCAN_LINKS: 'icon' });
  const lines = stdout.split('\n');
  const banners = lines.filter((line) => line.startsWith('┏'));
  assert.equal(banners.length, 3, 'two projects and the overview');
  assert.equal(new Set(banners.map((line) => line.length)).size, 1, 'all banners are equally wide');
  const linkColumns = lines.filter((line) => /\sADVISORY\s+LINK$/.test(line)).map((line) => line.length);
  assert.equal(linkColumns.length, 2);
  assert.equal(linkColumns[0], linkColumns[1], 'LINK sits at the same column in both tables');
  assert.ok(banners[0].length < 250, 'no wider than the widest table');
});

test('does not report a clean result when no project could be scanned', () => {
  const a = makeProject({ name: 'a' });
  const b = makeProject({ name: 'b' });
  fs.writeFileSync(path.join(a, 'stub-audit.json'), 'not json');
  fs.writeFileSync(path.join(b, 'stub-audit.json'), 'not json');
  const { code, stdout } = run([a, b]);
  assert.equal(code, 3);
  assert.doesNotMatch(stdout, /No known vulnerabilities/);
  assert.match(stdout, /2 projects could not be scanned/);
});
