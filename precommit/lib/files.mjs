// File system helpers shared by the project detection and the static checks.

import { readdirSync } from 'node:fs';
import path from 'node:path';

// Folders that hold dependencies or generated files, never the project's own sources.
const SKIPPED = new Set(['node_modules', 'dist', 'build', 'coverage', 'vendor']);

/** The sub folders of a folder, without hidden and generated ones. */
export function subFolders(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIPPED.has(e.name))
    .map((e) => path.join(dir, e.name))
    .sort();
}

/** All files below a folder whose name ends with one of the extensions. */
export function findFiles(dir, extensions) {
  const own = readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && extensions.some((extension) => e.name.endsWith(extension)))
    .map((e) => path.join(dir, e.name))
    .sort();
  return [...own, ...subFolders(dir).flatMap((sub) => findFiles(sub, extensions))];
}
