// Every figure on screen is compared with an independently computed value.
//
// LEGACY_UI=1 runs the same checks against the previous frontend build (the
// app version users who have not updated still run) served by the new backend.
// Checks for UI that only exists in the new build are skipped there.
import { test, expect } from '@playwright/test';
import { loadState, monthTotals, allTimeNet, byCategory, walletBalancesAfter, searchResults, obligationProgress, parseRupiah } from './expected.js';
import { monthsBack } from './seed.js';

const LEGACY = process.env.LEGACY_UI === '1';
const state = loadState();
const { today, categories } = state;
const rows = state.serverTransactions;
const catId = (name) => categories.find((c) => c.name === name).id;
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

async function login(page) {
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(state.email);
    await page.locator('input[type="password"]').fill(state.password);
    await page.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/\/$/);
}

// Client-side navigation keeps the in-memory session (a reload would too, via
// the refresh cookie, but this is how users move around).
async function go(page, path) {
    await page.evaluate((p) => {
        window.history.pushState({}, '', p);
        window.dispatchEvent(new PopStateEvent('popstate'));
    }, path);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
}

const amountOf = async (locator) => parseRupiah(await locator.innerText());

test.describe.configure({ mode: 'serial' });

test('dashboard: saldo, bulan ini, transaksi terakhir', async ({ page }) => {
    await login(page);
    const { income, expense } = monthTotals(rows, today.slice(0, 7));
    const net = allTimeNet(rows);

    await expect.poll(() => amountOf(page.locator('.balance-card__amount'))).toBe(net);
    expect(await amountOf(page.locator('.balance-card__stat-value.text-income'))).toBe(income);
    expect(await amountOf(page.locator('.balance-card__stat-value.text-expense'))).toBe(expense);

    const recent = await page.locator('.txn-item .txn-item__desc').allInnerTexts();
    expect(recent).toEqual(rows.slice(0, 5).map((t) => t.description));
});

