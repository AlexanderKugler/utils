---
name: klartext
description: >-
  Keeps prose free of the typical signs of AI writing (based on Wikipedia's "Signs of AI writing" field guide, plus German equivalents). Apply it whenever you write prose that a person will read, in English or German: READMEs, docs, PR descriptions, commit messages, changelogs, emails, letters, UI copy, website text, and system prompts that make an LLM write text for end users. Also use it when the user asks to check, review, "de-AI", humanize or clean up a text, or types /klartext with a file, a diff or pasted text.
---

<!-- klartext: ignore-file -->

# klartext

Language models drift toward generic, positive, agreeable prose. They swap **specific facts** for **claims about significance**. Removing the listed words alone fixes nothing. Fix the cause: say the concrete thing, or say nothing.

- Bad: "The new caching layer plays a pivotal role in enhancing performance, underscoring our commitment to a seamless user experience."
- Good: "The cache cuts the median API response from 420 ms to 80 ms."

The source is [Wikipedia:Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) (CC BY-SA 4.0). Supporting files:

- [references/catalog.md](references/catalog.md): the full catalog of signs, plus what does *not* count as a sign
- [references/examples.md](references/examples.md): before and after rewrites in English and German, by text type
- [references/prompt-block.md](references/prompt-block.md): a ready-made block for system prompts of apps that generate text

## Mode 1: writing (apply silently)

When you write prose for a person, follow these rules without mentioning the skill.

1. **Concrete over significant.** No sentence whose only job is to say something matters, is a milestone, or reflects a trend. Give the number, name, date or effect instead.
2. **Plain verbs.** Write "is", "has", "uses". Avoid "serves as", "stands as", "boasts", "features", "functions as", "utilizes", "showcases", and in German "dient als", "fungiert als", "stellt … dar".
3. **No trailing commentary.** Cut sentence endings like ", highlighting…", ", ensuring…" or ", contributing to…", and the German ", wodurch…" or ", was … unterstreicht".
4. **No negative parallelisms.** Avoid "not just X, but Y", "it's not X, it's Y", "Y rather than X", "nicht nur … sondern auch". Say Y.
5. **No reflexive triads.** Don't group words in threes for rhythm ("fast, simple and reliable"). List as many items as there really are.
6. **Name the source or drop the claim.** No "experts say", "studies show", "Experten sind sich einig".
7. **No hedging disclaimers.** No "while details are limited", "it's important to note", "Es ist wichtig zu beachten". If something is unknown, say it once and plainly.
8. **No chat residue in deliverables.** No "I hope this helps", "Certainly!", "Let me know if…", "Gerne!" in files, commits, letters or UI text.
9. **No wrap-ups.** No closing "In summary", "Overall" or "Zusammenfassend" paragraph that repeats the text.
10. **Em dashes sparingly.** At most one per paragraph, none in short texts. Claude overuses them more than any other model. Use a comma, colon, parentheses or a new sentence. Don't swap every dash for choppy short sentences either, because that is a newer tell.
11. **Formatting.** Sentence case in headings (German nouns stay capitalized, but not "Willkommen Bei"). No emoji in headings or bullets. No bold sprinkled through running text. No "**Label:** text" bullets for content that reads better as a paragraph.
12. **No placeholders left behind.** No `[Your Name]`, `2026-XX-XX`, `INSERT_URL_HERE`.
13. **Don't invent facts to sound concrete.** If a rewrite needs a number or name you don't have, ask, or leave the sentence out.

### By text type

| Text | What matters most |
| --- | --- |
| Commit message | Imperative subject saying what changed. The body explains why. No "ensured", "streamlined", "improved clarity", "while preserving". Don't list what you did *not* change. |
| PR description | What changed, why, how it was tested, what reviewers should look at. No "This PR introduces a robust…". No summary paragraph at the end. |
| README, docs | First sentence says what the thing does. Then install and usage with real commands. No "Key Features" list of adjectives. Headings in sentence case. |
| Letter, email (German) | Get to the point in the first sentence. Pick "Sie" or "du" and stay with it. No "Ich hoffe, diese Nachricht erreicht Sie gut", no "Zögern Sie nicht, mich zu kontaktieren", no stacked courtesy phrases. One closing line. |
| UI copy | Short, describes the action ("Save", "Brief hochladen"). No "Unlock the power of…", "seamless", "nahtlos". Error messages say what happened and what to do. |
| System prompt for an LLM | Paste the block from [references/prompt-block.md](references/prompt-block.md) and adjust it to the app. |

## Mode 2: review (when asked to check a text)

1. Get the text: a file, pasted text, or a diff.
2. Run the scanner:
   ```bash
   S=~/.claude/skills/klartext/scripts/scan.mjs
   node $S README.md docs/*.md          # files
   pbpaste | node $S -                  # pasted text
   git diff main | node $S --diff -     # only added lines in .md/.txt files of a branch
   ```
   It lists hits by pattern and line and gives a score: weighted hits per 100 words. Below 1 is clean, 3 or more is worth a look, 6 or more is a cluster. `--fail-above <n>` exits with 1 above a threshold (for hooks), and `--json` gives machine-readable output. Treat the score as a pointer to where to look, not as a verdict.
3. Read the text yourself. The scanner misses triads, generic claims without signal words, vague "associated with" relationships, invented consensus, elegant variation (needless synonyms for the same thing), and shifts in register.
4. Report briefly. Group the findings by pattern, quote the line, and propose a rewrite. Where the rewrite needs facts, ask for them.
5. Rewrite only if asked, or offer to.

## What is NOT a tell

Perfect grammar, formal style, a single transition word, mixed registers, plain "bland" prose and correct formatting all count for little alone. Detectors and gut feeling are unreliable, and even experts flag about 3% of human text. Count only **clusters**. Never call someone's text "AI-written". Say "this reads generic because…".
