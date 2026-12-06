import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { scan, scanDiff, diffPath, colorEnabled } from "./scan.mjs";

const cats = (text) => new Set(scan(text).hits.map((h) => h.category));
const SCRIPT = fileURLToPath(new URL("./scan.mjs", import.meta.url));

test("plain, concrete text is clean", () => {
  const r = scan("The cache cuts the median response from 420 ms to 80 ms. It is cleared on every deploy.");
  assert.equal(r.score, 0);
});

test("English clusters are found", () => {
  const c = cats("It plays a pivotal role, underscoring our commitment. It's not just faster — it's smarter. I hope this helps!");
  for (const k of ["significance", "trailing-ing", "negative-parallelism", "chat-residue"]) assert.ok(c.has(k), k);
});

test("words ending in ! are matched (Certainly!, Gerne!)", () => {
  assert.ok(cats("Certainly! Here is the text.").has("chat-residue"));
  assert.ok(cats("Gerne!").has("de-chat-residue"));
});

test("German patterns, including inverted word order", () => {
  const c = cats(
    "Darüber hinaus dient Stapel als zentrale Anlaufstelle, wodurch ein breites Spektrum abgedeckt wird. " +
      "Experten sind sich einig. Die App spielt eine entscheidende Rolle und ist nicht nur schnell, sondern auch nahtlos.",
  );
  for (const k of ["de-transition", "de-copula", "de-trailing", "de-weasel", "de-significance", "de-negative-parallelism", "de-vocabulary"]) {
    assert.ok(c.has(k), k);
  }
});

test("umlauts do not break word boundaries", () => {
  assert.ok(!cats("Die Rücklandschaftspflege ist teuer.").has("de-vocabulary"));
});

test("code blocks, inline code and plain URLs are ignored", () => {
  const r = scan("Run `leverage --robust`.\n```js\nconst crucial = true; // delve\n```\nSee https://example.org/pivotal");
  assert.equal(r.hits.length, 0);
});

test("placeholders and tool artifacts", () => {
  const c = cats("Signed by [Your Name] on 2026-XX-XX, see https://x.org/a?utm_source=chatgpt.com");
  assert.ok(c.has("placeholder"));
  assert.ok(c.has("tool-artifact"));
});

test("formatting: emoji heading and inline-header bullets", () => {
  const c = cats("## 🚀 Key Features And Benefits\n- **Speed:** fast");
  assert.ok(c.has("emoji-heading"));
  assert.ok(c.has("inline-header-bullet"));
});

test("em dash density", () => {
  assert.ok(cats("One — two — three — four.").has("em-dash-density"));
  assert.ok(!cats("One — two.").has("em-dash-density"));
});

test("diff mode scans only added lines of Markdown files, with real line numbers", () => {
  const diff = [
    "+++ b/README.md",
    "@@ -1,2 +10,2 @@",
    " unchanged line",
    "-removed pivotal line",
    "+This plays a pivotal role.",
    "+++ b/src/app.js",
    "@@ -1 +1 @@",
    "+const pivotal = 1;",
  ].join("\n");
  const [r, ...rest] = scanDiff(diff);
  assert.equal(rest.length, 0);
  assert.equal(r.name, "README.md");
  assert.deepEqual([...new Set(r.hits.map((h) => h.line))], [11]);
});

test("CLI: --fail-above exits 1, first file argument is kept", () => {
  const run = (args, input) => {
    try {
      execFileSync("node", [SCRIPT, ...args], { input, stdio: ["pipe", "pipe", "pipe"] });
      return 0;
    } catch (e) {
      return e.status;
    }
  };
  assert.equal(run(["-", "--fail-above", "3"], "It plays a pivotal role. I hope this helps!"), 1);
  assert.equal(run(["-", "--fail-above", "3"], "The cache is cleared on deploy."), 0);
  assert.equal(run([SCRIPT]), 0);
});

