import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ExternalLink,
  Globe,
  History,
  Image as ImageIcon,
  Info,
  Loader2,
  Lock,
  MessageSquarePlus,
  RefreshCw,
  ShieldCheck,
  Wrench,
  X,
} from 'lucide-react';
import { SegmentIndicator } from './SegmentIndicator';
import { StatusIndicator } from './StatusIndicator';
import {
  fetchStoreImplementationHomologation,
  isPendingMigrationError,
  saveStoreImplementationHomologationItem,
  submitStoreImplementationHomologation,
} from '../services/adminApi';
import { formatDateTimeBr } from '../services/rbac';
import { resolveStoreImplementationStatusLabel } from '../services/storeImplementation';
import {
  buildHomologationMenuPreviewUrl,
  buildHomologationProbeList,
  computeHomologationSummary,
  groupHomologationChecksBySection,
  mergeClientAssetProbes,
  resolveHomologationCheckStatusMeta,
  resolveHomologationStageStatusMeta,
  validateHomologationItemUpdate,
  validateHomologationSubmission,
  type HomologationAssetProbeItem,
  type HomologationAssetProbeReport,
  type HomologationCheckItem,
  type HomologationCheckStatus,
  type StoreImplementationHomologationResponse,
} from '../services/storeHomologation';

export type HomologationStageTarget = 'config' | 'catalog' | 'stock' | 'branding';

interface StoreImplementationHomologationModalProps {
  implementationId: string;
  establishmentName: string;
  onClose: () => void;
  onHomologationChanged: (message?: string) => Promise<void> | void;
  onOpenStageModal?: (stage: HomologationStageTarget) => void;
}

type ChecklistFilter = 'all' | 'actionable' | 'approved' | 'not_applicable';

function resolveStageTargetForSection(
  section: HomologationCheckItem['section'],
): HomologationStageTarget | null {
  switch (section) {
    case 'A':
      return 'config';
    case 'B':
      return 'catalog';
    case 'C':
      return 'stock';
    case 'D':
    case 'E':
      return 'branding';
    default:
      return null;
  }
}

function resolveStageButtonLabel(target: HomologationStageTarget): string {
  switch (target) {
    case 'config':
      return 'Abrir Etapa 03 (Dados da loja)';
    case 'catalog':
      return 'Abrir Etapa 04 (Catálogo)';
    case 'stock':
      return 'Abrir Etapa 05 (Estoque)';
    case 'branding':
      return 'Abrir Etapa 06 (Identidade e Cardápio)';
  }
}

function probeSingleImage(url: string, timeoutMs = 8000): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') {
      resolve(true);
      return;
    }
    const img = new Image();
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      img.onload = null;
      img.onerror = null;
      resolve(false);
    }, timeoutMs);

    img.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(img.naturalWidth > 0);
    };
    img.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(false);
    };
    img.src = url;
  });
}

