#!/usr/bin/env node
"use strict";

// depscan: scans the package-lock.json of one or more npm projects for known
// vulnerabilities using `npm audit` and prints a readable report.
//
// The file is organized top to bottom as the data flows:
//   1. command line        parseArgs
//   2. project discovery   resolveTargets, findProjects
//   3. npm audit           runAudit, parseAuditOutput
//   4. report model        buildReport, filterReport, summarizeFixes
//   5. terminal output     renderSingle, renderMulti and their parts
//   6. JSON and Markdown   toJson, renderMarkdown
//   7. main

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

// Kept in sync with package.json by a test, so depscan.js also works on its own.
const VERSION = "1.2.0";

const EXIT = {
  OK: 0,
  FINDINGS: 1,
  NO_LOCKFILE: 2,
  NPM_ERROR: 3,
  WRITE_ERROR: 4,
};

const SEVERITIES = ["critical", "high", "moderate", "low", "info"];

const DEFAULT_WIDTH = 120;
const DEFAULT_DEPTH = 3;
const DEFAULT_TIMEOUT = 120;
const CONCURRENCY = 4;

const USAGE = `Usage: depscan [options] [directory...]

Scans npm projects for known vulnerabilities based on their package-lock.json.
Without a directory, the current directory is scanned. A directory without a
package-lock.json is searched for projects in its subfolders, so
\`depscan ~/projects\` scans every project in that folder.

Options:
  --min-severity <level>  Only show findings at or above this level
                          (critical, high, moderate, low, info)
  --json                  Print machine-readable JSON instead of tables
  --out <file.md>         Also write the report as a Markdown file
  --depth <n>             How many folder levels to search for projects (default: 3)
  --timeout <seconds>     Stop npm audit for a project after this long (default: 120)
  -h, --help              Show this help
  -v, --version           Show the version

Exit codes:
  0  no known vulnerabilities (at or above --min-severity)
  1  vulnerabilities found
  2  no package-lock.json found, or invalid usage
  3  npm could not be run, timed out or returned unreadable output
  4  the --out file could not be written
With several projects, the highest exit code wins.`;

class DepscanError extends Error {
  constructor(message, exitCode, { fatal = false } = {}) {
    super(message);
    this.exitCode = exitCode;
    // A fatal error stops the whole run instead of failing a single project.
    this.fatal = fatal;
  }
}

// ---------------------------------------------------------------------------
// 1. Command line
// ---------------------------------------------------------------------------

function usageError(message) {
  return new DepscanError(`${message}\n\n${USAGE}`, EXIT.NO_LOCKFILE);
}

function parseSeverity(value) {
  const level = value.toLowerCase();
  if (!SEVERITIES.includes(level)) {
    throw usageError(
      `Invalid severity "${level}". Use one of: ${SEVERITIES.join(", ")}.`,
    );
  }
  return level;
}

function parseDepth(value) {
  const depth = Number(value);
  if (!Number.isInteger(depth) || depth < 1) {
    throw usageError(
      `Invalid depth "${value}". Use a whole number of 1 or more.`,
    );
  }
  return depth;
}

function parseTimeout(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw usageError(
      `Invalid timeout "${value}". Use a number of seconds greater than 0.`,
    );
  }
  return seconds;
}

function parseArgs(argv) {
  const args = {
    dirs: [],
    minSeverity: null,
    json: false,
    out: null,
    depth: DEFAULT_DEPTH,
    timeout: DEFAULT_TIMEOUT,
  };

  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let value;
    if (arg.startsWith("--") && arg.includes("=")) {
      value = arg.slice(arg.indexOf("=") + 1);
      arg = arg.slice(0, arg.indexOf("="));
    }
    const takeValue = () => {
      if (value !== undefined) return value;
      if (i + 1 >= argv.length) throw usageError(`Missing value for ${arg}`);
      return argv[++i];
    };
    const noValue = () => {
      if (value !== undefined) throw usageError(`${arg} does not take a value`);
    };

    switch (arg) {
      case "-h":
      case "--help":
        return { help: true };
      case "-v":
      case "--version":
        return { version: true };
      case "--json":
        noValue();
        args.json = true;
        break;
      case "--min-severity":
        args.minSeverity = parseSeverity(takeValue());
        break;
      case "--out":
        args.out = path.resolve(takeValue());
        break;
      case "--depth":
        args.depth = parseDepth(takeValue());
        break;
      case "--timeout":
        args.timeout = parseTimeout(takeValue());
        break;
      default:
        if (arg.startsWith("-")) throw usageError(`Unknown option: ${arg}`);
        args.dirs.push(arg);
    }
  }

  if (args.dirs.length === 0) args.dirs.push(".");
  args.dirs = [...new Set(args.dirs.map((dir) => path.resolve(dir)))];
  return args;
}

// ---------------------------------------------------------------------------
// 2. Project discovery
// ---------------------------------------------------------------------------

function hasLockfile(dir) {
  return fs.existsSync(path.join(dir, "package-lock.json"));
}

function isDirectory(dir) {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function subfolders(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter(
      (entry) =>
        entry.isDirectory() &&
        entry.name !== "node_modules" &&
        !entry.name.startsWith("."),
    )
    .map((entry) => path.join(dir, entry.name))
    .sort((a, b) => a.localeCompare(b));
}

// Finds npm projects below `root`. A folder with a lockfile is a project and
// is not searched further; node_modules and hidden folders are ignored.
// `skipped` counts the direct subfolders that contain no project at all.
function findProjects(root, depth) {
  const walk = (dir, level) => {
    if (hasLockfile(dir)) return [dir];
    return level < depth
      ? subfolders(dir).flatMap((child) => walk(child, level + 1))
      : [];
  };
  const projects = [];
  let skipped = 0;
  for (const child of subfolders(root)) {
    const found = walk(child, 1);
    if (found.length === 0) skipped++;
    projects.push(...found);
  }
  return { projects, skipped };
}

// Turns the directories from the command line into scan targets. A target
// either has a `dir` to scan or carries the `error` that prevents it.
function resolveTargets(dirs, depth) {
  const targets = [];
  let skipped = 0;
  let discovered = false;

  for (const dir of dirs) {
    if (!isDirectory(dir)) {
      targets.push({
        dir,
        error: new DepscanError(
          `Directory not found: ${dir}`,
          EXIT.NO_LOCKFILE,
        ),
      });
      continue;
    }
    if (hasLockfile(dir)) {
      targets.push({ dir });
      continue;
    }
    const found = findProjects(dir, depth);
    if (found.projects.length === 0) {
      const message =
        `No package-lock.json found in ${dir} or its subfolders.\n` +
        "depscan only supports npm projects. Create a lockfile with `npm install --package-lock-only`.";
      targets.push({ dir, error: new DepscanError(message, EXIT.NO_LOCKFILE) });
      continue;
    }
    discovered = true;
    skipped += found.skipped;
    // With several folders on the command line, names start with the folder,
    // so kunde-a/api and kunde-b/api stay apart.
    const base = dirs.length > 1 ? path.dirname(dir) : dir;
    targets.push(
      ...found.projects.map((project) => ({
        dir: project,
        name: path.relative(base, project),
      })),
    );
  }

  // The first mention of a directory wins, so a project that is also found
  // in a folder given before it keeps its short name.
  const seen = new Set();
  const unique = [];
  for (const target of targets) {
    if (seen.has(target.dir)) continue;
    seen.add(target.dir);
    unique.push(target);
  }

  // Names must tell projects apart; where they do not, the path does.
  const nameCounts = new Map();
  for (const target of unique) {
    const name = targetName(target);
    nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
  }
  const named = unique.map((target) =>
    nameCounts.get(targetName(target)) > 1
      ? { ...target, name: displayPath(target.dir) }
      : target,
  );
  return { targets: named, skipped, multi: named.length > 1 || discovered };
}

// ---------------------------------------------------------------------------
// 3. npm audit
// ---------------------------------------------------------------------------

function runAudit(dir, timeout) {
  return new Promise((resolve, reject) => {
    // npm is looked up on PATH on purpose: it must be the user's own npm
    // (and the tests replace it with a stub this way). On Windows npm is
    // npm.cmd, which only a shell can start; the arguments are fixed, so the
    // shell never sees user input.
    const args = ["audit", "--package-lock-only", "--json"];
    const shell = process.platform === "win32";
    const child = spawn("npm", args, { cwd: dir, shell }); // NOSONAR
    let stdout = "";
    let stderr = "";
    // npm audit waits for the registry without a limit of its own, which
    // would hang depscan (and CI jobs) on a broken network or proxy.
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeout * 1000);
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.on("error", (err) => {
      clearTimeout(timer);
      if (err.code === "ENOENT") {
        const message =
          "Could not start npm. Make sure Node.js and npm are installed and on your PATH.";
        reject(new DepscanError(message, EXIT.NPM_ERROR, { fatal: true }));
      } else {
        reject(
          new DepscanError(`Could not run npm: ${err.message}`, EXIT.NPM_ERROR),
        );
      }
    });
    child.on("close", (status) => {
      clearTimeout(timer);
      if (timedOut) {
        const message = `npm audit did not finish within ${timeout}s and was stopped. Use --timeout to allow more time.`;
        reject(new DepscanError(message, EXIT.NPM_ERROR));
        return;
      }
      try {
        resolve(parseAuditOutput(stdout, stderr, status));
      } catch (err) {
        reject(err);
      }
    });
  });
}

