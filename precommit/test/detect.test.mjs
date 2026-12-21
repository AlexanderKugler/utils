// Which checks precommit picks for a project without a file in projects/, and the file helpers
// and static checks behind it. Every test builds its own small project in a temporary folder.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectParts } from '../lib/detect.mjs';
import { findFiles, subFolders } from '../lib/files.mjs';

const CHECKER = fileURLToPath(new URL('../lib/check-static.mjs', import.meta.url));
const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'precommit-detect-')));
after(() => rmSync(temp, { recursive: true, force: true }));

let count = 0;
/** Creates a project from { 'relative/path': content } and returns its folder. Objects become JSON. */
function project(files) {
  const dir = path.join(temp, `p${++count}`);
  mkdirSync(dir);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return dir;
}

/** The parts as { part: [folder, 'Step:script', ...] }, which is easier to compare. */
const overview = (parts) =>
  Object.fromEntries(
    Object.entries(parts).map(([key, part]) => [
      key,
      [part.folder, ...part.steps.map((s) => (s.script ? `${s.name}:${s.script}` : s.name))],
    ]),
  );

const pkg = (...scripts) => ({ scripts: Object.fromEntries(scripts.map((s) => [s, 'echo'])) });

test('root package.json: the known scripts in a fixed order, never "format"', () => {
  const dir = project({
    'package.json': pkg('build', 'test', 'format', 'format:check', 'lint', 'type-check', 'dev'),
  });
  const parts = detectParts(dir);
  assert.deepEqual(overview(parts), {
    app: ['.', 'Format:format:check', 'Lint:lint', 'Type check:type-check', 'Tests:test', 'Build:build'],
  });
  // CI=1 keeps test runners from watching for changes.
  assert.ok(parts.app.steps.every((step) => step.env.CI === '1'));
});

test('test:ci wins over test, and the placeholder test of npm init is ignored', () => {
  assert.deepEqual(overview(detectParts(project({ 'package.json': pkg('test', 'test:ci') }))), {
    app: ['.', 'Tests:test:ci'],
  });
  const npmInit = { scripts: { test: 'echo "Error: no test specified" && exit 1', lint: 'eslint .' } };
  assert.deepEqual(overview(detectParts(project({ 'package.json': npmInit }))), { app: ['.', 'Lint:lint'] });
});

test('root scripts cover the sub folders, which are then not checked twice', () => {
  const dir = project({ 'package.json': pkg('test'), 'web/package.json': pkg('lint') });
  assert.deepEqual(Object.keys(detectParts(dir)), ['app']);
});

test('without root scripts every sub folder with a package.json becomes a part', () => {
  const dir = project({
    'package.json': { name: 'workspace-root' },
    'web/package.json': pkg('lint', 'build'),
    'api/package.json': pkg('test'),
    'docs/package.json': pkg('dev'), // nothing to check
    'scripts/run.sh': 'echo', // no package.json
    'node_modules/x/package.json': pkg('test'), // dependencies are never a part
  });
  assert.deepEqual(overview(detectParts(dir)), {
    api: ['api', 'Tests:test'],
    web: ['web', 'Lint:lint', 'Build:build'],
  });
});

test('apps/* and packages/*: a name used twice, or the name "deps", keeps its path', () => {
  const dir = project({
    'package-lock.json': {},
    'apps/web/package.json': pkg('test'),
    'packages/web/package.json': pkg('test'),
    'packages/ui/package.json': pkg('lint'),
    // "deps" is the part of the outdated check, so a folder of that name keeps its path.
    'packages/deps/package.json': pkg('test'),
  });
  const parts = detectParts(dir);
  assert.deepEqual(Object.keys(parts), ['web', path.join('packages', 'deps'), 'ui', path.join('packages', 'web'), 'deps']);
  assert.equal(parts.web.folder, path.join('apps', 'web'));
  assert.equal(parts[path.join('packages', 'web')].folder, path.join('packages', 'web'));
  assert.equal(parts.deps.steps[0].name, 'Outdated');
});

test('a package-lock.json adds the outdated check, which never fails the run', () => {
  const parts = detectParts(project({ 'package.json': pkg('test'), 'package-lock.json': {} }));
  assert.deepEqual(parts.deps, {
    folder: '.',
    steps: [{ name: 'Outdated', args: ['outdated', '--json'], okCodes: [0, 1], summary: 'outdated' }],
  });
});

test('a broken package.json is reported with its path', () => {
  const dir = project({ 'package.json': '{ "scripts": ' });
  assert.throws(() => detectParts(dir), (error) => error.message.startsWith(`Cannot read ${path.join(dir, 'package.json')}`));
});

test('no package.json: syntax and JSON checks, each only when there are such files', () => {
  const both = detectParts(project({ 'app.js': 'let a = 1;', 'data/site.webmanifest': {} }));
  assert.deepEqual(overview(both), { static: ['.', 'Syntax', 'JSON'] });
  assert.deepEqual(both.static.steps[0].args, [CHECKER, 'syntax']);

  assert.deepEqual(overview(detectParts(project({ 'config.json': {} }))), { static: ['.', 'JSON'] });
  assert.deepEqual(detectParts(project({ 'README.md': '# hi' })), {});
});

test('subFolders: sorted, without hidden and generated folders', () => {
  const dir = project({});
  for (const name of ['b', 'a', '.git', 'node_modules', 'dist', 'build', 'coverage', 'vendor', 'src']) {
    mkdirSync(path.join(dir, name));
  }
  writeFileSync(path.join(dir, 'file.txt'), '');
  assert.deepEqual(
    subFolders(dir).map((sub) => path.basename(sub)),
    ['a', 'b', 'src'],
  );
});

test('findFiles: all levels, own files first, skipped folders left out', () => {
  const dir = project({
    'z.js': '',
    'a.mjs': '',
    'notes.md': '',
    'src/b.cjs': '',
    'src/deep/c.js': '',
    'node_modules/lib/index.js': '',
    '.cache/x.js': '',
  });
  assert.deepEqual(
    findFiles(dir, ['.js', '.mjs', '.cjs']).map((file) => path.relative(dir, file)),
    ['a.mjs', 'z.js', path.join('src', 'b.cjs'), path.join('src', 'deep', 'c.js')],
  );
});

/** Runs the static checker in a folder, like precommit does. */
const check = (dir, mode) => spawnSync(process.execPath, [CHECKER, mode], { cwd: dir, encoding: 'utf8' });

test('check-static: counts the good files and names the broken ones', () => {
  const good = project({ 'a.js': 'export const a = 1;', 'b.json': { ok: true }, 'app.webmanifest': {} });
  assert.equal(check(good, 'syntax').stdout, '1 file(s) ok\n');
  assert.equal(check(good, 'json').stdout, '2 file(s) ok\n');

  const bad = project({ 'ok.js': 'let a;', 'src/broken.js': 'let = ;', 'data.json': '{ "a": 1, }' });
  const syntax = check(bad, 'syntax');
  assert.equal(syntax.status, 1);
  assert.match(syntax.stdout, /src\/broken\.js/);
  assert.doesNotMatch(syntax.stdout, /ok\.js/);

  const json = check(bad, 'json');
  assert.equal(json.status, 1);
  assert.match(json.stdout, /^data\.json: /);
});
