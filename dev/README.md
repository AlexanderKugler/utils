# dev

Starts a project's dev server on a free port and opens it in the browser, from any folder. If the project already runs, it shows the link instead of starting a second copy.

Node.js 18 or newer, no dependencies. It uses the process detection of [ports](../ports/), so both tools see the same servers.

## Install

```sh
cd ~/projects/utils/dev
npm link
```

## Usage

```sh
dev                     # the project in the current folder
dev my-shop             # a project in ~/projects, from anywhere
dev archive/old-site    # an archived project (dev old-site works too)
dev --list              # all projects and how they start
dev my-shop -- --host   # extra arguments for the dev server
```

Example:

```
$ dev my-shop

  my-shop  ~/projects/my-shop
  frontend  ng serve on 4200 …
  backend   nest start on 3001 (3000 is taken) …

  frontend │ ✔ Compiled successfully.
  ✔ frontend  http://localhost:4200
  backend  │ Nest application successfully started
  ✔ backend  http://localhost:3001
  Opened http://localhost:4200 in the browser · Ctrl+C stops it
```

Project names ignore case and dashes, as in `precommit` and `ports`.

## What it starts

| The project has | dev starts |
| --- | --- |
| A `dev` (or `start`, `serve`) script in its folder | that script; it may start several apps itself, as with `concurrently` |
| No script there, but subfolders with one | every subfolder, e.g. `frontend` and `backend`, side by side with prefixed output |
| Only an `index.html` (in the folder, `public/`, `dist/` or `build/`) | a small built-in web server |

## Ports

Each part gets its usual port, or the next free one if that is taken:

| Tool | Usual port | Handed over as |
| --- | --- | --- |
| vite | 5173 | `--port N --strictPort` |
| Angular (`ng serve`) | 4200 | `--port N` |
| Next.js | 3000 | `-p N` |
| Nuxt, Astro | 3000, 4321 | `--port N` |
| NestJS, Express, `tsx`, `node` | 3000 | `PORT=N` (the app has to read it) |
| static site | 8080 | built in |

A port written into the script itself (`vite --port 5180`) is kept. A script that starts several apps picks its own ports; dev shows each one as it appears.

## Running and stopping

dev runs in the foreground, in the terminal you start it from. Ctrl+C stops everything it started: npm, the servers and their helper processes. Closing the terminal does the same, so nothing keeps running afterwards. A second Ctrl+C stops at once without waiting.

The browser opens once the page answers: at the address the tool prints as `Local:`, or at the port dev gave it. `--no-open` turns that off. Without a terminal (in a pipe, or when Claude runs it) the browser never opens.

If `node_modules` is missing, dev offers to run `npm install` first.

## Options

| Option | Meaning |
| --- | --- |
| `--list`, `-l` | List all projects, how they start, and which ones run |
| `--restart` | Stop the running copy first, then start fresh |
| `--port <n>` | Use this port (projects with one part) |
| `--no-open` | Don't open the browser |
| `--root <dir>` | Projects folder (default: the folder next to `utils`; or set `DEV_ROOT`) |

Exit codes: `0` stopped normally, `1` a part failed, `2` bad arguments or nothing to start.

## Tests

```sh
npm test
```

The tests start small servers in a temporary folder and check that nothing is left running afterwards.
