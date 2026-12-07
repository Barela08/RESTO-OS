import React, { useEffect, useMemo, useState } from 'react';
import { dbAdapter } from '../../services/databaseAdapter';
import { InventoryItem, Supplier } from '../../types';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { formatCurrency } from '../../utils/currency';
import {
  Package,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Pencil,
  Trash2,
  Search,
  Minus,
  IndianRupee,
} from 'lucide-react';

const UNIT_OPTIONS = ['kg', 'g', 'ltr', 'ml', 'pcs', 'pack', 'box', 'bottle'];

export const AdminInventory: React.FC = () => {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'LOW_STOCK'>('ALL');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Add / Edit Modal State
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [formName, setFormName] = useState('');
  const [formSku, setFormSku] = useState('');
  const [formUnit, setFormUnit] = useState('kg');
  const [formStock, setFormStock] = useState<string>('10');
  const [formMinAlert, setFormMinAlert] = useState<string>('3');
  const [formCost, setFormCost] = useState<string>('120');
  const [formSupplierId, setFormSupplierId] = useState<string>('');
  const [formSubmitting, setFormSubmitting] = useState(false);

  // Delete Confirmation Modal State
  const [deletingItem, setDeletingItem] = useState<InventoryItem | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    const sync = () => {
      setItems([...dbAdapter.getInventoryItems()]);
      setSuppliers([...dbAdapter.getSuppliers()]);
    };
    sync();
    return dbAdapter.subscribe(sync);
  }, []);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (filterMode === 'LOW_STOCK' && item.current_stock > item.min_stock_alert) return false;
      if (q) {
        const sup = suppliers.find((s) => s.id === item.supplier_id)?.name || '';
        return (
          item.name.toLowerCase().includes(q) ||
          (item.sku || '').toLowerCase().includes(q) ||
          sup.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, suppliers, searchQuery, filterMode]);

  const lowStockCount = useMemo(
    () => items.filter((i) => i.current_stock <= i.min_stock_alert).length,
    [items]
  );

  const totalInventoryValue = useMemo(
    () => items.reduce((sum, i) => sum + Number(i.current_stock || 0) * Number(i.cost_per_unit || 0), 0),
    [items]
  );

  const openAddModal = () => {
    setEditingItem(null);
    setFormName('');
    setFormSku('');
    setFormUnit('kg');
    setFormStock('10');
    setFormMinAlert('3');
    setFormCost('100');
    setFormSupplierId(suppliers[0]?.id || '');
    setIsFormOpen(true);
  };

  const openEditModal = (item: InventoryItem) => {
    setEditingItem(item);
    setFormName(item.name);
    setFormSku(item.sku || '');
    setFormUnit(item.unit);
    setFormStock(String(item.current_stock));
    setFormMinAlert(String(item.min_stock_alert));
    setFormCost(String(item.cost_per_unit));
    setFormSupplierId(item.supplier_id || '');
    setIsFormOpen(true);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const parsedStock = Number(formStock);
    const parsedMin = Number(formMinAlert);
    const parsedCost = Number(formCost);

    if (!formName.trim()) {
      setFeedback({ type: 'error', message: 'Item name is required.' });
      return;
    }
    if (!Number.isFinite(parsedStock) || parsedStock < 0) {
      setFeedback({ type: 'error', message: 'Current stock must be 0 or greater.' });
      return;
    }
    if (!Number.isFinite(parsedMin) || parsedMin < 0) {
      setFeedback({ type: 'error', message: 'Minimum alert threshold must be 0 or greater.' });
      return;
    }
    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      setFeedback({ type: 'error', message: 'Cost per unit must be 0 or greater.' });
      return;
    }

    setFormSubmitting(true);
    try {
      if (editingItem) {
        await dbAdapter.updateInventoryItemAsync(editingItem.id, {
          name: formName.trim(),
          sku: formSku.trim() || editingItem.sku,
          unit: formUnit,
          current_stock: parsedStock,
          min_stock_alert: parsedMin,
          cost_per_unit: parsedCost,
          supplier_id: formSupplierId || undefined,
        });
        setFeedback({ type: 'success', message: `Inventory item "${formName.trim()}" updated.` });
      } else {
        await dbAdapter.addInventoryItemAsync({
          name: formName.trim(),
          sku: formSku.trim() || undefined,
          unit: formUnit,
          current_stock: parsedStock,
          min_stock_alert: parsedMin,
          cost_per_unit: parsedCost,
          supplier_id: formSupplierId || undefined,
        });
        setFeedback({ type: 'success', message: `Inventory item "${formName.trim()}" added to stock.` });
      }
      setIsFormOpen(false);
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: (err as Error).message || 'Could not save inventory item.',
      });
    } finally {
      setFormSubmitting(false);
    }
  };

  const handleQuickAdjust = async (item: InventoryItem, delta: number) => {
    setBusyId(item.id);
    setFeedback(null);
    try {
      const updated = await dbAdapter.adjustInventoryStockAsync(item.id, delta);
      setFeedback({
        type: 'success',
        message: `${item.name} stock updated to ${updated.current_stock.toFixed(2)} ${updated.unit}.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: (err as Error).message || 'Failed to adjust stock.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingItem) return;
    setDeleteBusy(true);
    setFeedback(null);
    try {
      const deletedName = deletingItem.name;
      await dbAdapter.deleteInventoryItemAsync(deletingItem.id);
      setDeletingItem(null);
      setFeedback({ type: 'success', message: `Inventory item "${deletedName}" deleted permanently.` });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: (err as Error).message || 'Failed to delete inventory item.',
      });
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              Inventory & Stock Management
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Add, edit, adjust stock levels, set low-stock alerts, and remove kitchen ingredients
            </p>
          </div>
          <Button variant="orange" leftIcon={<Plus className="w-4 h-4" />} onClick={openAddModal}>
            Add Inventory Item
          </Button>
        </div>

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`px-4 py-3 rounded-2xl border text-xs font-bold flex items-center justify-between ${
              feedback.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            <div className="flex items-center gap-2">
              {feedback.type === 'error' ? (
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              )}
              <span>{feedback.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="underline text-[11px] ml-4"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-5 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Total Stock SKUs
              </p>
              <p className="text-2xl font-black text-slate-900 mt-1">{items.length}</p>
              <span className="text-[11px] text-slate-500">Tracked pantry ingredients</span>
            </div>
            <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-700 flex items-center justify-center">
              <Package className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-5 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-600">
                Low Stock Alerts
              </p>
              <p className="text-2xl font-black text-amber-600 mt-1">{lowStockCount}</p>
              <span className="text-[11px] text-slate-500">Below minimum threshold</span>
            </div>
            <div className="w-11 h-11 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <AlertTriangle className="w-5 h-5" />
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-5 flex items-center justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600">
                Stock Valuation
              </p>
              <p className="text-2xl font-black text-slate-900 mt-1">
                {formatCurrency(totalInventoryValue)}
              </p>
              <span className="text-[11px] text-slate-500">Current on-hand value</span>
            </div>
            <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <IndianRupee className="w-5 h-5" />
            </div>
          </div>
        </div>

        {/* Search & Filter Bar + Table */}
        <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search item name, SKU, or supplier..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:outline-none focus:border-brand-orange"
              />
            </div>

            <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl text-xs font-bold self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setFilterMode('ALL')}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  filterMode === 'ALL' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All Items ({items.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('LOW_STOCK')}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  filterMode === 'LOW_STOCK'
                    ? 'bg-amber-500 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Low Stock ({lowStockCount})
              </button>
            </div>
          </div>

          {filteredItems.length === 0 ? (
            <div className="py-12 text-center text-slate-400 text-xs">
              <Package className="w-10 h-10 mx-auto mb-2 opacity-40" />
              <p className="font-bold text-slate-700 text-sm">No inventory items found</p>
              <p className="mt-1">Add your first ingredient or adjust the search filter.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-400 font-semibold">
                    <th className="py-2.5 px-3">Item / SKU</th>
                    <th className="py-2.5 px-3">Current Stock</th>
                    <th className="py-2.5 px-3">Quick Adjust</th>
                    <th className="py-2.5 px-3">Min Alert</th>
                    <th className="py-2.5 px-3">Cost / Unit</th>
                    <th className="py-2.5 px-3">Supplier</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.map((item) => {
                    const isLow = item.current_stock <= item.min_stock_alert;
                    const sup = suppliers.find((s) => s.id === item.supplier_id);
                    const isBusy = busyId === item.id;

                    return (
                      <tr key={item.id} className="hover:bg-slate-50/60">
                        <td className="py-3 px-3">
                          <p className="font-bold text-slate-900 text-sm">{item.name}</p>
                          <p className="text-[11px] text-slate-400 font-mono">{item.sku}</p>
                        </td>

                        <td className="py-3 px-3 font-extrabold text-slate-900 text-sm whitespace-nowrap">
                          {item.current_stock.toFixed(2)} {item.unit}
                        </td>

                        <td className="py-3 px-3">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isBusy || item.current_stock <= 0}
                              onClick={() => handleQuickAdjust(item, -1)}
                              aria-label={`Decrease stock for ${item.name}`}
                              className="w-7 h-7 rounded-lg border border-slate-200 bg-white hover:bg-red-50 hover:border-red-200 text-slate-700 hover:text-red-700 flex items-center justify-center disabled:opacity-40"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleQuickAdjust(item, 1)}
                              aria-label={`Increase stock for ${item.name}`}
                              className="w-7 h-7 rounded-lg border border-slate-200 bg-white hover:bg-emerald-50 hover:border-emerald-200 text-slate-700 hover:text-emerald-700 flex items-center justify-center disabled:opacity-40"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleQuickAdjust(item, 5)}
                              className="px-2 h-7 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold text-[11px] disabled:opacity-40"
                            >
                              +5
                            </button>
                          </div>
                        </td>

                        <td className="py-3 px-3 text-slate-500 whitespace-nowrap">
                          {item.min_stock_alert.toFixed(2)} {item.unit}
                        </td>

                        <td className="py-3 px-3 font-semibold text-slate-700 whitespace-nowrap">
                          {formatCurrency(item.cost_per_unit)} / {item.unit}
                        </td>

                        <td className="py-3 px-3 text-slate-600">
                          {sup?.name || 'Local APMC'}
                        </td>

                        <td className="py-3 px-3">
                          {isLow ? (
                            <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 inline-flex items-center gap-1 whitespace-nowrap">
                              <AlertTriangle className="w-3 h-3 text-amber-600" /> Low Stock
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-green-100 text-green-800 inline-flex items-center gap-1 whitespace-nowrap">
                              <CheckCircle2 className="w-3 h-3 text-green-600" /> Adequate
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              aria-label={`Edit ${item.name}`}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingItem(item)}
                              aria-label={`Delete ${item.name}`}
                              className="px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 font-bold inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Add / Edit Inventory Modal */}
      <Modal
        isOpen={isFormOpen}
        onClose={() => setIsFormOpen(false)}
        title={editingItem ? `Edit ${editingItem.name}` : 'Add New Inventory Item'}
        description="Maintain live ingredient stock, alert thresholds, and unit pricing"
      >
        <form onSubmit={handleSaveItem} className="space-y-3.5 text-xs text-left">
          <div>
            <label className="font-bold text-slate-700 block mb-1">Ingredient / Item Name *</label>
            <input
              type="text"
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="e.g. Fresh Paneer, Basmati Rice, Cooking Oil"
              className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:border-brand-orange"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-bold text-slate-700 block mb-1">SKU Code</label>
              <input
                type="text"
                value={formSku}
                onChange={(e) => setFormSku(e.target.value.toUpperCase())}
                placeholder="Auto-generated if blank"
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono focus:outline-none focus:border-brand-orange"
              />
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">Unit *</label>
              <select
                value={formUnit}
                onChange={(e) => setFormUnit(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-semibold focus:outline-none focus:border-brand-orange"
              >
                {UNIT_OPTIONS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="font-bold text-slate-700 block mb-1">Current Stock *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={formStock}
                onChange={(e) => setFormStock(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono focus:outline-none focus:border-brand-orange"
                required
              />
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">Min Alert *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={formMinAlert}
                onChange={(e) => setFormMinAlert(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono focus:outline-none focus:border-brand-orange"
                required
              />
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">Cost / Unit (₹) *</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={formCost}
                onChange={(e) => setFormCost(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono focus:outline-none focus:border-brand-orange"
                required
              />
            </div>
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1">Supplier</label>
            <select
              value={formSupplierId}
              onChange={(e) => setFormSupplierId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-brand-orange"
            >
              <option value="">Local APMC / Direct Purchase</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setIsFormOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="orange" size="sm" isLoading={formSubmitting}>
              {editingItem ? 'Save Changes' : 'Add Item'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(deletingItem)}
        onClose={() => setDeletingItem(null)}
        title="Delete Inventory Item"
        description="This permanently removes the stock record from your inventory ledger."
      >
        <div className="space-y-4 text-xs text-left">
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-900">
            Are you sure you want to permanently delete{' '}
            <strong>{deletingItem?.name}</strong> ({deletingItem?.sku})?
          </div>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setDeletingItem(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="danger" isLoading={deleteBusy} onClick={handleConfirmDelete}>
              Delete Permanently
            </Button>
          </div>
        </div>
      </Modal>
    </AdminLayout>
  );
};
