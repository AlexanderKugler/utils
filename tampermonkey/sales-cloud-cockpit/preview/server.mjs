// Local preview for both cockpit scripts: a stand-in CRM page with made-up data.
// Start with `npm run preview`, then open the printed address.

import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { CHANGES, COLLECTIONS, COLLEAGUE, DEFAULTS, USER } from './records.mjs';

const PORT = Number(process.env.PORT) || 4173;
const PAGE = new URL('./sales-cloud.html', import.meta.url);
const JAVASCRIPT = 'text/javascript; charset=utf-8';
const FILES = {
    '/custom.js': [new URL('../custom/sales-cloud-cockpit.js', import.meta.url), JAVASCRIPT],
    '/fundamental.js': [new URL('../fundamental/sales-cloud-cockpit-fundamental.js', import.meta.url), JAVASCRIPT],
    '/sales-cloud.js': [new URL('./sales-cloud.js', import.meta.url), JAVASCRIPT],
    '/simulator.js': [new URL('./simulator.js', import.meta.url), JAVASCRIPT],
    '/simulator.css': [new URL('./simulator.css', import.meta.url), 'text/css; charset=utf-8'],
    '/sales-cloud.css': [new URL('./sales-cloud.css', import.meta.url), 'text/css; charset=utf-8'],
};
const API_PATH = /^\/api\/v\d+\/[^/]+\/([A-Za-z]+)(?:\/([^/]+))?\/?$/;
const READ_ONLY = ['id', 'displayId', 'adminData'];

const ORIGINAL = structuredClone({ COLLECTIONS, CHANGES });
const ERRORS = {
    401: 'Your session has expired',
    403: 'You are not authorized to change this record',
    404: 'Record not found',
    409: 'The record was changed by another user in the meantime',
    500: 'An internal error occurred',
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const now = () => new Date().toISOString();

class ApiError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function send(response, status, type, body) {
    response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    response.end(body);
}

async function readJson(request) {
    let text = '';
    for await (const chunk of request.setEncoding('utf8')) {
        text += chunk;
    }
    let body = null;
    try {
        body = JSON.parse(text);
    } catch {
        // Reported below, together with JSON that is not an object
    }
    if (!isObject(body)) {
        throw new ApiError(400, 'The request body must be a JSON object');
    }
    return Object.fromEntries(Object.entries(body).filter(([key]) => !READ_ONLY.includes(key)));
}

function list(records, filter) {
    const displayId = /^displayId eq '?([^']+?)'?$/.exec(filter || '')?.[1];
    const value = [...records.values()].filter((record) => !displayId || record.displayId === displayId);
    return { count: value.length, value };
}

function create(collection, records, patch) {
    if (!DEFAULTS[collection]) {
        throw new ApiError(405, 'The preview cannot create records of this type');
    }
    const createdOn = now();
    const record = {
        ...DEFAULTS[collection](patch),
        ...patch,
        id: randomUUID(),
        displayId: String(Math.max(...[...records.values()].map((r) => Number(r.displayId)), 1000) + 1),
        adminData: { createdOn, createdBy: USER.id, createdByName: USER.name, updatedOn: createdOn, updatedBy: USER.id, updatedByName: USER.name },
    };
    records.set(record.id, record);
    return record;
}

function update(record, patch, user = USER) {
    const updatedOn = now();
    const changes = CHANGES.get(record.id) || [];
    for (const [field, value] of Object.entries(patch)) {
        const oldValue = record[field] ?? null;
        const newValue = isObject(value) && isObject(oldValue) ? { ...oldValue, ...value } : value;
        if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) {
            changes.unshift({ changedOn: updatedOn, changedByName: user.name, field, oldValue, newValue });
            record[field] = newValue;
        }
    }
    CHANGES.set(record.id, changes);
    Object.assign(record.adminData, { updatedOn, updatedBy: user.id, updatedByName: user.name });
    return record;
}

// What the panel has switched on; simulator.js writes the cookie.
function simulationOf(request) {
    try {
        const text = /(?:^|; )preview=([^;]*)/.exec(request.headers.cookie || '')?.[1];
        const simulation = JSON.parse(decodeURIComponent(text));
        return isObject(simulation) ? simulation : {};
    } catch {
        return {};
    }
}

// The record as the simulation wants it; the stored one stays as it is.
function disguise(record, { longName, noDisplayId, noNames, large }) {
    const copy = structuredClone(record);
    if (longName) {
        const key = 'formattedName' in copy ? 'formattedName' : 'name';
        copy[key] = `${copy[key]}, including delivery, installation, commissioning and maintenance for all sites of the northern region until the end of 2029`;
    }
    if (noDisplayId) {
        copy.displayId = null;
    }
    if (noNames) {
        delete copy.adminData.createdByName;
        delete copy.adminData.updatedByName;
    }
    if (large) {
        copy.extensions = Array.from({ length: 4000 }, (_, i) => ({ key: `customField${i}`, value: `Example value ${i}`, label: `Additional information number ${i} of this record`, isRequired: false }));
    }
    return copy;
}

