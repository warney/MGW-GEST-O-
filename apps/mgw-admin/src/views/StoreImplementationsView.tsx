import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Boxes,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Eye,
  FileText,
  History,
  Info,
  Lock,
  Palette,
  Plus,
  Search,
  ShieldAlert,
  Store,
  UserCheck,
  UtensilsCrossed,
  Wrench,
  X,
} from 'lucide-react';
import { SegmentIndicator } from '../components/SegmentIndicator';
import { StatusIndicator } from '../components/StatusIndicator';
import { StoreImplementationBrandingModal } from '../components/StoreImplementationBrandingModal';
import { StoreImplementationCatalogModal } from '../components/StoreImplementationCatalogModal';
import { StoreImplementationConfigModal } from '../components/StoreImplementationConfigModal';
import {
  StoreImplementationHomologationModal,
  type HomologationStageTarget,
} from '../components/StoreImplementationHomologationModal';
import { StoreImplementationInitialStockModal } from '../components/StoreImplementationInitialStockModal';
import {
  createStoreImplementation,
  fetchImplementationAssignees,
  fetchStoreImplementationCandidates,
  fetchStoreImplementationDetail,
  fetchStoreImplementations,
  transitionStoreImplementationStatus,
  updateStoreImplementationDeadline,
  updateStoreImplementationNotes,
} from '../services/adminApi';
import { canMutateTenantsOrPlans, formatDateTimeBr, formatRoleLabel } from '../services/rbac';
import {
  canTransitionStoreImplementationStatus,
  computeStoreImplementationKpis,
  doesTransitionRequireReason,
  filterStoreImplementations,
  getAllowedNextStatuses,
  resolveImplementationEventLabel,
  resolveStoreDataStatusMeta,
  resolveStoreImplementationSlaStatus,
  resolveStoreImplementationStatusLabel,
  STORE_IMPLEMENTATION_STATUS_META,
  STORE_IMPLEMENTATION_STATUS_ORDER,
  type StoreImplementationAssignee,
  type StoreImplementationCandidate,
  type StoreImplementationDetailResponse,
  type StoreImplementationRequestRecord,
  type StoreImplementationStatus,
} from '../services/storeImplementation';
import { resolveCatalogStatusMeta } from '../services/storeCatalog';
import { resolveStockStatusMeta } from '../services/storeInitialStock';
import { resolveBrandingStatusMeta } from '../services/storeBranding';
import { resolveHomologationStageStatusMeta } from '../services/storeHomologation';
import type { PlatformRole } from '../types/admin';

interface StoreImplementationsViewProps {
  role: PlatformRole;
  currentAdminId?: string;
  mfaVerified?: boolean;
  onRequestMfa?: () => void;
  refreshTrigger: number;
  onInspectEstablishment?: (tenantId: string) => void;
}

