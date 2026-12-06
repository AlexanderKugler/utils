#!/usr/bin/env node
// precommit: runs the pre-commit checks of a project and shows them as a live checklist.
//
//   precommit <project>           every part of the project
//   precommit <project> <part>    only one part, e.g. `precommit lern-maus web`
//   precommit .                   the project in the current folder (any path works)
//   precommit --help              usage and the list of projects
//
// How it works
//   - A project is a folder next to the utils folder (set PRECOMMIT_ROOT to look somewhere
//     else), or any folder given as a path.
//   - Its checks are worked out from its files (see lib/detect.mjs). A file in
//     projects/<name>.mjs replaces that with hand-picked parts, steps and a logo.
//   - The steps of ONE part run one after another (a later step may need an earlier one, e.g. the
//     start check needs the finished build).
//   - The parts themselves run IN PARALLEL.
//   - Most steps are npm scripts in the part's package.json.
//   - The tools' own output is hidden while running and only printed when a step fails,
//     so a passing run stays short. A live checklist shows the progress instead.
//   - Outdated dependencies are listed as a warning; they never block a commit.
//   - The duration of each passing step is compared with its last passing run, which is stored
//     in ~/.cache/precommit, so nothing is added to the project. Delete it to reset.
//   - Exit code 0 = everything passed, 1 = at least one step failed, 2 = bad argument.
//
// Layout of this file: 1. command line  2. terminal helpers  3. logo  4. step summaries
//                      5. running steps  6. live rendering  7. main flow

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectParts } from './lib/detect.mjs';
import { subFolders } from './lib/files.mjs';

// ---------------------------------------------------------------------------------------------
// 1. Command line
// ---------------------------------------------------------------------------------------------

const toolDir = path.dirname(fileURLToPath(import.meta.url));
const configDir = path.join(toolDir, 'projects');
// The folder that holds the projects: two levels up, i.e. next to the utils folder.
const root = path.resolve(process.env.PRECOMMIT_ROOT || path.join(toolDir, '..', '..'));

const configNames = readdirSync(configDir)
  .filter((file) => file.endsWith('.mjs'))
  .map((file) => file.slice(0, -'.mjs'.length));

// Case, dashes and the way umlauts are encoded do not matter: "lernmaus" finds "lern-maus".
const normalize = (name) => name.normalize('NFC').toLowerCase().replace(/[-_]/g, '');
const sameName = (a) => (b) => normalize(a) === normalize(b);

const isFolder = (dir) => statSync(dir, { throwIfNoEntry: false })?.isDirectory() ?? false;

// The folders next to the utils folder, without the utils folder itself.
const rootFolders = isFolder(root)
  ? subFolders(root).filter((dir) => dir !== path.dirname(toolDir))
  : [];

const USAGE = `Usage: precommit <project> [part]
       precommit . [part]        the project in the current folder

Projects: ${rootFolders.map((dir) => path.basename(dir)).join(', ') || `none in ${root}`}`;

/** Prints a message and exits with the "bad argument" code. */
function fail(message) {
  // writeSync, because process.exit() right after an asynchronous write to a pipe can lose it.
  writeSync(2, `${message}\n`);
  process.exit(2);
}

/** Like fail(), followed by the usage. */
const usageError = (message) => fail(`${message}\n\n${USAGE}`);

/**
 * The folder meant by the first argument: a path, the name of a folder in `root`,
 * or else a folder below the current one.
 */
function findProject(name) {
  if (name === '.' || name === '..' || name.includes('/') || name.includes(path.sep)) {
    const dir = path.resolve(name);
    return isFolder(dir) ? dir : null;
  }
  const inRoot = rootFolders.find((dir) => sameName(name)(path.basename(dir)));
  if (inRoot) return inRoot;
  const local = path.resolve(name);
  return isFolder(local) ? local : null;
}

