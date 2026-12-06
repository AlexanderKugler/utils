import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseListeners,
  parseCwds,
  parseProcesses,
  parseElapsed,
  decodeLsof,
  isOrphaned,
  topOf,
  describe,
  programOf,
  starterOf,
  locate,
  treeOf,
  servers,
} from '../lib/processes.mjs';

const ROOT = '/Users/me/projects';

test('lsof listeners: one entry per process and port, IPv4 and IPv6 merged', () => {
  const output = ['p100', 'cnode', 'n127.0.0.1:5173', 'n[::1]:5173', 'p200', 'cpostgres', 'n*:5432', ''].join('\n');
  assert.deepEqual(parseListeners(output), [
    { pid: 100, command: 'node', port: 5173, address: '127.0.0.1' },
    { pid: 200, command: 'postgres', port: 5432, address: '*' },
  ]);
});

test('lsof working folders', () => {
  const cwds = parseCwds(['p100', 'fcwd', 'n/Users/me/projects/shop', 'p200', 'n/'].join('\n'));
  assert.equal(cwds.get(100), '/Users/me/projects/shop');
  assert.equal(cwds.get(200), '/');
});

test('ps lines: running time instead of a date, so the language does not matter', () => {
  const now = Date.parse('2026-12-06T12:00:00Z');
  const ps = parseProcesses('  100     1 21-03:04:05 npm run dev --port 5611\n  101   100    02:03 node vite', now);
  assert.equal(ps.get(100).ppid, 1);
  assert.equal(ps.get(100).command, 'npm run dev --port 5611');
  assert.equal(ps.get(100).started.getTime(), now - (((21 * 24 + 3) * 60 + 4) * 60 + 5) * 1000);
  assert.equal(ps.get(101).started.getTime(), now - 123 * 1000);
  assert.equal(parseElapsed('So.  6 Dez.'), null);
});

test('lsof byte escapes become UTF-8 again', () => {
  assert.equal(decodeLsof('/Users/me/projects/mini-\\xc3\\xb6pnv'), '/Users/me/projects/mini-öpnv');
  assert.equal(parseCwds('p1\nn/p/\\xc3\\xbcbersicht').get(1), '/p/übersicht');
});

test('describe: short names for what runs', () => {
  assert.equal(describe('node /p/shop/node_modules/.bin/vite --port 5611 --strictPort'), 'vite');
  assert.equal(describe('node /p/shop/node_modules/.bin/vite /tmp/claude-501/scratchpad/base'), 'vite');
  assert.equal(describe('ng serve --port 4561 (web)'), 'ng serve');
  assert.equal(describe('node /p/shop/node_modules/.bin/next dev'), 'next dev');
  assert.equal(describe('node server.js'), 'server.js');
  assert.equal(describe('python3 -m http.server 8000'), 'python -m http.server');
  assert.equal(describe('/Applications/Visual Studio Code.app/Contents/MacOS/Electron --type=x'), 'Visual Studio Code');
});

test('programOf: the program, not its arguments', () => {
  assert.equal(programOf('npm exec vite /tmp/claude-501/x'), 'npm');
  assert.equal(programOf('/usr/local/bin/node /x/@anthropic-ai/claude-code/cli.js --resume'), '/x/@anthropic-ai/claude-code/cli.js');
  assert.equal(programOf('/Applications/iTerm.app/Contents/MacOS/iTerm2 --x'), '/Applications/iTerm.app/Contents/MacOS/iTerm2');
  assert.equal(programOf('node --inspect --max-old-space-size=4096 /x/@anthropic-ai/claude-code/cli.js'), '/x/@anthropic-ai/claude-code/cli.js');
  assert.equal(programOf('bun run dev'), 'bun');
  assert.equal(programOf('node npm-cli.js run dev'), 'npm-cli.js');
});

