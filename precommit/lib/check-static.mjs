// Checks for projects without a package.json, run inside the project's folder:
//
//   node check-static.mjs syntax   every JavaScript file must parse
//   node check-static.mjs json     every JSON file and web manifest must parse
//
// Prints a one-line summary first, or the problems and exit code 1.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findFiles } from './files.mjs';

export const STATIC_CHECKS = {
  syntax: {
    extensions: ['.js', '.mjs', '.cjs'],
    check: (file) => {
      const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
      return result.status === 0 ? null : result.stderr.trim();
    },
  },
  json: {
    extensions: ['.json', '.webmanifest'],
    check: (file) => {
      try {
        JSON.parse(readFileSync(file, 'utf8'));
        return null;
      } catch (error) {
        return `${file}: ${error.message}`;
      }
    },
  },
};

// Only run when started as a script, not when imported for STATIC_CHECKS.
const mode = process.argv[1]?.endsWith('check-static.mjs') ? process.argv[2] : undefined;
if (mode) {
  const { extensions, check } = STATIC_CHECKS[mode];
  const files = findFiles(process.cwd(), extensions);
  const problems = files.map((file) => check(path.relative(process.cwd(), file))).filter(Boolean);
  if (problems.length > 0) {
    console.log(problems.join('\n\n'));
    // exitCode instead of exit(): a piped stdout is written asynchronously and would be cut off.
    process.exitCode = 1;
  } else {
    console.log(`${files.length} file(s) ok`);
  }
}
