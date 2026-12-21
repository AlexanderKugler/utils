// Made-up records. The envelope and most names follow the public Sales Cloud Version 2 API;
// fields that are not documented publicly are a plausible guess.

const QUOTE = '3f2b8c14-7d5e-4a91-b6c0-91e4d27fa853';
const VALVE_QUOTE = 'd94a7e05-81b6-4c2f-a3d9-0f62c5b8e714';
const LEAD = '7be2d6f0-35a8-4c17-9d42-c80f1e6a9b53';
const OPPORTUNITY = '6c0e91b2-4f3a-4d78-9a25-e7b1f8034c6d';

const person = (id, displayId, name) => ({ id, displayId, name });
export const USER = person('0b7c5e21-94d3-4f86-a1c8-6e2f9d5b3a70', '8000012', 'Robin Sample');
export const COLLEAGUE = person('19e4a8c6-2d70-4b5f-8e93-7f0a1c6d4b28', '8000017', 'Sam Placeholder');
const SAM = COLLEAGUE;

const WATERWORKS = person('a81d40f7-22c9-4e6b-8f13-5b0c7e96d2a4', '1000234', 'Example Waterworks');
const DAIRY = person('c25f7b90-6e14-4d3a-b7a8-19d0e4f862c3', '1000251', 'Sample Dairy');
const HARBOUR = person('e7304d1b-58af-4c92-9b06-a2f5c81e7d49', '1000268', 'Demo Harbour Services');
const KIM = person('58f1c3a9-6e27-4b04-8d5c-a290e47b1f36', '2000518', 'Kim Example');
const JO = person('91c6e0d4-7b38-4a5f-86d2-f4e09b17a3c5', '2000533', 'Jo Specimen');

const eur = (content) => ({ content, currencyCode: 'EUR' });
const admin = (createdOn, updatedOn, createdBy = USER, updatedBy = USER) => ({
    createdOn,
    createdBy: createdBy.id,
    createdByName: createdBy.name,
    updatedOn,
    updatedBy: updatedBy.id,
    updatedByName: updatedBy.name,
});
const sales = { salesOrganization: { displayId: '1010', name: 'Example Sales North' }, distributionChannel: 'DIRECT_SALES', division: 'WATER_TECHNOLOGY' };
// A new quote can still lack an account or contact, so missing parties are left out.
const partiesOf = (refs) => Object.entries(refs).filter(([, ref]) => ref)
    .map(([role, ref]) => ({ role, partyId: ref.id, partyDisplayId: ref.displayId, partyName: ref.name, isMain: true }));
const note = (text, createdOn, by = USER) => ({ text, createdOn, createdByName: by.name });
const activity = (type, subject, status, dueOn) => ({ type, subject, status, dueOn });

const quote = (id, displayId, name, status, account, contact, net, { items = [], ...more } = {}) => ({
    id,
    displayId,
    name,
    documentType: 'STANDARD_QUOTE',
    status,
    isBlocked: false,
    validFrom: '2026-12-02',
    validTo: '2027-01-31',
    requestedDate: '2027-02-15',
    probability: 50,
    marginPercent: 18.4,
    externalReference: null,
    account,
    contact,
    shipTo: account,
    owner: USER,
    ...sales,
    paymentTerms: 'NET_30_DAYS',
    incoterms: 'DAP',
    pricingStatus: items.length ? 'CALCULATED_SUCCESSFULLY' : 'NOT_CALCULATED',
    totalNetAmount: eur(net),
    totalTaxAmount: eur(Math.round(net * 19) / 100),
    totalGrossAmount: eur(Math.round(net * 119) / 100),
    items,
    priceComponents: [],
    parties: partiesOf({ ACCOUNT: account, CONTACT: contact, SHIP_TO: account, EMPLOYEE_RESPONSIBLE: USER }),
    notes: [],
    activities: [],
    relatedEntities: [],
    adminData: admin('2026-12-02T08:14:22Z', '2026-12-18T15:41:07Z'),
    ...more,
});

const lead = (id, displayId, name, status, qualificationLevel, source, score, account, contact, more = {}) => ({
    id,
    displayId,
    name,
    status,
    qualificationLevel,
    source,
    score,
    priority: 'NORMAL',
    account,
    contact,
    owner: USER,
    ...sales,
    startDate: '2026-12-01',
    endDate: '2027-02-26',
    expectedRevenue: eur(20000),
    campaign: null,
    productInterest: null,
    insight: { conversionLikelihood: score > 74 ? 'VERY_LIKELY_TO_CONVERT' : score > 50 ? 'LIKELY_TO_CONVERT' : 'LESS_LIKELY_TO_CONVERT', dynamicKeyFactors: [], staticKeyFactors: [] },
    activities: [],
    notes: [],
    relatedEntities: [],
    adminData: admin('2026-12-01T09:05:00Z', '2026-12-17T10:22:31Z'),
    ...more,
});

