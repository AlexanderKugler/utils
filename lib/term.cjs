// Shared terminal style for all utils. Every tool draws its output with these pieces, so they
// look alike: a framed banner on top, two-space indented content, the same marks and spinner,
// and one coloured verdict line at the very bottom.
//
// CommonJS so that depscan (CommonJS) can require it and the ES module tools can import it:
//   const term = require("../lib/term.cjs");
//   import term from "../lib/term.cjs";
//
// Rules
//   - Colours follow FORCE_COLOR / NO_COLOR, otherwise only on a terminal.
//   - Banner and verdict are printed in pipes too (as plain text), because they carry
//     information. Animations (spinner, live redraw) and decoration (logos) only on a terminal.
//   - Progress and spinners go to stderr or are redrawn in place; results go to stdout.

"use strict";

const RESET = "\x1b[0m";
const INDENT = "  ";

/** Status marks. ok = passed, fail = failed, warn = worth a look but not blocking. */
const MARK = { ok: "✔", fail: "✘", warn: "!", pending: "·", skipped: "–" };

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const SPINNER_INTERVAL = 80; // ms

/** Background bars: bold text on a coloured background. */
const BARS = {
  ok: "1;97;42", // white on green
  fail: "1;97;41", // white on red
  warn: "1;30;43", // black on yellow
  label: "1;30;107", // black on white
};

/** Whether to colour output on `stream`. An empty NO_COLOR does not count (no-color.org). */
function colorEnabled(stream = process.stdout, env = process.env) {
  if (env.FORCE_COLOR !== undefined && !["0", "false"].includes(env.FORCE_COLOR)) return true;
  return Boolean(stream.isTTY) && !env.NO_COLOR;
}

/** Whether live redraws (spinner, cursor moves) work on `stream`. */
function interactive(stream = process.stdout, env = process.env) {
  return Boolean(stream.isTTY) && !env.CI;
}

const stripAnsi = (text) => String(text).replace(/\x1b\[[0-9;]*[A-Za-z]|\x1b\]8;;[^\x1b]*\x1b\\/g, "");
const visibleLength = (text) => [...stripAnsi(text)].length;

/** Style functions that return the text unchanged without colour. */
function styles(color) {
  const wrap = (code) => (text) => (color && code ? `\x1b[${code}m${text}${RESET}` : String(text));
  return {
    color,
    paint: (code, text) => wrap(code)(text),
    bold: wrap("1"),
    dim: wrap("2"),
    red: wrap("31"),
    green: wrap("32"),
    yellow: wrap("33"),
    cyan: wrap("36"),
    /** Marks in their colours. */
    mark: {
      ok: wrap("32")(MARK.ok),
      fail: wrap("31")(MARK.fail),
      warn: wrap("33")(MARK.warn),
      pending: wrap("2")(MARK.pending),
      skipped: wrap("2")(MARK.skipped),
    },
    /** "  TEXT  " on a coloured background (kind: ok, fail, warn, label). */
    bar: (text, kind = "label") => wrap(BARS[kind])(`  ${text}  `),
  };
}

/** "━━━━━━╺───": the done part green (red when failed), the rest dim. */
function progressBar(done, total, s, { width = 10, failed = false } = {}) {
  const filled = total > 0 ? Math.round((done / total) * width) : 0;
  const rest = width - filled;
  return (failed ? s.red : s.green)("━".repeat(filled)) + s.dim(rest > 0 ? `╺${"─".repeat(rest - 1)}` : "");
}

/** Keeps the end of a text, which is what tells "…/client-a/api" and "…/client-b/api" apart. */
function truncateStart(text, width) {
  return text.length > width ? `…${text.slice(text.length - Math.max(0, width - 1))}` : text;
}

/**
 * The framed banner that starts every tool's output (and every project in multi-project runs):
 *
 *   ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
 *   ┃ DEPSCAN  2/6  api  ~/projects/shop/api   1 critical ┃
 *   ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛
 *
 * tool      tool name, bold (upper-cased)
 * counter   e.g. "2/6", dim
 * title     what is being looked at, bold
 * subtitle  extra detail such as a path, dim; dropped first when space runs out
 * right     right-aligned summary, may contain colour codes
 * width     terminal width; contentWidth lets the frame match a table below it
 */
function banner({ tool, counter, title, subtitle, right = "" }, { s, width = 80, contentWidth = 0 }) {
  const boxWidth = Math.min(width, Math.max(contentWidth, 60));
  const inner = boxWidth - 4;
  const toolName = tool ? tool.toUpperCase() : "";
  const rightLength = visibleLength(right);
  const leftPlain = (t, sub) => [toolName, counter, t, sub].filter(Boolean).join("  ");

  let shownTitle = title || "";
  let shownSubtitle = subtitle;
  if (leftPlain(shownTitle, shownSubtitle).length + 2 + rightLength > inner) shownSubtitle = null;
  const overflow = leftPlain(shownTitle, null).length + 2 + rightLength - inner;
  if (overflow > 0 && shownTitle) shownTitle = truncateStart(shownTitle, Math.max(1, shownTitle.length - overflow));

  const left = [toolName && s.bold(toolName), counter && s.dim(counter), shownTitle && s.bold(shownTitle), shownSubtitle && s.dim(shownSubtitle)]
    .filter(Boolean)
    .join("  ");
  const gap = " ".repeat(Math.max(2, inner - leftPlain(shownTitle, shownSubtitle).length - rightLength));
  const rule = "━".repeat(boxWidth - 2);
  return [s.dim(`┏${rule}┓`), `${s.dim("┃")} ${left}${gap}${right} ${s.dim("┃")}`, s.dim(`┗${rule}┛`)].join("\n");
}

/** The last line of a run: "  ✔ ALL CHECKS PASSED  (3.2s)  " on green, red or yellow. */
function verdict(kind, text, s, detail = "") {
  const mark = MARK[kind === "label" ? "ok" : kind];
  return s.bar(`${mark} ${text.toUpperCase()}${detail ? `  ${detail}` : ""}`, kind);
}

/** "1.2s", or "1m 05s" from a minute on. */
function formatElapsed(ms) {
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, "0")}s`;
}

/** An error line for stderr: "✘ tool: message". */
function errorLine(tool, message, s) {
  return `${s.red(MARK.fail)} ${tool}: ${message}`;
}

module.exports = {
  INDENT,
  MARK,
  SPINNER,
  SPINNER_INTERVAL,
  colorEnabled,
  interactive,
  stripAnsi,
  visibleLength,
  styles,
  progressBar,
  truncateStart,
  banner,
  verdict,
  formatElapsed,
  errorLine,
};
