// Pure money calculations used by the stores and pages.
//
// Everything here is covered by src/utils/finance.test.js, which checks each
// function against hand-computed fixtures and against the previous
// implementation on randomised data. Change the tests first if a rule changes.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const pad2 = (n) => String(n).padStart(2, '0');

// Calendar date in the device's local time zone as "YYYY-MM-DD".
// Do not use toISOString().slice(0, 10) for this: that is the UTC date, which in
// WIB is still "yesterday" between 00:00 and 07:00.
export function toLocalISODate(date = new Date()) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

// A transaction's date as "YYYY-MM-DD". The server stores that format, so this
// is normally a no-op. Anything else is read the way the app always read it
// (new Date(...) in local time), so a stray old record keeps counting in the
// same month it always did. Unreadable dates give ''.
export function txnDateKey(date) {
    if (typeof date === 'string' && ISO_DATE.test(date)) return date;
    if (!date) return '';
    const d = new Date(date);
    return Number.isNaN(d.getTime()) ? '' : toLocalISODate(d);
}

// month is 0-based (0 = January), as everywhere in the app.
function periodMatcher(month, year) {
    const hasMonth = month !== undefined && month !== null;
    const hasYear = year !== undefined && year !== null;
    if (hasYear && hasMonth) {
        const prefix = `${year}-${pad2(month + 1)}-`;
        return (key) => key.startsWith(prefix);
    }
    if (hasYear) {
        const prefix = `${year}-`;
        return (key) => key.startsWith(prefix);
    }
    if (hasMonth) {
        const mm = pad2(month + 1);
        return (key) => key !== '' && key.slice(5, 7) === mm;
    }
    return () => true;
}

export function totalByType(transactions, type, month, year) {
    const match = periodMatcher(month, year);
    let total = 0;
    for (const t of transactions) {
        if (t.type === type && match(txnDateKey(t.date))) total += t.amount;
    }
    return total;
}

// All-time income minus expense.
export function netBalance(transactions) {
    let total = 0;
    for (const t of transactions) {
        total += t.type === 'income' ? t.amount : -t.amount;
    }
    return total;
}

export function monthlyData(transactions, year) {
    const rows = Array.from({ length: 12 }, (_, month) => ({ month, income: 0, expense: 0, balance: 0 }));
    const prefix = `${year}-`;
    for (const t of transactions) {
        const key = txnDateKey(t.date);
        if (!key.startsWith(prefix)) continue;
        const row = rows[Number(key.slice(5, 7)) - 1];
        if (!row) continue;
        if (t.type === 'income') row.income += t.amount;
        else if (t.type === 'expense') row.expense += t.amount;
    }
    for (const row of rows) row.balance = row.income - row.expense;
    return rows;
}

// Largest first. Equal amounts are ordered by category id, as before.
export function categoryBreakdown(transactions, type, month, year) {
    const match = periodMatcher(month, year);
    const sums = new Map();
    for (const t of transactions) {
        if (t.type !== type || !match(txnDateKey(t.date))) continue;
        sums.set(t.categoryId, (sums.get(t.categoryId) || 0) + t.amount);
    }
    return [...sums.entries()]
        .map(([categoryId, amount]) => ({ categoryId: Number(categoryId), amount }))
        .sort((a, b) => b.amount - a.amount || compareIds(a.categoryId, b.categoryId));
}

function compareIds(a, b) {
    const aNaN = Number.isNaN(a);
    const bNaN = Number.isNaN(b);
    if (aNaN || bNaN) return aNaN === bNaN ? 0 : aNaN ? 1 : -1;
    return a - b;
}

// Expense per category for one month: Map(categoryId -> amount).
export function spentByCategory(transactions, month, year) {
    const match = periodMatcher(month, year);
    const spent = new Map();
    for (const t of transactions) {
        if (t.type !== 'expense' || !match(txnDateKey(t.date))) continue;
        spent.set(t.categoryId, (spent.get(t.categoryId) || 0) + t.amount);
    }
    return spent;
}

// Per-day totals of one type and category for a month: [{ day, amount }].
export function dailyTrend(transactions, type, categoryId, month, year) {
    if (!categoryId) return [];
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const rows = Array.from({ length: daysInMonth }, (_, i) => ({ day: i + 1, amount: 0 }));
    const prefix = `${year}-${pad2(month + 1)}-`;
    const target = parseInt(categoryId);
    for (const t of transactions) {
        if (t.type !== type || t.categoryId !== target) continue;
        const key = txnDateKey(t.date);
        if (!key.startsWith(prefix)) continue;
        const row = rows[Number(key.slice(8, 10)) - 1];
        if (row) row.amount += t.amount;
    }
    return rows;
}

// Income and expense for each of the last `days` days, oldest first.
export function lastDaysTotals(transactions, days, now = new Date()) {
    const rows = [];
    const index = new Map();
    for (let i = days - 1; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const row = { date: d, key: toLocalISODate(d), income: 0, expense: 0 };
        index.set(row.key, row);
        rows.push(row);
    }
    for (const t of transactions) {
        const row = index.get(txnDateKey(t.date));
        if (!row) continue;
        if (t.type === 'income') row.income += t.amount;
        else if (t.type === 'expense') row.expense += t.amount;
    }
    return rows;
}

// Newest first. Never mutates the input array. Within one day the input
// (server) order is kept, which is newest-created first.
export function filterTransactions(transactions, { type, categoryId, startDate, endDate, search } = {}) {
    const hasCategory = categoryId !== undefined && categoryId !== null && categoryId !== '';
    const targetCategory = hasCategory ? Number(categoryId) : null;
    const q = search ? search.toLowerCase() : '';
    const result = transactions.filter((t) => {
        if (type && t.type !== type) return false;
        if (hasCategory && Number(t.categoryId) !== targetCategory) return false;
        if (startDate && !(t.date >= startDate)) return false;
        if (endDate && !(t.date <= endDate)) return false;
        if (q && !((t.description || '').toLowerCase().includes(q) || String(t.amount).includes(q))) return false;
        return true;
    });
    return result.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
