import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  Loader2,
  Package,
  Plus,
  ScanBarcode,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  AdegaIntegratedProductInput,
  AdegaIntegratedProductResult,
  InventoryBalanceRecord,
  InventoryPackagingConversionRecord,
  ProductPackageType,
  ProductRecord,
  ProductSaleUnit,
  ProductSupplierLinkRecord,
  ProductVolumeUnit,
  RecordInventoryMovementInput,
  SupplierRecord,
} from '../../types/finance';
import { formatCurrencyBRL } from '../../utils/finance';
import { generateDraftEntityId } from '../../utils/imageUpload';
import {
  createInventoryIdempotencyKey,
  formatStockQty,
  roundQty,
} from '../../utils/inventory';
import {
  calculateProductFinancials,
  collectTenantBrands,
  findProductByBarcode,
  formatSaleUnitLabel,
  isValidBarcodeFormat,
  normalizeBarcodeInput,
  normalizeExpiryDateInput,
  normalizePackageType,
  normalizeSaleUnit,
  parseLocaleDecimalInput,
  PRODUCT_PACKAGE_TYPES,
  PRODUCT_PACKAGE_TYPE_LABELS,
  PRODUCT_SALE_UNITS,
  PRODUCT_SALE_UNIT_LABELS,
  PRODUCT_VOLUME_UNITS,
  PRODUCT_VOLUME_UNIT_LABELS,
} from '../../utils/universalProducts';
import {
  ADEGA_PACK_SIZE_PRESETS,
  ADEGA_STOCK_QUICK_INCREMENTS,
  ADEGA_VOLUME_PRESETS,
  buildAdegaCategoryChips,
  buildDualPackDefaults,
  incrementInitialStockDraft,
} from '../../utils/adegaFormHelpers';
import { ImageUploadField } from '../ImageUploadField';

type EditModalTab = 'info' | 'stock' | 'advanced';

interface AdegaIntegratedProductModalProps {
  open: boolean;
  workspaceId: string;
  editingProduct: ProductRecord | null;
  initialCategory?: string;
  existingProducts: ProductRecord[];
  selectableCategories: string[];
  inventoryBalances?: InventoryBalanceRecord[];
  packagingConversions?: InventoryPackagingConversionRecord[];
  suppliers?: SupplierRecord[];
  productSuppliers?: ProductSupplierLinkRecord[];
  onSaveIntegratedProduct: (
    input: AdegaIntegratedProductInput,
  ) => Promise<AdegaIntegratedProductResult>;
  onRecordInventoryMovement?: (
    input: RecordInventoryMovementInput,
  ) => Promise<{ movementId: string; newBalance: number }>;
  onAfterSave?: () => Promise<void> | void;
  onClose: () => void;
}

const DEFAULT_ADEGA_SALE_UNIT_CHOICES = PRODUCT_SALE_UNITS.filter(
  (u) => u !== 'g' && u !== 'ml',
);