const args = process.argv.slice(2);
if (args.includes('-h') || args.includes('--help')) {
  writeSync(1, `${USAGE}\n`);
  process.exit(0);
}
if (args.length === 0) usageError('Which project?');
if (args.length > 2) usageError('Too many arguments.');

const projectDir = findProject(args[0]);
if (!projectDir) usageError(`Unknown project "${args[0]}".`);
const projectName = path.basename(projectDir);

const configName = configNames.find(sameName(projectName));
let config;
try {
  config = configName
    ? (await import(`./projects/${configName}.mjs`)).default
    : { parts: detectParts(projectDir) };
} catch (error) {
  fail(error.message);
}
const partNames = Object.keys(config.parts);
if (partNames.length === 0) {
  fail(`Nothing to check in ${projectDir}: no npm check scripts, JavaScript or JSON files found.`);
}

const requested = args[1];
if (requested && !partNames.includes(requested)) {
  fail(
    `Unknown part "${requested}" of ${projectName}. ` +
      `Use: ${partNames.join(', ')} or nothing for all.`,
  );
}
const selected = Object.entries(config.parts).filter(([key]) => !requested || key === requested);

// ---------------------------------------------------------------------------------------------
// 2. Terminal helpers
// ---------------------------------------------------------------------------------------------

// Colour is used in a real terminal unless NO_COLOR is set. FORCE_COLOR turns it on, except for
// the values "0" and "false", which turn it off (the same rule as depscan and klartext).
const forceColor = process.env.FORCE_COLOR;
const useColor =
  forceColor !== undefined
    ? !['0', 'false'].includes(forceColor)
    : Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;

// The live checklist redraws lines in place, which only works in an interactive terminal.
// In CI or when piped, every finished step is printed as one plain line instead.
const interactive = Boolean(process.stdout.isTTY) && !process.env.CI;

// 24-bit ("true") colour is not available everywhere; without it we fall back to 256 colours.
const truecolor =
  ['truecolor', '24bit'].includes(process.env.COLORTERM ?? '') ||
  ['iTerm.app', 'WezTerm', 'vscode'].includes(process.env.TERM_PROGRAM ?? '');

/** Wraps text in an ANSI style code (e.g. '1' = bold, '31' = red), or returns it unchanged. */
const paint = (code, text) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : text);
const dim = (text) => paint('2', text);
const red = (text) => paint('31', text);
const green = (text) => paint('32', text);
const yellow = (text) => paint('33', text);
const cyan = (text) => paint('36', text);

/**
 * A coloured label: bold text on a background colour.
 * Backgrounds: 41 = red, 42 = green, 107 = white. Text is white (97) unless `foreground` is given.
 */
const bar = (text, background, foreground = '97') =>
  paint(`1;${foreground};${background}`, `  ${text}  `);

/** Nearest colour of the 256-colour palette (a 6x6x6 colour cube starting at index 16). */
const to256 = ([r, g, b]) =>
  16 + 36 * Math.round((r / 255) * 5) + 6 * Math.round((g / 255) * 5) + Math.round((b / 255) * 5);

/** Colours text with an [r, g, b] colour; `extra` adds style codes in front, e.g. '1;' for bold. */
const rgb = (color, text, extra = '') =>
  useColor
    ? `\x1b[${extra}${truecolor ? `38;2;${color.join(';')}` : `38;5;${to256(color)}`}m${text}\x1b[0m`
    : text;

/** Elapsed seconds since `start` (a Date.now() value), with one decimal. */
const seconds = (start) => ((Date.now() - start) / 1000).toFixed(1);

/** Removes colour codes, so the output of the tools can be searched with plain regexes. */
const stripAnsi = (text) => text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');

// ---------------------------------------------------------------------------------------------
// 3. Logo
// ---------------------------------------------------------------------------------------------

