// Money calculations: hand-computed fixtures, plus equivalence with the
// previous implementation (finance.legacy.js) on randomised data.
// Runs with TZ=Asia/Jakarta (see package.json "test" script).
import { describe, it, expect } from 'vitest';
import {
    toLocalISODate,
    txnDateKey,
    totalByType,
    netBalance,
    monthlyData,
    categoryBreakdown,
    spentByCategory,
    dailyTrend,
    lastDaysTotals,
    filterTransactions,
} from './finance';
import {
    legacyFilter,
    legacyTransactionsPage,
    legacyTotalByType,
    legacyMonthlyData,
    legacyCategoryBreakdown,
    legacySpentForCategory,
    legacyDailyTrend,
    legacyBalance,
    legacyChart,
} from './finance.legacy';

// ---------- deterministic random data ----------

function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const WORDS = ['Makan', 'siang', 'Gaji', 'bensin', 'Kopi', 'listrik', 'PLN', 'parkir', 'Belanja', 'bonus', 'Token 50', 'Grab'];

function makeTransactions(seed, count) {
    const r = rng(seed);
    const pick = (arr) => arr[Math.floor(r() * arr.length)];
    const txns = [];
    for (let i = 0; i < count; i++) {
        const year = 2024 + Math.floor(r() * 3); // 2024..2026
        const month = 1 + Math.floor(r() * 12);
        const day = 1 + Math.floor(r() * new Date(year, month, 0).getDate());
        const type = r() < 0.3 ? 'income' : 'expense';
        let amount;
        const kind = r();
        if (kind < 0.6) amount = (1 + Math.floor(r() * 500)) * 1000; // round rupiah
        else if (kind < 0.8) amount = Math.floor(r() * 50_000_000) + 1; // large, odd
        else if (kind < 0.95) amount = Math.round(r() * 1_000_000) / 100; // cents, float-unfriendly
        else amount = 25000; // repeated value -> ties
        txns.push({
            id: i + 1,
            type,
            amount,
            description: `${pick(WORDS)} ${pick(WORDS)}`,
            categoryId: type === 'income' ? 1 + Math.floor(r() * 4) : 5 + Math.floor(r() * 8),
            walletId: 1 + Math.floor(r() * 3),
            date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        });
    }
    // Server order: newest date first, then newest created first.
    return txns.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
}

const DATASETS = [
    makeTransactions(1, 3000),
    makeTransactions(42, 1500),
    makeTransactions(2026, 5000),
    makeTransactions(7, 40),
    [],
];
const YEARS = [2023, 2024, 2025, 2026, 2027];
const MONTHS = [...Array(12).keys()];

// ---------- environment ----------

describe('environment', () => {
    it('runs in WIB so the legacy Date-based code behaves as it does for users', () => {
        expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(-420);
    });
});

// ---------- hand-computed fixtures ----------

const FIXTURE = [
    { id: 1, type: 'income', amount: 10_000_000, description: 'Gaji Desember', categoryId: 1, walletId: 1, date: '2026-12-01' },
    { id: 2, type: 'expense', amount: 150_000, description: 'Makan siang', categoryId: 5, walletId: 1, date: '2026-12-01' },
    { id: 3, type: 'expense', amount: 2_500_000.5, description: 'Sewa kos', categoryId: 6, walletId: 2, date: '2026-12-05' },
    { id: 4, type: 'income', amount: 500_000, description: 'Bonus', categoryId: 2, walletId: 1, date: '2026-12-31' },
    { id: 5, type: 'expense', amount: 75_000, description: 'Bensin', categoryId: 5, walletId: 1, date: '2026-11-30' },
    { id: 6, type: 'expense', amount: 1_000_000, description: 'Kado', categoryId: 7, walletId: 3, date: '2025-12-15' },
    { id: 7, type: 'income', amount: 9_000_000, description: 'Gaji Januari', categoryId: 1, walletId: 1, date: '2027-01-01' },
];

