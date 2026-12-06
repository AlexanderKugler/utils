---
name: ai-tells
description: Keeps prose free of the typical signs of AI writing (based on Wikipedia's "Signs of AI writing" field guide, plus German equivalents). Apply it whenever you write prose that a person will read: READMEs, docs, PR descriptions, commit messages, release notes, emails, letters, UI copy, blog or website text, and LLM system prompts that generate text for end users. Also use it when the user asks to check, review, "de-AI", humanize or clean up a text, or types /ai-tells with a file path or pasted text.
---

# AI tells

Source: [Wikipedia:Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) (CC BY-SA 4.0), condensed and adapted for everyday writing in English and German. The full catalog is in [references/catalog.md](references/catalog.md).

## The one idea behind all of it

Language models drift toward generic, positive, broadly agreeable prose. They swap **specific facts** for **claims about significance**. Removing the listed words alone fixes nothing. Fix the cause: say the concrete thing, or say nothing.

- Bad: "The new caching layer plays a pivotal role in enhancing performance, underscoring our commitment to a seamless user experience."
- Good: "The cache cuts the median API response from 420 ms to 80 ms."

## Mode 1: writing (apply silently)

When you write prose for a person, follow these rules. Do not mention the skill. Just write well.

1. **Concrete over significant.** No sentences that only say something is important, a testament, a milestone, or part of a broader trend. Give the number, the name, the date, or the actual effect.
2. **Plain verbs.** Use "is", "has", "uses" and "wrote". Avoid "serves as", "stands as", "boasts", "features", "functions as", "utilizes" and "showcases".
3. **No trailing "-ing" commentary.** Cut sentence endings like ", highlighting…", ", ensuring…", ", reflecting…", ", contributing to…" and ", fostering…".
4. **No negative parallelisms.** Avoid "not just X, but Y", "it's not X, it's Y", "Y rather than X" and "no X, no Y, just Z". State Y.
5. **No reflexive triads.** Do not group adjectives or phrases in threes for rhythm. Use as many items as there really are.
6. **Name the source or drop the claim.** No "experts say", "observers note", "industry reports" or "several sources".
7. **No hedging disclaimers.** Avoid "while details are limited", "based on available information", "it's important to note" and "should be treated as … rather than …". If something is unknown, say so once and plainly.
8. **No chat residue in deliverables.** Leave out "I hope this helps", "Certainly!", "Let me know if…" and "Would you like…" in files, commits, letters or copy.
9. **No wrap-ups.** No "In summary", "Overall" or "In conclusion" paragraph that repeats what was just said.
10. **Punctuation.** Use em dashes sparingly: at most one per paragraph, and none in short texts. Claude overuses them more than any other model. Prefer a comma, colon, parentheses or a new sentence. But do not swap them all for choppy 8-word sentences, because that is a newer tell.
11. **Formatting.** Use sentence case in headings, not Title Case. No emoji in headings or bullets. No bold scattered through running text. Do not use inline-header bullet lists ("**Speed:** …") for content that reads better as a paragraph. Use straight quotes in code and plain-text files.
12. **No placeholders left behind.** No `[Your Name]`, `2026-XX-XX`, `INSERT_URL_HERE` or `example.com/article`.
13. **Commit and PR text describes the change, not your diligence.** Avoid "ensured", "preserved", "streamlined", "enhanced clarity and flow" and "while retaining". Write what changed and why.

### Words to avoid (English)

Strongest when several appear together: *additionally* (at sentence start), *align with*, *boasts*, *bolstered*, *crucial*, *deep dive*, *delve*, *emphasizing*, *enduring*, *enhance*, *fostering*, *garner*, *highlight* (verb), *interplay*, *intricate/intricacies*, *landscape* (abstract), *meticulous(ly)*, *pivotal*, *robust*, *showcase*, *tapestry*, *testament*, *underscore* (verb), *valuable*, *vibrant*, *seamless*, *leverage*, *multifaceted*, *evolving landscape*, *indelible mark*, *deeply rooted*, *nestled*, *in the heart of*, *groundbreaking*, *renowned*.

### Words to avoid (German)

These are the same patterns in German. The list is my own adaptation and is not from the Wikipedia page.
*spielt eine entscheidende/zentrale/wichtige Rolle*, *unterstreicht*, *zeugt von*, *ist ein Beweis für / ein Zeugnis*, *Meilenstein*, *maßgeblich*, *nahtlos*, *vielfältig/facettenreich*, *lebendig* (abstrakt), *ganzheitlich*, *robust*, *eintauchen*, *Landschaft* (abstrakt), *fungiert als / dient als / stellt … dar* (statt „ist“), *nicht nur … sondern auch*, *Darüber hinaus / Des Weiteren* am Satzanfang, *Es ist wichtig zu beachten*, *Zusammenfassend lässt sich sagen*, *Insgesamt*, *in der heutigen schnelllebigen Welt*, *Ich hoffe, das hilft*, *Gerne!*, *Lass mich wissen*.

## Mode 2: review (when asked to check a text)

1. Get the text: a file path, pasted text, or the current diff.
2. Run the scanner for the mechanical tells:
   ```bash
   node ~/.claude/skills/ai-tells/scripts/scan.mjs <file...>   # or: pbpaste | node …/scan.mjs -
   ```
   It reports hits by line and category, plus a density score. Treat the score as a hint only.
3. Read the text yourself for what a scanner cannot see: generic significance claims, superficial "-ing" analysis, vague connections ("associated with" instead of the real relationship), triads, invented consensus, and a sudden shift in register.
4. Report briefly. Group findings by pattern, quote the line, and propose a concrete rewrite. When the fix needs a fact you don't have, ask for it. Do not invent one.
5. Rewrite the text only if asked, or offer to.

## What is NOT a tell (avoid false alarms)

Perfect grammar, formal or academic style, a single transition word, mixed casual and formal registers, "bland" prose and correct formatting all count for little on their own. People write like that too. Detection tools and gut feeling are unreliable. Count only **clusters** of signs, and never call a person's text "AI-written" as a verdict. Say "reads generic because…" instead.
