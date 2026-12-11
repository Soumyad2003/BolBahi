import { useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, ExternalLink, PackagePlus, Plus, Truck } from 'lucide-react';
import type { ItemDoc, SupplierDoc, TodayStats } from '../../shared/types';
import { buildWhatsappRestockOrderUrl, formatINR } from '../utils/voiceAndWhatsapp';

interface GallaStockTabProps {
  shopName: string;
  todayStats: TodayStats;
  items: ItemDoc[];
  suppliers: SupplierDoc[];
  isOwner: boolean;
  onQuickRestock: (item: ItemDoc, addedQty: number) => Promise<void>;
  onAddItem: (data: {
    name: string;
    unit: string;
    price: number;
    gstPercent: number;
    stock: number;
    reorderThreshold: number;
    supplierId: string;
    aliases: string[];
  }) => Promise<void>;
  onAddSupplier: (data: { name: string; phone: string }) => Promise<void>;
}

export function GallaStockTab({
  shopName,
  todayStats,
  items,
  suppliers,
  isOwner,
  onQuickRestock,
  onAddItem,
  onAddSupplier,
}: GallaStockTabProps) {
  const [restockingId, setRestockingId] = useState<string | null>(null);
  const [inventoryFilter, setInventoryFilter] = useState<'all' | 'low'>('all');

  // Add Item inline form state
  const [showAddItem, setShowAddItem] = useState(false);
  const [itemName, setItemName] = useState('');
  const [itemUnit, setItemUnit] = useState('kg');
  const [itemPrice, setItemPrice] = useState('');
  const [itemGst, setItemGst] = useState('0');
  const [itemStock, setItemStock] = useState('');
  const [itemThreshold, setItemThreshold] = useState('5');
  const [itemSupplierId, setItemSupplierId] = useState('');
  const [itemAliases, setItemAliases] = useState('');
  const [itemError, setItemError] = useState<string | null>(null);
  const [savingItem, setSavingItem] = useState(false);

  // Add Supplier inline form state (Owner only)
  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [supplierName, setSupplierName] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');
  const [supplierError, setSupplierError] = useState<string | null>(null);
  const [savingSupplier, setSavingSupplier] = useState(false);

  const lowStockItems = useMemo(
    () => items.filter((it) => it.stock <= it.reorderThreshold),
    [items]
  );

  const groupedLowStock = useMemo(() => {
    const groups = suppliers
      .map((supplier) => ({
        supplier,
        items: lowStockItems.filter((it) => it.supplierId === supplier.id),
      }))
      .filter((group) => group.items.length > 0);
    return groups;
  }, [suppliers, lowStockItems]);

  const unassignedLowStock = useMemo(() => {
    const supplierIds = new Set(suppliers.map((s) => s.id));
    return lowStockItems.filter((it) => !it.supplierId || !supplierIds.has(it.supplierId));
  }, [suppliers, lowStockItems]);

  const sortedInventory = useMemo(() => {
    const base = inventoryFilter === 'low' ? lowStockItems : items;
    return [...base].sort((a, b) => {
      const aLow = a.stock <= a.reorderThreshold ? 0 : 1;
      const bLow = b.stock <= b.reorderThreshold ? 0 : 1;
      if (aLow !== bLow) return aLow - bLow;
      return a.name.localeCompare(b.name);
    });
  }, [items, lowStockItems, inventoryFilter]);

  const handleRestock = async (item: ItemDoc) => {
    setRestockingId(item.id);
    try {
      await onQuickRestock(item, 10);
    } finally {
      setRestockingId(null);
    }
  };

  const handleCreateItem = async (e: FormEvent) => {
    e.preventDefault();
    setItemError(null);
    const trimmed = itemName.trim();
    const price = Number(itemPrice);
    const gst = Number(itemGst);
    const stock = Number(itemStock || 0);
    const threshold = Number(itemThreshold || 0);

    if (trimmed.length < 2) {
      setItemError('Please enter an item name.');
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      setItemError('Please enter a valid MRP price greater than 0.');
      return;
    }
    if (!Number.isFinite(stock) || stock < 0) {
      setItemError('Opening stock cannot be negative.');
      return;
    }

    setSavingItem(true);
    try {
      const aliases = itemAliases
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);
      await onAddItem({
        name: trimmed,
        unit: itemUnit.trim() || 'pc',
        price,
        gstPercent: Number.isFinite(gst) ? gst : 0,
        stock,
        reorderThreshold: Number.isFinite(threshold) ? threshold : 5,
        supplierId: itemSupplierId,
        aliases,
      });
      setItemName('');
      setItemPrice('');
      setItemStock('');
      setItemAliases('');
      setShowAddItem(false);
    } catch (err) {
      setItemError(err instanceof Error ? err.message : 'Failed to save item.');
    } finally {
      setSavingItem(false);
    }
  };

  const handleCreateSupplier = async (e: FormEvent) => {
    e.preventDefault();
    setSupplierError(null);
    const trimmed = supplierName.trim();
    const digits = supplierPhone.replace(/[^0-9]/g, '');

    if (trimmed.length < 2) {
      setSupplierError('Please enter a supplier name.');
      return;
    }
    if (digits.length < 10 || digits.length > 15) {
      setSupplierError('Enter a valid 10 to 15 digit WhatsApp phone number.');
      return;
    }

    setSavingSupplier(true);
    try {
      await onAddSupplier({ name: trimmed, phone: digits });
      setSupplierName('');
      setSupplierPhone('');
      setShowAddSupplier(false);
    } catch (err) {
      setSupplierError(err instanceof Error ? err.message : 'Failed to save supplier.');
    } finally {
      setSavingSupplier(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Today's Galla KPI Cards */}
      <section aria-label="Today's Galla Summary" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-xl font-bold text-stone-900">Aaj Ka Galla (Today&apos;s Summary)</h1>
          <span className="text-sm font-mono tabular-nums text-stone-600">
            {todayStats.billCount} {todayStats.billCount === 1 ? 'bill' : 'bills'} today
          </span>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="bg-white border border-stone-200 rounded-2xl p-4 sm:p-5 space-y-1">
            <span className="text-sm font-medium text-stone-600">Total Sales</span>
            <p
              data-testid="galla-total-sales"
              className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-stone-900"
            >
              {formatINR(todayStats.totalSales)}
            </p>
          </div>

          <div className="bg-white border border-stone-200 rounded-2xl p-4 sm:p-5 space-y-1">
            <span className="text-sm font-medium text-stone-600">Cash in Galla</span>
            <p
              data-testid="galla-cash"
              className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-emerald-700"
            >
              {formatINR(todayStats.cashTotal)}
            </p>
          </div>

          <div className="bg-white border border-stone-200 rounded-2xl p-4 sm:p-5 space-y-1">
            <span className="text-sm font-medium text-stone-600">UPI / Online</span>
            <p
              data-testid="galla-upi"
              className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-emerald-700"
            >
              {formatINR(todayStats.upiTotal)}
            </p>
          </div>

          <div className="bg-white border border-stone-200 rounded-2xl p-4 sm:p-5 space-y-1">
            <span className="text-sm font-medium text-stone-600">New Udhaar Today</span>
            <p
              data-testid="galla-udhaar"
              className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-amber-700"
            >
              {formatINR(todayStats.udhaarTotal)}
            </p>
          </div>
        </div>
      </section>

      {/* Low-Stock Restock Queue Grouped by Supplier */}
      <section
        aria-label="Low-Stock Restock Queue"
        className="bg-white border border-stone-200 rounded-2xl p-4 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <Truck className="w-5 h-5 text-red-600 shrink-0" />
            <div>
              <h2 className="text-lg font-bold text-stone-900">
                Low-Stock Restock Queue ({lowStockItems.length})
              </h2>
              <p className="text-xs sm:text-sm text-stone-500">
                {suppliers.length} wholesale {suppliers.length === 1 ? 'supplier' : 'suppliers'}{' '}
                configured
              </p>
            </div>
          </div>

          {isOwner && (
            <button
              type="button"
              onClick={() => setShowAddSupplier((prev) => !prev)}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-900 text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4 text-emerald-700" />
              <span>{showAddSupplier ? 'Close Form' : 'Add Supplier'}</span>
            </button>
          )}
        </div>

        {showAddSupplier && isOwner && (
          <form
            onSubmit={(e) => void handleCreateSupplier(e)}
            className="rounded-xl border border-stone-200 bg-stone-50 p-4 space-y-3"
          >
            <h3 className="text-sm font-bold text-stone-900">Add Wholesale Supplier</h3>
            {supplierError && (
              <p role="alert" className="text-sm font-medium text-red-700">
                {supplierError}
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="new-supplier-name"
                  className="text-xs font-semibold text-stone-700 block mb-1"
                >
                  Supplier Name *
                </label>
                <input
                  id="new-supplier-name"
                  type="text"
                  required
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder="e.g. Agarwal Wholesale Traders"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-stone-300 bg-white text-base text-stone-900"
                />
              </div>
              <div>
                <label
                  htmlFor="new-supplier-phone"
                  className="text-xs font-semibold text-stone-700 block mb-1"
                >
                  WhatsApp Phone (10 digits) *
                </label>
                <input
                  id="new-supplier-phone"
                  type="tel"
                  inputMode="numeric"
                  required
                  value={supplierPhone}
                  onChange={(e) => setSupplierPhone(e.target.value)}
                  placeholder="9876500001"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-stone-300 bg-white font-mono text-base text-stone-900"
                />
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="submit"
                disabled={savingSupplier}
                className="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm cursor-pointer disabled:opacity-50"
              >
                {savingSupplier ? 'Saving...' : 'Save Supplier'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAddSupplier(false);
                  setSupplierError(null);
                }}
                className="min-h-[44px] px-4 rounded-xl bg-stone-200 hover:bg-stone-300 text-stone-800 font-semibold text-sm cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {items.length === 0 ? (
          <div className="p-5 rounded-xl bg-stone-50 border border-stone-200 text-stone-700 text-sm">
            No items in inventory yet. Add your shop&apos;s products below to track live stock and
            automatic restock alerts.
          </div>
        ) : groupedLowStock.length === 0 && unassignedLowStock.length === 0 ? (
          <div className="p-5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-base font-medium">
            All {items.length} items are above their reorder thresholds. No restock needed right
            now.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {groupedLowStock.map(({ supplier, items: groupItems }) => (
              <div
                key={supplier.id}
                className="rounded-2xl border border-red-200 bg-red-50/40 p-4 sm:p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div>
                    <h3 className="text-lg font-bold text-stone-900">{supplier.name}</h3>
                    <p className="text-sm text-stone-600 font-mono tabular-nums">
                      WhatsApp: +91 {supplier.phone}
                    </p>
                  </div>

                  <ul className="divide-y divide-red-200/70">
                    {groupItems.map((it) => (
                      <li key={it.id} className="py-2.5 flex items-center justify-between gap-3">
                        <div>
                          <span className="text-base font-semibold text-stone-900 block">
                            {it.name}
                          </span>
                          <span className="text-xs text-stone-600">
                            Reorder at ≤ {it.reorderThreshold} {it.unit}
                          </span>
                        </div>
                        <span className="text-sm font-bold font-mono tabular-nums text-red-700 shrink-0">
                          {it.stock} {it.unit} left
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                <a
                  href={buildWhatsappRestockOrderUrl(supplier, groupItems, shopName)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-base inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <ExternalLink className="w-4 h-4 shrink-0" />
                  <span>Send Order on WhatsApp</span>
                </a>
              </div>
            ))}

            {unassignedLowStock.length > 0 && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4 sm:p-5 space-y-3">
                <div>
                  <h3 className="text-lg font-bold text-stone-900">Unassigned Supplier</h3>
                  <p className="text-sm text-stone-600">
                    Low-stock items without a linked wholesale supplier
                  </p>
                </div>
                <ul className="divide-y divide-amber-200/70">
                  {unassignedLowStock.map((it) => (
                    <li key={it.id} className="py-2.5 flex items-center justify-between gap-3">
                      <span className="text-base font-semibold text-stone-900">{it.name}</span>
                      <span className="text-sm font-bold font-mono tabular-nums text-red-700">
                        {it.stock} {it.unit} left
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Shop Inventory */}
      <section
        aria-label="Full Inventory Table"
        className="bg-white border border-stone-200 rounded-2xl p-4 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-stone-900">
              Shop Inventory ({items.length} {items.length === 1 ? 'Item' : 'Items'})
            </h2>
            <p className="text-sm text-stone-500">All prices are MRP-inclusive</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Filter inventory"
              className="flex items-center p-1 bg-stone-100 rounded-xl"
            >
              <button
                type="button"
                onClick={() => setInventoryFilter('all')}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  inventoryFilter === 'all'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                All ({items.length})
              </button>
              <button
                type="button"
                onClick={() => setInventoryFilter('low')}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  inventoryFilter === 'low'
                    ? 'bg-white text-red-700 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                Low Stock ({lowStockItems.length})
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowAddItem((prev) => !prev)}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-white font-semibold text-sm inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{showAddItem ? 'Close Form' : 'Add Item'}</span>
            </button>
          </div>
        </div>

        {/* Add Item Inline Form */}
        {showAddItem && (
          <form
            onSubmit={(e) => void handleCreateItem(e)}
            className="rounded-xl border border-stone-200 bg-stone-50 p-4 space-y-3"
          >
            <h3 className="text-base font-bold text-stone-900">Add Inventory Item</h3>
            {itemError && (
              <p role="alert" className="text-sm font-medium text-red-700">
                {itemError}
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label
                  htmlFor="new-item-name"
                  className="text-xs font-semibold text-stone-700 block mb-1"
                >
                  Item Name *
                </label>
                <input
                  id="new-item-name"
                  type="text"
                  required
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  placeholder="e.g. Aashirvaad Atta"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-stone-300 bg-white text-base text-stone-900"
                />
              </div>
              <div>
                <label
                  htmlFor="new-item-unit"
                  className="text-xs font-semibold text-stone-700 block mb-1"
                >
                  Unit *
                </label>
                <input
                  id="new-item-unit"
                  type="text"
                  required
                  value={itemUnit}
                  onChange={(e) => setItemUnit(e.target.value)}
                  placeholder="kg, L, pkt, pc"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-stone-300 bg-white text-base text-stone-900"
                />
              </div>
              <div>
                <label
                  htmlFor="new-item-price"
                  className="text-xs font-semibold text-stone-700 block mb-1"
                >
                  MRP Price (₹) *
                </label>
                <input
                  id="new-item-price"
                  type="number"
                  step="0.01"
                  min={0.01}
                  required
                  value={itemPrice}
                  onChange={(e) => setItemPrice(e.target.value)}
                  placeholder="52"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-stone-300 bg-white font-mono text-base text-stone-900"
                />
              </div>
              <div>
                <label
                  htmlFor="new-item-gst"
                  className="text-xs font-semibold text-stone-700 block mb-1"
                >
                  GST % (Included in MRP)
                </label>
                <select
                  id="new-item-gst"
                  value={itemGst}
                  onChange={(e) => setItemGst(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-stone-300 bg-white text-base text-stone-900"
                >
                  <option value="0">0%</option>
                  <option value="5">5%</option>
                  <option value="12">12%</option>
                  <option value="18">18%</option>
                  <option value="28">28%</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="new-item-stock"
                  className="text-xs font-semibold text-stone-700 block mb-1"
                >
                  Opening Stock *
                </label>
                <input
                  id="new-item-stock"
                  type="number"
                  step="0.5"
                  min={0}
                  required
                  value={itemStock}
                  onChange={(e) => setItemStock(e.target.value)}
                  placeholder="20"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-stone-300 bg-white font-mono text-base text-stone-900"
                />
              </div>
              <div>
                <label
                  htmlFor="new-item-threshold"
                  className="text-xs font-semibold text-stone-700 block mb-1"
                >
                  Low-Stock Alert At
                </label>
                <input
                  id="new-item-threshold"
                  type="number"
                  step="1"
                  min={0}
                  value={itemThreshold}
                  onChange={(e) => setItemThreshold(e.target.value)}
                  placeholder="5"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-stone-300 bg-white font-mono text-base text-stone-900"
                />
              </div>
              <div>
                <label
                  htmlFor="new-item-supplier"
                  className="text-xs font-semibold text-stone-700 block mb-1"
                >
                  Supplier (Optional)
                </label>
                <select
                  id="new-item-supplier"
                  value={itemSupplierId}
                  onChange={(e) => setItemSupplierId(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-lg border border-stone-300 bg-white text-base text-stone-900"
                >
                  <option value="">None</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="new-item-aliases"
                  className="text-xs font-semibold text-stone-700 block mb-1"
                >
                  Voice Aliases (comma separated)
                </label>
                <input
                  id="new-item-aliases"
                  type="text"
                  value={itemAliases}
                  onChange={(e) => setItemAliases(e.target.value)}
                  placeholder="aata, wheat flour"
                  className="w-full min-h-[44px] px-3 rounded-lg border border-stone-300 bg-white text-base text-stone-900"
                />
              </div>
            </div>
            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="submit"
                disabled={savingItem}
                className="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm cursor-pointer disabled:opacity-50"
              >
                {savingItem ? 'Saving...' : 'Save Item'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAddItem(false);
                  setItemError(null);
                }}
                className="min-h-[44px] px-4 rounded-xl bg-stone-200 hover:bg-stone-300 text-stone-800 font-semibold text-sm cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {sortedInventory.length === 0 ? (
          <div className="py-8 text-center text-stone-500 text-base">
            {items.length === 0
              ? 'Your inventory is empty. Tap "Add Item" above or enter a rate when billing an item on the Counter to save it automatically.'
              : 'No low-stock items right now.'}
          </div>
        ) : (
          <>
            {/* Mobile Clear Inventory List */}
            <ul className="md:hidden divide-y divide-stone-200 border-t border-stone-200">
              {sortedInventory.map((item) => {
                const isLow = item.stock <= item.reorderThreshold;
                return (
                  <li
                    key={item.id}
                    className={`py-4 space-y-3 ${isLow ? 'bg-red-50/35 -mx-4 px-4' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-base font-bold text-stone-900 leading-snug">
                          {item.name}
                        </h3>
                        <p className="text-xs text-stone-500 mt-0.5">
                          {item.slug} · per {item.unit} · Incl. {item.gstPercent}% GST
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        {isLow ? (
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-red-700">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>Low Stock</span>
                          </span>
                        ) : (
                          <span className="text-xs font-semibold text-emerald-700">In Stock</span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-4">
                        <div>
                          <span className="text-[11px] font-medium text-stone-500 block">MRP</span>
                          <span className="text-base font-bold font-mono tabular-nums text-stone-900">
                            {formatINR(item.price)}
                          </span>
                        </div>
                        <div className="h-7 w-px bg-stone-200" aria-hidden="true" />
                        <div>
                          <span className="text-[11px] font-medium text-stone-500 block">
                            Live Stock
                          </span>
                          <span className="text-base font-bold font-mono tabular-nums">
                            <span className={isLow ? 'text-red-600' : 'text-stone-900'}>
                              {item.stock}
                            </span>
                            <span className="text-xs font-normal text-stone-500">
                              {' '}
                              / {item.reorderThreshold} {item.unit}
                            </span>
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={restockingId === item.id}
                        onClick={() => void handleRestock(item)}
                        aria-label={`Add 10 ${item.unit} to ${item.name}`}
                        className="min-h-[44px] px-3.5 py-2 rounded-xl border border-stone-300 bg-white hover:bg-stone-100 text-stone-900 font-semibold text-sm inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        <PackagePlus className="w-4 h-4 text-emerald-600" />
                        <span>+10</span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Desktop Full Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-stone-200 text-xs font-semibold text-stone-500">
                    <th className="py-3 px-3">Item</th>
                    <th className="py-3 px-3 text-right">MRP Price</th>
                    <th className="py-3 px-3 text-right">Incl. GST</th>
                    <th className="py-3 px-3 text-right">Live Stock</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3 text-right">Restock</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200 text-base">
                  {sortedInventory.map((item) => {
                    const isLow = item.stock <= item.reorderThreshold;
                    return (
                      <tr
                        key={item.id}
                        className={`hover:bg-stone-50/80 transition-colors ${
                          isLow ? 'bg-red-50/25' : ''
                        }`}
                      >
                        <td className="py-3.5 px-3">
                          <div className="font-semibold text-stone-900">{item.name}</div>
                          <div className="text-xs text-stone-500">
                            {item.slug} · per {item.unit}
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold text-stone-900">
                          {formatINR(item.price)}
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums text-stone-600 text-sm">
                          {item.gstPercent}%
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums font-bold text-stone-900">
                          <span className={isLow ? 'text-red-600' : 'text-stone-900'}>
                            {item.stock}
                          </span>
                          <span className="text-xs font-normal text-stone-500">
                            {' '}
                            / {item.reorderThreshold} {item.unit}
                          </span>
                        </td>
                        <td className="py-3.5 px-3">
                          {isLow ? (
                            <span className="inline-flex items-center gap-1 text-sm font-bold text-red-700">
                              <AlertTriangle className="w-4 h-4 shrink-0" />
                              <span>Low Stock</span>
                            </span>
                          ) : (
                            <span className="text-sm font-semibold text-emerald-700">In Stock</span>
                          )}
                        </td>
                        <td className="py-3.5 px-3 text-right">
                          <button
                            type="button"
                            disabled={restockingId === item.id}
                            onClick={() => void handleRestock(item)}
                            aria-label={`Add 10 ${item.unit} to ${item.name}`}
                            className="min-h-[40px] px-3 py-1.5 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-stone-800 font-semibold text-sm inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <PackagePlus className="w-4 h-4 text-emerald-600" />
                            <span>+10</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