// With a logo in its config, a project gets three pieces of 8 rows printed side by side: the left
// animal, the title (the project's name above "PRECOMMIT") and the right animal. Without one,
// the name is printed as plain text above "PRECOMMIT".
const PRECOMMIT = [
  ' ___  ___  ___   ___   ___   __  __  __  __  ___  _____ ',
  '| _ \\| _ \\| __| / __| / _ \\ |  \\/  ||  \\/  ||_ _||_   _|',
  '|  _/|   /| _| | (__ | (_) || |\\/| || |\\/| | | |   | |  ',
  '|_|  |_|_\\|___| \\___| \\___/ |_|  |_||_|  |_||___|  |_|  ',
];

// Colours of the logo as [red, green, blue].
const WHITE = [255, 255, 255];
const GREY = [110, 110, 110];

/**
 * Colours a row of an animal. The characters in `bold` (eyes, noses) stand out,
 * the ones in `grey` (e.g. the badger's stripes) are darker.
 */
const animal = (row, { bold = '', grey = '' }) =>
  [...row]
    .map((char) => {
      if (char === ' ') return char;
      if (grey.includes(char)) return rgb(GREY, char);
      return rgb(WHITE, char, bold.includes(char) ? '1;' : '');
    })
    .join('');

/** Prints the logo: left animal, title and (if there is room) the right animal. */
function printLogo(logo) {
  if (!logo) {
    for (const row of [projectName.toUpperCase(), ...PRECOMMIT]) {
      console.log(`  ${rgb(WHITE, row, '1;')}`.trimEnd());
    }
    return;
  }
  const { title, left, right } = logo;
  const rows = [...title, ...PRECOMMIT];
  const titleWidth = Math.max(...rows.map((row) => row.length));
  // Total width: 2 indent + left + 3 gap + title + 3 gap + right. Too narrow -> leave right out.
  const needed = 2 + left.rows[0].length + 3 + titleWidth + 3 + right.rows[0].length;
  const showRight = (process.stdout.columns || 80) >= needed;

  left.rows.forEach((row, index) => {
    const text = rgb(WHITE, rows[index].padEnd(titleWidth), '1;');
    const other = showRight ? `   ${animal(right.rows[index], right)}` : '';
    console.log(`  ${animal(row, left)}   ${text}${other}`.trimEnd());
  });
}

// ---------------------------------------------------------------------------------------------
// 4. Step summaries
// ---------------------------------------------------------------------------------------------

/**
 * Turns the raw output of a successful step into the short text shown after its checkmark.
 * Returns { text } and optionally
 *   changed   list of files the step rewrote (the formatter)
 *   outdated  packages with a newer version
 *   held      packages with a newer version that is held back on purpose
 *   unknown   true when the check could not run
 * The regexes depend on the tools' output; when it does not match, a generic text is used.
 * Steps whose tool prints nothing useful set a fixed `text` in their config instead.
 */
