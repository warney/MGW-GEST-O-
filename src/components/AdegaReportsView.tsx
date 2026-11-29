import { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Printer,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  AdegaPeriodPreset,
  AdegaReportSaleTypeFilter,
  AdegaServerMetricsSnapshot,
} from '../types/adegaReports';
import {
  normalizePaymentMethod,
  type ComboRecord,
  type ExpenseRecord,
  type InventoryDataBundle,
  type ProductRecord,
  type SaleRecord,
  type ShopSettings,
} from '../types/finance';
import {
  fetchAdegaServerMetricsSnapshot,
  type DataExecutionContext,
} from '../services/dataService';
import {
  ADEGA_PERIOD_OPTIONS,
  computeAdegaAnalyticsBundle,
} from '../utils/adegaAnalytics';
import {
  exportAdegaReportToCSV,
  exportAdegaReportToExcel,
  exportAdegaReportToPDF,
} from '../utils/adegaExporters';
import {
  SALE_STATUS_LABELS,
  getSaleStatusBadgeSpec,
  normalizeSaleStatus,
} from '../utils/adegaSales';
import {
  addDays,
  formatCurrencyBRL,
  formatDateBR,
  formatDateInTimezone,
  formatSaleItemsSummary,
  getSaleOrigin,
} from '../utils/finance';
import { formatStockQty, MOVEMENT_TYPE_LABELS } from '../utils/inventory';
import {
  AdegaCategoryBarsChart,
  AdegaPaymentDistributionChart,
  AdegaPeriodComparisonChart,
  AdegaRevenueProfitChart,
} from './AdegaCharts';

type AdegaReportTab = 'financial' | 'sales' | 'stock' | 'combos';

interface AdegaReportsViewProps {
  sales: SaleRecord[];
  expenses: ExpenseRecord[];
  products: ProductRecord[];
  combos: ComboRecord[];
  inventory: InventoryDataBundle;
  settings: ShopSettings;
  dataContext?: DataExecutionContext | null;
  establishmentName: string;
  isLoading?: boolean;
}

const REPORT_TABS: Array<{ id: AdegaReportTab; label: string }> = [
  { id: 'financial', label: 'Financeiro & Visão Geral' },
  { id: 'sales', label: 'Vendas, Produtos & Embalagens' },
  { id: 'stock', label: 'Estoque, Perdas & Giro' },
  { id: 'combos', label: 'Combos & Impacto no Estoque' },
];

const SALE_TYPE_OPTIONS: Array<{
  id: AdegaReportSaleTypeFilter;
  label: string;
}> = [
  { id: 'all', label: 'Todos os tipos e origens' },
  { id: 'manual', label: 'Balcão / Manual' },
  { id: 'online', label: 'Cardápio Online' },
  { id: 'combos_only', label: 'Somente combos' },
  { id: 'products_only', label: 'Somente produtos avulsos' },
  { id: 'cancelled_or_refunded', label: 'Canceladas e estornadas' },
];

