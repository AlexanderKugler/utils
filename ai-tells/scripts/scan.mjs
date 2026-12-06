#!/usr/bin/env node
// Scans text for mechanical signs of AI writing (English + German).
// Usage: node scan.mjs <file...>   |   cat text | node scan.mjs -
// Options: --json  machine-readable output
// Heuristic only: a high score means "read closely", not "AI-written".

import { readFileSync } from "node:fs";

const RULES = [
  // [category, weight, regex]
  ["ai-vocabulary", 2, /\b(delv(e|es|ing)|tapestry|testament|pivotal|underscor(e|es|ed|ing)|meticulous(ly)?|intricac(y|ies)|intricate|interplay|vibrant|bolstered|garner(s|ed)?|showcas(e|es|ed|ing)|fostering|foster(s)?|boasts?|seamless(ly)?|multifaceted|leverag(e|es|ing)|enduring|crucial|robust|deep dive)\b/gi],
  ["ai-vocabulary", 1, /\b(enhanc(e|es|ed|ing)|highlight(s|ed|ing)?|align(s)? with|valuable|landscape|resonat(e|es)|realm|nuanced?)\b/gi],
  ["ai-vocabulary", 1, /(^|[.!?]\s+)Additionally,/g],
  ["significance", 3, /\b(stands as|serves as|is a testament|a testament to|plays? a (pivotal|crucial|vital|key|significant) role|key turning point|evolving landscape|indelible mark|deeply rooted|setting the stage for|marks? a (shift|milestone)|reflects? (the )?broader|focal point|shap(ed|ing) (the )?(conversations?|discussions?|debates?))\b/gi],
  ["trailing-ing", 2, /,\s+(highlighting|underscoring|emphasizing|ensuring|reflecting|symbolizing|contributing to|fostering|cultivating|showcasing|enhancing|solidifying|cementing)\b/gi],
  ["vague-connection", 1, /\b(in connection with|in association with|(widely|particularly|closely) associated with)\b/gi],
  ["weasel", 2, /\b(experts (say|argue|note|agree)|observers (have )?(note|noted|cited)|industry reports|some critics (argue|say)|it is widely (believed|recognized))\b/gi],
  ["negative-parallelism", 2, /\b(not (just|only|merely) [^.;]{1,60}?,? but( also)?|it'?s not [^.;]{1,40}?[,;—–-]\s*it'?s|rather than)\b/gi],
  ["hedging", 3, /\b(while (specific )?(details|information) (is|are) (limited|scarce)|not widely (available|documented|disclosed)|based on (the )?available information|in the (provided|available) (sources|search results)|it'?s important to note|it is important to note|does not by itself establish|should be (treated|presented|understood) as)\b/gi],
  ["chat-residue", 5, /\b(I hope this helps|Certainly!|Of course!|You'?re absolutely right|Would you like (me )?to|let me know if|is there anything else|as an AI language model|as of my last (knowledge|training) update|Great question)\b/gi],
  ["wrap-up", 2, /(^|\n)\s*(In summary|In conclusion|Overall|To sum up|Ultimately),/gi],
  ["promotional", 2, /\b(nestled|in the heart of|groundbreaking|renowned|diverse array|rich (cultural )?heritage|natural beauty|commitment to excellence|breathtaking|world-class|cutting-edge)\b/gi],
  ["procedural", 2, /\b(ensured (that )?[^.]{0,40}adheres|while (preserving|retaining|maintaining) (the )?(original|existing)|streamlined|improved (clarity|readability) and flow|enhanced clarity)\b/gi],
  ["placeholder", 5, /(\b20\d\d-(XX|xx)-(XX|xx)\b|INSERT_[A-Z_]+|PASTE_[A-Z_]+_HERE|\[(Your Name|Name|Company|Article Title \d*|Insert [^\]]+)\]|\((Add [^)]*here|If available)\)|example\.com\/\w+)/g],
  ["tool-artifact", 5, /(contentReference\[oaicite:\d+\]|utm_source=(chatgpt\.com|openai|copilot\.com)|referrer=grok\.com|↩)/g],
  // German
  ["de-significance", 3, /\b(eine (entscheidende|zentrale|wichtige|maßgebliche|bedeutende|tragende) Rolle|unterstreich(t|en)|zeugt von|ein (eindrucksvoller )?Beweis für|ein Zeugnis|Meilenstein|fungiert als|dient als)\b/gi],
  ["de-vocabulary", 1, /\b(nahtlos(e[nmrs]?)?|maßgeblich(e[nmrs]?)?|facettenreich(e[nmrs]?)?|vielfältig(e[nmrs]?)?|ganzheitlich(e[nmrs]?)?|eintauchen|tauchen .{0,20} ein|Landschaft)\b/gi],
  ["de-negative-parallelism", 2, /\bnicht nur [^.;]{1,60}?,? sondern( auch)?\b/gi],
  ["de-transition", 1, /(^|[.!?]\s+)(Darüber hinaus|Des Weiteren|Ferner)\b/g],
  ["de-hedging", 3, /\b(Es ist wichtig zu beachten|Es ist wichtig zu betonen|Es sei darauf hingewiesen|auf Basis der verfügbaren Informationen)\b/gi],
  ["de-wrap-up", 2, /(^|\n)\s*(Zusammenfassend (lässt sich sagen|kann man sagen)?|Insgesamt|Abschließend|Alles in allem),?/gi],
  ["de-chat-residue", 5, /\b(Ich hoffe, das hilft|Gerne!|Natürlich!|Lass mich wissen|Lassen Sie mich wissen|Möchtest du, dass ich|Kann ich sonst noch)\b/gi],
  ["de-cliche", 3, /\b(in der heutigen (schnelllebigen|digitalen) Welt|in Zeiten von|mehr denn je)\b/gi],
];

const LINE_RULES = [
  ["emoji-heading", 2, /^\s*(#{1,6}\s*|[-*]\s+)\p{Extended_Pictographic}/u],
  ["inline-header-bullet", 1, /^\s*[-*]\s+\*\*[^*]{1,40}:?\*\*:?\s/],
  ["title-case-heading", 1, /^#{2,6}\s+(?:[A-Z][a-z]+\s+){2,}(?:and|of|the|for|to|in)?\s*[A-Z][a-z]+\s*$/],
];

function scan(text, name) {
  const lines = text.split("\n");
  const hits = [];
  let inFence = false;
  let words = 0;
  let emDashes = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      if (!inFence && /^\s*```\s*wikitext/i.test(line)) hits.push({ line: i + 1, category: "tool-artifact", weight: 5, match: line.trim() });
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    words += (line.match(/\p{L}+/gu) || []).length;
    emDashes += (line.match(/—/g) || []).length;
    for (const [category, weight, re] of RULES) {
      re.lastIndex = 0;
      for (const m of line.matchAll(re)) hits.push({ line: i + 1, category, weight, match: m[0].trim() });
    }
    for (const [category, weight, re] of LINE_RULES) {
      if (re.test(line)) hits.push({ line: i + 1, category, weight, match: line.trim().slice(0, 60) });
    }
  }
  // Em dashes: flag density above ~1 per 150 words.
  const dashBudget = Math.max(1, Math.floor(words / 150));
  if (emDashes > dashBudget) hits.push({ line: 0, category: "em-dash-density", weight: emDashes - dashBudget, match: `${emDashes} em dashes in ${words} words` });

  const total = hits.reduce((s, h) => s + h.weight, 0);
  const score = words ? Math.round((total / words) * 1000) / 10 : 0; // weighted hits per 100 words
  return { name, words, score, hits };
}

function verdict(score) {
  if (score >= 6) return "strong cluster, rewrite";
  if (score >= 3) return "noticeable, review flagged lines";
  if (score >= 1) return "a few tells, probably fine";
  return "clean";
}

const args = process.argv.slice(2);
const json = args.includes("--json");
const inputs = args.filter((a) => a !== "--json");
if (!inputs.length) {
  console.error("usage: scan.mjs <file...> | scan.mjs -   [--json]");
  process.exit(2);
}

const results = inputs.map((p) => scan(readFileSync(p === "-" ? 0 : p, "utf8"), p === "-" ? "stdin" : p));

if (json) {
  console.log(JSON.stringify(results, null, 2));
} else {
  for (const r of results) {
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
