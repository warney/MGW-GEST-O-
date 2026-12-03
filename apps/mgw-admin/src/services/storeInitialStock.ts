import type { CatalogPackageType } from './storeCatalog';
import { PRODUCT_PACKAGE_TYPE_LABELS, PRODUCT_SALE_UNIT_LABELS } from './storeCatalog';
import type { StoreImplementationStatus } from './storeImplementation';

export type StockConfigStatus =
  | 'not_started'
  | 'in_progress'
  | 'configured'
  | 'pending_review';

export interface StockStatusMeta {
  id: StockConfigStatus;
  label: string;
  shortLabel: string;
  description: string;
  tone: 'neutral' | 'warning' | 'success' | 'danger';
}

export const STOCK_STATUS_META: Record<StockConfigStatus, StockStatusMeta> = {
  not_started: {
    id: 'not_started',
    label: 'Não iniciado',
    shortLabel: 'Não iniciado',
    description: 'Nenhum saldo inicial ou conferência de estoque foi registrado para esta loja.',
    tone: 'neutral',
  },
  in_progress: {
    id: 'in_progress',
    label: 'Em configuração',
    shortLabel: 'Em configuração',
    description: 'Parte dos produtos já possui configuração de estoque; revise os itens pendentes.',
    tone: 'warning',
  },
  configured: {
    id: 'configured',
    label: 'Estoque configurado',
    shortLabel: 'Configurado',
    description: 'Estoque inicial ou política de disponibilidade configurada na estrutura oficial da loja.',
    tone: 'success',
  },
  pending_review: {
    id: 'pending_review',
    label: 'Pendente de conferência',
    shortLabel: 'Pend. conferência',
    description: 'Aguardando confirmação de contagem ou informações de estoque do cliente.',
    tone: 'danger',
  },
};

export function resolveStockStatusMeta(
  status: StockConfigStatus | string | null | undefined,
  businessSegment?: string | null,
): StockStatusMeta {
  if (businessSegment && businessSegment !== 'adega') {
    if (status === 'configured') {
      return {
        id: 'configured',
        label: 'Disponibilidade conferida',
        shortLabel: 'Conferida',
        description:
          'Segmento Lanchonete não utiliza saldo quantitativo; disponibilidade dos itens conferida no cardápio.',
        tone: 'success',
      };
    }
    if (status === 'pending_review') {
      return STOCK_STATUS_META.pending_review;
    }
    return {
      id: 'in_progress',
      label: 'Controle por disponibilidade',
      shortLabel: 'Disponibilidade',
      description:
        'Segmento Lanchonete opera por disponibilidade (ativo/pausado) sem saldo quantitativo de estoque.',
      tone: 'neutral',
    };
  }

  if (status && status in STOCK_STATUS_META) {
    return STOCK_STATUS_META[status as StockConfigStatus];
  }
  return STOCK_STATUS_META.not_started;
}

export interface AdminStockBalance {
  id: string;
  available_qty: number;
  reserved_qty: number;
  min_stock_qty: number;
  average_unit_cost: number;
  last_cost_price: number;
  allow_negative_stock: boolean;
  updated_at: string;
}

export interface AdminPackagingConversion {
  id: string;
  product_id: string;
  package_label: string;
  package_type: string;
  factor_to_base: number;
  sale_price: number | null;
  is_default_purchase: boolean;
  active: boolean;
}

export interface AdminStockLastMovement {
  id: string;
  movement_type: string;
  direction: 'in' | 'out';
  input_quantity: number;
  input_unit: string;
  conversion_factor_used: number;
  base_quantity: number;
  previous_balance: number;
  new_balance: number;
  reason: string;
  actor_email: string;
  created_at: string;
}

export interface AdminStockMovementRecord extends AdminStockLastMovement {
  product_id: string;
  product_name: string;
  sale_unit: string;
  unit_cost: number;
  total_cost: number;
  notes: string;
  origin_type: string;
}

export interface AdminStockProductRecord {
  id: string;
  tenant_id: string;
  name: string;
  category: string;
  unit_price: number;
  cost_price: number;
  active: boolean;
  track_stock: boolean;
  expiry_date: string | null;
  brand: string;
  barcode: string | null;
  internal_code: string | null;
  sale_unit: string;
  package_type: CatalogPackageType | string;
  units_per_package: number;
  balance: AdminStockBalance | null;
  conversions: AdminPackagingConversion[];
  has_initial_stock_movement: boolean;
  movements_count: number;
  last_movement: AdminStockLastMovement | null;
}

