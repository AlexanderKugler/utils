import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findProject, fixedPort, listProjects, partsOf, toolOf } from '../lib/project.mjs';
import { resolveFile } from '../lib/static.mjs';

const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'dev-project-')));
after(() => rmSync(root, { recursive: true, force: true }));

function project(dir, files) {
  for (const [file, content] of Object.entries(files)) {
    const full = path.join(root, dir, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, typeof content === 'string' ? content : JSON.stringify(content));
  }
  return path.join(root, dir);
}

const vite = project('mini-öpnv', { 'package.json': { scripts: { dev: 'vite', build: 'vite build' } } });
const tierheim = project('tierheim', {
  'tierheim-frontend/package.json': { scripts: { start: 'ng serve' } },
  'tierheim-backend/package.json': { scripts: { start: 'nest start' } },
});
const monorepo = project('lern-maus', {
  'package.json': { scripts: { dev: 'concurrently "npm:dev:api" "npm:dev:web"' } },
  'apps/web/package.json': { scripts: { start: 'ng serve' } },
});
const site = project('ladekostenrechner', { 'index.html': '<h1>hi</h1>' });
const archived = project('archive/e-car', { 'package.json': { scripts: { dev: 'vite' } } });
project('archive/stapel', { 'package.json': { scripts: { dev: 'vite' } } });
const active = project('stapel', { 'package.json': { scripts: { dev: 'vite --port 5611' } } });
project('notes', { 'readme.md': '# nothing to start' });
project('utils', { 'package.json': { scripts: { dev: 'x' } } });

test('projects: active folders and archive/*, never utils', () => {
  const names = listProjects(root).map((dir) => path.relative(root, dir)).sort();
  assert.deepEqual(names, ['archive/e-car', 'archive/stapel', 'ladekostenrechner', 'lern-maus', 'mini-öpnv', 'notes', 'stapel', 'tierheim']);
});

test('findProject: by name (case, dashes, umlauts), archive, path, current folder', () => {
  assert.equal(findProject('mini-öpnv', { root }), vite);
  assert.equal(findProject('MiniÖpnv'.normalize('NFD'), { root }), vite);
  assert.equal(findProject('e-car', { root }), archived);
  assert.equal(findProject('archive/e-car', { root }), archived);
  assert.equal(findProject('stapel', { root }), active, 'the active project wins over an archived one');
  assert.equal(findProject('archive/stapel', { root }), path.join(root, 'archive/stapel'));
  assert.equal(findProject(null, { root, cwd: path.join(tierheim, 'tierheim-frontend') }), tierheim);
  assert.equal(findProject('./tierheim', { root, cwd: root }), tierheim);
  assert.equal(findProject('nope', { root }), null);
});

test('parts: one script, frontend + backend, composite, static, nothing', () => {
  const [one] = partsOf(vite);
  assert.equal(one.tool, 'vite');
  assert.equal(one.script, 'dev');
  assert.equal(one.port, 5173);
  assert.deepEqual(one.portArgs(5174), ['--port', '5174', '--strictPort']);

  const two = partsOf(tierheim);
  assert.deepEqual(two.map((p) => [p.key, p.tool, p.web]), [
    ['tierheim-frontend', 'ng serve', true],
    ['tierheim-backend', 'nest start', false],
  ]);
  assert.equal(two[1].portEnv, true, 'NestJS gets its port through PORT');

  const [combined] = partsOf(monorepo);
  assert.equal(combined.composite, true, 'the root dev script starts the apps itself');

  const [stat] = partsOf(site);
  assert.equal(stat.static, true);
  assert.equal(stat.folder, site);

  assert.deepEqual(partsOf(path.join(root, 'notes')), []);
});

test('a port in the script is kept', () => {
  assert.equal(fixedPort('vite --port 5611 --strictPort'), 5611);
  assert.equal(fixedPort('next dev -p 3001'), 3001);
  assert.equal(fixedPort('vite'), null);
  const [part] = partsOf(active);
  assert.equal(part.port, 5611);
  assert.equal(part.portArgs, null);
});

test('tools', () => {
  assert.equal(toolOf('next dev').name, 'next dev');
  assert.equal(toolOf('astro dev').port, 4321);
  assert.equal(toolOf('tsx src/index.ts').name, 'tsx');
  assert.equal(toolOf('tsx src/index.ts').env, true);
});

test('static files: index.html, nested files, nothing outside the folder', () => {
  const folder = project('files', { 'index.html': 'x', 'css/a.css': 'y', 'sub/index.html': 'z' });
  assert.equal(resolveFile(folder, '/'), path.join(folder, 'index.html'));
  assert.equal(resolveFile(folder, '/css/a.css?v=1'), path.join(folder, 'css/a.css'));
  assert.equal(resolveFile(folder, '/sub/'), path.join(folder, 'sub/index.html'));
  assert.equal(resolveFile(folder, '/../tierheim/tierheim-frontend/package.json'), null);
  assert.equal(resolveFile(folder, '/%2e%2e/notes/readme.md'), null);
  assert.equal(resolveFile(folder, '/missing.js'), null);
});
