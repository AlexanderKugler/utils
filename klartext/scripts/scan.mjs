#!/usr/bin/env node
// Scans text for mechanical signs of AI writing (English + German).
// Heuristic only: a high score means "read closely", not "AI-written".
//
//   node scan.mjs <file...>              scan files
//   pbpaste | node scan.mjs -            scan stdin
//   git diff | node scan.mjs --diff -    scan only added lines of a diff
//
// Options:
//   --json             machine-readable output
//   --diff             input is a unified diff; only "+" lines are scanned
//   --fail-above <n>   exit 1 if any input scores above n (for hooks and CI)
//   --all              terminal view: show every hit, not only the first 30 per file
//
// On a terminal the hits are shown as a table (render.mjs); in a pipe, and so for Claude, the
// output is a plain list grouped by pattern.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Unicode-aware word boundaries: \b ignores umlauts and breaks after "!".
const W = (source, flags = "gi") => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`, flags + "u");
const START = "(?<=^|[.!?:]\\s+)"; // sentence start; a lookbehind, so the match starts at the word

// [category, weight, regex]
export const RULES = [
  // English
  ["ai-vocabulary", 2, W("delv(?:e|es|ing)|tapestry|testament|pivotal|underscor(?:e|es|ed|ing)|meticulous(?:ly)?|intricac(?:y|ies)|intricate|interplay|vibrant|bolstered|garner(?:s|ed)?|showcas(?:e|es|ed|ing)|foster(?:s|ing)?|boasts?|seamless(?:ly)?|multifaceted|enduring|crucial|deep dive|game[- ]changer|unlock(?:s|ing)? the (?:power|potential)")],
  ["ai-vocabulary", 1, W("enhanc(?:e|es|ed|ing)|highlight(?:s|ed|ing)?|align(?:s)? with|valuable|landscape|resonat(?:e|es)|realm|leverag(?:e|es|ing)|robust|elevate(?:s)?|empower(?:s|ing)?|navigat(?:e|ing) the")],
  ["ai-vocabulary", 1, new RegExp(`${START}(?:Additionally|Furthermore|Moreover|Notably),`, "gu")],
  ["significance", 3, W("stands as|serves as|is a testament|plays? an? (?:pivotal|crucial|vital|key|significant|central) role|key turning point|evolving landscape|indelible mark|deeply rooted|setting the stage for|marks? an? (?:shift|milestone|turning point)|reflects? (?:the )?broader|focal point|shap(?:ed|ing) (?:the )?(?:conversations?|discussions?|debates?)")],
  ["trailing-ing", 2, /,\s+(?:highlighting|underscoring|emphasizing|ensuring|reflecting|symbolizing|contributing to|fostering|cultivating|showcasing|enhancing|solidifying|cementing|paving the way)(?![\p{L}])/giu],
  ["vague-connection", 1, W("in connection with|in association with|(?:widely|particularly|closely) associated with")],
  ["weasel", 2, W("experts (?:say|argue|note|agree)|observers (?:have )?(?:note|noted|cited)|industry reports|some critics (?:argue|say)|it is widely (?:believed|recognized)|many (?:people|users) (?:say|believe|feel)")],
  ["negative-parallelism", 2, W("not (?:just|only|merely) [^.;\\n]{1,60}?,? but(?: also)?|it'?s not [^.;\\n]{1,40}?[,;—–-]\\s*it'?s|no [^.;\\n]{1,25}, no [^.;\\n]{1,25}, just")],
  ["negative-parallelism", 1, W("rather than")],
  ["hedging", 3, W("while (?:specific )?(?:details|information) (?:is|are) (?:limited|scarce)|not widely (?:available|documented|disclosed)|based on (?:the )?available information|in the (?:provided|available) (?:sources|search results)|it'?s (?:important|worth) (?:to note|noting)|it is (?:important|worth) (?:to note|noting)|does not by itself establish|should be (?:treated|presented|understood) as")],
  ["chat-residue", 5, W("I hope this helps|Certainly!|Of course!|Absolutely!|Great question|You'?re absolutely right|Would you like (?:me )?to|let me know if|is there anything else|as an AI language model|as of my last (?:knowledge|training) update|Happy to help")],
  ["wrap-up", 2, /(?:^|\n)\s*(?:In summary|In conclusion|Overall|To sum up|Ultimately),/giu],
  ["promotional", 2, W("nestled|in the heart of|groundbreaking|renowned|diverse array|rich (?:cultural )?heritage|natural beauty|commitment to excellence|breathtaking|world-class|cutting-edge|state-of-the-art|best-in-class")],
  ["procedural", 2, W("ensured (?:that )?[^.\\n]{0,40}adheres|while (?:preserving|retaining|maintaining) (?:the )?(?:original|existing)|streamlined|improved (?:clarity|readability) and flow|enhanced clarity")],
  ["placeholder", 5, /(?:\b20\d\d-(?:XX|xx)-(?:XX|xx)\b|INSERT_[A-Z_]+|PASTE_[A-Z_]+_HERE|\[(?:Your Name|Name|Company|Article Title \d*|Insert [^\]]+|Dein Name|Ihr Name|Firma|Datum)\]|\((?:Add [^)]*here|If available)\)|example\.com\/\w+)/gu],
  ["tool-artifact", 5, /(?:contentReference\[oaicite:\d+\]|utm_source=(?:chatgpt\.com|openai|copilot\.com)|referrer=grok\.com|↩)/gu],

  // German
  ["de-significance", 3, W("(?:eine|einen) (?:entscheidende[n]?|zentrale[n]?|wichtige[n]?|maßgebliche[n]?|bedeutende[n]?|tragende[n]?) (?:Rolle|Beitrag)|unterstreich(?:t|en)|zeugt von|(?:ein )?(?:eindrucksvoller |lebendiger )?Beweis für|ein Zeugnis|Meilenstein|Aushängeschild|Dreh- und Angelpunkt")],
  ["de-copula", 2, W("(?:dient|fungiert|diente|fungierte)(?: [\\p{L}-]+){0,3} als")],
  ["de-vocabulary", 1, W("nahtlos(?:e[nmrs]?)?|maßgeblich(?:e[nmrs]?)?|facettenreich(?:e[nmrs]?)?|vielfältig(?:e[nmrs]?)?|ganzheitlich(?:e[nmrs]?)?|eintauchen|Landschaft|bereicher(?:n|t)|innovativ(?:e[nmrs]?)?|modernste[nmrs]?|Mehrwert")],
  ["de-trailing", 2, /, (?:wodurch|womit|was) [^.\n]{0,60}(?:unterstreicht|verdeutlicht|ermöglicht|gewährleistet|sicherstellt|beiträgt|abgedeckt wird)(?![\p{L}])/giu],
  ["de-weasel", 2, W("Experten (?:sind sich einig|betonen|sagen|warnen)|Studien zeigen|Kritiker (?:bemängeln|argumentieren)|es ist allgemein bekannt|viele (?:Nutzer|Menschen) (?:schätzen|sagen)")],
  ["de-negative-parallelism", 2, W("nicht nur [^.;\\n]{1,60}?,? sondern(?: auch)?|es geht nicht (?:nur )?um [^.;\\n]{1,40}, sondern")],
  ["de-transition", 1, new RegExp(`${START}(?:Darüber hinaus|Des Weiteren|Ferner|Nicht zuletzt)(?![\\p{L}])`, "gu")],
  ["de-hedging", 3, W("Es ist wichtig zu (?:beachten|betonen)|Es sei darauf hingewiesen|Es ist erwähnenswert|auf Basis der verfügbaren Informationen")],
  ["de-wrap-up", 2, /(?:^|\n)\s*(?:Zusammenfassend(?: lässt sich sagen| kann man sagen)?|Insgesamt|Abschließend|Alles in allem|Fazit:)/gu],
  ["de-chat-residue", 5, W("Ich hoffe,? das hilft|Gerne!|Natürlich!|Lass mich wissen|Lassen Sie mich wissen|Möchtest du,? dass ich|Kann ich sonst noch|Gute Frage")],
  ["de-cliche", 3, W("in der heutigen (?:schnelllebigen|digitalen|modernen) Welt|in Zeiten von|mehr denn je|auf ein neues Level|das nächste Level")],
];

export const LINE_RULES = [
  ["emoji-heading", 2, /^\s*(?:#{1,6}\s*|[-*]\s+)\p{Extended_Pictographic}/u],
  ["inline-header-bullet", 1, /^\s*[-*]\s+\*\*[^*]{1,40}:?\*\*:?\s/],
  ["title-case-heading", 1, /^#{2,6}\s+(?:\p{Extended_Pictographic}\s*)?(?:[A-Z]\w+\s+){2,}(?:and|of|the|for|to|in)?\s*[A-Z]\w+\s*$/u],
  // A heading may start with "Mit" or "Für"; only a capitalised preposition after another word is a tell.
  ["de-title-case-heading", 1, /^#{1,6}\s+\S.*\s(?:Bei|Mit|Für|Und|Von|Zu|Auf)\s+[A-ZÄÖÜ]/u],
];

// Inline code and URLs are not prose; blank them so they are not flagged.
const stripCode = (line) => line.replace(/`[^`]*`/g, (m) => " ".repeat(m.length)).replace(/https?:\/\/(?!\S*(?:utm_source|referrer=grok|example\.com\/))\S+/g, (m) => " ".repeat(m.length));