describe('hand-computed totals', () => {
    it('totals per type and month', () => {
        expect(totalByType(FIXTURE, 'income', 11, 2026)).toBe(10_500_000);
        expect(totalByType(FIXTURE, 'expense', 11, 2026)).toBe(2_650_000.5);
        expect(totalByType(FIXTURE, 'expense', 10, 2026)).toBe(75_000);
        // Month boundaries: 30 Nov and 1 Jan must not leak into December.
        expect(totalByType(FIXTURE, 'income', 0, 2027)).toBe(9_000_000);
        // Year only, and no period at all.
        expect(totalByType(FIXTURE, 'expense', undefined, 2026)).toBe(2_725_000.5);
        expect(totalByType(FIXTURE, 'expense')).toBe(3_725_000.5);
        // Month without year: December of every year.
        expect(totalByType(FIXTURE, 'expense', 11)).toBe(3_650_000.5);
    });

    it('all-time balance', () => {
        expect(netBalance(FIXTURE)).toBe(19_500_000 - 3_725_000.5);
    });

    it('monthly rows', () => {
        const rows = monthlyData(FIXTURE, 2026);
        expect(rows).toHaveLength(12);
        expect(rows[11]).toEqual({ month: 11, income: 10_500_000, expense: 2_650_000.5, balance: 7_849_999.5 });
        expect(rows[10]).toEqual({ month: 10, income: 0, expense: 75_000, balance: -75_000 });
        expect(rows[0]).toEqual({ month: 0, income: 0, expense: 0, balance: 0 });
        const yearIncome = rows.reduce((s, r) => s + r.income, 0);
        expect(yearIncome).toBe(totalByType(FIXTURE, 'income', undefined, 2026));
    });

    it('category breakdown, largest first', () => {
        expect(categoryBreakdown(FIXTURE, 'expense', 11, 2026)).toEqual([
            { categoryId: 6, amount: 2_500_000.5 },
            { categoryId: 5, amount: 150_000 },
        ]);
    });

    it('category breakdown orders equal amounts by category id, like before', () => {
        // Category 9 appears first, but 6 and 9 tie: the old code listed 6 first.
        const ties = [
            { type: 'expense', amount: 100, categoryId: 9, date: '2026-12-03' },
            { type: 'expense', amount: 50, categoryId: 7, date: '2026-12-02' },
            { type: 'expense', amount: 60, categoryId: 6, date: '2026-12-01' },
            { type: 'expense', amount: 40, categoryId: 6, date: '2026-12-01' },
            { type: 'expense', amount: 50, categoryId: 2, date: '2026-12-01' },
        ];
        const expected = [
            { categoryId: 6, amount: 100 },
            { categoryId: 9, amount: 100 },
            { categoryId: 2, amount: 50 },
            { categoryId: 7, amount: 50 },
        ];
        expect(categoryBreakdown(ties, 'expense', 11, 2026)).toEqual(expected);
        expect(legacyCategoryBreakdown(ties, 'expense', 11, 2026)).toEqual(expected);
    });

    it('budget spending per category', () => {
        const spent = spentByCategory(FIXTURE, 11, 2026);
        expect(spent.get(5)).toBe(150_000);
        expect(spent.get(6)).toBe(2_500_000.5);
        expect(spent.get(7)).toBeUndefined(); // December 2025, not 2026
        expect(spent.get(1)).toBeUndefined(); // income never counts as spending
    });

    it('daily trend', () => {
        const rows = dailyTrend(FIXTURE, 'income', '1', 11, 2026);
        expect(rows).toHaveLength(31);
        expect(rows[0]).toEqual({ day: 1, amount: 10_000_000 });
        expect(rows.filter((r) => r.amount !== 0)).toHaveLength(1);
        expect(dailyTrend(FIXTURE, 'income', '', 11, 2026)).toEqual([]);
        expect(dailyTrend(FIXTURE, 'expense', 5, 1, 2028)).toHaveLength(29); // leap year February
    });

    it('filters without touching the input array', () => {
        const input = [...FIXTURE];
        const before = input.map((t) => t.id);
        const result = filterTransactions(input, { search: 'gaji' });
        expect(result.map((t) => t.id)).toEqual([7, 1]);
        expect(input.map((t) => t.id)).toEqual(before);
        expect(filterTransactions(input, { search: '2500000.5' }).map((t) => t.id)).toEqual([3]);
        expect(filterTransactions(input, { type: 'expense', categoryId: '5' }).map((t) => t.id)).toEqual([2, 5]);
        expect(filterTransactions(input, { startDate: '2026-12-01', endDate: '2026-12-05' }).map((t) => t.id)).toEqual([3, 1, 2]);
    });
});

// ---------- local dates (the WIB midnight bug) ----------

describe('local calendar dates', () => {
    it('uses the local date, not the UTC one, just after midnight', () => {
        const justAfterMidnight = new Date(2026, 11, 10, 0, 30);
        expect(justAfterMidnight.toISOString().slice(0, 10)).toBe('2026-12-09'); // the old, wrong value
        expect(toLocalISODate(justAfterMidnight)).toBe('2026-12-10');
        expect(toLocalISODate(new Date(2026, 11, 10, 23, 59))).toBe('2026-12-10');
    });

    it('chart of the last 7 days counts today even at 00:30', () => {
        const txns = [{ type: 'expense', amount: 1000, date: '2026-12-10' }, { type: 'income', amount: 5, date: '2026-12-04' }, { type: 'income', amount: 7, date: '2026-12-03' }];
        const rows = lastDaysTotals(txns, 7, new Date(2026, 11, 10, 0, 30));
        expect(rows.map((r) => r.key)).toEqual(['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']);
        expect(rows[6].expense).toBe(1000);
        expect(rows[0].income).toBe(5);
    });

    it('reads non-ISO dates the way the old code did', () => {
        expect(txnDateKey('2026-12-01')).toBe('2026-12-01');
        expect(txnDateKey('2026-12-01T20:00:00Z')).toBe('2026-12-02'); // 03:00 WIB next day
        expect(txnDateKey('')).toBe('');
        expect(txnDateKey(null)).toBe('');
        expect(txnDateKey('bukan tanggal')).toBe('');
        const odd = [
            { type: 'expense', amount: 10, date: '2026-12-01T20:00:00Z' },
            { type: 'expense', amount: 20, date: 'Dec 5, 2026' },
            { type: 'expense', amount: 40, date: 'bukan tanggal' },
        ];
        for (const m of MONTHS) {
            expect(totalByType(odd, 'expense', m, 2026)).toBe(legacyTotalByType(odd, 'expense', m, 2026));
        }
    });
});

