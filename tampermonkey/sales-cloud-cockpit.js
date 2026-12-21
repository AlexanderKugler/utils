// ==UserScript==
// @name         Sales Cloud Cockpit
// @namespace    akg
// @version      5.3
// @description  Floating cockpit with helper tools for SAP Sales Cloud: copy IDs and links, inspect object JSON, request log, history, quick jump, environment banner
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
    const MAX_REQUESTS = 100;
    const MAX_HISTORY = 15;
    const MAX_ENTITIES = 200;
    const MAX_BODY_CHARS = 500000;
    // Only backend API calls are logged by default (no UI modules, assets or telemetry).
    const API_PATH = /\/api\//i;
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

    const ENVIRONMENTS = {
        DEV: '#2e7d32',
        TEST: '#f9a825',
        QA: '#ef6c00',
        PROD: '#c62828',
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
        logAllRequests: false,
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
        unseenErrors: 0,
        requestsVersion: 0,
        historyVersion: 0,
    };

    const entities = new Map();
    const requests = [];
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

    function shellQuote(text) {
        return `'${String(text).replace(/'/g, `'\\''`)}'`;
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

    function entityTitle(entity) {
        const ref = entity.displayId || shortId(entity.id);
        return `${typeLabel(entity.type)} ${ref}${entity.name ? ` – ${entity.name}` : ''}`;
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
    // Network interception (request log, error badge, display IDs, JSON)
    // =====================================================================

    function serializeBody(body) {
        if (body === undefined || body === null) {
            return { text: null, note: null };
        }
        if (typeof body === 'string') {
            return { text: body.slice(0, MAX_BODY_CHARS), note: null };
        }
        if (body instanceof URLSearchParams) {
            return { text: body.toString(), note: null };
        }
        if (typeof FormData !== 'undefined' && body instanceof FormData) {
            return { text: null, note: 'FormData body omitted' };
        }
        return { text: null, note: 'Binary body omitted' };
    }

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

    function shouldLog(url) {
        if (settings.logAllRequests) {
            return true;
        }
        try {
            return API_PATH.test(new URL(url).pathname);
        } catch {
            return false;
        }
    }

    function recordRequest(info, status, readBody) {
        if (shouldLog(info.url)) {
            requests.push({
                method: info.method,
                url: info.url,
                headers: info.headers,
                body: info.body.text,
                bodyNote: info.body.note,
                status,
                duration: Math.round(performance.now() - info.start),
                at: Date.now(),
            });
            if (requests.length > MAX_REQUESTS) {
                requests.shift();
            }
            if (status >= 400) {
                state.unseenErrors++;
            }
            state.requestsVersion++;
        }

        const ref = info.method === 'GET' && status >= 200 && status < 300 ? entityRefFromUrl(info.url) : null;
        if (ref) {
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
        emit();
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

        proto.send = function (body) {
            const info = this[META];
            if (info) {
                info.body = serializeBody(body);
                info.start = performance.now();
                this.addEventListener('loadend', () => {
                    recordRequest(info, this.status, () => {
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
                body: serializeBody(init?.body),
                start: performance.now(),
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
                    recordRequest(info, response.status, () => (clone ? clone.text() : null));
                },
                () => recordRequest(info, 0, () => null),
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

    function toCurl(request) {
        const parts = [`curl ${shellQuote(request.url)}`];
        if (request.method !== 'GET') {
            parts.push(`-X ${request.method}`);
        }
        for (const [name, value] of Object.entries(request.headers || {})) {
            parts.push(`-H ${shellQuote(`${name}: ${value}`)}`);
        }
        if (request.body !== null) {
            parts.push(`--data-raw ${shellQuote(request.body)}`);
        }
        return parts.join(' \\\n  ');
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
    // Each action: { id, icon, tone, group, mono?, label, description(), isAvailable(), run() }
    // icon = key of ICONS, tone = tile colour (blue, violet, teal, green, pink, amber, slate).
    // run() may return true/false (or a Promise of it) to show success/error feedback;
    // returning undefined shows no feedback (e.g. when the action opens a view).

    const NO_OBJECT = 'No object detected yet – open a record';

    const actions = [
        {
            id: 'copy-quote-id',
            icon: 'clipboard',
            tone: 'blue',
            group: 'Copy IDs',
            mono: true,
            label: 'Copy Quote ID',
            description: () => currentQuote()?.id || 'Open a quote to detect its ID',
            isAvailable: () => Boolean(currentQuote()),
            run: () => copyText(currentQuote().id),
        },
        {
            id: 'copy-object-id',
            icon: 'hash',
            tone: 'violet',
            group: 'Copy IDs',
            mono: true,
            label: 'Copy Object ID',
            description: () => (state.current ? state.current.id : NO_OBJECT),
            isAvailable: () => Boolean(state.current),
            run: () => copyText(state.current.id),
        },
        {
            id: 'copy-display-id',
            icon: 'tag',
            tone: 'green',
            group: 'Copy IDs',
            label: 'Copy Display ID',
            description: () => {
                if (!state.current) {
                    return NO_OBJECT;
                }
                return state.current.displayId || 'Not provided by the API for this object';
            },
            isAvailable: () => Boolean(state.current?.displayId),
            run: () => copyText(state.current.displayId),
        },
        {
            id: 'copy-link',
            icon: 'link',
            tone: 'teal',
            group: 'Share',
            mono: true,
            label: 'Copy Direct Link',
            description: () => (state.current ? linkFor(state.current.type, state.current.id) : NO_OBJECT),
            isAvailable: () => Boolean(state.current),
            run: () => copyText(linkFor(state.current.type, state.current.id)),
        },
        {
            id: 'copy-teams-link',
            icon: 'message',
            tone: 'pink',
            group: 'Share',
            label: 'Copy Link for Teams / Outlook',
            description: () => (state.current ? entityTitle(state.current) : NO_OBJECT),
            isAvailable: () => Boolean(state.current),
            run: () => {
                const link = linkFor(state.current.type, state.current.id);
                const title = entityTitle(state.current);
                return copyRich(`<a href="${escapeHtml(link)}">${escapeHtml(title)}</a>`, `${title}\n${link}`);
            },
        },
        {
            id: 'copy-markdown-link',
            icon: 'fileText',
            tone: 'amber',
            group: 'Share',
            label: 'Copy Markdown Link',
            description: () => (state.current ? `[${entityTitle(state.current)}](…)` : NO_OBJECT),
            isAvailable: () => Boolean(state.current),
            run: () => copyText(`[${entityTitle(state.current)}](${linkFor(state.current.type, state.current.id)})`),
        },
        {
            id: 'show-json',
            icon: 'code',
            tone: 'slate',
            group: 'Inspect',
            label: 'Show Object JSON',
            description: () => {
                if (!state.current) {
                    return NO_OBJECT;
                }
                return state.current.json ? 'Captured from the last API response' : 'Will be loaded from the API';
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
        clipboard: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/>',
        hash: '<line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/>',
        tag: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/>',
        link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
        message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
        fileText: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
        file: '<path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/>',
        code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
        clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
        activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
        sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
        grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/>',
        search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
        arrowLeft: '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
        check: '<polyline points="20 6 9 17 4 12"/>',
        alert: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
        chevronUp: '<polyline points="18 15 12 9 6 15"/>',
        chevronDown: '<polyline points="6 9 12 15 18 9"/>',
        chevronRight: '<polyline points="9 18 15 12 9 6"/>',
        cornerDownRight: '<polyline points="15 10 20 15 15 20"/><path d="M4 4v7a4 4 0 0 0 4 4h12"/>',
        trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
        copy: '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
        inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
        globe: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
        move: '<polyline points="5 9 2 12 5 15"/><polyline points="9 5 12 2 15 5"/><polyline points="15 19 12 22 9 19"/><polyline points="19 9 22 12 19 15"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/>',
        command: '<path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z"/>',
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

    function setIcon(container, name, size) {
        if (container.dataset.icon === name) {
            return;
        }
        container.dataset.icon = name;
        container.replaceChildren(icon(name, size));
    }

    // =====================================================================
    // UI
    // =====================================================================

    const STYLES = `
        :host {
            all: initial;
            --blue: #0070f2;
            --blue-600: #0060d0;
            --accent: #0070f2;
            --text: #15202e;
            --muted: #5f6f82;
            --subtle: #8593a3;
            --bg: #ffffff;
            --surface: #f4f6fa;
            --border: #e3e8ef;
            --border-strong: #cfd7e2;
            --radius: 18px;
            --radius-sm: 10px;
            --mono: ui-monospace, "Cascadia Code", "SF Mono", Consolas, "Courier New", monospace;
            --shadow-panel: 0 28px 64px -18px rgba(15, 23, 42, .38), 0 10px 24px -10px rgba(15, 23, 42, .2), 0 0 0 1px rgba(15, 23, 42, .06);
            --ring: 0 0 0 3px rgba(0, 112, 242, .22);
        }
        * { box-sizing: border-box; font-family: "72", "Segoe UI", system-ui, -apple-system, Arial, sans-serif; }
        [hidden] { display: none !important; }
        .svg { display: block; flex-shrink: 0; }
        h3 { margin: 0; }

        /* ---------- Environment strip ---------- */
        .env-strip {
            position: fixed;
            inset: 0 0 auto 0;
            height: 4px;
            z-index: 2147483647;
            pointer-events: none;
        }

        /* ---------- Floating button ---------- */
        .fab {
            position: fixed;
            z-index: 2147483647;
            display: grid;
            place-items: center;
            width: 60px;
            height: 60px;
            padding: 0;
            border: none;
            border-radius: 50%;
            background: var(--accent);
            color: #fff;
            cursor: pointer;
            touch-action: none;
            user-select: none;
            box-shadow: 0 12px 28px -8px rgba(0, 96, 208, .6), 0 4px 10px rgba(15, 23, 42, .18);
            transition: transform .2s ease, box-shadow .2s ease;
        }
        .fab.has-env {
            box-shadow: 0 0 0 3px #fff, 0 0 0 6px var(--env), 0 12px 28px -8px rgba(0, 96, 208, .6);
        }
        .fab:hover { transform: translateY(-2px) scale(1.04); background: var(--blue-600); }
        .fab.dragging { transform: scale(1.08); cursor: grabbing; transition: none; }
        .fab-icon { grid-area: 1 / 1; display: grid; transition: transform .25s ease, opacity .2s ease; }
        .fab .icon-close { opacity: 0; transform: rotate(-90deg) scale(.6); }
        .fab[aria-expanded="true"] .icon-open { opacity: 0; transform: rotate(90deg) scale(.6); }
        .fab[aria-expanded="true"] .icon-close { opacity: 1; transform: none; }

        .badge {
            position: absolute;
            top: -2px;
            right: -2px;
            display: grid;
            place-items: center;
            min-width: 22px;
            height: 22px;
            padding: 0 6px;
            border-radius: 999px;
            border: 2px solid #fff;
            font-size: 11px;
            font-weight: 700;
            color: #fff;
        }
        .badge.ok { min-width: 16px; height: 16px; padding: 0; background: #12b76a; top: 2px; right: 2px; }
        .badge.error { background: #d92d20; }
        .env-tag {
            position: absolute;
            bottom: -9px;
            left: 50%;
            transform: translateX(-50%);
            padding: 2px 7px;
            border-radius: 999px;
            border: 2px solid #fff;
            font-size: 10px;
            font-weight: 800;
            letter-spacing: .6px;
            color: #fff;
        }

        /* ---------- Panel ---------- */
        .panel {
            position: fixed;
            z-index: 2147483647;
            display: flex;
            flex-direction: column;
            width: min(760px, calc(100vw - 24px));
            overflow: hidden;
            background: var(--bg);
            color: var(--text);
            border-radius: var(--radius);
            box-shadow: var(--shadow-panel);
            opacity: 0;
            visibility: hidden;
            transform: translateY(10px) scale(.98);
            pointer-events: none;
            transition: opacity .18s ease, transform .18s ease, visibility 0s linear .18s;
        }
        .panel.open { opacity: 1; visibility: visible; transform: none; pointer-events: auto; transition-delay: 0s; }
        .panel.resizing { user-select: none; }

        .resize-handle {
            position: absolute;
            z-index: 3;
            width: 24px;
            height: 24px;
            touch-action: none;
            color: var(--subtle);
        }
        .resize-handle::before {
            content: '';
            position: absolute;
            inset: 6px;
            background-image: radial-gradient(circle, currentColor 1.3px, transparent 1.7px);
            background-size: 4px 4px;
        }
        .resize-handle[data-corner="tl"] { top: 0; left: 0; cursor: nwse-resize; }
        .resize-handle[data-corner="tr"] { top: 0; right: 0; cursor: nesw-resize; }
        .resize-handle[data-corner="bl"] { bottom: 0; left: 0; cursor: nesw-resize; }
        .resize-handle[data-corner="br"] { bottom: 0; right: 0; cursor: nwse-resize; }
        .resize-handle[data-corner="tl"]::before { clip-path: polygon(0 0, 100% 0, 0 100%); }
        .resize-handle[data-corner="tr"]::before { clip-path: polygon(0 0, 100% 0, 100% 100%); }
        .resize-handle[data-corner="bl"]::before { clip-path: polygon(0 0, 0 100%, 100% 100%); }
        .resize-handle[data-corner="br"]::before { clip-path: polygon(100% 0, 100% 100%, 0 100%); }
        .resize-handle[data-corner^="t"] { color: rgba(255, 255, 255, .75); }
        .resize-handle:hover, .panel.resizing .resize-handle { color: var(--blue); }
        .resize-handle[data-corner^="t"]:hover, .panel.resizing .resize-handle[data-corner^="t"] { color: #fff; }

        .header {
            position: relative;
            display: flex;
            align-items: center;
            gap: 14px;
            padding: 18px 16px 18px 18px;
            background: var(--accent);
            color: #fff;
        }
        .brand {
            display: grid;
            place-items: center;
            width: 42px;
            height: 42px;
            border-radius: 12px;
            background: rgba(255, 255, 255, .16);
            box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .28);
            flex-shrink: 0;
        }
        .heading { flex: 1; min-width: 0; }
        .title { font-size: 17px; font-weight: 700; letter-spacing: .1px; }
        .subtitle {
            margin-top: 2px;
            font-size: 13px;
            opacity: .88;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .env-pill {
            padding: 4px 10px;
            border-radius: 999px;
            font-size: 12px;
            font-weight: 800;
            letter-spacing: .6px;
            color: #fff;
            box-shadow: 0 0 0 2px rgba(255, 255, 255, .75);
            flex-shrink: 0;
        }
        .icon-btn {
            position: relative;
            z-index: 1;
            display: grid;
            place-items: center;
            width: 36px;
            height: 36px;
            padding: 0;
            border: none;
            border-radius: 10px;
            background: transparent;
            color: inherit;
            cursor: pointer;
            flex-shrink: 0;
        }
        .icon-btn:hover { background: rgba(255, 255, 255, .18); }

        .tabs {
            display: flex;
            gap: 4px;
            margin: 14px 16px 0;
            padding: 4px;
            border-radius: 12px;
            background: var(--surface);
        }
        .tab {
            flex: 1;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            padding: 9px 8px;
            border: none;
            border-radius: 9px;
            background: transparent;
            color: var(--muted);
            font-size: 14px;
            font-weight: 600;
            cursor: pointer;
            transition: color .15s ease, background .15s ease, box-shadow .15s ease;
        }
        .tab:hover { color: var(--text); }
        .tab.active { background: var(--bg); color: var(--blue); box-shadow: 0 1px 3px rgba(15, 23, 42, .12), 0 1px 1px rgba(15, 23, 42, .04); }
        .count {
            display: inline-grid;
            place-items: center;
            min-width: 20px;
            height: 20px;
            padding: 0 6px;
            border-radius: 999px;
            background: #d92d20;
            color: #fff;
            font-size: 11px;
            font-weight: 700;
        }

        .body {
            flex: 1;
            min-height: 0;
            overflow-x: hidden;
            overflow-y: auto;
            padding: 16px;
            scrollbar-width: thin;
            scrollbar-color: var(--border-strong) transparent;
        }
        .body.fill { display: flex; flex-direction: column; overflow: hidden; }

        /* ---------- Shared building blocks ---------- */
        .group + .group { margin-top: 20px; }
        .group-title {
            margin: 0 2px 10px;
            font-size: 12px;
            font-weight: 700;
            letter-spacing: .8px;
            text-transform: uppercase;
            color: var(--subtle);
        }

        .tile {
            display: grid;
            place-items: center;
            width: 40px;
            height: 40px;
            border-radius: 11px;
            flex-shrink: 0;
            transition: background .15s ease, color .15s ease;
        }
        .tone-blue { background: #e7f0ff; color: #0060d0; }
        .tone-violet { background: #efeaff; color: #6941c6; }
        .tone-teal { background: #ddf4f0; color: #0e7c6b; }
        .tone-green { background: #e3f6ea; color: #1a7f3c; }
        .tone-pink { background: #fde8f1; color: #c11574; }
        .tone-amber { background: #fff1db; color: #b54708; }
        .tone-slate { background: #eef2f6; color: #475467; }

        .text { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; overflow: hidden; }
        .label { font-size: 15px; font-weight: 600; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .desc { font-size: 13px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .mono { font-family: var(--mono); }
        .meta { font-size: 13px; color: var(--muted); }

        kbd {
            flex-shrink: 0;
            padding: 3px 7px;
            border: 1px solid var(--border-strong);
            border-bottom-width: 2px;
            border-radius: 6px;
            background: var(--surface);
            color: var(--muted);
            font: 600 12px var(--mono);
        }

        .card { padding: 14px; border: 1px solid var(--border); border-radius: 14px; background: var(--surface); }

        input[type="text"], input[type="search"], select, textarea {
            font-size: 14px;
            color: var(--text);
            background: var(--bg);
            border: 1px solid var(--border-strong);
            border-radius: var(--radius-sm);
            padding: 0 12px;
            height: 40px;
            transition: border-color .15s ease, box-shadow .15s ease;
        }
        textarea { width: 100%; height: auto; min-height: 110px; padding: 10px 12px; font: 13px/1.5 var(--mono); resize: vertical; }
        input:focus, select:focus, textarea:focus { outline: none; border-color: var(--blue); box-shadow: var(--ring); }
        select { cursor: pointer; }

        .search { position: relative; display: flex; align-items: center; flex: 1 1 220px; min-width: 0; }
        .search .svg { position: absolute; left: 12px; color: var(--subtle); pointer-events: none; }
        .search input { width: 100%; padding-left: 38px; }

        .btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            height: 40px;
            padding: 0 16px;
            border: 1px solid transparent;
            border-radius: var(--radius-sm);
            font-size: 14px;
            font-weight: 600;
            white-space: nowrap;
            cursor: pointer;
            transition: background .15s ease, color .15s ease, border-color .15s ease;
        }
        .btn.primary { background: var(--blue); color: #fff; box-shadow: 0 1px 2px rgba(15, 23, 42, .1), inset 0 1px 0 rgba(255, 255, 255, .15); }
        .btn.primary:hover { background: var(--blue-600); }
        .btn.secondary { background: var(--bg); color: var(--text); border-color: var(--border-strong); }
        .btn.secondary:hover { background: var(--surface); }
        .btn.ghost { background: transparent; color: var(--muted); }
        .btn.ghost:hover { background: var(--surface); color: var(--text); }
        .btn.danger:hover { background: #fef1f0; color: #c62828; }
        .btn.sm { height: 34px; padding: 0 12px; font-size: 13px; }
        .btn.icon-only { width: 40px; padding: 0; }
        .btn.sm.icon-only { width: 34px; }
        .btn:disabled { opacity: .5; cursor: default; }

        .chip {
            display: inline-flex;
            align-items: center;
            gap: 7px;
            height: 34px;
            padding: 0 13px;
            border: 1px solid var(--border-strong);
            border-radius: 999px;
            background: var(--bg);
            color: var(--muted);
            font-size: 13px;
            font-weight: 600;
            white-space: nowrap;
            cursor: pointer;
            transition: background .15s ease, color .15s ease, border-color .15s ease;
        }
        .chip:hover { background: var(--surface); color: var(--text); }
        .chip .dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; opacity: .35; }
        .chip[aria-pressed="true"] { background: #e7f0ff; border-color: #a9c9fb; color: #0060d0; }
        .chip[aria-pressed="true"] .dot { opacity: 1; }

        .toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
        .spacer { flex: 1; }
        .message { margin-top: 8px; font-size: 13px; color: #c62828; }
        .message.ok { color: #1a7f3c; }
        .message:empty { display: none; }

        .empty {
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 12px;
            padding: 40px 16px;
            color: var(--muted);
            font-size: 14px;
            text-align: center;
        }
        .empty-icon {
            display: grid;
            place-items: center;
            width: 56px;
            height: 56px;
            border-radius: 16px;
            background: var(--surface);
            color: var(--subtle);
        }

        /* ---------- Tools ---------- */
        .actions { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
        .action {
            display: flex;
            align-items: center;
            gap: 14px;
            width: 100%;
            min-width: 0;
            padding: 12px 14px;
            border: 1px solid var(--border);
            border-radius: 14px;
            background: var(--bg);
            color: inherit;
            text-align: left;
            cursor: pointer;
            transition: border-color .15s ease, box-shadow .15s ease, transform .15s ease, background .15s ease;
        }
        .action:hover:not(:disabled) { border-color: #b3cffa; box-shadow: 0 8px 20px -12px rgba(0, 112, 242, .6); transform: translateY(-1px); }
        .action:active:not(:disabled) { transform: none; }
        .action:disabled { cursor: default; background: var(--surface); }
        .action:disabled .tile { filter: grayscale(1); opacity: .55; }
        .action:disabled .label { color: var(--muted); }
        .action.success { border-color: #9fd9b4; background: #f1fbf4; }
        .action.success .tile { background: #d5f1df; color: #1a7f3c; }
        .action.error { border-color: #f3b4ae; background: #fef4f3; }
        .action.error .tile { background: #fde0dd; color: #c62828; }

        .jump { display: flex; flex-wrap: wrap; gap: 8px; }
        .jump select { flex: 0 1 170px; min-width: 0; }

        /* ---------- History ---------- */
        .items { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
        .item {
            display: flex;
            align-items: center;
            gap: 12px;
            width: 100%;
            min-width: 0;
            padding: 10px 12px;
            border: 1px solid transparent;
            border-radius: 12px;
            background: transparent;
            color: inherit;
            text-align: left;
            cursor: pointer;
            transition: background .15s ease, border-color .15s ease;
        }
        .item:hover { background: var(--surface); border-color: var(--border); }
        .item .tile { width: 36px; height: 36px; border-radius: 10px; }
        .chev { color: var(--subtle); transition: transform .15s ease, color .15s ease; }
        .item:hover .chev { transform: translateX(2px); color: var(--blue); }

        /* ---------- Requests ---------- */
        .reqs { border: 1px solid var(--border); border-radius: 14px; overflow: hidden; }
        .req-head, .req {
            display: grid;
            grid-template-columns: 84px 58px 72px minmax(0, 1fr) 76px;
            align-items: center;
            gap: 12px;
            padding: 0 16px;
        }
        .req-head {
            height: 38px;
            border-bottom: 1px solid var(--border);
            background: var(--surface);
            color: var(--subtle);
            font-size: 12px;
            font-weight: 700;
            letter-spacing: .6px;
            text-transform: uppercase;
        }
        .req-head span:last-child { text-align: right; }
        .req-list { list-style: none; margin: 0; padding: 0; }
        .req {
            width: 100%;
            height: 44px;
            border: none;
            border-bottom: 1px solid var(--border);
            background: var(--bg);
            color: inherit;
            font-size: 13px;
            text-align: left;
            cursor: pointer;
            transition: background .1s ease;
        }
        .req-list li:last-child .req { border-bottom: none; }
        .req:hover { background: #f5f9ff; }
        .req.success { background: #f1fbf4; }
        .req.error { background: #fef4f3; }
        .time, .duration { color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
        .duration { text-align: right; }
        .path { font-family: var(--mono); color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .status {
            justify-self: start;
            padding: 3px 9px;
            border-radius: 999px;
            background: #eef2f6;
            color: #475467;
            font-size: 12px;
            font-weight: 700;
            font-variant-numeric: tabular-nums;
        }
        .status.s2 { background: #e3f6ea; color: #1a7f3c; }
        .status.s4 { background: #fff1db; color: #b54708; }
        .status.s5 { background: #fde0dd; color: #c62828; }
        .method { font-size: 12px; font-weight: 800; letter-spacing: .4px; color: var(--muted); }
        .m-GET { color: #0060d0; }
        .m-POST { color: #1a7f3c; }
        .m-PUT, .m-PATCH { color: #b54708; }
        .m-DELETE { color: #c62828; }
        .footnote { margin-top: 12px; font-size: 12px; color: var(--subtle); text-align: center; }

        /* ---------- Settings ---------- */
        .setting-card { padding: 16px; border: 1px solid var(--border); border-radius: 14px; }
        .setting-card + .setting-card { margin-top: 12px; }
        .setting-head { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
        .setting-head .tile { width: 34px; height: 34px; border-radius: 10px; }
        .setting-title { font-size: 15px; font-weight: 700; }
        .setting-sub { font-size: 13px; color: var(--muted); }
        .segmented { display: inline-flex; flex-wrap: wrap; gap: 4px; padding: 4px; border-radius: 12px; background: var(--surface); }
        .segmented button {
            padding: 8px 16px;
            border: none;
            border-radius: 9px;
            background: transparent;
            color: var(--muted);
            font-size: 13px;
            font-weight: 700;
            letter-spacing: .3px;
            cursor: pointer;
            transition: background .15s ease, color .15s ease;
        }
        .segmented button:hover { color: var(--text); }
        .segmented button[aria-pressed="true"] { background: var(--bg); color: var(--text); box-shadow: 0 1px 3px rgba(15, 23, 42, .14); }
        .switch-row { display: flex; align-items: center; gap: 12px; padding: 8px 0; font-size: 14px; cursor: pointer; }
        .switch-row + .switch-row { border-top: 1px solid var(--border); }
        .switch-row .tile { width: 30px; height: 30px; border-radius: 8px; }
        .switch-label { flex: 1; }
        .switch {
            appearance: none;
            position: relative;
            flex-shrink: 0;
            width: 40px;
            height: 24px;
            margin: 0;
            border-radius: 999px;
            background: var(--border-strong);
            cursor: pointer;
            transition: background .15s ease;
        }
        .switch::after {
            content: '';
            position: absolute;
            top: 3px;
            left: 3px;
            width: 18px;
            height: 18px;
            border-radius: 50%;
            background: #fff;
            box-shadow: 0 1px 3px rgba(15, 23, 42, .3);
            transition: transform .15s ease;
        }
        .switch:checked { background: var(--blue); }
        .switch:checked::after { transform: translateX(16px); }
        .kv { display: flex; gap: 12px; padding: 8px 0; font-size: 13px; }
        .kv + .kv { border-top: 1px solid var(--border); }
        .kv .k { min-width: 120px; font-weight: 600; }
        .kv .v { font-family: var(--mono); color: var(--muted); word-break: break-all; }
        .shortcuts { display: grid; grid-template-columns: auto 1fr; align-items: center; gap: 10px 14px; font-size: 14px; }
        .shortcuts kbd { justify-self: start; }

        /* ---------- JSON viewer ---------- */
        .json-view { display: flex; flex-direction: column; flex: 1; min-height: 0; }
        .json-head { flex-shrink: 0; }
        .json-titlebar { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
        .json-heading { flex: 1; min-width: 0; }
        .json-title { font-size: 16px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .json-sub { font: 12px var(--mono); color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .json-counter { min-width: 84px; text-align: center; font-size: 13px; color: var(--muted); font-variant-numeric: tabular-nums; }
        .json-counter.none { color: #c62828; }
        .json-hint { margin-top: 10px; font-size: 12px; color: var(--subtle); text-align: center; }
        .json-content {
            flex: 1;
            min-height: 0;
            overflow: auto;
            border-radius: 14px;
            background: #1e1e2e;
            box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .04);
            scrollbar-width: thin;
            scrollbar-color: #45475a transparent;
        }
        .json-content .empty { color: #a6adc8; }
        .json-content .empty-icon { background: rgba(255, 255, 255, .06); color: #7f849c; }

        .jtree, .jtree * { font-family: var(--mono); }
        .jtree { padding: 16px 18px 16px 32px; color: #cdd6f4; font-size: 14px; line-height: 1.7; }
        .jtree summary {
            display: block;
            list-style: none;
            margin-left: -18px;
            padding: 0 4px;
            border-radius: 5px;
            cursor: pointer;
            user-select: none;
        }
        .jtree summary::-webkit-details-marker { display: none; }
        .jtree summary::before {
            content: '▸';
            display: inline-block;
            width: 16px;
            color: #7f849c;
            transition: transform .12s ease;
        }
        .jtree details[open] > summary::before { transform: rotate(90deg); }
        .jtree summary:hover, .jrow:hover { background: rgba(255, 255, 255, .06); }
        .jchildren { margin-left: 3px; padding-left: 18px; border-left: 1px solid rgba(255, 255, 255, .09); }
        .jrow { padding: 0 4px; border-radius: 5px; white-space: pre-wrap; word-break: break-word; }
        .jk { color: #89b4fa; cursor: copy; }
        .jk.index { color: #7f849c; }
        .jp, .jb { color: #7f849c; }
        .jcount { margin: 0 6px; font-size: 12px; font-style: italic; color: #7f849c; }
        .jv { cursor: copy; }
        .jv.string { color: #a6e3a1; }
        .jv.number { color: #fab387; }
        .jv.boolean { color: #cba6f7; }
        .jv.null { color: #f38ba8; font-style: italic; }
        .jk:hover, .jv:hover { text-decoration: underline dotted; text-underline-offset: 3px; }
        .jtree mark { padding: 0 1px; border-radius: 3px; background: #f9e2af; color: #1e1e2e; }
        .jmatch { background: rgba(249, 226, 175, .08); }
        .jcurrent { background: rgba(249, 226, 175, .25) !important; outline: 1px solid #f9e2af; }
        .jhidden { display: none !important; }

        /* ---------- Toast ---------- */
        .toast {
            position: fixed;
            z-index: 2147483647;
            display: flex;
            align-items: center;
            gap: 10px;
            max-width: min(480px, calc(100vw - 24px));
            padding: 11px 16px;
            border-radius: 12px;
            background: #15202e;
            color: #fff;
            font-size: 14px;
            box-shadow: 0 12px 28px -8px rgba(15, 23, 42, .5);
            opacity: 0;
            transform: translateY(6px);
            pointer-events: none;
            transition: opacity .15s ease, transform .15s ease;
        }
        .toast.show { opacity: 1; transform: none; }
        .toast .svg { color: #4ade80; }
        .toast.error .svg { color: #f87171; }
        .toast span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

        /* ---------- Focus & motion ---------- */
        button:focus-visible, summary:focus-visible, .switch:focus-visible {
            outline: 2px solid var(--blue);
            outline-offset: 2px;
        }
        .fab:focus-visible { outline: 3px solid #fff; outline-offset: 0; }
        .header .icon-btn:focus-visible { outline-color: #fff; }
        .jtree summary:focus-visible { outline-color: #f9e2af; outline-offset: 0; }

        @media (prefers-reduced-motion: reduce) {
            *, *::before, *::after { transition: none !important; }
        }
    `;

    const ui = {
        showJson: () => {},
        toast: () => {},
    };

    function emptyState(text, iconName = 'inbox') {
        return el('div', { class: 'empty' }, [
            el('span', { class: 'empty-icon' }, [icon(iconName, 26)]),
            el('div', { textContent: text }),
        ]);
    }

    function searchField(input) {
        return el('label', { class: 'search' }, [icon('search', 16), input]);
    }

    function toggleChip(label, initial, onChange, title) {
        const chip = el('button', { type: 'button', class: 'chip', title, 'aria-pressed': String(Boolean(initial)) }, [
            el('span', { class: 'dot' }),
            label,
        ]);
        chip.addEventListener('click', () => {
            const on = chip.getAttribute('aria-pressed') !== 'true';
            chip.setAttribute('aria-pressed', String(on));
            onChange(on);
        });
        return chip;
    }

    function isPressed(chip) {
        return chip.getAttribute('aria-pressed') === 'true';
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
        const tile = el('span', { class: `tile tone-${action.tone}` });
        const label = el('span', { class: 'label' });
        const desc = el('span', { class: action.mono ? 'desc mono' : 'desc' });
        const shortcut = SHORTCUTS.find((s) => s.action === action.id);
        const button = el('button', { type: 'button', class: 'action' }, [
            tile,
            el('span', { class: 'text' }, [label, desc]),
            shortcut ? el('kbd', { textContent: shortcut.keys }) : null,
        ]);
        const feedback = withFeedback(button, render);

        function render() {
            button.hidden = !isActionEnabled(action);
            if (feedback.isBusy()) {
                return;
            }
            button.disabled = !action.isAvailable();
            setIcon(tile, action.icon, 20);
            label.textContent = action.label;
            desc.textContent = action.description();
            desc.title = desc.textContent;
        }

        button.addEventListener('click', async () => {
            const result = await executeAction(action);
            if (result === undefined) {
                return;
            }
            feedback.show(Boolean(result), (ok) => {
                setIcon(tile, ok ? 'check' : 'alert', 20);
                label.textContent = ok ? 'Copied to clipboard' : 'Copy failed';
            });
        });

        subscribe(render);
        return button;
    }

    function createToolsView() {
        const groups = [...new Set(actions.map((a) => a.group))];
        const sections = groups.map((group) => {
            const groupActions = actions.filter((a) => a.group === group);
            const section = el('section', { class: 'group' }, [
                el('h3', { class: 'group-title', textContent: group }),
                el('div', { class: 'actions' }, groupActions.map(createActionItem)),
            ]);
            subscribe(() => {
                section.hidden = !groupActions.some(isActionEnabled);
            });
            return section;
        });

        const input = el('input', { type: 'search', placeholder: 'UUID or display ID', spellcheck: false, 'aria-label': 'UUID or display ID' });
        const select = el('select', { 'aria-label': 'Object type' });
        const message = el('div', { class: 'message' });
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
            ...sections,
            el('section', { class: 'group' }, [
                el('h3', { class: 'group-title', textContent: 'Jump to object' }),
                el('div', { class: 'card' }, [
                    el('div', { class: 'jump' }, [
                        searchField(input),
                        select,
                        el('button', { type: 'button', class: 'btn primary', onclick: go }, [icon('cornerDownRight', 16), 'Open']),
                    ]),
                    message,
                ]),
            ]),
        ]);
    }

    function createHistoryView(isVisible) {
        const list = el('div', { class: 'items' });
        const count = el('span', { class: 'meta' });
        const clear = el('button', { type: 'button', class: 'btn ghost sm danger', onclick: clearHistory }, [icon('trash', 15), 'Clear']);
        let renderedVersion = -1;

        function render() {
            if (!isVisible() || renderedVersion === state.historyVersion) {
                return;
            }
            renderedVersion = state.historyVersion;
            clear.hidden = history.length === 0;
            count.textContent = history.length ? `${history.length} recent object${history.length === 1 ? '' : 's'}` : '';
            if (history.length === 0) {
                list.replaceChildren(emptyState('No objects visited yet. Open a quote, account or opportunity.', 'clock'));
                return;
            }
            list.replaceChildren(...history.map((item) => el('button', {
                type: 'button',
                class: 'item',
                title: `Open ${linkFor(item.type, item.id)}`,
                onclick: () => location.assign(linkFor(item.type, item.id)),
            }, [
                el('span', { class: `tile ${item.type === QUOTE_TYPE ? 'tone-blue' : 'tone-slate'}` }, [
                    icon(item.type === QUOTE_TYPE ? 'clipboard' : 'file', 18),
                ]),
                el('span', { class: 'text' }, [
                    el('span', { class: 'label', textContent: entityTitle(item) }),
                    el('span', { class: 'desc', textContent: `${typeLabel(item.type)} · ${timeAgo(item.at)}` }),
                ]),
                el('span', { class: 'chev' }, [icon('chevronRight', 18)]),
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

    function createRequestsView(isVisible) {
        const filterInput = el('input', { type: 'search', placeholder: 'Filter by URL, method or status…', spellcheck: false, 'aria-label': 'Filter requests' });
        const errorsChip = toggleChip('Errors only', false, () => render());
        const allChip = toggleChip(
            'Include non-API',
            settings.logAllRequests,
            (on) => saveSettings({ logAllRequests: on }),
            'Also log UI modules, assets and telemetry (applies to new requests)',
        );
        const list = el('ul', { class: 'req-list' });
        const clear = el('button', {
            type: 'button',
            class: 'btn ghost sm danger',
            onclick: () => {
                requests.length = 0;
                state.unseenErrors = 0;
                state.requestsVersion++;
                emit();
            },
        }, [icon('trash', 15), 'Clear']);

        function createRow(request) {
            const statusClass = request.status ? `s${String(request.status)[0]}` : '';
            let path = request.url;
            try {
                const url = new URL(request.url);
                path = url.pathname + url.search;
            } catch {
                // Keep full URL.
            }
            const pathEl = el('span', { class: 'path', textContent: path });
            const button = el('button', {
                type: 'button',
                class: 'req',
                title: `${request.url}\n\nClick to copy as cURL${request.bodyNote ? ` (${request.bodyNote})` : ''}`,
            }, [
                el('span', { class: 'time', textContent: new Date(request.at).toLocaleTimeString() }),
                el('span', { class: `status ${statusClass}`, textContent: request.status || '—' }),
                el('span', { class: `method m-${request.method}`, textContent: request.method }),
                pathEl,
                el('span', { class: 'duration', textContent: `${request.duration} ms` }),
            ]);
            const feedback = withFeedback(button, () => {
                pathEl.textContent = path;
            });
            button.addEventListener('click', async () => {
                const ok = await copyText(toCurl(request));
                feedback.show(ok, (success) => {
                    pathEl.textContent = success ? '✓ Copied as cURL' : 'Copy failed';
                });
            });
            return el('li', {}, [button]);
        }

        let renderedKey = '';

        function render() {
            if (!isVisible()) {
                return;
            }
            state.unseenErrors = 0;
            const errorsOnly = isPressed(errorsChip);
            const query = filterInput.value.trim().toLowerCase();
            const key = `${state.requestsVersion}|${errorsOnly}|${query}`;
            if (key === renderedKey) {
                return;
            }
            renderedKey = key;
            const visible = requests
                .filter((r) => !errorsOnly || r.status >= 400)
                .filter((r) => !query || `${r.status} ${r.method} ${r.url}`.toLowerCase().includes(query))
                .reverse();
            if (visible.length === 0) {
                let text = 'No requests captured yet.';
                if (requests.length) {
                    text = errorsOnly && !query ? 'No failed requests – all good.' : 'No requests match the filter.';
                }
                list.replaceChildren(el('li', {}, [emptyState(text, 'activity')]));
                return;
            }
            list.replaceChildren(...visible.map(createRow));
        }

        let filterTimer = null;
        filterInput.addEventListener('input', () => {
            clearTimeout(filterTimer);
            filterTimer = setTimeout(render, 150);
        });
        subscribe(render);

        return {
            node: el('div', {}, [
                el('div', { class: 'toolbar' }, [searchField(filterInput), errorsChip, allChip, clear]),
                el('div', { class: 'reqs' }, [
                    el('div', { class: 'req-head' }, ['Time', 'Status', 'Method', 'Path', 'Duration'].map((t) => el('span', { textContent: t }))),
                    list,
                ]),
                el('div', { class: 'footnote', textContent: 'Click a request to copy it as cURL (incl. captured headers, without cookies).' }),
            ]),
            render,
        };
    }

    function settingCard(iconName, tone, title, subtitle, content) {
        return el('section', { class: 'setting-card' }, [
            el('div', { class: 'setting-head' }, [
                el('span', { class: `tile tone-${tone}` }, [icon(iconName, 17)]),
                el('div', {}, [
                    el('div', { class: 'setting-title', textContent: title }),
                    subtitle ? el('div', { class: 'setting-sub', textContent: subtitle }) : null,
                ]),
            ]),
            ...content,
        ]);
    }

    function createSettingsView(onResetPosition, onResetSize) {
        const envOptions = ['', ...Object.keys(ENVIRONMENTS)];
        const envButtons = envOptions.map((env) => el('button', {
            type: 'button',
            textContent: env || 'None',
            onclick: () => saveSettings({ environment: env }),
        }));
        subscribe(() => {
            envButtons.forEach((button, index) => {
                const env = envOptions[index];
                const active = settings.environment === env;
                button.setAttribute('aria-pressed', String(active));
                button.style.background = active && env ? ENVIRONMENTS[env] : '';
                button.style.color = active && env ? '#fff' : '';
            });
        });

        const toolToggles = actions.map((action) => {
            const checkbox = el('input', {
                type: 'checkbox',
                class: 'switch',
                checked: isActionEnabled(action),
                onchange: () => {
                    const disabled = new Set(settings.disabledActions);
                    if (checkbox.checked) {
                        disabled.delete(action.id);
                    } else {
                        disabled.add(action.id);
                    }
                    saveSettings({ disabledActions: [...disabled] });
                },
            });
            return el('label', { class: 'switch-row' }, [
                el('span', { class: `tile tone-${action.tone}` }, [icon(action.icon, 15)]),
                el('span', { class: 'switch-label', textContent: action.label }),
                checkbox,
            ]);
        });

        const routingInput = el('textarea', {
            spellcheck: false,
            value: JSON.stringify(settings.routingKeys, null, 2),
            'aria-label': 'Routing keys (JSON)',
        });
        const routingMessage = el('div', { class: 'message' });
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
            class: 'btn ghost sm danger',
            onclick: () => saveSettings({ linkTemplates: {} }),
        }, [icon('trash', 15), 'Forget learned links']);

        subscribe(() => {
            defaultsHint.textContent = `Defaults: ${knownTypes().slice(0, 5).map((t) => `${t} → ${singularize(t).toLowerCase()}`).join(', ')}, …`;
            const templates = Object.entries(settings.linkTemplates);
            forgetTemplates.hidden = templates.length === 0;
            templateList.replaceChildren(...(templates.length
                ? templates.map(([type, tpl]) => el('div', { class: 'kv' }, [
                    el('span', { class: 'k', textContent: typeLabel(type) }),
                    el('span', { class: 'v', textContent: tpl }),
                ]))
                : [el('div', { class: 'meta', textContent: 'Nothing learned yet – links are learned when a record ID appears in the page URL.' })]));
        });

        return el('div', {}, [
            settingCard('globe', 'amber', 'Environment', `Colour-codes ${location.host}`, [
                el('div', { class: 'segmented' }, envButtons),
            ]),
            settingCard('grid', 'blue', 'Tools', 'Choose which actions appear in the Tools tab', toolToggles),
            settingCard('link', 'teal', 'Direct links', 'Learned URL patterns and /go/detail routing keys', [
                templateList,
                el('div', { class: 'toolbar', style: 'margin: 8px 0 14px' }, [forgetTemplates]),
                routingInput,
                el('div', { class: 'toolbar', style: 'margin: 10px 0 0' }, [
                    defaultsHint,
                    el('span', { class: 'spacer' }),
                    el('button', { type: 'button', class: 'btn primary sm', textContent: 'Save routing keys', onclick: saveRouting }),
                ]),
                routingMessage,
            ]),
            settingCard('move', 'violet', 'Layout', 'Drag the round button to move it · drag the dotted corner in Requests/JSON to resize', [
                el('div', { class: 'toolbar', style: 'margin: 0' }, [
                    el('button', { type: 'button', class: 'btn secondary sm', textContent: 'Reset icon position', onclick: onResetPosition }),
                    el('button', { type: 'button', class: 'btn secondary sm', textContent: 'Reset panel size', onclick: onResetSize }),
                ]),
            ]),
            settingCard('command', 'slate', 'Keyboard shortcuts', null, [
                el('div', { class: 'shortcuts' }, SHORTCUTS.flatMap((s) => [
                    el('kbd', { textContent: s.keys }),
                    el('span', { textContent: s.label }),
                ]).concat([el('kbd', { textContent: 'Ctrl+F' }), el('span', { textContent: 'Search in JSON viewer' })])),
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
                node.highlightEl.classList.toggle('jmatch', keyHit || valueHit);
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
        const subtitle = el('div', { class: 'json-sub' });
        const content = el('div', { class: 'json-content' });
        const counter = el('span', { class: 'json-counter' });
        const searchInput = el('input', { type: 'search', placeholder: 'Search keys and values…', spellcheck: false, 'aria-label': 'Search JSON' });
        const filterChip = toggleChip('Filter', false, () => runSearch(), 'Show only matching entries');
        const copyButton = el('button', { type: 'button', class: 'btn primary' });

        let tree = null;
        let matches = [];
        let currentIndex = -1;
        let currentText = '';
        let searchTimer = null;

        function resetCopyButton() {
            copyButton.replaceChildren(icon('copy', 16), 'Copy JSON');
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
            matches = tree.search(searchInput.value, isPressed(filterChip));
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
            copyButton.replaceChildren(icon(ok ? 'check' : 'alert', 16), ok ? 'Copied' : 'Failed');
            setTimeout(resetCopyButton, FEEDBACK_MS);
        });

        async function onCopyPart(text, kind) {
            const ok = await copyText(text);
            const preview = text.length > 60 ? `${text.slice(0, 60)}…` : text;
            ui.toast(ok ? `${kind} copied: ${preview}` : 'Copy failed', ok);
        }

        async function load(entity) {
            title.textContent = entityTitle(entity);
            title.title = title.textContent;
            subtitle.textContent = `${typeLabel(entity.type)} · ${entity.id}`;
            content.replaceChildren(emptyState('Loading…', 'code'));
            tree = null;
            matches = [];
            currentText = '';
            copyButton.disabled = true;
            updateCounter();
            try {
                const json = await loadEntityJson(entity);
                currentText = JSON.stringify(json, null, 2);
                tree = createJsonTree(json, onCopyPart);
                content.replaceChildren(tree.root);
                copyButton.disabled = false;
                runSearch();
            } catch (err) {
                content.replaceChildren(emptyState(`Could not load JSON: ${err.message}`, 'alert'));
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
                el('div', { class: 'json-head' }, [
                    el('div', { class: 'json-titlebar' }, [
                        el('button', { type: 'button', class: 'btn secondary icon-only', title: 'Back to tools', 'aria-label': 'Back to tools', onclick: onBack }, [icon('arrowLeft', 18)]),
                        el('div', { class: 'json-heading' }, [title, subtitle]),
                        copyButton,
                    ]),
                    el('div', { class: 'toolbar' }, [
                        searchField(searchInput),
                        counter,
                        el('button', { type: 'button', class: 'btn secondary sm icon-only', title: 'Previous match (Shift+Enter)', 'aria-label': 'Previous match', onclick: () => setCurrent(currentIndex - 1) }, [icon('chevronUp', 16)]),
                        el('button', { type: 'button', class: 'btn secondary sm icon-only', title: 'Next match (Enter)', 'aria-label': 'Next match', onclick: () => setCurrent(currentIndex + 1) }, [icon('chevronDown', 16)]),
                        filterChip,
                        el('span', { class: 'spacer' }),
                        el('button', { type: 'button', class: 'btn ghost sm', textContent: 'Expand all', onclick: () => tree?.setAllOpen(true) }),
                        el('button', { type: 'button', class: 'btn ghost sm', textContent: 'Collapse all', onclick: () => tree?.setAllOpen(false) }),
                    ]),
                ]),
                content,
                el('div', { class: 'json-hint', textContent: 'Click a value to copy it · click a key to copy its path · Ctrl+F to search' }),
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
        const badge = el('span', { class: 'badge', hidden: true });
        const envTag = el('span', { class: 'env-tag', hidden: true });
        const fab = el('button', {
            type: 'button',
            class: 'fab',
            title: `${APP_NAME} (Alt+K)`,
            'aria-label': `${APP_NAME} (Alt+K)`,
            'aria-expanded': 'false',
            'aria-controls': 'scc-panel',
        }, [
            el('span', { class: 'fab-icon icon-open' }, [icon('tool', 26)]),
            el('span', { class: 'fab-icon icon-close' }, [icon('x', 26)]),
            badge,
            envTag,
        ]);

        const envStrip = el('div', { class: 'env-strip', hidden: true });
        const toastIcon = el('span');
        const toastText = el('span');
        const toast = el('div', { class: 'toast', role: 'status' }, [toastIcon, toastText]);

        // --- Panel ----------------------------------------------------------
        let activeView = 'tools';
        let panelOpen = false;
        const isVisible = (name) => () => panelOpen && activeView === name;

        const subtitle = el('div', { class: 'subtitle' });
        const envPill = el('span', { class: 'env-pill', hidden: true });
        const errorCount = el('span', { class: 'count', hidden: true });

        const tabDefs = [
            { name: 'tools', label: 'Tools', icon: 'grid' },
            { name: 'history', label: 'History', icon: 'clock' },
            { name: 'requests', label: 'Requests', icon: 'activity', extra: errorCount },
            { name: 'settings', label: 'Settings', icon: 'sliders' },
        ];
        const tabButtons = new Map(tabDefs.map((tab) => [
            tab.name,
            el('button', { type: 'button', class: 'tab', role: 'tab', onclick: () => showView(tab.name) }, [
                icon(tab.icon, 16),
                tab.label,
                tab.extra,
            ]),
        ]));

        const historyView = createHistoryView(isVisible('history'));
        const requestsView = createRequestsView(isVisible('requests'));
        const jsonView = createJsonView(() => showView('tools'));

        const views = {
            tools: createToolsView(),
            history: historyView.node,
            requests: requestsView.node,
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

        const body = el('div', { class: 'body' }, Object.values(views));
        const resizeHandle = el('div', { class: 'resize-handle', title: 'Drag to resize · double-click to reset', hidden: true });

        const panel = el('div', {
            class: 'panel',
            id: 'scc-panel',
            role: 'dialog',
            'aria-label': APP_NAME,
        }, [
            el('div', { class: 'header' }, [
                el('span', { class: 'brand' }, [icon('tool', 22)]),
                el('div', { class: 'heading' }, [
                    el('div', { class: 'title', textContent: APP_NAME }),
                    subtitle,
                ]),
                envPill,
                el('button', { type: 'button', class: 'icon-btn', title: 'Close (Esc)', 'aria-label': 'Close', onclick: () => setOpen(false) }, [icon('x', 20)]),
            ]),
            el('div', { class: 'tabs', role: 'tablist' }, [...tabButtons.values()]),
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
            });
            body.classList.toggle('fill', name === 'json');
            body.scrollTop = 0;
            positionPanel();
            historyView.render();
            requestsView.render();
            emit();
        }

        function setOpen(open) {
            if (!open && panelOpen && shadow.activeElement && shadow.activeElement !== fab) {
                fab.focus();
            }
            panelOpen = open;
            panel.classList.toggle('open', open);
            fab.setAttribute('aria-expanded', String(open));
            if (open) {
                positionPanel();
                historyView.render();
                requestsView.render();
                emit();
            }
        }

        function toggle() {
            setOpen(!panelOpen);
        }

        // --- Positioning & dragging -----------------------------------------
        const MARGIN = 12;
        const PANEL_WIDTH = 760;
        const PANEL_MAX_HEIGHT = 760;
        const MIN_WIDTH = 480;
        const MIN_HEIGHT = 320;
        const RESIZABLE_VIEWS = ['requests', 'json'];
        let liveSize = null;

        function clampPosition(pos) {
            const size = fab.offsetWidth || 60;
            return {
                right: Math.min(Math.max(pos.right, MARGIN), window.innerWidth - size - MARGIN),
                bottom: Math.min(Math.max(pos.bottom, MARGIN), window.innerHeight - size - MARGIN),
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
            // Fixed size for every tab; Requests and JSON may use a user-chosen size instead.
            const resizable = RESIZABLE_VIEWS.includes(activeView);
            const size = resizable ? (liveSize || settings.panelSize) : null;
            style.width = `${Math.min(size?.width ?? PANEL_WIDTH, availableWidth)}px`;
            style.height = `${Math.max(Math.min(size?.height ?? PANEL_MAX_HEIGHT, available), 240)}px`;
            resizeHandle.hidden = !resizable;
            // The handle sits in the corner opposite the floating button, i.e. the one that can move.
            resizeHandle.dataset.corner = `${inBottomHalf ? 't' : 'b'}${inRightHalf ? 'l' : 'r'}`;
            style.transformOrigin = `${inBottomHalf ? 'bottom' : 'top'} ${inRightHalf ? 'right' : 'left'}`;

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
            showToast(ok ? `${action.label} – copied to clipboard` : `${action.label} failed`, Boolean(ok));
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
        subscribe(() => {
            subtitle.textContent = state.current ? entityTitle(state.current) : 'No object detected yet';
            subtitle.title = subtitle.textContent;

            const env = settings.environment;
            const color = ENVIRONMENTS[env];
            envStrip.hidden = !color;
            envTag.hidden = !color;
            envPill.hidden = !color;
            fab.classList.toggle('has-env', Boolean(color));
            fab.style.setProperty('--env', color || 'transparent');
            if (color) {
                envStrip.style.background = color;
                envTag.style.background = color;
                envTag.textContent = env;
                envPill.style.background = color;
                envPill.textContent = env;
            }

            const errors = state.unseenErrors;
            errorCount.hidden = errors === 0;
            errorCount.textContent = errors > 99 ? '99+' : String(errors);
            if (errors > 0) {
                badge.hidden = false;
                badge.className = 'badge error';
                badge.textContent = errorCount.textContent;
                badge.title = `${errors} failed request(s)`;
            } else {
                badge.hidden = !state.current;
                badge.className = 'badge ok';
                badge.textContent = '';
                badge.title = 'Object detected';
            }
        });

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
