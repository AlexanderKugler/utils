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

    const ENVIRONMENTS = {
        // strip: line along the top of the page; background and ink: label, colours from SAP fundamental-styles
        DEV: { strip: '#2e7d32', background: '#ebf5cb', ink: '#256f3a' },
        TEST: { strip: '#f9a825', background: '#fff3b8', ink: '#a45d00' },
        QA: { strip: '#552cff', background: '#ded3ff', ink: '#552cff' },
        PROD: { strip: '#c62828', background: '#ffd0e7', ink: '#aa0808' },
    };

    // Factor for every size in the interface.
    const SIZES = { Small: 1, Medium: 1.15, Large: 1.3, 'Extra large': 1.5 };
    const DEFAULT_SIZE = 'Medium';

    const SHORTCUTS = [
        { code: 'KeyK', keys: 'Alt+K', label: 'Open / close cockpit', action: 'toggle' },
        { code: 'KeyQ', keys: 'Alt+Q', label: 'Copy quote ID', action: 'copy-quote-id' },
        { code: 'KeyI', keys: 'Alt+I', label: 'Copy object ID', action: 'copy-object-id' },
        { code: 'KeyL', keys: 'Alt+L', label: 'Copy direct link', action: 'copy-link' },
        { code: 'KeyP', keys: 'Alt+P', label: 'Find the API name of a field', action: 'find-field' },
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
        size: DEFAULT_SIZE,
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
    // Field finder: which JSON field holds a value shown on the page?
    // =====================================================================

    const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const GERMAN_MONTHS = { 'mär': 3, mrz: 3, mai: 5, okt: 10, dez: 12 };
    const MAX_FIELD_HITS = 20;

    function cleanText(text) {
        return String(text ?? '').replace(/\s+/g, ' ').trim();
    }

    // "IN_PROCESS", "In Process" and "in-process" all become "inprocess".
    function compactText(text) {
        return cleanText(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    }

    // Reads "48.250,50 EUR" and "48,250.50 EUR"; an ambiguous "1.234" gives both readings.
    function numbersIn(text) {
        const match = /^[^\d\p{L}+-]*\p{L}{0,4}\s?([+-]?\d[\d.,'’\s]*)\s?[%\p{L}\p{Sc}°/]{0,6}$/u.exec(cleanText(text));
        if (!match) {
            return [];
        }
        const digits = match[1].replace(/['’\s]/g, '');
        const readings = [];
        for (const [group, decimal] of [['.', ','], [',', '.']]) {
            const [whole, fraction = '', ...rest] = digits.split(decimal);
            const grouped = whole.split(group);
            if (rest.length || fraction.includes(group) || grouped.slice(1).some((part) => part.length !== 3)) {
                continue;
            }
            const value = Number(`${grouped.join('')}.${fraction || '0'}`);
            if (Number.isFinite(value)) {
                readings.push({ value, decimals: fraction.length });
            }
        }
        return readings;
    }

    // Dates as "2026-12-18"; 01/02/2026 gives both day-first and month-first.
    function datesIn(text) {
        const clean = cleanText(text).toLowerCase();
        const days = new Set();
        const add = (year, month, day) => {
            if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
                const fullYear = Number(year) < 100 ? 2000 + Number(year) : Number(year);
                days.add(`${fullYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
            }
        };
        let match = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(clean);
        if (match) {
            add(match[1], Number(match[2]), Number(match[3]));
        }
        match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/.exec(clean);
        if (match) {
            add(match[3], Number(match[2]), Number(match[1]));
            add(match[3], Number(match[1]), Number(match[2]));
        }
        match = /^(\d{1,2})\.? (\p{L}{3})\p{L}*\.?,? (\d{4})/u.exec(clean);
        const monthFirst = /^(\p{L}{3})\p{L}*\.? (\d{1,2}),? (\d{4})/u.exec(clean);
        if (match || monthFirst) {
            const [name, day, year] = match ? [match[2], match[1], match[3]] : [monthFirst[1], monthFirst[2], monthFirst[3]];
            add(year, MONTHS.indexOf(name) + 1 || GERMAN_MONTHS[name], Number(day));
        }
        return days;
    }

    // An ISO timestamp can fall on another day in the user's time zone, so both days count.
    function daysOfIsoValue(value) {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(T|$)/.test(value)) {
            return [];
        }
        const days = [value.slice(0, 10)];
        const date = new Date(value);
        if (value.length > 10 && !Number.isNaN(date.getTime())) {
            const pad = (n) => String(n).padStart(2, '0');
            days.push(`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`);
        }
        return days;
    }

    function listFields(value, path = '', key = '', fields = []) {
        if (value !== null && typeof value === 'object') {
            const isArray = Array.isArray(value);
            for (const [childKey, child] of Object.entries(value)) {
                const childPath = isArray ? `${path}[${childKey}]` : path ? `${path}.${childKey}` : childKey;
                listFields(child, childPath, isArray ? key : childKey, fields);
            }
        } else if (path) {
            fields.push({ path, key, value });
        }
        return fields;
    }

    // How many words of the path ("totalNetAmount.content") also occur in the text around the click.
    function labelScore(path, words) {
        const pathWords = new Set(path.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u));
        return words.filter((word) => word.length > 1 && pathWords.has(word)).length;
    }

    // Returns the fields whose value matches `text`, best match first. `label` is the text around
    // the clicked element. Without a matching value, the clicked text is taken as a field label.
    function findFields(json, text, label = '') {
        const shown = cleanText(text);
        const compact = compactText(shown);
        if (!compact) {
            return [];
        }
        const numbers = numbersIn(shown);
        const dates = datesIn(shown);
        const lower = shown.toLowerCase();
        const words = [...new Set(cleanText(label).toLowerCase().split(/[^\p{L}\p{N}]+/u))];
        const isYes = ['yes', 'ja', 'true'].includes(lower);
        const isNo = ['no', 'nein', 'false'].includes(lower);

        function quality({ value, path }) {
            if (value === null || value === '') {
                return 0;
            }
            if (typeof value === 'boolean') {
                return (value ? isYes : isNo) && labelScore(path, words) ? 3 : 0;
            }
            const raw = cleanText(value).toLowerCase();
            if (raw === lower) {
                return 4;
            }
            if (compactText(value) === compact) {
                return 3;
            }
            const number = typeof value === 'number' || /^-?\d+(\.\d+)?$/.test(raw) ? Number(value) : null;
            if (number !== null && numbers.some((n) => Number(number.toFixed(n.decimals)) === n.value)) {
                return 3;
            }
            if (daysOfIsoValue(value).some((day) => dates.has(day))) {
                return 3;
            }
            // "Example Waterworks (1000234)" shows two fields, "Example Wat…" only part of one.
            const visible = lower.replace(/(…|\.\.\.)$/, '');
            return raw.length >= 4 && visible.length >= 4 && (lower.includes(raw) || raw.includes(visible)) ? 1 : 0;
        }

        const fields = listFields(unwrapPayload(json));
        let hits = fields.map((field) => ({ ...field, quality: quality(field) })).filter((field) => field.quality > 0);
        if (hits.some((field) => field.quality > 1)) {
            hits = hits.filter((field) => field.quality > 1);
        }
        if (hits.length === 0) {
            const shownWords = lower.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
            hits = fields.filter((field) => labelScore(field.path, shownWords) === shownWords.length).map((field) => ({ ...field, quality: 0 }));
        }
        return hits
            .map((field) => ({ ...field, score: labelScore(field.path, words) }))
            .sort((a, b) => b.score - a.score || b.quality - a.quality || a.path.length - b.path.length)
            .slice(0, MAX_FIELD_HITS)
            .map(({ path, value }) => ({ path, value }));
    }

    // =====================================================================
    // Actions – add new cockpit tools here
    // =====================================================================
    // Each action: { id, group, field, label, button?, icon?, mono?, description(), isAvailable(), isRedundant?(), run() }
    // field = name of the value, label = full name in settings and toasts.
    // button = shown as a button with this text instead of an ID to copy.
    // group = 'Copy' and 'Inspect' (buttons), 'IDs' (values to copy) or 'Header' (the number in the header).
    // run() may return true/false (or a Promise of it) to show success/error feedback;
    // returning undefined shows no feedback (e.g. when the action opens a view).

    const NO_OBJECT = 'Open a record first';

    const actions = [
        {
            id: 'copy-link',
            group: 'Copy',
            mono: true,
            field: 'Direct link',
            button: 'Copy link',
            short: 'Link',
            icon: 'link',
            label: 'Copy direct link',
            description: () => (state.current ? linkFor(state.current.type, state.current.id) : NO_OBJECT),
            isAvailable: () => Boolean(state.current),
            run: () => copyText(linkFor(state.current.type, state.current.id)),
        },
        {
            id: 'copy-teams-link',
            group: 'Copy',
            field: 'Teams / Outlook link',
            short: 'For Teams / Outlook',
            button: 'Copy for Teams / Outlook',
            icon: 'message',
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
            id: 'show-json',
            group: 'Inspect',
            field: 'Object JSON',
            label: 'Show object JSON',
            button: 'Show JSON',
            short: 'JSON',
            icon: 'code',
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
        {
            id: 'find-field',
            group: 'Inspect',
            field: 'Field name',
            label: 'Find field name',
            button: 'Find field name',
            short: 'Field name',
            icon: 'target',
            description: () => (state.current ? 'Click a value on the page to get its API name' : NO_OBJECT),
            isAvailable: () => Boolean(state.current),
            run: () => {
                ui.pickField(state.current);
            },
        },
        {
            id: 'copy-display-id',
            group: 'Header',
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
            id: 'copy-object-id',
            group: 'IDs',
            mono: true,
            field: 'Object ID',
            label: 'Copy object ID',
            description: () => (state.current ? state.current.id : NO_OBJECT),
            isAvailable: () => Boolean(state.current),
            run: () => copyText(state.current.id),
        },
        {
            id: 'copy-quote-id',
            group: 'IDs',
            mono: true,
            field: 'Quote ID',
            label: 'Copy quote ID',
            description: () => currentQuote()?.id || 'Open a quote to detect its ID',
            isAvailable: () => Boolean(currentQuote()),
            // On a quote page the object ID row already shows the same value.
            isRedundant: () => currentQuote() === state.current && !settings.disabledActions.includes('copy-object-id'),
            run: () => copyText(currentQuote().id),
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
        link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
        message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
        code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
        target: '<circle cx="12" cy="12" r="8"/><line x1="12" y1="1" x2="12" y2="7"/><line x1="12" y1="17" x2="12" y2="23"/><line x1="1" y1="12" x2="7" y2="12"/><line x1="17" y1="12" x2="23" y2="12"/>',
        copy: '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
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
        svg.style.setProperty('--size', `${size}px`);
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
            --accent-soft: #eaf3ff;
            --ok: #256f3a;
            --error: #aa0808;
            --radius: 8px;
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
            background: var(--sap-blue);
            color: #fff;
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
            line-height: 20px;
            border: 1px solid var(--line);
            border-radius: var(--radius);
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

        .header { display: flex; align-items: flex-start; gap: 12px; padding: 16px 12px 14px 20px; background: var(--sap-blue); box-shadow: 0 1px 0 var(--sap-blue); color: #fff; }
        .heading { flex: 1; min-width: 0; }
        .headline { display: flex; align-items: baseline; gap: 0 12px; font-size: 20px; font-weight: 600; line-height: 28px; }
        .id-line { display: flex; align-items: baseline; gap: 0 12px; margin-top: 4px; }
        .record-type { flex-shrink: 0; }
        .title { display: flex; align-items: baseline; flex-shrink: 0; font-size: inherit; font-weight: 600; line-height: inherit; }
        .header-copy {
            display: inline-flex;
            align-items: center;
            gap: 10px;
            max-width: 100%;
            margin: 0 -8px;
            padding: 0 8px;
            border: none;
            border-radius: var(--radius);
            background: transparent;
            color: inherit;
            font: inherit;
            vertical-align: top;
            cursor: pointer;
        }
        .header-copy:hover:not(:disabled) { background: var(--accent-hover); }
        .header-copy:disabled { cursor: default; }
        .header-copy:focus-visible { outline-color: #fff; outline-offset: -2px; }
        .number-text { line-height: 28px; }
        /* Only the check mark shows after a copy, so the name next to the number stays in place. */
        /* The heading is narrower than the button by its negative margins, so 100% would cut the icon. */
        .number { max-width: none; }
        .number .copy-mark { position: relative; gap: 0; }
        .number .copy-mark span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
        .object-id-text { font-size: 14px; line-height: 24px; font-variant-numeric: tabular-nums; text-align: left; overflow-wrap: anywhere; }
        .copy-mark { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 600; }

        .title { white-space: nowrap; }
        .subtitle { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .env-label {
            flex-shrink: 0;
            padding: 0 7px;
            border-radius: 4px;
            background: var(--env);
            color: var(--env-ink);
            font-size: 14px;
            font-weight: 600;
            line-height: 22px;
        }
        .header .env-label { margin-top: 5px; }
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
            line-height: 18px;
            border: none;
            border-radius: var(--radius) var(--radius) 0 0;
            background: transparent;
            color: #fff;
            font-size: 14px;
            font-weight: 600;
            cursor: pointer;
        }
        .tab:hover { background: var(--accent-hover); }
        /* The shadow covers the blue hairline that browser zoom can leave below the tab. */
        .tab.active { background: var(--bg); color: var(--accent); box-shadow: 0 1px 0 var(--bg); }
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
        .meta { font-size: 14px; line-height: 18px; color: var(--muted); }

        input[type="search"], select, textarea {
            height: 36px;
            padding: 0 10px;
            border: 1px solid var(--accent);
            border-radius: var(--radius);
            background: var(--bg);
            color: var(--ink);
            caret-color: var(--accent);
            font-size: 14px;
        }
        textarea { display: block; width: 100%; height: auto; min-height: 96px; padding: 8px 10px; font-size: 14px; line-height: 1.5; resize: vertical; }
        ::placeholder { color: var(--muted); opacity: 1; }
        input[type="search"]:hover, select:hover, textarea:hover { background: var(--accent-soft); }
        select { cursor: pointer; }
        input[type="checkbox"] { width: 16px; height: 16px; margin: 0; flex-shrink: 0; cursor: pointer; }

        .search { position: relative; display: flex; align-items: center; flex: 1 1 200px; min-width: 0; }
        .search .svg { position: absolute; left: 10px; color: var(--accent); pointer-events: none; }
        .search input { width: 100%; padding-left: 34px; }

        .btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            height: 36px;
            padding: 0 14px;
            border: 1px solid var(--accent);
            border-radius: var(--radius);
            background: var(--bg);
            color: var(--accent);
            font-size: 14px;
            font-weight: 600;
            white-space: nowrap;
            cursor: pointer;
        }
        .btn:hover { background: var(--accent-soft); }
        .btn.icon-only { width: 36px; padding: 0; }
        .btn:disabled { opacity: .5; cursor: default; }

        .check { display: inline-flex; align-items: center; gap: 8px; min-height: 28px; cursor: pointer; }
        .message { margin-top: 8px; font-size: 14px; color: var(--error); }
        .message.ok { color: var(--ok); }
        .message:empty { display: none; }
        .empty { max-width: 52ch; padding: 8px 0 20px; color: var(--muted); text-wrap: pretty; }
        .empty .btn { margin-top: 12px; }

        /* ---------- Tools ---------- */
        /* One line per task: its name on the left, then what you can do. */
        .task { display: grid; grid-template-columns: 72px minmax(0, 1fr); align-items: center; min-height: 42px; }
        .task-name { color: var(--muted); font-size: 14px; }
        .task-tools { display: grid; grid-template-columns: 150px minmax(0, 1fr); justify-items: start; margin-left: -10px; }
        .tool {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            max-width: 100%;
            min-height: 36px;
            padding: 0 10px;
            border: none;
            border-radius: var(--radius);
            background: transparent;
            color: var(--accent);
            font-size: 14px;
            font-weight: 600;
            text-align: left;
            cursor: pointer;
        }
        .tool .svg { flex-shrink: 0; }
        .tool.wide { grid-column: 1 / -1; }
        .tool.wide span { font-size: 14px; line-height: 20px; overflow-wrap: anywhere; }
        .tool:hover { background: var(--accent-soft); }
        .tool:disabled { opacity: .5; cursor: default; }
        .tool.success { color: var(--ok); }
        .tool.error { color: var(--error); }

        .hint { color: var(--accent); font-weight: 600; text-align: right; }
        .success .hint { color: var(--ok); }
        .error .hint { color: var(--error); }

        .jump { display: flex; align-items: center; height: 36px; border-bottom: 1px solid var(--accent); }
        .jump:focus-within { box-shadow: 0 1px 0 var(--accent); }
        .jump :focus-visible { outline: none; }
        .jump select, .jump input[type="search"] { height: 35px; border: none; border-radius: 0; background: transparent; }
        .jump input[type="search"] { flex: 1; min-width: 0; padding: 0 10px; }
        .jump-type { position: relative; display: flex; align-items: center; flex-shrink: 0; max-width: 150px; }
        .jump-type select { width: 100%; padding: 0 22px 0 0; color: var(--accent); font-weight: 600; appearance: none; }
        .jump-type .svg { position: absolute; right: 2px; color: var(--accent); pointer-events: none; }
        .jump .tool { min-height: 30px; }
        .jump-type select:focus-visible, .jump .tool:focus-visible { background: var(--accent-soft); text-decoration: underline; text-underline-offset: 3px; }
        .task .message { grid-column: 2; }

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
        .item:hover { background: var(--accent-soft); }
        .item span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .item-ref { color: var(--accent); font-weight: 600; }
        .list-end { margin: 6px 0 0 -10px; }

        /* ---------- Settings ---------- */
        /* Same pattern as the Tools tab: name on the left, choices on the right. */
        .setting { display: grid; grid-template-columns: 104px minmax(0, 1fr); align-items: baseline; padding: 3px 0; }
        .setting-title { color: var(--muted); font-size: 14px; font-weight: 400; }
        .setting-content { min-width: 0; }
        .setting-content.block { padding: 8px 0; }
        .choices { display: flex; flex-wrap: wrap; gap: 4px; margin-left: -10px; }
        .choices .tool[aria-pressed="true"] { background: var(--env, var(--accent-soft)); color: var(--env-ink, var(--accent)); box-shadow: inset 0 0 0 1px var(--env-ink, var(--accent)); }
        .checks .check { align-items: baseline; }
        .checks input { position: relative; top: 2px; }
        .checks { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px 16px; }
        .shortcuts { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 6px 0; margin: 0; }
        .shortcuts dt { font-weight: 600; }
        .shortcuts dd { margin: 0; }
        .links summary { width: fit-content; margin-left: -10px; list-style: none; }
        .links summary::-webkit-details-marker { display: none; }
        .links[open] summary .svg { transform: rotate(180deg); }
        .links-body { display: grid; justify-items: start; gap: 10px; padding: 6px 0 10px; }
        .links-body h4 { margin: 0; font-size: 14px; font-weight: 600; }
        .kv { display: grid; gap: 2px; font-size: 14px; }
        .kv + .kv { margin-top: 8px; }
        .kv .v { color: var(--muted); overflow-wrap: anywhere; }

        /* ---------- JSON viewer ---------- */
        .json-view { display: flex; flex-direction: column; flex: 1; min-height: 0; }
        /* Search on the line at the top; what belongs to a search shows up only with one. */
        .json-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 0 6px; min-height: 40px; margin-bottom: 10px; border-bottom: 1px solid var(--accent); }
        .json-bar:focus-within { box-shadow: 0 1px 0 var(--accent); }
        .json-bar .tool { justify-content: center; width: 32px; min-height: 32px; padding: 0; }
        .json-bar .json-back { margin-left: -8px; }
        .json-bar input[type="search"] { border: none; background: transparent; outline: none; }
        .json-search { display: flex; align-items: center; gap: 4px; }
        .json-search .check { margin-left: 8px; }
        .json-counter { margin-right: 4px; font-size: 14px; color: var(--muted); font-variant-numeric: tabular-nums; }
        .json-counter.none { color: var(--error); }
        .json-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 0 4px; margin: 8px 0 -8px -10px; }
        .json-actions .meta { margin-left: auto; }
        .json-content {
            flex: 1;
            min-height: 0;
            overflow: auto;
            scrollbar-width: thin;
            scrollbar-color: var(--control-line) transparent;
        }

        .jtree { padding-left: 14px; font-size: 14px; line-height: 20px; }
        /* The outermost brackets say nothing, so only their content shows. */
        .jtree > details:has(> .jchildren > *) > summary { display: none; }
        .jtree > details > .jchildren { padding-left: 0; }
        /* Values line up in one column across all levels. */
        .jrow, .jtree summary { display: flex; gap: 12px; }
        .jk { flex-shrink: 0; min-width: calc(190px - var(--depth, 0) * 20px); max-width: 60%; overflow-wrap: anywhere; }
        .jv { min-width: 0; }
        .jtree summary {
            position: relative;
            list-style: none;
            padding: 3px 4px;
            border-radius: 4px;
            cursor: pointer;
            user-select: none;
        }
        .jtree summary::-webkit-details-marker { display: none; }
        .jtree summary::before {
            content: '';
            position: absolute;
            top: 9px;
            left: -11px;
            width: 6px;
            height: 6px;
            border: solid var(--muted);
            border-width: 0 1.5px 1.5px 0;
            transform: rotate(-45deg);
            transition: transform .12s ease;
        }
        .jtree details[open] > summary::before { transform: rotate(45deg); }
        .jtree summary:hover, .jrow:hover { background: var(--accent-soft); }
        .jchildren { padding-left: 20px; }
        .jrow { padding: 3px 4px; border-radius: 4px; white-space: pre-wrap; word-break: break-word; }
        .jk { color: var(--ink); cursor: copy; }
        .jk.index, .jcount { color: var(--muted); }
        .jv { cursor: copy; }
        .jv.string { color: #0a5c36; }
        .jv.number { color: #0054b8; }
        .jv.boolean { color: #8a3a00; }
        .jv.null { color: var(--muted); }
        .jk:hover, .jv:hover { text-decoration: underline; text-underline-offset: 3px; }
        .jtree mark { border-radius: 2px; background: #ffdf80; color: var(--ink); }
        .jcurrent { background: #fff0c2 !important; outline: 1px solid #b07a00; outline-offset: -1px; }
        .jhidden { display: none !important; }

        /* ---------- Field finder ---------- */
        .pick-outline {
            position: fixed;
            z-index: 2147483647;
            border: 2px solid var(--sap-blue);
            border-radius: 4px;
            background: rgba(0, 112, 242, .1);
            pointer-events: none;
        }
        .pick-banner {
            position: fixed;
            z-index: 2147483647;
            top: 16px;
            left: 50%;
            max-width: calc(100vw - 24px);
            padding: 10px 16px;
            border-radius: var(--radius);
            background: var(--sap-blue);
            color: #fff;
            font-size: 14px;
            font-weight: 600;
            box-shadow: 0 4px 14px rgba(29, 45, 62, .35);
            transform: translateX(-50%);
            pointer-events: none;
        }
        .pick-result {
            position: fixed;
            z-index: 2147483647;
            width: min(440px, calc(100vw - 24px));
            padding: 10px 16px 12px;
            border: 1px solid var(--line);
            border-radius: var(--radius);
            background: var(--bg);
            color: var(--ink);
            font-size: 14px;
            line-height: 20px;
            box-shadow: 0 12px 32px -8px rgba(29, 45, 62, .3);
        }
        .pick-head { display: flex; align-items: center; gap: 4px; margin-right: -8px; }
        .pick-head .icon-btn { color: var(--muted); }
        .pick-head .icon-btn:hover { background: var(--hover); color: var(--ink); }
        .pick-head .icon-btn:focus-visible { outline-color: var(--accent); }
        .pick-text { flex: 1; min-width: 0; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .pick-hits { max-height: 232px; margin: 0 -10px; overflow-y: auto; scrollbar-width: thin; }
        .pick-hit {
            display: grid;
            grid-template-columns: minmax(0, 1fr) 52px;
            align-items: center;
            gap: 0 12px;
            width: 100%;
            padding: 7px 10px;
            border: none;
            border-radius: var(--radius);
            background: transparent;
            color: inherit;
            text-align: left;
            cursor: pointer;
        }
        .pick-hit:hover { background: var(--hover); }
        .pick-hit:focus-visible { outline-offset: -2px; }
        .pick-hit .hint { grid-column: 2; grid-row: 1 / 3; }
        .pick-path { font-weight: 600; overflow-wrap: anywhere; }
        .pick-value { color: var(--muted); font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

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
        .tool:focus-visible, .item:focus-visible, .jtree summary:focus-visible { outline-offset: -2px; }

        @container (max-width: 520px) {
            .header { padding-left: 16px; }
            .headline, .id-line { flex-wrap: wrap; }
            .headline { font-size: 18px; }
            .subtitle { flex-basis: 100%; }
            .tabs { padding: 0 8px; }
            .tab { padding: 9px 12px; }
            .body { padding: 14px 16px 16px; }
            .task { grid-template-columns: 56px minmax(0, 1fr); }
            .open-task { grid-template-columns: minmax(0, 1fr); }
            .open-task .task-name { display: none; }
            .open-task .message { grid-column: 1; }
            .task-tools { grid-template-columns: auto minmax(0, 1fr); }
            .item { grid-template-columns: minmax(0, 1fr) auto; gap: 0 12px; }
            .item-name { grid-row: 2; grid-column: 1 / 3; }
            .setting { grid-template-columns: minmax(0, 1fr); padding: 6px 0; }
        }

        @media (prefers-reduced-motion: reduce) {
            .panel, .toast { transform: none; }
            .jtree summary::before { transition: none; }
        }
    `;

    // Whole pixels keep edges sharp; hairlines stay as thin as they are.
    function scaledStyles(scale) {
        const css = STYLES.replace(/(\d*\.?\d+)px/g, (match, value) => (value <= 2 ? match : `${Math.round(value * scale)}px`));
        return `${css} .svg { width: calc(var(--size) * ${scale}); height: calc(var(--size) * ${scale}); }`;
    }

    const ui = {
        showJson: () => {},
        pickField: () => {},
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

    // Tooltip with the shortcut, e.g. "Copy object ID (Alt+I)".
    function actionHint(action) {
        const shortcut = SHORTCUTS.find((s) => s.action === action.id);
        return shortcut ? `${action.label} (${shortcut.keys})` : action.label;
    }

    // Copy icon that turns into a check mark with "Copied"; the same everywhere.
    function setCopyMark(mark, size, ok) {
        if (ok === undefined) {
            mark.replaceChildren(icon('copy', size));
        } else {
            mark.replaceChildren(icon(ok ? 'check' : 'alert', size), el('span', { textContent: ok ? 'Copied' : 'Copy failed' }));
        }
    }

    // A value in the header that copies itself on click: the record's number and its object ID.
    function createHeaderCopy(actionId, className, iconSize, textOf) {
        const action = actions.find((a) => a.id === actionId);
        const text = el('span', { class: `${className}-text` });
        const mark = el('span', { class: 'copy-mark', 'aria-live': 'polite' });
        const button = el('button', { type: 'button', class: `header-copy ${className}` }, [text, mark]);
        const feedback = withFeedback(button, render);

        function render() {
            const record = state.current;
            button.hidden = !record;
            if (!record || feedback.isBusy()) {
                return;
            }
            button.disabled = !isActionEnabled(action) || !action.isAvailable();
            button.title = button.disabled ? '' : actionHint(action);
            text.textContent = textOf(record);
            mark.hidden = button.disabled;
            setCopyMark(mark, iconSize);
        }

        button.addEventListener('click', async () => {
            const ok = Boolean(await executeAction(action));
            feedback.show(ok, () => setCopyMark(mark, iconSize, ok));
        });

        subscribe(render);
        return button;
    }

    // An action as icon and text. Copy actions answer with "Copied"; the quote ID shows its value.
    function createTool(action) {
        const isId = action.group === 'IDs';
        const mark = el('span', { class: 'tool-icon' });
        const text = el('span', { 'aria-live': 'polite' });
        const button = el('button', { type: 'button', class: isId ? 'tool wide' : 'tool', title: actionHint(action) }, [mark, text]);
        const feedback = withFeedback(button, render);

        function render() {
            button.hidden = !isToolShown(action);
            if (feedback.isBusy()) {
                return;
            }
            mark.replaceChildren(icon(action.icon || 'copy', 16));
            text.textContent = isId ? action.description() : action.short;
        }

        button.addEventListener('click', async () => {
            const result = await executeAction(action);
            if (result === undefined) {
                return;
            }
            const ok = Boolean(result);
            feedback.show(ok, () => {
                mark.replaceChildren(icon(ok ? 'check' : 'alert', 16));
                text.textContent = ok ? 'Copied' : 'Copy failed';
            });
        });

        subscribe(render);
        return button;
    }

    function isToolShown(action) {
        return isActionEnabled(action) && action.isAvailable() && !action.isRedundant?.();
    }

    function createTask(name, taskActions) {
        const task = el('div', { class: 'task', role: 'group', 'aria-label': name }, [
            el('span', { class: 'task-name', textContent: name }),
            el('div', { class: 'task-tools' }, taskActions.map(createTool)),
        ]);
        subscribe(() => {
            task.hidden = !taskActions.some(isToolShown);
        });
        return task;
    }

    function createToolsView() {
        const inGroup = (group) => actions.filter((a) => a.group === group);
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
            createTask('Quote ID', actions.filter((a) => a.id === 'copy-quote-id')),
            createTask('Copy', inGroup('Copy')),
            createTask('Inspect', inGroup('Inspect')),
            el('div', { class: 'task open-task', role: 'group', 'aria-label': 'Open another record' }, [
                el('span', { class: 'task-name', textContent: 'Open' }),
                el('div', { class: 'jump' }, [
                    el('span', { class: 'jump-type' }, [select, icon('chevronDown', 14)]),
                    input,
                    el('button', { type: 'button', class: 'tool', textContent: 'Open', onclick: go }),
                ]),
                message,
            ]),
        ]);
    }

    function createHistoryView(isVisible) {
        const list = el('div');
        const clear = el('button', { type: 'button', class: 'tool list-end', textContent: 'Clear history', onclick: clearHistory });
        let renderedVersion = '';

        function render() {
            const version = `${state.historyVersion}|${state.current?.id}`;
            if (!isVisible() || renderedVersion === version) {
                return;
            }
            renderedVersion = version;
            // The open record is in the header already.
            const others = history.filter((item) => item.id !== state.current?.id);
            clear.hidden = history.length === 0;
            if (others.length === 0) {
                list.replaceChildren(emptyState(`The last ${MAX_HISTORY} records you open are listed here, so you can get back to them.`));
                return;
            }
            list.replaceChildren(...others.map((item) => el('button', {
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
            node: el('div', {}, [list, clear]),
            render: () => {
                // Refresh relative times whenever the view is shown.
                renderedVersion = '';
                render();
            },
        };
    }

    function settingSection(title, content, block = false) {
        return el('section', { class: 'setting' }, [
            el('h3', { class: 'setting-title', textContent: title }),
            el('div', { class: block ? 'setting-content block' : 'setting-content' }, content),
        ]);
    }

    function applyEnvironment(node, name) {
        const environment = ENVIRONMENTS[name];
        for (const [property, value] of [['--env', environment?.background], ['--env-ink', environment?.ink]]) {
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
            class: 'tool',
            textContent: env || 'None',
            onclick: () => saveSettings({ environment: env }),
        }));
        envButtons.forEach((button, index) => applyEnvironment(button, envOptions[index]));
        subscribe(() => {
            envButtons.forEach((button, index) => {
                button.setAttribute('aria-pressed', String(settings.environment === envOptions[index]));
            });
        });

        const sizeButtons = Object.keys(SIZES).map((size) => el('button', {
            type: 'button',
            class: 'tool',
            textContent: size,
            onclick: () => saveSettings({ size }),
        }));
        subscribe(() => {
            sizeButtons.forEach((button) => {
                button.setAttribute('aria-pressed', String(settings.size === button.textContent));
            });
        });

        const toolToggles = actions.map((action) => checkField(action.field, isActionEnabled(action), (on) => {
            const disabled = new Set(settings.disabledActions);
            if (on) {
                disabled.delete(action.id);
            } else {
                disabled.add(action.id);
            }
            saveSettings({ disabledActions: [...disabled] });
        }, action.label).node);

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
            class: 'btn',
            textContent: 'Forget learned patterns',
            onclick: () => saveSettings({ linkTemplates: {} }),
        });

        subscribe(() => {
            defaultsHint.textContent = `Defaults: ${knownTypes().slice(0, 5).map((t) => `${t} → ${singularize(t).toLowerCase()}`).join(', ')}, …`;
            const templates = Object.entries(settings.linkTemplates);
            forgetTemplates.hidden = templates.length === 0;
            templateList.replaceChildren(...(templates.length
                ? templates.map(([type, tpl]) => el('div', { class: 'kv' }, [
                    el('span', { class: 'k', textContent: typeLabel(type) }),
                    el('span', { class: 'v', textContent: tpl }),
                ]))
                : [el('div', { class: 'meta', textContent: 'None learned yet. The cockpit picks a pattern up when a record ID appears in the page URL.' })]));
        });

        // Only there while something has been moved or resized.
        const resetPosition = el('button', { type: 'button', class: 'tool', textContent: 'Button position', onclick: onResetPosition });
        const resetSize = el('button', { type: 'button', class: 'tool', textContent: 'JSON viewer size', onclick: onResetSize });
        const resetSection = settingSection('Reset', [el('div', { class: 'choices' }, [resetPosition, resetSize])]);
        subscribe(() => {
            resetPosition.hidden = !settings.fabPosition;
            resetSize.hidden = !settings.panelSize;
            resetSection.hidden = resetPosition.hidden && resetSize.hidden;
        });

        return el('div', {}, [
            settingSection('Environment', [
                el('div', { class: 'choices' }, envButtons),
            ]),
            settingSection('Size', [el('div', { class: 'choices' }, sizeButtons)]),
            settingSection('Copy and tools', [el('div', { class: 'checks' }, toolToggles)], true),
            resetSection,
            settingSection('Direct links', [
                el('details', { class: 'links' }, [
                    el('summary', { class: 'tool' }, ['URL patterns', icon('chevronDown', 16)]),
                    el('div', { class: 'links-body' }, [
                        el('h4', { textContent: 'Learned from the app' }),
                        templateList,
                        forgetTemplates,
                        el('h4', { textContent: 'Routing keys' }),
                        el('div', { class: 'meta', textContent: 'Used where no pattern has been learned.' }),
                        routingInput,
                        defaultsHint,
                        el('button', { type: 'button', class: 'btn', textContent: 'Save routing keys', onclick: saveRouting }),
                        routingMessage,
                    ]),
                ]),
            ]),
            settingSection('Shortcuts', [
                el('dl', { class: 'shortcuts' }, [...SHORTCUTS, { keys: 'Ctrl+F', label: 'Search in the JSON viewer' }].flatMap((s) => [
                    el('dt', { textContent: s.keys }),
                    el('dd', { textContent: s.label }),
                ])),
            ], true),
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

        function keyLabel(key) {
            if (key === null) {
                return null;
            }
            return el('span', { class: typeof key === 'number' ? 'jk index' : 'jk', textContent: String(key), title: 'Click to copy path' });
        }

        function build(key, value, path, depth, ancestors) {
            const keyEl = keyLabel(key);
            const keyText = key === null ? '' : String(key);

            if (value !== null && typeof value === 'object') {
                const isArray = Array.isArray(value);
                const entries = isArray ? value.map((v, i) => [i, v]) : Object.entries(value);
                const noun = isArray ? (entries.length === 1 ? 'item' : 'items') : (entries.length === 1 ? 'key' : 'keys');
                const details = el('details', { class: 'jnode', open: depth < 2 });
                const summary = el('summary', {}, [
                    keyEl,
                    el('span', { class: 'jcount', textContent: `${entries.length} ${noun}` }),
                ]);
                const children = el('div', { class: 'jchildren' });
                children.style.setProperty('--depth', depth);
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
            const row = el('div', { class: 'jrow' }, [keyEl, valueEl]);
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
        const content = el('div', { class: 'json-content' });
        const counter = el('span', { class: 'json-counter' });
        const searchInput = el('input', { type: 'search', placeholder: 'Search keys and values…', spellcheck: false, 'aria-label': 'Search JSON' });
        const matchesOnlyField = checkField('Matches only', false, () => runSearch());
        const copyMark = el('span');
        const copyLabel = el('span', { 'aria-live': 'polite' });
        const copyButton = el('button', { type: 'button', class: 'tool' }, [copyMark, copyLabel]);
        const stepButton = (label, keys, iconName, step) => el('button', {
            type: 'button', class: 'tool', title: `${label} (${keys})`, 'aria-label': label, onclick: () => setCurrent(currentIndex + step),
        }, [icon(iconName, 16)]);
        const searchTools = el('div', { class: 'json-search', hidden: true }, [
            counter,
            stepButton('Previous match', 'Shift+Enter', 'chevronUp', -1),
            stepButton('Next match', 'Enter', 'chevronDown', 1),
            matchesOnlyField.node,
        ]);

        let tree = null;
        let matches = [];
        let currentIndex = -1;
        let currentText = '';
        let searchTimer = null;
        let loadId = 0;

        function resetCopyButton() {
            copyMark.replaceChildren(icon('copy', 16));
            copyLabel.textContent = 'Copy all';
        }
        resetCopyButton();

        function updateCounter() {
            const query = searchInput.value.trim();
            searchTools.hidden = !query;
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
            copyMark.replaceChildren(icon(ok ? 'check' : 'alert', 16));
            copyLabel.textContent = ok ? 'Copied' : 'Copy failed';
            setTimeout(resetCopyButton, FEEDBACK_MS);
        });

        async function onCopyPart(text, kind) {
            const ok = await copyText(text);
            const preview = text.length > 60 ? `${text.slice(0, 60)}…` : text;
            ui.toast(ok ? `${kind} copied: ${preview}` : 'Copy failed', ok);
        }

        async function load(entity) {
            const id = ++loadId;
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
                el('div', { class: 'json-bar' }, [
                    el('button', { type: 'button', class: 'tool json-back', title: 'Back to tools', 'aria-label': 'Back to tools', onclick: onBack }, [icon('arrowLeft', 18)]),
                    searchField(searchInput),
                    searchTools,
                ]),
                content,
                el('div', { class: 'json-actions' }, [
                    copyButton,
                    el('button', { type: 'button', class: 'tool', textContent: 'Expand all', onclick: () => tree?.setAllOpen(true) }),
                    el('button', { type: 'button', class: 'tool', textContent: 'Collapse all', onclick: () => tree?.setAllOpen(false) }),
                    el('span', { class: 'meta', textContent: 'Click copies a value or a path' }),
                ]),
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

    // Lets the user click a value on the page and lists the JSON fields that hold it.
    function createFieldPicker(host) {
        const POINTER_EVENTS = ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick'];
        const MAX_TEXT = 200;
        const outline = el('div', { class: 'pick-outline', hidden: true });
        const banner = el('div', { class: 'pick-banner', role: 'status', hidden: true });
        const result = el('div', { class: 'pick-result', role: 'dialog', 'aria-label': 'Field name', hidden: true });
        let entity = null;
        let active = false;
        let runId = 0;

        function textOf(node) {
            if (node.matches('input[type="password"]')) {
                return '';
            }
            if (node.matches('select')) {
                return cleanText(node.selectedOptions[0]?.textContent);
            }
            return cleanText(node.matches('input, textarea') ? node.value : node.innerText ?? node.textContent);
        }

        const parentOf = (node) => node.parentElement || node.getRootNode().host || null;

        // Icons and wrappers have no text of their own, so step outwards until there is some.
        function targetOf(event) {
            let node = event.composedPath().find((n) => n instanceof Element) || null;
            for (let step = 0; node && step < 4; step++, node = parentOf(node)) {
                const text = textOf(node);
                if (text) {
                    return text.length <= MAX_TEXT ? { node, text } : null;
                }
            }
            return null;
        }

        function labelOf(node) {
            const parts = [node.getAttribute('aria-label'), node.getAttribute('name'), ...[...(node.labels || [])].map((l) => l.textContent)];
            for (let step = 0, parent = parentOf(node); parent && step < 4; step++, parent = parentOf(parent)) {
                const text = cleanText(parent.innerText);
                if (text.length > MAX_TEXT) {
                    break;
                }
                parts.push(parent.getAttribute('aria-label'), text);
            }
            // In a table the label is the column heading.
            const cell = node.closest('td');
            parts.push(cell?.closest('table')?.tHead?.rows[0]?.cells[cell.cellIndex]?.textContent);
            return parts.filter(Boolean).join(' ');
        }

        const isOwn = (event) => event.composedPath().includes(host);

        function onMove(event) {
            const target = isOwn(event) ? null : targetOf(event);
            outline.hidden = !target;
            if (target) {
                const rect = target.node.getBoundingClientRect();
                Object.assign(outline.style, {
                    left: `${rect.left - 3}px`, top: `${rect.top - 3}px`, width: `${rect.width + 6}px`, height: `${rect.height + 6}px`,
                });
            }
        }

        // The page must not react to the click, otherwise picking a link would open it.
        function onPointer(event) {
            if (isOwn(event)) {
                return;
            }
            event.preventDefault();
            event.stopImmediatePropagation();
        }

        function onPointerUp(event) {
            if (isOwn(event)) {
                return;
            }
            onPointer(event);
            const target = targetOf(event);
            if (!target) {
                banner.textContent = 'No single value there. Click directly on a value, Esc cancels.';
                return;
            }
            const rect = target.node.getBoundingClientRect();
            const label = labelOf(target.node);
            // The browser sends the click after pointerup; keep blocking until it has passed.
            setTimeout(() => {
                if (active) {
                    stop();
                    show(target.text, label, rect);
                }
            }, 60);
        }

        function onKey(event) {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopImmediatePropagation();
                close();
            }
        }

        function onOutsideClick(event) {
            if (!isOwn(event)) {
                close();
            }
        }

        function stop() {
            active = false;
            outline.hidden = true;
            banner.hidden = true;
            document.documentElement.style.removeProperty('cursor');
            window.removeEventListener('pointermove', onMove, true);
            window.removeEventListener('pointerup', onPointerUp, true);
            POINTER_EVENTS.forEach((type) => window.removeEventListener(type, onPointer, true));
        }

        function close() {
            runId++;
            stop();
            result.hidden = true;
            window.removeEventListener('keydown', onKey, true);
            window.removeEventListener('pointerdown', onOutsideClick, true);
        }

        function start(record) {
            close();
            entity = record;
            active = true;
            banner.textContent = `Click a value of ${entityRef(entity)}. Esc cancels.`;
            banner.hidden = false;
            document.documentElement.style.setProperty('cursor', 'crosshair', 'important');
            window.addEventListener('pointermove', onMove, true);
            window.addEventListener('pointerup', onPointerUp, true);
            POINTER_EVENTS.forEach((type) => window.addEventListener(type, onPointer, true));
            window.addEventListener('keydown', onKey, true);
        }

        function createHit({ path, value }) {
            const hint = el('span', { class: 'hint', 'aria-live': 'polite', textContent: 'Copy' });
            const button = el('button', { type: 'button', class: 'pick-hit', title: path }, [
                el('span', { class: 'pick-path', textContent: path }),
                el('span', { class: 'pick-value', textContent: value === null ? 'null' : value === '' ? 'empty' : String(value) }),
                hint,
            ]);
            const feedback = withFeedback(button, () => {
                hint.textContent = 'Copy';
            });
            button.addEventListener('click', async () => {
                const ok = await copyText(path);
                feedback.show(ok, () => {
                    hint.textContent = ok ? 'Copied' : 'Failed';
                });
            });
            return button;
        }

        async function show(text, label, rect) {
            const id = ++runId;
            let content;
            try {
                const hits = findFields(await loadEntityJson(entity), text, label);
                content = hits.length
                    ? el('div', { class: 'pick-hits' }, hits.map(createHit))
                    : el('p', { class: 'meta', textContent: `Not found in the JSON of ${entityRef(entity)}. The value may be calculated or belong to another record.` });
            } catch (err) {
                content = el('p', { class: 'message', textContent: `The JSON could not be loaded. ${err.message}` });
            }
            if (id !== runId) {
                return;
            }
            const again = el('button', { type: 'button', class: 'btn', textContent: 'Pick another', onclick: () => start(entity) });
            result.replaceChildren(
                el('div', { class: 'pick-head' }, [
                    el('span', { class: 'pick-text', textContent: text, title: text }),
                    again,
                    el('button', { type: 'button', class: 'icon-btn', title: 'Close (Esc)', 'aria-label': 'Close', onclick: close }, [icon('x', 16)]),
                ]),
                content,
            );
            result.hidden = false;
            const { offsetWidth: width, offsetHeight: height } = result;
            const below = rect.bottom + 8;
            const top = below + height <= window.innerHeight - 12 ? below : rect.top - height - 8;
            result.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))}px`;
            result.style.top = `${Math.max(12, Math.min(top, window.innerHeight - height - 12))}px`;
            window.addEventListener('pointerdown', onOutsideClick, true);
            (result.querySelector('.pick-hit') || again).focus();
        }

        return { node: el('div', {}, [outline, banner, result]), start, close };
    }

    function createCockpit() {
        const host = el('div', { id: 'sales-cloud-cockpit' });
        const shadow = host.attachShadow({ mode: 'closed' });

        // --- Floating button ------------------------------------------------
        const fabIcon = el('span');
        const fabEnv = el('span', { class: 'env-label' });
        const fabRecord = el('span');
        const toggleKeys = SHORTCUTS.find((s) => s.action === 'toggle').keys;
        const fab = el('button', {
            type: 'button',
            class: 'fab',
            title: `${APP_NAME} (${toggleKeys})`,
            'aria-expanded': 'false',
            'aria-controls': 'scc-panel',
        }, [fabIcon, fabRecord, fabEnv]);

        const envStrip = el('div', { class: 'env-strip', hidden: true });
        const toastIcon = el('span');
        const toastText = el('span');
        const toast = el('div', { class: 'toast', role: 'status' }, [toastIcon, toastText]);

        // --- Panel ----------------------------------------------------------
        let activeView = 'tools';
        let panelOpen = false;
        const isVisible = (name) => () => panelOpen && activeView === name;

        const appName = el('span', { textContent: APP_NAME });
        const title = el('h2', { class: 'title' }, [appName, createHeaderCopy('copy-display-id', 'number', 18, (record) => record.displayId || shortId(record.id))]);
        const subtitle = el('div', { class: 'subtitle' });
        const recordType = el('span', { class: 'record-type' });
        // Always visible, in every view, so that IDs can be compared at a glance.
        const objectId = createHeaderCopy('copy-object-id', 'object-id', 16, (record) => record.id);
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
                el('div', { class: 'heading' }, [el('div', { class: 'headline' }, [title, subtitle]), el('div', { class: 'id-line' }, [recordType, objectId])]),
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
            picker.close();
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

        const picker = createFieldPicker(host);

        // --- Positioning & dragging -----------------------------------------
        const MARGIN = 12;
        const PANEL_WIDTH = 600;
        const PANEL_MAX_HEIGHT = 640;
        const MIN_WIDTH = 480;
        const MIN_HEIGHT = 320;
        const RESIZABLE_VIEWS = ['json'];
        let liveSize = null;
        let scale = 0;
        const scaled = (value) => Math.round(value * scale);
        const styleNode = el('style');

        function clampPosition(pos) {
            const width = fab.offsetWidth || scaled(44);
            const height = fab.offsetHeight || scaled(44);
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
            // The tabs are as high as their content; the JSON viewer uses the full height or a user-chosen size.
            const resizable = RESIZABLE_VIEWS.includes(activeView);
            const size = resizable ? (liveSize || settings.panelSize) : null;
            style.width = `${Math.min(size?.width ?? scaled(PANEL_WIDTH), availableWidth)}px`;
            const maxHeight = Math.max(available, 240);
            const height = Math.min(size?.height ?? scaled(PANEL_MAX_HEIGHT), maxHeight);
            style.maxHeight = `${height}px`;
            style.height = resizable ? `${height}px` : 'auto';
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
                width: Math.max(scaled(MIN_WIDTH), Math.round(resize.width + (resize.corner.includes('l') ? -dx : dx))),
                height: Math.max(scaled(MIN_HEIGHT), Math.round(resize.height + (resize.corner.includes('t') ? -dy : dy))),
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
            if (ok === undefined) {
                return;
            }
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
        ui.pickField = (entity) => {
            setOpen(false);
            picker.start(entity);
        };
        ui.showJson = (entity) => {
            showView('json');
            jsonView.load(entity);
        };

        // --- Reactive bits --------------------------------------------------
        subscribe(() => {
            const next = SIZES[settings.size] || SIZES[DEFAULT_SIZE];
            if (next === scale) {
                return;
            }
            scale = next;
            styleNode.textContent = scaledStyles(scale);
            applyFabPosition();
        });

        let fabText = '';
        subscribe(() => {
            const record = state.current;
            appName.hidden = Boolean(record);
            subtitle.textContent = record ? record.name || '' : 'No record detected';
            recordType.textContent = record ? typeLabel(record.type) : '';
            subtitle.title = subtitle.textContent;

            const env = ENVIRONMENTS[settings.environment] ? settings.environment : '';
            [fabEnv, envLabel].forEach((node) => applyEnvironment(node, env));
            envStrip.hidden = !env;
            envStrip.style.background = env ? ENVIRONMENTS[env].strip : '';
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
        shadow.append(styleNode, envStrip, panel, picker.node, toast, fab);
        document.body.appendChild(host);
        applyFabPosition();
        showView('tools');
    }

    // =====================================================================
    // Bootstrap
    // =====================================================================

    // Without a browser, the script only hands its field matching to the tests.
    if (typeof document === 'undefined') {
        module.exports = { findFields };
        return;
    }

    installInterceptors();
    watchResourceTimings();
    watchUrl();

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', createCockpit, { once: true });
    } else {
        createCockpit();
    }
})();