// ---------- equivalence with the old implementation ----------

describe.each(DATASETS.map((d, i) => [i, d]))('same results as before, dataset %i', (_, txns) => {
    it('total per type for every month and year', () => {
        for (const type of ['income', 'expense']) {
            expect(totalByType(txns, type)).toBe(legacyTotalByType(txns, type));
            for (const year of YEARS) {
                expect(totalByType(txns, type, undefined, year)).toBe(legacyTotalByType(txns, type, undefined, year));
                for (const month of MONTHS) {
                    expect(totalByType(txns, type, month, year)).toBe(legacyTotalByType(txns, type, month, year));
                }
            }
            for (const month of MONTHS) {
                expect(totalByType(txns, type, month)).toBe(legacyTotalByType(txns, type, month));
            }
        }
    });

    it('monthly report rows', () => {
        for (const year of YEARS) {
            expect(monthlyData(txns, year)).toEqual(legacyMonthlyData(txns, year));
        }
    });

    it('category breakdown including order of equal amounts', () => {
        for (const type of ['income', 'expense']) {
            for (const year of YEARS) {
                for (const month of MONTHS) {
                    expect(categoryBreakdown(txns, type, month, year)).toEqual(legacyCategoryBreakdown(txns, type, month, year));
                }
            }
        }
    });

    it('budget spending for every category and month', () => {
        for (const year of YEARS) {
            for (const month of MONTHS) {
                const spent = spentByCategory(txns, month, year);
                for (let cat = 1; cat <= 13; cat++) {
                    expect(spent.get(cat) || 0).toBe(legacySpentForCategory(txns, cat, month, year));
                }
            }
        }
    });

    it('daily trend per category', () => {
        for (const year of [2024, 2026]) {
            for (const month of MONTHS) {
                for (const type of ['income', 'expense']) {
                    for (const cat of ['1', '3', '5', '9', '12']) {
                        expect(dailyTrend(txns, type, cat, month, year)).toEqual(legacyDailyTrend(txns, type, cat, month, year));
                    }
                }
            }
        }
    });

    it('all-time balance', () => {
        expect(netBalance(txns)).toBe(legacyBalance(txns));
    });

    it('7-day chart at midday (where the old code was right)', () => {
        for (const now of [new Date(2026, 11, 10, 12), new Date(2025, 0, 3, 15), new Date(2024, 2, 1, 9)]) {
            const rows = lastDaysTotals(txns, 7, now).map(({ income, expense }) => ({ income, expense }));
            expect(rows).toEqual(legacyChart(txns, 7, now));
        }
    });

    it('transaction list search and filters', () => {
        const cases = [
            {},
            { type: 'income' },
            { type: 'expense', categoryId: '7' },
            { categoryId: 2 },
            { search: 'gaji' },
            { search: 'KOPI' },
            { search: '25000' },
            { search: 'tidak ada' },
            { dateFrom: '2025-03-01', dateTo: '2025-03-31' },
            { type: 'expense', search: 'makan', dateFrom: '2026-01-01' },
            { dateTo: '2024-06-30' },
        ];
        for (const c of cases) {
            const expected = legacyTransactionsPage([...txns], c);
            const actual = filterTransactions(txns, {
                type: c.type,
                categoryId: c.categoryId,
                search: c.search,
                startDate: c.dateFrom,
                endDate: c.dateTo,
            });
            expect(actual.map((t) => t.id)).toEqual(expected.map((t) => t.id));
        }
        // And the old store method agrees with the plain filter.
        expect(filterTransactions(txns, { type: 'expense' }).map((t) => t.id)).toEqual(
            legacyFilter([...txns], { type: 'expense' }).map((t) => t.id)
        );
    });
});

describe('paging never changes totals', () => {
    it('the full filtered list is what gets paged', () => {
        const txns = DATASETS[2];
        const filtered = filterTransactions(txns, { type: 'expense' });
        const pages = [];
        for (let i = 0; i < filtered.length; i += 50) pages.push(filtered.slice(i, i + 50));
        expect(pages.flat()).toEqual(filtered);
        expect(filtered.reduce((s, t) => s + t.amount, 0)).toBe(totalByType(txns, 'expense'));
    });
});
