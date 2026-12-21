// The stand-in CRM: a small single-page app that behaves like Sales Cloud Version 2 towards the
// cockpit. It changes the URL with pushState, loads records with fetch and sends real writes.
// `params`, `scenario` and `cockpit` come from the inline scripts in sales-cloud.html, `simulation` from simulator.js.

(function () {
    'use strict';

    const HOME_QUOTE = '3f2b8c14-7d5e-4a91-b6c0-91e4d27fa853';
    const USER_INITIALS = 'RS';

    // =====================================================================
    // HTML and formatting
    // =====================================================================

    class Markup {
        constructor(text) {
            this.text = text;
        }
    }

    const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const toHtml = (value) => {
        if (Array.isArray(value)) {
            return value.map(toHtml).join('');
        }
        if (value instanceof Markup) {
            return value.text;
        }
        return value === null || value === undefined || value === false ? '' : escapeHtml(value);
    };
    const html = (strings, ...values) => new Markup(strings.reduce((out, part, i) => out + toHtml(values[i - 1]) + part));

    const ICONS = {
        menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
        search: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
        filter: '<path d="M4 5h16l-6 7.5V19l-4-2v-4.5z"/>',
        star: '<path d="m12 4 2.4 5.1 5.6.7-4.1 3.9 1 5.6-4.9-2.7-4.9 2.7 1-5.6L4 9.8l5.6-.7z"/>',
        bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5h4"/>',
        headset: '<path d="M5 14v-2a7 7 0 0 1 14 0v2M5 13h2.5v5H5zM16.5 13H19v5h-2.5zM19 18c0 2-2 3-5 3"/>',
        grid: '<path d="M5 5h4v4H5zM15 5h4v4h-4zM5 15h4v4H5zM15 15h4v4h-4z"/>',
        home: '<path d="m4 11 8-7 8 7v9h-5.5v-6h-5v6H4z"/>',
        accounts: '<circle cx="12" cy="8" r="3.5"/><path d="M5.5 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2z"/>',
        contacts: '<path d="M4 5h16v14H4z"/><circle cx="12" cy="10.5" r="2"/><path d="M8.5 16a3.5 3.5 0 0 1 7 0"/>',
        leads: '<circle cx="12" cy="12" r="8.5"/><path d="M14.5 9.5c-.5-1-1.4-1.5-2.5-1.5-1.4 0-2.5.8-2.5 2s1 1.7 2.5 2 2.5.8 2.5 2-1.1 2-2.5 2c-1.2 0-2.1-.5-2.6-1.5M12 6.5V8m0 8v1.5"/>',
        opportunities: '<circle cx="12" cy="12" r="8.5"/><path d="m7.5 14.5 3-3 2 2 4-4.5M13.5 9h3v3"/>',
        salesQuotes: '<path d="M6 3.5h9l3.5 3.5v13.5H6zM15 3.5V7h3.5M9 11.5h6.5M9 14.5h6.5M9 17.5h3.5"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        refresh: '<path d="M19 12a7 7 0 1 1-2-5l2 2M19 4.5V9h-4.5"/>',
        more: '<path d="M6 12h.01M12 12h.01M18 12h.01" stroke-width="2.8"/>',
        down: '<path d="m7 10 5 5 5-5"/>',
        up: '<path d="m7 14 5-5 5 5"/>',
        left: '<path d="m14 7-5 5 5 5"/>',
        right: '<path d="m10 7 5 5-5 5"/>',
        sort: '<path d="m8.5 10 3.5-4 3.5 4zM8.5 14l3.5 4 3.5-4z"/>',
        trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 13h9.4l.8-13M10 10.5v6M14 10.5v6"/>',
        copy: '<path d="M9 8h10.5v12.5H9zM15 8V3.5H4.5V16H9"/>',
        edit: '<path d="m5 19 .8-3.8L16 5l3 3L8.8 18.2z"/>',
        close: '<path d="m6 6 12 12M18 6 6 18"/>',
        info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.5v.6"/>',
        success: '<circle cx="12" cy="12" r="8.5"/><path d="m8 12.5 2.8 2.8L16 9.5"/>',
        error: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v6M12 15.9v.6"/>',
        timeline: '<circle cx="15" cy="8" r="4.5"/><path d="M15 6v2.3l1.5 1M4 19l4-5 3 3 4-3"/>',
        money: '<path d="M3.5 7h17v10h-17z"/><circle cx="12" cy="12" r="2.3"/><path d="M6.5 9.5v5M17.5 9.5v5"/>',
        pricing: '<path d="M5 5h14v14H5z"/><path d="m8.5 12.5 2.5 2.5 4.5-5.5"/>',
        chart: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5V12h8.5M12 12v8.5"/>',
        task: '<path d="M6 5h12v15.5H6zM9.5 3.5h5V6.5h-5zM9 13l2 2 4-4.5"/>',
        appointment: '<path d="M4.5 6h15v14h-15zM4.5 10.5h15M8.5 3.5V8M15.5 3.5V8"/>',
        phone: '<path d="M6 4h3.5l1.5 4.5-2 1.5a10 10 0 0 0 5 5l1.5-2 4.5 1.5V18a2 2 0 0 1-2 2A14.5 14.5 0 0 1 4 6a2 2 0 0 1 2-2z"/>',
        mail: '<path d="M3.5 6h17v12h-17zM4 6.5l8 6.5 8-6.5"/>',
    };
    const icon = (name, size = 18) => new Markup(`<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`);

    // Codes such as IN_PROCESS are shown as "In Process".
    const humanize = (code) => String(code).toLowerCase().split('_').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
    const amount = (value) => value.toLocaleString(simulation.german ? 'de-DE' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const dayFormat = () => ({ day: '2-digit', month: simulation.german ? '2-digit' : 'short', year: 'numeric' });
    const dateLocale = () => (simulation.german ? 'de-DE' : 'en-GB');
    const isEmpty = (value) => value === null || value === undefined || value === '';

    const FORMATS = {
        text: String,
        code: humanize,
        // A plain date has no time zone; reading it as UTC keeps the day.
        date: (value) => new Date(value).toLocaleDateString(dateLocale(), { ...dayFormat(), timeZone: 'UTC' }),
        datetime: (value) => new Date(value).toLocaleString(dateLocale(), { ...dayFormat(), hour: '2-digit', minute: '2-digit' }),
        money: ({ content, currencyCode }) => `${amount(content)} ${currencyCode}`,
        percent: (value) => `${value} %`,
        bool: (value) => (value ? 'Yes' : 'No'),
    };

    const read = (record, path) => path.split('.').reduce((value, key) => value?.[key], record);
    const nameOf = (record) => record.name || record.formattedName || '';
    const initials = (name) => name.split(' ').map((word) => word[0]).slice(0, 2).join('').toUpperCase();

    // =====================================================================
    // Record types
    // =====================================================================

    const QUOTE_STATUSES = ['OPEN', 'IN_PROCESS', 'PENDING', 'WON', 'LOST', 'STOPPED'];
    const LEAD_STATUSES = ['OPEN', 'ACCEPTED', 'CONVERTED', 'DECLINED'];
    const SOURCES = ['TRADE_FAIR', 'CAMPAIGN', 'TELEPHONE_INQUIRY', 'EXTERNAL_PARTNER', 'WALK_IN', 'ROADSHOW'];
    const QUALIFICATIONS = ['COLD', 'WARM', 'HOT'];

    const field = (label, path, format = 'text', input = null) => ({ label, path, format, input });
    const column = (label, path, format = 'text') => ({ label, path, format });
    const ADMIN_FIELDS = [
        field('Created On', 'adminData.createdOn', 'datetime'),
        field('Created By', 'adminData.createdByName'),
        field('Updated On', 'adminData.updatedOn', 'datetime'),
        field('Updated By', 'adminData.updatedByName'),
    ];

    const TYPES = {
        salesQuotes: {
            service: 'sales-quote-service',
            route: 'salesquote',
            label: 'Sales Quote',
            plural: 'Sales Quotes',
            canCreate: true,
            statusLabel: 'Progress',
            statuses: QUOTE_STATUSES,
            path: ['OPEN', 'IN_PROCESS', 'PENDING', 'WON'],
            columns: [
                column('ID', 'displayId', 'link'), column('Name', 'name'), column('Document Type', 'documentType', 'code'),
                column('Progress', 'status', 'chip'), column('Account', 'account', 'ref'), column('Net Value', 'totalNetAmount', 'money'),
                column('Valid To', 'validTo', 'date'), column('Owner', 'owner', 'ref'),
            ],
            filters: [['Account', 'account.name'], ['Progress', 'status'], ['Document Type', 'documentType']],
            charts: [['Progress', 'status'], ['Account', 'account.name'], ['Owner', 'owner.name']],
            tiles: [
                [field('Valid To', 'validTo', 'date'), field('Requested Date', 'requestedDate', 'date')],
                [field('Owner', 'owner', 'ref'), field('Contact of Account', 'contact', 'ref')],
                [field('Ship-To', 'shipTo', 'ref'), field('Customer Reference', 'externalReference')],
            ],
            details: [
                field('Name', 'name', 'text', { type: 'text', required: true }),
                field('Document Type', 'documentType', 'code'),
                field('Status', 'status', 'code', { options: QUOTE_STATUSES }),
                field('Probability', 'probability', 'percent', { type: 'number', min: 0, max: 100 }),
                field('Valid From', 'validFrom', 'date', { type: 'date' }),
                field('Valid To', 'validTo', 'date', { type: 'date' }),
                field('Requested Date', 'requestedDate', 'date', { type: 'date' }),
                field('Customer Reference', 'externalReference', 'text', { type: 'text' }),
                field('Payment Terms', 'paymentTerms', 'code'),
                field('Incoterms', 'incoterms'),
                field('Blocked', 'isBlocked', 'bool'),
                field('Margin', 'marginPercent', 'percent'),
                field('Sales Organization', 'salesOrganization.name'),
                field('Distribution Channel', 'distributionChannel', 'code'),
                ...ADMIN_FIELDS,
            ],
            sections: ['products', 'details', 'pricing', 'parties', 'notes', 'activities', 'related'],
        },
        leads: {
            service: 'lead-service',
            route: 'lead',
            label: 'Lead',
            plural: 'Leads',
            canCreate: true,
            statusLabel: 'Status',
            statuses: LEAD_STATUSES,
            path: ['OPEN', 'ACCEPTED', 'CONVERTED'],
            columns: [
                column('Name', 'name', 'link'), column('Score', 'score', 'score'), column('ID', 'displayId'), column('Source', 'source', 'code'),
                column('Qualification', 'qualificationLevel', 'chip'), column('Contact', 'contact', 'ref'), column('Account', 'account', 'ref'),
                column('Status', 'status', 'chip'),
            ],
            filters: [['Account', 'account.name'], ['Source', 'source'], ['Qualification', 'qualificationLevel'], ['Status', 'status']],
            charts: [['Source', 'source'], ['Status', 'status'], ['Qualification', 'qualificationLevel']],
            tiles: [
                [field('Source', 'source', 'code'), field('Qualification', 'qualificationLevel', 'chip')],
                [field('Owner', 'owner', 'ref'), field('Created On', 'adminData.createdOn', 'date')],
            ],
            details: [
                field('Name', 'name', 'text', { type: 'text', required: true }),
                field('Status', 'status', 'code', { options: LEAD_STATUSES }),
                field('Qualification', 'qualificationLevel', 'code', { options: QUALIFICATIONS }),
                field('Source', 'source', 'code', { options: SOURCES }),
                field('Priority', 'priority', 'code', { options: ['LOW', 'NORMAL', 'HIGH'] }),
                field('Campaign', 'campaign', 'text', { type: 'text' }),
                field('Product Interest', 'productInterest', 'text', { type: 'text' }),
                field('Expected Revenue', 'expectedRevenue', 'money'),
                field('Start Date', 'startDate', 'date', { type: 'date' }),
                field('End Date', 'endDate', 'date', { type: 'date' }),
                field('Sales Organization', 'salesOrganization.name'),
                field('Distribution Channel', 'distributionChannel', 'code'),
                ...ADMIN_FIELDS,
            ],
            sections: ['activities', 'accountAndContact', 'details', 'notes', 'related'],
        },
        accounts: {
            service: 'account-service',
            route: 'account',
            label: 'Account',
            plural: 'Accounts',
            columns: [column('Account Name', 'formattedName', 'link'), column('Account ID', 'displayId'), column('Role', 'role', 'code'), column('City', 'city'), column('Status', 'status', 'chip')],
            filters: [['Industry', 'industry']],
            tiles: [[field('Role', 'role', 'code'), field('Industry', 'industry', 'code')], [field('Owner', 'owner', 'ref'), field('City', 'city')]],
            details: [
                field('Name', 'formattedName', 'text', { type: 'text', required: true }), field('Role', 'role', 'code'), field('Status', 'status', 'code'),
                field('Industry', 'industry', 'code'), field('City', 'city', 'text', { type: 'text' }), field('Country/Region', 'country'),
                field('Phone', 'phone', 'text', { type: 'text' }), field('E-Mail', 'email', 'text', { type: 'text' }), ...ADMIN_FIELDS,
            ],
            sections: ['details'],
        },
        contacts: {
            service: 'contact-service',
            route: 'contact',
            label: 'Contact',
            plural: 'Contacts',
            columns: [column('Name', 'formattedName', 'link'), column('Contact ID', 'displayId'), column('Account', 'account', 'ref'), column('Job Title', 'jobTitle'), column('Status', 'status', 'chip')],
            filters: [['Account', 'account.name']],
            tiles: [[field('Account', 'account', 'ref'), field('Job Title', 'jobTitle')]],
            details: [
                field('Name', 'formattedName', 'text', { type: 'text', required: true }), field('Job Title', 'jobTitle', 'text', { type: 'text' }), field('Department', 'department', 'code'),
                field('Phone', 'phone', 'text', { type: 'text' }), field('E-Mail', 'email', 'text', { type: 'text' }), ...ADMIN_FIELDS,
            ],
            sections: ['details'],
        },
        opportunities: {
            service: 'opportunity-service',
            route: 'opportunity',
            label: 'Opportunity',
            plural: 'Opportunities',
            columns: [column('Name', 'name', 'link'), column('ID', 'displayId'), column('Account', 'account', 'ref'), column('Status', 'status', 'chip'), column('Close Date', 'closeDate', 'date')],
            filters: [['Status', 'status']],
            tiles: [[field('Close Date', 'closeDate', 'date'), field('Expected Revenue', 'expectedRevenue', 'money')], [field('Owner', 'owner', 'ref'), field('Contact', 'contact', 'ref')]],
            details: [
                field('Name', 'name', 'text', { type: 'text', required: true }), field('Status', 'status', 'code'), field('Sales Phase', 'salesPhase', 'code'),
                field('Probability', 'probability', 'percent', { type: 'number', min: 0, max: 100 }), field('Close Date', 'closeDate', 'date', { type: 'date' }), ...ADMIN_FIELDS,
            ],
            sections: ['details'],
        },
    };
    // SAP documents "mdaccount" for accounts, the cockpit's default is "account".
    const ROUTE_ALIASES = { mdaccount: 'accounts' };
    const MENU = ['accounts', 'contacts', 'leads', 'opportunities', 'salesQuotes'];

    const typeOfRoute = (route) => Object.keys(TYPES).find((type) => TYPES[type].route === route) || ROUTE_ALIASES[route] || null;
    const detailUrl = (type, id) => `/go/detail/${TYPES[type].route}?nodeid=${id}`;
    const detailTab = (type, id) => ({ key: `${type}:${id}`, view: 'detail', type, id });
    const listUrl = (type) => `/go/list/${TYPES[type].route}`;

    // =====================================================================
    // API
    // =====================================================================

    // The cockpit listens to both techniques, so the preview can use either.
    function sendWithXhr(url, { method, headers, body }) {
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open(method, url);
            Object.entries(headers).forEach(([name, value]) => xhr.setRequestHeader(name, value));
            xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
            xhr.onerror = () => reject(new Error('The request failed'));
            xhr.send(body);
        });
    }

    async function sendWithFetch(url, options) {
        const response = await fetch(url, options);
        return { status: response.status, text: await response.text() };
    }

    async function api(method, type, id = null, body = null, query = '') {
        const send = simulation.transport === 'xhr' ? sendWithXhr : sendWithFetch;
        const { status, text } = await send(`/api/v1/${TYPES[type].service}/${type}${id ? `/${id}` : ''}${query ? `?${query}` : ''}`, {
            method,
            headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
            body: body ? JSON.stringify(body) : undefined,
        });
        const json = text ? JSON.parse(text) : null;
        if (status >= 400) {
            throw new Error(json?.error?.message || `HTTP ${status}`);
        }
        return json;
    }

    // =====================================================================
    // State
    // =====================================================================

    // Tabs: { key, view: 'home' | 'list' | 'detail', type, id, displayId, name, … }
    const HOME = { key: 'home', view: 'home' };
    const app = { tabs: [HOME], active: HOME, message: null, menuOpen: false, dropdown: null, dialog: null, sideCollapsed: false, busy: false };

    // The real app loses its tabs on a reload; keeping them here saves clicks while testing.
    function saveTabs() {
        const tabs = app.tabs.filter((tab) => tab !== HOME && !tab.error).map(({ key, view, type, id, displayId, name }) => ({ key, view, type, id, displayId, name }));
        sessionStorage.setItem('preview:tabs', JSON.stringify(tabs));
    }

    function restoreTabs() {
        if (params.has('state')) {
            return;
        }
        for (const tab of JSON.parse(sessionStorage.getItem('preview:tabs')) || []) {
            app.tabs.push(makeTab(tab));
        }
    }

    function makeTab(tab) {
        return tab.view === 'list'
            ? { records: null, search: '', filters: {}, sort: null, showCharts: true, ...tab }
            : { record: null, error: null, sideTab: 'overview', mainTab: 'general', collapsed: {}, draft: null, changes: null, showCompleted: false, ...tab };
    }

    function tabFor(tab) {
        const existing = app.tabs.find((t) => t.key === tab.key);
        if (existing) {
            return existing;
        }
        const created = makeTab(tab);
        app.tabs.push(created);
        return created;
    }

    // =====================================================================
    // Navigation
    // =====================================================================

    const urlOf = (tab) => (tab.view === 'home' ? '/go/home' : tab.view === 'list' ? listUrl(tab.type) : tab.id ? detailUrl(tab.type, tab.id) : null);

    async function resolve(url) {
        const { pathname, searchParams } = new URL(url, location.href);
        const [, view, route] = /^\/go\/(\w+)(?:\/(\w+))?/.exec(pathname) || [];
        const type = typeOfRoute(route);
        if (view === 'list' && type) {
            return { key: `list:${type}`, view, type };
        }
        if (view === 'detail') {
            // SAP documents ?id= and ?displayId=, the cockpit builds ?nodeid= and ?displayid=.
            const query = Object.fromEntries([...searchParams].map(([key, value]) => [key.toLowerCase(), value]));
            let id = (query.id || query.nodeid || '').toLowerCase();
            if (type && !id && query.displayid) {
                const found = await api('GET', type, null, null, `$filter=${encodeURIComponent(`displayId eq '${query.displayid}'`)}`).catch(() => null);
                id = found?.value[0]?.id;
            }
            return type && id
                ? detailTab(type, id)
                : { key: 'unknown', view, type, error: 'This record is not part of the made-up data.' };
        }
        if (view === 'home' || scenario === 'empty') {
            return HOME;
        }
        return detailTab('salesQuotes', HOME_QUOTE);
    }

    async function show(target) {
        app.active = target.view === 'home' ? HOME : tabFor(target);
        Object.assign(app, { message: null, menuOpen: false, dropdown: null, dialog: null });
        saveTabs();
        render();
        const { view, type, id } = app.active;
        dispatchEvent(new CustomEvent('preview:record', { detail: view === 'detail' && id ? { type, id } : null }));
        await loadTab(app.active);
    }

    async function navigate(url) {
        // Start pages such as "/" have no ID in the URL. Without one the cockpit could not tell
        // which record is open after a step back, so the current entry gets its full address first.
        const current = urlOf(app.active);
        if (current && current !== location.pathname + location.search) {
            history.replaceState(null, '', current);
        }
        if (url !== current) {
            history.pushState(null, '', url);
        }
        await show(await resolve(url));
    }

    async function loadTab(tab, { force = false } = {}) {
        if (tab.view === 'list' && (force || !tab.records)) {
            try {
                tab.records = (await api('GET', tab.type)).value;
                tab.error = null;
            } catch (error) {
                tab.error = `The list could not be loaded: ${error.message}`;
            }
            render();
        }
        if (tab.view === 'detail' && tab.id && (force || !tab.record)) {
            try {
                tab.record = (await api('GET', tab.type, tab.id)).value;
                Object.assign(tab, { error: null, changes: null, displayId: tab.record.displayId, name: nameOf(tab.record) });
                saveTabs();
                render();
                loadLinkedRecords(tab.record);
                if (tab.mainTab === 'changes' || tab.sideTab === 'timeline') {
                    await loadChanges(tab);
                }
            } catch (error) {
                tab.error = `The record could not be loaded: ${error.message}`;
                render();
            }
        }
    }

    // The real page also loads linked records. The cockpit must not mistake one of them for the open record.
    function loadLinkedRecords(record) {
        for (const [type, ref] of [['accounts', record.account], ['contacts', record.contact]]) {
            if (ref) {
                api('GET', type, ref.id).catch(() => {});
            }
        }
    }

    async function loadChanges(tab) {
        try {
            const response = await fetch(`/api/v1/change-history-service/changes?objectId=${tab.id}`);
            tab.changes = (await response.json()).value || [];
        } catch {
            tab.changes = [];
        }
        render();
    }

    function closeTab(tab) {
        const index = app.tabs.indexOf(tab);
        app.tabs.splice(index, 1);
        saveTabs();
        if (tab === app.active) {
            const next = app.tabs[index - 1] || HOME;
            return navigate(urlOf(next) || '/go/home');
        }
        return render();
    }

    // =====================================================================
    // Writes
    // =====================================================================

    // Runs one write at a time. Any failure ends as a message, so the page stays usable.
    async function write(description, run) {
        if (app.busy) {
            return false;
        }
        Object.assign(app, { busy: true, message: null, dropdown: null });
        render();
        try {
            await run();
            return true;
        } catch (error) {
            app.message = { kind: 'error', text: `${description} failed: ${error.message}` };
            return false;
        } finally {
            app.busy = false;
            render();
        }
    }

    function forgetList(type) {
        const list = app.tabs.find((tab) => tab.key === `list:${type}`);
        if (list) {
            list.records = null;
        }
    }

    const describe = (type, record) => `${TYPES[type].label} ${record.displayId || nameOf(record)}`;

    async function patchRecord(tab, body, done) {
        const ok = await write(`Saving ${describe(tab.type, tab.record)}`, async () => {
            if (simulation.sends === 'record') {
                await api('PUT', tab.type, tab.id, { ...tab.record, ...body });
            } else {
                await api('PATCH', tab.type, tab.id, body);
            }
            tab.draft = null;
            forgetList(tab.type);
            await loadTab(tab, { force: true });
        });
        if (ok && !tab.error) {
            app.message = { kind: 'success', text: done || `${describe(tab.type, tab.record)} has been saved` };
            render();
        }
    }

    async function deleteRecord(type, record) {
        const ok = await write(`Deleting ${describe(type, record)}`, () => api('DELETE', type, record.id));
        if (!ok) {
            return;
        }
        forgetList(type);
        const tab = app.tabs.find((t) => t.key === detailTab(type, record.id).key);
        if (tab) {
            app.tabs.splice(app.tabs.indexOf(tab), 1);
            saveTabs();
        }
        if (tab && tab === app.active) {
            // Replaced, because a step back would only lead to a record that is gone.
            history.replaceState(null, '', listUrl(type));
            await show({ key: `list:${type}`, view: 'list', type });
        } else {
            await loadTab(app.active);
        }
        app.message = { kind: 'success', text: `${describe(type, record)} has been deleted` };
        render();
    }

    async function createRecord(type, body) {
        let created = null;
        const ok = await write(`Creating a ${TYPES[type].label.toLowerCase()}`, async () => {
            created = (await api('POST', type, null, body)).value;
        });
        if (ok) {
            forgetList(type);
            await navigate(detailUrl(type, created.id));
            app.message = { kind: 'success', text: `${describe(type, created)} has been created` };
            render();
        }
        return ok;
    }

    function saveDraft(tab) {
        const body = {};
        for (const { path, label, input } of TYPES[tab.type].details) {
            if (!input || !(path in tab.draft)) {
                continue;
            }
            const text = tab.draft[path].trim();
            const invalid = input.required && !text ? `${label} is required`
                : input.type === 'number' && text && !(Number(text) >= input.min && Number(text) <= input.max) ? `${label} must be between ${input.min} and ${input.max}`
                    : null;
            if (invalid) {
                app.message = { kind: 'error', text: invalid };
                return render();
            }
            const value = text === '' ? null : input.type === 'number' ? Number(text) : text;
            if (value !== (tab.record[path] ?? null)) {
                body[path] = value;
            }
        }
        if (Object.keys(body).length === 0) {
            tab.draft = null;
            return render();
        }
        return patchRecord(tab, body);
    }

    // =====================================================================
    // Shared pieces
    // =====================================================================

    const CHIP_TONES = {
        IN_PROCESS: 'info', PENDING: 'warning', WON: 'success', LOST: 'error', STOPPED: 'error', DECLINED: 'error',
        ACCEPTED: 'info', CONVERTED: 'success', COMPLETED: 'success', ACTIVE: 'success', HOT: 'error', WARM: 'warning', COLD: 'info', VERY_LIKELY_TO_CONVERT: 'success',
    };
    const chip = (code) => html`<span class="chip ${CHIP_TONES[code] || ''}">${humanize(code)}</span>`;
    const score = (value) => html`<span class="score ${value > 74 ? 'high' : value > 50 ? 'medium' : 'low'}">${value}</span>`;
    const refLink = (type, ref) => html`<a href="${detailUrl(type, ref.id)}" data-nav>${ref.name}</a>`;
    // Employees have no page here, so only accounts and contacts become links.
    const REF_TYPES = { account: 'accounts', shipTo: 'accounts', contact: 'contacts' };

    function display(record, { path, format }) {
        const value = read(record, path);
        if (isEmpty(value)) {
            return '—';
        }
        switch (format) {
            case 'chip':
                return chip(value);
            case 'score':
                return score(value);
            case 'ref':
                return REF_TYPES[path] ? refLink(REF_TYPES[path], value) : value.name;
            default:
                return FORMATS[format](value);
        }
    }

    const button = (action, iconName, title, { arg = '', active = false } = {}) => html`
        <button type="button" class="icon-button${active ? ' active' : ''}" data-action="${action}" data-arg="${arg}" title="${title}" aria-label="${title}">${icon(iconName)}</button>`;

    function dropdown(name, label, entries, className = '') {
        const isOpen = app.dropdown === name;
        return html`<span class="dropdown ${className}">
            <button type="button" data-action="dropdown" data-arg="${name}" aria-expanded="${isOpen}" aria-label="${typeof label === 'string' ? label : 'More actions'}">${label}${typeof label === 'string' ? icon('down', 16) : ''}</button>
            ${isOpen && html`<span class="dropdown-menu" role="menu">${entries.map(([action, arg, text]) => html`<button type="button" role="menuitem" data-action="${action}" data-arg="${arg}">${text}</button>`)}</span>`}
        </span>`;
    }

    // =====================================================================
    // Shell: header, app tabs, navigation menu
    // =====================================================================

    const tabIcon = (tab) => icon(tab.view === 'home' ? 'home' : TYPES[tab.type]?.route ? tab.type : 'info', 16);

    function tabTitle(tab) {
        if (tab.view === 'home') {
            return html`<span class="app-tab-name">Home</span>`;
        }
        if (tab.view === 'list') {
            return html`<span class="app-tab-name">${TYPES[tab.type].plural}</span>`;
        }
        return html`<span class="app-tab-text">
            <span class="app-tab-type">${TYPES[tab.type]?.label || 'Record'}${tab.displayId ? ` | ${tab.displayId}` : ''}</span>
            <span class="app-tab-name">${tab.name || (tab.error ? 'Not found' : 'Loading…')}</span>
        </span>`;
    }

    const shell = () => html`
        <header class="shell">
            <button type="button" class="icon-button" data-action="menu" aria-expanded="${app.menuOpen}" title="Navigation menu" aria-label="Navigation menu">${icon('menu', 20)}</button>
            <span class="logo" aria-hidden="true"></span><span class="product">Sales Cloud</span>
            <form class="global-search" data-form="global-search">${icon('search')}<input id="global-search" name="text" placeholder="Search" aria-label="Search quotes and leads by ID or name" autocomplete="off"></form>
            <span class="shell-icons" title="Not part of the preview" aria-hidden="true">${['headset', 'star', 'bell', 'grid'].map((name) => icon(name))}</span>
            <span class="avatar user" title="Robin Sample">${USER_INITIALS}</span>
        </header>
        <div class="app-tabs" role="tablist" aria-label="Open records">
            ${app.tabs.map((tab) => html`
                <div class="app-tab${tab === app.active ? ' active' : ''}">
                    <button type="button" role="tab" aria-selected="${tab === app.active}" data-action="tab" data-arg="${tab.key}" title="${tab.name || ''}">${tabIcon(tab)}${tabTitle(tab)}</button>
                    ${tab !== HOME && html`<button type="button" class="app-tab-close" data-action="close-tab" data-arg="${tab.key}" title="Close" aria-label="Close tab">${icon('close', 14)}</button>`}
                </div>`)}
        </div>
        ${app.menuOpen && html`
            <div class="backdrop clear" data-action="menu"></div>
            <nav class="nav-menu" aria-label="Navigation menu">
                ${[['home', '/go/home', 'Home'], ...MENU.map((type) => [type, listUrl(type), TYPES[type].plural])].map(([name, url, label]) => html`
                    <a href="${url}" data-nav class="${urlOf(app.active) === url ? 'active' : ''}">${icon(name)}${label}</a>`)}
            </nav>`}`;

    const messageStrip = () => app.message && html`
        <div class="message ${app.message.kind}" role="${app.message.kind === 'error' ? 'alert' : 'status'}">
            ${icon(app.message.kind)}<span>${app.message.text}</span>${button('dismiss', 'close', 'Close message')}
        </div>`;

    // =====================================================================
    // Home and lists
    // =====================================================================

    const homeView = () => html`
        <main class="page" data-scroll="home">
            <h2 class="home-title">My Cards</h2>
            <div class="home-cards">
                <section class="card pins"><h3>Task Pins</h3><div>
                    ${['leads', 'salesQuotes'].map((type) => html`<button type="button" class="pin" data-action="create" data-arg="${type}">${icon(type)}Create ${TYPES[type].label}</button>`)}
                </div></section>
                <section class="card pins"><h3>Data Pins</h3><div>
                    ${MENU.map((type) => html`<a class="pin" href="${listUrl(type)}" data-nav>${icon(type)}All ${TYPES[type].plural}</a>`)}
                </div></section>
            </div>
        </main>`;

    const PALETTE = ['#0070f2', '#e76500', '#256f3a', '#a100c2', '#aa0808', '#556b82'];
    const plainValue = (record, path) => {
        const value = read(record, path);
        return typeof value === 'string' && /^[A-Z][A-Z_]+$/.test(value) ? humanize(value) : value;
    };

    function countBy(records, path) {
        const counts = new Map();
        for (const record of records) {
            const value = plainValue(record, path) ?? 'None';
            counts.set(value, (counts.get(value) || 0) + 1);
        }
        return [...counts].sort((a, b) => b[1] - a[1]);
    }

    function chartCard(records, [title, path]) {
        const counts = countBy(records, path);
        const total = records.length || 1;
        let offset = 0;
        const rings = counts.map(([, count], index) => {
            const share = (count / total) * 100;
            const ring = html`<circle r="15.9" cx="20" cy="20" pathLength="100" stroke="${PALETTE[index % PALETTE.length]}" stroke-dasharray="${Math.max(share - 1, 0.5)} 100" stroke-dashoffset="${-offset}"/>`;
            offset += share;
            return ring;
        });
        return html`<section class="card chart"><h3>${title}</h3><div>
            <svg viewBox="0 0 40 40" aria-hidden="true">${rings}</svg>
            <table><tbody>${counts.map(([label, count], index) => html`<tr><td><i style="background:${PALETTE[index % PALETTE.length]}"></i>${label}</td><td>${((count / total) * 100).toFixed(1)}%</td></tr>`)}</tbody></table>
        </div></section>`;
    }

    function visibleRecords(tab) {
        const search = tab.search.trim().toLowerCase();
        const records = tab.records.filter((record) => Object.entries(tab.filters).every(([path, value]) => !value || String(plainValue(record, path)) === value)
            && (!search || [record.displayId, nameOf(record), record.account?.name].some((text) => text?.toLowerCase().includes(search))));
        if (!tab.sort) {
            return records;
        }
        const keyOf = (record) => {
            const value = read(record, tab.sort.path);
            return value?.content ?? value?.name ?? value ?? '';
        };
        return records.sort((a, b) => (typeof keyOf(a) === 'number' ? keyOf(a) - keyOf(b) : String(keyOf(a)).localeCompare(String(keyOf(b)), 'en', { numeric: true })) * tab.sort.direction);
    }

    function listView(tab) {
        const type = TYPES[tab.type];
        if (!tab.records) {
            return html`<main class="page">${placeholder(tab)}</main>`;
        }
        const records = visibleRecords(tab);
        return html`<main class="page" data-scroll="${tab.key}">
            <div class="card filter-bar">
                <strong>${icon(tab.type)}All ${type.plural}</strong>
                ${type.filters.map(([label, path]) => html`<select id="filter-${path}" data-filter="${path}" aria-label="${label}" class="${tab.filters[path] ? 'set' : ''}">
                    <option value="">${label}</option>
                    ${countBy(tab.records, path).map(([value]) => html`<option${tab.filters[path] === value && new Markup(' selected')}>${value}</option>`)}
                </select>`)}
                ${type.charts && button('charts', 'chart', 'Show or hide the charts', { active: tab.showCharts })}
            </div>
            ${type.charts && tab.showCharts && html`<div class="charts">${type.charts.map((chart) => chartCard(records, chart))}</div>`}
            <section class="card list">
                <div class="list-head">
                    <h2>${type.plural} (${records.length})</h2>
                    <label class="list-search">${icon('search', 16)}<input id="list-search" value="${tab.search}" placeholder="Search" aria-label="Search in this list" autocomplete="off"></label>
                    ${type.canCreate && button('create', 'plus', `Create ${type.label}`, { arg: tab.type })}
                    ${button('refresh', 'refresh', 'Refresh')}
                </div>
                <div class="table-scroll"><table class="records">
                    <thead><tr>
                        ${type.columns.map(({ label, path }) => html`<th aria-sort="${tab.sort?.path !== path ? 'none' : tab.sort.direction > 0 ? 'ascending' : 'descending'}"><button type="button" data-action="sort" data-arg="${path}">${label}${icon(tab.sort?.path !== path ? 'sort' : tab.sort.direction > 0 ? 'up' : 'down', 14)}</button></th>`)}
                        ${type.canCreate && html`<th>Actions</th>`}
                    </tr></thead>
                    <tbody>${records.map((record) => html`<tr data-open="${record.id}">
                        ${type.columns.map((col) => html`<td>${col.format === 'link'
                            ? html`<a class="row-link" href="${detailUrl(tab.type, record.id)}" data-nav>${read(record, col.path)}</a>`
                            : display(record, col)}</td>`)}
                        ${type.canCreate && html`<td class="row-actions">${button('delete', 'trash', `Delete ${record.displayId}`, { arg: record.id })}${button('copy', 'copy', `Copy ${record.displayId}`, { arg: record.id })}</td>`}
                    </tr>`)}</tbody>
                </table></div>
                <p class="list-foot">${records.length ? `Showing 1 - ${records.length}` : 'No records found'}</p>
            </section>
        </main>`;
    }

    const placeholder = (tab) => html`<div class="card placeholder">${tab.error
        ? html`${icon('error', 28)}<p>${tab.error}</p>${tab.id || tab.view === 'list' ? html`<button type="button" class="btn" data-action="refresh">Try Again</button>` : ''}`
        : html`<p>Loading…</p>`}</div>`;

    // =====================================================================
    // Detail view
    // =====================================================================

    const daysUntil = (date) => Math.ceil((new Date(date) - Date.now()) / 864e5);

    function sideInsights(tab) {
        const { record } = tab;
        if (tab.type === 'salesQuotes') {
            return html`<h3>Insights</h3><div class="side-pair">
                <div><span>Days to Validity End</span><b>${isEmpty(record.validTo) ? '—' : daysUntil(record.validTo)}</b></div>
                <div><span>Days to Requested Date</span><b>${isEmpty(record.requestedDate) ? '—' : daysUntil(record.requestedDate)}</b></div>
            </div>`;
        }
        if (tab.type !== 'leads') {
            return '';
        }
        const factors = (title, list) => list.length > 0 && html`<h4>${title}</h4><ul class="factors">${list.map(({ text, isPositive }) => html`<li class="${isPositive ? 'positive' : 'negative'}">${icon(isPositive ? 'up' : 'down', 16)}<span>${text}</span></li>`)}</ul>`;
        const { conversionLikelihood, dynamicKeyFactors, staticKeyFactors } = record.insight;
        return html`<h3>Insight</h3>${chip(conversionLikelihood)}${factors('Dynamic Key Factors', dynamicKeyFactors)}${factors('Static Key Factors', staticKeyFactors)}`;
    }

    function changeText({ field: name, oldValue, newValue }) {
        const label = humanize(name.replace(/([a-z0-9])([A-Z])/g, '$1_$2'));
        const text = (value) => (isEmpty(value) ? '—' : typeof value === 'object' ? (Array.isArray(value) ? `${value.length} entries` : JSON.stringify(value)) : /^[A-Z][A-Z_]+$/.test(value) ? humanize(value) : value);
        return { label, from: text(oldValue), to: text(newValue) };
    }

    function timeline(tab) {
        if (!tab.changes) {
            return html`<p>Loading…</p>`;
        }
        return html`<ol class="timeline">
            ${tab.changes.map((change) => {
                const { label, to } = changeText(change);
                return html`<li><b>${label} changed to ${to}</b><span>${FORMATS.datetime(change.changedOn)}, ${change.changedByName}</span></li>`;
            })}
            <li><b>${TYPES[tab.type].label} created</b><span>${FORMATS.datetime(tab.record.adminData.createdOn)}, ${tab.record.adminData.createdByName}</span></li>
        </ol>`;
    }

    function sidePanel(tab) {
        const type = TYPES[tab.type];
        const { record } = tab;
        const more = [['edit', '', 'Edit'], ...(type.canCreate ? [['copy', record.id, 'Copy']] : []), ['delete', record.id, 'Delete']];
        return html`<aside class="side" data-scroll="side:${tab.key}">
            <div class="side-tools">
                <span class="side-type">${type.label}</span>
                ${type.statuses && dropdown('status', `Set ${type.statusLabel}`, type.statuses.filter((status) => status !== record.status).map((status) => ['set-status', status, humanize(status)]), 'set-status')}
                ${button('refresh', 'refresh', 'Refresh')}
                ${dropdown('more', icon('more'), more, 'align-end')}
            </div>
            <div class="side-head">
                <span class="side-icon">${icon(tab.type, 24)}</span>
                <div>
                    <h1>${nameOf(record)}</h1>
                    <p><span>${record.displayId}</span>${record.status && html` <span class="dot">•</span> ${chip(record.status)}`}</p>
                    ${record.account && html`<p class="side-account">${refLink('accounts', record.account)}</p>`}
                    ${record.documentType && html`<p class="muted">${humanize(record.documentType)}</p>`}
                </div>
                ${!isEmpty(record.score) && score(record.score)}
            </div>
            <div class="tabs dark" role="tablist">
                ${[['overview', 'info', 'Overview'], ['timeline', 'timeline', 'Timeline']].map(([name, iconName, label]) => html`
                    <button type="button" role="tab" aria-selected="${tab.sideTab === name}" data-action="side-tab" data-arg="${name}">${icon(iconName)}${label}</button>`)}
            </div>
            ${tab.sideTab === 'timeline' ? timeline(tab) : html`
                ${type.tiles.map((pair) => html`<div class="tile">${pair.map((f) => html`<div><span class="tile-value">${display(record, f)}</span><span class="tile-label">${f.label}</span></div>`)}</div>`)}
                ${sideInsights(tab)}`}
        </aside>`;
    }

    function progressPath(tab) {
        const { path } = TYPES[tab.type];
        if (!path) {
            return '';
        }
        // Lost, stopped and declined records end the path instead of the regular last step.
        const { status } = tab.record;
        const steps = path.includes(status) ? path : [...path.slice(0, -1), status];
        const current = steps.indexOf(status);
        return html`<ol class="path" aria-label="${TYPES[tab.type].statusLabel}">${steps.map((step, index) => html`
            <li class="${index < current ? 'done' : index === current ? 'current' : ''}"${index === current && new Markup(' aria-current="step"')}>${humanize(step)}</li>`)}</ol>`;
    }

    const keyCards = ({ record }) => html`<div class="card key-cards">
        <div>${icon('accounts', 22)}<p><span>Account</span><b>${record.account ? refLink('accounts', record.account) : '—'}</b></p></div>
        <div>${icon('money', 22)}<p><span>Net Value</span><b>${FORMATS.money(record.totalNetAmount)}</b></p></div>
        <div>${icon('money', 22)}<p><span>Gross Value</span><b>${FORMATS.money(record.totalGrossAmount)}</b></p></div>
        <div>${icon('pricing', 22)}<p><span>Pricing Status</span><b class="${record.pricingStatus === 'CALCULATED_SUCCESSFULLY' ? 'positive' : ''}">${humanize(record.pricingStatus)}</b></p></div>
    </div>`;

    function detailField(tab, { label, path, format, input }) {
        if (!tab.draft || !input) {
            return html`<div class="field"><span class="field-label">${label}</span><span class="field-value">${display(tab.record, { path, format })}${input && !tab.draft && html`<button type="button" class="field-edit" data-action="edit" data-arg="${path}" title="Edit ${label}" aria-label="Edit ${label}">${icon('edit', 14)}</button>`}</span></div>`;
        }
        const value = tab.draft[path];
        return html`<div class="field"><label class="field-label" for="edit-${path}">${label}${input.required && html`<em>*</em>`}</label>${input.options
            ? html`<select id="edit-${path}" data-draft="${path}">${input.options.map((option) => html`<option value="${option}"${option === value && new Markup(' selected')}>${humanize(option)}</option>`)}</select>`
            : html`<input id="edit-${path}" data-draft="${path}" type="${input.type}" value="${value}"${input.type === 'number' && html` min="${input.min}" max="${input.max}"`}>`}</div>`;
    }

    const ACTIVITY_ICONS = { TASK: 'task', APPOINTMENT: 'appointment', PHONE_CALL: 'phone' };
    const nothing = (text) => html`<div class="card empty">${text}</div>`;
    const currencyOf = (record) => record.totalNetAmount.currencyCode;

    const SECTIONS = {
        details: (tab) => ({
            title: 'Details',
            tools: !tab.draft && html`<button type="button" class="link-button" data-action="edit" data-arg="">${icon('edit', 16)}Edit</button>`,
            body: html`<div class="card fields">${TYPES[tab.type].details.map((f) => detailField(tab, f))}</div>`,
        }),
        products: ({ record }) => ({
            title: `Products (${record.items.length})`,
            body: record.items.length ? html`<div class="card table-scroll"><table class="records">
                <thead><tr><th>Item</th><th>Product ID</th><th>Description</th><th class="number">Quantity</th><th class="number">Net Price</th><th class="number">Net Value</th></tr></thead>
                <tbody>${record.items.map((item) => html`<tr><td>${item.lineNumber}</td><td><b>${item.product}</b></td><td>${item.description}</td><td class="number">${item.quantity}</td><td class="number">${amount(item.netPrice)} ${currencyOf(record)}</td><td class="number">${amount(item.netAmount)} ${currencyOf(record)}</td></tr>`)}</tbody>
            </table></div>` : nothing('No products added'),
        }),
        pricing: ({ record }) => ({
            title: 'Pricing',
            body: html`<div class="card table-scroll"><table class="records">
                <thead><tr><th>Price Component</th><th class="number">Rate</th><th class="number">Amount</th></tr></thead>
                <tbody>${record.priceComponents.map(({ type, rate, amount: value }) => html`<tr><td>${humanize(type)}</td><td class="number">${isEmpty(rate) ? '—' : `${rate} %`}</td><td class="number">${amount(value)} ${currencyOf(record)}</td></tr>`)}</tbody>
                <tfoot>
                    <tr><td>Total Net Amount</td><td></td><td class="number">${FORMATS.money(record.totalNetAmount)}</td></tr>
                    <tr><td>Total Tax Amount</td><td></td><td class="number">${FORMATS.money(record.totalTaxAmount)}</td></tr>
                    <tr><td>Total Gross Amount</td><td></td><td class="number">${FORMATS.money(record.totalGrossAmount)}</td></tr>
                </tfoot>
            </table></div>`,
        }),
        parties: ({ record }) => ({
            title: `Involved Parties (${record.parties.length})`,
            body: record.parties.length ? html`<div class="card table-scroll"><table class="records">
                <thead><tr><th>Role</th><th>Name</th><th>ID</th><th>Main</th></tr></thead>
                <tbody>${record.parties.map((p) => html`<tr><td>${humanize(p.role)}</td><td><b>${p.partyName}</b></td><td>${p.partyDisplayId}</td><td>${FORMATS.bool(p.isMain)}</td></tr>`)}</tbody>
            </table></div>` : nothing('No parties assigned'),
        }),
        notes: (tab) => ({
            title: `Notes (${tab.record.notes.length})`,
            body: html`${tab.record.notes.map((n) => html`<div class="card note"><p>${n.text}</p><span class="muted">${n.createdByName}, ${FORMATS.datetime(n.createdOn)}</span></div>`)}
                <form class="card note-form" data-form="note"><input id="new-note" name="text" placeholder="Add New Note" aria-label="New note" autocomplete="off"><button class="link-button">Add</button></form>`,
        }),
        activities: (tab) => {
            const { activities } = tab.record;
            const completed = activities.filter(({ status }) => status === 'COMPLETED').length;
            const shown = activities.filter(({ status }) => tab.showCompleted || status !== 'COMPLETED');
            return {
                title: `${tab.type === 'leads' ? 'Planned' : 'Activities'} (${activities.length - completed})`,
                tools: html`<label class="check"><input type="checkbox" id="show-completed"${tab.showCompleted && new Markup(' checked')}>Show Completed (${completed})</label>`,
                body: shown.length ? shown.map((a) => html`<div class="card activity"><span class="round">${icon(ACTIVITY_ICONS[a.type])}</span><div><b>${a.subject}</b><p><span>${humanize(a.type)}</span> <span class="dot">•</span> <span>${humanize(a.status)}</span> <span class="dot">•</span> <span>${FORMATS.date(a.dueOn)}</span></p></div></div>`) : nothing('Looks like you don\'t have any upcoming activities'),
            };
        },
        accountAndContact: ({ record }) => ({
            title: 'Account and Contact',
            body: html`<div class="pair">${[['accounts', record.account], ['contacts', record.contact]].map(([type, ref]) => (ref ? html`<div class="card person">
                <span class="avatar">${type === 'accounts' ? icon('accounts') : initials(ref.name)}</span><div><b>${refLink(type, ref)}</b><p class="muted">${ref.displayId}</p></div>
            </div>` : nothing(`No ${TYPES[type].label.toLowerCase()} assigned`)))}</div>`,
        }),
        related: ({ record }) => ({
            title: `Related Entities (${record.relatedEntities.length})`,
            body: record.relatedEntities.length ? html`<div class="pair">${record.relatedEntities.map((entity) => html`<div class="card activity">
                <span class="round">${icon(entity.type)}</span><div><b>${refLink(entity.type, entity)}</b><p><span>${entity.displayId}</span> <span class="dot">•</span> ${chip(entity.status)}</p><p class="muted"><span>${humanize(entity.relation)}</span> <span class="dot">•</span> <span>${TYPES[entity.type].label}</span></p></div>
            </div>`)}</div>` : nothing('No related entities'),
        }),
    };

    function section(tab, name) {
        const { title, tools, body } = SECTIONS[name](tab);
        const isCollapsed = tab.collapsed[name];
        return html`<section class="section" id="section-${name}">
            <div class="section-head"><h2>${title}</h2>${tools}${button('collapse', isCollapsed ? 'down' : 'up', isCollapsed ? 'Expand' : 'Collapse', { arg: name })}</div>
            ${!isCollapsed && body}
        </section>`;
    }

    const changesTable = (tab) => (tab.changes ? html`<div class="card table-scroll changes"><table class="records">
        <thead><tr><th>Changed On</th><th>Changed By</th><th>Field</th><th>Old Value</th><th>New Value</th></tr></thead>
        <tbody>${tab.changes.map((change) => {
            const { label, from, to } = changeText(change);
            return html`<tr><td>${FORMATS.datetime(change.changedOn)}</td><td>${change.changedByName}</td><td>${label}</td><td>${from}</td><td>${to}</td></tr>`;
        })}</tbody>
    </table>${tab.changes.length === 0 && html`<p class="list-foot">No changes yet</p>`}</div>` : placeholder({}));

    function detailView(tab) {
        if (tab.error || !tab.record) {
            return html`<main class="page">${placeholder(tab)}</main>`;
        }
        return html`<div class="detail${app.sideCollapsed ? ' side-collapsed' : ''}">
            ${!app.sideCollapsed && sidePanel(tab)}
            <button type="button" class="side-toggle" data-action="side-toggle" title="${app.sideCollapsed ? 'Show' : 'Hide'} side panel" aria-label="${app.sideCollapsed ? 'Show' : 'Hide'} side panel">${icon(app.sideCollapsed ? 'right' : 'left', 16)}</button>
            <div class="detail-main">
                <main class="detail-scroll" data-scroll="main:${tab.key}">
                    ${progressPath(tab)}
                    ${tab.type === 'salesQuotes' && keyCards(tab)}
                    <div class="tabs" role="tablist">
                        ${[['general', 'General'], ['changes', tab.type === 'leads' ? 'Change History' : 'Changes']].map(([name, label]) => html`<button type="button" role="tab" aria-selected="${tab.mainTab === name}" data-action="main-tab" data-arg="${name}">${label}</button>`)}
                        ${tab.type === 'leads' && tab.record.status !== 'CONVERTED' && html`<button type="button" class="btn convert" data-action="set-status" data-arg="CONVERTED">Convert to Opportunity</button>`}
                    </div>
                    ${tab.mainTab === 'changes' ? changesTable(tab) : TYPES[tab.type].sections.map((name) => section(tab, name))}
                </main>
                ${tab.draft && html`<footer class="edit-bar">
                    <button type="button" class="btn primary" data-action="save">${app.busy ? 'Saving…' : 'Save'}</button>
                    <button type="button" class="btn" data-action="cancel-edit">Cancel</button>
                </footer>`}
            </div>
        </div>`;
    }

    // =====================================================================
    // Dialogs
    // =====================================================================

    // Plain elements instead of <dialog>: a modal one would block the cockpit, which may ask its
    // own question while a create request is waiting.
    function dialogView() {
        const { dialog } = app;
        if (!dialog) {
            return '';
        }
        if (dialog.kind === 'delete') {
            return html`<div class="backdrop"><div class="dialog" role="alertdialog" aria-labelledby="dialog-title">
                <h2 id="dialog-title">Delete ${TYPES[dialog.type].label}</h2>
                <p>Do you want to delete ${describe(dialog.type, dialog.record)} – ${nameOf(dialog.record)}?</p>
                <div class="dialog-foot"><button type="button" class="btn primary" id="dialog-focus" data-action="confirm-delete">Delete</button><button type="button" class="btn" data-action="close-dialog">Cancel</button></div>
            </div></div>`;
        }
        const type = TYPES[dialog.type];
        return html`<div class="backdrop"><form class="dialog" role="dialog" aria-labelledby="dialog-title" data-form="create">
            <h2 id="dialog-title">Create ${type.label}</h2>
            ${app.message?.kind === 'error' && html`<p class="dialog-error" role="alert">${app.message.text}</p>`}
            <label class="field"><span class="field-label">Name<em>*</em></span><input name="name" id="dialog-focus" value="${dialog.values.name}" required autocomplete="off"></label>
            <label class="field"><span class="field-label">Account<em>*</em></span><select name="account" required>${dialog.accounts.map((a) => html`<option value="${a.id}"${a.id === dialog.values.account && new Markup(' selected')}>${a.formattedName}</option>`)}</select></label>
            ${dialog.type === 'leads'
                ? html`<label class="field"><span class="field-label">Source</span><select name="source">${SOURCES.map((s) => html`<option value="${s}"${s === dialog.values.source && new Markup(' selected')}>${humanize(s)}</option>`)}</select></label>`
                : html`<label class="field"><span class="field-label">Valid To</span><input type="date" name="validTo" value="${dialog.values.validTo}"></label>`}
            <div class="dialog-foot"><button class="btn primary">${app.busy ? 'Creating…' : 'Create'}</button><button type="button" class="btn" data-action="close-dialog">Cancel</button></div>
        </form></div>`;
    }

    async function openCreateDialog(type) {
        try {
            const accounts = (await api('GET', 'accounts')).value;
            app.dialog = { kind: 'create', type, accounts, values: { name: '', account: accounts[0]?.id, source: SOURCES[0], validTo: '2027-01-31' } };
            app.message = null;
        } catch (error) {
            app.message = { kind: 'error', text: `The accounts could not be loaded: ${error.message}` };
        }
        render();
        document.getElementById('dialog-focus')?.focus();
    }

    async function submitCreate(values) {
        const { dialog } = app;
        dialog.values = values;
        const { id, displayId, formattedName: name } = dialog.accounts.find((a) => a.id === values.account);
        const account = { id, displayId, name };
        const body = dialog.type === 'leads'
            ? { name: values.name, account, source: values.source }
            : { name: values.name, account, shipTo: account, validTo: values.validTo || null };
        // On success the page moves on to the new record and the dialog closes.
        await createRecord(dialog.type, body);
    }

    // =====================================================================
    // Rendering and events
    // =====================================================================

    const root = document.getElementById('app');

    function render() {
        // The whole page is drawn again, so scroll positions and the text cursor are carried over.
        const scrolls = new Map([...root.querySelectorAll('[data-scroll]')].map((node) => [node.dataset.scroll, node.scrollTop]));
        const focused = root.contains(document.activeElement) ? document.activeElement : null;
        const focus = focused?.id && { id: focused.id, value: focused.value, start: focused.type === 'text' ? focused.selectionStart : null };
        const { active } = app;
        const view = active.view === 'home' ? homeView() : active.view === 'list' ? listView(active) : detailView(active);
        root.innerHTML = html`${shell()}${messageStrip()}${view}${dialogView()}`.text;
        root.toggleAttribute('data-busy', app.busy);
        for (const node of root.querySelectorAll('[data-scroll]')) {
            node.scrollTop = scrolls.get(node.dataset.scroll) || 0;
        }
        const target = focus && document.getElementById(focus.id);
        if (target) {
            target.focus({ preventScroll: true });
            if (focus.start !== null) {
                target.setSelectionRange(focus.start, focus.start);
            }
        }
        document.title = active.view === 'home' ? 'Home - Preview' : `${active.name || TYPES[active.type]?.plural || 'Record'} - Preview`;
    }

    function startEdit(tab, path) {
        tab.draft = Object.fromEntries(TYPES[tab.type].details.filter((f) => f.input).map((f) => [f.path, String(tab.record[f.path] ?? '')]));
        Object.assign(tab, { mainTab: 'general', collapsed: { ...tab.collapsed, details: false } });
        app.dropdown = null;
        render();
        if (!path) {
            document.getElementById('section-details').scrollIntoView();
        }
        root.querySelector(path ? `[data-draft="${path}"]` : '[data-draft]').focus({ preventScroll: true });
    }

    const recordById = (id) => (app.active.record?.id === id ? app.active.record : app.active.records?.find((record) => record.id === id));

    // Each action gets the open tab and the button's data-arg.
    const ACTIONS = {
        menu: () => Object.assign(app, { menuOpen: !app.menuOpen }),
        dismiss: () => Object.assign(app, { message: null }),
        dropdown: (tab, name) => Object.assign(app, { dropdown: app.dropdown === name ? null : name }),
        tab: (tab, key) => navigate(urlOf(app.tabs.find((t) => t.key === key)) || location.href),
        'close-tab': (tab, key) => closeTab(app.tabs.find((t) => t.key === key)),
        'side-tab': (tab, name) => {
            tab.sideTab = name;
            return name === 'timeline' && !tab.changes ? loadChanges(tab) : null;
        },
        'main-tab': (tab, name) => {
            tab.mainTab = name;
            return name === 'changes' && !tab.changes ? loadChanges(tab) : null;
        },
        'side-toggle': () => Object.assign(app, { sideCollapsed: !app.sideCollapsed }),
        collapse: (tab, name) => Object.assign(tab.collapsed, { [name]: !tab.collapsed[name] }),
        charts: (tab) => Object.assign(tab, { showCharts: !tab.showCharts }),
        sort: (tab, path) => Object.assign(tab, { sort: { path, direction: tab.sort?.path === path ? -tab.sort.direction : 1 } }),
        refresh: (tab) => loadTab(tab, { force: true }),
        edit: (tab, path) => startEdit(tab, path),
        'cancel-edit': (tab) => {
            tab.draft = null;
            app.message = null;
        },
        save: (tab) => saveDraft(tab),
        'set-status': (tab, status) => patchRecord(tab, { status }, `${TYPES[tab.type].statusLabel} has been set to ${humanize(status)}`),
        create: (tab, type) => openCreateDialog(type),
        copy: (tab, id) => {
            const { name, ...record } = recordById(id);
            return createRecord(tab.type, { ...record, name: `Copy of ${name}`, status: 'OPEN' });
        },
        delete: (tab, id) => {
            Object.assign(app, { dropdown: null, dialog: { kind: 'delete', type: tab.type, record: recordById(id) } });
            render();
            document.getElementById('dialog-focus').focus();
        },
        'confirm-delete': () => {
            const { type, record } = app.dialog;
            app.dialog = null;
            return deleteRecord(type, record);
        },
        'close-dialog': () => Object.assign(app, { dialog: null, message: null }),
    };

    root.addEventListener('click', (event) => {
        const link = event.target.closest('a[data-nav]');
        if (link) {
            // Ctrl/Cmd+click opens a new browser tab as usual.
            if (!event.metaKey && !event.ctrlKey && !event.shiftKey) {
                event.preventDefault();
                navigate(link.getAttribute('href'));
            }
            return;
        }
        const node = event.target.closest('[data-action]');
        if (node) {
            if (!app.busy) {
                ACTIONS[node.dataset.action](app.active, node.dataset.arg);
                render();
            }
            return;
        }
        if (app.dropdown) {
            app.dropdown = null;
            render();
        }
        const row = event.target.closest('[data-open]');
        if (row && !getSelection().toString()) {
            navigate(detailUrl(app.active.type, row.dataset.open));
        }
    });

    root.addEventListener('input', ({ target }) => {
        const tab = app.active;
        if (target.dataset.draft && tab.draft) {
            tab.draft[target.dataset.draft] = target.value;
        } else if (target.dataset.filter) {
            tab.filters[target.dataset.filter] = target.value;
            render();
        } else if (target.id === 'list-search') {
            tab.search = target.value;
            render();
        } else if (target.id === 'show-completed') {
            tab.showCompleted = target.checked;
            render();
        }
    });

    async function globalSearch(text) {
        const query = text.trim().toLowerCase();
        for (const type of query ? ['salesQuotes', 'leads'] : []) {
            const { value } = await api('GET', type).catch(() => ({ value: [] }));
            const hit = value.find((record) => record.displayId === query) || value.find((record) => nameOf(record).toLowerCase().includes(query));
            if (hit) {
                return navigate(detailUrl(type, hit.id));
            }
        }
        app.message = { kind: 'error', text: `No quote or lead found for "${text}"` };
        return render();
    }

    root.addEventListener('submit', (event) => {
        event.preventDefault();
        if (app.busy) {
            return;
        }
        const values = Object.fromEntries(new FormData(event.target));
        const form = event.target.dataset.form;
        if (form === 'create') {
            submitCreate(values);
        } else if (form === 'global-search') {
            globalSearch(values.text);
        } else if (form === 'note' && values.text.trim()) {
            const { record } = app.active;
            const note = { text: values.text.trim(), createdOn: new Date().toISOString(), createdByName: 'Robin Sample' };
            patchRecord(app.active, { notes: [...record.notes, note] }, 'The note has been added');
        }
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && (app.dialog || app.dropdown || app.menuOpen)) {
            Object.assign(app, { dialog: null, dropdown: null, menuOpen: false });
            render();
        }
    });

    addEventListener('preview:simulation', () => render());
    addEventListener('popstate', async () => show(await resolve(location.href)));

    // =====================================================================
    // Start
    // =====================================================================

    const lastView = sessionStorage.getItem('preview:view');
    const openOnLoad = localStorage.getItem('preview:open') === 'yes';
    const view = params.get('view') || (lastView && lastView !== 'closed' ? lastView : openOnLoad && 'tools') || 'closed';

    addEventListener('load', async () => {
        restoreTabs();
        // The JSON needs a loaded record, so its view opens in a second step.
        showCockpit(view === 'json' ? 'tools' : view);
        await show(await resolve(location.href));
        if (view === 'json' && scenario !== 'empty') {
            setTimeout(() => showCockpit('json'), 50);
        }
    });
})();