function DeltaBadge({
  delta,
  inverse = false,
}: {
  delta: number | null;
  inverse?: boolean;
}) {
  if (delta === null) {
    return (
      <span className="text-[11px] text-[#778094]">
        Sem base anterior para comparação
      </span>
    );
  }
  const positiveGood = inverse ? delta <= 0 : delta >= 0;
  const sign = delta > 0 ? '+' : '';
  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-semibold font-mono tabular-nums ${
        positiveGood ? 'text-[#15803D]' : 'text-[#DC2626]'
      }`}
    >
      {delta >= 0 ? (
        <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
      ) : (
        <TrendingDown className="w-3.5 h-3.5" aria-hidden="true" />
      )}
      {sign}
      {delta.toFixed(1).replace('.', ',')}% vs período anterior
    </span>
  );
}

export function AdegaReportsView({
  sales,
  expenses,
  products,
  combos,
  inventory,
  settings,
  dataContext = null,
  establishmentName,
  isLoading = false,
}: AdegaReportsViewProps) {
  const [activeTab, setActiveTab] = useState<AdegaReportTab>('financial');
  const [preset, setPreset] = useState<AdegaPeriodPreset>('thisMonth');
  const [customStart, setCustomStart] = useState(() =>
    addDays(formatDateInTimezone(new Date(), settings.timezone), -6),
  );
  const [customEnd, setCustomEnd] = useState(() =>
    formatDateInTimezone(new Date(), settings.timezone),
  );
  const [productId, setProductId] = useState<string>('all');
  const [category, setCategory] = useState<string>('all');
  const [saleType, setSaleType] = useState<AdegaReportSaleTypeFilter>('all');
  const [chartMode, setChartMode] = useState<'daily' | 'monthly'>('monthly');
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [serverSnapshot, setServerSnapshot] =
    useState<AdegaServerMetricsSnapshot | null>(null);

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
          productId,
          category,
          saleType,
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
      productId,
      category,
      saleType,
    ],
  );

  useEffect(() => {
    let active = true;
    if (!dataContext || bundle.hasProductOrCategoryFilter) {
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
    bundle.hasProductOrCategoryFilter,
    bundle.range.start,
    bundle.range.end,
    bundle.range.prevStart,
    bundle.range.prevEnd,
    bundle.range.today,
    sales.length,
    expenses.length,
  ]);

  function notifyExport(msg: string) {
    setExportMessage(msg);
    setTimeout(() => setExportMessage(null), 4000);
  }

  function handleExportPDF() {
    exportAdegaReportToPDF(bundle);
    notifyExport('Relatório PDF da Adega gerado e baixado.');
  }

  function handleExportExcel() {
    exportAdegaReportToExcel(bundle);
    notifyExport('Planilha Excel (.xlsx) da Adega gerada e baixada.');
  }

  function handleExportCSV() {
    exportAdegaReportToCSV(bundle);
    notifyExport('Arquivo CSV (.csv) da Adega gerado e baixado.');
  }

  function handlePrint() {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Carregando Relatórios">
        <div className="mgw-skeleton h-40 rounded-2xl" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="mgw-skeleton h-28 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  const periodRevenueDisplay =
    !bundle.hasProductOrCategoryFilter && serverSnapshot
      ? serverSnapshot.periodSummary.revenue
      : bundle.periodKpis.revenue;

  return (
    <div className="space-y-6">
      {/* Cabeçalho dedicado para impressão */}
      <div className="hidden print:block border-b border-[#172033] pb-3 mb-4">
        <p className="text-base font-extrabold text-[#172033]">
          {establishmentName} — Relatórios Gerenciais (Segmento Adega)
        </p>
        <p className="text-xs text-[#4B5563] font-mono tabular-nums mt-0.5">
          Período: {bundle.range.label} ({formatDateBR(bundle.range.start)} até{' '}
          {formatDateBR(bundle.range.end)}) · Fuso: {bundle.range.timezone}
        </p>
      </div>

      {/* Filters & Export Toolbar */}
      <section className="mgw-print-avoid-break bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-lg font-extrabold text-[#172033]">
              Relatórios Gerenciais — Adega
            </h1>
            <p className="text-xs text-[#778094] font-mono tabular-nums mt-0.5 break-words">
              {formatDateBR(bundle.range.start)} até {formatDateBR(bundle.range.end)} ·
              Comparado com {formatDateBR(bundle.range.prevStart)} até{' '}
              {formatDateBR(bundle.range.prevEnd)} · Fuso {bundle.range.timezone}
            </p>
          </div>

          <div className="no-print flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="min-h-[40px] px-3.5 rounded-xl border border-[#E8EAF0] bg-[#FFFFFF] hover:bg-[#F7F8FC] text-xs font-semibold text-[#172033] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Printer className="w-4 h-4 text-[#778094]" aria-hidden="true" />
              Imprimir
            </button>
            <button
              type="button"
              onClick={handleExportCSV}
              className="min-h-[40px] px-3.5 rounded-xl border border-[#E8EAF0] bg-[#FFFFFF] hover:bg-[#F7F8FC] text-xs font-semibold text-[#172033] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <FileText className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
              Exportar CSV
            </button>
            <button
              type="button"
              onClick={handleExportPDF}
              className="min-h-[40px] px-3.5 rounded-xl border border-[#E8EAF0] bg-[#FFFFFF] hover:border-[#F5B900] hover:bg-[#FFFBEB] text-xs font-semibold text-[#172033] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Download className="w-4 h-4 text-[#B45309]" aria-hidden="true" />
              Exportar PDF
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="min-h-[40px] px-4 rounded-xl bg-[#F5B900] hover:bg-[#FFC928] text-[#172033] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
              Exportar Excel
            </button>
          </div>
        </div>

        {exportMessage && (
          <div
            role="status"
            className="no-print px-3.5 py-2.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs font-semibold text-[#15803D]"
          >
            {exportMessage}
          </div>
        )}

        {/* Period Buttons */}
        <div
          role="group"
          aria-label="Selecionar período do relatório"
          className="no-print flex flex-wrap items-center gap-2"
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
              className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                preset === opt.id
                  ? 'bg-[#F5B900] text-[#172033] font-bold'
                  : 'bg-[#F7F8FC] border border-[#E8EAF0] text-[#4B5563] hover:text-[#172033]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Custom dates & Segment Filters */}
        <div className="no-print grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-1">
          {preset === 'custom' && (
            <>
              <div>
                <label
                  htmlFor="adega-rep-start"
                  className="block text-[11px] font-medium text-[#4B5563] mb-1"
                >
                  Data inicial
                </label>
                <input
                  id="adega-rep-start"
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-[#E8EAF0] bg-[#FFFFFF] text-xs font-mono text-[#172033]"
                />
              </div>
              <div>
                <label
                  htmlFor="adega-rep-end"
                  className="block text-[11px] font-medium text-[#4B5563] mb-1"
                >
                  Data final
                </label>
                <input
                  id="adega-rep-end"
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border border-[#E8EAF0] bg-[#FFFFFF] text-xs font-mono text-[#172033]"
                />
              </div>
            </>
          )}

          <div>
            <label
              htmlFor="adega-rep-category"
              className="block text-[11px] font-medium text-[#4B5563] mb-1"
            >
              Categoria
            </label>
            <select
              id="adega-rep-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full min-h-[38px] px-3 rounded-xl border border-[#E8EAF0] bg-[#FFFFFF] text-xs text-[#172033]"
            >
              <option value="all">Todas as categorias</option>
              {bundle.availableCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="adega-rep-product"
              className="block text-[11px] font-medium text-[#4B5563] mb-1"
            >
              Produto
            </label>
            <select
              id="adega-rep-product"
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
              className="w-full min-h-[38px] px-3 rounded-xl border border-[#E8EAF0] bg-[#FFFFFF] text-xs text-[#172033]"
            >
              <option value="all">Todos os produtos</option>
              {bundle.availableProductsFilter.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="adega-rep-saletype"
              className="block text-[11px] font-medium text-[#4B5563] mb-1"
            >
              Tipo / Origem da venda
            </label>
            <select
              id="adega-rep-saletype"
              value={saleType}
              onChange={(e) =>
                setSaleType(e.target.value as AdegaReportSaleTypeFilter)
              }
              className="w-full min-h-[38px] px-3 rounded-xl border border-[#E8EAF0] bg-[#FFFFFF] text-xs text-[#172033]"
            >
              {SALE_TYPE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {bundle.hasProductOrCategoryFilter && (
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => {
                  setCategory('all');
                  setProductId('all');
                  setSaleType('all');
                }}
                className="min-h-[38px] px-3.5 rounded-xl border border-[#E8EAF0] bg-[#F7F8FC] hover:bg-[#ECEEF4] text-xs font-semibold text-[#172033] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Filter className="w-3.5 h-3.5" aria-hidden="true" />
                Limpar filtros
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Sub-navigation Tabs */}
      <nav
        aria-label="Seções do relatório da adega"
        className="no-print flex flex-wrap gap-2 border-b border-[#E8EAF0] pb-2"
      >
        {REPORT_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            aria-current={activeTab === tab.id ? 'page' : undefined}
            className={`min-h-[40px] px-4 rounded-xl text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === tab.id
                ? 'bg-[#172033] text-[#FFFFFF]'
                : 'bg-[#FFFFFF] border border-[#E8EAF0] text-[#4B5563] hover:text-[#172033]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {/* ==================== ABA 1: FINANCEIRO & VISÃO GERAL ==================== */}
      {activeTab === 'financial' && (
        <div className="space-y-5">
          {/* Distinction Banner */}
          <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
            <div>
              <p className="text-xs font-semibold text-[#778094]">
                Faturamento (Receita de Vendas)
              </p>
              <p className="text-2xl font-extrabold text-[#172033] font-mono tabular-nums mt-1.5">
                {formatCurrencyBRL(periodRevenueDisplay)}
              </p>
              <p className="text-[11px] text-[#778094] mt-1 font-mono tabular-nums">
                Bruto: {formatCurrencyBRL(bundle.periodKpis.grossSubtotalBeforeDiscounts)} · Desc.:{' '}
                {formatCurrencyBRL(bundle.periodKpis.discountsTotal)}
              </p>
              <div className="mt-1">
                <DeltaBadge delta={bundle.deltas.revenueDeltaPct} />
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold text-[#778094]">
                Lucro Bruto Estimado (Receita − Custo)
              </p>
              {bundle.periodKpis.grossProfit === null ? (
                <p className="text-lg font-bold text-[#4B5563] mt-1.5">
                  Indisponível (sem custo)
                </p>
              ) : (
                <p className="text-2xl font-extrabold text-[#15803D] font-mono tabular-nums mt-1.5">
                  {formatCurrencyBRL(bundle.periodKpis.grossProfit)}
                </p>
              )}
              <p className="text-[11px] text-[#778094] mt-1 font-mono tabular-nums">
                Custo mercadorias: {formatCurrencyBRL(bundle.periodKpis.estimatedCost)}
                {bundle.periodKpis.grossMarginPercent !== null
                  ? ` · Margem ${bundle.periodKpis.grossMarginPercent.toFixed(1).replace('.', ',')}%`
                  : ''}
              </p>
              {bundle.periodKpis.costCoverage === 'partial' && (
                <p className="text-[11px] text-[#B45309] font-medium mt-1">
                  Cobertura parcial: {bundle.periodKpis.uncostedItemsCount} itens sem custo registrado
                </p>
              )}
            </div>

            <div>
              <p className="text-xs font-semibold text-[#778094]">
                Despesas do Período
              </p>
              <p className="text-2xl font-extrabold text-[#DC2626] font-mono tabular-nums mt-1.5">
                {formatCurrencyBRL(bundle.periodKpis.expensesTotal)}
              </p>
              <p className="text-[11px] text-[#778094] mt-1 font-mono tabular-nums">
                {bundle.filteredExpenses.length} lançamentos no período
              </p>
              <div className="mt-1">
                <DeltaBadge delta={bundle.deltas.expensesDeltaPct} inverse />
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold text-[#778094]">
                Resultado Financeiro (Receitas − Despesas)
              </p>
              <p
                className={`text-2xl font-extrabold font-mono tabular-nums mt-1.5 ${
                  bundle.periodKpis.financialResult >= 0
                    ? 'text-[#15803D]'
                    : 'text-[#DC2626]'
                }`}
              >
                {formatCurrencyBRL(bundle.periodKpis.financialResult)}
              </p>
              <p className="text-[11px] text-[#778094] mt-1">
                Fluxo operacional do caixa no período (não confundir com lucro bruto)
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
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
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <AdegaPaymentDistributionChart
              payments={bundle.paymentBreakdown}
              manualRevenue={bundle.periodKpis.manualRevenue}
              manualCount={bundle.periodKpis.manualCount}
              onlineRevenue={bundle.periodKpis.onlineRevenue}
              onlineCount={bundle.periodKpis.onlineCount}
            />

            <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)] space-y-4">
              <div>
                <h3 className="text-sm font-bold text-[#172033]">
                  Descontos, Cancelamentos, Estornos e Despesas
                </h3>
                <p className="text-xs text-[#778094] mt-0.5">
                  Rastreabilidade de reduções e categorias de saída financeira
                </p>
              </div>

              <div className="grid grid-cols-3 gap-2.5 text-xs">
                <div className="bg-[#F8F9FC] border border-[#ECEEF4] rounded-xl p-2.5">
                  <p className="text-[#778094]">Descontos</p>
                  <p className="font-bold font-mono tabular-nums text-[#172033] mt-1">
                    {formatCurrencyBRL(bundle.periodKpis.discountsTotal)}
                  </p>
                </div>
                <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl p-2.5">
                  <p className="text-[#991B1B]">Canceladas</p>
                  <p className="font-bold font-mono tabular-nums text-[#DC2626] mt-1">
                    {bundle.periodKpis.cancelledCount} ·{' '}
                    {formatCurrencyBRL(bundle.periodKpis.cancelledAmount)}
                  </p>
                </div>
                <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-xl p-2.5">
                  <p className="text-[#92400E]">Estornadas</p>
                  <p className="font-bold font-mono tabular-nums text-[#B45309] mt-1">
                    {bundle.periodKpis.refundedCount} ·{' '}
                    {formatCurrencyBRL(bundle.periodKpis.refundedAmount)}
                  </p>
                </div>
              </div>

              {bundle.expenseCategories.length === 0 ? (
                <p className="text-xs text-[#778094] py-4 text-center">
                  Nenhuma despesa lançada no período selecionado.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E8EAF0] text-[#778094]">
                        <th className="py-2 pr-2 font-semibold">Categoria Despesa</th>
                        <th className="py-2 px-2 font-semibold text-right">Qtd</th>
                        <th className="py-2 pl-2 font-semibold text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F3F7]">
                      {bundle.expenseCategories.map((c) => (
                        <tr key={c.category}>
                          <td className="py-2 pr-2 font-medium text-[#172033]">
                            {c.category}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#778094]">
                            {c.count}
                          </td>
                          <td className="py-2 pl-2 text-right font-mono tabular-nums font-semibold text-[#DC2626]">
                            {formatCurrencyBRL(c.amount)} ({c.sharePercent.toFixed(0)}%)
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Monthly Evolution Table */}
          <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
            <h3 className="text-sm font-bold text-[#172033] mb-3">
              Evolução Mensal Consolidada (Últimos 6 meses)
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E8EAF0] text-[#778094]">
                    <th className="py-2 pr-3 font-semibold">Mês</th>
                    <th className="py-2 px-2 font-semibold text-right">Vendas</th>
                    <th className="py-2 px-2 font-semibold text-right">Faturamento</th>
                    <th className="py-2 px-2 font-semibold text-right">Custo Est.</th>
                    <th className="py-2 px-2 font-semibold text-right">Lucro Bruto</th>
                    <th className="py-2 px-2 font-semibold text-right">Despesas</th>
                    <th className="py-2 pl-2 font-semibold text-right">Resultado Fin.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F3F7] font-mono tabular-nums">
                  {bundle.monthlySeries.map((m) => (
                    <tr key={m.monthKey}>
                      <td className="py-2.5 pr-3 font-sans font-semibold text-[#172033]">
                        {m.label}
                      </td>
                      <td className="py-2.5 px-2 text-right text-[#4B5563]">
                        {m.salesCount}
                      </td>
                      <td className="py-2.5 px-2 text-right font-semibold text-[#172033]">
                        {formatCurrencyBRL(m.revenue)}
                      </td>
                      <td className="py-2.5 px-2 text-right text-[#778094]">
                        {formatCurrencyBRL(m.estimatedCost)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-semibold text-[#15803D]">
                        {m.grossProfit === null
                          ? 'Indisponível'
                          : formatCurrencyBRL(m.grossProfit)}
                      </td>
                      <td className="py-2.5 px-2 text-right text-[#DC2626]">
                        {formatCurrencyBRL(m.expenses)}
                      </td>
                      <td
                        className={`py-2.5 pl-2 text-right font-bold ${
                          m.financialResult >= 0
                            ? 'text-[#15803D]'
                            : 'text-[#DC2626]'
                        }`}
                      >
                        {formatCurrencyBRL(m.financialResult)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== ABA 2: VENDAS, PRODUTOS & EMBALAGENS ==================== */}
      {activeTab === 'sales' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <AdegaCategoryBarsChart categories={bundle.categorySales} />

            {/* Por Categoria tabela detalhada */}
            <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
              <h3 className="text-sm font-bold text-[#172033] mb-1">
                Vendas por Categoria
              </h3>
              <p className="text-xs text-[#778094] mb-3">
                Receita, custo e lucro bruto estimado por categoria (inclui categorias históricas)
              </p>
              {bundle.categorySales.length === 0 ? (
                <p className="text-xs text-[#778094] py-6 text-center">
                  Sem vendas para os filtros aplicados.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E8EAF0] text-[#778094]">
                        <th className="py-2 pr-2 font-semibold">Categoria</th>
                        <th className="py-2 px-2 font-semibold text-right">Itens</th>
                        <th className="py-2 px-2 font-semibold text-right">Faturamento</th>
                        <th className="py-2 pl-2 font-semibold text-right">Lucro Bruto</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F3F7]">
                      {bundle.categorySales.map((c) => (
                        <tr key={c.category}>
                          <td className="py-2 pr-2 font-semibold text-[#172033]">
                            {c.category}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#778094]">
                            {c.salesLinesCount}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums font-semibold text-[#172033]">
                            {formatCurrencyBRL(c.revenue)}
                          </td>
                          <td className="py-2 pl-2 text-right font-mono tabular-nums font-semibold text-[#15803D]">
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
          </div>

          {/* Vendas por Produto */}
          <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
            <h3 className="text-sm font-bold text-[#172033]">
              Vendas por Produto (Unidade Base, Preço Médio e Margem)
            </h3>
            <p className="text-xs text-[#778094] mt-0.5 mb-3">
              Preserva snapshots históricos mesmo se produtos forem alterados ou desativados
            </p>
            {bundle.productSales.length === 0 ? (
              <p className="text-xs text-[#778094] py-6 text-center">
                Nenhum produto comercializado no filtro selecionado.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E8EAF0] text-[#778094]">
                      <th className="py-2 pr-3 font-semibold">Produto</th>
                      <th className="py-2 px-2 font-semibold">Categoria</th>
                      <th className="py-2 px-2 font-semibold text-right">Qtd Direta</th>
                      <th className="py-2 px-2 font-semibold text-right">Qtd Combos</th>
                      <th className="py-2 px-2 font-semibold text-right">Preço Médio</th>
                      <th className="py-2 px-2 font-semibold text-right">Faturamento</th>
                      <th className="py-2 px-2 font-semibold text-right">Custo Est.</th>
                      <th className="py-2 pl-2 font-semibold text-right">Lucro Bruto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F3F7]">
                    {bundle.productSales.map((p) => (
                      <tr key={p.productId}>
                        <td className="py-2.5 pr-3">
                          <span className="font-semibold text-[#172033]">
                            {p.name}
                          </span>
                          {!p.active && (
                            <span className="ml-1.5 text-[10px] text-[#778094]">
                              (inativo/histórico)
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-[#4B5563]">{p.category}</td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {formatStockQty(p.directSalesBaseQty)} {p.baseUnit}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#778094]">
                          {formatStockQty(p.comboComponentBaseQty)} {p.baseUnit}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {formatCurrencyBRL(p.averageSalePricePerBase)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-[#172033]">
                          {formatCurrencyBRL(p.directSalesRevenue)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#778094]">
                          {formatCurrencyBRL(p.estimatedCost)}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono tabular-nums font-semibold text-[#15803D]">
                          {p.grossProfit === null
                            ? 'Indisponível'
                            : formatCurrencyBRL(p.grossProfit)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Vendas por Unidade e Embalagem */}
          <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
            <h3 className="text-sm font-bold text-[#172033]">
              Vendas por Unidade e Embalagem (Unidade, Lata, Garrafa, Caixa, Fardo)
            </h3>
            <p className="text-xs text-[#778094] mt-0.5 mb-3">
              Detalha o fator de conversão aplicado no ato da venda e a quantidade equivalente em unidade base
            </p>
            {bundle.packagingSales.length === 0 ? (
              <p className="text-xs text-[#778094] py-6 text-center">
                Nenhuma venda de produto por unidade/embalagem no período.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E8EAF0] text-[#778094]">
                      <th className="py-2 pr-3 font-semibold">Produto</th>
                      <th className="py-2 px-2 font-semibold">Embalagem</th>
                      <th className="py-2 px-2 font-semibold text-right">Fator</th>
                      <th className="py-2 px-2 font-semibold text-right">Qtd Embalagem</th>
                      <th className="py-2 px-2 font-semibold text-right">Equivalente Base</th>
                      <th className="py-2 px-2 font-semibold text-right">Preço Médio Emb.</th>
                      <th className="py-2 pl-2 font-semibold text-right">Faturamento</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F3F7]">
                    {bundle.packagingSales.map((pk) => (
                      <tr key={pk.key}>
                        <td className="py-2.5 pr-3 font-semibold text-[#172033]">
                          {pk.productName}
                        </td>
                        <td className="py-2.5 px-2 text-[#4B5563]">
                          {pk.unitLabel}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#778094]">
                          ×{formatStockQty(pk.conversionFactor)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-[#172033]">
                          {formatStockQty(pk.quantitySoldInPackage)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {formatStockQty(pk.baseQuantitySold)} {pk.baseUnit}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {formatCurrencyBRL(pk.averagePackagePrice)}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono tabular-nums font-semibold text-[#172033]">
                          {formatCurrencyBRL(pk.revenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Lista detalhada de Vendas */}
          <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
            <h3 className="text-sm font-bold text-[#172033] mb-3">
              Vendas Detalhadas do Período ({bundle.filteredSales.length})
            </h3>
            {bundle.filteredSales.length === 0 ? (
              <p className="text-xs text-[#778094] py-6 text-center">
                Nenhuma venda encontrada para os filtros selecionados.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E8EAF0] text-[#778094]">
                      <th className="py-2 pr-2 font-semibold">Data</th>
                      <th className="py-2 px-2 font-semibold">Status</th>
                      <th className="py-2 px-2 font-semibold">Origem</th>
                      <th className="py-2 px-2 font-semibold">Itens (Snapshot)</th>
                      <th className="py-2 px-2 font-semibold text-right">Desconto</th>
                      <th className="py-2 px-2 font-semibold text-right">Total</th>
                      <th className="py-2 pl-2 font-semibold">Pagamento</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F3F7]">
                    {bundle.filteredSales.slice(0, 100).map((s) => {
                      const badge = getSaleStatusBadgeSpec(s.status);
                      return (
                        <tr key={s.id}>
                          <td className="py-2 pr-2 font-mono tabular-nums whitespace-nowrap">
                            {formatDateBR(s.date)}
                          </td>
                          <td className="py-2 px-2 whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md border text-[10px] font-bold ${badge.badgeClass}`}
                            >
                              {badge.label}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-[#4B5563] whitespace-nowrap">
                            {getSaleOrigin(s) === 'online'
                              ? 'Cardápio Online'
                              : 'Balcão'}
                          </td>
                          <td className="py-2 px-2 font-medium text-[#172033]">
                            {formatSaleItemsSummary(s)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums text-[#778094]">
                            {formatCurrencyBRL(Number(s.discountAmount) || 0)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums font-bold text-[#172033]">
                            {formatCurrencyBRL(s.totalAmount)}
                          </td>
                          <td className="py-2 pl-2 text-[#4B5563] whitespace-nowrap">
                            {normalizePaymentMethod(s.paymentMethod)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== ABA 3: ESTOQUE, PERDAS & GIRO ==================== */}
      {activeTab === 'stock' && (
        <div className="space-y-5">
          {/* Resumo de Movimentações & Situação */}
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-6 gap-3">
            <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-3.5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
              <p className="text-[11px] font-semibold text-[#778094]">
                Sem Estoque
              </p>
              <p className="text-xl font-extrabold font-mono tabular-nums text-[#DC2626] mt-1">
                {bundle.outOfStockProducts.length}
              </p>
            </div>
            <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-3.5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
              <p className="text-[11px] font-semibold text-[#778094]">
                Estoque Baixo
              </p>
              <p className="text-xl font-extrabold font-mono tabular-nums text-[#B45309] mt-1">
                {bundle.lowStockProducts.length}
              </p>
            </div>
            <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-3.5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
              <p className="text-[11px] font-semibold text-[#778094]">
                Entradas (Compras/Man.)
              </p>
              <p className="text-xl font-extrabold font-mono tabular-nums text-[#16A36A] mt-1">
                {bundle.stockMovementsSummary.entriesCount}
              </p>
            </div>
            <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-3.5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
              <p className="text-[11px] font-semibold text-[#778094]">
                Saídas por Venda
              </p>
              <p className="text-xl font-extrabold font-mono tabular-nums text-[#172033] mt-1">
                {bundle.stockMovementsSummary.saleExitsCount}
              </p>
            </div>
            <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-3.5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
              <p className="text-[11px] font-semibold text-[#778094]">
                Consumo via Combos
              </p>
              <p className="text-xl font-extrabold font-mono tabular-nums text-[#2563EB] mt-1">
                {bundle.stockMovementsSummary.comboConsumptionsMovementsCount}
              </p>
            </div>
            <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-3.5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
              <p className="text-[11px] font-semibold text-[#778094]">
                Perdas / Avarias
              </p>
              <p className="text-xl font-extrabold font-mono tabular-nums text-[#DC2626] mt-1">
                {bundle.stockMovementsSummary.lossesCount} ·{' '}
                {formatCurrencyBRL(bundle.stockMovementsSummary.lossesCost)}
              </p>
            </div>
          </div>

          {/* Giro por Unidade Base (Sem misturar unidades incompatíveis) */}
          <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)] space-y-4">
            <div>
              <h3 className="text-sm font-bold text-[#172033]">
                Giro de Estoque Separado por Unidade Base
              </h3>
              <p className="text-xs text-[#778094] mt-0.5">
                Produtos agrupados por sua respectiva unidade base para evitar soma de medidas incompatíveis
              </p>
            </div>

            {bundle.stockByUnit.length === 0 ? (
              <p className="text-xs text-[#778094] py-4 text-center">
                Nenhum produto com saldo ou movimentação no filtro atual.
              </p>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {bundle.stockByUnit.map((grp) => (
                  <div
                    key={grp.unit}
                    className="border border-[#E8EAF0] rounded-xl p-3.5 space-y-3 bg-[#FAFBFC]"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-[#E8EAF0] pb-2">
                      <span className="text-xs font-extrabold uppercase tracking-wide text-[#172033]">
                        Unidade Base: {grp.unit} ({grp.productsCount} itens)
                      </span>
                      <span className="text-xs font-mono tabular-nums text-[#4B5563]">
                        Saldo: <strong>{formatStockQty(grp.totalAvailableQty)}</strong> · Saídas:{' '}
                        <strong>{formatStockQty(grp.totalExitsQty)}</strong>
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <p className="font-bold text-[#15803D] mb-1.5">
                          Maior Giro no Período
                        </p>
                        {grp.highestTurnover.length === 0 ? (
                          <p className="text-[11px] text-[#778094]">
                            Sem saídas nesta unidade.
                          </p>
                        ) : (
                          <ul className="space-y-1">
                            {grp.highestTurnover.map((r) => (
                              <li
                                key={r.productId}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="truncate text-[#172033]">
                                  {r.name}
                                </span>
                                <span className="font-mono tabular-nums font-semibold shrink-0">
                                  {formatStockQty(r.exitsBaseInPeriod)} {grp.unit}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div>
                        <p className="font-bold text-[#B45309] mb-1.5">
                          Menor Giro (com estoque parado)
                        </p>
                        {grp.lowestTurnover.length === 0 ? (
                          <p className="text-[11px] text-[#778094]">
                            Sem itens parados nesta unidade.
                          </p>
                        ) : (
                          <ul className="space-y-1">
                            {grp.lowestTurnover.map((r) => (
                              <li
                                key={r.productId}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="truncate text-[#172033]">
                                  {r.name}
                                </span>
                                <span className="font-mono tabular-nums text-[#778094] shrink-0">
                                  {formatStockQty(r.exitsBaseInPeriod)} saídas ·{' '}
                                  {formatStockQty(r.availableQty)} est.
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Tabela Posição Atual + Entradas e Saídas por Produto */}
          <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
            <h3 className="text-sm font-bold text-[#172033] mb-3">
              Posição Atual e Movimentação por Produto
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E8EAF0] text-[#778094]">
                    <th className="py-2 pr-3 font-semibold">Produto</th>
                    <th className="py-2 px-2 font-semibold text-right">Saldo Atual</th>
                    <th className="py-2 px-2 font-semibold text-right">Mínimo</th>
                    <th className="py-2 px-2 font-semibold text-right">Entradas</th>
                    <th className="py-2 px-2 font-semibold text-right">Vendas</th>
                    <th className="py-2 px-2 font-semibold text-right">Combos</th>
                    <th className="py-2 px-2 font-semibold text-right">Perdas/Ajustes</th>
                    <th className="py-2 pl-2 font-semibold text-right">Valor Custo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F3F7]">
                  {bundle.stockProducts.map((sp) => (
                    <tr key={sp.productId}>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold text-[#172033]">{sp.name}</p>
                        <p className="text-[11px] text-[#778094]">{sp.category}</p>
                      </td>
                      <td
                        className={`py-2.5 px-2 text-right font-mono tabular-nums font-bold ${
                          sp.healthStatus === 'out_of_stock'
                            ? 'text-[#DC2626]'
                            : sp.healthStatus === 'low' || sp.healthStatus === 'near_minimum'
                              ? 'text-[#B45309]'
                              : 'text-[#172033]'
                        }`}
                      >
                        {formatStockQty(sp.availableQty)} {sp.baseUnit}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#778094]">
                        {formatStockQty(sp.minStockQty)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#16A36A]">
                        +{formatStockQty(sp.entriesBaseInPeriod)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                        {formatStockQty(sp.saleExitBaseInPeriod)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#2563EB]">
                        {formatStockQty(sp.comboExitBaseInPeriod)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#DC2626]">
                        {formatStockQty(sp.lossAndAdjustmentOutBaseInPeriod)}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-mono tabular-nums">
                        {formatCurrencyBRL(sp.stockValueAtCost)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Histórico de Movimentações no Período */}
          <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
            <h3 className="text-sm font-bold text-[#172033] mb-3">
              Histórico de Movimentações no Período ({bundle.filteredMovements.length})
            </h3>
            {bundle.filteredMovements.length === 0 ? (
              <p className="text-xs text-[#778094] py-6 text-center">
                Sem movimentações registradas para os filtros aplicados.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E8EAF0] text-[#778094]">
                      <th className="py-2 pr-2 font-semibold">Data</th>
                      <th className="py-2 px-2 font-semibold">Produto</th>
                      <th className="py-2 px-2 font-semibold">Tipo</th>
                      <th className="py-2 px-2 font-semibold text-right">Qtd Base</th>
                      <th className="py-2 px-2 font-semibold text-right">Custo</th>
                      <th className="py-2 pl-2 font-semibold">Motivo / Obs.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F3F7]">
                    {bundle.filteredMovements.slice(0, 120).map((m) => {
                      const prod = products.find((p) => p.id === m.productId);
                      return (
                        <tr key={m.id}>
                          <td className="py-2 pr-2 font-mono tabular-nums whitespace-nowrap">
                            {formatDateBR(
                              formatDateInTimezone(
                                new Date(m.createdAtMs),
                                bundle.range.timezone,
                              ),
                            )}
                          </td>
                          <td className="py-2 px-2 font-semibold text-[#172033]">
                            {prod?.name || 'Produto'}
                          </td>
                          <td className="py-2 px-2 text-[#4B5563]">
                            {MOVEMENT_TYPE_LABELS[m.movementType] || m.movementType}
                          </td>
                          <td
                            className={`py-2 px-2 text-right font-mono tabular-nums font-semibold ${
                              m.direction === 'in'
                                ? 'text-[#16A36A]'
                                : 'text-[#DC2626]'
                            }`}
                          >
                            {m.direction === 'in' ? '+' : '-'}
                            {formatStockQty(m.baseQuantity)}{' '}
                            {prod?.saleUnit || m.inputUnit}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {formatCurrencyBRL(m.totalCost)}
                          </td>
                          <td className="py-2 pl-2 text-[#778094]">
                            {m.reason || m.notes || '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== ABA 4: COMBOS & IMPACTO NO ESTOQUE ==================== */}
      {activeTab === 'combos' && (
        <div className="space-y-5">
          <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
            <h3 className="text-sm font-bold text-[#172033]">
              Desempenho Comercial e Margem dos Combos
            </h3>
            <p className="text-xs text-[#778094] mt-0.5 mb-3">
              Faturamento, custo estimado dos componentes consumidos e margem bruta por combo
            </p>
            {bundle.comboAnalysis.length === 0 ? (
              <p className="text-xs text-[#778094] py-6 text-center">
                Nenhum combo vendido com os filtros selecionados.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E8EAF0] text-[#778094]">
                      <th className="py-2 pr-3 font-semibold">Combo</th>
                      <th className="py-2 px-2 font-semibold text-right">Qtd Vendida</th>
                      <th className="py-2 px-2 font-semibold text-right">Preço Médio</th>
                      <th className="py-2 px-2 font-semibold text-right">Faturamento</th>
                      <th className="py-2 px-2 font-semibold text-right">Custo Comp.</th>
                      <th className="py-2 px-2 font-semibold text-right">Lucro Bruto</th>
                      <th className="py-2 pl-2 font-semibold text-right">Margem</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F3F7]">
                    {bundle.comboAnalysis.map((c) => (
                      <tr key={c.comboId}>
                        <td className="py-2.5 pr-3">
                          <p className="font-semibold text-[#172033]">{c.name}</p>
                          <p className="text-[11px] text-[#778094]">
                            {c.componentsSummary
                              .map(
                                (comp) =>
                                  `${formatStockQty(comp.totalBaseQtyConsumed)} ${comp.unitLabel} ${comp.productName}`,
                              )
                              .join(' · ')}
                          </p>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold">
                          {c.quantitySold} un
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {formatCurrencyBRL(c.averageSalePrice)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-bold text-[#172033]">
                          {formatCurrencyBRL(c.revenue)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#778094]">
                          {formatCurrencyBRL(c.estimatedCost)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-[#15803D]">
                          {c.grossProfit === null
                            ? 'Indisponível'
                            : formatCurrencyBRL(c.grossProfit)}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono tabular-nums font-semibold text-[#15803D]">
                          {c.grossMarginPercent === null
                            ? '—'
                            : `${c.grossMarginPercent.toFixed(1).replace('.', ',')}%`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
            <h3 className="text-sm font-bold text-[#172033]">
              Componentes Mais Consumidos pelos Combos e Impacto no Estoque
            </h3>
            <p className="text-xs text-[#778094] mt-0.5 mb-3">
              Quantidade total baixada do estoque em razão das vendas de combos no período
            </p>
            {bundle.comboComponentImpact.length === 0 ? (
              <p className="text-xs text-[#778094] py-6 text-center">
                Nenhum componente consumido por combos no período selecionado.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E8EAF0] text-[#778094]">
                      <th className="py-2 pr-3 font-semibold">Componente</th>
                      <th className="py-2 px-2 font-semibold text-right">Combos distintos</th>
                      <th className="py-2 px-2 font-semibold text-right">Qtd Base Consumida</th>
                      <th className="py-2 pl-2 font-semibold text-right">Custo Estimado Consumido</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F3F7]">
                    {bundle.comboComponentImpact.map((comp) => (
                      <tr key={comp.productId}>
                        <td className="py-2.5 pr-3 font-semibold text-[#172033]">
                          {comp.productName}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#778094]">
                          {comp.combosAppearingCount}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-bold text-[#2563EB]">
                          {formatStockQty(comp.totalBaseQtyConsumed)} {comp.unitLabel}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono tabular-nums">
                          {formatCurrencyBRL(comp.estimatedCostTotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
