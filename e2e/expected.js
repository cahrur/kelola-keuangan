// Expected figures, computed straight from what the server stores.
// Deliberately written from scratch: nothing here imports app code, so a bug in
// the app's calculations cannot hide behind the same bug in the test.
import fs from 'node:fs';
import { STATE_FILE } from './global-setup.js';

export function loadState() {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
}

const sum = (rows) => rows.reduce((s, t) => s + t.amount, 0);

export function inMonth(rows, prefix) {
    return rows.filter((t) => t.date.slice(0, 7) === prefix);
}

export function monthTotals(rows, prefix) {
    const month = inMonth(rows, prefix);
    return {
        income: sum(month.filter((t) => t.type === 'income')),
        expense: sum(month.filter((t) => t.type === 'expense')),
    };
}

export function allTimeNet(rows) {
    return sum(rows.filter((t) => t.type === 'income')) - sum(rows.filter((t) => t.type === 'expense'));
}

// { categoryName: amount } for one month and type.
export function byCategory(rows, prefix, type, categories) {
    const out = {};
    for (const t of inMonth(rows, prefix)) {
        if (t.type !== type) continue;
        const name = categories.find((c) => c.id === t.category_id)?.name || 'Lainnya';
        out[name] = (out[name] || 0) + t.amount;
    }
    return out;
}

export function walletBalancesAfter(state) {
    const balances = {};
    for (const w of state.walletsBefore) balances[w.id] = w.balance;
    for (const t of state.serverTransactions) {
        if (t.wallet_id == null) continue;
        balances[t.wallet_id] += t.type === 'income' ? t.amount : -t.amount;
    }
    return balances;
}

// Transactions page: newest date first, server order within a day.
export function searchResults(rows, { search, type, categoryId, from, to }) {
    const q = search?.toLowerCase();
    return rows.filter((t) =>
        (!q || t.description.toLowerCase().includes(q) || String(t.amount).includes(q)) &&
        (!type || t.type === type) &&
        (!categoryId || t.category_id === categoryId) &&
        (!from || t.date >= from) &&
        (!to || t.date <= to)
    );
}

// Periods of an obligation from its start month up to today, inclusive.
export function obligationProgress(o, today) {
    const [sy, sm] = o.startDate.split('-').map(Number);
    const [ty, tm] = today.split('-').map(Number);
    let total;
    if (o.type === 'monthly') total = (ty - sy) * 12 + (tm - sm) + 1;
    else total = ty - sy + 1;
    const paid = o.paid.length;
    return { paid, total, pct: Math.round((paid / total) * 100) };
}

// "Rp 1.234.567", "-Rp 1.234" or "Rp -1.234" -> number. Amounts in the seed are whole rupiah.
export function parseRupiah(text) {
    const negative = /[-−]/.test(text);
    const digits = text.replace(/[^\d]/g, '');
    const n = Number(digits);
    return negative ? -n : n;
}
