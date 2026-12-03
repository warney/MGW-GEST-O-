export type CatalogConfigStatus =
  | 'not_started'
  | 'in_progress'
  | 'configured'
  | 'pending_review';

export type CatalogVolumeUnit = 'ml' | 'l' | 'g' | 'kg' | 'un';

export type CatalogPackageType = 'individual' | 'pacote' | 'caixa' | 'fardo';

export const PRODUCT_VOLUME_UNITS: readonly CatalogVolumeUnit[] = [
  'ml',
  'l',
  'g',
  'kg',
  'un',
] as const;

export const PRODUCT_VOLUME_UNIT_LABELS: Record<CatalogVolumeUnit, string> = {
  ml: 'ml (mililitros)',
  l: 'L (litros)',
  g: 'g (gramas)',
  kg: 'kg (quilos)',
  un: 'un (unidades)',
};

export const PRODUCT_VOLUME_UNIT_SHORT: Record<CatalogVolumeUnit, string> = {
  ml: 'ml',
  l: 'L',
  g: 'g',
  kg: 'kg',
  un: 'un',
};

export const PRODUCT_SALE_UNITS = [
  'unidade',
  'garrafa',
  'lata',
  'long_neck',
  'carteira',
  'pacote',
  'maco',
  'caixa',
  'fardo',
  'pacote_gelo',
  'kg',
  'g',
  'l',
  'ml',
] as const;

export type StandardProductSaleUnit = (typeof PRODUCT_SALE_UNITS)[number];

export const PRODUCT_SALE_UNIT_LABELS: Record<StandardProductSaleUnit, string> = {
  unidade: 'Unidade',
  garrafa: 'Garrafa',
  lata: 'Lata',
  long_neck: 'Long Neck',
  carteira: 'Carteira',
  pacote: 'Pacote',
  maco: 'Maço',
  caixa: 'Caixa',
  fardo: 'Fardo',
  pacote_gelo: 'Pacote de Gelo',
  kg: 'Kg',
  g: 'g',
  l: 'Litro',
  ml: 'ml',
};

export const PRODUCT_PACKAGE_TYPES: readonly CatalogPackageType[] = [
  'individual',
  'pacote',
  'caixa',
  'fardo',
] as const;

export const PRODUCT_PACKAGE_TYPE_LABELS: Record<CatalogPackageType, string> = {
  individual: 'Individual (avulso)',
  pacote: 'Pacote',
  caixa: 'Caixa',
  fardo: 'Fardo',
};

export const ADEGA_COMBO_CATEGORIES = [
  'Combos de Cerveja',
  'Combos de Destilados',
  'Combos com Energético',
  'Combos com Gelo',
  'Kits Festa e Churrasco',
  'Promoções da Adega',
] as const;

export const MAX_CATALOG_MONEY_VALUE = 100_000;
export const MAX_ADDON_PRICE_VALUE = 10_000;
export const MAX_VOLUME_VALUE = 100_000;
export const MAX_UNITS_PER_PACKAGE = 1_000;

export interface CatalogStatusMeta {
  id: CatalogConfigStatus;
  label: string;
  shortLabel: string;
  description: string;
  tone: 'neutral' | 'warning' | 'success' | 'danger';
}

export const CATALOG_STATUS_META: Record<CatalogConfigStatus, CatalogStatusMeta> = {
  not_started: {
    id: 'not_started',
    label: 'Não iniciado',
    shortLabel: 'Não iniciado',
    description: 'Nenhuma categoria, produto ou combo cadastrado ainda para esta loja.',
    tone: 'neutral',
  },
  in_progress: {
    id: 'in_progress',
    label: 'Em montagem',
    shortLabel: 'Em montagem',
    description: 'Catálogo parcial cadastrado; garanta pelo menos 1 categoria ativa e 1 produto ativo.',
    tone: 'warning',
  },
  configured: {
    id: 'configured',
    label: 'Catálogo montado',
    shortLabel: 'Configurado',
    description: 'Categorias e produtos ativos cadastrados diretamente no catálogo real da loja.',
    tone: 'success',
  },
  pending_review: {
    id: 'pending_review',
    label: 'Pendente de revisão',
    shortLabel: 'Pend. revisão',
    description: 'Catálogo aguardando conferência com o cliente.',
    tone: 'danger',
  },
};

