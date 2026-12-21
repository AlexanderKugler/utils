    // =====================================================================
    // UI, built from fundamental-styles components (classes fd-* and sap-icon--*)
    // Classes starting with scc- only set position, size and spacing.
    // =====================================================================

    const ICON_CLASSES = {
        tool: 'sap-icon--wrench',
        x: 'sap-icon--decline',
        search: 'sap-icon--search',
        arrowLeft: 'sap-icon--nav-back',
        link: 'sap-icon--chain-link',
        message: 'sap-icon--discussion',
        code: 'sap-icon--source-code',
        target: 'sap-icon--cursor-arrow',
        copy: 'sap-icon--copy',
        check: 'sap-icon--accept',
        alert: 'sap-icon--error',
        chevronUp: 'sap-icon--navigation-up-arrow',
        chevronDown: 'sap-icon--navigation-down-arrow',
        expanded: 'sap-icon--slim-arrow-down',
        collapsed: 'sap-icon--slim-arrow-right',
    };

    const ENVIRONMENT_STYLES = {
        DEV: { label: 'fd-info-label--accent-color-8', color: 'var(--sapAccentColor8)' },
        TEST: { label: 'fd-info-label--accent-color-1', color: 'var(--sapAccentColor1)' },
        QA: { label: 'fd-info-label--accent-color-5', color: 'var(--sapAccentColor5)' },
        PROD: { label: 'fd-info-label--accent-color-2', color: 'var(--sapAccentColor2)' },
    };

    let lastId = 0;
    const nextId = () => `scc-${++lastId}`;

    function icon(name) {
        return el('i', { class: ICON_CLASSES[name], role: 'presentation', 'aria-hidden': 'true' });
    }

    function fdButton({ text, iconName, type = '', ...props }) {
        return el('button', { type: 'button', class: `fd-button ${type}`.trim(), ...props }, [
            iconName ? icon(iconName) : null,
            text ? el('span', { class: 'fd-button__text', textContent: text }) : null,
        ]);
    }

    function setButton(button, iconName, text) {
        button.replaceChildren(...[
            iconName ? icon(iconName) : null,
            text ? el('span', { class: 'fd-button__text', textContent: text }) : null,
        ].filter(Boolean));
    }

    function infoLabel() {
        const text = el('span', { class: 'fd-info-label__text' });
        const node = el('span', { class: 'fd-info-label' }, [text]);
        return {
            node,
            set(env) {
                node.hidden = !env;
                node.className = `fd-info-label ${ENVIRONMENT_STYLES[env]?.label || ''}`.trim();
                text.textContent = env;
            },
        };
    }

    // The fonts are part of the script, so the look does not depend on the page or on its content security policy.
    function loadFonts() {
        for (const [family, data] of Object.entries(FONTS)) {
            const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
            document.fonts.add(new FontFace(family, bytes));
        }
    }

    const ui = {
        showJson: () => {},
        pickField: () => {},
        toast: () => {},
    };

    function emptyState(text, action = null) {
        return el('div', { class: 'scc-empty' }, [el('p', { class: 'fd-text', textContent: text }), action]);
    }

    function searchField(input) {
        return el('div', { class: 'fd-input-group scc-grow' }, [
            input,
            el('span', { class: 'fd-input-group__addon' }, [icon('search')]),
        ]);
    }

    function checkField(label, checked, onChange) {
        const id = nextId();
        const input = el('input', { type: 'checkbox', class: 'fd-checkbox', id, checked: Boolean(checked), onchange: () => onChange(input.checked) });
        const node = el('div', { class: 'fd-form-item scc-check' }, [
            input,
            el('label', { class: 'fd-checkbox__label', htmlFor: id }, [
                el('span', { class: 'fd-checkbox__checkmark', 'aria-hidden': 'true' }),
                el('div', { class: 'fd-checkbox__label-container' }, [el('span', { class: 'fd-checkbox__text', textContent: label })]),
            ]),
        ]);
        return { node, input };
    }

    function messageStrip() {
        const text = el('p', { class: 'fd-message-strip__text' });
        const node = el('div', { class: 'fd-message-strip', role: 'alert', hidden: true }, [text]);
        return {
            node,
            set(message, ok = false) {
                node.hidden = !message;
                node.className = `fd-message-strip fd-message-strip--no-icon ${ok ? 'fd-message-strip--success' : 'fd-message-strip--error'}`;
                text.textContent = message || '';
            },
        };
    }

    function withFeedback(button, restore) {
        let timer = null;
        return {
            isBusy: () => timer !== null,
            show(ok, apply) {
                clearTimeout(timer);
                button.classList.remove('fd-button--positive', 'fd-button--negative');
                button.classList.add(ok ? 'fd-button--positive' : 'fd-button--negative');
                apply?.(ok);
                timer = setTimeout(() => {
                    timer = null;
                    button.classList.remove('fd-button--positive', 'fd-button--negative');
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

    function createIdField(action) {
        const id = nextId();
        const input = el('input', { type: 'text', class: 'fd-input fd-input-group__input', id, readOnly: true, onfocus: () => input.select() });
        const copy = fdButton({ iconName: 'copy', type: 'fd-button--transparent fd-input-group__button', title: actionHint(action), 'aria-label': action.label });
        const node = el('div', { class: 'fd-form-item' }, [
            el('label', { class: 'fd-form-label', htmlFor: id, textContent: action.field }),
            el('div', { class: 'fd-input-group' }, [input, el('span', { class: 'fd-input-group__addon fd-input-group__addon--button' }, [copy])]),
        ]);
        const feedback = withFeedback(copy, render);

        function render() {
            node.hidden = !isActionEnabled(action) || Boolean(action.isRedundant?.());
            if (feedback.isBusy()) {
                return;
            }
            copy.disabled = !action.isAvailable();
            input.value = action.description();
            setButton(copy, 'copy');
        }

        copy.addEventListener('click', async () => {
            const ok = Boolean(await executeAction(action));
            feedback.show(ok, () => setButton(copy, ok ? 'check' : 'alert'));
        });

        subscribe(render);
        return node;
    }

    // Copies the record's number, which is the title of the panel.
    function createCopyNumberButton() {
        const action = actions.find((a) => a.id === 'copy-display-id');
        const button = fdButton({ iconName: 'copy', type: 'fd-button--transparent', title: action.label, 'aria-label': action.label });
        const feedback = withFeedback(button, render);

        function render() {
            button.hidden = !isActionEnabled(action) || !action.isAvailable();
            if (!feedback.isBusy()) {
                setButton(button, 'copy');
            }
        }

        button.addEventListener('click', async () => {
            const ok = Boolean(await executeAction(action));
            feedback.show(ok, () => setButton(button, ok ? 'check' : 'alert'));
        });

        subscribe(render);
        return button;
    }

    function createActionButton(action) {
        const button = fdButton({ type: 'is-cozy', title: actionHint(action), 'aria-live': 'polite' });
        const feedback = withFeedback(button, render);

        function render() {
            button.hidden = !isActionEnabled(action);
            if (feedback.isBusy()) {
                return;
            }
            button.disabled = !action.isAvailable();
            setButton(button, action.icon, action.button);
        }

        button.addEventListener('click', async () => {
            const result = await executeAction(action);
            if (result === undefined) {
                return;
            }
            const ok = Boolean(result);
            feedback.show(ok, () => setButton(button, ok ? 'check' : 'alert', ok ? 'Copied' : 'Copy failed'));
        });

        subscribe(render);
        return button;
    }

    // Collapsed by default; opening it puts the cursor in the field.
    function createJumpPanel() {
        const input = el('input', { type: 'text', class: 'fd-input fd-input-group__input', placeholder: 'UUID or display ID', spellcheck: false, autocomplete: 'off', 'aria-label': 'UUID or display ID' });
        const select = el('select', { class: 'fd-input fd-input-group__input scc-select', 'aria-label': 'Object type' });
        const message = messageStrip();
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

        const go = () => message.set(jumpTo(input.value, select.value));
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                go();
            }
        });

        const contentId = nextId();
        const content = el('div', { class: 'fd-panel__content scc-stack', id: contentId, hidden: true }, [
            el('div', { class: 'scc-row' }, [
                el('div', { class: 'fd-input-group scc-type' }, [select, el('span', { class: 'fd-input-group__addon scc-select-arrow' }, [icon('expanded')])]),
                el('div', { class: 'fd-input-group scc-grow' }, [input]),
                fdButton({ text: 'Open', onclick: go }),
            ]),
            message.node,
        ]);
        const toggle = fdButton({ iconName: 'collapsed', type: 'fd-button--transparent fd-panel__button', 'aria-label': 'Go to a record', 'aria-controls': contentId, 'aria-expanded': 'false' });
        const header = el('div', { class: 'fd-panel__header scc-clickable' }, [
            el('div', { class: 'fd-panel__expand' }, [toggle]),
            el('h4', { class: 'fd-panel__title', textContent: 'Go to a record' }),
        ]);
        header.addEventListener('click', () => {
            content.hidden = !content.hidden;
            toggle.setAttribute('aria-expanded', String(!content.hidden));
            setButton(toggle, content.hidden ? 'collapsed' : 'expanded');
            if (!content.hidden) {
                input.focus();
            }
        });
        return el('div', { class: 'fd-panel' }, [header, content]);
    }

    function createToolsView() {
        const groups = [['IDs', 'scc-stack', createIdField], ['Buttons', 'scc-buttons', createActionButton]];
        const sections = groups.map(([name, layout, create]) => {
            const groupActions = actions.filter((a) => (name === 'IDs' ? a.group === 'IDs' : Boolean(a.button)));
            const section = el('section', { class: layout, 'aria-label': name }, groupActions.map(create));
            subscribe(() => {
                section.hidden = !state.current || !groupActions.some((a) => isActionEnabled(a) && !a.isRedundant?.());
            });
            return section;
        });
        const noRecord = emptyState('Open a quote, account or any other record. Its IDs and links then appear here, ready to copy.');
        subscribe(() => {
            noRecord.hidden = Boolean(state.current);
        });
        return el('div', { class: 'scc-view' }, [noRecord, ...sections, createJumpPanel()]);
    }

    function createHistoryView(isVisible) {
        const list = el('ul', { class: 'fd-list fd-list--navigation fd-list--no-border scc-flush', role: 'list' });
        const empty = emptyState(`The last ${MAX_HISTORY} records you open are listed here, so you can get back to them.`);
        const count = el('h3', { class: 'fd-title fd-title--h5' });
        const clear = fdButton({ text: 'Clear history', type: 'fd-button--transparent', onclick: clearHistory });
        const toolbar = el('div', { class: 'scc-row' }, [count, el('span', { class: 'scc-grow' }), clear]);
        let renderedVersion = -1;

        function render() {
            if (!isVisible() || renderedVersion === state.historyVersion) {
                return;
            }
            renderedVersion = state.historyVersion;
            toolbar.hidden = history.length === 0;
            list.hidden = history.length === 0;
            empty.hidden = history.length > 0;
            count.textContent = `${history.length} recent record${history.length === 1 ? '' : 's'}`;
            list.replaceChildren(...history.map((item) => el('li', { class: 'fd-list__item fd-list__item--link', role: 'listitem' }, [
                el('a', { class: 'fd-list__link', href: linkFor(item.type, item.id) }, [
                    el('span', { class: 'fd-list__title', textContent: [entityRef(item), item.name].filter(Boolean).join(', ') }),
                    el('span', { class: 'fd-list__secondary', textContent: timeAgo(item.at) }),
                ]),
            ])));
        }

        subscribe(render);
        return {
            node: el('div', { class: 'scc-view' }, [toolbar, list, empty]),
            render: () => {
                // Refresh relative times whenever the view is shown.
                renderedVersion = -1;
                render();
            },
        };
    }

    function settingSection(title, subtitle, content) {
        return el('section', { class: 'fd-panel fd-panel--fixed' }, [
            el('div', { class: 'fd-panel__header' }, [el('h4', { class: 'fd-panel__title', textContent: title })]),
            el('div', { class: 'fd-panel__content scc-stack' }, [
                subtitle ? el('p', { class: 'fd-text scc-hint', textContent: subtitle }) : null,
                ...content,
            ]),
        ]);
    }

    function createSettingsView(onResetPosition, onResetSize) {
        const envOptions = ['', ...Object.keys(ENVIRONMENTS)];
        const envButtons = envOptions.map((env, index) => fdButton({
            text: env || 'None',
            role: 'option',
            'aria-setsize': envOptions.length,
            'aria-posinset': index + 1,
            onclick: () => saveSettings({ environment: env }),
        }));
        subscribe(() => {
            envButtons.forEach((button, index) => {
                const selected = settings.environment === envOptions[index];
                button.classList.toggle('fd-button--toggled', selected);
                button.setAttribute('aria-selected', String(selected));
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

        const routingId = nextId();
        const routingInput = el('textarea', {
            class: 'fd-textarea',
            id: routingId,
            rows: 4,
            spellcheck: false,
            value: JSON.stringify(settings.routingKeys, null, 2),
        });
        const routingMessage = messageStrip();
        const saveRouting = () => {
            try {
                const parsed = JSON.parse(routingInput.value || '{}');
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
                    || Object.values(parsed).some((v) => typeof v !== 'string')) {
                    throw new Error('Expected an object like {"salesQuotes": "quote"}');
                }
                saveSettings({ routingKeys: parsed });
                routingMessage.set('Saved.', true);
            } catch (err) {
                routingMessage.set(err.message);
            }
        };

        const defaultsHint = el('p', { class: 'fd-text scc-hint' });
        const templateList = el('ul', { class: 'fd-list fd-list--byline', role: 'list' });
        const noTemplates = el('p', { class: 'fd-text', textContent: 'None learned yet. The cockpit picks a pattern up when a record ID appears in the page URL.' });
        const forgetTemplates = fdButton({ text: 'Forget learned links', onclick: () => saveSettings({ linkTemplates: {} }) });

        subscribe(() => {
            defaultsHint.textContent = `Defaults: ${knownTypes().slice(0, 5).map((t) => `${t} → ${singularize(t).toLowerCase()}`).join(', ')}, …`;
            const templates = Object.entries(settings.linkTemplates);
            forgetTemplates.hidden = templates.length === 0;
            templateList.hidden = templates.length === 0;
            noTemplates.hidden = templates.length > 0;
            templateList.replaceChildren(...templates.map(([type, tpl]) => el('li', { class: 'fd-list__item', role: 'listitem' }, [
                el('div', { class: 'fd-list__content' }, [
                    el('div', { class: 'fd-list__title', textContent: typeLabel(type) }),
                    el('div', { class: 'fd-list__byline', textContent: tpl, title: tpl }),
                ]),
            ])));
        });

        const shortcuts = [...SHORTCUTS, { keys: 'Ctrl+F', label: 'Search in the JSON viewer' }];

        return el('div', { class: 'scc-view' }, [
            settingSection('Environment', `Colour for ${location.host}, shown on the button and along the top of the page.`, [
                el('div', { class: 'fd-segmented-button', role: 'listbox', 'aria-label': 'Environment', 'aria-orientation': 'horizontal' }, envButtons),
            ]),
            settingSection('Tools', 'Shown in the Tools tab.', [el('div', { class: 'scc-checks' }, toolToggles)]),
            settingSection('Direct links', 'URL patterns learned from the app. Routing keys are used where none is known.', [
                templateList,
                noTemplates,
                forgetTemplates,
                el('div', { class: 'fd-form-item' }, [
                    el('label', { class: 'fd-form-label', htmlFor: routingId, textContent: 'Routing keys (JSON)' }),
                    routingInput,
                ]),
                defaultsHint,
                fdButton({ text: 'Save routing keys', onclick: saveRouting }),
                routingMessage.node,
            ]),
            settingSection('Layout', 'Drag the button to move it. In the JSON viewer, drag the marked corner to resize the panel.', [
                el('div', { class: 'scc-row' }, [
                    fdButton({ text: 'Reset button position', onclick: onResetPosition }),
                    fdButton({ text: 'Reset panel size', onclick: onResetSize }),
                ]),
            ]),
            settingSection('Keyboard shortcuts', null, [
                el('ul', { class: 'fd-list fd-list--no-border', role: 'list' }, shortcuts.map((s) => el('li', { class: 'fd-list__item', role: 'listitem' }, [
                    el('span', { class: 'fd-list__title', textContent: s.label }),
                    el('span', { class: 'fd-list__secondary', textContent: s.keys }),
                ]))),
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
        const title = el('h3', { class: 'fd-title fd-title--h5 scc-grow' });
        const content = el('div', { class: 'fd-code scc-json' });
        const counter = el('span', { class: 'fd-text' });
        const searchInput = el('input', { type: 'text', class: 'fd-input fd-input-group__input', autocomplete: 'off', placeholder: 'Search keys and values…', spellcheck: false, 'aria-label': 'Search JSON' });
        const matchesOnlyField = checkField('Matches only', false, () => runSearch());
        const copyButton = fdButton({ 'aria-live': 'polite' });

        let tree = null;
        let matches = [];
        let currentIndex = -1;
        let currentText = '';
        let searchTimer = null;
        let loadId = 0;

        function resetCopyButton() {
            setButton(copyButton, 'copy', 'Copy JSON');
        }
        resetCopyButton();

        function updateCounter() {
            const query = searchInput.value.trim();
            counter.textContent = !query ? '' : matches.length ? `${currentIndex + 1} / ${matches.length}` : 'No matches';
            counter.hidden = !query;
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
            setButton(copyButton, ok ? 'check' : 'alert', ok ? 'Copied' : 'Copy failed');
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
                const retry = fdButton({ text: 'Try again', onclick: () => load(entity) });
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
            node: el('div', { class: 'scc-view scc-json-view' }, [
                el('div', { class: 'scc-row' }, [
                    fdButton({ iconName: 'arrowLeft', type: 'fd-button--transparent', title: 'Back to tools', 'aria-label': 'Back to tools', onclick: onBack }),
                    title,
                    fdButton({ text: 'Expand all', type: 'fd-button--transparent', onclick: () => tree?.setAllOpen(true) }),
                    fdButton({ text: 'Collapse all', type: 'fd-button--transparent', onclick: () => tree?.setAllOpen(false) }),
                    copyButton,
                ]),
                el('div', { class: 'scc-row' }, [
                    searchField(searchInput),
                    counter,
                    fdButton({ iconName: 'chevronUp', type: 'fd-button--transparent', title: 'Previous match (Shift+Enter)', 'aria-label': 'Previous match', onclick: () => setCurrent(currentIndex - 1) }),
                    fdButton({ iconName: 'chevronDown', type: 'fd-button--transparent', title: 'Next match (Enter)', 'aria-label': 'Next match', onclick: () => setCurrent(currentIndex + 1) }),
                    matchesOnlyField.node,
                ]),
                content,
                el('p', { class: 'fd-text scc-hint', textContent: 'Click a value to copy it, or a key to copy its path. Ctrl+F searches.' }),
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
        const outline = el('div', { class: 'scc-outline', hidden: true });
        const banner = el('div', { class: 'fd-message-toast scc-banner', role: 'status', hidden: true });
        const result = el('div', { class: 'fd-popover__body fd-popover__body--no-arrow scc-result', role: 'dialog', 'aria-hidden': 'false', 'aria-label': 'Field name', hidden: true });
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
            const hint = el('span', { class: 'fd-list__secondary', 'aria-live': 'polite', textContent: 'Copy' });
            const button = el('button', { type: 'button', class: 'fd-list__link scc-hit', title: path }, [
                el('div', { class: 'fd-list__content' }, [
                    el('div', { class: 'fd-list__title', textContent: path }),
                    el('div', { class: 'fd-list__byline', textContent: value === null ? 'null' : value === '' ? 'empty' : String(value) }),
                ]),
                hint,
            ]);
            let timer = null;
            button.addEventListener('click', async () => {
                const ok = await copyText(path);
                hint.textContent = ok ? 'Copied' : 'Failed';
                clearTimeout(timer);
                timer = setTimeout(() => {
                    hint.textContent = 'Copy';
                }, FEEDBACK_MS);
            });
            return el('li', { class: 'fd-list__item fd-list__item--link', role: 'listitem' }, [button]);
        }

        async function show(text, label, rect) {
            const id = ++runId;
            let content;
            try {
                const hits = findFields(await loadEntityJson(entity), text, label);
                content = hits.length
                    ? el('ul', { class: 'fd-list fd-list--navigation fd-list--byline fd-list--no-border scc-hits', role: 'list' }, hits.map(createHit))
                    : el('p', { class: 'fd-text scc-padded', textContent: `Not found in the JSON of ${entityRef(entity)}. The value may be calculated or belong to another record.` });
            } catch (err) {
                content = el('p', { class: 'fd-text scc-padded', textContent: `The JSON could not be loaded. ${err.message}` });
            }
            if (id !== runId) {
                return;
            }
            const again = fdButton({ text: 'Pick another', type: 'fd-button--transparent', onclick: () => start(entity) });
            result.replaceChildren(
                el('div', { class: 'fd-popover__body-header fd-bar fd-bar--header' }, [
                    el('div', { class: 'fd-bar__left' }, [
                        el('div', { class: 'fd-bar__element scc-title' }, [el('h3', { class: 'fd-title fd-title--h5', textContent: text, title: text })]),
                    ]),
                    el('div', { class: 'fd-bar__right' }, [
                        el('div', { class: 'fd-bar__element' }, [again]),
                        el('div', { class: 'fd-bar__element' }, [
                            fdButton({ iconName: 'x', type: 'fd-button--transparent', title: 'Close (Esc)', 'aria-label': 'Close', onclick: close }),
                        ]),
                    ]),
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
            (result.querySelector('.scc-hit') || again).focus();
        }

        return { node: el('div', {}, [outline, banner, result]), start, close };
    }

    function createCockpit() {
        loadFonts();
        const host = el('div', { id: 'sales-cloud-cockpit' });
        const shadow = host.attachShadow({ mode: 'closed' });

        // --- Floating button ------------------------------------------------
        const fabIcon = el('span', { class: 'scc-fab-icon' });
        const fabEnv = infoLabel();
        const fabRecord = el('span', { class: 'fd-button__text' });
        const toggleKeys = SHORTCUTS.find((s) => s.action === 'toggle').keys;
        const fab = el('button', {
            type: 'button',
            class: 'fd-button fd-button--emphasized is-cozy fab',
            title: `${APP_NAME} (${toggleKeys})`,
            'aria-expanded': 'false',
            'aria-controls': 'scc-panel',
        }, [fabIcon, fabRecord, fabEnv.node]);

        const envStrip = el('div', { class: 'scc-env-strip', hidden: true });
        const toastIcon = el('span', { class: 'scc-fab-icon' });
        const toastText = el('span');
        const toast = el('div', { class: 'fd-message-toast scc-toast', role: 'status' }, [toastIcon, toastText]);

        // --- Panel ----------------------------------------------------------
        let activeView = 'tools';
        let panelOpen = false;
        const isVisible = (name) => () => panelOpen && activeView === name;

        const title = el('h2', { class: 'fd-title fd-title--h4' });
        const subtitle = el('span', { class: 'fd-text' });
        const envLabel = infoLabel();

        const tabDefs = [
            { name: 'tools', label: 'Tools' },
            { name: 'history', label: 'History' },
            { name: 'settings', label: 'Settings' },
        ];
        const tabNames = tabDefs.map((tab) => tab.name);
        const tabButtons = new Map(tabDefs.map((tab) => [
            tab.name,
            el('button', { type: 'button', class: 'fd-icon-tab-bar__tab', role: 'tab', id: `scc-tab-${tab.name}`, onclick: () => showView(tab.name) }, [
                el('span', { class: 'fd-icon-tab-bar__tag', textContent: tab.label }),
            ]),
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

        const body = el('div', { class: 'fd-dialog__body scc-body', role: 'tabpanel' }, Object.values(views));
        const resizeHandle = el('div', { class: 'scc-resize-handle', title: 'Drag to resize · double-click to reset', hidden: true });

        const panel = el('div', {
            class: 'fd-dialog__content fd-dialog__content--s scc-panel',
            id: 'scc-panel',
            role: 'dialog',
            'aria-label': APP_NAME,
        }, [
            el('header', { class: 'fd-dialog__header fd-bar fd-bar--header-with-subheader' }, [
                el('div', { class: 'fd-bar__left' }, [
                    el('div', { class: 'fd-bar__element' }, [title]),
                    el('div', { class: 'fd-bar__element' }, [createCopyNumberButton()]),
                    el('div', { class: 'fd-bar__element' }, [envLabel.node]),
                ]),
                el('div', { class: 'fd-bar__right' }, [
                    el('div', { class: 'fd-bar__element' }, [
                        fdButton({ iconName: 'x', type: 'fd-button--transparent', title: 'Close (Esc)', 'aria-label': 'Close', onclick: () => setOpen(false) }),
                    ]),
                ]),
            ]),
            el('div', { class: 'scc-subtitle' }, [subtitle]),
            el('div', { class: 'fd-icon-tab-bar fd-icon-tab-bar--sm' }, [
                el('ul', { class: 'fd-icon-tab-bar__header', role: 'tablist', onkeydown: onTabKeydown }, [...tabButtons.values()].map((button) => (
                    el('li', { class: 'fd-icon-tab-bar__item', role: 'presentation' }, [button])
                ))),
            ]),
            body,
            resizeHandle,
        ]);

        function showView(name) {
            if (activeView === 'tools' && panelOpen) {
                toolsHeight = panel.offsetHeight;
            }
            activeView = name;
            for (const [viewName, node] of Object.entries(views)) {
                node.hidden = viewName !== name;
            }
            const activeTab = name === 'json' ? 'tools' : name;
            tabButtons.forEach((button, tabName) => {
                button.setAttribute('aria-selected', String(tabName === activeTab));
                button.tabIndex = tabName === activeTab ? 0 : -1;
            });
            body.setAttribute('aria-labelledby', `scc-tab-${activeTab}`);
            body.classList.toggle('scc-fill', name === 'json');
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
        const PANEL_WIDTH = 560;
        const PANEL_MIN_HEIGHT = 420;
        const JSON_MAX_HEIGHT = 640;
        const MIN_WIDTH = 480;
        const MIN_HEIGHT = 320;
        const RESIZABLE_VIEWS = ['json'];
        let liveSize = null;
        let toolsHeight = 0;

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
            // Tools is as high as its content and the other tabs match it; the JSON viewer is taller and may use a user-chosen size instead.
            const resizable = RESIZABLE_VIEWS.includes(activeView);
            const size = resizable ? (liveSize || settings.panelSize) : null;
            style.width = `${Math.min(size?.width ?? PANEL_WIDTH, availableWidth)}px`;
            const maxHeight = Math.max(available, 240);
            const height = size?.height ?? (resizable ? JSON_MAX_HEIGHT : Math.max(toolsHeight, PANEL_MIN_HEIGHT));
            style.maxHeight = `${maxHeight}px`;
            style.height = activeView === 'tools' ? 'auto' : `${Math.min(height, maxHeight)}px`;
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
            if (ok === undefined) {
                return;
            }
            showToast(ok ? `${action.field} copied` : `${action.label} failed`, Boolean(ok));
        }

        let toastTimer = null;
        function showToast(text, ok = true) {
            positionPanel();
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
        let fabText = '';
        subscribe(() => {
            const record = state.current;
            title.textContent = record ? record.displayId || shortId(record.id) : APP_NAME;
            subtitle.textContent = record
                ? [typeLabel(record.type), record.name].filter(Boolean).join(', ')
                : 'No record detected';
            subtitle.title = subtitle.textContent;

            const env = ENVIRONMENTS[settings.environment] ? settings.environment : '';
            fabEnv.set(env);
            envLabel.set(env);
            envStrip.hidden = !env;
            envStrip.style.background = ENVIRONMENT_STYLES[env]?.color || '';

            fabRecord.textContent = record?.displayId || '';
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
        shadow.append(el('style', { textContent: STYLES }), el('div', { class: 'is-compact' }, [envStrip, panel, picker.node, toast, fab]));
        document.body.appendChild(host);
        applyFabPosition();
        showView('tools');
    }