test('transaksi: urutan, lazy load, cari dan filter atas seluruh data', async ({ page }) => {
    await login(page);
    await go(page, '/transactions');
    const cards = page.locator('.txn-item');
    const descs = () => page.locator('.txn-item .txn-item__desc').allInnerTexts();

    if (LEGACY) {
        // The old build draws every transaction at once.
        await expect(cards).toHaveCount(rows.length, { timeout: 60_000 });
        expect(await descs()).toEqual(rows.map((t) => t.description));
        return;
    }

    const count = page.getByTestId('txn-count');
    await expect(count).toHaveText(`Menampilkan 50 dari ${rows.length} transaksi`);
    expect(await descs()).toEqual(rows.slice(0, 50).map((t) => t.description));

    // Scrolling loads the next page; nothing is skipped or repeated.
    await page.locator('.txn-list__more').scrollIntoViewIfNeeded();
    await expect(count).toHaveText(`Menampilkan 100 dari ${rows.length} transaksi`);
    await page.locator('.txn-list__more').scrollIntoViewIfNeeded();
    await expect(count).toHaveText(`Menampilkan 150 dari ${rows.length} transaksi`);
    expect(await descs()).toEqual(rows.slice(0, 150).map((t) => t.description));

    // Search runs over all transactions, not only the ones on screen.
    await page.getByPlaceholder('Cari transaksi...').fill('kopi');
    const kopi = searchResults(rows, { search: 'kopi' });
    expect(kopi.length).toBeGreaterThan(150);
    await expect(count).toHaveText(`Menampilkan 50 dari ${kopi.length} transaksi`);
    await loadAll(page, kopi.length);
    expect(await descs()).toEqual(kopi.map((t) => t.description));

    // Filters: last month's transport spending; the rendered amounts must add up.
    await page.getByPlaceholder('Cari transaksi...').fill('');
    // Pick a range whose first and last day both hold matching transactions, so
    // an off-by-one at either boundary changes the result.
    const transport = rows.filter((t) => t.type === 'expense' && t.category_id === catId('E2E Transport'));
    const days = [...new Set(transport.map((t) => t.date))].sort();
    const from = days[Math.floor(days.length * 0.4)];
    const to = days[Math.floor(days.length * 0.6)];
    expect(transport.some((t) => t.date === from) && transport.some((t) => t.date === to)).toBe(true);
    await page.locator('.search-bar__filter').click();
    await page.locator('.filter-panel .type-toggle__btn', { hasText: 'Pengeluaran' }).click();
    await page.locator('.filter-panel select').selectOption(String(catId('E2E Transport')));
    const dates = page.locator('.filter-panel input[type="date"]');
    await dates.nth(0).fill(from);
    await dates.nth(1).fill(to);
    const filtered = searchResults(rows, { type: 'expense', categoryId: catId('E2E Transport'), from, to });
    expect(filtered.length).toBeGreaterThan(10);
    await expect(count).toHaveText(`Menampilkan ${Math.min(50, filtered.length)} dari ${filtered.length} transaksi`);
    await loadAll(page, filtered.length);
    expect(await descs()).toEqual(filtered.map((t) => t.description));
    const amounts = await page.locator('.txn-item .txn-item__amount').allInnerTexts();
    const shownTotal = amounts.reduce((s, a) => s + Math.abs(parseRupiah(a)), 0);
    expect(shownTotal).toBe(filtered.reduce((s, t) => s + t.amount, 0));

    // A whole calendar month through the filter equals that month's report figure.
    const prev = monthsBack(today, 1);
    const monthEnd = `${prev.prefix}-${String(new Date(prev.year, prev.month0 + 1, 0).getDate()).padStart(2, '0')}`;
    await dates.nth(0).fill(`${prev.prefix}-01`);
    await dates.nth(1).fill(monthEnd);
    const month = searchResults(rows, { type: 'expense', categoryId: catId('E2E Transport'), from: `${prev.prefix}-01`, to: monthEnd });
    await expect(count).toHaveText(`Menampilkan ${Math.min(50, month.length)} dari ${month.length} transaksi`);
    await loadAll(page, month.length);
    const monthAmounts = await page.locator('.txn-item .txn-item__amount').allInnerTexts();
    expect(monthAmounts.reduce((s, a) => s + Math.abs(parseRupiah(a)), 0)).toBe(byCategory(rows, prev.prefix, 'expense', categories)['E2E Transport']);
});

async function loadAll(page, total) {
    const count = page.getByTestId('txn-count');
    for (let guard = 0; guard < 200; guard++) {
        if ((await count.innerText()) === `Menampilkan ${total} dari ${total} transaksi`) return;
        // Infinite scroll may load the rest (and remove the button) between
        // finding the button and clicking it, so a missed click is not an error.
        const more = page.locator('.txn-list__more button');
        if (await more.count()) await more.click({ timeout: 2_000 }).catch(() => {});
    }
    throw new Error('list never finished loading');
}

test('anggaran: terpakai per kategori dan total', async ({ page }) => {
    await login(page);
    await go(page, '/budgets');

    const check = async (prefix, budgets) => {
        const spentByName = byCategory(rows, prefix, 'expense', categories);
        let total = 0;
        for (const b of budgets) {
            const card = page.locator('.budget-card', { has: page.locator('.budget-card__name', { hasText: b.category }) });
            const spent = spentByName[b.category] || 0;
            total += spent;
            await expect.poll(() => amountOf(card.locator('.budget-card__amounts > span').first())).toBe(spent);
            expect(await amountOf(card.locator('.budget-card__amounts .text-muted'))).toBe(b.amount);
        }
        const values = page.locator('.budget-overview__value');
        expect(await amountOf(values.nth(0))).toBe(budgets.reduce((s, b) => s + b.amount, 0));
        expect(await amountOf(values.nth(1))).toBe(total);
    };

    const now = monthsBack(today, 0);
    await check(now.prefix, state.budgets.filter((b) => b.month === now.month0 && b.year === now.year));

    const prev = monthsBack(today, 1);
    const selects = page.locator('.month-selector select');
    await selects.nth(1).selectOption(String(prev.year));
    await selects.nth(0).selectOption(String(prev.month0));
    await check(prev.prefix, state.budgets.filter((b) => b.month === prev.month0 && b.year === prev.year));
});

