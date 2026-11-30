import type {
  ExpenseRecord,
  InventoryMovementRecord,
  PaymentMethod,
  SaleRecord,
  SaleStatus,
} from './finance';

export type AdegaPeriodPreset =
  | 'today'
  | 'yesterday'
  | 'last7'
  | 'last30'
  | 'thisMonth'
  | 'lastMonth'
  | 'custom';

export type AdegaCostCoverageStatus = 'complete' | 'partial' | 'unavailable';

export type AdegaReportSaleTypeFilter =
  | 'all'
  | 'manual'
  | 'online'
  | 'combos_only'
  | 'products_only'
  | 'cancelled_or_refunded';

export interface AdegaReportFilters {
  preset: AdegaPeriodPreset;
  customStart: string;
  customEnd: string;
  productId: string;
  category: string;
  saleType: AdegaReportSaleTypeFilter;
}

export interface AdegaResolvedRange {
  preset: AdegaPeriodPreset;
  label: string;
  start: string;
  end: string;
  prevStart: string;
  prevEnd: string;
  today: string;
  monthStart: string;
  monthEnd: string;
  timezone: string;
}

export interface AdegaPeriodKpis {
  revenue: number;
  grossSubtotalBeforeDiscounts: number;
  discountsTotal: number;
  salesCount: number;
  averageTicket: number;
  estimatedCost: number;
  costedRevenue: number;
  grossProfit: number | null;
  grossMarginPercent: number | null;
  costCoverage: AdegaCostCoverageStatus;
  uncostedItemsCount: number;
  retroactivelyEstimatedItemsCount: number;
  totalItemsCount: number;
  expensesTotal: number;
  financialResult: number;
  cancelledCount: number;
  cancelledAmount: number;
  refundedCount: number;
  refundedAmount: number;
  manualRevenue: number;
  manualCount: number;
  onlineRevenue: number;
  onlineCount: number;
  deliveryFeesTotal: number;
}

export interface AdegaComparisonDeltas {
  revenueDeltaPct: number | null;
  salesCountDeltaPct: number | null;
  averageTicketDeltaPct: number | null;
  grossProfitDeltaPct: number | null;
  expensesDeltaPct: number | null;
  financialResultDeltaPct: number | null;
}

export interface AdegaDailySeriesPoint {
  date: string;
  label: string;
  revenue: number;
  estimatedCost: number;
  grossProfit: number | null;
  expenses: number;
  financialResult: number;
  salesCount: number;
}

export interface AdegaMonthlySeriesPoint {
  monthKey: string;
  label: string;
  revenue: number;
  estimatedCost: number;
  grossProfit: number | null;
  expenses: number;
  financialResult: number;
  salesCount: number;
}

export interface AdegaProductSalesRow {
  productId: string;
  name: string;
  category: string;
  brand: string;
  baseUnit: string;
  active: boolean;
  isHistoricalSnapshotOnly: boolean;
  quantityBaseSold: number;
  packageLinesCount: number;
  revenue: number;
  averageSalePricePerBase: number;
  estimatedCost: number;
  grossProfit: number | null;
  grossMarginPercent: number | null;
  hasMissingCost: boolean;
  directSalesRevenue: number;
  directSalesBaseQty: number;
  comboComponentBaseQty: number;
}

export interface AdegaCategorySalesRow {
  category: string;
  salesLinesCount: number;
  revenue: number;
  estimatedCost: number;
  grossProfit: number | null;
  sharePercent: number;
}

export interface AdegaPackagingSalesRow {
  key: string;
  productId: string;
  productName: string;
  category: string;
  unitLabel: string;
  conversionFactor: number;
  quantitySoldInPackage: number;
  baseQuantitySold: number;
  baseUnit: string;
  revenue: number;
  averagePackagePrice: number;
}

export interface AdegaComboComponentImpactRow {
  productId: string;
  productName: string;
  unitLabel: string;
  totalBaseQtyConsumed: number;
  estimatedCostTotal: number;
  combosAppearingCount: number;
}

export interface AdegaComboAnalysisRow {
  comboId: string;
  name: string;
  category: string;
  active: boolean;
  quantitySold: number;
  revenue: number;
  averageSalePrice: number;
  estimatedCost: number;
  grossProfit: number | null;
  grossMarginPercent: number | null;
  hasMissingCost: boolean;
  componentsCount: number;
  componentsSummary: Array<{
    productId: string;
    productName: string;
    unitLabel: string;
    totalBaseQtyConsumed: number;
    estimatedCostTotal: number;
  }>;
}

export type AdegaStockHealthStatus =
  | 'out_of_stock'
  | 'low'
  | 'near_minimum'
  | 'healthy';