function parseAuditOutput(stdout, stderr, status) {
  // npm audit exits with 1 when it finds vulnerabilities, so the exit status
  // says nothing about whether the run worked. The JSON output does.
  let data;
  try {
    data = JSON.parse(stdout);
  } catch {
    const tail = stderr.trim().split("\n").slice(-5).join("\n");
    const details = tail ? `\n${tail}` : "";
    throw new DepscanError(
      `npm audit did not return valid JSON (exit status ${status}).${details}`,
      EXIT.NPM_ERROR,
    );
  }

  if (data?.error) {
    const { code, summary, detail } = data.error;
    const message = [summary || code || "unknown error", detail]
      .filter(Boolean)
      .join("\n");
    throw new DepscanError(`npm audit failed: ${message}`, EXIT.NPM_ERROR);
  }
  if (
    typeof data?.vulnerabilities !== "object" ||
    data.vulnerabilities === null
  ) {
    throw new DepscanError(
      "npm audit returned an unexpected format (npm 7 or newer is required).",
      EXIT.NPM_ERROR,
    );
  }
  return data;
}

function readLockfile(dir) {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(dir, "package-lock.json"), "utf8"),
    );
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 4. Report model
// ---------------------------------------------------------------------------

function severityRank(severity) {
  const rank = SEVERITIES.indexOf(severity);
  return rank === -1 ? SEVERITIES.length : rank;
}

// npm's output is not under depscan's control, so its fields are checked
// once here: text that is missing or not a string becomes null, and an
// unknown severity counts as the lowest one, instead of breaking the report.
function text(value) {
  return typeof value === "string" && value !== "" ? value : null;
}

function normalizeSeverity(value) {
  return SEVERITIES.includes(value) ? value : "info";
}

function normalizeAdvisory(entry) {
  return {
    source: entry.source,
    title: text(entry.title),
    url: text(entry.url),
    severity: normalizeSeverity(entry.severity),
    range: text(entry.range),
  };
}

// npm sometimes lists the same advisory several times for one package
// (e.g. undici), once per affected version range. Keep one per URL.
function dedupeAdvisories(via) {
  const byKey = new Map();
  for (const raw of via) {
    if (!raw || typeof raw !== "object") continue;
    const entry = normalizeAdvisory(raw);
    const key = entry.url || String(entry.source || entry.title);
    const existing = byKey.get(key);
    if (
      !existing ||
      severityRank(entry.severity) < severityRank(existing.severity)
    ) {
      byKey.set(key, entry);
    }
  }
  return [...byKey.values()].sort(
    (a, b) => severityRank(a.severity) - severityRank(b.severity),
  );
}

// What it takes to fix a finding: `npm audit fix` ('auto'), a breaking update
// of `target` ('major'), or nothing yet ('none').
function classifyFix(fixAvailable) {
  if (fixAvailable === true) return { kind: "auto" };
  if (fixAvailable && typeof fixAvailable === "object") {
    if (!fixAvailable.isSemVerMajor) return { kind: "auto" };
    const { name, version } = fixAvailable;
    return { kind: "major", name, version, target: `${name}@${version}` };
  }
  return { kind: "none" };
}

function describeFix(fix) {
  if (fix.kind === "auto") return "npm audit fix";
  if (fix.kind === "major") return `${fix.target} (major)`;
  return "no fix available";
}

// The versions of a vulnerable package that the lockfile actually installs.
// Only lockfile v2/v3 has the flat `packages` map; for v1 this returns [].
function installedVersions(lock, nodes) {
  const packages = lock?.packages;
  if (!packages) return [];
  const versions = nodes
    .map((node) => text(packages[node]?.version))
    .filter(Boolean);
  return [...new Set(versions)].sort((a, b) =>
    a.localeCompare(b, "en", { numeric: true }),
  );
}

function countDependencies(metadata) {
  const deps = metadata?.dependencies;
  if (typeof deps === "number") return deps;
  if (typeof deps?.total === "number") return deps.total;
  return null;
}

// The packages with their own advisories that make `finding` vulnerable,
// following "via" chains through packages that are only affected themselves
// (e.g. @angular/cli -> pacote). Empty for packages with own advisories.
function rootCauses(finding, byName) {
  if (finding.advisories.length > 0) return [];
  const causes = new Set();
  const seen = new Set();
  const visit = (name) => {
    if (seen.has(name)) return;
    seen.add(name);
    const dependency = byName.get(name);
    if (!dependency || dependency.advisories.length > 0) causes.add(name);
    else dependency.viaPackages.forEach(visit);
  };
  finding.viaPackages.forEach(visit);
  return [...causes].sort((a, b) => a.localeCompare(b));
}

// One finding per vulnerable package, sorted by severity and then by name.
function buildReport(data, lock) {
  const entries = Object.entries(data.vulnerabilities).filter(
    ([, vuln]) => vuln && typeof vuln === "object",
  );
  const findings = entries.map(([key, vuln]) => {
    const via = Array.isArray(vuln.via) ? vuln.via : [];
    const nodes = Array.isArray(vuln.nodes) ? vuln.nodes : [];
    const advisories = dedupeAdvisories(via);
    return {
      name: text(vuln.name) || key,
      // Without a valid severity of its own, the worst advisory decides.
      severity: SEVERITIES.includes(vuln.severity)
        ? vuln.severity
        : advisories[0]?.severity || "info",
      range: text(vuln.range) || "-",
      direct: Boolean(vuln.isDirect),
      advisories,
      viaPackages: [
        ...new Set(via.filter((entry) => typeof entry === "string")),
      ],
      fixAvailable: vuln.fixAvailable ?? false,
      fix: classifyFix(vuln.fixAvailable),
      installed: installedVersions(lock, nodes),
    };
  });

  const byName = new Map(findings.map((finding) => [finding.name, finding]));
  for (const finding of findings) finding.causes = rootCauses(finding, byName);

  findings.sort(
    (a, b) =>
      severityRank(a.severity) - severityRank(b.severity) ||
      a.name.localeCompare(b.name),
  );
  return { findings, scanned: countDependencies(data.metadata) };
}

