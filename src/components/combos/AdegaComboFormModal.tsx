import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Minus,
  Package,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ComboComponentInput,
  ComboInput,
  ComboRecord,
  InventoryBalanceRecord,
  InventoryPackagingConversionRecord,
  ProductRecord,
} from '../../types/finance';
import {
  ADEGA_COMBO_CATEGORIES,
  calculateComboCompositionMetrics,
  evaluateComboStockAvailability,
  extractNormalizedComboComponents,
  resolveComponentUnitCost,
  validateAdegaComboInput,
} from '../../utils/combosComposition';
import { formatCurrencyBRL } from '../../utils/finance';
import {
  buildProductConversionOptions,
  formatStockQty,
  roundQty,
} from '../../utils/inventory';
import {
  formatProductVolumeLabel,
  parseLocaleDecimalInput,
} from '../../utils/universalProducts';
import {
  ADEGA_COMBO_DISCOUNT_PRESETS,
  calculateQuickComboDiscountPrice,
  filterComboSelectorProducts,
  stepComboComponentQuantity,
} from '../../utils/adegaFormHelpers';
import { ImageUploadField } from '../ImageUploadField';

interface AdegaComboFormModalProps {
  open: boolean;
  editingCombo: ComboRecord | null;
  draftComboId: string;
  workspaceId: string;
  products: ProductRecord[];
  balances: InventoryBalanceRecord[];
  packagingConversions: InventoryPackagingConversionRecord[];
  existingCombos: ComboRecord[];
  onClose: () => void;
  onSave: (input: ComboInput, editingComboId?: string) => Promise<string>;
}

