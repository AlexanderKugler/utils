#!/usr/bin/env node
// dev: starts a project's dev server on a free port and opens it in the browser.
//
//   dev                    the project in the current folder
//   dev <project>          a project in ~/projects, from any folder ("archive/e-car" too)
//   dev <project> -- …     extra arguments for the dev server
//   dev --list             the projects and how they start
//
// It runs in the foreground: its output is the server's output, and Ctrl+C (or closing the
// terminal) stops everything it started, so no orphaned servers are left behind. If the
// project already runs, it shows the link instead of starting a second copy.
//
// Exit codes: 0 stopped normally, 1 a part failed, 2 bad arguments or nothing to start.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import net from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { readSystem, stop, treeOf } from '../ports/lib/processes.mjs';
import { findProject, listProjects, partsOf } from './lib/project.mjs';
import { serveStatic } from './lib/static.mjs';

const toolDir = path.dirname(fileURLToPath(import.meta.url));

const USAGE = `Usage: dev [project] [options] [-- args for the dev server]

  dev                  start the project in the current folder
  dev mini-öpnv        start a project in the projects folder, from anywhere
  dev archive/e-car    start an archived project
  dev --list           list the projects and how they start

Options:
  --restart            stop the running copy first
  --port <n>           use this port (projects with one part)
  --no-open            don't open the browser
  --root <dir>         projects folder (default: next to utils; or DEV_ROOT)`;

// --- Output ---------------------------------------------------------------------------------

const color =
  process.env.FORCE_COLOR !== undefined
    ? !['0', 'false'].includes(process.env.FORCE_COLOR)
    : Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const paint = (code) => (text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
const bold = paint('1');
const dim = paint('2');
const red = paint('31');
const green = paint('32');
const yellow = paint('33');
const cyan = paint('36');
const link = (url) => (process.stdout.isTTY ? `\x1b]8;;${url}\x1b\\${cyan(url)}\x1b]8;;\x1b\\` : url);
const say = (text = '') => process.stdout.write(`${text}\n`);

function homePath(dir) {
  const home = homedir();
  return home && (dir === home || dir.startsWith(home + path.sep)) ? `~${dir.slice(home.length)}` : dir;
}

// --- Arguments ------------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { name: null, restart: false, open: true, port: null, root: null, list: false, help: false, extra: [] };
  const dashes = argv.indexOf('--');
  const own = dashes >= 0 ? argv.slice(0, dashes) : argv;
  args.extra = dashes >= 0 ? argv.slice(dashes + 1) : [];
  for (let i = 0; i < own.length; i++) {
    const arg = own[i];
    const value = () => {
      const next = own[++i];
      if (next === undefined || next.startsWith('-')) throw new Error(`Missing value after ${arg}.`);
      return next;
    };
    if (arg === '-h' || arg === '--help') args.help = true;
    else if (arg === '--list' || arg === '-l') args.list = true;
    else if (arg === '--restart') args.restart = true;
    else if (arg === '--no-open') args.open = false;
    else if (arg === '--root') args.root = value();
    else if (arg === '--port') {
      args.port = Number(value());
      if (!Number.isInteger(args.port) || args.port < 1 || args.port > 65535) throw new Error('--port needs a number between 1 and 65535.');
    } else if (arg.startsWith('-')) throw new Error(`Unknown option "${arg}".`);
    else if (args.name === null) args.name = arg;
    else throw new Error(`Only one project at a time ("${args.name}", "${arg}").`);
  }
  return args;
}

function resolveRoot(dir) {
  const absolute = path.resolve(dir);
  try {
    return realpathSync(absolute);
  } catch {
    return absolute;
  }
}

// --- Ports ----------------------------------------------------------------------------------

/** Whether a port is free: nothing listens on it, on IPv4 or IPv6. */
function portFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen({ port }, () => server.close(() => resolve(true)));
  });
}

/** The first free port from `wanted` upwards, skipping `taken`. */
async function freePort(wanted, taken) {
  for (let port = wanted; port < wanted + 100 && port <= 65535; port++) {
    if (!taken.has(port) && (await portFree(port))) return port;
  }
  throw new Error(`No free port between ${wanted} and ${wanted + 99}.`);
}

// --- Running servers ------------------------------------------------------------------------

