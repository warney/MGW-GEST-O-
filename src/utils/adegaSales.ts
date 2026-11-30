import type {
  AdegaSaleItemInput,
  ComboRecord,
  InventoryBalanceRecord,
  InventoryPackagingConversionRecord,
  ProductRecord,
  SaleLineComponentSnapshot,
  SaleLineItemSnapshot,
  SaleRecord,
  SaleStatus,
} from '../types/finance';
import {
  buildProductConversionOptions,
  formatStockQty,
  roundQty,
  roundUnitCost,
  type ProductConversionOption,
} from './inventory';
import {
  evaluateComboStockAvailability,
  extractNormalizedComboComponents,
  resolveComponentUnitCost,
} from './combosComposition';
import { roundCurrency } from './finance';

export const SALE_STATUS_LABELS: Record<SaleStatus, string> = {
  completed: 'Concluída',
  cancelled: 'Cancelada',
  refunded: 'Estornada',
};

export function normalizeSaleStatus(raw: unknown): SaleStatus {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'cancelled') return 'cancelled';
  if (s === 'refunded') return 'refunded';
  return 'completed';
}

export function isActiveCountedSale(sale: Pick<SaleRecord, 'status'>): boolean {
  return normalizeSaleStatus(sale.status) === 'completed';
}

export function getSaleStatusBadgeSpec(status: SaleStatus | undefined): {
  status: SaleStatus;
  label: string;
  badgeClass: string;
} {
  const normalized = normalizeSaleStatus(status);
  if (normalized === 'cancelled') {
    return {
      status: 'cancelled',
      label: SALE_STATUS_LABELS.cancelled,
      badgeClass: 'bg-red-50 text-[#DC2626] border-[#DC2626]/25',
    };
  }
  if (normalized === 'refunded') {
    return {
      status: 'refunded',
      label: SALE_STATUS_LABELS.refunded,
      badgeClass: 'bg-amber-50 text-[#B45309] border-[#B45309]/25',
    };
  }
  return {
    status: 'completed',
    label: SALE_STATUS_LABELS.completed,
    badgeClass: 'bg-emerald-50 text-[#16A36A] border-[#16A36A]/25',
  };
}

