# utils

Small command line tools that work across projects.

| Tool                     | What it does                                              |
| ------------------------ | --------------------------------------------------------- |
| [depscan](depscan/)      | Scans npm projects for known vulnerabilities              |
| [precommit](precommit/)  | Runs the pre-commit checks of any project: `precommit <name>` |
| [ai-tells](ai-tells/)    | Claude Code skill that keeps prose free of AI writing tells (`/ai-tells`) |

Install a tool globally with `npm link` inside its folder. The link belongs to the active Node.js version, so repeat it after switching versions.

`ai-tells` is a Claude Code skill, not an npm tool. It is linked into Claude Code with
`ln -s ~/projects/utils/ai-tells ~/.claude/skills/ai-tells`.