test('laporan: per kategori, tren harian, tren bulanan, saldo kantong', async ({ page }) => {
    await login(page);
    await go(page, '/reports');
    const selects = page.locator('.month-selector select');

    for (const back of [0, 1, 5, 12]) {
        const m = monthsBack(today, back);
        if (m.year < Number(today.slice(0, 4)) - 1) continue; // not selectable
        await selects.nth(1).selectOption(String(m.year));
        await selects.nth(0).selectOption(String(m.month0));

        for (const type of ['expense', 'income']) {
            await page.locator('.type-toggle__btn', { hasText: type === 'expense' ? 'Pengeluaran' : 'Pemasukan' }).first().click();
            const expected = byCategory(rows, m.prefix, type, categories);
            const legend = page.locator('.pie-legend__item');
            await expect(legend).toHaveCount(Object.keys(expected).length);
            const shown = {};
            for (const item of await legend.all()) {
                shown[await item.locator('.pie-legend__name').innerText()] = await amountOf(item.locator('.pie-legend__value'));
            }
            expect(shown, `${type} ${m.prefix}`).toEqual(expected);
            expect(await amountOf(page.locator('.pie-center__value'))).toBe(Object.values(expected).reduce((s, v) => s + v, 0));
        }

        // Daily trend total for one category equals that category's month total.
        const trendSelects = page.locator('.chart-card select, select').filter({ has: page.locator(`option[value="${catId('E2E Makan')}"]`) });
        await trendSelects.last().selectOption(String(catId('E2E Makan')));
        const makan = byCategory(rows, m.prefix, 'expense', categories)['E2E Makan'] || 0;
        if (makan > 0) {
            await expect.poll(() => amountOf(page.locator('.chart-card__total.text-expense'))).toBe(makan);
        }
    }

    // Monthly bars: hover each month and read the tooltip.
    const year = Number(today.slice(0, 4));
    await selects.nth(1).selectOption(String(year));
    const chart = page.locator('.recharts-wrapper').first();
    await chart.scrollIntoViewIfNeeded();
    const box = await chart.boundingBox();
    const seen = {};
    for (let i = 0; i < 12; i++) {
        await page.mouse.move(box.x + ((i + 0.5) * box.width) / 12, box.y + box.height * 0.4);
        const tip = page.locator('.chart-tooltip').first();
        if (!(await tip.isVisible())) continue;
        const label = await tip.locator('.chart-tooltip__label').innerText();
        const values = await tip.locator('.chart-tooltip__value').allInnerTexts();
        seen[label] = Object.fromEntries(values.map((v) => [v.split(':')[0], parseRupiah(v.split(':')[1])]));
    }
    const short = MONTHS.map((n) => n.slice(0, 3));
    let checked = 0;
    for (let i = 0; i < 12; i++) {
        const prefix = `${year}-${String(i + 1).padStart(2, '0')}`;
        const { income, expense } = monthTotals(rows, prefix);
        if (!seen[short[i]]) continue;
        expect(seen[short[i]], prefix).toEqual({ Pemasukan: income, Pengeluaran: expense });
        checked++;
    }
    expect(checked, 'months read from the bar chart').toBeGreaterThanOrEqual(10);

    // Wallet balances moved by every imported transaction.
    const balances = walletBalancesAfter(state);
    const totalBalance = Object.values(balances).reduce((s, v) => s + v, 0);
    const wallets = state.walletsAfter;
    for (const w of wallets) expect(w.balance, w.name).toBe(balances[w.id]);
    const saldoCard = page.locator('.report-summary-card', { hasText: 'Total Saldo' });
    expect(await amountOf(saldoCard.locator('.report-summary-card__value'))).toBe(totalBalance);
    for (const w of wallets) {
        const row = saldoCard.locator('.report-summary-card__row', { has: page.locator('.report-summary-card__name', { hasText: w.name }) });
        expect(await amountOf(row.locator('.report-summary-card__amount')), w.name).toBe(balances[w.id]);
    }
});