export function AdegaIntegratedProductModal({
  open,
  workspaceId,
  editingProduct,
  initialCategory,
  existingProducts,
  selectableCategories,
  inventoryBalances = [],
  packagingConversions = [],
  suppliers = [],
  productSuppliers = [],
  onSaveIntegratedProduct,
  onRecordInventoryMovement,
  onAfterSave,
  onClose,
}: AdegaIntegratedProductModalProps) {
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const isEditMode = Boolean(editingProduct);

  const [activeEditTab, setActiveEditTab] = useState<EditModalTab>('info');
  const [draftProductId, setDraftProductId] = useState(() => generateDraftEntityId('prod'));
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    createInventoryIdempotencyKey('adg_prod'),
  );

  // Sessão local de categorias adicionadas inline para preservá-las em "Salvar e adicionar outro"
  const [sessionCategories, setSessionCategories] = useState<string[]>([]);
  const [creatingCategoryInline, setCreatingCategoryInline] = useState(false);
  const [newCategoryDraft, setNewCategoryDraft] = useState('');

  // Campos principais
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [saleUnitChoice, setSaleUnitChoice] = useState<string>('unidade');
  const [customSaleUnit, setCustomSaleUnit] = useState('');
  const [active, setActive] = useState(true);
  const [trackStock, setTrackStock] = useState(true);

  // Estoque inicial (exclusivo do modo criacao)
  const [initialStock, setInitialStock] = useState('');
  const [initialStockCountMode, setInitialStockCountMode] = useState<'base' | 'pack'>('base');
  const [initialStockPackFactor, setInitialStockPackFactor] = useState('12');
  const [initialStockPackLabel, setInitialStockPackLabel] = useState('Caixa');

  // Imagem
  const [imageUrl, setImageUrl] = useState('');
  const [imagePath, setImagePath] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);

  // Cigarros dual-pricing helper
  const [sellCigaretteByPackAlso, setSellCigaretteByPackAlso] = useState(false);
  const [cigarettePackagePrice, setCigarettePackagePrice] = useState('');
  const [cigaretteUnitsPerPackage, setCigaretteUnitsPerPackage] = useState('20');

  // Configuracoes avancadas & detalhes extras
  const [showAdvancedInCreate, setShowAdvancedInCreate] = useState(false);
  const [showExtraAdvancedDetails, setShowExtraAdvancedDetails] = useState(false);
  const [costPrice, setCostPrice] = useState('');
  const [revalueExistingStock, setRevalueExistingStock] = useState(false);
  const [brand, setBrand] = useState('');
  const [barcode, setBarcode] = useState('');
  const [barcodeScanHint, setBarcodeScanHint] = useState<string | null>(null);
  const [internalCode, setInternalCode] = useState('');
  const [volumeValue, setVolumeValue] = useState('');
  const [volumeUnit, setVolumeUnit] = useState('');
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');
  const [packageType, setPackageType] = useState<ProductPackageType>('individual');
  const [unitsPerPackage, setUnitsPerPackage] = useState('1');
  const [minStockQty, setMinStockQty] = useState('0');
  const [allowNegativeStock, setAllowNegativeStock] = useState(false);
  const [expiryDate, setExpiryDate] = useState('');

  // Conversao de embalagem opcional (Fardo/Caixa) & fornecedor
  const [sellByPackAlso, setSellByPackAlso] = useState(false);
  const [packagingLabel, setPackagingLabel] = useState('');
  const [packagingType, setPackagingType] = useState<string>('fardo');
  const [packagingFactor, setPackagingFactor] = useState('');
  const [packagingSalePrice, setPackagingSalePrice] = useState('');
  const [packagingIsDefaultPurchase, setPackagingIsDefaultPurchase] = useState(true);
  const [supplierId, setSupplierId] = useState('');

  // Ajuste rapido de estoque no modo Edicao (aba Estoque)
  const [adjustDirection, setAdjustDirection] = useState<'in' | 'out'>('in');
  const [adjustQty, setAdjustQty] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustingStock, setAdjustingStock] = useState(false);
  const [adjustFeedback, setAdjustFeedback] = useState<string | null>(null);

  // Feedback / submissao
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [inlineSuccess, setInlineSuccess] = useState<string | null>(null);
  const [savedCountInSession, setSavedCountInSession] = useState(0);

  const availableBrands = useMemo(
    () => collectTenantBrands(existingProducts),
    [existingProducts],
  );

  const categoryOptions = useMemo(() => {
    const merged: string[] = [];
    const seen = new Set<string>();
    const add = (raw?: string) => {
      const clean = (raw || '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      merged.push(clean);
    };
    selectableCategories.forEach(add);
    sessionCategories.forEach(add);
    add(category);
    return merged;
  }, [selectableCategories, sessionCategories, category]);

  const categoryChips = useMemo(
    () => buildAdegaCategoryChips(categoryOptions, category),
    [categoryOptions, category],
  );

  const currentBalance = useMemo(() => {
    if (!editingProduct) return null;
    return (
      inventoryBalances.find((b) => b.productId === editingProduct.id) ?? null
    );
  }, [editingProduct, inventoryBalances]);

  const productConversions = useMemo(() => {
    if (!editingProduct) return [];
    return packagingConversions.filter(
      (c) => c.productId === editingProduct.id && c.active,
    );
  }, [editingProduct, packagingConversions]);

  // Inicializa estado quando o modal abre ou muda editingProduct
  useEffect(() => {
    if (!open) return;
    setActiveEditTab('info');
    setErrorMessage(null);
    setInlineSuccess(null);
    setAdjustFeedback(null);
    setCreatingCategoryInline(false);
    setNewCategoryDraft('');

    if (editingProduct) {
      setDraftProductId(editingProduct.id);
      setIdempotencyKey(createInventoryIdempotencyKey('adg_edit'));
      setName(editingProduct.name);
      setCategory(editingProduct.category);
      setUnitPrice(String(editingProduct.unitPrice));
      const normUnit = normalizeSaleUnit(editingProduct.saleUnit);
      if ((DEFAULT_ADEGA_SALE_UNIT_CHOICES as readonly string[]).includes(normUnit)) {
        setSaleUnitChoice(normUnit);
        setCustomSaleUnit('');
      } else {
        setSaleUnitChoice('__custom__');
        setCustomSaleUnit(normUnit);
      }
      setActive(editingProduct.active);
      setTrackStock(editingProduct.trackStock !== false);
      setImageUrl(editingProduct.imageUrl || '');
      setImagePath(editingProduct.imagePath || '');
      setCostPrice(
        editingProduct.costPrice && editingProduct.costPrice > 0
          ? String(editingProduct.costPrice)
          : '',
      );
      setRevalueExistingStock(false);
      setBrand(editingProduct.brand || '');
      setBarcode(editingProduct.barcode || '');
      setInternalCode(editingProduct.internalCode || '');
      setVolumeValue(
        editingProduct.volumeValue !== null && editingProduct.volumeValue !== undefined
          ? String(editingProduct.volumeValue)
          : '',
      );
      setVolumeUnit(editingProduct.volumeUnit || '');
      setDescription(editingProduct.description || '');
      setNotes(editingProduct.notes || '');
      setPackageType(normalizePackageType(editingProduct.packageType));
      setUnitsPerPackage(String(Math.max(1, editingProduct.unitsPerPackage || 1)));

      const bal = inventoryBalances.find((b) => b.productId === editingProduct.id);
      setMinStockQty(bal ? String(bal.minStockQty) : '0');
      setAllowNegativeStock(Boolean(bal?.allowNegativeStock));
      setExpiryDate(editingProduct.expiryDate || '');

      const linkedConvs = packagingConversions.filter(
        (c) => c.productId === editingProduct.id && c.active,
      );
      const cigCarteira = linkedConvs.find(
        (c) =>
          c.packageType === 'carteira' ||
          c.packageLabel.trim().toLowerCase().includes('carteira'),
      );
      if (cigCarteira && cigCarteira.salePrice !== null && cigCarteira.salePrice !== undefined) {
        setSellCigaretteByPackAlso(true);
        setCigarettePackagePrice(String(cigCarteira.salePrice));
        setCigaretteUnitsPerPackage(String(Math.max(1, Math.round(cigCarteira.factorToBase))));
      } else {
        setSellCigaretteByPackAlso(false);
        setCigarettePackagePrice('');
        setCigaretteUnitsPerPackage('20');
      }

      const firstConv =
        linkedConvs.find((c) => c !== cigCarteira) ?? linkedConvs[0];
      if (firstConv && firstConv !== cigCarteira) {
        setSellByPackAlso(true);
        setPackagingLabel(firstConv.packageLabel);
        setPackagingType(firstConv.packageType || 'fardo');
        setPackagingFactor(String(firstConv.factorToBase));
        setPackagingSalePrice(
          firstConv.salePrice !== null && firstConv.salePrice !== undefined
            ? String(firstConv.salePrice)
            : '',
        );
        setPackagingIsDefaultPurchase(firstConv.isDefaultPurchase);
      } else {
        setSellByPackAlso(false);
        setPackagingLabel('');
        setPackagingType('fardo');
        setPackagingFactor('');
        setPackagingSalePrice('');
        setPackagingIsDefaultPurchase(true);
      }
      setShowExtraAdvancedDetails(false);
      setBarcodeScanHint(null);

      const prefLink =
        productSuppliers.find(
          (ps) => ps.productId === editingProduct.id && ps.isPreferred,
        ) ?? productSuppliers.find((ps) => ps.productId === editingProduct.id);
      setSupplierId(prefLink?.supplierId || '');
      setInitialStock('');
      setInitialStockCountMode('base');
    } else {
      setDraftProductId(generateDraftEntityId('prod'));
      setIdempotencyKey(createInventoryIdempotencyKey('adg_prod'));
      setSavedCountInSession(0);
      setName('');
      const fallbackCat =
        (initialCategory || '').trim() ||
        selectableCategories[0] ||
        'Cervejas';
      setCategory(fallbackCat);
      setUnitPrice('');
      setSaleUnitChoice('unidade');
      setCustomSaleUnit('');
      setActive(true);
      setTrackStock(true);
      setInitialStock('');
      setInitialStockCountMode('base');
      setInitialStockPackFactor('12');
      setInitialStockPackLabel('Caixa');
      setImageUrl('');
      setImagePath('');
      setSellCigaretteByPackAlso(false);
      setCigarettePackagePrice('');
      setCigaretteUnitsPerPackage('20');
      setShowAdvancedInCreate(false);
      setShowExtraAdvancedDetails(false);
      setBarcodeScanHint(null);
      setCostPrice('');
      setRevalueExistingStock(false);
      setBrand('');
      setBarcode('');
      setInternalCode('');
      setVolumeValue('');
      setVolumeUnit('');
      setDescription('');
      setNotes('');
      setPackageType('individual');
      setUnitsPerPackage('1');
      setMinStockQty('0');
      setAllowNegativeStock(false);
      setExpiryDate('');
      setSellByPackAlso(false);
      setPackagingLabel('');
      setPackagingType('fardo');
      setPackagingFactor('');
      setPackagingSalePrice('');
      setPackagingIsDefaultPurchase(true);
      setSupplierId('');
    }
  }, [
    open,
    editingProduct,
    initialCategory,
    selectableCategories,
    inventoryBalances,
    packagingConversions,
    productSuppliers,
  ]);

  // Escape to close
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const effectiveSaleUnit: ProductSaleUnit =
    saleUnitChoice === '__custom__'
      ? normalizeSaleUnit(customSaleUnit || 'unidade')
      : normalizeSaleUnit(saleUnitChoice);

  const normalizedCatNorm = category
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase();
  const isCigaretteCategory = normalizedCatNorm === 'cigarros';
  const showCigaretteDualHelper =
    isCigaretteCategory && effectiveSaleUnit === 'unidade';
  const showBeveragePackHelper =
    !showCigaretteDualHelper &&
    (effectiveSaleUnit === 'unidade' ||
      effectiveSaleUnit === 'lata' ||
      effectiveSaleUnit === 'garrafa' ||
      effectiveSaleUnit === 'long_neck');

  const activeVolumePresetId =
    ADEGA_VOLUME_PRESETS.find(
      (preset) =>
        preset.volumeValue === volumeValue.trim() &&
        preset.volumeUnit === volumeUnit.trim().toLowerCase(),
    )?.id ?? null;

  const parsedPricePreview = parseLocaleDecimalInput(unitPrice);
  const parsedCostPreview = costPrice.trim()
    ? parseLocaleDecimalInput(costPrice)
    : 0;
  const financialsPreview = calculateProductFinancials({
    unitPrice: Number.isFinite(parsedPricePreview) ? parsedPricePreview : 0,
    costPrice: Number.isFinite(parsedCostPreview) ? parsedCostPreview : 0,
  });

  const normalizedBarcodePreview = normalizeBarcodeInput(barcode);
  const hasInvalidBarcodePreview =
    normalizedBarcodePreview !== null &&
    !isValidBarcodeFormat(normalizedBarcodePreview);
  const duplicateBarcodeProd =
    normalizedBarcodePreview && !hasInvalidBarcodePreview
      ? findProductByBarcode(
          existingProducts,
          normalizedBarcodePreview,
          editingProduct?.id,
        )
      : undefined;

  const parsedInitStockQty = initialStock.trim()
    ? parseLocaleDecimalInput(initialStock)
    : 0;
  const parsedPackFactor = initialStockPackFactor.trim()
    ? parseLocaleDecimalInput(initialStockPackFactor)
    : 1;
  const effectiveInitialFactor =
    initialStockCountMode === 'pack' &&
    Number.isFinite(parsedPackFactor) &&
    parsedPackFactor > 0
      ? roundQty(parsedPackFactor)
      : 1;
  const effectiveInitialBaseQty =
    Number.isFinite(parsedInitStockQty) && parsedInitStockQty > 0
      ? roundQty(parsedInitStockQty * effectiveInitialFactor)
      : 0;

  function confirmInlineCategory() {
    const clean = newCategoryDraft.trim().slice(0, 60);
    if (!clean) return;
    setSessionCategories((prev) =>
      prev.some((c) => c.toLowerCase() === clean.toLowerCase())
        ? prev
        : [...prev, clean],
    );
    setCategory(clean);
    setNewCategoryDraft('');
    setCreatingCategoryInline(false);
    setErrorMessage(null);
  }

  function resetFieldsForNextProduct(preservedCategory: string) {
    setSessionCategories((prev) =>
      prev.some((c) => c.toLowerCase() === preservedCategory.toLowerCase())
        ? prev
        : [...prev, preservedCategory],
    );
    setCategory(preservedCategory);
    setDraftProductId(generateDraftEntityId('prod'));
    setIdempotencyKey(createInventoryIdempotencyKey('adg_prod'));
    setName('');
    setUnitPrice('');
    setInitialStock('');
    setInitialStockCountMode('base');
    setImageUrl('');
    setImagePath('');
    setCostPrice('');
    setBrand('');
    setBarcode('');
    setBarcodeScanHint(null);
    setInternalCode('');
    setVolumeValue('');
    setVolumeUnit('');
    setDescription('');
    setNotes('');
    setPackageType('individual');
    setUnitsPerPackage('1');
    setMinStockQty('0');
    setAllowNegativeStock(false);
    setExpiryDate('');
    setSellCigaretteByPackAlso(false);
    setCigarettePackagePrice('');
    setCigaretteUnitsPerPackage('20');
    setSellByPackAlso(false);
    setPackagingLabel('');
    setPackagingFactor('');
    setPackagingSalePrice('');
    setSupplierId('');
    setErrorMessage(null);
    window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 40);
  }

  function buildPayload(): AdegaIntegratedProductInput {
    const cleanName = name.trim().slice(0, 80);
    if (!cleanName) {
      throw new Error('Informe o nome do produto.');
    }
    const cleanCategory = (
      creatingCategoryInline && newCategoryDraft.trim()
        ? newCategoryDraft.trim()
        : category.trim()
    ).slice(0, 60);
    if (!cleanCategory) {
      throw new Error('Selecione ou crie uma categoria para o produto.');
    }

    const parsedUnitPrice = parseLocaleDecimalInput(unitPrice);
    if (!Number.isFinite(parsedUnitPrice) || parsedUnitPrice < 0) {
      throw new Error('Informe um preço de venda válido (R$).');
    }

    if (saleUnitChoice === '__custom__' && !customSaleUnit.trim()) {
      throw new Error('Informe o nome da unidade de venda personalizada.');
    }

    const parsedCost = costPrice.trim() ? parseLocaleDecimalInput(costPrice) : 0;
    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      throw new Error('Informe um custo unitário válido (ou deixe em branco).');
    }

    const cleanBarcode = normalizeBarcodeInput(barcode);
    if (cleanBarcode !== null) {
      if (!isValidBarcodeFormat(cleanBarcode)) {
        throw new Error('Código de barras inválido. Use de 8 a 14 dígitos numéricos.');
      }
      if (duplicateBarcodeProd) {
        throw new Error(
          `Este código de barras já está cadastrado em "${duplicateBarcodeProd.name}".`,
        );
      }
    }

    let parsedVolVal: number | null = null;
    let parsedVolUnit: ProductVolumeUnit | null = null;
    if (volumeValue.trim() || volumeUnit.trim()) {
      if (!volumeValue.trim() || !volumeUnit.trim()) {
        throw new Error('Informe o volume junto com a unidade (ml, L, g, kg ou un).');
      }
      const v = parseLocaleDecimalInput(volumeValue);
      if (!Number.isFinite(v) || v <= 0) {
        throw new Error('O volume/conteúdo deve ser maior que zero.');
      }
      parsedVolVal = Number(v.toFixed(3));
      parsedVolUnit = volumeUnit.trim().toLowerCase() as ProductVolumeUnit;
    }

    const cleanExpiry = expiryDate.trim()
      ? normalizeExpiryDateInput(expiryDate)
      : null;
    if (expiryDate.trim() && !cleanExpiry) {
      throw new Error('Informe uma data de validade válida (AAAA-MM-DD).');
    }

    const parsedMinStock = minStockQty.trim()
      ? parseLocaleDecimalInput(minStockQty)
      : 0;
    if (!Number.isFinite(parsedMinStock) || parsedMinStock < 0) {
      throw new Error('O estoque mínimo deve ser maior ou igual a zero.');
    }

    const parsedUnitsPerPkg = unitsPerPackage.trim()
      ? Number(unitsPerPackage.trim())
      : 1;
    if (!Number.isInteger(parsedUnitsPerPkg) || parsedUnitsPerPkg < 1) {
      throw new Error('Unidades por embalagem deve ser um inteiro maior ou igual a 1.');
    }

    // Estoque inicial apenas na criacao quando trackStock = true
    let initStockPayload: number | null = null;
    let initFactorPayload = 1;
    let initUnitLabelPayload: string | null = null;
    if (!isEditMode && trackStock) {
      if (initialStock.trim()) {
        const parsedInit = parseLocaleDecimalInput(initialStock);
        if (!Number.isFinite(parsedInit) || parsedInit < 0) {
          throw new Error('O estoque inicial deve ser maior ou igual a zero.');
        }
        initStockPayload = parsedInit;
      } else {
        initStockPayload = 0;
      }
      if (initialStockCountMode === 'pack') {
        const factor = parseLocaleDecimalInput(initialStockPackFactor);
        if (!Number.isFinite(factor) || factor <= 0) {
          throw new Error('Informe quantas unidades vêm em cada caixa/fardo.');
        }
        initFactorPayload = roundQty(factor);
        initUnitLabelPayload =
          initialStockPackLabel.trim() || `Caixa c/ ${initFactorPayload}`;
      } else {
        initFactorPayload = 1;
        initUnitLabelPayload = effectiveSaleUnit;
      }
    }

    // Conversao de embalagem opcional (prioriza helper de Cigarros se preenchido)
    let pkgLabelOut: string | null = null;
    let pkgTypeOut: ProductSaleUnit | null = null;
    let pkgFactorOut: number | null = null;
    let pkgSalePriceOut: number | null = null;

    if (showCigaretteDualHelper && sellCigaretteByPackAlso) {
      const cigPrice = parseLocaleDecimalInput(cigarettePackagePrice);
      const cigUnits = Number(cigaretteUnitsPerPackage.trim() || '20');
      if (!Number.isFinite(cigPrice) || cigPrice <= 0) {
        throw new Error('Informe um preço válido para a carteira fechada.');
      }
      if (!Number.isInteger(cigUnits) || cigUnits < 2) {
        throw new Error('Informe quantos cigarros vêm na carteira (mínimo 2).');
      }
      pkgLabelOut = `Carteira c/ ${cigUnits}`;
      pkgTypeOut = 'carteira';
      pkgFactorOut = cigUnits;
      pkgSalePriceOut = cigPrice;
    } else if (packagingLabel.trim() || packagingFactor.trim()) {
      const pFactor = parseLocaleDecimalInput(packagingFactor);
      if (!packagingLabel.trim()) {
        throw new Error('Informe o rótulo da embalagem adicional (ex.: Caixa c/ 12).');
      }
      if (!Number.isFinite(pFactor) || pFactor <= 0) {
        throw new Error('Informe o fator de conversão da embalagem (> 0).');
      }
      let pSalePrice: number | null = null;
      if (packagingSalePrice.trim()) {
        const parsedPkgSale = parseLocaleDecimalInput(packagingSalePrice);
        if (!Number.isFinite(parsedPkgSale) || parsedPkgSale < 0) {
          throw new Error('Informe um preço de venda válido para a embalagem.');
        }
        pSalePrice = parsedPkgSale;
      }
      pkgLabelOut = packagingLabel.trim().slice(0, 60);
      pkgTypeOut = normalizeSaleUnit(packagingType || 'pacote');
      pkgFactorOut = roundQty(pFactor);
      pkgSalePriceOut = pSalePrice;
    }

    return {
      productId: editingProduct?.id ?? null,
      name: cleanName,
      category: cleanCategory,
      unitPrice: parsedUnitPrice,
      costPrice: parsedCost,
      revalueExistingStock: isEditMode && revalueExistingStock,
      saleUnit: effectiveSaleUnit,
      packageType,
      unitsPerPackage: parsedUnitsPerPkg,
      active,
      trackStock,
      description: description.trim(),
      brand: brand.trim(),
      barcode: cleanBarcode,
      internalCode: internalCode.trim() || null,
      volumeValue: parsedVolVal,
      volumeUnit: parsedVolUnit,
      expiryDate: cleanExpiry,
      notes: notes.trim(),
      imageUrl: imageUrl.trim(),
      imagePath: imagePath.trim(),
      ...(isEditMode
        ? {}
        : {
            initialStock: initStockPayload,
            initialStockUnitFactor: initFactorPayload,
            initialStockUnitLabel: initUnitLabelPayload,
          }),
      minStockQty: roundQty(parsedMinStock),
      allowNegativeStock,
      packagingLabel: pkgLabelOut,
      packagingType: pkgTypeOut,
      packagingFactor: pkgFactorOut,
      packagingSalePrice: pkgSalePriceOut,
      packagingIsDefaultPurchase,
      supplierId: supplierId || null,
      idempotencyKey,
    };
  }

  async function handleSubmitAction(mode: 'finish' | 'add_another') {
    if (saving || uploadingImage) return;
    setErrorMessage(null);
    setInlineSuccess(null);

    let payload: AdegaIntegratedProductInput;
    try {
      payload = buildPayload();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Revise os dados informados.');
      return;
    }

    setSaving(true);
    try {
      const result = await onSaveIntegratedProduct(payload);
      await onAfterSave?.();

      if (mode === 'add_another' && !isEditMode) {
        const nextCount = savedCountInSession + 1;
        setSavedCountInSession(nextCount);
        const stockText = !result.trackStock
          ? 'sem controle de estoque'
          : result.initialStockApplied > 0
            ? `${formatStockQty(result.initialStockApplied, formatSaleUnitLabel(payload.saleUnit))} no estoque`
            : 'saldo inicial 0';
        setInlineSuccess(
          `"${payload.name}" salvo em ${payload.category} (${stockText}). Cadastre o próximo item abaixo.`,
        );
        resetFieldsForNextProduct(payload.category);
      } else {
        onClose();
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Não foi possível salvar o produto.',
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickStockAdjust() {
    if (!editingProduct || !onRecordInventoryMovement || adjustingStock) return;
    setAdjustFeedback(null);
    setErrorMessage(null);

    const parsedQty = parseLocaleDecimalInput(adjustQty);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      setErrorMessage('Informe uma quantidade maior que zero para ajustar o estoque.');
      return;
    }

    setAdjustingStock(true);
    try {
      const res = await onRecordInventoryMovement({
        productId: editingProduct.id,
        movementType: adjustDirection === 'in' ? 'adjustment_in' : 'adjustment_out',
        inputQuantity: roundQty(parsedQty),
        inputUnit: formatSaleUnitLabel(effectiveSaleUnit),
        conversionFactor: 1,
        reason:
          adjustReason.trim() ||
          (adjustDirection === 'in'
            ? 'Ajuste rápido de entrada na edição do produto'
            : 'Ajuste rápido de saída na edição do produto'),
        idempotencyKey: createInventoryIdempotencyKey('ed_adj'),
        allowNegativeOverride: allowNegativeStock,
      });
      setAdjustQty('');
      setAdjustReason('');
      setAdjustFeedback(
        `Saldo atualizado para ${formatStockQty(res.newBalance, formatSaleUnitLabel(effectiveSaleUnit))}.`,
      );
      await onAfterSave?.();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Não foi possível ajustar o saldo.',
      );
    } finally {
      setAdjustingStock(false);
    }
  }

  async function handleBarcodeFocusHint() {
    setBarcodeScanHint(null);
    const barcodeInput = document.getElementById('adega-adv-barcode');
    barcodeInput?.focus();
    const hasNativeDetector =
      typeof window !== 'undefined' && 'BarcodeDetector' in window;
    if (!hasNativeDetector) {
      setBarcodeScanHint(
        'Leitor USB/Bluetooth preenche aqui automaticamente, ou digite os 8 a 14 dígitos.',
      );
      return;
    }
    setBarcodeScanHint(
      'Aponte o leitor USB/Bluetooth ou informe os 8 a 14 dígitos do código EAN.',
    );
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isEditMode ? `Editar ${editingProduct?.name}` : 'Novo produto da adega'}
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
      className="fixed inset-0 z-50 bg-[#172033]/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="mgw-app-theme w-full max-w-2xl max-h-[94vh] border border-[#E8EAF0] rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col overflow-hidden">
        {/* Header */}
        <header className="px-5 py-4 border-b border-[#E8EAF0] flex items-start justify-between gap-3 shrink-0 bg-white">
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-extrabold text-[#172033] truncate">
              {isEditMode
                ? `Editar · ${editingProduct?.name}`
                : 'Cadastrar Produto'}
            </h2>
            <p className="text-xs text-[#778094] mt-0.5">
              {isEditMode
                ? 'Atualize dados de venda, estoque e configurações sem zerar seu saldo.'
                : 'Um único cadastro alimenta o Catálogo, o Cardápio Digital e o Estoque Profissional.'}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Fechar janela de produto"
            className="w-9 h-9 rounded-xl border border-[#E8EAF0] hover:border-[#D1D5DB] flex items-center justify-center text-[#778094] hover:text-[#172033] cursor-pointer shrink-0 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        {/* Edit Mode Tabs */}
        {isEditMode && (
          <nav
            aria-label="Abas de edição do produto"
            className="px-5 pt-2.5 border-b border-[#E8EAF0] bg-[#F7F8FC] flex items-center gap-1.5 overflow-x-auto shrink-0"
          >
            {(
              [
                { id: 'info', label: 'Informações do produto', icon: Package },
                { id: 'stock', label: 'Estoque', icon: Boxes },
                { id: 'advanced', label: 'Informações avançadas', icon: SlidersHorizontal },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isCurrent = activeEditTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveEditTab(tab.id)}
                  className={`min-h-[40px] px-3.5 py-2 text-xs font-bold inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                    isCurrent
                      ? 'border-[#F5B900] text-[#172033] bg-white rounded-t-xl'
                      : 'border-transparent text-[#778094] hover:text-[#172033]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
        )}

        {/* Body */}
        <form
          id="adega-integrated-product-form"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSubmitAction('finish');
          }}
          className="flex-1 overflow-y-auto bg-white px-5 py-4 space-y-4"
        >
          {inlineSuccess && (
            <div
              role="status"
              className="p-3 rounded-xl bg-[#ECFDF5] border border-[#BBE8D3] text-xs text-[#138653] flex items-start gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{inlineSuccess}</p>
                {savedCountInSession > 0 && (
                  <p className="text-[11px] opacity-90 mt-0.5">
                    {savedCountInSession} {savedCountInSession === 1 ? 'produto cadastrado' : 'produtos cadastrados'} nesta sequência.
                  </p>
                )}
              </div>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C] flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* ==================== INFO SECTION (CREATE OR EDIT TAB 1) ==================== */}
          {(!isEditMode || activeEditTab === 'info') && (
            <div className="space-y-4">
              {/* Categoria com atalhos rapidos + criacao inline */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="adega-prod-category"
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
                      placeholder="Ex.: Destilados, Cervejas, Gelo & Carvão..."
                      aria-label="Nome da nova categoria"
                      className="mgw-input flex-1"
                    />
                    <button
                      type="button"
                      onClick={confirmInlineCategory}
                      className="mgw-btn-secondary min-h-[42px] px-3.5 text-xs font-bold cursor-pointer shrink-0"
                    >
                      Usar
                    </button>
                  </div>
                ) : (
                  <>
                    <select
                      id="adega-prod-category"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="mgw-input"
                    >
                      {categoryOptions.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>

                    {categoryChips.length > 1 && (
                      <div
                        role="group"
                        aria-label="Atalhos de categoria"
                        className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
                      >
                        {categoryChips.map((chip) => {
                          const isSelected =
                            chip.trim().toLowerCase() ===
                            category.trim().toLowerCase();
                          return (
                            <button
                              key={chip}
                              type="button"
                              onClick={() => setCategory(chip)}
                              className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-[#FFFBEB] border-[#F5B900] text-[#172033]'
                                  : 'bg-[#F7F8FC] border-[#E8EAF0] text-[#4B5563] hover:border-[#D5D9E4] hover:text-[#172033]'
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

              {/* Nome do produto + Volume rapido de adega */}
              <div className="space-y-2">
                <label
                  htmlFor="adega-prod-name"
                  className="block text-xs font-semibold text-[#172033]"
                >
                  Nome do produto *
                </label>
                <input
                  ref={nameInputRef}
                  id="adega-prod-name"
                  type="text"
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex.: Gin Rocks 1L, Heineken Long Neck, Gelo 5kg"
                  className="mgw-input"
                />

                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 pt-0.5">
                  <span className="text-[11px] font-medium text-[#778094] shrink-0">
                    Volume:
                  </span>
                  {ADEGA_VOLUME_PRESETS.map((preset) => {
                    const isSelected = activeVolumePresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          if (isSelected) {
                            setVolumeValue('');
                            setVolumeUnit('');
                          } else {
                            setVolumeValue(preset.volumeValue);
                            setVolumeUnit(preset.volumeUnit);
                          }
                        }}
                        className={`min-h-[30px] px-2.5 py-1 rounded-lg text-[11px] font-semibold font-mono tabular-nums border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#FFFBEB] border-[#F5B900] text-[#172033]'
                            : 'bg-white border-[#E8EAF0] text-[#4B5563] hover:border-[#D5D9E4] hover:text-[#172033]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Preco de venda + Custo unitario + Margem ao vivo */}
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="adega-prod-price"
                      className="block text-xs font-semibold text-[#172033]"
                    >
                      Preço de venda (R$) *
                    </label>
                    <input
                      id="adega-prod-price"
                      type="text"
                      inputMode="decimal"
                      required
                      value={unitPrice}
                      onChange={(e) => setUnitPrice(e.target.value)}
                      placeholder="Ex.: 45,00"
                      className="mgw-input font-mono tabular-nums"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="adega-prod-cost"
                      className="block text-xs font-semibold text-[#172033]"
                    >
                      Custo unitário (R$)
                    </label>
                    <input
                      id="adega-prod-cost"
                      type="text"
                      inputMode="decimal"
                      value={costPrice}
                      onChange={(e) => setCostPrice(e.target.value)}
                      placeholder="Ex.: 28,00"
                      className="mgw-input font-mono tabular-nums"
                    />
                  </div>
                </div>

                {financialsPreview.hasValidCost && (
                  <div className="rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                    <span className="text-[#778094]">
                      Lucro unitário:{' '}
                      <strong
                        className={
                          (financialsPreview.grossProfitPerUnit ?? 0) >= 0
                            ? 'text-[#16A36A]'
                            : 'text-[#E35D62]'
                        }
                      >
                        {formatCurrencyBRL(financialsPreview.grossProfitPerUnit ?? 0)}
                      </strong>
                    </span>
                    {financialsPreview.marginPercent !== null && (
                      <span className="text-[#172033] font-bold">
                        Margem: {financialsPreview.marginPercent.toFixed(1)}%
                      </span>
                    )}
                  </div>
                )}

                {isEditMode && (
                  <label className="flex items-start gap-2 rounded-xl border border-[#F0D98A] bg-[#FFF9E8] p-3 text-xs text-[#72510A] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={revalueExistingStock}
                      onChange={(e) => setRevalueExistingStock(e.target.checked)}
                      className="mt-0.5 accent-[#F5B900]"
                    />
                    <span>
                      <strong className="block">Reavaliar o estoque atual pelo novo custo</strong>
                      Atualiza o custo médio de todo o saldo disponível sem alterar a quantidade nem o histórico.
                    </span>
                  </label>
                )}
              </div>

              {/* Unidade de venda */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="adega-prod-sale-unit"
                    className="block text-xs font-semibold text-[#172033]"
                  >
                    Unidade de venda
                  </label>
                  <select
                    id="adega-prod-sale-unit"
                    value={saleUnitChoice}
                    onChange={(e) => setSaleUnitChoice(e.target.value)}
                    className="mgw-input"
                  >
                    {DEFAULT_ADEGA_SALE_UNIT_CHOICES.map((u) => (
                      <option key={u} value={u}>
                        {PRODUCT_SALE_UNIT_LABELS[u]}
                      </option>
                    ))}
                    <option value="__custom__">Outra unidade...</option>
                  </select>
                </div>

                {saleUnitChoice === '__custom__' ? (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="adega-prod-custom-unit"
                      className="block text-xs font-semibold text-[#172033]"
                    >
                      Unidade personalizada
                    </label>
                    <input
                      id="adega-prod-custom-unit"
                      type="text"
                      maxLength={40}
                      value={customSaleUnit}
                      onChange={(e) => setCustomSaleUnit(e.target.value)}
                      placeholder="Ex.: Dose, Balde, Engradado"
                      className="mgw-input"
                    />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <label
                      htmlFor="adega-prod-brand"
                      className="block text-xs font-semibold text-[#172033]"
                    >
                      Marca (opcional)
                    </label>
                    <input
                      id="adega-prod-brand"
                      type="text"
                      list="adega-brand-datalist"
                      maxLength={80}
                      value={brand}
                      onChange={(e) => setBrand(e.target.value)}
                      placeholder="Ex.: Heineken, Rocks, Red Bull"
                      className="mgw-input"
                    />
                  </div>
                )}
              </div>

              {saleUnitChoice === '__custom__' && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="adega-prod-brand-custom"
                    className="block text-xs font-semibold text-[#172033]"
                  >
                    Marca (opcional)
                  </label>
                  <input
                    id="adega-prod-brand-custom"
                    type="text"
                    list="adega-brand-datalist"
                    maxLength={80}
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="Ex.: Heineken, Rocks, Red Bull"
                    className="mgw-input"
                  />
                </div>
              )}

              {/* Helper Cigarros (Unidade + Carteira opcional) */}
              {showCigaretteDualHelper && (
                <div className="rounded-xl bg-[#FFFBEB]/65 border border-[#F5B900]/40 p-3.5 space-y-3">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sellCigaretteByPackAlso}
                      onChange={(e) => setSellCigaretteByPackAlso(e.target.checked)}
                      className="mt-0.5 accent-[#F5B900]"
                    />
                    <span className="text-xs text-[#172033]">
                      <strong className="block font-bold">
                        Vender também por carteira fechada?
                      </strong>
                      <span className="text-[11px] text-[#778094]">
                        O cliente escolhe no Cardápio Digital ou PDV entre unidade avulsa ou carteira fechada com preço próprio.
                      </span>
                    </span>
                  </label>

                  {sellCigaretteByPackAlso && (
                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <div className="space-y-1">
                        <label
                          htmlFor="adega-cig-pack-price"
                          className="block text-[11px] font-semibold text-[#172033]"
                        >
                          Preço da carteira (R$)
                        </label>
                        <input
                          id="adega-cig-pack-price"
                          type="text"
                          inputMode="decimal"
                          value={cigarettePackagePrice}
                          onChange={(e) => setCigarettePackagePrice(e.target.value)}
                          placeholder="Ex.: 14,00"
                          className="mgw-input font-mono tabular-nums text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor="adega-cig-pack-units"
                          className="block text-[11px] font-semibold text-[#172033]"
                        >
                          Unidades por carteira
                        </label>
                        <input
                          id="adega-cig-pack-units"
                          type="number"
                          min={2}
                          max={200}
                          value={cigaretteUnitsPerPackage}
                          onChange={(e) => setCigaretteUnitsPerPackage(e.target.value)}
                          className="mgw-input font-mono tabular-nums text-xs"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Helper rapido Fardo / Caixa para bebidas */}
              {showBeveragePackHelper && (
                <div className="rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] p-3.5 space-y-3">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sellByPackAlso}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setSellByPackAlso(checked);
                        if (checked) {
                          if (!packagingFactor.trim() && !packagingLabel.trim()) {
                            const defaults = buildDualPackDefaults(12);
                            setPackagingLabel(defaults.label);
                            setPackagingType(defaults.packageType);
                            setPackagingFactor('12');
                          }
                        } else {
                          setPackagingLabel('');
                          setPackagingFactor('');
                          setPackagingSalePrice('');
                        }
                      }}
                      className="mt-0.5 w-4 h-4 accent-[#F5B900]"
                    />
                    <span className="text-xs text-[#172033]">
                      <strong className="block font-bold">
                        Também vender por fardo ou caixa fechada?
                      </strong>
                      <span className="text-[11px] text-[#778094]">
                        Opcional — cria a opção fechada (ex.: Fardo c/ 12) com baixa automática no mesmo estoque.
                      </span>
                    </span>
                  </label>

                  {sellByPackAlso && (
                    <div className="space-y-2.5 pt-1 border-t border-[#E8EAF0]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-medium text-[#778094]">
                          Tamanho:
                        </span>
                        {ADEGA_PACK_SIZE_PRESETS.map((size) => {
                          const activeSize =
                            Math.round(parseLocaleDecimalInput(packagingFactor)) === size;
                          return (
                            <button
                              key={size}
                              type="button"
                              onClick={() => {
                                const defaults = buildDualPackDefaults(size);
                                setPackagingFactor(String(size));
                                setPackagingLabel(defaults.label);
                                setPackagingType(defaults.packageType);
                              }}
                              className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold font-mono tabular-nums border cursor-pointer transition-colors ${
                                activeSize
                                  ? 'bg-[#FFFBEB] border-[#F5B900] text-[#172033]'
                                  : 'bg-white border-[#E8EAF0] text-[#4B5563] hover:border-[#D5D9E4]'
                              }`}
                            >
                              {size}x
                            </button>
                          );
                        })}
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                        <div className="space-y-1 col-span-2 sm:col-span-1">
                          <label
                            htmlFor="adega-pack-label"
                            className="block text-[11px] font-semibold text-[#172033]"
                          >
                            Nome da embalagem
                          </label>
                          <input
                            id="adega-pack-label"
                            type="text"
                            maxLength={60}
                            value={packagingLabel}
                            onChange={(e) => setPackagingLabel(e.target.value)}
                            placeholder="Ex.: Fardo c/ 12"
                            className="mgw-input text-xs"
                          />
                        </div>
                        <div className="space-y-1">
                          <label
                            htmlFor="adega-pack-factor"
                            className="block text-[11px] font-semibold text-[#172033]"
                          >
                            Qtd dentro
                          </label>
                          <input
                            id="adega-pack-factor"
                            type="text"
                            inputMode="decimal"
                            value={packagingFactor}
                            onChange={(e) => setPackagingFactor(e.target.value)}
                            placeholder="12"
                            className="mgw-input font-mono tabular-nums text-xs"
                          />
                        </div>
                        <div className="space-y-1">
                          <label
                            htmlFor="adega-pack-sale-price"
                            className="block text-[11px] font-semibold text-[#172033]"
                          >
                            Preço fechado (R$)
                          </label>
                          <input
                            id="adega-pack-sale-price"
                            type="text"
                            inputMode="decimal"
                            value={packagingSalePrice}
                            onChange={(e) => setPackagingSalePrice(e.target.value)}
                            placeholder="Opcional"
                            className="mgw-input font-mono tabular-nums text-xs"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Controle de Estoque + Quantidade inicial (SOMENTE MODO CRIACAO) */}
              {!isEditMode && (
                <div className="rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-[#172033]">
                        Controlar estoque deste produto
                      </p>
                      <p className="text-[11px] text-[#778094] mt-0.5">
                        {trackStock
                          ? 'Baixa automática nas vendas, combos e pedidos do cardápio.'
                          : 'Disponível para venda sem exigir saldo nem gerar baixa.'}
                      </p>
                    </div>
                    <label className="inline-flex items-center gap-2 cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={trackStock}
                        onChange={(e) => setTrackStock(e.target.checked)}
                        aria-label="Controlar estoque"
                        className="w-4 h-4 accent-[#F5B900]"
                      />
                      <span className="text-xs font-semibold text-[#172033]">
                        {trackStock ? 'Ativo' : 'Sem controle'}
                      </span>
                    </label>
                  </div>

                  {trackStock && (
                    <div className="space-y-3 pt-2.5 border-t border-[#E8EAF0]">
                      {/* Modo da contagem inicial */}
                      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white border border-[#E8EAF0]">
                        <button
                          type="button"
                          onClick={() => setInitialStockCountMode('base')}
                          className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                            initialStockCountMode === 'base'
                              ? 'bg-[#FFFBEB] text-[#172033] border border-[#F5B900]'
                              : 'text-[#778094] hover:text-[#172033] border border-transparent'
                          }`}
                        >
                          {formatSaleUnitLabel(effectiveSaleUnit)} (1x)
                        </button>
                        <button
                          type="button"
                          onClick={() => setInitialStockCountMode('pack')}
                          className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                            initialStockCountMode === 'pack'
                              ? 'bg-[#FFFBEB] text-[#172033] border border-[#F5B900]'
                              : 'text-[#778094] hover:text-[#172033] border border-transparent'
                          }`}
                        >
                          Caixa / Fardo
                        </button>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
                        <div className="flex-1 space-y-1">
                          <label
                            htmlFor="adega-prod-initial-stock"
                            className="block text-xs font-semibold text-[#172033]"
                          >
                            {initialStockCountMode === 'pack'
                              ? 'Quantas caixas / fardos no estoque?'
                              : 'Estoque inicial atual'}
                          </label>
                          <input
                            id="adega-prod-initial-stock"
                            type="text"
                            inputMode="decimal"
                            value={initialStock}
                            onChange={(e) => setInitialStock(e.target.value)}
                            placeholder="0"
                            className="mgw-input font-mono tabular-nums"
                          />
                        </div>

                        {initialStockCountMode === 'base' && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            {ADEGA_STOCK_QUICK_INCREMENTS.map((delta) => (
                              <button
                                key={delta}
                                type="button"
                                onClick={() =>
                                  setInitialStock((prev) =>
                                    incrementInitialStockDraft(prev, delta),
                                  )
                                }
                                className="min-h-[40px] px-3 rounded-xl bg-white border border-[#E8EAF0] hover:border-[#F5B900] text-xs font-bold font-mono tabular-nums text-[#172033] cursor-pointer transition-colors"
                              >
                                +{delta}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {initialStockCountMode === 'pack' && (
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-medium text-[#778094]">
                              Unidades por caixa/fardo:
                            </span>
                            {ADEGA_PACK_SIZE_PRESETS.map((size) => {
                              const isCurrent =
                                Math.round(
                                  parseLocaleDecimalInput(initialStockPackFactor),
                                ) === size;
                              return (
                                <button
                                  key={size}
                                  type="button"
                                  onClick={() => {
                                    setInitialStockPackFactor(String(size));
                                    setInitialStockPackLabel(
                                      size >= 15 ? 'Caixa' : 'Fardo',
                                    );
                                  }}
                                  className={`min-h-[32px] px-2.5 rounded-lg text-xs font-bold font-mono tabular-nums border cursor-pointer transition-colors ${
                                    isCurrent
                                      ? 'bg-[#FFFBEB] border-[#F5B900] text-[#172033]'
                                      : 'bg-white border-[#E8EAF0] text-[#4B5563] hover:border-[#D5D9E4]'
                                  }`}
                                >
                                  {size}x
                                </button>
                              );
                            })}
                          </div>

                          <div className="grid grid-cols-2 gap-2.5">
                            <div className="space-y-1">
                              <label
                                htmlFor="adega-init-pack-label"
                                className="block text-[11px] font-semibold text-[#172033]"
                              >
                                Embalagem
                              </label>
                              <input
                                id="adega-init-pack-label"
                                type="text"
                                maxLength={40}
                                value={initialStockPackLabel}
                                onChange={(e) => setInitialStockPackLabel(e.target.value)}
                                placeholder="Ex.: Caixa, Fardo"
                                className="mgw-input text-xs"
                              />
                            </div>
                            <div className="space-y-1">
                              <label
                                htmlFor="adega-init-pack-factor"
                                className="block text-[11px] font-semibold text-[#172033]"
                              >
                                Qtd por caixa
                              </label>
                              <input
                                id="adega-init-pack-factor"
                                type="text"
                                inputMode="decimal"
                                value={initialStockPackFactor}
                                onChange={(e) => setInitialStockPackFactor(e.target.value)}
                                className="mgw-input font-mono tabular-nums text-xs"
                              />
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#778094]">
                        <span className="inline-flex items-center gap-1">
                          <Info className="w-3.5 h-3.5 text-[#3478E5] shrink-0" aria-hidden="true" />
                          Lança apenas saldo inicial (não cria despesa).
                        </span>
                        {effectiveInitialBaseQty > 0 && (
                          <span className="font-mono font-bold text-[#172033] tabular-nums">
                            Entrada: {formatStockQty(effectiveInitialBaseQty, formatSaleUnitLabel(effectiveSaleUnit))}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Foto e Visibilidade no Cardapio Digital */}
              <ImageUploadField
                label="Foto do produto (Cardápio Digital)"
                workspaceId={workspaceId}
                folder="products"
                entityHint={name.trim() || 'produto'}
                entityId={draftProductId}
                preset="catalog"
                valueUrl={imageUrl}
                valuePath={imagePath}
                savedPath={editingProduct?.imagePath || ''}
                onChange={({ url, path }) => {
                  setImageUrl(url);
                  setImagePath(path);
                }}
                onUploadingChange={setUploadingImage}
                disabled={saving}
              />

              <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-white border border-[#E8EAF0] cursor-pointer">
                <div>
                  <span className="block text-xs font-bold text-[#172033]">
                    Disponível no Cardápio Digital
                  </span>
                  <span className="block text-[11px] text-[#778094]">
                    Quando desativado, o item permanece salvo no catálogo sem aparecer para clientes.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="w-4 h-4 accent-[#F5B900]"
                />
              </label>

              {/* Mais detalhes no modo criacao */}
              {!isEditMode && (
                <div className="rounded-xl border border-[#E8EAF0] overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={showAdvancedInCreate}
                    onClick={() => setShowAdvancedInCreate((v) => !v)}
                    className="w-full px-4 py-3 bg-[#F7F8FC] hover:bg-[#EFF1F7] flex items-center justify-between text-xs font-bold text-[#172033] cursor-pointer transition-colors"
                  >
                    <span className="inline-flex items-center gap-2 text-left">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-[#778094] shrink-0" aria-hidden="true" />
                      Mais detalhes (código de barras, validade, alerta mínimo)
                    </span>
                    {showAdvancedInCreate ? (
                      <ChevronUp className="w-4 h-4 text-[#778094] shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#778094] shrink-0" aria-hidden="true" />
                    )}
                  </button>

                  {showAdvancedInCreate && (
                    <div className="p-4 space-y-4 bg-white border-t border-[#E8EAF0]">
                      {renderAdvancedFields()}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ==================== STOCK TAB (EDIT MODE ONLY) ==================== */}
          {isEditMode && activeEditTab === 'stock' && (
            <div className="space-y-4">
              <div className="rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#778094]">
                    Saldo disponível atual
                  </p>
                  <p className="text-2xl font-extrabold text-[#172033] font-mono tabular-nums mt-0.5">
                    {trackStock
                      ? formatStockQty(
                          currentBalance?.availableQty ?? 0,
                          formatSaleUnitLabel(effectiveSaleUnit),
                        )
                      : 'Sem controle automático'}
                  </p>
                  <p className="text-[11px] text-[#778094] mt-1">
                    Editar preço, nome ou categoria nunca zera ou sobrescreve o saldo do estoque.
                  </p>
                </div>

                <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-[#E8EAF0] cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={trackStock}
                    onChange={(e) => setTrackStock(e.target.checked)}
                    className="w-4 h-4 accent-[#F5B900]"
                  />
                  <span className="text-xs font-bold text-[#172033]">
                    Controlar estoque
                  </span>
                </label>
              </div>

              {trackStock ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label
                        htmlFor="adega-edit-min-stock"
                        className="block text-xs font-semibold text-[#172033]"
                      >
                        Estoque mínimo de alerta ({formatSaleUnitLabel(effectiveSaleUnit)})
                      </label>
                      <input
                        id="adega-edit-min-stock"
                        type="text"
                        inputMode="decimal"
                        value={minStockQty}
                        onChange={(e) => setMinStockQty(e.target.value)}
                        className="mgw-input font-mono tabular-nums"
                      />
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="adega-edit-expiry"
                        className="block text-xs font-semibold text-[#172033]"
                      >
                        Data de validade (opcional)
                      </label>
                      <input
                        id="adega-edit-expiry"
                        type="date"
                        value={expiryDate}
                        onChange={(e) => setExpiryDate(e.target.value)}
                        className="mgw-input"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2.5 p-3 rounded-xl bg-white border border-[#E8EAF0] text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowNegativeStock}
                      onChange={(e) => setAllowNegativeStock(e.target.checked)}
                      className="w-4 h-4 accent-[#F5B900]"
                    />
                    <span className="text-[#172033] font-medium">
                      Permitir venda mesmo se o saldo ficar negativo (exceção)
                    </span>
                  </label>

                  {productConversions.length > 0 && (
                    <div className="rounded-xl border border-[#E8EAF0] p-3.5 space-y-2">
                      <p className="text-xs font-bold text-[#172033]">
                        Embalagens configuradas neste produto
                      </p>
                      <div className="divide-y divide-[#E8EAF0]">
                        {productConversions.map((conv) => (
                          <div
                            key={conv.id}
                            className="py-1.5 flex items-center justify-between gap-2 text-xs"
                          >
                            <span className="font-medium text-[#172033]">
                              {conv.packageLabel} ({conv.factorToBase}x{' '}
                              {formatSaleUnitLabel(effectiveSaleUnit)})
                            </span>
                            <span className="font-mono tabular-nums text-[#778094]">
                              {conv.salePrice !== null && conv.salePrice !== undefined
                                ? formatCurrencyBRL(conv.salePrice)
                                : 'Conversão de estoque'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {onRecordInventoryMovement && (
                    <div className="rounded-xl border border-[#E8EAF0] p-4 space-y-3 bg-[#F7F8FC]/60">
                      <p className="text-xs font-bold text-[#172033]">
                        Ajustar saldo manualmente (movimentação auditável)
                      </p>
                      {adjustFeedback && (
                        <p
                          role="status"
                          className="text-xs font-semibold text-[#16A36A]"
                        >
                          {adjustFeedback}
                        </p>
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <select
                          aria-label="Tipo de ajuste rápido"
                          value={adjustDirection}
                          onChange={(e) =>
                            setAdjustDirection(e.target.value === 'out' ? 'out' : 'in')
                          }
                          className="mgw-input text-xs"
                        >
                          <option value="in">+ Entrada / Ajuste positivo</option>
                          <option value="out">− Saída / Ajuste negativo</option>
                        </select>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={adjustQty}
                          onChange={(e) => setAdjustQty(e.target.value)}
                          placeholder={`Qtd (${formatSaleUnitLabel(effectiveSaleUnit)})`}
                          aria-label="Quantidade do ajuste manual"
                          className="mgw-input font-mono tabular-nums text-xs"
                        />
                        <input
                          type="text"
                          maxLength={120}
                          value={adjustReason}
                          onChange={(e) => setAdjustReason(e.target.value)}
                          placeholder="Motivo (ex.: Contagem física)"
                          aria-label="Motivo do ajuste manual"
                          className="mgw-input text-xs"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={adjustingStock || !adjustQty.trim()}
                          onClick={() => void handleQuickStockAdjust()}
                          className="mgw-btn-secondary min-h-[38px] px-4 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          {adjustingStock ? 'Aplicando...' : 'Aplicar ajuste de saldo'}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="p-4 rounded-xl bg-white border border-[#E8EAF0] text-xs text-[#778094] leading-relaxed">
                  Este produto está marcado como <strong>Sem controle de estoque</strong>. Ele continua disponível no Cardápio Digital e no PDV sem bloquear vendas nem gerar alertas de reposição.
                </div>
              )}
            </div>
          )}

          {/* ==================== ADVANCED TAB (EDIT MODE ONLY) ==================== */}
          {isEditMode && activeEditTab === 'advanced' && (
            <div className="space-y-4">{renderAdvancedFields()}</div>
          )}

          <datalist id="adega-brand-datalist">
            {availableBrands.map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>
        </form>

        {/* Footer */}
        <footer className="px-4 sm:px-5 py-3 border-t border-[#E8EAF0] bg-[#F7F8FC] flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between shrink-0">
          <button
            type="submit"
            form="adega-integrated-product-form"
            disabled={saving || uploadingImage}
            className="mgw-btn-primary min-h-[44px] w-full sm:w-auto sm:order-3 px-5 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {saving && (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            )}
            <span>
              {isEditMode ? 'Salvar alterações' : 'Salvar produto'}
            </span>
          </button>

          <div
            className={`grid gap-2 w-full sm:w-auto sm:contents ${
              !isEditMode ? 'grid-cols-2' : 'grid-cols-1'
            }`}
          >
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="mgw-btn-secondary min-h-[40px] sm:min-h-[44px] sm:order-1 px-4 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              Cancelar
            </button>

            {!isEditMode && (
              <button
                type="button"
                disabled={saving || uploadingImage}
                onClick={() => void handleSubmitAction('add_another')}
                className="mgw-btn-secondary min-h-[40px] sm:min-h-[44px] sm:order-2 sm:ml-auto px-3.5 border-[#F5B900]/70 bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#172033] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>Salvar e criar outro</span>
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );

  function renderAdvancedFields() {
    return (
      <>
        <div className="space-y-1.5">
          <label
            htmlFor="adega-adv-barcode"
            className="block text-xs font-semibold text-[#172033]"
          >
            Código de barras (EAN)
          </label>
          <div className="flex items-center gap-2">
            <input
              id="adega-adv-barcode"
              type="text"
              inputMode="numeric"
              maxLength={20}
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              placeholder="8 a 14 dígitos"
              className="mgw-input font-mono flex-1"
            />
            <button
              type="button"
              onClick={() => void handleBarcodeFocusHint()}
              aria-label="Usar leitor de código de barras"
              title="Usar leitor de código de barras"
              className="mgw-btn-secondary min-h-[42px] px-3 text-xs shrink-0"
            >
              <ScanBarcode className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Leitor</span>
            </button>
          </div>
          {barcodeScanHint && (
            <p className="text-[11px] text-[#778094]">{barcodeScanHint}</p>
          )}
          {hasInvalidBarcodePreview && (
            <p className="text-[11px] text-[#E35D62] flex items-center gap-1">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              Use de 8 a 14 dígitos numéricos.
            </p>
          )}
          {duplicateBarcodeProd && (
            <p className="text-[11px] text-[#E35D62] flex items-center gap-1">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              Já cadastrado em "{duplicateBarcodeProd.name}".
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label
              htmlFor="adega-adv-vol-val"
              className="block text-xs font-semibold text-[#172033]"
            >
              Volume / Conteúdo
            </label>
            <input
              id="adega-adv-vol-val"
              type="text"
              inputMode="decimal"
              value={volumeValue}
              onChange={(e) => setVolumeValue(e.target.value)}
              placeholder="Ex.: 350, 1, 5"
              className="mgw-input font-mono tabular-nums"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="adega-adv-vol-unit"
              className="block text-xs font-semibold text-[#172033]"
            >
              Unidade de medida
            </label>
            <select
              id="adega-adv-vol-unit"
              value={volumeUnit}
              onChange={(e) => setVolumeUnit(e.target.value)}
              className="mgw-input"
            >
              <option value="">Sem volume</option>
              {PRODUCT_VOLUME_UNITS.map((vu) => (
                <option key={vu} value={vu}>
                  {PRODUCT_VOLUME_UNIT_LABELS[vu]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {!isEditMode && trackStock && (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label
                htmlFor="adega-adv-min-stock"
                className="block text-xs font-semibold text-[#172033]"
              >
                Estoque mínimo
              </label>
              <input
                id="adega-adv-min-stock"
                type="text"
                inputMode="decimal"
                value={minStockQty}
                onChange={(e) => setMinStockQty(e.target.value)}
                placeholder="0"
                className="mgw-input font-mono tabular-nums"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="adega-adv-expiry"
                className="block text-xs font-semibold text-[#172033]"
              >
                Data de validade
              </label>
              <input
                id="adega-adv-expiry"
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="mgw-input"
              />
            </div>
          </div>
        )}

        <div className="space-y-1">
          <label
            htmlFor="adega-adv-desc"
            className="block text-xs font-semibold text-[#172033]"
          >
            Descrição para o Cardápio Digital (opcional)
          </label>
          <textarea
            id="adega-adv-desc"
            rows={2}
            maxLength={400}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Ex.: Garrafa gelada 1 litro, ideal para drinks..."
            className="mgw-input text-xs resize-none"
          />
        </div>

        <div className="border-t border-[#E8EAF0] pt-3">
          <button
            type="button"
            aria-expanded={showExtraAdvancedDetails}
            onClick={() => setShowExtraAdvancedDetails((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-semibold text-[#778094] hover:text-[#172033] cursor-pointer py-1"
          >
            <span>Opções extras (SKU, fornecedor, apresentação, saldo negativo)</span>
            {showExtraAdvancedDetails ? (
              <ChevronUp className="w-4 h-4 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
          </button>

          {showExtraAdvancedDetails && (
            <div className="space-y-3.5 pt-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label
                    htmlFor="adega-adv-sku"
                    className="block text-xs font-semibold text-[#172033]"
                  >
                    Código interno / SKU
                  </label>
                  <input
                    id="adega-adv-sku"
                    type="text"
                    maxLength={40}
                    value={internalCode}
                    onChange={(e) => setInternalCode(e.target.value)}
                    placeholder="Ex.: GIN-001"
                    className="mgw-input font-mono"
                  />
                </div>

                {suppliers.length > 0 && (
                  <div className="space-y-1">
                    <label
                      htmlFor="adega-adv-supplier"
                      className="block text-xs font-semibold text-[#172033]"
                    >
                      Fornecedor preferencial
                    </label>
                    <select
                      id="adega-adv-supplier"
                      value={supplierId}
                      onChange={(e) => setSupplierId(e.target.value)}
                      className="mgw-input text-xs"
                    >
                      <option value="">Nenhum vinculado</option>
                      {suppliers
                        .filter((s) => s.active)
                        .map((sup) => (
                          <option key={sup.id} value={sup.id}>
                            {sup.name}
                          </option>
                        ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label
                    htmlFor="adega-adv-pkg-type"
                    className="block text-xs font-semibold text-[#172033]"
                  >
                    Apresentação no catálogo
                  </label>
                  <select
                    id="adega-adv-pkg-type"
                    value={packageType}
                    onChange={(e) =>
                      setPackageType(normalizePackageType(e.target.value))
                    }
                    className="mgw-input text-xs"
                  >
                    {PRODUCT_PACKAGE_TYPES.map((pt) => (
                      <option key={pt} value={pt}>
                        {PRODUCT_PACKAGE_TYPE_LABELS[pt]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="adega-adv-units-pkg"
                    className="block text-xs font-semibold text-[#172033]"
                  >
                    Unidades / apresentação
                  </label>
                  <input
                    id="adega-adv-units-pkg"
                    type="number"
                    min={1}
                    max={1000}
                    value={unitsPerPackage}
                    onChange={(e) => setUnitsPerPackage(e.target.value)}
                    className="mgw-input font-mono tabular-nums text-xs"
                  />
                </div>
              </div>

              {!showCigaretteDualHelper && !showBeveragePackHelper && (
                <div className="rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] p-3.5 space-y-2.5">
                  <p className="text-xs font-bold text-[#172033]">
                    Embalagem / Fator de conversão opcional
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      maxLength={60}
                      value={packagingLabel}
                      onChange={(e) => setPackagingLabel(e.target.value)}
                      placeholder="Rótulo (ex.: Caixa c/ 12)"
                      aria-label="Rótulo da embalagem"
                      className="mgw-input text-xs"
                    />
                    <select
                      value={packagingType}
                      onChange={(e) => setPackagingType(e.target.value)}
                      aria-label="Tipo da embalagem"
                      className="mgw-input text-xs"
                    >
                      <option value="pacote">Pacote</option>
                      <option value="caixa">Caixa</option>
                      <option value="fardo">Fardo</option>
                      <option value="carteira">Carteira</option>
                      <option value="maco">Maço</option>
                    </select>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={packagingFactor}
                      onChange={(e) => setPackagingFactor(e.target.value)}
                      placeholder="Unidades dentro (ex.: 12)"
                      aria-label="Fator de conversão da embalagem"
                      className="mgw-input font-mono tabular-nums text-xs"
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      value={packagingSalePrice}
                      onChange={(e) => setPackagingSalePrice(e.target.value)}
                      placeholder="Preço da embalagem (opcional)"
                      aria-label="Preço de venda da embalagem"
                      className="mgw-input font-mono tabular-nums text-xs"
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 text-[11px] text-[#4B5563] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={packagingIsDefaultPurchase}
                      onChange={(e) => setPackagingIsDefaultPurchase(e.target.checked)}
                      className="accent-[#F5B900]"
                    />
                    <span>Sugerir como embalagem padrão ao lançar compras</span>
                  </label>
                </div>
              )}

              <div className="space-y-1">
                <label
                  htmlFor="adega-adv-notes"
                  className="block text-xs font-semibold text-[#172033]"
                >
                  Observações internas (opcional)
                </label>
                <input
                  id="adega-adv-notes"
                  type="text"
                  maxLength={400}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Anotação visível somente para a equipe"
                  className="mgw-input text-xs"
                />
              </div>

              {!isEditMode && trackStock && (
                <label className="flex items-center gap-2 text-xs text-[#172033] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowNegativeStock}
                    onChange={(e) => setAllowNegativeStock(e.target.checked)}
                    className="accent-[#F5B900]"
                  />
                  <span>Permitir saldo negativo em vendas de exceção</span>
                </label>
              )}
            </div>
          )}
        </div>
      </>
    );
  }
}