function countBySeverity(findings) {
  const counts = Object.fromEntries(
    SEVERITIES.map((severity) => [severity, 0]),
  );
  for (const finding of findings)
    counts[finding.severity] = (counts[finding.severity] || 0) + 1;
  return counts;
}

function filterReport(report, minSeverity) {
  const limit = minSeverity ? severityRank(minSeverity) : Infinity;
  const findings = report.findings.filter(
    (finding) => severityRank(finding.severity) <= limit,
  );
  return {
    findings,
    counts: countBySeverity(findings),
    hidden: report.findings.length - findings.length,
    scanned: report.scanned,
  };
}

// How many findings `npm audit fix` covers, which major updates fix the rest
// (the one that fixes the most first) and which packages have no fix yet.
function summarizeFixes(findings) {
  let auto = 0;
  const majors = new Map();
  const none = [];
  for (const { name, fix } of findings) {
    if (fix.kind === "auto") {
      auto++;
    } else if (fix.kind === "major") {
      const update = majors.get(fix.target) || { ...fix, count: 0 };
      update.count++;
      majors.set(fix.target, update);
    } else {
      none.push(name);
    }
  }
  const sorted = [...majors.values()].sort((a, b) => b.count - a.count);
  return { auto, majors: sorted, none };
}

// "@angular/" for scoped packages, "karma*" for karma, karma-jasmine, ...
function familyKey(name) {
  return name.startsWith("@")
    ? name.slice(0, name.indexOf("/") + 1)
    : `${name.split("-")[0]}*`;
}

// Major updates of one scope or name family to the same version are usually
// one upgrade (e.g. all of @angular/* to 22.2.3), so they become one entry
// that lists its members.
function bundleUpdates(majors) {
  const bundles = new Map();
  for (const update of majors) {
    const key = `${familyKey(update.name)}@${update.version}`;
    bundles.set(key, [...(bundles.get(key) || []), update]);
  }
  return [...bundles]
    .map(([key, updates]) => {
      if (updates.length === 1) {
        return {
          label: updates[0].target,
          count: updates[0].count,
          members: [],
        };
      }
      const scope = key.startsWith("@")
        ? key.slice(0, key.indexOf("/") + 1)
        : "";
      return {
        label: key.replace("/@", "/*@"),
        count: updates.reduce((sum, update) => sum + update.count, 0),
        // The update that fixes the most first, otherwise alphabetical.
        members: [...updates]
          .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
          .map((update) => update.name.slice(scope.length)),
      };
    })
    .sort((a, b) => b.count - a.count);
}

// A scan result is either { dir, name, error } or
// { dir, name, findings, counts, hidden, scanned }.
function targetName(target) {
  return target.name || displayPath(target.dir);
}

async function scanTarget(target, { minSeverity, timeout }) {
  const base = { dir: target.dir, name: targetName(target) };
  if (target.error) return { ...base, error: target.error };
  try {
    const report = buildReport(
      await runAudit(target.dir, timeout),
      readLockfile(target.dir),
    );
    return { ...base, ...filterReport(report, minSeverity) };
  } catch (err) {
    if (err instanceof DepscanError) {
      if (err.fatal) throw err;
      return { ...base, error: err };
    }
    // Output that depscan cannot make sense of fails this project only,
    // not the whole run.
    const message = `Could not read the npm audit output: ${err.message}`;
    return { ...base, error: new DepscanError(message, EXIT.NPM_ERROR) };
  }
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  // Each worker handles one item at a time, so at most `limit` run at once.
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]); // NOSONAR: sequential by design
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

function exitCodeFor(result) {
  if (result.error) return result.error.exitCode;
  return result.findings.length > 0 ? EXIT.FINDINGS : EXIT.OK;
}

function totals(results) {
  const ok = results.filter((result) => !result.error);
  const findings = ok.flatMap((result) => result.findings);
  return {
    projects: ok.length,
    failed: results.length - ok.length,
    scanned: ok.reduce((sum, result) => sum + (result.scanned || 0), 0),
    findings,
    counts: countBySeverity(findings),
    hidden: ok.reduce((sum, result) => sum + result.hidden, 0),
  };
}

// Projects with errors last; otherwise the most critical findings first.
function compareRisk(a, b) {
  if (Boolean(a.error) !== Boolean(b.error)) return a.error ? 1 : -1;
  if (!a.error) {
    for (const severity of SEVERITIES) {
      const diff = (b.counts[severity] || 0) - (a.counts[severity] || 0);
      if (diff) return diff;
    }
  }
  return a.name.localeCompare(b.name);
}

// ---------------------------------------------------------------------------
// 5. Terminal output
// ---------------------------------------------------------------------------

const RESET = "\x1b[0m";
const GAP = "  ";
const INDENT = "  ";
const SUBINDENT = `${INDENT}  `;

// The same colors npm audit uses for its summary line.
const COLORS = {
  critical: "1;35",
  high: "1;31",
  moderate: "1;33",
  low: "1",
  info: "2",
};

// Background colors for the severity badges in the findings table.
const BADGES = {
  critical: "1;97;45",
  high: "1;97;41",
  moderate: "1;30;43",
  low: "1;30;47",
  info: "30;100",
};

// --- Text helpers ----------------------------------------------------------

function homePath(dir) {
  const home = os.homedir();
  return dir.startsWith(home + path.sep) ? `~${dir.slice(home.length)}` : dir;
}

function displayPath(dir) {
  const relative = path.relative(process.cwd(), dir);
  if (!relative) return ".";
  return relative.startsWith("..") ? homePath(dir) : relative;
}

// A directory for a copy-paste command. Quoted where the shell would split
// or expand it, with a leading "~/" left outside the quotes so it still
// expands: ~/'My Projects/app'.
function shellPath(dir) {
  const shown = homePath(dir);
  if (/^[\w./~@%+=:,-]+$/.test(shown)) return shown;
  const escapedQuote = String.raw`'\''`;
  const quote = (value) => `'${value.replaceAll("'", escapedQuote)}'`;
  return shown.startsWith("~/") ? `~/${quote(shown.slice(2))}` : quote(shown);
}

