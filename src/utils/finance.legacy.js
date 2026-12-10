// Test-only reference: the calculations exactly as they were before
// utils/finance.js (commit ed47537). finance.test.js checks the new code
// against these on randomised data. Not imported by the app.

// transactionStore.getFilteredTransactions (note: it sorted the store array in place)
export function legacyFilter(transactions, { type, categoryId, startDate, endDate, search }) {
    let filtered = transactions;
    if (type) filtered = filtered.filter((t) => t.type === type);
    if (categoryId !== undefined && categoryId !== null && categoryId !== '') {
        const targetCategoryId = Number(categoryId);
        filtered = filtered.filter((t) => Number(t.categoryId) === targetCategoryId);
    }
    if (startDate) filtered = filtered.filter((t) => t.date >= startDate);
    if (endDate) filtered = filtered.filter((t) => t.date <= endDate);
    if (search) {
        const q = search.toLowerCase();
        filtered = filtered.filter(
            (t) => t.description.toLowerCase().includes(q) || t.amount.toString().includes(q)
        );
    }
    return filtered.sort((a, b) => b.date.localeCompare(a.date));
}

// TransactionsPage applied the date range after getFilteredTransactions
export function legacyTransactionsPage(transactions, { type, categoryId, search, dateFrom, dateTo }) {
    let results = legacyFilter(transactions, { type, categoryId, search });
    if (dateFrom) results = results.filter((t) => t.date >= dateFrom);
    if (dateTo) results = results.filter((t) => t.date <= dateTo);
    return results;
}

// transactionStore.getTotalByType
export function legacyTotalByType(transactions, type, month, year) {
    return transactions
        .filter((t) => {
            const d = new Date(t.date);
            const matchType = t.type === type;
            const matchMonth = month !== undefined ? d.getMonth() === month : true;
            const matchYear = year !== undefined ? d.getFullYear() === year : true;
            return matchType && matchMonth && matchYear;
        })
        .reduce((sum, t) => sum + t.amount, 0);
}

// transactionStore.getMonthlyData
export function legacyMonthlyData(transactions, year) {
    const data = [];
    for (let month = 0; month < 12; month++) {
        const monthTxns = transactions.filter((t) => {
            const d = new Date(t.date);
            return d.getFullYear() === year && d.getMonth() === month;
        });
        const income = monthTxns.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
        const expense = monthTxns.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
        data.push({ month, income, expense, balance: income - expense });
    }
    return data;
}

// transactionStore.getCategoryBreakdown
export function legacyCategoryBreakdown(transactions, type, month, year) {
    const txns = transactions.filter((t) => {
        const d = new Date(t.date);
        const matchType = t.type === type;
        const matchMonth = month !== undefined ? d.getMonth() === month : true;
        const matchYear = year !== undefined ? d.getFullYear() === year : true;
        return matchType && matchMonth && matchYear;
    });
    const breakdown = {};
    txns.forEach((t) => {
        const key = t.categoryId;
        if (!breakdown[key]) breakdown[key] = 0;
        breakdown[key] += t.amount;
    });
    return Object.entries(breakdown)
        .map(([categoryId, amount]) => ({ categoryId: Number(categoryId), amount }))
        .sort((a, b) => b.amount - a.amount);
}

// BudgetsPage.getSpentForCategory
export function legacySpentForCategory(transactions, categoryId, selectedMonth, selectedYear) {
    return transactions
        .filter((t) => {
            const d = new Date(t.date);
            return (
                t.type === 'expense' &&
                t.categoryId === categoryId &&
                d.getMonth() === selectedMonth &&
                d.getFullYear() === selectedYear
            );
        })
        .reduce((sum, t) => sum + t.amount, 0);
}

// ReportsPage.getDailyTrend
export function legacyDailyTrend(transactions, type, categoryId, selectedMonth, selectedYear) {
    if (!categoryId) return [];
    const daysInMonth = new Date(selectedYear, selectedMonth + 1, 0).getDate();
    const daily = [];
    for (let d = 1; d <= daysInMonth; d++) {
        const dateStr = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const total = transactions
            .filter((t) => t.type === type && t.categoryId === parseInt(categoryId) && t.date === dateStr)
            .reduce((s, t) => s + t.amount, 0);
        daily.push({ day: d, amount: total });
    }
    return daily;
}

// DashboardPage balance
export function legacyBalance(transactions) {
    return transactions.reduce((sum, t) => sum + (t.type === 'income' ? t.amount : -t.amount), 0);
}

// DashboardPage chartData, with "now" injectable (the original used new Date())
export function legacyChart(transactions, days, now) {
    const out = [];
    for (let i = days - 1; i >= 0; i--) {
        const d = new Date(now.getTime());
        d.setDate(d.getDate() - i);
        const dateStr = d.toISOString().slice(0, 10);
        const dayTxns = transactions.filter((t) => t.date?.slice(0, 10) === dateStr);
        out.push({
            income: dayTxns.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0),
            expense: dayTxns.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0),
        });
    }
    return out;
}
