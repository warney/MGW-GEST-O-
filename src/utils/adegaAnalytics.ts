import type {
  AdegaCategorySalesRow,
  AdegaComboAnalysisRow,
  AdegaComboComponentImpactRow,
  AdegaComparisonDeltas,
  AdegaCostCoverageStatus,
  AdegaDailySeriesPoint,
  AdegaMonthlySeriesPoint,
  AdegaPackagingSalesRow,
  AdegaPeriodKpis,
  AdegaPeriodPreset,
  AdegaProductSalesRow,
  AdegaReportFilters,
  AdegaReportsBundle,
  AdegaResolvedRange,
  AdegaSaleStatusBreakdownRow,
  AdegaStockHealthStatus,
  AdegaStockMovementSummary,
  AdegaStockProductRow,
  AdegaStockUnitTurnoverGroup,
} from '../types/adegaReports';
import {
  normalizePaymentMethod,
  type ComboRecord,
  type ExpenseRecord,
  type InventoryBalanceRecord,
  type InventoryDataBundle,
  type InventoryMovementRecord,
  type PaymentMethod,
  type ProductRecord,
  type SaleLineItemSnapshot,
  type SaleRecord,
  type SaleStatus,
  type ShopSettings,
} from '../types/finance';
import { isActiveCountedSale, normalizeSaleStatus, SALE_STATUS_LABELS } from './adegaSales';
import {
  addDays,
  DEFAULT_SHOP_TIMEZONE,
  diffDaysInclusive,
  formatDateInTimezone,
  formatMonthLabelBR,
  formatShortDateBR,
  getLocalTodayDate,
  getMonthBounds,
  getPreviousMonthBounds,
  getSaleOrigin,
  parseLocalDate,
  roundCurrency,
} from './finance';
import { resolveComponentUnitCost } from './combosComposition';
import { roundQty } from './inventory';

export const ADEGA_PERIOD_OPTIONS: Array<{ id: AdegaPeriodPreset; label: string }> = [
  { id: 'today', label: 'Hoje' },
  { id: 'yesterday', label: 'Ontem' },
  { id: 'last7', label: 'Últimos 7 dias' },
  { id: 'last30', label: 'Últimos 30 dias' },
  { id: 'thisMonth', label: 'Este mês' },
  { id: 'lastMonth', label: 'Mês anterior' },
  { id: 'custom', label: 'Personalizado' },
];

export const ADEGA_DEFAULT_FILTERS: AdegaReportFilters = {
  preset: 'thisMonth',
  customStart: '',
  customEnd: '',
  productId: 'all',
  category: 'all',
  saleType: 'all',
};

export function getShopTodayDate(
  timezone?: string,
  now: Date = new Date(),
): string {
  return formatDateInTimezone(now, timezone || DEFAULT_SHOP_TIMEZONE);
}

export function resolveAdegaDateRange(
  preset: AdegaPeriodPreset,
  timezone: string = DEFAULT_SHOP_TIMEZONE,
  customStart?: string,
  customEnd?: string,
  now: Date = new Date(),
): AdegaResolvedRange {
  const tz = timezone?.trim() || DEFAULT_SHOP_TIMEZONE;
  const today = getShopTodayDate(tz, now);
  const currentMonth = getMonthBounds(today);

  let start = today;
  let end = today;
  let prevStart = addDays(today, -1);
  let prevEnd = addDays(today, -1);
  let label = 'Hoje';

  switch (preset) {
    case 'today': {
      start = today;
      end = today;
      prevStart = addDays(today, -1);
      prevEnd = addDays(today, -1);
      label = 'Hoje';
      break;
    }
    case 'yesterday': {
      const yesterday = addDays(today, -1);
      start = yesterday;
      end = yesterday;
      prevStart = addDays(today, -2);
      prevEnd = addDays(today, -2);
      label = 'Ontem';
      break;
    }
    case 'last7': {
      end = today;
      start = addDays(today, -6);
      prevEnd = addDays(start, -1);
      prevStart = addDays(prevEnd, -6);
      label = 'Últimos 7 dias';
      break;
    }
    case 'last30': {
      end = today;
      start = addDays(today, -29);
      prevEnd = addDays(start, -1);
      prevStart = addDays(prevEnd, -29);
      label = 'Últimos 30 dias';
      break;
    }
    case 'thisMonth': {
      start = currentMonth.start;
      end = currentMonth.end;
      const prevMonth = getPreviousMonthBounds(today);
      prevStart = prevMonth.start;
      prevEnd = prevMonth.end;
      label = 'Este mês';
      break;
    }
    case 'lastMonth': {
      const prevMonth = getPreviousMonthBounds(today);
      start = prevMonth.start;
      end = prevMonth.end;
      const twoMonthsAgo = getPreviousMonthBounds(prevMonth.start);
      prevStart = twoMonthsAgo.start;
      prevEnd = twoMonthsAgo.end;
      label = 'Mês anterior';
      break;
    }
    case 'custom': {
      const validStart =
        customStart && /^\d{4}-\d{2}-\d{2}$/.test(customStart)
          ? customStart
          : addDays(today, -6);
      const validEnd =
        customEnd && /^\d{4}-\d{2}-\d{2}$/.test(customEnd) ? customEnd : today;
      if (validStart <= validEnd) {
        start = validStart;
        end = validEnd;
      } else {
        start = validEnd;
        end = validStart;
      }
      const span = diffDaysInclusive(start, end);
      prevEnd = addDays(start, -1);
      prevStart = addDays(prevEnd, -(span - 1));
      label = 'Período personalizado';
      break;
    }
  }

  return {
    preset,
    label,
    start,
    end,
    prevStart,
    prevEnd,
    today,
    monthStart: currentMonth.start,
    monthEnd: currentMonth.end,
    timezone: tz,
  };
}

export function computePercentDelta(
  current: number | null,
  previous: number | null,
): number | null {
  if (current === null || previous === null) return null;
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  if (previous === 0) return null;
  return roundCurrency(((current - previous) / Math.abs(previous)) * 100);
}

interface ResolvedLineEconomics {
  item: SaleLineItemSnapshot;
  effectiveRevenue: number;
  grossLineTotal: number;
  estimatedCost: number;
  hasCostData: boolean;
  isRetroactivelyEstimated: boolean;
  category: string;
  baseQuantity: number;
  conversionFactor: number;
  unitLabel: string;
}

