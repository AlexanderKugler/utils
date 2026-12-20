// The pure helpers of the Jira notes userscript, loaded without a browser: without `document`
// the script only hands them over through `module.exports` and does nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../jira-ticket-notes.js', import.meta.url), 'utf8');
const context = { module: { exports: {} }, URL }; // URL is a browser global, not part of vm's context
vm.runInNewContext(source, context);
const h = context.module.exports;

const base = 'https://example.atlassian.net';

test('ticket key from the ticket page', () => {
  assert.equal(h.issueKeyFromUrl(`${base}/browse/PROJ-123`), 'PROJ-123');
  assert.equal(h.issueKeyFromUrl(`${base}/browse/PROJ-123?focusedCommentId=1`), 'PROJ-123');
  assert.equal(h.issueKeyFromUrl(`${base}/browse/ab_2-7`), 'AB_2-7', 'lower case in the URL');
});

test('ticket key from a board modal wins over the page behind it', () => {
  assert.equal(h.issueKeyFromUrl(`${base}/jira/software/projects/PROJ/boards/1?selectedIssue=PROJ-9`), 'PROJ-9');
  assert.equal(h.issueKeyFromUrl(`${base}/browse/PROJ-1?selectedIssue=OTHER-2`), 'OTHER-2');
});

test('ticket key from the issue navigator and service desk queues', () => {
  assert.equal(h.issueKeyFromUrl(`${base}/jira/software/projects/PROJ/issues/PROJ-42?jql=x`), 'PROJ-42');
  assert.equal(h.issueKeyFromUrl(`${base}/jira/servicedesk/projects/HELP/queues/custom/1/HELP-5`), 'HELP-5');
});

test('pages without a ticket', () => {
  assert.equal(h.issueKeyFromUrl(`${base}/jira/software/projects/PROJ/boards/1`), null);
  assert.equal(h.issueKeyFromUrl(`${base}/jira/your-work`), null);
  assert.equal(h.issueKeyFromUrl(`${base}/browse/PROJ-0`), null, 'ticket numbers start at 1');
  assert.equal(h.issueKeyFromUrl(`${base}/wiki/spaces/A-1x`), null);
  assert.equal(h.issueKeyFromUrl(`${base}/browse/%E0%A4%A`), null, 'broken percent-encoding');
  assert.equal(h.issueKeyFromUrl('not a url'), null);
});

test('title from the tab title, only for the same ticket', () => {
  assert.equal(h.titleFromDocumentTitle('[KAN-1] Fix login - Jira', 'KAN-1'), 'Fix login');
  assert.equal(h.titleFromDocumentTitle('[KAN-1] Login broken - Jira Software', 'KAN-1'), 'Login broken');
  assert.equal(h.titleFromDocumentTitle('[KAN-1] A - B – C - Jira', 'KAN-1'), 'A - B – C', 'dashes inside the title stay');
  assert.equal(h.titleFromDocumentTitle('[KAN-1] Jira login - Jira', 'KAN-1'), 'Jira login');
  assert.equal(h.titleFromDocumentTitle('[KAN-1] Fix login', 'KAN-1'), 'Fix login');
  assert.equal(h.titleFromDocumentTitle('[KAN-2] Other - Jira', 'KAN-1'), null, 'another ticket');
  assert.equal(h.titleFromDocumentTitle('KAN board - Agile board - Jira', 'KAN-1'), null);
  assert.equal(h.titleFromDocumentTitle('[KAN-1] - Jira', 'KAN-1'), null);
  assert.equal(h.titleFromDocumentTitle('[KAN-1]  Fix \n  login - Jira', 'KAN-1'), 'Fix login', 'whitespace collapsed');
});

test('timestamp and todo lines', () => {
  assert.equal(h.stamp(new Date(2026, 11, 21, 9, 4)), '21.12. 09:04 – ');
  const s = 'S ';
  assert.deepEqual({ ...h.insertLine('', 0, 0, s) }, { insert: 'S ', value: 'S ', caret: 2 });
  assert.deepEqual({ ...h.insertLine('abc', 3, 3, s) }, { insert: '\nS ', value: 'abc\nS ', caret: 6 }, 'new line after text');
  assert.deepEqual({ ...h.insertLine('abc\n', 4, 4, s) }, { insert: 'S ', value: 'abc\nS ', caret: 6 }, 'already on an empty line');
  assert.deepEqual({ ...h.insertLine('abXYcd', 2, 4, s) }, { insert: '\nS ', value: 'ab\nS cd', caret: 5 }, 'replaces the selection');
  assert.deepEqual({ ...h.insertLine('note', 4, 4, '[ ] ') }, { insert: '\n[ ] ', value: 'note\n[ ] ', caret: 9 }, 'todo line');
});

