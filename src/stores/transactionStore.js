import { create } from 'zustand';
import api from '../utils/api';
import useWalletStore from './walletStore';
import { filterTransactions, totalByType, monthlyData, categoryBreakdown } from '../utils/finance';

const useTransactionStore = create((set, get) => ({
    transactions: [],
    loaded: false,

    fetchTransactions: async () => {
        try {
            const { data } = await api.get('/transactions');
            set({ transactions: data.data || [], loaded: true });
        } catch {
            set({ loaded: true });
        }
    },

    // Mengubah kalimat menjadi draf transaksi lewat AI di server. Tidak menyimpan
    // apa pun — hasilnya dipakai untuk mengisi formulir yang dikonfirmasi pengguna.
    parseFromText: async (text) => {
        const { data } = await api.post('/ai/parse-transaction', { text });
        return data.data;
    },

    // Impor massal. Server memvalidasi tiap baris dan melewati yang bermasalah,
    // jadi hasilnya bisa sebagian — pemanggil yang menampilkan ringkasannya.
    importTransactions: async (rows) => {
        const { data } = await api.post('/transactions/import', { transactions: rows });
        // Saldo kantong ikut berubah di server, jadi keduanya ditarik ulang.
        await get().fetchTransactions();
        useWalletStore.getState().fetchWallets();
        return data.data;
    },

    addTransaction: async (transaction) => {
        const { data } = await api.post('/transactions', transaction);
        set((state) => ({ transactions: [data.data, ...state.transactions] }));
        // Re-fetch wallets to reflect balance changes
        useWalletStore.getState().fetchWallets();
        return data.data;
    },

    updateTransaction: async (id, updates) => {
        const { data } = await api.put(`/transactions/${id}`, updates);
        set((state) => ({
            transactions: state.transactions.map((t) => (t.id === id ? data.data : t)),
        }));
        useWalletStore.getState().fetchWallets();
    },

    deleteTransaction: async (id) => {
        await api.delete(`/transactions/${id}`);
        set((state) => ({ transactions: state.transactions.filter((t) => t.id !== id) }));
        useWalletStore.getState().fetchWallets();
    },

    // Calculations live in utils/finance.js, where they are tested.
    getFilteredTransactions: (filters) => filterTransactions(get().transactions, filters),

    getTotalByType: (type, month, year) => totalByType(get().transactions, type, month, year),

    getMonthlyData: (year) => monthlyData(get().transactions, year),

    getCategoryBreakdown: (type, month, year) => categoryBreakdown(get().transactions, type, month, year),
}));

export default useTransactionStore;
