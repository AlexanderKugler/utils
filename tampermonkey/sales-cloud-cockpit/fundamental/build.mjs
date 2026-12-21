// Builds sales-cloud-cockpit-fundamental.js: the logic of the custom version with an interface made of SAP fundamental-styles.
// Only the rules, theme variables and font glyphs the interface uses end up in the script.
// Run `npm install` once, then `npm run build` in this folder.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import subsetFont from 'subset-font';

const read = (path) => readFileSync(path, 'utf8');
const here = (path) => new URL(path, import.meta.url);

const MODULES = fileURLToPath(here('node_modules'));
const STYLES_DIR = join(MODULES, 'fundamental-styles/dist');
const THEME_DIR = join(MODULES, '@sap-theming/theming-base-content/content/Base/baseLib');
const THEME = 'sap_horizon';

const COMPONENTS = [
    'icon', 'button', 'bar', 'title', 'text', 'dialog', 'popover', 'icon-tab-bar', 'panel', 'list', 'form-item', 'form-label',
    'input', 'input-group', 'textarea', 'checkbox', 'segmented-button', 'info-label', 'message-strip', 'message-toast', 'code',
];

// Family names get a prefix so the page's own SAP fonts are neither used nor changed.
const FONT_PREFIX = 'SCC ';
const TEXT_FONTS = { 72: '72-Regular', '72-Bold': '72-Bold', '72-SemiboldDuplex': '72-SemiboldDuplex' };
const ICON_FONT = 'SAP-icons';

// ---------------------------------------------------------------------
// CSS
// ---------------------------------------------------------------------

// Splits CSS into [{ prelude, body }] blocks; enough for the minified files read here.
function parseBlocks(css) {
    const blocks = [];
    let start = 0;
    let depth = 0;
    let open = 0;
    let quote = '';
    for (let i = 0; i < css.length; i++) {
        const char = css[i];
        if (quote) {
            if (char === '\\') {
                i++;
            } else if (char === quote) {
                quote = '';
            }
        } else if (char === '"' || char === "'") {
            quote = char;
        } else if (char === '{' && depth++ === 0) {
            open = i;
        } else if (char === '}' && --depth === 0) {
            blocks.push({ prelude: css.slice(start, open).trim(), body: css.slice(open + 1, i) });
            start = i + 1;
        } else if (char === ';' && depth === 0) {
            start = i + 1;
        }
    }
    return blocks;
}

const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function splitTopLevel(text, separator) {
    const parts = [];
    let depth = 0;
    let quote = '';
    let current = '';
    for (const char of text) {
        if (quote) {
            quote = char === quote ? '' : quote;
        } else if (char === '"' || char === "'") {
            quote = char;
        } else if (char === '(' || char === '[') {
            depth++;
        } else if (char === ')' || char === ']') {
            depth--;
        } else if (char === separator && depth === 0) {
            parts.push(current);
            current = '';
            continue;
        }
        current += char;
    }
    return [...parts, current].map((part) => part.trim()).filter(Boolean);
}

const isLegacy = (declaration) => /^-ms-|^-moz-|^-webkit-(box|margin|padding|transform|transition|animation|align|justify)|:\s*-(webkit|moz|ms)-/.test(declaration);

function purge(css, usedClasses) {
    return parseBlocks(css).map(({ prelude, body }) => {
        if (/^@(media|supports|container)/.test(prelude)) {
            const inner = purge(body, usedClasses);
            return inner && `${prelude}{${inner}}`;
        }
        if (prelude.startsWith('@')) {
            return '';
        }
        const selectors = splitTopLevel(prelude, ',').filter((selector) => {
            const required = selector.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, '').match(/\.[A-Za-z][\w-]*/g) || [];
            return !/dir=|:-ms-|::-ms-|:-moz-|::-moz-|::-webkit-input-placeholder/.test(selector)
                && required.every((name) => usedClasses.has(name.slice(1)));
        });
        const declarations = splitTopLevel(body, ';').filter((d) => !isLegacy(d));
        return selectors.length && declarations.length ? `${selectors.join(',')}{${declarations.join(';')}}` : '';
    }).join('');
}

function themeVariables() {
    const variables = new Map();
    for (const path of [join(THEME_DIR, THEME, 'css_variables.css'), join(STYLES_DIR, 'theming', `${THEME}.css`)]) {
        for (const { prelude, body } of parseBlocks(stripComments(read(path)))) {
            if (prelude === ':root') {
                for (const declaration of splitTopLevel(body, ';')) {
                    const colon = declaration.indexOf(':');
                    variables.set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim());
                }
            }
        }
    }
    return variables;
}

