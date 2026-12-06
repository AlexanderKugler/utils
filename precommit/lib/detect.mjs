// Works out the checks of a project that has no file in projects/.
//
//   - With package.json: the usual npm scripts that exist, in the project's root or, if the root
//     has none, in its sub folders (also apps/* and packages/*). Plus the outdated dependencies.
//   - Without any package.json: JavaScript syntax and JSON files.
//
// Nothing that rewrites source files (such as "format") is ever run.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATIC_CHECKS } from './check-static.mjs';
import { findFiles, subFolders } from './files.mjs';

// In the order they run. Of the names in `scripts`, the first one that exists is used.
const SCRIPT_STEPS = [
  { name: 'Format', scripts: ['format:check'], text: 'all files formatted' },
  { name: 'Lint', scripts: ['lint'], summary: 'lint' },
  { name: 'Type check', scripts: ['typecheck', 'type-check'], text: 'no type errors' },
  { name: 'Tests', scripts: ['test:ci', 'test'], summary: 'tests' },
  { name: 'Build', scripts: ['build'], text: 'build ok' },
];

const CHECKER = fileURLToPath(new URL('check-static.mjs', import.meta.url));

/** The content of a folder's package.json, or null when there is none. */
function readPackage(dir) {
  const file = path.join(dir, 'package.json');
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read ${file}: ${error.message}`);
  }
}

/** The steps for the scripts a package.json defines. */
function scriptSteps(pkg) {
  return SCRIPT_STEPS.flatMap(({ scripts, ...step }) => {
    const script = scripts.find((name) => {
      const command = pkg?.scripts?.[name];
      // `npm init` adds a test script that only fails.
      return command && !command.includes('no test specified');
    });
    // CI=1 keeps test runners from waiting for file changes.
    return script ? [{ ...step, script, env: { CI: '1' } }] : [];
  });
}

/** Parts for a project without any package.json. */
function staticParts(dir) {
  const steps = [
    { name: 'Syntax', mode: 'syntax' },
    { name: 'JSON', mode: 'json' },
  ]
    .filter(({ mode }) => findFiles(dir, STATIC_CHECKS[mode].extensions).length > 0)
    .map(({ name, mode }) => ({
      name,
      command: process.execPath,
      args: [CHECKER, mode],
      summary: 'firstLine',
    }));
  return steps.length ? { static: { folder: '.', steps } } : {};
}

/** Returns the parts of a project in the same shape as the files in projects/. */
export function detectParts(dir) {
  const rootPackage = readPackage(dir);
  const folders = subFolders(dir).flatMap((sub) =>
    ['apps', 'packages'].includes(path.basename(sub)) ? [sub, ...subFolders(sub)] : [sub],
  );
  const subPackages = folders
    .map((folder) => ({ folder: path.relative(dir, folder), pkg: readPackage(folder) }))
    .filter(({ pkg }) => pkg);

  if (!rootPackage && subPackages.length === 0) return staticParts(dir);

  const parts = {};
  const rootSteps = scriptSteps(rootPackage);
  if (rootSteps.length > 0) {
    // The root scripts usually cover the sub folders, so those are not checked twice.
    parts.app = { folder: '.', steps: rootSteps };
  } else {
    for (const { folder, pkg } of subPackages) {
      const steps = scriptSteps(pkg);
      if (steps.length === 0) continue;
      const short = path.basename(folder);
      const key = parts[short] || short === 'deps' ? folder : short;
      parts[key] = { folder, steps };
    }
  }

  if (existsSync(path.join(dir, 'package-lock.json'))) {
    // `npm outdated` exits with 1 as soon as anything is outdated.
    parts.deps = {
      folder: '.',
      steps: [
        { name: 'Outdated', args: ['outdated', '--json'], okCodes: [0, 1], summary: 'outdated' },
      ],
    };
  }
  return parts;
}
