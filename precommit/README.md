# precommit

Runs a project's checks before a commit and shows them as a live checklist. Parts of a project (for example frontend and backend) run in parallel, the steps within a part one after another.

Node.js 18 or newer, no dependencies.

## Install

```sh
cd ~/projects/utils/precommit
npm link
```

## Usage

```sh
precommit my-shop        # project ~/projects/my-shop, from any directory
precommit .              # project in the current folder (any path works)
precommit my-shop api    # only the part "api"
precommit --help         # lists the projects it can find
```

Project names ignore case and dashes, so `myshop` finds `my-shop`. Names are looked up next to the `utils` folder, so in `~/projects/`. Set `PRECOMMIT_ROOT` to search somewhere else.

Exit codes: `0` everything passed, `1` a step failed, `2` unknown project, bad argument or nothing to check.

## What gets checked

precommit works without any setup. It looks at the project and picks the checks:

| The project has | Checks |
| --- | --- |
| A `package.json` | Whichever of these scripts exist: `format:check`, `lint`, `typecheck`, `test:ci` (or `test`), `build`. If the root has no `package.json`, each subfolder with one becomes a part. Outdated dependencies are shown as a warning. |
| No `package.json` | Syntax of every JavaScript file, and that every JSON file and web manifest parses |
| A config file in `projects/` | Exactly the steps listed there (see below) |

Detected checks never run `format`, so files are not changed behind your back. A `build` script writes its output as usual.

The durations of the last passing run are kept in `~/.cache/precommit` to show progress. Nothing is written into the project.

## Custom steps for a project

Only needed when the detected checks don't fit, for example to run end-to-end tests or a translation check. Create `projects/<folder name>.mjs`:

```js
// projects/my-shop.mjs
export default {
  parts: {
    web: {
      folder: 'web',
      steps: [
        { name: 'Lint', script: 'lint', summary: 'lint' },
        { name: 'Tests', script: 'test:ci', summary: 'tests' },
        { name: 'Build', script: 'build', text: 'production build' },
      ],
    },
    api: {
      folder: 'api',
      steps: [
        { name: 'Type check', script: 'typecheck', text: 'no type errors' },
        { name: 'E2E tests', script: 'test:e2e', summary: 'tests', env: { DATABASE_URL: 'postgres://localhost/test' } },
      ],
    },
  },
  // Optional: updates you are deliberately not doing yet, shown instead of a warning.
  heldBack: { typescript: 'waiting for framework support of 6.x' },
};
```

| Field of a part | Meaning |
| --- | --- |
| `folder` | Folder of the part, relative to the project |
| `steps` | List of steps, run in order |

| Field of a step | Meaning |
| --- | --- |
| `name` | Label in the checklist |
| `script` | npm script to run in the part's folder |
| `command` | Program to run instead of npm, with `args` as its arguments |
| `args` | Extra arguments for the script, or the whole npm command when there is no `script` |
| `env` | Extra environment variables, used only if not already set |
| `okCodes` | Exit codes that count as success (default `[0]`) |
| `summary` | How the output is turned into the result line: `format`, `lint`, `tests`, `outdated` or `firstLine` |
| `text` | Fixed result line, used instead of `summary` |

A config can also export a `logo` that is printed above the checklist: `{ title, left, right }`, with 4 rows of title text and two pictures of 8 rows each. The files in `projects/` show how it looks.