function resolveSaleLines(
  sale: SaleRecord,
  productMap: Map<string, ProductRecord>,
  comboMap: Map<string, ComboRecord>,
  balanceMap: Map<string, InventoryBalanceRecord>,
): ResolvedLineEconomics[] {
  // Snapshots are authoritative. Current catalog/stock costs are estimates only for legacy sales without snapshots.
  const rawItems: SaleLineItemSnapshot[] =
    sale.items && sale.items.length > 0
      ? sale.items
      : [
          {
            kind: 'product',
            refId: 'legacy_sale',
            name: sale.note?.trim() || 'Venda registrada',
            quantity: Math.max(1, Number(sale.quantity) || 1),
            unitPrice: Math.max(0, Number(sale.unitPrice) || 0),
            lineTotal: Math.max(0, Number(sale.totalAmount) || 0),
            estimatedUnitCost: 0,
            xSaladasPerUnit: 0,
            components: [],
            unitLabel: 'unidade',
            conversionFactor: 1,
            baseQuantity: Math.max(1, Number(sale.quantity) || 1),
          },
        ];

  const itemsGrossSum = rawItems.reduce(
    (acc, it) => acc + Math.max(0, Number(it.lineTotal) || 0),
    0,
  );
  const netSaleTotal = Math.max(0, Number(sale.totalAmount) || 0);
  const deliveryFee = Math.max(0, Number(sale.deliveryFee) || 0);
  // Delivery is revenue of the delivery service, not of product categories.
  const merchandiseNetTotal = Math.max(0, netSaleTotal - deliveryFee);
  const discountRatio =
    itemsGrossSum > 0
      ? Math.min(1, merchandiseNetTotal / itemsGrossSum)
      : 1;

  return rawItems.map((it) => {
    const qty = Math.max(0, Number(it.quantity) || 0);
    const factor = Math.max(0.001, Number(it.conversionFactor) || 1);
    const baseQuantity =
      it.baseQuantity !== undefined && it.baseQuantity > 0
        ? roundQty(Number(it.baseQuantity))
        : roundQty(qty * factor);
    const grossLineTotal = roundCurrency(Math.max(0, Number(it.lineTotal) || 0));
    const effectiveRevenue = roundCurrency(grossLineTotal * discountRatio);

    let estimatedCost = 0;
    let hasCostData = false;
    let isRetroactivelyEstimated = false;
    let category = 'Sem categoria';
    let unitLabel = (it.unitLabel || '').trim();

    if (it.kind === 'combo') {
      const combo = comboMap.get(it.refId);
      category = combo?.category?.trim() || 'Combos';
      unitLabel = unitLabel || 'combo';

      const snapUnitCost = Number(it.estimatedUnitCost);
      if (Number.isFinite(snapUnitCost) && snapUnitCost > 0 && qty > 0) {
        estimatedCost = roundCurrency(snapUnitCost * qty);
        hasCostData = true;
      } else if (combo && qty > 0) {
        const components = combo.components ?? [];
        if (components.length > 0) {
          let componentsCost = 0;
          let allComponentsCosted = true;
          for (const component of components) {
            const componentProduct = productMap.get(component.productId);
            if (!componentProduct) {
              allComponentsCosted = false;
              break;
            }
            const componentCost = resolveComponentUnitCost(
              componentProduct,
              balanceMap.get(component.productId),
            );
            if (componentCost <= 0) {
              allComponentsCosted = false;
              break;
            }
            const componentBaseQty = Number(component.baseQuantity) > 0
              ? Number(component.baseQuantity)
              : Math.max(0, Number(component.quantity) || 0) *
                Math.max(0.001, Number(component.conversionFactor) || 1);
            componentsCost += componentBaseQty * componentCost;
          }
          if (allComponentsCosted && componentsCost > 0) {
            estimatedCost = roundCurrency(componentsCost * qty);
            hasCostData = true;
            isRetroactivelyEstimated = true;
          }
        } else if (Number(combo.estimatedCost) > 0) {
          estimatedCost = roundCurrency(Number(combo.estimatedCost) * qty);
          hasCostData = true;
          isRetroactivelyEstimated = true;
        }
      }
    } else {
      const prod = productMap.get(it.refId);
      const bal = balanceMap.get(it.refId);
      category = prod?.category?.trim() || 'Produtos (histórico)';
      unitLabel = unitLabel || prod?.saleUnit || 'unidade';

      const snapUnitCost = Number(it.estimatedUnitCost);
      if (Number.isFinite(snapUnitCost) && snapUnitCost > 0 && qty > 0) {
        estimatedCost = roundCurrency(snapUnitCost * qty);
        hasCostData = true;
      } else if (prod && qty > 0) {
        const currentUnitCost = resolveComponentUnitCost(prod, bal);
        if (currentUnitCost > 0) {
          estimatedCost = roundCurrency(currentUnitCost * baseQuantity);
          hasCostData = true;
          isRetroactivelyEstimated = true;
        }
      }
    }

    return {
      item: it,
      effectiveRevenue,
      grossLineTotal,
      estimatedCost,
      hasCostData,
      isRetroactivelyEstimated,
      category,
      baseQuantity,
      conversionFactor: factor,
      unitLabel: unitLabel || 'unidade',
    };
  });
}

function lineMatchesProductOrCategory(
  line: ResolvedLineEconomics,
  filters: AdegaReportFilters,
  comboMap: Map<string, ComboRecord>,
): boolean {
  if (filters.productId !== 'all') {
    if (line.item.kind === 'product') {
      if (line.item.refId !== filters.productId) return false;
    } else {
      const hasCompInSnapshot = line.item.components?.some(
        (c) => c.productId === filters.productId,
      );
      const combo = comboMap.get(line.item.refId);
      const hasCompInCombo =
        combo?.components?.some((c) => c.productId === filters.productId) ||
        combo?.items.some((i) => i.productId === filters.productId);
      if (!hasCompInSnapshot && !hasCompInCombo) return false;
    }
  }

  if (filters.category !== 'all') {
    if (line.category.toLowerCase() !== filters.category.toLowerCase()) {
      return false;
    }
  }

  if (filters.saleType === 'combos_only' && line.item.kind !== 'combo') {
    return false;
  }
  if (filters.saleType === 'products_only' && line.item.kind !== 'product') {
    return false;
  }

  return true;
}

export function saleMatchesReportFilters(
  sale: SaleRecord,
  filters: AdegaReportFilters,
  productMap: Map<string, ProductRecord>,
  comboMap: Map<string, ComboRecord>,
  balanceMap: Map<string, InventoryBalanceRecord>,
): boolean {
  const status = normalizeSaleStatus(sale.status);
  const origin = getSaleOrigin(sale);

  if (filters.saleType === 'manual' && origin !== 'manual') return false;
  if (filters.saleType === 'online' && origin !== 'online') return false;
  if (
    filters.saleType === 'cancelled_or_refunded' &&
    status !== 'cancelled' &&
    status !== 'refunded'
  ) {
    return false;
  }

  if (
    filters.productId === 'all' &&
    filters.category === 'all' &&
    filters.saleType !== 'combos_only' &&
    filters.saleType !== 'products_only'
  ) {
    return true;
  }

  const lines = resolveSaleLines(sale, productMap, comboMap, balanceMap);
  return lines.some((l) => lineMatchesProductOrCategory(l, filters, comboMap));
}