export interface StoreImplementationInitialStockResponse {
  implementation: {
    id: string;
    tenant_id: string;
    owner_user_id: string | null;
    status: StoreImplementationStatus;
    stock_status: StockConfigStatus;
    stock_review_note: string;
    stock_updated_at: string | null;
  };
  identity: {
    tenant_id: string;
    tenant_slug: string;
    establishment_name: string;
    business_segment: string;
    tenant_status: string;
    owner_email: string;
  };
  categories: string[];
  products: AdminStockProductRecord[];
  recentMovements: AdminStockMovementRecord[];
}

export interface InitialStockConversionOption {
  key: string;
  label: string;
  unitName: string;
  factor: number;
  source: 'base' | 'product_package' | 'custom';
  packagingConversionId: string | null;
}

export function formatSaleUnitLabel(saleUnit: string | null | undefined): string {
  const key = (saleUnit ?? 'unidade').trim().toLowerCase();
  if (key in PRODUCT_SALE_UNIT_LABELS) {
    return PRODUCT_SALE_UNIT_LABELS[key as keyof typeof PRODUCT_SALE_UNIT_LABELS];
  }
  return key || 'Unidade';
}

export function formatStockQty(value: number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n * 1000) / 1000;
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 1,
    maximumFractionDigits: 3,
  }).format(rounded);
}

export function convertInitialStockQuantity(inputQuantity: number, factor: number): number {
  if (!Number.isFinite(inputQuantity) || !Number.isFinite(factor)) return 0;
  if (inputQuantity < 0 || factor <= 0) return 0;
  return Math.round(inputQuantity * factor * 1000) / 1000;
}

export function buildInitialStockConversionOptions(
  product: Pick<
    AdminStockProductRecord,
    'id' | 'sale_unit' | 'package_type' | 'units_per_package' | 'conversions'
  >,
): InitialStockConversionOption[] {
  const baseUnitName = (product.sale_unit || 'unidade').trim() || 'unidade';
  const baseLabel = formatSaleUnitLabel(baseUnitName);
  const options: InitialStockConversionOption[] = [
    {
      key: 'base',
      label: `${baseLabel} (1x ${baseUnitName})`,
      unitName: baseUnitName,
      factor: 1,
      source: 'base',
      packagingConversionId: null,
    },
  ];

  const pkgType = (product.package_type || 'individual').trim().toLowerCase();
  const unitsPerPkg = Math.round(Number(product.units_per_package ?? 1));
  if (pkgType !== 'individual' && unitsPerPkg > 1) {
    const pkgTypeLabel =
      pkgType in PRODUCT_PACKAGE_TYPE_LABELS
        ? PRODUCT_PACKAGE_TYPE_LABELS[pkgType as keyof typeof PRODUCT_PACKAGE_TYPE_LABELS]
        : pkgType;
    options.push({
      key: 'product_package',
      label: `${pkgTypeLabel} (${unitsPerPkg}x ${baseUnitName})`,
      unitName: `${pkgTypeLabel} (${unitsPerPkg})`,
      factor: unitsPerPkg,
      source: 'product_package',
      packagingConversionId: null,
    });
  }

  for (const conv of product.conversions ?? []) {
    if (!conv.active) continue;
    const factor = Number(conv.factor_to_base ?? 0);
    if (!Number.isFinite(factor) || factor <= 0) continue;
    options.push({
      key: `conv:${conv.id}`,
      label: `${conv.package_label} (${formatStockQty(factor)}x ${baseUnitName})`,
      unitName: conv.package_label,
      factor,
      source: 'custom',
      packagingConversionId: conv.id,
    });
  }

  return options;
}

export type AdminStockProductState =
  | 'untracked'
  | 'not_configured'
  | 'out_of_stock'
  | 'low_stock'
  | 'ok';

export function classifyAdminStockProductState(
  product: Pick<
    AdminStockProductRecord,
    'track_stock' | 'balance' | 'has_initial_stock_movement' | 'movements_count'
  >,
): AdminStockProductState {
  if (!product.track_stock) {
    return 'untracked';
  }
  if (!product.balance && !product.has_initial_stock_movement && product.movements_count === 0) {
    return 'not_configured';
  }
  const available = Number(product.balance?.available_qty ?? 0);
  const minQty = Number(product.balance?.min_stock_qty ?? 0);
  if (available <= 0) {
    return 'out_of_stock';
  }
  if (minQty > 0 && available <= minQty) {
    return 'low_stock';
  }
  return 'ok';
}

