// tierheim: frontend + backend.
// Note: the format steps rewrite files; the run lists them so they can be added to the commit.
// The fields of a step are explained in ../README.md.

export default {
  parts: {
    frontend: {
      folder: 'tierheim-frontend',
      steps: [
        { name: 'Format', script: 'format', summary: 'format' },
        { name: 'Unused CSS', script: 'unused-css', text: 'no unused classes' },
        { name: 'Translations', script: 'i18n:check', summary: 'firstLine' },
        { name: 'Tests', script: 'test:ci', summary: 'tests' },
        // A production build fails on missing translations (i18nMissingTranslation: error).
        { name: 'Build', script: 'build:check', text: 'production build, all languages' },
      ],
    },
    backend: {
      folder: 'tierheim-backend',
      steps: [
        { name: 'Format', script: 'format', summary: 'format' },
        { name: 'Lint', script: 'lint', summary: 'lint' },
        { name: 'Type check', script: 'typecheck', text: 'no type errors' },
        { name: 'Unit tests', script: 'test:cov', summary: 'tests' },
        { name: 'E2E tests', script: 'test:e2e', summary: 'tests' },
      ],
    },
  },

  // All rows of an animal have the same width, which keeps the columns aligned.
  logo: {
    title: [
      ' _____  ___  ___  ___  _  _  ___  ___  __  __ ',
      '|_   _||_ _|| __|| _ \\| || || __||_ _||  \\/  |',
      '  | |   | | | _| |   /| __ || _|  | | | |\\/| |',
      '  |_|  |___||___||_|_\\|_||_||___||___||_|  |_|',
    ],
    // The dog
    left: {
      bold: '@T',
      rows: [
        '              ',
        '  / \\__       ',
        ' (    @\\___   ',
        ' /         O  ',
        '/   (_____/   ',
        '/_____/   U   ',
        '              ',
        '              ',
      ],
    },
    // The cat sits on the same baseline as the dog and faces it from the other side.
    right: {
      bold: '@T',
      rows: [
        '                ',
        '                ',
        ' |\\__/,|   (`\\  ',
        ' |_ _  |.--.) ) ',
        ' ( T   )     /  ',
        '(((^_(((/(((_/  ',
        '                ',
        '                ',
      ],
    },
  },
};
