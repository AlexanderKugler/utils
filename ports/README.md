# ports

Shows which dev servers are running, in which project and folder, and since when. It also stops them, including servers whose terminal or Claude session is long gone.

Node.js 18 or newer, no dependencies. Works on macOS and Linux (uses `lsof` and `ps`).

## Install

```sh
cd ~/projects/utils/ports
npm link
```

## Usage

```sh
ports                        # dev servers in ~/projects
ports --all                  # every process that listens on a port (VS Code, Postgres, …)
ports stop 5173              # stop the server on a port
ports stop my-shop           # stop every server of a project
ports stop --orphaned        # stop every server whose terminal or session is gone
ports stop my-shop --yes     # without asking
```

Example:

```
  URL                     PROJECT   WHERE                   RUNNING   STARTED BY    WHAT
  http://localhost:4200   my-shop   apps/web                3 h       VS Code       ng serve
  http://localhost:5173   my-shop   worktree agent-a827c5   13 days   ! orphaned    vite
  http://localhost:5174   blog      main checkout           12 min    Claude Code   vite

  3 dev servers · 1 orphaned
  Stop:  ports stop 4200  ·  ports stop my-shop  ·  ports stop --orphaned
```

The URLs are links: Cmd-click opens them in VS Code, iTerm and most other terminals.

## Columns

| Column | Meaning |
| --- | --- |
| `URL` | Address of the server |
| `PROJECT` | Folder in `~/projects` the server runs in |
| `WHERE` | `main checkout`, a subfolder such as `apps/web`, or a worktree (Claude agents work in `.claude/worktrees/…`) |
| `RUNNING` | Time since the server started |
| `STARTED BY` | The terminal or app that started it: Terminal, iTerm, VS Code, Claude Code, tmux, …; for other apps the name of their program |
| `WHAT` | The program: `vite`, `ng serve`, `next dev`, `server.js`, … |

**Orphaned** means the terminal, editor or Claude session that started the server is gone: above the server there is nothing left but its own `npm run dev` or `sh -c` wrapper. Such servers keep running and holding their port, but there is no window left to stop them from. A server under any other program, also one `ports` doesn't know by name, is not orphaned.

## Stopping

`ports stop` always lists the servers and asks first; `--yes` skips the question. Without a terminal (in a pipe, or when Claude runs it) it stops nothing unless `--yes` is given.

It stops the whole server: the `npm run dev` that started it, the server and its helper processes, such as esbuild. It never stops the shell, terminal, editor or Claude session it was started from. Each process gets `SIGTERM` first and `SIGKILL` after 3 seconds if it is still running.

By port, any listening process can be stopped, also outside `~/projects`. By project name and with `--orphaned`, only servers in `~/projects` are affected.

## Options

| Option | Meaning |
| --- | --- |
| `--all`, `-a` | Show every listening process, not only those in the projects folder |
| `--orphaned` | With `stop`: every orphaned server in the projects folder |
| `--yes`, `-y` | With `stop`: don't ask |
| `--root <dir>` | Projects folder (default: the folder next to `utils`; or set `PORTS_ROOT`) |

Exit codes: `0` ok, `1` a server could not be stopped, `2` bad arguments or nothing matched.

## Tests

```sh
npm test
```

The tests start small servers in a temporary folder and stop them again; servers that are already running are not touched.