export function doesProductRequireAdjustmentMode(
  product: Pick<
    AdminStockProductRecord,
    'balance' | 'has_initial_stock_movement' | 'movements_count'
  >,
): boolean {
  if (product.has_initial_stock_movement || product.movements_count > 0) {
    return true;
  }
  return Number(product.balance?.available_qty ?? 0) !== 0;
}

export interface InitialStockKpis {
  totalProducts: number;
  trackedProducts: number;
  untrackedProducts: number;
  configuredTrackedProducts: number;
  pendingTrackedProducts: number;
  outOfStockProducts: number;
  lowStockProducts: number;
  activeMenuProducts: number;
  pausedMenuProducts: number;
  totalEstimatedCostValue: number;
}

export function computeInitialStockKpis(products: AdminStockProductRecord[]): InitialStockKpis {
  let trackedProducts = 0;
  let untrackedProducts = 0;
  let configuredTrackedProducts = 0;
  let pendingTrackedProducts = 0;
  let outOfStockProducts = 0;
  let lowStockProducts = 0;
  let activeMenuProducts = 0;
  let pausedMenuProducts = 0;
  let totalEstimatedCostValue = 0;

  for (const product of products) {
    if (product.active) activeMenuProducts += 1;
    else pausedMenuProducts += 1;

    if (!product.track_stock) {
      untrackedProducts += 1;
      continue;
    }

    trackedProducts += 1;
    const state = classifyAdminStockProductState(product);
    if (state === 'not_configured') {
      pendingTrackedProducts += 1;
    } else {
      configuredTrackedProducts += 1;
      if (state === 'out_of_stock') outOfStockProducts += 1;
      if (state === 'low_stock') lowStockProducts += 1;
      const qty = Math.max(0, Number(product.balance?.available_qty ?? 0));
      const unitCost = Number(
        product.balance?.average_unit_cost || product.cost_price || 0,
      );
      totalEstimatedCostValue += qty * Math.max(0, unitCost);
    }
  }

  return {
    totalProducts: products.length,
    trackedProducts,
    untrackedProducts,
    configuredTrackedProducts,
    pendingTrackedProducts,
    outOfStockProducts,
    lowStockProducts,
    activeMenuProducts,
    pausedMenuProducts,
    totalEstimatedCostValue: Math.round(totalEstimatedCostValue * 100) / 100,
  };
}

export type InitialStockProductFilterState =
  | 'all'
  | 'not_configured'
  | 'configured'
  | 'low_or_zero'
  | 'untracked'
  | 'inactive';

export function filterInitialStockProducts(
  products: AdminStockProductRecord[],
  options: {
    search?: string;
    category?: string;
    stockFilter?: InitialStockProductFilterState;
  },
): AdminStockProductRecord[] {
  const search = (options.search ?? '').trim().toLowerCase();
  const category = (options.category ?? 'all').trim();
  const stockFilter = options.stockFilter ?? 'all';

  return products.filter((product) => {
    if (category !== 'all' && product.category.trim().toLowerCase() !== category.toLowerCase()) {
      return false;
    }

    if (stockFilter !== 'all') {
      const state = classifyAdminStockProductState(product);
      if (stockFilter === 'not_configured' && state !== 'not_configured') return false;
      if (
        stockFilter === 'configured' &&
        (state === 'not_configured' || state === 'untracked')
      ) {
        return false;
      }
      if (stockFilter === 'low_or_zero' && state !== 'low_stock' && state !== 'out_of_stock') {
        return false;
      }
      if (stockFilter === 'untracked' && state !== 'untracked') return false;
      if (stockFilter === 'inactive' && product.active) return false;
    }

    if (search) {
      const fields = [
        product.name,
        product.category,
        product.brand,
        product.barcode ?? '',
        product.internal_code ?? '',
      ];
      if (!fields.some((val) => val.toLowerCase().includes(search))) {
        return false;
      }
    }

    return true;
  });
}

export interface InitialStockApplyItemInput {
  product: AdminStockProductRecord;
  mode: 'initial' | 'adjustment';
  quantity: number;
  option: InitialStockConversionOption;
  unit_cost?: number | null;
  min_stock_qty?: number | null;
  allow_negative_stock?: boolean;
  reason?: string;
  notes?: string;
  idempotency_key: string;
}