const SUMMARIES = {
  // Prettier prints "file 3ms" for a file it rewrote and "file 3ms (unchanged)" for the others.
  format: (output) => {
    const changed = stripAnsi(output)
      .split('\n')
      .map((line) => line.trim().match(/^(\S+) \d+ms$/)?.[1])
      .filter(Boolean);
    return changed.length === 0
      ? { text: 'all files formatted' }
      : { text: `${changed.length} file(s) reformatted`, changed };
  },
  // oxlint prints either a total ("Found 2 warnings and 0 errors.") or, in a pipe, only one line
  // per finding ("file:1:2: warning rule: ...").
  // ESLint prints "✖ 5 problems (0 errors, 5 warnings)" and rows like "  3:1  warning  ...".
  // Output that matches neither tool is not claimed to be clean: then it just says "passed".
  lint: (output) => {
    const plain = stripAnsi(output);
    const total = plain.match(/Found (\d+) warnings? and (\d+) errors?/);
    if (total) return { text: `${total[1]} warnings, ${total[2]} errors` };
    const eslint = plain.match(/(\d+) problems? \((\d+) errors?, (\d+) warnings?\)/);
    if (eslint) return { text: `${eslint[3]} warnings, ${eslint[2]} errors` };
    const warnings =
      (plain.match(/:\d+:\d+: warning /g)?.length ?? 0) + (plain.match(/^\s+\d+:\d+\s+warning\s/gm)?.length ?? 0);
    if (warnings) return { text: `${warnings} warnings` };
    return { text: plain.trim() === '' ? 'no issues' : 'passed' };
  },
  // The script's own first line is the message, e.g. "65 messages in sync (en, de)".
  firstLine: (output) => ({ text: stripAnsi(output).trim().split('\n')[0] }),
  // JSON of `npm outdated`: { <package>: info | info[] (one per workspace) }
  outdated: (output) => {
    let report;
    try {
      report = JSON.parse(output.slice(output.indexOf('{')));
    } catch {
      return { text: 'could not check (offline?)', unknown: true };
    }
    if (report.error) return { text: 'could not check (offline?)', unknown: true };
    // A package used by several workspaces comes as a list; each installed version counts once
    const found = new Map();
    for (const [name, info] of Object.entries(report)) {
      for (const { current = 'missing', wanted, latest } of [info].flat()) {
        const major = Number.parseInt(latest, 10) > Number.parseInt(current, 10);
        const held = current === wanted ? config.heldBack?.[name] : undefined;
        found.set(`${name} ${current}`, { name, current, wanted, latest, major, held });
      }
    }
    const held = [...found.values()].filter((p) => p.held);
    const open = [...found.values()].filter((p) => !p.held);
    const note = held.length ? ` · ${held.length} held back` : '';
    if (open.length === 0) return { text: `up to date${note}`, held };
    const majors = open.filter((p) => p.major).length;
    return { text: `${open.length} outdated (${majors} major)${note}`, outdated: open, held };
  },
  // Vitest prints "Tests  18 passed (18)"; with coverage there is also an "All files | 92.5 |" row.
  tests: (output) => {
    const plain = stripAnsi(output);
    const tests = plain.match(/Tests\s+(.+?)\s+\(\d+\)/)?.[1] ?? 'passed';
    const coverage = plain.match(/All files\s*\|\s*([\d.]+)/)?.[1];
    return { text: coverage ? `${tests} · ${coverage}% coverage` : tests };
  },
};

// ---------------------------------------------------------------------------------------------
// 5. Running steps
// ---------------------------------------------------------------------------------------------

/**
 * The duration of the last passing run of every step: { <part>: { <step name>: { seconds } } }.
 * One file per project folder. A missing or unreadable file simply means "no history yet".
 */
const HISTORY_DIR = path.join(homedir(), '.cache', 'precommit');
const folderId = createHash('sha1').update(projectDir).digest('hex').slice(0, 8);
const HISTORY_FILE = path.join(HISTORY_DIR, `${projectName}-${folderId}.json`);
function readHistory() {
  try {
    return JSON.parse(readFileSync(HISTORY_FILE, 'utf8'));
  } catch {
    return {};
  }
}
const history = readHistory();

/**
 * Runs a step with npm in its part's folder and collects everything it prints.
 * Never rejects: if the process cannot even be started, that is reported as a failed step.
 */