export function resolveCatalogStatusMeta(
  status: CatalogConfigStatus | string | null | undefined,
): CatalogStatusMeta {
  if (status && status in CATALOG_STATUS_META) {
    return CATALOG_STATUS_META[status as CatalogConfigStatus];
  }
  return CATALOG_STATUS_META.not_started;
}

export interface AdminCatalogCategory {
  id: string;
  tenant_id: string;
  name: string;
  sort_order: number;
  active: boolean;
  product_count: number;
  active_product_count: number;
  created_at: string;
  updated_at: string;
}

export interface AdminCatalogProduct {
  id: string;
  tenant_id: string;
  name: string;
  category: string;
  unit_price: number;
  cost_price: number;
  counts_as_x_salada: boolean;
  active: boolean;
  track_stock: boolean;
  expiry_date: string | null;
  image_url: string;
  image_path: string;
  description: string;
  internal_code: string | null;
  brand: string;
  notes: string;
  barcode: string | null;
  volume_value: number | null;
  volume_unit: CatalogVolumeUnit | null;
  sale_unit: string;
  package_type: CatalogPackageType;
  units_per_package: number;
  addon_group_ids: string[];
  created_at: string;
  updated_at: string;
}

export interface AdminCatalogAddonOption {
  id: string;
  tenant_id: string;
  group_id: string;
  name: string;
  price: number;
  active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface AdminCatalogAddonGroup {
  id: string;
  tenant_id: string;
  name: string;
  is_required: boolean;
  min_select: number;
  max_select: number;
  active: boolean;
  sort_order: number;
  options: AdminCatalogAddonOption[];
  linked_product_ids: string[];
  created_at: string;
  updated_at: string;
}

export interface AdminCatalogComboItem {
  productId: string;
  productName: string;
  quantity: number;
  countsAsXSalada?: boolean;
}

export interface AdminCatalogComboComponent {
  id?: string;
  product_id: string;
  product_name: string;
  quantity: number;
  unit_label: string;
  conversion_factor: number;
  packaging_conversion_id?: string | null;
  base_quantity: number;
  unit_cost_snapshot: number;
  total_cost_snapshot: number;
  sort_order: number;
}

export interface AdminCatalogCombo {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  category: string;
  notes: string;
  items: AdminCatalogComboItem[];
  components: AdminCatalogComboComponent[];
  sale_price: number;
  estimated_cost: number;
  active: boolean;
  image_url: string;
  image_path: string;
  created_at: string;
  updated_at: string;
}

export interface StoreImplementationCatalogResponse {
  implementation: {
    id: string;
    tenant_id: string;
    owner_user_id: string | null;
    status: string;
    catalog_status: CatalogConfigStatus;
    catalog_updated_at: string | null;
  };
  identity: {
    tenant_id: string;
    tenant_slug: string;
    establishment_name: string;
    business_segment: string;
    tenant_status: string;
    owner_email: string;
  };
  categories: AdminCatalogCategory[];
  unregisteredCategories: string[];
  products: AdminCatalogProduct[];
  addonGroups: AdminCatalogAddonGroup[];
  combos: AdminCatalogCombo[];
}

export interface CatalogKpis {
  totalCategories: number;
  activeCategories: number;
  totalProducts: number;
  activeProducts: number;
  totalAddonGroups: number;
  activeAddonGroups: number;
  totalCombos: number;
  activeCombos: number;
}

export function computeCatalogKpis(
  catalog: Pick<StoreImplementationCatalogResponse, 'categories' | 'products' | 'addonGroups' | 'combos'>,
): CatalogKpis {
  return {
    totalCategories: catalog.categories.length,
    activeCategories: catalog.categories.filter((c) => c.active).length,
    totalProducts: catalog.products.length,
    activeProducts: catalog.products.filter((p) => p.active).length,
    totalAddonGroups: catalog.addonGroups.length,
    activeAddonGroups: catalog.addonGroups.filter((g) => g.active).length,
    totalCombos: catalog.combos.length,
    activeCombos: catalog.combos.filter((c) => c.active).length,
  };
}

export function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatCurrencyBRL(value: number | null | undefined): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

export function parseLocaleDecimalInput(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') return raw;
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return Number.NaN;
  return Number(trimmed.replace(',', '.'));
}

export function normalizeBarcodeInput(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.replace(/\s+/g, '').trim();
  return normalized.length > 0 ? normalized : null;
}

export function isValidBarcodeFormat(barcode: string): boolean {
  return /^[0-9]{8,14}$/.test(barcode);
}

export function normalizeVolumeUnit(raw: unknown): CatalogVolumeUnit | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim().toLowerCase();
  if ((PRODUCT_VOLUME_UNITS as readonly string[]).includes(clean)) {
    return clean as CatalogVolumeUnit;
  }
  return undefined;
}

