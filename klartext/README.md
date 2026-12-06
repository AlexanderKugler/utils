# klartext

A Claude Code skill that keeps text free of typical AI phrasing, in English and German. It comes with a scanner that also works without Claude.

The rules are based on Wikipedia's field guide [Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) (CC BY-SA 4.0). The German patterns are added here and are not from that guide.

## What it does

Claude loads the skill whenever it writes text for people: READMEs, commit messages, PR descriptions, letters, emails, UI copy. You don't call it for that.

To check an existing text, type in Claude Code:

```
/klartext README.md
/klartext               (then paste the text)
/klartext check the docs changed on this branch
```

Claude runs the scanner, reads the text itself, and suggests rewrites grouped by pattern.

## Install

```sh
mkdir -p ~/.claude/skills
ln -s ~/projects/utils/klartext ~/.claude/skills/klartext
```

Because it is a symlink, changes in this folder apply in Claude Code at once.

## Scanner

```sh
node scripts/scan.mjs README.md docs/*.md       # files
pbpaste | node scripts/scan.mjs -               # clipboard
git diff main | node scripts/scan.mjs --diff -  # only added lines in .md and .txt files
node scripts/scan.mjs --fail-above 3 out.txt    # exit 1 above score 3
node scripts/scan.mjs --json notes.md           # JSON output
node scripts/scan.mjs --all long.md             # terminal view: every hit, not only the first 30
```

In a terminal, the hits are shown as a table, one row per hit:

```
  KLARTEXT  demo.md                                          39.2  rewrite

  LINE  PATTERN                MATCH
     3  cliché                 In der heutigen schnelllebigen Welt
     3  significance claim     eine entscheidende Rolle
    10  chat residue           Ich hoffe, das hilft

  ✘ 3 hits · rewrite
```

In a pipe, and so when Claude runs it, the output is a plain list grouped by pattern.

The score is weighted hits per 100 words:

| Score | Meaning |
| --- | --- |
| below 1 | clean |
| 1 to 3 | a few tells, usually fine |
| 3 to 6 | worth a closer look |
| 6 and up | a cluster, rewrite |

The scanner finds words and phrases. It can't judge whether a sentence says anything, so the review by Claude matters more than the score. Code blocks, inline code and URLs are skipped. A file that lists the tells on purpose can opt out with the comment `<!-- klartext: ignore-file -->`.

To use it from Node, for example in the tests of an app that generates text:

```js
import { scan } from "../utils/klartext/scripts/scan.mjs";
assert.ok(scan(generatedText).score < 3);
```

## Files

| File | Content |
| --- | --- |
| `SKILL.md` | Instructions Claude follows: writing rules, rules per text type, review steps |
| `references/catalog.md` | All signs from the Wikipedia guide, and what does *not* count as a sign |
| `references/examples.md` | Before and after rewrites (commits, PRs, READMEs, letters, UI copy) |
| `references/prompt-block.md` | Ready-made block for system prompts of apps that generate text, in English and German |
| `scripts/scan.mjs` | Scanner |
| `scripts/render.mjs` | Terminal view as a table |

## Tests

```sh
node --test scripts/*.test.mjs
```
