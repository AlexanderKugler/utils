// Local preview for sales-cloud-cockpit.js: a stand-in CRM page with made-up data.
// Start with `npm run preview`, then open the printed address.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const PORT = Number(process.env.PORT) || 4173;
const PAGE = new URL('./sales-cloud.html', import.meta.url);
const SCRIPT = new URL('../sales-cloud-cockpit.js', import.meta.url);

const QUOTE_ID = '3f2b8c14-7d5e-4a91-b6c0-91e4d27fa853';
const ACCOUNT_ID = 'a81d40f7-22c9-4e6b-8f13-5b0c7e96d2a4';

const RECORDS = {
    [QUOTE_ID]: {
        value: {
            id: QUOTE_ID,
            displayId: '10482',
            name: 'Pump station retrofit, phase 2',
            status: 'IN_PROCESS',
            isBlocked: false,
            validTo: '2027-01-31',
            probability: 65,
            externalReference: null,
            account: { id: ACCOUNT_ID, displayId: '1000234', name: 'Example Waterworks' },
            totalNetAmount: { content: 48250.5, currencyCode: 'EUR' },
            items: [
                { lineNumber: 10, product: 'P-100', description: 'Centrifugal pump', quantity: 2, netAmount: 31800 },
                { lineNumber: 20, product: 'S-220', description: 'Pressure sensor', quantity: 6, netAmount: 4950.5 },
                { lineNumber: 30, product: 'SV-01', description: 'Installation on site', quantity: 1, netAmount: 11500 },
            ],
            adminData: { createdOn: '2026-12-02T08:14:22Z', updatedOn: '2026-12-18T15:41:07Z' },
        },
    },
    [ACCOUNT_ID]: {
        value: { id: ACCOUNT_ID, displayId: '1000234', formattedName: 'Example Waterworks', country: 'DE' },
    },
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function send(response, status, type, body) {
    response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    response.end(body);
}

createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url, `http://localhost:${PORT}`);
    if (pathname === '/sales-cloud-cockpit.js') {
        return send(response, 200, 'text/javascript; charset=utf-8', await readFile(SCRIPT));
    }
    if (pathname.startsWith('/api/')) {
        await wait(Number(searchParams.get('delay')) || 40);
        const status = Number(searchParams.get('status')) || 200;
        const record = RECORDS[pathname.split('/').pop()];
        return send(response, status, 'application/json', JSON.stringify(status < 400 ? record || { value: [] } : { error: status }));
    }
    if (pathname === '/favicon.ico') {
        return send(response, 204, 'image/x-icon', '');
    }
    // Every other path is the page itself, so links the cockpit opens keep working.
    return send(response, 200, 'text/html; charset=utf-8', await readFile(PAGE));
}).listen(PORT, '127.0.0.1', () => {
    console.log(`Cockpit preview: http://localhost:${PORT}/`);
});
