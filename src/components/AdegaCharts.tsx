import { useState } from 'react';
import type {
  AdegaCategorySalesRow,
  AdegaDailySeriesPoint,
  AdegaMonthlySeriesPoint,
  AdegaPaymentBreakdownRow,
  AdegaPeriodKpis,
} from '../types/adegaReports';
import { formatCurrencyBRL, formatDateBR } from '../utils/finance';

function formatCompactMoney(val: number): string {
  if (Math.abs(val) >= 1000) {
    return `R$${(val / 1000).toFixed(1).replace('.', ',')}k`;
  }
  return `R$${Math.round(val)}`;
}

export function AdegaRevenueProfitChart({
  dailySeries,
  monthlySeries,
  mode,
  onModeChange,
}: {
  dailySeries: AdegaDailySeriesPoint[];
  monthlySeries: AdegaMonthlySeriesPoint[];
  mode: 'daily' | 'monthly';
  onModeChange: (next: 'daily' | 'monthly') => void;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const points =
    mode === 'daily'
      ? dailySeries.map((d) => ({
          key: d.date,
          label: d.label,
          tooltipTitle: formatDateBR(d.date),
          revenue: d.revenue,
          grossProfit: d.grossProfit ?? 0,
          hasGrossProfit: d.grossProfit !== null,
          expenses: d.expenses,
        }))
      : monthlySeries.map((m) => ({
          key: m.monthKey,
          label: m.label,
          tooltipTitle: m.label,
          revenue: m.revenue,
          grossProfit: m.grossProfit ?? 0,
          hasGrossProfit: m.grossProfit !== null,
          expenses: m.expenses,
        }));

  const maxVal = Math.max(
    100,
    ...points.map((p) => Math.max(p.revenue, p.expenses, p.grossProfit)),
  );
  const w = 640;
  const h = 230;
  const padL = 52;
  const padR = 16;
  const padT = 16;
  const padB = 34;
  const chartW = w - padL - padR;
  const chartH = h - padT - padB;

  const getX = (idx: number) => {
    if (points.length <= 1) return padL + chartW / 2;
    return padL + (idx / (points.length - 1)) * chartW;
  };
  const getY = (val: number) => {
    const clamped = Math.max(0, val);
    return padT + chartH - (clamped / maxVal) * chartH;
  };

  const buildPath = (accessor: (p: (typeof points)[number]) => number) => {
    if (points.length === 0) return '';
    return points
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(accessor(p)).toFixed(1)}`)
      .join(' ');
  };

  const revPath = buildPath((p) => p.revenue);
  const revAreaPath =
    points.length > 0
      ? `${revPath} L ${getX(points.length - 1).toFixed(1)} ${(padT + chartH).toFixed(1)} L ${getX(0).toFixed(1)} ${(padT + chartH).toFixed(1)} Z`
      : '';
  const profitPath = buildPath((p) => Math.max(0, p.grossProfit));
  const expPath = buildPath((p) => p.expenses);

  const labelStep = points.length > 16 ? Math.ceil(points.length / 8) : points.length > 9 ? 2 : 1;
  const activePoint =
    hoveredIdx !== null && points[hoveredIdx]
      ? points[hoveredIdx]
      : points[points.length - 1] ?? null;

  return (
    <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)] flex flex-col justify-between">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
        <div>
          <h3 className="text-sm font-bold text-[#172033]">
            Evolução: Faturamento, Lucro Bruto e Despesas
          </h3>
          <p className="text-xs text-[#778094] mt-0.5">
            {mode === 'daily'
              ? 'Série diária no intervalo selecionado'
              : 'Evolução consolidada dos últimos 6 meses'}
          </p>
        </div>
        <div
          role="group"
          aria-label="Alternar granularidade do gráfico"
          className="inline-flex items-center bg-[#F5F6FA] border border-[#E8EAF0] rounded-xl p-1 self-start"
        >
          <button
            type="button"
            onClick={() => onModeChange('daily')}
            aria-pressed={mode === 'daily'}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'daily'
                ? 'bg-[#FFFFFF] text-[#172033] shadow-xs'
                : 'text-[#778094] hover:text-[#172033]'
            }`}
          >
            Diário
          </button>
          <button
            type="button"
            onClick={() => onModeChange('monthly')}
            aria-pressed={mode === 'monthly'}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'monthly'
                ? 'bg-[#FFFFFF] text-[#172033] shadow-xs'
                : 'text-[#778094] hover:text-[#172033]'
            }`}
          >
            Mensal (6m)
          </button>
        </div>
      </div>

      {activePoint && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pb-3 mb-2 border-b border-[#F1F3F7] text-xs font-mono tabular-nums">
          <span className="font-sans font-semibold text-[#172033]">
            {activePoint.tooltipTitle}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#172033]">
            <span className="w-2.5 h-2.5 rounded-full bg-[#F5B900]" aria-hidden="true" />
            Faturamento: <strong>{formatCurrencyBRL(activePoint.revenue)}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#15803D]">
            <span className="w-2.5 h-2.5 rounded-full bg-[#16A36A]" aria-hidden="true" />
            Lucro Bruto:{' '}
            <strong>
              {activePoint.hasGrossProfit
                ? formatCurrencyBRL(activePoint.grossProfit)
                : 'Sem custo'}
            </strong>
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#DC2626]">
            <span className="w-2.5 h-2.5 rounded-full bg-[#E35D62]" aria-hidden="true" />
            Despesas: <strong>{formatCurrencyBRL(activePoint.expenses)}</strong>
          </span>
        </div>
      )}

      {points.length === 0 ? (
        <div className="h-[210px] flex items-center justify-center text-xs text-[#778094]">
          Sem registros no período selecionado.
        </div>
      ) : (
        <div className="w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${w} ${h}`}
            className="w-full h-[220px] min-w-[440px] select-none"
            role="img"
            aria-label="Gráfico de evolução de faturamento, lucro bruto e despesas"
            onMouseLeave={() => setHoveredIdx(null)}
          >
            <defs>
              <linearGradient id="adegaRevFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#F5B900" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#F5B900" stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const yPos = padT + chartH - t * chartH;
              return (
                <g key={t}>
                  <line
                    x1={padL}
                    x2={w - padR}
                    y1={yPos}
                    y2={yPos}
                    stroke="#ECEEF4"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={padL - 8}
                    y={yPos + 4}
                    textAnchor="end"
                    className="fill-[#778094] text-[10px] font-mono"
                  >
                    {formatCompactMoney(maxVal * t)}
                  </text>
                </g>
              );
            })}

            {revAreaPath && <path d={revAreaPath} fill="url(#adegaRevFill)" />}
            {expPath && (
              <path
                d={expPath}
                fill="none"
                stroke="#E35D62"
                strokeWidth="2"
                strokeDasharray="4 3"
                strokeLinecap="round"
              />
            )}
            {profitPath && (
              <path
                d={profitPath}
                fill="none"
                stroke="#16A36A"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {revPath && (
              <path
                d={revPath}
                fill="none"
                stroke="#F5B900"
                strokeWidth="2.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {points.map((p, idx) => {
              const cx = getX(idx);
              const cyRev = getY(p.revenue);
              const isHovered = hoveredIdx === idx;
              return (
                <g key={p.key}>
                  {(idx % labelStep === 0 || idx === points.length - 1) && (
                    <text
                      x={cx}
                      y={h - 10}
                      textAnchor="middle"
                      className="fill-[#778094] text-[10px] font-mono"
                    >
                      {p.label}
                    </text>
                  )}
                  <circle
                    cx={cx}
                    cy={cyRev}
                    r={isHovered ? 5 : 3}
                    fill="#F5B900"
                    stroke="#FFFFFF"
                    strokeWidth="1.5"
                  />
                  <rect
                    x={cx - Math.max(8, chartW / Math.max(2, points.length) / 2)}
                    y={padT}
                    width={Math.max(16, chartW / Math.max(1, points.length))}
                    height={chartH}
                    fill="transparent"
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredIdx(idx)}
                  />
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
}

export function AdegaPeriodComparisonChart({
  current,
  previous,
  prevRangeLabel,
}: {
  current: AdegaPeriodKpis;
  previous: AdegaPeriodKpis;
  prevRangeLabel: string;
}) {
  const rows = [
    {
      label: 'Faturamento',
      cur: current.revenue,
      prev: previous.revenue,
      curColor: '#F5B900',
    },
    {
      label: 'Lucro Bruto',
      cur: current.grossProfit ?? 0,
      prev: previous.grossProfit ?? 0,
      unavailable: current.grossProfit === null && previous.grossProfit === null,
      curColor: '#16A36A',
    },
    {
      label: 'Despesas',
      cur: current.expensesTotal,
      prev: previous.expensesTotal,
      curColor: '#E35D62',
    },
    {
      label: 'Resultado Fin.',
      cur: Math.max(0, current.financialResult),
      prev: Math.max(0, previous.financialResult),
      rawCur: current.financialResult,
      rawPrev: previous.financialResult,
      curColor: '#2563EB',
    },
  ];

  const maxBar = Math.max(
    1,
    ...rows.map((r) => Math.max(r.cur, r.prev)),
  );

  return (
    <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)] flex flex-col justify-between">
      <div>
        <h3 className="text-sm font-bold text-[#172033]">
          Comparação entre Períodos
        </h3>
        <p className="text-xs text-[#778094] mt-0.5">
          Período atual vs anterior ({prevRangeLabel})
        </p>
      </div>

      <div className="space-y-4 my-4">
        {rows.map((r) => {
          const curPct = Math.min(100, (Math.max(0, r.cur) / maxBar) * 100);
          const prevPct = Math.min(100, (Math.max(0, r.prev) / maxBar) * 100);
          const displayCur = r.rawCur ?? r.cur;
          const displayPrev = r.rawPrev ?? r.prev;

          return (
            <div key={r.label} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#172033]">{r.label}</span>
                {r.unavailable ? (
                  <span className="text-[#778094]">Sem dados de custo</span>
                ) : (
                  <span className="font-mono tabular-nums text-[#4B5563]">
                    <strong className="text-[#172033]">
                      {formatCurrencyBRL(displayCur)}
                    </strong>{' '}
                    vs {formatCurrencyBRL(displayPrev)}
                  </span>
                )}
              </div>
              <div className="space-y-1">
                <div className="h-2.5 bg-[#F3F4F8] rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{ width: `${curPct}%`, backgroundColor: r.curColor }}
                  />
                </div>
                <div className="h-1.5 bg-[#F3F4F8] rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#CBD5E1] transition-all duration-300"
                    style={{ width: `${prevPct}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center gap-4 pt-2 border-t border-[#F1F3F7] text-[11px] text-[#778094]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-[#172033]" aria-hidden="true" />
          Período selecionado
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-[#CBD5E1]" aria-hidden="true" />
          Período anterior
        </span>
      </div>
    </div>
  );
}

export function AdegaCategoryBarsChart({
  categories,
}: {
  categories: AdegaCategorySalesRow[];
}) {
  const top = categories.slice(0, 7);
  const maxRev = Math.max(1, ...top.map((c) => c.revenue));

  return (
    <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)]">
      <div className="mb-4">
        <h3 className="text-sm font-bold text-[#172033]">Vendas por Categoria</h3>
        <p className="text-xs text-[#778094] mt-0.5">
          Participação no faturamento do período
        </p>
      </div>

      {top.length === 0 ? (
        <p className="text-xs text-[#778094] py-8 text-center">
          Nenhuma venda por categoria no período selecionado.
        </p>
      ) : (
        <div className="space-y-3">
          {top.map((cat) => {
            const pctWidth = Math.max(3, (cat.revenue / maxRev) * 100);
            return (
              <div key={cat.category} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#172033] truncate">
                    {cat.category}
                  </span>
                  <span className="font-mono tabular-nums text-[#4B5563] shrink-0">
                    <strong className="text-[#172033]">
                      {formatCurrencyBRL(cat.revenue)}
                    </strong>{' '}
                    · {cat.sharePercent.toFixed(1).replace('.', ',')}%
                  </span>
                </div>
                <div className="h-2.5 bg-[#F3F4F8] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#F5B900] rounded-full transition-all duration-300"
                    style={{ width: `${pctWidth}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const PAYMENT_COLORS: Record<string, string> = {
  Pix: '#16A36A',
  Dinheiro: '#F5B900',
  'Cartão de débito': '#2563EB',
  'Cartão de crédito': '#7C3AED',
  Outros: '#64748B',
};

export function AdegaPaymentDistributionChart({
  payments,
  manualRevenue,
  manualCount,
  onlineRevenue,
  onlineCount,
}: {
  payments: AdegaPaymentBreakdownRow[];
  manualRevenue: number;
  manualCount: number;
  onlineRevenue: number;
  onlineCount: number;
}) {
  const total = payments.reduce((acc, p) => acc + p.amount, 0);
  const channelTotal = manualRevenue + onlineRevenue;
  const manualPct = channelTotal > 0 ? (manualRevenue / channelTotal) * 100 : 0;
  const onlinePct = channelTotal > 0 ? (onlineRevenue / channelTotal) * 100 : 0;

  return (
    <div className="bg-[#FFFFFF] border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 shadow-[0_2px_8px_rgba(23,32,51,0.04)] space-y-4">
      <div>
        <h3 className="text-sm font-bold text-[#172033]">
          Distribuição de Recebimentos e Canais
        </h3>
        <p className="text-xs text-[#778094] mt-0.5">
          Meios de pagamento e origem das vendas concluídas
        </p>
      </div>

      {total <= 0 ? (
        <p className="text-xs text-[#778094] py-8 text-center">
          Sem recebimentos registrados no período selecionado.
        </p>
      ) : (
        <>
          <div className="h-3.5 rounded-full overflow-hidden bg-[#F3F4F8] flex">
            {payments.map((p) => (
              <div
                key={p.paymentMethod}
                style={{
                  width: `${p.sharePercent}%`,
                  backgroundColor: PAYMENT_COLORS[p.paymentMethod] || '#64748B',
                }}
                title={`${p.paymentMethod}: ${formatCurrencyBRL(p.amount)}`}
              />
            ))}
          </div>

          <div className="space-y-2">
            {payments.map((p) => (
              <div
                key={p.paymentMethod}
                className="flex items-center justify-between gap-2 text-xs"
              >
                <span className="inline-flex items-center gap-2 text-[#172033] font-medium">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{
                      backgroundColor:
                        PAYMENT_COLORS[p.paymentMethod] || '#64748B',
                    }}
                    aria-hidden="true"
                  />
                  {p.paymentMethod}
                  <span className="text-[#778094] font-mono">
                    ({p.ordersCount})
                  </span>
                </span>
                <span className="font-mono tabular-nums text-[#172033] font-semibold">
                  {formatCurrencyBRL(p.amount)}{' '}
                  <span className="text-[#778094] font-normal">
                    · {p.sharePercent.toFixed(1).replace('.', ',')}%
                  </span>
                </span>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-[#F1F3F7] grid grid-cols-2 gap-3 text-xs">
            <div className="bg-[#F8F9FC] rounded-xl p-2.5 border border-[#ECEEF4]">
              <p className="text-[#778094] font-medium">Balcão / Manual</p>
              <p className="text-sm font-bold text-[#172033] font-mono tabular-nums mt-0.5">
                {formatCurrencyBRL(manualRevenue)}
              </p>
              <p className="text-[11px] text-[#778094] font-mono tabular-nums mt-0.5">
                {manualCount} vendas · {manualPct.toFixed(0)}%
              </p>
            </div>
            <div className="bg-[#F8F9FC] rounded-xl p-2.5 border border-[#ECEEF4]">
              <p className="text-[#778094] font-medium">Cardápio Digital</p>
              <p className="text-sm font-bold text-[#172033] font-mono tabular-nums mt-0.5">
                {formatCurrencyBRL(onlineRevenue)}
              </p>
              <p className="text-[11px] text-[#778094] font-mono tabular-nums mt-0.5">
                {onlineCount} pedidos · {onlinePct.toFixed(0)}%
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
