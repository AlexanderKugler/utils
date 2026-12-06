// Works out what `dev` starts: which project is meant, which parts it has (one app, or a
// frontend and a backend), and for each part the npm script, the tool behind it, its usual
// port and how to hand it another port.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const isFolder = (dir) => statSync(dir, { throwIfNoEntry: false })?.isDirectory() ?? false;
const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/** Same matching as precommit and ports: case, dashes and umlaut encoding don't matter. */
export const normalize = (name) => name.normalize('NFC').toLowerCase().replace(/[-_]/g, '');

const SKIP = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.claude', '.angular', '.next', '.nuxt']);

const subFolders = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !SKIP.has(entry.name) && !entry.name.startsWith('.'))
    .map((entry) => path.join(dir, entry.name));

/** The projects: the folders in the root, and the folders inside root/archive. */
export function listProjects(root) {
  if (!isFolder(root)) return [];
  const projects = [];
  for (const dir of subFolders(root)) {
    const name = path.basename(dir);
    if (name === 'utils') continue;
    if (name === 'archive') projects.push(...subFolders(dir));
    else projects.push(dir);
  }
  return projects;
}

/**
 * The project folder meant by `name` (a path, a project name, or "archive/<name>"), or for no
 * name the project the current folder is in. Returns null when nothing matches.
 */
export function findProject(name, { root, cwd = process.cwd() }) {
  const projects = listProjects(root);
  if (!name) {
    // The project that contains the current folder (also from inside apps/web or a part).
    const inside = projects.filter((dir) => cwd === dir || cwd.startsWith(dir + path.sep));
    if (inside.length) return inside.sort((a, b) => b.length - a.length)[0];
    return startable(cwd) ? cwd : null;
  }
  if (name === '.' || name.startsWith('./') || name.startsWith('../') || path.isAbsolute(name)) {
    const dir = path.resolve(cwd, name);
    return isFolder(dir) ? dir : null;
  }
  const wanted = normalize(name.replace(/^archive\//, ''));
  const matches = projects.filter((dir) => normalize(path.basename(dir)) === wanted);
  // Active projects win over archived ones with the same name.
  const active = matches.find((dir) => path.dirname(dir) === root);
  if (active && !name.startsWith('archive/')) return active;
  return matches.find((dir) => !name.startsWith('archive/') || path.basename(path.dirname(dir)) === 'archive') ?? null;
}

// --- Tools ---------------------------------------------------------------------------------

/**
 * What a script runs and how to give it a port. `flag(port)` returns the arguments to append;
 * tools without a port option get the PORT variable instead (NestJS, Express, …).
 * `web` marks tools whose page is opened in the browser.
 */
const TOOLS = [
  { name: 'vite', test: /\bvite\b(?! build)/, port: 5173, flag: (p) => ['--port', String(p), '--strictPort'], web: true },
  { name: 'ng serve', test: /\bng\s+serve\b/, port: 4200, flag: (p) => ['--port', String(p)], web: true },
  { name: 'next dev', test: /\bnext\s+(dev|start)\b/, port: 3000, flag: (p) => ['-p', String(p)], web: true },
  { name: 'nuxt dev', test: /\bnuxt\s+dev\b/, port: 3000, flag: (p) => ['--port', String(p)], web: true },
  { name: 'astro dev', test: /\bastro\s+dev\b/, port: 4321, flag: (p) => ['--port', String(p)], web: true },
  { name: 'react-scripts', test: /\breact-scripts\s+start\b/, port: 3000, env: true, web: true },
  { name: 'nest start', test: /\bnest\s+start\b/, port: 3000, env: true, web: false },
  // Several commands at once: they pick their own ports, dev only watches for them.
  { name: 'concurrently', test: /\b(concurrently|npm-run-all|run-p|turbo)\b/, port: null, composite: true, web: true },
];
const FALLBACK = { name: 'node', port: 3000, env: true, web: true };

export function toolOf(script) {
  return TOOLS.find((tool) => tool.test.test(script)) ?? { ...FALLBACK, name: script.split(/\s+/)[0] || 'node' };
}

/** A port written into the script itself ("vite --port 5611"), which dev then keeps. */
export function fixedPort(script) {
  const match = /(?:--port[=\s]|-p\s)(\d{2,5})\b/.exec(script);
  return match ? Number(match[1]) : null;
}

/** The script to start in a package.json: dev, else start, else serve. */
const SCRIPT_ORDER = ['dev', 'start', 'serve'];
function scriptOf(pkg) {
  const name = SCRIPT_ORDER.find((key) => pkg?.scripts?.[key]);
  return name ? { script: name, command: pkg.scripts[name] } : null;
}

/** One part of a project: a folder with a start script, or a static site. */
function partFor(folder, key) {
  const found = scriptOf(readJson(path.join(folder, 'package.json')));
  if (!found) return null;
  const tool = toolOf(found.command);
  const fixed = fixedPort(found.command);
  return {
    key,
    folder,
    script: found.script,
    command: found.command,
    tool: tool.name,
    web: tool.web,
    composite: Boolean(tool.composite),
    // A port in the script itself is kept; otherwise the tool's usual one, if it has one.
    port: fixed ?? tool.port,
    portFixed: fixed !== null,
    portArgs: fixed === null && tool.flag ? tool.flag : null,
    portEnv: fixed === null && Boolean(tool.env),
    hasModules: existsSync(path.join(folder, 'node_modules')),
  };
}

/** Where a static site's index.html is: the project folder, public/, dist/ or build/. */
export function staticFolder(dir) {
  for (const sub of ['', 'public', 'dist', 'build', 'site']) {
    if (existsSync(path.join(dir, sub, 'index.html'))) return path.join(dir, sub);
  }
  return null;
}

/** Whether `dev` can start anything in a folder. */
export const startable = (dir) => partsOf(dir).length > 0;

/**
 * The parts of a project:
 *   - a start script in the project folder: one part (it may itself start several things)
 *   - otherwise every subfolder (two levels deep) with a start script, e.g. frontend + backend
 *   - otherwise a static site with an index.html, served by dev itself
 */
export function partsOf(dir) {
  if (!isFolder(dir)) return [];
  const main = partFor(dir, path.basename(dir));
  if (main) return [main];

  const parts = [];
  for (const sub of subFolders(dir)) {
    const part = partFor(sub, path.basename(sub));
    if (part) {
      parts.push(part);
      continue;
    }
    for (const deeper of subFolders(sub)) {
      const nested = partFor(deeper, path.basename(deeper));
      if (nested) parts.push(nested);
    }
  }
  if (parts.length) return parts.sort((a, b) => Number(b.web) - Number(a.web) || a.key.localeCompare(b.key));

  const site = staticFolder(dir);
  if (site) {
    return [{ key: path.basename(dir), folder: site, static: true, tool: 'static', web: true, port: 8080, hasModules: true }];
  }
  return [];
}
