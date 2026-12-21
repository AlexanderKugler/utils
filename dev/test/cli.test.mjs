// End-to-end: dev starts small servers in a temporary projects folder, and nothing is left
// running after Ctrl+C or a closed terminal.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The checks below read plain text. precommit sets FORCE_COLOR=1 for the tests it runs, and every
// process started here would inherit it: without it they print no colour, as in any pipe.
delete process.env.FORCE_COLOR;

const CLI = fileURLToPath(new URL('../dev.mjs', import.meta.url));
const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'dev-cli-')));
after(() => rmSync(root, { recursive: true, force: true }));

// A server that listens on PORT and answers with its name.
const SERVER = `import http from 'node:http';
const port = Number(process.env.PORT);
http.createServer((q, r) => r.end(process.env.npm_package_name || 'server')).listen(port, () => console.log('listening on http://localhost:' + port));`;

function nodeProject(dir, name) {
  const folder = path.join(root, dir);
  mkdirSync(path.join(folder, 'node_modules'), { recursive: true });
  writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name, scripts: { dev: 'node server.mjs' } }));
  writeFileSync(path.join(folder, 'server.mjs'), SERVER);
}
nodeProject('app', 'app');
nodeProject('duo/web', 'web');
nodeProject('duo/api', 'api');
// Like concurrently: one script starts an API at once and a web app a moment later.
mkdirSync(path.join(root, 'combo/node_modules'), { recursive: true });
writeFileSync(path.join(root, 'combo/package.json'), JSON.stringify({ scripts: { dev: 'node api.mjs & node web.mjs; wait # run-p' } }));
writeFileSync(path.join(root, 'combo/api.mjs'), "import http from 'node:http'; http.createServer((q, r) => r.end('api')).listen(0);");
writeFileSync(
  path.join(root, 'combo/web.mjs'),
  "import http from 'node:http'; setTimeout(() => { const s = http.createServer((q, r) => r.end('web')).listen(0, () => console.log('  Local:   http://localhost:' + s.address().port + '/')); }, 1500);",
);
mkdirSync(path.join(root, 'site'));
writeFileSync(path.join(root, 'site/index.html'), '<h1>static site</h1>');
mkdirSync(path.join(root, 'bare'));
writeFileSync(path.join(root, 'bare/package.json'), JSON.stringify({ scripts: { dev: 'node server.mjs' } }));

/** Starts dev and collects its output; `ready(n)` waits until n links were printed. */
function startDev(...args) {
  const child = spawn('node', [CLI, '--root', root, '--no-open', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  const ready = async (count = 1) => {
    for (let i = 0; i < 150; i++) {
      const links = [...output.matchAll(/✔ .*?http:\/\/localhost:(\d+)/g)].map((m) => Number(m[1]));
      if (links.length >= count) return links;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`not ready:\n${output}`);
  };
  return { child, ready, exited, output: () => output };
}

const get = async (port) => (await fetch(`http://localhost:${port}/`)).text();
const refused = async (port) => {
  try {
    await fetch(`http://localhost:${port}/`);
    return false;
  } catch {
    return true;
  }
};

test('starts a project, serves it, and Ctrl+C leaves nothing running', async () => {
  const dev = startDev('app');
  const [port] = await dev.ready();
  assert.equal(await get(port), 'app');

  // A second dev for the same project shows the link instead of starting again.
  const again = spawnSync('node', [CLI, '--root', root, '--no-open', 'app'], { encoding: 'utf8' });
  assert.equal(again.status, 0);
  assert.match(again.stdout, new RegExp(`app already runs: http://localhost:${port}`));

  dev.child.kill('SIGINT');
  assert.equal(await dev.exited, 0);
  assert.match(dev.output(), /✔ stopped/);
  assert.ok(await refused(port), 'the server is gone');
});

test('a closed terminal (SIGHUP) stops the server too', async () => {
  const dev = startDev('app');
  const [port] = await dev.ready();
  dev.child.kill('SIGHUP');
  await dev.exited;
  assert.ok(await refused(port));
});

test('two parts get two free ports and prefixed output', async () => {
  const dev = startDev('duo');
  const ports = await dev.ready(2);
  assert.notEqual(ports[0], ports[1]);
  const answers = (await Promise.all(ports.map(get))).sort();
  assert.deepEqual(answers, ['api', 'web']);
  assert.match(dev.output(), /web │ listening on/);
  assert.match(dev.output(), /api │ listening on/);
  dev.child.kill('SIGINT');
  await dev.exited;
  for (const port of ports) assert.ok(await refused(port));
});

test('a static site is served by dev itself', async () => {
  const dev = startDev('site');
  const [port] = await dev.ready();
  assert.match(await get(port), /static site/);
  dev.child.kill('SIGINT');
  await dev.exited;
  assert.ok(await refused(port));
});

test('a taken port moves to the next free one; --port picks one', async () => {
  const first = startDev('app');
  const [port] = await first.ready();
  // Same project again with --restart is the other path; here a second project wants the same port.
  writeFileSync(path.join(root, 'site/index.html'), '<h1>static site</h1>');
  const second = startDev('site', '--port', String(port));
  const [secondPort] = await second.ready();
  assert.equal(secondPort, port + 1);
  assert.match(second.output(), new RegExp(`${port} is taken`));
  for (const dev of [first, second]) dev.child.kill('SIGINT');
  await Promise.all([first.exited, second.exited]);
});

test('missing node_modules without a terminal, unknown project, bad arguments', () => {
  const bare = spawnSync('node', [CLI, '--root', root, 'bare'], { encoding: 'utf8' });
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /node_modules is missing/);
  const unknown = spawnSync('node', [CLI, '--root', root, 'nope'], { encoding: 'utf8' });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /No project "nope"/);
  assert.equal(spawnSync('node', [CLI, '--port'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync('node', [CLI, '--root', root, 'duo', '--port', '4000'], { encoding: 'utf8' }).status, 2);
});

test('--list shows the projects and how they start', () => {
  const out = spawnSync('node', [CLI, '--root', root, '--list'], { encoding: 'utf8' }).stdout;
  assert.match(out, /app\s+node/);
  assert.match(out, /duo\s+api: node, web: node/);
  assert.match(out, /site\s+static/);
});

test('a script that starts several servers: every port is shown as it appears', async () => {
  const dev = startDev('combo');
  const ports = await dev.ready(2);
  const answers = (await Promise.all(ports.map(get))).sort();
  assert.deepEqual(answers, ['api', 'web']);
  dev.child.kill('SIGINT');
  await dev.exited;
  for (const port of ports) assert.ok(await refused(port));
});