function computePeriodKpisWindow(params: {
  sales: SaleRecord[];
  expenses: ExpenseRecord[];
  startDate: string;
  endDate: string;
  productMap: Map<string, ProductRecord>;
  comboMap: Map<string, ComboRecord>;
  balanceMap: Map<string, InventoryBalanceRecord>;
  filters?: AdegaReportFilters;
}): AdegaPeriodKpis {
  const {
    sales,
    expenses,
    startDate,
    endDate,
    productMap,
    comboMap,
    balanceMap,
    filters,
  } = params;

  const hasSubFilter = Boolean(
    filters &&
      (filters.productId !== 'all' ||
        filters.category !== 'all' ||
        filters.saleType === 'combos_only' ||
        filters.saleType === 'products_only'),
  );

  let revenue = 0;
  let grossSubtotalBeforeDiscounts = 0;
  let discountsTotal = 0;
  let salesCount = 0;
  let estimatedCost = 0;
  let costedRevenue = 0;
  let uncostedItemsCount = 0;
  let retroactivelyEstimatedItemsCount = 0;
  let totalItemsCount = 0;
  let cancelledCount = 0;
  let cancelledAmount = 0;
  let refundedCount = 0;
  let refundedAmount = 0;
  let manualRevenue = 0;
  let manualCount = 0;
  let onlineRevenue = 0;
  let onlineCount = 0;
  let deliveryFeesTotal = 0;

  for (const sale of sales) {
    if (sale.date < startDate || sale.date > endDate) continue;
    if (
      filters &&
      !saleMatchesReportFilters(sale, filters, productMap, comboMap, balanceMap)
    ) {
      continue;
    }

    const status = normalizeSaleStatus(sale.status);
    const resolvedLines = resolveSaleLines(sale, productMap, comboMap, balanceMap);
    const matchingLines =
      hasSubFilter && filters
        ? resolvedLines.filter((l) =>
            lineMatchesProductOrCategory(l, filters, comboMap),
          )
        : resolvedLines;

    const saleRevenue = hasSubFilter
      ? roundCurrency(matchingLines.reduce((acc, l) => acc + l.effectiveRevenue, 0))
      : roundCurrency(Math.max(0, Number(sale.totalAmount) || 0));

    if (status === 'cancelled') {
      cancelledCount += 1;
      cancelledAmount = roundCurrency(cancelledAmount + saleRevenue);
      continue;
    }
    if (status === 'refunded') {
      refundedCount += 1;
      refundedAmount = roundCurrency(refundedAmount + saleRevenue);
      continue;
    }

    salesCount += 1;
    revenue = roundCurrency(revenue + saleRevenue);

    const discount = Math.max(0, Number(sale.discountAmount) || 0);
    const subtotal =
      sale.subtotalAmount !== null && sale.subtotalAmount !== undefined
        ? Math.max(0, Number(sale.subtotalAmount))
        : roundCurrency(sale.totalAmount + discount);

    if (hasSubFilter) {
      const subGross = roundCurrency(
        matchingLines.reduce((acc, l) => acc + l.grossLineTotal, 0),
      );
      grossSubtotalBeforeDiscounts = roundCurrency(
        grossSubtotalBeforeDiscounts + subGross,
      );
      discountsTotal = roundCurrency(
        discountsTotal + Math.max(0, subGross - saleRevenue),
      );
    } else {
      grossSubtotalBeforeDiscounts = roundCurrency(
        grossSubtotalBeforeDiscounts + subtotal,
      );
      discountsTotal = roundCurrency(discountsTotal + discount);
    }

    if (getSaleOrigin(sale) === 'online') {
      onlineCount += 1;
      onlineRevenue = roundCurrency(onlineRevenue + saleRevenue);
      deliveryFeesTotal = roundCurrency(
        deliveryFeesTotal + Math.max(0, Number(sale.deliveryFee) || 0),
      );
    } else {
      manualCount += 1;
      manualRevenue = roundCurrency(manualRevenue + saleRevenue);
    }

    for (const line of matchingLines) {
      totalItemsCount += 1;
      if (line.hasCostData) {
        if (line.isRetroactivelyEstimated) retroactivelyEstimatedItemsCount += 1;
        estimatedCost = roundCurrency(estimatedCost + line.estimatedCost);
        costedRevenue = roundCurrency(costedRevenue + line.effectiveRevenue);
      } else {
        uncostedItemsCount += 1;
      }
    }
  }

  let expensesTotal = 0;
  for (const exp of expenses) {
    if (exp.date >= startDate && exp.date <= endDate) {
      expensesTotal = roundCurrency(
        expensesTotal + Math.max(0, Number(exp.amount) || 0),
      );
    }
  }

  let costCoverage: AdegaCostCoverageStatus = 'unavailable';
  if (totalItemsCount > 0 && uncostedItemsCount === 0) {
    costCoverage = 'complete';
  } else if (totalItemsCount > 0 && uncostedItemsCount < totalItemsCount) {
    costCoverage = 'partial';
  }

  // O lucro só é apresentado quando todos os itens têm custo conhecido (snapshot ou estimativa atual identificada).
  const grossProfit =
    costCoverage === 'complete'
      ? roundCurrency(costedRevenue - estimatedCost)
      : null;
  const grossMarginPercent =
    grossProfit !== null && costedRevenue > 0
      ? roundCurrency((grossProfit / costedRevenue) * 100)
      : null;

  const averageTicket =
    salesCount > 0 ? roundCurrency(revenue / salesCount) : 0;
  const financialResult = roundCurrency(revenue - expensesTotal);

  return {
    revenue,
    grossSubtotalBeforeDiscounts,
    discountsTotal,
    salesCount,
    averageTicket,
    estimatedCost,
    costedRevenue,
    grossProfit,
    grossMarginPercent,
    costCoverage,
    uncostedItemsCount,
    retroactivelyEstimatedItemsCount,
    totalItemsCount,
    expensesTotal,
    financialResult,
    cancelledCount,
    cancelledAmount,
    refundedCount,
    refundedAmount,
    manualRevenue,
    manualCount,
    onlineRevenue,
    onlineCount,
    deliveryFeesTotal,
  };
}

function classifyStockHealth(
  availableQty: number,
  minStockQty: number,
): AdegaStockHealthStatus {
  if (availableQty <= 0) return 'out_of_stock';
  if (minStockQty > 0 && availableQty <= minStockQty) return 'low';
  if (minStockQty > 0 && availableQty <= minStockQty * 1.25) return 'near_minimum';
  return 'healthy';
}

