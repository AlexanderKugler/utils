// Finds the processes that listen on TCP ports and works out what they are: which project and
// folder they run in, what started them, and whether that starter is still there.
//
// Everything comes from two macOS/Linux tools, called once each:
//   lsof   listening sockets and the working folder of each process
//   ps     parent, running time and command line of every process
// Both run with LC_ALL=C, so their output does not depend on the user's language.
// The parsing functions are pure, so the tests can feed them recorded output.

import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

// --- Reading the system -------------------------------------------------------------------

const run = (command, args) => {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, LC_ALL: 'C' },
    });
  } catch (error) {
    // lsof exits with 1 when nothing matches but still prints what it found.
    return error.stdout ?? '';
  }
};

/**
 * `lsof -F` output -> [{ pid, command, port, address }]. Each record starts with "p<pid>",
 * followed by "c<command>" and one "n<address>" per socket.
 */
export function parseListeners(output) {
  const found = new Map();
  let pid = null;
  let command = '';
  for (const line of output.split('\n')) {
    const field = line[0];
    const value = line.slice(1);
    if (field === 'p') pid = Number(value);
    else if (field === 'c') command = value;
    else if (field === 'n' && pid !== null) {
      const match = /^(.*):(\d+)$/.exec(value);
      if (!match) continue;
      const port = Number(match[2]);
      // The same port on IPv4 and IPv6 is one server.
      const key = `${pid}:${port}`;
      if (!found.has(key)) found.set(key, { pid, command, port, address: match[1] });
    }
  }
  return [...found.values()];
}

/**
 * lsof writes bytes it can't print in the current locale as "\\xNN" ("mini-\\xc3\\xb6pnv"
 * under LC_ALL=C). This turns such runs back into UTF-8 text ("mini-öpnv").
 */
export function decodeLsof(text) {
  return text.replace(/(?:\\x[0-9a-fA-F]{2})+/g, (run) =>
    Buffer.from(run.split('\\x').slice(1).map((hex) => Number.parseInt(hex, 16))).toString('utf8'),
  );
}

/** `lsof -a -d cwd -F n` output -> Map(pid -> working folder). */
export function parseCwds(output) {
  const cwds = new Map();
  let pid = null;
  for (const line of output.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n' && pid !== null) cwds.set(pid, decodeLsof(line.slice(1)));
  }
  return cwds;
}