function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function StoreImplementationsView({
  role,
  currentAdminId,
  mfaVerified = false,
  onRequestMfa,
  refreshTrigger,
  onInspectEstablishment,
}: StoreImplementationsViewProps) {
  const [items, setItems] = useState<StoreImplementationRequestRecord[]>([]);
  const [assignees, setAssignees] = useState<StoreImplementationAssignee[]>([]);
  const [backendReady, setBackendReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<'all' | 'overdue' | StoreImplementationStatus>(
    'all',
  );
  const [search, setSearch] = useState('');

  // Create request modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const [candidates, setCandidates] = useState<StoreImplementationCandidate[]>([]);
  const [candidateSearch, setCandidateSearch] = useState('');
  const [selectedTenantId, setSelectedTenantId] = useState('');
  const [createAssigneeId, setCreateAssigneeId] = useState(currentAdminId ?? '');
  const [createNotes, setCreateNotes] = useState('');
  const [allowReimplementation, setAllowReimplementation] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Detail modal state
  const [detailOpenId, setDetailOpenId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<StoreImplementationDetailResponse | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Detail notes & assignee editing state
  const [notesDraft, setNotesDraft] = useState('');
  const [assigneeDraft, setAssigneeDraft] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);

  // Pending status transition state inside detail modal
  const [pendingTransition, setPendingTransition] = useState<StoreImplementationStatus | null>(null);
  const [transitionReason, setTransitionReason] = useState('');
  const [transitionSubmitting, setTransitionSubmitting] = useState(false);

  // Super admin deadline override state
  const [deadlineEditOpen, setDeadlineEditOpen] = useState(false);
  const [deadlineLocalInput, setDeadlineLocalInput] = useState('');
  const [deadlineReason, setDeadlineReason] = useState('');
  const [deadlineSubmitting, setDeadlineSubmitting] = useState(false);

  // Stage 03: Store commercial & operational data config modal state
  const [configModalOpen, setConfigModalOpen] = useState(false);

  // Stage 04: Catalog & digital menu management modal state
  const [catalogModalOpen, setCatalogModalOpen] = useState(false);

  // Stage 05: Initial stock configuration modal state
  const [initialStockModalOpen, setInitialStockModalOpen] = useState(false);

  // Stage 06: Visual identity & digital menu presentation modal state
  const [brandingModalOpen, setBrandingModalOpen] = useState(false);

  // Stage 07: Review, testing & homologation modal state
  const [homologationModalOpen, setHomologationModalOpen] = useState(false);

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchStoreImplementations('all', '');
      setItems(result.items);
      setBackendReady(result.backendReady);
      if (result.backendReady) {
        try {
          const list = await fetchImplementationAssignees();
          setAssignees(list);
        } catch {
          setAssignees([]);
        }
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao consultar solicitações de implantação.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests, refreshTrigger]);

  const loadDetail = useCallback(async (implementationId: string) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const data = await fetchStoreImplementationDetail(implementationId);
      setDetail(data);
      setNotesDraft(data.request.admin_notes ?? '');
      setAssigneeDraft(data.request.assigned_admin_id ?? '');
      setDeadlineLocalInput(toDatetimeLocalValue(data.request.delivery_deadline_at));
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Erro ao carregar detalhes da implantação.',
      );
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const openDetailModal = (item: StoreImplementationRequestRecord) => {
    setDetailOpenId(item.id);
    setConfigModalOpen(false);
    setCatalogModalOpen(false);
    setInitialStockModalOpen(false);
    setBrandingModalOpen(false);
    setHomologationModalOpen(false);
    setPendingTransition(null);
    setTransitionReason('');
    setDeadlineEditOpen(false);
    setDeadlineReason('');
    setDetail({ request: item, history: [] });
    setNotesDraft(item.admin_notes ?? '');
    setAssigneeDraft(item.assigned_admin_id ?? '');
    void loadDetail(item.id);
  };

  const closeDetailModal = () => {
    setConfigModalOpen(false);
    setCatalogModalOpen(false);
    setInitialStockModalOpen(false);
    setBrandingModalOpen(false);
    setHomologationModalOpen(false);
    setDetailOpenId(null);
    setDetail(null);
    setDetailError(null);
    setPendingTransition(null);
    setTransitionReason('');
    setDeadlineEditOpen(false);
  };

  const openCreateModal = async () => {
    setCreateOpen(true);
    setCreateError(null);
    setCandidateSearch('');
    setSelectedTenantId('');
    setCreateNotes('');
    setAllowReimplementation(false);
    setCreateAssigneeId(currentAdminId ?? '');
    setCandidatesLoading(true);
    try {
      const list = await fetchStoreImplementationCandidates('');
      setCandidates(list);
    } catch (err) {
      setCreateError(
        err instanceof Error
          ? err.message
          : 'Não foi possível carregar os estabelecimentos elegíveis.',
      );
    } finally {
      setCandidatesLoading(false);
    }
  };

  const filteredCandidates = useMemo(() => {
    const q = candidateSearch.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter((c) =>
      [c.establishment_name, c.tenant_slug, c.responsible_name ?? '', c.registered_email ?? '']
        .some((v) => v.toLowerCase().includes(q)),
    );
  }, [candidates, candidateSearch]);

  const selectedCandidate = useMemo(
    () => candidates.find((c) => c.tenant_id === selectedTenantId) ?? null,
    [candidates, selectedTenantId],
  );

  const canSubmitCreate = useMemo(() => {
    if (!selectedCandidate) return false;
    if (!selectedCandidate.owner_user_id || !selectedCandidate.registered_email) return false;
    if (selectedCandidate.active_implementation_id) return false;
    if (selectedCandidate.last_completed_implementation_id && !allowReimplementation) {
      return false;
    }
    return true;
  }, [selectedCandidate, allowReimplementation]);

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedCandidate || !canSubmitCreate) return;
    setCreating(true);
    setCreateError(null);
    try {
      const created = await createStoreImplementation({
        tenantId: selectedCandidate.tenant_id,
        assignedAdminId: createAssigneeId || null,
        notes: createNotes.trim(),
        allowReimplementation,
      });
      setCreateOpen(false);
      setFeedback(
        `Solicitação de implantação criada para ${selectedCandidate.establishment_name}.`,
      );
      await loadRequests();
      if (created?.id) {
        setDetailOpenId(created.id);
        void loadDetail(created.id);
      }
    } catch (err) {
      setCreateError(
        err instanceof Error
          ? err.message
          : 'Não foi possível registrar a solicitação de implantação.',
      );
    } finally {
      setCreating(false);
    }
  };

  const handleSaveNotesAndAssignee = async () => {
    if (!detail) return;
    setSavingNotes(true);
    setDetailError(null);
    try {
      await updateStoreImplementationNotes({
        implementationId: detail.request.id,
        adminNotes: notesDraft,
        assignedAdminId: assigneeDraft || null,
      });
      setFeedback('Responsável e observações internas atualizados no histórico.');
      await Promise.all([loadDetail(detail.request.id), loadRequests()]);
    } catch (err) {
      setDetailError(
        err instanceof Error
          ? err.message
          : 'Erro ao salvar responsável e observações internas.',
      );
    } finally {
      setSavingNotes(false);
    }
  };

  const handleConfirmTransition = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || !pendingTransition) return;

    const check = canTransitionStoreImplementationStatus(
      detail.request,
      pendingTransition,
      transitionReason,
    );
    if (!check.allowed) {
      setDetailError(check.reason);
      return;
    }

    setTransitionSubmitting(true);
    setDetailError(null);
    try {
      await transitionStoreImplementationStatus({
        implementationId: detail.request.id,
        nextStatus: pendingTransition,
        reason: transitionReason.trim(),
        assignedAdminId: assigneeDraft || null,
      });
      setFeedback(
        `Status atualizado para "${resolveStoreImplementationStatusLabel(pendingTransition)}".`,
      );
      setPendingTransition(null);
      setTransitionReason('');
      await Promise.all([loadDetail(detail.request.id), loadRequests()]);
    } catch (err) {
      setDetailError(
        err instanceof Error
          ? err.message
          : 'Não foi possível atualizar o status da implantação.',
      );
    } finally {
      setTransitionSubmitting(false);
    }
  };

  const handleUpdateDeadline = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail || !deadlineLocalInput) return;
    const parsed = new Date(deadlineLocalInput);
    if (Number.isNaN(parsed.getTime())) {
      setDetailError('Informe uma data/hora válida para o prazo.');
      return;
    }
    if (deadlineReason.trim().length < 5) {
      setDetailError('Informe uma justificativa de pelo menos 5 caracteres para ajustar o prazo.');
      return;
    }

    setDeadlineSubmitting(true);
    setDetailError(null);
    try {
      await updateStoreImplementationDeadline({
        implementationId: detail.request.id,
        newDeadlineAt: parsed.toISOString(),
        reason: deadlineReason.trim(),
      });
      setDeadlineEditOpen(false);
      setDeadlineReason('');
      setFeedback('Prazo ajustado com registro auditável no histórico.');
      await Promise.all([loadDetail(detail.request.id), loadRequests()]);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Erro ao ajustar o prazo da implantação.',
      );
    } finally {
      setDeadlineSubmitting(false);
    }
  };

  const kpis = useMemo(() => computeStoreImplementationKpis(items), [items]);

  const visibleItems = useMemo(
    () =>
      filterStoreImplementations(items, {
        statusFilter,
        searchQuery: search,
      }),
    [items, statusFilter, search],
  );

  const detailRequest = detail?.request ?? null;
  const allowedNextStatuses = detailRequest ? getAllowedNextStatuses(detailRequest) : [];
  const isSuperAdmin = canMutateTenantsOrPlans(role);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Implantação de Lojas</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Gerencie as solicitações, prazos de 24 horas e andamento da configuração inicial dos estabelecimentos MGW.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="hidden sm:flex items-center gap-2 text-xs font-mono text-slate-600 tabular-nums">
            <span>MGW — Montamos sua loja em até 24 horas</span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="text-slate-500">{formatRoleLabel(role)}</span>
          </div>
          <button
            type="button"
            disabled={!backendReady}
            onClick={() => void openCreateModal()}
            data-testid="new-implementation-button"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5B731] px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Nova solicitação</span>
          </button>
        </div>
      </div>

      {/* 4 Primary Indicators */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total de solicitações</span>
            <Store className="h-4 w-4 text-amber-600" aria-hidden="true" />
          </div>
          <p
            data-testid="kpi-total-requests"
            className="mt-2 text-2xl font-bold text-slate-900 tabular-nums"
          >
            {kpis.totalRequests}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Pedidos reais registrados na fila de implantação
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Aguardando implantação</span>
            <Clock className="h-4 w-4 text-amber-700" aria-hidden="true" />
          </div>
          <p
            data-testid="kpi-awaiting-setup"
            className="mt-2 text-2xl font-bold text-amber-700 tabular-nums"
          >
            {kpis.awaitingSetup}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Priorizados por ordem de solicitação mais antiga
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Em implantação</span>
            <Wrench className="h-4 w-4 text-sky-700" aria-hidden="true" />
          </div>
          <p
            data-testid="kpi-in-setup"
            className="mt-2 text-2xl font-bold text-slate-900 tabular-nums"
          >
            {kpis.inSetup}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Estabelecimentos com configuração em andamento
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Lojas concluídas</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          </div>
          <p
            data-testid="kpi-completed"
            className="mt-2 text-2xl font-bold text-emerald-700 tabular-nums"
          >
            {kpis.completed}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Somente solicitações iniciadas e finalizadas
          </p>
        </div>
      </div>

      {/* Explicit Overdue Alert Strip (without distorting status counts) */}
      {kpis.overdueCount > 0 && (
        <div
          data-testid="overdue-alert-strip"
          className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-900"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-rose-700 shrink-0" aria-hidden="true" />
            <span>
              <strong data-testid="kpi-overdue-count" className="tabular-nums">
                {kpis.overdueCount}
              </strong>{' '}
              {kpis.overdueCount === 1
                ? 'solicitação ativa ultrapassou o prazo de 24 horas.'
                : 'solicitações ativas ultrapassaram o prazo de 24 horas.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              setStatusFilter((prev) => (prev === 'overdue' ? 'all' : 'overdue'))
            }
            className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer shrink-0"
          >
            {statusFilter === 'overdue' ? 'Mostrar todas' : 'Filtrar em atraso'}
          </button>
        </div>
      )}

      {!loading && !backendReady && (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 flex items-start gap-3 text-xs text-slate-600">
          <Info className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="font-semibold text-slate-900">
              Estrutura da Etapa 02 pronta · aguardando aplicação da migration no Supabase
            </p>
            <p className="text-slate-600 leading-relaxed">
              Nenhuma solicitação fictícia foi inserida. Aplique a migration{' '}
              <code className="font-mono text-[11px]">
                20261202190000_mgw_admin_store_implementations_stage2.sql
              </code>{' '}
              no ambiente Supabase para habilitar a fila real e o histórico auditável.
            </p>
          </div>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 flex items-center justify-between gap-2 text-xs text-emerald-900"
        >
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
            aria-label="Fechar aviso"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-xs text-rose-800"
        >
          {error}
        </div>
      )}

      {/* Status Filter Bar & Search */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div
            className="flex flex-wrap items-center gap-1"
            role="group"
            aria-label="Filtrar solicitações por status de implantação"
          >
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`rounded-lg px-2.5 py-1.5 font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                statusFilter === 'all'
                  ? 'bg-[#F5B731] text-slate-900'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              Todas ({items.length})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('overdue')}
              className={`rounded-lg px-2.5 py-1.5 font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                statusFilter === 'overdue'
                  ? 'bg-rose-600 text-white'
                  : 'bg-slate-50 text-rose-700 hover:bg-rose-50'
              }`}
            >
              Em atraso ({kpis.overdueCount})
            </button>
            {STORE_IMPLEMENTATION_STATUS_ORDER.map((statusKey) => {
              const meta = STORE_IMPLEMENTATION_STATUS_META[statusKey];
              const count = items.filter((item) => item.status === statusKey).length;
              return (
                <button
                  key={statusKey}
                  type="button"
                  onClick={() => setStatusFilter(statusKey)}
                  className={`rounded-lg px-2.5 py-1.5 font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    statusFilter === statusKey
                      ? 'bg-[#F5B731] text-slate-900'
                      : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {meta.label} ({count})
                </button>
              );
            })}
          </div>

          <div className="relative w-full lg:w-72 shrink-0">
            <Search
              className="h-3.5 w-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Buscar solicitação de implantação"
              placeholder="Buscar estabelecimento ou e-mail..."
              className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
            />
          </div>
        </div>
      </div>

      {/* Structured List / Table of Requests */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Solicitações de Implantação
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Fila ordenada priorizando as solicitações mais antigas aguardando atendimento.
            </p>
          </div>
          <span className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0">
            {visibleItems.length} registro(s) exibido(s)
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="px-2.5 py-2.5 font-medium">Nome do estabelecimento</th>
                <th className="px-2.5 py-2.5 font-medium">Responsável</th>
                <th className="px-2.5 py-2.5 font-medium">E-mail</th>
                <th className="px-2.5 py-2.5 font-medium whitespace-nowrap">Solicitação</th>
                <th className="px-2.5 py-2.5 font-medium">Status</th>
                <th className="px-2.5 py-2.5 font-medium">Prazo previsto</th>
                <th className="px-2.5 py-2.5 font-medium">Admin responsável</th>
                <th className="px-2.5 py-2.5 font-medium text-right whitespace-nowrap">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                [0, 1, 2].map((idx) => (
                  <tr key={idx}>
                    <td colSpan={8} className="px-4 py-3">
                      <div className="h-8 rounded bg-slate-100 animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : visibleItems.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center">
                    <div className="mx-auto max-w-lg space-y-2">
                      <p className="text-sm font-semibold text-slate-900">
                        {items.length === 0
                          ? 'Nenhuma solicitação de implantação registrada até o momento'
                          : 'Nenhuma solicitação corresponde aos filtros aplicados'}
                      </p>
                      <p className="text-xs text-slate-500 leading-relaxed">
                        {items.length === 0
                          ? 'Use "Nova solicitação" para vincular um estabelecimento real ao serviço "MGW — Montamos sua loja em até 24 horas".'
                          : 'Ajuste o status selecionado ou limpe o campo de busca para visualizar outros registros.'}
                      </p>
                      {items.length > 0 && (
                        <div className="pt-2">
                          <button
                            type="button"
                            onClick={() => {
                              setStatusFilter('all');
                              setSearch('');
                            }}
                            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            Limpar filtros
                          </button>
                        </div>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                visibleItems.map((req) => {
                  const sla = resolveStoreImplementationSlaStatus(req);
                  return (
                    <tr
                      key={req.id}
                      data-testid={`impl-row-${req.id}`}
                      className="hover:bg-amber-50/40 transition-colors"
                    >
                      <td className="px-2.5 py-3 min-w-[135px]">
                        <div className="font-semibold text-slate-900">
                          {req.establishment_name}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                          <span className="font-mono truncate max-w-[100px]" title={req.tenant_slug}>
                            {req.tenant_slug}
                          </span>
                          {req.business_segment && (
                            <SegmentIndicator segment={req.business_segment} />
                          )}
                        </div>
                      </td>
                      <td className="px-2.5 py-3 text-slate-700 max-w-[110px]">
                        <span className="block truncate" title={req.responsible_name || '—'}>
                          {req.responsible_name || '—'}
                        </span>
                      </td>
                      <td className="px-2.5 py-3 font-mono text-[11px] text-slate-600 max-w-[135px]">
                        <span className="block truncate" title={req.registered_email || '—'}>
                          {req.registered_email || '—'}
                        </span>
                      </td>
                      <td className="px-2.5 py-3 font-mono text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                        {formatDateTimeBr(req.requested_at)}
                      </td>
                      <td className="px-2.5 py-3">
                        <div className="space-y-1">
                          <StatusIndicator
                            status={req.status}
                            labelOverride={STORE_IMPLEMENTATION_STATUS_META[req.status]?.label}
                            toneOverride={STORE_IMPLEMENTATION_STATUS_META[req.status]?.tone}
                          />
                          {(() => {
                            const dataMeta = resolveStoreDataStatusMeta(req.store_data_status);
                            return (
                              <div className="text-[10px] text-slate-500">
                                Cadastro:{' '}
                                <span
                                  className={
                                    dataMeta.tone === 'success'
                                      ? 'font-semibold text-emerald-700'
                                      : dataMeta.tone === 'danger'
                                        ? 'font-semibold text-rose-700'
                                        : dataMeta.tone === 'warning'
                                          ? 'font-semibold text-amber-700'
                                          : 'text-slate-600'
                                  }
                                >
                                  {dataMeta.shortLabel}
                                </span>
                              </div>
                            );
                          })()}
                        </div>
                      </td>
                      <td className="px-2.5 py-3 min-w-[125px]">
                        <div className="font-mono text-[11px] text-slate-700 tabular-nums whitespace-nowrap">
                          {req.delivery_deadline_at
                            ? formatDateTimeBr(req.delivery_deadline_at)
                            : 'Aguardando início'}
                        </div>
                        <div
                          className={`mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium ${
                            sla.state === 'overdue'
                              ? 'text-rose-700'
                              : sla.state === 'on_time'
                                ? 'text-emerald-700'
                                : 'text-slate-500'
                          }`}
                        >
                          {sla.state === 'overdue' ? (
                            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                          ) : (
                            <CalendarClock className="h-3 w-3 shrink-0" aria-hidden="true" />
                          )}
                          <span>
                            {sla.label} · {sla.detail}
                          </span>
                        </div>
                      </td>
                      <td className="px-2.5 py-3 text-slate-700 max-w-[120px]">
                        {req.assigned_admin_name || req.assigned_admin_email ? (
                          <div>
                            <div
                              className="font-medium text-slate-900 truncate"
                              title={req.assigned_admin_name || req.assigned_admin_email || ''}
                            >
                              {req.assigned_admin_name || req.assigned_admin_email}
                            </div>
                            {req.assigned_admin_email &&
                              req.assigned_admin_name !== req.assigned_admin_email && (
                                <div
                                  className="font-mono text-[10px] text-slate-500 truncate"
                                  title={req.assigned_admin_email}
                                >
                                  {req.assigned_admin_email}
                                </div>
                              )}
                          </div>
                        ) : (
                          <span className="text-slate-400">Não atribuído</span>
                        )}
                      </td>
                      <td className="px-2.5 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openDetailModal(req)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                        >
                          <Eye className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                          <span>Gerenciar</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Request Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Nova solicitação de implantação"
          onClick={() => !creating && setCreateOpen(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 space-y-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Nova Solicitação de Implantação
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Vincule um estabelecimento cadastrado e seu proprietário real ao serviço MGW de 24 horas.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !creating && setCreateOpen(false)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                aria-label="Fechar criação de solicitação"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {createError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800"
              >
                {createError}
              </div>
            )}

            <form onSubmit={handleCreateSubmit} className="space-y-4 text-xs">
              <div>
                <label
                  htmlFor="candidate-search-input"
                  className="block font-medium text-slate-700 mb-1"
                >
                  Buscar estabelecimento cliente
                </label>
                <div className="relative">
                  <Search
                    className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    id="candidate-search-input"
                    type="text"
                    value={candidateSearch}
                    onChange={(e) => setCandidateSearch(e.target.value)}
                    placeholder="Nome da loja, slug ou e-mail do proprietário..."
                    className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="candidate-select"
                  className="block font-medium text-slate-700 mb-1"
                >
                  Estabelecimento ({filteredCandidates.length})
                </label>
                {candidatesLoading ? (
                  <div className="h-24 rounded-lg bg-slate-100 animate-pulse" />
                ) : (
                  <select
                    id="candidate-select"
                    value={selectedTenantId}
                    onChange={(e) => {
                      setSelectedTenantId(e.target.value);
                      setAllowReimplementation(false);
                    }}
                    required
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                  >
                    <option value="">Selecione um estabelecimento...</option>
                    {filteredCandidates.map((cand) => {
                      const statusTag = cand.active_implementation_id
                        ? ' [Já possui solicitação ativa]'
                        : !cand.owner_user_id
                          ? ' [Sem proprietário ativo]'
                          : cand.last_completed_implementation_id
                            ? ' [Já implantada anteriormente]'
                            : '';
                      return (
                        <option key={cand.tenant_id} value={cand.tenant_id}>
                          {cand.establishment_name} ({cand.tenant_slug}) —{' '}
                          {cand.registered_email || 'sem e-mail'}
                          {statusTag}
                        </option>
                      );
                    })}
                  </select>
                )}
              </div>

              {selectedCandidate && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <span className="text-slate-500">Responsável identificado:</span>
                      <p className="font-semibold text-slate-900">
                        {selectedCandidate.responsible_name || 'Não identificado'}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-500">E-mail do proprietário:</span>
                      <p className="font-mono text-slate-900 break-all">
                        {selectedCandidate.registered_email || 'Não vinculado'}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-500">Assinatura:</span>
                      <p className="font-medium text-slate-900">
                        {selectedCandidate.subscription_status || '—'} ·{' '}
                        {selectedCandidate.plan_code || '—'}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-500">Cadastro da loja:</span>
                      <p className="font-mono text-slate-900 tabular-nums">
                        {formatDateTimeBr(selectedCandidate.tenant_created_at)}
                      </p>
                    </div>
                  </div>

                  {selectedCandidate.active_implementation_id && (
                    <div
                      role="alert"
                      className="rounded-md border border-rose-300 bg-rose-50 p-2.5 text-rose-800 font-medium"
                    >
                      Este estabelecimento já possui uma implantação em aberto (
                      {resolveStoreImplementationStatusLabel(
                        selectedCandidate.active_implementation_status ?? '',
                      )}
                      ). Não é permitido abrir solicitações duplicadas.
                    </div>
                  )}

                  {!selectedCandidate.owner_user_id && (
                    <div
                      role="alert"
                      className="rounded-md border border-rose-300 bg-rose-50 p-2.5 text-rose-800 font-medium"
                    >
                      Estabelecimento sem proprietário ou responsável ativo vinculado no Supabase Auth.
                    </div>
                  )}

                  {!selectedCandidate.active_implementation_id &&
                    selectedCandidate.last_completed_implementation_id && (
                      <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 space-y-2 text-amber-900">
                        <p className="font-medium">
                          Este estabelecimento já concluiu uma implantação em{' '}
                          {formatDateTimeBr(selectedCandidate.last_completed_at)}.
                        </p>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={allowReimplementation}
                            onChange={(e) => setAllowReimplementation(e.target.checked)}
                            className="rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                          />
                          <span>
                            Confirmo a abertura manual de uma nova implantação assistida.
                          </span>
                        </label>
                      </div>
                    )}
                </div>
              )}

              <div>
                <label
                  htmlFor="create-assignee-select"
                  className="block font-medium text-slate-700 mb-1"
                >
                  Administrador responsável
                </label>
                <select
                  id="create-assignee-select"
                  value={createAssigneeId}
                  onChange={(e) => setCreateAssigneeId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                >
                  <option value="">Atribuir automaticamente ao administrador atual</option>
                  {assignees.map((adm) => (
                    <option key={adm.id} value={adm.id}>
                      {adm.display_name} ({adm.email}) · {formatRoleLabel(adm.role)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="create-notes-input"
                  className="block font-medium text-slate-700 mb-1"
                >
                  Observações administrativas iniciais (opcional)
                </label>
                <textarea
                  id="create-notes-input"
                  rows={3}
                  value={createNotes}
                  onChange={(e) => setCreateNotes(e.target.value)}
                  placeholder="Contexto inicial do atendimento, horários de contato ou combinados com o cliente..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => setCreateOpen(false)}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={creating || !canSubmitCreate}
                  data-testid="submit-create-implementation"
                  className="rounded-lg bg-[#F5B731] px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  {creating ? 'Registrando...' : 'Registrar solicitação'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Request Detail & Lifecycle Management Modal */}
      {detailOpenId && detailRequest && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Detalhes da implantação de ${detailRequest.establishment_name}`}
          onClick={closeDetailModal}
        >
          <div
            className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500">
                  <span>Tenant: {detailRequest.tenant_slug}</span>
                  {detailRequest.business_segment && (
                    <SegmentIndicator segment={detailRequest.business_segment} />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-lg font-bold text-slate-900">
                    {detailRequest.establishment_name}
                  </h2>
                  <StatusIndicator
                    status={detailRequest.status}
                    labelOverride={
                      STORE_IMPLEMENTATION_STATUS_META[detailRequest.status]?.label
                    }
                    toneOverride={
                      STORE_IMPLEMENTATION_STATUS_META[detailRequest.status]?.tone
                    }
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={closeDetailModal}
                className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                aria-label="Fechar detalhes da implantação"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {detailError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800"
              >
                {detailError}
              </div>
            )}

            {/* Read-only Establishment, Owner, Subscription & SLA Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              {/* Establishment & Subscription (strictly read-only here) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold text-slate-900">
                    Dados do Estabelecimento e Assinatura
                  </h3>
                  <span className="text-[11px] font-mono text-slate-500">Somente leitura</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <p className="text-slate-500">Proprietário / Responsável</p>
                    <p className="font-medium text-slate-900 mt-0.5">
                      {detailRequest.responsible_name || '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">E-mail cadastrado</p>
                    <p className="font-mono text-slate-900 mt-0.5 break-all">
                      {detailRequest.registered_email || '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Status da assinatura</p>
                    <div className="mt-0.5">
                      <StatusIndicator status={detailRequest.subscription_status} />
                    </div>
                  </div>
                  <div>
                    <p className="text-slate-500">Plano / Isenção</p>
                    <p className="font-mono text-slate-900 mt-0.5">
                      {detailRequest.plan_code || '—'}
                      {detailRequest.billing_exempt ? ' · Isento' : ''}
                      {detailRequest.is_founder_account ? ' · Fundador' : ''}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Cadastro da loja</p>
                    <p className="font-mono text-slate-900 mt-0.5 tabular-nums">
                      {formatDateTimeBr(detailRequest.tenant_created_at)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">WhatsApp / Cardápio</p>
                    <p className="font-mono text-slate-900 mt-0.5 break-all">
                      {detailRequest.shop_whatsapp || 'Não informado'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Dates & 24h SLA Tracking */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold text-slate-900">
                    Prazos e SLA (24 horas após início)
                  </h3>
                  {isSuperAdmin &&
                    detailRequest.started_at &&
                    detailRequest.status !== 'completed' &&
                    detailRequest.status !== 'cancelled' && (
                      <button
                        type="button"
                        onClick={() => setDeadlineEditOpen((prev) => !prev)}
                        className="text-[11px] font-semibold text-amber-800 hover:underline cursor-pointer"
                      >
                        {deadlineEditOpen ? 'Cancelar ajuste' : 'Ajustar prazo'}
                      </button>
                    )}
                </div>

                {(() => {
                  const sla = resolveStoreImplementationSlaStatus(detailRequest);
                  return (
                    <div
                      className={`rounded-lg border p-2.5 text-xs flex items-center justify-between gap-2 ${
                        sla.state === 'overdue'
                          ? 'border-rose-300 bg-rose-50 text-rose-900'
                          : sla.state === 'on_time'
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                            : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <span className="font-semibold">{sla.label}</span>
                      <span className="font-mono text-[11px]">{sla.detail}</span>
                    </div>
                  );
                })()}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <p className="text-slate-500">Data da solicitação</p>
                    <p className="font-mono text-slate-900 mt-0.5 tabular-nums">
                      {formatDateTimeBr(detailRequest.requested_at)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Início efetivo</p>
                    <p className="font-mono text-slate-900 mt-0.5 tabular-nums">
                      {detailRequest.started_at
                        ? formatDateTimeBr(detailRequest.started_at)
                        : 'Ainda não iniciada'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Prazo previsto (24h)</p>
                    <p className="font-mono text-slate-900 mt-0.5 tabular-nums">
                      {detailRequest.delivery_deadline_at
                        ? formatDateTimeBr(detailRequest.delivery_deadline_at)
                        : 'Calculado ao iniciar'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">
                      {detailRequest.status === 'cancelled'
                        ? 'Data de cancelamento'
                        : 'Data de conclusão'}
                    </p>
                    <p className="font-mono text-slate-900 mt-0.5 tabular-nums">
                      {detailRequest.completed_at
                        ? formatDateTimeBr(detailRequest.completed_at)
                        : detailRequest.cancelled_at
                          ? formatDateTimeBr(detailRequest.cancelled_at)
                          : '—'}
                    </p>
                  </div>
                </div>

                {deadlineEditOpen && (
                  <form
                    onSubmit={handleUpdateDeadline}
                    className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2.5"
                  >
                    {!mfaVerified && (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-amber-900">
                        <span className="inline-flex items-center gap-1">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                          Ajuste de prazo exige MFA AAL2.
                        </span>
                        {onRequestMfa && (
                          <button
                            type="button"
                            onClick={onRequestMfa}
                            className="rounded border border-amber-400 bg-white px-2 py-0.5 font-semibold cursor-pointer"
                          >
                            Validar MFA
                          </button>
                        )}
                      </div>
                    )}
                    <div>
                      <label
                        htmlFor="deadline-adjust-input"
                        className="block font-medium text-slate-800 mb-1"
                      >
                        Novo prazo previsto
                      </label>
                      <input
                        id="deadline-adjust-input"
                        type="datetime-local"
                        value={deadlineLocalInput}
                        onChange={(e) => setDeadlineLocalInput(e.target.value)}
                        required
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="deadline-reason-input"
                        className="block font-medium text-slate-800 mb-1"
                      >
                        Justificativa obrigatória do ajuste
                      </label>
                      <input
                        id="deadline-reason-input"
                        type="text"
                        value={deadlineReason}
                        onChange={(e) => setDeadlineReason(e.target.value)}
                        minLength={5}
                        required
                        placeholder="Ex: Prazo estendido após combinação registrada com o proprietário"
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="submit"
                        disabled={deadlineSubmitting || !mfaVerified}
                        className="rounded-lg bg-[#F5B731] px-3 py-1.5 text-xs font-semibold text-slate-900 disabled:opacity-50 cursor-pointer"
                      >
                        {deadlineSubmitting ? 'Salvando...' : 'Confirmar novo prazo'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>

            {/* Stage 03: Store Data Configuration Card */}
            {(() => {
              const storeDataMeta = resolveStoreDataStatusMeta(detailRequest.store_data_status);
              const isTerminalState =
                detailRequest.status === 'completed' || detailRequest.status === 'cancelled';
              return (
                <div
                  data-testid="detail-store-data-card"
                  className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Store className="h-4 w-4 text-amber-700" aria-hidden="true" />
                      <h3 className="font-semibold text-slate-900">
                        Cadastro e Dados Comerciais da Loja
                      </h3>
                      <StatusIndicator
                        status={detailRequest.store_data_status ?? 'not_started'}
                        labelOverride={storeDataMeta.label}
                        toneOverride={storeDataMeta.tone}
                      />
                    </div>
                    <p className="text-slate-600 leading-relaxed">
                      {storeDataMeta.description}
                      {detailRequest.store_data_updated_at
                        ? ` Atualizado em ${formatDateTimeBr(detailRequest.store_data_updated_at)}.`
                        : ''}
                    </p>
                    {detailRequest.store_data_status === 'pending_review' &&
                      detailRequest.store_data_review_note && (
                        <p className="text-rose-800 font-medium">
                          Pendência registrada: {detailRequest.store_data_review_note}
                        </p>
                      )}
                  </div>

                  <button
                    type="button"
                    data-testid="open-store-config-btn"
                    onClick={() => setConfigModalOpen(true)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#F5B731] px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] cursor-pointer shrink-0"
                  >
                    <Store className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {isTerminalState ? 'Visualizar dados da loja' : 'Configurar dados da loja'}
                    </span>
                  </button>
                </div>
              );
            })()}

            {/* Stage 04: Catalog, Categories, Products, Addons & Combos Card */}
            {(() => {
              const catalogMeta = resolveCatalogStatusMeta(detailRequest.catalog_status);
              const isTerminalState =
                detailRequest.status === 'completed' || detailRequest.status === 'cancelled';
              const categoriesCount = detailRequest.catalog_categories_count ?? 0;
              const productsCount = detailRequest.catalog_products_count ?? 0;
              const combosCount = detailRequest.catalog_combos_count ?? 0;
              return (
                <div
                  data-testid="detail-catalog-card"
                  className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <UtensilsCrossed className="h-4 w-4 text-amber-700" aria-hidden="true" />
                      <h3 className="font-semibold text-slate-900">Produtos e Cardápio</h3>
                      <StatusIndicator
                        status={detailRequest.catalog_status ?? 'not_started'}
                        labelOverride={catalogMeta.label}
                        toneOverride={catalogMeta.tone}
                      />
                    </div>
                    <p className="text-slate-600 leading-relaxed">
                      {catalogMeta.description}
                      {detailRequest.catalog_updated_at
                        ? ` Atualizado em ${formatDateTimeBr(detailRequest.catalog_updated_at)}.`
                        : ''}
                    </p>
                    <p className="text-[11px] font-mono text-slate-600 tabular-nums">
                      {categoriesCount} categoria(s) · {productsCount} produto(s) · {combosCount} combo(s)
                    </p>
                  </div>

                  <button
                    type="button"
                    data-testid="open-store-catalog-btn"
                    onClick={() => setCatalogModalOpen(true)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#F5B731] px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] cursor-pointer shrink-0"
                  >
                    <UtensilsCrossed className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {isTerminalState ? 'Visualizar catálogo da loja' : 'Produtos e Cardápio'}
                    </span>
                  </button>
                </div>
              );
            })()}

            {/* Stage 05: Initial Stock Configuration Card */}
            {(() => {
              const stockMeta = resolveStockStatusMeta(
                detailRequest.stock_status,
                detailRequest.business_segment,
              );
              const isTerminalState =
                detailRequest.status === 'completed' || detailRequest.status === 'cancelled';
              const isAdegaSegment = detailRequest.business_segment === 'adega';
              const trackedCount = detailRequest.stock_tracked_products_count ?? 0;
              const configuredCount = detailRequest.stock_configured_products_count ?? 0;

              return (
                <div
                  data-testid="detail-initial-stock-card"
                  className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Boxes className="h-4 w-4 text-amber-700" aria-hidden="true" />
                      <h3 className="font-semibold text-slate-900">Estoque Inicial</h3>
                      <StatusIndicator
                        status={detailRequest.stock_status ?? 'not_started'}
                        labelOverride={stockMeta.label}
                        toneOverride={stockMeta.tone}
                      />
                    </div>
                    <p className="text-slate-600 leading-relaxed">
                      {stockMeta.description}
                      {detailRequest.stock_updated_at
                        ? ` Atualizado em ${formatDateTimeBr(detailRequest.stock_updated_at)}.`
                        : ''}
                    </p>
                    <p className="text-[11px] font-mono text-slate-600 tabular-nums">
                      {isAdegaSegment
                        ? `${configuredCount} de ${trackedCount} produto(s) controlados com estoque configurado`
                        : 'Segmento Lanchonete · Controle por disponibilidade do cardápio'}
                    </p>
                    {detailRequest.stock_status === 'pending_review' &&
                      detailRequest.stock_review_note && (
                        <p className="text-rose-800 font-medium">
                          Pendência de estoque: {detailRequest.stock_review_note}
                        </p>
                      )}
                  </div>

                  <button
                    type="button"
                    data-testid="open-initial-stock-btn"
                    onClick={() => setInitialStockModalOpen(true)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#F5B731] px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] cursor-pointer shrink-0"
                  >
                    <Boxes className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {isTerminalState
                        ? 'Visualizar estoque'
                        : isAdegaSegment
                          ? 'Configurar estoque inicial'
                          : 'Conferir disponibilidade'}
                    </span>
                  </button>
                </div>
              );
            })()}

            {/* Stage 06: Visual Identity & Digital Menu Presentation Card */}
            {(() => {
              const brandingMeta = resolveBrandingStatusMeta(detailRequest.branding_status);
              const isTerminalState =
                detailRequest.status === 'completed' || detailRequest.status === 'cancelled';
              const hasLogo = Boolean(detailRequest.digital_menu_has_logo);
              const hasBanner = Boolean(detailRequest.digital_menu_has_banner);
              const menuSlug = detailRequest.digital_menu_slug || detailRequest.tenant_slug;
              return (
                <div
                  data-testid="detail-branding-card"
                  className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Palette className="h-4 w-4 text-amber-700" aria-hidden="true" />
                      <h3 className="font-semibold text-slate-900">
                        Identidade Visual e Cardápio Digital
                      </h3>
                      <StatusIndicator
                        status={detailRequest.branding_status ?? 'not_started'}
                        labelOverride={brandingMeta.label}
                        toneOverride={brandingMeta.tone}
                      />
                    </div>
                    <p className="text-slate-600 leading-relaxed">
                      {brandingMeta.description}
                      {detailRequest.branding_updated_at
                        ? ` Atualizado em ${formatDateTimeBr(detailRequest.branding_updated_at)}.`
                        : ''}
                    </p>
                    <p className="text-[11px] font-mono text-slate-600 tabular-nums">
                      Logo: {hasLogo ? 'Enviado' : 'Monograma'} · Capa/Banner:{' '}
                      {hasBanner ? 'Configurado' : 'Pendente'} · /cardapio/{menuSlug}
                    </p>
                    {detailRequest.branding_status === 'pending_review' &&
                      detailRequest.branding_review_note && (
                        <p className="text-rose-800 font-medium">
                          Pendência visual: {detailRequest.branding_review_note}
                        </p>
                      )}
                  </div>

                  <button
                    type="button"
                    data-testid="open-store-branding-btn"
                    onClick={() => setBrandingModalOpen(true)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#F5B731] px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] cursor-pointer shrink-0"
                  >
                    <Palette className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {isTerminalState
                        ? 'Visualizar identidade visual'
                        : 'Identidade Visual e Cardápio'}
                    </span>
                  </button>
                </div>
              );
            })()}

            {/* Stage 07: Review, Testing & Homologation Card */}
            {(() => {
              const homologationMeta = resolveHomologationStageStatusMeta(
                detailRequest.homologation_status,
              );
              const isTerminalState =
                detailRequest.status === 'completed' || detailRequest.status === 'cancelled';
              const summary = detailRequest.homologation_summary;
              const approvedCount =
                typeof summary?.approved === 'number' ? summary.approved : null;
              const applicableCount =
                typeof summary?.applicableTotal === 'number' ? summary.applicableTotal : null;
              const pendingCount =
                typeof summary?.pending === 'number' ? summary.pending : null;
              const attentionCount =
                typeof summary?.attention === 'number' ? summary.attention : null;

              return (
                <div
                  data-testid="detail-homologation-card"
                  className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <ClipboardCheck className="h-4 w-4 text-amber-700" aria-hidden="true" />
                      <h3 className="font-semibold text-slate-900">
                        Revisão, Testes e Homologação
                      </h3>
                      <StatusIndicator
                        status={detailRequest.homologation_status ?? 'not_started'}
                        labelOverride={homologationMeta.label}
                        toneOverride={homologationMeta.tone}
                      />
                    </div>
                    <p className="text-slate-600 leading-relaxed">
                      {homologationMeta.description}
                      {detailRequest.homologation_checked_at
                        ? ` Última conferência em ${formatDateTimeBr(detailRequest.homologation_checked_at)}.`
                        : ''}
                    </p>
                    {approvedCount !== null && applicableCount !== null ? (
                      <p className="text-[11px] font-mono text-slate-600 tabular-nums">
                        {approvedCount}/{applicableCount} verificações aprovadas ·{' '}
                        {pendingCount ?? 0} pendente(s) · {attentionCount ?? 0} alerta(s) ·{' '}
                        {detailRequest.homologation_runs_count ?? 0} registro(s)
                      </p>
                    ) : (
                      <p className="text-[11px] font-mono text-slate-600">
                        Checklist em 6 áreas conectado aos dados reais antes da etapa final
                      </p>
                    )}
                    {detailRequest.homologation_status === 'approved' &&
                      detailRequest.homologation_approved_at && (
                        <p className="text-emerald-800 font-medium">
                          Homologada por{' '}
                          {detailRequest.homologation_approved_by_name ||
                            detailRequest.homologation_approved_by_email}{' '}
                          em {formatDateTimeBr(detailRequest.homologation_approved_at)}.
                        </p>
                      )}
                  </div>

                  <button
                    type="button"
                    data-testid="open-store-homologation-btn"
                    onClick={() => setHomologationModalOpen(true)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#F5B731] px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] cursor-pointer shrink-0"
                  >
                    <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {isTerminalState ? 'Visualizar homologação' : 'Revisar e Homologar'}
                    </span>
                  </button>
                </div>
              );
            })()}

            {/* Workflow Status Transitions */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-slate-900">
                    Movimentação de Status da Implantação
                  </h3>
                  <p className="text-slate-500 mt-0.5">
                    Transições controladas com registro obrigatório de autor, data/hora e justificativa quando aplicável.
                  </p>
                </div>
                {detailRequest.status === 'completed' || detailRequest.status === 'cancelled' ? (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-600">
                    <Lock className="h-3.5 w-3.5 text-slate-500" />
                    <span>Estado final encerrado</span>
                  </span>
                ) : null}
              </div>

              {allowedNextStatuses.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {allowedNextStatuses.map((nextKey) => {
                    const meta = STORE_IMPLEMENTATION_STATUS_META[nextKey];
                    const isActive = pendingTransition === nextKey;
                    const buttonTone =
                      nextKey === 'cancelled'
                        ? 'border-rose-300 text-rose-800 hover:bg-rose-50'
                        : nextKey === 'completed'
                          ? 'border-emerald-300 text-emerald-800 hover:bg-emerald-50'
                          : nextKey === 'in_setup'
                            ? 'border-amber-400 bg-amber-50 text-slate-900 hover:bg-amber-100'
                            : 'border-slate-300 text-slate-800 hover:bg-slate-50';
                    return (
                      <button
                        key={nextKey}
                        type="button"
                        data-testid={`transition-btn-${nextKey}`}
                        onClick={() => {
                          setPendingTransition(isActive ? null : nextKey);
                          setTransitionReason('');
                          setDetailError(null);
                        }}
                        className={`rounded-lg border px-3 py-1.5 font-semibold transition-colors cursor-pointer ${
                          isActive ? 'ring-2 ring-amber-400 ' : ''
                        }${buttonTone}`}
                      >
                        {nextKey === 'in_setup' && !detailRequest.started_at
                          ? 'Iniciar implantação (ativar prazo 24h)'
                          : `Mover para: ${meta.label}`}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-slate-500">
                  Nenhuma movimentação adicional disponível neste estado.
                </p>
              )}

              {pendingTransition && (
                <form
                  onSubmit={handleConfirmTransition}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      Confirmar mudança para:{' '}
                      {resolveStoreImplementationStatusLabel(pendingTransition)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingTransition(null);
                        setTransitionReason('');
                      }}
                      className="text-slate-500 hover:text-slate-900 cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>

                  {pendingTransition === 'in_setup' && !detailRequest.started_at && (
                    <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                      Ao iniciar agora, o sistema registrará o horário de início e definirá o prazo previsto de 24 horas (sem reinício automático em mudanças futuras).
                    </p>
                  )}

                  {pendingTransition === 'waiting_client_info' && (
                    <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                      O motivo da pendência será registrado no histórico. O prazo original de 24 horas permanece preservado sem reinício automático.
                    </p>
                  )}

                  <div>
                    <label
                      htmlFor="transition-reason-input"
                      className="block font-medium text-slate-700 mb-1"
                    >
                      {doesTransitionRequireReason(pendingTransition)
                        ? 'Justificativa obrigatória *'
                        : 'Observação da movimentação (opcional)'}
                    </label>
                    <textarea
                      id="transition-reason-input"
                      rows={2}
                      required={doesTransitionRequireReason(pendingTransition)}
                      minLength={doesTransitionRequireReason(pendingTransition) ? 3 : 0}
                      value={transitionReason}
                      onChange={(e) => setTransitionReason(e.target.value)}
                      placeholder={
                        pendingTransition === 'cancelled'
                          ? 'Descreva o motivo do cancelamento...'
                          : pendingTransition === 'waiting_client_info'
                            ? 'Informe quais dados, fotos ou preços estão pendentes do cliente...'
                            : 'Observação operacional para o histórico...'
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="submit"
                      disabled={transitionSubmitting}
                      data-testid="confirm-transition-submit"
                      className={`rounded-lg px-4 py-1.5 font-semibold cursor-pointer disabled:opacity-50 ${
                        pendingTransition === 'cancelled'
                          ? 'bg-rose-600 text-white hover:bg-rose-700'
                          : 'bg-[#F5B731] text-slate-900 hover:bg-[#e5a824]'
                      }`}
                    >
                      {transitionSubmitting ? 'Aplicando...' : 'Confirmar mudança de status'}
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Responsible Admin & Internal Notes */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-amber-700" aria-hidden="true" />
                <h3 className="font-semibold text-slate-900">
                  Responsável e Observações Administrativas Internas
                </h3>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="detail-assignee-select"
                    className="block font-medium text-slate-700 mb-1"
                  >
                    Administrador responsável
                  </label>
                  <select
                    id="detail-assignee-select"
                    value={assigneeDraft}
                    onChange={(e) => setAssigneeDraft(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    <option value="">Sem alteração / Não atribuído</option>
                    {assignees.map((adm) => (
                      <option key={adm.id} value={adm.id}>
                        {adm.display_name} ({adm.email})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label
                    htmlFor="detail-admin-notes"
                    className="block font-medium text-slate-700 mb-1"
                  >
                    Observações internas da equipe MGW
                  </label>
                  <textarea
                    id="detail-admin-notes"
                    rows={3}
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    placeholder="Registre alinhamentos internos, pendências verificadas e observações do atendimento..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={savingNotes}
                  onClick={() => void handleSaveNotesAndAssignee()}
                  data-testid="save-notes-assignee-btn"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                  <span>{savingNotes ? 'Salvando...' : 'Salvar responsável e observações'}</span>
                </button>
              </div>
            </div>

            {/* Chronological Audit History */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <History className="h-4 w-4 text-amber-700" aria-hidden="true" />
                  <h3 className="font-semibold text-slate-900">
                    Histórico Cronológico da Implantação
                  </h3>
                </div>
                <span className="text-[11px] font-mono text-slate-500">
                  Registro imutável
                </span>
              </div>

              {detailLoading ? (
                <div className="space-y-2">
                  <div className="h-10 rounded bg-slate-100 animate-pulse" />
                  <div className="h-10 rounded bg-slate-100 animate-pulse" />
                </div>
              ) : !detail?.history || detail.history.length === 0 ? (
                <p className="text-slate-500 py-2">
                  Nenhum evento histórico carregado até o momento.
                </p>
              ) : (
                <ol className="space-y-2.5" data-testid="implementation-history-list">
                  {detail.history.map((ev) => (
                    <li
                      key={ev.id}
                      className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {resolveImplementationEventLabel(ev.event_type)}
                          {ev.event_type === 'status_changed' && ev.to_status && (
                            <span className="font-normal text-slate-600">
                              {' '}
                              ·{' '}
                              {ev.from_status
                                ? `${resolveStoreImplementationStatusLabel(ev.from_status)} → `
                                : ''}
                              {resolveStoreImplementationStatusLabel(ev.to_status)}
                            </span>
                          )}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {formatDateTimeBr(ev.created_at)}
                        </span>
                      </div>

                      {ev.reason && (
                        <p className="text-slate-700 leading-relaxed">{ev.reason}</p>
                      )}

                      {ev.event_type === 'deadline_updated' &&
                        ev.previous_deadline_at &&
                        ev.new_deadline_at && (
                          <p className="font-mono text-[11px] text-amber-800">
                            Prazo anterior: {formatDateTimeBr(ev.previous_deadline_at)} → Novo:{' '}
                            {formatDateTimeBr(ev.new_deadline_at)}
                          </p>
                        )}

                      <p className="text-[11px] text-slate-500">
                        Responsável pela ação:{' '}
                        <span className="font-medium text-slate-700">
                          {ev.actor_admin_name || ev.actor_admin_email || 'Sistema'}
                        </span>
                        {ev.actor_admin_email && ev.actor_admin_name !== ev.actor_admin_email
                          ? ` (${ev.actor_admin_email})`
                          : ''}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            {/* Footer actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
              {onInspectEstablishment ? (
                <button
                  type="button"
                  onClick={() => {
                    const tid = detailRequest.tenant_id;
                    closeDetailModal();
                    onInspectEstablishment(tid);
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Ver estabelecimento em Estabelecimentos
                </button>
              ) : (
                <span />
              )}

              <button
                type="button"
                onClick={closeDetailModal}
                className="rounded-lg bg-[#F5B731] px-4 py-1.5 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] cursor-pointer"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {configModalOpen && detailRequest && (
        <StoreImplementationConfigModal
          implementationId={detailRequest.id}
          establishmentName={detailRequest.establishment_name}
          onClose={() => setConfigModalOpen(false)}
          onSaved={async (msg) => {
            setFeedback(msg);
            await Promise.all([loadDetail(detailRequest.id), loadRequests()]);
          }}
        />
      )}

      {catalogModalOpen && detailRequest && (
        <StoreImplementationCatalogModal
          implementationId={detailRequest.id}
          establishmentName={detailRequest.establishment_name}
          onClose={() => setCatalogModalOpen(false)}
          onCatalogChanged={async (msg) => {
            if (msg) setFeedback(msg);
            await Promise.all([loadDetail(detailRequest.id), loadRequests()]);
          }}
        />
      )}

      {initialStockModalOpen && detailRequest && (
        <StoreImplementationInitialStockModal
          implementationId={detailRequest.id}
          establishmentName={detailRequest.establishment_name}
          onClose={() => setInitialStockModalOpen(false)}
          onStockChanged={async (msg) => {
            if (msg) setFeedback(msg);
            await Promise.all([loadDetail(detailRequest.id), loadRequests()]);
          }}
        />
      )}

      {brandingModalOpen && detailRequest && (
        <StoreImplementationBrandingModal
          implementationId={detailRequest.id}
          establishmentName={detailRequest.establishment_name}
          onClose={() => setBrandingModalOpen(false)}
          onBrandingChanged={async (msg) => {
            if (msg) setFeedback(msg);
            await Promise.all([loadDetail(detailRequest.id), loadRequests()]);
          }}
        />
      )}

      {homologationModalOpen && detailRequest && (
        <StoreImplementationHomologationModal
          implementationId={detailRequest.id}
          establishmentName={detailRequest.establishment_name}
          onClose={() => setHomologationModalOpen(false)}
          onHomologationChanged={async (msg) => {
            if (msg) setFeedback(msg);
            await Promise.all([loadDetail(detailRequest.id), loadRequests()]);
          }}
          onOpenStageModal={(target: HomologationStageTarget) => {
            setHomologationModalOpen(false);
            if (target === 'config') setConfigModalOpen(true);
            else if (target === 'catalog') setCatalogModalOpen(true);
            else if (target === 'stock') setInitialStockModalOpen(true);
            else if (target === 'branding') setBrandingModalOpen(true);
          }}
        />
      )}
    </div>
  );
}