function formatNumber(value) {
  return value === null || value === undefined
    ? "-"
    : value.toLocaleString("en-US");
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function truncate(text, width) {
  return text.length > width
    ? `${text.slice(0, Math.max(0, width - 1))}…`
    : text;
}

// Keeps the end, which is what tells "…/kunde-a/api" and "…/kunde-b/api" apart.
function truncateStart(text, width) {
  return text.length > width
    ? `…${text.slice(text.length - Math.max(0, width - 1))}`
    : text;
}

function stripAnsi(text) {
  return text.replace(/\x1b\[[0-9;]*m/g, "");
}

// Style functions that are no-ops without color, so rendering code never has
// to check whether colors are on.
function styles(color) {
  const wrap = (code) => (text) =>
    color && code ? `\x1b[${code}m${text}${RESET}` : text;
  return {
    bold: wrap("1"),
    dim: wrap("2"),
    green: wrap("32"),
    yellow: wrap("33"),
    red: wrap("31"),
    severity: (severity) => wrap(COLORS[severity]),
    // " CRITICAL " on a colored background; the column padding stays plain.
    badge: (severity, label) => (padded) =>
      color && label
        ? `\x1b[${BADGES[severity]}m${label}${RESET}${padded.slice(label.length)}`
        : padded,
  };
}

// Appends space-separated tokens to `first` and wraps before a token that
// would exceed `width`. Tokens may contain ANSI codes.
function wrapTokens(first, tokens, width, hang) {
  const lines = [];
  let line = first;
  let visible = stripAnsi(line).length;
  tokens.forEach((token, i) => {
    const length = stripAnsi(token).length;
    if (visible + 1 + length > width && i > 0) {
      lines.push(line);
      line = `${" ".repeat(hang)}${token}`;
      visible = hang + length;
    } else {
      line += ` ${token}`;
      visible += 1 + length;
    }
  });
  lines.push(line);
  return lines;
}

// --- Tables ----------------------------------------------------------------

// A table cell: the visible text plus an optional style applied after padding,
// so ANSI codes never count towards the column width.
function cell(text, style) {
  return { text: String(text), style };
}

function lineWidth(widths) {
  return (
    widths.reduce((sum, w) => sum + w, 0) + GAP.length * (widths.length - 1)
  );
}

function formatLine(cells, widths, aligns = []) {
  return cells
    .map((c, i) => {
      const isLast = i === cells.length - 1;
      const text =
        widths[i] === undefined ? c.text : truncate(c.text, widths[i]);
      let padded = text;
      if (aligns[i] === "right") {
        padded = text.padStart(widths[i]);
      } else if (aligns[i] === "center") {
        const left = Math.floor((widths[i] - text.length) / 2);
        padded = " ".repeat(Math.max(0, left)) + text;
      }
      if (!isLast) padded = padded.padEnd(widths[i]);
      return c.style ? c.style(padded) : padded;
    })
    .join(GAP)
    .trimEnd();
}

// Shrinks columns until the row fits: the highest `priority` first, and among
// equal priorities the column with the most room to spare. Returns null when
// even the minimum widths do not fit.
function fitColumns(columns, width) {
  const widths = columns.map((column) => column.width);
  const slack = (i) => widths[i] - columns[i].min;
  const priority = (i) => columns[i].priority || 0;
  while (lineWidth(widths) > width) {
    let best = -1;
    for (let i = 0; i < columns.length; i++) {
      if (slack(i) <= 0) continue;
      if (
        best === -1 ||
        priority(i) > priority(best) ||
        (priority(i) === priority(best) && slack(i) > slack(best))
      ) {
        best = i;
      }
    }
    if (best === -1) return null;
    widths[best]--;
  }
  return widths;
}

// --- Findings table --------------------------------------------------------

// In terminals that render OSC 8 hyperlinks, the LINK column shows a small
// clickable icon ("icon"). Everywhere else (pipes, files, older terminals)
// it shows the full URL ("url"), so the link is never lost.
function linkMode(stream, env) {
  if (env.DEPSCAN_LINKS === "url" || env.DEPSCAN_LINKS === "icon")
    return env.DEPSCAN_LINKS;
  if (!stream.isTTY) return "url";
  const capable =
    env.WT_SESSION ||
    env.VTE_VERSION ||
    env.TERM === "xterm-kitty" ||
    ["iTerm.app", "vscode", "WezTerm", "ghostty"].includes(env.TERM_PROGRAM);
  return capable ? "icon" : "url";
}

function hyperlink(url, text) {
  return `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\`;
}

const LINK_ICON = "↗";

function linkCell(url, mode, s) {
  // Only the icon itself is the link; the column padding around it is not,
  // otherwise terminals underline the spaces too.
  if (mode === "icon") {
    return cell(LINK_ICON, (padded) =>
      padded.replace(LINK_ICON, hyperlink(url, s.dim(LINK_ICON))),
    );
  }
  return cell(url, s.dim);
}

// "piscina: Prototype-pollution gadget" -> "Prototype-pollution gadget",
// since the package name is already in its own column.
function shortTitle(title, name) {
  const prefix = `${name}:`;
  return title.toLowerCase().startsWith(prefix.toLowerCase())
    ? title.slice(prefix.length).trim()
    : title;
}

function versionCell(finding, s) {
  const versions = finding.installed;
  if (versions.length === 0) return cell(finding.range, s.dim);
  return cell(versions.join(", "));
}

function fixCell(finding, s) {
  if (finding.fix.kind === "auto") return cell("✓ audit fix", s.dim);
  if (finding.fix.kind === "major")
    return cell(`▲ ${finding.fix.target}`, s.yellow);
  return cell("✗ no fix", s.red);
}

// Returns the table as text plus its visible width (for the banner). With
// `tableWidth`, a narrower table is widened to it, so the tables of several
// projects line up.
function renderFindingsTable(findings, { color, width, links, tableWidth }) {
  const s = styles(color);
  const hasInstalled = findings.some((finding) => finding.installed.length > 0);
  const columns = [
    {
      header: color ? " SEVERITY" : "SEVERITY",
      min: color ? 10 : 8,
      cell: (finding, label) => {
        const text = color && label ? ` ${label} ` : label;
        return cell(text, s.badge(finding.severity, text));
      },
    },
    { header: "PACKAGE", min: 12, cell: (finding) => cell(finding.name) },
    {
      header: "COUNT",
      min: 5,
      align: "center",
      cell: (finding) => cell(finding.advisories.length, s.dim),
    },
    {
      header: "TYPE",
      min: 10,
      align: "center",
      cell: (finding) =>
        cell(
          finding.direct ? "direct" : "transitive",
          finding.direct ? null : s.dim,
        ),
    },
    {
      header: hasInstalled ? "INSTALLED" : "AFFECTED",
      min: 9,
      align: "center",
      // Shrinks only after the advisory titles have reached their minimum.
      priority: 1,
      cell: (f) => versionCell(f, s),
    },
    {
      header: "FIX",
      min: 11,
      cell: (finding) => fixCell(finding, s),
    },
    {
      header: "ADVISORY",
      min: 20,
      priority: 2,
      cell: (finding) =>
        cell(
          shortTitle(
            finding.advisories[0].title || "(untitled advisory)",
            finding.name,
          ),
        ),
    },
  ];

  // The severity is printed once per group, which makes the groups stand out.
  let previous = null;
  const rows = findings.map((finding) => {
    const label =
      finding.severity === previous ? "" : finding.severity.toUpperCase();
    previous = finding.severity;
    const { url } = finding.advisories[0];
    return {
      cells: columns.map((column) => column.cell(finding, label)),
      link: url ? linkCell(url, links, s) : null,
    };
  });

  const natural = columns.map((column, i) =>
    Math.max(
      column.header.length,
      ...rows.map((row) => row.cells[i].text.length),
    ),
  );
  const fitted = columns.map((column, i) => ({
    ...column,
    min: Math.min(column.min, natural[i]),
    width: natural[i],
  }));

  // Full URLs get their own column; if that does not fit the terminal, they
  // go on a separate line under each row instead.
  const linkWidth = Math.max(
    4,
    ...rows.map((row) => (row.link ? row.link.text.length : 1)),
  );
  const available = width - INDENT.length;
  const inlineWidths = fitColumns(
    [...fitted, { min: linkWidth, width: linkWidth }],
    available,
  );
  const inline = inlineWidths !== null;
  const widths =
    inlineWidths ||
    fitColumns(fitted, available) ||
    fitted.map((column) => column.min);
  // The advisory titles take the extra room, which keeps LINK at the edge.
  const extra = (tableWidth || 0) - INDENT.length - lineWidth(widths);
  const advisory = columns.findIndex((column) => column.header === "ADVISORY");
  if (extra > 0) widths[advisory] += extra;
  const aligns = columns.map((column) => column.align);
  // The link icon sits centered under its header; full URLs stay left-aligned.
  if (inline && links === "icon") aligns.push("center");

  const headers = columns.map((column) => cell(column.header, s.dim));
  if (inline) headers.push(cell("LINK", s.dim));
  const lines = [
    formatLine(headers, widths, aligns),
    s.dim("─".repeat(lineWidth(widths))),
  ];
  const linkIndent = " ".repeat(widths[0] + GAP.length);
  for (const row of rows) {
    lines.push(
      formatLine(
        inline ? [...row.cells, row.link || cell("-", s.dim)] : row.cells,
        widths,
        aligns,
      ),
    );
    if (!inline && row.link)
      lines.push(linkIndent + formatLine([row.link], []));
  }
  return {
    text: lines.map((line) => INDENT + line).join("\n"),
    width: INDENT.length + lineWidth(widths),
  };
}

// --- Blocks below the findings table --------------------------------------

// Both blocks share one layout: a label on the left and the content aligned
// next to it, so they read like a small table.
//
//   Also affected  external-editor, inquirer (via tmp)
//                  @nestjs/mau (via tmp, undici)
//
//   Fix            npm audit fix              1 package
//                  @nestjs/mau@0.0.6 (major)  5 packages
//                  no fix yet                 1 package   minimist
const LABEL_WIDTH = "Also affected".length + GAP.length;
const CONTENT_COLUMN = INDENT.length + LABEL_WIDTH;

// The start of a block's lines: the label on the first, blanks after it.
function labelPrefix(label, i, s) {
  if (i > 0) return " ".repeat(CONTENT_COLUMN);
  return INDENT + s.bold(label) + " ".repeat(LABEL_WIDTH - label.length);
}

// "a, b, c" as tokens for wrapTokens, each with its comma.
function listTokens(items, style) {
  return items.map((item, i) =>
    style(i < items.length - 1 ? `${item},` : item),
  );
}

// Packages that are only affected through a dependency, and why: packages
// with the same root causes share one line, the largest group first.
function renderAffected(viaOnly, width, s) {
  const groups = new Map();
  for (const finding of viaOnly) {
    const key = finding.causes.join(", ");
    groups.set(key, [...(groups.get(key) || []), finding.name]);
  }
  const sorted = [...groups].sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
  );

  return sorted.flatMap(([key, names], i) => {
    const packages = listTokens(
      names.sort((a, b) => a.localeCompare(b)),
      (name) => name,
    );
    const causes = key ? key.split(", ") : ["unknown"];
    const via = listTokens(causes, (cause) => cause).map((cause, j) =>
      s.dim(
        `${j === 0 ? "(via " : ""}${cause}${j === causes.length - 1 ? ")" : ""}`,
      ),
    );
    // Wrapped lines of one group are indented a little further, so they do
    // not look like the next group.
    return wrapTokens(
      labelPrefix("Also affected", i, s) + packages[0],
      [...packages.slice(1), ...via],
      width,
      CONTENT_COLUMN + 2,
    );
  });
}

// One aligned row per action, the one that fixes the most packages first,
// then what has no fix yet. Bundled major updates list their members.
//
// The counts come from npm's `fixAvailable`, which is a prediction:
// `npm audit fix` updates packages one at a time and silently gives up when
// packages must move together (e.g. Angular, whose packages require each
// other in exactly the same version). `npm update` handles that case, which
// renderUpdateTip and the next steps point out.
function renderFixes(findings, width, s) {
  const { auto, majors, none } = summarizeFixes(findings);
  const rows = [];
  if (auto) {
    rows.push({
      action: cell("npm audit fix", s.green),
      count: auto,
      names: [],
    });
  }
  for (const bundle of bundleUpdates(majors)) {
    const action = cell(`${bundle.label} (major)`, s.yellow);
    rows.push({ action, count: bundle.count, names: bundle.members });
  }
  if (none.length) {
    rows.push({
      action: cell("no fix yet", s.red),
      count: none.length,
      names: none,
    });
  }

  // "1 package " keeps a trailing space so the numbers line up when right-aligned.
  const packages = (count) =>
    `${count} ${count === 1 ? "package " : "packages"}`;
  const actionWidth = Math.max(...rows.map((row) => row.action.text.length));
  const countWidth = Math.max(...rows.map((row) => packages(row.count).length));
  const namesColumn =
    CONTENT_COLUMN + actionWidth + countWidth + 2 * GAP.length;

  return rows.flatMap(({ action, count, names }, i) => {
    const head =
      labelPrefix("Fix", i, s) +
      action.style(action.text.padEnd(actionWidth)) +
      GAP +
      packages(count).padStart(countWidth);
    if (names.length === 0) return [head.trimEnd()];
    // wrapTokens adds one space, the trailing one here makes it a GAP.
    return wrapTokens(`${head} `, listTokens(names, s.dim), width, namesColumn);
  });
}

function renderUpdateTip(width, s) {
  const words =
    "If npm audit fix changes nothing, run npm update first: some packages can only be updated together.".split(
      " ",
    );
  return wrapTokens(
    INDENT + s.dim("Tip:"),
    words.map((word) => s.dim(word)),
    width,
    INDENT.length,
  );
}

// --- Summary lines ---------------------------------------------------------

function shownSeverities(minSeverity, counts) {
  const limit = minSeverity ? severityRank(minSeverity) : Infinity;
  return SEVERITIES.filter(
    (severity) =>
      severityRank(severity) <= limit &&
      (severity !== "info" || counts.info > 0 || minSeverity === "info"),
  );
}

// "1 critical, 2 high"; severities without findings are left out.
function renderCounts(counts, minSeverity, color) {
  const s = styles(color);
  return shownSeverities(minSeverity, counts)
    .filter((severity) => counts[severity] > 0)
    .map((severity) => s.severity(severity)(`${counts[severity]} ${severity}`))
    .join(", ");
}

function renderScanned(scanned) {
  if (scanned === null) return "Scanned an unknown number of packages.";
  return `Scanned ${formatNumber(scanned)} ${scanned === 1 ? "package" : "packages"}.`;
}

function renderFound({ findings, counts, hidden }, { color, minSeverity }) {
  if (findings.length === 0) {
    return hidden
      ? `No known vulnerabilities at or above ${minSeverity} found (${hidden} below ${minSeverity} hidden).`
      : "No known vulnerabilities found.";
  }
  const note = hidden ? ` ${hidden} more below ${minSeverity} hidden.` : "";
  return `Found ${plural(findings.length, "vulnerable package")}: ${renderCounts(counts, minSeverity, color)}.${note}`;
}

// --- Banner ----------------------------------------------------------------

// A framed banner that starts each project, so projects are easy to tell
// apart while scrolling. The frame is dim; only the counts are colored.
//
//   ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
//   ┃ 2/6  test  ~/projects/test   3 critical, 23 high ┃
//   ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛
function renderBanner(
  { title, subtitle, counter, counts },
  options,
  contentWidth,
) {
  const { color, width, minSeverity } = options;
  const s = styles(color);
  const boxWidth = Math.min(width, Math.max(contentWidth, 60));
  const inner = boxWidth - 4;

  const leftPlain = [counter, title, subtitle].filter(Boolean).join("  ");
  const rightPlain = counts ? renderCounts(counts, minSeverity, false) : "";
  // Drop the path rather than break the frame in a narrow terminal, and
  // then shorten the title.
  if (leftPlain.length + 2 + rightPlain.length > inner) {
    if (subtitle) {
      return renderBanner({ title, counter, counts }, options, contentWidth);
    }
    const room =
      inner - 2 - rightPlain.length - (counter ? counter.length + 2 : 0);
    if (title.length > room && room > 0) {
      const short = truncateStart(title, room);
      return renderBanner(
        { title: short, counter, counts },
        options,
        contentWidth,
      );
    }
  }
  const left = [
    counter && s.dim(counter),
    s.bold(title),
    subtitle && s.dim(subtitle),
  ]
    .filter(Boolean)
    .join("  ");
  const right = counts ? renderCounts(counts, minSeverity, color) : "";
  const gap = " ".repeat(
    Math.max(2, inner - leftPlain.length - rightPlain.length),
  );
  const rule = "━".repeat(boxWidth - 2);
  return [
    s.dim(`┏${rule}┓`),
    `${s.dim("┃")} ${left}${gap}${right} ${s.dim("┃")}`,
    s.dim(`┗${rule}┛`),
  ].join("\n");
}

// --- Projects --------------------------------------------------------------

function renderProject(result, { title, subtitle, counter }, options) {
  const s = styles(options.color);
  const withAdvisories = result.findings.filter(
    (finding) => finding.advisories.length > 0,
  );
  const viaOnly = result.findings.filter(
    (finding) => finding.advisories.length === 0,
  );
  const table =
    withAdvisories.length > 0
      ? renderFindingsTable(withAdvisories, options)
      : null;

  const lines = [
    renderBanner(
      { title, subtitle, counter, counts: result.counts },
      options,
      Math.max(table ? table.width : 0, options.tableWidth || 0),
    ),
    "",
  ];
  if (table) lines.push(table.text, "");
  if (viaOnly.length > 0)
    lines.push(...renderAffected(viaOnly, options.width, s), "");
  lines.push(...renderFixes(result.findings, options.width, s));
  return lines.join("\n");
}

// The counts per severity are in the banner already; what is left for the
// end is how much was scanned, what the filter hid and, when npm audit fix
// is part of the fix, the tip about npm update.
function renderSingle(result, options) {
  const s = styles(options.color);
  if (result.findings.length === 0) {
    return `${s.green(renderFound(result, options))}\n${s.dim(renderScanned(result.scanned))}`;
  }
  const title = path.basename(result.dir);
  const location = homePath(result.dir);
  const hidden = result.hidden
    ? ` ${result.hidden} more below ${options.minSeverity} hidden.`
    : "";
  const lines = [
    renderProject(
      result,
      { title, subtitle: location === title ? null : location },
      options,
    ),
    "",
    INDENT + s.dim(`${renderScanned(result.scanned)}${hidden}`),
  ];
  if (summarizeFixes(result.findings).auto)
    lines.push(...renderUpdateTip(options.width, s));
  return lines.join("\n");
}

// --- Overview (several projects) -------------------------------------------

function errorStatus(error) {
  return error.exitCode === EXIT.NO_LOCKFILE ? "no lockfile" : "npm failed";
}

function renderOverviewTable(results, options) {
  const s = styles(options.color);
  const sum = totals(results);
  const severities = shownSeverities(options.minSeverity, sum.counts);
  const count = (value, severity) =>
    value > 0
      ? cell(formatNumber(value), s.severity(severity))
      : cell("·", s.dim);
  const status = (result) => {
    if (result.error) return cell(`✗ ${errorStatus(result.error)}`, s.red);
    if (result.findings.length > 0)
      return cell("✗ vulnerable", s.severity(result.findings[0].severity));
    return cell("✓ clean", s.green);
  };

  const headers = [
    "PROJECT",
    "PACKAGES",
    ...severities.map((severity) => severity.toUpperCase()),
    "STATUS",
  ].map((header) => cell(header, s.dim));
  const rows = [...results]
    .sort(compareRisk)
    .map((result) => [
      cell(result.name),
      result.error ? cell("-", s.dim) : cell(formatNumber(result.scanned)),
      ...severities.map((severity) =>
        result.error
          ? cell("-", s.dim)
          : count(result.counts[severity], severity),
      ),
      status(result),
    ]);
  const total = [
    cell(`Total (${plural(results.length, "project")})`, s.bold),
    cell(formatNumber(sum.scanned), s.bold),
    ...severities.map((severity) => count(sum.counts[severity], severity)),
    cell(""),
  ];

  const natural = headers.map((_, i) =>
    Math.max(...[headers, ...rows, total].map((row) => row[i].text.length)),
  );
  // Only the PROJECT column shrinks to fit the terminal; long names lose
  // their start, so the part that tells projects apart stays visible.
  const columns = natural.map((width, i) => ({
    width,
    min: i === 0 ? Math.min(width, Math.max(12, total[0].text.length)) : width,
  }));
  const widths =
    fitColumns(columns, options.width - INDENT.length) ||
    columns.map((column) => column.min);
  for (const row of rows) {
    row[0] = cell(truncateStart(row[0].text, widths[0]), row[0].style);
  }
  const aligns = headers.map((_, i) =>
    i === 0 || i === headers.length - 1 ? "left" : "right",
  );
  const rule = s.dim("─".repeat(lineWidth(widths)));
  const lines = [headers, rule, ...rows, rule, total].map((row) =>
    typeof row === "string" ? row : formatLine(row, widths, aligns),
  );
  return {
    text: lines.map((line) => INDENT + line).join("\n"),
    width: INDENT.length + lineWidth(widths),
  };
}

// Copy-paste commands per vulnerable project, most critical project first.
// `npm update` first, because `npm audit fix` cannot move packages that must
// be updated together (see renderFixes).
//
//   api: fixes 3 of 6 according to npm, then update express@5.1.0 (major)
//     cd ~/projects/api && npm update && npm audit fix
//
// The note goes above the command, not behind it as a "# comment": zsh,
// the macOS default, passes such a comment on to npm as arguments unless
// interactive comments are turned on.
const FIX_COMMAND = "npm update && npm audit fix";

function renderNextSteps(vulnerable, width, s) {
  const commandIndent = `${SUBINDENT}  `;
  const lines = [...vulnerable].sort(compareRisk).flatMap((result) => {
    const { auto, majors } = summarizeFixes(result.findings);
    if (!auto && !majors.length) return [];
    const notes = [];
    if (auto)
      notes.push(`fixes ${auto} of ${result.findings.length} according to npm`);
    if (majors.length) {
      const updates = bundleUpdates(majors).map((bundle) => bundle.label);
      notes.push(`then update ${updates.join(", ")} (major)`);
    }
    const note = wrapTokens(
      SUBINDENT + s.bold(`${result.name}:`),
      notes
        .join(", ")
        .split(" ")
        .map((word) => s.dim(word)),
      width,
      commandIndent.length,
    );

    // A command that is too long is split with "\" before `npm update`.
    const command = `cd ${shellPath(result.dir)} && ${FIX_COMMAND}`;
    const commandLines =
      commandIndent.length + command.length <= width
        ? [commandIndent + s.green(command)]
        : [
            commandIndent +
              s.green(`${command.slice(0, -FIX_COMMAND.length - 1)} \\`),
            `${commandIndent}  ${s.green(FIX_COMMAND)}`,
          ];
    return [...note, ...commandLines];
  });
  if (lines.length === 0) return [];
  return ["", `${INDENT}${s.bold("Next steps")}`, ...lines];
}

function renderMulti(results, skipped, options) {
  const s = styles(options.color);
  const sum = totals(results);
  const vulnerable = results.filter(
    (result) => !result.error && result.findings.length > 0,
  );
  // All projects get the width of the widest findings table (at most the
  // terminal's), so banners and tables line up while scrolling.
  const tableWidth = Math.max(
    0,
    ...vulnerable.map((result) => {
      const findings = result.findings.filter((f) => f.advisories.length > 0);
      return findings.length ? renderFindingsTable(findings, options).width : 0;
    }),
  );
  const shared = { ...options, tableWidth };
  const sections = vulnerable.map((result, i) =>
    renderProject(
      result,
      { title: result.name, counter: `${i + 1}/${vulnerable.length}` },
      shared,
    ),
  );

  const closing = [];
  if (sum.findings.length > 0) {
    const note = sum.hidden
      ? ` ${sum.hidden} more below ${options.minSeverity} hidden.`
      : "";
    const found = `Found ${plural(sum.findings.length, "vulnerable package")}`;
    closing.push(
      `${found} in ${vulnerable.length} of ${plural(results.length, "project")}.${note}`,
    );
  } else if (sum.projects > 0) {
    closing.push(
      s.green(
        `${renderFound(sum, options).replace(/\.$/, "")} in ${plural(sum.projects, "project")}.`,
      ),
    );
  }
  // With no project scanned there is no result to report; the red line below says why.
  if (sum.failed)
    closing.push(
      s.red(
        `${plural(sum.failed, "project")} could not be scanned (see the errors above).`,
      ),
    );
  if (skipped)
    closing.push(
      s.dim(`Skipped ${plural(skipped, "folder")} without package-lock.json.`),
    );

  const table = renderOverviewTable(results, options);
  sections.push(
    [
      renderBanner(
        { title: "Overview" },
        options,
        Math.max(table.width, tableWidth),
      ),
      "",
      table.text,
      "",
      ...closing.map((line) => INDENT + line),
      ...renderNextSteps(vulnerable, options.width, s),
    ].join("\n"),
  );
  return sections.join("\n\n\n");
}

// ---------------------------------------------------------------------------
// 6. JSON and Markdown
// ---------------------------------------------------------------------------

function advisoryToJson(advisory) {
  return {
    title: advisory.title || null,
    url: advisory.url || null,
    severity: advisory.severity || null,
    range: advisory.range || null,
  };
}

function findingToJson(finding) {
  return {
    name: finding.name,
    severity: finding.severity,
    range: finding.range,
    type: finding.direct ? "direct" : "transitive",
    fix: describeFix(finding.fix),
    fixAvailable: finding.fixAvailable,
    installed: finding.installed,
    advisoryCount: finding.advisories.length,
    worstAdvisory: finding.advisories[0]
      ? advisoryToJson(finding.advisories[0])
      : null,
    via: finding.viaPackages,
    causes: finding.causes,
    advisories: finding.advisories.map(advisoryToJson),
  };
}

function projectToJson(result) {
  if (result.error) {
    return {
      directory: result.dir,
      status: "error",
      exitCode: result.error.exitCode,
      error: result.error.message,
    };
  }
  return {
    directory: result.dir,
    status: result.findings.length > 0 ? "vulnerable" : "ok",
    scanned: result.scanned,
    counts: result.counts,
    hidden: result.hidden,
    findings: result.findings.map(findingToJson),
  };
}

function toJson(results, skipped, minSeverity) {
  const sum = totals(results);
  return {
    version: VERSION,
    minSeverity,
    projects: results.map(projectToJson),
    summary: {
      projects: sum.projects,
      failed: sum.failed,
      skipped,
      scanned: sum.scanned,
      vulnerable: sum.findings.length,
      counts: sum.counts,
      hidden: sum.hidden,
    },
  };
}

function mdCell(text) {
  return String(text)
    .replaceAll("|", String.raw`\|`)
    .replaceAll(/\s+/g, " ");
}

function mdTable(headers, rows) {
  return [
    `| ${headers.map(mdCell).join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map(mdCell).join(" | ")} |`),
  ].join("\n");
}

const MD_FINDING_HEADERS = [
  "Severity",
  "Package",
  "Count",
  "Installed",
  "Affected",
  "Type",
  "Fix",
  "Worst advisory",
];

function mdFindingRow(finding) {
  const worst = finding.advisories[0];
  const title = worst
    ? (worst.title || "(untitled advisory)").replaceAll(
        /[[\]]/g,
        String.raw`\$&`,
      )
    : `via ${finding.causes.join(", ") || "-"}`;
  return [
    finding.severity.toUpperCase(),
    finding.name,
    worst ? String(finding.advisories.length) : "-",
    finding.installed.join(", ") || "-",
    finding.range,
    finding.direct ? "direct" : "transitive",
    describeFix(finding.fix),
    worst?.url ? `[${title}](${worst.url})` : title,
  ];
}

function mdOverview(results, minSeverity) {
  const severities = shownSeverities(minSeverity, totals(results).counts);
  const headers = [
    "PROJECT",
    "PACKAGES",
    ...severities.map((severity) => severity.toUpperCase()),
    "STATUS",
  ];
  // The same order as the overview in the terminal: the most critical first.
  const rows = [...results].sort(compareRisk).map((result) => {
    if (result.error)
      return [
        result.name,
        "-",
        ...severities.map(() => "-"),
        `error: ${errorStatus(result.error)}`,
      ];
    return [
      result.name,
      formatNumber(result.scanned),
      ...severities.map((severity) => String(result.counts[severity])),
      result.findings.length > 0 ? "vulnerable" : "ok",
    ];
  });
  return mdTable(headers, rows);
}

function mdTotals(results, skipped, options) {
  const sum = totals(results);
  const lines = [
    `Scanned ${plural(sum.projects, "project")} with ${formatNumber(sum.scanned)} packages in total.`,
    renderFound(sum, options),
  ];
  if (sum.failed)
    lines.push(`${plural(sum.failed, "project")} could not be scanned.`);
  if (skipped)
    lines.push(
      `Skipped ${plural(skipped, "folder")} without package-lock.json.`,
    );
  // Two trailing spaces make Markdown keep the line breaks.
  return lines.map((line) => `${line}  `);
}

function renderMarkdown(results, skipped, minSeverity) {
  const options = { color: false, minSeverity };
  const generated = new Date().toISOString().slice(0, 16).replace("T", " ");
  const filter = minSeverity ? ` · minimum severity: ${minSeverity}` : "";
  const lines = [
    "# depscan report",
    "",
    `Generated ${generated} UTC${filter}`,
    "",
  ];

  for (const result of results) {
    lines.push(`## ${result.name}`, "", `\`${result.dir}\``, "");
    if (result.error) {
      lines.push(`> **Error:** ${mdCell(result.error.message)}`, "");
    } else if (result.findings.length === 0) {
      lines.push(
        `${renderFound(result, options)} ${renderScanned(result.scanned)}`,
        "",
      );
    } else {
      const table = mdTable(
        MD_FINDING_HEADERS,
        result.findings.map(mdFindingRow),
      );
      lines.push(
        table,
        "",
        `${renderScanned(result.scanned)} ${renderFound(result, options)}`,
        "",
      );
    }
  }

  if (results.length > 1) {
    lines.push(
      "## Overview",
      "",
      mdOverview(results, minSeverity),
      "",
      ...mdTotals(results, skipped, options),
      "",
    );
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

// ---------------------------------------------------------------------------
// 7. Main
// ---------------------------------------------------------------------------

function outputOptions(stream, env) {
  const forced =
    env.FORCE_COLOR !== undefined && !["0", "false"].includes(env.FORCE_COLOR);
  // Per no-color.org, an empty NO_COLOR does not count.
  const color = forced || (Boolean(stream.isTTY) && !env.NO_COLOR);
  const width =
    stream.isTTY && stream.columns
      ? stream.columns
      : Number(env.COLUMNS) || DEFAULT_WIDTH;
  return { color, width, links: linkMode(stream, env) };
}

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const BAR_WIDTH = 20;
const HIDE_CURSOR = "\x1b[?25l";
const SHOW_CURSOR = "\x1b[?25h";

function formatElapsed(ms) {
  const seconds = Math.floor(ms / 1000);
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

// "━━━━━━━━╺─────────": the done part in green, the rest dim.
function progressBar(done, total, s) {
  const filled = Math.round((done / total) * BAR_WIDTH);
  const rest = BAR_WIDTH - filled;
  return (
    s.green("━".repeat(filled)) +
    s.dim(rest > 0 ? `╺${"─".repeat(rest - 1)}` : "")
  );
}

// Shows an animated status line on stderr while npm audit runs:
//   ⠹ Scanning ━━━━━━━━━━━━━━━╺────  16/21  12s  1 critical 3 high · api, web
// with the findings so far and the projects that are still running. Only on
// a terminal, so pipes and logs stay clean.
function createProgress(targets, stream) {
  const noop = { start() {}, tick() {}, clear() {} };
  if (!stream.isTTY || targets.length === 0) return noop;
  const { color } = outputOptions(stream, process.env);
  const s = styles(color);
  const single = targets.length === 1;
  const started = Date.now();
  const running = new Set();
  const counts = Object.fromEntries(SEVERITIES.map((sev) => [sev, 0]));
  let done = 0;
  let frame = 0;

  const draw = () => {
    // One column less than the terminal, so the line never wraps and \r
    // always returns to its start.
    const width = (stream.columns || DEFAULT_WIDTH) - 1;
    const spinner = s.severity("critical")(SPINNER[frame++ % SPINNER.length]);
    const elapsed = s.dim(formatElapsed(Date.now() - started));
    let line;
    if (single) {
      const name = path.basename(targets[0].dir);
      line = `${spinner} Running npm audit in ${s.bold(name)}…  ${elapsed}`;
    } else {
      const found = SEVERITIES.filter((sev) => counts[sev] > 0)
        .map((sev) => s.severity(sev)(`${counts[sev]} ${sev}`))
        .join(" ");
      line = [
        `${spinner} Scanning ${progressBar(done, targets.length, s)}`,
        s.bold(`${done}/${targets.length}`),
        elapsed,
        found,
      ]
        .filter(Boolean)
        .join("  ");
      const names = [...running].join(", ");
      const room = width - stripAnsi(line).length - 3;
      if (names && room > 3) line += s.dim(` · ${truncate(names, room)}`);
    }
    stream.write(`\r\x1b[2K${line}`);
  };

  const restore = () => stream.write(SHOW_CURSOR);
  // Ctrl+C would otherwise leave the terminal without a cursor.
  const onSigint = () => {
    stream.write(`\r\x1b[2K${SHOW_CURSOR}`);
    process.exit(130);
  };
  process.on("exit", restore);
  process.once("SIGINT", onSigint);

  stream.write(HIDE_CURSOR);
  draw();
  const timer = setInterval(draw, 80);
  timer.unref();
  return {
    start(name) {
      running.add(name);
    },
    tick(result) {
      done++;
      running.delete(result.name);
      if (result.counts)
        for (const sev of SEVERITIES) counts[sev] += result.counts[sev];
    },
    clear() {
      clearInterval(timer);
      process.removeListener("exit", restore);
      process.removeListener("SIGINT", onSigint);
      stream.write(`\r\x1b[2K${SHOW_CURSOR}`);
    },
  };
}

function writeReport(results, skipped, multi, args) {
  const options = {
    ...outputOptions(process.stdout, process.env),
    minSeverity: args.minSeverity,
  };
  if (args.json) {
    process.stdout.write(
      `${JSON.stringify(toJson(results, skipped, args.minSeverity), null, 2)}\n`,
    );
  } else if (multi) {
    process.stdout.write(`${renderMulti(results, skipped, options)}\n`);
  } else if (!results[0].error) {
    process.stdout.write(`${renderSingle(results[0], options)}\n`);
  }
}

// Writes the Markdown report; returns false if the file could not be written.
function writeMarkdown(results, skipped, args) {
  try {
    fs.writeFileSync(
      args.out,
      renderMarkdown(results, skipped, args.minSeverity),
    );
    process.stderr.write(`Report written to ${args.out}\n`);
    return true;
  } catch (err) {
    process.stderr.write(
      `depscan: Could not write ${args.out}: ${err.message}\n`,
    );
    return false;
  }
}

// An error that stops the whole run. Scripts that parse --json get JSON even
// then.
function writeFatal(err, json) {
  process.stderr.write(`depscan: ${err.message}\n`);
  if (json) {
    const error = { message: err.message, exitCode: err.exitCode };
    process.stdout.write(
      `${JSON.stringify({ version: VERSION, error }, null, 2)}\n`,
    );
  }
}

async function main(argv) {
  let progress = { clear() {} };
  let args = null;
  try {
    args = parseArgs(argv);
    if (args.help) {
      process.stdout.write(`${USAGE}\n`);
      return EXIT.OK;
    }
    if (args.version) {
      process.stdout.write(`${VERSION}\n`);
      return EXIT.OK;
    }

    const { targets, skipped, multi } = resolveTargets(args.dirs, args.depth);
    progress = createProgress(targets, process.stderr);
    const results = await mapLimit(targets, CONCURRENCY, async (target) => {
      progress.start(targetName(target));
      const result = await scanTarget(target, args);
      progress.tick(result);
      return result;
    });
    progress.clear();

    for (const result of results.filter((r) => r.error)) {
      const prefix = multi ? `${result.name}: ` : "";
      process.stderr.write(`depscan: ${prefix}${result.error.message}\n`);
    }
    writeReport(results, skipped, multi, args);

    const code = Math.max(...results.map(exitCodeFor));
    if (args.out && !writeMarkdown(results, skipped, args))
      return Math.max(code, EXIT.WRITE_ERROR);
    return code;
  } catch (err) {
    progress.clear();
    if (err instanceof DepscanError) {
      writeFatal(err, args ? args.json : argv.includes("--json"));
      return err.exitCode;
    }
    throw err;
  }
}

if (require.main === module) {
  // `depscan | head` closes the pipe before the report is written; that is
  // the reader's choice, not an error.
  process.stdout.on("error", (err) => {
    if (err.code !== "EPIPE") throw err;
    process.exit(process.exitCode ?? EXIT.OK);
  });
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      process.stderr.write(`depscan: unexpected error: ${err.stack || err}\n`);
      process.exitCode = EXIT.NPM_ERROR;
    },
  );
}

module.exports = {
  parseArgs,
  resolveTargets,
  parseAuditOutput,
  buildReport,
  dedupeAdvisories,
  classifyFix,
  rootCauses,
  filterReport,
  summarizeFixes,
  bundleUpdates,
  shellPath,
  truncate,
  truncateStart,
  wrapTokens,
  fitColumns,
  formatLine,
  cell,
  VERSION,
  EXIT,
};
