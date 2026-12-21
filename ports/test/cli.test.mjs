// End-to-end: real servers in a temporary projects folder, found and stopped by the CLI.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { age, palette, renderList, urlOf } from '../lib/render.mjs';

// The checks below read plain text. precommit sets FORCE_COLOR=1 for the tests it runs, and every
// process started here would inherit it: without it they print no colour, as in any pipe.
delete process.env.FORCE_COLOR;

const CLI = fileURLToPath(new URL('../ports.mjs', import.meta.url));
const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'ports-test-')));
after(() => rmSync(root, { recursive: true, force: true }));

const ports = (...args) => spawnSync('node', [CLI, '--root', root, ...args], { encoding: 'utf8', input: '' });

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Starts a tiny HTTP server in <root>/<project>, detached from this test: `sh -c '… &'`
 * exits at once, so the server's parent becomes launchd, like a dev server whose terminal
 * was closed. Returns { pid, port } once the server is listening.
 */
async function startOrphan(project) {
  const dir = path.join(root, project);
  mkdirSync(dir, { recursive: true });
  const info = path.join(dir, 'server.json');
  writeFileSync(
    path.join(dir, 'server.mjs'),
    `import http from 'node:http'; import fs from 'node:fs';
     const s = http.createServer((q, r) => r.end('ok')).listen(0, '127.0.0.1', () =>
       fs.writeFileSync(${JSON.stringify(info)}, JSON.stringify({ pid: process.pid, port: s.address().port })));`,
  );
  // cwd instead of `cd … &&`: with `cd && node … &` the whole list runs in a background subshell
  // that keeps the output pipe open, and execFileSync would wait for it forever.
  execFileSync('sh', ['-c', 'node server.mjs >/dev/null 2>&1 &'], { cwd: dir });
  for (let i = 0; i < 50 && !existsSync(info); i++) await new Promise((r) => setTimeout(r, 100));
  return JSON.parse(readFileSync(info, 'utf8'));
}

test('lists an orphaned server in the projects folder, and stops it by project name', async () => {
  const server = await startOrphan('shop');
  try {
    const list = ports();
    assert.equal(list.status, 0, list.stderr);
    assert.match(list.stdout, new RegExp(`http://localhost:${server.port}\\s+shop\\s+main checkout\\s+\\d+ s\\s+! orphaned\\s+server\\.mjs`));
    assert.match(list.stdout, /1 dev server · 1 orphaned/);
    assert.doesNotMatch(list.stdout, /\x1b/, 'no colour codes or links in a pipe');

    // Without a terminal and without --yes nothing is stopped.
    const refused = ports('stop', 'shop');
    assert.equal(refused.status, 2);
    assert.ok(alive(server.pid));

    const stopped = ports('stop', 'shop', '--yes');
    assert.equal(stopped.status, 0, stopped.stdout + stopped.stderr);
    assert.match(stopped.stdout, new RegExp(`✔ ${server.port}  stopped`));
    assert.ok(!alive(server.pid));
  } finally {
    if (alive(server.pid)) process.kill(server.pid, 'SIGKILL');
  }
});

test('stop --orphaned and stop by port', async () => {
  const a = await startOrphan('app-a');
  const b = await startOrphan('app-b');
  try {
    const byPort = ports('stop', String(a.port), '--yes');
    assert.equal(byPort.status, 0);
    assert.ok(!alive(a.pid));
    assert.ok(alive(b.pid), 'only the given port');

    const orphaned = ports('stop', '--orphaned', '--yes');
    assert.equal(orphaned.status, 0);
    assert.ok(!alive(b.pid));
  } finally {
    for (const { pid } of [a, b]) if (alive(pid)) process.kill(pid, 'SIGKILL');
  }
});

test('nothing running, unknown target, bad arguments', () => {
  const empty = ports();
  assert.match(empty.stdout, /No dev servers running/);
  const unknown = ports('stop', 'nope', '--yes');
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /Nothing runs on port or in project "nope"/);
  assert.equal(ports('stop').status, 2);
  assert.equal(ports('--bogus').status, 2);
});