const variableNames = (text) => [...text.matchAll(/var\(\s*(--[\w-]+)/g)].map((match) => match[1]);

function usedVariables(text) {
    const all = themeVariables();
    const used = new Map();
    const queue = variableNames(text);
    while (queue.length) {
        const name = queue.pop();
        if (all.has(name) && !used.has(name)) {
            used.set(name, all.get(name));
            queue.push(...variableNames(all.get(name)));
        }
    }
    return `:host{${[...used].sort().map(([name, value]) => `${name}:${value}`).join(';')}}`;
}

// rem would follow the page's font size.
const remToPx = (css) => css.replace(/(\d*\.?\d+)rem\b/g, (_, number) => `${Number((number * 16).toFixed(3))}px`);

function renameFonts(css) {
    return css
        .replace(/(["'])(72(?:-[A-Za-z]+)?)\1/g, `"${FONT_PREFIX}$2"`)
        .replace(/(["']?)\bSAP-icons\b(?!-)\1/g, `"${FONT_PREFIX}${ICON_FONT}"`);
}

// ---------------------------------------------------------------------
// Script
// ---------------------------------------------------------------------

function between(text, from, to) {
    const start = text.indexOf(from);
    const end = text.indexOf(to, start);
    if (start === -1 || end === -1) {
        throw new Error(`Marker not found: ${start === -1 ? from : to}`);
    }
    return text.slice(start, end);
}

const SECTION = '    // =====================================================================\n';
const source = read(here('../custom/sales-cloud-cockpit.js'));
const ui = read(here('src/ui.js'));
const layout = stripComments(read(here('src/layout.css'))).replace(/\s+/g, ' ');

const usedClasses = new Set(`${ui} ${layout}`.match(/\b(?:fd|is|sap-icon-)-[\w-]+/g));
const componentCss = COMPONENTS.map((name) => purge(stripComments(read(join(STYLES_DIR, `${name}.css`))), usedClasses)).join('\n');
const css = renameFonts(remToPx([usedVariables(componentCss + layout + ui), componentCss, layout].join('\n')));

const iconGlyphs = [...componentCss.matchAll(/content:"\\(e[0-9a-f]{3})"/g)].map((match) => String.fromCodePoint(parseInt(match[1], 16))).join('');
const latin = Array.from({ length: 0x17f - 0x20 }, (_, i) => String.fromCodePoint(0x20 + i)).join('') + '–—‘’“”„•…→€';

const fonts = {};
const addFont = async (family, path, glyphs) => {
    const font = await subsetFont(readFileSync(path), glyphs, { targetFormat: 'woff2' });
    fonts[FONT_PREFIX + family] = font.toString('base64');
};
await addFont(ICON_FONT, join(THEME_DIR, THEME, 'fonts/SAP-icons.woff2'), iconGlyphs);
for (const [family, file] of Object.entries(TEXT_FONTS)) {
    await addFont(family, join(THEME_DIR, `baseTheme/fonts/${file}.woff2`), latin);
}

const version = (name) => JSON.parse(read(join(MODULES, name, 'package.json'))).version;
const metadata = between(source, '// ==UserScript==', '(function () {')
    .replace(/^(\/\/ @name\s+).*/m, '$1Sales Cloud Cockpit (Fundamental)')
    .trimEnd();
const logic = between(source, '(function () {', `${SECTION}    // Icons`);
const bootstrap = source.slice(source.indexOf(`${SECTION}    // Bootstrap`));

const output = `${metadata}

// Generated by build.mjs, do not edit.
// Contains parts of fundamental-styles ${version('fundamental-styles')} and @sap-theming/theming-base-content ${version('@sap-theming/theming-base-content')}
// (CSS, theme variables and fonts reduced to what is used), Copyright SAP SE, Apache License 2.0.

${logic}    const STYLES = ${JSON.stringify(css)};

    // woff2, base64
    const FONTS = ${JSON.stringify(fonts, null, 8).replace(/\n\}$/, '\n    }')};

${ui}${bootstrap}`;

writeFileSync(here('sales-cloud-cockpit-fundamental.js'), output);
const kb = (text) => `${Math.round(text.length / 1024)} KB`;
console.log(`CSS ${kb(css)}, fonts ${kb(Object.values(fonts).join(''))}, script ${kb(output)}`);
