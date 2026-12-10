import { useState, useMemo, useCallback, useDeferredValue, useEffect, useRef, memo } from 'react';
import { Plus, Search, Filter, Pencil, Trash2, X } from 'lucide-react';
import useTransactionStore from '../stores/transactionStore';
import useCategoryStore from '../stores/categoryStore';
import useWalletStore from '../stores/walletStore';
import useSettingsStore from '../stores/settingsStore';
import { formatCurrency, formatShortDate } from '../utils/formatters';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Modal from '../components/ui/Modal';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import EmptyState from '../components/ui/EmptyState';
import CurrencyInput from '../components/ui/CurrencyInput';
import PageHeader from '../components/layout/PageHeader';
import VoiceInputButton from '../components/ui/VoiceInputButton';
import { isVoiceInputSupported } from '../utils/platform';
import './TransactionsPage.css';
import { toLocalISODate } from '../utils/finance';

// Rendering a year of transactions at once (thousands of cards, each with its
// own entry animation) is what made this page slow. The list now renders in
// pages of PAGE_SIZE and loads the next page as the user scrolls.
//
// Only the drawing is paged. The store still holds every transaction, search
// and filters run over all of them, and every total elsewhere in the app is
// computed from the full list.
const PAGE_SIZE = 50;

export default function TransactionsPage() {
    const { transactions, addTransaction, updateTransaction, deleteTransaction, getFilteredTransactions, parseFromText } =
        useTransactionStore();
    const { categories } = useCategoryStore();
    const { wallets } = useWalletStore();
    const { currency } = useSettingsStore();

    const [showForm, setShowForm] = useState(false);

    const [search, setSearch] = useState('');
    const [filterType, setFilterType] = useState('');
    const [filterCategory, setFilterCategory] = useState('');
    const [filterDateFrom, setFilterDateFrom] = useState('');
    const [filterDateTo, setFilterDateTo] = useState('');
    const [showFilter, setShowFilter] = useState(false);
    const [editingTxn, setEditingTxn] = useState(null);
    const [deletingTxn, setDeletingTxn] = useState(null);

    // Form state
    const [formType, setFormType] = useState('expense');
    const [formAmount, setFormAmount] = useState('');
    const [formDesc, setFormDesc] = useState('');
    const [formCategory, setFormCategory] = useState('');
    const [formWallet, setFormWallet] = useState('');
    const [formDate, setFormDate] = useState(toLocalISODate());

    // Filtering runs at low priority, so typing in the search box stays smooth.
    const deferredSearch = useDeferredValue(search);

    const filteredTransactions = useMemo(
        () =>
            getFilteredTransactions({
                type: filterType || undefined,
                categoryId: filterCategory ? Number(filterCategory) : undefined,
                search: deferredSearch || undefined,
                startDate: filterDateFrom || undefined,
                endDate: filterDateTo || undefined,
            }),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- getFilteredTransactions reads the store; `transactions` is the change signal
        [transactions, filterType, filterCategory, deferredSearch, filterDateFrom, filterDateTo, getFilteredTransactions]
    );

    const resetForm = () => {
        setFormType('expense');
        setFormAmount('');
        setFormDesc('');
        setFormCategory('');
        setFormWallet('');
        setFormDate(toLocalISODate());
        setEditingTxn(null);
    };

    const openAddForm = () => {
        resetForm();
        setShowForm(true);
    };

    const [voiceError, setVoiceError] = useState('');
    const [voiceLoading, setVoiceLoading] = useState(false);

    // Hasil AI sengaja hanya mengisi formulir, tidak langsung menyimpan: salah
    // dengar nominal pada aplikasi keuangan lebih buruk daripada satu ketukan
    // konfirmasi tambahan.
    const handleTranscript = async (transcript) => {
        setVoiceError('');
        setVoiceLoading(true);
        try {
            const draft = await parseFromText(transcript);
            resetForm();
            setFormType(draft.type);
            setFormAmount(String(draft.amount));
            setFormDesc(draft.description);
            setFormCategory(draft.categoryId ?? '');
            setFormWallet(draft.walletId ?? '');
            setFormDate(draft.date);
            setShowForm(true);
        } catch (err) {
            setVoiceError(err.response?.data?.message || 'Gagal memproses suara. Coba lagi.');
        } finally {
            setVoiceLoading(false);
        }
    };

    // Stable callback (setters only), so the memoised list does not re-render
    // while the user types in the form.
    const openEditForm = useCallback((txn) => {
        setEditingTxn(txn);
        setFormType(txn.type);
        setFormAmount(txn.amount.toString());
        setFormDesc(txn.description);
        setFormCategory(txn.categoryId);
        setFormWallet(txn.walletId || '');
        setFormDate(txn.date);
        setShowForm(true);
    }, []);

    const handleSubmit = (e) => {
        e.preventDefault();
        if (!formAmount || !formDesc || !formCategory || !formWallet) return;

        const data = {
            type: formType,
            amount: parseFloat(formAmount),
            description: formDesc,
            categoryId: parseInt(formCategory),
            walletId: parseInt(formWallet),
            date: formDate,
        };

        if (editingTxn) {
            updateTransaction(editingTxn.id, data);
        } else {
            addTransaction(data);
        }

        setShowForm(false);
        resetForm();
    };

    const handleDelete = () => {
        if (deletingTxn) {
            deleteTransaction(deletingTxn.id);
            setDeletingTxn(null);
        }
    };

    const filteredCategories = categories.filter((c) => c.type === formType);
    const filterCategories = categories.filter((c) => !filterType || c.type === filterType);
    const hasActiveFilters = filterType || filterCategory || filterDateFrom || filterDateTo;

    const handleFilterTypeChange = (nextType) => {
        setFilterType(nextType);
        if (!nextType || !filterCategory) return;

        const selectedCategory = categories.find((c) => String(c.id) === String(filterCategory));
        if (selectedCategory && selectedCategory.type !== nextType) {
            setFilterCategory('');
        }
    };

    return (
        <div className="page-container">
            <PageHeader title="Transaksi" />

            {/* Search & Filter Bar */}
            <div className="search-bar">
                <div className="search-bar__input-wrapper">
                    <Search size={16} className="search-bar__icon" />
                    <input
                        type="text"
                        placeholder="Cari transaksi..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="search-bar__input"
                    />
                    {search && (
                        <button className="search-bar__clear" onClick={() => setSearch('')}>
                            <X size={14} />
                        </button>
                    )}
                </div>
                <button
                    className={`search-bar__filter ${hasActiveFilters ? 'search-bar__filter--active' : ''}`}
                    onClick={() => setShowFilter(!showFilter)}
                >
                    <Filter size={18} />
                </button>
            </div>

            {/* Filter Panel */}
            {showFilter && (
                <Card className="filter-panel animate-slide-down mb-md">
                    <div className="form-group">
                        <label className="form-label">Tipe</label>
                        <div className="type-toggle">
                            <button
                                className={`type-toggle__btn ${filterType === '' ? 'type-toggle__btn--active-income' : ''}`}
                                onClick={() => handleFilterTypeChange('')}
                                style={filterType === '' ? { background: 'var(--accent-primary-glow)', borderColor: 'var(--accent-primary)', color: 'var(--accent-primary)' } : {}}
                            >
                                Semua
                            </button>
                            <button
                                className={`type-toggle__btn ${filterType === 'income' ? 'type-toggle__btn--active-income' : ''}`}
                                onClick={() => handleFilterTypeChange('income')}
                            >
                                Pemasukan
                            </button>
                        </div>
                        <button
                            className={`type-toggle__btn ${filterType === 'expense' ? 'type-toggle__btn--active-expense' : ''}`}
                            onClick={() => handleFilterTypeChange('expense')}
                            style={{ width: '100%' }}
                        >
                            Pengeluaran
                        </button>
                    </div>
                    <div className="form-group">
                        <label className="form-label">Kategori</label>
                        <select value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)}>
                            <option value="">Semua Kategori</option>
                            {filterCategories.map((c) => (
                                <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                        </select>
                    </div>
                    <div className="form-group">
                        <label className="form-label">Tanggal</label>
                        <div className="form-row">
                            <input
                                type="date"
                                value={filterDateFrom}
                                onChange={(e) => setFilterDateFrom(e.target.value)}
                                placeholder="Dari"
                            />
                            <input
                                type="date"
                                value={filterDateTo}
                                onChange={(e) => setFilterDateTo(e.target.value)}
                                placeholder="Sampai"
                            />
                        </div>
                    </div>
                    {hasActiveFilters && (
                        <Button variant="ghost" size="sm" fullWidth onClick={() => { setFilterType(''); setFilterCategory(''); setFilterDateFrom(''); setFilterDateTo(''); }}>
                            Reset Filter
                        </Button>
                    )}
                </Card>
            )}

            {/* Add Button */}
            <Button fullWidth onClick={openAddForm} icon={<Plus size={18} />}>
                Tambah Transaksi
            </Button>

            {/* Voice Input — hanya muncul kalau platformnya mendukung */}
            {isVoiceInputSupported() && (
                <div className="voice-input mb-lg">
                    <VoiceInputButton
                        onTranscript={handleTranscript}
                        onError={setVoiceError}
                        disabled={voiceLoading}
                    />
                    {voiceLoading && <p className="voice-input__status">Membaca ucapan...</p>}
                    {voiceError && <p className="voice-input__error">{voiceError}</p>}
                </div>
            )}

            {/* Transaction List */}
            <div className="stagger-children">
                {filteredTransactions.length === 0 ? (
                    <EmptyState
                        icon={<Search size={48} />}
                        title={search || hasActiveFilters ? 'Tidak ditemukan' : 'Belum ada transaksi'}
                        description={search || hasActiveFilters ? 'Coba ubah filter atau kata kunci' : 'Mulai kelola keuangan dengan menambahkan transaksi pertama'}
                        action={!search && !hasActiveFilters && (
                            <Button onClick={openAddForm} icon={<Plus size={16} />}>Tambah Transaksi</Button>
                        )}
                    />
                ) : (
                    <TransactionList
                        // A new key on filter change resets paging to the first page;
                        // editing or deleting a row keeps the user where they were.
                        key={[filterType, filterCategory, deferredSearch, filterDateFrom, filterDateTo].join('|')}
                        transactions={filteredTransactions}
                        categories={categories}
                        wallets={wallets}
                        currency={currency}
                        onEdit={openEditForm}
                        onDelete={setDeletingTxn}
                    />
                )}
            </div>

            {/* Add/Edit Modal */}
            <Modal isOpen={showForm} onClose={() => { setShowForm(false); resetForm(); }} title={editingTxn ? 'Edit Transaksi' : 'Transaksi Baru'}>
                <form onSubmit={handleSubmit}>
                    <div className="type-toggle">
                        <button
                            type="button"
                            className={`type-toggle__btn ${formType === 'income' ? 'type-toggle__btn--active-income' : ''}`}
                            onClick={() => { setFormType('income'); setFormCategory(''); }}
                        >
                            Pemasukan
                        </button>
                        <button
                            type="button"
                            className={`type-toggle__btn ${formType === 'expense' ? 'type-toggle__btn--active-expense' : ''}`}
                            onClick={() => { setFormType('expense'); setFormCategory(''); }}
                        >
                            Pengeluaran
                        </button>
                    </div>

                    <div className="form-group">
                        <label className="form-label">Jumlah</label>
                        <CurrencyInput
                            placeholder="0"
                            value={formAmount}
                            onChange={(val) => setFormAmount(val)}
                            required
                        />
                    </div>

                    <div className="form-group">
                        <label className="form-label">Deskripsi</label>
                        <input
                            type="text"
                            placeholder="Contoh: Makan siang"
                            value={formDesc}
                            onChange={(e) => setFormDesc(e.target.value)}
                            required
                        />
                    </div>

                    <div className="form-row">
                        <div className="form-group">
                            <label className="form-label">Kategori</label>
                            <select value={formCategory} onChange={(e) => setFormCategory(e.target.value)} required>
                                <option value="">Pilih</option>
                                {filteredCategories.map((c) => (
                                    <option key={c.id} value={c.id}>{c.name}</option>
                                ))}
                            </select>
                        </div>
                        <div className="form-group">
                            <label className="form-label">Kantong</label>
                            <select value={formWallet} onChange={(e) => setFormWallet(e.target.value)} required>
                                <option value="">Pilih</option>
                                {wallets.map((w) => (
                                    <option key={w.id} value={w.id}>{w.name}</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div className="form-group">
                        <label className="form-label">Tanggal</label>
                        <input
                            type="date"
                            value={formDate}
                            onChange={(e) => setFormDate(e.target.value)}
                            required
                        />
                    </div>

                    <Button type="submit" fullWidth className="mt-md">
                        {editingTxn ? 'Simpan Perubahan' : 'Tambah'}
                    </Button>
                </form>
            </Modal>

            {/* Delete Confirmation */}
            <ConfirmDialog
                isOpen={!!deletingTxn}
                onClose={() => setDeletingTxn(null)}
                onConfirm={handleDelete}
                title="Hapus Transaksi?"
                message={`Transaksi "${deletingTxn?.description}" akan dihapus permanen. Tindakan ini tidak dapat dibatalkan.`}
            />
        </div>
    );
}

const TransactionList = memo(function TransactionList({ transactions, categories, wallets, currency, onEdit, onDelete }) {
    const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

    const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
    const walletById = useMemo(() => new Map(wallets.map((w) => [w.id, w])), [wallets]);

    const visible = transactions.slice(0, visibleCount);
    const remaining = transactions.length - visible.length;

    // Infinite scroll: load the next page shortly before the end comes into view.
    const sentinelRef = useRef(null);
    useEffect(() => {
        const el = sentinelRef.current;
        if (!el || remaining <= 0 || typeof IntersectionObserver === 'undefined') return undefined;
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((e) => e.isIntersecting)) {
                    setVisibleCount((n) => Math.min(n + PAGE_SIZE, transactions.length));
                }
            },
            { rootMargin: '400px 0px' }
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [remaining, transactions.length]);

    return (
        <>
            {visible.map((txn) => (
                <TransactionRow
                    key={txn.id}
                    txn={txn}
                    category={categoryById.get(txn.categoryId)}
                    walletName={walletById.get(txn.walletId)?.name}
                    currency={currency}
                    onEdit={onEdit}
                    onDelete={onDelete}
                />
            ))}
            {remaining > 0 && (
                <div ref={sentinelRef} className="txn-list__more">
                    {/* Fallback when scrolling does not trigger loading. */}
                    <Button variant="ghost" fullWidth onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}>
                        Tampilkan {Math.min(PAGE_SIZE, remaining)} lagi ({remaining} tersisa)
                    </Button>
                </div>
            )}
            <p className="txn-list__count" data-testid="txn-count">
                Menampilkan {visible.length} dari {transactions.length} transaksi
            </p>
        </>
    );
});

const TransactionRow = memo(function TransactionRow({ txn, category, walletName, currency, onEdit, onDelete }) {
    return (
        <Card className="txn-item">
            <div
                className="txn-item__icon"
                style={{ background: category?.color + '20', color: category?.color }}
            >
                {category?.name?.charAt(0) || '?'}
            </div>
            <div className="txn-item__info">
                <span className="txn-item__desc">{txn.description}</span>
                <span className="txn-item__cat">
                    {category?.name || '-'} · {walletName || '-'} · {formatShortDate(txn.date)}
                </span>
            </div>
            <span className={`txn-item__amount ${txn.type === 'income' ? 'text-income' : 'text-expense'}`}>
                {txn.type === 'income' ? '+' : '-'}{formatCurrency(txn.amount, currency)}
            </span>
            <div className="txn-item__actions">
                <button className="txn-action-btn" onClick={() => onEdit(txn)}>
                    <Pencil size={14} />
                </button>
                <button className="txn-action-btn txn-action-btn--danger" onClick={() => onDelete(txn)}>
                    <Trash2 size={14} />
                </button>
            </div>
        </Card>
    );
});