export function AdegaComboFormModal({
  open,
  editingCombo,
  draftComboId,
  workspaceId,
  products,
  balances,
  packagingConversions,
  existingCombos,
  onClose,
  onSave,
}: AdegaComboFormModalProps) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');
  const [salePriceRaw, setSalePriceRaw] = useState('');
  const [active, setActive] = useState(true);
  const [imageUrl, setImageUrl] = useState('');
  const [imagePath, setImagePath] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);

  const [components, setComponents] = useState<ComboComponentInput[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [showInactiveProducts, setShowInactiveProducts] = useState(false);
  const [showInternalNotes, setShowInternalNotes] = useState(false);

  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editingCombo) {
      setName(editingCombo.name);
      setCategory(editingCombo.category || '');
      setDescription(editingCombo.description || '');
      setNotes(editingCombo.notes || '');
      setShowInternalNotes(Boolean(editingCombo.notes?.trim()));
      setSalePriceRaw(
        editingCombo.salePrice > 0 ? String(editingCombo.salePrice) : '',
      );
      setActive(editingCombo.active);
      setImageUrl(editingCombo.imageUrl || '');
      setImagePath(editingCombo.imagePath || '');
      setComponents(
        extractNormalizedComboComponents(editingCombo, products),
      );
    } else {
      setName('');
      setCategory('');
      setDescription('');
      setNotes('');
      setShowInternalNotes(false);
      setSalePriceRaw('');
      setActive(true);
      setImageUrl('');
      setImagePath('');
      setComponents([]);
    }
    setProductSearch('');
    setShowInactiveProducts(false);
    setErrorMessage(null);
  }, [open, editingCombo, products]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  const productMap = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );
  const balanceMap = useMemo(
    () => new Map(balances.map((b) => [b.productId, b])),
    [balances],
  );
  const usedProductIds = useMemo(
    () => new Set(components.map((c) => c.productId)),
    [components],
  );

  const filteredSelectorProducts = useMemo(
    () =>
      filterComboSelectorProducts(
        products,
        productSearch,
        showInactiveProducts,
      ),
    [products, productSearch, showInactiveProducts],
  );

  const inactiveProductsCount = useMemo(
    () => products.filter((p) => !p.active).length,
    [products],
  );

  const parsedSalePrice = useMemo(() => {
    const num = parseLocaleDecimalInput(salePriceRaw);
    return Number.isFinite(num) && num > 0 ? num : 0;
  }, [salePriceRaw]);

  const metrics = useMemo(
    () =>
      calculateComboCompositionMetrics({
        components,
        products,
        balances,
        packagingConversions,
        salePrice: parsedSalePrice,
      }),
    [components, products, balances, packagingConversions, parsedSalePrice],
  );

  const stockAvailability = useMemo(
    () =>
      evaluateComboStockAvailability({
        combo: {
          id: editingCombo?.id || draftComboId || 'draft',
          name: name.trim() || 'Combo em edição',
          items: [],
          components: components.map((c, idx) => ({
            id: `draft_${idx}`,
            tenantId: workspaceId,
            comboId: editingCombo?.id || draftComboId || 'draft',
            productId: c.productId,
            quantity: c.quantity,
            unitLabel: c.unitLabel || 'unidade',
            conversionFactor: c.conversionFactor ?? 1,
            packagingConversionId: c.packagingConversionId ?? null,
            baseQuantity: roundQty(c.quantity * (c.conversionFactor ?? 1)),
            unitCostSnapshot: 0,
            totalCostSnapshot: 0,
            sortOrder: idx,
            createdAtMs: 0,
            updatedAtMs: 0,
          })),
        },
        products,
        balances,
        requestedQuantity: 1,
      }),
    [
      editingCombo?.id,
      draftComboId,
      name,
      components,
      workspaceId,
      products,
      balances,
    ],
  );

  if (!open || typeof document === 'undefined') return null;

  function handleQuickAddOrIncrement(prod: ProductRecord) {
    setErrorMessage(null);
    if (usedProductIds.has(prod.id)) {
      setComponents((prev) =>
        prev.map((c) =>
          c.productId === prod.id
            ? { ...c, quantity: stepComboComponentQuantity(c.quantity, 1) }
            : c,
        ),
      );
      return;
    }

    const options = buildProductConversionOptions(prod, packagingConversions);
    const baseOpt = options[0];

    setComponents((prev) => [
      ...prev,
      {
        productId: prod.id,
        quantity: 1,
        unitLabel: baseOpt?.unitLabel || prod.saleUnit || 'unidade',
        conversionFactor: baseOpt?.factorToBase ?? 1,
        packagingConversionId: baseOpt?.packagingConversionId ?? null,
      },
    ]);
  }

  function handleStepComponentQuantity(productId: string, delta: number) {
    setComponents((prev) =>
      prev.map((c) =>
        c.productId === productId
          ? { ...c, quantity: stepComboComponentQuantity(c.quantity, delta) }
          : c,
      ),
    );
  }

  function handleUpdateComponentQuantity(productId: string, nextRaw: string) {
    const parsed = parseLocaleDecimalInput(nextRaw);
    setComponents((prev) =>
      prev.map((c) =>
        c.productId === productId
          ? {
              ...c,
              quantity:
                Number.isFinite(parsed) && parsed > 0 ? roundQty(parsed) : 0,
            }
          : c,
      ),
    );
  }

  function handleChangeComponentOption(productId: string, optionId: string) {
    const prod = productMap.get(productId);
    if (!prod) return;
    const options = buildProductConversionOptions(prod, packagingConversions);
    const chosen = options.find((o) => o.id === optionId) || options[0];
    if (!chosen) return;
    setComponents((prev) =>
      prev.map((c) =>
        c.productId === productId
          ? {
              ...c,
              unitLabel: chosen.unitLabel,
              conversionFactor: chosen.factorToBase,
              packagingConversionId: chosen.packagingConversionId,
            }
          : c,
      ),
    );
  }

  function handleRemoveComponent(productId: string) {
    setComponents((prev) => prev.filter((c) => c.productId !== productId));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving || uploadingImage) return;
    setErrorMessage(null);

    const parsedPrice = parseLocaleDecimalInput(salePriceRaw);
    try {
      const { comboInput } = validateAdegaComboInput({
        name,
        description,
        category,
        notes,
        salePrice: parsedPrice,
        active,
        imageUrl,
        imagePath,
        components,
        products,
        balances,
        packagingConversions,
        editingComboIds: new Set(existingCombos.map((c) => c.id)),
      });

      setSaving(true);
      await onSave(
        {
          ...comboInput,
          preferredId: editingCombo ? undefined : draftComboId || undefined,
        },
        editingCombo?.id,
      );
      onClose();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Erro ao salvar combo da adega.',
      );
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="adega-combo-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      className="fixed inset-0 z-50 bg-[#172033]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="mgw-app-theme w-full sm:max-w-3xl max-h-[94vh] border border-[#E8EAF0] rounded-t-2xl sm:rounded-2xl shadow-[0_18px_42px_rgba(23,32,51,0.16)] flex flex-col overflow-hidden"
      >
        <header className="px-5 py-4 border-b border-[#E8EAF0] bg-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3
              id="adega-combo-modal-title"
              className="text-base font-extrabold text-[#172033] truncate"
            >
              {editingCombo
                ? `Editar ${editingCombo.name}`
                : 'Novo Combo — Composição Adega'}
            </h3>
            <p className="text-xs text-[#778094] mt-0.5">
              Monte o kit com produtos do estoque e acompanhe custo, margem e disponibilidade.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Fechar formulário de combo"
            className="w-9 h-9 rounded-xl border border-[#E8EAF0] hover:border-[#D5D9E4] bg-white flex items-center justify-center text-[#778094] hover:text-[#172033] cursor-pointer shrink-0 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="p-5 overflow-y-auto space-y-4 bg-[#F7F8FC]">
          {errorMessage && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#B91C1C] flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* 1. Identificação */}
          <section className="rounded-xl border border-[#E8EAF0] bg-white p-4 space-y-3.5">
            <div>
              <h4 className="text-xs font-bold text-[#172033]">
                1. Identificação do combo
              </h4>
              <p className="text-[11px] text-[#778094]">
                Nome comercial, categoria e apresentação no cardápio.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="adega-combo-name"
                  className="block text-xs font-semibold text-[#172033] mb-1.5"
                >
                  Nome do combo *
                </label>
                <input
                  id="adega-combo-name"
                  type="text"
                  maxLength={80}
                  required
                  placeholder="Ex: Combo Gin + 4 Red Bull"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mgw-input"
                />
              </div>

              <div>
                <label
                  htmlFor="adega-combo-category"
                  className="block text-xs font-semibold text-[#172033] mb-1.5"
                >
                  Categoria (opcional)
                </label>
                <input
                  id="adega-combo-category"
                  type="text"
                  maxLength={60}
                  list="adega-combo-category-options"
                  placeholder="Ex: Combos de Gin"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="mgw-input"
                />
                <datalist id="adega-combo-category-options">
                  {ADEGA_COMBO_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </div>
            </div>

            {/* Atalhos rapidos de categoria */}
            <div
              role="group"
              aria-label="Atalhos de categoria de combo"
              className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
            >
              {ADEGA_COMBO_CATEGORIES.map((cat) => {
                const isSelected =
                  cat.toLowerCase() === category.trim().toLowerCase();
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(isSelected ? '' : cat)}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#FFFBEB] border-[#F5B900] text-[#172033]'
                        : 'bg-[#F7F8FC] border-[#E8EAF0] text-[#4B5563] hover:border-[#D5D9E4] hover:text-[#172033]'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>

            <div>
              <label
                htmlFor="adega-combo-description"
                className="block text-xs font-semibold text-[#172033] mb-1.5"
              >
                Descrição no cardápio (opcional)
              </label>
              <textarea
                id="adega-combo-description"
                rows={2}
                maxLength={240}
                placeholder="Se vazio, preenche automaticamente com os itens do kit."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mgw-input text-xs resize-none min-h-[64px]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
              <label className="inline-flex items-center gap-2.5 text-xs font-medium text-[#172033] cursor-pointer">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="w-4 h-4 accent-[#F5B900] rounded"
                />
                <span>Combo ativo e visível para vendas</span>
              </label>

              <button
                type="button"
                aria-expanded={showInternalNotes}
                onClick={() => setShowInternalNotes((v) => !v)}
                className="text-xs font-semibold text-[#778094] hover:text-[#172033] inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Observação interna</span>
                {showInternalNotes ? (
                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            </div>

            {showInternalNotes && (
              <div>
                <label
                  htmlFor="adega-combo-notes"
                  className="block text-xs font-semibold text-[#172033] mb-1.5"
                >
                  Observações internas da equipe (opcional)
                </label>
                <input
                  id="adega-combo-notes"
                  type="text"
                  maxLength={600}
                  placeholder="Ex: Entregar com saco térmico ou copos"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mgw-input"
                />
              </div>
            )}
          </section>

          {/* 2. Composição com produtos individuais */}
          <section className="rounded-xl border border-[#E8EAF0] bg-white p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-[#172033]">
                  2. Composição do combo
                </h4>
                <p className="text-[11px] text-[#778094]">
                  Toque em incluir para montar o kit. Cada item baixa proporcionalmente do estoque.
                </p>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-[#778094]">
                {components.length} {components.length === 1 ? 'item' : 'itens'}
              </span>
            </div>

            {/* Busca + lista rapida de inclusao */}
            <div className="rounded-xl border border-[#E8EAF0] bg-[#F7F8FC] p-3 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="relative flex-1">
                  <Search
                    className="w-3.5 h-3.5 text-[#778094] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    aria-label="Buscar produto para adicionar ao combo"
                    placeholder="Buscar produto ou EAN..."
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    className="mgw-input !pl-9 !min-h-[40px] text-xs"
                  />
                </div>

                {inactiveProductsCount > 0 && (
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#4B5563] cursor-pointer shrink-0 px-1">
                    <input
                      type="checkbox"
                      checked={showInactiveProducts}
                      onChange={(e) => setShowInactiveProducts(e.target.checked)}
                      className="w-3.5 h-3.5 accent-[#F5B900]"
                    />
                    <span>Mostrar inativos ({inactiveProductsCount})</span>
                  </label>
                )}
              </div>

              <div
                aria-label="Produtos disponíveis para o combo"
                className="max-h-[210px] overflow-y-auto divide-y divide-[#E8EAF0] rounded-xl border border-[#E8EAF0] bg-white"
              >
                {filteredSelectorProducts.length === 0 ? (
                  <div className="px-3 py-5 text-center text-xs text-[#778094]">
                    Nenhum produto encontrado para essa busca.
                  </div>
                ) : (
                  filteredSelectorProducts.slice(0, 40).map((prod) => {
                    const vol = formatProductVolumeLabel(
                      prod.volumeValue,
                      prod.volumeUnit,
                    );
                    const bal = balanceMap.get(prod.id);
                    const availQty = roundQty(bal?.availableQty ?? 0);
                    const alreadyIncluded = usedProductIds.has(prod.id);
                    return (
                      <div
                        key={prod.id}
                        className="px-3 py-2.5 flex items-center justify-between gap-2.5 hover:bg-[#F7F8FC]/70 transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#172033] truncate">
                            {prod.name}
                            {vol ? ` (${vol})` : ''}
                          </p>
                          <p className="text-[11px] text-[#778094] font-mono tabular-nums truncate">
                            {prod.category}
                            {' · '}
                            {formatCurrencyBRL(prod.unitPrice)}
                            {prod.trackStock !== false
                              ? ` · Estoque: ${formatStockQty(availQty, prod.saleUnit || 'un')}`
                              : ' · Sem controle'}
                            {!prod.active ? ' · Inativo' : ''}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleQuickAddOrIncrement(prod)}
                          aria-label={
                            alreadyIncluded
                              ? `Adicionar mais 1 ${prod.name}`
                              : `Incluir ${prod.name} no combo`
                          }
                          className={`min-h-[36px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer border transition-colors ${
                            alreadyIncluded
                              ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46] hover:bg-[#D1FAE5]'
                              : 'bg-[#FFFBEB] border-[#FDE68A] text-[#8A6200] hover:bg-[#FFF2BE]'
                          }`}
                        >
                          {alreadyIncluded ? (
                            <>
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>+1</span>
                            </>
                          ) : (
                            <>
                              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Incluir</span>
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {components.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#D5D9E4] bg-[#F7F8FC]/60 px-4 py-5 text-center space-y-1">
                <Package className="w-5 h-5 text-[#778094] mx-auto" />
                <p className="text-xs font-semibold text-[#172033]">
                  Nenhum produto adicionado na composição ainda.
                </p>
                <p className="text-[11px] text-[#778094]">
                  Toque em "Incluir" nos produtos acima para montar seu combo.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#E8EAF0] border border-[#E8EAF0] rounded-xl overflow-hidden">
                {components.map((comp) => {
                  const prod = productMap.get(comp.productId);
                  if (!prod) return null;
                  const bal = balanceMap.get(prod.id);
                  const convOptions = buildProductConversionOptions(
                    prod,
                    packagingConversions,
                  );
                  const currentOpt =
                    convOptions.find(
                      (o) =>
                        (o.packagingConversionId ?? null) ===
                          (comp.packagingConversionId ?? null) &&
                        Math.abs(o.factorToBase - (comp.conversionFactor ?? 1)) <
                          0.001,
                    ) || convOptions[0];

                  const factor = currentOpt?.factorToBase ?? comp.conversionFactor ?? 1;
                  const baseQty = roundQty(comp.quantity * factor);
                  const unitCost = resolveComponentUnitCost(prod, bal);
                  const lineCost = unitCost * baseQty;
                  const availableQty = roundQty(bal?.availableQty ?? 0);
                  const allowNegative = Boolean(bal?.allowNegativeStock);
                  const sufficientForOne =
                    allowNegative || availableQty >= baseQty - 1e-9;

                  return (
                    <div
                      key={comp.productId}
                      className="p-3 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs sm:text-sm font-bold text-[#172033] truncate">
                            {prod.name}
                          </span>
                          {!prod.active && (
                            <span className="text-[10px] font-semibold text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] px-1.5 py-0.5 rounded">
                              Produto inativo
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#778094] font-mono tabular-nums">
                          Baixa por combo: <strong className="text-[#172033]">{formatStockQty(baseQty, prod.saleUnit || 'un')}</strong>
                          {' · '}Custo unit.: {formatCurrencyBRL(unitCost)}
                          {' · '}Subtotal: <strong className="text-[#172033]">{formatCurrencyBRL(lineCost)}</strong>
                        </p>
                        <p
                          className={`text-[11px] font-mono tabular-nums ${
                            sufficientForOne ? 'text-[#065F46]' : 'text-[#B91C1C]'
                          }`}
                        >
                          Estoque atual: {formatStockQty(availableQty, prod.saleUnit || 'un')}
                          {allowNegative
                            ? ' (saldo negativo permitido)'
                            : !sufficientForOne
                              ? ' · Insuficiente para 1 combo'
                              : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
                        <select
                          aria-label={`Embalagem de ${prod.name}`}
                          value={currentOpt?.id || ''}
                          onChange={(e) =>
                            handleChangeComponentOption(
                              comp.productId,
                              e.target.value,
                            )
                          }
                          className="min-h-[36px] px-2.5 rounded-lg bg-[#F7F8FC] border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-xs text-[#172033] flex-1 min-w-[140px] sm:flex-initial sm:max-w-[190px]"
                        >
                          {convOptions.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </select>

                        <div className="inline-flex items-center rounded-lg border border-[#E8EAF0] bg-white overflow-hidden">
                          <button
                            type="button"
                            onClick={() =>
                              handleStepComponentQuantity(comp.productId, -1)
                            }
                            aria-label={`Diminuir quantidade de ${prod.name}`}
                            className="w-9 h-9 flex items-center justify-center text-[#4B5563] hover:bg-[#F7F8FC] hover:text-[#172033] cursor-pointer transition-colors"
                          >
                            <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <input
                            type="number"
                            min="0.001"
                            max="10000"
                            step="any"
                            inputMode="decimal"
                            aria-label={`Quantidade de ${prod.name}`}
                            value={comp.quantity > 0 ? comp.quantity : ''}
                            onChange={(e) =>
                              handleUpdateComponentQuantity(
                                comp.productId,
                                e.target.value,
                              )
                            }
                            className="w-12 h-9 px-1 text-center bg-white border-x border-[#E8EAF0] focus:outline-none text-xs font-bold font-mono tabular-nums text-[#172033]"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              handleStepComponentQuantity(comp.productId, 1)
                            }
                            aria-label={`Aumentar quantidade de ${prod.name}`}
                            className="w-9 h-9 flex items-center justify-center text-[#4B5563] hover:bg-[#F7F8FC] hover:text-[#172033] cursor-pointer transition-colors"
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRemoveComponent(comp.productId)}
                          aria-label={`Remover ${prod.name} do combo`}
                          className="w-9 h-9 rounded-lg bg-white border border-[#E8EAF0] hover:border-[#FECACA] hover:bg-[#FEF2F2] text-[#778094] hover:text-[#E35D62] flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 3. Precificação, Margem e Disponibilidade */}
          <section className="rounded-xl border border-[#E8EAF0] bg-white p-4 space-y-3.5">
            <div>
              <h4 className="text-xs font-bold text-[#172033]">
                3. Preço comercial, margem e disponibilidade real
              </h4>
              <p className="text-[11px] text-[#778094]">
                O custo soma os componentes automaticamente. Escolha um atalho de desconto ou defina o preço livremente.
              </p>
            </div>

            <div className="space-y-2.5">
              <div>
                <label
                  htmlFor="adega-combo-sale-price"
                  className="block text-xs font-semibold text-[#172033] mb-1.5"
                >
                  Preço de venda do combo (R$) *
                </label>
                <input
                  id="adega-combo-sale-price"
                  type="number"
                  min="0.01"
                  max="100000"
                  step="0.01"
                  inputMode="decimal"
                  required
                  placeholder="0,00"
                  value={salePriceRaw}
                  onChange={(e) => setSalePriceRaw(e.target.value)}
                  className="mgw-input text-base font-bold font-mono tabular-nums"
                />
              </div>

              {metrics.standaloneTotalPrice > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setSalePriceRaw(metrics.standaloneTotalPrice.toFixed(2))
                    }
                    className="min-h-[34px] px-3 rounded-lg bg-[#F7F8FC] border border-[#E8EAF0] hover:border-[#F5B900] text-xs font-semibold text-[#172033] cursor-pointer transition-colors"
                  >
                    Avulsos ({formatCurrencyBRL(metrics.standaloneTotalPrice)})
                  </button>
                  {ADEGA_COMBO_DISCOUNT_PRESETS.map((pct) => {
                    const discounted = calculateQuickComboDiscountPrice(
                      metrics.standaloneTotalPrice,
                      pct,
                    );
                    const isMatch =
                      Math.abs(parsedSalePrice - discounted) < 0.01;
                    return (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setSalePriceRaw(discounted.toFixed(2))}
                        className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold font-mono tabular-nums border cursor-pointer transition-colors ${
                          isMatch
                            ? 'bg-[#FFFBEB] border-[#F5B900] text-[#172033]'
                            : 'bg-white border-[#E8EAF0] text-[#4B5563] hover:border-[#F5B900] hover:text-[#172033]'
                        }`}
                      >
                        -{pct}%
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl border border-[#E8EAF0] bg-[#F7F8FC] p-3">
                <p className="text-[11px] text-[#778094]">Custo real total</p>
                <p className="text-sm font-extrabold text-[#172033] font-mono tabular-nums mt-0.5">
                  {formatCurrencyBRL(metrics.realComponentCost)}
                </p>
              </div>
              <div className="rounded-xl border border-[#E8EAF0] bg-[#F7F8FC] p-3">
                <p className="text-[11px] text-[#778094]">Itens avulsos</p>
                <p className="text-sm font-extrabold text-[#172033] font-mono tabular-nums mt-0.5">
                  {formatCurrencyBRL(metrics.standaloneTotalPrice)}
                </p>
              </div>
              <div className="rounded-xl border border-[#E8EAF0] bg-[#F7F8FC] p-3">
                <p className="text-[11px] text-[#778094]">Lucro bruto est.</p>
                <p
                  className={`text-sm font-extrabold font-mono tabular-nums mt-0.5 ${
                    metrics.estimatedProfit < 0
                      ? 'text-[#B91C1C]'
                      : 'text-[#065F46]'
                  }`}
                >
                  {formatCurrencyBRL(metrics.estimatedProfit)}
                </p>
              </div>
              <div className="rounded-xl border border-[#E8EAF0] bg-[#F7F8FC] p-3">
                <p className="text-[11px] text-[#778094]">Margem sobre venda</p>
                <p
                  className={`text-sm font-extrabold font-mono tabular-nums mt-0.5 ${
                    metrics.marginPercent !== null && metrics.marginPercent < 0
                      ? 'text-[#B91C1C]'
                      : 'text-[#172033]'
                  }`}
                >
                  {metrics.marginPercent !== null
                    ? `${metrics.marginPercent.toFixed(1)}%`
                    : '—'}
                </p>
              </div>
            </div>

            {parsedSalePrice > 0 && metrics.savingsVsStandalone > 0 && (
              <p className="text-[11px] text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl px-3 py-2 font-medium">
                Cliente economiza{' '}
                <strong className="font-mono tabular-nums">
                  {formatCurrencyBRL(metrics.savingsVsStandalone)}
                </strong>{' '}
                comprando o combo em vez dos produtos avulsos.
              </p>
            )}

            {components.length > 0 && (
              <div
                className={`rounded-xl border p-3 text-xs flex items-start gap-2.5 ${
                  stockAvailability.available
                    ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]'
                    : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                }`}
              >
                {stockAvailability.available ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div className="space-y-0.5 min-w-0">
                  <p className="font-bold">
                    {stockAvailability.maxProducibleQty === null
                      ? 'Disponível sem limite rígido de saldo (componentes com estoque negativo liberado)'
                      : stockAvailability.available
                        ? `Disponível no estoque · Produz até ${stockAvailability.maxProducibleQty} ${
                            stockAvailability.maxProducibleQty === 1 ? 'combo' : 'combos'
                          }`
                        : 'Indisponível no estoque para venda no momento'}
                  </p>
                  {stockAvailability.limitingProductName && (
                    <p className="text-[11px] opacity-90">
                      Componente gargalo: <strong>{stockAvailability.limitingProductName}</strong>
                    </p>
                  )}
                </div>
              </div>
            )}
          </section>

          <ImageUploadField
            label="Foto do combo (opcional)"
            helperText="Exibida no cardápio digital para destacar este combo."
            workspaceId={workspaceId}
            folder="combos"
            entityHint={name || editingCombo?.id || 'combo'}
            entityId={editingCombo?.id || draftComboId}
            preset="catalog"
            valueUrl={imageUrl}
            valuePath={imagePath}
            savedPath={editingCombo?.imagePath || ''}
            onChange={({ url, path }) => {
              setImageUrl(url);
              setImagePath(path);
            }}
            onUploadingChange={setUploadingImage}
            disabled={saving}
          />
        </div>

        <footer className="px-5 py-3.5 border-t border-[#E8EAF0] bg-white flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
          <div className="hidden sm:flex items-center gap-2 text-xs text-[#778094] font-mono tabular-nums">
            <span>
              {components.length} {components.length === 1 ? 'item' : 'itens'}
            </span>
            <span aria-hidden="true">·</span>
            <span>Custo {formatCurrencyBRL(metrics.realComponentCost)}</span>
            {metrics.marginPercent !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-bold text-[#172033]">
                  Margem {metrics.marginPercent.toFixed(1)}%
                </span>
              </>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 w-full sm:w-auto">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="mgw-btn-secondary min-h-[44px] flex-1 sm:flex-initial px-4 text-xs font-semibold"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving || uploadingImage}
              className="mgw-btn-primary min-h-[44px] flex-1 sm:flex-initial px-5 text-xs font-extrabold disabled:opacity-60"
            >
              {saving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Salvando...</span>
                </>
              ) : uploadingImage ? (
                <span>Enviando foto...</span>
              ) : editingCombo ? (
                <span>Salvar Alterações</span>
              ) : (
                <span>Cadastrar Combo</span>
              )}
            </button>
          </div>
        </footer>
      </form>
    </div>,
    document.body,
  );
}
