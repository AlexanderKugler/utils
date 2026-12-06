#!/usr/bin/env node
// ports: shows the dev servers that are running, where they run, and stops them.
//
//   ports                       dev servers in the projects folder
//   ports --all                 every process that listens on a port
//   ports stop <port|project>…  stop servers by port or project name
//   ports stop --orphaned       stop every server whose terminal or session is gone
//   ports stop … --yes          without asking
//
// The projects folder is the one next to the utils folder (~/projects); PORTS_ROOT or
// --root <dir> picks another one. Exit codes: 0 ok, 1 a server could not be stopped,
// 2 bad arguments or nothing matched.

import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { readSystem, servers as findServers, stop, topOf, treeOf } from './lib/processes.mjs';
import { palette, renderList, renderTargets } from './lib/render.mjs';

const toolDir = path.dirname(fileURLToPath(import.meta.url));

const USAGE = `Usage: ports                         dev servers in the projects folder
       ports --all                   every process that listens on a port
       ports stop <port|project>...  stop servers by port or project name
       ports stop --orphaned         stop servers whose terminal or session is gone

Options: --yes (don't ask)  --root <dir> (projects folder, default: next to utils)`;

function parseArgs(argv) {
  const args = { command: 'list', targets: [], all: false, yes: false, orphaned: false, root: null, help: false };
  let seenWord = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') args.help = true;
    else if (arg === '--all' || arg === '-a') args.all = true;
    else if (arg === '--yes' || arg === '-y') args.yes = true;
    else if (arg === '--orphaned') args.orphaned = true;
    else if (arg === '--root') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('-')) throw new Error('Missing folder after --root.');
      args.root = value;
    }
    else if (arg.startsWith('-')) throw new Error(`Unknown option "${arg}".`);
    // The first word that is not an option is the command, wherever the options stand.
    else if (!seenWord && (arg === 'stop' || arg === 'kill')) args.command = 'stop';
    else if (args.command === 'stop') args.targets.push(arg);
    else throw new Error(`Unknown command "${arg}".`);
    if (!arg.startsWith('-') && argv[i - 1] !== '--root') seenWord = true;
  }
  if (args.command === 'stop' && args.targets.length === 0 && !args.orphaned) {
    throw new Error('Which servers? Give a port, a project name or --orphaned.');
  }
  return args;
}

/** Same matching as precommit: case, dashes and umlaut encoding don't matter. */
const normalize = (name) => name.normalize('NFC').toLowerCase().replace(/[-_]/g, '');

/** "~/projects" for a folder in the home folder, otherwise the folder itself. */
function homePath(dir) {
  const home = homedir();
  if (!home) return dir;
  if (dir === home) return '~';
  return dir.startsWith(home + path.sep) ? `~${dir.slice(home.length)}` : dir;
}

/** The projects folder with symlinks resolved, because lsof reports real folders. */
function resolveRoot(dir) {
  const absolute = path.resolve(dir);
  try {
    return realpathSync(absolute);
  } catch {
    return absolute; // a folder that does not exist simply has no servers
  }
}

function select(all, args) {
  const chosen = new Set();
  const unmatched = [];
  for (const target of args.targets) {
    const byPort = /^\d+$/.test(target) ? all.filter((s) => s.port === Number(target)) : [];
    const byProject = all.filter((s) => s.project && normalize(s.project) === normalize(target));
    const matches = byPort.length ? byPort : byProject;
    if (matches.length === 0) unmatched.push(target);
    matches.forEach((s) => chosen.add(s));
  }
  if (args.orphaned) all.filter((s) => s.orphaned).forEach((s) => chosen.add(s));
  return { chosen: [...chosen], unmatched };
}

async function confirm(question) {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(question);
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

async function main(argv) {
  const color =
    process.env.FORCE_COLOR !== undefined
      ? !['0', 'false'].includes(process.env.FORCE_COLOR)
      : Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
  const p = palette({ color, links: Boolean(process.stdout.isTTY) });

  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`${error.message}\n\n${USAGE}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }

  const root = resolveRoot(args.root ?? process.env.PORTS_ROOT ?? path.join(toolDir, '..', '..'));
  const system = readSystem();
  // In stop mode, ports outside the projects folder can be stopped by number, never by --orphaned.
  const all = findServers(system, { root, all: args.all || args.command === 'stop' });

  if (args.command === 'list') {
    process.stdout.write(renderList(all, { root: homePath(root), all: args.all, p }));
    return 0;
  }

  const { chosen: rows, unmatched } = select(all, args);
  // A server that listens on several ports (an app and its live-reload port) is one server:
  // group the rows by the server's top process, so it is asked for and stopped once.
  const groups = new Map();
  for (const row of rows) {
    const key = topOf(row.pid, system.processes)?.pid ?? row.pid;
    if (groups.has(key)) groups.get(key).ports.push(row.port);
    else groups.set(key, { ...row, ports: [row.port] });
  }
  const chosen = [...groups.values()];
  for (const target of unmatched) process.stderr.write(`${p.yellow('!')} Nothing runs on port or in project "${target}".\n`);
  if (chosen.length === 0) {
    process.stdout.write(`\n  ${p.green('✔')} Nothing to stop.\n\n`);
    return unmatched.length ? 2 : 0;
  }

  process.stdout.write(`\n  Stop ${chosen.length === 1 ? 'this server' : `these ${chosen.length} servers`}?\n${renderTargets(chosen, p)}\n\n`);
  if (!args.yes) {
    if (!process.stdin.isTTY) {
      process.stdout.write(`  ${p.dim('Not a terminal, so nothing was stopped. Add --yes to stop without asking.')}\n\n`);
      return 2;
    }
    if (!(await confirm('  [y/N] '))) {
      process.stdout.write(`  ${p.dim('Nothing stopped.')}\n\n`);
      return 0;
    }
    process.stdout.write('\n');
  }

  let failed = 0;
  for (const server of chosen) {
    const label = server.ports.join(', ');
    // Each server on its own: one that fails must not keep the others running.
    try {
      const result = await stop(treeOf(server.pid, system.processes));
      if (result.ok) {
        process.stdout.write(`  ${p.green('✔')} ${label}  stopped\n`);
        continue;
      }
      failed++;
      const why = result.errors.length ? result.errors.join(', ') : `still running: ${result.left.join(', ')}`;
      process.stdout.write(`  ${p.red('✘')} ${label}  could not be stopped (${why})\n`);
    } catch (error) {
      failed++;
      process.stdout.write(`  ${p.red('✘')} ${label}  could not be stopped (${error.message})\n`);
    }
  }
  const stopped = chosen.length - failed;
  process.stdout.write(`\n  ${failed ? p.red(`✘ ${stopped} stopped, ${failed} failed`) : p.green(`✔ ${stopped} stopped`)}\n\n`);
  return failed ? 1 : 0;
}

// Run as a command, also through the symlink that npm link creates.
const isMain = () => {
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
};
if (isMain()) process.exitCode = await main(process.argv.slice(2));
