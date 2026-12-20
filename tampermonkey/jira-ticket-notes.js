// ==UserScript==
// @name         Jira Ticket Notes
// @namespace    local.jira.notes
// @version      1.6
// @author       alex
// @description  Private notes and todos per Jira ticket, in a panel on the ticket page. Saved automatically in your browser, never sent to Jira.
// @match        https://*.atlassian.net/*
// @exclude      https://*.atlassian.net/wiki/*
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// @grant        GM_addValueChangeListener
// @grant        GM_setClipboard
// @run-at       document-idle
// ==/UserScript==

// One note per ticket key (e.g. PROJ-123), stored as
//   "note:PROJ-123" -> { text, todos: [{ text, done }], title, updated }.
// The key is read from the URL, which covers /browse/KEY, board modals (?selectedIssue=KEY)
// and the issue navigator (/issues/KEY). Jira is a single-page app, so the URL is polled.
// The ticket's title is taken from the tab title ("[KEY] Title - Jira") or the issue view.
//
// Alt+N (Ctrl+Option+N on a Mac) opens the panel; Esc closes it; Cmd/Ctrl+Enter starts a line with a timestamp;
// Cmd/Ctrl+Shift+Enter jumps to "new todo". Keys typed in the panel are kept away from Jira,
// so its single-letter shortcuts don't fire while you write. "Cockpit" lists every ticket that
// has a note.
//
// Self-hosted Jira: add an @match line for your domain, e.g. https://jira.example.com/*

