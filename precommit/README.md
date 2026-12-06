# precommit

Runs the pre-commit checks of any project and shows them as a live checklist. Parts of a project run in parallel, the steps of one part one after another. Requires Node.js 18+ and has no dependencies.

## Install

```sh
cd ~/projects/utils/precommit
npm link
```

## Usage

```sh
precommit ladekostenrechner  # a project in ~/projects, from any directory
precommit .                  # the project in the current folder (any path works)
precommit lern-maus web      # only one part
precommit --help             # list of projects
```

Case and dashes in the project name don't matter (`lernmaus` works too). Names are looked up next to the `utils` folder (`~/projects/<name>`) first; set `PRECOMMIT_ROOT` to use another folder.

## What gets checked

| Project                  | Checks                                                                                            |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| With `package.json`      | The scripts that exist: `format:check`, `lint`, `typecheck`, `test:ci` or `test`, `build`. Taken from the root, or from sub folders if the root has none. Outdated dependencies as a warning. |
| Without any `package.json` | Syntax of all JavaScript files, validity of all JSON files and web manifests                    |
| With a file in `projects/` | Exactly what the file says (`lern-maus`, `tierheim`)                                            |

Detected checks never run `format`. A `build` script writes its usual output.

The step durations of the last passing run are stored in `~/.cache/precommit`; nothing is added to the project.

Exit codes: `0` all passed, `1` a step failed, `2` bad argument or nothing to check.

## Customize a project

Only needed when the detected checks don't fit. Create `projects/<folder name>.mjs`; `projects/lern-maus.mjs` is a complete example. It exports:

- `parts`: `{ <part>: { folder, steps } }`, with `folder` relative to the project
- `logo`: `{ title, left, right }`: 4 title rows and two animals with 8 rows each
- `heldBack` (optional): `{ <package>: reason }` for updates that are not wanted yet

Step fields:

| Field     | Meaning                                                                             |
| --------- | ----------------------------------------------------------------------------------- |
| `name`    | Label in the checklist                                                              |
| `script`  | npm script run in the part's folder                                                 |
| `command` | Program to run instead of npm, with `args` as its arguments                         |
| `args`    | Extra arguments for the script, or the whole npm command when there is no script    |
| `env`     | Extra environment variables, only used when not set already                         |
| `okCodes` | Exit codes that count as success (default: `0`)                                     |
| `summary` | How the output becomes the result text: `format`, `lint`, `tests`, `outdated`, `firstLine` |
| `text`    | Fixed result text, used instead of `summary`                                        |