export function normalizeSaleUnit(raw: unknown): string {
  if (typeof raw !== 'string') return 'unidade';
  const clean = raw.trim().toLowerCase().slice(0, 40);
  return clean || 'unidade';
}

export function formatSaleUnitLabel(raw?: string | null): string {
  const normalized = normalizeSaleUnit(raw);
  if (normalized in PRODUCT_SALE_UNIT_LABELS) {
    return PRODUCT_SALE_UNIT_LABELS[normalized as StandardProductSaleUnit];
  }
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

export function normalizePackageType(raw: unknown): CatalogPackageType {
  if (typeof raw !== 'string') return 'individual';
  const clean = raw.trim().toLowerCase();
  if ((PRODUCT_PACKAGE_TYPES as readonly string[]).includes(clean)) {
    return clean as CatalogPackageType;
  }
  return 'individual';
}

export function formatProductVolumeLabel(
  volumeValue?: number | null,
  volumeUnit?: CatalogVolumeUnit | string | null,
): string {
  const normalizedUnit = normalizeVolumeUnit(volumeUnit);
  if (!volumeValue || !Number.isFinite(volumeValue) || volumeValue <= 0 || !normalizedUnit) {
    return '';
  }
  const formattedNumber = Number.isInteger(volumeValue)
    ? String(volumeValue)
    : String(Number(volumeValue.toFixed(3))).replace('.', ',');
  return `${formattedNumber} ${PRODUCT_VOLUME_UNIT_SHORT[normalizedUnit]}`;
}

export function formatProductPackagingLabel(product: {
  sale_unit?: string | null;
  package_type?: string | null;
  units_per_package?: number | null;
}): string {
  const saleUnit = normalizeSaleUnit(product.sale_unit);
  const packageType = normalizePackageType(product.package_type);
  const units =
    product.units_per_package && Number.isInteger(product.units_per_package) && product.units_per_package > 1
      ? product.units_per_package
      : 1;

  if (packageType !== 'individual' && units > 1) {
    return `${PRODUCT_PACKAGE_TYPE_LABELS[packageType]} c/ ${units} un`;
  }
  if (saleUnit !== 'unidade') {
    return formatSaleUnitLabel(saleUnit);
  }
  return '';
}

export function computeProductFinancials(params: {
  unitPrice: number;
  costPrice?: number | null;
}): {
  unitPrice: number;
  costPrice: number;
  hasValidCost: boolean;
  grossProfitPerUnit: number | null;
  marginPercent: number | null;
} {
  const unitPrice = Number.isFinite(params.unitPrice) && params.unitPrice >= 0 ? roundCurrency(params.unitPrice) : 0;
  const rawCost = params.costPrice ?? 0;
  const costPrice = Number.isFinite(rawCost) && rawCost >= 0 ? roundCurrency(rawCost) : 0;
  if (costPrice <= 0) {
    return {
      unitPrice,
      costPrice,
      hasValidCost: false,
      grossProfitPerUnit: null,
      marginPercent: null,
    };
  }
  const grossProfitPerUnit = roundCurrency(unitPrice - costPrice);
  const marginPercent =
    unitPrice > 0 ? Number((((unitPrice - costPrice) / unitPrice) * 100).toFixed(1)) : null;
  return {
    unitPrice,
    costPrice,
    hasValidCost: true,
    grossProfitPerUnit,
    marginPercent,
  };
}

export function validateCategoryInput(
  raw: { id?: string; name: string; active?: boolean },
  existingCategories: readonly AdminCatalogCategory[],
): { id?: string; name: string; active: boolean } {
  const name = raw.name.replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!name) {
    throw new Error('Informe o nome da categoria.');
  }
  const duplicate = existingCategories.find(
    (c) =>
      c.name.trim().toLowerCase() === name.toLowerCase() &&
      (!raw.id || c.id !== raw.id),
  );
  if (duplicate) {
    throw new Error(`Já existe uma categoria chamada "${duplicate.name}".`);
  }
  return {
    ...(raw.id ? { id: raw.id } : {}),
    name,
    active: raw.active !== false,
  };
}