export function createAdegaSaleIdempotencyKey(prefix = 'adg_sale'): string {
  const cleanPrefix = prefix.replace(/[^a-z0-9_-]/gi, '').slice(0, 16) || 'adg_sale';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${cleanPrefix}_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `${cleanPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

export interface AdegaProductSaleOption extends ProductConversionOption {
  unitSalePrice: number;
}

export function buildAdegaProductSaleOptions(
  product: ProductRecord,
  packagingConversions: InventoryPackagingConversionRecord[],
): AdegaProductSaleOption[] {
  const isCigarette = product.category.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === 'cigarros';
  return buildProductConversionOptions(product, packagingConversions)
    .filter((opt) => !isCigarette || opt.source !== 'product_package')
    .filter((opt) => {
      if (!isCigarette || opt.source !== 'custom') return true;
      const conversion = packagingConversions.find((item) => item.id === opt.packagingConversionId);
      return conversion?.salePrice !== null && conversion?.salePrice !== undefined;
    })
    .map((opt) => {
      const conversion = opt.source === 'custom'
        ? packagingConversions.find((item) => item.id === opt.packagingConversionId)
        : null;
      return {
        ...opt,
        unitSalePrice: isCigarette && opt.source === 'custom'
          ? roundCurrency(Math.max(0, Number(conversion?.salePrice) || 0))
          : roundCurrency(Math.max(0, Number(product.unitPrice) || 0) * opt.factorToBase),
      };
    });
}

export interface AdegaCatalogSearchResult {
  exactBarcodeProduct: ProductRecord | null;
  products: ProductRecord[];
  combos: ComboRecord[];
}

export function searchAdegaCatalog(
  query: string,
  products: ProductRecord[],
  combos: ComboRecord[],
): AdegaCatalogSearchResult {
  const activeProducts = products.filter((p) => p.active);
  const activeCombos = combos.filter((c) => c.active);
  const raw = query.trim();
  if (!raw) {
    return {
      exactBarcodeProduct: null,
      products: activeProducts,
      combos: activeCombos,
    };
  }

  const normalizedDigits = raw.replace(/\D/g, '');
  const exactBarcodeProduct =
    normalizedDigits.length >= 8 && normalizedDigits === raw.replace(/\s+/g, '')
      ? activeProducts.find((p) => (p.barcode || '') === normalizedDigits) ?? null
      : null;

  const q = raw.toLowerCase();
  const filteredProducts = activeProducts.filter((p) => {
    if (p.name.toLowerCase().includes(q)) return true;
    if (p.category.toLowerCase().includes(q)) return true;
    if ((p.brand || '').toLowerCase().includes(q)) return true;
    if ((p.internalCode || '').toLowerCase().includes(q)) return true;
    if ((p.barcode || '').includes(raw)) return true;
    return false;
  });

  const filteredCombos = activeCombos.filter((c) => {
    if (c.name.toLowerCase().includes(q)) return true;
    if ((c.description || '').toLowerCase().includes(q)) return true;
    if ((c.category || '').toLowerCase().includes(q)) return true;
    return false;
  });

  return {
    exactBarcodeProduct,
    products: filteredProducts,
    combos: filteredCombos,
  };
}

export interface AdegaCartDraftLine {
  lineKey: string;
  kind: 'product' | 'combo';
  refId: string;
  quantity: number;
  conversionSource?: 'base' | 'product_package' | 'custom';
  packagingConversionId?: string | null;
}

export interface AdegaResolvedCartLine {
  lineKey: string;
  kind: 'product' | 'combo';
  refId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  estimatedUnitCost: number;
  estimatedLineCost: number;
  unitLabel: string;
  conversionFactor: number;
  conversionSource: 'base' | 'product_package' | 'custom';
  packagingConversionId: string | null;
  baseQuantity: number;
  components: SaleLineComponentSnapshot[];
  error?: string;
}

export interface AdegaAggregatedProductDemand {
  productId: string;
  productName: string;
  baseUnitLabel: string;
  requiredBaseQty: number;
  availableQty: number;
  remainingQty: number;
  allowNegativeStock: boolean;
  sufficient: boolean;
}

export interface AdegaCartPlanResult {
  valid: boolean;
  blockingErrors: string[];
  resolvedLines: AdegaResolvedCartLine[];
  demands: AdegaAggregatedProductDemand[];
  subtotalAmount: number;
  discountAmount: number;
  totalAmount: number;
  estimatedTotalCost: number;
  estimatedGrossProfit: number;
  estimatedMarginPercent: number;
  apiItems: AdegaSaleItemInput[];
  snapshotItems: SaleLineItemSnapshot[];
}

export function calculateAdegaCartPlan(params: {
  lines: AdegaCartDraftLine[];
  products: ProductRecord[];
  combos: ComboRecord[];
  balances: InventoryBalanceRecord[];
  packagingConversions: InventoryPackagingConversionRecord[];
  discountAmount?: number;
}): AdegaCartPlanResult {
  const productMap = new Map(params.products.map((p) => [p.id, p]));
  const comboMap = new Map(params.combos.map((c) => [c.id, c]));
  const balanceMap = new Map(params.balances.map((b) => [b.productId, b]));

  const blockingErrors: string[] = [];
  const resolvedLines: AdegaResolvedCartLine[] = [];
  const demandMap = new Map<
    string,
    { productName: string; baseUnitLabel: string; requiredBaseQty: number }
  >();

  let subtotalAmount = 0;
  let estimatedTotalCost = 0;

  for (const line of params.lines) {
    const qty = roundQty(Number(line.quantity) || 0);
    if (qty <= 0 || qty > 10000) {
      blockingErrors.push('Todas as quantidades precisam ser maiores que zero.');
      continue;
    }

    if (line.kind === 'product') {
      const product = productMap.get(line.refId);
      if (!product) {
        blockingErrors.push('Um produto selecionado não foi encontrado no catálogo.');
        continue;
      }
      if (!product.active) {
        blockingErrors.push(`O produto "${product.name}" está inativo e não pode ser vendido.`);
        continue;
      }

      const options = buildAdegaProductSaleOptions(product, params.packagingConversions);
      let chosenOpt: AdegaProductSaleOption | undefined;
      if (line.packagingConversionId) {
        chosenOpt = options.find(
          (o) => o.packagingConversionId === line.packagingConversionId,
        );
        if (!chosenOpt) {
          blockingErrors.push(
            `A embalagem selecionada para "${product.name}" está inativa ou indisponível.`,
          );
          continue;
        }
      } else if (line.conversionSource === 'product_package') {
        chosenOpt = options.find((o) => o.source === 'product_package');
        if (!chosenOpt) {
          blockingErrors.push(
            `O produto "${product.name}" não possui embalagem padrão ativa.`,
          );
          continue;
        }
      } else {
        chosenOpt = options[0];
      }

      const bal = balanceMap.get(product.id);
      const unitBaseCost = resolveComponentUnitCost(product, bal);
      const factor = roundQty(chosenOpt.factorToBase);
      const baseQuantity = roundQty(qty * factor);
      const unitPrice = roundCurrency(chosenOpt.unitSalePrice);
      const lineTotal = roundCurrency(unitPrice * qty);
      const estimatedUnitCost = roundUnitCost(unitBaseCost * factor);
      const estimatedLineCost = roundCurrency(baseQuantity * unitBaseCost);

      subtotalAmount = roundCurrency(subtotalAmount + lineTotal);
      estimatedTotalCost = roundCurrency(estimatedTotalCost + estimatedLineCost);

      if (product.trackStock !== false) {
        const prevDemand = demandMap.get(product.id);
        demandMap.set(product.id, {
          productName: product.name,
          baseUnitLabel: product.saleUnit || 'unidade',
          requiredBaseQty: roundQty((prevDemand?.requiredBaseQty ?? 0) + baseQuantity),
        });
      }

      resolvedLines.push({
        lineKey: line.lineKey,
        kind: 'product',
        refId: product.id,
        name: product.name,
        quantity: qty,
        unitPrice,
        lineTotal,
        estimatedUnitCost,
        estimatedLineCost,
        unitLabel: chosenOpt.unitLabel,
        conversionFactor: factor,
        conversionSource: chosenOpt.source,
        packagingConversionId: chosenOpt.packagingConversionId,
        baseQuantity,
        components: [
          {
            productId: product.id,
            productName: product.name,
            quantityPerUnit: factor,
            totalQuantity: baseQuantity,
            countsAsXSalada: false,
            unitLabel: chosenOpt.unitLabel,
            conversionFactor: factor,
            packagingConversionId: chosenOpt.packagingConversionId,
            baseQuantity,
          },
        ],
      });
    } else {
      if (!Number.isInteger(qty)) {
        blockingErrors.push('A quantidade de combos deve ser um número inteiro.');
        continue;
      }
      const combo = comboMap.get(line.refId);
      if (!combo) {
        blockingErrors.push('Um combo selecionado não foi encontrado.');
        continue;
      }
      if (!combo.active) {
        blockingErrors.push(`O combo "${combo.name}" está inativo e não pode ser vendido.`);
        continue;
      }

      const resolvedComps = extractNormalizedComboComponents(combo, params.products);
      if (resolvedComps.length === 0) {
        blockingErrors.push(
          `O combo "${combo.name}" não possui composição configurada para baixa de estoque.`,
        );
        continue;
      }

      const compSnapshots: SaleLineComponentSnapshot[] = [];
      let comboUnitCost = 0;

      for (const rc of resolvedComps) {
        const compProd = productMap.get(rc.productId);
        const bal = balanceMap.get(rc.productId);
        const storedComp = combo.components?.find((c) => c.productId === rc.productId);
        const compUnitBaseCost = resolveComponentUnitCost(
          compProd || { costPrice: storedComp?.unitCostSnapshot ?? 0 },
          bal,
        );
        const factor = Math.max(0.001, roundQty(rc.conversionFactor || 1));
        const basePerCombo = roundQty(rc.quantity * factor);
        const totalCompBase = roundQty(basePerCombo * qty);
        const unitLabel = rc.unitLabel || compProd?.saleUnit || 'unidade';

        comboUnitCost = roundUnitCost(comboUnitCost + basePerCombo * compUnitBaseCost);

        if (!compProd || compProd.trackStock !== false) {
          const prevDemand = demandMap.get(rc.productId);
          demandMap.set(rc.productId, {
            productName: compProd?.name || `Produto ${rc.productId.slice(0, 6)}`,
            baseUnitLabel: compProd?.saleUnit || 'unidade',
            requiredBaseQty: roundQty((prevDemand?.requiredBaseQty ?? 0) + totalCompBase),
          });
        }

        compSnapshots.push({
          productId: rc.productId,
          productName: compProd?.name || 'Componente',
          quantityPerUnit: roundQty(rc.quantity),
          totalQuantity: totalCompBase,
          countsAsXSalada: false,
          unitLabel,
          conversionFactor: factor,
          packagingConversionId: rc.packagingConversionId ?? null,
          baseQuantity: totalCompBase,
        });
      }

      const unitPrice = roundCurrency(combo.salePrice);
      const lineTotal = roundCurrency(unitPrice * qty);
      const estimatedLineCost = roundCurrency(comboUnitCost * qty);

      subtotalAmount = roundCurrency(subtotalAmount + lineTotal);
      estimatedTotalCost = roundCurrency(estimatedTotalCost + estimatedLineCost);

      resolvedLines.push({
        lineKey: line.lineKey,
        kind: 'combo',
        refId: combo.id,
        name: combo.name,
        quantity: qty,
        unitPrice,
        lineTotal,
        estimatedUnitCost: comboUnitCost,
        estimatedLineCost,
        unitLabel: 'combo',
        conversionFactor: 1,
        conversionSource: 'base',
        packagingConversionId: null,
        baseQuantity: qty,
        components: compSnapshots,
      });
    }
  }

  if (resolvedLines.length === 0 && blockingErrors.length === 0) {
    blockingErrors.push('Adicione ao menos 1 produto ou combo para registrar a venda.');
  }

  const demands: AdegaAggregatedProductDemand[] = Array.from(demandMap.entries()).map(
    ([productId, info]) => {
      const bal = balanceMap.get(productId);
      const availableQty = roundQty(bal?.availableQty ?? 0);
      const allowNegativeStock = Boolean(bal?.allowNegativeStock);
      const remainingQty = roundQty(availableQty - info.requiredBaseQty);
      const sufficient = remainingQty >= 0 || allowNegativeStock;
      if (!sufficient) {
        blockingErrors.push(
          `Estoque insuficiente para "${info.productName}" (disponível: ${formatStockQty(availableQty, info.baseUnitLabel)}, necessário: ${formatStockQty(info.requiredBaseQty, info.baseUnitLabel)}).`,
        );
      }
      return {
        productId,
        productName: info.productName,
        baseUnitLabel: info.baseUnitLabel,
        requiredBaseQty: info.requiredBaseQty,
        availableQty,
        remainingQty,
        allowNegativeStock,
        sufficient,
      };
    },
  );

  const discountAmount = roundCurrency(Math.max(0, Number(params.discountAmount) || 0));
  if (subtotalAmount > 0 && discountAmount >= subtotalAmount) {
    blockingErrors.push('O desconto deve ser menor que o subtotal da venda.');
  }

  const totalAmount = roundCurrency(Math.max(0, subtotalAmount - discountAmount));
  if (resolvedLines.length > 0 && totalAmount <= 0) {
    blockingErrors.push('O total líquido da venda deve ser maior que zero.');
  }

  const estimatedGrossProfit = roundCurrency(totalAmount - estimatedTotalCost);
  const estimatedMarginPercent =
    totalAmount > 0
      ? Math.round(((estimatedGrossProfit / totalAmount) * 100 + Number.EPSILON) * 10) / 10
      : 0;

  const apiItems: AdegaSaleItemInput[] = resolvedLines.map((line) => ({
    kind: line.kind,
    refId: line.refId,
    quantity: line.quantity,
    ...(line.kind === 'product'
      ? {
          conversionSource: line.conversionSource,
          packagingConversionId: line.packagingConversionId,
        }
      : {}),
  }));

  const snapshotItems: SaleLineItemSnapshot[] = resolvedLines.map((line) => ({
    kind: line.kind,
    refId: line.refId,
    name: line.name,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    lineTotal: line.lineTotal,
    estimatedUnitCost: line.estimatedUnitCost,
    xSaladasPerUnit: 0,
    unitLabel: line.unitLabel,
    conversionFactor: line.conversionFactor,
    conversionSource: line.conversionSource,
    packagingConversionId: line.packagingConversionId,
    baseQuantity: line.baseQuantity,
    components: line.components,
  }));

  return {
    valid: blockingErrors.length === 0 && resolvedLines.length > 0 && totalAmount > 0,
    blockingErrors: Array.from(new Set(blockingErrors)),
    resolvedLines,
    demands,
    subtotalAmount,
    discountAmount,
    totalAmount,
    estimatedTotalCost,
    estimatedGrossProfit,
    estimatedMarginPercent,
    apiItems,
    snapshotItems,
  };
}

export function getComboMaxAvailableForAdega(
  combo: ComboRecord,
  products: ProductRecord[],
  balances: InventoryBalanceRecord[],
): ReturnType<typeof evaluateComboStockAvailability> {
  return evaluateComboStockAvailability({
    combo,
    products,
    balances,
    requestedQuantity: 1,
  });
}
