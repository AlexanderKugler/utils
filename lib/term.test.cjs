"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const term = require("./term.cjs");

const plain = term.styles(false);
const color = term.styles(true);

test("colours follow FORCE_COLOR, NO_COLOR and the terminal", () => {
  const tty = { isTTY: true };
  assert.equal(term.colorEnabled(tty, {}), true);
  assert.equal(term.colorEnabled(tty, { NO_COLOR: "1" }), false);
  assert.equal(term.colorEnabled({}, {}), false);
  assert.equal(term.colorEnabled({}, { FORCE_COLOR: "1" }), true);
  assert.equal(term.colorEnabled(tty, { FORCE_COLOR: "0" }), true, "FORCE_COLOR=0 falls back to the terminal");
});

test("without colour the text stays plain", () => {
  assert.equal(plain.red("x"), "x");
  assert.equal(color.red("x"), "\x1b[31mx\x1b[0m");
  assert.equal(term.stripAnsi(color.bar("ok", "ok")), "  ok  ");
});

test("banner: framed, tool upper-cased, right side aligned to the frame", () => {
  const lines = term.banner({ tool: "demo", title: "shop", subtitle: "~/p/shop", right: "3 issues" }, { s: plain, width: 80 }).split("\n");
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^┏━+┓$/);
  assert.match(lines[1], /^┃ DEMO {2}shop {2}~\/p\/shop +3 issues ┃$/);
  assert.equal(lines[0].length, lines[1].length);
  assert.equal(lines[0].length, 60, "at least 60 wide");
});

test("banner: colour codes do not break the alignment", () => {
  const right = color.red("3 issues");
  const [top, mid] = term.banner({ tool: "demo", title: "shop", right }, { s: color, width: 80 }).split("\n");
  assert.equal(term.visibleLength(mid), term.visibleLength(top));
});

test("banner: in a narrow terminal the subtitle goes first, then the title is shortened from the start", () => {
  const long = "a-really-long-project-name-that-does-not-fit-anywhere-1";
  const mid = term.banner({ tool: "demo", title: long, subtitle: "~/somewhere/else", right: "1 critical" }, { s: plain, width: 60 }).split("\n")[1];
  assert.equal(mid.length, 60);
  assert.doesNotMatch(mid, /somewhere/);
  assert.match(mid, /…\S*fit-anywhere-1/);
});

test("verdict: mark, upper-cased text, detail as written", () => {
  assert.equal(term.verdict("ok", "All checks passed", plain, "(1.2s)"), "  ✔ ALL CHECKS PASSED  (1.2s)  ");
  assert.equal(term.verdict("fail", "Failed", plain), "  ✘ FAILED  ");
  assert.equal(term.verdict("warn", "Noticeable", plain), "  ! NOTICEABLE  ");
});

test("progress bar has a fixed width", () => {
  for (const done of [0, 3, 10]) assert.equal(term.visibleLength(term.progressBar(done, 10, color)), 10);
  assert.equal(term.progressBar(5, 10, plain, { width: 4 }), "━━╺─");
});

test("elapsed time", () => {
  assert.equal(term.formatElapsed(1234), "1.2s");
  assert.equal(term.formatElapsed(65000), "1m 05s");
});