export interface UniversalCatalogProductPayload {
  id?: string;
  name: string;
  category: string;
  unit_price: number;
  cost_price: number;
  counts_as_x_salada: boolean;
  active: boolean;
  track_stock: boolean;
  expiry_date: string | null;
  image_url: string;
  image_path: string;
  description: string;
  internal_code: string | null;
  brand: string;
  notes: string;
  barcode: string | null;
  volume_value: number | null;
  volume_unit: CatalogVolumeUnit | null;
  sale_unit: string;
  package_type: CatalogPackageType;
  units_per_package: number;
  addon_group_ids: string[];
}

export interface UniversalCatalogProductFormInput {
  id?: string;
  name: string;
  category: string;
  unitPriceRaw: string | number;
  costPriceRaw?: string | number;
  description?: string;
  internalCode?: string;
  brand?: string;
  notes?: string;
  barcode?: string;
  volumeValueRaw?: string | number | null;
  volumeUnit?: string | null;
  saleUnit?: string | null;
  packageType?: string | null;
  unitsPerPackageRaw?: string | number;
  countsAsXSalada?: boolean;
  active?: boolean;
  trackStock?: boolean;
  expiryDate?: string | null;
  imageUrl?: string;
  imagePath?: string;
  addonGroupIds?: string[];
}

export function validateUniversalCatalogProductInput(
  raw: UniversalCatalogProductFormInput,
  existingProducts: readonly AdminCatalogProduct[],
  options: {
    editingProductId?: string;
    businessSegment: string;
  },
): UniversalCatalogProductPayload {
  const cleanName = raw.name.replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!cleanName) {
    throw new Error('Informe o nome do produto.');
  }

  const cleanCategory = raw.category.trim().slice(0, 60);
  if (!cleanCategory) {
    throw new Error('Selecione ou informe a categoria do produto.');
  }

  const unitPrice = parseLocaleDecimalInput(raw.unitPriceRaw);
  if (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > MAX_CATALOG_MONEY_VALUE) {
    throw new Error('Informe um preço de venda válido (entre R$ 0,00 e R$ 100.000,00).');
  }

  const costRawStr = String(raw.costPriceRaw ?? '').trim();
  const costPrice = costRawStr === '' ? 0 : parseLocaleDecimalInput(costRawStr);
  if (!Number.isFinite(costPrice) || costPrice < 0 || costPrice > MAX_CATALOG_MONEY_VALUE) {
    throw new Error('Informe um custo de aquisição válido (maior ou igual a zero).');
  }

  const cleanBarcode = normalizeBarcodeInput(raw.barcode);
  if (cleanBarcode !== null) {
    if (!isValidBarcodeFormat(cleanBarcode)) {
      throw new Error('Código de barras inválido. Informe de 8 a 14 dígitos numéricos.');
    }
    const editingId = options.editingProductId ?? raw.id;
    const duplicate = existingProducts.find(
      (p) =>
        (!editingId || p.id !== editingId) &&
        normalizeBarcodeInput(p.barcode) === cleanBarcode,
    );
    if (duplicate) {
      throw new Error(
        `Este código de barras já está cadastrado em "${duplicate.name}" neste estabelecimento.`,
      );
    }
  }

  const volStr = String(raw.volumeValueRaw ?? '').trim();
  const rawUnit = String(raw.volumeUnit ?? '').trim().toLowerCase();
  let volumeValue: number | null = null;
  let volumeUnit: CatalogVolumeUnit | null = null;

  if (volStr !== '' || rawUnit !== '') {
    if (volStr === '' || rawUnit === '') {
      throw new Error('Informe o volume/quantidade junto com a unidade de medida.');
    }
    const parsedVol = parseLocaleDecimalInput(volStr);
    if (!Number.isFinite(parsedVol) || parsedVol <= 0 || parsedVol > MAX_VOLUME_VALUE) {
      throw new Error('O volume ou quantidade deve ser maior que zero.');
    }
    const normalizedUnit = normalizeVolumeUnit(rawUnit);
    if (!normalizedUnit) {
      throw new Error('Selecione uma unidade de volume válida (ml, L, g, kg ou un).');
    }
    volumeValue = Number(parsedVol.toFixed(3));
    volumeUnit = normalizedUnit;
  }

  const saleUnit = normalizeSaleUnit(raw.saleUnit);
  const packageType = normalizePackageType(raw.packageType);

  const unitsStr = String(raw.unitsPerPackageRaw ?? '').trim();
  const unitsPerPackage = unitsStr === '' ? 1 : Number(unitsStr);
  if (
    !Number.isInteger(unitsPerPackage) ||
    unitsPerPackage < 1 ||
    unitsPerPackage > MAX_UNITS_PER_PACKAGE
  ) {
    throw new Error('Unidades por embalagem deve ser um número inteiro entre 1 e 1000.');
  }

  const expiryRaw = String(raw.expiryDate ?? '').trim();
  if (expiryRaw && !/^\d{4}-\d{2}-\d{2}$/.test(expiryRaw)) {
    throw new Error('Informe uma data de validade válida (AAAA-MM-DD).');
  }

  return {
    ...(options.editingProductId || raw.id ? { id: options.editingProductId ?? raw.id } : {}),
    name: cleanName,
    category: cleanCategory,
    unit_price: roundCurrency(unitPrice),
    cost_price: roundCurrency(costPrice),
    counts_as_x_salada:
      options.businessSegment === 'adega' ? false : Boolean(raw.countsAsXSalada),
    active: raw.active !== false,
    track_stock: raw.trackStock !== false,
    expiry_date: expiryRaw || null,
    image_url: (raw.imageUrl ?? '').trim().slice(0, 600),
    image_path: (raw.imagePath ?? '').trim().slice(0, 400),
    description: (raw.description ?? '').trim().slice(0, 400),
    internal_code: (raw.internalCode ?? '').trim().slice(0, 40) || null,
    brand: (raw.brand ?? '').trim().slice(0, 80),
    notes: (raw.notes ?? '').trim().slice(0, 400),
    barcode: cleanBarcode,
    volume_value: volumeValue,
    volume_unit: volumeUnit,
    sale_unit: saleUnit,
    package_type: packageType,
    units_per_package: unitsPerPackage,
    addon_group_ids: Array.from(new Set(raw.addonGroupIds ?? [])),
  };
}

