// ==UserScript==
// @name         Sales Cloud Cockpit
// @namespace    akg
// @version      0.2
// @description  Floating cockpit with helper tools for SAP Sales Cloud: copy IDs and links, inspect object JSON, history, quick jump, environment banner
// @match        *://*.crm.cloud.sap/*
// @grant        none
// @run-at       document-start
// ==/UserScript==

(function () {
    'use strict';

    // =====================================================================
    // Constants
    // =====================================================================

    const APP_NAME = 'Sales Cloud Cockpit';
    const STORAGE_PREFIX = 'scc:';
    const FEEDBACK_MS = 2000;
    const MAX_HISTORY = 15;
    const MAX_ENTITIES = 200;
    const MAX_BODY_CHARS = 500000;
    const URL_POLL_MS = 500;
    // Objects loaded shortly before a URL change still belong to the newly opened page.
    const NAVIGATION_GRACE_MS = 1500;

    const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
    const ENTITY_PATH = new RegExp(`/api/v\\d+/[^/]+/([A-Za-z][A-Za-z0-9]*)/(${UUID})/?$`, 'i');
    const UUID_ONLY = new RegExp(`^${UUID}$`, 'i');

    const QUOTE_TYPE = 'salesQuotes';
    const DEFAULT_TYPES = [
        'salesQuotes', 'opportunities', 'accounts', 'contacts', 'leads',
        'cases', 'salesOrders', 'appointments', 'tasks', 'visits',
    ];

    // `ink` is the text colour that stays readable on `color`.
    const ENVIRONMENTS = {
        DEV: { color: '#2e7d32', ink: '#fff' },
        TEST: { color: '#f9a825', ink: '#1d2d3e' },
        QA: { color: '#ef6c00', ink: '#1d2d3e' },
        PROD: { color: '#c62828', ink: '#fff' },
    };

    const SHORTCUTS = [
        { code: 'KeyK', keys: 'Alt+K', label: 'Open / close cockpit', action: 'toggle' },
        { code: 'KeyQ', keys: 'Alt+Q', label: 'Copy quote ID', action: 'copy-quote-id' },
        { code: 'KeyI', keys: 'Alt+I', label: 'Copy object ID', action: 'copy-object-id' },
        { code: 'KeyL', keys: 'Alt+L', label: 'Copy direct link', action: 'copy-link' },
    ];

    // =====================================================================
    // Storage & settings (localStorage, because @grant none keeps us in page context)
    // =====================================================================

    const storage = {
        get(key, fallback) {
            try {
                const raw = localStorage.getItem(STORAGE_PREFIX + key);
                return raw === null ? fallback : JSON.parse(raw);
            } catch {
                return fallback;
            }
        },
        set(key, value) {
            try {
                localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
            } catch {
                // Storage full or blocked – settings just won't persist.
            }
        },
    };

    const settings = {
        environment: '',
        disabledActions: [],
        routingKeys: {},
        linkTemplates: {},
        fabPosition: null,
        panelSize: null,
        ...storage.get('settings', {}),
    };

    function saveSettings(patch) {
        Object.assign(settings, patch);
        storage.set('settings', settings);
        emit();
    }

    // =====================================================================
    // State & change notification
    // =====================================================================

    const state = {
        current: null,
        primary: null,
        primarySetAt: 0,
        navigatedAt: 0,
        latestQuote: null,
        historyVersion: 0,
    };

    const entities = new Map();
    let history = storage.get('history', []);

    const listeners = new Set();
    let emitScheduled = false;

    function emit() {
        if (emitScheduled) {
            return;
        }
        emitScheduled = true;
        requestAnimationFrame(() => {
            emitScheduled = false;
            listeners.forEach((fn) => fn());
        });
    }

    function subscribe(fn) {
        listeners.add(fn);
        fn();
    }

    // =====================================================================
    // Generic helpers
    // =====================================================================

    function el(tag, props = {}, children = []) {
        const node = document.createElement(tag);
        for (const [key, value] of Object.entries(props)) {
            if (value === undefined || value === null) {
                continue;
            }
            if (key === 'class') {
                node.className = value;
            } else if (key.startsWith('on') && typeof value === 'function') {
                node.addEventListener(key.slice(2), value);
            } else if (key in node && !key.includes('-')) {
                node[key] = value;
            } else {
                node.setAttribute(key, value);
            }
        }
        node.append(...[].concat(children).filter((c) => c !== null && c !== undefined && c !== false));
        return node;
    }

    function absoluteUrl(url) {
        try {
            return new URL(url, location.href).href;
        } catch {
            return String(url);
        }
    }

    function escapeHtml(text) {
        return String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    }

    function singularize(word) {
        if (/ies$/i.test(word)) {
            return word.slice(0, -3) + 'y';
        }
        if (/s$/i.test(word)) {
            return word.slice(0, -1);
        }
        return word;
    }

    function typeLabel(type) {
        const singular = singularize(type);
        return singular
            .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
            .replace(/^./, (c) => c.toUpperCase());
    }

    function shortId(id) {
        return `${id.slice(0, 8)}…`;
    }

    function entityRef(entity) {
        return `${typeLabel(entity.type)} ${entity.displayId || shortId(entity.id)}`;
    }

    function entityTitle(entity) {
        return `${entityRef(entity)}${entity.name ? ` – ${entity.name}` : ''}`;
    }

    function timeAgo(timestamp) {
        const seconds = Math.round((Date.now() - timestamp) / 1000);
        if (seconds < 60) {
            return 'just now';
        }
        const minutes = Math.round(seconds / 60);
        if (minutes < 60) {
            return `${minutes} min ago`;
        }
        const hours = Math.round(minutes / 60);
        if (hours < 24) {
            return `${hours} h ago`;
        }
        return new Date(timestamp).toLocaleDateString();
    }

    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch {
            const textarea = el('textarea', { value: text });
            textarea.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
            document.body.appendChild(textarea);
            textarea.select();
            const ok = document.execCommand('copy');
            textarea.remove();
            return ok;
        }
    }

    // Writes HTML (pasted as a clickable link in Teams/Outlook) with a plain-text fallback.
    async function copyRich(html, text) {
        try {
            await navigator.clipboard.write([
                new ClipboardItem({
                    'text/html': new Blob([html], { type: 'text/html' }),
                    'text/plain': new Blob([text], { type: 'text/plain' }),
                }),
            ]);
            return true;
        } catch {
            return copyText(text);
        }
    }

    // =====================================================================
    // Links & navigation
    // =====================================================================

    function routingKey(type) {
        return settings.routingKeys[type] || singularize(type).toLowerCase();
    }

    function linkFor(type, id) {
        const template = settings.linkTemplates[type];
        if (template) {
            return location.origin + template.replace('{id}', id);
        }
        return `${location.origin}/go/detail/${encodeURIComponent(routingKey(type))}?nodeid=${id}`;
    }

    function displayIdLink(type, displayId) {
        return `${location.origin}/go/detail/${encodeURIComponent(routingKey(type))}?displayid=${encodeURIComponent(displayId)}`;
    }

    // Remembers how the app's own URL embeds an object ID, so generated links match the real UI.
    function learnLinkTemplate(entity) {
        const relative = location.pathname + location.search + location.hash;
        const index = relative.toLowerCase().indexOf(entity.id);
        if (index < 0) {
            return;
        }
        const template = relative.slice(0, index) + '{id}' + relative.slice(index + entity.id.length);
        if (settings.linkTemplates[entity.type] !== template) {
            saveSettings({ linkTemplates: { ...settings.linkTemplates, [entity.type]: template } });
        }
    }

    function knownTypes() {
        const types = new Set(DEFAULT_TYPES);
        entities.forEach((e) => types.add(e.type));
        Object.keys(settings.routingKeys).forEach((t) => types.add(t));
        Object.keys(settings.linkTemplates).forEach((t) => types.add(t));
        return [...types].sort((a, b) => typeLabel(a).localeCompare(typeLabel(b)));
    }

    function jumpTo(rawValue, type) {
        const value = rawValue.trim();
        if (!value) {
            return 'Enter a UUID or display ID.';
        }
        if (UUID_ONLY.test(value)) {
            const id = value.toLowerCase();
            const knownType = entities.get(id)?.type || history.find((h) => h.id === id)?.type;
            location.assign(linkFor(knownType || type, id));
        } else {
            location.assign(displayIdLink(type, value));
        }
        return null;
    }

    // =====================================================================
    // Entity tracking
    // =====================================================================

    function entityRefFromUrl(url) {
        let path;
        try {
            path = new URL(url, location.href).pathname;
        } catch {
            return null;
        }
        const match = ENTITY_PATH.exec(path);
        return match ? { type: match[1], id: match[2].toLowerCase() } : null;
    }

    function unwrapPayload(json) {
        if (json && typeof json === 'object' && json.value && typeof json.value === 'object' && !Array.isArray(json.value)) {
            return json.value;
        }
        return json && typeof json === 'object' ? json : {};
    }

    function pickName(data) {
        for (const key of ['name', 'formattedName', 'subject', 'title', 'description']) {
            const value = data[key];
            if (typeof value === 'string' && value.trim()) {
                return value.trim().slice(0, 80);
            }
        }
        return null;
    }

    // `touch` marks a fresh detail request; data-only updates (parsed JSON) must not change the current object.
    function upsertEntity(ref, extra = {}, { touch = true } = {}) {
        let entity = entities.get(ref.id);
        if (!entity) {
            entity = { type: ref.type, id: ref.id, displayId: null, name: null, json: null, url: null, headers: null };
        }
        if (extra.url) {
            entity.url = extra.url;
        }
        if (extra.headers) {
            entity.headers = extra.headers;
        }
        if (extra.json) {
            const data = unwrapPayload(extra.json);
            const displayId = data.displayId ?? data.displayID;
            entity.json = extra.json;
            entity.displayId = displayId !== undefined && displayId !== null && displayId !== '' ? String(displayId) : entity.displayId;
            entity.name = pickName(data) || entity.name;
        }

        if (touch) {
            // Re-insert to keep the Map in least-recently-seen order.
            entities.delete(ref.id);
            entities.set(ref.id, entity);
            if (entities.size > MAX_ENTITIES) {
                entities.delete(entities.keys().next().value);
            }
            considerAsPrimary(entity);
            if (entity.type === QUOTE_TYPE) {
                state.latestQuote = entity;
            }
        }
        updateCurrent();
    }

    // The first object loaded after a navigation is the page's main record; objects loaded
    // afterwards (account lookups, products, …) are ignored unless they share its type.
    function considerAsPrimary(entity) {
        const primary = state.primary;
        const stale = !primary
            || primary.id === entity.id
            || primary.type === entity.type
            || state.primarySetAt < state.navigatedAt - NAVIGATION_GRACE_MS;
        if (stale) {
            state.primary = entity;
            state.primarySetAt = Date.now();
        }
    }

    // The object whose ID appears in the page URL wins; otherwise use the page's primary object.
    function updateCurrent() {
        const href = location.href.toLowerCase();
        let fromUrl = null;
        for (const entity of entities.values()) {
            if (href.includes(entity.id)) {
                fromUrl = entity;
            }
        }
        if (fromUrl) {
            learnLinkTemplate(fromUrl);
        }

        state.current = fromUrl || state.primary;
        if (state.current) {
            rememberInHistory(state.current);
        }
        emit();
    }

    function rememberInHistory(entity) {
        const top = history[0];
        if (top && top.id === entity.id && top.displayId === entity.displayId && top.name === entity.name) {
            return;
        }
        const item = {
            type: entity.type,
            id: entity.id,
            displayId: entity.displayId,
            name: entity.name,
            at: Date.now(),
        };
        history = [item, ...history.filter((h) => h.id !== entity.id)].slice(0, MAX_HISTORY);
        storage.set('history', history);
        state.historyVersion++;
    }

    function clearHistory() {
        history = [];
        storage.set('history', history);
        state.historyVersion++;
        emit();
    }

    function currentQuote() {
        return state.current?.type === QUOTE_TYPE ? state.current : state.latestQuote;
    }

    // =====================================================================
    // Network interception (detects records, their display IDs and JSON)
    // =====================================================================

    function headersToObject(headers) {
        if (!headers) {
            return {};
        }
        if (headers instanceof Headers) {
            return Object.fromEntries(headers.entries());
        }
        if (Array.isArray(headers)) {
            return Object.fromEntries(headers);
        }
        return { ...headers };
    }

    function recordResponse(info, status, readBody) {
        const ref = info.method === 'GET' && status >= 200 && status < 300 ? entityRefFromUrl(info.url) : null;
        if (!ref) {
            return;
        }
        upsertEntity(ref, { url: info.url, headers: info.headers });
        Promise.resolve()
            .then(readBody)
            .then((body) => {
                if (!body) {
                    return;
                }
                if (typeof body === 'string') {
                    if (body.length > MAX_BODY_CHARS) {
                        return;
                    }
                    body = JSON.parse(body);
                }
                upsertEntity(ref, { json: body }, { touch: false });
            })
            .catch(() => {});
    }

    function isJsonContentType(value) {
        return /json/i.test(value || '');
    }

    function installInterceptors() {
        const META = Symbol('scc');
        const proto = XMLHttpRequest.prototype;
        const { open, send, setRequestHeader } = proto;

        proto.open = function (method, url) {
            this[META] = { method: String(method || 'GET').toUpperCase(), url: absoluteUrl(url), headers: {} };
            return open.apply(this, arguments);
        };

        proto.setRequestHeader = function (name, value) {
            if (this[META]) {
                this[META].headers[name] = value;
            }
            return setRequestHeader.apply(this, arguments);
        };

        proto.send = function () {
            const info = this[META];
            if (info) {
                this.addEventListener('loadend', () => {
                    recordResponse(info, this.status, () => {
                        if (!isJsonContentType(this.getResponseHeader('content-type'))) {
                            return null;
                        }
                        if (this.responseType === 'json') {
                            return this.response;
                        }
                        return this.responseType === '' || this.responseType === 'text' ? this.responseText : null;
                    });
                }, { once: true });
            }
            return send.apply(this, arguments);
        };

        const nativeFetch = window.fetch;
        if (typeof nativeFetch !== 'function') {
            return;
        }

        window.fetch = function (input, init) {
            const isRequest = input instanceof Request;
            const info = {
                method: String(init?.method || (isRequest ? input.method : 'GET')).toUpperCase(),
                url: absoluteUrl(isRequest ? input.url : String(input)),
                headers: headersToObject(init?.headers || (isRequest ? input.headers : null)),
            };
            const promise = nativeFetch.apply(this, arguments);
            // Attached before the caller's handlers, so the response can still be cloned.
            promise.then(
                (response) => {
                    const capture = info.method === 'GET'
                        && response.ok
                        && entityRefFromUrl(info.url)
                        && isJsonContentType(response.headers.get('content-type'));
                    const clone = capture ? response.clone() : null;
                    recordResponse(info, response.status, () => (clone ? clone.text() : null));
                },
                () => {},
            );
            return promise;
        };
    }

    // Fallback for requests issued before the interceptors were installed.
    function watchResourceTimings() {
        try {
            new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) {
                    if (entry.initiatorType !== 'xmlhttprequest' && entry.initiatorType !== 'fetch') {
                        continue;
                    }
                    const ref = entityRefFromUrl(entry.name);
                    if (ref && !entities.has(ref.id)) {
                        upsertEntity(ref, { url: entry.name });
                    }
                }
            }).observe({ type: 'resource', buffered: true });
        } catch {
            // PerformanceObserver not supported.
        }
    }

    function watchUrl() {
        let lastHref = location.href;
        setInterval(() => {
            if (location.href !== lastHref) {
                lastHref = location.href;
                state.navigatedAt = Date.now();
                updateCurrent();
            }
        }, URL_POLL_MS);
    }

    async function loadEntityJson(entity) {
        if (entity.json) {
            return entity.json;
        }
        if (!entity.url) {
            throw new Error('No API URL known for this object.');
        }
        const response = await fetch(entity.url, {
            credentials: 'include',
            headers: { ...(entity.headers || {}), Accept: 'application/json' },
        });
        if (!response.ok) {
            throw new Error(`Request failed with HTTP ${response.status}.`);
        }
        const json = await response.json();
        upsertEntity(entity, { json }, { touch: false });
        return json;
    }

    // =====================================================================
    // Actions – add new cockpit tools here
    // =====================================================================
    // Each action: { id, group, field, label, button?, mono?, verb?, description(), isAvailable(), isRedundant?(), run() }
    // field = row name in the Tools tab, label = full name in settings and toasts, verb = row hint (default "Copy").
    // button = shown as a large button with this text instead of a row.
    // run() may return true/false (or a Promise of it) to show success/error feedback;
    // returning undefined shows no feedback (e.g. when the action opens a view).

    const NO_OBJECT = 'Open a record first';

    const actions = [
        {
            id: 'copy-link',
            group: 'Share',
            mono: true,
            field: 'Direct link',
            button: 'Copy link',
            label: 'Copy direct link',
            description: () => (state.current ? linkFor(state.current.type, state.current.id) : NO_OBJECT),
            isAvailable: () => Boolean(state.current),
            run: () => copyText(linkFor(state.current.type, state.current.id)),
        },
        {
            id: 'copy-teams-link',
            group: 'Share',
            field: 'Teams / Outlook link',
            button: 'Copy for Teams / Outlook',
            label: 'Copy link for Teams / Outlook',
            description: () => (state.current ? entityTitle(state.current) : NO_OBJECT),
            isAvailable: () => Boolean(state.current),
            run: () => {
                const link = linkFor(state.current.type, state.current.id);
                const title = entityTitle(state.current);
                return copyRich(`<a href="${escapeHtml(link)}">${escapeHtml(title)}</a>`, `${title}\n${link}`);
            },
        },
        {
            id: 'copy-quote-id',
            group: 'Record',
            mono: true,
            field: 'Quote ID',
            label: 'Copy quote ID',
            description: () => currentQuote()?.id || 'Open a quote to detect its ID',
            isAvailable: () => Boolean(currentQuote()),
            // On a quote page the object ID row already shows the same value.
            isRedundant: () => currentQuote() === state.current && !settings.disabledActions.includes('copy-object-id'),
            run: () => copyText(currentQuote().id),
        },
        {
            id: 'copy-object-id',
            group: 'Record',
            mono: true,
            field: 'Object ID',
            label: 'Copy object ID',
            description: () => (state.current ? state.current.id : NO_OBJECT),
            isAvailable: () => Boolean(state.current),
            run: () => copyText(state.current.id),
        },
        {
            id: 'copy-display-id',
            group: 'Record',
            field: 'Display ID',
            label: 'Copy display ID',
            description: () => {
                if (!state.current) {
                    return NO_OBJECT;
                }
                return state.current.displayId || 'This record has none';
            },
            isAvailable: () => Boolean(state.current?.displayId),
            run: () => copyText(state.current.displayId),
        },
        {
            id: 'show-json',
            group: 'Record',
            field: 'Object JSON',
            label: 'Show object JSON',
            verb: 'Show',
            description: () => {
                if (!state.current) {
                    return NO_OBJECT;
                }
                return state.current.json ? 'From the last API response' : 'Loads from the API';
            },
            isAvailable: () => Boolean(state.current),
            run: () => {
                ui.showJson(state.current);
            },
        },
    ];

    function isActionEnabled(action) {
        return !settings.disabledActions.includes(action.id);
    }

    // =====================================================================
    // Icons (shapes from Feather Icons, MIT License)
    // =====================================================================

    const ICONS = {
        tool: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
        x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
        search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
        arrowLeft: '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
        check: '<polyline points="20 6 9 17 4 12"/>',
        alert: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
        chevronUp: '<polyline points="18 15 12 9 6 15"/>',
        chevronDown: '<polyline points="6 9 12 15 18 9"/>',
    };

    const SVG_NS = 'http://www.w3.org/2000/svg';
    const iconShapes = new Map();

    // Built with createElementNS instead of innerHTML so it also works on pages enforcing Trusted Types.
    function icon(name, size = 18) {
        if (!iconShapes.has(name)) {
            const shapes = [];
            for (const [, tag, attrs] of (ICONS[name] || '').matchAll(/<(\w+)([^>]*)\/>/g)) {
                shapes.push([tag, [...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v])]);
            }
            iconShapes.set(name, shapes);
        }
        const svg = document.createElementNS(SVG_NS, 'svg');
        const attrs = {
            viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
            'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'svg',
        };
        Object.entries(attrs).forEach(([k, v]) => svg.setAttribute(k, v));
        for (const [tag, shapeAttrs] of iconShapes.get(name)) {
            const shape = document.createElementNS(SVG_NS, tag);
            shapeAttrs.forEach(([k, v]) => shape.setAttribute(k, v));
            svg.append(shape);
        }
        return svg;
    }

    // =====================================================================
    // UI
    // =====================================================================

    const STYLES = `
        :host {
            all: initial;
            --ink: #1d2d3e;
            --muted: #556b82;
            --line: #d9dfe5;
            --control-line: #8396a8;
            --bg: #ffffff;
            --surface: #f5f6f7;
            --hover: #edf2f7;
            --sap-blue: #0070f2;
            --accent: #0064d9;
            --accent-hover: #0054b8;
            --ok: #256f3a;
            --error: #aa0808;
            --radius: 8px;
            --mono: "SF Mono", Menlo, "Cascadia Code", Consolas, monospace;
            --ease: cubic-bezier(.16, 1, .3, 1);
            accent-color: var(--accent);
        }
        * { box-sizing: border-box; font-family: "72", "Segoe UI", system-ui, -apple-system, Arial, sans-serif; }
        [hidden] { display: none !important; }
        ::selection { background: #cfe3fb; color: var(--ink); }
        .svg { display: block; flex-shrink: 0; }
        h2, h3, p { margin: 0; }

        /* ---------- Environment strip ---------- */
        .env-strip {
            position: fixed;
            inset: 0 0 auto 0;
            height: 4px;
            z-index: 2147483647;
            pointer-events: none;
        }

        /* ---------- Launcher: carries environment and record ---------- */
        .fab {
            position: fixed;
            z-index: 2147483647;
            display: flex;
            align-items: center;
            gap: 8px;
            min-width: 44px;
            height: 44px;
            padding: 0 13px;
            border: none;
            border-radius: var(--radius);
            background: var(--env, var(--ink));
            color: var(--env-ink, #fff);
            font-size: 14px;
            font-weight: 600;
            font-variant-numeric: tabular-nums;
            white-space: nowrap;
            cursor: pointer;
            touch-action: none;
            user-select: none;
            box-shadow: 0 2px 8px rgba(29, 45, 62, .28);
            transition: box-shadow .15s ease;
        }
        .fab:hover { box-shadow: 0 4px 14px rgba(29, 45, 62, .38); }
        .fab.dragging { cursor: grabbing; }
        .fab-env { font-weight: 700; }
        /* ---------- Panel ---------- */
        .panel {
            position: fixed;
            z-index: 2147483647;
            display: flex;
            flex-direction: column;
            container-type: inline-size;
            overflow: hidden;
            background: var(--bg);
            color: var(--ink);
            font-size: 14px;
            line-height: 1.4;
            border: 1px solid var(--line);
            border-radius: 12px;
            box-shadow: 0 12px 32px -8px rgba(29, 45, 62, .3);
            opacity: 0;
            visibility: hidden;
            transform: translateY(6px);
            pointer-events: none;
            transition: opacity .12s ease, transform .12s ease, visibility 0s linear .12s;
        }
        .panel.open {
            opacity: 1;
            visibility: visible;
            transform: none;
            pointer-events: auto;
            transition: opacity .18s var(--ease), transform .18s var(--ease);
        }
        .panel.resizing { user-select: none; }

        .resize-handle {
            position: absolute;
            z-index: 3;
            width: 24px;
            height: 24px;
            touch-action: none;
            color: var(--control-line);
        }
        .resize-handle::before {
            content: '';
            position: absolute;
            inset: 5px;
            border: solid currentColor;
            border-width: 0;
        }
        .resize-handle[data-corner="tl"] { top: 0; left: 0; cursor: nwse-resize; }
        .resize-handle[data-corner="tr"] { top: 0; right: 0; cursor: nesw-resize; }
        .resize-handle[data-corner="bl"] { bottom: 0; left: 0; cursor: nesw-resize; }
        .resize-handle[data-corner="br"] { bottom: 0; right: 0; cursor: nwse-resize; }
        .resize-handle[data-corner="tl"]::before { inset: 5px 11px 11px 5px; border-width: 2px 0 0 2px; border-top-left-radius: 6px; }
        .resize-handle[data-corner="tr"]::before { inset: 5px 5px 11px 11px; border-width: 2px 2px 0 0; border-top-right-radius: 6px; }
        .resize-handle[data-corner="bl"]::before { inset: 11px 11px 5px 5px; border-width: 0 0 2px 2px; border-bottom-left-radius: 6px; }
        .resize-handle[data-corner="br"]::before { inset: 11px 5px 5px 11px; border-width: 0 2px 2px 0; border-bottom-right-radius: 6px; }
        .resize-handle:hover, .panel.resizing .resize-handle { color: var(--accent); }
        /* The top corners sit on the blue header. */
        .resize-handle[data-corner^="t"] { color: #fff; }

        .header { display: flex; align-items: flex-start; gap: 12px; padding: 16px 12px 14px 20px; background: var(--sap-blue); color: #fff; }
        .heading { flex: 1; min-width: 0; }
        .title { font-size: 20px; font-weight: 700; line-height: 1.2; }
        .title.number { font-size: 34px; line-height: 1.1; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
        .subtitle { margin-top: 2px; }

        .title, .subtitle { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .env-label {
            flex-shrink: 0;
            margin-top: 4px;
            padding: 2px 8px;
            border-radius: 4px;
            background: var(--env);
            color: var(--env-ink);
            font-size: 12px;
            font-weight: 700;
            box-shadow: 0 0 0 2px #fff;
        }
        .icon-btn {
            display: grid;
            place-items: center;
            flex-shrink: 0;
            width: 32px;
            height: 32px;
            padding: 0;
            border: none;
            border-radius: var(--radius);
            background: transparent;
            color: inherit;
            cursor: pointer;
        }
        .icon-btn:hover { background: #0054b8; }
        .icon-btn:focus-visible { outline-color: #fff; outline-offset: -2px; }

        /* The active tab is cut out of the blue header and opens into the page below. */
        .tabs { display: flex; gap: 4px; padding: 0 12px; background: var(--sap-blue); }
        .tab {
            padding: 9px 16px;
            border: none;
            border-radius: var(--radius) var(--radius) 0 0;
            background: transparent;
            color: #fff;
            font-size: 14px;
            font-weight: 600;
            cursor: pointer;
        }
        .tab:hover { background: var(--accent-hover); }
        .tab.active { background: var(--bg); color: var(--ink); }
        .tab:focus-visible { outline-color: #fff; outline-offset: -3px; }
        .tab.active:focus-visible { outline-color: var(--accent); }

        .body {
            flex: 1;
            min-height: 0;
            overflow-x: hidden;
            overflow-y: auto;
            padding: 16px 20px 20px;
            scrollbar-width: thin;
            scrollbar-color: var(--control-line) transparent;
        }
        .body.fill { display: flex; flex-direction: column; overflow: hidden; }

        /* ---------- Shared building blocks ---------- */
        .mono { font-family: var(--mono); font-size: 13px; }
        .meta { font-size: 13px; color: var(--muted); }
        kbd { flex-shrink: 0; color: var(--muted); font-size: 12px; white-space: nowrap; }

        input[type="search"], select, textarea {
            height: 36px;
            padding: 0 10px;
            border: 1px solid var(--control-line);
            border-radius: var(--radius);
            background: var(--bg);
            color: var(--ink);
            caret-color: var(--accent);
            font-size: 14px;
        }
        textarea { display: block; width: 100%; height: auto; min-height: 96px; padding: 8px 10px; font: 13px/1.5 var(--mono); resize: vertical; }
        ::placeholder { color: var(--muted); opacity: 1; }
        input[type="search"]:hover, select:hover, textarea:hover { border-color: var(--ink); }
        select { cursor: pointer; }
        input[type="checkbox"] { width: 16px; height: 16px; margin: 0; flex-shrink: 0; cursor: pointer; }

        .search { position: relative; display: flex; align-items: center; flex: 1 1 200px; min-width: 0; }
        .search .svg { position: absolute; left: 10px; color: var(--muted); pointer-events: none; }
        .search input { width: 100%; padding-left: 34px; }

        .btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            height: 36px;
            padding: 0 14px;
            border: 1px solid var(--control-line);
            border-radius: var(--radius);
            background: var(--bg);
            color: var(--ink);
            font-size: 14px;
            font-weight: 600;
            white-space: nowrap;
            cursor: pointer;
        }
        .btn:hover { background: var(--hover); }
        .btn.primary { border-color: var(--accent); background: var(--accent); color: #fff; }
        .btn.primary:hover { border-color: var(--accent-hover); background: var(--accent-hover); }
        .btn.text { padding: 0 6px; border-color: transparent; background: transparent; color: var(--accent); }
        .btn.text:hover { background: var(--hover); }
        .btn.icon-only { width: 36px; padding: 0; }
        .btn:disabled { opacity: .5; cursor: default; }

        .check { display: inline-flex; align-items: center; gap: 8px; min-height: 28px; cursor: pointer; }
        .toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; margin-bottom: 12px; }
        .toolbar > .btn.text:last-child { margin-right: -7px; }
        .spacer { flex: 1; }
        .message { margin-top: 8px; font-size: 13px; color: var(--error); }
        .message.ok { color: var(--ok); }
        .message:empty { display: none; }
        .empty { max-width: 52ch; padding: 8px 0 20px; color: var(--muted); text-wrap: pretty; }
        .empty .btn { margin-top: 12px; }

        /* ---------- Tools ---------- */
        .shares { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 14px; }
        .btn.share { flex: 1 1 200px; gap: 10px; height: 48px; font-size: 15px; border-color: var(--accent); color: var(--accent); }
        .btn.share:first-child { background: var(--accent); color: #fff; }
        .btn.share:first-child:hover { background: var(--accent-hover); }
        .btn.share kbd { color: inherit; font-weight: 400; }
        .btn.share.success, .btn.share.success:hover { border-color: var(--ok); background: var(--ok); color: #fff; }
        .btn.share.error, .btn.share.error:hover { border-color: var(--error); background: var(--error); color: #fff; }
        .group { padding-bottom: 12px; margin-bottom: 12px; border-bottom: 1px solid var(--line); }
        .field-row {
            display: grid;
            grid-template-columns: 92px minmax(0, 1fr) auto 52px;
            align-items: center;
            gap: 12px;
            width: calc(100% + 20px);
            min-height: 38px;
            margin: 0 -10px;
            padding: 6px 10px;
            border: none;
            border-radius: var(--radius);
            background: transparent;
            color: inherit;
            font-size: 14px;
            text-align: left;
            cursor: pointer;
        }
        .field-row:hover:not(:disabled) { background: var(--hover); }
        .field-row:active:not(:disabled) { background: var(--line); }
        .field-row:disabled { cursor: default; }
        .field { color: var(--muted); }
        .value { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .field-row:disabled .value { color: var(--muted); }
        .hint { grid-column: 4; color: var(--accent); font-weight: 600; text-align: right; }
        .success .hint { color: var(--ok); }
        .error .hint { color: var(--error); }

        .jump-title { margin: 16px 0 8px; font-size: 14px; font-weight: 700; }
        .jump { display: flex; flex-wrap: wrap; gap: 8px; }
        .jump select { flex: 0 1 160px; min-width: 0; }

        /* ---------- History ---------- */
        .item {
            display: grid;
            grid-template-columns: 160px minmax(0, 1fr) auto;
            align-items: center;
            gap: 12px;
            width: calc(100% + 20px);
            min-height: 38px;
            margin: 0 -10px;
            padding: 6px 10px;
            border: none;
            border-radius: var(--radius);
            background: transparent;
            color: inherit;
            font-size: 14px;
            text-align: left;
            cursor: pointer;
        }
        .item:hover { background: var(--hover); }
        .item span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .item-ref { font-weight: 600; }

        .footnote { margin-top: 12px; font-size: 13px; color: var(--muted); }

        /* ---------- Settings ---------- */
        .setting { display: grid; grid-template-columns: 188px minmax(0, 1fr); gap: 8px 24px; padding: 20px 0; border-top: 1px solid var(--line); }
        .setting:first-child { padding-top: 4px; border-top: none; }
        .setting-title { font-size: 14px; font-weight: 700; }
        .setting-sub { margin-top: 2px; font-size: 13px; color: var(--muted); text-wrap: pretty; }
        .setting-content { display: grid; justify-items: start; gap: 10px; min-width: 0; }
        .checks { display: grid; gap: 2px; }
        .env-options { display: flex; flex-wrap: wrap; gap: 6px; }
        .env-options .btn[aria-pressed="true"] { border-color: var(--env, var(--ink)); background: var(--env, var(--ink)); color: var(--env-ink, #fff); }
        .kv { display: grid; gap: 2px; font-size: 13px; }
        .kv + .kv { margin-top: 8px; }
        .kv .v { color: var(--muted); overflow-wrap: anywhere; }
        .shortcuts { display: grid; grid-template-columns: auto 1fr; gap: 6px 20px; margin: 0; }
        .shortcuts dt { color: var(--muted); }
        .shortcuts dd { margin: 0; }

        /* ---------- JSON viewer ---------- */
        .json-view { display: flex; flex-direction: column; flex: 1; min-height: 0; }
        .json-titlebar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; margin-bottom: 12px; }
        .json-title { flex: 1; min-width: 0; font-size: 14px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .json-counter:empty { display: none; }
        .json-counter { font-size: 13px; color: var(--muted); font-variant-numeric: tabular-nums; }
        .json-counter.none { color: var(--error); }
        .json-steps { display: flex; gap: 4px; }
        .json-content {
            flex: 1;
            min-height: 0;
            overflow: auto;
            border-radius: var(--radius);
            background: var(--surface);
            scrollbar-width: thin;
            scrollbar-color: var(--control-line) transparent;
        }
        .json-content .empty { padding: 16px; }

        .jtree, .jtree * { font-family: var(--mono); }
        .jtree { padding: 12px 14px 12px 30px; font-size: 13px; line-height: 1.65; }
        .jtree summary {
            position: relative;
            display: block;
            list-style: none;
            padding: 0 4px;
            border-radius: 4px;
            cursor: pointer;
            user-select: none;
        }
        .jtree summary::-webkit-details-marker { display: none; }
        .jtree summary::before {
            content: '';
            position: absolute;
            top: .55em;
            left: -11px;
            width: 6px;
            height: 6px;
            border: solid var(--muted);
            border-width: 0 1.5px 1.5px 0;
            transform: rotate(-45deg);
            transition: transform .12s ease;
        }
        .jtree details[open] > summary::before { transform: rotate(45deg); }
        .jtree summary:hover, .jrow:hover { background: #e6ebf0; }
        .jchildren { padding-left: 20px; }
        .jrow { padding: 0 4px; border-radius: 4px; white-space: pre-wrap; word-break: break-word; }
        .jk { color: var(--ink); font-weight: 600; cursor: copy; }
        .jk.index, .jp, .jb, .jcount { color: var(--muted); font-weight: 400; }
        .jcount { margin: 0 6px; font-size: 12px; }
        .jv { cursor: copy; }
        .jv.string { color: #0a5c36; }
        .jv.number { color: #0054b8; }
        .jv.boolean { color: #8a3a00; }
        .jv.null { color: var(--muted); }
        .jk:hover, .jv:hover { text-decoration: underline; text-underline-offset: 3px; }
        .jtree mark { border-radius: 2px; background: #ffdf80; color: var(--ink); }
        .jcurrent { background: #fff0c2 !important; outline: 1px solid #b07a00; }
        .jhidden { display: none !important; }

        /* ---------- Toast ---------- */
        .toast {
            position: fixed;
            z-index: 2147483647;
            display: flex;
            align-items: center;
            gap: 8px;
            max-width: min(480px, calc(100vw - 24px));
            padding: 10px 14px;
            border-radius: var(--radius);
            background: var(--ink);
            color: #fff;
            font-size: 14px;
            box-shadow: 0 4px 14px rgba(29, 45, 62, .35);
            opacity: 0;
            transform: translateY(6px);
            pointer-events: none;
            transition: opacity .15s ease, transform .15s ease;
        }
        .toast.show { opacity: 1; transform: none; }
        .toast.error { background: var(--error); }
        .toast span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

        /* ---------- Focus, narrow panels, motion ---------- */
        :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
        .fab:focus-visible { outline-color: var(--ink); box-shadow: 0 0 0 2px #fff; }
        .field-row:focus-visible, .item:focus-visible, .jtree summary:focus-visible { outline-offset: -2px; }

        @container (max-width: 520px) {
            .header { padding-left: 16px; }
            .tabs { padding: 0 8px; }
            .tab { padding: 9px 12px; }
            .body { padding: 14px 16px 16px; }
            .field-row { grid-template-columns: minmax(0, 1fr) 52px; gap: 0 12px; }
            .field-row .value { grid-row: 2; grid-column: 1; }
            .field-row kbd { display: none; }
            .field-row .hint { grid-row: 1 / 3; grid-column: 2; }
            .item { grid-template-columns: minmax(0, 1fr) auto; gap: 0 12px; }
            .item-name { grid-row: 2; grid-column: 1 / 3; }
            .setting { grid-template-columns: minmax(0, 1fr); }
        }

        @media (prefers-reduced-motion: reduce) {
            .panel, .toast { transform: none; }
            .jtree summary::before { transition: none; }
        }
    `;

    const ui = {
        showJson: () => {},
        toast: () => {},
    };

    function emptyState(text, action = null) {
        return el('div', { class: 'empty' }, [el('p', { textContent: text }), action]);
    }

    function searchField(input) {
        return el('label', { class: 'search' }, [icon('search', 16), input]);
    }

    function checkField(label, checked, onChange, title) {
        const input = el('input', { type: 'checkbox', checked: Boolean(checked), onchange: () => onChange(input.checked) });
        return { node: el('label', { class: 'check', title }, [input, label]), input };
    }

    function withFeedback(button, restore) {
        let timer = null;
        return {
            isBusy: () => timer !== null,
            show(ok, apply) {
                clearTimeout(timer);
                button.classList.remove('success', 'error');
                button.classList.add(ok ? 'success' : 'error');
                apply?.(ok);
                timer = setTimeout(() => {
                    timer = null;
                    button.classList.remove('success', 'error');
                    restore();
                }, FEEDBACK_MS);
            },
        };
    }

    async function executeAction(action) {
        try {
            return await action.run();
        } catch (err) {
            console.error(`[${APP_NAME}] Action "${action.id}" failed`, err);
            return false;
        }
    }

    function createActionItem(action) {
        const value = el('span', { class: action.mono ? 'value mono' : 'value' });
        const hint = el('span', { class: 'hint', 'aria-live': 'polite' });
        const shortcut = SHORTCUTS.find((s) => s.action === action.id);
        const button = el('button', { type: 'button', class: 'field-row' }, [
            el('span', { class: 'field', textContent: action.field }),
            value,
            shortcut ? el('kbd', { textContent: shortcut.keys }) : null,
            hint,
        ]);
        const feedback = withFeedback(button, render);

        function render() {
            button.hidden = !isActionEnabled(action) || Boolean(action.isRedundant?.());
            if (feedback.isBusy()) {
                return;
            }
            const available = action.isAvailable();
            button.disabled = !available;
            value.textContent = action.description();
            value.title = value.textContent;
            hint.textContent = available ? action.verb || 'Copy' : '';
        }

        button.addEventListener('click', async () => {
            const result = await executeAction(action);
            if (result === undefined) {
                return;
            }
            feedback.show(Boolean(result), (ok) => {
                hint.textContent = ok ? 'Copied' : 'Failed';
            });
        });

        subscribe(render);
        return button;
    }

    function createActionButton(action) {
        const text = el('span', { 'aria-live': 'polite' });
        const shortcut = SHORTCUTS.find((s) => s.action === action.id);
        const button = el('button', { type: 'button', class: 'btn share' }, [
            text,
            shortcut ? el('kbd', { textContent: shortcut.keys }) : null,
        ]);
        const feedback = withFeedback(button, render);

        function render() {
            button.hidden = !isActionEnabled(action);
            if (feedback.isBusy()) {
                return;
            }
            button.disabled = !action.isAvailable();
            button.title = action.description();
            text.textContent = action.button;
        }

        button.addEventListener('click', async () => {
            const ok = Boolean(await executeAction(action));
            feedback.show(ok, () => {
                text.textContent = ok ? 'Copied' : 'Copy failed';
            });
        });

        subscribe(render);
        return button;
    }

    function createToolsView() {
        const groups = [...new Set(actions.map((a) => a.group))];
        const sections = groups.map((group) => {
            const groupActions = actions.filter((a) => a.group === group);
            const section = el('section', { class: groupActions[0].button ? 'shares' : 'group', 'aria-label': group },
                groupActions.map((action) => (action.button ? createActionButton(action) : createActionItem(action))));
            subscribe(() => {
                section.hidden = !state.current || !groupActions.some(isActionEnabled);
            });
            return section;
        });
        const noRecord = emptyState('Open a quote, account or any other record. Its IDs and links then appear here, ready to copy.');
        subscribe(() => {
            noRecord.hidden = Boolean(state.current);
        });

        const input = el('input', { type: 'search', placeholder: 'UUID or display ID', spellcheck: false, 'aria-label': 'UUID or display ID' });
        const select = el('select', { 'aria-label': 'Object type' });
        const message = el('div', { class: 'message', role: 'alert' });
        let renderedTypes = '';

        subscribe(() => {
            const types = knownTypes();
            const signature = types.join(',');
            if (signature === renderedTypes) {
                return;
            }
            renderedTypes = signature;
            const selected = select.value || QUOTE_TYPE;
            select.replaceChildren(...types.map((t) => el('option', { value: t, textContent: typeLabel(t) })));
            select.value = types.includes(selected) ? selected : QUOTE_TYPE;
        });

        const go = () => {
            message.textContent = jumpTo(input.value, select.value) || '';
        };
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                go();
            }
        });

        return el('div', {}, [
            noRecord,
            ...sections,
            el('section', {}, [
                el('h3', { class: 'jump-title', textContent: 'Go to a record' }),
                el('div', { class: 'jump' }, [
                    searchField(input),
                    select,
                    el('button', { type: 'button', class: 'btn', textContent: 'Open', onclick: go }),
                ]),
                message,
            ]),
        ]);
    }

    function createHistoryView(isVisible) {
        const list = el('div');
        const count = el('span', { class: 'meta' });
        const clear = el('button', { type: 'button', class: 'btn text', textContent: 'Clear history', onclick: clearHistory });
        let renderedVersion = -1;

        function render() {
            if (!isVisible() || renderedVersion === state.historyVersion) {
                return;
            }
            renderedVersion = state.historyVersion;
            clear.hidden = history.length === 0;
            count.textContent = history.length ? `${history.length} recent record${history.length === 1 ? '' : 's'}` : '';
            if (history.length === 0) {
                list.replaceChildren(emptyState(`The last ${MAX_HISTORY} records you open are listed here, so you can get back to them.`));
                return;
            }
            list.replaceChildren(...history.map((item) => el('button', {
                type: 'button',
                class: 'item',
                title: `Open ${linkFor(item.type, item.id)}`,
                onclick: () => location.assign(linkFor(item.type, item.id)),
            }, [
                el('span', { class: 'item-ref', textContent: entityRef(item) }),
                el('span', { class: 'item-name', textContent: item.name || '' }),
                el('span', { class: 'meta', textContent: timeAgo(item.at) }),
            ])));
        }

        subscribe(render);
        return {
            node: el('div', {}, [
                el('div', { class: 'toolbar' }, [count, el('span', { class: 'spacer' }), clear]),
                list,
            ]),
            render: () => {
                // Refresh relative times whenever the view is shown.
                renderedVersion = -1;
                render();
            },
        };
    }

    function settingSection(title, subtitle, content) {
        return el('section', { class: 'setting' }, [
            el('div', {}, [
                el('h3', { class: 'setting-title', textContent: title }),
                subtitle ? el('p', { class: 'setting-sub', textContent: subtitle }) : null,
            ]),
            el('div', { class: 'setting-content' }, content),
        ]);
    }

    function applyEnvironment(node, name) {
        const environment = ENVIRONMENTS[name];
        for (const [property, value] of [['--env', environment?.color], ['--env-ink', environment?.ink]]) {
            if (value) {
                node.style.setProperty(property, value);
            } else {
                node.style.removeProperty(property);
            }
        }
    }

    function createSettingsView(onResetPosition, onResetSize) {
        const envOptions = ['', ...Object.keys(ENVIRONMENTS)];
        const envButtons = envOptions.map((env) => el('button', {
            type: 'button',
            class: 'btn',
            textContent: env || 'None',
            onclick: () => saveSettings({ environment: env }),
        }));
        envButtons.forEach((button, index) => applyEnvironment(button, envOptions[index]));
        subscribe(() => {
            envButtons.forEach((button, index) => {
                button.setAttribute('aria-pressed', String(settings.environment === envOptions[index]));
            });
        });

        const toolToggles = actions.map((action) => checkField(action.label, isActionEnabled(action), (on) => {
            const disabled = new Set(settings.disabledActions);
            if (on) {
                disabled.delete(action.id);
            } else {
                disabled.add(action.id);
            }
            saveSettings({ disabledActions: [...disabled] });
        }).node);

        const routingInput = el('textarea', {
            spellcheck: false,
            value: JSON.stringify(settings.routingKeys, null, 2),
            'aria-label': 'Routing keys (JSON)',
        });
        const routingMessage = el('div', { class: 'message', role: 'status' });
        const saveRouting = () => {
            try {
                const parsed = JSON.parse(routingInput.value || '{}');
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
                    || Object.values(parsed).some((v) => typeof v !== 'string')) {
                    throw new Error('Expected an object like {"salesQuotes": "quote"}');
                }
                saveSettings({ routingKeys: parsed });
                routingMessage.className = 'message ok';
                routingMessage.textContent = 'Saved.';
            } catch (err) {
                routingMessage.className = 'message';
                routingMessage.textContent = err.message;
            }
        };

        const defaultsHint = el('div', { class: 'meta' });
        const templateList = el('div');
        const forgetTemplates = el('button', {
            type: 'button',
            class: 'btn text',
            textContent: 'Forget learned links',
            onclick: () => saveSettings({ linkTemplates: {} }),
        });

        subscribe(() => {
            defaultsHint.textContent = `Defaults: ${knownTypes().slice(0, 5).map((t) => `${t} → ${singularize(t).toLowerCase()}`).join(', ')}, …`;
            const templates = Object.entries(settings.linkTemplates);
            forgetTemplates.hidden = templates.length === 0;
            templateList.replaceChildren(...(templates.length
                ? templates.map(([type, tpl]) => el('div', { class: 'kv' }, [
                    el('span', { class: 'k', textContent: typeLabel(type) }),
                    el('span', { class: 'v mono', textContent: tpl }),
                ]))
                : [el('div', { class: 'meta', textContent: 'None learned yet. The cockpit picks a pattern up when a record ID appears in the page URL.' })]));
        });

        return el('div', {}, [
            settingSection('Environment', `Colour for ${location.host}, shown on the button and along the top of the page.`, [
                el('div', { class: 'env-options' }, envButtons),
            ]),
            settingSection('Tools', 'Rows shown in the Tools tab.', [el('div', { class: 'checks' }, toolToggles)]),
            settingSection('Direct links', 'URL patterns learned from the app. Routing keys are used where none is known.', [
                templateList,
                forgetTemplates,
                routingInput,
                defaultsHint,
                el('button', { type: 'button', class: 'btn', textContent: 'Save routing keys', onclick: saveRouting }),
                routingMessage,
            ]),
            settingSection('Layout', 'Drag the button to move it. In the JSON viewer, drag the marked corner to resize the panel.', [
                el('div', { class: 'env-options' }, [
                    el('button', { type: 'button', class: 'btn', textContent: 'Reset button position', onclick: onResetPosition }),
                    el('button', { type: 'button', class: 'btn', textContent: 'Reset panel size', onclick: onResetSize }),
                ]),
            ]),
            settingSection('Keyboard shortcuts', null, [
                el('dl', { class: 'shortcuts' }, [...SHORTCUTS, { keys: 'Ctrl+F', label: 'Search in the JSON viewer' }].flatMap((s) => [
                    el('dt', { textContent: s.keys }),
                    el('dd', { textContent: s.label }),
                ])),
            ]),
        ]);
    }

    function createJsonTree(data, onCopy) {
        const nodes = [];
        const lookup = new WeakMap();

        function displayValue(value) {
            return typeof value === 'string' ? JSON.stringify(value) : String(value);
        }

        function childPath(path, key, isArray) {
            if (isArray) {
                return `${path}[${key}]`;
            }
            if (!/^[A-Za-z_$][\w$]*$/.test(key)) {
                return `${path}[${JSON.stringify(key)}]`;
            }
            return path ? `${path}.${key}` : key;
        }

        function keyParts(key) {
            if (key === null) {
                return [];
            }
            return [
                el('span', { class: typeof key === 'number' ? 'jk index' : 'jk', textContent: String(key), title: 'Click to copy path' }),
                el('span', { class: 'jp', textContent: ': ' }),
            ];
        }

        function build(key, value, path, depth, ancestors) {
            const [keyEl, separator] = keyParts(key);
            const keyText = key === null ? '' : String(key);

            if (value !== null && typeof value === 'object') {
                const isArray = Array.isArray(value);
                const entries = isArray ? value.map((v, i) => [i, v]) : Object.entries(value);
                const noun = isArray ? (entries.length === 1 ? 'item' : 'items') : (entries.length === 1 ? 'key' : 'keys');
                const details = el('details', { class: 'jnode', open: depth < 2 });
                const summary = el('summary', {}, [
                    keyEl,
                    separator,
                    el('span', { class: 'jb', textContent: isArray ? '[' : '{' }),
                    el('span', { class: 'jcount', textContent: `${entries.length} ${noun}` }),
                    el('span', { class: 'jb', textContent: isArray ? ']' : '}' }),
                ]);
                const children = el('div', { class: 'jchildren' });
                const node = { container: true, row: details, highlightEl: summary, keyEl, keyText, path, ancestors, value };
                nodes.push(node);
                if (keyEl) {
                    lookup.set(keyEl, node);
                }
                for (const [childKey, childValue] of entries) {
                    children.append(build(childKey, childValue, childPath(path, childKey, isArray), depth + 1, [...ancestors, details]));
                }
                details.append(summary, children);
                return details;
            }

            const type = value === null ? 'null' : typeof value;
            const valueText = displayValue(value);
            const valueEl = el('span', { class: `jv ${type}`, textContent: valueText, title: 'Click to copy value' });
            const row = el('div', { class: 'jrow' }, [keyEl, separator, valueEl]);
            const node = { container: false, row, highlightEl: row, keyEl, valueEl, keyText, valueText, path, ancestors, value };
            nodes.push(node);
            if (keyEl) {
                lookup.set(keyEl, node);
            }
            lookup.set(valueEl, node);
            return row;
        }

        const root = el('div', { class: 'jtree' }, [build(null, data, '', 0, [])]);

        root.addEventListener('click', (event) => {
            const target = event.target.closest('.jk, .jv');
            const node = target && lookup.get(target);
            if (!node) {
                return;
            }
            if (target.classList.contains('jk')) {
                event.preventDefault();
                onCopy(node.path, 'Path');
            } else {
                onCopy(node.value === null ? 'null' : String(node.value), 'Value');
            }
        });

        function highlight(target, text, query) {
            if (!target) {
                return;
            }
            if (!query) {
                target.textContent = text;
                return;
            }
            const lower = text.toLowerCase();
            const parts = [];
            let index = 0;
            let hit;
            while ((hit = lower.indexOf(query, index)) !== -1) {
                parts.push(text.slice(index, hit), el('mark', { textContent: text.slice(hit, hit + query.length) }));
                index = hit + query.length;
            }
            parts.push(text.slice(index));
            target.replaceChildren(...parts.filter((p) => p !== ''));
        }

        function search(rawQuery, filter) {
            const query = rawQuery.trim().toLowerCase();
            const matches = [];
            for (const node of nodes) {
                const keyHit = Boolean(query) && node.keyText.toLowerCase().includes(query);
                const valueHit = Boolean(query) && !node.container && node.valueText.toLowerCase().includes(query);
                highlight(node.keyEl, node.keyText, keyHit ? query : '');
                highlight(node.valueEl, node.valueText, valueHit ? query : '');
                node.highlightEl.classList.remove('jcurrent');
                if (keyHit || valueHit) {
                    matches.push(node);
                }
            }

            const filtering = filter && Boolean(query);
            nodes.forEach((node) => node.row.classList.toggle('jhidden', filtering));
            for (const node of matches) {
                node.ancestors.forEach((details) => {
                    details.open = true;
                    details.classList.remove('jhidden');
                });
                node.row.classList.remove('jhidden');
                if (node.container) {
                    node.row.querySelectorAll('.jhidden').forEach((child) => child.classList.remove('jhidden'));
                }
            }
            return matches;
        }

        function setAllOpen(open) {
            root.querySelectorAll('details').forEach((details, index) => {
                details.open = open || index === 0;
            });
        }

        return { root, search, setAllOpen };
    }

    function createJsonView(onBack) {
        const title = el('div', { class: 'json-title' });
        const content = el('div', { class: 'json-content' });
        const counter = el('span', { class: 'json-counter' });
        const searchInput = el('input', { type: 'search', placeholder: 'Search keys and values…', spellcheck: false, 'aria-label': 'Search JSON' });
        const matchesOnlyField = checkField('Matches only', false, () => runSearch());
        const copyButton = el('button', { type: 'button', class: 'btn primary', 'aria-live': 'polite' });

        let tree = null;
        let matches = [];
        let currentIndex = -1;
        let currentText = '';
        let searchTimer = null;
        let loadId = 0;

        function resetCopyButton() {
            copyButton.textContent = 'Copy JSON';
        }
        resetCopyButton();

        function updateCounter() {
            const query = searchInput.value.trim();
            counter.textContent = !query ? '' : matches.length ? `${currentIndex + 1} / ${matches.length}` : 'No matches';
            counter.classList.toggle('none', Boolean(query) && matches.length === 0);
        }

        function setCurrent(index) {
            if (matches.length === 0) {
                currentIndex = -1;
                updateCounter();
                return;
            }
            matches[currentIndex]?.highlightEl.classList.remove('jcurrent');
            currentIndex = (index + matches.length) % matches.length;
            const node = matches[currentIndex];
            node.highlightEl.classList.add('jcurrent');
            node.highlightEl.scrollIntoView({ block: 'center' });
            updateCounter();
        }

        function runSearch() {
            if (!tree) {
                return;
            }
            matches = tree.search(searchInput.value, matchesOnlyField.input.checked);
            currentIndex = -1;
            if (matches.length) {
                setCurrent(0);
            } else {
                updateCounter();
            }
        }

        searchInput.addEventListener('input', () => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(runSearch, 150);
        });
        searchInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                setCurrent(currentIndex + (event.shiftKey ? -1 : 1));
            }
        });

        copyButton.addEventListener('click', async () => {
            const ok = await copyText(currentText);
            copyButton.textContent = ok ? 'Copied' : 'Copy failed';
            setTimeout(resetCopyButton, FEEDBACK_MS);
        });

        async function onCopyPart(text, kind) {
            const ok = await copyText(text);
            const preview = text.length > 60 ? `${text.slice(0, 60)}…` : text;
            ui.toast(ok ? `${kind} copied: ${preview}` : 'Copy failed', ok);
        }

        async function load(entity) {
            const id = ++loadId;
            title.textContent = `${entityRef(entity)}, JSON`;
            content.replaceChildren(emptyState('Loading the record…'));
            tree = null;
            matches = [];
            currentText = '';
            copyButton.disabled = true;
            updateCounter();
            try {
                const json = await loadEntityJson(entity);
                if (id !== loadId) {
                    return;
                }
                currentText = JSON.stringify(json, null, 2);
                tree = createJsonTree(json, onCopyPart);
                content.replaceChildren(tree.root);
                copyButton.disabled = false;
                runSearch();
            } catch (err) {
                if (id !== loadId) {
                    return;
                }
                const retry = el('button', { type: 'button', class: 'btn', textContent: 'Try again', onclick: () => load(entity) });
                content.replaceChildren(emptyState(`The JSON could not be loaded. ${err.message}`, retry));
            }
        }

        function clearSearch() {
            if (!searchInput.value) {
                return false;
            }
            searchInput.value = '';
            runSearch();
            return true;
        }

        return {
            node: el('div', { class: 'json-view' }, [
                el('div', {}, [
                    el('div', { class: 'json-titlebar' }, [
                        el('button', { type: 'button', class: 'btn icon-only', title: 'Back to tools', 'aria-label': 'Back to tools', onclick: onBack }, [icon('arrowLeft', 18)]),
                        title,
                        el('button', { type: 'button', class: 'btn text', textContent: 'Expand all', onclick: () => tree?.setAllOpen(true) }),
                        el('button', { type: 'button', class: 'btn text', textContent: 'Collapse all', onclick: () => tree?.setAllOpen(false) }),
                        copyButton,
                    ]),
                    el('div', { class: 'toolbar' }, [
                        searchField(searchInput),
                        counter,
                        el('div', { class: 'json-steps' }, [
                            el('button', { type: 'button', class: 'btn icon-only', title: 'Previous match (Shift+Enter)', 'aria-label': 'Previous match', onclick: () => setCurrent(currentIndex - 1) }, [icon('chevronUp', 16)]),
                            el('button', { type: 'button', class: 'btn icon-only', title: 'Next match (Enter)', 'aria-label': 'Next match', onclick: () => setCurrent(currentIndex + 1) }, [icon('chevronDown', 16)]),
                        ]),
                        matchesOnlyField.node,
                    ]),
                ]),
                content,
                el('div', { class: 'footnote', textContent: 'Click a value to copy it, or a key to copy its path. Ctrl+F searches.' }),
            ]),
            load,
            focusSearch: () => {
                searchInput.focus();
                searchInput.select();
            },
            isSearchFocused: (shadowRoot) => shadowRoot.activeElement === searchInput,
            clearSearch,
        };
    }

    function createCockpit() {
        const host = el('div', { id: 'sales-cloud-cockpit' });
        const shadow = host.attachShadow({ mode: 'closed' });

        // --- Floating button ------------------------------------------------
        const fabIcon = el('span');
        const fabEnv = el('span', { class: 'fab-env' });
        const fabRecord = el('span');
        const toggleKeys = SHORTCUTS.find((s) => s.action === 'toggle').keys;
        const fab = el('button', {
            type: 'button',
            class: 'fab',
            title: `${APP_NAME} (${toggleKeys})`,
            'aria-expanded': 'false',
            'aria-controls': 'scc-panel',
        }, [fabIcon, fabEnv, fabRecord]);

        const envStrip = el('div', { class: 'env-strip', hidden: true });
        const toastIcon = el('span');
        const toastText = el('span');
        const toast = el('div', { class: 'toast', role: 'status' }, [toastIcon, toastText]);

        // --- Panel ----------------------------------------------------------
        let activeView = 'tools';
        let panelOpen = false;
        const isVisible = (name) => () => panelOpen && activeView === name;

        const title = el('h2', { class: 'title' });
        const subtitle = el('div', { class: 'subtitle' });
        const envLabel = el('span', { class: 'env-label' });

        const tabDefs = [
            { name: 'tools', label: 'Tools' },
            { name: 'history', label: 'History' },
            { name: 'settings', label: 'Settings' },
        ];
        const tabNames = tabDefs.map((tab) => tab.name);
        const tabButtons = new Map(tabDefs.map((tab) => [
            tab.name,
            el('button', { type: 'button', class: 'tab', role: 'tab', id: `scc-tab-${tab.name}`, onclick: () => showView(tab.name) }, [tab.label]),
        ]));

        function onTabKeydown(event) {
            const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
            if (!step) {
                return;
            }
            event.preventDefault();
            const index = tabNames.findIndex((name) => tabButtons.get(name) === shadow.activeElement);
            const name = tabNames[(index + step + tabNames.length) % tabNames.length];
            showView(name);
            tabButtons.get(name).focus();
        }

        const historyView = createHistoryView(isVisible('history'));
        const jsonView = createJsonView(() => showView('tools'));

        const views = {
            tools: createToolsView(),
            history: historyView.node,
            settings: createSettingsView(
                () => {
                    saveSettings({ fabPosition: null });
                    applyFabPosition();
                },
                () => {
                    saveSettings({ panelSize: null });
                    positionPanel();
                },
            ),
            json: jsonView.node,
        };

        const body = el('div', { class: 'body', role: 'tabpanel' }, Object.values(views));
        const resizeHandle = el('div', { class: 'resize-handle', title: 'Drag to resize · double-click to reset', hidden: true });

        const panel = el('div', {
            class: 'panel',
            id: 'scc-panel',
            role: 'dialog',
            'aria-label': APP_NAME,
        }, [
            el('div', { class: 'header' }, [
                el('div', { class: 'heading' }, [title, subtitle]),
                envLabel,
                el('button', { type: 'button', class: 'icon-btn', title: 'Close (Esc)', 'aria-label': 'Close', onclick: () => setOpen(false) }, [icon('x', 18)]),
            ]),
            el('div', { class: 'tabs', role: 'tablist', onkeydown: onTabKeydown }, [...tabButtons.values()]),
            body,
            resizeHandle,
        ]);

        function showView(name) {
            activeView = name;
            for (const [viewName, node] of Object.entries(views)) {
                node.hidden = viewName !== name;
            }
            const activeTab = name === 'json' ? 'tools' : name;
            tabButtons.forEach((button, tabName) => {
                button.classList.toggle('active', tabName === activeTab);
                button.setAttribute('aria-selected', String(tabName === activeTab));
                button.tabIndex = tabName === activeTab ? 0 : -1;
            });
            body.setAttribute('aria-labelledby', `scc-tab-${activeTab}`);
            body.classList.toggle('fill', name === 'json');
            body.scrollTop = 0;
            positionPanel();
            historyView.render();
            emit();
        }

        function setOpen(open) {
            if (!open && panelOpen && shadow.activeElement && shadow.activeElement !== fab) {
                fab.focus();
            }
            panelOpen = open;
            panel.classList.toggle('open', open);
            fab.setAttribute('aria-expanded', String(open));
            fabIcon.replaceChildren(icon(open ? 'x' : 'tool', 18));
            if (open) {
                positionPanel();
                historyView.render();
                    emit();
            }
        }

        function toggle() {
            setOpen(!panelOpen);
        }

        // --- Positioning & dragging -----------------------------------------
        const MARGIN = 12;
        const PANEL_WIDTH = 600;
        const PANEL_MAX_HEIGHT = 490;
        const MIN_WIDTH = 480;
        const MIN_HEIGHT = 320;
        const RESIZABLE_VIEWS = ['json'];
        let liveSize = null;

        function clampPosition(pos) {
            const width = fab.offsetWidth || 44;
            const height = fab.offsetHeight || 44;
            return {
                right: Math.min(Math.max(pos.right, MARGIN), window.innerWidth - width - MARGIN),
                bottom: Math.min(Math.max(pos.bottom, MARGIN), window.innerHeight - height - MARGIN),
            };
        }

        function applyFabPosition(pos = settings.fabPosition || { right: 20, bottom: 20 }) {
            const clamped = clampPosition(pos);
            fab.style.right = `${clamped.right}px`;
            fab.style.bottom = `${clamped.bottom}px`;
            positionPanel();
            return clamped;
        }

        function positionPanel() {
            const rect = fab.getBoundingClientRect();
            const style = panel.style;
            const inRightHalf = rect.left + rect.width / 2 > window.innerWidth / 2;
            const inBottomHalf = rect.top + rect.height / 2 > window.innerHeight / 2;

            const leftOffset = Math.max(rect.left, MARGIN);
            const rightOffset = Math.max(window.innerWidth - rect.right, MARGIN);
            style.left = inRightHalf ? 'auto' : `${leftOffset}px`;
            style.right = inRightHalf ? `${rightOffset}px` : 'auto';
            const available = inBottomHalf
                ? rect.top - 2 * MARGIN
                : window.innerHeight - rect.bottom - 2 * MARGIN;
            const availableWidth = window.innerWidth - (inRightHalf ? rightOffset : leftOffset) - MARGIN;
            if (inBottomHalf) {
                style.top = 'auto';
                style.bottom = `${window.innerHeight - rect.top + MARGIN}px`;
            } else {
                style.bottom = 'auto';
                style.top = `${rect.bottom + MARGIN}px`;
            }
            // Fixed size for every tab; the JSON viewer may use a user-chosen size instead.
            const resizable = RESIZABLE_VIEWS.includes(activeView);
            const size = resizable ? (liveSize || settings.panelSize) : null;
            style.width = `${Math.min(size?.width ?? PANEL_WIDTH, availableWidth)}px`;
            style.height = `${Math.max(Math.min(size?.height ?? PANEL_MAX_HEIGHT, available), 240)}px`;
            resizeHandle.hidden = !resizable;
            // The handle sits in the corner opposite the floating button, i.e. the one that can move.
            resizeHandle.dataset.corner = `${inBottomHalf ? 't' : 'b'}${inRightHalf ? 'l' : 'r'}`;

            toast.style.left = style.left;
            toast.style.right = style.right;
            toast.style.top = inBottomHalf ? 'auto' : `${rect.bottom + MARGIN}px`;
            toast.style.bottom = inBottomHalf ? `${window.innerHeight - rect.top + MARGIN}px` : 'auto';
        }

        let resize = null;

        resizeHandle.addEventListener('pointerdown', (event) => {
            if (event.button !== 0) {
                return;
            }
            event.preventDefault();
            const rect = panel.getBoundingClientRect();
            resize = { x: event.clientX, y: event.clientY, width: rect.width, height: rect.height, corner: resizeHandle.dataset.corner };
            resizeHandle.setPointerCapture(event.pointerId);
            panel.classList.add('resizing');
        });

        resizeHandle.addEventListener('pointermove', (event) => {
            if (!resize) {
                return;
            }
            const dx = event.clientX - resize.x;
            const dy = event.clientY - resize.y;
            liveSize = {
                width: Math.max(MIN_WIDTH, Math.round(resize.width + (resize.corner.includes('l') ? -dx : dx))),
                height: Math.max(MIN_HEIGHT, Math.round(resize.height + (resize.corner.includes('t') ? -dy : dy))),
            };
            positionPanel();
        });

        const endResize = () => {
            if (!resize) {
                return;
            }
            resize = null;
            panel.classList.remove('resizing');
            if (liveSize) {
                const rect = panel.getBoundingClientRect();
                liveSize = null;
                saveSettings({ panelSize: { width: Math.round(rect.width), height: Math.round(rect.height) } });
            }
        };
        resizeHandle.addEventListener('pointerup', endResize);
        resizeHandle.addEventListener('pointercancel', endResize);
        resizeHandle.addEventListener('dblclick', () => {
            saveSettings({ panelSize: null });
            positionPanel();
        });

        let drag = null;
        let suppressClick = false;

        fab.addEventListener('pointerdown', (event) => {
            if (event.button !== 0) {
                return;
            }
            const rect = fab.getBoundingClientRect();
            drag = { startX: event.clientX, startY: event.clientY, rect, moved: false, position: null };
            fab.setPointerCapture(event.pointerId);
        });

        fab.addEventListener('pointermove', (event) => {
            if (!drag) {
                return;
            }
            const dx = event.clientX - drag.startX;
            const dy = event.clientY - drag.startY;
            if (!drag.moved && Math.hypot(dx, dy) < 5) {
                return;
            }
            drag.moved = true;
            fab.classList.add('dragging');
            drag.position = applyFabPosition({
                right: window.innerWidth - drag.rect.right - dx,
                bottom: window.innerHeight - drag.rect.bottom - dy,
            });
        });

        const endDrag = () => {
            if (drag?.moved) {
                suppressClick = true;
                saveSettings({ fabPosition: drag.position });
            }
            fab.classList.remove('dragging');
            drag = null;
        };
        fab.addEventListener('pointerup', endDrag);
        fab.addEventListener('pointercancel', endDrag);

        fab.addEventListener('click', () => {
            if (suppressClick) {
                suppressClick = false;
                return;
            }
            toggle();
        });

        window.addEventListener('resize', () => applyFabPosition());

        // --- Global listeners -----------------------------------------------
        document.addEventListener('click', (event) => {
            if (!event.composedPath().includes(host)) {
                setOpen(false);
            }
        });

        document.addEventListener('keydown', (event) => {
            const jsonActive = panelOpen && activeView === 'json';
            if (event.key === 'Escape' && panelOpen) {
                // First Esc clears the JSON search, second one closes the panel.
                if (jsonActive && jsonView.isSearchFocused(shadow) && jsonView.clearSearch()) {
                    event.preventDefault();
                    return;
                }
                setOpen(false);
                return;
            }
            if (jsonActive && (event.ctrlKey || event.metaKey) && !event.altKey && event.code === 'KeyF') {
                event.preventDefault();
                event.stopPropagation();
                jsonView.focusSearch();
                return;
            }
            if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
                return;
            }
            const shortcut = SHORTCUTS.find((s) => s.code === event.code);
            if (!shortcut) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (shortcut.action === 'toggle') {
                toggle();
            } else {
                runActionFromShortcut(shortcut.action);
            }
        }, true);

        async function runActionFromShortcut(actionId) {
            const action = actions.find((a) => a.id === actionId);
            if (!action || !isActionEnabled(action)) {
                return;
            }
            if (!action.isAvailable()) {
                showToast(`${action.label}: ${action.description()}`, false);
                return;
            }
            const ok = await executeAction(action);
            showToast(ok ? `${action.field} copied` : `${action.label} failed`, Boolean(ok));
        }

        let toastTimer = null;
        function showToast(text, ok = true) {
            positionPanel();
            toast.classList.toggle('error', !ok);
            toastIcon.replaceChildren(icon(ok ? 'check' : 'alert', 18));
            toastText.textContent = text;
            toast.classList.add('show');
            clearTimeout(toastTimer);
            toastTimer = setTimeout(() => toast.classList.remove('show'), FEEDBACK_MS);
        }

        ui.toast = showToast;
        ui.showJson = (entity) => {
            showView('json');
            jsonView.load(entity);
        };

        // --- Reactive bits --------------------------------------------------
        let fabText = '';
        subscribe(() => {
            const record = state.current;
            title.textContent = record ? record.displayId || shortId(record.id) : APP_NAME;
            title.classList.toggle('number', Boolean(record));
            subtitle.textContent = record
                ? [typeLabel(record.type), record.name].filter(Boolean).join(', ')
                : 'No record detected';
            subtitle.title = subtitle.textContent;

            const env = ENVIRONMENTS[settings.environment] ? settings.environment : '';
            [fab, envLabel].forEach((node) => applyEnvironment(node, env));
            envStrip.hidden = !env;
            envStrip.style.background = env ? ENVIRONMENTS[env].color : '';
            envLabel.hidden = !env;
            envLabel.textContent = env;

            fabEnv.textContent = env;
            fabRecord.textContent = record?.displayId || '';
            fabEnv.hidden = !env;
            fabRecord.hidden = !fabRecord.textContent;
            fab.setAttribute('aria-label', [APP_NAME, env, fabRecord.textContent].filter(Boolean).join(', '));

            // The button's width depends on its text, so keep it inside the window.
            const text = `${env}|${fabRecord.textContent}`;
            if (text !== fabText && !drag) {
                fabText = text;
                applyFabPosition();
            }
        });

        fabIcon.append(icon('tool', 18));
        shadow.append(el('style', { textContent: STYLES }), envStrip, panel, toast, fab);
        document.body.appendChild(host);
        applyFabPosition();
        showView('tools');
    }

    // =====================================================================
    // Bootstrap
    // =====================================================================

    installInterceptors();
    watchResourceTimings();
    watchUrl();

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', createCockpit, { once: true });
    } else {
        createCockpit();
    }
})();