test("files with the ignore marker are skipped", () => {
  const r = scan("<!-- klartext: ignore-file -->\nIt plays a pivotal role.");
  assert.equal(r.ignored, true);
  assert.equal(r.hits.length, 0);
});

test("CLI works through a symlinked folder (how the skill is installed)", () => {
  const dir = mkdtempSync(join(tmpdir(), "klartext-"));
  symlinkSync(fileURLToPath(new URL("..", import.meta.url)), join(dir, "klartext"));
  const out = execFileSync("node", [join(dir, "klartext/scripts/scan.mjs"), "-"], { input: "It plays a pivotal role." }).toString();
  assert.match(out, /significance/);
});

test("diff: an added line starting with '++' stays content; '\\ No newline' does not shift lines", () => {
  const diff = [
    "--- a/notes.md",
    "+++ b/notes.md",
    "@@ -1,1 +1,3 @@",
    "-old",
    "\\ No newline at end of file",
    "+++ note",
    "+It plays a pivotal role.",
    "+last",
  ].join("\n");
  const [r] = scanDiff(diff);
  assert.equal(r.name, "notes.md");
  assert.deepEqual([...new Set(r.hits.map((h) => h.line))], [2]);
});

test("diff: git-quoted paths with umlauts and paths with a trailing tab", () => {
  assert.equal(diffPath('+++ "b/\\303\\234bersicht.md"'), "Übersicht.md");
  assert.equal(diffPath("+++ b/my notes.md\t"), "my notes.md");
  assert.equal(diffPath("+++ /dev/null"), null);
  const [r] = scanDiff(['+++ "b/\\303\\234bersicht.md"', "@@ -0,0 +1 @@", "+This is crucial."].join("\n"));
  assert.equal(r.name, "Übersicht.md");
  assert.equal(r.hits.length, 1);
});

test("diff: the ignore marker is honoured", () => {
  const [r] = scanDiff(["+++ b/x.md", "@@ -0,0 +1,2 @@", "+<!-- klartext: ignore-file -->", "+It plays a pivotal role."].join("\n"));
  assert.equal(r.ignored, true);
});

test("sentence-start rules match the word, not the punctuation before it", () => {
  const hits = scan("Text here. Darüber hinaus ist das gut. It is ok! Additionally, yes.").hits;
  assert.deepEqual(hits.map((h) => h.match).sort(), ["Additionally,", "Darüber hinaus"]);
  const h = hits.find((x) => x.match === "Darüber hinaus");
  assert.equal("Text here. Darüber hinaus".indexOf("Darüber"), h.col);
});

test("German headings may start with a preposition", () => {
  const cat = (t) => scan(t).hits.map((h) => h.category);
  assert.ok(!cat("## Mit Docker starten").includes("de-title-case-heading"));
  assert.ok(!cat("## Für Entwickler").includes("de-title-case-heading"));
  assert.ok(cat("## Stapel für Briefe Bei Bedarf").includes("de-title-case-heading"));
});

test("Title Case counts once when both the English and German rule match", () => {
  const hits = scan("## Welcome And Bei Stapel Today").hits.filter((h) => h.category.endsWith("title-case-heading"));
  assert.equal(hits.length, 1);
});

test("colour: FORCE_COLOR=0/false off, other values on, NO_COLOR off", () => {
  assert.equal(colorEnabled({}), true);
  assert.equal(colorEnabled({ FORCE_COLOR: "0" }), false);
  assert.equal(colorEnabled({ FORCE_COLOR: "false" }), false);
  assert.equal(colorEnabled({ FORCE_COLOR: "1" }), true);
  assert.equal(colorEnabled({ NO_COLOR: "1" }), false);
});

test("CLI: a pipe gets the plain list even with FORCE_COLOR=1", () => {
  const out = execFileSync("node", [SCRIPT, "-"], { input: "It plays a pivotal role.", env: { ...process.env, FORCE_COLOR: "1" } }).toString();
  assert.match(out, /significance \(1\)/);
  assert.doesNotMatch(out, /\x1b\[/);
});
