import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  Calendar,
  DollarSign,
  Layers,
  PackageX,
  Plus,
  Receipt,
  ShoppingCart,
  TrendingUp,
} from 'lucide-react';
import type {
  AdegaPeriodPreset,
  AdegaServerMetricsSnapshot,
} from '../types/adegaReports';
import type {
  AdegaIntegratedProductInput,
  AdegaIntegratedProductResult,
  ComboRecord,
  ExpenseRecord,
  InventoryDataBundle,
  OnlineOrderRecord,
  ProductRecord,
  RecordInventoryMovementInput,
  SaleRecord,
  ShopSettings,
} from '../types/finance';
import {
  fetchAdegaServerMetricsSnapshot,
  type DataExecutionContext,
} from '../services/dataService';
import {
  ADEGA_PERIOD_OPTIONS,
  computeAdegaAnalyticsBundle,
} from '../utils/adegaAnalytics';
import { SALE_STATUS_LABELS, normalizeSaleStatus } from '../utils/adegaSales';
import {
  addDays,
  formatCurrencyBRL,
  formatDateBR,
  formatDateInTimezone,
  formatSaleItemsSummary,
} from '../utils/finance';
import { formatStockQty, MOVEMENT_TYPE_LABELS } from '../utils/inventory';
import { computeOnlineOrdersDashboardStats } from '../utils/onlineOrders';
import { formatDeltaPercentBR, getUserGreetingFirstName } from '../utils/dashboardSummary';
import {
  AdegaCategoryBarsChart,
  AdegaPaymentDistributionChart,
  AdegaPeriodComparisonChart,
  AdegaRevenueProfitChart,
} from './AdegaCharts';
import { AdegaFirstSetupFlow } from './adega/AdegaFirstSetupFlow';
import { AdegaIntegratedProductModal } from './adega/AdegaIntegratedProductModal';

interface AdegaDashboardViewProps {
  workspaceId?: string;
  sales: SaleRecord[];
  expenses: ExpenseRecord[];
  products: ProductRecord[];
  combos: ComboRecord[];
  inventory: InventoryDataBundle;
  settings: ShopSettings;
  onlineOrders?: OnlineOrderRecord[];
  dataContext?: DataExecutionContext | null;
  establishmentName: string;
  userEmail?: string | null;
  isLoading?: boolean;
  errorMessage?: string | null;
  onOpenNewSale: () => void;
  onOpenNewExpense: () => void;
  onOpenOrders?: () => void;
  onOpenInventory?: () => void;
  onOpenReports?: () => void;
  onSaveAdegaIntegratedProduct?: (
    input: AdegaIntegratedProductInput,
  ) => Promise<AdegaIntegratedProductResult>;
  onRecordInventoryMovement?: (
    input: RecordInventoryMovementInput,
  ) => Promise<{ movementId: string; newBalance: number }>;
  firstSetupDismissed?: boolean;
  onDismissFirstSetup?: () => void;
}

function DeltaRow({
  deltaPct,
  hint,
  invertPolarity = false,
}: {
  deltaPct: number | null;
  hint: string;
  invertPolarity?: boolean;
}) {
  if (deltaPct === null) {
    return (
      <p className="text-[11px] text-[#778094] mt-1.5 truncate">
        Sem base anterior · {hint}
      </p>
    );
  }
  const isIncrease = deltaPct >= 0;
  const isFavorable = invertPolarity ? deltaPct <= 0 : deltaPct >= 0;
  const ArrowIcon = isIncrease ? ArrowUpRight : ArrowDownRight;

  return (
    <p className="mt-1.5 flex items-center gap-1 text-[11px] truncate">
      <span
        className={`inline-flex items-center gap-0.5 font-semibold font-mono tabular-nums ${
          isFavorable ? 'text-[#16A36A]' : 'text-[#DC2626]'
        }`}
      >
        <ArrowIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        {formatDeltaPercentBR(deltaPct)}
      </span>
      <span className="text-[#778094] truncate">{hint}</span>
    </p>
  );
}

