// End-to-end: precommit runs on small projects in a temporary projects folder. The npm scripts
// there only print what real tools would print, so the tests are fast and need no network.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../precommit.mjs', import.meta.url));
const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'precommit-cli-')));
after(() => rmSync(temp, { recursive: true, force: true }));

// The projects folder, and a home folder of its own so the durations land in temp.
const root = path.join(temp, 'projects');
const home = path.join(temp, 'home');
mkdirSync(home);

/** Creates a project from { 'relative/path': content }. Objects become JSON. */
function project(name, files) {
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, name, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content));
  }
}

project('my-shop', {
  'package.json': {
    scripts: {
      // Never run: it would rewrite files.
      format: 'echo FORMAT-RAN && exit 1',
      lint: 'echo "Found 2 warnings and 0 errors."',
      test: 'echo "      Tests  18 passed (18)"',
      build: 'echo built',
    },
  },
});
project('broken', {
  'package.json': {
    scripts: {
      lint: 'echo "src/app.ts:3:1 error: something is wrong" && exit 1',
      test: 'echo TESTS-RAN',
    },
  },
});
project('mono', {
  'web/package.json': { scripts: { test: 'echo "Tests  4 passed (4)"' } },
  'api/package.json': { scripts: { test: 'echo "Tests  2 passed (2)"' } },
});
project('site', { 'app.js': 'console.log(1);', 'manifest.json': { name: 'site' } });
project('site-bad', { 'app.js': 'let = ;' });
project('notes', { 'README.md': '# only text' });

/** Runs precommit like in a pipe: no colour, no live view, history in our home folder. */
function precommit(...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: temp,
    encoding: 'utf8',
    env: { ...process.env, PRECOMMIT_ROOT: root, HOME: home, FORCE_COLOR: '0', CI: '1' },
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

test('a passing project: one line per step, the summaries, and the final verdict', () => {
  const { code, out } = precommit('my-shop');
  assert.equal(code, 0, out);
  assert.match(out, /MY-SHOP/);
  assert.match(out, /app\s+✔ Lint\s+.*2 warnings, 0 errors/);
  assert.match(out, /app\s+✔ Tests\s+.*18 passed/);
  assert.match(out, /app\s+✔ Build\s+.*build ok/);
  assert.doesNotMatch(out, /FORMAT-RAN/);
  assert.match(out, /ALL CHECKS PASSED .* ready to commit/);
});

test('project names ignore case and dashes; a path works too', () => {
  assert.equal(precommit('MyShop').code, 0);
  assert.equal(precommit(path.join(root, 'my-shop')).code, 0);
  // "." is the folder precommit was started in.
  const here = spawnSync(process.execPath, [CLI, '.'], {
    cwd: path.join(root, 'my-shop'),
    encoding: 'utf8',
    env: { ...process.env, PRECOMMIT_ROOT: root, HOME: home, FORCE_COLOR: '0', CI: '1' },
  });
  assert.equal(here.status, 0, here.stdout);
});

test('a failing step: later steps are skipped and its output is shown', () => {
  const { code, out } = precommit('broken');
  assert.equal(code, 1);
  assert.match(out, /app\s+✘ Lint\s+.*failed/);
  // Skipped steps are not printed one by one, and never run.
  assert.doesNotMatch(out, /TESTS-RAN/);
  assert.match(out, /OUTPUT OF APP › LINT/);
  assert.match(out, /│ src\/app\.ts:3:1 error: something is wrong/);
  assert.match(out, /FAILED: app › Lint/);
  assert.match(out, /Fix it and run "precommit broken" again\./);
});

test('sub folders run as parts, and one part can be picked', () => {
  const all = precommit('mono');
  assert.equal(all.code, 0, all.out);
  assert.match(all.out, /api\s+✔ Tests\s+.*2 passed/);
  assert.match(all.out, /web\s+✔ Tests\s+.*4 passed/);

  const one = precommit('mono', 'api');
  assert.equal(one.code, 0);
  assert.match(one.out, /api\s+✔ Tests/);
  assert.doesNotMatch(one.out, /web\s+✔/);
});

test('without package.json: syntax and JSON of the files', () => {
  const good = precommit('site');
  assert.equal(good.code, 0, good.out);
  assert.match(good.out, /static\s+✔ Syntax\s+.*1 file\(s\) ok/);
  assert.match(good.out, /static\s+✔ JSON\s+.*1 file\(s\) ok/);

  const bad = precommit('site-bad');
  assert.equal(bad.code, 1);
  assert.match(bad.out, /static\s+✘ Syntax/);
  assert.match(bad.out, /app\.js/);
});

test('the durations of passing steps are kept outside the project', () => {
  precommit('mono');
  const dir = path.join(home, '.cache', 'precommit');
  const file = readdirSync(dir).find((name) => /^mono-[0-9a-f]{8}\.json$/.test(name));
  assert.ok(file, 'no history file for mono');
  const history = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
  assert.equal(typeof history.api.Tests.seconds, 'number');
  assert.equal(typeof history.web.Tests.seconds, 'number');
  // Nothing is written into the project itself.
  assert.deepEqual(readdirSync(path.join(root, 'mono')).sort(), ['api', 'web']);
});

test('bad arguments end with exit code 2 and a hint', () => {
  const none = precommit();
  assert.equal(none.code, 2);
  assert.match(none.err, /Which project\?/);
  assert.match(none.err, /Projects: .*my-shop/);

  const unknown = precommit('nope');
  assert.equal(unknown.code, 2);
  assert.match(unknown.err, /Unknown project "nope"/);

  const part = precommit('mono', 'docs');
  assert.equal(part.code, 2);
  assert.match(part.err, /Unknown part "docs" of mono\. Use: api, web or nothing for all\./);

  assert.equal(precommit('mono', 'api', 'extra').code, 2);

  const empty = precommit('notes');
  assert.equal(empty.code, 2);
  assert.match(empty.err, /Nothing to check in .*notes/);
});

test('--help lists the projects and exits with 0', () => {
  const { code, out } = precommit('--help');
  assert.equal(code, 0);
  assert.match(out, /^Usage: precommit <project> \[part\]/);
  assert.match(out, /Projects: broken, mono, my-shop, notes, site, site-bad/);
});