export interface ValidatedInitialStockEntryPayload {
  product_id: string;
  mode: 'initial' | 'adjustment';
  quantity: number;
  packaging_conversion_id: string | null;
  input_unit: string;
  conversion_factor: number;
  unit_cost?: number | null;
  min_stock_qty?: number | null;
  allow_negative_stock?: boolean;
  reason: string;
  notes: string;
  idempotency_key: string;
}

export function validateInitialStockEntry(
  input: InitialStockApplyItemInput,
): {
  valid: boolean;
  errors: string[];
  baseQuantity: number;
  payload: ValidatedInitialStockEntryPayload | null;
} {
  const errors: string[] = [];
  const { product, mode, quantity, option } = input;

  if (!product.track_stock) {
    errors.push(
      `O produto "${product.name}" está marcado como "Não controlar estoque". Ative o controle antes de lançar saldo.`,
    );
  }

  const requiresAdjustment = doesProductRequireAdjustmentMode(product);
  if (mode === 'initial' && requiresAdjustment) {
    errors.push(
      `O produto "${product.name}" já possui saldo inicial ou movimentações registradas. Use "Ajuste controlado" com justificativa.`,
    );
  }

  if (!Number.isFinite(quantity) || quantity < 0 || quantity > 1_000_000) {
    errors.push(`Informe uma quantidade válida (entre 0 e 1.000.000) para "${product.name}".`);
  }

  if (!Number.isFinite(option.factor) || option.factor <= 0 || option.factor > 10_000) {
    errors.push(`Unidade/conversão inválida para "${product.name}".`);
  }

  const baseQuantity = convertInitialStockQuantity(quantity, option.factor);
  if (baseQuantity > 10_000_000) {
    errors.push(`A quantidade convertida para unidade base excede o limite em "${product.name}".`);
  }

  if (input.unit_cost !== undefined && input.unit_cost !== null) {
    if (!Number.isFinite(input.unit_cost) || input.unit_cost < 0 || input.unit_cost > 1_000_000) {
      errors.push(`Custo unitário inválido para "${product.name}".`);
    }
  }

  if (input.min_stock_qty !== undefined && input.min_stock_qty !== null) {
    if (
      !Number.isFinite(input.min_stock_qty) ||
      input.min_stock_qty < 0 ||
      input.min_stock_qty > 1_000_000
    ) {
      errors.push(`Estoque mínimo inválido para "${product.name}".`);
    }
  }

  const cleanReason = (input.reason ?? '').trim();
  if (mode === 'adjustment' && cleanReason.length < 5) {
    errors.push(
      `Informe uma justificativa obrigatória (mínimo 5 caracteres) para ajustar o estoque de "${product.name}".`,
    );
  }

  if (!input.idempotency_key || input.idempotency_key.trim().length < 8) {
    errors.push(`Chave de idempotência ausente para "${product.name}".`);
  }

  if (errors.length > 0) {
    return { valid: false, errors, baseQuantity, payload: null };
  }

  return {
    valid: true,
    errors: [],
    baseQuantity,
    payload: {
      product_id: product.id,
      mode,
      quantity: Math.round(quantity * 1000) / 1000,
      packaging_conversion_id: option.packagingConversionId,
      input_unit: option.unitName.slice(0, 60),
      conversion_factor: Math.round(option.factor * 1000) / 1000,
      ...(input.unit_cost !== undefined && input.unit_cost !== null
        ? { unit_cost: Math.round(input.unit_cost * 10000) / 10000 }
        : {}),
      ...(input.min_stock_qty !== undefined && input.min_stock_qty !== null
        ? { min_stock_qty: Math.round(input.min_stock_qty * 1000) / 1000 }
        : {}),
      ...(input.allow_negative_stock !== undefined
        ? { allow_negative_stock: input.allow_negative_stock }
        : {}),
      reason: cleanReason.slice(0, 300),
      notes: (input.notes ?? '').trim().slice(0, 600),
      idempotency_key: input.idempotency_key.trim().slice(0, 160),
    },
  };
}