/** Servers that already run in the project folder (not in its worktrees): [{ port, pid, started }]. */
function runningIn(projectDir, system) {
  const found = [];
  for (const listener of system.listeners) {
    const cwd = system.cwds.get(listener.pid);
    if (!cwd || (cwd !== projectDir && !cwd.startsWith(projectDir + path.sep))) continue;
    if (/\/(\.claude\/)?worktrees\//.test(cwd.slice(projectDir.length))) continue;
    if (listener.pid === process.pid) continue;
    found.push({ port: listener.port, pid: listener.pid, started: system.processes.get(listener.pid)?.started });
  }
  return found.sort((a, b) => a.port - b.port);
}

/** All pids below (and including) `pid`. */
function descendants(pid, processes) {
  const tree = [pid];
  for (let i = 0; i < tree.length; i++) {
    for (const child of processes.values()) if (child.ppid === tree[i] && !tree.includes(child.pid)) tree.push(child.pid);
  }
  return tree;
}

// --- Starting -------------------------------------------------------------------------------

/** node_modules in the part's folder or any folder above it up to the project (workspaces). */
function modulesFound(folder, projectDir) {
  for (let dir = folder; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'node_modules'))) return true;
    if (dir === projectDir || dir === path.dirname(dir)) return false;
  }
}

/** The folder to run npm install in: where the package-lock.json is, else the part's folder. */
function installFolder(folder, projectDir) {
  for (let dir = folder; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'package-lock.json'))) return dir;
    if (dir === projectDir || dir === path.dirname(dir)) return folder;
  }
}

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(question);
  rl.close();
  return answer.trim() === '' || /^y(es)?$/i.test(answer.trim());
}

const URL_IN_OUTPUT = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1?\]|0\.0\.0\.0):(\d{2,5})/;

function openBrowser(url) {
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
  spawn(command, [url], { stdio: 'ignore', detached: true, shell: process.platform === 'win32' }).unref();
}

// --- List -----------------------------------------------------------------------------------