function run(folder, step) {
  const extra = step.args ?? [];
  const npmArgs = step.script
    ? ['run', '--silent', step.script, ...(extra.length ? ['--', ...extra] : [])]
    : extra;
  return new Promise((resolve) => {
    const child = spawn(step.command ?? 'npm', step.command ? extra : npmArgs, {
      cwd: path.join(projectDir, folder),
      // Ask the tools for colour, so a failing step's output is readable when we print it.
      // The dependency report is parsed as JSON, so it stays uncoloured.
      env: {
        ...step.env,
        ...process.env,
        ...(useColor && step.script ? { FORCE_COLOR: '1' } : {}),
      },
      // No input, so that no tool can sit there waiting for an answer.
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32' && !step.command,
      // A hanging registry must not block the commit forever
      timeout: step.script ? 0 : 60_000,
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', (error) => resolve({ ok: false, output: String(error) }));
    // A step killed by the timeout closes with code null and the signal that stopped it.
    child.on('close', (code, signal) =>
      resolve({ ok: (step.okCodes ?? [0]).includes(code), output, timedOut: code === null && signal !== null }),
    );
  });
}

/**
 * The mutable state of the whole run; the renderer reads it, runPart() updates it.
 * A step's status goes: pending -> running -> done | failed, or -> skipped when an earlier step
 * of the same part failed.
 */
const state = selected.map(([key, part]) => ({
  key,
  folder: part.folder,
  failedStep: null,
  steps: part.steps.map((step) => ({ ...step, status: 'pending', time: '', result: null })),
}));

/** Runs the steps of one part in order and stops at the first failure. */
async function runPart(part) {
  for (const [index, step] of part.steps.entries()) {
    step.status = 'running';
    step.start = Date.now();
    const { ok, output, timedOut } = await run(part.folder, step);
    step.seconds = (Date.now() - step.start) / 1000;
    step.time = `${step.seconds.toFixed(1)}s`;
    step.previous = history[part.key]?.[step.name];
    step.output = output;

    if (ok) {
      step.status = 'done';
      step.result = step.summary ? SUMMARIES[step.summary](output) : { text: step.text };
      logFinishedStep(part, step);
      continue;
    }

    // The dependency report is a warning, never a reason to block the commit: if it could not
    // run (offline, timeout), it is shown in yellow like any other "could not check".
    if (step.summary === 'outdated') {
      step.status = 'done';
      step.result = { text: timedOut ? 'could not check (timeout)' : 'could not check', unknown: true };
      logFinishedStep(part, step);
      continue;
    }

    step.status = 'failed';
    part.failedStep = step;
    // The later steps would run on broken code, so they are skipped.
    part.steps.slice(index + 1).forEach((rest) => (rest.status = 'skipped'));
    logFinishedStep(part, step);
    return;
  }
}

/** Non-interactive mode has no live view, so each finished step is printed as one line. */
function logFinishedStep(part, step) {
  if (!interactive) {
    console.log(`${dim(part.key.padEnd(keyWidth))}${stepLine(step)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// 6. Live rendering
// ---------------------------------------------------------------------------------------------

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']; // spinner
let frame = 0; // index of the current spinner frame, advanced on every redraw

// Longest step name, so that the columns of all parts line up.
const nameWidth = Math.max(...state.flatMap((part) => part.steps.map((s) => s.name.length)));

// Width of the part names in the non-interactive output.
const keyWidth = Math.max(8, ...state.map((part) => part.key.length + 1));

// Characters of the progress bar: a slightly heavier line for the done part, a thin one for the rest.
// For a much thicker bar try '█' / '░'.
const BAR_FILLED = '━';
const BAR_EMPTY = '─';

/**
 * A 10-cell progress line: the finished part in colour (green, or red when `failed`), the rest dimmed.
 */
const progressBar = (done, total, failed) => {
  const cells = 10;
  const filled = Math.round((done / total) * cells);
  // The filled part is green (red once a step failed); only the empty part is dimmed.
  const fill = (failed ? red : green)(BAR_FILLED.repeat(filled));
  return fill + dim(BAR_EMPTY.repeat(cells - filled));
};

/** The line of a finished step: mark, name, duration and result text. */
const resultLine = (mark, step, text) =>
  `  ${mark} ${step.name.padEnd(nameWidth)}  ${dim(step.time.padStart(5))}  ${durationChange(step)}  ${text}`;

const CHANGE_WIDTH = 6; // room for "+12.3s"

/**
 * How much longer or shorter the step took than in its last passing run, e.g. "+0.4s"
 * ("=" when it is within 0.05s).
 * Dim normally; yellow when it got clearly slower (at least 1s and at least 50% longer).
 * Blank (but as wide as the column) when there is nothing to compare with.
 */
function durationChange(step) {
  if (!step.previous) {
    return ' '.repeat(CHANGE_WIDTH);
  }
  const diff = step.seconds - step.previous.seconds;
  if (Math.abs(diff) < 0.05) {
    return dim('='.padStart(CHANGE_WIDTH)); // no visible change; avoids "-0.0s"
  }
  const text = `${diff >= 0 ? '+' : '-'}${Math.abs(diff).toFixed(1)}s`.padStart(CHANGE_WIDTH);
  const clearlySlower = diff >= 1 && diff / step.previous.seconds >= 0.5;
  return clearlySlower ? yellow(text) : dim(text);
}

/** One line of the checklist, depending on the step's status. */
function stepLine(step) {
  switch (step.status) {
    case 'running': {
      const spinner = cyan(FRAMES[frame % FRAMES.length]);
      const elapsed = dim(`${seconds(step.start)}s`.padStart(5));
      return `  ${spinner} ${step.name.padEnd(nameWidth)}  ${elapsed}`;
    }
    case 'done': {
      // Yellow: worth a look (outdated packages, rewritten files), but not a failure.
      const warning = step.result.outdated || step.result.unknown;
      return resultLine(
        warning ? yellow('!') : green('✔'),
        step,
        warning || step.result.changed ? yellow(step.result.text) : step.result.text,
      );
    }
    case 'failed':
      return resultLine(red('✘'), step, red('failed'));
    case 'skipped':
      return dim(`  –  ${step.name} (skipped)`);
    default: // pending
      return dim(`  ·  ${step.name}`);
  }
}

/** All lines of the checklist: per part a header with progress bar, its steps and a blank line. */
function renderLines() {
  return state.flatMap((part) => {
    const done = part.steps.filter((step) => step.status === 'done').length;
    const total = part.steps.length;
    const title = bar(`▶ ${part.key.toUpperCase()}`, 107, '30'); // black on white
    const progress = `${progressBar(done, total, part.failedStep)} ${done}/${total}`;
    const header = `${title} ${progress}`;
    return [header, ...part.steps.map(stepLine), ''];
  });
}

/**
 * Redraws the checklist in place: move the cursor up over the previous drawing, then overwrite
 * every line. The number of lines never changes, which keeps this simple.
 */
/**
 * Cuts a line to `columns` visible characters; colour codes take no room and are kept.
 * A line that wrapped would take two rows, and moving the cursor up by the number of lines
 * would then leave old copies of the checklist behind.
 */
function fitWidth(line, columns) {
  if (stripAnsi(line).length < columns) return line;
  let out = '';
  let visible = 0;
  for (let i = 0; i < line.length; ) {
    const code = /^\x1b\[[0-9;]*[A-Za-z]/.exec(line.slice(i));
    if (code) {
      out += code[0];
      i += code[0].length;
      continue;
    }
    const char = String.fromCodePoint(line.codePointAt(i));
    if (visible + 1 >= columns) break; // keep the last column free, some terminals wrap there
    out += char;
    visible++;
    i += char.length;
  }
  return `${out}\x1b[0m`;
}

let drawnLines = 0;
function draw() {
  const columns = process.stdout.columns || 80;
  const lines = renderLines().map((line) => fitWidth(line, columns));
  if (drawnLines > 0) {
    process.stdout.write(`\x1b[${drawnLines}A`);
  }
  process.stdout.write(lines.map((line) => `\x1b[2K${line}\n`).join(''));
  drawnLines = lines.length;
  frame++;
}

// ---------------------------------------------------------------------------------------------
// 7. Main flow
// ---------------------------------------------------------------------------------------------

console.log('');
printLogo(config.logo);
console.log('');

const startAll = Date.now();
let timer;
if (interactive) {
  // Hide the cursor while the checklist is animated, and always bring it back.
  process.stdout.write('\x1b[?25l');
  process.on('exit', () => process.stdout.write('\x1b[?25h'));
  draw();
  timer = setInterval(draw, 80); // spinner + running time
}

// All parts run at the same time; this resolves when every step has finished or failed.
await Promise.all(state.map(runPart));

if (interactive) {
  clearInterval(timer);
  draw(); // final state of the checklist
}

// Remember the steps that passed, so the next run can compare with them. Steps that failed or
// were skipped keep their old entry; parts that were not run are left untouched.
for (const part of state) {
  for (const step of part.steps.filter((s) => s.status === 'done')) {
    history[part.key] ??= {};
    history[part.key][step.name] = { seconds: Number(step.seconds.toFixed(2)) };
  }
}
try {
  mkdirSync(HISTORY_DIR, { recursive: true });
  writeFileSync(HISTORY_FILE, `${JSON.stringify(history, null, 2)}\n`);
} catch (error) {
  console.log(dim(`  Durations not saved: ${error.message}`));
}

// Details that would make the live view jump around are shown once everything is done.

// Files the formatter rewrote: they have to be added to the commit again.
for (const part of state) {
  const changed = part.steps.flatMap((step) => step.result?.changed ?? []);
  if (changed.length > 0) {
    console.log(yellow(`  ${part.key}: reformatted files - remember to git add them`));
    changed.forEach((file) => console.log(dim(`    · ${file}`)));
    console.log('');
  }
}

// Outdated packages, major jumps first. "wanted" is what `npm update` would install.
const outdated = state.flatMap((p) => p.steps.flatMap((step) => step.result?.outdated ?? []));
if (outdated.length > 0) {
  const width = Math.max(...outdated.map((p) => p.name.length));
  console.log(yellow('  Outdated dependencies (not blocking)'));
  for (const p of outdated.sort((a, b) => b.major - a.major || a.name.localeCompare(b.name))) {
    const major = p.major ? red('  major') : '';
    const wanted = p.wanted !== p.latest ? dim(`  (in range: ${p.wanted})`) : '';
    console.log(
      `    · ${p.name.padEnd(width)}  ${dim(p.current.padStart(8))} → ${p.latest}${major}${wanted}`,
    );
  }
  console.log(dim('    "npm update" installs the versions inside the allowed ranges.'));
  console.log('');
}

const held = state.flatMap((p) => p.steps.flatMap((step) => step.result?.held ?? []));
if (held.length > 0) {
  console.log(dim('  Held back on purpose'));
  for (const p of held) console.log(dim(`    · ${p.name} ${p.latest}: ${p.held}`));
  console.log('');
}

// The full output of every failed step, so you can see what to fix.
const failures = state.filter((part) => part.failedStep);
for (const part of failures) {
  const step = part.failedStep;
  const title = `OUTPUT OF ${part.key.toUpperCase()} › ${step.name.toUpperCase()}`;
  console.log(`${bar(title, 41)}\n`);
  step.output
    .replace(/\s+$/, '')
    .split('\n')
    .forEach((row) => console.log(`  ${red('│')} ${row}`));
  console.log('');
}

// One final verdict line at the very bottom, where the eye ends up.
if (failures.length === 0) {
  console.log(bar(`ALL CHECKS PASSED  (${seconds(startAll)}s) - ready to commit`, 42));
} else {
  const names = failures.map((part) => `${part.key} › ${part.failedStep.name}`);
  console.log(bar(`FAILED: ${names.join(', ')}`, 41));
  console.log(`  Fix it and run "precommit ${args.join(' ')}" again.`);
}
console.log('');
// exitCode instead of exit(): the output above may still be on its way through a pipe.
process.exitCode = failures.length === 0 ? 0 : 1;