test('render: ages, URLs, links', () => {
  const now = Date.parse('2026-12-06T12:00:00Z');
  assert.equal(age(new Date(now - 30_000), now), '30 s');
  assert.equal(age(new Date(now - 5 * 60_000), now), '5 min');
  assert.equal(age(new Date(now - 3 * 3600_000), now), '3 h');
  assert.equal(age(new Date(now - 13 * 86400_000), now), '13 days');
  assert.equal(urlOf({ address: '[::1]', port: 5611 }), 'http://localhost:5611');
  assert.equal(urlOf({ address: '192.168.1.5', port: 80 }), 'http://192.168.1.5:80');

  const server = { port: 5611, address: '*', project: 'shop', where: 'main checkout', name: 'vite', started: new Date(now), starter: null, orphaned: true };
  const linked = renderList([server], { root: '~/projects', now, p: palette({ color: false, links: true }) });
  assert.ok(linked.includes('\x1b]8;;http://localhost:5611\x1b\\'), 'the URL is a terminal hyperlink');
  const plain = renderList([server], { root: '~/projects', now, p: palette({ color: false, links: false }) });
  assert.doesNotMatch(plain, /\x1b/);
  assert.match(plain, /ports stop --orphaned/);
});

test('a server started from this test is not orphaned, also with a German locale', async () => {
  const dir = path.join(root, 'kept');
  mkdirSync(dir, { recursive: true });
  const info = path.join(dir, 'server.json');
  writeFileSync(
    path.join(dir, 'server.mjs'),
    `import http from 'node:http'; import fs from 'node:fs';
     const s = http.createServer((q, r) => r.end('ok')).listen(0, '127.0.0.1', () =>
       fs.writeFileSync(${JSON.stringify(info)}, JSON.stringify({ pid: process.pid, port: s.address().port })));`,
  );
  const { spawn } = await import('node:child_process');
  const child = spawn('node', ['server.mjs'], { cwd: dir, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50 && !existsSync(info); i++) await new Promise((r) => setTimeout(r, 100));
    const { port } = JSON.parse(readFileSync(info, 'utf8'));
    const german = spawnSync('node', [CLI, '--root', root], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'de_DE.UTF-8', LANG: 'de_DE.UTF-8' } });
    const row = german.stdout.split('\n').find((line) => line.includes(`:${port} `));
    assert.ok(row, german.stdout);
    assert.doesNotMatch(row, /orphaned/);
  } finally {
    child.kill('SIGKILL');
  }
});

test('the projects folder may be given through a symlink', async () => {
  const server = await startOrphan('linked');
  const link = path.join(realpathSync(tmpdir()), `ports-link-${process.pid}`);
  symlinkSync(root, link);
  try {
    const out = spawnSync('node', [CLI, '--root', link], { encoding: 'utf8' }).stdout;
    assert.match(out, new RegExp(`localhost:${server.port}\\s+linked`));
  } finally {
    rmSync(link, { force: true });
    if (alive(server.pid)) process.kill(server.pid, 'SIGKILL');
  }
});

test('--root needs a folder', () => {
  const missing = spawnSync('node', [CLI, '--root'], { encoding: 'utf8' });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /Missing folder after --root/);
  assert.equal(spawnSync('node', [CLI, '--root', '--all'], { encoding: 'utf8' }).status, 2);
});

test('a server on two ports is asked for and stopped once', async () => {
  const dir = path.join(root, 'twoports');
  mkdirSync(dir, { recursive: true });
  const info = path.join(dir, 'server.json');
  writeFileSync(
    path.join(dir, 'server.mjs'),
    `import http from 'node:http'; import fs from 'node:fs';
     const a = http.createServer().listen(0, '127.0.0.1', () => {
       const b = http.createServer().listen(0, '127.0.0.1', () =>
         fs.writeFileSync(${JSON.stringify(info)}, JSON.stringify({ pid: process.pid, ports: [a.address().port, b.address().port] })));
     });`,
  );
  execFileSync('sh', ['-c', 'node server.mjs >/dev/null 2>&1 &'], { cwd: dir });
  for (let i = 0; i < 50 && !existsSync(info); i++) await new Promise((r) => setTimeout(r, 100));
  const server = JSON.parse(readFileSync(info, 'utf8'));
  try {
    const out = ports('stop', 'twoports', '--yes');
    assert.equal(out.status, 0, out.stdout);
    assert.match(out.stdout, /Stop this server\?/);
    assert.match(out.stdout, /✔ 1 stopped/);
    assert.ok(!alive(server.pid));
  } finally {
    if (alive(server.pid)) process.kill(server.pid, 'SIGKILL');
  }
});