function list(root) {
  const projects = listProjects(root);
  const system = readSystem();
  const rows = projects
    .map((dir) => {
      const parts = partsOf(dir);
      const running = runningIn(dir, system);
      const name = path.relative(root, dir);
      const how = parts.length ? parts.map((p) => (parts.length > 1 ? `${p.key}: ${p.tool}` : p.tool)).join(', ') : dim('nothing to start');
      const state = running.length ? green(`runs on ${running.map((r) => r.port).join(', ')}`) : '';
      return { name, how, state };
    })
    .sort((a, b) => Number(a.name.startsWith('archive/')) - Number(b.name.startsWith('archive/')) || a.name.localeCompare(b.name));
  const nameWidth = Math.max(7, ...rows.map((r) => [...r.name.normalize('NFC')].length));
  const visible = (text) => text.replace(/\x1b\[[0-9;]*m/g, '');
  const howWidth = Math.max(5, ...rows.map((r) => visible(r.how).length));
  say();
  say(dim(`  ${'PROJECT'.padEnd(nameWidth)}   ${'START'.padEnd(howWidth)}   STATE`));
  for (const r of rows) {
    const pad = (text, size) => text + ' '.repeat(Math.max(0, size - [...visible(text).normalize('NFC')].length));
    say(`  ${pad(r.name, nameWidth)}   ${pad(r.how, howWidth)}   ${r.state}`.trimEnd());
  }
  say();
  say(dim(`  Start one with: dev <project>`));
  say();
  return 0;
}

// --- Main -----------------------------------------------------------------------------------

async function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`${error.message}\n\n${USAGE}\n`);
    return 2;
  }
  if (args.help) {
    say(USAGE);
    return 0;
  }
  const root = resolveRoot(args.root ?? process.env.DEV_ROOT ?? path.join(toolDir, '..', '..'));
  if (args.list) return list(root);

  const projectDir = findProject(args.name, { root, cwd: resolveRoot(process.cwd()) });
  if (!projectDir) {
    process.stderr.write(
      args.name
        ? `${red('✘')} No project "${args.name}" in ${homePath(root)}. See dev --list.\n`
        : `${red('✘')} Not in a project folder. Give a name, e.g. dev my-app, or see dev --list.\n`,
    );
    return 2;
  }
  const parts = partsOf(projectDir);
  const projectName = path.relative(root, projectDir).startsWith('..') ? path.basename(projectDir) : path.relative(root, projectDir);
  if (parts.length === 0) {
    process.stderr.write(`${red('✘')} Nothing to start in ${homePath(projectDir)}: no dev or start script, and no index.html.\n`);
    return 2;
  }
  if (args.port && parts.length > 1) {
    process.stderr.write(`${red('✘')} --port only works for projects with one part; ${projectName} has ${parts.length}.\n`);
    return 2;
  }

  // Already running? Show the link instead of starting a second copy.
  let system = readSystem();
  const running = runningIn(projectDir, system);
  if (running.length && !args.restart) {
    say();
    say(`  ${bold(projectName)} already runs: ${running.map((r) => link(`http://localhost:${r.port}`)).join('  ')}`);
    say(dim(`  ${['dev', args.name, '--restart'].filter(Boolean).join(' ')}   stops it and starts it fresh`));
    say();
    if (args.open && process.stdout.isTTY) openBrowser(`http://localhost:${running[0].port}`);
    return 0;
  }
  if (running.length) {
    const pids = [...new Set(running.flatMap((r) => treeOf(r.pid, system.processes)))];
    say(dim(`  Stopping the running copy (${running.map((r) => r.port).join(', ')})…`));
    await stop(pids);
    system = readSystem();
  }

  // Missing node_modules: offer npm install (only on a terminal).
  for (const part of parts.filter((p) => !p.static && !modulesFound(p.folder, projectDir))) {
    const where = installFolder(part.folder, projectDir);
    if (!process.stdin.isTTY) {
      process.stderr.write(`${red('✘')} node_modules is missing in ${homePath(where)}. Run npm install there first.\n`);
      return 2;
    }
    if (!(await ask(`  node_modules is missing in ${homePath(where)}. Run npm install now? [Y/n] `))) return 2;
    const install = spawnSync('npm', ['install'], { cwd: where, stdio: 'inherit' });
    if (install.status !== 0) return 1;
  }

  // Ports: the usual one, or the next free one.
  const taken = new Set(system.listeners.map((l) => l.port));
  for (const part of parts) {
    if (part.composite || part.port === null) continue;
    const wanted = args.port ?? part.port;
    if (part.portFixed && !args.port) {
      part.chosen = wanted;
      if (taken.has(wanted)) part.note = `port ${wanted} is set in the script and already taken`;
      continue;
    }
    part.chosen = await freePort(wanted, taken);
    if (part.chosen !== wanted) part.note = `${wanted} is taken`;
    taken.add(part.chosen);
  }

  say();
  say(`  ${bold(projectName)}  ${dim(homePath(projectDir))}`);
  for (const part of parts) {
    const label = parts.length > 1 ? `${part.key.padEnd(Math.max(...parts.map((p) => p.key.length)))}  ` : '';
    say(dim(`  ${label}${part.tool}${part.chosen ? ` on ${part.chosen}` : ''}${part.note ? ` (${part.note})` : ''} …`));
  }
  say();

  // Start every part.
  const children = [];
  const keyWidth = Math.max(...parts.map((p) => p.key.length));
  const prefix = (part) => (parts.length > 1 ? `${dim(`${part.key.padEnd(keyWidth)} │`)} ` : '');
  let shuttingDown = false;
  let exitCode = 0;
  let watcher = null;

  for (const part of parts) {
    if (part.static) {
      // Served by dev itself; dev moves into the folder so ports and dev --list see where it runs.
      process.chdir(part.folder);
      try {
        part.server = await serveStatic(part.folder, part.chosen, (line) => say(`${prefix(part)}${dim(line)}`));
      } catch (error) {
        say(`  ${red('✘')} ${part.key}: ${error.message}`);
        return 1;
      }
      part.ports = [part.chosen];
      continue;
    }
    const npmArgs = ['run', part.script];
    const extra = [...(part.portArgs && part.chosen ? part.portArgs(part.chosen) : []), ...(parts.length === 1 ? args.extra : [])];
    if (extra.length) npmArgs.push('--', ...extra);
    const env = { ...process.env, ...(part.portEnv && part.chosen ? { PORT: String(part.chosen) } : {}) };
    if (color) env.FORCE_COLOR = '1'; // the output goes through a pipe, keep the tools' colours
    const child = spawn('npm', npmArgs, { cwd: part.folder, env, stdio: ['ignore', 'pipe', 'pipe'] });
    part.child = child;
    children.push(child);

    for (const stream of [child.stdout, child.stderr]) {
      let rest = '';
      stream.on('data', (chunk) => {
        const lines = (rest + chunk).split('\n');
        rest = lines.pop();
        for (const line of lines) {
          // URLs the tool prints; "Local: http://localhost:4200/" lines first, they are the page.
          const plain = line.replace(/\x1b\[[0-9;]*m/g, '');
          const url = URL_IN_OUTPUT.exec(plain);
          if (url) {
            const port = Number(url[1]);
            part.printed ??= [];
            if (!part.printed.includes(port)) {
              if (/\bLocal:/i.test(plain)) part.printed.unshift(port);
              else part.printed.push(port);
            }
          }
          (stream === child.stderr ? process.stderr : process.stdout).write(`${prefix(part)}${line}\n`);
        }
      });
    }
    child.on('exit', (code, signal) => {
      part.exited = true;
      if (!shuttingDown) {
        const how = signal ? `by ${signal}` : `with exit code ${code}`;
        say(`  ${code === 0 ? yellow('!') : red('✘')} ${part.key} stopped ${how}`);
        if (code !== 0) exitCode = 1;
      }
      // All parts ended on their own: dev ends too. During a shutdown, shutdown() does that.
      if (!shuttingDown && parts.every((p) => p.static || p.exited) && !parts.some((p) => p.static)) finish();
    });
  }

  // Stopping: Ctrl+C, kill, or the terminal closing. Every process dev started goes with it.
  let finished = false;
  function finish() {
    if (finished) return;
    finished = true;
    clearInterval(watcher);
    // Exit once the last lines are written: process.exit() right away can cut off piped output.
    process.stdout.write('', () => process.exit(exitCode));
  }
  async function shutdown(signal) {
    if (shuttingDown) {
      // A second Ctrl+C: don't wait any longer.
      for (const child of children) for (const pid of descendants(child.pid, readSystem().processes)) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {}
      }
      finish();
      return;
    }
    shuttingDown = true;
    if (signal !== 'SIGHUP') say(dim('\n  Stopping…'));
    const processes = readSystem().processes;
    const pids = [...new Set(children.flatMap((child) => descendants(child.pid, processes)))];
    await stop(pids);
    for (const part of parts) part.server?.close();
    if (signal !== 'SIGHUP') say(`  ${green('✔')} stopped`);
    finish();
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => shutdown(signal));

  // Ready: watch which ports the started processes listen on, show each new one, and open the
  // page. A part can open several ports over time (concurrently: the API first, the web app
  // later), so the watch keeps going and the browser gets the page the tools name as "Local:".
  const startedAt = Date.now();
  let opened = false;
  let warned = false;
  let hinted = false;

  /** The port to open in the browser, or null to wait a little longer. */
  function pageToOpen() {
    for (const part of parts.filter((p) => p.web && p.seen?.length)) {
      const printed = (part.printed ?? []).find((port) => part.seen.includes(port));
      if (printed) return printed;
      if (!part.composite) return part.seen.includes(part.chosen) ? part.chosen : part.seen[0];
    }
    // Several apps and none named its page yet: after 30 seconds, take the first port.
    const any = parts.find((p) => p.web && p.seen?.length);
    return any && Date.now() - startedAt > 30_000 ? any.seen[0] : null;
  }

  watcher = setInterval(() => {
    if (shuttingDown) return;
    const now = readSystem();
    for (const part of parts) {
      if (part.static || part.exited) continue;
      const tree = new Set(descendants(part.child.pid, now.processes));
      const ports = [...new Set(now.listeners.filter((l) => tree.has(l.pid)).map((l) => l.port))].sort((a, b) => a - b);
      part.seen ??= [];
      for (const port of ports.filter((p) => !part.seen.includes(p))) {
        part.seen.push(port);
        const label = parts.length > 1 ? `${bold(part.key)}  ` : '';
        say(`  ${green('✔')} ${label}${link(`http://localhost:${port}`)}`);
      }
      if (ports.length) part.ready = true;
    }
    const page = opened ? null : pageToOpen();
    if (page && args.open && process.stdout.isTTY) {
      opened = true;
      hinted = true;
      openBrowser(`http://localhost:${page}`);
      say(dim(`  Opened http://localhost:${page} in the browser · Ctrl+C stops it`));
    } else if (!hinted && parts.some((p) => p.ready)) {
      hinted = true;
      say(dim('  Ctrl+C stops it'));
    }
    if (!warned && Date.now() - startedAt > 120_000) {
      warned = true;
      for (const part of parts.filter((p) => !p.ready && !p.static && !p.exited)) {
        say(`  ${yellow('!')} ${part.key} runs but does not listen on a port yet`);
      }
    }
  }, 700);

  // Static sites are ready at once.
  if (parts.some((p) => p.static)) {
    for (const part of parts.filter((p) => p.static)) {
      part.ready = true;
      part.announced = true;
      say(`  ${green('✔')} ${link(`http://localhost:${part.chosen}`)}`);
    }
    if (args.open && process.stdout.isTTY) {
      opened = true;
      openBrowser(`http://localhost:${parts.find((p) => p.static).chosen}`);
      say(dim('  Opened in the browser · Ctrl+C stops it'));
    } else {
      say(dim('  Ctrl+C stops it'));
    }
  }

  return new Promise(() => {}); // runs until stopped; finish() exits the process
}

// Run as a command, also through the symlink that npm link creates.
const isMain = () => {
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
};
if (isMain()) {
  const code = await main(process.argv.slice(2));
  if (typeof code === 'number') process.exitCode = code;
}