const accountRecord = (ref, city, more = {}) => ({
    id: ref.id,
    displayId: ref.displayId,
    formattedName: ref.name,
    role: 'CUSTOMER',
    status: 'ACTIVE',
    industry: 'UTILITIES',
    city,
    country: 'DE',
    phone: '+49 30 5550100',
    email: 'info@example.com',
    owner: USER,
    adminData: admin('2024-03-11T07:30:00Z', '2026-11-20T13:02:45Z', SAM),
    ...more,
});

const contactRecord = (ref, account, jobTitle, email) => ({
    id: ref.id,
    displayId: ref.displayId,
    formattedName: ref.name,
    status: 'ACTIVE',
    jobTitle,
    department: 'PURCHASING',
    phone: '+49 30 5550123',
    email,
    account,
    owner: USER,
    adminData: admin('2024-03-11T07:42:00Z', '2026-10-05T08:11:19Z', SAM),
});

const byId = (records) => new Map(records.map((record) => [record.id, record]));

export const COLLECTIONS = {
    salesQuotes: byId([
        quote(QUOTE, '10482', 'Pump station retrofit, phase 2', 'IN_PROCESS', WATERWORKS, KIM, 48250.5, {
            probability: 65,
            marginPercent: 21.7,
            items: [
                { lineNumber: 10, product: 'P-100', description: 'Centrifugal pump', quantity: 2, netPrice: 15900, netAmount: 31800 },
                { lineNumber: 20, product: 'S-220', description: 'Pressure sensor', quantity: 6, netPrice: 825.08, netAmount: 4950.5 },
                { lineNumber: 30, product: 'SV-01', description: 'Installation on site', quantity: 1, netPrice: 11500, netAmount: 11500 },
            ],
            priceComponents: [
                { type: 'LIST_PRICE', rate: null, amount: 50790 },
                { type: 'CUSTOMER_DISCOUNT', rate: -5, amount: -2539.5 },
                { type: 'VALUE_ADDED_TAX', rate: 19, amount: 9167.6 },
            ],
            notes: [note('Customer asked for installation in calendar week 7, outside the heating period.', '2026-12-16T12:30:00Z')],
            activities: [
                activity('APPOINTMENT', 'Walk through the offer with the customer', 'OPEN', '2027-01-12'),
                activity('TASK', 'Confirm delivery time of the pumps', 'COMPLETED', '2026-12-15'),
            ],
            relatedEntities: [{ relation: 'PREDECESSOR', type: 'opportunities', id: OPPORTUNITY, displayId: '7731', name: 'Service contract renewal', status: 'OPEN' }],
        }),
        quote(VALVE_QUOTE, '10467', 'Replacement valves with a deliberately long name to test truncation', 'OPEN', WATERWORKS, KIM, 7420, {
            validTo: '2026-12-31',
            items: [{ lineNumber: 10, product: 'V-310', description: 'Gate valve DN 100', quantity: 14, netPrice: 530, netAmount: 7420 }],
            adminData: admin('2026-11-24T10:03:00Z', '2026-12-09T09:12:54Z'),
        }),
        quote('2a6d9f13-c08e-4b75-94fa-7d31e5b0c826', '10471', 'Cooling circuit pumps', 'PENDING', DAIRY, JO, 18960, {
            owner: SAM,
            items: [{ lineNumber: 10, product: 'P-080', description: 'Circulation pump', quantity: 4, netPrice: 4740, netAmount: 18960 }],
            adminData: admin('2026-11-27T14:20:00Z', '2026-12-14T07:55:10Z', SAM, SAM),
        }),
        quote('b4e81c57-0a9d-4263-8f7e-5c2b16d9a0f4', '10455', 'Maintenance package 2027', 'WON', DAIRY, JO, 9800, {
            probability: 100,
            items: [{ lineNumber: 10, product: 'SV-12', description: 'Maintenance, 12 months', quantity: 1, netPrice: 9800, netAmount: 9800 }],
            adminData: admin('2026-11-10T08:00:00Z', '2026-12-04T16:18:40Z'),
        }),
        quote('f09b3e72-41d6-4a8c-b5e0-83c7a2f61d95', '10449', 'Quay water supply', 'LOST', HARBOUR, JO, 63400, {
            probability: 0,
            documentType: 'PROJECT_QUOTE',
            owner: SAM,
            items: [{ lineNumber: 10, product: 'W-500', description: 'Water supply point', quantity: 8, netPrice: 7925, netAmount: 63400 }],
            adminData: admin('2026-10-19T11:45:00Z', '2026-11-30T12:09:03Z', SAM, SAM),
        }),
        quote('6d15a0c8-9f42-4e37-a8b1-0e74d3c95f26', '10485', 'Spare parts for metering', 'OPEN', HARBOUR, JO, 0, {
            adminData: admin('2026-12-18T09:31:00Z', '2026-12-18T09:31:00Z'),
        }),
    ]),
    leads: byId([
        lead(LEAD, '5031', 'Leak detection for the district network', 'OPEN', 'HOT', 'TRADE_FAIR', 78, WATERWORKS, KIM, {
            priority: 'HIGH',
            expectedRevenue: eur(36500),
            campaign: 'Water Technology Days 2026',
            productInterest: 'Acoustic leak sensors',
            insight: {
                conversionLikelihood: 'VERY_LIKELY_TO_CONVERT',
                dynamicKeyFactors: [
                    { text: 'Number of phone calls is 2', isPositive: true },
                    { text: 'Presence of campaign', isPositive: true },
                    { text: 'No appointment in the last 14 days', isPositive: false },
                ],
                staticKeyFactors: [
                    { text: 'Owner employee is Robin Sample', isPositive: true },
                    { text: 'Start date is in quarter Q4', isPositive: false },
                ],
            },
            activities: [
                activity('TASK', 'Send the data sheet for the leak sensors', 'OPEN', '2026-12-22'),
                activity('APPOINTMENT', 'Demonstration on site', 'OPEN', '2027-01-14'),
                activity('PHONE_CALL', 'First call after the trade fair', 'COMPLETED', '2026-12-08'),
            ],
            notes: [note('Two districts report losses of about 12 %. The budget for 2027 is approved.', '2026-12-08T13:10:00Z')],
            relatedEntities: [{ relation: 'SUCCESSOR', type: 'salesQuotes', id: QUOTE, displayId: '10482', name: 'Pump station retrofit, phase 2', status: 'IN_PROCESS' }],
        }),
        lead('0f8a2c6e-b173-4d59-9e04-d6c5f1a87b32', '5034', 'Replacement of old flow meters', 'ACCEPTED', 'WARM', 'TELEPHONE_INQUIRY', 62, DAIRY, JO),
        lead('84d7e1b5-6c20-4f9a-8a36-2b9e0d5c7f14', '5027', 'Remote monitoring of wells', 'OPEN', 'COLD', 'CAMPAIGN', 41, HARBOUR, JO, { owner: SAM, expectedRevenue: eur(12500) }),
        lead('cb39f604-27e8-4a1d-b592-f7a0c4e6d183', '5019', 'Service contract for pumps', 'CONVERTED', 'HOT', 'EXTERNAL_PARTNER', 91, WATERWORKS, KIM, { expectedRevenue: eur(54000) }),
        lead('3e5c0b9a-f461-4872-8dc7-91b6e2a30d58', '5012', 'Mobile water treatment', 'DECLINED', 'COLD', 'WALK_IN', 22, HARBOUR, JO, { owner: SAM, expectedRevenue: eur(8000) }),
    ]),
    accounts: byId([accountRecord(WATERWORKS, 'Berlin'), accountRecord(DAIRY, 'Kiel', { industry: 'FOOD_AND_BEVERAGE' }), accountRecord(HARBOUR, 'Rostock', { industry: 'LOGISTICS' })]),
    contacts: byId([contactRecord(KIM, WATERWORKS, 'Head of Purchasing', 'kim@example.com'), contactRecord(JO, DAIRY, 'Technical Buyer', 'jo@example.com')]),
    opportunities: byId([{
        id: OPPORTUNITY,
        displayId: '7731',
        name: 'Service contract renewal',
        status: 'OPEN',
        salesPhase: 'IDENTIFY_OPPORTUNITY',
        probability: 40,
        closeDate: '2027-03-31',
        expectedRevenue: eur(54000),
        account: WATERWORKS,
        contact: KIM,
        owner: USER,
        adminData: admin('2026-11-05T09:00:00Z', '2026-12-11T14:27:33Z'),
    }]),
};

// What a new record gets in addition to the fields the page sends
export const DEFAULTS = {
    salesQuotes: ({ account = null, contact = null }) => quote(null, null, '', 'OPEN', account, contact, 0),
    leads: ({ account = null, contact = null }) => lead(null, null, '', 'OPEN', 'WARM', 'WALK_IN', 50, account, contact),
};

// Change history per record, newest first; the page reads it from its own service.
export const CHANGES = new Map([
    [QUOTE, [
        { changedOn: '2026-12-18T15:41:07Z', changedByName: USER.name, field: 'probability', oldValue: 50, newValue: 65 },
        { changedOn: '2026-12-10T09:20:15Z', changedByName: SAM.name, field: 'status', oldValue: 'OPEN', newValue: 'IN_PROCESS' },
    ]],
    [LEAD, [
        { changedOn: '2026-12-17T10:22:31Z', changedByName: USER.name, field: 'qualificationLevel', oldValue: 'WARM', newValue: 'HOT' },
    ]],
]);
