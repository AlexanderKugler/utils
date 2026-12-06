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

import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
// Shared look of all utils: banner, marks, verdict line.
import term from "../../lib/term.cjs";

// Unicode-aware word boundaries: \b ignores umlauts and breaks after "!".
const W = (source, flags = "gi") => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`, flags + "u");
const START = "(?:^|[.!?:]\\s+)"; // sentence start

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
  ["de-title-case-heading", 1, /^#{1,6}\s+.*\b(?:Bei|Mit|Für|Und|Von|Zu|Auf)\s+[A-ZÄÖÜ]/u],
];

// Inline code and URLs are not prose; blank them so they are not flagged.
const stripCode = (line) => line.replace(/`[^`]*`/g, (m) => " ".repeat(m.length)).replace(/https?:\/\/(?!\S*(?:utm_source|referrer=grok|example\.com\/))\S+/g, (m) => " ".repeat(m.length));

/** Scan prose. `lines` is an array of { no, text } so diffs keep their real line numbers. */
export function scanLines(lines, name) {
  const hits = [];
  let inFence = false;
  let words = 0;
  let emDashes = 0;
  for (const { no, text: raw } of lines) {
    if (/^\s*```/.test(raw)) {
      if (!inFence && /^\s*```\s*wikitext/i.test(raw)) hits.push({ line: no, category: "tool-artifact", weight: 5, match: raw.trim() });
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const line = stripCode(raw);
    words += (line.match(/\p{L}+/gu) || []).length;
    emDashes += (line.match(/—/g) || []).length;
    for (const [category, weight, re] of RULES) {
      for (const m of line.matchAll(re)) hits.push({ line: no, category, weight, match: m[0].trim() });
    }
    for (const [category, weight, re] of LINE_RULES) {
      if (re.test(raw)) hits.push({ line: no, category, weight, match: raw.trim().slice(0, 60) });
    }
  }
  // Em dashes: allow about one per 150 words.
  const dashBudget = Math.max(1, Math.floor(words / 150));
  if (emDashes > dashBudget) hits.push({ line: 0, category: "em-dash-density", weight: emDashes - dashBudget, match: `${emDashes} em dashes in ${words} words` });

  const total = hits.reduce((s, h) => s + h.weight, 0);
  const score = words ? Math.round((total / words) * 1000) / 10 : 0; // weighted hits per 100 words
  return { name, words, score, hits };
}

// A file that lists the tells on purpose (like this skill's own docs) opts out with this marker.
export const IGNORE_MARKER = "klartext: ignore-file";

export const scan = (text, name = "text") =>
  /^\s*<!--\s*klartext: ignore-file\s*-->\s*$/m.test(text) ? { name, words: 0, score: 0, hits: [], ignored: true } : scanLines(text.split("\n").map((t, i) => ({ no: i + 1, text: t })), name);

/** Split a unified diff into added lines per file (Markdown and text files only). */
export function scanDiff(diff) {
  const files = new Map();
  let file = null;
  let no = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      const path = line.slice(4).replace(/^b\//, "");
      file = /\.(md|mdx|txt|markdown)$/i.test(path) || path === "COMMIT_EDITMSG" ? path : null;
      if (file && !files.has(file)) files.set(file, []);
    } else if (line.startsWith("@@")) {
      no = Number(/\+(\d+)/.exec(line)?.[1] ?? 1);
    } else if (file && line.startsWith("+")) {
      files.get(file).push({ no: no++, text: line.slice(1) });
    } else if (!line.startsWith("-")) {
      no++;
    }
  }
  return [...files].map(([name, lines]) => scanLines(lines, name));
}

/** Rating of a score: kind (for colour and mark) and a short text. */
export function rate(score) {
  if (score >= 6) return { kind: "fail", text: "rewrite" };
  if (score >= 3) return { kind: "warn", text: "worth a closer look" };
  if (score >= 1) return { kind: "ok", text: "a few tells" };
  return { kind: "ok", text: "clean" };
}

export const verdict = (score) => rate(score).text;

/** Terminal report: a banner per file, findings grouped by pattern, one verdict line at the end. */
function printReport(results) {
  const s = term.styles(term.colorEnabled(process.stdout));
  const width = process.stdout.columns || 80;
  const colorOf = { ok: s.green, warn: s.yellow, fail: s.red };
  if (!results.length) {
    console.log(`${term.INDENT}${s.dim("No Markdown or text changes to scan.")}`);
    return;
  }
  for (const r of results) {
    const { kind, text } = rate(r.score);
    const right = r.ignored ? s.dim("skipped (ignore marker)") : colorOf[kind](`score ${r.score} · ${text}`);
    console.log(term.banner({ tool: "klartext", title: r.name, subtitle: r.ignored ? null : `${r.words} words`, right }, { s, width }));
    if (r.ignored) {
      console.log("");
      continue;
    }
    const byCat = {};
    for (const h of r.hits) (byCat[h.category] ||= []).push(h);
    const groups = Object.entries(byCat).sort((a, b) => b[1].length - a[1].length);
    if (groups.length) console.log("");
    for (const [cat, hs] of groups) {
      console.log(`${term.INDENT}${s.mark.warn} ${s.bold(cat)} ${s.dim(`(${hs.length})`)}`);
      for (const h of hs.slice(0, 12)) console.log(`${term.INDENT}    ${s.dim((h.line ? `L${h.line}` : "").padEnd(5))}${h.match}`);
      if (hs.length > 12) console.log(`${term.INDENT}    ${s.dim(`… ${hs.length - 12} more`)}`);
    }
    console.log("");
  }
  const scanned = results.filter((r) => !r.ignored);
  if (!scanned.length) return;
  const worst = Math.max(...scanned.map((r) => r.score));
  const { kind, text } = rate(worst);
  const detail = scanned.length > 1 ? `highest score ${worst} in ${scanned.length} files` : `score ${worst}`;
  console.log(term.verdict(kind, text, s, detail));
}

function main(argv) {
  const json = argv.includes("--json");
  const diff = argv.includes("--diff");
  const failIdx = argv.indexOf("--fail-above");
  const failAbove = failIdx >= 0 ? Number(argv[failIdx + 1]) : Infinity;
  const valueIdx = failIdx >= 0 ? failIdx + 1 : -1;
  const inputs = argv.filter((a, i) => i !== valueIdx && (a === "-" || !a.startsWith("-")));
  if (!inputs.length || argv.includes("--help") || argv.includes("-h")) {
    console.error("Usage: scan.mjs <file...> | scan.mjs -   [--diff] [--json] [--fail-above <score>]");
    return 2;
  }
  const read = (p) => readFileSync(p === "-" ? 0 : p, "utf8");
  const results = diff
    ? inputs.flatMap((p) => scanDiff(read(p)))
    : inputs.map((p) => scan(read(p), p === "-" ? "stdin" : p));

  if (json) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    printReport(results);
  }
  return results.some((r) => r.score > failAbove) ? 1 : 0;
}

// Run as a command, also through a symlink such as ~/.claude/skills/klartext.
const isMain = () => {
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
};
if (isMain()) process.exitCode = main(process.argv.slice(2));
