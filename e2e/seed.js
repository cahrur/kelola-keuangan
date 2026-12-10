// Deterministic test data: a little over a year of transactions ending today
// (in WIB), plus budgets and obligations.

export const TZ = 'Asia/Jakarta';

// Today's date in WIB as YYYY-MM-DD, whatever the machine's time zone.
export function todayWIB(now = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function addDays(iso, days) {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return dt.toISOString().slice(0, 10); // safe: built in UTC
}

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

export const CATEGORIES = {
    income: ['E2E Gaji', 'E2E Bonus', 'E2E Freelance'],
    expense: ['E2E Makan', 'E2E Transport', 'E2E Belanja', 'E2E Tagihan', 'E2E Hiburan', 'E2E Kesehatan'],
};

export const WALLETS = [
    { name: 'E2E BCA', balance: 5_000_000 },
    { name: 'E2E Tunai', balance: 1_000_000 },
    { name: 'E2E GoPay', balance: 0 },
];

// Not created: imported rows naming it keep no wallet and move no balance.
export const MISSING_WALLET = 'E2E Dompet Hilang';

const DESCRIPTIONS = {
    'E2E Gaji': ['Gaji bulanan', 'Gaji kantor'],
    'E2E Bonus': ['Bonus proyek', 'THR'],
    'E2E Freelance': ['Desain logo', 'Jasa website'],
    'E2E Makan': ['Kopi susu', 'Kopi hitam', 'Makan siang', 'Nasi padang', 'Bakso'],
    'E2E Transport': ['Bensin', 'Ojek online', 'Parkir', 'Tol'],
    'E2E Belanja': ['Belanja bulanan', 'Sabun dan sampo', 'Baju'],
    'E2E Tagihan': ['Listrik PLN', 'Air PDAM', 'Pulsa'],
    'E2E Hiburan': ['Nonton bioskop', 'Langganan musik'],
    'E2E Kesehatan': ['Obat flu', 'Periksa dokter'],
};

export const SPAN_DAYS = 420; // about 14 months back from today
export const TRANSACTION_COUNT = 3200;

export function buildTransactions(today, seed = 20261210) {
    const r = rng(seed);
    const pick = (arr) => arr[Math.floor(r() * arr.length)];
    const rows = [];
    for (let i = 0; i < TRANSACTION_COUNT; i++) {
        const type = r() < 0.22 ? 'income' : 'expense';
        const category = pick(CATEGORIES[type]);
        const base = type === 'income' ? 500_000 + Math.floor(r() * 9_500_000) : 5_000 + Math.floor(r() * 750_000);
        // Mostly round, sometimes odd rupiah, so thousand grouping is exercised.
        const amount = r() < 0.7 ? Math.round(base / 1000) * 1000 : base;
        rows.push({
            type,
            amount,
            description: `${pick(DESCRIPTIONS[category])} #${i + 1}`,
            category,
            wallet: r() < 0.04 ? MISSING_WALLET : pick(WALLETS).name,
            date: addDays(today, -Math.floor(r() * SPAN_DAYS)),
        });
    }
    // Guarantee activity today and on the 1st of this month (boundary days).
    rows.push({ type: 'expense', amount: 12_345, description: 'Kopi pagi ini #today', category: 'E2E Makan', wallet: 'E2E Tunai', date: today });
    rows.push({ type: 'income', amount: 7_654_321, description: 'Gaji awal bulan #first', category: 'E2E Gaji', wallet: 'E2E BCA', date: `${today.slice(0, 7)}-01` });
    return rows;
}

export function monthsBack(today, n) {
    let y = Number(today.slice(0, 4));
    let m = Number(today.slice(5, 7)) - n;
    while (m < 1) {
        m += 12;
        y -= 1;
    }
    return { year: y, month0: m - 1, prefix: `${y}-${String(m).padStart(2, '0')}` };
}

export function buildBudgets(today) {
    const { year, month0 } = monthsBack(today, 0);
    const prev = monthsBack(today, 1);
    return [
        { category: 'E2E Makan', amount: 3_000_000, month: month0, year, period: 'once' },
        { category: 'E2E Transport', amount: 1_000_000, month: month0, year, period: 'once' },
        { category: 'E2E Hiburan', amount: 250_000, month: month0, year, period: 'once' },
        { category: 'E2E Belanja', amount: 2_000_000, month: prev.month0, year: prev.year, period: 'once' },
    ];
}

export function buildObligations(today) {
    const kosStart = monthsBack(today, 11);
    const netStart = monthsBack(today, 3);
    const kosPeriods = [];
    for (let i = 11; i >= 0; i--) kosPeriods.push(monthsBack(today, i).prefix);
    const year = Number(today.slice(0, 4));
    return [
        { name: 'E2E Kos', type: 'monthly', startDate: `${kosStart.prefix}-01`, amount: 1_500_000, paid: kosPeriods.filter((_, i) => i % 4 !== 3) },
        { name: 'E2E Internet', type: 'monthly', startDate: `${netStart.prefix}-15`, amount: 350_000, paid: [] },
        { name: 'E2E Asuransi', type: 'yearly', startDate: `${year - 2}-06-01`, amount: 2_400_000, paid: [String(year - 2), String(year - 1)] },
    ];
}
