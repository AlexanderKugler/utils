// Terminal view of the scanner: one table row per hit, sorted by line.
//
//   KLARTEXT  demo.md                                 39.2  rewrite
//
//   LINE  PATTERN             MATCH
//      3  cliché              In der heutigen schnelllebigen Welt
//      3  significance claim  eine entscheidende Rolle
//     10  chat residue        Ich hoffe, das hilft
//
//   ✘ 3 hits · rewrite
//
// Colour only for the rating (header and last line); the table itself stays plain.
// Only used on a terminal; pipes get the plain list from scan.mjs.

const LABELS = {
  "ai-vocabulary": "AI vocabulary",
  significance: "significance claim",
  "trailing-ing": "trailing commentary",
  "vague-connection": "vague connection",
  weasel: "unnamed authority",
  "negative-parallelism": "not X, but Y",
  hedging: "hedging",
  "chat-residue": "chat residue",
  "wrap-up": "wrap-up",
  promotional: "promotional",
  procedural: "procedural phrase",
  placeholder: "placeholder",
  "tool-artifact": "tool artifact",
  "de-significance": "significance claim",
  "de-copula": "\"dient als\" for \"ist\"",
  "de-vocabulary": "AI vocabulary",
  "de-trailing": "trailing commentary",
  "de-weasel": "unnamed authority",
  "de-negative-parallelism": "not only … but",
  "de-transition": "transition",
  "de-hedging": "hedging",
  "de-wrap-up": "wrap-up",
  "de-chat-residue": "chat residue",
  "de-cliche": "cliché",
  "emoji-heading": "emoji in heading",
  "inline-header-bullet": "bold label bullet",
  "title-case-heading": "Title Case",
  "de-title-case-heading": "Title Case",
  "em-dash-density": "em dashes",
};

/** Rating of a score: kind (colour) and text. Thresholds as in scan.mjs. */
export function rating(score) {
  if (score >= 6) return { kind: "fail", text: "rewrite" };
  if (score >= 3) return { kind: "warn", text: "worth a closer look" };
  if (score >= 1) return { kind: "ok", text: "a few tells" };
  return { kind: "ok", text: "clean" };
}

const MAX_ROWS = 30; // rows per file without --all
const MAX_WIDTH = 100; // wider tables are hard to read, even in a wide terminal
const MARKS = { ok: "✔", warn: "!", fail: "✘" };

// Emoji and East Asian characters take two columns in a terminal; combining marks and format
// characters (zero-width joiner, variation selectors) take none.
function charWidth(ch) {
  if (/[\p{Mn}\p{Me}\p{Cf}]/u.test(ch)) return 0;
  if (/\p{Emoji_Presentation}/u.test(ch)) return 2; // ✅ ⭐ ❌ ⚡ 🚀 …
  const cp = ch.codePointAt(0);
  const wide =
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0x20000 && cp <= 0x3fffd);
  return wide ? 2 : 1;
}
export const textWidth = (text) => [...text].reduce((sum, ch) => sum + charWidth(ch), 0);

/** Cuts text to `width` columns, ending in "…". Linear: keeps a running width. */
export function truncate(text, width) {
  if (width <= 0) return "";
  if (textWidth(text) <= width) return text;
  let out = "";
  let used = 0;
  for (const ch of text) {
    const w = charWidth(ch);
    if (used + w > width - 1) break;
    out += ch;
    used += w;
  }
  return `${out}…`;
}

/** Like truncate, but keeps the end: "…/projects/app/README.md". */
function truncateStart(text, width) {
  if (textWidth(text) <= width) return text;
  const chars = [...text];
  let out = "";
  let used = 0;
  for (let i = chars.length - 1; i >= 0; i--) {
    const w = charWidth(chars[i]);
    if (used + w > width - 1) break;
    out = chars[i] + out;
    used += w;
  }
  return `…${out}`;
}