// A small process table:
//   1 launchd
//   10 Terminal.app -> 11 -zsh -> 12 npm run dev -> 13 node vite -> 14 esbuild
//   20 npm run dev (orphaned, parent launchd) -> 21 node vite
//   30 claude -> 31 zsh -c "npm run dev" -> 32 npm run dev -> 33 node vite
//   40 npm exec vite /tmp/claude-501/x (orphaned; "claude" only in an argument) -> 41 node vite
//   50 SomeIDE.app (no known starter) -> 51 npm run dev -> 53 node vite
//   60 zsh -c (left by a closed Claude session, parent launchd) -> 61 npm run dev -> 62 node vite
const table = parseProcesses(
  [
    '10 1 05-01:00:00 /System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal',
    '11 10 05-01:00:00 -zsh',
    '12 11 05-01:00:00 npm run dev',
    '13 12 05-01:00:00 node /p/a/node_modules/.bin/vite',
    '14 13 05-01:00:00 /p/a/node_modules/esbuild --service',
    '20 1 05-01:00:00 npm run dev',
    '21 20 05-01:00:00 node /p/b/node_modules/.bin/vite',
    '30 1 05-01:00:00 claude',
    '31 30 05-01:00:00 /bin/zsh -c npm run dev',
    '32 31 05-01:00:00 npm run dev',
    '33 32 05-01:00:00 node /p/c/node_modules/.bin/vite',
    '40 1 05-01:00:00 npm exec vite /tmp/claude-501/x',
    '41 40 05-01:00:00 node /p/d/node_modules/.bin/vite',
    '50 1 05-01:00:00 /Applications/SomeIDE.app/Contents/MacOS/someide',
    '51 50 05-01:00:00 npm run dev',
    '53 51 05-01:00:00 node /p/e/node_modules/.bin/vite',
    '60 1 05-01:00:00 /bin/zsh -c npm run dev',
    '61 60 05-01:00:00 npm run dev',
    '62 61 05-01:00:00 node /p/f/node_modules/.bin/vite',
  ].join('\n'),
);

test('orphaned only when nothing but the server and its wrappers is left', () => {
  assert.equal(isOrphaned(13, table), false, 'under a terminal');
  assert.equal(isOrphaned(21, table), true, 'npm hangs under launchd');
  assert.equal(isOrphaned(33, table), false, 'under Claude Code');
  assert.equal(isOrphaned(41, table), true);
  assert.equal(isOrphaned(53, table), false, 'under an app that is on no list');
  assert.equal(isOrphaned(62, table), true, 'zsh -c wrapper left behind by a closed Claude session');
  assert.equal(isOrphaned(999, table), false, 'unknown pid');
});

test('starter: terminal, Claude Code, or none (orphaned)', () => {
  assert.equal(starterOf(13, table), 'Terminal');
  assert.equal(starterOf(33, table), 'Claude Code');
  assert.equal(starterOf(21, table), null);
  assert.equal(starterOf(41, table), null, '"claude" in an argument is not Claude Code');
});

test('tree to stop: npm and below, never the shell, terminal or Claude', () => {
  assert.deepEqual(treeOf(13, table).sort(), [12, 13, 14]);
  assert.deepEqual(treeOf(21, table).sort(), [20, 21]);
  assert.deepEqual(treeOf(33, table).sort(), [31, 32, 33], 'the zsh -c wrapper of the command, not Claude');
  assert.deepEqual(treeOf(62, table).sort(), [60, 61, 62]);
  assert.deepEqual(treeOf(999, table), [999], 'a pid missing from the ps snapshot does not crash');
  assert.equal(topOf(53, table).pid, 51);
});

test('locate: project, subfolder, main checkout, worktrees, outside', () => {
  assert.deepEqual(locate(`${ROOT}/shop`, ROOT), { project: 'shop', where: 'main checkout' });
  assert.deepEqual(locate(`${ROOT}/shop/apps/web`, ROOT), { project: 'shop', where: 'apps/web' });
  assert.deepEqual(locate(`${ROOT}/shop/.claude/worktrees/agent-a827c5e40b513dce3`, ROOT), { project: 'shop', where: 'worktree agent-a827c5' });
  assert.equal(locate('/opt/homebrew/var/postgresql@16', ROOT), null);
  assert.equal(locate(ROOT, ROOT), null);
});

test('servers: only the projects folder unless all; orphaned only inside it', () => {
  const system = {
    listeners: [
      { pid: 21, command: 'node', port: 5611, address: '[::1]' },
      { pid: 13, command: 'node', port: 5173, address: '127.0.0.1' },
      { pid: 99, command: 'postgres', port: 5432, address: '*' },
    ],
    cwds: new Map([
      [21, `${ROOT}/b`],
      [13, `${ROOT}/a`],
      [99, '/opt/homebrew/var/postgresql@16'],
    ]),
    processes: new Map([...table, [99, { pid: 99, ppid: 1, started: new Date(), command: 'postgres -D x' }]]),
  };
  const projectsOnly = servers(system, { root: ROOT });
  assert.deepEqual(projectsOnly.map((s) => [s.project, s.port, s.orphaned]), [
    ['a', 5173, false],
    ['b', 5611, true],
  ]);
  const everything = servers(system, { root: ROOT, all: true });
  assert.equal(everything.length, 3);
  assert.equal(everything.find((s) => s.port === 5432).orphaned, false, 'a database service is not "orphaned"');
});
