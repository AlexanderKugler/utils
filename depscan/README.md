# depscan

Scans npm projects for known vulnerabilities and prints a readable report in the terminal.

It runs `npm audit --package-lock-only` on the `package-lock.json`, so `node_modules` doesn't need to be installed. Requires Node.js 18+ and has no dependencies.

## Install

```sh
cd ~/projects/utils/depscan
npm link
```

Or without `npm link`, add an alias to `~/.zshrc` or `~/.bashrc`:

```sh
alias depscan="node ~/projects/utils/depscan/depscan.js"
```

On WSL, make sure `which npm` points to the Linux npm, not the Windows one under `/mnt/c/`.

## Usage

```sh
depscan                         # current directory
depscan ./my-app                # another project
depscan ./app1 ./app2           # several projects
depscan ~/projects              # all projects in a folder
depscan --min-severity high     # this level and above: critical, high, moderate, low, info
depscan --json > audit.json     # JSON output
depscan --out report.md         # also write a Markdown report
```

If a directory has no `package-lock.json`, depscan looks for projects in its subfolders (3 levels by default). `node_modules` and hidden folders are skipped. With several folders, project names start with the folder (`client-a/api`, `client-b/api`).

Example output (shortened):

```
┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
┃ my-shop                                                 1 critical, 1 high, 1 low ┃
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛

  SEVERITY  PACKAGE      COUNT     TYPE      AFFECTED   FIX              ADVISORY
  ─────────────────────────────────────────────────────────────────────────────────────
  CRITICAL  lodash         2      direct     <=4.17.20  ✓ audit fix      Prototype Pollution in …
            https://github.com/advisories/GHSA-jf85-cpcp-j695
  HIGH      body-parser    1    transitive   <1.20.3    ▲ express@5.1.0  body-parser vulnerable …
            https://github.com/advisories/GHSA-qwcr-r2fm-qrc7
  LOW       minimist       1    transitive   <0.2.4     ✗ no fix         Prototype Pollution in …
            https://github.com/advisories/GHSA-xvch-5gv4-984h

  Also affected  express (via body-parser)

  Fix            npm audit fix          1 package
                 express@5.1.0 (major)  2 packages
                 no fix yet             1 package   minimist

  Scanned 842 packages.
```

`AFFECTED` shows the installed versions, or the affected range when npm doesn't report them. `▲` means the fix needs a major update.

The fixes are npm's prediction. If `npm audit fix` doesn't change anything, run `npm update` first: some packages (Angular, for example) can only be updated together.

## Options

| Option                   | Description                                                                   |
| ------------------------ | ----------------------------------------------------------------------------- |
| `--min-severity <level>` | Only show this level and above: `critical`, `high`, `moderate`, `low`, `info` |
| `--json`                 | Print JSON instead of tables                                                  |
| `--out <file.md>`        | Also write the report to a Markdown file                                      |
| `--depth <n>`            | How deep to search for projects in subfolders (default: 3)                    |
| `--timeout <seconds>`    | Stop `npm audit` for a project after this long (default: 120)                 |
| `-h`, `--help`           | Show help                                                                     |
| `-v`, `--version`        | Show version                                                                  |

Environment variables: `NO_COLOR=1` disables colors, `FORCE_COLOR=1` forces them. `DEPSCAN_LINKS=url` always prints full advisory URLs.

## Exit codes

| Code | Meaning                                           |
| ---- | ------------------------------------------------- |
| 0    | No vulnerabilities found                          |
| 1    | Vulnerabilities found                             |
| 2    | No `package-lock.json` found or invalid arguments |
| 3    | `npm audit` failed or timed out (e.g. no network) |
| 4    | The `--out` file could not be written             |

With several projects, the highest code is returned. Example for CI:

```sh
depscan --min-severity high || exit 1
```

With `--json`, errors that stop the whole run are printed as JSON too: `{ "version": ..., "error": { "message": ..., "exitCode": ... } }`.