function palette(color) {
  const paint = (code) => (text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
  return {
    bold: paint("1"),
    dim: paint("2"),
    kind: { ok: paint("32"), warn: paint("33"), fail: paint("31") },
  };
}

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** The name as shown: the home folder as "~". */
function shortName(name) {
  const home = process.env.HOME;
  return home && name.startsWith(`${home}/`) ? `~${name.slice(home.length)}` : name;
}

/** Dim folder, bold file name. `shown` is the (possibly shortened) name to print. */
function fileName(shown, p) {
  const slash = shown.lastIndexOf("/");
  return slash < 0 ? p.bold(shown) : p.dim(shown.slice(0, slash + 1)) + p.bold(shown.slice(slash + 1));
}

/**
 * The text a hit stands for. Rules that look at the whole line show only what matters:
 * the emoji of a heading, the bold label of a list item, the heading text for Title Case.
 */
function shownText(hit, line) {
  if (hit.category === "emoji-heading") return /\p{Extended_Pictographic}/u.exec(line)?.[0] ?? hit.match;
  if (hit.category === "inline-header-bullet") return /\*\*[^*]+\*\*:?/.exec(line)?.[0] ?? hit.match;
  if (hit.category.endsWith("title-case-heading")) return line.replace(/^#+\s*/, "").trim();
  if (hit.category === "em-dash-density") return hit.match.replace(/(\d+) em dashes in (\d+) words/, "$1 in $2 words");
  return hit.match.replace(/^[,;:\s]+/, ""); // ", wodurch …" -> "wodurch …"
}

/**
 * Table rows of one file: one per hit, in line order. Every hit counts toward the score, so
 * every hit gets a row ("pivotal" inside "plays a pivotal role" too), and the count in the
 * last line matches the plain and JSON output.
 */
function rowsOf(result) {
  return [...result.hits]
    .sort((a, b) => a.line - b.line || (a.col ?? 0) - (b.col ?? 0) || (b.len ?? 0) - (a.len ?? 0))
    .map((hit) => ({
      line: hit.line,
      label: LABELS[hit.category] ?? hit.category,
      text: shownText(hit, result.source?.[hit.line] ?? hit.match),
    }));
}

/** "  KLARTEXT  ~/path/file.md   <right>", cut to `tableWidth`: the path loses its start first. */
function header(name, right, rightPaint, tableWidth, p) {
  const prefix = "  KLARTEXT  ";
  const room = Math.max(1, tableWidth - textWidth(prefix) - 3 - textWidth(right));
  const shown = truncateStart(shortName(name), room);
  const gap = Math.max(3, tableWidth - textWidth(prefix) - textWidth(shown) - textWidth(right));
  return `  ${p.bold("KLARTEXT")}  ${fileName(shown, p)}${" ".repeat(gap)}${rightPaint(right)}`;
}

function renderFile(result, { width, all, labelWidth: minLabelWidth }, p) {
  const tableWidth = Math.min(width, MAX_WIDTH);
  if (result.ignored) {
    return { lines: [header(result.name, "skipped (klartext: ignore-file)", p.dim, tableWidth, p), ""], count: 0 };
  }
  const { kind, text } = rating(result.score);
  const rows = rowsOf(result);
  const out = [header(result.name, `${result.score}  ${text}`, p.kind[kind], tableWidth, p), ""];

  if (rows.length === 0) {
    out.push(`  ${p.kind.ok("✔")} nothing found`, "");
    return { lines: out, count: 0 };
  }

  const shown = all ? rows : rows.slice(0, MAX_ROWS);
  const lineWidth = Math.max("LINE".length, ...shown.map((row) => String(row.line || "–").length));
  const labelWidth = Math.max(minLabelWidth, ...shown.map((row) => textWidth(row.label)));
  const pad = (value, size) => value + " ".repeat(Math.max(0, size - textWidth(value)));
  // In a very narrow terminal the MATCH column is left out rather than wrapping every row.
  const textRoom = tableWidth - 2 - lineWidth - 2 - labelWidth - 2;
  const withText = textRoom >= 8;

  out.push(p.dim(`  ${"LINE".padStart(lineWidth)}  ${withText ? `${pad("PATTERN", labelWidth)}  MATCH` : "PATTERN"}`));
  for (const row of shown) {
    const no = p.dim(String(row.line || "–").padStart(lineWidth));
    out.push(withText ? `  ${no}  ${pad(row.label, labelWidth)}  ${truncate(row.text, textRoom)}` : `  ${no}  ${row.label}`);
  }
  if (shown.length < rows.length) {
    out.push(p.dim(`  ${" ".repeat(lineWidth)}  … ${plural(rows.length - shown.length, "more hit", "more hits")}, --all shows all`));
  }
  out.push("");
  return { lines: out, count: rows.length };
}

/** The whole terminal report as one string. */
export function renderReport(results, { color = true, width = 100, all = false } = {}) {
  const p = palette(color);
  if (results.length === 0) return `  ${p.dim("No Markdown or text changes to scan.")}\n`;

  // One width for the pattern column across all files, so the tables line up.
  const labelWidth = Math.max(
    "PATTERN".length,
    ...results.filter((r) => !r.ignored).flatMap((r) => rowsOf(r).map((row) => textWidth(row.label))),
  );
  const out = [""];
  let total = 0;
  for (const result of results) {
    const { lines, count } = renderFile(result, { width, all, labelWidth }, p);
    out.push(...lines);
    total += count;
  }

  const scanned = results.filter((r) => !r.ignored);
  if (scanned.length > 0) {
    const { kind, text } = rating(Math.max(...scanned.map((r) => r.score)));
    const where = scanned.length > 1 ? ` in ${plural(scanned.length, "file", "files")}` : "";
    out.push(`  ${p.kind[kind](`${MARKS[kind]} ${plural(total, "hit", "hits")}${where} · ${text}`)}`, "");
  }
  return `${out.join("\n")}\n`;
}
