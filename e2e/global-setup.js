// Creates a fresh account through the public API and fills it with the seed
// data. Everything the tests need to compute expected values is written to
// e2e/.state.json.
import { request } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { todayWIB, buildTransactions, buildBudgets, buildObligations, CATEGORIES, WALLETS } from './seed.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const STATE_FILE = path.join(here, '.state.json');

async function ok(res, what) {
    if (!res.ok()) throw new Error(`${what} failed: ${res.status()} ${await res.text()}`);
    return (await res.json()).data;
}

export default async function globalSetup(config) {
    const baseURL = config.projects[0].use.baseURL;
    const today = todayWIB();
    const email = `e2e-${Date.now()}@example.com`;
    const password = 'E2eRahasia123';

    const anon = await request.newContext({ baseURL });
    await ok(await anon.post('/api/v1/auth/register', { data: { name: 'Pengguna E2E', email, phone: '081234567890', password } }), 'register');
    const login = await ok(await anon.post('/api/v1/auth/login', { data: { email, password } }), 'login');
    const api = await request.newContext({ baseURL, extraHTTPHeaders: { Authorization: `Bearer ${login.access_token}` } });

    for (const type of ['income', 'expense']) {
        for (const name of CATEGORIES[type]) {
            await ok(await api.post('/api/v1/categories', { data: { name, type, color: '#3b987b' } }), `category ${name}`);
        }
    }
    for (const w of WALLETS) {
        await ok(await api.post('/api/v1/wallets', { data: { name: w.name, balance: w.balance, color: '#3b987b' } }), `wallet ${w.name}`);
    }
    // Wallets as they are before any transaction, defaults from registration included.
    const walletsBefore = await ok(await api.get('/api/v1/wallets'), 'wallets');
    const categories = await ok(await api.get('/api/v1/categories'), 'categories');
    const catId = (name) => categories.find((c) => c.name === name).id;

    const transactions = buildTransactions(today);
    for (let i = 0; i < transactions.length; i += 2000) {
        const result = await ok(await api.post('/api/v1/transactions/import', { data: { transactions: transactions.slice(i, i + 2000) } }), 'import');
        const expected = Math.min(2000, transactions.length - i);
        if (result.skipped !== 0 || result.imported !== expected) {
            throw new Error(`import did not take every row: ${JSON.stringify(result).slice(0, 500)}`);
        }
    }

    for (const b of buildBudgets(today)) {
        await ok(await api.post('/api/v1/budgets', { data: { category_id: catId(b.category), amount: b.amount, month: b.month, year: b.year, period: b.period } }), `budget ${b.category}`);
    }

    const obligations = buildObligations(today);
    for (const o of obligations) {
        const created = await ok(await api.post('/api/v1/obligations', { data: { name: o.name, type: o.type, start_date: o.startDate, amount: o.amount } }), `obligation ${o.name}`);
        for (const period of o.paid) {
            await ok(await api.post(`/api/v1/obligations/${created.id}/checklist`, { data: { period } }), `checklist ${o.name} ${period}`);
        }
    }

    // What the server now holds, in its own order: the source of truth the
    // screens must match.
    const serverTransactions = await ok(await api.get('/api/v1/transactions'), 'list transactions');
    if (serverTransactions.length !== transactions.length) {
        throw new Error(`server has ${serverTransactions.length} transactions, seeded ${transactions.length}`);
    }
    const walletsAfter = await ok(await api.get('/api/v1/wallets'), 'wallets after');

    fs.writeFileSync(
        STATE_FILE,
        JSON.stringify({ email, password, today, transactions, serverTransactions, categories, walletsBefore, walletsAfter, obligations, budgets: buildBudgets(today) })
    );
    await anon.dispose();
    await api.dispose();
}
