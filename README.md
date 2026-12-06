# utils

Tools I use across all projects. Each folder is self-contained: no shared code, no dependencies, Node.js 18 or newer.

| Tool | What it does | Run it with |
| --- | --- | --- |
| [depscan](depscan/) | Checks npm projects for known vulnerabilities, using only `package-lock.json` | `depscan ~/projects` |
| [precommit](precommit/) | Runs a project's pre-commit checks as a live checklist | `precommit my-shop` |
| [klartext](klartext/) | Claude Code skill that keeps written text free of typical AI phrasing, in English and German | `/klartext README.md` in Claude Code |
| [ports](ports/) | Shows running dev servers (project, folder, since when, who started them) and stops them | `ports` |

Details and all options are in each tool's own README.

## Setup on a new machine

```sh
git clone git@github.com:AlexanderKugler/utils.git ~/projects/utils
cd ~/projects/utils

(cd depscan && npm link)
(cd precommit && npm link)
(cd ports && npm link)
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

## Tests

```sh
(cd depscan && npm test)
node --test klartext/scripts/*.test.mjs
```