const indentOf = (text) => text.length - text.trimStart().length;

/** Scan prose. `lines` is an array of { no, text } so diffs keep their real line numbers. */
export function scanLines(lines, name) {
  const hits = [];
  const source = {}; // original text of every line with a hit, for the terminal view
  let inFence = false;
  let words = 0;
  let emDashes = 0;
  for (const { no, text: raw } of lines) {
    if (/^\s*```/.test(raw)) {
      if (!inFence && /^\s*```\s*wikitext/i.test(raw)) {
        hits.push({ line: no, col: indentOf(raw), len: raw.trim().length, category: "tool-artifact", weight: 5, match: raw.trim() });
        source[no] = raw;
      }
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const line = stripCode(raw);
    words += (line.match(/\p{L}+/gu) || []).length;
    emDashes += (line.match(/—/g) || []).length;
    for (const [category, weight, re] of RULES) {
      for (const m of line.matchAll(re)) {
        const match = m[0].trim();
        // Column and length of the trimmed match, so the terminal view can mark it in the line.
        hits.push({ line: no, col: m.index + indentOf(m[0]), len: match.length, category, weight, match });
        source[no] = raw;
      }
    }
    for (const [category, weight, re] of LINE_RULES) {
      // The English and German Title Case rules describe the same tell; count it once.
      if (category === "de-title-case-heading" && hits.some((h) => h.line === no && h.category === "title-case-heading")) continue;
      if (re.test(raw)) {
        hits.push({ line: no, col: indentOf(raw), len: raw.trim().length, category, weight, match: raw.trim().slice(0, 60) });
        source[no] = raw;
      }
    }
  }
  // Em dashes: allow about one per 150 words.
  const dashBudget = Math.max(1, Math.floor(words / 150));
  if (emDashes > dashBudget) hits.push({ line: 0, category: "em-dash-density", weight: emDashes - dashBudget, match: `${emDashes} em dashes in ${words} words` });

  const total = hits.reduce((s, h) => s + h.weight, 0);
  const score = words ? Math.round((total / words) * 1000) / 10 : 0; // weighted hits per 100 words
  const result = { name, words, score, hits };
  // Not part of --json output: only the terminal view needs the line texts.
  Object.defineProperty(result, "source", { value: source, enumerable: false });
  return result;
}