export function validateAddonGroupInput(
  raw: {
    id?: string;
    name: string;
    isRequired: boolean;
    minSelect: number;
    maxSelect: number;
    active?: boolean;
    linkedProductIds?: string[];
  },
  existingGroups: readonly AdminCatalogAddonGroup[],
): {
  id?: string;
  name: string;
  is_required: boolean;
  min_select: number;
  max_select: number;
  active: boolean;
  linked_product_ids?: string[];
} {
  const name = raw.name.replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!name) {
    throw new Error('Informe o nome do grupo de adicionais.');
  }

  const duplicate = existingGroups.find(
    (g) =>
      g.name.trim().toLowerCase() === name.toLowerCase() &&
      (!raw.id || g.id !== raw.id),
  );
  if (duplicate) {
    throw new Error(`Já existe um grupo de adicionais chamado "${duplicate.name}".`);
  }

  const isRequired = Boolean(raw.isRequired);
  const maxSelect = Math.trunc(Number(raw.maxSelect));
  let minSelect = Math.trunc(Number(raw.minSelect));

  if (!Number.isInteger(maxSelect) || maxSelect < 1 || maxSelect > 30) {
    throw new Error('A seleção máxima do grupo deve estar entre 1 e 30.');
  }
  if (!Number.isInteger(minSelect) || minSelect < 0) {
    throw new Error('A seleção mínima do grupo deve ser maior ou igual a zero.');
  }
  if (isRequired && minSelect < 1) {
    minSelect = 1;
  }
  if (minSelect > maxSelect) {
    throw new Error('A seleção mínima não pode ultrapassar a seleção máxima do grupo.');
  }

  return {
    ...(raw.id ? { id: raw.id } : {}),
    name,
    is_required: isRequired,
    min_select: minSelect,
    max_select: maxSelect,
    active: raw.active !== false,
    ...(raw.linkedProductIds !== undefined
      ? { linked_product_ids: Array.from(new Set(raw.linkedProductIds)) }
      : {}),
  };
}