test('preview: first text line, else the first open todo', () => {
  assert.equal(h.preview({ text: '\n\n  asked Tom  \nsecond', todos: [] }), 'asked Tom');
  assert.equal(h.preview({ text: 'x'.repeat(100), todos: [] }, 10), 'xxxxxxxxx…');
  assert.equal(h.preview({ text: '', todos: [{ text: 'a', done: true }, { text: 'b', done: false }] }), 'b');
  assert.equal(h.preview({ text: '', todos: [] }), '');
});

test('sortNotes: newest first, empty notes left out', () => {
  const sorted = h.sortNotes([
    { key: 'A-1', text: 'old', todos: [], updated: 1 },
    { key: 'B-1', text: '   ', todos: [], updated: 5 },
    { key: 'C-1', text: 'new', todos: [], updated: 3 },
    { key: 'D-1', text: '', todos: [{ text: 'only a todo', done: false }], updated: 2 },
  ]);
  assert.deepEqual(sorted.map((n) => n.key), ['C-1', 'D-1', 'A-1']);
});

test('old notes: "[ ]" lines become todos', () => {
  const n = h.normalizeNote({ text: '21.12. 09:00 – asked Tom\n\n[ ] read logs\n- [x] repro\n[ ]\nend', title: 'T', updated: 1 });
  assert.equal(n.text, '21.12. 09:00 – asked Tom\n\nend');
  assert.deepEqual(JSON.parse(JSON.stringify(n.todos)), [{ text: 'read logs', done: false }, { text: 'repro', done: true }]);
  assert.equal(n.title, 'T');
  const current = { text: '[ ] stays text', todos: [{ text: 'a', done: false }] };
  assert.equal(h.normalizeNote(current).text, '[ ] stays text', 'notes in the new shape are left alone');
  const withEmpty = h.normalizeNote({ text: '', todos: [{ text: '  ', done: false }, { text: 'b', done: false }] });
  assert.deepEqual(JSON.parse(JSON.stringify(withEmpty.todos)), [{ text: 'b', done: false }], 'empty todos dropped');
});

test('openCount and noteAsText', () => {
  const todos = [{ text: 'a', done: false }, { text: 'b', done: true }];
  assert.equal(h.openCount(todos), 1);
  assert.equal(h.openCount(undefined), 0);
  assert.equal(h.noteAsText(' note \n', todos), 'note\n[ ] a\n[x] b');
  assert.equal(h.noteAsText('', []), '');
});

test('matches: key, title, text and todos, case-insensitive', () => {
  const note = { key: 'PROJ-12', title: 'Login broken', text: 'Repro only on iOS', todos: [{ text: 'Ask Tom', done: false }] };
  assert.ok(h.matches(note, 'tom'));
  assert.ok(h.matches(note, ''));
  assert.ok(h.matches(note, 'LOGIN'));
  assert.ok(h.matches({ key: 'A-1', text: 'x' }, 'a-1'), 'notes without a title');
  assert.ok(h.matches(note, 'proj-1'));
  assert.ok(h.matches(note, 'IOS'));
  assert.ok(!h.matches(note, 'android'));
});

test('shortcut labels for Mac and Windows', () => {
  assert.deepEqual({ ...h.shortcutLabels(true) }, { panel: '⌃⌥N', stamp: '⌘↵', todo: '⌘⇧↵', close: 'Esc' });
  assert.deepEqual({ ...h.shortcutLabels(false) }, { panel: 'Alt+N', stamp: 'Strg+Enter', todo: 'Strg+Umschalt+Enter', close: 'Esc' });
});

test('fmtDate: German date with time', () => {
  assert.equal(h.fmtDate(new Date(2026, 11, 20, 9, 5).getTime()), '20.12.2026 09:05');
});