export interface AdegaStockProductRow {
  productId: string;
  name: string;
  category: string;
  brand: string;
  baseUnit: string;
  active: boolean;
  availableQty: number;
  reservedQty: number;
  minStockQty: number;
  averageUnitCost: number;
  stockValueAtCost: number;
  allowNegativeStock: boolean;
  healthStatus: AdegaStockHealthStatus;
  entriesBaseInPeriod: number;
  exitsBaseInPeriod: number;
  saleExitBaseInPeriod: number;
  comboExitBaseInPeriod: number;
  lossAndAdjustmentOutBaseInPeriod: number;
  turnoverRate: number | null;
}

export interface AdegaStockUnitTurnoverGroup {
  unit: string;
  productsCount: number;
  totalAvailableQty: number;
  totalEntriesQty: number;
  totalExitsQty: number;
  totalSaleExitsQty: number;
  totalComboExitsQty: number;
  totalLossesOutQty: number;
  highestTurnover: AdegaStockProductRow[];
  lowestTurnover: AdegaStockProductRow[];
}

export interface AdegaPaymentBreakdownRow {
  paymentMethod: PaymentMethod;
  ordersCount: number;
  amount: number;
  sharePercent: number;
}

export interface AdegaExpenseCategoryRow {
  category: string;
  count: number;
  amount: number;
  sharePercent: number;
}

export interface AdegaSaleStatusBreakdownRow {
  status: SaleStatus;
  label: string;
  count: number;
  amount: number;
}

export interface AdegaStockMovementSummary {
  totalMovements: number;
  entriesCount: number;
  exitsCount: number;
  purchaseEntriesCount: number;
  purchaseEntriesCost: number;
  saleExitsCount: number;
  comboConsumptionsMovementsCount: number;
  lossesCount: number;
  lossesCost: number;
  adjustmentsInCount: number;
  adjustmentsOutCount: number;
  returnsCount: number;
}

export interface AdegaServerMetricsSnapshot {
  tenantId: string;
  timezone: string;
  range: {
    start: string;
    end: string;
    prevStart: string;
    prevEnd: string;
  };
  todaySummary: {
    date: string;
    revenue: number;
    salesCount: number;
    discounts: number;
    estimatedCost: number;
    expenses: number;
    financialResult: number;
  };
  monthSummary: {
    monthStart: string;
    monthEnd: string;
    revenue: number;
    salesCount: number;
    discounts: number;
    estimatedCost: number;
    expenses: number;
    financialResult: number;
  };
  periodSummary: {
    revenue: number;
    grossSubtotal: number;
    discounts: number;
    salesCount: number;
    averageTicket: number;
    estimatedCost: number;
    expenses: number;
    financialResult: number;
    cancelledCount: number;
    cancelledAmount: number;
    refundedCount: number;
    refundedAmount: number;
    manualRevenue: number;
    onlineRevenue: number;
  };
  previousPeriodSummary: {
    startDate: string;
    endDate: string;
    revenue: number;
    salesCount: number;
    discounts: number;
    estimatedCost: number;
    expenses: number;
    financialResult: number;
  };
  stockOverview: {
    trackedProductsCount: number;
    outOfStockCount: number;
    lowStockCount: number;
    stockValuationCost: number;
    movementsCount: number;
    entriesCount: number;
    exitsCount: number;
    purchaseEntriesCost: number;
    lossesCount: number;
    lossesCost: number;
    comboConsumptionsCount: number;
  };
}

export interface AdegaReportsBundle {
  establishmentName: string;
  range: AdegaResolvedRange;
  filters: AdegaReportFilters;
  hasProductOrCategoryFilter: boolean;
  todayKpis: AdegaPeriodKpis;
  monthKpis: AdegaPeriodKpis;
  periodKpis: AdegaPeriodKpis;
  previousPeriodKpis: AdegaPeriodKpis;
  deltas: AdegaComparisonDeltas;
  dailySeries: AdegaDailySeriesPoint[];
  monthlySeries: AdegaMonthlySeriesPoint[];
  productSales: AdegaProductSalesRow[];
  categorySales: AdegaCategorySalesRow[];
  packagingSales: AdegaPackagingSalesRow[];
  comboAnalysis: AdegaComboAnalysisRow[];
  comboComponentImpact: AdegaComboComponentImpactRow[];
  stockProducts: AdegaStockProductRow[];
  lowStockProducts: AdegaStockProductRow[];
  outOfStockProducts: AdegaStockProductRow[];
  stockByUnit: AdegaStockUnitTurnoverGroup[];
  stockMovementsSummary: AdegaStockMovementSummary;
  filteredMovements: InventoryMovementRecord[];
  recentMovements: InventoryMovementRecord[];
  paymentBreakdown: AdegaPaymentBreakdownRow[];
  expenseCategories: AdegaExpenseCategoryRow[];
  statusBreakdown: AdegaSaleStatusBreakdownRow[];
  filteredSales: SaleRecord[];
  recentSales: SaleRecord[];
  filteredExpenses: ExpenseRecord[];
  availableCategories: string[];
  availableProductsFilter: Array<{ id: string; name: string; active: boolean }>;
}