export function StoreImplementationHomologationModal({
  implementationId,
  establishmentName,
  onClose,
  onHomologationChanged,
  onOpenStageModal,
}: StoreImplementationHomologationModalProps) {
  const [loading, setLoading] = useState(true);
  const [pendingMigration, setPendingMigration] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [data, setData] = useState<StoreImplementationHomologationResponse | null>(null);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedSlug, setCopiedSlug] = useState(false);

  const [filterMode, setFilterMode] = useState<ChecklistFilter>('all');

  // Inline item observation editor state
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [itemObservationDraft, setItemObservationDraft] = useState('');
  const [itemManualAttentionDraft, setItemManualAttentionDraft] = useState(false);
  const [savingItem, setSavingItem] = useState(false);

  // Browser asset load probe state
  const [probingAssets, setProbingAssets] = useState(false);
  const [assetReport, setAssetReport] = useState<HomologationAssetProbeReport | null>(null);

  // Submission state
  const [finalNotes, setFinalNotes] = useState('');
  const [submittingAction, setSubmittingAction] = useState<'approve' | 'request_adjustments' | null>(
    null,
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setPendingMigration(false);
    try {
      const res = await fetchStoreImplementationHomologation(implementationId);
      setData(res);
      setFinalNotes(res.identity.homologation_notes || '');
      setAssetReport(null);
    } catch (err) {
      if (isPendingMigrationError(err)) {
        setPendingMigration(true);
      } else {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Erro ao carregar o checklist de homologação.',
        );
      }
    } finally {
      setLoading(false);
    }
  }, [implementationId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const effectiveChecks = useMemo(() => {
    if (!data) return [];
    return mergeClientAssetProbes({
      checks: data.checks,
      assetReport,
      assetTargets: data.assetProbeTargets,
      expectedTenantId: data.identity.tenant_id,
    });
  }, [data, assetReport]);

  const effectiveSummary = useMemo(() => {
    if (!data) {
      return computeHomologationSummary([]);
    }
    return computeHomologationSummary(effectiveChecks, {
      startedAt: data.identity.started_at,
      implementationStatus: data.identity.implementation_status,
    });
  }, [data, effectiveChecks]);

  const filteredChecks = useMemo(() => {
    if (filterMode === 'actionable') {
      return effectiveChecks.filter((c) => c.status === 'pending' || c.status === 'attention');
    }
    if (filterMode === 'approved') {
      return effectiveChecks.filter((c) => c.status === 'approved');
    }
    if (filterMode === 'not_applicable') {
      return effectiveChecks.filter((c) => c.status === 'not_applicable');
    }
    return effectiveChecks;
  }, [effectiveChecks, filterMode]);

  const groupedSections = useMemo(() => {
    return groupHomologationChecksBySection(filteredChecks);
  }, [filteredChecks]);

  const isTerminalState =
    data?.identity.implementation_status === 'completed' ||
    data?.identity.implementation_status === 'cancelled';

  const probeTargetsList = useMemo(() => {
    if (!data) return [];
    return buildHomologationProbeList(data.assetProbeTargets);
  }, [data]);

  const handleRunAssetProbe = async () => {
    if (!data) return;
    setActionError(null);
    setFeedback(null);

    if (probeTargetsList.length === 0) {
      setAssetReport({
        checkedAt: new Date().toISOString(),
        totalTested: 0,
        passedCount: 0,
        failedCount: 0,
        items: [],
      });
      setFeedback('Nenhuma URL de imagem configurada para testar no navegador.');
      return;
    }

    setProbingAssets(true);
    try {
      const testedItems: HomologationAssetProbeItem[] = await Promise.all(
        probeTargetsList.map(async (target) => {
          const ok = await probeSingleImage(target.imageUrl);
          return {
            ...target,
            status: ok ? 'ok' : 'error',
            detail: ok ? 'Carregada com sucesso' : 'Falha ao carregar URL no navegador',
          };
        }),
      );
      const passedCount = testedItems.filter((i) => i.status === 'ok').length;
      const failedCount = testedItems.filter((i) => i.status === 'error').length;
      setAssetReport({
        checkedAt: new Date().toISOString(),
        totalTested: testedItems.length,
        passedCount,
        failedCount,
        items: testedItems,
      });
      if (failedCount > 0) {
        setActionError(
          `${failedCount} de ${testedItems.length} mídia(s) falharam ao carregar no navegador. Corrija antes de aprovar.`,
        );
      } else {
        setFeedback(
          `Teste visual concluído: ${passedCount} de ${testedItems.length} mídia(s) carregadas normalmente.`,
        );
      }
    } finally {
      setProbingAssets(false);
    }
  };

  const handleOpenItemEditor = (item: HomologationCheckItem) => {
    if (isTerminalState) return;
    setActionError(null);
    if (editingKey === item.key) {
      setEditingKey(null);
      return;
    }
    setEditingKey(item.key);
    setItemObservationDraft(item.observation);
    setItemManualAttentionDraft(item.manualAttention);
  };

  const handleSaveItemNote = async (checkKey: string) => {
    const check = validateHomologationItemUpdate({
      observation: itemObservationDraft,
      manualAttention: itemManualAttentionDraft,
    });
    if (!check.valid) {
      setActionError(check.error);
      return;
    }

    setSavingItem(true);
    setActionError(null);
    setFeedback(null);
    try {
      await saveStoreImplementationHomologationItem(
        implementationId,
        checkKey,
        check.cleanObservation,
        itemManualAttentionDraft,
      );
      setEditingKey(null);
      await loadData();
      await onHomologationChanged('Observação do item de homologação salva.');
      setFeedback('Observação do item registrada na trilha de auditoria.');
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Não foi possível salvar a observação do item.',
      );
    } finally {
      setSavingItem(false);
    }
  };

  const handleSubmitDecision = async (action: 'approve' | 'request_adjustments') => {
    if (!data) return;
    const validation = validateHomologationSubmission({
      action,
      notes: finalNotes,
      summary: effectiveSummary,
      implementationStatus: data.identity.implementation_status,
      startedAt: data.identity.started_at,
      assetReport,
    });
    if (!validation.valid) {
      setActionError(validation.error);
      return;
    }

    setSubmittingAction(action);
    setActionError(null);
    setFeedback(null);
    try {
      const res = await submitStoreImplementationHomologation(
        implementationId,
        action,
        validation.cleanNotes,
        assetReport,
      );
      await loadData();
      const msg =
        res.action === 'approve'
          ? `Homologação aprovada por ${res.approvedByName || res.approvedByEmail}. Loja marcada em revisão e pronta para a Etapa 08.`
          : 'Ajustes solicitados registrados no histórico da homologação.';
      setFeedback(msg);
      await onHomologationChanged(msg);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Erro ao registrar decisão de homologação.',
      );
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleCopySlugUrl = async () => {
    if (!data) return;
    const url = buildHomologationMenuPreviewUrl(data.assetProbeTargets.slug);
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${url}`);
      setCopiedSlug(true);
      window.setTimeout(() => setCopiedSlug(false), 1800);
    } catch {
      // Clipboard indisponivel
    }
  };

  const homologationMeta = resolveHomologationStageStatusMeta(data?.identity.homologation_status);
  const menuPreviewUrl = data
    ? buildHomologationMenuPreviewUrl(data.assetProbeTargets.slug)
    : '/cardapio/';

  return (
    <div
      className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-slate-950/60 p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="homologation-modal-title"
      data-testid="homologation-modal"
    >
      <div className="w-full max-w-6xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[94vh] my-2 sm:my-0">
        {/* Header */}
        <header className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <ClipboardCheck className="h-5 w-5 text-amber-700 shrink-0" aria-hidden="true" />
                <h2
                  id="homologation-modal-title"
                  className="text-base sm:text-lg font-semibold text-slate-900 leading-snug"
                >
                  Revisão, Testes e Homologação —{' '}
                  {data?.identity.establishment_name || establishmentName}
                </h2>
              </div>
              {data && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <SegmentIndicator segment={data.identity.business_segment} />
                  <StatusIndicator
                    status={data.identity.homologation_status}
                    labelOverride={homologationMeta.label}
                    toneOverride={homologationMeta.tone}
                  />
                </div>
              )}
            </div>
            {data && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                <span>
                  Implantação:{' '}
                  <strong className="text-slate-800">
                    {resolveStoreImplementationStatusLabel(data.identity.implementation_status)}
                  </strong>
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  Tenant: {data.identity.tenant_id}
                </span>
                {data.identity.homologation_checked_at && (
                  <span className="font-mono text-[11px] text-slate-500">
                    Última revisão: {formatDateTimeBr(data.identity.homologation_checked_at)}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              data-testid="homologation-refresh-btn"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Reverificar dados</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar janela de homologação"
              data-testid="homologation-close-btn"
              className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-600 text-sm">
              <Loader2 className="h-6 w-6 animate-spin text-amber-600" aria-hidden="true" />
              <span>Consultando dados reais do estabelecimento no Supabase...</span>
            </div>
          ) : pendingMigration ? (
            <div
              className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-xs text-amber-900 space-y-2"
              data-testid="homologation-pending-migration"
            >
              <div className="flex items-center gap-2 font-semibold text-sm">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Migration da Etapa 07 ainda não aplicada no Supabase</span>
              </div>
              <p className="leading-relaxed">
                Aplique a migration local{' '}
                <code className="font-mono bg-amber-100 px-1.5 py-0.5 rounded">
                  20261203170000_mgw_admin_store_implementations_stage7_homologation.sql
                </code>{' '}
                para habilitar o checklist técnico de homologação, histórico imutável de revisões e
                trava de aprovação administrativa.
              </p>
            </div>
          ) : loadError || !data ? (
            <div className="rounded-xl border border-rose-300 bg-rose-50 p-5 text-xs text-rose-900 space-y-3">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Não foi possível carregar a homologação</span>
              </div>
              <p>{loadError || 'Resposta inesperada do servidor.'}</p>
              <button
                type="button"
                onClick={() => void loadData()}
                className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 cursor-pointer"
              >
                Tentar novamente
              </button>
            </div>
          ) : (
            <>
              {/* Feedback / Error banners */}
              {feedback && (
                <div
                  className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex items-center justify-between gap-2"
                  data-testid="homologation-feedback"
                >
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
                    <span>{feedback}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFeedback(null)}
                    className="text-emerald-800 underline cursor-pointer shrink-0"
                  >
                    Dispensar
                  </button>
                </div>
              )}

              {actionError && (
                <div
                  className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900 flex items-center justify-between gap-2"
                  data-testid="homologation-action-error"
                >
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-rose-700 shrink-0" aria-hidden="true" />
                    <span>{actionError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActionError(null)}
                    className="text-rose-800 underline cursor-pointer shrink-0"
                  >
                    Fechar
                  </button>
                </div>
              )}

              {isTerminalState && (
                <div className="rounded-xl border border-slate-300 bg-slate-100 px-4 py-3 text-xs text-slate-800 flex items-center gap-2">
                  <Lock className="h-4 w-4 text-slate-600 shrink-0" aria-hidden="true" />
                  <span>
                    Implantação no estado final (
                    <strong>
                      {resolveStoreImplementationStatusLabel(data.identity.implementation_status)}
                    </strong>
                    ). O checklist e o histórico permanecem disponíveis apenas para auditoria.
                  </span>
                </div>
              )}

              {/* Summary Panel */}
              <section
                aria-label="Resumo da Homologação"
                data-testid="homologation-summary-panel"
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Painel Resumo da Homologação
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Verificação automática sobre os registros reais das Etapas 02 a 06. Itens
                      pendentes ou com alerta impedem a aprovação.
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className="text-xl font-bold font-mono tabular-nums text-slate-900"
                      data-testid="homologation-percent"
                    >
                      {effectiveSummary.percent}%
                    </span>
                    <p className="text-[11px] text-slate-500">
                      {effectiveSummary.approved} de {effectiveSummary.applicableTotal} aplicáveis
                    </p>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      effectiveSummary.readyForApproval
                        ? 'bg-emerald-600'
                        : effectiveSummary.attention > 0
                          ? 'bg-rose-500'
                          : 'bg-[#F5B731]'
                    }`}
                    style={{ width: `${effectiveSummary.percent}%` }}
                  />
                </div>

                {/* KPI counters */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                  <div className="rounded-lg border border-slate-200 bg-white p-3">
                    <div className="text-[11px] text-slate-500">Total de verificações</div>
                    <div
                      className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5"
                      data-testid="summary-total-count"
                    >
                      {effectiveSummary.total}
                    </div>
                  </div>
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
                    <div className="text-[11px] text-emerald-800">Aprovados</div>
                    <div
                      className="text-lg font-bold font-mono tabular-nums text-emerald-900 mt-0.5"
                      data-testid="summary-approved-count"
                    >
                      {effectiveSummary.approved}
                    </div>
                  </div>
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                    <div className="text-[11px] text-amber-800">Pendentes</div>
                    <div
                      className="text-lg font-bold font-mono tabular-nums text-amber-900 mt-0.5"
                      data-testid="summary-pending-count"
                    >
                      {effectiveSummary.pending}
                    </div>
                  </div>
                  <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3">
                    <div className="text-[11px] text-rose-800">Atenção necessária</div>
                    <div
                      className="text-lg font-bold font-mono tabular-nums text-rose-900 mt-0.5"
                      data-testid="summary-attention-count"
                    >
                      {effectiveSummary.attention}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white p-3 col-span-2 sm:col-span-1">
                    <div className="text-[11px] text-slate-500">Não aplicáveis</div>
                    <div
                      className="text-lg font-bold font-mono tabular-nums text-slate-700 mt-0.5"
                      data-testid="summary-na-count"
                    >
                      {effectiveSummary.notApplicable}
                    </div>
                  </div>
                </div>

                {/* Readiness Verdict */}
                {effectiveSummary.readyForApproval ? (
                  <div
                    className="rounded-lg border border-emerald-300 bg-emerald-50 p-3.5 text-xs text-emerald-900 flex items-start gap-2.5"
                    data-testid="homologation-verdict-ready"
                  >
                    <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="space-y-1">
                      <div className="font-semibold">
                        Status geral: Apta para próxima etapa (Etapa 08 — Entrega ao cliente)
                      </div>
                      <p className="text-emerald-800">
                        Todos os itens obrigatórios para o segmento{' '}
                        <strong>
                          {data.identity.business_segment === 'adega' ? 'Adega' : 'Lanchonete'}
                        </strong>{' '}
                        estão conformes. Conclua a homologação abaixo para registrar o parecer
                        administrativo. A liberação definitiva para o cliente ocorrerá apenas na Etapa
                        08.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div
                    className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 space-y-2"
                    data-testid="homologation-verdict-blocked"
                  >
                    <div className="flex items-center gap-2 font-semibold">
                      <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
                      <span>
                        Status geral: Não apta para concluir homologação (
                        {effectiveSummary.pending} pendente(s) · {effectiveSummary.attention} com
                        atenção)
                      </span>
                    </div>
                    {effectiveSummary.blockers.length > 0 && (
                      <ul className="list-disc pl-5 space-y-0.5 text-amber-900">
                        {effectiveSummary.blockers.slice(0, 6).map((b) => (
                          <li key={b}>{b}</li>
                        ))}
                        {effectiveSummary.blockers.length > 6 && (
                          <li>
                            ... e mais {effectiveSummary.blockers.length - 6} item(ns) no checklist
                            abaixo.
                          </li>
                        )}
                      </ul>
                    )}
                  </div>
                )}

                {data.identity.homologation_status === 'approved' &&
                  data.identity.homologation_approved_at && (
                    <div
                      className="rounded-lg border border-emerald-300 bg-white p-3 text-xs text-slate-800 flex flex-wrap items-center justify-between gap-2"
                      data-testid="homologation-approved-stamp"
                    >
                      <div>
                        <span className="font-semibold text-emerald-800">
                          Última homologação aprovada:
                        </span>{' '}
                        por{' '}
                        <strong>
                          {data.identity.homologation_approved_by_name ||
                            data.identity.homologation_approved_by_email}
                        </strong>{' '}
                        ({data.identity.homologation_approved_by_email}) em{' '}
                        <span className="font-mono">
                          {formatDateTimeBr(data.identity.homologation_approved_at)}
                        </span>
                      </div>
                    </div>
                  )}
              </section>

              {/* Public Menu Preview & Visual Asset Browser Probe */}
              <section
                aria-label="Teste visual de mídias e Cardápio Digital"
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 font-semibold text-slate-900">
                      <Globe className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
                      <span>Conferência de Mídias e Endereço do Cardápio Digital</span>
                    </div>
                    <p className="text-slate-600">
                      Link público:{' '}
                      <span className="font-mono text-slate-800">{menuPreviewUrl}</span> ·{' '}
                      {data.assetProbeTargets.isPubliclyActive
                        ? 'Ativo para clientes'
                        : 'Inativo ou bloqueado'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopySlugUrl()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      {copiedSlug ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                          <span>Copiado</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Copiar link</span>
                        </>
                      )}
                    </button>

                    <a
                      href={menuPreviewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Abrir Cardápio</span>
                    </a>

                    <button
                      type="button"
                      onClick={() => void handleRunAssetProbe()}
                      disabled={probingAssets}
                      data-testid="run-asset-probe-btn"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5B731] px-3 py-1.5 font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 cursor-pointer"
                    >
                      {probingAssets ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {probingAssets
                          ? 'Testando imagens...'
                          : `Testar carregamento das imagens (${probeTargetsList.length})`}
                      </span>
                    </button>
                  </div>
                </div>

                {assetReport && (
                  <div
                    className={`rounded-lg border p-3 space-y-2 ${
                      assetReport.failedCount > 0
                        ? 'border-rose-200 bg-rose-50/70'
                        : 'border-emerald-200 bg-emerald-50/60'
                    }`}
                    data-testid="asset-probe-report"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                      <span>
                        Resultado do teste no navegador: {assetReport.passedCount} carregada(s) ·{' '}
                        {assetReport.failedCount} com falha
                      </span>
                      {assetReport.checkedAt && (
                        <span className="font-mono text-[11px] text-slate-600">
                          {formatDateTimeBr(assetReport.checkedAt)}
                        </span>
                      )}
                    </div>
                    {assetReport.items.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                        {assetReport.items.map((probe) => (
                          <div
                            key={probe.id}
                            className={`rounded border px-2.5 py-1.5 flex items-center justify-between gap-2 ${
                              probe.status === 'ok'
                                ? 'border-emerald-200 bg-white text-emerald-900'
                                : 'border-rose-300 bg-white text-rose-900'
                            }`}
                          >
                            <span className="truncate">{probe.label}</span>
                            <span className="font-mono text-[11px] shrink-0">
                              {probe.status === 'ok' ? 'OK' : 'ERRO'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Checklist Filter Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {(
                    [
                      { id: 'all', label: `Todas (${effectiveSummary.total})` },
                      {
                        id: 'actionable',
                        label: `Pendentes e Alertas (${effectiveSummary.pending + effectiveSummary.attention})`,
                      },
                      { id: 'approved', label: `Aprovadas (${effectiveSummary.approved})` },
                      {
                        id: 'not_applicable',
                        label: `Não aplicáveis (${effectiveSummary.notApplicable})`,
                      },
                    ] as Array<{ id: ChecklistFilter; label: string }>
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilterMode(tab.id)}
                      data-testid={`checklist-filter-${tab.id}`}
                      className={`rounded-lg px-3 py-1.5 font-medium border transition-colors cursor-pointer ${
                        filterMode === tab.id
                          ? 'border-amber-400 bg-amber-50 text-slate-900 font-semibold'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Checklist Sections A - F */}
              <div className="space-y-4" data-testid="homologation-checklist-sections">
                {groupedSections.map((group) => {
                  if (group.items.length === 0) return null;
                  return (
                    <section
                      key={group.section.code}
                      data-testid={`homologation-section-${group.section.code}`}
                      className="rounded-xl border border-slate-200 bg-white overflow-hidden"
                    >
                      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-start gap-2.5">
                          <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-slate-900 text-white text-xs font-bold shrink-0">
                            {group.section.code}
                          </span>
                          <div>
                            <h3 className="text-sm font-semibold text-slate-900">
                              {group.section.title}
                            </h3>
                            <p className="text-xs text-slate-500">{group.section.subtitle}</p>
                          </div>
                        </div>
                        <div className="text-xs font-mono tabular-nums text-slate-700 shrink-0">
                          {group.approvedCount}/{group.applicableCount} aprovados
                          {group.attentionCount > 0 ? (
                            <span className="ml-2 text-rose-700 font-semibold">
                              · {group.attentionCount} alerta(s)
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="divide-y divide-slate-200">
                        {group.items.map((item) => {
                          const statusMeta = resolveHomologationCheckStatusMeta(item.status);
                          const isEditing = editingKey === item.key;
                          const stageTarget = resolveStageTargetForSection(item.section);
                          const statusBorderAccent: Record<HomologationCheckStatus, string> = {
                            approved: '',
                            pending: 'bg-amber-50/30',
                            attention: 'bg-rose-50/40',
                            not_applicable: 'bg-slate-50/50',
                          };

                          return (
                            <div
                              key={item.key}
                              data-testid={`check-item-${item.key}`}
                              className={`p-4 space-y-2.5 text-xs ${statusBorderAccent[item.status]}`}
                            >
                              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-semibold text-slate-900 text-sm">
                                      {item.title}
                                    </span>
                                    <StatusIndicator
                                      status={item.status}
                                      labelOverride={statusMeta.label}
                                      toneOverride={statusMeta.tone}
                                    />
                                    {item.manualAttention && (
                                      <span className="rounded border border-rose-300 bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-900">
                                        Sinalizado manualmente
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-slate-600 leading-relaxed">
                                    {item.description}
                                  </p>
                                </div>

                                {!isTerminalState && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenItemEditor(item)}
                                    data-testid={`edit-note-btn-${item.key}`}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
                                  >
                                    <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>
                                      {isEditing
                                        ? 'Fechar edição'
                                        : item.observation
                                          ? 'Editar observação'
                                          : 'Observação / Atenção'}
                                    </span>
                                  </button>
                                )}
                              </div>

                              {/* Real data evidence */}
                              <div className="rounded-lg border border-slate-200/80 bg-white px-3 py-2 text-slate-700">
                                <span className="font-medium text-slate-900">Evidência real: </span>
                                <span className="font-mono text-[11px]">{item.evidence}</span>
                              </div>

                              {/* Remediation hint + deep jump to stage modal */}
                              {(item.status === 'pending' || item.status === 'attention') &&
                                item.remediationHint && (
                                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-amber-950">
                                    <div className="flex items-start gap-1.5">
                                      <Info
                                        className="h-3.5 w-3.5 text-amber-700 shrink-0 mt-0.5"
                                        aria-hidden="true"
                                      />
                                      <span>{item.remediationHint}</span>
                                    </div>
                                    {stageTarget && onOpenStageModal && !isTerminalState && (
                                      <button
                                        type="button"
                                        onClick={() => onOpenStageModal(stageTarget)}
                                        className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-900 hover:bg-amber-100 cursor-pointer shrink-0"
                                      >
                                        <Wrench className="h-3 w-3" aria-hidden="true" />
                                        <span>{resolveStageButtonLabel(stageTarget)}</span>
                                      </button>
                                    )}
                                  </div>
                                )}

                              {/* Saved Admin Observation */}
                              {item.observation && (
                                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 space-y-0.5">
                                  <div className="text-slate-800">
                                    <span className="font-semibold">Observação da equipe: </span>
                                    {item.observation}
                                  </div>
                                  {(item.updatedByName || item.updatedByEmail || item.updatedAt) && (
                                    <div className="text-[11px] text-slate-500">
                                      Registrado por{' '}
                                      {item.updatedByName || item.updatedByEmail || 'Admin'}
                                      {item.updatedAt
                                        ? ` em ${formatDateTimeBr(item.updatedAt)}`
                                        : ''}
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* Inline observation editor */}
                              {isEditing && (
                                <div
                                  className="rounded-lg border border-slate-300 bg-slate-50 p-3 space-y-2.5"
                                  data-testid={`note-editor-${item.key}`}
                                >
                                  <div>
                                    <label
                                      htmlFor={`obs-input-${item.key}`}
                                      className="block font-medium text-slate-800 mb-1"
                                    >
                                      Observação administrativa do item (máx. 600 caracteres)
                                    </label>
                                    <textarea
                                      id={`obs-input-${item.key}`}
                                      rows={2}
                                      maxLength={600}
                                      value={itemObservationDraft}
                                      onChange={(e) => setItemObservationDraft(e.target.value)}
                                      placeholder="Descreva o ajuste necessário, evidência adicional ou conferência visual realizada..."
                                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                                    />
                                  </div>

                                  <label className="inline-flex items-center gap-2 text-slate-800 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={itemManualAttentionDraft}
                                      onChange={(e) =>
                                        setItemManualAttentionDraft(e.target.checked)
                                      }
                                      className="h-4 w-4 rounded border-slate-300 accent-rose-600"
                                    />
                                    <span>
                                      Sinalizar <strong>Atenção necessária</strong> neste item
                                      (bloqueia aprovação até ser resolvido)
                                    </span>
                                  </label>

                                  <div className="flex justify-end gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setEditingKey(null)}
                                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                    >
                                      Cancelar
                                    </button>
                                    <button
                                      type="button"
                                      disabled={savingItem}
                                      data-testid={`save-note-btn-${item.key}`}
                                      onClick={() => void handleSaveItemNote(item.key)}
                                      className="rounded-lg bg-[#F5B731] px-3.5 py-1.5 font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 cursor-pointer"
                                    >
                                      {savingItem ? 'Salvando...' : 'Salvar observação'}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>

              {/* Final Approval / Adjustment Request Decision Panel */}
              {!isTerminalState && (
                <section
                  aria-label="Conclusão da Homologação"
                  data-testid="homologation-decision-panel"
                  className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
                >
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Parecer Final de Homologação Administrativa
                    </h3>
                    <p className="text-slate-600 mt-0.5">
                      Registre ajustes pendentes ou conclua a homologação quando 100% dos itens
                      obrigatórios estiverem aprovados. A entrega definitiva ao cliente acontecerá
                      somente na Etapa 08.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="homologation-final-notes"
                      className="block font-medium text-slate-700 mb-1"
                    >
                      Observações finais ou lista de ajustes solicitados (obrigatório para solicitar
                      ajustes; máx. 2000 caracteres)
                    </label>
                    <textarea
                      id="homologation-final-notes"
                      rows={3}
                      maxLength={2000}
                      value={finalNotes}
                      onChange={(e) => setFinalNotes(e.target.value)}
                      placeholder="Ex: Todos os produtos, combos e cardápio público validados; pronto para Etapa 08. Ou descreva os pontos a corrigir..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                    <div className="text-[11px] text-slate-500">
                      {effectiveSummary.readyForApproval
                        ? 'Todos os bloqueios zerados. Aprovação administrativa liberada.'
                        : `Aprovação bloqueada enquanto houver ${effectiveSummary.pending} item(ns) pendente(s) e ${effectiveSummary.attention} com atenção.`}
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={submittingAction !== null}
                        data-testid="request-adjustments-btn"
                        onClick={() => void handleSubmitDecision('request_adjustments')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-4 py-2 font-semibold text-rose-900 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                      >
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {submittingAction === 'request_adjustments'
                            ? 'Registrando...'
                            : 'Solicitar ajustes'}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={!effectiveSummary.readyForApproval || submittingAction !== null}
                        data-testid="approve-homologation-btn"
                        onClick={() => void handleSubmitDecision('approve')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5B731] px-4 py-2 font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {submittingAction === 'approve'
                            ? 'Homologando...'
                            : 'Concluir homologação (Apta)'}
                        </span>
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {/* Immutable Homologation History */}
              <section
                aria-label="Histórico de Homologações"
                data-testid="homologation-runs-history"
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-slate-900 text-sm">
                    <History className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
                    <span>Histórico de Homologações (Auditável e Imutável)</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500">
                    {data.runs.length} registro(s)
                  </span>
                </div>

                {data.runs.length === 0 ? (
                  <p className="text-slate-500 py-1">
                    Nenhuma homologação ou solicitação de ajuste foi registrada para esta loja ainda.
                  </p>
                ) : (
                  <ol className="space-y-2">
                    {data.runs.map((run) => (
                      <li
                        key={run.id}
                        className={`rounded-lg border p-3 space-y-1 ${
                          run.result === 'approved'
                            ? 'border-emerald-200 bg-emerald-50/50'
                            : 'border-rose-200 bg-rose-50/50'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {run.result === 'approved'
                              ? 'Homologação aprovada'
                              : 'Ajustes solicitados'}
                            {typeof run.summary?.approved === 'number' &&
                            typeof run.summary?.applicableTotal === 'number'
                              ? ` · ${run.summary.approved}/${run.summary.applicableTotal} itens aprovados`
                              : ''}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                            {formatDateTimeBr(run.created_at)}
                          </span>
                        </div>
                        {run.notes && <p className="text-slate-700 leading-relaxed">{run.notes}</p>}
                        <p className="text-[11px] text-slate-600">
                          Responsável:{' '}
                          <span className="font-medium text-slate-800">
                            {run.actor_admin_name || run.actor_admin_email}
                          </span>
                          {run.actor_admin_email && run.actor_admin_name !== run.actor_admin_email
                            ? ` (${run.actor_admin_email})`
                            : ''}
                        </p>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </>
          )}
        </div>

        {/* Footer */}
        <footer className="px-4 sm:px-6 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
          >
            Fechar
          </button>
        </footer>
      </div>
    </div>
  );
}