export function validateAddonOptionInput(raw: {
  id?: string;
  groupId: string;
  name: string;
  priceRaw: string | number;
  active?: boolean;
}): {
  id?: string;
  group_id: string;
  name: string;
  price: number;
  active: boolean;
} {
  const name = raw.name.replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!name) {
    throw new Error('Informe o nome do item adicional.');
  }
  if (!raw.groupId) {
    throw new Error('Grupo de adicionais não identificado.');
  }
  const priceStr = String(raw.priceRaw ?? '').trim();
  const price = priceStr === '' ? 0 : parseLocaleDecimalInput(priceStr);
  if (!Number.isFinite(price) || price < 0 || price > MAX_ADDON_PRICE_VALUE) {
    throw new Error('Informe um preço válido para o adicional (entre R$ 0,00 e R$ 10.000,00).');
  }

  return {
    ...(raw.id ? { id: raw.id } : {}),
    group_id: raw.groupId,
    name,
    price: roundCurrency(price),
    active: raw.active !== false,
  };
}

export interface ComboEntryDraft {
  productId: string;
  productName: string;
  quantity: number;
  unitLabel?: string;
  conversionFactor?: number;
}

export interface ValidatedCatalogComboPayload {
  id?: string;
  name: string;
  description: string;
  category: string;
  notes: string;
  sale_price: number;
  estimated_cost: number;
  active: boolean;
  image_url: string;
  image_path: string;
  items: AdminCatalogComboItem[];
  components: Array<{
    productId: string;
    quantity: number;
    unitLabel: string;
    conversionFactor: number;
  }>;
}

export function calculateComboEstimatedCost(
  entries: readonly ComboEntryDraft[],
  products: readonly AdminCatalogProduct[],
): number {
  const byId = new Map(products.map((p) => [p.id, p]));
  let total = 0;
  for (const entry of entries) {
    const product = byId.get(entry.productId);
    if (!product) continue;
    const qty = Number(entry.quantity) || 0;
    const factor = Number(entry.conversionFactor) > 0 ? Number(entry.conversionFactor) : 1;
    const unitCost = Math.max(0, Number(product.cost_price) || 0);
    total += qty * factor * unitCost;
  }
  return roundCurrency(total);
}