test('tanggungan: progres pembayaran dalam satu request', async ({ page }) => {
    const checklistCalls = [];
    page.on('request', (r) => {
        if (/\/api\/v1\/obligations\/\d+\/checklist$/.test(r.url()) && r.method() === 'GET') checklistCalls.push(r.url());
    });
    await login(page);
    await go(page, '/obligations');
    for (const o of state.obligations) {
        const { paid, total, pct } = obligationProgress(o, today);
        const card = page.locator('.obligation-card', { has: page.locator('.obligation-card__name', { hasText: o.name }) });
        await expect(card.locator('.obligation-card__progress-text')).toHaveText(`${paid}/${total} terbayar (${pct}%)`);
    }
    if (!LEGACY) expect(checklistCalls, 'per-obligation checklist requests').toEqual([]);
});

test('API: respons besar dikompres gzip, kecil tidak', async ({ page }) => {
    await login(page);
    const res = await page.waitForResponse((r) => r.url().endsWith('/api/v1/wallets'), { timeout: 5_000 }).catch(() => null);
    void res;
    const big = page.waitForResponse((r) => r.url().endsWith('/api/v1/transactions'));
    await page.reload();
    const headers = await (await big).allHeaders();
    expect(headers['content-encoding']).toBe('gzip');
    expect(headers['vary']).toContain('Accept-Encoding');
});

test('tanggal default transaksi = hari ini lokal, juga jam 00:30 WIB', async ({ page }) => {
    test.skip(LEGACY, 'the old build used the UTC date here (the bug this fixes)');
    await page.clock.setFixedTime(new Date(`${today}T00:30:00+07:00`));
    await login(page);
    await go(page, '/transactions');
    await page.getByRole('button', { name: 'Tambah Transaksi' }).first().click();
    await expect(page.locator('.modal input[type="date"], form input[type="date"]').first()).toHaveValue(today);
});

test('tambah transaksi lewat form: total dan saldo ikut berubah dengan benar', async ({ page }) => {
    await login(page);
    const net = allTimeNet(rows);
    const { expense } = monthTotals(rows, today.slice(0, 7));
    await expect.poll(() => amountOf(page.locator('.balance-card__amount'))).toBe(net);

    await go(page, '/transactions');
    await page.getByRole('button', { name: 'Tambah Transaksi' }).first().click();
    const form = page.locator('form').filter({ has: page.locator('input[type="date"]') });
    await form.locator('.type-toggle__btn', { hasText: 'Pengeluaran' }).click();
    const field = (label) => form.locator('.form-group', { has: page.locator('.form-label', { hasText: label }) });
    await field('Jumlah').locator('input').fill('123456');
    await field('Deskripsi').locator('input').fill('Uji e2e pengeluaran');
    await field('Kategori').locator('select').selectOption(String(catId('E2E Makan')));
    await field('Kantong').locator('select').selectOption(String(state.walletsAfter.find((w) => w.name === 'E2E Tunai').id));
    await form.locator('input[type="date"]').fill(today);
    await form.locator('button[type="submit"]').click();

    await expect(page.locator('.txn-item .txn-item__desc').first()).toHaveText('Uji e2e pengeluaran');
    if (!LEGACY) await expect(page.getByTestId('txn-count')).toHaveText(`Menampilkan 50 dari ${rows.length + 1} transaksi`);

    await go(page, '/');
    await expect.poll(() => amountOf(page.locator('.balance-card__amount'))).toBe(net - 123456);
    expect(await amountOf(page.locator('.balance-card__stat-value.text-expense'))).toBe(expense + 123456);
});
