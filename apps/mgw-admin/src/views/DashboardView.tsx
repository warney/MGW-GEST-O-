import { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CreditCard,
  Layers,
  LifeBuoy,
  TrendingUp,
  UserPlus,
  Users,
} from 'lucide-react';
import { PendingIntegrationBanner } from '../components/PendingIntegrationBanner';
import { SegmentIndicator } from '../components/SegmentIndicator';
import { StatusIndicator } from '../components/StatusIndicator';
import { isPendingMigrationError } from '../services/adminApi';
import { formatCurrencyCents, formatDateBr } from '../services/rbac';
import {
  getRegisteredSegmentDescriptors,
  getSegmentDescriptor,
} from '../services/segmentRegistry';
import type { AdminModuleId, PlatformOverview } from '../types/admin';

interface DashboardViewProps {
  data: PlatformOverview | null;
  loading: boolean;
  error: unknown;
  segmentFilter?: string;
  onSegmentFilterChange?: (segment: string) => void;
  onOpenEstablishmentsBySegment?: (segment: string) => void;
  onNavigate: (moduleId: AdminModuleId) => void;
  onInspectEstablishment?: (tenantId: string) => void;
  onRetry: () => void;
}

type SeriesFilter = 'all' | 'tenants' | 'paid' | 'revenue' | 'sales';

