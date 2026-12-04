import { useMemo, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  Loader2,
  Minus,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ComboProductItem,
  ComboRecord,
  ProductCategory,
  ProductPackageType,
  ProductRecord,
  ProductSaleUnit,
} from '../types/finance';
import type { BusinessSegment } from '../types/segments';
import type {
  AddonGroupRuleInput,
  CatalogAddonGroup,
  CatalogAddonOption,
  CatalogCategoryRecord,
} from '../utils/catalogSummary';
import { formatCurrencyBRL } from '../utils/finance';
import {
  buildLanchoneteCategoryChips,
  buildLanchoneteComboCategoryTabs,
  calculateComboDiscountPrice,
  calculateLanchoneteComboSummary,
  filterAddonGroupsForProductModal,
  filterLanchoneteComboProducts,
  LANCHONETE_COMBO_DISCOUNT_PRESETS,
  shouldHighlightXSaladaToggle,
} from '../utils/lanchoneteFormHelpers';
import {
  calculateProductFinancials,
  isValidBarcodeFormat,
  normalizeBarcodeInput,
  parseLocaleDecimalInput,
  PRODUCT_PACKAGE_TYPES,
  PRODUCT_PACKAGE_TYPE_LABELS,
  PRODUCT_SALE_UNITS,
  PRODUCT_SALE_UNIT_LABELS,
  PRODUCT_VOLUME_UNITS,
  PRODUCT_VOLUME_UNIT_LABELS,
} from '../utils/universalProducts';
import { ImageUploadField } from './ImageUploadField';

function useEscapeClose(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);
}

interface ProductFormModalProps {
  open: boolean;
  businessSegment?: BusinessSegment;
  editingProduct: ProductRecord | null;
  draftProductId: string;
  workspaceId: string;
  prodName: string;
  onProdNameChange: (val: string) => void;
  prodCategory: ProductCategory;
  onProdCategoryChange: (val: ProductCategory) => void;
  selectableCategories: string[];
  prodPrice: string;
  onProdPriceChange: (val: string) => void;
  prodCountsXSalada: boolean;
  onProdCountsXSaladaChange: (val: boolean) => void;
  prodActive: boolean;
  onProdActiveChange: (val: boolean) => void;
  prodImageUrl: string;
  prodImagePath: string;
  onProdImageChange: (next: { url: string; path: string }) => void;
  uploadingImage: boolean;
  onUploadingImageChange: (uploading: boolean) => void;
  addonGroups: CatalogAddonGroup[];
  selectedAddonGroupIds: string[];
  onToggleAddonGroupId: (groupId: string, checked: boolean) => void;
  saving: boolean;
  errorMessage: string | null;
  inlineNotice?: string | null;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onSaveAndAddAnother?: () => void;
  onOpenCreateAddonGroup?: () => void;
  // Campos universais (renderizados no segmento Adega sem afetar Lanchonete)
  prodDescription?: string;
  onProdDescriptionChange?: (val: string) => void;
  prodInternalCode?: string;
  onProdInternalCodeChange?: (val: string) => void;
  prodCostPrice?: string;
  onProdCostPriceChange?: (val: string) => void;
  prodBrand?: string;
  onProdBrandChange?: (val: string) => void;
  availableBrands?: string[];
  prodNotes?: string;
  onProdNotesChange?: (val: string) => void;
  prodBarcode?: string;
  onProdBarcodeChange?: (val: string) => void;
  barcodeDuplicateProductName?: string | null;
  prodVolumeValue?: string;
  onProdVolumeValueChange?: (val: string) => void;
  prodVolumeUnit?: string;
  onProdVolumeUnitChange?: (val: string) => void;
  prodSaleUnit?: ProductSaleUnit;
  onProdSaleUnitChange?: (val: ProductSaleUnit) => void;
  prodPackageType?: ProductPackageType;
  onProdPackageTypeChange?: (val: ProductPackageType) => void;
  prodUnitsPerPackage?: string;
  onProdUnitsPerPackageChange?: (val: string) => void;
  cigarettePackagePrice?: string;
  onCigarettePackagePriceChange?: (val: string) => void;
  cigaretteUnitsPerPackage?: string;
  onCigaretteUnitsPerPackageChange?: (val: string) => void;
}

