import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowUpRight,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Globe,
  LifeBuoy,
  Lock,
  PauseCircle,
  PlayCircle,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  UserCheck,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { PendingIntegrationBanner } from '../components/PendingIntegrationBanner';
import { ReasonConfirmModal } from '../components/ReasonConfirmModal';
import { SegmentIndicator } from '../components/SegmentIndicator';
import { StatusIndicator } from '../components/StatusIndicator';
import {
  fetchEstablishmentDetail,
  fetchEstablishmentMembers,
  fetchEstablishments,
  fetchTenantDeletionRequest,
  cancelTenantDeletion,
  purgeTenantAfterRetention,
  isPendingMigrationError,
  manageSubscription,
  manageSubscriptionExpiry,
  requestTenantDeletion,
  setEstablishmentStatus,
  setMemberActiveStatus,
  type EstablishmentMemberDetail,
  type TenantDeletionRequestRecord,
} from '../services/adminApi';
import {
  computeCreatedDateRange,
  filterEstablishments,
  resolveNextRenewalAt,
  type EstablishmentCreatedPeriodFilter,
  type EstablishmentMenuFilter,
  type EstablishmentOnboardingFilter,
  type EstablishmentSubscriptionFilter,
} from '../services/directoryFilters';
import { exportEstablishmentsToExcel } from '../services/exportReports';
import {
  canAccessModule,
  canManageSubscriptions,
  canMutateTenantsOrPlans,
  canReplySupportTickets,
  formatCurrencyCents,
  formatDateBr,
  formatDateTimeBr,
} from '../services/rbac';
import {
  getRegisteredSegmentDescriptors,
  getSegmentDescriptor,
} from '../services/segmentRegistry';
import type {
  AdminModuleId,
  EstablishmentDetailResponse,
  EstablishmentRecord,
  PlatformRole,
} from '../types/admin';

interface EstablishmentsViewProps {
  role: PlatformRole;
  mfaVerified: boolean;
  onRequestMfa: () => void;
  refreshTrigger: number;
  focusedTenantId?: string | null;
  onFocusedTenantConsumed?: () => void;
  focusedSegmentFilter?: string | null;
  onFocusedSegmentConsumed?: () => void;
  onNavigate?: (moduleId: AdminModuleId) => void;
  onOpenTicketForTenant?: (tenantId: string) => void;
}

const PAGE_SIZE = 50;