// A file that lists the tells on purpose (like this skill's own docs) opts out with this marker.
export const IGNORE_MARKER = "klartext: ignore-file";
const IGNORE_LINE = /^\s*<!--\s*klartext: ignore-file\s*-->\s*$/m;

const ignoredResult = (name) => ({ name, words: 0, score: 0, hits: [], ignored: true });

export const scan = (text, name = "text") =>
  IGNORE_LINE.test(text) ? ignoredResult(name) : scanLines(text.split("\n").map((t, i) => ({ no: i + 1, text: t })), name);

/**
 * The path of a "+++ " header line. git quotes paths with special characters in C style
 * (umlauts as octal bytes, `+++ "b/\303\234bersicht.md"`) and may add a tab after paths with spaces.
 */
export function diffPath(header) {
  let path = header.slice(4).replace(/\t.*$/, "");
  if (path.startsWith('"') && path.endsWith('"')) {
    const bytes = [];
    const body = path.slice(1, -1);
    for (let i = 0; i < body.length; i++) {
      if (body[i] !== "\\") {
        bytes.push(...Buffer.from(body[i]));
        continue;
      }
      const next = body[++i];
      if (/[0-7]/.test(next)) {
        bytes.push(Number.parseInt(body.slice(i, i + 3), 8));
        i += 2;
      } else {
        bytes.push(({ n: 10, t: 9, '"': 34, "\\": 92 })[next] ?? next.charCodeAt(0));
      }
    }
    path = Buffer.from(bytes).toString("utf8");
  }
  return path === "/dev/null" ? null : path.replace(/^b\//, "");
}

/**
 * Split a unified diff into added lines per file (Markdown and text files only). Hunk lengths
 * from the "@@" lines tell content apart from headers, so an added line "++ x" stays content.
 * A file with the ignore marker (in the diff or on disk) is skipped.
 */
export function scanDiff(diff) {
  const files = new Map();
  let file = null;
  let no = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (const line of diff.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      if (line.startsWith("\\")) continue; // "\ No newline at end of file"
      if (line.startsWith("+")) {
        if (file) files.get(file).push({ no, text: line.slice(1) });
        no++;
        newLeft--;
      } else if (line.startsWith("-")) {
        oldLeft--;
      } else {
        no++;
        oldLeft--;
        newLeft--;
      }
      continue;
    }
    if (line.startsWith("+++ ")) {
      const path = diffPath(line);
      file = path && (/\.(md|mdx|txt|markdown)$/i.test(path) || path.endsWith("COMMIT_EDITMSG")) ? path : null;
      if (file && !files.has(file)) files.set(file, []);
    } else if (line.startsWith("@@")) {
      const m = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (!m) continue;
      oldLeft = m[1] === undefined ? 1 : Number(m[1]);
      no = Number(m[2]);
      newLeft = m[3] === undefined ? 1 : Number(m[3]);
    }
  }
  return [...files].map(([name, lines]) => {
    const marked = lines.some(({ text }) => IGNORE_LINE.test(text));
    const onDisk = !marked && existsSync(name) && IGNORE_LINE.test(readFileSync(name, "utf8"));
    return marked || onDisk ? ignoredResult(name) : scanLines(lines, name);
  });
}