/** ps elapsed time "[[dd-]hh:]mm:ss" -> seconds, or null. */
export function parseElapsed(text) {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(text);
  if (!match) return null;
  const [, days = 0, hours = 0, minutes, seconds] = match;
  return ((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds);
}

/**
 * `ps -A -o pid=,ppid=,etime=,command=` output -> Map(pid -> { pid, ppid, started, command }).
 * etime is the running time, which unlike lstart has no month or day names in it.
 */
export function parseProcesses(output, now = Date.now()) {
  const processes = new Map();
  for (const line of output.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    const elapsed = parseElapsed(match[3]);
    processes.set(pid, {
      pid,
      ppid: Number(match[2]),
      started: elapsed === null ? null : new Date(now - elapsed * 1000),
      command: match[4],
    });
  }
  return processes;
}

/** All listening processes with their details, read from the system. */
export function readSystem() {
  const listeners = parseListeners(run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pcn']));
  const pids = [...new Set(listeners.map((l) => l.pid))];
  const cwds = pids.length ? parseCwds(run('lsof', ['-a', '-d', 'cwd', '-F', 'n', '-p', pids.join(',')])) : new Map();
  const processes = parseProcesses(run('ps', ['-A', '-o', 'pid=,ppid=,etime=,command=']));
  return { listeners, cwds, processes };
}

// --- Understanding a process --------------------------------------------------------------

// Names for the programs that usually start dev servers, for the STARTED BY column. They are
// matched against the program that runs (see programOf), never against its arguments:
// "npm exec vite /tmp/claude-501/…" is not Claude Code. Whether a server is orphaned does
// not depend on this list (see isOrphaned).
const STARTERS = [
  [/(?:^|\/)claude$|@anthropic-ai\/claude-code|claude-code\/cli/, 'Claude Code'],
  [/Claude\.app/, 'Claude'],
  [/Visual Studio Code\.app|\/Code Helper|(?:^|\/)code-server$/, 'VS Code'],
  [/Cursor\.app/, 'Cursor'],
  [/Zed\.app|(?:^|\/)zed$/, 'Zed'],
  [/(WebStorm|IntelliJ IDEA|PhpStorm|PyCharm|GoLand|RubyMine|Rider)[^/]*\.app/, 'JetBrains'],
  [/iTerm\.app|iTerm2/, 'iTerm'],
  [/Terminal\.app/, 'Terminal'],
  [/Ghostty\.app|(?:^|\/)ghostty$/, 'Ghostty'],
  [/Warp\.app/, 'Warp'],
  [/WezTerm\.app|(?:^|\/)wezterm/, 'WezTerm'],
  [/kitty\.app|(?:^|\/)kitty$/, 'kitty'],
  [/Alacritty\.app|(?:^|\/)alacritty$/, 'Alacritty'],
  [/Hyper\.app/, 'Hyper'],
  [/(?:^|\/)gnome-terminal/, 'GNOME Terminal'],
  [/(?:^|\/)konsole$/, 'Konsole'],
  [/(?:^|\/)tmux/, 'tmux'],
  [/(?:^|\/)screen$/, 'screen'],
  [/(?:^|\/)sshd/, 'SSH'],
];

const RUNTIMES = /^(node|bun|deno|tsx|ts-node)$/;

/**
 * The program a command line runs: the executable, or for node and friends the script.
 *   "/usr/local/bin/node --inspect /x/@anthropic-ai/claude-code/cli.js" -> "/x/@anthropic-ai/claude-code/cli.js"
 *   "bun run dev" -> "bun"
 * Executables in folders with spaces ("~/Library/Application Support/…", "X.app/…") are kept whole.
 */
export function programOf(command) {
  const app = /^(.*?\.app\/\S*)/.exec(command);
  if (app) return app[1];
  const words = command.split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  // An absolute path with spaces: take words until the path exists as a file.
  let executable = words[0];
  let next = 1;
  if (executable.startsWith('/') && !existsSync(executable)) {
    for (let i = 2; i <= words.length; i++) {
      const candidate = words.slice(0, i).join(' ');
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        executable = candidate;
        next = i;
        break;
      }
    }
  }
  if (!RUNTIMES.test(path.basename(executable))) return executable;
  let i = next;
  while (i < words.length && words[i].startsWith('-')) i++; // runtime flags such as --inspect
  // "bun run dev", "deno task start": the runtime itself runs the task.
  if (/^(run|x|exec|task)$/.test(words[i] ?? '') && path.basename(executable) !== 'node') return executable;
  return words[i] ?? executable;
}

/** The parents of a process, nearest first, ending before launchd/init (pid 1). */
export function ancestors(pid, processes) {
  const chain = [];
  let current = processes.get(pid);
  const seen = new Set();
  while (current && current.ppid > 1 && !seen.has(current.ppid)) {
    seen.add(current.ppid);
    current = processes.get(current.ppid);
    if (current) chain.push(current);
  }
  return chain;
}

const starterName = (command) => {
  const program = programOf(command);
  return STARTERS.find(([pattern]) => pattern.test(program))?.[1] ?? null;
};

/** "Claude Code", "VS Code", "Terminal", … : the nearest known program above the server. */
export function starterOf(pid, processes) {
  for (const parent of ancestors(pid, processes)) {
    const name = starterName(parent.command);
    if (name) return name;
  }
  return null;
}

/**
 * Whether a process belongs to the server itself: npm and friends, or a `sh -c` / `zsh -c`
 * wrapper that runs one command. Interactive shells, terminals, editors and Claude don't.
 */
function isWrapper(command) {
  if (starterName(command)) return false;
  const program = programOf(command);
  const name = path.basename(program);
  if (/^-?(zsh|bash|sh|fish|dash)$/.test(name)) return /\s-c(\s|$)/.test(command);
  return /^(npm|npx|pnpm|yarn|bun|deno|npm-cli\.js|npx-cli\.js|pnpm\.c?js|yarn\.c?js)$/.test(name);
}

/**
 * A short name for what runs: "vite", "next dev", "ng serve", "node server.js", "postgres".
 * For node the script decides, and node_modules/.bin/<tool> is shown as <tool>.
 */
export function describe(command) {
  // App bundles: the app's name ("Visual Studio Code"), not the first word of its path.
  const app = /([^/]+)\.app\//.exec(command);
  if (app) return app[1];
  const words = command.split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const base = (word) => path.basename(word);
  let index = 0;
  if (RUNTIMES.test(base(words[0])) && words.length > 1) {
    index = 1;
    while (index < words.length - 1 && words[index].startsWith('-')) index++;
  }
  if (/^(npx|pnpm|yarn)$/.test(base(words[index] ?? ''))) index++;
  let name = base(words[index] ?? words[0]);
  // Only real subcommands, not paths or file names that follow the tool.
  const next = words[index + 1];
  if (next && /^(serve|dev|start|preview|watch|develop|functions)$/.test(next) && /^(ng|next|nuxt|astro|remix|wrangler|supabase|vercel|netlify|vite|webpack)$/.test(name)) {
    name += ` ${next}`;
  }
  if (/^python\d*(\.\d+)?$/.test(name) && words[index + 1] === '-m') name = `python -m ${words[index + 2] ?? ''}`.trim();
  return name;
}

/**
 * Where in the projects folder a server runs: { project, where } or null when outside.
 * Claude agents run in ".claude/worktrees/<name>", git worktrees often in "worktrees/<name>".
 */
export function locate(cwd, root) {
  if (!cwd) return null;
  const relative = path.relative(root, cwd);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  const [project, ...rest] = relative.split(path.sep);
  const inside = rest.join('/');
  const worktree = /(?:^|\/)(?:\.claude\/)?worktrees\/([^/]+)(?:\/(.*))?$/.exec(inside);
  if (worktree) {
    const name = worktree[1].slice(0, 12); // "agent-a827c5": enough to tell them apart
    return { project, where: `worktree ${name}${worktree[2] ? `/${worktree[2]}` : ''}` };
  }
  return { project, where: inside || 'main checkout' };
}

/**
 * The topmost process of a server: climbing from the listening process through its wrappers
 * (npm, npx, `sh -c`), stopping below the shell, terminal, editor or session that started it.
 */
export function topOf(pid, processes) {
  let top = processes.get(pid);
  if (!top) return null;
  for (const parent of ancestors(pid, processes)) {
    if (!isWrapper(parent.command)) break;
    top = parent;
  }
  return top;
}

/**
 * Orphaned: nothing but the server and its wrappers is left above it, so its top process
 * hangs directly under launchd (or its parent is gone). A server under any other program,
 * known or not (an editor, a terminal, a session), still has a home.
 */
export function isOrphaned(pid, processes) {
  const top = topOf(pid, processes);
  if (!top) return false;
  return top.ppid <= 1 || !processes.has(top.ppid);
}

/** The processes to stop for a server: its top process and everything below it. */
export function treeOf(pid, processes) {
  const top = topOf(pid, processes);
  if (!top) return [pid]; // gone from the ps snapshot: stop just the listening process
  const tree = [top.pid];
  for (let i = 0; i < tree.length; i++) {
    for (const child of processes.values()) if (child.ppid === tree[i] && !tree.includes(child.pid)) tree.push(child.pid);
  }
  return tree;
}

/**
 * The servers to show: one per process and port, with project, where, starter and age.
 * `all` also includes processes outside the projects folder (apps, databases, system).
 */
export function servers({ listeners, cwds, processes }, { root, all = false, self = process.pid }) {
  const rows = [];
  for (const listener of listeners) {
    if (listener.pid === self) continue;
    const info = processes.get(listener.pid);
    const place = locate(cwds.get(listener.pid), root);
    if (!place && !all) continue;
    const orphaned = place !== null && isOrphaned(listener.pid, processes);
    // The label: a known starter, else the program right above the server (an unknown app).
    const top = topOf(listener.pid, processes);
    const above = top && processes.get(top.ppid);
    const starter = orphaned ? null : (starterOf(listener.pid, processes) ?? (above ? describe(above.command) : null));
    rows.push({
      pid: listener.pid,
      port: listener.port,
      address: listener.address,
      project: place?.project ?? null,
      where: place?.where ?? cwds.get(listener.pid) ?? '',
      name: describe(info?.command ?? listener.command),
      started: info?.started ?? null,
      starter,
      orphaned,
    });
  }
  return rows.sort((a, b) => (a.project ?? '\uFFFF').localeCompare(b.project ?? '\uFFFF') || a.port - b.port);
}

// --- Stopping -----------------------------------------------------------------------------

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};

/** Stops the given processes: SIGTERM, then SIGKILL for whatever still runs after `grace` ms. */
export async function stop(pids, { grace = 3000 } = {}) {
  const errors = [];
  for (const pid of pids) {
    if (pid <= 1 || pid === process.pid) continue;
    try {
      process.kill(pid, 'SIGTERM');
    } catch (error) {
      if (error.code !== 'ESRCH') errors.push(`${pid}: ${error.code}`);
    }
  }
  const deadline = Date.now() + grace;
  while (Date.now() < deadline && pids.some(alive)) await new Promise((r) => setTimeout(r, 100));
  for (const pid of pids.filter(alive)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch (error) {
      if (error.code !== 'ESRCH') errors.push(`${pid}: ${error.code}`);
    }
  }
  await new Promise((r) => setTimeout(r, 100));
  const left = pids.filter(alive);
  return { ok: left.length === 0 && errors.length === 0, left, errors };
}