export function computeAdegaAnalyticsBundle(params: {
  establishmentName: string;
  sales: SaleRecord[];
  expenses: ExpenseRecord[];
  products: ProductRecord[];
  combos: ComboRecord[];
  inventory: InventoryDataBundle;
  settings: ShopSettings;
  filters?: Partial<AdegaReportFilters>;
  now?: Date;
}): AdegaReportsBundle {
  const timezone = params.settings.timezone?.trim() || DEFAULT_SHOP_TIMEZONE;
  const now = params.now ?? new Date();
  const filters: AdegaReportFilters = {
    ...ADEGA_DEFAULT_FILTERS,
    ...params.filters,
  };

  const range = resolveAdegaDateRange(
    filters.preset,
    timezone,
    filters.customStart,
    filters.customEnd,
    now,
  );

  const productMap = new Map(params.products.map((p) => [p.id, p]));
  const comboMap = new Map(params.combos.map((c) => [c.id, c]));
  const balanceMap = new Map(
    params.inventory.balances.map((b) => [b.productId, b]),
  );

  const hasProductOrCategoryFilter =
    filters.productId !== 'all' ||
    filters.category !== 'all' ||
    filters.saleType !== 'all';

  const todayKpis = computePeriodKpisWindow({
    sales: params.sales,
    expenses: params.expenses,
    startDate: range.today,
    endDate: range.today,
    productMap,
    comboMap,
    balanceMap,
  });

  const monthKpis = computePeriodKpisWindow({
    sales: params.sales,
    expenses: params.expenses,
    startDate: range.monthStart,
    endDate: range.monthEnd,
    productMap,
    comboMap,
    balanceMap,
  });

  const periodKpis = computePeriodKpisWindow({
    sales: params.sales,
    expenses: params.expenses,
    startDate: range.start,
    endDate: range.end,
    productMap,
    comboMap,
    balanceMap,
    filters,
  });

  const previousPeriodKpis = computePeriodKpisWindow({
    sales: params.sales,
    expenses: params.expenses,
    startDate: range.prevStart,
    endDate: range.prevEnd,
    productMap,
    comboMap,
    balanceMap,
    filters,
  });

  const deltas: AdegaComparisonDeltas = {
    revenueDeltaPct: computePercentDelta(
      periodKpis.revenue,
      previousPeriodKpis.revenue,
    ),
    salesCountDeltaPct: computePercentDelta(
      periodKpis.salesCount,
      previousPeriodKpis.salesCount,
    ),
    averageTicketDeltaPct: computePercentDelta(
      periodKpis.averageTicket,
      previousPeriodKpis.averageTicket,
    ),
    grossProfitDeltaPct: computePercentDelta(
      periodKpis.grossProfit,
      previousPeriodKpis.grossProfit,
    ),
    expensesDeltaPct: computePercentDelta(
      periodKpis.expensesTotal,
      previousPeriodKpis.expensesTotal,
    ),
    financialResultDeltaPct: computePercentDelta(
      periodKpis.financialResult,
      previousPeriodKpis.financialResult,
    ),
  };

  // Vendas & Despesas filtradas no período
  const filteredSales = params.sales
    .filter(
      (s) =>
        s.date >= range.start &&
        s.date <= range.end &&
        saleMatchesReportFilters(s, filters, productMap, comboMap, balanceMap),
    )
    .slice()
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.createdAtMs - a.createdAtMs,
    );

  const filteredExpenses = params.expenses
    .filter((e) => e.date >= range.start && e.date <= range.end)
    .slice()
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.createdAtMs - a.createdAtMs,
    );

  // Série diária entre range.start e range.end (limitando renderizacao a no max 92 dias por clareza)
  const totalDays = diffDaysInclusive(range.start, range.end);
  const seriesStart =
    totalDays > 92 ? addDays(range.end, -91) : range.start;
  const dailySeries: AdegaDailySeriesPoint[] = [];
  let cursor = seriesStart;
  let guard = 0;
  while (cursor <= range.end && guard < 120) {
    const dayKpi = computePeriodKpisWindow({
      sales: params.sales,
      expenses: params.expenses,
      startDate: cursor,
      endDate: cursor,
      productMap,
      comboMap,
      balanceMap,
      filters,
    });
    dailySeries.push({
      date: cursor,
      label: formatShortDateBR(cursor),
      revenue: dayKpi.revenue,
      estimatedCost: dayKpi.estimatedCost,
      grossProfit: dayKpi.grossProfit,
      expenses: dayKpi.expensesTotal,
      financialResult: dayKpi.financialResult,
      salesCount: dayKpi.salesCount,
    });
    cursor = addDays(cursor, 1);
    guard += 1;
  }

  // Série mensal (últimos 6 meses até range.end)
  const monthlySeries: AdegaMonthlySeriesPoint[] = [];
  const endDateObj = parseLocalDate(range.end);
  for (let i = 5; i >= 0; i -= 1) {
    const refDate = new Date(
      endDateObj.getFullYear(),
      endDateObj.getMonth() - i,
      1,
      12,
      0,
      0,
      0,
    );
    const monthKey = getLocalTodayDate(refDate).slice(0, 7);
    const bounds = getMonthBounds(`${monthKey}-01`);
    const mKpi = computePeriodKpisWindow({
      sales: params.sales,
      expenses: params.expenses,
      startDate: bounds.start,
      endDate: bounds.end,
      productMap,
      comboMap,
      balanceMap,
      filters,
    });
    monthlySeries.push({
      monthKey,
      label: formatMonthLabelBR(monthKey),
      revenue: mKpi.revenue,
      estimatedCost: mKpi.estimatedCost,
      grossProfit: mKpi.grossProfit,
      expenses: mKpi.expensesTotal,
      financialResult: mKpi.financialResult,
      salesCount: mKpi.salesCount,
    });
  }

  // Agregações de Produtos, Categorias, Embalagens, Combos e Pagamentos
  const productAggMap = new Map<string, AdegaProductSalesRow>();
  const categoryAggMap = new Map<
    string,
    {
      category: string;
      salesLinesCount: number;
      revenue: number;
      estimatedCost: number;
      costedRevenue: number;
      hasAnyCost: boolean;
    }
  >();
  const packagingAggMap = new Map<string, AdegaPackagingSalesRow>();
  const comboAggMap = new Map<
    string,
    {
      comboId: string;
      name: string;
      category: string;
      active: boolean;
      quantitySold: number;
      revenue: number;
      estimatedCost: number;
      costedRevenue: number;
      hasAnyCost: boolean;
      hasMissingCost: boolean;
      componentsMap: Map<
        string,
        {
          productId: string;
          productName: string;
          unitLabel: string;
          totalBaseQtyConsumed: number;
          estimatedCostTotal: number;
        }
      >;
    }
  >();
  const comboComponentGlobalMap = new Map<
    string,
    {
      productId: string;
      productName: string;
      unitLabel: string;
      totalBaseQtyConsumed: number;
      estimatedCostTotal: number;
      comboIds: Set<string>;
    }
  >();
  const paymentMap = new Map<PaymentMethod, { ordersCount: number; amount: number }>();

  const statusCounts: Record<SaleStatus, { count: number; amount: number }> = {
    completed: { count: 0, amount: 0 },
    cancelled: { count: 0, amount: 0 },
    refunded: { count: 0, amount: 0 },
  };

  for (const sale of filteredSales) {
    const status = normalizeSaleStatus(sale.status);
    const resolvedLines = resolveSaleLines(sale, productMap, comboMap, balanceMap);
    const matchingLines = hasProductOrCategoryFilter
      ? resolvedLines.filter((l) =>
          lineMatchesProductOrCategory(l, filters, comboMap),
        )
      : resolvedLines;

    const saleRevenueForFilter = hasProductOrCategoryFilter
      ? roundCurrency(
          matchingLines.reduce((acc, l) => acc + l.effectiveRevenue, 0),
        )
      : roundCurrency(Math.max(0, Number(sale.totalAmount) || 0));

    statusCounts[status].count += 1;
    statusCounts[status].amount = roundCurrency(
      statusCounts[status].amount + saleRevenueForFilter,
    );

    if (!isActiveCountedSale(sale)) continue;

    const pm = normalizePaymentMethod(sale.paymentMethod);
    const prevPm = paymentMap.get(pm) ?? { ordersCount: 0, amount: 0 };
    paymentMap.set(pm, {
      ordersCount: prevPm.ordersCount + 1,
      amount: roundCurrency(prevPm.amount + saleRevenueForFilter),
    });

    for (const line of matchingLines) {
      // Categoria
      const catKey = line.category;
      const prevCat = categoryAggMap.get(catKey) ?? {
        category: catKey,
        salesLinesCount: 0,
        revenue: 0,
        estimatedCost: 0,
        costedRevenue: 0,
        hasAnyCost: false,
      };
      categoryAggMap.set(catKey, {
        category: catKey,
        salesLinesCount: prevCat.salesLinesCount + 1,
        revenue: roundCurrency(prevCat.revenue + line.effectiveRevenue),
        estimatedCost: roundCurrency(prevCat.estimatedCost + line.estimatedCost),
        costedRevenue: roundCurrency(
          prevCat.costedRevenue + (line.hasCostData ? line.effectiveRevenue : 0),
        ),
        hasAnyCost: prevCat.hasAnyCost || line.hasCostData,
      });

      if (line.item.kind === 'product') {
        const prodId = line.item.refId;
        const prod = productMap.get(prodId);
        const existingProd = productAggMap.get(prodId) ?? {
          productId: prodId,
          name: line.item.name || prod?.name || 'Produto histórico',
          category: line.category,
          brand: prod?.brand || '',
          baseUnit: prod?.saleUnit || line.unitLabel || 'unidade',
          active: prod ? prod.active : false,
          isHistoricalSnapshotOnly: !prod,
          quantityBaseSold: 0,
          packageLinesCount: 0,
          revenue: 0,
          averageSalePricePerBase: 0,
          estimatedCost: 0,
          grossProfit: null,
          grossMarginPercent: null,
          hasMissingCost: false,
          directSalesRevenue: 0,
          directSalesBaseQty: 0,
          comboComponentBaseQty: 0,
        };

        const nextBaseQty = roundQty(
          existingProd.quantityBaseSold + line.baseQuantity,
        );
        const nextDirectQty = roundQty(
          existingProd.directSalesBaseQty + line.baseQuantity,
        );
        const nextRev = roundCurrency(
          existingProd.revenue + line.effectiveRevenue,
        );
        const nextDirectRev = roundCurrency(
          existingProd.directSalesRevenue + line.effectiveRevenue,
        );
        const nextCost = roundCurrency(
          existingProd.estimatedCost + line.estimatedCost,
        );
        const nextMissingCost = existingProd.hasMissingCost || !line.hasCostData;

        productAggMap.set(prodId, {
          ...existingProd,
          quantityBaseSold: nextBaseQty,
          directSalesBaseQty: nextDirectQty,
          packageLinesCount: existingProd.packageLinesCount + 1,
          revenue: nextRev,
          directSalesRevenue: nextDirectRev,
          averageSalePricePerBase:
            nextDirectQty > 0 ? roundCurrency(nextDirectRev / nextDirectQty) : 0,
          estimatedCost: nextCost,
          hasMissingCost: nextMissingCost,
          grossProfit:
            nextCost > 0 || !nextMissingCost
              ? roundCurrency(nextRev - nextCost)
              : null,
          grossMarginPercent:
            (nextCost > 0 || !nextMissingCost) && nextRev > 0
              ? roundCurrency(((nextRev - nextCost) / nextRev) * 100)
              : null,
        });

        // Por unidade / embalagem
        const pkgKey = `${prodId}::${line.unitLabel}::${line.conversionFactor}`;
        const prevPkg = packagingAggMap.get(pkgKey) ?? {
          key: pkgKey,
          productId: prodId,
          productName: line.item.name || prod?.name || 'Produto histórico',
          category: line.category,
          unitLabel: line.unitLabel,
          conversionFactor: line.conversionFactor,
          quantitySoldInPackage: 0,
          baseQuantitySold: 0,
          baseUnit: prod?.saleUnit || 'unidade',
          revenue: 0,
          averagePackagePrice: 0,
        };
        const nextPkgQty = roundQty(
          prevPkg.quantitySoldInPackage + (Number(line.item.quantity) || 0),
        );
        const nextPkgRev = roundCurrency(prevPkg.revenue + line.effectiveRevenue);
        packagingAggMap.set(pkgKey, {
          ...prevPkg,
          quantitySoldInPackage: nextPkgQty,
          baseQuantitySold: roundQty(prevPkg.baseQuantitySold + line.baseQuantity),
          revenue: nextPkgRev,
          averagePackagePrice:
            nextPkgQty > 0 ? roundCurrency(nextPkgRev / nextPkgQty) : 0,
        });
      } else {
        // Combo line
        const comboId = line.item.refId;
        const combo = comboMap.get(comboId);
        const existingCombo = comboAggMap.get(comboId) ?? {
          comboId,
          name: line.item.name || combo?.name || 'Combo histórico',
          category: line.category,
          active: combo ? combo.active : false,
          quantitySold: 0,
          revenue: 0,
          estimatedCost: 0,
          costedRevenue: 0,
          hasAnyCost: false,
          hasMissingCost: false,
          componentsMap: new Map(),
        };

        const comboQty = Math.max(0, Number(line.item.quantity) || 0);
        existingCombo.quantitySold = roundQty(
          existingCombo.quantitySold + comboQty,
        );
        existingCombo.revenue = roundCurrency(
          existingCombo.revenue + line.effectiveRevenue,
        );
        existingCombo.estimatedCost = roundCurrency(
          existingCombo.estimatedCost + line.estimatedCost,
        );
        if (line.hasCostData) {
          existingCombo.costedRevenue = roundCurrency(
            existingCombo.costedRevenue + line.effectiveRevenue,
          );
          existingCombo.hasAnyCost = true;
        } else {
          existingCombo.hasMissingCost = true;
        }

        const comps = line.item.components || [];
        for (const comp of comps) {
          const cp = productMap.get(comp.productId);
          const bal = balanceMap.get(comp.productId);
          const compBaseQty =
            comp.baseQuantity !== undefined && comp.baseQuantity > 0
              ? roundQty(comp.baseQuantity)
              : comp.totalQuantity > 0
                ? roundQty(comp.totalQuantity)
                : roundQty((comp.quantityPerUnit || 1) * comboQty);
          const compUnitCost = resolveComponentUnitCost(cp ?? { costPrice: 0 }, bal);
          const compCostTotal = roundCurrency(compUnitCost * compBaseQty);
          const compUnitLabel = cp?.saleUnit || comp.unitLabel || 'unidade';

          // Impacto dentro do combo
          const prevComboComp = existingCombo.componentsMap.get(comp.productId) ?? {
            productId: comp.productId,
            productName: comp.productName || cp?.name || 'Componente histórico',
            unitLabel: compUnitLabel,
            totalBaseQtyConsumed: 0,
            estimatedCostTotal: 0,
          };
          prevComboComp.totalBaseQtyConsumed = roundQty(
            prevComboComp.totalBaseQtyConsumed + compBaseQty,
          );
          prevComboComp.estimatedCostTotal = roundCurrency(
            prevComboComp.estimatedCostTotal + compCostTotal,
          );
          existingCombo.componentsMap.set(comp.productId, prevComboComp);

          // Impacto global nos componentes de combo
          const prevGlobal = comboComponentGlobalMap.get(comp.productId) ?? {
            productId: comp.productId,
            productName: comp.productName || cp?.name || 'Componente histórico',
            unitLabel: compUnitLabel,
            totalBaseQtyConsumed: 0,
            estimatedCostTotal: 0,
            comboIds: new Set<string>(),
          };
          prevGlobal.totalBaseQtyConsumed = roundQty(
            prevGlobal.totalBaseQtyConsumed + compBaseQty,
          );
          prevGlobal.estimatedCostTotal = roundCurrency(
            prevGlobal.estimatedCostTotal + compCostTotal,
          );
          prevGlobal.comboIds.add(comboId);
          comboComponentGlobalMap.set(comp.productId, prevGlobal);

          // Acumula também consumo via combo no produto correspondente se sem filtro ou se bate com o produto
          if (filters.productId === 'all' || filters.productId === comp.productId) {
            const existingP = productAggMap.get(comp.productId) ?? {
              productId: comp.productId,
              name: comp.productName || cp?.name || 'Produto histórico',
              category: cp?.category || 'Sem categoria',
              brand: cp?.brand || '',
              baseUnit: compUnitLabel,
              active: cp ? cp.active : false,
              isHistoricalSnapshotOnly: !cp,
              quantityBaseSold: 0,
              packageLinesCount: 0,
              revenue: 0,
              averageSalePricePerBase: 0,
              estimatedCost: 0,
              grossProfit: null,
              grossMarginPercent: null,
              hasMissingCost: compUnitCost <= 0,
              directSalesRevenue: 0,
              directSalesBaseQty: 0,
              comboComponentBaseQty: 0,
            };
            existingP.quantityBaseSold = roundQty(
              existingP.quantityBaseSold + compBaseQty,
            );
            existingP.comboComponentBaseQty = roundQty(
              existingP.comboComponentBaseQty + compBaseQty,
            );
            productAggMap.set(comp.productId, existingP);
          }
        }

        comboAggMap.set(comboId, existingCombo);
      }
    }
  }

  const productSales = Array.from(productAggMap.values()).sort(
    (a, b) =>
      b.revenue - a.revenue ||
      b.quantityBaseSold - a.quantityBaseSold ||
      a.name.localeCompare(b.name, 'pt-BR'),
  );

  const totalCatRevenue = Array.from(categoryAggMap.values()).reduce(
    (acc, c) => acc + c.revenue,
    0,
  );
  const categorySales: AdegaCategorySalesRow[] = Array.from(
    categoryAggMap.values(),
  )
    .map((c) => {
      const grossProfit = c.hasAnyCost
        ? roundCurrency(c.costedRevenue - c.estimatedCost)
        : null;
      return {
        category: c.category,
        salesLinesCount: c.salesLinesCount,
        revenue: c.revenue,
        estimatedCost: c.estimatedCost,
        grossProfit,
        sharePercent:
          totalCatRevenue > 0
            ? roundCurrency((c.revenue / totalCatRevenue) * 100)
            : 0,
      };
    })
    .sort((a, b) => b.revenue - a.revenue);

  const packagingSales = Array.from(packagingAggMap.values()).sort(
    (a, b) =>
      b.revenue - a.revenue ||
      b.baseQuantitySold - a.baseQuantitySold,
  );

  const comboAnalysis: AdegaComboAnalysisRow[] = Array.from(
    comboAggMap.values(),
  )
    .map((c) => {
      const grossProfit = c.hasAnyCost
        ? roundCurrency(c.costedRevenue - c.estimatedCost)
        : null;
      const grossMarginPercent =
        grossProfit !== null && c.costedRevenue > 0
          ? roundCurrency((grossProfit / c.costedRevenue) * 100)
          : null;
      return {
        comboId: c.comboId,
        name: c.name,
        category: c.category,
        active: c.active,
        quantitySold: c.quantitySold,
        revenue: c.revenue,
        averageSalePrice:
          c.quantitySold > 0 ? roundCurrency(c.revenue / c.quantitySold) : 0,
        estimatedCost: c.estimatedCost,
        grossProfit,
        grossMarginPercent,
        hasMissingCost: c.hasMissingCost,
        componentsCount: c.componentsMap.size,
        componentsSummary: Array.from(c.componentsMap.values()).sort(
          (a, b) => b.totalBaseQtyConsumed - a.totalBaseQtyConsumed,
        ),
      };
    })
    .sort((a, b) => b.revenue - a.revenue || b.quantitySold - a.quantitySold);

  const comboComponentImpact: AdegaComboComponentImpactRow[] = Array.from(
    comboComponentGlobalMap.values(),
  )
    .map((item) => ({
      productId: item.productId,
      productName: item.productName,
      unitLabel: item.unitLabel,
      totalBaseQtyConsumed: item.totalBaseQtyConsumed,
      estimatedCostTotal: item.estimatedCostTotal,
      combosAppearingCount: item.comboIds.size,
    }))
    .sort(
      (a, b) =>
        b.totalBaseQtyConsumed - a.totalBaseQtyConsumed ||
        b.estimatedCostTotal - a.estimatedCostTotal,
    );

  // Pagamentos
  const totalPmRevenue = Array.from(paymentMap.values()).reduce(
    (acc, p) => acc + p.amount,
    0,
  );
  const paymentBreakdown = Array.from(paymentMap.entries())
    .map(([paymentMethod, data]) => ({
      paymentMethod,
      ordersCount: data.ordersCount,
      amount: data.amount,
      sharePercent:
        totalPmRevenue > 0
          ? roundCurrency((data.amount / totalPmRevenue) * 100)
          : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  // Categorias de Despesas
  const expCatMap = new Map<string, { count: number; amount: number }>();
  for (const e of filteredExpenses) {
    const key = e.category || 'Outros';
    const prev = expCatMap.get(key) ?? { count: 0, amount: 0 };
    expCatMap.set(key, {
      count: prev.count + 1,
      amount: roundCurrency(prev.amount + Math.max(0, Number(e.amount) || 0)),
    });
  }
  const totalExpAmt = Array.from(expCatMap.values()).reduce(
    (acc, c) => acc + c.amount,
    0,
  );
  const expenseCategories = Array.from(expCatMap.entries())
    .map(([category, data]) => ({
      category,
      count: data.count,
      amount: data.amount,
      sharePercent:
        totalExpAmt > 0 ? roundCurrency((data.amount / totalExpAmt) * 100) : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  const statusBreakdown: AdegaSaleStatusBreakdownRow[] = (
    ['completed', 'cancelled', 'refunded'] as SaleStatus[]
  ).map((st) => ({
    status: st,
    label: SALE_STATUS_LABELS[st],
    count: statusCounts[st].count,
    amount: statusCounts[st].amount,
  }));

  // Movimentações de Estoque no período (fuso do estabelecimento)
  const filteredMovements = params.inventory.movements
    .filter((m) => {
      const mDate = formatDateInTimezone(new Date(m.createdAtMs), timezone);
      if (mDate < range.start || mDate > range.end) return false;
      if (filters.productId !== 'all' && m.productId !== filters.productId) {
        return false;
      }
      if (filters.category !== 'all') {
        const prod = productMap.get(m.productId);
        if (
          (prod?.category || '').toLowerCase() !==
          filters.category.toLowerCase()
        ) {
          return false;
        }
      }
      return true;
    })
    .slice()
    .sort((a, b) => b.createdAtMs - a.createdAtMs);

  const stockMovementsSummary: AdegaStockMovementSummary = {
    totalMovements: filteredMovements.length,
    entriesCount: 0,
    exitsCount: 0,
    purchaseEntriesCount: 0,
    purchaseEntriesCost: 0,
    saleExitsCount: 0,
    comboConsumptionsMovementsCount: 0,
    lossesCount: 0,
    lossesCost: 0,
    adjustmentsInCount: 0,
    adjustmentsOutCount: 0,
    returnsCount: 0,
  };

  const movStatsByProduct = new Map<
    string,
    {
      entriesBase: number;
      exitsBase: number;
      saleExitBase: number;
      comboExitBase: number;
      lossAndAdjOutBase: number;
    }
  >();

  for (const m of filteredMovements) {
    if (m.direction === 'in') {
      stockMovementsSummary.entriesCount += 1;
    } else {
      stockMovementsSummary.exitsCount += 1;
    }

    if (m.movementType === 'purchase_receipt') {
      stockMovementsSummary.purchaseEntriesCount += 1;
      stockMovementsSummary.purchaseEntriesCost = roundCurrency(
        stockMovementsSummary.purchaseEntriesCost + (Number(m.totalCost) || 0),
      );
    } else if (m.movementType === 'sale_exit') {
      stockMovementsSummary.saleExitsCount += 1;
    } else if (m.movementType === 'combo_consumption') {
      stockMovementsSummary.comboConsumptionsMovementsCount += 1;
    } else if (
      m.movementType === 'loss' ||
      m.movementType === 'damage' ||
      m.movementType === 'expiry'
    ) {
      stockMovementsSummary.lossesCount += 1;
      stockMovementsSummary.lossesCost = roundCurrency(
        stockMovementsSummary.lossesCost + (Number(m.totalCost) || 0),
      );
    } else if (
      m.movementType === 'adjustment_in' ||
      (m.movementType === 'inventory_adjustment' && m.direction === 'in')
    ) {
      stockMovementsSummary.adjustmentsInCount += 1;
    } else if (
      m.movementType === 'adjustment_out' ||
      (m.movementType === 'inventory_adjustment' && m.direction === 'out')
    ) {
      stockMovementsSummary.adjustmentsOutCount += 1;
    } else if (
      m.movementType === 'return_in' ||
      m.movementType === 'sale_return'
    ) {
      stockMovementsSummary.returnsCount += 1;
    }

    const st = movStatsByProduct.get(m.productId) ?? {
      entriesBase: 0,
      exitsBase: 0,
      saleExitBase: 0,
      comboExitBase: 0,
      lossAndAdjOutBase: 0,
    };

    const qty = Math.max(0, Number(m.baseQuantity) || 0);
    if (m.direction === 'in') {
      st.entriesBase = roundQty(st.entriesBase + qty);
    } else {
      st.exitsBase = roundQty(st.exitsBase + qty);
      if (m.movementType === 'sale_exit') {
        st.saleExitBase = roundQty(st.saleExitBase + qty);
      } else if (m.movementType === 'combo_consumption') {
        st.comboExitBase = roundQty(st.comboExitBase + qty);
      } else if (
        m.movementType === 'loss' ||
        m.movementType === 'damage' ||
        m.movementType === 'expiry' ||
        m.movementType === 'adjustment_out' ||
        m.movementType === 'inventory_adjustment'
      ) {
        st.lossAndAdjOutBase = roundQty(st.lossAndAdjOutBase + qty);
      }
    }
    movStatsByProduct.set(m.productId, st);
  }

  // Produtos em estoque + saúde + giro agrupado por unidade base compatível
  const stockProducts: AdegaStockProductRow[] = params.products
    .filter((p) => {
      if (p.trackStock === false) return false;
      if (filters.productId !== 'all' && p.id !== filters.productId) return false;
      if (
        filters.category !== 'all' &&
        (p.category || '').toLowerCase() !== filters.category.toLowerCase()
      ) {
        return false;
      }
      return p.active || balanceMap.has(p.id) || movStatsByProduct.has(p.id);
    })
    .map((p) => {
      const bal = balanceMap.get(p.id);
      const st = movStatsByProduct.get(p.id);
      const availableQty = roundQty(bal?.availableQty ?? 0);
      const reservedQty = roundQty(bal?.reservedQty ?? 0);
      const minStockQty = roundQty(bal?.minStockQty ?? 0);
      const avgCost = resolveComponentUnitCost(p, bal);
      const stockValueAtCost = roundCurrency(
        Math.max(0, availableQty) * Math.max(0, avgCost),
      );
      const entriesBase = st?.entriesBase ?? 0;
      const exitsBase = st?.exitsBase ?? 0;
      const saleExitBase = st?.saleExitBase ?? 0;
      const comboExitBase = st?.comboExitBase ?? 0;
      const lossAndAdjOutBase = st?.lossAndAdjOutBase ?? 0;
      const denom = availableQty + exitsBase;
      const turnoverRate =
        denom > 0 ? roundCurrency((exitsBase / denom) * 100) : null;

      return {
        productId: p.id,
        name: p.name,
        category: p.category,
        brand: p.brand || '',
        baseUnit: p.saleUnit || 'unidade',
        active: p.active,
        availableQty,
        reservedQty,
        minStockQty,
        averageUnitCost: avgCost,
        stockValueAtCost,
        allowNegativeStock: Boolean(bal?.allowNegativeStock),
        healthStatus: classifyStockHealth(availableQty, minStockQty),
        entriesBaseInPeriod: entriesBase,
        exitsBaseInPeriod: exitsBase,
        saleExitBaseInPeriod: saleExitBase,
        comboExitBaseInPeriod: comboExitBase,
        lossAndAdjustmentOutBaseInPeriod: lossAndAdjOutBase,
        turnoverRate,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

  const outOfStockProducts = stockProducts.filter(
    (sp) => sp.active && sp.healthStatus === 'out_of_stock',
  );
  const lowStockProducts = stockProducts.filter(
    (sp) =>
      sp.active &&
      (sp.healthStatus === 'low' || sp.healthStatus === 'near_minimum'),
  );

  // Agrupamento estrito por unidade base: nunca soma unidades incompatíveis
  const unitGroupMap = new Map<string, AdegaStockProductRow[]>();
  for (const sp of stockProducts) {
    const key = sp.baseUnit || 'unidade';
    const list = unitGroupMap.get(key) ?? [];
    list.push(sp);
    unitGroupMap.set(key, list);
  }

  const stockByUnit: AdegaStockUnitTurnoverGroup[] = Array.from(
    unitGroupMap.entries(),
  )
    .map(([unit, rows]) => {
      const sortedHigh = rows
        .filter((r) => r.exitsBaseInPeriod > 0)
        .slice()
        .sort((a, b) => b.exitsBaseInPeriod - a.exitsBaseInPeriod)
        .slice(0, 5);
      const sortedLow = rows
        .filter((r) => r.active && r.availableQty > 0)
        .slice()
        .sort((a, b) => a.exitsBaseInPeriod - b.exitsBaseInPeriod)
        .slice(0, 5);

      return {
        unit,
        productsCount: rows.length,
        totalAvailableQty: roundQty(
          rows.reduce((acc, r) => acc + r.availableQty, 0),
        ),
        totalEntriesQty: roundQty(
          rows.reduce((acc, r) => acc + r.entriesBaseInPeriod, 0),
        ),
        totalExitsQty: roundQty(
          rows.reduce((acc, r) => acc + r.exitsBaseInPeriod, 0),
        ),
        totalSaleExitsQty: roundQty(
          rows.reduce((acc, r) => acc + r.saleExitBaseInPeriod, 0),
        ),
        totalComboExitsQty: roundQty(
          rows.reduce((acc, r) => acc + r.comboExitBaseInPeriod, 0),
        ),
        totalLossesOutQty: roundQty(
          rows.reduce((acc, r) => acc + r.lossAndAdjustmentOutBaseInPeriod, 0),
        ),
        highestTurnover: sortedHigh,
        lowestTurnover: sortedLow,
      };
    })
    .sort((a, b) => b.productsCount - a.productsCount);

  // Listas de filtro (preservando categorias e produtos históricos presentes nas vendas)
  const categorySet = new Set<string>();
  for (const p of params.products) {
    if (p.category?.trim()) categorySet.add(p.category.trim());
  }
  for (const c of params.combos) {
    categorySet.add(c.category?.trim() || 'Combos');
  }
  for (const c of categorySales) {
    categorySet.add(c.category);
  }
  const availableCategories = Array.from(categorySet).sort((a, b) =>
    a.localeCompare(b, 'pt-BR'),
  );

  const productFilterMap = new Map<
    string,
    { id: string; name: string; active: boolean }
  >();
  for (const p of params.products) {
    productFilterMap.set(p.id, { id: p.id, name: p.name, active: p.active });
  }
  for (const ps of productSales) {
    if (!productFilterMap.has(ps.productId)) {
      productFilterMap.set(ps.productId, {
        id: ps.productId,
        name: `${ps.name} (histórico)`,
        active: false,
      });
    }
  }
  const availableProductsFilter = Array.from(productFilterMap.values()).sort(
    (a, b) => a.name.localeCompare(b.name, 'pt-BR'),
  );

  return {
    establishmentName: params.establishmentName,
    range,
    filters,
    hasProductOrCategoryFilter,
    todayKpis,
    monthKpis,
    periodKpis,
    previousPeriodKpis,
    deltas,
    dailySeries,
    monthlySeries,
    productSales,
    categorySales,
    packagingSales,
    comboAnalysis,
    comboComponentImpact,
    stockProducts,
    lowStockProducts,
    outOfStockProducts,
    stockByUnit,
    stockMovementsSummary,
    filteredMovements,
    recentMovements: params.inventory.movements
      .slice()
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, 12),
    paymentBreakdown,
    expenseCategories,
    statusBreakdown,
    filteredSales,
    recentSales: params.sales
      .slice()
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) || b.createdAtMs - a.createdAtMs,
      )
      .slice(0, 12),
    filteredExpenses,
    availableCategories,
    availableProductsFilter,
  };
}
