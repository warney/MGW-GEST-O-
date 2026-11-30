import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Barcode,
  CheckCircle2,
  Layers,
  MapPin,
  Minus,
  Package,
  Plus,
  Printer,
  Search,
  ShoppingBag,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  type AdegaSaleInput,
  type AdegaSaleMutationResult,
  type ComboRecord,
  type DeliveryCustomerAddressRecord,
  type DeliveryCustomerRecord,
  type InventoryBalanceRecord,
  type InventoryPackagingConversionRecord,
  normalizePaymentMethod,
  PAYMENT_METHODS,
  type PaymentMethod,
  type ProductRecord,
  type SaleRecord,
} from '../types/finance';
import {
  formatCurrencyBRL,
  formatDateBR,
  formatSaleCustomerAddressLine,
  getLocalTodayDate,
  hasSaleCustomerDetails,
  roundCurrency,
} from '../utils/finance';
import { formatStockQty, roundQty } from '../utils/inventory';
import { formatCustomerPhoneBR, normalizeCustomerPhone } from '../utils/deliveryCustomers';
import { fromSaleRecord, type PrintPaperFormat } from '../utils/orderPrint';
import { OrderPrintModal } from './OrderPrintModal';
import {
  type AdegaCartDraftLine,
  buildAdegaProductSaleOptions,
  calculateAdegaCartPlan,
  createAdegaSaleIdempotencyKey,
  getComboMaxAvailableForAdega,
  searchAdegaCatalog,
} from '../utils/adegaSales';

interface AdegaSaleModalProps {
  isOpen: boolean;
  establishmentName?: string;
  storePhone?: string;
  storeAddress?: string;
  products: ProductRecord[];
  combos: ComboRecord[];
  balances: InventoryBalanceRecord[];
  packagingConversions: InventoryPackagingConversionRecord[];
  deliveryCustomers?: DeliveryCustomerRecord[];
  deliveryCustomerAddresses?: DeliveryCustomerAddressRecord[];
  onClose: () => void;
  onSubmitAdegaSale: (input: AdegaSaleInput) => Promise<AdegaSaleMutationResult>;
  onRequestPrintSale?: (sale: SaleRecord, preferredFormat?: PrintPaperFormat) => void;
}

function makeDraftLineKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `line_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `line_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function AdegaSaleModal({
  isOpen,
  establishmentName = 'MGW Adega',
  storePhone = '',
  storeAddress = '',
  products,
  combos,
  balances,
  packagingConversions,
  deliveryCustomers = [],
  deliveryCustomerAddresses = [],
  onClose,
  onSubmitAdegaSale,
  onRequestPrintSale,
}: AdegaSaleModalProps) {
  const [catalogTab, setCatalogTab] = useState<'all' | 'products' | 'combos'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [barcodeFeedback, setBarcodeFeedback] = useState<string | null>(null);
  const [draftLines, setDraftLines] = useState<AdegaCartDraftLine[]>([]);
  const [discountRaw, setDiscountRaw] = useState('');
  const [date, setDate] = useState(getLocalTodayDate());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Pix');
  const [note, setNote] = useState('');

  const [customerId, setCustomerId] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [customerNumber, setCustomerNumber] = useState('');
  const [customerNeighborhood, setCustomerNeighborhood] = useState('');
  const [customerComplement, setCustomerComplement] = useState('');
  const [customerSearch, setCustomerSearch] = useState('');
  const [showCustomerPicker, setShowCustomerPicker] = useState(false);

  const [attemptIdempotencyKey, setAttemptIdempotencyKey] = useState(() =>
    createAdegaSaleIdempotencyKey('adg_sale'),
  );
  const [completedSale, setCompletedSale] = useState<SaleRecord | null>(null);
  const [printFormat, setPrintFormat] = useState<PrintPaperFormat>('80mm');
  const [localPrintingSale, setLocalPrintingSale] = useState<SaleRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const balanceByProductId = useMemo(
    () => new Map(balances.map((b) => [b.productId, b])),
    [balances],
  );

  const productOptionsById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof buildAdegaProductSaleOptions>>();
    for (const prod of products) {
      map.set(prod.id, buildAdegaProductSaleOptions(prod, packagingConversions));
    }
    return map;
  }, [products, packagingConversions]);

  const catalogSearch = useMemo(
    () => searchAdegaCatalog(searchQuery, products, combos),
    [searchQuery, products, combos],
  );

  const parsedDiscount = useMemo(() => {
    const n = Number(discountRaw.replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? roundCurrency(n) : 0;
  }, [discountRaw]);

  const cartPlan = useMemo(
    () =>
      calculateAdegaCartPlan({
        lines: draftLines,
        products,
        combos,
        balances,
        packagingConversions,
        discountAmount: parsedDiscount,
      }),
    [draftLines, products, combos, balances, packagingConversions, parsedDiscount],
  );

  const addressesByCustomer = useMemo(() => {
    const map = new Map<string, DeliveryCustomerAddressRecord[]>();
    for (const addr of deliveryCustomerAddresses) {
      const list = map.get(addr.customerId) ?? [];
      list.push(addr);
      map.set(addr.customerId, list);
    }
    for (const [k, list] of map.entries()) {
      list.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
      map.set(k, list);
    }
    return map;
  }, [deliveryCustomerAddresses]);

  const selectedDeliveryCustomer = useMemo(
    () =>
      customerId
        ? deliveryCustomers.find((c) => c.id === customerId) ?? null
        : null,
    [customerId, deliveryCustomers],
  );

  const selectedCustomerAddresses = useMemo(
    () => (customerId ? addressesByCustomer.get(customerId) ?? [] : []),
    [customerId, addressesByCustomer],
  );

  const filteredDeliveryCustomers = useMemo(() => {
    if (deliveryCustomers.length === 0) return [];
    const q = customerSearch.trim().toLowerCase();
    const digits = normalizeCustomerPhone(customerSearch);
    const list = !q
      ? deliveryCustomers
      : deliveryCustomers.filter((c) => {
          const nameMatch = c.name.toLowerCase().includes(q);
          const phoneMatch =
            digits.length >= 2 &&
            (c.normalizedPhone.includes(digits) || c.phone.includes(q));
          const addrMatch = (addressesByCustomer.get(c.id) ?? []).some((a) =>
            `${a.street} ${a.neighborhood}`.toLowerCase().includes(q),
          );
          return nameMatch || phoneMatch || addrMatch;
        });
    return list.slice(0, 8);
  }, [deliveryCustomers, customerSearch, addressesByCustomer]);

  function resetFormForNewSale() {
    setCatalogTab('all');
    setSearchQuery('');
    setBarcodeFeedback(null);
    setDraftLines([]);
    setDiscountRaw('');
    setDate(getLocalTodayDate());
    setPaymentMethod('Pix');
    setNote('');
    setCustomerId(null);
    setCustomerName('');
    setCustomerAddress('');
    setCustomerNumber('');
    setCustomerNeighborhood('');
    setCustomerComplement('');
    setCustomerSearch('');
    setShowCustomerPicker(false);
    setAttemptIdempotencyKey(createAdegaSaleIdempotencyKey('adg_sale'));
    setCompletedSale(null);
    setLocalPrintingSale(null);
    setError(null);
    setIsSaving(false);
  }

  useEffect(() => {
    if (!isOpen) return;
    resetFormForNewSale();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  function refreshIdempotencyOnCartEdit() {
    setAttemptIdempotencyKey(createAdegaSaleIdempotencyKey('adg_sale'));
    setError(null);
  }

  function addProductOptionToCart(
    product: ProductRecord,
    option?: {
      source: 'base' | 'product_package' | 'custom';
      packagingConversionId: string | null;
    },
  ) {
    refreshIdempotencyOnCartEdit();
    const convSource = option?.source ?? 'base';
    const pkgId = option?.packagingConversionId ?? null;

    setDraftLines((prev) => {
      const idx = prev.findIndex(
        (l) =>
          l.kind === 'product' &&
          l.refId === product.id &&
          (l.conversionSource ?? 'base') === convSource &&
          (l.packagingConversionId ?? null) === pkgId,
      );
      if (idx >= 0) {
        return prev.map((l, i) =>
          i === idx ? { ...l, quantity: roundQty(l.quantity + 1) } : l,
        );
      }
      return [
        ...prev,
        {
          lineKey: makeDraftLineKey(),
          kind: 'product',
          refId: product.id,
          quantity: 1,
          conversionSource: convSource,
          packagingConversionId: pkgId,
        },
      ];
    });
  }

  function addComboToCart(combo: ComboRecord) {
    refreshIdempotencyOnCartEdit();
    setDraftLines((prev) => {
      const idx = prev.findIndex((l) => l.kind === 'combo' && l.refId === combo.id);
      if (idx >= 0) {
        return prev.map((l, i) =>
          i === idx ? { ...l, quantity: Math.trunc(l.quantity) + 1 } : l,
        );
      }
      return [
        ...prev,
        {
          lineKey: makeDraftLineKey(),
          kind: 'combo',
          refId: combo.id,
          quantity: 1,
        },
      ];
    });
  }

  function updateLineQuantity(lineKey: string, nextQty: number) {
    refreshIdempotencyOnCartEdit();
    setDraftLines((prev) => {
      if (nextQty <= 0) {
        return prev.filter((l) => l.lineKey !== lineKey);
      }
      return prev.map((l) => {
        if (l.lineKey !== lineKey) return l;
        return {
          ...l,
          quantity: l.kind === 'combo' ? Math.max(1, Math.trunc(nextQty)) : roundQty(nextQty),
        };
      });
    });
  }

  function updateLinePackaging(
    lineKey: string,
    optionKey: string,
    options: ReturnType<typeof buildAdegaProductSaleOptions>,
  ) {
    refreshIdempotencyOnCartEdit();
    const chosen = options.find((o) => o.id === optionKey);
    if (!chosen) return;
    setDraftLines((prev) =>
      prev.map((l) =>
        l.lineKey === lineKey
          ? {
              ...l,
              conversionSource: chosen.source,
              packagingConversionId: chosen.packagingConversionId,
            }
          : l,
      ),
    );
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return;
    if (catalogSearch.exactBarcodeProduct) {
      e.preventDefault();
      const prod = catalogSearch.exactBarcodeProduct;
      addProductOptionToCart(prod);
      setBarcodeFeedback(`Adicionado via código de barras: ${prod.name}`);
      setSearchQuery('');
    }
  }

  function applyAddressFromDeliveryCustomer(addr: DeliveryCustomerAddressRecord | null) {
    if (!addr) {
      setCustomerAddress('');
      setCustomerNumber('');
      setCustomerNeighborhood('');
      setCustomerComplement('');
      return;
    }
    setCustomerAddress(addr.street || '');
    setCustomerNumber(addr.number || '');
    setCustomerNeighborhood(addr.neighborhood || '');
    setCustomerComplement(addr.complement || addr.reference || '');
  }

  function handleSelectDeliveryCustomer(customer: DeliveryCustomerRecord) {
    refreshIdempotencyOnCartEdit();
    setCustomerId(customer.id);
    setCustomerName(customer.name);
    const addresses = addressesByCustomer.get(customer.id) ?? [];
    const primary = addresses.find((a) => a.isPrimary) ?? addresses[0] ?? null;
    applyAddressFromDeliveryCustomer(primary);
    setCustomerSearch('');
    setShowCustomerPicker(false);
  }

  async function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isSaving || completedSale) return;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError('Selecione uma data válida.');
      return;
    }
    if (!cartPlan.valid) {
      setError(
        cartPlan.blockingErrors[0] ||
          'Verifique os itens e o saldo de estoque antes de concluir a venda.',
      );
      return;
    }

    setError(null);
    setIsSaving(true);
    try {
      const result = await onSubmitAdegaSale({
        date,
        paymentMethod,
        discountAmount: cartPlan.discountAmount,
        note: note.trim(),
        items: cartPlan.apiItems,
        customerId,
        customerName: customerName.trim(),
        customerAddress: customerAddress.trim(),
        customerNumber: customerNumber.trim(),
        customerNeighborhood: customerNeighborhood.trim(),
        customerComplement: customerComplement.trim(),
        idempotencyKey: attemptIdempotencyKey,
      });
      setCompletedSale(result.sale);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao registrar venda da adega.');
    } finally {
      setIsSaving(false);
    }
  }

  function handleTriggerPostSalePrint(saleToPrint: SaleRecord) {
    if (onRequestPrintSale) {
      onRequestPrintSale(saleToPrint, printFormat);
      return;
    }
    setLocalPrintingSale(saleToPrint);
  }

  const showProducts = catalogTab === 'all' || catalogTab === 'products';
  const showCombos = catalogTab === 'all' || catalogTab === 'combos';

  return createPortal(
    <>
      <div
        className="no-print fixed inset-0 z-50 bg-[#172033]/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="adega-sale-modal-title"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="w-full sm:max-w-3xl bg-[#FFFFFF] border border-[#E8EAF0] rounded-t-3xl sm:rounded-2xl p-4 sm:p-6 max-h-[94vh] overflow-y-auto shadow-[0_18px_42px_rgba(23,32,51,0.18)]">
          <div className="w-10 h-1 bg-[#CBD5E1] rounded-full mx-auto mb-4 sm:hidden" />
          <div className="flex items-center justify-between gap-4 mb-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2
                  id="adega-sale-modal-title"
                  className="text-lg font-bold text-[#172033]"
                >
                  {completedSale ? 'Venda Registrada' : 'Nova Venda — PDV Adega'}
                </h2>
                {!completedSale && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-[#FFFBEB] text-[#B45309] border border-[#F5B900]/40">
                    Baixa automática
                  </span>
                )}
              </div>
              <p className="text-xs text-[#778094] truncate">
                {completedSale
                  ? `Comprovante e baixa de estoque concluídos · ${establishmentName}`
                  : `Venda por unidade, embalagem ou combo com validação de estoque · ${establishmentName}`}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar janela de venda da adega"
              className="min-w-[44px] min-h-[44px] rounded-xl border border-[#E8EAF0] hover:border-[#D5D9E4] flex items-center justify-center text-[#778094] hover:text-[#172033] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {completedSale ? (
            <div data-testid="sale-completed-panel" className="space-y-4">
              <div className="rounded-2xl bg-[#ECFDF5] border border-[#A7F3D0] p-4 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-[#16A36A] shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-bold text-[#14532D]">
                    Venda salva e estoque atualizado!
                  </p>
                  <p className="text-xs text-[#166534]">
                    As quantidades vendidas (unidades, embalagens e componentes de combos) foram deduzidas automaticamente do estoque.
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#778094]">Data e pagamento</span>
                  <span className="font-semibold text-[#172033] font-mono tabular-nums">
                    {formatDateBR(completedSale.date)} ·{' '}
                    {normalizePaymentMethod(completedSale.paymentMethod)}
                  </span>
                </div>
                {typeof completedSale.discountAmount === 'number' &&
                  completedSale.discountAmount > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#778094]">Desconto aplicado</span>
                      <span className="font-semibold text-[#B45309] font-mono tabular-nums">
                        - {formatCurrencyBRL(completedSale.discountAmount)}
                      </span>
                    </div>
                  )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#778094]">Valor total líquido</span>
                  <span className="text-base font-extrabold text-[#16A36A] font-mono tabular-nums">
                    {formatCurrencyBRL(completedSale.totalAmount)}
                  </span>
                </div>
                {hasSaleCustomerDetails(completedSale) && (
                  <div className="pt-2 border-t border-[#E8EAF0] space-y-0.5 text-[#4B5563]">
                    {completedSale.customerName && (
                      <p>
                        <strong className="text-[#172033]">Cliente:</strong>{' '}
                        {completedSale.customerName}
                      </p>
                    )}
                    {formatSaleCustomerAddressLine(completedSale) && (
                      <p>
                        <strong className="text-[#172033]">Endereço:</strong>{' '}
                        {formatSaleCustomerAddressLine(completedSale)}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-[#E8EAF0] p-3.5 space-y-2.5 bg-white">
                <p className="text-xs font-semibold text-[#4B5563]">
                  Formato da impressora térmica
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {(['80mm', '58mm'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      aria-pressed={printFormat === fmt}
                      onClick={() => setPrintFormat(fmt)}
                      className={`min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                        printFormat === fmt
                          ? 'bg-[#FFFBEB] border-[#F5B900] text-[#172033]'
                          : 'bg-[#F7F8FC] border-[#E8EAF0] text-[#4B5563] hover:text-[#172033]'
                      }`}
                    >
                      Térmica {fmt}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => handleTriggerPostSalePrint(completedSale)}
                  className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#F5B900] hover:bg-[#FFC928] text-[#172033] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <Printer className="w-4 h-4" />
                  <span>Imprimir Nota</span>
                </button>
                <button
                  type="button"
                  onClick={resetFormForNewSale}
                  className="min-h-[46px] px-4 rounded-xl border border-[#E8EAF0] hover:border-[#D5D9E4] hover:bg-[#F7F8FC] text-sm font-semibold text-[#172033] cursor-pointer transition-colors"
                >
                  Nova Venda
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[46px] px-4 rounded-xl border border-[#E8EAF0] hover:border-[#D5D9E4] hover:bg-[#F7F8FC] text-sm font-semibold text-[#4B5563] cursor-pointer transition-colors"
                >
                  Fechar
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleFormSubmit(e)} className="space-y-4">
              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#B91C1C]"
                >
                  {error}
                </div>
              )}

              {/* Search by Barcode / Name + Category Tabs */}
              <div className="space-y-2.5">
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <Barcode className="w-4 h-4 text-[#778094] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="adega-sale-search"
                      type="search"
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        if (barcodeFeedback) setBarcodeFeedback(null);
                      }}
                      onKeyDown={handleSearchKeyDown}
                      placeholder="Bipar código de barras (Enter) ou buscar produto / combo / marca..."
                      aria-label="Buscar por código de barras, produto ou combo"
                      className="w-full min-h-[44px] pl-9 pr-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] focus:border-[#F5B900] focus:outline-none text-xs sm:text-sm text-[#111827] placeholder:text-[#6B7280]"
                    />
                  </div>

                  <div
                    role="tablist"
                    aria-label="Filtrar catálogo da adega"
                    className="grid grid-cols-3 p-1 bg-[#F7F8FC] border border-[#E8EAF0] rounded-xl shrink-0"
                  >
                    {(
                      [
                        { id: 'all', label: 'Todos' },
                        { id: 'products', label: 'Produtos' },
                        { id: 'combos', label: 'Combos' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={catalogTab === tab.id}
                        onClick={() => setCatalogTab(tab.id)}
                        className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                          catalogTab === tab.id
                            ? 'bg-[#FFFFFF] text-[#172033] shadow-xs border border-[#E8EAF0]'
                            : 'text-[#778094] hover:text-[#172033]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {barcodeFeedback && (
                  <p className="text-xs font-semibold text-[#16A36A] px-1">
                    {barcodeFeedback}
                  </p>
                )}
              </div>

              {/* Catalog Selector */}
              <div className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
                {showCombos && catalogSearch.combos.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#778094] px-1 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-[#F5B900]" />
                      Combos da Adega ({catalogSearch.combos.length})
                    </p>
                    {catalogSearch.combos.map((combo) => {
                      const avail = getComboMaxAvailableForAdega(
                        combo,
                        products,
                        balances,
                      );
                      const hasComposition = avail.components.length > 0;
                      const blocked = !hasComposition || !avail.available;
                      return (
                        <div
                          key={combo.id}
                          className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 p-3 rounded-xl border transition-colors ${
                            blocked
                              ? 'bg-[#FEF2F2]/40 border-[#FECACA]'
                              : 'bg-[#FFFFFF] border-[#E8EAF0] hover:border-[#F5B900]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-sm font-bold text-[#172033] truncate">
                                {combo.name}
                              </p>
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                  !hasComposition
                                    ? 'bg-red-50 text-[#DC2626] border-[#DC2626]/20'
                                    : avail.available
                                      ? 'bg-emerald-50 text-[#16A36A] border-[#16A36A]/20'
                                      : 'bg-red-50 text-[#DC2626] border-[#DC2626]/20'
                                }`}
                              >
                                {!hasComposition
                                  ? 'Sem composição'
                                  : avail.maxProducibleQty === null
                                    ? 'Estoque livre'
                                    : avail.available
                                      ? `Disponível: ${avail.maxProducibleQty}`
                                      : `Sem estoque (${avail.limitingProductName || 'item'})`}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#778094] truncate mt-0.5">
                              {avail.components
                                .map(
                                  (c) =>
                                    `${c.requiredPerComboInput} ${c.unitLabel} ${c.productName}`,
                                )
                                .join(' + ') || combo.description || 'Configure a composição'}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 ml-auto">
                            <span className="text-sm font-extrabold text-[#16A36A] font-mono tabular-nums">
                              {formatCurrencyBRL(combo.salePrice)}
                            </span>
                            <button
                              type="button"
                              disabled={blocked}
                              onClick={() => addComboToCart(combo)}
                              className="min-h-[36px] px-3 rounded-xl bg-[#F5B900] hover:bg-[#FFC928] text-[#172033] text-xs font-bold cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                            >
                              + Combo
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {showProducts && catalogSearch.products.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#778094] px-1 flex items-center gap-1.5">
                      <Package className="w-3.5 h-3.5 text-[#3478E5]" />
                      Produtos ({catalogSearch.products.length})
                    </p>
                    {catalogSearch.products.map((prod) => {
                      const tracksStock = prod.trackStock !== false;
                      const bal = balanceByProductId.get(prod.id);
                      const availQty = roundQty(bal?.availableQty ?? 0);
                      const allowNeg = Boolean(bal?.allowNegativeStock);
                      const unitLabel = prod.saleUnit || 'unidade';
                      const options =
                        productOptionsById.get(prod.id) ??
                        buildAdegaProductSaleOptions(prod, packagingConversions);
                      const baseOpt = options[0];
                      const extraPkgs = options.slice(1);
                      const outOfStock = tracksStock && availQty <= 0 && !allowNeg;

                      return (
                        <div
                          key={prod.id}
                          className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl border transition-colors ${
                            outOfStock
                              ? 'bg-[#F9FAFB] border-[#E8EAF0] opacity-80'
                              : 'bg-[#FFFFFF] border-[#E8EAF0] hover:border-[#F5B900]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-sm font-bold text-[#172033] truncate">
                                {prod.name}
                              </p>
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                  !tracksStock
                                    ? 'bg-[#F7F8FC] text-[#4B5563] border-[#E8EAF0]'
                                    : availQty > 0
                                      ? 'bg-emerald-50 text-[#16A36A] border-[#16A36A]/20'
                                      : allowNeg
                                        ? 'bg-amber-50 text-[#B45309] border-[#B45309]/20'
                                        : 'bg-red-50 text-[#DC2626] border-[#DC2626]/20'
                                }`}
                              >
                                {!tracksStock
                                  ? 'Sem controle'
                                  : availQty > 0
                                    ? `Saldo: ${formatStockQty(availQty, unitLabel)}`
                                    : allowNeg
                                      ? 'Permite negativo'
                                      : 'Sem estoque'}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#778094] truncate mt-0.5">
                              {[
                                prod.brand || prod.category,
                                prod.volumeValue && prod.volumeUnit
                                  ? `${prod.volumeValue}${prod.volumeUnit}`
                                  : '',
                                prod.barcode ? `EAN ${prod.barcode}` : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0 sm:ml-auto">
                            <span className="text-sm font-extrabold text-[#16A36A] font-mono tabular-nums mr-1">
                              {formatCurrencyBRL(baseOpt?.unitSalePrice ?? prod.unitPrice)}
                            </span>
                            <button
                              type="button"
                              disabled={outOfStock}
                              onClick={() =>
                                addProductOptionToCart(prod, {
                                  source: 'base',
                                  packagingConversionId: null,
                                })
                              }
                              className="min-h-[36px] px-3 rounded-xl bg-[#F5B900] hover:bg-[#FFC928] text-[#172033] text-xs font-bold cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                            >
                              + {baseOpt?.unitLabel || unitLabel}
                            </button>
                            {extraPkgs.slice(0, 2).map((pkg) => {
                              const enoughForPkg =
                                !tracksStock || allowNeg || availQty >= pkg.factorToBase;
                              return (
                                <button
                                  key={pkg.id}
                                  type="button"
                                  disabled={!enoughForPkg}
                                  title={`${pkg.unitLabel} (${pkg.factorToBase} ${unitLabel}) · ${formatCurrencyBRL(pkg.unitSalePrice)}`}
                                  onClick={() =>
                                    addProductOptionToCart(prod, {
                                      source: pkg.source,
                                      packagingConversionId: pkg.packagingConversionId,
                                    })
                                  }
                                  className="min-h-[36px] px-2.5 rounded-xl bg-[#FFFBEB] border border-[#F5B900]/50 hover:border-[#F5B900] text-[#172033] text-[11px] font-bold cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  + {pkg.unitLabel}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {((showProducts && catalogSearch.products.length === 0) || !showProducts) &&
                  ((showCombos && catalogSearch.combos.length === 0) || !showCombos) && (
                    <div className="p-4 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] text-xs text-[#778094] text-center">
                      Nenhum item ativo encontrado para a busca informada.
                    </div>
                  )}
              </div>

              {/* Cart Lines */}
              <div className="rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#4B5563] inline-flex items-center gap-1.5">
                    <ShoppingBag className="w-3.5 h-3.5 text-[#172033]" />
                    Carrinho da Venda ({draftLines.length})
                  </span>
                  <span className="text-[11px] text-[#778094] font-mono tabular-nums">
                    Custo est.: {formatCurrencyBRL(cartPlan.estimatedTotalCost)} · Margem:{' '}
                    {cartPlan.estimatedMarginPercent.toFixed(1)}%
                  </span>
                </div>

                {draftLines.length === 0 ? (
                  <p className="text-xs text-[#778094] py-1">
                    Selecione produtos ou combos acima ou bipe um código de barras para iniciar a venda.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E8EAF0]">
                    {draftLines.map((line) => {
                      const resolved = cartPlan.resolvedLines.find(
                        (r) => r.lineKey === line.lineKey,
                      );
                      const prod =
                        line.kind === 'product'
                          ? products.find((p) => p.id === line.refId)
                          : undefined;
                      const options = prod
                        ? productOptionsById.get(prod.id) ??
                          buildAdegaProductSaleOptions(prod, packagingConversions)
                        : [];
                      const currentOptKey =
                        options.find((o) =>
                          line.packagingConversionId
                            ? o.packagingConversionId === line.packagingConversionId
                            : o.source === (line.conversionSource || 'base'),
                        )?.id ||
                        options[0]?.id ||
                        '';

                      return (
                        <div
                          key={line.lineKey}
                          className="py-2.5 first:pt-0 last:pb-0 space-y-1.5"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs sm:text-sm font-semibold text-[#172033] truncate">
                                {resolved?.name || 'Item'}
                              </p>
                              <p className="text-[11px] text-[#778094] font-mono tabular-nums">
                                {line.kind === 'combo'
                                  ? `Combo · Unit. ${formatCurrencyBRL(resolved?.unitPrice ?? 0)}`
                                  : prod?.trackStock === false
                                    ? `${resolved?.unitLabel || 'un'} (${resolved?.conversionFactor ?? 1}x) · Unit. ${formatCurrencyBRL(resolved?.unitPrice ?? 0)} · Sem controle de estoque`
                                    : `${resolved?.unitLabel || 'un'} (${resolved?.conversionFactor ?? 1}x) · Unit. ${formatCurrencyBRL(resolved?.unitPrice ?? 0)} · Baixa ${formatStockQty(resolved?.baseQuantity ?? 0, prod?.saleUnit || 'un')}`}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
                              {line.kind === 'product' && options.length > 1 && (
                                <select
                                  aria-label={`Embalagem de ${resolved?.name || 'produto'}`}
                                  value={currentOptKey}
                                  onChange={(e) =>
                                    updateLinePackaging(line.lineKey, e.target.value, options)
                                  }
                                  className="h-8 px-2 rounded-lg bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-xs font-semibold text-[#172033]"
                                >
                                  {options.map((opt) => (
                                    <option key={opt.id} value={opt.id}>
                                      {opt.unitLabel} ({opt.factorToBase}x)
                                    </option>
                                  ))}
                                </select>
                              )}

                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateLineQuantity(
                                      line.lineKey,
                                      line.kind === 'combo'
                                        ? line.quantity - 1
                                        : roundQty(line.quantity - 1),
                                    )
                                  }
                                  aria-label={`Diminuir quantidade de ${resolved?.name || 'item'}`}
                                  className="w-8 h-8 rounded-lg border border-[#E8EAF0] bg-white flex items-center justify-center text-[#4B5563] hover:border-[#F5B900] cursor-pointer"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <input
                                  type="number"
                                  min={line.kind === 'combo' ? 1 : 0.001}
                                  step={line.kind === 'combo' ? 1 : 'any'}
                                  inputMode="decimal"
                                  aria-label={`Quantidade de ${resolved?.name || 'item'}`}
                                  value={line.quantity}
                                  onChange={(e) => {
                                    const val = Number(e.target.value.replace(',', '.'));
                                    if (Number.isFinite(val) && val > 0) {
                                      updateLineQuantity(line.lineKey, val);
                                    }
                                  }}
                                  className="w-14 h-8 text-center rounded-lg bg-[#FFFFFF] border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-xs font-bold text-[#172033] font-mono tabular-nums"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateLineQuantity(
                                      line.lineKey,
                                      line.kind === 'combo'
                                        ? line.quantity + 1
                                        : roundQty(line.quantity + 1),
                                    )
                                  }
                                  aria-label={`Aumentar quantidade de ${resolved?.name || 'item'}`}
                                  className="w-8 h-8 rounded-lg border border-[#E8EAF0] bg-white flex items-center justify-center text-[#4B5563] hover:border-[#F5B900] cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>

                              <span className="min-w-[74px] text-right text-xs font-bold text-[#172033] font-mono tabular-nums">
                                {formatCurrencyBRL(resolved?.lineTotal ?? 0)}
                              </span>

                              <button
                                type="button"
                                onClick={() => updateLineQuantity(line.lineKey, 0)}
                                aria-label={`Remover ${resolved?.name || 'item'} do carrinho`}
                                className="w-8 h-8 rounded-lg border border-[#E8EAF0] bg-white flex items-center justify-center text-[#778094] hover:text-[#DC2626] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {line.kind === 'combo' &&
                            resolved &&
                            resolved.components.length > 0 && (
                              <p className="text-[11px] text-[#4B5563] pl-1">
                                Componentes baixados:{' '}
                                {resolved.components
                                  .map(
                                    (c) =>
                                      `${formatStockQty(c.baseQuantity ?? c.totalQuantity, c.unitLabel || 'un')} de ${c.productName}`,
                                  )
                                  .join(' · ')}
                              </p>
                            )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Consolidated Stock Impact Preview */}
                {cartPlan.demands.length > 0 && (
                  <div className="pt-2.5 border-t border-[#E8EAF0] space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#778094]">
                      Conferência Consolidada de Estoque
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {cartPlan.demands.map((d) => (
                        <div
                          key={d.productId}
                          className={`px-2.5 py-1.5 rounded-lg border text-[11px] flex items-center justify-between gap-2 ${
                            d.sufficient
                              ? 'bg-white border-[#E8EAF0] text-[#172033]'
                              : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                          }`}
                        >
                          <span className="font-semibold truncate">{d.productName}</span>
                          <span className="font-mono tabular-nums shrink-0">
                            -{formatStockQty(d.requiredBaseQty, d.baseUnitLabel)} (restará{' '}
                            {formatStockQty(d.remainingQty, d.baseUnitLabel)})
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {cartPlan.blockingErrors.length > 0 && draftLines.length > 0 && (
                  <div
                    role="alert"
                    className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] p-3 text-xs text-[#B91C1C] space-y-1"
                  >
                    {cartPlan.blockingErrors.map((msg) => (
                      <p key={msg} className="flex items-start gap-1.5 font-medium">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{msg}</span>
                      </p>
                    ))}
                  </div>
                )}

                {/* Totals + Discount Summary */}
                <div className="pt-2.5 border-t border-[#E8EAF0] space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-[#778094]">
                    <span>Subtotal dos itens</span>
                    <span className="font-mono tabular-nums font-semibold text-[#172033]">
                      {formatCurrencyBRL(cartPlan.subtotalAmount)}
                    </span>
                  </div>
                  {cartPlan.discountAmount > 0 && (
                    <div className="flex items-center justify-between text-xs text-[#B45309]">
                      <span>Desconto comercial</span>
                      <span className="font-mono tabular-nums font-semibold">
                        - {formatCurrencyBRL(cartPlan.discountAmount)}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-4 pt-1">
                    <span className="text-xs font-semibold text-[#4B5563]">
                      Total líquido da venda
                    </span>
                    <span
                      data-testid="adega-sale-computed-total"
                      className="text-lg font-extrabold text-[#172033] font-mono tabular-nums"
                    >
                      {formatCurrencyBRL(cartPlan.totalAmount)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Date, Payment & Discount */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="adega-sale-discount"
                    className="block text-xs font-medium text-[#4B5563] mb-1.5"
                  >
                    Desconto (R$)
                  </label>
                  <input
                    id="adega-sale-discount"
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    placeholder="0,00"
                    value={discountRaw}
                    onChange={(e) => {
                      refreshIdempotencyOnCartEdit();
                      setDiscountRaw(e.target.value);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] focus:border-[#F5B900] focus:outline-none text-sm text-[#111827] font-mono"
                  />
                </div>

                <div>
                  <label
                    htmlFor="adega-sale-date"
                    className="block text-xs font-medium text-[#4B5563] mb-1.5"
                  >
                    Data da venda
                  </label>
                  <input
                    id="adega-sale-date"
                    type="date"
                    value={date}
                    onChange={(e) => {
                      refreshIdempotencyOnCartEdit();
                      setDate(e.target.value);
                    }}
                    required
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] focus:border-[#F5B900] focus:outline-none text-sm text-[#111827] font-mono"
                  />
                </div>

                <div>
                  <label
                    htmlFor="adega-sale-payment"
                    className="block text-xs font-medium text-[#4B5563] mb-1.5"
                  >
                    Forma de pagamento
                  </label>
                  <select
                    id="adega-sale-payment"
                    value={paymentMethod}
                    onChange={(e) => {
                      refreshIdempotencyOnCartEdit();
                      setPaymentMethod(e.target.value as PaymentMethod);
                    }}
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] focus:border-[#F5B900] focus:outline-none text-sm text-[#111827]"
                  >
                    {PAYMENT_METHODS.map((pm) => (
                      <option key={pm} value={pm}>
                        {pm}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Optional Customer Identification */}
              <div className="rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-[#172033]">
                      Dados do Cliente (opcional)
                    </p>
                    <p className="text-[11px] text-[#778094]">
                      Identifique na nota ou selecione um cliente cadastrado no Delivery.
                    </p>
                  </div>
                  {selectedDeliveryCustomer && (
                    <button
                      type="button"
                      onClick={() => {
                        refreshIdempotencyOnCartEdit();
                        setCustomerId(null);
                        setCustomerSearch('');
                      }}
                      className="text-[11px] font-semibold text-[#8A6200] hover:text-[#172033] underline cursor-pointer"
                    >
                      Desvincular cliente
                    </button>
                  )}
                </div>

                {deliveryCustomers.length > 0 && (
                  <div className="space-y-2">
                    {selectedDeliveryCustomer && (
                      <div className="rounded-xl bg-[#FFFBEB] border border-[#F5B900] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <UserCheck className="w-4 h-4 text-[#8A6200] shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#172033] truncate">
                              {selectedDeliveryCustomer.name}
                            </p>
                            {selectedDeliveryCustomer.phone && (
                              <p className="text-[11px] text-[#778094] font-mono tabular-nums">
                                {formatCustomerPhoneBR(selectedDeliveryCustomer.phone)}
                              </p>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowCustomerPicker((prev) => !prev)}
                          className="min-h-[32px] px-2.5 rounded-lg bg-white border border-[#E8EAF0] text-[11px] font-semibold text-[#172033] hover:border-[#F5B900] cursor-pointer"
                        >
                          Trocar cliente
                        </button>
                      </div>
                    )}

                    {(!selectedDeliveryCustomer || showCustomerPicker) && (
                      <div className="space-y-1.5">
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-[#778094] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="search"
                            value={customerSearch}
                            onFocus={() => setShowCustomerPicker(true)}
                            onChange={(e) => {
                              setCustomerSearch(e.target.value);
                              setShowCustomerPicker(true);
                            }}
                            placeholder="Buscar cliente por nome, telefone ou bairro..."
                            className="w-full min-h-[40px] pl-8 pr-3 rounded-xl bg-white border border-[#E5E7EB] focus:border-[#F5B900] focus:outline-none text-xs text-[#111827]"
                          />
                        </div>

                        {(showCustomerPicker || customerSearch.trim().length > 0) && (
                          <div className="rounded-xl bg-white border border-[#E8EAF0] divide-y divide-[#E8EAF0] max-h-40 overflow-y-auto shadow-xs">
                            {filteredDeliveryCustomers.length === 0 ? (
                              <p className="px-3 py-2 text-xs text-[#778094]">
                                Nenhum cliente encontrado.
                              </p>
                            ) : (
                              filteredDeliveryCustomers.map((cust) => {
                                const addrs = addressesByCustomer.get(cust.id) ?? [];
                                const primary = addrs.find((a) => a.isPrimary) ?? addrs[0];
                                const addrHint = primary
                                  ? [primary.street, primary.number, primary.neighborhood]
                                      .filter(Boolean)
                                      .join(', ')
                                  : '';
                                return (
                                  <button
                                    key={cust.id}
                                    type="button"
                                    onClick={() => handleSelectDeliveryCustomer(cust)}
                                    className="w-full text-left px-3 py-2 hover:bg-[#FFFBEB] transition-colors cursor-pointer flex items-start justify-between gap-2"
                                  >
                                    <div className="min-w-0">
                                      <p className="text-xs font-bold text-[#172033] truncate">
                                        {cust.name}
                                      </p>
                                      {addrHint && (
                                        <p className="text-[11px] text-[#778094] truncate flex items-center gap-1">
                                          <MapPin className="w-3 h-3 shrink-0" />
                                          <span className="truncate">{addrHint}</span>
                                        </p>
                                      )}
                                    </div>
                                    {cust.phone && (
                                      <span className="text-[11px] text-[#778094] font-mono tabular-nums shrink-0">
                                        {formatCustomerPhoneBR(cust.phone)}
                                      </span>
                                    )}
                                  </button>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {selectedCustomerAddresses.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-[#778094]">Endereços:</span>
                        {selectedCustomerAddresses.map((addr) => (
                          <button
                            key={addr.id}
                            type="button"
                            onClick={() => applyAddressFromDeliveryCustomer(addr)}
                            className="min-h-[28px] px-2.5 rounded-lg bg-white border border-[#E8EAF0] hover:border-[#F5B900] text-[11px] font-semibold text-[#172033] cursor-pointer"
                          >
                            {addr.label || addr.neighborhood || addr.street}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    maxLength={120}
                    placeholder="Nome do cliente (opcional)"
                    value={customerName}
                    onChange={(e) => {
                      refreshIdempotencyOnCartEdit();
                      setCustomerName(e.target.value);
                    }}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-white border border-[#E5E7EB] focus:border-[#F5B900] focus:outline-none text-xs text-[#111827]"
                  />
                  <input
                    type="text"
                    maxLength={200}
                    placeholder="Endereço / bairro (opcional)"
                    value={customerAddress}
                    onChange={(e) => {
                      refreshIdempotencyOnCartEdit();
                      setCustomerAddress(e.target.value);
                    }}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-white border border-[#E5E7EB] focus:border-[#F5B900] focus:outline-none text-xs text-[#111827]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="adega-sale-note"
                  className="block text-xs font-medium text-[#4B5563] mb-1.5"
                >
                  Observação (opcional)
                </label>
                <input
                  id="adega-sale-note"
                  type="text"
                  maxLength={240}
                  placeholder="Ex.: Balcão, entrega rápida, gelo extra..."
                  value={note}
                  onChange={(e) => {
                    refreshIdempotencyOnCartEdit();
                    setNote(e.target.value);
                  }}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] focus:border-[#F5B900] focus:outline-none text-sm text-[#111827]"
                />
              </div>

              <div className="sticky bottom-0 -mx-4 sm:-mx-6 px-4 sm:px-6 py-3 bg-[#FFFFFF]/95 backdrop-blur-xs border-t border-[#E8EAF0] flex items-center gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 min-h-[46px] px-4 rounded-xl border border-[#E8EAF0] hover:border-[#D5D9E4] hover:bg-[#F7F8FC] text-sm font-semibold text-[#4B5563] cursor-pointer transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving || !cartPlan.valid}
                  className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#F5B900] hover:bg-[#FFC928] text-[#172033] text-sm font-bold cursor-pointer transition-colors disabled:opacity-55 disabled:cursor-not-allowed"
                >
                  {isSaving
                    ? 'Registrando e baixando estoque...'
                    : `Registrar Venda (${formatCurrencyBRL(cartPlan.totalAmount)})`}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      {localPrintingSale && (
        <OrderPrintModal
          order={fromSaleRecord(localPrintingSale, {
            storeName: establishmentName,
            storePhone,
            storeAddress,
          })}
          allowKitchenToggle={false}
          availableFormats={['80mm', '58mm']}
          initialPaperFormat={printFormat}
          onClose={() => setLocalPrintingSale(null)}
        />
      )}
    </>,
    document.body,
  );
}
