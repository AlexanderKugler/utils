<!-- ai-tells: ignore-file -->

# Catalog of AI writing signs

This is a condensed version of [Wikipedia:Signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing) (CC BY-SA 4.0), as fetched in December 2026. Wikipedia-specific items (wikitext, AfC, edit summaries) are shortened and mapped to general writing where possible.

The page describes these signs and does not prescribe fixes. Each one is a symptom. The real problem is missing specificity, missing sources, or a slanted tone.

As of late 2026, the most common signs in new text are leftover Markdown, procedural change summaries, hedging disclaimers about sources, vague "connected/associated with" phrasing, and undue emphasis on what databases or records "list".

## 1. Content

| Pattern | Watch for | Fix |
|---|---|---|
| Undue significance or legacy | stands/serves as, is a testament/reminder, a pivotal/crucial/key role/moment, underscores its importance, reflects broader, enduring/lasting, setting the stage for, marks a shift, key turning point, evolving landscape, focal point, indelible mark, deeply rooted | State the actual fact or effect |
| "Shaped the conversation" | has shaped conversations/discussions/debate about | Name who discussed what, or cut it |
| Notability by media listing | independent coverage, national media outlets, trade publications, featured/profiled in | Say what the source reported |
| Records/databases "identify" | records/listings/filings identify X as, is listed in, his professional profile lists | State the fact and cite it |
| Online presence | maintains an active/strong digital presence, social media presence | Cut it |
| Superficial "-ing" analysis | …, highlighting / underscoring / emphasizing / ensuring / reflecting / symbolizing / contributing to / fostering / encompassing / enhancing …; valuable insights; resonate with | Delete the clause, or make it a sourced claim |
| Vague connection | in connection with, connected to, in association with, (widely) associated with | Name the relationship (founded, worked for, wrote) |
| Weasel attribution | experts argue, observers have cited, industry reports, some critics, several sources (when there are one or two), "such as" before a full list | Name the source, or drop the claim |
| Formulaic challenges and outlook | Despite its …, faces several challenges; Despite these challenges; Future Outlook; Challenges and Legacy | Only include real, specific problems |
| "X and Y" headings | Awards and Recognition, Challenges and Legacy | Use plain headings |

## 2. Language and grammar

- **AI vocabulary.** A cluster of these words is one of the strongest tells. One or two can be chance.
  - GPT-4 era: Additionally, boasts, bolstered, crucial, delve, emphasizing, enduring, garner, intricate, interplay, key, landscape, meticulously, pivotal, underscore, tapestry, testament, valuable, vibrant.
  - GPT-4o era: align with, enhance, fostering, highlighting, showcasing.
  - 2025 to 2026: emphasizing, enhance, highlighting, showcasing.
  - Mid-2026 onward (less certain): challenge, clearer, dependable, echoed, foster, leverage, matters, multifaceted, practical, prioritize, quietly, steady, universally. Sentences cluster at about 8 to 20 words, with many periods and commas.
  - Model quirks: Grok overuses "causal", "empirical" and "correlate", and still overuses "underscore". Claude overuses em dashes.
- **Avoiding "is" and "has".** serves as, stands as, marks, functions as, represents, boasts, features, maintains, offers, refers to.
- **Negative parallelism.** not only … but; it's not just X, it's Y; it's not X, it's Y; no X, no Y, just Z; Y rather than X (very common in recent output).
- **Rule of three.** Adjective, adjective, adjective, or three short parallel phrases used to look thorough.
- **Defining the title as a thing.** "X refers to …" for a topic that is not a proper noun.

## 3. Style and formatting

- Title Case in headings.
- Bold scattered through running text.
- Inline-header bullet lists ("**Label:** text").
- Wrong heading levels (several H1s, an H1 that repeats the title).
- Emoji at the start of headings or bullets.
- Curly quotes and apostrophes in places that normally use straight ones.
- Markdown leaking into places that don't render it (`**`, `#`, `---`, ```` ```wikitext ````).

## 4. Chat residue

- **Collaborative phrasing.** I hope this helps, Of course!, Certainly!, You're absolutely right!, Would you like…, is there anything else, let me know, here is a … check before publishing.
- **Hedging about sources.** while specific details are limited, not widely documented, in the provided sources/search results, based on available information, should be treated as … rather than …, does not by itself establish, should not be confused with. In 2024 and 2025 this often came with guessing what something "likely" is, or saying a person "keeps a low profile".
- **Older forms.** it's important to note, as of my last knowledge update, as an AI language model, I'm sorry but…
- **Placeholders.** 2025-XX-XX, INSERT_SOURCE_URL, [Your Name], [Article Title 1], (Add URL here), (If available), links to subpages such as example.com/article.
- **Tool artifacts.** contentReference[oaicite:1], the "↩" footnote marker, utm_source=chatgpt.com / openai / copilot.com, referrer=grok.com.

## 5. Citations

Signs include broken links (not in the Internet Archive either), invalid ISBN checksums, DOIs that don't resolve or point to unrelated papers, book citations without page numbers, references that are defined but never used, and access dates that seem too old.

## 6. Change summaries (commits, PRs, edit summaries)

- **Assurances of compliance.** ensured … adheres to, refined, enhanced, enriched, streamlined, improved clarity/flow, neutral tone, in compliance with.
- **Procedure.** preserved, retained, avoided, ensured, aimed to, as in "revised X to improve Y while preserving Z". People rarely mention what they did *not* change.
- **Stress on sourcing.** added sourced/verified content, improved attribution, with independent sources. A person usually describes the content instead.
- **Listing parameter or template names.** "added inline citations and internal links".
- **"Addressed reviewer feedback"** on its own, with nothing specific.

## 7. Comments and replies

Customer-service tone: "I have carefully reviewed…", "apologize for any inconvenience I may have caused", "please point out specific issues and I will resolve them". Other signs are long replies split into titled sections, rules that are misquoted or made up, and brushing off concerns as "speculation".

## 8. Historical tells (mostly 2023 to 2025)

- **Promotional tone.** boasts a, vibrant, rich, profound, showcasing, exemplifies, commitment to, natural beauty, nestled, in the heart of, groundbreaking, renowned, diverse array.
- **Wrap-up lines.** In summary, In conclusion, Overall.
- **Cutoff notes and refusals.** as of my last training update, as an AI language model.
- **Em dashes.** Heavy use, often with spaces around them. Since about September 2026 some models avoid them entirely and overuse commas and periods instead.
- **Elegant variation.** Swapping synonyms for the same thing too often.
- **Abrupt endings.** Text that stops at the token limit.

## 9. Signs of human writing

- Simple "there is a" and "it has a".
- Plain verbs: wrote (not authored), moved (not relocated), used (not utilized), tried (not attempted), died (not passed away).
- Superlatives and definite claims: one of the best, the only, the first.
- Qualifiers: very, perhaps, tends to.
- Some wordiness: in order to, as a result of, the fact that.
- Text dated before 30 November 2022.

## 10. Weak indicators (do not rely on them)

Perfect grammar, mixed registers, "bland" or "robotic" feel, formal or academic diction, a single transition word, unsourced content, odd markup, and correct markup are all weak indicators. AI detectors (GPTZero, Pangram) have real error rates. People score about at chance. Experts still flag about 3% of human text by mistake. Only clusters of signs count.