export function validateInitialStockBatch(
  businessSegment: string,
  items: InitialStockApplyItemInput[],
): {
  valid: boolean;
  errors: string[];
  entries: ValidatedInitialStockEntryPayload[];
} {
  if (businessSegment !== 'adega') {
    return {
      valid: false,
      errors: [
        'Saldo quantitativo de estoque é exclusivo de estabelecimentos do segmento Adega.',
      ],
      entries: [],
    };
  }

  if (items.length === 0) {
    return {
      valid: false,
      errors: ['Preencha ao menos um produto pendente para lançar o estoque inicial.'],
      entries: [],
    };
  }

  if (items.length > 200) {
    return {
      valid: false,
      errors: ['Envie no máximo 200 produtos por lote.'],
      entries: [],
    };
  }

  const errors: string[] = [];
  const entries: ValidatedInitialStockEntryPayload[] = [];
  const seenIds = new Set<string>();

  for (const item of items) {
    if (seenIds.has(item.product.id)) {
      errors.push(`Produto duplicado no mesmo lote: "${item.product.name}".`);
      continue;
    }
    seenIds.add(item.product.id);

    const check = validateInitialStockEntry(item);
    if (!check.valid || !check.payload) {
      errors.push(...check.errors);
    } else {
      entries.push(check.payload);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    entries,
  };
}

export interface PackagingConversionFormInput {
  id?: string;
  product_id: string;
  package_label: string;
  package_type: string;
  factor_to_base: number;
  sale_price?: number | null;
  is_default_purchase: boolean;
}

export function validatePackagingConversionInput(
  businessSegment: string,
  input: PackagingConversionFormInput,
): {
  valid: boolean;
  errors: string[];
  payload: PackagingConversionFormInput | null;
} {
  const errors: string[] = [];
  if (businessSegment !== 'adega') {
    errors.push('Conversões de embalagem são exclusivas do segmento Adega.');
  }

  const label = input.package_label.trim().replace(/\s+/g, ' ');
  if (label.length < 2 || label.length > 60) {
    errors.push('Nome da embalagem deve ter entre 2 e 60 caracteres.');
  }

  const pkgType = input.package_type.trim().toLowerCase() || 'pacote';
  if (pkgType.length < 1 || pkgType.length > 40) {
    errors.push('Tipo de embalagem deve ter entre 1 e 40 caracteres.');
  }

  if (!Number.isFinite(input.factor_to_base) || input.factor_to_base <= 0 || input.factor_to_base > 10_000) {
    errors.push('O fator de conversão deve ser maior que zero e até 10.000.');
  }

  if (
    input.sale_price !== undefined &&
    input.sale_price !== null &&
    (!Number.isFinite(input.sale_price) || input.sale_price < 0 || input.sale_price > 100_000)
  ) {
    errors.push('Preço de venda da embalagem deve estar entre R$ 0,00 e R$ 100.000,00.');
  }

  if (errors.length > 0) {
    return { valid: false, errors, payload: null };
  }

  return {
    valid: true,
    errors: [],
    payload: {
      ...(input.id ? { id: input.id } : {}),
      product_id: input.product_id,
      package_label: label,
      package_type: pkgType,
      factor_to_base: Math.round(input.factor_to_base * 1000) / 1000,
      sale_price:
        input.sale_price !== undefined && input.sale_price !== null
          ? Math.round(input.sale_price * 100) / 100
          : null,
      is_default_purchase: Boolean(input.is_default_purchase),
    },
  };
}

export function validateStockStatusReviewUpdate(
  status: 'in_progress' | 'configured' | 'pending_review',
  reviewNote: string,
  businessSegment: string,
  kpis: InitialStockKpis,
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (status === 'pending_review' && reviewNote.trim().length < 3) {
    errors.push('Informe o motivo da pendência de estoque (mínimo 3 caracteres).');
  }

  if (
    status === 'configured' &&
    businessSegment === 'adega' &&
    kpis.pendingTrackedProducts > 0
  ) {
    errors.push(
      `Ainda existem ${kpis.pendingTrackedProducts} produto(s) com controle de estoque sem configuração inicial.`,
    );
  }

  return { valid: errors.length === 0, errors };
}

export function resolveStockMovementTypeLabel(movementType: string): string {
  switch (movementType) {
    case 'initial_stock':
      return 'Estoque inicial';
    case 'adjustment_in':
      return 'Ajuste (entrada)';
    case 'adjustment_out':
      return 'Ajuste (saída)';
    case 'manual_entry':
      return 'Entrada manual';
    case 'manual_exit':
      return 'Saída manual';
    case 'purchase_receipt':
      return 'Recebimento compra';
    case 'inventory_adjustment':
      return 'Inventário físico';
    case 'sale_exit':
      return 'Baixa de venda';
    case 'sale_return':
      return 'Estorno de venda';
    case 'combo_consumption':
      return 'Consumo combo';
    default:
      return movementType || 'Movimentação';
  }
}

export function createAdminStockIdempotencyKey(prefix: string): string {
  const rand =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`.slice(0, 160);
}
