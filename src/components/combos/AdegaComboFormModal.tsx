import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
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
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedConversionOptionId, setSelectedConversionOptionId] =
    useState('');
  const [addQtyRaw, setAddQtyRaw] = useState('1');

  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editingCombo) {
      setName(editingCombo.name);
      setCategory(editingCombo.category || '');
      setDescription(editingCombo.description || '');
      setNotes(editingCombo.notes || '');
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
      setSalePriceRaw('');
      setActive(true);
      setImageUrl('');
      setImagePath('');
      setComponents([]);
    }
    setProductSearch('');
    const firstActive = products.find((p) => p.active) || products[0];
    setSelectedProductId(firstActive?.id || '');
    setSelectedConversionOptionId(
      firstActive ? `base_${firstActive.id}` : '',
    );
    setAddQtyRaw('1');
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

  const filteredSelectorProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return products.filter((p) => {
      if (!q) return true;
      const hay = `${p.name} ${p.category} ${p.brand || ''} ${p.barcode || ''} ${p.internalCode || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [products, productSearch]);

  const selectedProduct = selectedProductId
    ? productMap.get(selectedProductId)
    : undefined;

  const selectedProductConversionOptions = useMemo(
    () =>
      selectedProduct
        ? buildProductConversionOptions(selectedProduct, packagingConversions)
        : [],
    [selectedProduct, packagingConversions],
  );

  useEffect(() => {
    if (!selectedProduct) {
      setSelectedConversionOptionId('');
      return;
    }
    const stillValid = selectedProductConversionOptions.some(
      (opt) => opt.id === selectedConversionOptionId,
    );
    if (!stillValid) {
      setSelectedConversionOptionId(
        selectedProductConversionOptions[0]?.id || `base_${selectedProduct.id}`,
      );
    }
  }, [
    selectedProduct,
    selectedProductConversionOptions,
    selectedConversionOptionId,
  ]);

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

  function handleAddComponent() {
    setErrorMessage(null);
    if (!selectedProduct) {
      setErrorMessage('Selecione um produto individual para adicionar.');
      return;
    }
    if (usedProductIds.has(selectedProduct.id)) {
      setErrorMessage(
        `"${selectedProduct.name}" já faz parte da composição. Ajuste a quantidade diretamente na lista abaixo.`,
      );
      return;
    }
    const qtyNum = parseLocaleDecimalInput(addQtyRaw);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0 || qtyNum > 10000) {
      setErrorMessage('Informe uma quantidade válida maior que zero.');
      return;
    }

    const opt =
      selectedProductConversionOptions.find(
        (o) => o.id === selectedConversionOptionId,
      ) || selectedProductConversionOptions[0];

    setComponents((prev) => [
      ...prev,
      {
        productId: selectedProduct.id,
        quantity: roundQty(qtyNum),
        unitLabel: opt?.unitLabel || selectedProduct.saleUnit || 'unidade',
        conversionFactor: opt?.factorToBase ?? 1,
        packagingConversionId: opt?.packagingConversionId ?? null,
      },
    ]);
    setAddQtyRaw('1');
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
        className="w-full sm:max-w-3xl max-h-[94vh] bg-white border border-[#E8EAF0] rounded-t-2xl sm:rounded-2xl shadow-[0_18px_42px_rgba(23,32,51,0.16)] flex flex-col overflow-hidden"
      >
        <header className="px-5 py-4 border-b border-[#E8EAF0] flex items-center justify-between gap-3 shrink-0">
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
              Monte o kit com produtos reais do estoque e acompanhe custo, margem e capacidade máxima.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Fechar formulário de combo"
            className="w-9 h-9 rounded-xl border border-[#E8EAF0] hover:border-[#D5D9E4] flex items-center justify-center text-[#778094] hover:text-[#172033] cursor-pointer shrink-0 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="p-5 overflow-y-auto space-y-4 bg-[#F7F8FC]/40">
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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-[#172033]">
                  1. Identificação do combo
                </h4>
                <p className="text-[11px] text-[#778094]">
                  Nome comercial, categoria do kit, descrição pública e observações internas.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[11px] font-semibold text-[#92400E]">
                Segmento: Adega
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="adega-combo-name"
                  className="block text-xs font-semibold text-[#172033] mb-1.5"
                >
                  Nome do combo
                </label>
                <input
                  id="adega-combo-name"
                  type="text"
                  maxLength={80}
                  required
                  placeholder="Ex: Combo Gin Tanqueray + 4 Red Bull + Gelo Coco"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033]"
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
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033]"
                />
                <datalist id="adega-combo-category-options">
                  {ADEGA_COMBO_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </div>
            </div>

            <div>
              <label
                htmlFor="adega-combo-description"
                className="block text-xs font-semibold text-[#172033] mb-1.5"
              >
                Descrição no cardápio (se vazio, preenche automaticamente com os itens)
              </label>
              <input
                id="adega-combo-description"
                type="text"
                maxLength={240}
                placeholder="Ex: 1 Gin Tanqueray 750ml + 4 Energéticos + 2 Gelos Saborizados"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033]"
              />
            </div>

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
                placeholder="Ex: Entregar com saco térmico reforçado ou copos descartáveis"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033]"
              />
            </div>

            <label className="inline-flex items-center gap-2.5 text-xs font-medium text-[#172033] cursor-pointer pt-0.5">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="w-4 h-4 accent-[#F5B900] rounded"
              />
              <span>Combo ativo e visível para vendas e cardápio digital</span>
            </label>
          </section>

          {/* 2. Composição com produtos individuais */}
          <section className="rounded-xl border border-[#E8EAF0] bg-white p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-[#172033]">
                  2. Composição do combo (produtos individuais + embalagem)
                </h4>
                <p className="text-[11px] text-[#778094]">
                  Selecione apenas produtos individuais cadastrados. Cada componente será baixado do estoque proporcionalmente.
                </p>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-[#778094]">
                {components.length} {components.length === 1 ? 'componente' : 'componentes'}
              </span>
            </div>

            <div className="rounded-xl border border-[#E8EAF0] bg-[#F7F8FC]/60 p-3 space-y-2.5">
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-[#778094] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Filtrar produto para adicionar ao combo"
                  placeholder="Buscar produto por nome, código de barras ou marca..."
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  className="w-full min-h-[38px] pl-9 pr-3 rounded-lg bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-xs text-[#172033]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-[1fr_180px_88px_auto] gap-2">
                <select
                  aria-label="Produto componente"
                  value={selectedProductId}
                  onChange={(e) => setSelectedProductId(e.target.value)}
                  className="min-h-[40px] px-3 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-xs sm:text-sm text-[#172033]"
                >
                  {filteredSelectorProducts.length === 0 ? (
                    <option value="">Nenhum produto encontrado</option>
                  ) : (
                    filteredSelectorProducts.map((p) => {
                      const vol = formatProductVolumeLabel(p.volumeValue, p.volumeUnit);
                      const alreadyAdded = usedProductIds.has(p.id);
                      return (
                        <option key={p.id} value={p.id}>
                          {p.name}
                          {vol ? ` (${vol})` : ''}
                          {!p.active ? ' · Inativo' : ''}
                          {alreadyAdded ? ' · Já incluído' : ''}
                        </option>
                      );
                    })
                  )}
                </select>

                <select
                  aria-label="Unidade ou embalagem do componente"
                  value={selectedConversionOptionId}
                  onChange={(e) => setSelectedConversionOptionId(e.target.value)}
                  disabled={!selectedProduct}
                  className="min-h-[40px] px-3 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-xs text-[#172033] disabled:opacity-50"
                >
                  {selectedProductConversionOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <input
                  type="number"
                  min="0.001"
                  max="10000"
                  step="any"
                  inputMode="decimal"
                  aria-label="Quantidade do componente"
                  value={addQtyRaw}
                  onChange={(e) => setAddQtyRaw(e.target.value)}
                  placeholder="Qtd"
                  className="min-h-[40px] px-3 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-xs sm:text-sm font-mono tabular-nums text-[#172033]"
                />

                <button
                  type="button"
                  onClick={handleAddComponent}
                  disabled={!selectedProduct}
                  className="min-h-[40px] px-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] hover:bg-[#FFF2BE] text-[#8A6200] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  <span>Adicionar</span>
                </button>
              </div>
            </div>

            {components.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#D5D9E4] bg-[#F7F8FC]/60 px-4 py-5 text-center space-y-1">
                <Package className="w-5 h-5 text-[#778094] mx-auto" />
                <p className="text-xs font-semibold text-[#172033]">
                  Nenhum produto adicionado na composição ainda.
                </p>
                <p className="text-[11px] text-[#778094]">
                  Adicione itens como Gin, Energético e Gelo saborizado acima.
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
                          className="min-h-[36px] px-2.5 rounded-lg bg-[#F7F8FC] border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-xs text-[#172033] max-w-[180px]"
                        >
                          {convOptions.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.label}
                            </option>
                          ))}
                        </select>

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
                          className="w-20 min-h-[36px] px-2.5 rounded-lg bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-xs font-bold font-mono tabular-nums text-[#172033]"
                        />

                        <button
                          type="button"
                          onClick={() => handleRemoveComponent(comp.productId)}
                          aria-label={`Remover ${prod.name} do combo`}
                          className="w-8 h-9 rounded-lg bg-white border border-[#E8EAF0] hover:border-[#FECACA] hover:bg-[#FEF2F2] text-[#778094] hover:text-[#E35D62] flex items-center justify-center cursor-pointer"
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
                O custo real soma os componentes automaticamente. O preço de venda é sempre livre para você definir promoções.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label
                  htmlFor="adega-combo-sale-price"
                  className="block text-xs font-semibold text-[#172033] mb-1.5"
                >
                  Preço de venda do combo (R$)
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
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm font-bold text-[#172033] font-mono tabular-nums"
                />
              </div>

              {metrics.standaloneTotalPrice > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setSalePriceRaw(metrics.standaloneTotalPrice.toFixed(2))
                  }
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] hover:border-[#F5B900] text-xs font-semibold text-[#172033] cursor-pointer transition-colors"
                >
                  Copiar soma avulsa ({formatCurrencyBRL(metrics.standaloneTotalPrice)})
                </button>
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

        <footer className="px-5 py-3.5 border-t border-[#E8EAF0] bg-white flex flex-wrap items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="mgw-btn-secondary"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving || uploadingImage}
            className="mgw-btn-primary disabled:opacity-60"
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
        </footer>
      </form>
    </div>,
    document.body,
  );
}