export function EstablishmentsView({
  role,
  mfaVerified,
  onRequestMfa,
  refreshTrigger,
  focusedTenantId,
  onFocusedTenantConsumed,
  focusedSegmentFilter,
  onFocusedSegmentConsumed,
  onNavigate,
  onOpenTicketForTenant,
}: EstablishmentsViewProps) {
  const [search, setSearch] = useState('');
  const [segmentFilter, setSegmentFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [subscriptionFilter, setSubscriptionFilter] =
    useState<EstablishmentSubscriptionFilter>('all');
  const [createdPeriodFilter, setCreatedPeriodFilter] =
    useState<EstablishmentCreatedPeriodFilter>('all');
  const [customFromDate, setCustomFromDate] = useState('');
  const [customToDate, setCustomToDate] = useState('');
  const [menuFilter, setMenuFilter] = useState<EstablishmentMenuFilter>('all');
  const [onboardingFilter, setOnboardingFilter] =
    useState<EstablishmentOnboardingFilter>('all');
  const [page, setPage] = useState(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [items, setItems] = useState<EstablishmentRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [selectedTenant, setSelectedTenant] = useState<EstablishmentRecord | null>(null);

  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [members, setMembers] = useState<EstablishmentMemberDetail[]>([]);
  const [membersTruncated, setMembersTruncated] = useState(false);
  const [tenantDetail, setTenantDetail] = useState<EstablishmentDetailResponse | null>(null);
  const [copiedSlug, setCopiedSlug] = useState(false);
  const [deletionRequest, setDeletionRequest] = useState<TenantDeletionRequestRecord | null>(null);
  const [purgePhrase, setPurgePhrase] = useState('');
  const [pendingDeletionCancel, setPendingDeletionCancel] = useState<TenantDeletionRequestRecord | null>(null);
  const [pendingTenantPurge, setPendingTenantPurge] = useState<TenantDeletionRequestRecord | null>(null);

  const [pendingDeletionAction, setPendingDeletionAction] = useState<EstablishmentRecord | null>(null);

  const [pendingStatusAction, setPendingStatusAction] = useState<{
    tenant: EstablishmentRecord;
    nextStatus: 'active' | 'suspended' | 'archived';
  } | null>(null);

  const [pendingMemberAction, setPendingMemberAction] = useState<{
    member: EstablishmentMemberDetail;
    nextActive: boolean;
  } | null>(null);

  const [pendingSubAction, setPendingSubAction] = useState<{
    tenant: EstablishmentRecord;
    action:
      | 'extend_trial'
      | 'grant_exempt'
      | 'revoke_exempt'
      | 'activate_manual'
      | 'suspend_nonpayment'
      | 'reactivate_tenant';
    title: string;
    description: string;
    tone: 'warning' | 'danger' | 'accent';
  } | null>(null);

  const [expiryEditor, setExpiryEditor] = useState<{
    tenant: EstablishmentRecord;
    mode: 'extend' | 'set' | 'expire';
    duration: string;
    unit: 'days' | 'months' | 'years';
    expiresAt: string;
    reason: string;
  } | null>(null);
  const [savingExpiry, setSavingExpiry] = useState(false);
  const [expiryModalError, setExpiryModalError] = useState<string | null>(null);

  const createdRange = useMemo(
    () => computeCreatedDateRange(createdPeriodFilter, customFromDate, customToDate),
    [createdPeriodFilter, customFromDate, customToDate],
  );

  useEffect(() => {
    if (!focusedSegmentFilter) return;
    setSegmentFilter(focusedSegmentFilter);
    setPage(0);
    onFocusedSegmentConsumed?.();
  }, [focusedSegmentFilter, onFocusedSegmentConsumed]);

  const loadData = async (
    q = search,
    s = statusFilter,
    seg = segmentFilter,
    sub = subscriptionFilter,
    range = createdRange,
    targetPage = page,
  ) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchEstablishments(q, s, PAGE_SIZE, targetPage * PAGE_SIZE, {
        segment: seg,
        subscriptionStatus: sub,
        createdFrom: range.fromIso,
        createdTo: range.toIso,
      });
      setItems(res.items);
      setTotal(res.total);
      setSelectedTenant((prev) => {
        if (focusedTenantId) {
          const match = res.items.find((t) => t.id === focusedTenantId);
          if (match) return match;
        }
        if (!prev) return res.items[0] ?? null;
        return res.items.find((t) => t.id === prev.id) ?? (res.items[0] ?? null);
      });
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData(
      search,
      statusFilter,
      segmentFilter,
      subscriptionFilter,
      createdRange,
      page,
    );
  }, [refreshTrigger, statusFilter, segmentFilter, subscriptionFilter, createdRange, page]);

  useEffect(() => {
    if (!focusedTenantId) return;
    const match = items.find((t) => t.id === focusedTenantId);
    if (match) {
      setSelectedTenant(match);
      onFocusedTenantConsumed?.();
      return;
    }

    let active = true;
    fetchEstablishmentDetail(focusedTenantId)
      .then((detail) => {
        if (!active || !detail) return;
        setSelectedTenant(detail.establishment);
        setTenantDetail(detail);
        onFocusedTenantConsumed?.();
      })
      .catch(() => {
        /* fallback caso tenant nao esteja acessivel */
      });

    return () => {
      active = false;
    };
  }, [focusedTenantId, items, onFocusedTenantConsumed]);

  useEffect(() => {
    if (!selectedTenant) {
      setMembers([]);
      setMembersTruncated(false);
      setTenantDetail(null);
      return;
    }

    let active = true;
    setMembersLoading(true);
    setMembersError(null);

    Promise.all([
      fetchEstablishmentMembers(selectedTenant.id),
      fetchEstablishmentDetail(selectedTenant.id).catch(() => null),
    ])
      .then(([membersRes, detailRes]) => {
        if (!active) return;
        setMembers(membersRes.members);
        setMembersTruncated(membersRes.truncated);
        setTenantDetail(detailRes);
      })
      .catch((err) => {
        if (!active) return;
        setMembersError(err instanceof Error ? err.message : 'Erro ao consultar membros.');
      })
      .finally(() => {
        if (active) setMembersLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedTenant?.id, refreshTrigger]);

  const registeredSegments = useMemo(
    () => getRegisteredSegmentDescriptors(items.map((item) => item.business_segment)),
    [items],
  );

  const visibleItems = useMemo(
    () =>
      filterEstablishments(items, {
        segmentFilter,
        statusFilter,
        subscriptionFilter,
        menuFilter,
        onboardingFilter,
        createdFrom: createdRange.fromIso,
        createdTo: createdRange.toIso,
        searchQuery: search,
      }),
    [
      items,
      segmentFilter,
      statusFilter,
      subscriptionFilter,
      menuFilter,
      onboardingFilter,
      createdRange,
      search,
    ],
  );

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const canMutate = canMutateTenantsOrPlans(role);
  const canEditSubs = canManageSubscriptions(role);

  const detailTenant = tenantDetail?.establishment ?? selectedTenant;
  const detailSegmentDescriptor = detailTenant
    ? getSegmentDescriptor(detailTenant.business_segment)
    : null;
  const detailNextRenewal = detailTenant ? resolveNextRenewalAt(detailTenant) : null;

  if (error && isPendingMigrationError(error)) {
    return (
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Estabelecimentos (Tenants)</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Controle multi-segmento, responsáveis, assinaturas e cardápio digital.
          </p>
        </div>
        <PendingIntegrationBanner
          moduleName="Gestão de Estabelecimentos"
          requiredRpc="admin_list_establishments()"
          detail={error instanceof Error ? error.message : String(error)}
          onRetry={() =>
            void loadData(
              search,
              statusFilter,
              segmentFilter,
              subscriptionFilter,
              createdRange,
              page,
            )
          }
        />
      </div>
    );
  }

  const handleCopyMenuSlug = async (slug: string) => {
    try {
      await navigator.clipboard.writeText(`/cardapio/${slug}`);
      setCopiedSlug(true);
      setTimeout(() => setCopiedSlug(false), 1800);
    } catch {
      setCopiedSlug(false);
    }
  };

  const refreshSelectedDetail = async (tenantId: string) => {
    const detail = await fetchEstablishmentDetail(tenantId).catch(() => null);
    if (detail) {
      setTenantDetail(detail);
      setSelectedTenant(detail.establishment);
    }
  };

  useEffect(() => {
    if (!selectedTenant?.id) {
      setDeletionRequest(null);
      return;
    }
    let active = true;
    fetchTenantDeletionRequest(selectedTenant.id)
      .then((request) => { if (active) setDeletionRequest(request); })
      .catch(() => { if (active) setDeletionRequest(null); });
    return () => { active = false; };
  }, [selectedTenant?.id]);

  const hasActiveFilters =
    statusFilter !== 'all' ||
    segmentFilter !== 'all' ||
    subscriptionFilter !== 'all' ||
    createdPeriodFilter !== 'all' ||
    menuFilter !== 'all' ||
    onboardingFilter !== 'all' ||
    search.trim() !== '';

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Estabelecimentos (Tenants)</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Gestão multi-segmento de lojas, responsáveis, assinaturas, trials e cardápio digital (
            {total} registros totais · {visibleItems.length} visíveis).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(0);
              void loadData(
                search,
                statusFilter,
                segmentFilter,
                subscriptionFilter,
                createdRange,
                0,
              );
            }}
            className="flex items-center gap-2"
          >
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Nome, responsável, e-mail ou slug..."
                className="w-64 rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
              />
            </div>
            <button
              type="submit"
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              Buscar
            </button>
          </form>

          <button
            type="button"
            onClick={() => exportEstablishmentsToExcel(visibleItems)}
            disabled={visibleItems.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Exportar Excel</span>
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Segment Filter */}
            <div
              className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs"
              role="group"
              aria-label="Filtrar estabelecimentos por segmento"
            >
              <button
                type="button"
                onClick={() => {
                  setPage(0);
                  setSegmentFilter('all');
                }}
                className={`rounded px-2.5 py-1 font-medium cursor-pointer whitespace-nowrap ${
                  segmentFilter === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Todos segmentos
              </button>
              {registeredSegments.map((seg) => (
                <button
                  key={seg.id}
                  type="button"
                  onClick={() => {
                    setPage(0);
                    setSegmentFilter(seg.id);
                  }}
                  className={`rounded px-2.5 py-1 font-medium cursor-pointer whitespace-nowrap ${
                    segmentFilter === seg.id
                      ? 'bg-[#F5B731] text-slate-900'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {seg.label}
                </button>
              ))}
            </div>

            {/* Account Status Filter */}
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
              {[
                { id: 'all', label: 'Todas contas' },
                { id: 'active', label: 'Ativas' },
                { id: 'suspended', label: 'Suspensas' },
                { id: 'archived', label: 'Arquivadas' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setPage(0);
                    setStatusFilter(tab.id);
                  }}
                  className={`rounded px-2.5 py-1 font-medium cursor-pointer whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-[#F5B731] text-slate-900'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <select
              value={subscriptionFilter}
              onChange={(e) => {
                setPage(0);
                setSubscriptionFilter(e.target.value as EstablishmentSubscriptionFilter);
              }}
              aria-label="Filtrar por situação da assinatura"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
            >
              <option value="all">Assinatura: Todas</option>
              <option value="trialing">Em Trial</option>
              <option value="paid">Ativas / Pagas</option>
              <option value="exempt">Fundadores / Isentas</option>
              <option value="past_due">Pendente / Carência</option>
              <option value="expired">Expiradas</option>
              <option value="cancelled">Canceladas</option>
              <option value="suspended">Suspensas</option>
              <option value="blocked">Bloqueadas (Geral)</option>
            </select>

            <select
              value={createdPeriodFilter}
              onChange={(e) => {
                setPage(0);
                setCreatedPeriodFilter(e.target.value as EstablishmentCreatedPeriodFilter);
              }}
              aria-label="Filtrar por período de cadastro"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
            >
              <option value="all">Cadastro: Todo período</option>
              <option value="7d">Últimos 7 dias</option>
              <option value="30d">Últimos 30 dias</option>
              <option value="month">Mês atual</option>
              <option value="90d">Últimos 90 dias</option>
              <option value="custom">Período personalizado</option>
            </select>

            <select
              value={menuFilter}
              onChange={(e) => setMenuFilter(e.target.value as EstablishmentMenuFilter)}
              aria-label="Filtrar por cardápio digital"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
            >
              <option value="all">Cardápio: Todos</option>
              <option value="published">Cardápio Publicado</option>
              <option value="unpublished">Cardápio Oculto</option>
            </select>

            <select
              value={onboardingFilter}
              onChange={(e) => setOnboardingFilter(e.target.value as EstablishmentOnboardingFilter)}
              aria-label="Filtrar por onboarding"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
            >
              <option value="all">Onboarding: Todos</option>
              <option value="completed">Concluído</option>
              <option value="pending">Pendente</option>
            </select>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setSegmentFilter('all');
                setStatusFilter('all');
                setSubscriptionFilter('all');
                setCreatedPeriodFilter('all');
                setCustomFromDate('');
                setCustomToDate('');
                setMenuFilter('all');
                setOnboardingFilter('all');
                setPage(0);
                void loadData('', 'all', 'all', 'all', { fromIso: null, toIso: null }, 0);
              }}
              className="text-xs font-medium text-amber-700 hover:underline cursor-pointer"
            >
              Limpar filtros
            </button>
          )}
        </div>

        {createdPeriodFilter === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200">
            <span className="text-slate-600 font-medium">Data de cadastro:</span>
            <label className="inline-flex items-center gap-1.5 text-slate-600">
              <span>De</span>
              <input
                type="date"
                value={customFromDate}
                onChange={(e) => {
                  setPage(0);
                  setCustomFromDate(e.target.value);
                }}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 text-slate-600">
              <span>Até</span>
              <input
                type="date"
                value={customToDate}
                onChange={(e) => {
                  setPage(0);
                  setCustomToDate(e.target.value);
                }}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900"
              />
            </label>
          </div>
        )}
      </div>

      {Boolean(error) && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-xs text-rose-700">
          {error instanceof Error ? error.message : String(error)}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Table Column */}
        <div className="xl:col-span-2 rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between">
          {loading ? (
            <div className="p-6 space-y-3">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="h-11 rounded bg-slate-100 animate-pulse" />
              ))}
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Nenhum estabelecimento corresponde aos filtros atuais.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Estabelecimento &amp; Responsável</th>
                    <th className="px-4 py-2.5 font-medium">Segmento</th>
                    <th className="px-4 py-2.5 font-medium">Conta</th>
                    <th className="px-4 py-2.5 font-medium">Plano / Assinatura</th>
                    <th className="px-4 py-2.5 font-medium">Trial / Renovação</th>
                    <th className="px-4 py-2.5 font-medium text-right">Cadastro</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleItems.map((tenant) => {
                    const isSelected = selectedTenant?.id === tenant.id;
                    const nextRenewal = resolveNextRenewalAt(tenant);
                    return (
                      <tr
                        key={tenant.id}
                        onClick={() => setSelectedTenant(tenant)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-amber-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">
                            {tenant.name}
                            {tenant.is_founder_account && (
                              <span className="ml-2 font-mono text-[11px] font-semibold text-amber-700">
                                · Fundador
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-600 truncate max-w-[230px]">
                            {tenant.owner_name || 'Responsável não informado'}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 truncate max-w-[230px]">
                            {tenant.owner_email || 'Sem e-mail'} · {tenant.slug}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <SegmentIndicator segment={tenant.business_segment} />
                        </td>
                        <td className="px-4 py-3">
                          <StatusIndicator status={tenant.status} />
                          <div className="mt-1">
                            <StatusIndicator
                              status={tenant.digital_menu_active ? 'active' : 'ignored'}
                              labelOverride={tenant.digital_menu_active ? 'Cardápio ativo' : 'Cardápio oculto'}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <StatusIndicator status={tenant.subscription_status} />
                          </div>
                          <div className="font-mono text-[11px] text-slate-600 tabular-nums mt-0.5">
                            {tenant.plan_code ?? '—'} · {formatCurrencyCents(tenant.plan_amount_cents)}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-600 tabular-nums">
                          {tenant.trial_ends_at ? (
                            <div className="space-y-0.5">
                              <div>
                                Trial: {formatDateBr(tenant.trial_starts_at || tenant.created_at)} →{' '}
                                <span className="text-amber-800">{formatDateBr(tenant.trial_ends_at)}</span>
                              </div>
                              {nextRenewal && (
                                <div className="text-emerald-700">
                                  Renova: {formatDateBr(nextRenewal)}
                                </div>
                              )}
                            </div>
                          ) : nextRenewal ? (
                            <div className="text-emerald-700">
                              Renova em {formatDateBr(nextRenewal)}
                            </div>
                          ) : tenant.current_period_end ? (
                            <div>Vigência: {formatDateBr(tenant.current_period_end)}</div>
                          ) : (
                            <span>—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-500 tabular-nums">
                          {formatDateBr(tenant.created_at)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {total > PAGE_SIZE && (
            <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
              <span className="font-mono tabular-nums">
                Página {page + 1} de {totalPages} · {total} registros
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page === 0 || loading}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>Anterior</span>
                </button>
                <button
                  type="button"
                  disabled={page + 1 >= totalPages || loading}
                  onClick={() => setPage((p) => p + 1)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                >
                  <span>Próxima</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Establishment Detail Inspector */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 h-fit space-y-5">
          {!detailTenant || !detailSegmentDescriptor ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Selecione um estabelecimento na tabela para inspecionar dados cadastrais, segmento,
              assinatura, uso da plataforma, pagamentos e equipe.
            </div>
          ) : (
            <>
              {/* Header & Protected Access Actions */}
              <div className="pb-3 border-b border-slate-200 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      <Building2 className="h-4 w-4 text-amber-600 shrink-0" />
                      <span className="truncate">{detailTenant.name}</span>
                    </h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <SegmentIndicator segment={detailTenant.business_segment} locked />
                      {detailTenant.is_founder_account && (
                        <span className="font-mono text-[10px] font-semibold text-amber-700">
                          Conta Fundadora
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-mono text-slate-500 break-all">
                      {detailTenant.slug} · {detailTenant.id}
                    </p>
                  </div>
                  <StatusIndicator status={detailTenant.status} />
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {canMutate && deletionRequest?.status !== 'retention' && (
                    <>
                      {detailTenant.status === 'active' ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPendingStatusAction({
                              tenant: detailTenant,
                              nextStatus: 'suspended',
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 px-2.5 py-1.5 text-[11px] font-medium text-rose-700 hover:bg-rose-500/15 cursor-pointer"
                        >
                          <PauseCircle className="h-3.5 w-3.5" />
                          <span>Suspender loja</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setPendingStatusAction({
                              tenant: detailTenant,
                              nextStatus: 'active',
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 px-2.5 py-1.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-500/15 cursor-pointer"
                        >
                          <PlayCircle className="h-3.5 w-3.5" />
                          <span>Reativar loja</span>
                        </button>
                      )}

                      {!detailTenant.is_founder_account && detailTenant.status !== 'archived' && (
                        <button
                          type="button"
                          onClick={() => setPendingDeletionAction(detailTenant)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
                        >
                          <ShieldAlert className="h-3.5 w-3.5" />
                          <span>Solicitar exclusão definitiva</span>
                        </button>
                      )}

                      {!detailTenant.is_founder_account &&
                        detailTenant.status !== 'archived' && (
                          <button
                            type="button"
                            onClick={() =>
                              setPendingStatusAction({
                                tenant: detailTenant,
                                nextStatus: 'archived',
                              })
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <Archive className="h-3.5 w-3.5" />
                            <span>Arquivar</span>
                          </button>
                        )}
                    </>
                  )}

                  {deletionRequest?.status === 'retention' && (
                    <div className="w-full rounded-xl border border-rose-200 bg-rose-50 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-bold text-rose-800">Exclusão em período de retenção</p>
                        <span className="text-[11px] text-rose-700">Até {new Date(deletionRequest.retentionUntil).toLocaleDateString('pt-BR')}</span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-rose-800">A loja está suspensa. Os dados serão preservados até o fim do prazo. Após essa data, a exclusão definitiva poderá ser executada com MFA AAL2.</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <button type="button" onClick={() => setPendingDeletionCancel(deletionRequest)} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">Cancelar solicitação</button>
                        <input value={purgePhrase} onChange={(e) => setPurgePhrase(e.target.value)} placeholder="EXCLUIR DEFINITIVAMENTE" className="min-h-8 min-w-0 flex-1 rounded-lg border border-rose-200 bg-white px-2 text-[11px] text-slate-800" aria-label="Confirmação da exclusão definitiva" />
                        <button type="button" disabled={purgePhrase.trim().toUpperCase() !== 'EXCLUIR DEFINITIVAMENTE' || new Date(deletionRequest.retentionUntil).getTime() > Date.now()} onClick={() => setPendingTenantPurge(deletionRequest)} className="rounded-lg bg-rose-700 px-3 py-1.5 text-[11px] font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">Excluir definitivamente</button>
                      </div>
                    </div>
                  )}

                  {canReplySupportTickets(role) && onOpenTicketForTenant && (
                    <button
                      type="button"
                      onClick={() => onOpenTicketForTenant(detailTenant.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <LifeBuoy className="h-3.5 w-3.5 text-amber-600" />
                      <span>Abrir chamado</span>
                    </button>
                  )}

                  {canAccessModule(role, 'plans') && onNavigate && (
                    <button
                      type="button"
                      onClick={() => onNavigate('plans')}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <span>Planos &amp; Assinaturas</span>
                      <ArrowUpRight className="h-3 w-3 text-slate-500" />
                    </button>
                  )}
                </div>
              </div>

              {/* Dados Cadastrais & Proteção de Segmento */}
              <div className="space-y-2 text-xs">
                <h3 className="font-semibold text-slate-800">Dados Cadastrais &amp; Segmento</h3>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-700 flex items-center gap-1.5">
                      <Lock className="h-3 w-3 text-slate-500" />
                      <span>Segmento (somente leitura)</span>
                    </span>
                    <SegmentIndicator segment={detailTenant.business_segment} locked />
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    {detailTenant.segment_lock_reason ||
                      detailSegmentDescriptor.segmentLockExplanation}
                  </p>
                </div>

                <div className="space-y-1.5 pt-1">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Responsável</span>
                    <span className="font-medium text-slate-800 truncate">
                      {detailTenant.owner_name || 'Não informado'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">E-mail cadastrado</span>
                    <span className="font-mono text-slate-800 truncate">
                      {detailTenant.owner_email || '—'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Data de criação</span>
                    <span className="font-mono text-slate-700 tabular-nums">
                      {formatDateTimeBr(detailTenant.created_at)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Fuso horário</span>
                    <span className="font-mono text-slate-800">
                      {detailTenant.timezone || 'America/Manaus'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Onboarding</span>
                    <StatusIndicator
                      status={detailTenant.onboarding_completed ? 'active' : 'pending'}
                      labelOverride={
                        detailTenant.onboarding_completed ? 'Concluído' : 'Pendente'
                      }
                    />
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Situação de acesso</span>
                    <StatusIndicator status={detailTenant.status} />
                  </div>
                  {tenantDetail && (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Chamados em aberto</span>
                      <span className="font-mono font-semibold text-amber-700 tabular-nums">
                        {tenantDetail.openTicketsCount}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Assinatura, Trial & Ações Diretas de Controle */}
              <div className="pt-3 border-t border-slate-200 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold text-slate-800">Assinatura, Trial &amp; Cobrança</h3>
                  <StatusIndicator status={detailTenant.subscription_status} />
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Plano contratado</span>
                    <span className="font-mono text-slate-800 tabular-nums">
                      {detailTenant.plan_code ?? '—'} ·{' '}
                      {formatCurrencyCents(detailTenant.plan_amount_cents)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Cobrança</span>
                    <span className="font-mono text-slate-700">
                      {detailTenant.billing_exempt || detailTenant.is_founder_account
                        ? 'Isenta / Fundador'
                        : 'Recorrente padrão'}
                    </span>
                  </div>
                  {(detailTenant.trial_starts_at || detailTenant.trial_ends_at) && (
                    <>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Início do trial</span>
                        <span className="font-mono text-slate-700 tabular-nums">
                          {formatDateTimeBr(
                            detailTenant.trial_starts_at || detailTenant.created_at,
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Término do trial</span>
                        <span className="font-mono text-amber-800 tabular-nums">
                          {formatDateTimeBr(detailTenant.trial_ends_at)}
                        </span>
                      </div>
                    </>
                  )}
                  {detailTenant.current_period_end && (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Vigência até</span>
                      <span className="font-mono text-slate-800 tabular-nums">
                        {formatDateTimeBr(detailTenant.current_period_end)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Próxima renovação</span>
                    <span className="font-mono text-emerald-700 tabular-nums">
                      {detailNextRenewal ? formatDateTimeBr(detailNextRenewal) : 'Não aplicável'}
                    </span>
                  </div>
                  {detailTenant.grace_until && (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Carência até</span>
                      <span className="font-mono text-amber-800 tabular-nums">
                        {formatDateTimeBr(detailTenant.grace_until)}
                      </span>
                    </div>
                  )}
                  {detailTenant.retention_ends_at && (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Retenção até</span>
                      <span className="font-mono text-rose-700 tabular-nums">
                        {formatDateTimeBr(detailTenant.retention_ends_at)}
                      </span>
                    </div>
                  )}
                  {detailTenant.cancelled_at && (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Cancelada em</span>
                      <span className="font-mono text-rose-700 tabular-nums">
                        {formatDateTimeBr(detailTenant.cancelled_at)}
                      </span>
                    </div>
                  )}
                </div>

                {canEditSubs && (
                  <div className="pt-1.5 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setExpiryModalError(null);
                        setExpiryEditor({
                          tenant: detailTenant,
                          mode: 'extend',
                          duration: '30',
                          unit: 'days',
                          expiresAt: '',
                          reason: '',
                        });
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100 cursor-pointer"
                    >
                      <CalendarClock className="h-3 w-3" />
                      <span>Estender / Alterar validade</span>
                    </button>

                    {!['active', 'authorized'].includes(
                      detailTenant.subscription_status ?? '',
                    ) &&
                      !detailTenant.is_founder_account && (
                        <button
                          type="button"
                          onClick={() =>
                            setPendingSubAction({
                              tenant: detailTenant,
                              action: 'activate_manual',
                              title: 'Ativar assinatura manualmente (30d)',
                              description: `Ativar "${detailTenant.name}" no valor vigente por 30 dias.`,
                              tone: 'accent',
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          <span>Ativar 30d</span>
                        </button>
                      )}

                    {canMutate && !detailTenant.billing_exempt && (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingSubAction({
                            tenant: detailTenant,
                            action: 'grant_exempt',
                            title: 'Conceder isenção administrativa',
                            description: `Marcar "${detailTenant.name}" como isento de cobrança recorrente.`,
                            tone: 'warning',
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        <ShieldCheck className="h-3 w-3 text-emerald-700" />
                        <span>Isentar</span>
                      </button>
                    )}

                    {canMutate &&
                      detailTenant.billing_exempt &&
                      !detailTenant.is_founder_account && (
                        <button
                          type="button"
                          onClick={() =>
                            setPendingSubAction({
                              tenant: detailTenant,
                              action: 'revoke_exempt',
                              title: 'Revogar isenção administrativa',
                              description: `Remover isenção de "${detailTenant.name}" e retornar à cobrança padrão.`,
                              tone: 'warning',
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          <ShieldOff className="h-3 w-3 text-amber-700" />
                          <span>Revogar isenção</span>
                        </button>
                      )}

                    {detailTenant.subscription_status === 'suspended' && (
                      <button
                        type="button"
                        onClick={() =>
                          setPendingSubAction({
                            tenant: detailTenant,
                            action: 'reactivate_tenant',
                            title: 'Reativar assinatura e acesso',
                            description: `Reativar "${detailTenant.name}" se houver cobertura vigente.`,
                            tone: 'accent',
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-sky-800 hover:bg-sky-100 cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Reativar assinatura</span>
                      </button>
                    )}

                    {!detailTenant.is_founder_account &&
                      !['expired', 'suspended', 'exempt'].includes(
                        detailTenant.subscription_status ?? '',
                      ) && (
                        <button
                          type="button"
                          onClick={() => {
                            setExpiryModalError(null);
                            setExpiryEditor({
                              tenant: detailTenant,
                              mode: 'expire',
                              duration: '1',
                              unit: 'days',
                              expiresAt: '',
                              reason: '',
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-800 hover:bg-rose-100 cursor-pointer"
                        >
                          <ShieldAlert className="h-3 w-3" />
                          <span>Expirar agora</span>
                        </button>
                      )}
                  </div>
                )}
              </div>

              {/* Utilização da Plataforma (Adaptada ao Segmento) */}
              <div className="pt-3 border-t border-slate-200 space-y-2 text-xs">
                <h3 className="font-semibold text-slate-800">
                  Utilização da Plataforma ({detailSegmentDescriptor.label})
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2">
                    <p className="text-[11px] text-slate-500">Membros ativos</p>
                    <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                      {detailTenant.active_members_count}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2">
                    <p className="text-[11px] text-slate-500">Produtos / Combos</p>
                    <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                      {detailTenant.products_count} / {detailTenant.combos_count ?? 0}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2">
                    <p className="text-[11px] text-slate-500">Vendas / Pedidos online</p>
                    <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                      {detailTenant.sales_count} / {detailTenant.online_orders_count}
                    </p>
                  </div>
                  {detailSegmentDescriptor.usageMetrics.includes('inventory') && (
                    <div className="rounded-lg border border-sky-200 bg-sky-50/70 px-2.5 py-2">
                      <p className="text-[11px] text-sky-800">Estoque (Itens / Mov.)</p>
                      <p className="font-mono text-sm font-bold text-sky-900 tabular-nums">
                        {detailTenant.inventory_items_count ?? 0} /{' '}
                        {detailTenant.inventory_movements_count ?? 0}
                      </p>
                    </div>
                  )}
                </div>
                <div className="space-y-1 text-[11px] text-slate-600 pt-1">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Última venda registrada</span>
                    <span className="font-mono tabular-nums">
                      {formatDateTimeBr(detailTenant.last_sale_at)}
                    </span>
                  </div>
                  {detailTenant.last_order_at && (
                    <div className="flex justify-between gap-2">
                      <span className="text-slate-500">Último pedido online</span>
                      <span className="font-mono tabular-nums">
                        {formatDateTimeBr(detailTenant.last_order_at)}
                      </span>
                    </div>
                  )}
                  {detailSegmentDescriptor.usageMetrics.includes('inventory') &&
                    detailTenant.last_inventory_movement_at && (
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Última mov. estoque</span>
                        <span className="font-mono tabular-nums">
                          {formatDateTimeBr(detailTenant.last_inventory_movement_at)}
                        </span>
                      </div>
                    )}
                </div>
              </div>

              {/* Histórico de Pagamentos */}
              <div className="pt-3 border-t border-slate-200 space-y-2 text-xs">
                <h3 className="font-semibold text-slate-800">Histórico de Pagamentos</h3>
                {!tenantDetail || tenantDetail.recentPayments.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    Nenhuma cobrança registrada em <code className="font-mono">platform_payments</code>{' '}
                    para este estabelecimento.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {tenantDetail.recentPayments.map((pay) => (
                      <div
                        key={pay.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5"
                      >
                        <div className="min-w-0">
                          <p className="font-mono text-[11px] text-slate-800 tabular-nums">
                            {formatCurrencyCents(pay.amount_cents)} · {pay.payment_method || pay.provider}
                          </p>
                          <p className="text-[10px] font-mono text-slate-500 tabular-nums truncate">
                            {formatDateTimeBr(pay.paid_at || pay.created_at)}
                            {pay.mp_payment_id ? ` · ${pay.mp_payment_id}` : ''}
                          </p>
                        </div>
                        <StatusIndicator status={pay.status} />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Auditoria Recente */}
              <div className="pt-3 border-t border-slate-200 space-y-2 text-xs">
                <h3 className="font-semibold text-slate-800">Auditoria Recente da Loja</h3>
                {!tenantDetail || tenantDetail.recentAuditLogs.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    Nenhuma ação administrativa registrada para este estabelecimento.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {tenantDetail.recentAuditLogs.map((log) => (
                      <div
                        key={log.id}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                          <span className="font-semibold text-amber-700 truncate">{log.action}</span>
                          <span className="text-slate-500 tabular-nums shrink-0">
                            {formatDateTimeBr(log.created_at)}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 truncate">
                          {log.admin_email} · {log.reason || '—'}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Cardapio Digital */}
              <div className="pt-3 border-t border-slate-200 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-slate-800 flex items-center gap-1.5">
                    <Globe className="h-3.5 w-3.5 text-sky-700" />
                    <span>Cardápio Digital</span>
                  </h3>
                  <StatusIndicator
                    status={detailTenant.digital_menu_active ? 'active' : 'ignored'}
                    labelOverride={detailTenant.digital_menu_active ? 'Publicado' : 'Oculto'}
                  />
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 flex items-center justify-between gap-2">
                  <code className="text-[11px] font-mono text-slate-700 truncate">
                    {detailTenant.digital_menu_slug
                      ? `/cardapio/${detailTenant.digital_menu_slug}`
                      : 'Slug não configurado'}
                  </code>
                  {detailTenant.digital_menu_slug && (
                    <button
                      type="button"
                      onClick={() => void handleCopyMenuSlug(detailTenant.digital_menu_slug!)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-100 shrink-0 cursor-pointer"
                    >
                      <Copy className="h-3 w-3" />
                      <span>{copiedSlug ? 'Copiado' : 'Copiar'}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Proprietario e Membros */}
              <div className="pt-3 border-t border-slate-200 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-slate-800 flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5 text-amber-600" />
                    <span>
                      Proprietário &amp; Membros ({detailTenant.active_members_count} ativos)
                    </span>
                  </h3>
                </div>

                {membersLoading ? (
                  <div className="space-y-2">
                    <div className="h-10 rounded bg-slate-100 animate-pulse" />
                    <div className="h-10 rounded bg-slate-100 animate-pulse" />
                  </div>
                ) : membersError ? (
                  <p className="text-[11px] text-amber-800">{membersError}</p>
                ) : members.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    Nenhum membro vinculado localizado para este tenant.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {members.map((member) => (
                      <div
                        key={member.memberId}
                        className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 truncate">
                              {member.fullName || member.email}
                              {member.isFounder && (
                                <span className="ml-1.5 font-mono text-[10px] font-semibold text-amber-700">
                                  · Fundador
                                </span>
                              )}
                            </p>
                            <p className="text-[11px] font-mono text-slate-500 truncate">
                              {member.email} · {member.role}
                            </p>
                          </div>
                          <StatusIndicator
                            status={member.memberActive ? 'active' : 'suspended'}
                            labelOverride={member.memberActive ? 'Ativo' : 'Suspenso'}
                          />
                        </div>

                        {canMutate && (
                          <button
                            type="button"
                            onClick={() =>
                              setPendingMemberAction({
                                member,
                                nextActive: !member.memberActive,
                              })
                            }
                            className="w-full inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            {member.memberActive ? (
                              <>
                                <UserX className="h-3 w-3 text-rose-700" />
                                <span>Suspender membro</span>
                              </>
                            ) : (
                              <>
                                <UserCheck className="h-3 w-3 text-emerald-700" />
                                <span>Reativar membro</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    ))}

                    {membersTruncated && (
                      <p className="text-[11px] text-amber-800">
                        Listagem limitada aos primeiros 200 clientes; RPC dedicado de membros por
                        tenant pendente para bases maiores.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Expiry Editor Modal inside Establishments Details */}
      {expiryEditor && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Alterar validade da assinatura</h2>
                <p className="mt-1 text-xs text-slate-500">{expiryEditor.tenant.name}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setExpiryModalError(null);
                  setExpiryEditor(null);
                }}
                className="rounded p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                aria-label="Fechar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {!mfaVerified && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-center justify-between gap-2">
                <span>Esta alteração exige MFA AAL2.</span>
                <button
                  type="button"
                  onClick={onRequestMfa}
                  className="rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                >
                  Validar MFA
                </button>
              </div>
            )}
            {expiryModalError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800"
              >
                {expiryModalError}
              </div>
            )}
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Como definir o vencimento?
                </label>
                <select
                  value={expiryEditor.mode}
                  onChange={(e) =>
                    setExpiryEditor((f) =>
                      f ? { ...f, mode: e.target.value as 'extend' | 'set' | 'expire' } : f,
                    )
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900"
                >
                  <option value="extend">Estender prazo (dias, meses ou anos)</option>
                  <option value="set">Definir data específica</option>
                  <option value="expire">Marcar como expirada agora</option>
                </select>
              </div>
              {expiryEditor.mode === 'extend' ? (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Prazo adicional</label>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      min="1"
                      max="3650"
                      value={expiryEditor.duration}
                      onChange={(e) =>
                        setExpiryEditor((f) => (f ? { ...f, duration: e.target.value } : f))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900"
                    />
                    <select
                      value={expiryEditor.unit}
                      onChange={(e) =>
                        setExpiryEditor((f) =>
                          f ? { ...f, unit: e.target.value as 'days' | 'months' | 'years' } : f,
                        )
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900"
                    >
                      <option value="days">Dias</option>
                      <option value="months">Meses</option>
                      <option value="years">Anos</option>
                    </select>
                  </div>
                </div>
              ) : expiryEditor.mode === 'set' ? (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Nova data e horário de vencimento
                  </label>
                  <input
                    type="datetime-local"
                    value={expiryEditor.expiresAt}
                    onChange={(e) =>
                      setExpiryEditor((f) => (f ? { ...f, expiresAt: e.target.value } : f))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900"
                  />
                </div>
              ) : (
                <p className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800">
                  O acesso será marcado como expirado imediatamente e a retenção de 6 meses será iniciada.
                </p>
              )}
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Motivo administrativo (obrigatório)
                </label>
                <textarea
                  rows={2}
                  value={expiryEditor.reason}
                  onChange={(e) =>
                    setExpiryEditor((f) => (f ? { ...f, reason: e.target.value } : f))
                  }
                  placeholder="Ex.: Extensão comercial acordada com o responsável..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 placeholder:text-slate-400"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setExpiryModalError(null);
                  setExpiryEditor(null);
                }}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={
                  savingExpiry ||
                  !mfaVerified ||
                  expiryEditor.reason.trim().length < 3 ||
                  (expiryEditor.mode === 'extend'
                    ? !(Number(expiryEditor.duration) > 0)
                    : expiryEditor.mode === 'set' && !expiryEditor.expiresAt)
                }
                onClick={async () => {
                  if (!expiryEditor) return;
                  const targetId = expiryEditor.tenant.id;
                  setSavingExpiry(true);
                  setExpiryModalError(null);
                  try {
                    await manageSubscriptionExpiry({
                      tenantId: targetId,
                      mode: expiryEditor.mode,
                      duration:
                        expiryEditor.mode === 'extend' ? Number(expiryEditor.duration) : undefined,
                      unit: expiryEditor.unit,
                      expiresAt:
                        expiryEditor.mode === 'set'
                          ? new Date(expiryEditor.expiresAt).toISOString()
                          : undefined,
                      reason: expiryEditor.reason.trim(),
                    });
                    setExpiryEditor(null);
                    await loadData(
                      search,
                      statusFilter,
                      segmentFilter,
                      subscriptionFilter,
                      createdRange,
                      page,
                    );
                    await refreshSelectedDetail(targetId);
                  } catch (err) {
                    setExpiryModalError(
                      err instanceof Error ? err.message : 'Não foi possível alterar a validade.',
                    );
                  } finally {
                    setSavingExpiry(false);
                  }
                }}
                className="rounded-lg bg-[#F5B731] px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 cursor-pointer"
              >
                {savingExpiry
                  ? 'Salvando...'
                  : expiryEditor.mode === 'expire'
                    ? 'Marcar como expirada'
                    : 'Salvar validade'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Subscription Action from Details */}
      <ReasonConfirmModal
        open={Boolean(pendingSubAction)}
        title={pendingSubAction?.title ?? ''}
        description={pendingSubAction?.description ?? ''}
        confirmLabel="Confirmar alteração"
        tone={pendingSubAction?.tone ?? 'warning'}
        mfaVerified={mfaVerified}
        onRequestMfa={onRequestMfa}
        onClose={() => setPendingSubAction(null)}
        onConfirm={async (reason) => {
          if (!pendingSubAction) return;
          const targetId = pendingSubAction.tenant.id;
          await manageSubscription({
            tenantId: targetId,
            action: pendingSubAction.action,
            reason,
          });
          await loadData(
            search,
            statusFilter,
            segmentFilter,
            subscriptionFilter,
            createdRange,
            page,
          );
          await refreshSelectedDetail(targetId);
        }}
      />

      {/* Confirm Tenant Status Mutation */}
      <ReasonConfirmModal
        open={Boolean(pendingStatusAction)}
        title={
          pendingStatusAction?.nextStatus === 'suspended'
            ? 'Suspender estabelecimento'
            : pendingStatusAction?.nextStatus === 'archived'
              ? 'Arquivar estabelecimento'
              : 'Reativar estabelecimento'
        }
        description={
          pendingStatusAction
            ? `Confirma alterar o status de "${pendingStatusAction.tenant.name}" para "${pendingStatusAction.nextStatus}"? Esta ação exige MFA AAL2 e grava auditoria.`
            : ''
        }
        confirmLabel={
          pendingStatusAction?.nextStatus === 'suspended'
            ? 'Suspender loja'
            : pendingStatusAction?.nextStatus === 'archived'
              ? 'Arquivar loja'
              : 'Reativar loja'
        }
        tone={pendingStatusAction?.nextStatus === 'active' ? 'accent' : 'danger'}
        mfaVerified={mfaVerified}
        onRequestMfa={onRequestMfa}
        onClose={() => setPendingStatusAction(null)}
        onConfirm={async (reason) => {
          if (!pendingStatusAction) return;
          const targetId = pendingStatusAction.tenant.id;
          await setEstablishmentStatus(
            targetId,
            pendingStatusAction.nextStatus,
            reason,
          );
          await loadData(
            search,
            statusFilter,
            segmentFilter,
            subscriptionFilter,
            createdRange,
            page,
          );
          await refreshSelectedDetail(targetId);
        }}
      />

      {/* Confirm Tenant Deletion Request */}
      <ReasonConfirmModal
        open={Boolean(pendingDeletionAction)}
        title="Solicitar exclusão definitiva"
        description={pendingDeletionAction
          ? `O estabelecimento "${pendingDeletionAction.name}" será suspenso imediatamente e entrará em retenção mínima de 6 meses (ou prazo maior configurado). Os dados não serão apagados agora. Após o prazo, a exclusão definitiva exigirá nova confirmação com MFA AAL2.`
          : ''}
        confirmLabel="Suspender e iniciar retenção"
        tone="danger"
        mfaVerified={mfaVerified}
        onRequestMfa={onRequestMfa}
        onClose={() => setPendingDeletionAction(null)}
        onConfirm={async (reason) => {
          if (!pendingDeletionAction) return;
          const targetId = pendingDeletionAction.id;
          await requestTenantDeletion(targetId, reason);
          setDeletionRequest(await fetchTenantDeletionRequest(targetId));
          setPendingDeletionAction(null);
          await loadData(search,statusFilter,segmentFilter,subscriptionFilter,createdRange,page);
          await refreshSelectedDetail(targetId);
        }}
      />

      <ReasonConfirmModal
        open={Boolean(pendingDeletionCancel)}
        title="Cancelar exclusão do estabelecimento"
        description="A solicitação de exclusão será cancelada. A loja permanecerá suspensa até que seja reativada manualmente."
        confirmLabel="Cancelar solicitação"
        tone="accent"
        mfaVerified={mfaVerified}
        onRequestMfa={onRequestMfa}
        onClose={() => setPendingDeletionCancel(null)}
        onConfirm={async (reason) => {
          if (!pendingDeletionCancel) return;
          await cancelTenantDeletion(pendingDeletionCancel.id, reason);
          setPendingDeletionCancel(null);
          setDeletionRequest(null);
          setPurgePhrase('');
        }}
      />

      <ReasonConfirmModal
        open={Boolean(pendingTenantPurge)}
        title="Excluir estabelecimento definitivamente"
        description="Esta ação remove os dados operacionais e a conta do estabelecimento. Pagamentos, comissões, auditorias e evidências financeiras serão preservados sem vínculo ativo com a loja. A operação é irreversível."
        confirmLabel="Executar exclusão definitiva"
        tone="danger"
        mfaVerified={mfaVerified}
        onRequestMfa={onRequestMfa}
        onClose={() => setPendingTenantPurge(null)}
        onConfirm={async (reason) => {
          if (!pendingTenantPurge) return;
          const targetId = selectedTenant?.id;
          await purgeTenantAfterRetention(pendingTenantPurge.id, 'EXCLUIR DEFINITIVAMENTE', reason);
          setPendingTenantPurge(null);
          setDeletionRequest(null);
          setSelectedTenant(null);
          setTenantDetail(null);
          if (targetId) await loadData(search,statusFilter,segmentFilter,subscriptionFilter,createdRange,page);
          setPurgePhrase('');
        }}
      />

      {/* Confirm Member Status Mutation */}
      <ReasonConfirmModal
        open={Boolean(pendingMemberAction)}
        title={
          pendingMemberAction?.nextActive
            ? 'Reativar membro no estabelecimento'
            : 'Suspender membro no estabelecimento'
        }
        description={
          pendingMemberAction
            ? `Confirma ${pendingMemberAction.nextActive ? 'reativar' : 'suspender'} "${pendingMemberAction.member.email}" (${pendingMemberAction.member.role})?`
            : ''
        }
        confirmLabel={pendingMemberAction?.nextActive ? 'Reativar membro' : 'Suspender membro'}
        tone={pendingMemberAction?.nextActive ? 'accent' : 'danger'}
        mfaVerified={mfaVerified}
        onRequestMfa={onRequestMfa}
        onClose={() => setPendingMemberAction(null)}
        onConfirm={async (reason) => {
          if (!pendingMemberAction) return;
          await setMemberActiveStatus(
            pendingMemberAction.member.memberId,
            pendingMemberAction.nextActive,
            reason,
          );
          if (selectedTenant) {
            const refreshed = await fetchEstablishmentMembers(selectedTenant.id);
            setMembers(refreshed.members);
          }
          await loadData(
            search,
            statusFilter,
            segmentFilter,
            subscriptionFilter,
            createdRange,
            page,
          );
        }}
      />
    </div>
  );
}
