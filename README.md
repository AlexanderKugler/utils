# utils

Tools and scripts I use across all projects. The command line tools need Node.js 18 or newer and have no dependencies. Each folder stands on its own, except that `dev` uses the process detection of `ports`.

| Tool | What it does | Run it with |
| --- | --- | --- |
| [depscan](depscan/) | Checks npm projects for known vulnerabilities, using only `package-lock.json` | `depscan ~/projects` |
| [precommit](precommit/) | Runs a project's pre-commit checks as a live checklist | `precommit my-shop` |
| [klartext](klartext/) | Claude Code skill that keeps written text free of typical AI phrasing, in English and German | `/klartext README.md` in Claude Code |
| [ports](ports/) | Shows running dev servers (project, folder, since when, who started them) and stops them | `ports` |
| [dev](dev/) | Starts a project's dev server on a free port and opens it in the browser; Ctrl+C stops everything | `dev my-shop` |
| [tampermonkey](tampermonkey/) | Userscripts for the browser, e.g. percentages on the Scalable Capital pages and notes on Jira tickets | paste into Tampermonkey |

Details and all options are in each tool's own README.

## About

Everything in this repository was created with AI. Some tools started as small experiments, others came from things I found useful in my own workflow. I built them because I found the ideas useful or simply wanted to see how they would turn out.

The repository also includes a Claude Code skill, which was another thing I wanted to try out.

Over time, these experiments turned into tools I actually use and decided to collect in one place.

They're not meant to be a framework or a polished product. Just a growing collection of small, independent utilities that solve problems or make my everyday development a little easier.



## Setup on a new machine

```sh
git clone git@github.com:AlexanderKugler/utils.git ~/projects/utils
cd ~/projects/utils

(cd depscan && npm link)
(cd precommit && npm link)
(cd ports && npm link)
(cd dev && npm link)
mkdir -p ~/.claude/skills && ln -s ~/projects/utils/klartext ~/.claude/skills/klartext
```

`npm link` belongs to the active Node.js version. After `nvm use <other version>`, run it again.

The userscripts in `tampermonkey/` are installed in the browser instead; see [its README](tampermonkey/README.md).

The skill is a symlink, so edits in this folder take effect in Claude Code right away. Claude applies it on its own when writing READMEs, commits, PR texts, letters or UI copy. `/klartext <file>` checks an existing text.

## Quick reference

```sh
depscan                          # current project
depscan ~/projects --min-severity high

precommit .                      # project in the current folder
precommit my-shop api            # one part only

ports                            # dev servers that are running, with links
ports stop --orphaned            # stop the ones whose terminal is gone

dev my-shop                      # start a project on a free port, Ctrl+C stops it
dev --list                       # all projects and how they start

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
precommit .                      # in this folder: runs the tests of every tool
```