export function DashboardView({
  data,
  loading,
  error,
  segmentFilter = 'all',
  onSegmentFilterChange,
  onOpenEstablishmentsBySegment,
  onNavigate,
  onInspectEstablishment,
  onRetry,
}: DashboardViewProps) {
  const [seriesFilter, setSeriesFilter] = useState<SeriesFilter>('all');
  const [activeMonthKey, setActiveMonthKey] = useState<string | null>(null);

  if (error) {
    if (isPendingMigrationError(error)) {
      return (
        <PendingIntegrationBanner
          moduleName="Visão Geral da Plataforma"
          requiredRpc="admin_get_platform_overview()"
          detail={error instanceof Error ? error.message : String(error)}
          onRetry={onRetry}
        />
      );
    }

    const message = error instanceof Error ? error.message : String(error);
    return (
      <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-5 text-sm text-rose-700 space-y-3">
        <p className="font-semibold">Não foi possível carregar os indicadores da plataforma</p>
        <p className="text-xs text-rose-700">{message}</p>
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg border border-rose-400/40 px-3 py-1.5 text-xs font-medium hover:bg-rose-500/20 cursor-pointer"
        >
          Tentar novamente
        </button>
      </div>
    );
  }

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
          {[0, 1, 2, 3, 4].map((idx) => (
            <div key={idx} className="h-28 rounded-xl border border-slate-200 bg-white animate-pulse" />
          ))}
        </div>
        <div className="h-72 rounded-xl border border-slate-200 bg-white animate-pulse" />
      </div>
    );
  }

  if (!data) return null;

  const archivedTenants = Math.max(
    0,
    data.totalTenants - data.activeTenants - data.suspendedTenants,
  );
  const latestMonth = data.monthlySeries[data.monthlySeries.length - 1] ?? null;
  const previousMonth =
    data.monthlySeries.length >= 2 ? data.monthlySeries[data.monthlySeries.length - 2] : null;
  const newTenantsThisMonth = data.newTenantsMonth ?? latestMonth?.new_tenants ?? 0;
  const newTenantsPrevMonth = previousMonth?.new_tenants ?? 0;
  const newTenants7d = data.newTenants7d ?? 0;
  const newTenants30d = data.newTenants30d ?? 0;
  const expiredSubscriptions = data.expiredSubscriptions ?? 0;
  const cancelledSubscriptions = data.cancelledSubscriptions ?? 0;
  const pendingOnboardingRecent = data.recentTenants.filter((t) => !t.onboarding_completed).length;

  const segmentBreakdown = data.segmentBreakdown ?? [];
  const registeredSegments = getRegisteredSegmentDescriptors(
    segmentBreakdown.map((item) => item.segment),
  );
  const globalTenantsSum = Math.max(
    1,
    segmentBreakdown.reduce((acc, item) => acc + item.totalTenants, 0) || data.totalTenants,
  );
  const activeSegmentDescriptor =
    segmentFilter === 'all' ? null : getSegmentDescriptor(segmentFilter);

  const inspectedMonth =
    data.monthlySeries.find((m) => m.month_key === activeMonthKey) ?? latestMonth;

  const maxTenantsBar = Math.max(1, ...data.monthlySeries.map((m) => m.new_tenants));
  const maxPaidBar = Math.max(1, ...data.monthlySeries.map((m) => m.new_paid));
  const maxRevenueBar = Math.max(
    1,
    ...data.monthlySeries.map((m) => m.subscription_revenue_cents ?? 0),
  );
  const maxSalesBar = Math.max(1, ...data.monthlySeries.map((m) => m.sales_count));

  const attentionItems: {
    id: string;
    label: string;
    detail: string;
    countLabel: string;
    tone: 'danger' | 'warning' | 'neutral';
    moduleId: AdminModuleId;
  }[] = [
    {
      id: 'tickets',
      label: 'Chamados em aberto',
      detail: 'Aguardando atendimento ou acompanhamento da equipe',
      countLabel: String(data.openTicketsCount),
      tone: data.openTicketsCount > 0 ? 'warning' : 'neutral',
      moduleId: 'support',
    },
    {
      id: 'past_due',
      label: 'Assinaturas em carência / atraso',
      detail: 'Tenants próximos do bloqueio automático por cobrança',
      countLabel: String(data.pastDue),
      tone: data.pastDue > 0 ? 'warning' : 'neutral',
      moduleId: 'plans',
    },
    {
      id: 'expired_cancelled',
      label: 'Assinaturas expiradas / canceladas',
      detail: `${expiredSubscriptions} expiradas · ${cancelledSubscriptions} canceladas`,
      countLabel: String(expiredSubscriptions + cancelledSubscriptions),
      tone: expiredSubscriptions + cancelledSubscriptions > 0 ? 'danger' : 'neutral',
      moduleId: 'plans',
    },
    {
      id: 'webhooks',
      label: 'Webhooks com falha',
      detail: 'Eventos de cobrança que exigem inspeção técnica',
      countLabel: String(data.webhookFailedCount),
      tone: data.webhookFailedCount > 0 ? 'danger' : 'neutral',
      moduleId: 'monitoring',
    },
    {
      id: 'onboarding',
      label: 'Onboarding pendente (recentes)',
      detail: 'Novas lojas que ainda não concluíram configuração inicial',
      countLabel: String(pendingOnboardingRecent),
      tone: pendingOnboardingRecent > 0 ? 'warning' : 'neutral',
      moduleId: 'establishments',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header + Global Segment Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold text-slate-900">Visão Geral da Plataforma</h1>
            {activeSegmentDescriptor && (
              <SegmentIndicator segment={activeSegmentDescriptor.id} />
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {activeSegmentDescriptor
              ? `Indicadores filtrados para o segmento ${activeSegmentDescriptor.label} (dados reais do PostgreSQL Supabase).`
              : 'Indicadores consolidados multi-segmento em tempo real do PostgreSQL Supabase (MGW Gestão & Cardápio Digital).'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {onSegmentFilterChange && (
            <div
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 text-xs"
              role="group"
              aria-label="Filtrar indicadores por segmento"
            >
              <button
                type="button"
                onClick={() => onSegmentFilterChange('all')}
                className={`rounded-md px-2.5 py-1 font-medium cursor-pointer whitespace-nowrap transition-colors ${
                  segmentFilter === 'all'
                    ? 'bg-[#F5B731] text-slate-900'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Todos ({data.lanchoneteTenants !== undefined && data.adegaTenants !== undefined ? data.lanchoneteTenants + data.adegaTenants : data.totalTenants})
              </button>
              {registeredSegments.map((seg) => {
                const segSummary = segmentBreakdown.find((b) => b.segment === seg.id);
                const countLabel =
                  segSummary?.totalTenants ??
                  (seg.id === 'lanchonete'
                    ? data.lanchoneteTenants
                    : seg.id === 'adega'
                      ? data.adegaTenants
                      : undefined);
                return (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => onSegmentFilterChange(seg.id)}
                    className={`rounded-md px-2.5 py-1 font-medium cursor-pointer whitespace-nowrap transition-colors ${
                      segmentFilter === seg.id
                        ? 'bg-[#F5B731] text-slate-900'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {seg.pluralLabel}
                    {countLabel !== undefined ? ` (${countLabel})` : ''}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500 tabular-nums">
            <span>
              Vendas 30d: <strong className="text-slate-900">{data.salesCount30d}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Pedidos online 30d: <strong className="text-slate-900">{data.onlineOrdersCount30d}</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('establishments')}
          className="group text-left rounded-xl border border-slate-200 bg-white p-4 hover:border-amber-400 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Estabelecimentos</span>
            <Building2 className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">{data.totalTenants}</p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums flex items-center justify-between">
            <span>
              {data.activeTenants} ativos · {data.suspendedTenants} suspensos
              {archivedTenants > 0 ? ` · ${archivedTenants} arq.` : ''}
            </span>
            <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 group-hover:text-amber-700 transition-colors" />
          </p>
          <p className="mt-1.5 text-[11px] font-mono text-slate-600 tabular-nums">
            {data.lanchoneteTenants ?? 0} lanchonetes · {data.adegaTenants ?? 0} adegas
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('plans')}
          className="group text-left rounded-xl border border-slate-200 bg-white p-4 hover:border-amber-400 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Receita Recorrente (MRR)</span>
            <TrendingUp className="h-4 w-4 text-emerald-700" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums font-mono">
            {formatCurrencyCents(data.mrrCents)}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums flex items-center justify-between">
            <span>Recebido no mês: {formatCurrencyCents(data.approvedMonthCents ?? 0)}</span>
            <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 group-hover:text-amber-700 transition-colors" />
          </p>
          <p className="mt-1.5 text-[11px] text-slate-500">
            Exclusivo de assinaturas da plataforma
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('plans')}
          className="group text-left rounded-xl border border-slate-200 bg-white p-4 hover:border-amber-400 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Assinaturas &amp; Trials</span>
            <CreditCard className="h-4 w-4 text-sky-700" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {data.paidActive}{' '}
            <span className="text-xs font-normal text-slate-500">ativas</span>
            <span className="mx-1.5 text-slate-300">/</span>
            <span className="text-amber-700">{data.trialActive}</span>{' '}
            <span className="text-xs font-normal text-slate-500">trial</span>
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums flex items-center justify-between">
            <span>
              {expiredSubscriptions} exp. · {cancelledSubscriptions} canc. · {data.founderTenants} fund.
            </span>
            <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 group-hover:text-amber-700 transition-colors" />
          </p>
        </button>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Novos Cadastros</span>
            <UserPlus className="h-4 w-4 text-emerald-700" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {newTenantsThisMonth}
            <span className="ml-1.5 text-xs font-normal text-slate-500">no mês</span>
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums font-mono">
            7d: {newTenants7d} · 30d: {newTenants30d} · ant.: {newTenantsPrevMonth}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('clients')}
          className="group text-left rounded-xl border border-slate-200 bg-white p-4 hover:border-amber-400 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Contas &amp; Operação (30d)</span>
            <Users className="h-4 w-4 text-sky-700" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">{data.totalClients}</p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums flex items-center justify-between">
            <span>
              {data.salesCount30d + data.onlineOrdersCount30d} mov. · {data.openTicketsCount} chamados
            </span>
            <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 group-hover:text-amber-700 transition-colors" />
          </p>
        </button>
      </div>

      {/* Pending Integration Alert */}
      {(data.webhookFailedCount > 0 || data.pendingPaymentsCount > 0 || data.approvedPaymentsCents === 0) && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-slate-600">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              Cobrança automática Mercado Pago pendente de ativação no backend. Recebimentos aprovados
              registrados: <strong className="font-mono text-slate-900">{formatCurrencyCents(data.approvedPaymentsCents)}</strong>{' '}
              ({data.pendingPaymentsCount} pendentes · {data.failedPaymentsCount} recusas).
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('finance')}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Ver Financeiro
          </button>
        </div>
      )}

      {/* Segment Breakdown & Comparison */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Layers className="h-4 w-4 text-amber-600" />
              <span>Comparativo por Segmento</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Distribuição, novos cadastros, assinaturas e receita recorrente da plataforma entre segmentos.
            </p>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-slate-500 font-mono tabular-nums">
            <span>Total global: {globalTenantsSum} lojas</span>
          </div>
        </div>

        {/* Distribution bar */}
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/60 space-y-2">
          <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden flex">
            {segmentBreakdown.map((segItem) => {
              const descriptor = getSegmentDescriptor(segItem.segment);
              const pct = Math.round((segItem.totalTenants / globalTenantsSum) * 100);
              if (segItem.totalTenants <= 0) return null;
              return (
                <div
                  key={segItem.segment}
                  className={`${descriptor.chartBarClass} h-full transition-all`}
                  style={{ width: `${Math.max(4, pct)}%` }}
                  title={`${descriptor.pluralLabel}: ${segItem.totalTenants} (${pct}%)`}
                />
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600">
            {segmentBreakdown.map((segItem) => {
              const descriptor = getSegmentDescriptor(segItem.segment);
              const pct =
                globalTenantsSum > 0
                  ? Math.round((segItem.totalTenants / globalTenantsSum) * 100)
                  : 0;
              return (
                <span key={segItem.segment} className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                  <span className={`h-2.5 w-2.5 rounded-xs ${descriptor.accentDotClass}`} />
                  <span>
                    {descriptor.pluralLabel}: <strong className="text-slate-900">{segItem.totalTenants}</strong> ({pct}%)
                  </span>
                </span>
              );
            })}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 font-medium">Segmento</th>
                <th className="px-4 py-2.5 font-medium text-right">Lojas</th>
                <th className="px-4 py-2.5 font-medium text-right">Ativas</th>
                <th className="px-4 py-2.5 font-medium text-right">Novas (Mês / 30d)</th>
                <th className="px-4 py-2.5 font-medium text-right">Em Trial</th>
                <th className="px-4 py-2.5 font-medium text-right">Pagas Ativas</th>
                <th className="px-4 py-2.5 font-medium text-right">Expiradas</th>
                <th className="px-4 py-2.5 font-medium text-right">Canceladas</th>
                <th className="px-4 py-2.5 font-medium text-right">MRR Plataforma</th>
                <th className="px-4 py-2.5 font-medium text-right">Receita Mês</th>
                <th className="px-4 py-2.5 font-medium text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {segmentBreakdown.map((segItem) => {
                const isSelectedSegment = segmentFilter === segItem.segment;
                return (
                  <tr
                    key={segItem.segment}
                    className={isSelectedSegment ? 'bg-amber-50/70' : 'hover:bg-slate-50'}
                  >
                    <td className="px-4 py-2.5">
                      <SegmentIndicator segment={segItem.segment} plural />
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                      {segItem.totalTenants}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-emerald-700 tabular-nums">
                      {segItem.activeTenants}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                      {segItem.newTenantsMonth} / {segItem.newTenants30d}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-amber-700 tabular-nums">
                      {segItem.trialActive}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-emerald-700 tabular-nums">
                      {segItem.paidActive}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-rose-700 tabular-nums">
                      {segItem.expiredSubscriptions}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-rose-700 tabular-nums">
                      {segItem.cancelledSubscriptions}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                      {formatCurrencyCents(segItem.mrrCents)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                      {formatCurrencyCents(segItem.approvedMonthCents)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        {onSegmentFilterChange && (
                          <button
                            type="button"
                            onClick={() =>
                              onSegmentFilterChange(isSelectedSegment ? 'all' : segItem.segment)
                            }
                            className="text-[11px] font-medium text-amber-700 hover:underline cursor-pointer"
                          >
                            {isSelectedSegment ? 'Mostrar todos' : 'Filtrar painel'}
                          </button>
                        )}
                        {onOpenEstablishmentsBySegment && (
                          <button
                            type="button"
                            onClick={() => onOpenEstablishmentsBySegment(segItem.segment)}
                            className="inline-flex items-center gap-0.5 text-[11px] font-medium text-slate-700 hover:text-amber-700 cursor-pointer"
                          >
                            <span>Listar</span>
                            <ArrowUpRight className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Monthly Evolution + Operational Attention Center */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="xl:col-span-2 rounded-xl border border-slate-200 bg-white p-5 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-200">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Evolução Mensal (Últimos 6 Meses)</h2>
              <p className="text-xs text-slate-500">
                Novos cadastros, assinaturas pagas, receita de assinaturas da plataforma e volume de vendas
              </p>
            </div>

            <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 text-[11px] self-start">
              {[
                { id: 'all', label: 'Conjunto' },
                { id: 'tenants', label: 'Tenants' },
                { id: 'paid', label: 'Pagas' },
                { id: 'revenue', label: 'Receita Assinaturas' },
                { id: 'sales', label: 'Vendas Tenants' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSeriesFilter(tab.id as SeriesFilter)}
                  className={`rounded-md px-2.5 py-1 font-medium cursor-pointer whitespace-nowrap transition-colors ${
                    seriesFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Interactive Readout Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600">
              {(seriesFilter === 'all' || seriesFilter === 'tenants') && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-[#F5B731]" /> Novos Tenants
                </span>
              )}
              {(seriesFilter === 'all' || seriesFilter === 'paid') && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" /> Novas Pagas
                </span>
              )}
              {(seriesFilter === 'all' || seriesFilter === 'revenue') && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-emerald-700" /> Receita Assinaturas
                </span>
              )}
              {(seriesFilter === 'all' || seriesFilter === 'sales') && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-xs bg-sky-500" /> Vendas (Operação)
                </span>
              )}
            </div>

            {inspectedMonth && (
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-700 tabular-nums">
                <span className="font-semibold text-slate-900">{inspectedMonth.label}:</span>
                <span className="text-amber-700">{inspectedMonth.new_tenants} lojas</span>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-700">{inspectedMonth.new_paid} pagas</span>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-800">
                  {formatCurrencyCents(inspectedMonth.subscription_revenue_cents ?? 0)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-sky-700">{inspectedMonth.sales_count} vendas</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-6 gap-3 items-end h-44 pt-2">
            {data.monthlySeries.map((point) => {
              const tenantPct = Math.max(8, Math.round((point.new_tenants / maxTenantsBar) * 100));
              const paidPct = Math.max(8, Math.round((point.new_paid / maxPaidBar) * 100));
              const revenueVal = point.subscription_revenue_cents ?? 0;
              const revenuePct = Math.max(8, Math.round((revenueVal / maxRevenueBar) * 100));
              const salesPct = Math.max(8, Math.round((point.sales_count / maxSalesBar) * 100));
              const isSelected = inspectedMonth?.month_key === point.month_key;
              return (
                <button
                  key={point.month_key}
                  type="button"
                  onMouseEnter={() => setActiveMonthKey(point.month_key)}
                  onFocus={() => setActiveMonthKey(point.month_key)}
                  onClick={() => setActiveMonthKey(point.month_key)}
                  className={`flex flex-col items-center gap-2 h-full justify-end rounded-lg p-1.5 transition-colors cursor-pointer ${
                    isSelected ? 'bg-amber-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-end gap-1.5 w-full justify-center h-32">
                    {(seriesFilter === 'all' || seriesFilter === 'tenants') && (
                      <div
                        className={`${seriesFilter === 'tenants' ? 'w-5' : 'w-2.5'} rounded-t bg-[#F5B731] transition-all`}
                        style={{ height: `${point.new_tenants === 0 ? 4 : tenantPct}%` }}
                        title={`${point.label}: ${point.new_tenants} novos estabelecimentos`}
                      />
                    )}
                    {(seriesFilter === 'all' || seriesFilter === 'paid') && (
                      <div
                        className={`${seriesFilter === 'paid' ? 'w-5' : 'w-2.5'} rounded-t bg-emerald-500 transition-all`}
                        style={{ height: `${point.new_paid === 0 ? 4 : paidPct}%` }}
                        title={`${point.label}: ${point.new_paid} assinaturas pagas`}
                      />
                    )}
                    {(seriesFilter === 'all' || seriesFilter === 'revenue') && (
                      <div
                        className={`${seriesFilter === 'revenue' ? 'w-5' : 'w-2.5'} rounded-t bg-emerald-700 transition-all`}
                        style={{ height: `${revenueVal === 0 ? 4 : revenuePct}%` }}
                        title={`${point.label}: ${formatCurrencyCents(revenueVal)} em assinaturas`}
                      />
                    )}
                    {(seriesFilter === 'all' || seriesFilter === 'sales') && (
                      <div
                        className={`${seriesFilter === 'sales' ? 'w-5' : 'w-2.5'} rounded-t bg-sky-500 transition-all`}
                        style={{ height: `${point.sales_count === 0 ? 4 : salesPct}%` }}
                        title={`${point.label}: ${point.sales_count} vendas`}
                      />
                    )}
                  </div>
                  <p className={`text-[11px] font-mono ${isSelected ? 'font-bold text-slate-900' : 'text-slate-500'}`}>
                    {point.label}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Exact numeric table for monthly figures */}
          <div className="overflow-x-auto border-t border-slate-200 pt-3">
            <table className="w-full text-left text-[11px]">
              <thead className="text-slate-500">
                <tr>
                  <th className="py-1.5 font-medium">Mês</th>
                  <th className="py-1.5 font-medium text-right">Lojas (Lanch. / Adega)</th>
                  <th className="py-1.5 font-medium text-right">Pagas</th>
                  <th className="py-1.5 font-medium text-right">Canc./Exp.</th>
                  <th className="py-1.5 font-medium text-right">Rec. Assinaturas (Lanch. / Adega)</th>
                  <th className="py-1.5 font-medium text-right">Vendas Op.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {data.monthlySeries.map((point) => (
                  <tr
                    key={point.month_key}
                    onMouseEnter={() => setActiveMonthKey(point.month_key)}
                    className={inspectedMonth?.month_key === point.month_key ? 'bg-amber-50/50' : ''}
                  >
                    <td className="py-1.5 text-slate-700 font-medium">{point.label}</td>
                    <td className="py-1.5 text-right font-semibold text-amber-700">
                      {point.new_tenants}{' '}
                      <span className="font-normal text-slate-500">
                        ({point.new_lanchonete ?? 0}/{point.new_adega ?? 0})
                      </span>
                    </td>
                    <td className="py-1.5 text-right text-emerald-700">{point.new_paid}</td>
                    <td className="py-1.5 text-right text-rose-700">
                      {point.cancellations_count ?? 0}
                    </td>
                    <td className="py-1.5 text-right text-emerald-800">
                      {formatCurrencyCents(point.subscription_revenue_cents ?? 0)}{' '}
                      <span className="text-[10px] text-slate-500">
                        ({formatCurrencyCents(point.revenue_lanchonete_cents ?? 0)} /{' '}
                        {formatCurrencyCents(point.revenue_adega_cents ?? 0)})
                      </span>
                    </td>
                    <td className="py-1.5 text-right text-sky-700">{point.sales_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right Breakdown: Subscriptions + Actionable Operational Attention */}
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">Assinaturas &amp; Testes</h2>
                <CreditCard className="h-4 w-4 text-slate-500" />
              </div>
              <div className="pt-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Assinaturas Ativas (Pagantes)</span>
                  <span className="font-mono font-semibold text-emerald-700 tabular-nums">{data.paidActive}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Em Período de Teste (Trial)</span>
                  <span className="font-mono font-semibold text-amber-700 tabular-nums">{data.trialActive}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Fundadores / Isentos</span>
                  <span className="font-mono font-semibold text-amber-700 tabular-nums">{data.founderTenants}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Carência / Atraso</span>
                  <span className="font-mono text-amber-800 tabular-nums">{data.pastDue}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Assinaturas Expiradas</span>
                  <span className="font-mono text-rose-700 tabular-nums">{expiredSubscriptions}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Assinaturas Canceladas</span>
                  <span className="font-mono text-rose-700 tabular-nums">{cancelledSubscriptions}</span>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-slate-200">
                  <span className="text-slate-600">Retenção Ativa (6 meses)</span>
                  <span className="font-mono text-slate-700 tabular-nums">{data.retentionActive}</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('plans')}
              className="mt-4 w-full rounded-lg border border-slate-200 bg-white py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Gerenciar Planos e Assinaturas
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Central de Atenção</h2>
              <LifeBuoy className="h-4 w-4 text-slate-500" />
            </div>
            <div className="divide-y divide-slate-100">
              {attentionItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.moduleId)}
                  className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 rounded-md px-1.5 -mx-1.5 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-800 truncate">{item.label}</p>
                    <p className="text-[11px] text-slate-500 truncate">{item.detail}</p>
                  </div>
                  <span
                    className={`font-mono text-xs font-bold tabular-nums shrink-0 ${
                      item.tone === 'danger'
                        ? 'text-rose-700'
                        : item.tone === 'warning'
                          ? 'text-amber-700'
                          : 'text-slate-600'
                    }`}
                  >
                    {item.countLabel}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Recent Establishments */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Novos Estabelecimentos Recentes</h2>
            <p className="text-xs text-slate-500">
              Últimos tenants provisionados na plataforma · clique em uma loja para inspecionar
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('establishments')}
            className="text-xs font-semibold text-amber-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Gerenciar todos
          </button>
        </div>

        {data.recentTenants.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Nenhum estabelecimento registrado para este filtro até o momento.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Estabelecimento</th>
                  <th className="px-4 py-2.5 font-medium">Segmento</th>
                  <th className="px-4 py-2.5 font-medium">Responsável</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Plano / Assinatura</th>
                  <th className="px-4 py-2.5 font-medium">Onboarding</th>
                  <th className="px-4 py-2.5 font-medium text-right">Criado em</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recentTenants.map((tenant) => (
                  <tr
                    key={tenant.id}
                    onClick={() => {
                      if (onInspectEstablishment) {
                        onInspectEstablishment(tenant.id);
                      } else {
                        onNavigate('establishments');
                      }
                    }}
                    className="hover:bg-amber-50/50 transition-colors cursor-pointer"
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">
                        {tenant.name}
                        {tenant.is_founder && (
                          <span className="ml-2 text-[11px] font-mono font-semibold text-amber-700">· Fundador</span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">{tenant.slug}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <SegmentIndicator segment={tenant.business_segment} />
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">
                      <div className="truncate max-w-[180px]">{tenant.owner_name || '—'}</div>
                      <div className="font-mono text-[11px] text-slate-500 truncate max-w-[180px]">
                        {tenant.owner_email || '—'}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusIndicator status={tenant.status} />
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">
                      <span className="font-mono">{tenant.plan_code ?? '—'}</span>
                      <span className="text-slate-500"> · </span>
                      <StatusIndicator status={tenant.subscription_status} />
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusIndicator
                        status={tenant.onboarding_completed ? 'active' : 'pending'}
                        labelOverride={tenant.onboarding_completed ? 'Concluído' : 'Pendente'}
                      />
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-500 tabular-nums">
                      {formatDateBr(tenant.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