export function validateCatalogComboInput(params: {
  id?: string;
  name: string;
  description?: string;
  category?: string;
  notes?: string;
  salePriceRaw: string | number;
  estimatedCostRaw?: string | number;
  active?: boolean;
  imageUrl?: string;
  imagePath?: string;
  entries: readonly ComboEntryDraft[];
  products: readonly AdminCatalogProduct[];
  businessSegment: string;
}): ValidatedCatalogComboPayload {
  const name = params.name.replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!name) {
    throw new Error('Informe o nome do combo.');
  }

  const salePrice = parseLocaleDecimalInput(params.salePriceRaw);
  if (!Number.isFinite(salePrice) || salePrice <= 0 || salePrice > MAX_CATALOG_MONEY_VALUE) {
    throw new Error('Informe um preço de venda válido maior que zero para o combo.');
  }

  if (!params.entries || params.entries.length === 0) {
    throw new Error('Adicione pelo menos um produto existente na composição do combo.');
  }
  if (params.entries.length > 40) {
    throw new Error('O combo pode conter no máximo 40 itens diferentes.');
  }

  const productById = new Map(params.products.map((p) => [p.id, p]));
  const seenIds = new Set<string>();
  const isAdega = params.businessSegment === 'adega';

  const normalizedItems: AdminCatalogComboItem[] = [];
  const normalizedComponents: ValidatedCatalogComboPayload['components'] = [];
  const autoDescParts: string[] = [];

  for (const entry of params.entries) {
    if (!entry.productId || !productById.has(entry.productId)) {
      throw new Error('Selecione apenas produtos reais cadastrados neste estabelecimento.');
    }
    if (seenIds.has(entry.productId)) {
      throw new Error('Produto duplicado no combo. Ajuste a quantidade no item existente.');
    }
    seenIds.add(entry.productId);

    const product = productById.get(entry.productId)!;
    const qty = Number(entry.quantity);
    if (!Number.isFinite(qty) || qty <= 0 || qty > 10000) {
      throw new Error(`Informe uma quantidade válida maior que zero para "${product.name}".`);
    }
    if (!isAdega && !Number.isInteger(qty)) {
      throw new Error(`Para lanchonetes, a quantidade de "${product.name}" deve ser inteira.`);
    }

    const factor = isAdega && Number(entry.conversionFactor) > 0 ? Number(entry.conversionFactor) : 1;
    const baseQty = Number((qty * factor).toFixed(3));
    const unitLabel = (entry.unitLabel || product.sale_unit || 'unidade').trim().slice(0, 60);

    normalizedItems.push({
      productId: product.id,
      productName: product.name,
      quantity: baseQty,
      countsAsXSalada: isAdega ? false : Boolean(product.counts_as_x_salada),
    });

    normalizedComponents.push({
      productId: product.id,
      quantity: Number(qty.toFixed(3)),
      unitLabel,
      conversionFactor: Number(factor.toFixed(3)),
    });

    autoDescParts.push(`${qty}x ${product.name}`);
  }

  const computedCost = calculateComboEstimatedCost(params.entries, params.products);
  let estimatedCost = computedCost;

  if (!isAdega && params.estimatedCostRaw !== undefined && String(params.estimatedCostRaw).trim() !== '') {
    const parsedCost = parseLocaleDecimalInput(params.estimatedCostRaw);
    if (!Number.isFinite(parsedCost) || parsedCost < 0 || parsedCost > MAX_CATALOG_MONEY_VALUE) {
      throw new Error('Informe um custo estimado válido (maior ou igual a zero).');
    }
    estimatedCost = roundCurrency(parsedCost);
  }

  const cleanDesc = (params.description ?? '').trim().slice(0, 240);
  const finalDescription = cleanDesc || autoDescParts.join(' + ').slice(0, 240);

  return {
    ...(params.id ? { id: params.id } : {}),
    name,
    description: finalDescription,
    category: (params.category ?? '').trim().slice(0, 60),
    notes: (params.notes ?? '').trim().slice(0, 600),
    sale_price: roundCurrency(salePrice),
    estimated_cost: estimatedCost,
    active: params.active !== false,
    image_url: (params.imageUrl ?? '').trim().slice(0, 600),
    image_path: (params.imagePath ?? '').trim().slice(0, 400),
    items: normalizedItems,
    components: normalizedComponents,
  };
}

export function filterCatalogProducts(
  products: readonly AdminCatalogProduct[],
  filters: {
    search?: string;
    category?: string;
    status?: 'all' | 'active' | 'inactive';
  },
): AdminCatalogProduct[] {
  const query = (filters.search ?? '').trim().toLowerCase();
  const catFilter = (filters.category ?? 'all').trim().toLowerCase();
  const statusFilter = filters.status ?? 'all';

  return products.filter((p) => {
    if (statusFilter === 'active' && !p.active) return false;
    if (statusFilter === 'inactive' && p.active) return false;
    if (catFilter !== 'all' && p.category.trim().toLowerCase() !== catFilter) return false;
    if (query) {
      const haystacks = [
        p.name,
        p.category,
        p.brand,
        p.barcode ?? '',
        p.internal_code ?? '',
        p.description,
      ];
      if (!haystacks.some((h) => h.toLowerCase().includes(query))) return false;
    }
    return true;
  });
}

export function filterCatalogCombos(
  combos: readonly AdminCatalogCombo[],
  filters: {
    search?: string;
    status?: 'all' | 'active' | 'inactive';
  },
): AdminCatalogCombo[] {
  const query = (filters.search ?? '').trim().toLowerCase();
  const statusFilter = filters.status ?? 'all';

  return combos.filter((c) => {
    if (statusFilter === 'active' && !c.active) return false;
    if (statusFilter === 'inactive' && c.active) return false;
    if (query) {
      const haystacks = [
        c.name,
        c.description,
        c.category,
        ...c.items.map((item) => item.productName),
      ];
      if (!haystacks.some((h) => h.toLowerCase().includes(query))) return false;
    }
    return true;
  });
}

export function filterCatalogAddonGroups(
  groups: readonly AdminCatalogAddonGroup[],
  search = '',
): AdminCatalogAddonGroup[] {
  const query = search.trim().toLowerCase();
  if (!query) return [...groups];
  return groups.filter(
    (g) =>
      g.name.toLowerCase().includes(query) ||
      g.options.some((opt) => opt.name.toLowerCase().includes(query)),
  );
}