function changeAsColleague(type, id) {
    const record = COLLECTIONS[type]?.get(id);
    if (!record) {
        throw new ApiError(404, 'This record cannot be changed');
    }
    const patch = 'probability' in record ? { probability: (record.probability + 10) % 101 }
        : 'score' in record ? { score: (record.score + 7) % 101 }
            : { phone: `+49 30 5550${100 + Math.floor(Math.random() * 900)}` };
    update(record, patch, COLLEAGUE);
    return CHANGES.get(id)[0];
}

function restore() {
    for (const [name, records] of Object.entries(structuredClone(ORIGINAL.COLLECTIONS))) {
        COLLECTIONS[name].clear();
        records.forEach((record, id) => COLLECTIONS[name].set(id, record));
    }
    CHANGES.clear();
    structuredClone(ORIGINAL.CHANGES).forEach((changes, id) => CHANGES.set(id, changes));
}

// Returns [status, body]. Changes last until the server stops.
async function handleApi(request, pathname, searchParams, simulation) {
    const simulated = request.method === 'GET' ? simulation.loading : simulation.saving;
    const forced = Number(searchParams.get('status')) || Number(simulated) || 0;
    if (forced >= 400) {
        throw new ApiError(forced, ERRORS[forced] || `HTTP ${forced}`);
    }
    const [, collection, id] = API_PATH.exec(pathname) || [];
    if (collection === 'changes' && request.method === 'GET') {
        return [200, { value: CHANGES.get(searchParams.get('objectId')) || [] }];
    }
    const records = Object.hasOwn(COLLECTIONS, collection || '') ? COLLECTIONS[collection] : null;
    if (!records) {
        throw new ApiError(404, 'Unknown service');
    }
    const record = id && records.get(id.toLowerCase());
    if (id && !record) {
        throw new ApiError(404, 'Record not found');
    }
    switch (`${request.method} ${id ? 'record' : 'collection'}`) {
        case 'GET collection':
            return [200, list(records, searchParams.get('$filter'))];
        case 'GET record':
            return [200, { value: disguise(record, simulation) }];
        case 'POST collection':
            return [201, { value: create(collection, records, await readJson(request)) }];
        case 'PATCH record':
        case 'PUT record': {
            // A whole record comes back with its simulated values; those are not changes.
            const shown = disguise(record, simulation);
            const patch = Object.entries(await readJson(request)).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(shown[field]));
            update(record, Object.fromEntries(patch));
            return simulation.answer === 'empty' ? [204, null] : [200, { value: disguise(record, simulation) }];
        }
        case 'DELETE record':
            records.delete(record.id);
            return [204, null];
        default:
            throw new ApiError(405, 'Method not allowed');
    }
}

createServer(async (request, response) => {
    try {
        const { pathname, searchParams } = new URL(request.url, `http://localhost:${PORT}`);
        if (Object.hasOwn(FILES, pathname)) {
            const [file, type] = FILES[pathname];
            return send(response, 200, type, await readFile(file));
        }
        if (pathname.startsWith('/api/')) {
            const simulation = simulationOf(request);
            const isRead = request.method === 'GET';
            const delay = Number(searchParams.get('delay')) || Number(isRead ? simulation.loadingDelay : simulation.savingDelay);
            await wait(Math.min(delay || 40, 60000));
            if ((isRead ? simulation.loading : simulation.saving) === 'lost') {
                return request.socket.destroy();
            }
            const [status, body] = await handleApi(request, pathname, searchParams, simulation);
            return send(response, status, 'application/json', body ? JSON.stringify(body) : undefined);
        }
        if (pathname === '/preview/colleague' && request.method === 'POST') {
            return send(response, 200, 'application/json', JSON.stringify(changeAsColleague(searchParams.get('type'), searchParams.get('id'))));
        }
        if (pathname === '/preview/reset' && request.method === 'POST') {
            restore();
            return send(response, 204, 'application/json');
        }
        if (pathname === '/favicon.ico') {
            return send(response, 204, 'image/x-icon', '');
        }
        // Every other path is the page itself, so links the cockpit opens keep working.
        return send(response, 200, 'text/html; charset=utf-8', await readFile(PAGE));
    } catch (error) {
        const status = error.status || 500;
        return send(response, status, 'application/json', JSON.stringify({ error: { code: `preview.${status}`, message: error.message } }));
    }
}).listen(PORT, '127.0.0.1', () => {
    console.log(`Cockpit preview: http://localhost:${PORT}/`);
});
