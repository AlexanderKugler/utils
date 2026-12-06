// lern-maus: web app + API (npm workspaces) and a look at outdated dependencies.
// The browser tests (npm run test:ui) are not part of it because they take much longer.
// The fields of a step are explained in ../README.md.

// Letters of the first title line.
const GLYPHS = {
  L: [' _    ', '| |   ', '| |__ ', '|____|'],
  E: [' ___ ', '| __|', '| _| ', '|___|'],
  R: [' ___ ', '| _ \\', '|   /', '|_|_\\'],
  N: [' _  _ ', '| \\| |', '| .` |', '|_|\\_|'],
  '-': ['     ', ' ___ ', '|___|', '     '],
  M: [' __  __ ', '|  \\/  |', '| |\\/| |', '|_|  |_|'],
  A: ['   _   ', '  /_\\  ', ' / _ \\ ', '/_/ \\_\\'],
  U: [' _   _ ', '| | | |', '| |_| |', ' \\___/ '],
  S: [' ___ ', '/ __|', '\\__ \\', '|___/'],
};
const word = (text) => [0, 1, 2, 3].map((row) => [...text].map((c) => GLYPHS[c][row]).join(''));

export default {
  parts: {
    web: {
      folder: 'apps/web',
      steps: [
        { name: 'Lint', script: 'lint', summary: 'lint' },
        { name: 'Unit tests', script: 'test', args: ['--watch=false'], summary: 'tests' },
        { name: 'Build', script: 'build', text: 'production build' },
      ],
    },
    api: {
      folder: 'apps/api',
      steps: [
        { name: 'Lint', script: 'lint', summary: 'lint' },
        { name: 'Type check', script: 'typecheck', text: 'no type errors' },
        { name: 'Unit tests', script: 'test', summary: 'tests' },
        // These tests call no external services, the API only needs the values to start.
        {
          name: 'E2E tests',
          script: 'test:e2e',
          env: {
            SUPABASE_PUBLISHABLE_KEY: 'precommit-placeholder',
            ANTHROPIC_API_KEY: 'precommit-placeholder',
          },
          summary: 'tests',
        },
        { name: 'Build', script: 'build', text: 'compiled' },
        // The test runner forgives broken imports; plain Node, as in production, does not.
        { name: 'Start check', script: 'start:check', text: 'all modules load in Node' },
      ],
    },
    deps: {
      folder: '.',
      steps: [
        // `npm outdated` exits with 1 as soon as anything is outdated.
        { name: 'Outdated', args: ['outdated', '--json'], okCodes: [0, 1], summary: 'outdated' },
      ],
    },
  },

  // Newer versions that are not wanted yet. They are only named in one quiet line, as long as there
  // is nothing newer inside the allowed range. Remove an entry once the reason is gone.
  heldBack: {
    typescript: 'Angular 22 needs TypeScript 6.0',
    '@types/node': 'matches Node 24 (Dockerfile, CI)',
  },

  // All rows of an animal have the same width, which keeps the columns aligned.
  logo: {
    title: word('LERN-MAUS'),
    // The mouse
    left: {
      bold: 'tT',
      rows: [
        '              ',
        '              ',
        '   _     _    ',
        '  (q\\___/p)   ',
        '   / . . \\    ',
        '  =\\_ t _/=   ',
        '    (___)~~~  ',
        '              ',
      ],
    },
    // The badger sits on the same baseline as the mouse and watches it from the other side.
    right: {
      bold: 'tT',
      grey: '█▀', // the dark stripes across its eyes
      rows: [
        '                  ',
        '   ()_______()    ',
        '   /  ██ ██  \\    ',
        '  |   █o o█   |   ',
        '   \\  ▀   ▀  /    ',
        "    '.  T  .'     ",
        "      '---'       ",
        '                  ',
      ],
    },
  },
};
