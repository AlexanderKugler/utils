// Turns the raw output of a successful step into the short text shown after its checkmark.

/** Removes colour codes, so the output of the tools can be searched with plain regexes. */
export const stripAnsi = (text) => text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');

/**
 * One function per `summary` value of a step. Each returns { text } and optionally
 *   changed   list of files the step rewrote (the formatter)
 *   outdated  packages with a newer version
 *   held      packages with a newer version that is held back on purpose
 *   unknown   true when the check could not run
 * The regexes depend on the tools' output; when it does not match, a generic text is used.
 * Steps whose tool prints nothing useful set a fixed `text` in their config instead.
 * The second argument is the project's config (only `outdated` reads it, for `heldBack`).
 */
export const SUMMARIES = {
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
  outdated: (output, config = {}) => {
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
