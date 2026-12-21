// The preview's own controls: which record, which environment, which view of the cockpit, and what should go wrong.
// The simulation lives in a cookie, so the server also applies it to requests the cockpit sends itself.
// `params`, `ui` and `exampleHistory` come from the inline scripts in sales-cloud.html.

(function () {
    'use strict';

    const NORMAL = {
        loading: '',
        loadingDelay: '',
        saving: '',
        savingDelay: '',
        sends: 'changes',
        answer: 'record',
        transport: 'fetch',
        longName: false,
        noDisplayId: false,
        noNames: false,
        large: false,
        german: false,
    };
    // These change what is loaded, so the page starts again; the others apply to the next click.
    const NEEDS_RELOAD = ['loading', 'loadingDelay', 'longName', 'noDisplayId', 'noNames', 'large'];
    const ENVIRONMENTS = ['', 'DEV', 'TEST', 'QA', 'PROD'];
    const VIEWS = { closed: 'Closed', tools: 'Tools', history: 'History', settings: 'Settings', emptyHistory: 'Empty history', json: 'JSON' };

    const RECORDS = [
        { type: 'salesQuotes', label: 'Quote', note: '10482, Pump station retrofit, phase 2', url: '/go/detail/salesquote?nodeid=3f2b8c14-7d5e-4a91-b6c0-91e4d27fa853' },
        { type: 'leads', label: 'Lead', note: '5031, Leak detection for the district network', url: '/go/detail/lead?nodeid=7be2d6f0-35a8-4c17-9d42-c80f1e6a9b53' },
        { type: 'opportunities', label: 'Opportunity', note: '7731, Service contract renewal', url: '/go/detail/opportunity?nodeid=6c0e91b2-4f3a-4d78-9a25-e7b1f8034c6d' },
        { type: 'accounts', label: 'Account', note: '1000234, Example Waterworks', url: '/go/detail/account?nodeid=a81d40f7-22c9-4e6b-8f13-5b0c7e96d2a4' },
        { type: 'contacts', label: 'Contact', note: '2000518, Kim Example', url: '/go/detail/contact?nodeid=58f1c3a9-6e27-4b04-8d5c-a290e47b1f36' },
        { type: '', label: 'None', note: 'Home page', url: '/go/home' },
    ];
    // Each one switches on several single settings at once.
    const SCENARIOS = [
        { group: 'requests', label: 'Session expired', icon: 'key', note: 'Loading and saving answer 401', settings: { loading: '401', saving: '401' } },
        { group: 'requests', label: 'Server down', icon: 'server', note: 'Loading and saving answer 500', settings: { loading: '500', saving: '500' } },
        { group: 'requests', label: 'Offline', icon: 'offline', note: 'Loading and saving get no answer', settings: { loading: 'lost', saving: 'lost' } },
        { group: 'requests', label: 'Slow network', icon: 'clock', note: 'Every answer takes 3 seconds', settings: { loadingDelay: '3000', savingDelay: '3000' } },
        { group: 'requests', label: 'Edit conflict', icon: 'people', note: 'A colleague saved first (409)', settings: { saving: '409' } },
        { group: 'requests', label: 'Read only', icon: 'lock', note: 'Saving answers 403', settings: { saving: '403' } },
        { group: 'data', label: 'Messy record', icon: 'puzzle', note: 'Long name, missing ID and names', settings: { longName: true, noDisplayId: true, noNames: true } },
        { group: 'data', label: 'Huge record', icon: 'layers', note: 'About 600 KB of JSON', settings: { large: true } },
        { group: 'data', label: 'German user', icon: 'globe', note: 'German numbers and dates', settings: { german: true } },
    ];
    // Drawn like the icons of the page, on a grid of 24.
    const ICONS = {
        salesQuotes: '<path d="M6 3.5h9l3.5 3.5v13.5H6zM15 3.5V7h3.5M9 11.5h6.5M9 14.5h6.5M9 17.5h3.5"/>',
        leads: '<circle cx="12" cy="12" r="8.5"/><path d="M14.5 9.5c-.5-1-1.4-1.5-2.5-1.5-1.4 0-2.5.8-2.5 2s1 1.7 2.5 2 2.5.8 2.5 2-1.1 2-2.5 2c-1.2 0-2.1-.5-2.6-1.5M12 6.5V8m0 8v1.5"/>',
        opportunities: '<circle cx="12" cy="12" r="8.5"/><path d="m7.5 14.5 3-3 2 2 4-4.5M13.5 9h3v3"/>',
        accounts: '<circle cx="12" cy="8" r="3.5"/><path d="M5.5 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2z"/>',
        contacts: '<path d="M4 5h16v14H4z"/><circle cx="12" cy="10.5" r="2"/><path d="M8.5 16a3.5 3.5 0 0 1 7 0"/>',
        '': '<path d="m4 11 8-7 8 7v9h-5.5v-6h-5v6H4z"/>',
        key: '<circle cx="8" cy="15.5" r="4"/><path d="m11 12.5 8.5-8.5M16 7.5l3 3M13.5 10l2 2"/>',
        server: '<path d="M4 4.5h16v6H4zM4 13.5h16v6H4zM7.5 7.5h.01M7.5 16.5h.01M13 16.5h4M13 7.5h4"/>',
        offline: '<path d="M4 9.5a12 12 0 0 1 4-2.4M20 9.5a12 12 0 0 0-8-3M7 13a8 8 0 0 1 3-1.8M17 13a8 8 0 0 0-1.5-1.1M12 18h.01M4.5 4.5l15 15"/>',
        clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
        people: '<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19v-1a4.5 4.5 0 0 1 4.5-4.5h2a4.5 4.5 0 0 1 4.5 4.5v1zM15 5.7a3 3 0 0 1 0 5.6M17 13.8a4.5 4.5 0 0 1 3.5 4.2v1"/>',
        lock: '<path d="M5.5 11h13v9h-13zM8.5 11V8a3.5 3.5 0 0 1 7 0v3M12 14.5v2"/>',
        puzzle: '<path d="M5 8h4a2.2 2.2 0 1 1 4 0h4v4a2.2 2.2 0 1 1 0 4v4H5v-4a2.2 2.2 0 1 0 0-4z"/>',
        layers: '<path d="m12 4 8.5 4.5L12 13 3.5 8.5zM3.5 12.5 12 17l8.5-4.5M3.5 16.5 12 21l8.5-4.5"/>',
        globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c5 5 5 12 0 17M12 3.5c-5 5-5 12 0 17"/>',
    };

    const form = document.getElementById('simulator');
    const showButton = document.getElementById('show-panel');
    const tabs = [...document.querySelectorAll('#panel-tabs [role="tab"]')];
    const status = document.getElementById('simulator-status');
    let openRecord = null;
    let nextView = null;

    function readCookie() {
        try {
            const text = document.cookie.split('; ').find((entry) => entry.startsWith('preview='))?.slice('preview='.length);
            return JSON.parse(decodeURIComponent(text));
        } catch {
            return {};
        }
    }

    const simulation = { ...NORMAL, ...readCookie() };
    window.simulation = simulation;

    function save(patch) {
        Object.assign(simulation, patch);
        const changed = Object.fromEntries(Object.entries(simulation).filter(([key, value]) => value !== NORMAL[key]));
        document.cookie = `preview=${encodeURIComponent(JSON.stringify(changed))}; path=/; SameSite=Lax`;
        renderState();
        dispatchEvent(new Event('preview:simulation'));
    }

    // Without ?state= and ?view=, which would reset the cockpit again.
    function reload(path = location.pathname + location.search) {
        const url = new URL(path, location.href);
        ['state', 'view', 'env', 'ui'].forEach((name) => url.searchParams.delete(name));
        location.assign(url);
    }

    const historyIsEmpty = () => !JSON.parse(localStorage.getItem('scc:history'))?.length;

    function currentView() {
        const root = window.cockpit;
        if (root?.querySelector('.fab')?.getAttribute('aria-expanded') !== 'true') {
            return 'closed';
        }
        if (root.querySelector('[aria-label="Search JSON"]')?.getClientRects().length) {
            return 'json';
        }
        const tab = root.querySelector('[role="tab"][aria-selected="true"]')?.id.replace('scc-tab-', '') || 'tools';
        return tab === 'history' && historyIsEmpty() ? 'emptyHistory' : tab;
    }

    // Clicks through the cockpit like a user would, so it works with both versions.
    function showCockpit(view) {
        const root = window.cockpit;
        const fab = root?.querySelector('.fab');
        if (!fab) {
            return;
        }
        if ((fab.getAttribute('aria-expanded') === 'true') !== (view !== 'closed')) {
            fab.click();
        }
        if (view === 'closed') {
            return;
        }
        const tab = { history: 'history', emptyHistory: 'history', settings: 'settings' }[view] || 'tools';
        root.getElementById(`scc-tab-${tab}`)?.click();
        if (view === 'json') {
            [...root.querySelectorAll('button')].find((button) => button.textContent.includes('JSON'))?.click();
        }
    }
    window.showCockpit = showCockpit;

    // An open record lands in the history at once, so an empty one needs the home page.
    function chooseView(view) {
        if (view === 'emptyHistory') {
            localStorage.removeItem('scc:history');
            localStorage.removeItem('scc:changes');
            nextView = 'history';
            reload('/go/home');
        } else if (view === 'history' && historyIsEmpty()) {
            localStorage.setItem('scc:history', JSON.stringify(exampleHistory()));
            nextView = 'history';
            reload();
        } else {
            showCockpit(view);
        }
    }

    function markView() {
        const view = currentView();
        for (const button of viewButtons) {
            button.setAttribute('aria-pressed', String(button.dataset.view === view));
        }
    }

    function patchCockpitSettings(patch) {
        const settings = JSON.parse(localStorage.getItem('scc:settings')) || {};
        localStorage.setItem('scc:settings', JSON.stringify({ ...settings, ...patch }));
    }

    const isOn = ({ settings }) => Object.entries(settings).every(([key, value]) => simulation[key] === value);

    function renderState() {
        const changed = Object.keys(NORMAL).filter((key) => simulation[key] !== NORMAL[key]);
        const count = changed.length ? `${changed.length} on` : '';
        for (const row of form.querySelectorAll('.row')) {
            row.classList.toggle('changed', changed.includes(row.querySelector('select').name));
        }
        scenarioTiles.forEach((tile, index) => tile.setAttribute('aria-pressed', String(isOn(SCENARIOS[index]))));
        form.elements.normal.disabled = !count;
        document.getElementById('panel-count').textContent = count;
        document.getElementById('show-panel-count').textContent = count;
    }

    // Applies settings; those that change what is loaded need a new page.
    function change(patch) {
        const needsReload = NEEDS_RELOAD.some((key) => key in patch && patch[key] !== simulation[key]);
        save(patch);
        fillForm();
        if (needsReload) {
            reload();
        }
    }

    const normalFor = ({ settings }) => Object.fromEntries(Object.keys(settings).map((key) => [key, NORMAL[key]]));

    // A scenario replaces those that need another value for the same setting; the others stay on.
    function toggleScenario(scenario) {
        if (isOn(scenario)) {
            change(normalFor(scenario));
            return;
        }
        const replaced = SCENARIOS.filter((other) => isOn(other) && Object.keys(other.settings).some((key) => key in scenario.settings));
        change(Object.assign({}, ...replaced.map(normalFor), scenario.settings));
    }

    function fillForm() {
        for (const input of form.elements) {
            if (input.type === 'checkbox' && input.name in simulation) {
                input.checked = simulation[input.name];
            } else if (input.name in simulation) {
                input.value = simulation[input.name];
            }
        }
    }

    function setPanelOpen(open) {
        form.hidden = !open;
        showButton.hidden = open;
        localStorage.setItem('preview:panel', open ? '' : 'closed');
    }

    function showTab(selected) {
        for (const tab of tabs) {
            const isSelected = tab === selected;
            tab.setAttribute('aria-selected', String(isSelected));
            tab.tabIndex = isSelected ? 0 : -1;
            document.getElementById(tab.getAttribute('aria-controls')).hidden = !isSelected;
        }
        form.scrollTop = 0;
        localStorage.setItem('preview:tab', selected.id);
    }

    function markCurrent() {
        for (const tile of recordTiles) {
            if (tile.dataset.type === (openRecord?.type || '')) {
                tile.setAttribute('aria-current', 'page');
            } else {
                tile.removeAttribute('aria-current');
            }
        }
        form.elements.colleague.disabled = !openRecord;
        viewButtons.find((button) => button.dataset.view === 'json').disabled = !openRecord;
    }

    async function colleagueChange() {
        const response = await fetch(`/preview/colleague?type=${openRecord.type}&id=${openRecord.id}`, { method: 'POST' });
        const answer = await response.json();
        status.textContent = response.ok
            ? `${answer.changedByName} set ${answer.field} to ${answer.newValue}. The page still shows the old value until you refresh the record.`
            : answer.error.message;
    }

    const ACTIONS = {
        colleague: colleagueChange,
        resetCockpit: () => {
            Object.keys(localStorage).filter((key) => key.startsWith('scc:')).forEach((key) => localStorage.removeItem(key));
            reload();
        },
        resetData: async () => {
            await fetch('/preview/reset', { method: 'POST' });
            reload();
        },
        normal: () => change(NORMAL),
    };

    form.addEventListener('submit', (event) => event.preventDefault());
    form.addEventListener('click', ({ target }) => ACTIONS[target.name]?.());
    form.addEventListener('change', ({ target }) => {
        if (target.name === 'version') {
            sessionStorage.setItem('preview:ui', target.value);
            reload();
        } else if (target.name === 'openOnLoad') {
            localStorage.setItem('preview:open', target.checked ? 'yes' : '');
        } else if (target.name in simulation) {
            change({ [target.name]: target.type === 'checkbox' ? target.checked : target.value });
        }
    });

    function createTile(tag, label, iconName, note) {
        const tile = document.createElement(tag);
        const text = document.createElement('span');
        const small = document.createElement('span');
        tile.className = 'panel-tile';
        text.className = 'panel-label';
        text.textContent = label;
        small.className = 'panel-note';
        small.textContent = note;
        tile.innerHTML = `<svg class="icon" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">${ICONS[iconName]}</svg>`;
        tile.append(text, small);
        return tile;
    }

    function createButton(label, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.addEventListener('click', onClick);
        return button;
    }

    const recordTiles = RECORDS.map(({ type, label, url, note }) => {
        const tile = createTile('a', label, type, note);
        tile.href = url;
        tile.dataset.type = type;
        return tile;
    });
    document.getElementById('preview-records').append(...recordTiles);

    const scenarioTiles = SCENARIOS.map((scenario) => {
        const tile = createTile('button', scenario.label, scenario.icon, scenario.note);
        tile.type = 'button';
        tile.addEventListener('click', () => toggleScenario(scenario));
        document.getElementById(`preview-${scenario.group}`).append(tile);
        return tile;
    });

    const viewButtons = Object.entries(VIEWS).map(([name, label]) => {
        const button = createButton(label, () => chooseView(name));
        button.dataset.view = name;
        return button;
    });
    document.getElementById('preview-views').append(...viewButtons);

    // Another record, environment or version loads the page again; the cockpit then opens where it was.
    // The panel keeps its scroll position, because many of its controls load the page again.
    addEventListener('pagehide', () => {
        sessionStorage.setItem('preview:view', nextView || currentView());
        sessionStorage.setItem('preview:scroll', String(form.scrollTop));
    });
    addEventListener('load', () => {
        markView();
        if (window.cockpit) {
            new MutationObserver(markView).observe(window.cockpit, { subtree: true, childList: true, attributeFilter: ['hidden', 'aria-selected', 'aria-expanded'] });
        }
    });

    const environment = (JSON.parse(localStorage.getItem('scc:settings')) || {}).environment || '';
    document.getElementById('preview-environments').append(...ENVIRONMENTS.map((name) => {
        const button = createButton(name || 'None', () => {
            patchCockpitSettings({ environment: name });
            reload();
        });
        button.dataset.environment = name;
        button.setAttribute('aria-pressed', String(name === environment));
        return button;
    }));

    // The cockpit closes on a click outside of it. Clicks on these controls should leave it open.
    for (const node of [form, showButton]) {
        node.addEventListener('click', (event) => event.stopPropagation());
    }

    document.getElementById('hide-panel').addEventListener('click', () => {
        setPanelOpen(false);
        showButton.focus();
    });
    showButton.addEventListener('click', () => {
        setPanelOpen(true);
        document.getElementById('hide-panel').focus();
    });
    for (const tab of tabs) {
        tab.addEventListener('click', () => showTab(tab));
    }
    document.getElementById('panel-tabs').addEventListener('keydown', (event) => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (step) {
            event.preventDefault();
            const next = tabs.at((tabs.indexOf(event.target) + step) % tabs.length);
            showTab(next);
            next.focus();
        }
    });
    // Sent by the page whenever another tab or record is shown.
    addEventListener('preview:record', ({ detail }) => {
        if (openRecord?.id !== detail?.id) {
            status.textContent = '';
        }
        openRecord = detail;
        markCurrent();
    });

    form.elements.version.value = ui;
    form.elements.openOnLoad.checked = localStorage.getItem('preview:open') === 'yes';
    fillForm();
    renderState();
    markCurrent();
    setPanelOpen(localStorage.getItem('preview:panel') !== 'closed');
    showTab(document.getElementById(localStorage.getItem('preview:tab')) || tabs[0]);
    form.scrollTop = Number(sessionStorage.getItem('preview:scroll'));
})();
