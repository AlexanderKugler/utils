# utils

Tools I use across all projects. No dependencies, Node.js 18 or newer. The only shared code is the terminal style in [lib/term.cjs](lib/term.cjs).

| Tool | What it does | Run it with |
| --- | --- | --- |
| [depscan](depscan/) | Checks npm projects for known vulnerabilities, using only `package-lock.json` | `depscan ~/projects` |
| [precommit](precommit/) | Runs a project's pre-commit checks as a live checklist | `precommit my-shop` |
| [klartext](klartext/) | Claude Code skill that keeps written text free of typical AI phrasing, in English and German | `/klartext README.md` in Claude Code |

Details and all options are in each tool's own README.

## Setup on a new machine

```sh
git clone git@github.com:AlexanderKugler/utils.git ~/projects/utils
cd ~/projects/utils

(cd depscan && npm link)
(cd precommit && npm link)
mkdir -p ~/.claude/skills && ln -s ~/projects/utils/klartext ~/.claude/skills/klartext
```

`npm link` belongs to the active Node.js version. After `nvm use <other version>`, run it again.

The skill is a symlink, so edits in this folder take effect in Claude Code right away. Claude applies it on its own when writing READMEs, commits, PR texts, letters or UI copy. `/klartext <file>` checks an existing text.

## Quick reference

```sh
depscan                          # current project
depscan ~/projects --min-severity high

precommit .                      # project in the current folder
precommit my-shop api            # one part only

node klartext/scripts/scan.mjs text.md          # klartext scanner without Claude
git diff | node klartext/scripts/scan.mjs --diff -
```

## Adding a tool

1. Create a folder with its own `README.md`.
2. For a command line tool, add a `package.json` with a `bin` entry, then run `npm link` in the folder.
3. Add a row to the table above.

Tools must work on any project without registering it first. Per-project settings, like `precommit/projects/`, are optional.

## Terminal style

All tools draw their output with [lib/term.cjs](lib/term.cjs), so they look the same:

```
┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃ TOOL  target  detail                       short result ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

  ✔ passed   ! worth a look   ✘ failed   · pending   – skipped

  ✔ ALL CHECKS PASSED  (4.8s)        green, yellow or red bar as the last line
```

- Every run starts with the banner and ends with one verdict line. Both are also printed in pipes, as plain text.
- Content is indented by two spaces.
- Colours only on a terminal, or with `FORCE_COLOR=1`. `NO_COLOR=1` turns them off.
- Spinners, live redraws and logos only on a terminal.
- Errors go to stderr as `✘ tool: message`.

A new tool uses the same module: `require("../lib/term.cjs")` or `import term from "../lib/term.cjs"`.

## Tests

```sh
precommit .          # in this folder: runs the tests of every tool
```