export function ProductFormModal({
  open,
  businessSegment = 'lanchonete',
  editingProduct,
  draftProductId,
  workspaceId,
  prodName,
  onProdNameChange,
  prodCategory,
  onProdCategoryChange,
  selectableCategories,
  prodPrice,
  onProdPriceChange,
  prodCountsXSalada,
  onProdCountsXSaladaChange,
  prodActive,
  onProdActiveChange,
  prodImageUrl,
  prodImagePath,
  onProdImageChange,
  uploadingImage,
  onUploadingImageChange,
  addonGroups,
  selectedAddonGroupIds,
  onToggleAddonGroupId,
  saving,
  errorMessage,
  inlineNotice = null,
  onClose,
  onSubmit,
  onSaveAndAddAnother,
  onOpenCreateAddonGroup,
  prodDescription = '',
  onProdDescriptionChange,
  prodInternalCode = '',
  onProdInternalCodeChange,
  prodCostPrice = '',
  onProdCostPriceChange,
  prodBrand = '',
  onProdBrandChange,
  availableBrands = [],
  prodNotes = '',
  onProdNotesChange,
  prodBarcode = '',
  onProdBarcodeChange,
  barcodeDuplicateProductName = null,
  prodVolumeValue = '',
  onProdVolumeValueChange,
  prodVolumeUnit = '',
  onProdVolumeUnitChange,
  prodSaleUnit = 'unidade',
  onProdSaleUnitChange,
  prodPackageType = 'individual',
  onProdPackageTypeChange,
  prodUnitsPerPackage = '1',
  onProdUnitsPerPackageChange,
  cigarettePackagePrice = '',
  onCigarettePackagePriceChange,
  cigaretteUnitsPerPackage = '20',
  onCigaretteUnitsPerPackageChange,
}: ProductFormModalProps) {
  const [creatingCategoryInline, setCreatingCategoryInline] = useState(false);
  const [newCategoryDraft, setNewCategoryDraft] = useState('');
  const [addonGroupSearch, setAddonGroupSearch] = useState('');
  const [showIndicatorOptions, setShowIndicatorOptions] = useState(false);

  useEffect(() => {
    if (open) {
      setCreatingCategoryInline(false);
      setNewCategoryDraft('');
      setAddonGroupSearch('');
      setShowIndicatorOptions(false);
    }
  }, [open, editingProduct?.id]);

  useEscapeClose(open, () => {
    if (!saving) onClose();
  });

  const isAdega = businessSegment === 'adega';
  const isCigaretteCategory =
    isAdega &&
    prodCategory
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .trim()
      .toLowerCase() === 'cigarros';

  const categoryOptions = useMemo(
    () =>
      selectableCategories.some(
        (c) => c.toLowerCase() === prodCategory.trim().toLowerCase(),
      )
        ? selectableCategories
        : prodCategory.trim()
          ? [prodCategory.trim(), ...selectableCategories]
          : selectableCategories,
    [selectableCategories, prodCategory],
  );

  const lanchoneteCategoryChips = useMemo(
    () => buildLanchoneteCategoryChips(categoryOptions, prodCategory, 7),
    [categoryOptions, prodCategory],
  );

  const filteredAddonGroups = useMemo(
    () => filterAddonGroupsForProductModal(addonGroups, addonGroupSearch),
    [addonGroups, addonGroupSearch],
  );

  if (!open || typeof document === 'undefined') return null;

  const parsedPricePreview = parseLocaleDecimalInput(prodPrice);
  const parsedCostPreview = prodCostPrice.trim()
    ? parseLocaleDecimalInput(prodCostPrice)
    : 0;
  const financialsPreview = calculateProductFinancials({
    unitPrice: Number.isFinite(parsedPricePreview) ? parsedPricePreview : 0,
    costPrice: Number.isFinite(parsedCostPreview) ? parsedCostPreview : 0,
  });
  const normalizedBarcodePreview = normalizeBarcodeInput(prodBarcode);
  const hasInvalidBarcodePreview =
    normalizedBarcodePreview !== null &&
    !isValidBarcodeFormat(normalizedBarcodePreview);

  const highlightXSalada = shouldHighlightXSaladaToggle(prodCategory);

  const confirmInlineCategory = () => {
    const clean = newCategoryDraft.trim().slice(0, 60);
    if (!clean) return;
    onProdCategoryChange(clean as ProductCategory);
    setCreatingCategoryInline(false);
    setNewCategoryDraft('');
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="catalog-product-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      className="fixed inset-0 z-50 bg-[#172033]/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <form
        onSubmit={onSubmit}
        className="mgw-app-theme w-full sm:max-w-2xl max-h-[92vh] bg-white border border-[#E8EAF0] rounded-t-2xl sm:rounded-2xl shadow-[0_18px_42px_rgba(23,32,51,0.18)] flex flex-col overflow-hidden"
      >
        <header className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#E8EAF0] bg-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3
              id="catalog-product-modal-title"
              className="text-base font-extrabold text-[#172033] truncate"
            >
              {editingProduct
                ? `Editar ${editingProduct.name}`
                : isAdega
                  ? 'Cadastrar Novo Produto'
                  : 'Cadastrar Produto'}
            </h3>
            <p className="text-xs text-[#778094] mt-0.5 leading-snug">
              {isAdega
                ? 'Segmento Adega · Configure identificação, preços, custos, volume, embalagem e código de barras.'
                : 'Configure cardápio, preço, descrição e adicionais.'}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Fechar formulário de produto"
            className="w-9 h-9 rounded-xl border border-[#E8EAF0] hover:border-[#D5D9E4] flex items-center justify-center text-[#778094] hover:text-[#172033] cursor-pointer shrink-0 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 bg-[#F7F8FC]">
          {errorMessage && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#B91C1C] flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {inlineNotice && (
            <div
              role="status"
              className="p-3 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs font-semibold text-[#166534] flex items-center gap-2"
            >
              <Check className="w-4 h-4 shrink-0" />
              <span>{inlineNotice}</span>
            </div>
          )}

          {isAdega ? (
            <>
              <section className="rounded-xl border border-[#E8EAF0] bg-white p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-[#172033]">
                      {editingProduct ? 'Informações do produto' : 'Vamos cadastrar seu produto'}
                    </h4>
                    <p className="text-xs text-[#778094] mt-1">
                      Preencha apenas o essencial. Você pode completar os detalhes depois.
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[11px] font-semibold text-[#92400E] shrink-0">
                    Segmento: Adega
                  </span>
                </div>

                <div>
                  <label htmlFor="prod-name" className="block text-sm font-semibold text-[#172033] mb-1.5">
                    Nome do produto *
                  </label>
                  <input
                    id="prod-name"
                    type="text"
                    maxLength={80}
                    placeholder="Ex.: Cerveja Heineken 350 ml"
                    value={prodName}
                    onChange={(e) => onProdNameChange(e.target.value)}
                    required
                    autoFocus
                    className="w-full min-h-[48px] px-3.5 rounded-xl bg-white border border-[#D9DEE8] focus:border-[#F5B900] focus:outline-none text-base text-[#172033]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="prod-cat" className="block text-sm font-semibold text-[#172033] mb-1.5">
                      Categoria *
                    </label>
                    <select
                      id="prod-cat"
                      value={prodCategory}
                      onChange={(e) => onProdCategoryChange(e.target.value as ProductCategory)}
                      className="w-full min-h-[48px] px-3.5 rounded-xl bg-white border border-[#D9DEE8] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033]"
                    >
                      {categoryOptions.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                  {!isCigaretteCategory && (
                  <div>
                    <label htmlFor="prod-price" className="block text-sm font-semibold text-[#172033] mb-1.5">
                      Preço de venda (R$) *
                    </label>
                    <input
                      id="prod-price"
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      placeholder="0,00"
                      value={prodPrice}
                      onChange={(e) => onProdPriceChange(e.target.value)}
                      required
                      className="w-full min-h-[48px] px-3.5 rounded-xl bg-white border border-[#D9DEE8] focus:border-[#F5B900] focus:outline-none text-base text-[#172033] font-mono tabular-nums"
                    />
                  </div>
                  )}
                </div>

                <div>
                  <label htmlFor="prod-cost-price" className="block text-sm font-semibold text-[#172033] mb-1.5">
                    Custo de compra <span className="font-normal text-[#778094]">(opcional)</span>
                  </label>
                  <input
                    id="prod-cost-price"
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    placeholder="Quanto você paga por este produto"
                    value={prodCostPrice}
                    onChange={(e) => onProdCostPriceChange?.(e.target.value)}
                    className="w-full min-h-[48px] px-3.5 rounded-xl bg-white border border-[#D9DEE8] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033] font-mono tabular-nums"
                  />
                  {financialsPreview.hasValidCost && financialsPreview.grossProfitPerUnit !== null && (
                    <p className="text-xs text-[#166534] mt-1.5">
                      Lucro bruto estimado por unidade: <strong>{formatCurrencyBRL(financialsPreview.grossProfitPerUnit)}</strong>
                    </p>
                  )}
                </div>

                <label className="flex items-center gap-2.5 text-sm font-medium text-[#172033] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={prodActive}
                    onChange={(e) => onProdActiveChange(e.target.checked)}
                    className="w-4 h-4 accent-[#F5B900] rounded"
                  />
                  <span>Produto ativo e disponível para venda</span>
                </label>
              </section>

              <details className="rounded-xl border border-[#E8EAF0] bg-white group">
                <summary className="cursor-pointer list-none p-4 flex items-center justify-between gap-3">
                  <span>
                    <span className="block text-sm font-bold text-[#172033]">Configurações adicionais</span>
                    <span className="block text-xs text-[#778094] mt-1">Marca, volume, embalagem, código de barras e outros detalhes (opcional)</span>
                  </span>
                  <span className="text-xs font-semibold text-[#8A6200] bg-[#FFFBEB] border border-[#FDE68A] rounded-lg px-3 py-2 shrink-0 group-open:hidden">Adicionar</span>
                  <span className="text-xs font-semibold text-[#778094] bg-[#F7F8FC] border border-[#E8EAF0] rounded-lg px-3 py-2 shrink-0 hidden group-open:inline-flex">Recolher</span>
                </summary>
                <div className="border-t border-[#E8EAF0] p-4 space-y-4">
                  <p className="text-xs text-[#778094]">
                    Não precisa preencher tudo agora. Essas informações ajudam no controle profissional do estoque e na identificação dos produtos.
                  </p>
                  <div>
                    <label htmlFor="prod-description" className="block text-sm font-semibold text-[#172033] mb-1.5">Descrição (opcional)</label>
                    <input id="prod-description" type="text" maxLength={400} placeholder="Uma breve descrição do produto" value={prodDescription} onChange={(e) => onProdDescriptionChange?.(e.target.value)} className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033]" />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="prod-brand" className="block text-sm font-semibold text-[#172033] mb-1.5">Marca (opcional)</label>
                      <input id="prod-brand" type="text" maxLength={80} list="adega-product-brands" placeholder="Ex.: Heineken, Red Bull, Smirnoff" value={prodBrand} onChange={(e) => onProdBrandChange?.(e.target.value)} className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033]" />
                      <datalist id="adega-product-brands">{availableBrands.map((brandName) => <option key={brandName} value={brandName} />)}</datalist>
                    </div>
                    <div>
                      <label htmlFor="prod-internal-code" className="block text-sm font-semibold text-[#172033] mb-1.5">Código interno (opcional)</label>
                      <input id="prod-internal-code" type="text" maxLength={40} placeholder="Ex.: ADG-001" value={prodInternalCode} onChange={(e) => onProdInternalCodeChange?.(e.target.value)} className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033] font-mono" />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="prod-notes" className="block text-sm font-semibold text-[#172033] mb-1.5">Observações internas (opcional)</label>
                    <input id="prod-notes" type="text" maxLength={400} placeholder="Ex.: vender gelada, embalagem retornável..." value={prodNotes} onChange={(e) => onProdNotesChange?.(e.target.value)} className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033]" />
                  </div>
                  <div>
                    <label htmlFor="prod-barcode" className="block text-sm font-semibold text-[#172033] mb-1.5">Código de barras (opcional)</label>
                    <input id="prod-barcode" type="text" inputMode="numeric" autoComplete="off" maxLength={18} placeholder="Digite ou use o leitor USB" value={prodBarcode} onChange={(e) => onProdBarcodeChange?.(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} className="w-full min-h-[44px] px-3.5 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033] font-mono tabular-nums" />
                    {barcodeDuplicateProductName ? <p className="text-xs text-[#B91C1C] mt-1">Este código já está cadastrado em “{barcodeDuplicateProductName}”.</p> : hasInvalidBarcodePreview ? <p className="text-xs text-[#B45309] mt-1">Use de 8 a 14 dígitos numéricos.</p> : <p className="text-xs text-[#778094] mt-1">Opcional. Pode deixar em branco.</p>}
                  </div>
                  <div className="rounded-xl bg-[#F7F8FC] p-3 space-y-3">
                    <div>
                      <h5 className="text-sm font-semibold text-[#172033]">Volume do produto</h5>
                      <p className="text-xs text-[#778094] mt-0.5">Ex.: 350 ml, 1 litro ou 2 litros.</p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="prod-volume-value" className="block text-xs font-semibold text-[#172033] mb-1.5">Quantidade</label>
                        <input id="prod-volume-value" type="number" min="0" step="any" inputMode="decimal" placeholder="Ex.: 350" value={prodVolumeValue} onChange={(e) => onProdVolumeValueChange?.(e.target.value)} className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033]" />
                      </div>
                      <div>
                        <label htmlFor="prod-volume-unit" className="block text-xs font-semibold text-[#172033] mb-1.5">Unidade</label>
                        <select id="prod-volume-unit" value={prodVolumeUnit} onChange={(e) => onProdVolumeUnitChange?.(e.target.value)} className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033]">
                          <option value="">Não informar</option>
                          {PRODUCT_VOLUME_UNITS.map((unit) => <option key={unit} value={unit}>{PRODUCT_VOLUME_UNIT_LABELS[unit]}</option>)}
                        </select>
                      </div>
                    </div>
                  </div>
                  {isCigaretteCategory ? (
                    <div className="rounded-xl border border-[#F5B900]/50 bg-[#FFF9E6] p-3 space-y-3">
                      <div>
                        <h5 className="text-sm font-semibold text-[#172033]">Venda de cigarros</h5>
                        <p className="text-xs text-[#778094] mt-0.5">Cadastre os dois preços aqui. O estoque continua sendo controlado por unidade.</p>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-[#172033] mb-1.5" htmlFor="cigarette-unit-price">Preço por cigarro (R$) *</label>
                          <input id="cigarette-unit-price" type="number" min="0.01" step="0.01" inputMode="decimal" value={prodPrice} onChange={(e) => onProdPriceChange(e.target.value)} required className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm font-mono tabular-nums" />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#172033] mb-1.5" htmlFor="cigarette-pack-price">Preço por carteira (R$) *</label>
                          <input id="cigarette-pack-price" type="number" min="0.01" step="0.01" inputMode="decimal" placeholder="Ex.: 18,00" value={cigarettePackagePrice} onChange={(e) => onCigarettePackagePriceChange?.(e.target.value)} required className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm font-mono tabular-nums" />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#172033] mb-1.5" htmlFor="cigarette-pack-quantity">Cigarros por carteira *</label>
                        <input id="cigarette-pack-quantity" type="number" min="1" max="1000" step="1" inputMode="numeric" value={cigaretteUnitsPerPackage} onChange={(e) => onCigaretteUnitsPerPackageChange?.(e.target.value)} required className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm font-mono tabular-nums" />
                        <p className="text-xs text-[#778094] mt-1">Normalmente 20. Você pode ajustar conforme a carteira.</p>
                      </div>
                    </div>
                  ) : (
                  <div className="rounded-xl bg-[#F7F8FC] p-3 space-y-3">
                    <div>
                      <h5 className="text-sm font-semibold text-[#172033]">Como você vende este produto?</h5>
                      <p className="text-xs text-[#778094] mt-0.5">Escolha a apresentação de venda.</p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="prod-sale-unit" className="block text-xs font-semibold text-[#172033] mb-1.5">Unidade de venda</label>
                        <select id="prod-sale-unit" value={prodSaleUnit} onChange={(e) => onProdSaleUnitChange?.(e.target.value as ProductSaleUnit)} className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033]">
                          {PRODUCT_SALE_UNITS.map((unit) => <option key={unit} value={unit}>{PRODUCT_SALE_UNIT_LABELS[unit]}</option>)}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="prod-package-type" className="block text-xs font-semibold text-[#172033] mb-1.5">Tipo de embalagem</label>
                        <select id="prod-package-type" value={prodPackageType} onChange={(e) => { const nextPkg = e.target.value as ProductPackageType; onProdPackageTypeChange?.(nextPkg); if (nextPkg === 'individual') onProdUnitsPerPackageChange?.('1'); }} className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033]">
                          {PRODUCT_PACKAGE_TYPES.map((pkg) => <option key={pkg} value={pkg}>{PRODUCT_PACKAGE_TYPE_LABELS[pkg]}</option>)}
                        </select>
                      </div>
                    </div>
                    {prodPackageType !== 'individual' && (
                      <div>
                        <label htmlFor="prod-units-per-package" className="block text-xs font-semibold text-[#172033] mb-1.5">Quantas unidades vêm na embalagem?</label>
                        <input id="prod-units-per-package" type="number" min="1" max="1000" step="1" inputMode="numeric" value={prodUnitsPerPackage} onChange={(e) => onProdUnitsPerPackageChange?.(e.target.value)} className="w-full min-h-[44px] px-3 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033] font-mono tabular-nums" />
                        <div className="flex flex-wrap gap-2 mt-2">
                          {[1, 6, 12, 24].filter((qty) => qty !== 1).map((qty) => (
                            <button key={qty} type="button" onClick={() => onProdUnitsPerPackageChange?.(String(qty))} className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${prodUnitsPerPackage === String(qty) ? 'bg-[#FFF2BE] border-[#F5B900] text-[#172033]' : 'bg-white border-[#E8EAF0] text-[#778094]'}`}>Com {qty} unidades</button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  )}
                </div>
              </details>
            </>
          ) : (
            <>
              <section className="rounded-xl border border-[#E8EAF0] bg-white p-4 space-y-3.5">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="prod-cat"
                      className="block text-xs font-semibold text-[#172033]"
                    >
                      Categoria *
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setCreatingCategoryInline((v) => !v);
                        setNewCategoryDraft('');
                      }}
                      className="text-xs font-bold text-[#B38300] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {creatingCategoryInline
                          ? 'Escolher existente'
                          : 'Nova categoria'}
                      </span>
                    </button>
                  </div>

                  {creatingCategoryInline ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={newCategoryDraft}
                        onChange={(e) => setNewCategoryDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            confirmInlineCategory();
                          }
                        }}
                        maxLength={60}
                        placeholder="Ex.: Hambúrgueres, Pastéis, Porções..."
                        aria-label="Nome da nova categoria"
                        className="mgw-input flex-1"
                      />
                      <button
                        type="button"
                        onClick={confirmInlineCategory}
                        disabled={!newCategoryDraft.trim()}
                        className="mgw-btn-primary whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        Usar
                      </button>
                    </div>
                  ) : (
                    <>
                      <select
                        id="prod-cat"
                        value={prodCategory}
                        onChange={(e) =>
                          onProdCategoryChange(e.target.value as ProductCategory)
                        }
                        className="mgw-input"
                      >
                        {categoryOptions.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>

                      {lanchoneteCategoryChips.length > 0 && (
                        <div
                          className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
                          aria-label="Atalhos de categoria"
                        >
                          {lanchoneteCategoryChips.map((chip) => {
                            const selected =
                              chip.toLowerCase() ===
                              prodCategory.trim().toLowerCase();
                            return (
                              <button
                                key={chip}
                                type="button"
                                onClick={() =>
                                  onProdCategoryChange(chip as ProductCategory)
                                }
                                className={`min-h-[32px] px-3 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                                  selected
                                    ? 'bg-[#FFF2BE] border-[#F5B900] text-[#172033]'
                                    : 'bg-[#F7F8FC] border-[#E8EAF0] text-[#5C667D] hover:border-[#D5D9E4] hover:text-[#172033]'
                                }`}
                              >
                                {chip}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="prod-name"
                    className="block text-xs font-semibold text-[#172033] mb-1.5"
                  >
                    Nome do produto *
                  </label>
                  <input
                    id="prod-name"
                    type="text"
                    maxLength={80}
                    placeholder="Ex.: X-Salada Artesanal, Batata Média, Refri 350 ml"
                    value={prodName}
                    onChange={(e) => onProdNameChange(e.target.value)}
                    required
                    className="mgw-input"
                  />
                </div>

                {onProdDescriptionChange && (
                  <div>
                    <label
                      htmlFor="prod-description"
                      className="block text-xs font-semibold text-[#172033] mb-1.5"
                    >
                      Descrição no cardápio{' '}
                      <span className="font-normal text-[#778094]">(opcional)</span>
                    </label>
                    <textarea
                      id="prod-description"
                      rows={2}
                      maxLength={400}
                      placeholder="Ex.: Pão brioche, blend 160g, queijo cheddar, alface e molho da casa"
                      value={prodDescription}
                      onChange={(e) => onProdDescriptionChange(e.target.value)}
                      className="mgw-input py-2.5 min-h-[68px] resize-y"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="prod-price"
                      className="block text-xs font-semibold text-[#172033] mb-1.5"
                    >
                      Preço de venda (R$) *
                    </label>
                    <input
                      id="prod-price"
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      placeholder="Ex.: 28,00"
                      value={prodPrice}
                      onChange={(e) => onProdPriceChange(e.target.value)}
                      required
                      className="mgw-input font-mono tabular-nums"
                    />
                  </div>

                  {onProdCostPriceChange && (
                    <div>
                      <label
                        htmlFor="prod-cost-price"
                        className="block text-xs font-semibold text-[#172033] mb-1.5"
                      >
                        Custo estimado (R$)
                      </label>
                      <input
                        id="prod-cost-price"
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        placeholder="Ex.: 11,50"
                        value={prodCostPrice}
                        onChange={(e) => onProdCostPriceChange(e.target.value)}
                        className="mgw-input font-mono tabular-nums"
                      />
                    </div>
                  )}
                </div>

                {financialsPreview.hasValidCost &&
                  financialsPreview.grossProfitPerUnit !== null && (
                    <div className="px-3 py-2 rounded-lg bg-[#F7F8FC] border border-[#E8EAF0] flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-[#5C667D]">
                        Lucro unitário:{' '}
                        <strong
                          className={`font-mono tabular-nums ${
                            financialsPreview.grossProfitPerUnit >= 0
                              ? 'text-[#166534]'
                              : 'text-[#B91C1C]'
                          }`}
                        >
                          {formatCurrencyBRL(financialsPreview.grossProfitPerUnit)}
                        </strong>
                      </span>
                      {financialsPreview.marginPercent !== null && (
                        <span className="font-semibold text-[#172033] font-mono tabular-nums">
                          Margem: {financialsPreview.marginPercent.toFixed(1)}%
                        </span>
                      )}
                    </div>
                  )}

                <div className="pt-1 space-y-2.5 border-t border-[#E8EAF0]/80">
                  <label className="flex items-center gap-2.5 text-xs sm:text-sm font-medium text-[#172033] cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={prodActive}
                      onChange={(e) => onProdActiveChange(e.target.checked)}
                      className="w-4 h-4 accent-[#F5B900] rounded"
                    />
                    <span>Produto ativo e disponível no cardápio</span>
                  </label>

                  {highlightXSalada || prodCountsXSalada ? (
                    <label className="flex items-start gap-2.5 text-xs sm:text-sm font-medium text-[#172033] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={prodCountsXSalada}
                        onChange={(e) => onProdCountsXSaladaChange(e.target.checked)}
                        className="w-4 h-4 mt-0.5 accent-[#F5B900] rounded shrink-0"
                      />
                      <span>
                        <span className="block">Contabiliza como X-Salada nos indicadores</span>
                        <span className="block text-[11px] font-normal text-[#778094]">
                          Soma na meta diária de lanches vendidos no painel.
                        </span>
                      </span>
                    </label>
                  ) : (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowIndicatorOptions((v) => !v)}
                        aria-expanded={showIndicatorOptions}
                        className="text-xs font-semibold text-[#778094] hover:text-[#172033] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${
                            showIndicatorOptions ? 'rotate-180' : ''
                          }`}
                        />
                        <span>Opções de indicador</span>
                      </button>
                      {showIndicatorOptions && (
                        <label className="mt-2 flex items-center gap-2.5 text-xs font-medium text-[#172033] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={prodCountsXSalada}
                            onChange={(e) =>
                              onProdCountsXSaladaChange(e.target.checked)
                            }
                            className="w-4 h-4 accent-[#F5B900] rounded"
                          />
                          <span>Contabiliza como X-Salada nos indicadores</span>
                        </label>
                      )}
                    </div>
                  )}
                </div>
              </section>
            </>
          )}

          {!isAdega && (
            <section className="rounded-xl border border-[#E8EAF0] bg-white p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="text-xs sm:text-sm font-bold text-[#172033]">
                    Grupos de adicionais
                  </h4>
                  <p className="text-[11px] text-[#778094] mt-0.5">
                    Escolha os adicionais ou sabores que o cliente seleciona no cardápio.
                  </p>
                </div>
                <span className="text-xs font-semibold text-[#5C667D] font-mono tabular-nums shrink-0">
                  {selectedAddonGroupIds.length}{' '}
                  {selectedAddonGroupIds.length === 1
                    ? 'selecionado'
                    : 'selecionados'}
                </span>
              </div>

              {addonGroups.length > 4 && (
                <div className="relative">
                  <Search className="w-4 h-4 text-[#778094] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={addonGroupSearch}
                    onChange={(e) => setAddonGroupSearch(e.target.value)}
                    placeholder="Buscar grupo ou opção..."
                    aria-label="Buscar grupo de adicionais"
                    className="mgw-input pl-9"
                  />
                </div>
              )}

              {addonGroups.length === 0 ? (
                <div className="bg-[#F7F8FC] border border-dashed border-[#D9DEE8] rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <p className="text-xs text-[#778094]">
                    Nenhum grupo de adicionais cadastrado ainda.
                  </p>
                  {onOpenCreateAddonGroup && (
                    <button
                      type="button"
                      onClick={onOpenCreateAddonGroup}
                      className="mgw-btn-secondary min-h-[36px] text-xs whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Criar primeiro grupo</span>
                    </button>
                  )}
                </div>
              ) : filteredAddonGroups.length === 0 ? (
                <p className="text-xs text-[#778094] bg-[#F7F8FC] rounded-lg px-3 py-2.5 text-center">
                  Nenhum grupo encontrado para “{addonGroupSearch}”.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-0.5">
                  {filteredAddonGroups.map((group) => {
                    const checked = selectedAddonGroupIds.includes(group.id);
                    const previewOptions = group.options
                      .slice(0, 3)
                      .map((opt) =>
                        opt.price > 0
                          ? `${opt.name} (+${formatCurrencyBRL(opt.price)})`
                          : opt.name,
                      )
                      .join(', ');
                    const remainingOptions =
                      group.options.length > 3 ? ` +${group.options.length - 3}` : '';
                    return (
                      <label
                        key={group.id}
                        className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer transition-colors ${
                          checked
                            ? 'bg-[#FFFBEB] border-[#F5B900] text-[#172033]'
                            : 'bg-[#F7F8FC]/70 border-[#E8EAF0] text-[#172033] hover:border-[#D5D9E4]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            onToggleAddonGroupId(group.id, e.target.checked)
                          }
                          className="w-4 h-4 mt-0.5 accent-[#F5B900] rounded shrink-0"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="font-semibold truncate">
                              {group.name}
                            </span>
                            <span
                              className={`text-[11px] font-semibold shrink-0 ${
                                group.isRequired
                                  ? 'text-[#B45309]'
                                  : 'text-[#778094]'
                              }`}
                            >
                              {group.isRequired ? 'Obrigatório' : 'Opcional'}
                            </span>
                          </span>
                          <span className="block text-[11px] text-[#778094] font-mono tabular-nums mt-0.5">
                            {group.options.length}{' '}
                            {group.options.length === 1 ? 'opção' : 'opções'} · mín.{' '}
                            {group.minSelect} / máx. {group.maxSelect}
                          </span>
                          {previewOptions && (
                            <span className="block text-[11px] text-[#5C667D] truncate mt-1">
                              {previewOptions}
                              {remainingOptions}
                            </span>
                          )}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          <ImageUploadField
            label="Foto do produto (opcional)"
            helperText="Exibida nos cards e detalhes do cardápio digital."
            workspaceId={workspaceId}
            folder="products"
            entityHint={prodName || editingProduct?.id || 'produto'}
            entityId={editingProduct?.id || draftProductId}
            preset="catalog"
            valueUrl={prodImageUrl}
            valuePath={prodImagePath}
            savedPath={editingProduct?.imagePath || ''}
            onChange={onProdImageChange}
            onUploadingChange={onUploadingImageChange}
            disabled={saving}
          />
        </div>

        <footer className="px-4 sm:px-5 py-3 border-t border-[#E8EAF0] bg-white shrink-0 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
          <button
            type="submit"
            disabled={saving || uploadingImage}
            className="mgw-btn-primary w-full sm:w-auto sm:order-3 min-h-[42px] disabled:opacity-60"
          >
            {saving ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Salvando...</span>
              </>
            ) : uploadingImage ? (
              <span>Enviando foto...</span>
            ) : editingProduct ? (
              <span>Salvar alterações</span>
            ) : (
              <span>Salvar produto</span>
            )}
          </button>

          <div
            className={`grid gap-2 sm:contents ${
              !editingProduct && onSaveAndAddAnother && !isAdega
                ? 'grid-cols-2'
                : 'grid-cols-1'
            }`}
          >
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="mgw-btn-secondary w-full sm:w-auto sm:order-1 min-h-[42px]"
            >
              Cancelar
            </button>
            {!editingProduct && onSaveAndAddAnother && !isAdega && (
              <button
                type="button"
                disabled={saving || uploadingImage}
                onClick={onSaveAndAddAnother}
                className="mgw-btn-secondary w-full sm:w-auto sm:order-2 min-h-[42px] whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Salvar e criar outro</span>
              </button>
            )}
          </div>
        </footer>
      </form>
    </div>,
    document.body,
  );
}

interface ComboFormModalProps {
  open: boolean;
  editingCombo: ComboRecord | null;
  draftComboId: string;
  workspaceId: string;
  products: ProductRecord[];
  comboName: string;
  onComboNameChange: (val: string) => void;
  comboPrice: string;
  onComboPriceChange: (val: string) => void;
  comboCost: string;
  onComboCostChange: (val: string) => void;
  comboDescription: string;
  onComboDescriptionChange: (val: string) => void;
  comboActive: boolean;
  onComboActiveChange: (val: boolean) => void;
  comboImageUrl: string;
  comboImagePath: string;
  onComboImageChange: (next: { url: string; path: string }) => void;
  uploadingImage: boolean;
  onUploadingImageChange: (uploading: boolean) => void;
  comboItems: ComboProductItem[];
  selectedProdToAdd: string;
  onSelectedProdToAddChange: (productId: string) => void;
  onAddProductToCombo: () => void;
  onAddSpecificProduct?: (productId: string) => void;
  onUpdateComboItemQty: (productId: string, delta: number) => void;
  saving: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function ComboFormModal({
  open,
  editingCombo,
  draftComboId,
  workspaceId,
  products,
  comboName,
  onComboNameChange,
  comboPrice,
  onComboPriceChange,
  comboCost,
  onComboCostChange,
  comboDescription,
  onComboDescriptionChange,
  comboActive,
  onComboActiveChange,
  comboImageUrl,
  comboImagePath,
  onComboImageChange,
  uploadingImage,
  onUploadingImageChange,
  comboItems,
  selectedProdToAdd,
  onSelectedProdToAddChange,
  onAddProductToCombo,
  onAddSpecificProduct,
  onUpdateComboItemQty,
  saving,
  errorMessage,
  onClose,
  onSubmit,
}: ComboFormModalProps) {
  const [itemSearch, setItemSearch] = useState('');
  const [itemCategoryFilter, setItemCategoryFilter] = useState('Todas');
  const [showInactiveItems, setShowInactiveItems] = useState(false);

  useEffect(() => {
    if (open) {
      setItemSearch('');
      setItemCategoryFilter('Todas');
      setShowInactiveItems(false);
    }
  }, [open, editingCombo?.id]);

  useEscapeClose(open, () => {
    if (!saving) onClose();
  });

  const categoryTabs = useMemo(
    () => buildLanchoneteComboCategoryTabs(products),
    [products],
  );

  const inactiveProductsCount = useMemo(
    () => products.filter((p) => !p.active).length,
    [products],
  );

  const filteredSelectorProducts = useMemo(
    () =>
      filterLanchoneteComboProducts(products, {
        search: itemSearch,
        category: itemCategoryFilter,
        showInactive: showInactiveItems,
      }),
    [products, itemSearch, itemCategoryFilter, showInactiveItems],
  );

  const summary = useMemo(
    () =>
      calculateLanchoneteComboSummary(
        comboItems,
        products,
        comboPrice,
        comboCost,
      ),
    [comboItems, products, comboPrice, comboCost],
  );

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );

  const comboItemQtyById = useMemo(
    () => new Map(comboItems.map((i) => [i.productId, i.quantity])),
    [comboItems],
  );

  if (!open || typeof document === 'undefined') return null;

  const handleQuickAddProduct = (productId: string) => {
    if (onAddSpecificProduct) {
      onAddSpecificProduct(productId);
      return;
    }
    onSelectedProdToAddChange(productId);
    if (selectedProdToAdd === productId) {
      onAddProductToCombo();
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="catalog-combo-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      className="fixed inset-0 z-50 bg-[#172033]/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <form
        onSubmit={onSubmit}
        className="mgw-app-theme w-full sm:max-w-2xl max-h-[92vh] bg-white border border-[#E8EAF0] rounded-t-2xl sm:rounded-2xl shadow-[0_18px_42px_rgba(23,32,51,0.18)] flex flex-col overflow-hidden"
      >
        <header className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#E8EAF0] bg-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3
              id="catalog-combo-modal-title"
              className="text-base font-extrabold text-[#172033] truncate"
            >
              {editingCombo
                ? `Editar ${editingCombo.name}`
                : 'Novo Combo'}
            </h3>
            <p className="text-xs text-[#778094] mt-0.5 leading-snug">
              Monte os itens da promoção e compare com o preço avulso.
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

        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 bg-[#F7F8FC]">
          {errorMessage && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#B91C1C] flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* 1. Identificação do combo */}
          <section className="rounded-xl border border-[#E8EAF0] bg-white p-4 space-y-3.5">
            <div>
              <h4 className="text-xs sm:text-sm font-bold text-[#172033]">
                1. Identificação do combo
              </h4>
              <p className="text-[11px] text-[#778094] mt-0.5">
                Nome comercial e descrição exibida para o cliente no cardápio.
              </p>
            </div>

            <div>
              <label
                htmlFor="combo-name"
                className="block text-xs font-semibold text-[#172033] mb-1.5"
              >
                Nome do combo *
              </label>
              <input
                id="combo-name"
                type="text"
                maxLength={80}
                placeholder="Ex.: Combo X-Salada + Refri, Combo Família"
                value={comboName}
                onChange={(e) => onComboNameChange(e.target.value)}
                required
                className="mgw-input"
              />
            </div>

            <div>
              <label
                htmlFor="combo-desc"
                className="block text-xs font-semibold text-[#172033] mb-1.5"
              >
                Descrição no cardápio{' '}
                <span className="font-normal text-[#778094]">(opcional)</span>
              </label>
              <textarea
                id="combo-desc"
                rows={2}
                maxLength={240}
                placeholder={
                  summary.autoDescription
                    ? `Se vazio, preenche automático: ${summary.autoDescription}`
                    : 'Ex.: 2 X-Saladas + 1 Batata Média + 1 Refrigerante 1 L'
                }
                value={comboDescription}
                onChange={(e) => onComboDescriptionChange(e.target.value)}
                className="mgw-input py-2.5 min-h-[64px] resize-y"
              />
            </div>

            <label className="inline-flex items-center gap-2.5 text-xs sm:text-sm font-medium text-[#172033] cursor-pointer">
              <input
                type="checkbox"
                checked={comboActive}
                onChange={(e) => onComboActiveChange(e.target.checked)}
                className="w-4 h-4 accent-[#F5B900] rounded"
              />
              <span>Combo ativo na tela de Nova Venda e Cardápio Digital</span>
            </label>
          </section>

          {/* 2. Itens do combo */}
          <section className="rounded-xl border border-[#E8EAF0] bg-white p-4 space-y-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="text-xs sm:text-sm font-bold text-[#172033]">
                  2. Itens que compõem o combo
                </h4>
                <p className="text-[11px] text-[#778094] mt-0.5">
                  Toque em incluir para montar a combinação.
                </p>
              </div>
              <span className="text-xs font-semibold text-[#5C667D] font-mono tabular-nums shrink-0">
                {summary.totalUnits} {summary.totalUnits === 1 ? 'item' : 'itens'}
              </span>
            </div>

            <div className="rounded-xl border border-[#E8EAF0] bg-[#F7F8FC] p-3 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-4 h-4 text-[#778094] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={itemSearch}
                    onChange={(e) => setItemSearch(e.target.value)}
                    placeholder="Buscar lanche, bebida ou porção..."
                    aria-label="Buscar produto para adicionar ao combo"
                    className="mgw-input pl-9 bg-white"
                  />
                </div>

                {inactiveProductsCount > 0 && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-[#5C667D] cursor-pointer select-none whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={showInactiveItems}
                      onChange={(e) => setShowInactiveItems(e.target.checked)}
                      className="w-3.5 h-3.5 accent-[#F5B900] rounded"
                    />
                    <span>Mostrar inativos ({inactiveProductsCount})</span>
                  </label>
                )}
              </div>

              {categoryTabs.length > 2 && (
                <div
                  className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
                  aria-label="Filtrar produtos por categoria"
                >
                  {categoryTabs.map((cat) => {
                    const active = itemCategoryFilter === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setItemCategoryFilter(cat)}
                        className={`min-h-[30px] px-2.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#FFF2BE] border-[#F5B900] text-[#172033]'
                            : 'bg-white border-[#E8EAF0] text-[#5C667D] hover:text-[#172033]'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              )}

              {filteredSelectorProducts.length === 0 ? (
                <p className="text-xs text-[#778094] bg-white border border-[#E8EAF0] rounded-xl px-3 py-3 text-center">
                  Nenhum produto encontrado com os filtros atuais.
                </p>
              ) : (
                <div className="max-h-52 overflow-y-auto space-y-1.5 pr-0.5">
                  {filteredSelectorProducts.map((prod) => {
                    const addedQty = comboItemQtyById.get(prod.id) ?? 0;
                    return (
                      <div
                        key={prod.id}
                        className={`px-3 py-2 rounded-xl border bg-white flex items-center justify-between gap-2.5 transition-colors ${
                          addedQty > 0
                            ? 'border-[#F5B900]/70 bg-[#FFFDF4]'
                            : 'border-[#E8EAF0]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs sm:text-sm font-semibold text-[#172033] truncate">
                            {prod.name}
                          </p>
                          <p className="text-[11px] text-[#778094] truncate font-mono tabular-nums">
                            {prod.category} · {formatCurrencyBRL(prod.unitPrice)}
                            {!prod.active ? ' · Inativo' : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleQuickAddProduct(prod.id)}
                          aria-label={
                            addedQty > 0
                              ? `Adicionar mais 1 ${prod.name}`
                              : `Incluir ${prod.name} no combo`
                          }
                          className={`min-h-[38px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
                            addedQty > 0
                              ? 'bg-[#ECFDF5] border-[#86EFAC] text-[#166534] hover:bg-[#DCFCE7]'
                              : 'bg-[#FFFBEB] border-[#FDE68A] text-[#8A6200] hover:bg-[#FFF2BE]'
                          }`}
                        >
                          {addedQty > 0 ? (
                            <>
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>+1 ({addedQty})</span>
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
                  })}
                </div>
              )}
            </div>

            {comboItems.length === 0 ? (
              <p className="text-xs text-[#778094] bg-[#F7F8FC] border border-dashed border-[#D9DEE8] rounded-xl px-3 py-3 text-center">
                Toque em “Incluir” acima para adicionar os produtos do combo.
              </p>
            ) : (
              <div className="divide-y divide-[#E8EAF0] border border-[#E8EAF0] rounded-xl bg-[#F7F8FC]/60">
                {comboItems.map((item) => {
                  const matchedProd = productById.get(item.productId);
                  const unitPrice = matchedProd?.unitPrice ?? 0;
                  const lineTotal = unitPrice * item.quantity;
                  return (
                    <div
                      key={item.productId}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs sm:text-sm font-semibold text-[#172033] truncate">
                          {item.productName}
                        </p>
                        <p className="text-[11px] text-[#778094] font-mono tabular-nums mt-0.5">
                          {unitPrice > 0
                            ? `${item.quantity} × ${formatCurrencyBRL(unitPrice)} = ${formatCurrencyBRL(lineTotal)}`
                            : `${item.quantity} un`}
                          {item.countsAsXSalada ? ' · Meta X-Salada' : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onUpdateComboItemQty(item.productId, -1)}
                          aria-label={`Diminuir quantidade de ${item.productName}`}
                          className="w-9 h-9 rounded-lg bg-white border border-[#E8EAF0] hover:border-[#F5B900] flex items-center justify-center text-[#172033] cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-7 text-center text-sm font-bold text-[#172033] font-mono tabular-nums">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => onUpdateComboItemQty(item.productId, 1)}
                          aria-label={`Aumentar quantidade de ${item.productName}`}
                          className="w-9 h-9 rounded-lg bg-white border border-[#E8EAF0] hover:border-[#F5B900] flex items-center justify-center text-[#172033] cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateComboItemQty(item.productId, -item.quantity)
                          }
                          aria-label={`Remover ${item.productName} do combo`}
                          className="w-9 h-9 rounded-lg bg-white border border-[#E8EAF0] hover:border-[#FECACA] hover:bg-[#FEF2F2] flex items-center justify-center text-[#778094] hover:text-[#E35D62] cursor-pointer ml-0.5"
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

          {/* 3. Preço promocional, avulsos e margem */}
          <section className="rounded-xl border border-[#E8EAF0] bg-white p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs sm:text-sm font-bold text-[#172033]">
                  3. Preço promocional e margem
                </h4>
                <p className="text-[11px] text-[#778094] mt-0.5">
                  Compare o valor promocional com a soma dos itens separados.
                </p>
              </div>
              {summary.standaloneTotal > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-[#5C667D] font-mono tabular-nums mr-0.5">
                    Avulsos: {formatCurrencyBRL(summary.standaloneTotal)}
                  </span>
                  {LANCHONETE_COMBO_DISCOUNT_PRESETS.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() =>
                        onComboPriceChange(
                          String(
                            calculateComboDiscountPrice(
                              summary.standaloneTotal,
                              pct,
                            ),
                          ),
                        )
                      }
                      className="min-h-[30px] px-2.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] hover:bg-[#FFF2BE] text-[11px] font-bold text-[#8A6200] font-mono tabular-nums cursor-pointer"
                    >
                      -{pct}%
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="combo-price"
                  className="block text-xs font-semibold text-[#172033] mb-1.5"
                >
                  Preço do combo (R$) *
                </label>
                <input
                  id="combo-price"
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  placeholder="Ex.: 27,00"
                  value={comboPrice}
                  onChange={(e) => onComboPriceChange(e.target.value)}
                  required
                  className="mgw-input font-mono tabular-nums"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-1 mb-1.5">
                  <label
                    htmlFor="combo-cost"
                    className="block text-xs font-semibold text-[#172033]"
                  >
                    Custo est. (R$)
                  </label>
                  {summary.suggestedCostTotal > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onComboCostChange(String(summary.suggestedCostTotal))
                      }
                      className="text-[11px] font-semibold text-[#B38300] hover:underline font-mono tabular-nums cursor-pointer truncate"
                    >
                      Usar {formatCurrencyBRL(summary.suggestedCostTotal)}
                    </button>
                  )}
                </div>
                <input
                  id="combo-cost"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={comboCost}
                  onChange={(e) => onComboCostChange(e.target.value)}
                  className="mgw-input font-mono tabular-nums"
                />
              </div>
            </div>

            {(summary.standaloneTotal > 0 || summary.grossProfit !== null) && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                <div className="px-3 py-2 rounded-lg bg-[#F7F8FC] border border-[#E8EAF0]">
                  <p className="text-[11px] text-[#778094]">Itens avulsos</p>
                  <p className="text-xs sm:text-sm font-bold text-[#172033] font-mono tabular-nums">
                    {formatCurrencyBRL(summary.standaloneTotal)}
                  </p>
                </div>
                <div className="px-3 py-2 rounded-lg bg-[#F7F8FC] border border-[#E8EAF0]">
                  <p className="text-[11px] text-[#778094]">Economia cliente</p>
                  <p className="text-xs sm:text-sm font-bold text-[#166534] font-mono tabular-nums">
                    {summary.discountAmount > 0
                      ? `-${formatCurrencyBRL(summary.discountAmount)} (${summary.discountPercent}%)`
                      : '—'}
                  </p>
                </div>
                <div className="px-3 py-2 rounded-lg bg-[#F7F8FC] border border-[#E8EAF0]">
                  <p className="text-[11px] text-[#778094]">Lucro bruto est.</p>
                  <p
                    className={`text-xs sm:text-sm font-bold font-mono tabular-nums ${
                      summary.grossProfit !== null && summary.grossProfit < 0
                        ? 'text-[#B91C1C]'
                        : 'text-[#166534]'
                    }`}
                  >
                    {summary.grossProfit !== null
                      ? formatCurrencyBRL(summary.grossProfit)
                      : '—'}
                  </p>
                </div>
                <div className="px-3 py-2 rounded-lg bg-[#F7F8FC] border border-[#E8EAF0]">
                  <p className="text-[11px] text-[#778094]">Margem</p>
                  <p className="text-xs sm:text-sm font-bold text-[#172033] font-mono tabular-nums">
                    {summary.marginPercent !== null
                      ? `${summary.marginPercent}%`
                      : '—'}
                  </p>
                </div>
              </div>
            )}
          </section>

          <ImageUploadField
            label="Foto do combo (opcional)"
            helperText="Exibida no cardápio digital para destacar este combo."
            workspaceId={workspaceId}
            folder="combos"
            entityHint={comboName || editingCombo?.id || 'combo'}
            entityId={editingCombo?.id || draftComboId}
            preset="catalog"
            valueUrl={comboImageUrl}
            valuePath={comboImagePath}
            savedPath={editingCombo?.imagePath || ''}
            onChange={onComboImageChange}
            onUploadingChange={onUploadingImageChange}
            disabled={saving}
          />
        </div>

        <footer className="px-4 sm:px-5 py-3 border-t border-[#E8EAF0] bg-white shrink-0 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="hidden sm:block text-xs text-[#778094] font-mono tabular-nums truncate">
            {summary.totalUnits} {summary.totalUnits === 1 ? 'item' : 'itens'} ·
            Avulsos {formatCurrencyBRL(summary.standaloneTotal)}
            {summary.marginPercent !== null
              ? ` · Margem ${summary.marginPercent}%`
              : ''}
          </p>
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="mgw-btn-secondary w-full sm:w-auto min-h-[42px]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving || uploadingImage}
              className="mgw-btn-primary w-full sm:w-auto min-h-[42px] disabled:opacity-60"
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

interface CategoryEditModalProps {
  open: boolean;
  editingCategory: CatalogCategoryRecord | null;
  nameDraft: string;
  onNameDraftChange: (val: string) => void;
  saving: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function CategoryFormModal({
  open,
  editingCategory,
  nameDraft,
  onNameDraftChange,
  saving,
  errorMessage,
  onClose,
  onSubmit,
}: CategoryEditModalProps) {
  useEscapeClose(open, () => {
    if (!saving) onClose();
  });

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="catalog-category-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      className="fixed inset-0 z-50 bg-[#172033]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <form
        onSubmit={onSubmit}
        className="mgw-app-theme w-full sm:max-w-md bg-white border border-[#E8EAF0] rounded-t-2xl sm:rounded-2xl shadow-[0_18px_42px_rgba(23,32,51,0.16)] overflow-hidden"
      >
        <header className="px-5 py-4 border-b border-[#E8EAF0] flex items-center justify-between gap-3">
          <div>
            <h3
              id="catalog-category-modal-title"
              className="text-base font-extrabold text-[#172033]"
            >
              {editingCategory ? 'Editar Categoria' : 'Nova Categoria'}
            </h3>
            <p className="text-xs text-[#778094] mt-0.5">
              Organize seus produtos por seções no cardápio.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Fechar formulário de categoria"
            className="w-9 h-9 rounded-xl border border-[#E8EAF0] hover:border-[#D5D9E4] flex items-center justify-center text-[#778094] hover:text-[#172033] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="p-5 space-y-4 bg-[#F7F8FC]/40">
          {errorMessage && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#B91C1C] flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="cat-name-input"
              className="block text-xs font-semibold text-[#172033] mb-1.5"
            >
              Nome da categoria
            </label>
            <input
              id="cat-name-input"
              type="text"
              maxLength={60}
              required
              placeholder="Ex: Pastéis, Kikão, Porções, Bebidas"
              value={nameDraft}
              onChange={(e) => onNameDraftChange(e.target.value)}
              className="w-full min-h-[42px] px-3.5 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033]"
            />
          </div>

          {editingCategory && editingCategory.productCount > 0 && (
            <p className="text-xs text-[#778094] bg-white border border-[#E8EAF0] rounded-xl px-3 py-2.5">
              Esta categoria possui{' '}
              <strong className="text-[#172033] font-mono tabular-nums">
                {editingCategory.productCount}
              </strong>{' '}
              {editingCategory.productCount === 1
                ? 'produto associado, que será atualizado automaticamente.'
                : 'produtos associados, que serão atualizados automaticamente.'}
            </p>
          )}
        </div>

        <footer className="px-5 py-3.5 border-t border-[#E8EAF0] bg-white flex items-center justify-end gap-2">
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
            disabled={saving}
            className="mgw-btn-primary disabled:opacity-60"
          >
            {saving ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Salvando...</span>
              </>
            ) : editingCategory ? (
              <span>Salvar Categoria</span>
            ) : (
              <span>Criar Categoria</span>
            )}
          </button>
        </footer>
      </form>
    </div>,
    document.body,
  );
}

interface AddonGroupFormModalProps {
  open: boolean;
  editingGroup: CatalogAddonGroup | null;
  nameDraft: string;
  onNameDraftChange: (val: string) => void;
  ruleDraft: AddonGroupRuleInput;
  onRuleDraftChange: (next: AddonGroupRuleInput) => void;
  products: ProductRecord[];
  linkedProductIds: string[];
  onToggleLinkedProduct: (productId: string, checked: boolean) => void;
  saving: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function AddonGroupFormModal({
  open,
  editingGroup,
  nameDraft,
  onNameDraftChange,
  ruleDraft,
  onRuleDraftChange,
  products,
  linkedProductIds,
  onToggleLinkedProduct,
  saving,
  errorMessage,
  onClose,
  onSubmit,
}: AddonGroupFormModalProps) {
  useEscapeClose(open, () => {
    if (!saving) onClose();
  });

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="catalog-addon-group-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      className="fixed inset-0 z-50 bg-[#172033]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <form
        onSubmit={onSubmit}
        className="mgw-app-theme w-full sm:max-w-lg max-h-[92vh] bg-white border border-[#E8EAF0] rounded-t-2xl sm:rounded-2xl shadow-[0_18px_42px_rgba(23,32,51,0.16)] flex flex-col overflow-hidden"
      >
        <header className="px-5 py-4 border-b border-[#E8EAF0] flex items-center justify-between gap-3 shrink-0">
          <div>
            <h3
              id="catalog-addon-group-modal-title"
              className="text-base font-extrabold text-[#172033]"
            >
              {editingGroup
                ? `Editar Grupo: ${editingGroup.name}`
                : 'Novo Grupo de Adicionais'}
            </h3>
            <p className="text-xs text-[#778094] mt-0.5">
              Configure nome, obrigatoriedade, limites e produtos vinculados.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Fechar formulário de grupo"
            className="w-9 h-9 rounded-xl border border-[#E8EAF0] hover:border-[#D5D9E4] flex items-center justify-center text-[#778094] hover:text-[#172033] cursor-pointer shrink-0"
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

          <div>
            <label
              htmlFor="addon-group-name-input"
              className="block text-xs font-semibold text-[#172033] mb-1.5"
            >
              Nome do grupo
            </label>
            <input
              id="addon-group-name-input"
              type="text"
              maxLength={80}
              required
              placeholder="Ex: Sabores de pastel, Adicionais extras"
              value={nameDraft}
              onChange={(e) => onNameDraftChange(e.target.value)}
              className="w-full min-h-[42px] px-3.5 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033]"
            />
          </div>

          <div className="bg-white border border-[#E8EAF0] rounded-xl p-3.5 space-y-3">
            <p className="text-xs font-bold text-[#172033]">
              Regras de seleção no cardápio
            </p>
            <label className="flex items-center gap-2.5 text-xs font-medium text-[#172033] cursor-pointer">
              <input
                type="checkbox"
                checked={ruleDraft.isRequired}
                onChange={(e) => {
                  const nextReq = e.target.checked;
                  onRuleDraftChange({
                    ...ruleDraft,
                    isRequired: nextReq,
                    minSelect: nextReq
                      ? Math.max(1, ruleDraft.minSelect || 1)
                      : ruleDraft.minSelect,
                    maxSelect: nextReq
                      ? Math.max(ruleDraft.maxSelect, Math.max(1, ruleDraft.minSelect || 1))
                      : ruleDraft.maxSelect,
                  });
                }}
                className="w-4 h-4 accent-[#F5B900] rounded"
              />
              <span>Seleção obrigatória para o cliente</span>
            </label>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="addon-group-min"
                  className="block text-[11px] font-semibold text-[#778094] mb-1"
                >
                  Mínimo de escolhas
                </label>
                <input
                  id="addon-group-min"
                  type="number"
                  min={ruleDraft.isRequired ? 1 : 0}
                  max={30}
                  value={ruleDraft.minSelect}
                  onChange={(e) =>
                    onRuleDraftChange({
                      ...ruleDraft,
                      minSelect: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                    })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm font-mono tabular-nums text-[#172033]"
                />
              </div>

              <div>
                <label
                  htmlFor="addon-group-max"
                  className="block text-[11px] font-semibold text-[#778094] mb-1"
                >
                  Máximo de escolhas
                </label>
                <input
                  id="addon-group-max"
                  type="number"
                  min={1}
                  max={30}
                  value={ruleDraft.maxSelect}
                  onChange={(e) =>
                    onRuleDraftChange({
                      ...ruleDraft,
                      maxSelect: Math.max(1, Math.trunc(Number(e.target.value) || 1)),
                    })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm font-mono tabular-nums text-[#172033]"
                />
              </div>
            </div>
          </div>

          <div className="bg-white border border-[#E8EAF0] rounded-xl p-3.5 space-y-2.5">
            <div>
              <p className="text-xs font-bold text-[#172033]">
                Produtos associados a este grupo
              </p>
              <p className="text-[11px] text-[#778094] mt-0.5">
                Escolha em quais produtos este grupo será exibido.
              </p>
            </div>
            {products.length === 0 ? (
              <p className="text-xs text-[#778094]">
                Nenhum produto cadastrado ainda.
              </p>
            ) : (
              <div className="max-h-44 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
                {products.map((prod) => {
                  const checked = linkedProductIds.includes(prod.id);
                  return (
                    <label
                      key={prod.id}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                        checked
                          ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#172033]'
                          : 'bg-[#F7F8FC]/60 border-[#E8EAF0] text-[#172033]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          onToggleLinkedProduct(prod.id, e.target.checked)
                        }
                        className="w-3.5 h-3.5 accent-[#F5B900] rounded shrink-0"
                      />
                      <span className="truncate font-medium">{prod.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <footer className="px-5 py-3.5 border-t border-[#E8EAF0] bg-white flex items-center justify-end gap-2 shrink-0">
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
            disabled={saving}
            className="mgw-btn-primary disabled:opacity-60"
          >
            {saving ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Salvando...</span>
              </>
            ) : editingGroup ? (
              <span>Salvar Grupo</span>
            ) : (
              <span>Criar Grupo</span>
            )}
          </button>
        </footer>
      </form>
    </div>,
    document.body,
  );
}

interface AddonOptionEditModalProps {
  open: boolean;
  option: CatalogAddonOption | null;
  groupName: string;
  nameDraft: string;
  onNameDraftChange: (val: string) => void;
  priceDraft: string;
  onPriceDraftChange: (val: string) => void;
  saving: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function AddonOptionEditModal({
  open,
  option,
  groupName,
  nameDraft,
  onNameDraftChange,
  priceDraft,
  onPriceDraftChange,
  saving,
  errorMessage,
  onClose,
  onSubmit,
}: AddonOptionEditModalProps) {
  useEscapeClose(open, () => {
    if (!saving) onClose();
  });

  if (!open || !option || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="catalog-addon-option-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      className="fixed inset-0 z-50 bg-[#172033]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <form
        onSubmit={onSubmit}
        className="mgw-app-theme w-full sm:max-w-md bg-white border border-[#E8EAF0] rounded-t-2xl sm:rounded-2xl shadow-[0_18px_42px_rgba(23,32,51,0.16)] overflow-hidden"
      >
        <header className="px-5 py-4 border-b border-[#E8EAF0] flex items-center justify-between gap-3">
          <div>
            <h3
              id="catalog-addon-option-modal-title"
              className="text-base font-extrabold text-[#172033]"
            >
              Editar Adicional
            </h3>
            <p className="text-xs text-[#778094] mt-0.5 truncate">
              Grupo: {groupName}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Fechar edição de adicional"
            className="w-9 h-9 rounded-xl border border-[#E8EAF0] hover:border-[#D5D9E4] flex items-center justify-center text-[#778094] hover:text-[#172033] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="p-5 space-y-4 bg-[#F7F8FC]/40">
          {errorMessage && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs font-medium text-[#B91C1C] flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          <div>
            <label
              htmlFor="addon-opt-edit-name"
              className="block text-xs font-semibold text-[#172033] mb-1.5"
            >
              Nome da opção ou sabor
            </label>
            <input
              id="addon-opt-edit-name"
              type="text"
              maxLength={80}
              required
              value={nameDraft}
              onChange={(e) => onNameDraftChange(e.target.value)}
              className="w-full min-h-[42px] px-3.5 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm text-[#172033]"
            />
          </div>

          <div>
            <label
              htmlFor="addon-opt-edit-price"
              className="block text-xs font-semibold text-[#172033] mb-1.5"
            >
              Preço adicional (R$)
            </label>
            <input
              id="addon-opt-edit-price"
              type="number"
              min="0"
              max="10000"
              step="0.01"
              inputMode="decimal"
              required
              value={priceDraft}
              onChange={(e) => onPriceDraftChange(e.target.value)}
              className="w-full min-h-[42px] px-3.5 rounded-xl bg-white border border-[#E8EAF0] focus:border-[#F5B900] focus:outline-none text-sm font-mono tabular-nums text-[#172033]"
            />
            <p className="text-[11px] text-[#778094] mt-1">
              Informe {formatCurrencyBRL(0)} se este sabor/adicional for sem
              custo extra.
            </p>
          </div>
        </div>

        <footer className="px-5 py-3.5 border-t border-[#E8EAF0] bg-white flex items-center justify-end gap-2">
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
            disabled={saving}
            className="mgw-btn-primary disabled:opacity-60"
          >
            {saving ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Salvando...</span>
              </>
            ) : (
              <span>Salvar Opção</span>
            )}
          </button>
        </footer>
      </form>
    </div>,
    document.body,
  );
}

interface CatalogConfirmDeleteModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function CatalogConfirmDeleteModal({
  open,
  title,
  description,
  confirmLabel = 'Confirmar exclusão',
  busy,
  onCancel,
  onConfirm,
}: CatalogConfirmDeleteModalProps) {
  useEscapeClose(open, () => {
    if (!busy) onCancel();
  });

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="catalog-confirm-delete-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
      className="fixed inset-0 z-50 bg-[#172033]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="mgw-app-theme w-full sm:max-w-md bg-white border border-[#E8EAF0] rounded-t-2xl sm:rounded-2xl shadow-[0_18px_42px_rgba(23,32,51,0.16)] overflow-hidden">
        <div className="p-5 flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-full bg-[#FEF2F2] border border-[#FECACA] text-[#E35D62] flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3
              id="catalog-confirm-delete-title"
              className="text-base font-extrabold text-[#172033]"
            >
              {title}
            </h3>
            <p className="text-xs sm:text-[13px] text-[#778094] mt-1 leading-relaxed">
              {description}
            </p>
          </div>
        </div>
        <footer className="px-5 py-3.5 border-t border-[#E8EAF0] bg-[#F7F8FC]/60 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="mgw-btn-secondary"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="min-h-[40px] px-4 rounded-[10px] bg-[#E35D62] hover:bg-[#DC2626] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
          >
            {busy ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Processando...</span>
              </>
            ) : (
              <span>{confirmLabel}</span>
            )}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
