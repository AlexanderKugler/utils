import { test } from "node:test";
import assert from "node:assert/strict";
import { scan } from "./scan.mjs";
import { renderReport, textWidth, truncate } from "./render.mjs";

const render = (text, options = {}) => renderReport([scan(text, "t.md")], { color: false, width: 80, ...options });
const rows = (out) => out.split("\n").filter((line) => /^ {2}\s*\d+ {2}/.test(line)).map((line) => line.trim().split(/\s{2,}/));

test("one row per hit, sorted by line: line, pattern, text", () => {
  const out = render("Ich hoffe, das hilft!\nIn der heutigen schnelllebigen Welt spielt Post eine entscheidende Rolle.");
  assert.match(out, /LINE {2}PATTERN\s+MATCH/);
  assert.deepEqual(rows(out), [
    ["1", "chat residue", "Ich hoffe, das hilft"],
    ["2", "cliché", "In der heutigen schnelllebigen Welt"],
    ["2", "significance claim", "eine entscheidende Rolle"],
  ]);
});

test("every hit is a row, so the count matches the plain and JSON output", () => {
  const result = scan("Our tool plays a pivotal role.", "t.md");
  const out = render("Our tool plays a pivotal role.");
  assert.deepEqual(rows(out), [
    ["1", "significance claim", "plays a pivotal role"],
    ["1", "AI vocabulary", "pivotal"],
  ]);
  assert.equal(result.hits.length, 2);
  assert.match(out, /✘ 2 hits · rewrite/);
});

test("whole-line rules show only what they mean; Title Case once", () => {
  const out = rows(render("## 📬 Willkommen Bei Stapel\n- **Smart:** uses modernste tech"));
  assert.deepEqual(out.map((r) => r[1]), ["emoji in heading", "Title Case", "bold label bullet", "AI vocabulary"]);
  assert.equal(out[0][2], "📬");
  assert.equal(out[2][2], "**Smart:**");
});

test("rows fit the terminal and at most 100 columns", () => {
  const long = `Das ist gut, wodurch ${"sehr ".repeat(40)}viel abgedeckt wird.`;
  for (const width of [30, 60, 200]) {
    for (const line of render(long, { width }).split("\n")) assert.ok(textWidth(line) <= Math.min(width, 100), `${width}: ${line}`);
  }
});

test("a long file path is shortened from the start, the rating stays inside the table", () => {
  const name = `/very/${"deep/".repeat(30)}README.md`;
  const out = renderReport([scan("It plays a pivotal role.", name)], { color: false, width: 120 });
  const head = out.split("\n")[1];
  assert.ok(textWidth(head) <= 100, head);
  assert.match(head, /KLARTEXT {2}…\S*README\.md +[\d.]+ {2}rewrite$/);
});

test("in a very narrow terminal the MATCH column is left out", () => {
  const out = render("It plays a pivotal role.", { width: 30 });
  assert.match(out, /LINE {2}PATTERN\n/);
  assert.doesNotMatch(out, /MATCH/);
});

test("emoji with emoji presentation count two columns", () => {
  assert.equal(textWidth("✅ done"), 7);
  assert.equal(textWidth("a\u200db"), 2);
});

test("truncate handles very long text quickly", () => {
  const start = Date.now();
  truncate("x".repeat(200000), 50);
  assert.ok(Date.now() - start < 200);
});

test("clean text, last line and no colour codes without colour", () => {
  const out = render("The cache is cleared on every deploy.");
  assert.match(out, /✔ nothing found/);
  assert.match(out, /✔ 0 hits · clean/);
  assert.doesNotMatch(out, /\x1b\[/);
});

test("rating colour only in header and last line", () => {
  const out = renderReport([scan("It plays a pivotal role. I hope this helps!", "t.md")]);
  const colored = out.split("\n").filter((line) => line.includes("\x1b[31m"));
  assert.equal(colored.length, 2);
  assert.match(out, /✘ 3 hits · rewrite/);
});

test("the pattern column has one width across files", () => {
  const out = renderReport([scan("It plays a pivotal role.", "a.md"), scan("Darüber hinaus dient es als Hilfe.", "b.md")], { color: false });
  const textColumns = out
    .split("\n")
    .filter((line) => /^ {2}\s*\d+ {2}/.test(line))
    .map((line) => line.indexOf(line.trim().split(/\s{2,}/)[2]));
  assert.equal(new Set(textColumns).size, 1);
});

test("only the first 30 rows per file unless --all", () => {
  const text = Array.from({ length: 35 }, () => "This is crucial.").join("\n");
  assert.match(render(text), /5 more hits, --all shows all/);
  assert.doesNotMatch(render(text, { all: true }), /more hits/);
});