export function AdegaDashboardView({
  workspaceId = '',
  sales,
  expenses,
  products,
  combos,
  inventory,
  settings,
  onlineOrders = [],
  dataContext = null,
  establishmentName,
  userEmail,
  isLoading = false,
  errorMessage = null,
  onOpenNewSale,
  onOpenNewExpense,
  onOpenOrders,
  onOpenInventory,
  onOpenReports,
  onSaveAdegaIntegratedProduct,
  onRecordInventoryMovement,
  firstSetupDismissed = false,
  onDismissFirstSetup,
}: AdegaDashboardViewProps) {
  const [preset, setPreset] = useState<AdegaPeriodPreset>('last30');
  const [customStart, setCustomStart] = useState(() =>
    addDays(formatDateInTimezone(new Date(), settings.timezone), -6),
  );
  const [customEnd, setCustomEnd] = useState(() =>
    formatDateInTimezone(new Date(), settings.timezone),
  );
  const [chartMode, setChartMode] = useState<'daily' | 'monthly'>('daily');
  const [serverSnapshot, setServerSnapshot] =
    useState<AdegaServerMetricsSnapshot | null>(null);
  const [setupModalOpen, setSetupModalOpen] = useState(false);
  const [setupInitialCategory, setSetupInitialCategory] = useState<string | undefined>();

  const firstName = useMemo(
    () => getUserGreetingFirstName(userEmail),
    [userEmail],
  );

  const bundle = useMemo(
    () =>
      computeAdegaAnalyticsBundle({
        establishmentName,
        sales,
        expenses,
        products,
        combos,
        inventory,
        settings,
        filters: {
          preset,
          customStart,
          customEnd,
        },
      }),
    [
      establishmentName,
      sales,
      expenses,
      products,
      combos,
      inventory,
      settings,
      preset,
      customStart,
      customEnd,
    ],
  );

  useEffect(() => {
    let active = true;
    if (!dataContext) {
      setServerSnapshot(null);
      return;
    }
    void fetchAdegaServerMetricsSnapshot(dataContext, {
      startDate: bundle.range.start,
      endDate: bundle.range.end,
      prevStartDate: bundle.range.prevStart,
      prevEndDate: bundle.range.prevEnd,
      todayDate: bundle.range.today,
    })
      .then((res) => {
        if (active) setServerSnapshot(res);
      })
      .catch(() => {
        if (active) setServerSnapshot(null);
      });
    return () => {
      active = false;
    };
  }, [
    dataContext,
    bundle.range.start,
    bundle.range.end,
    bundle.range.prevStart,
    bundle.range.prevEnd,
    bundle.range.today,
    sales,
    expenses,
  ]);

  const onlineStats = useMemo(
    () =>
      computeOnlineOrdersDashboardStats(
        onlineOrders,
        sales,
        bundle.range.today,
      ),
    [onlineOrders, sales, bundle.range.today],
  );

  const todayRevenue =
    serverSnapshot?.todaySummary.revenue ?? bundle.todayKpis.revenue;
  const todaySalesCount =
    serverSnapshot?.todaySummary.salesCount ?? bundle.todayKpis.salesCount;
  const monthRevenue =
    serverSnapshot?.monthSummary.revenue ?? bundle.monthKpis.revenue;
  const monthSalesCount =
    serverSnapshot?.monthSummary.salesCount ?? bundle.monthKpis.salesCount;

  const monthlyGoalPct =
    settings.monthlyGoal > 0
      ? Math.min(100, (monthRevenue / settings.monthlyGoal) * 100)
      : 0;

  if (isLoading) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Carregando Dashboard Adega">
        <div className="grid grid-cols-1 min-[440px]:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((idx) => (
            <div key={idx} className="mgw-skeleton h-[136px] rounded-2xl" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 mgw-skeleton h-[310px] rounded-2xl" />
          <div className="lg:col-span-4 mgw-skeleton h-[310px] rounded-2xl" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {errorMessage && (
        <div
          role="alert"
          className="px-4 py-3 rounded-xl bg-red-50 border border-[#DC2626]/30 text-xs text-[#991B1B] font-medium"
        >
          {errorMessage}
        </div>
      )}

      {/* Header + Period Controls */}
      <section className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-extrabold text-[#172033] tracking-tight">
            {firstName ? `Olá, ${firstName}` : 'Painel da Adega'} · {establishmentName}
          </h1>
          <p className="text-xs text-[#778094] mt-1 font-mono tabular-nums">
            Período: {formatDateBR(bundle.range.start)} até{' '}
            {formatDateBR(bundle.range.end)} · Fuso: {bundle.range.timezone}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenNewSale}
            className="min-h-[40px] px-4 rounded-xl bg-[#F5B900] hover:bg-[#FFC928] text-[#172033] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Nova venda
          </button>
          <button
            type="button"
            onClick={onOpenNewExpense}
            className="min-h-[40px] px-3.5 rounded-xl border border-[#E8EAF0] bg-[#FFFFFF] hover:bg-[#F7F8FC] text-[#172033] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Receipt className="w-4 h-4 text-[#778094]" aria-hidden="true" />
            Nova despesa
          </button>
          {onOpenInventory && (
            <button
              type="button"
              onClick={onOpenInventory}
              className="min-h-[40px] px-3.5 rounded-xl border border-[#E8EAF0] bg-[#FFFFFF] hover:bg-[#F7F8FC] text-[#172033] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Boxes className="w-4 h-4 text-[#778094]" aria-hidden="true" />
              Estoque
            </button>
          )}
          {onOpenReports && (
            <button
              type="button"
              onClick={onOpenReports}
              className="min-h-[40px] px-3.5 rounded-xl border border-[#E8EAF0] bg-[#FFFFFF] hover:bg-[#F7F8FC] text-[#172033] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <BarChart3 className="w-4 h-4 text-[#778094]" aria-hidden="true" />
              Relatórios completos
            </button>
          )}
        </div>
      </section>

      {products.length === 0 &&
        !firstSetupDismissed &&
        onSaveAdegaIntegratedProduct &&
        (workspaceId || dataContext?.tenant.tenantId) && (
          <AdegaFirstSetupFlow
            onStartProduct={(initialCat) => {
              setSetupInitialCategory(initialCat);
              setSetupModalOpen(true);
            }}
            onDismiss={() => onDismissFirstSetup?.()}
          />
        )}

      {/* Period Filter Strip */}
      <section className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-3.5 sm:p-4 shadow-[0_2px_8px_rgba(23,32,51,0.04)] space-y-3">
        <div
          role="group"
          aria-label="Filtro de período do dashboard"
          className="flex flex-wrap items-center gap-2"
        >
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4B5563] mr-1">
            <Calendar className="w-3.5 h-3.5 text-[#778094]" aria-hidden="true" />
            Período:
          </span>
          {ADEGA_PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={preset === opt.id}
              onClick={() => setPreset(opt.id)}
              className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                preset === opt.id
                  ? 'bg-[#F5B900] text-[#172033] font-bold'
                  : 'bg-[#F7F8FC] border border-[#E8EAF0] text-[#4B5563] hover:text-[#172033]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {preset === 'custom' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-md pt-1">
            <div>
              <label
                htmlFor="adega-dash-start"
                className="block text-[11px] font-medium text-[#4B5563] mb-1"
              >
                Data inicial
              </label>
              <input
                id="adega-dash-start"
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="w-full min-h-[38px] px-3 rounded-xl border border-[#E8EAF0] bg-[#FFFFFF] text-xs font-mono text-[#172033]"
              />
            </div>
            <div>
              <label
                htmlFor="adega-dash-end"
                className="block text-[11px] font-medium text-[#4B5563] mb-1"
              >
                Data final
              </label>
              <input
                id="adega-dash-end"
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="w-full min-h-[38px] px-3 rounded-xl border border-[#E8EAF0] bg-[#FFFFFF] text-xs font-mono text-[#172033]"
              />
            </div>
          </div>
        )}
      </section>

      {/* Primary KPIs Row 1: Dia, Mês, Ticket Médio, Lucro Bruto */}
      <section className="grid grid-cols-1 min-[440px]:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#778094]">
              Faturamento do Dia
            </span>
            <DollarSign className="w-4 h-4 text-[#B45309]" aria-hidden="true" />
          </div>
          <p className="text-2xl font-extrabold text-[#172033] font-mono tabular-nums mt-2">
            {formatCurrencyBRL(todayRevenue)}
          </p>
          <p className="text-[11px] text-[#778094] mt-1.5 font-mono tabular-nums">
            {todaySalesCount} {todaySalesCount === 1 ? 'venda concluída' : 'vendas concluídas'} hoje ·{' '}
            {formatDateBR(bundle.range.today)}
          </p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#778094]">
              Faturamento do Mês
            </span>
            <TrendingUp className="w-4 h-4 text-[#16A36A]" aria-hidden="true" />
          </div>
          <p className="text-2xl font-extrabold text-[#172033] font-mono tabular-nums mt-2">
            {formatCurrencyBRL(monthRevenue)}
          </p>
          <p className="text-[11px] text-[#778094] mt-1.5 font-mono tabular-nums">
            {monthSalesCount} vendas no mês
            {settings.monthlyGoal > 0
              ? ` · ${monthlyGoalPct.toFixed(0)}% da meta (${formatCurrencyBRL(settings.monthlyGoal)})`
              : ''}
          </p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#778094]">
              Ticket Médio ({bundle.range.label})
            </span>
            <ShoppingCart className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
          </div>
          <p className="text-2xl font-extrabold text-[#172033] font-mono tabular-nums mt-2">
            {formatCurrencyBRL(bundle.periodKpis.averageTicket)}
          </p>
          <DeltaRow
            deltaPct={bundle.deltas.averageTicketDeltaPct}
            hint={`${bundle.periodKpis.salesCount} vendas concluídas`}
          />
        </div>

        <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#778094]">
              Lucro Bruto Estimado
            </span>
            <Layers className="w-4 h-4 text-[#16A36A]" aria-hidden="true" />
          </div>
          {bundle.periodKpis.grossProfit === null ? (
            <>
              <p className="text-lg font-bold text-[#4B5563] mt-2">
                Custo não informado
              </p>
              <p className="text-[11px] text-[#778094] mt-1.5">
                Cadastre custos nos produtos ou entradas de compra para apurar lucro bruto.
              </p>
            </>
          ) : (
            <>
              <p className="text-2xl font-extrabold text-[#15803D] font-mono tabular-nums mt-2">
                {formatCurrencyBRL(bundle.periodKpis.grossProfit)}
              </p>
              <p className="text-[11px] text-[#778094] mt-1.5 font-mono tabular-nums">
                Margem:{' '}
                {bundle.periodKpis.grossMarginPercent?.toFixed(1).replace('.', ',')}% · Custo:{' '}
                {formatCurrencyBRL(bundle.periodKpis.estimatedCost)}
                {bundle.periodKpis.retroactivelyEstimatedItemsCount > 0
                  ? ` · ${bundle.periodKpis.retroactivelyEstimatedItemsCount} itens estimados pelo custo atual`
                  : ''}{bundle.periodKpis.costCoverage === 'partial'
                  ? ` · ${bundle.periodKpis.uncostedItemsCount} itens sem custo`
                  : ''}
              </p>
            </>
          )}
        </div>
      </section>

      {/* Secondary Financial Strip: Period Revenue vs Expenses vs Financial Result */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
          <p className="text-xs font-semibold text-[#778094]">
            Faturamento no Período
          </p>
          <p className="text-xl font-extrabold text-[#172033] font-mono tabular-nums mt-1.5">
            {formatCurrencyBRL(bundle.periodKpis.revenue)}
          </p>
          <DeltaRow
            deltaPct={bundle.deltas.revenueDeltaPct}
            hint="vs período anterior"
          />
        </div>

        <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
          <p className="text-xs font-semibold text-[#778094]">
            Despesas no Período
          </p>
          <p className="text-xl font-extrabold text-[#DC2626] font-mono tabular-nums mt-1.5">
            {formatCurrencyBRL(bundle.periodKpis.expensesTotal)}
          </p>
          <DeltaRow
            deltaPct={bundle.deltas.expensesDeltaPct}
            hint="vs período anterior"
            invertPolarity
          />
        </div>

        <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
          <p className="text-xs font-semibold text-[#778094]">
            Resultado Financeiro (Receitas − Despesas)
          </p>
          <p
            className={`text-xl font-extrabold font-mono tabular-nums mt-1.5 ${
              bundle.periodKpis.financialResult >= 0
                ? 'text-[#15803D]'
                : 'text-[#DC2626]'
            }`}
          >
            {formatCurrencyBRL(bundle.periodKpis.financialResult)}
          </p>
          <DeltaRow
            deltaPct={bundle.deltas.financialResultDeltaPct}
            hint="saldo operacional de caixa"
          />
        </div>

        <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
          <p className="text-xs font-semibold text-[#778094]">
            Pedidos Online & Estoque Crítico
          </p>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-xl font-extrabold text-[#172033] font-mono tabular-nums">
              {onlineStats.pendingApprovalCount + onlineStats.inProgressCount} ativos
            </span>
            {onOpenOrders && (
              <button
                type="button"
                onClick={onOpenOrders}
                className="text-xs font-semibold text-[#B45309] hover:underline whitespace-nowrap cursor-pointer"
              >
                Ver pedidos
              </button>
            )}
          </div>
          <p className="text-[11px] text-[#778094] mt-1.5 font-mono tabular-nums">
            {bundle.outOfStockProducts.length} sem estoque ·{' '}
            {bundle.lowStockProducts.length} estoque baixo
          </p>
        </div>
      </section>

      {/* Management Charts Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8">
          <AdegaRevenueProfitChart
            dailySeries={bundle.dailySeries}
            monthlySeries={bundle.monthlySeries}
            mode={chartMode}
            onModeChange={setChartMode}
          />
        </div>
        <div className="lg:col-span-4">
          <AdegaPeriodComparisonChart
            current={bundle.periodKpis}
            previous={bundle.previousPeriodKpis}
            prevRangeLabel={`${formatDateBR(bundle.range.prevStart)}–${formatDateBR(bundle.range.prevEnd)}`}
          />
        </div>
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <AdegaCategoryBarsChart categories={bundle.categorySales} />
        <AdegaPaymentDistributionChart
          payments={bundle.paymentBreakdown}
          manualRevenue={bundle.periodKpis.manualRevenue}
          manualCount={bundle.periodKpis.manualCount}
          onlineRevenue={bundle.periodKpis.onlineRevenue}
          onlineCount={bundle.periodKpis.onlineCount}
        />
      </section>

      {/* Top Products & Top Combos */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-bold text-[#172033]">
                Produtos Mais Vendidos
              </h3>
              <p className="text-xs text-[#778094] mt-0.5">
                Vendas diretas e saídas em combos no período
              </p>
            </div>
          </div>

          {bundle.productSales.length === 0 ? (
            <p className="text-xs text-[#778094] py-6 text-center">
              Nenhuma venda de produto registrada no período.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E8EAF0] text-[#778094]">
                    <th className="py-2 pr-3 font-semibold">Produto</th>
                    <th className="py-2 px-2 font-semibold text-right">Qtd Base</th>
                    <th className="py-2 pl-2 font-semibold text-right">Faturamento</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F3F7]">
                  {bundle.productSales.slice(0, 7).map((p) => (
                    <tr key={p.productId}>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold text-[#172033]">{p.name}</p>
                        <p className="text-[11px] text-[#778094]">
                          {p.category}
                          {p.comboComponentBaseQty > 0
                            ? ` · ${formatStockQty(p.comboComponentBaseQty)} via combos`
                            : ''}
                        </p>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#172033] whitespace-nowrap">
                        {formatStockQty(p.quantityBaseSold)} {p.baseUnit}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-mono tabular-nums font-semibold text-[#172033] whitespace-nowrap">
                        {formatCurrencyBRL(p.directSalesRevenue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-bold text-[#172033]">
                Combos Mais Vendidos
              </h3>
              <p className="text-xs text-[#778094] mt-0.5">
                Desempenho comercial e margem estimada
              </p>
            </div>
          </div>

          {bundle.comboAnalysis.length === 0 ? (
            <p className="text-xs text-[#778094] py-6 text-center">
              Nenhum combo vendido no período selecionado.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E8EAF0] text-[#778094]">
                    <th className="py-2 pr-3 font-semibold">Combo</th>
                    <th className="py-2 px-2 font-semibold text-right">Qtd</th>
                    <th className="py-2 px-2 font-semibold text-right">Faturamento</th>
                    <th className="py-2 pl-2 font-semibold text-right">Lucro Bruto</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F3F7]">
                  {bundle.comboAnalysis.slice(0, 7).map((c) => (
                    <tr key={c.comboId}>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold text-[#172033]">{c.name}</p>
                        <p className="text-[11px] text-[#778094]">
                          {c.componentsCount} componentes
                        </p>
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#172033] whitespace-nowrap">
                        {c.quantitySold} un
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-[#172033] whitespace-nowrap">
                        {formatCurrencyBRL(c.revenue)}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-mono tabular-nums text-[#15803D] font-semibold whitespace-nowrap">
                        {c.grossProfit === null
                          ? 'Sem custo'
                          : formatCurrencyBRL(c.grossProfit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Stock Alerts & Recent Activity */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#172033]">
                Alertas de Estoque
              </h3>
              <p className="text-xs text-[#778094] mt-0.5">
                Itens zerados ou abaixo do mínimo configurado
              </p>
            </div>
            {onOpenInventory && (
              <button
                type="button"
                onClick={onOpenInventory}
                className="text-xs font-semibold text-[#B45309] hover:underline whitespace-nowrap cursor-pointer"
              >
                Abrir estoque
              </button>
            )}
          </div>

          {bundle.outOfStockProducts.length === 0 &&
          bundle.lowStockProducts.length === 0 ? (
            <p className="text-xs text-[#15803D] bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl px-3.5 py-3 font-medium">
              Nenhum produto ativo zerado ou abaixo do estoque mínimo.
            </p>
          ) : (
            <div className="space-y-3">
              {bundle.outOfStockProducts.length > 0 && (
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-[#DC2626] flex items-center gap-1.5 mb-2">
                    <PackageX className="w-3.5 h-3.5" aria-hidden="true" />
                    Sem estoque ({bundle.outOfStockProducts.length})
                  </p>
                  <ul className="divide-y divide-[#F1F3F7]">
                    {bundle.outOfStockProducts.slice(0, 5).map((item) => (
                      <li
                        key={item.productId}
                        className="py-1.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-medium text-[#172033] truncate">
                          {item.name}
                        </span>
                        <span className="font-mono tabular-nums text-[#DC2626] font-semibold shrink-0">
                          {formatStockQty(item.availableQty)} {item.baseUnit}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {bundle.lowStockProducts.length > 0 && (
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-[#B45309] flex items-center gap-1.5 mb-2">
                    <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                    Estoque baixo / próximo ao mínimo ({bundle.lowStockProducts.length})
                  </p>
                  <ul className="divide-y divide-[#F1F3F7]">
                    {bundle.lowStockProducts.slice(0, 5).map((item) => (
                      <li
                        key={item.productId}
                        className="py-1.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-medium text-[#172033] truncate">
                          {item.name}
                        </span>
                        <span className="font-mono tabular-nums text-[#B45309] font-semibold shrink-0">
                          {formatStockQty(item.availableQty)} / mín{' '}
                          {formatStockQty(item.minStockQty)} {item.baseUnit}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="lg:col-span-7 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
            <h3 className="text-sm font-bold text-[#172033]">
              Movimentações Recentes
            </h3>
            <p className="text-xs text-[#778094] mt-0.5 mb-3">
              Últimas entradas, saídas e ajustes
            </p>
            {bundle.recentMovements.length === 0 ? (
              <p className="text-xs text-[#778094] py-6 text-center">
                Nenhuma movimentação registrada.
              </p>
            ) : (
              <ul className="divide-y divide-[#F1F3F7]">
                {bundle.recentMovements.slice(0, 6).map((mov) => {
                  const prod = products.find((p) => p.id === mov.productId);
                  return (
                    <li
                      key={mov.id}
                      className="py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-[#172033] truncate">
                          {prod?.name || 'Produto'}
                        </p>
                        <p className="text-[11px] text-[#778094] truncate">
                          {MOVEMENT_TYPE_LABELS[mov.movementType] || mov.movementType} ·{' '}
                          {formatDateBR(
                            formatDateInTimezone(
                              new Date(mov.createdAtMs),
                              bundle.range.timezone,
                            ),
                          )}
                        </p>
                      </div>
                      <span
                        className={`font-mono tabular-nums font-semibold shrink-0 ${
                          mov.direction === 'in'
                            ? 'text-[#16A36A]'
                            : 'text-[#DC2626]'
                        }`}
                      >
                        {mov.direction === 'in' ? '+' : '-'}
                        {formatStockQty(mov.baseQuantity)} {prod?.saleUnit || mov.inputUnit}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
            <h3 className="text-sm font-bold text-[#172033]">Vendas Recentes</h3>
            <p className="text-xs text-[#778094] mt-0.5 mb-3">
              Últimas vendas registradas na adega
            </p>
            {bundle.recentSales.length === 0 ? (
              <p className="text-xs text-[#778094] py-6 text-center">
                Nenhuma venda registrada até o momento.
              </p>
            ) : (
              <ul className="divide-y divide-[#F1F3F7]">
                {bundle.recentSales.slice(0, 6).map((s) => {
                  const st = normalizeSaleStatus(s.status);
                  return (
                    <li
                      key={s.id}
                      className="py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-[#172033] truncate">
                          {formatSaleItemsSummary(s)}
                        </p>
                        <p className="text-[11px] text-[#778094] truncate">
                          {formatDateBR(s.date)} · {s.paymentMethod}
                          {st !== 'completed' ? ` · ${SALE_STATUS_LABELS[st]}` : ''}
                        </p>
                      </div>
                      <span
                        className={`font-mono tabular-nums font-semibold shrink-0 ${
                          st === 'completed'
                            ? 'text-[#172033]'
                            : 'text-[#778094] line-through'
                        }`}
                      >
                        {formatCurrencyBRL(s.totalAmount)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </section>

      {onSaveAdegaIntegratedProduct && (workspaceId || dataContext?.tenant.tenantId) && (
        <AdegaIntegratedProductModal
          open={setupModalOpen}
          workspaceId={workspaceId || dataContext?.tenant.tenantId || ''}
          editingProduct={null}
          initialCategory={setupInitialCategory}
          existingProducts={products}
          selectableCategories={Array.from(
            new Set(products.map((p) => p.category).filter(Boolean)),
          )}
          inventoryBalances={inventory.balances}
          packagingConversions={inventory.packagingConversions}
          suppliers={inventory.suppliers}
          productSuppliers={inventory.productSuppliers}
          onSaveIntegratedProduct={onSaveAdegaIntegratedProduct}
          onRecordInventoryMovement={onRecordInventoryMovement}
          onClose={() => {
            setSetupModalOpen(false);
            setSetupInitialCategory(undefined);
          }}
        />
      )}
    </div>
  );
}