(function () {
  "use strict";

  const PREFIX = "note:";
  const KEY_RE = /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/;

  /** "proj-12" -> "PROJ-12"; anything that is no ticket key -> null */
  const asIssueKey = (s) => {
    const k = (s || "").trim().toUpperCase();
    return KEY_RE.test(k) ? k : null;
  };

  /** The ticket shown on the page, read from its URL, or null. */
  function issueKeyFromUrl(href) {
    let url;
    try {
      url = new URL(href);
    } catch {
      return null;
    }
    // A ticket opened as a modal on a board or backlog wins over the page behind it.
    for (const param of ["selectedIssue", "issueKey"]) {
      const k = asIssueKey(url.searchParams.get(param));
      if (k) return k;
    }
    const segments = url.pathname.split("/").filter(Boolean);
    for (let i = segments.length - 1; i >= 0; i--) {
      let segment = segments[i];
      try {
        segment = decodeURIComponent(segment);
      } catch {}
      const k = asIssueKey(segment);
      if (k) return k;
    }
    return null;
  }

  /** Collapses whitespace, so a title reads the same from the tab and from the page. */
  const oneLine = (s) => (s || "").replace(/\s+/g, " ").trim();

  /** "[KAN-1] Fix login - Jira" -> "Fix login", but only if the tab title is about `key`. */
  function titleFromDocumentTitle(docTitle, key) {
    const trimmed = (docTitle || "").trim();
    const m = /^\[([^\]]+)\]/.exec(trimmed);
    if (!m || asIssueKey(m[1]) !== key) return null;
    let title = " " + trimmed.slice(m[0].length).trim();
    // Cut the last " - Jira…" part off, but keep dashes inside the title.
    const at = Math.max(...[" - ", " – ", " — ", " | "].map((sep) => title.lastIndexOf(sep)));
    if (at >= 0 && /jira/i.test(title.slice(at))) title = title.slice(0, at);
    return oneLine(title) || null;
  }

  // "[ ] open", "- [x] done", "* [] open": how todos were written before they had their own list.
  const TODO_LINE = /^\s*(?:[-*]\s+)?\[([ xX]?)\]/;

  /** A stored note in today's shape. Older notes kept their todos as "[ ]" lines in the text. */
  function normalizeNote(note) {
    if (Array.isArray(note.todos)) return { ...note, text: note.text || "", todos: note.todos.filter((t) => t.text?.trim()) };
    const todos = [];
    const lines = [];
    for (const line of (note.text || "").split("\n")) {
      const m = TODO_LINE.exec(line);
      if (!m) {
        lines.push(line);
        continue;
      }
      const text = line.slice(m[0].length).trim();
      if (text) todos.push({ text, done: m[1].toLowerCase() === "x" });
    }
    return { ...note, text: lines.join("\n").trim(), todos };
  }

  const openCount = (todos) => (todos || []).filter((t) => !t.done).length;

  /** First line of the text, or else the first open todo, shortened, for the cockpit. */
  function preview(note, max = 80) {
    const line =
      (note.text || "").split("\n").map((l) => l.trim()).find(Boolean) ||
      (note.todos || []).find((t) => !t.done)?.text ||
      "";
    return line.length > max ? line.slice(0, max - 1) + "…" : line;
  }

  /** Newest first; notes without text and todos are left out. */
  function sortNotes(notes) {
    return notes
      .filter((n) => n.text?.trim() || n.todos?.length)
      .sort((a, b) => b.updated - a.updated || a.key.localeCompare(b.key));
  }

  /** Case-insensitive search over key, title, text and todos. */
  function matches(note, query) {
    const q = (query || "").trim().toLowerCase();
    const has = (s) => (s || "").toLowerCase().includes(q);
    return !q || has(note.key) || has(note.title) || has(note.text) || (note.todos || []).some((t) => has(t.text));
  }

  /** The note as plain text, todos as "[ ]" / "[x]" lines, e.g. for a Jira comment. */
  function noteAsText(text, todos) {
    return [text.trim(), ...todos.map((t) => `${t.done ? "[x]" : "[ ]"} ${t.text}`)].filter(Boolean).join("\n");
  }

  const pad = (n) => String(n).padStart(2, "0");
  /** epoch ms -> "20.12.2026 09:05" (local time) */
  function fmtDate(ms) {
    const d = new Date(ms);
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  /** Date -> "21.12. 09:14 – ", the start of a log line. */
  const stamp = (d) => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}. ${pad(d.getHours())}:${pad(d.getMinutes())} – `;

  /** Replaces the selection with `text` at the start of a line of its own. */
  function insertLine(value, start, end, text) {
    const before = value.slice(0, start);
    const insert = (before === "" || before.endsWith("\n") ? "" : "\n") + text;
    return { insert, value: before + insert + value.slice(end), caret: start + insert.length };
  }

  /** Shortcut labels as each system writes them: Mac symbols, or Windows/Linux key names. */
  function shortcutLabels(isMac) {
    return isMac
      ? { panel: "⌃⌥N", stamp: "⌘↵", todo: "⌘⇧↵", close: "Esc" }
      : { panel: "Alt+N", stamp: "Strg+Enter", todo: "Strg+Umschalt+Enter", close: "Esc" };
  }

  if (typeof document === "undefined") {
    if (typeof module === "object")
      module.exports = {
        asIssueKey, issueKeyFromUrl, titleFromDocumentTitle, normalizeNote, openCount, preview,
        sortNotes, matches, noteAsText, fmtDate, stamp, insertLine, shortcutLabels,
      };
    return;
  }

  // ---------- storage ----------

  function load(key) {
    const note = GM_getValue(PREFIX + key, null);
    return note ? normalizeNote(note) : null;
  }
  function save(key, text, allTodos, title) {
    const todos = allTodos.filter((t) => t.text.trim()); // a todo being cleared is not saved
    if (text.trim() || todos.length) {
      GM_setValue(PREFIX + key, { text, todos, title: title || load(key)?.title || null, updated: Date.now() });
    } else {
      GM_deleteValue(PREFIX + key);
    }
  }
  const allNotes = () =>
    GM_listValues()
      .filter((name) => name.startsWith(PREFIX))
      .map((name) => normalizeNote({ key: name.slice(PREFIX.length), ...GM_getValue(name, {}) }));

  /** The open ticket's title, only when the page clearly shows `key`. */
  function detectTitle(key) {
    if (!key) return null;
    const fromTab = titleFromDocumentTitle(document.title, key);
    if (fromTab) return fromTab;
    // In a board modal the tab title stays the board's; the issue view shows key and title.
    const crumb = document.querySelector('[data-testid="issue.views.issue-base.foundation.breadcrumbs.current-issue.item"]');
    const heading = document.querySelector('[data-testid="issue.views.issue-base.foundation.summary.heading"]');
    if (crumb && heading && asIssueKey(crumb.textContent) === key) return oneLine(heading.textContent) || null;
    return null;
  }

  // ---------- UI ----------

  const host = document.createElement("div");
  host.id = "jira-ticket-notes";
  // A ticket opened as a dialog (on a board or backlog) locks the focus inside the dialog and
  // pulls it back from the panel at once, so typing landed in Jira's fields. Jira's focus lock
  // (react-focus-lock) leaves elements marked data-no-focus-lock alone; the events stopped
  // below keep other focus traps and "click outside" handlers from seeing the panel at all.
  host.dataset.noFocusLock = "true";
  for (const type of ["focusin", "focusout", "mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "click"]) {
    host.addEventListener(type, (e) => e.stopPropagation());
  }
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
    <style>
      :host {
        all: initial;
        --bg: #fff; --fg: #172b4d; --muted: #626f86; --text2: #44546f;
        --border: #c1c7d0; --line: #ebecf0; --hover: #f4f5f7; --field: #fff;
        --accent: #0c66e4; --focus: #388bff; --badge-bg: #e9f2ff; --badge-fg: #0055cc;
        --shadow: rgba(9, 30, 66, .25);
      }
      /* Atlassian's dark theme colours */
      :host([data-theme="dark"]) {
        color-scheme: dark;
        --bg: #282e33; --fg: #b6c2cf; --muted: #8c9bab; --text2: #9fadbc;
        --border: #454f59; --line: #38414a; --hover: #333b43; --field: #22272b;
        --accent: #579dff; --focus: #85b8ff; --badge-bg: #1c2b41; --badge-fg: #85b8ff;
        --shadow: rgba(0, 0, 0, .5);
      }
      * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
      [hidden] { display: none !important; }
      .toggle {
        position: fixed; right: 20px; bottom: 20px; z-index: 2147483000;
        display: flex; align-items: center; gap: 6px;
        padding: 8px 12px; border: 1px solid var(--border); border-radius: 6px;
        background: var(--bg); color: var(--fg); font-size: 13px; font-weight: 500; cursor: pointer;
        box-shadow: 0 2px 6px var(--shadow);
      }
      .toggle:hover { background: var(--hover); }
      .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); display: none; }
      .toggle.has-note .dot { display: block; }
      .badge {
        font-size: 11px; font-weight: 500; padding: 1px 6px; border-radius: 10px; white-space: nowrap;
        background: var(--badge-bg); color: var(--badge-fg);
      }
      .panel {
        position: fixed; right: 20px; bottom: 64px; z-index: 2147483000;
        width: 420px; height: min(540px, calc(100vh - 100px));
        display: none; flex-direction: column; overflow: hidden;
        background: var(--bg); color: var(--fg); font-size: 13px;
        border: 1px solid var(--border); border-radius: 8px;
        box-shadow: 0 8px 24px var(--shadow);
      }
      .panel.open { display: flex; }
      header {
        display: flex; align-items: center; gap: 8px; padding: 10px 12px;
        border-bottom: 1px solid var(--line);
      }
      header button { cursor: pointer; }
      .title { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 8px; }
      .title .key { font-weight: 600; white-space: nowrap; }
      .title .summary { color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      button.link { border: 0; background: none; color: var(--accent); font-size: 12px; cursor: pointer; padding: 2px 4px; }
      button.link:hover { text-decoration: underline; }
      button.link:disabled { color: var(--muted); cursor: default; text-decoration: none; }
      button.link[aria-pressed="true"] { color: var(--fg); font-weight: 600; }
      .close { border: 0; background: none; font-size: 18px; line-height: 1; color: var(--muted); }
      .view-note, .view-list { display: flex; flex-direction: column; flex: 1; min-height: 0; }
      textarea {
        flex: 1; min-height: 80px; margin: 12px 12px 8px; resize: none;
        padding: 8px; border: 1px solid var(--border); border-radius: 4px;
        background: var(--field); color: var(--fg);
        font-size: 13px; line-height: 1.45;
      }
      textarea::placeholder, input::placeholder { color: var(--muted); }
      textarea:focus, input[type=search]:focus, .todo-new:focus { outline: 2px solid var(--focus); border-color: transparent; }

      .todos { display: flex; flex-direction: column; min-height: 0; max-height: 50%; padding: 0 12px; }
      .todos-head { display: flex; align-items: center; gap: 6px; margin: 2px 0 4px; font-size: 12px; font-weight: 600; color: var(--text2); }
      .todo-list { list-style: none; margin: 0; padding: 0; overflow-y: auto; }
      .todo-list li { display: flex; align-items: center; gap: 8px; padding: 1px 0; }
      .todo-list input[type=checkbox] { width: 15px; height: 15px; flex: none; cursor: pointer; }
      .todo-text {
        flex: 1; min-width: 0; padding: 4px 6px; border: 0; border-radius: 3px;
        background: none; color: var(--fg); font-size: 13px;
      }
      .todo-text:hover { background: var(--hover); }
      .todo-text:focus { outline: 2px solid var(--focus); background: var(--field); }
      .todo-list li.done .todo-text { text-decoration: line-through; color: var(--muted); }
      .del { border: 0; background: none; color: var(--muted); font-size: 16px; line-height: 1; cursor: pointer; padding: 2px 4px; visibility: hidden; }
      .todo-list li:hover .del, .todo-list li:focus-within .del { visibility: visible; }
      .todo-new {
        margin: 4px 0 8px; padding: 6px 8px; border: 1px dashed var(--border); border-radius: 4px;
        background: var(--field); color: var(--fg); font-size: 13px;
      }

      .bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 12px 10px; min-height: 24px; }
      .status { color: var(--muted); font-size: 11px; }
      .keys { padding: 6px 12px 8px; border-top: 1px solid var(--line); color: var(--muted); font-size: 11px; display: flex; flex-wrap: wrap; gap: 4px 12px; }
      .keys span { white-space: nowrap; }
      kbd { font-family: inherit; font-size: 11px; padding: 0 4px; border: 1px solid var(--border); border-radius: 3px; color: var(--text2); }
      .empty { padding: 16px 12px; color: var(--muted); }
      .filters { display: flex; flex-direction: column; gap: 6px; padding: 12px 12px 6px; }
      input[type=search] {
        padding: 6px 8px; border: 1px solid var(--border); border-radius: 4px; font-size: 13px;
        background: var(--field); color: var(--fg);
      }
      label { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text2); cursor: pointer; }
      input[type=checkbox] { margin: 0; accent-color: var(--accent); }
      .cockpit { flex: 1; list-style: none; margin: 0; padding: 0 0 8px; overflow-y: auto; }
      .item { display: block; padding: 7px 12px; cursor: pointer; }
      .item:hover { background: var(--hover); }
      .item:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
      .row { display: flex; align-items: baseline; gap: 6px; }
      .row .chev { width: 10px; color: var(--muted); font-size: 11px; }
      .row .key { font-weight: 600; color: var(--accent); white-space: nowrap; text-decoration: none; }
      .row .key:hover { text-decoration: underline; }
      .detail { margin: 6px 0 2px 16px; padding-left: 10px; border-left: 2px solid var(--line); cursor: auto; }
      .detail-text { white-space: pre-wrap; line-height: 1.45; color: var(--fg); }
      .detail ul { list-style: none; margin: 6px 0 0; padding: 0; }
      .detail li { display: flex; align-items: center; gap: 8px; padding: 2px 0; }
      .detail li.done { text-decoration: line-through; color: var(--muted); }
      .detail input[type=checkbox] { cursor: default; }
      .row .ltitle { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .row .date { color: var(--muted); font-size: 11px; white-space: nowrap; }
      .cockpit .text { display: block; color: var(--text2); margin: 2px 0 0 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    </style>
    <button class="toggle"><span class="dot"></span><span class="label">Notizen</span><span class="badge" hidden></span></button>
    <section class="panel" role="dialog" aria-label="Ticket-Notizen">
      <header>
        <span class="title"><span class="key"></span><span class="summary"></span></span>
        <button class="link" data-view="note">Notiz</button>
        <button class="link" data-view="list">Cockpit</button>
        <button class="close" title="Schließen (Esc)" aria-label="Schließen">×</button>
      </header>
      <div class="view-note">
        <textarea spellcheck="true" placeholder="Notizen zu diesem Ticket …"></textarea>
        <div class="todos">
          <div class="todos-head">Todos <span class="badge todo-badge" hidden></span></div>
          <ul class="todo-list"></ul>
          <input class="todo-new" type="text" placeholder="Neues Todo, Enter zum Hinzufügen">
        </div>
        <div class="bar"><span class="status"></span><button class="link copy" title="Notiz und Todos in die Zwischenablage kopieren, z. B. für einen Jira-Kommentar">Kopieren</button></div>
      </div>
      <div class="view-noticket empty">Auf dieser Seite ist kein Ticket offen. Alle Tickets mit Notizen findest du im „Cockpit“.</div>
      <div class="view-list">
        <div class="filters">
          <input type="search" placeholder="Ticket, Titel, Text oder Todo suchen …">
          <label><input type="checkbox" class="only-open"> Nur mit offenen Todos</label>
        </div>
        <ul class="cockpit"></ul>
      </div>
      <div class="keys"></div>
    </section>`;

  const $ = (sel) => root.querySelector(sel);
  const toggle = $(".toggle");
  const toggleLabel = $(".toggle .label");
  const toggleBadge = $(".toggle .badge");
  const panel = $(".panel");
  const headKey = $(".title .key");
  const headSummary = $(".title .summary");
  const textarea = $("textarea");
  const todoList = $(".todo-list");
  const todoBadge = $(".todo-badge");
  const newTodo = $(".todo-new");
  const status = $(".status");
  const copyButton = $(".copy");
  const search = $("input[type=search]");
  const onlyOpen = $(".only-open");
  const cockpit = $(".cockpit");

  const platform = navigator.userAgentData?.platform || navigator.platform || "";
  const isMac = /mac|iphone|ipad/i.test(platform);
  const keys = shortcutLabels(isMac);
  toggle.title = `Notizen (${keys.panel})`;
  for (const [label, text] of [
    [keys.panel, "Panel"],
    [keys.stamp, "Zeitstempel"],
    [keys.todo, "neues Todo"],
    [keys.close, "zu"],
  ]) {
    const pair = document.createElement("span");
    pair.append(Object.assign(document.createElement("kbd"), { textContent: label }), ` ${text}`);
    $(".keys").append(pair);
  }

  let currentKey = null;
  let todos = []; // the current ticket's todos, saved together with the text
  let view = "note"; // "note" | "list"
  let saveTimer = null;
  let dirty = false;

  function flush() {
    clearTimeout(saveTimer);
    if (!dirty || !currentKey) return;
    save(currentKey, textarea.value, todos, detectTitle(currentKey));
    dirty = false;
    status.textContent = textarea.value.trim() || todos.length ? "Gespeichert " + fmtDate(Date.now()) : "";
    renderToggle();
  }

  /** Something in the note changed: save it shortly. */
  function changed() {
    dirty = true;
    status.textContent = "…";
    copyButton.disabled = !(textarea.value.trim() || todos.length);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 400);
  }

  function renderToggle() {
    const note = currentKey ? load(currentKey) : null;
    toggle.classList.toggle("has-note", !!note);
    toggleLabel.textContent = currentKey ? `Notizen · ${currentKey}` : "Notizen";
    const open = note ? openCount(note.todos) : 0;
    toggleBadge.hidden = !open;
    toggleBadge.textContent = `${open} offen`;
  }

  function renderHeader() {
    if (view === "list") {
      headKey.textContent = "Cockpit";
      headSummary.textContent = "";
    } else {
      headKey.textContent = currentKey || "Notizen";
      headSummary.textContent = currentKey ? detectTitle(currentKey) || load(currentKey)?.title || "" : "";
    }
    headSummary.title = headSummary.textContent;
  }

  function updateTodoBadge() {
    const open = openCount(todos);
    todoBadge.hidden = !open;
    todoBadge.textContent = `${open} offen`;
  }

  // Removes just this row. Rebuilding the whole list here would swallow a click the user is
  // making on another todo, because this often runs on blur, between mousedown and mouseup.
  function removeTodo(todo, li) {
    todos = todos.filter((t) => t !== todo);
    li.remove();
    updateTodoBadge();
    changed();
  }

  /** Open todos first, done ones below; each text can be edited in place. */
  function renderTodos() {
    const sorted = [...todos].sort((a, b) => a.done - b.done);
    todoList.replaceChildren(
      ...sorted.map((todo) => {
        const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: todo.done });
        box.title = todo.done ? "Wieder öffnen" : "Erledigt";
        box.addEventListener("change", () => {
          todo.done = box.checked;
          changed();
          renderTodos();
        });
        const text = Object.assign(document.createElement("input"), { type: "text", className: "todo-text", value: todo.text });
        text.addEventListener("input", () => {
          todo.text = text.value;
          changed();
        });
        text.addEventListener("keydown", (e) => {
          if (composing(e)) return;
          if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
            e.preventDefault();
            newTodo.focus();
          } else if (e.key === "Backspace" && !text.value) {
            e.preventDefault();
            removeTodo(todo, li);
            newTodo.focus();
          }
        });
        text.addEventListener("blur", () => {
          if (!todo.text.trim() && todos.includes(todo)) removeTodo(todo, li);
        });
        const del = Object.assign(document.createElement("button"), { className: "del", textContent: "×", title: "Löschen" });
        del.addEventListener("click", () => removeTodo(todo, li));
        const li = document.createElement("li");
        li.className = todo.done ? "done" : "";
        li.append(box, text, del);
        return li;
      })
    );
    updateTodoBadge();
  }

  function renderNote() {
    const note = currentKey ? load(currentKey) : null;
    textarea.value = note ? note.text : "";
    todos = note ? note.todos.map((t) => ({ ...t })) : [];
    renderTodos();
    status.textContent = note ? "Zuletzt geändert " + fmtDate(note.updated) : "";
    copyButton.disabled = !(textarea.value.trim() || todos.length);
    dirty = false;
  }

  const expanded = new Set(); // cockpit rows that show their whole note

  /** A note's full text and todos, read-only, for an expanded cockpit row. */
  function noteDetail(n) {
    const detail = document.createElement("div");
    detail.className = "detail";
    if (n.text.trim()) detail.append(Object.assign(document.createElement("div"), { className: "detail-text", textContent: n.text.trim() }));
    if (n.todos.length) {
      const ul = document.createElement("ul");
      for (const t of [...n.todos].sort((a, b) => a.done - b.done)) {
        const li = document.createElement("li");
        li.className = t.done ? "done" : "";
        li.append(Object.assign(document.createElement("input"), { type: "checkbox", checked: t.done, disabled: true }), t.text);
        ul.append(li);
      }
      detail.append(ul);
    }
    return detail;
  }

  function renderList() {
    const notes = sortNotes(allNotes());
    const shown = notes.filter((n) => matches(n, search.value) && (!onlyOpen.checked || openCount(n.todos)));
    const el = (tag, className, textContent = "") => Object.assign(document.createElement(tag), { className, textContent });
    cockpit.replaceChildren(
      ...shown.map((n) => {
        const isExpanded = expanded.has(n.key);
        // Only the key opens the ticket; the rest of the row shows the note right here.
        const link = el("a", "key", n.key);
        link.href = `${location.origin}/browse/${n.key}`;
        link.title = "Ticket öffnen";
        link.addEventListener("click", (e) => e.stopPropagation());
        const row = el("span", "row");
        row.append(el("span", "chev", isExpanded ? "▾" : "▸"), link, el("span", "ltitle", n.title || ""));
        const open = openCount(n.todos);
        if (open) row.append(el("span", "badge", `${open} offen`));
        row.append(el("span", "date", fmtDate(n.updated)));

        const item = el("div", "item");
        item.tabIndex = 0;
        item.setAttribute("role", "button");
        item.setAttribute("aria-expanded", String(isExpanded));
        item.title = isExpanded ? "Zuklappen" : "Notiz anzeigen";
        item.append(row);
        if (isExpanded) item.append(noteDetail(n));
        else item.append(el("span", "text", preview(n)));
        const flip = () => {
          isExpanded ? expanded.delete(n.key) : expanded.add(n.key);
          renderList();
          cockpit.querySelector(`[data-key="${n.key}"] .item`)?.focus();
        };
        item.addEventListener("click", (e) => {
          // Reading or selecting text in the open note must not fold it up.
          if (e.target.closest(".detail") || String(document.getSelection())) return;
          flip();
        });
        item.addEventListener("keydown", (e) => {
          if (e.target === item && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            flip();
          }
        });
        const li = document.createElement("li");
        li.dataset.key = n.key;
        li.append(item);
        return li;
      })
    );
    if (!shown.length) {
      const li = Object.assign(document.createElement("li"), { className: "empty" });
      li.textContent = notes.length ? "Nichts gefunden." : "Noch keine Notizen.";
      cockpit.append(li);
    }
  }

  function render() {
    renderHeader();
    $(".view-note").hidden = !(view === "note" && currentKey);
    $(".view-noticket").hidden = !(view === "note" && !currentKey);
    $(".view-list").hidden = view !== "list";
    root.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === view)));
    if (view === "list") renderList();
  }

  // ---------- open and close ----------

  const isOpen = () => panel.classList.contains("open");

  function open(nextView) {
    view = nextView;
    panel.classList.add("open");
    render();
    if (view === "list") search.focus();
    else if (currentKey) textarea.focus();
  }

  function close() {
    flush();
    panel.classList.remove("open");
  }

  const toggleOpen = () => (isOpen() ? close() : open(currentKey ? "note" : "list"));

  toggle.addEventListener("click", toggleOpen);
  $(".close").addEventListener("click", close);
  root.querySelectorAll("[data-view]").forEach((b) =>
    b.addEventListener("click", () => {
      flush();
      open(b.dataset.view);
    })
  );

  // ---------- writing ----------

  /** Enter or Esc that only confirms an input method (Japanese, dead keys, ...). */
  const composing = (e) => e.isComposing || e.keyCode === 229;

  textarea.addEventListener("input", changed);
  textarea.addEventListener("blur", flush);

  // Cmd/Ctrl+Enter: new line starting with "21.12. 09:14 – ".
  textarea.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
    e.preventDefault();
    const r = insertLine(textarea.value, textarea.selectionStart, textarea.selectionEnd, stamp(new Date()));
    // execCommand keeps Cmd+Z working and fires "input"; setting the value is the fallback.
    if (!document.execCommand("insertText", false, r.insert)) {
      textarea.value = r.value;
      textarea.setSelectionRange(r.caret, r.caret);
      textarea.dispatchEvent(new Event("input"));
    }
  });

  // Enter adds the todo and keeps the cursor here for the next one.
  newTodo.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.metaKey || e.ctrlKey || composing(e)) return;
    e.preventDefault();
    const text = newTodo.value.trim();
    if (!text) return;
    todos.push({ text, done: false });
    newTodo.value = "";
    changed();
    renderTodos();
  });

  copyButton.addEventListener("click", async () => {
    const text = noteAsText(textarea.value, todos);
    if (!text) return;
    try {
      if (typeof GM_setClipboard === "function") GM_setClipboard(text, "text");
      else await navigator.clipboard.writeText(text);
      status.textContent = "Kopiert, jetzt in Jira als Kommentar einfügen";
    } catch {
      status.textContent = "Kopieren hat nicht geklappt";
    }
  });

  search.addEventListener("input", renderList);
  onlyOpen.addEventListener("change", renderList);

  // Keys typed inside the panel must not reach Jira's keyboard shortcuts. Events from a shadow
  // root reach the page with the host as target, which Jira does not treat as a text field.
  for (const type of ["keydown", "keyup", "keypress"]) {
    panel.addEventListener(type, (e) => {
      if (type === "keydown" && !composing(e)) {
        if (e.key === "Escape") close();
        // Cmd/Ctrl+Shift+Enter: jump to "new todo".
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.shiftKey && view === "note" && currentKey) {
          e.preventDefault();
          newTodo.focus();
        }
      }
      e.stopPropagation();
    });
  }

  // Opens or closes the panel from anywhere. On a Mac, Option+N types "~" (German layout) or
  // starts "ñ", so it needs Ctrl as well. On Windows, Ctrl+Alt is AltGr, so Ctrl must be up.
  // e.code, because the character differs per layout.
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.code === "KeyN" && e.altKey && !e.metaKey && !e.shiftKey && e.ctrlKey === isMac) {
        e.preventDefault();
        e.stopPropagation();
        toggleOpen();
      }
    },
    true
  );

  // ---------- theme and title ----------

  function applyTheme() {
    const mode = document.documentElement.dataset.colorMode;
    const dark = mode ? mode === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    host.dataset.theme = dark ? "dark" : "light";
  }

  /** Keeps the stored title up to date once the page shows it. */
  function refreshTitle() {
    const title = detectTitle(currentKey);
    if (!title) return;
    if (isOpen() && view === "note" && headSummary.textContent !== title) renderHeader();
    const stored = GM_getValue(PREFIX + currentKey, null);
    if (stored && stored.title !== title) GM_setValue(PREFIX + currentKey, { ...stored, title });
  }

  // Another tab changed a note: show it here too, so a later save here doesn't write over it.
  // Only unsaved typing in this tab wins; then this tab's version is saved a moment later.
  function onRemoteChange(name, _old, _new, remote) {
    if (!remote) return;
    if (name === PREFIX + currentKey && !dirty) reloadNoteKeepingCursor();
    if (isOpen() && view === "list") renderList();
    renderToggle();
  }
  /** renderNote, but the cursor stays in the textarea or the todo field it was in. */
  function reloadNoteKeepingCursor() {
    const active = root.activeElement;
    const inTextarea = active === textarea;
    const todoIndex = [...todoList.querySelectorAll(".todo-text")].indexOf(active);
    const { selectionStart, selectionEnd } = inTextarea ? textarea : { selectionStart: 0, selectionEnd: 0 };
    renderNote();
    if (inTextarea) {
      textarea.focus();
      textarea.setSelectionRange(selectionStart, selectionEnd);
    } else if (todoIndex >= 0) {
      todoList.querySelectorAll(".todo-text")[todoIndex]?.focus();
    }
  }

  const watched = new Set();
  function watch(key) {
    if (!key || watched.has(key) || typeof GM_addValueChangeListener !== "function") return;
    watched.add(key);
    GM_addValueChangeListener(PREFIX + key, onRemoteChange);
  }

  // ---------- follow the URL ----------

  function checkUrl() {
    const key = issueKeyFromUrl(location.href);
    if (key !== currentKey) {
      flush(); // save the previous ticket's note before switching
      currentKey = key;
      watch(key);
      renderNote();
      renderToggle();
      if (isOpen()) render();
    }
    applyTheme();
    refreshTitle();
  }

  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && flush());

  document.body.append(host);
  checkUrl();
  setInterval(checkUrl, 400);
})();