export function verdict(score) {
  if (score >= 6) return "strong cluster, rewrite";
  if (score >= 3) return "noticeable, review flagged lines";
  if (score >= 1) return "a few tells, probably fine";
  return "clean";
}

async function main(argv) {
  const json = argv.includes("--json");
  const diff = argv.includes("--diff");
  const failIdx = argv.indexOf("--fail-above");
  const failAbove = failIdx >= 0 ? Number(argv[failIdx + 1]) : Infinity;
  const valueIdx = failIdx >= 0 ? failIdx + 1 : -1;
  const inputs = argv.filter((a, i) => i !== valueIdx && (a === "-" || !a.startsWith("-")));
  if (!inputs.length || argv.includes("--help") || argv.includes("-h")) {
    console.error("usage: scan.mjs <file...> | scan.mjs -   [--diff] [--json] [--all] [--fail-above <score>]");
    return 2;
  }
  const read = (p) => readFileSync(p === "-" ? 0 : p, "utf8");
  const results = diff
    ? inputs.flatMap((p) => scanDiff(read(p)))
    : inputs.map((p) => scan(read(p), p === "-" ? "stdin" : p));

  // On a terminal: the table. In pipes (and for Claude): the plain list below, whatever
  // FORCE_COLOR says. FORCE_COLOR and NO_COLOR only switch colour on or off.
  if (json) {
    console.log(JSON.stringify(results, null, 2));
  } else if (process.stdout.isTTY) {
    const { renderReport } = await import("./render.mjs");
    const color = colorEnabled(process.env);
    process.stdout.write(renderReport(results, { color, width: process.stdout.columns || 100, all: argv.includes("--all") }));
  } else {
    if (!results.length) console.log("No Markdown or text changes to scan.");
    for (const r of results) {
      if (r.ignored) {
        console.log(`\n${r.name}: skipped (${IGNORE_MARKER})`);
        continue;
      }
      console.log(`\n${r.name}: ${r.words} words, score ${r.score} (${verdict(r.score)})`);
      const byCat = {};
      for (const h of r.hits) (byCat[h.category] ||= []).push(h);
      for (const [cat, hs] of Object.entries(byCat).sort((a, b) => b[1].length - a[1].length)) {
        console.log(`  ${cat} (${hs.length})`);
        for (const h of hs.slice(0, 12)) console.log(`    ${h.line ? "L" + h.line : "  "}  ${h.match}`);
        if (hs.length > 12) console.log(`    … ${hs.length - 12} more`);
      }
    }
  }
  return results.some((r) => r.score > failAbove) ? 1 : 0;
}

/** Colour on a terminal: FORCE_COLOR=0/false turns it off, any other FORCE_COLOR on, NO_COLOR off. */
export function colorEnabled(env) {
  if (env.FORCE_COLOR !== undefined) return !["0", "false"].includes(env.FORCE_COLOR);
  return !env.NO_COLOR;
}

// Run as a command, also through a symlink such as ~/.claude/skills/klartext.
const isMain = () => {
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
};
if (isMain()) process.exitCode = await main(process.argv.slice(2));
