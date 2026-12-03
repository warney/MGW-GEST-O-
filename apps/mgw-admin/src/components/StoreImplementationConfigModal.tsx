import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Lock,
  MapPin,
  Save,
  ShieldCheck,
  Store,
  Truck,
  X,
} from 'lucide-react';
import { SegmentIndicator } from './SegmentIndicator';
import { StatusIndicator } from './StatusIndicator';
import {
  fetchStoreImplementationStoreProfile,
  isPendingMigrationError,
  saveStoreImplementationStoreProfile,
} from '../services/adminApi';
import { formatDateTimeBr } from '../services/rbac';
import {
  BRAZIL_TIMEZONES,
  composeUnifiedStoreAddress,
  evaluateStoreDataCompleteness,
  hasStoreFormUnsavedChanges,
  OPENING_HOURS_PRESETS,
  resolveStoreDataStatusMeta,
  resolveStoreImplementationStatusLabel,
  validateStoreImplementationProfileForm,
  type StoreDataProgressMode,
  type StoreImplementationStoreFormValues,
  type StoreImplementationStoreProfileResponse,
} from '../services/storeImplementation';

interface StoreImplementationConfigModalProps {
  implementationId: string;
  establishmentName: string;
  onClose: () => void;
  onSaved: (message: string) => Promise<void> | void;
}

const EMPTY_FORM_VALUES: StoreImplementationStoreFormValues = {
  store_name: '',
  responsible_name: '',
  phone_whatsapp: '',
  address: '',
  description: '',
  opening_hours: '',
  pix_key: '',
  is_open: true,
  accepts_delivery: true,
  accepts_pickup: true,
  delivery_fee: 5,
  minimum_order_amount: 15,
  timezone: 'America/Manaus',
  start_date: new Date().toISOString().slice(0, 10),
  daily_goal: 800,
  monthly_goal: 18000,
  x_salada_price: 22,
};

export function StoreImplementationConfigModal({
  implementationId,
  establishmentName,
  onClose,
  onSaved,
}: StoreImplementationConfigModalProps) {
  const [loading, setLoading] = useState(true);
  const [pendingMigration, setPendingMigration] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [profile, setProfile] = useState<StoreImplementationStoreProfileResponse | null>(null);

  const [initialValues, setInitialValues] =
    useState<StoreImplementationStoreFormValues>(EMPTY_FORM_VALUES);
  const [values, setValues] = useState<StoreImplementationStoreFormValues>(EMPTY_FORM_VALUES);

  const [initialProgressMode, setInitialProgressMode] = useState<StoreDataProgressMode>('auto');
  const [progressMode, setProgressMode] = useState<StoreDataProgressMode>('auto');
  const [initialReviewNote, setInitialReviewNote] = useState('');
  const [reviewNote, setReviewNote] = useState('');

  // Optional structured address composer helper (outputs to unified digital_menu_settings.address)
  const [addressHelperOpen, setAddressHelperOpen] = useState(false);
  const [addrStreet, setAddrStreet] = useState('');
  const [addrNumber, setAddrNumber] = useState('');
  const [addrNeighborhood, setAddrNeighborhood] = useState('');
  const [addrComplement, setAddrComplement] = useState('');
  const [addrCityState, setAddrCityState] = useState('');
  const [addrCep, setAddrCep] = useState('');

  const [copiedTenantId, setCopiedTenantId] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveErrors, setSaveErrors] = useState<string[]>([]);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const loadStoreProfile = useCallback(async () => {
    setLoading(true);
    setPendingMigration(false);
    setLoadError(null);
    setSaveErrors([]);
    try {
      const data = await fetchStoreImplementationStoreProfile(implementationId);
      setProfile(data);

      const loadedValues: StoreImplementationStoreFormValues = {
        store_name: data.storeProfile.store_name ?? '',
        responsible_name: data.storeProfile.responsible_name ?? '',
        phone_whatsapp: data.storeProfile.phone_whatsapp ?? '',
        address: data.storeProfile.address ?? '',
        description: data.storeProfile.description ?? '',
        opening_hours: data.storeProfile.opening_hours ?? '',
        pix_key: data.storeProfile.pix_key ?? '',
        is_open: Boolean(data.storeProfile.is_open),
        accepts_delivery: Boolean(data.storeProfile.accepts_delivery),
        accepts_pickup: Boolean(data.storeProfile.accepts_pickup),
        delivery_fee: Number(data.storeProfile.delivery_fee ?? 5),
        minimum_order_amount: Number(data.storeProfile.minimum_order_amount ?? 15),
        timezone: data.storeProfile.timezone || 'America/Manaus',
        start_date: data.storeProfile.start_date || new Date().toISOString().slice(0, 10),
        daily_goal: Number(data.storeProfile.daily_goal ?? 800),
        monthly_goal: Number(data.storeProfile.monthly_goal ?? 18000),
        x_salada_price: Number(data.storeProfile.x_salada_price ?? 22),
      };

      const initialMode: StoreDataProgressMode =
        data.implementation.store_data_status === 'pending_review'
          ? 'pending_review'
          : data.implementation.store_data_status === 'in_progress'
            ? 'in_progress'
            : data.implementation.store_data_status === 'configured'
              ? 'configured'
              : 'auto';

      const loadedNote = data.implementation.store_data_review_note ?? '';

      setInitialValues(loadedValues);
      setValues(loadedValues);
      setInitialProgressMode(initialMode);
      setProgressMode(initialMode);
      setInitialReviewNote(loadedNote);
      setReviewNote(loadedNote);
    } catch (err) {
      if (isPendingMigrationError(err)) {
        setPendingMigration(true);
      } else {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Não foi possível carregar os dados atuais do estabelecimento.',
        );
      }
    } finally {
      setLoading(false);
    }
  }, [implementationId]);

  useEffect(() => {
    void loadStoreProfile();
  }, [loadStoreProfile]);

  const isReadOnly =
    profile?.implementation.status === 'completed' ||
    profile?.implementation.status === 'cancelled';

  const completeness = useMemo(() => evaluateStoreDataCompleteness(values), [values]);

  const isDirty = useMemo(() => {
    if (loading || !profile || isReadOnly) return false;
    return hasStoreFormUnsavedChanges({
      initial: initialValues,
      current: values,
      initialProgressMode,
      currentProgressMode: progressMode,
      initialReviewNote,
      currentReviewNote: reviewNote,
    });
  }, [
    loading,
    profile,
    isReadOnly,
    initialValues,
    values,
    initialProgressMode,
    progressMode,
    initialReviewNote,
    reviewNote,
  ]);

  const requestClose = () => {
    if (saving) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  };

  const handleCopyTenantId = async () => {
    if (!profile?.identity.tenant_id) return;
    try {
      await navigator.clipboard.writeText(profile.identity.tenant_id);
      setCopiedTenantId(true);
      setTimeout(() => setCopiedTenantId(false), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  const handleApplyAddressHelper = () => {
    const composed = composeUnifiedStoreAddress({
      street: addrStreet,
      number: addrNumber,
      neighborhood: addrNeighborhood,
      complement: addrComplement,
      cityState: addrCityState,
      cep: addrCep,
    });
    if (composed) {
      setValues((prev) => ({ ...prev, address: composed }));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile || isReadOnly || saving) return;

    const validation = validateStoreImplementationProfileForm({
      values,
      businessSegment: profile.identity.business_segment,
      progressMode,
      reviewNote,
    });

    if (!validation.valid) {
      setSaveErrors(validation.errors);
      return;
    }

    setSaving(true);
    setSaveErrors([]);
    try {
      const result = await saveStoreImplementationStoreProfile({
        implementationId,
        values: {
          ...values,
          store_name: values.store_name.trim(),
          responsible_name: values.responsible_name.trim(),
          phone_whatsapp: values.phone_whatsapp.trim(),
          address: values.address.trim(),
          description: values.description.trim(),
          opening_hours: values.opening_hours.trim(),
          pix_key: values.pix_key.trim().replace(/\s+/g, ' '),
        },
        progressMode,
        reviewNote: reviewNote.trim(),
      });

      const statusMeta = resolveStoreDataStatusMeta(result.storeDataStatus);
      await onSaved(
        `Dados comerciais de "${values.store_name.trim()}" salvos diretamente no estabelecimento (${statusMeta.label}).`,
      );
      onClose();
    } catch (err) {
      setSaveErrors([
        err instanceof Error
          ? err.message
          : 'Erro ao salvar os dados cadastrais e comerciais da loja.',
      ]);
    } finally {
      setSaving(false);
    }
  };

  const savedStatusMeta = resolveStoreDataStatusMeta(profile?.implementation.store_data_status);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Configurar dados da loja ${establishmentName}`}
      onClick={requestClose}
    >
      <div
        data-testid="store-config-modal"
        className="w-full max-w-4xl max-h-[94vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500">
              <span>Etapa 03 · Cadastro e Dados Comerciais</span>
              {profile && (
                <>
                  <span aria-hidden="true">·</span>
                  <SegmentIndicator segment={profile.identity.business_segment} />
                </>
              )}
            </div>
            <h2 className="text-lg font-bold text-slate-900">
              Configurar dados da loja — {profile?.identity.tenant_name || establishmentName}
            </h2>
            <p className="text-xs text-slate-500">
              Edição direta no registro original do estabelecimento (MGW Gestão e Cardápio Digital).
            </p>
          </div>

          <button
            type="button"
            onClick={requestClose}
            data-testid="close-store-config-btn"
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            aria-label="Fechar configuração de dados da loja"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Unsaved Changes Confirmation Banner */}
        {confirmDiscardOpen && (
          <div
            data-testid="unsaved-changes-confirm"
            role="alert"
            className="rounded-xl border border-amber-400 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-semibold">Há alterações não salvas nos dados desta loja.</p>
                <p className="text-amber-900 mt-0.5">
                  Se fechar agora, as alterações digitadas nesta sessão serão descartadas.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmDiscardOpen(false)}
                className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-semibold text-slate-800 hover:bg-amber-100 cursor-pointer"
              >
                Continuar editando
              </button>
              <button
                type="button"
                data-testid="discard-unsaved-changes-btn"
                onClick={onClose}
                className="rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-700 cursor-pointer"
              >
                Descartar alterações
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="space-y-3 py-4" data-testid="store-config-loading">
            <div className="h-20 rounded-xl bg-slate-100 animate-pulse" />
            <div className="h-28 rounded-xl bg-slate-100 animate-pulse" />
            <div className="h-48 rounded-xl bg-slate-100 animate-pulse" />
          </div>
        ) : pendingMigration ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-2">
            <p className="font-semibold">
              Migration da Etapa 03 pendente no Supabase remoto
            </p>
            <p className="leading-relaxed">
              Aplique a migration{' '}
              <code className="font-mono text-[11px]">
                20261202200000_mgw_admin_store_implementations_stage3_store_data.sql
              </code>{' '}
              no ambiente Supabase para habilitar a leitura e gravação segura dos dados cadastrais e operacionais da loja.
            </p>
          </div>
        ) : loadError || !profile ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-xs text-rose-800 space-y-2"
          >
            <p className="font-semibold">Não foi possível abrir o cadastro desta loja</p>
            <p>{loadError || 'Solicitação ou estabelecimento não localizado.'}</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5 text-xs">
            {/* Locked Establishment & Ownership Identity Banner */}
            <div
              data-testid="locked-identity-banner"
              className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-slate-900">
                  <ShieldCheck className="h-4 w-4 text-amber-700" aria-hidden="true" />
                  <span>Identidade Original do Estabelecimento (Somente leitura)</span>
                </div>
                <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-mono text-slate-600">
                  <Lock className="h-3 w-3 text-slate-500" aria-hidden="true" />
                  <span>Sem duplicação ou troca de titularidade</span>
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <span className="text-slate-500">ID do Estabelecimento (tenant_id)</span>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <code
                      data-testid="locked-tenant-id"
                      className="font-mono text-[11px] text-slate-900 truncate"
                      title={profile.identity.tenant_id}
                    >
                      {profile.identity.tenant_id}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopyTenantId()}
                      className="rounded border border-slate-200 bg-white p-1 text-slate-600 hover:text-slate-900 cursor-pointer shrink-0"
                      title="Copiar tenant_id"
                      aria-label="Copiar tenant_id"
                    >
                      {copiedTenantId ? (
                        <Check className="h-3 w-3 text-emerald-700" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <span className="text-slate-500">Slug da Loja / Cardápio</span>
                  <p className="font-mono text-slate-900 mt-0.5 truncate">
                    {profile.identity.tenant_slug}
                    {profile.storeProfile.digital_menu_slug &&
                    profile.storeProfile.digital_menu_slug !== profile.identity.tenant_slug
                      ? ` · menu: ${profile.storeProfile.digital_menu_slug}`
                      : ''}
                  </p>
                </div>

                <div>
                  <span className="text-slate-500">E-mail do Proprietário</span>
                  <p className="font-mono text-slate-900 mt-0.5 break-all">
                    {profile.identity.registered_email || profile.identity.owner_email || '—'}
                  </p>
                </div>

                <div>
                  <span className="text-slate-500">ID do Proprietário (Auth)</span>
                  <p className="font-mono text-[11px] text-slate-700 mt-0.5 truncate">
                    {profile.identity.owner_user_id || 'Não vinculado'}
                  </p>
                </div>

                <div>
                  <span className="text-slate-500">Assinatura & Status da Solicitação</span>
                  <p className="text-slate-900 mt-0.5">
                    <span className="font-mono">{profile.identity.plan_code || '—'}</span>
                    {' · '}
                    <span>{resolveStoreImplementationStatusLabel(profile.implementation.status)}</span>
                  </p>
                </div>

                <div>
                  <span className="text-slate-500">Cardápio Digital (Publicação)</span>
                  <p className="text-slate-900 mt-0.5">
                    {profile.storeProfile.digital_menu_active
                      ? 'Publicado no link da loja'
                      : 'Aguardando ativação (preservado nesta etapa)'}
                  </p>
                </div>
              </div>
            </div>

            {isReadOnly && (
              <div
                role="status"
                className="rounded-xl border border-slate-300 bg-slate-100 px-4 py-3 flex items-center gap-2.5 text-slate-700"
              >
                <Lock className="h-4 w-4 text-slate-600 shrink-0" aria-hidden="true" />
                <span>
                  Esta solicitação encontra-se em estado final ({resolveStoreImplementationStatusLabel(profile.implementation.status)}). Os dados estão bloqueados para edição nesta tela.
                </span>
              </div>
            )}

            {/* Real-time Completeness & Store Data Progress Card */}
            <div
              data-testid="store-completeness-card"
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-slate-900">
                      Checklist de Dados Obrigatórios da Loja
                    </h3>
                    <StatusIndicator
                      status={profile.implementation.store_data_status}
                      labelOverride={savedStatusMeta.label}
                      toneOverride={savedStatusMeta.tone}
                    />
                  </div>
                  <p className="text-slate-500">
                    {completeness.completedCount} de {completeness.totalCount} itens essenciais preenchidos ({completeness.percent}%)
                    {profile.implementation.store_data_updated_at
                      ? ` · Última atualização: ${formatDateTimeBr(profile.implementation.store_data_updated_at)}`
                      : ''}
                  </p>
                </div>

                <span
                  data-testid="completeness-percent-badge"
                  className={`font-mono text-xs font-bold px-2.5 py-1 rounded-md border tabular-nums self-start ${
                    completeness.isReadyForConfigured
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                      : 'border-amber-300 bg-amber-50 text-amber-800'
                  }`}
                >
                  {completeness.completedCount}/{completeness.totalCount} obrigatórios
                </span>
              </div>

              {/* Progress bar */}
              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    completeness.isReadyForConfigured ? 'bg-emerald-500' : 'bg-[#F5B731]'
                  }`}
                  style={{ width: `${completeness.percent}%` }}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {completeness.items.map((item) => (
                  <div
                    key={item.key}
                    className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 ${
                      item.satisfied
                        ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                        : 'border-amber-200 bg-amber-50/60 text-amber-900'
                    }`}
                  >
                    {item.satisfied ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 text-amber-700 shrink-0" aria-hidden="true" />
                    )}
                    <span className="font-medium">{item.label}</span>
                  </div>
                ))}
              </div>
            </div>

            {saveErrors.length > 0 && (
              <div
                role="alert"
                data-testid="store-config-errors"
                className="rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-rose-800 space-y-1"
              >
                <p className="font-semibold">Verifique os campos antes de salvar:</p>
                <ul className="list-disc pl-4 space-y-0.5">
                  {saveErrors.map((errMsg, idx) => (
                    <li key={idx}>{errMsg}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Section 1: Commercial Data & Contact */}
            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <Store className="h-4 w-4 text-amber-700" aria-hidden="true" />
                  <h3 className="font-semibold text-slate-900">1. Dados Comerciais e Contato</h3>
                </div>
                <span className="text-[11px] text-slate-500">
                  CPF/CNPJ não é utilizado no esquema atual de estabelecimentos.
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="store-name-input" className="font-medium text-slate-700">
                      Nome comercial da loja *
                    </label>
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {values.store_name.length}/80
                    </span>
                  </div>
                  <input
                    id="store-name-input"
                    data-testid="store-name-input"
                    type="text"
                    required
                    disabled={isReadOnly}
                    maxLength={80}
                    value={values.store_name}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, store_name: e.target.value }))
                    }
                    placeholder="Ex: Burger Artesanal da Vila"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="responsible-name-input"
                      className="font-medium text-slate-700"
                    >
                      Responsável identificado *
                    </label>
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {values.responsible_name.length}/120
                    </span>
                  </div>
                  <input
                    id="responsible-name-input"
                    data-testid="responsible-name-input"
                    type="text"
                    required
                    disabled={isReadOnly}
                    maxLength={120}
                    value={values.responsible_name}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, responsible_name: e.target.value }))
                    }
                    placeholder="Nome do proprietário ou gestor"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                  />
                </div>

                <div>
                  <label
                    htmlFor="whatsapp-input"
                    className="block font-medium text-slate-700 mb-1"
                  >
                    WhatsApp / Telefone de pedidos (com DDD) *
                  </label>
                  <input
                    id="whatsapp-input"
                    data-testid="whatsapp-input"
                    type="text"
                    disabled={isReadOnly}
                    maxLength={32}
                    value={values.phone_whatsapp}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, phone_whatsapp: e.target.value }))
                    }
                    placeholder="Ex: (92) 99123-4567"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="pix-key-input" className="font-medium text-slate-700">
                      Chave Pix para pedidos (opcional)
                    </label>
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {values.pix_key.length}/140
                    </span>
                  </div>
                  <input
                    id="pix-key-input"
                    data-testid="pix-key-input"
                    type="text"
                    disabled={isReadOnly}
                    maxLength={140}
                    value={values.pix_key}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, pix_key: e.target.value }))
                    }
                    placeholder="E-mail, telefone, chave aleatória ou CNPJ Pix"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                  />
                </div>

                <div className="md:col-span-2">
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="store-description-input"
                      className="font-medium text-slate-700"
                    >
                      Frase de apresentação / Descrição curta
                    </label>
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {values.description.length}/300
                    </span>
                  </div>
                  <textarea
                    id="store-description-input"
                    data-testid="store-description-input"
                    rows={2}
                    disabled={isReadOnly}
                    maxLength={300}
                    value={values.description}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, description: e.target.value }))
                    }
                    placeholder="Apresentação exibida no cabeçalho do Cardápio Digital..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                  />
                </div>
              </div>
            </section>

            {/* Section 2: Address & Timezone */}
            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-amber-700" aria-hidden="true" />
                  <h3 className="font-semibold text-slate-900">2. Endereço e Fuso Horário</h3>
                </div>

                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={() => setAddressHelperOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    <span>Montar endereço por partes</span>
                    {addressHelperOpen ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>

              {addressHelperOpen && !isReadOnly && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-3">
                  <p className="text-[11px] text-slate-600">
                    Auxiliar de formatação: preencha os blocos abaixo para preencher o endereço unificado exigido pelo Cardápio Digital.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      value={addrStreet}
                      onChange={(e) => setAddrStreet(e.target.value)}
                      placeholder="Rua / Avenida / Logradouro"
                      className="sm:col-span-2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    />
                    <input
                      type="text"
                      value={addrNumber}
                      onChange={(e) => setAddrNumber(e.target.value)}
                      placeholder="Número"
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    />
                    <input
                      type="text"
                      value={addrNeighborhood}
                      onChange={(e) => setAddrNeighborhood(e.target.value)}
                      placeholder="Bairro"
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    />
                    <input
                      type="text"
                      value={addrComplement}
                      onChange={(e) => setAddrComplement(e.target.value)}
                      placeholder="Complemento (opcional)"
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    />
                    <input
                      type="text"
                      value={addrCityState}
                      onChange={(e) => setAddrCityState(e.target.value)}
                      placeholder="Cidade / UF (ex: Manaus/AM)"
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    />
                    <input
                      type="text"
                      value={addrCep}
                      onChange={(e) => setAddrCep(e.target.value)}
                      placeholder="CEP (opcional)"
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    />
                    <div className="sm:col-span-2 flex justify-end">
                      <button
                        type="button"
                        onClick={handleApplyAddressHelper}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                      >
                        Aplicar no campo endereço
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                <div className="md:col-span-2">
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="store-address-input" className="font-medium text-slate-700">
                      Endereço completo da loja *
                    </label>
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {values.address.length}/240
                    </span>
                  </div>
                  <input
                    id="store-address-input"
                    data-testid="store-address-input"
                    type="text"
                    disabled={isReadOnly}
                    maxLength={240}
                    value={values.address}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, address: e.target.value }))
                    }
                    placeholder="Ex: Av. Djalma Batista, 1200 - Chapada - Manaus/AM · CEP 69050-010"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                  />
                </div>

                <div>
                  <label
                    htmlFor="store-timezone-select"
                    className="block font-medium text-slate-700 mb-1"
                  >
                    Fuso horário (MGW Gestão) *
                  </label>
                  <select
                    id="store-timezone-select"
                    data-testid="store-timezone-select"
                    disabled={isReadOnly}
                    value={values.timezone}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, timezone: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                  >
                    {BRAZIL_TIMEZONES.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                    {!BRAZIL_TIMEZONES.some((tz) => tz.value === values.timezone) && (
                      <option value={values.timezone}>{values.timezone}</option>
                    )}
                  </select>
                </div>
              </div>
            </section>

            {/* Section 3: Hours, Delivery & Pickup */}
            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <Truck className="h-4 w-4 text-amber-700" aria-hidden="true" />
                  <h3 className="font-semibold text-slate-900">
                    3. Funcionamento, Entrega e Retirada
                  </h3>
                </div>

                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    data-testid="store-is-open-checkbox"
                    disabled={isReadOnly}
                    checked={values.is_open}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, is_open: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                  />
                  <span className="font-medium text-slate-700">
                    Loja sinalizada como Aberta no cardápio
                  </span>
                </label>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="opening-hours-input"
                    className="font-medium text-slate-700"
                  >
                    Dias e horários de funcionamento *
                  </label>
                  <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                    {values.opening_hours.length}/160
                  </span>
                </div>
                <input
                  id="opening-hours-input"
                  data-testid="opening-hours-input"
                  type="text"
                  disabled={isReadOnly}
                  maxLength={160}
                  value={values.opening_hours}
                  onChange={(e) =>
                    setValues((prev) => ({ ...prev, opening_hours: e.target.value }))
                  }
                  placeholder="Ex: Ter a Dom · 18:00 às 23:30"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                />

                {!isReadOnly && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {OPENING_HOURS_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() =>
                          setValues((prev) => ({ ...prev, opening_hours: preset }))
                        }
                        className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700 hover:bg-amber-50 hover:border-amber-300 cursor-pointer"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-end">
                <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="accepts-delivery-checkbox"
                    disabled={isReadOnly}
                    checked={values.accepts_delivery}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, accepts_delivery: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                  />
                  <span className="font-medium text-slate-800">Aceita Entrega</span>
                </label>

                <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid="accepts-pickup-checkbox"
                    disabled={isReadOnly}
                    checked={values.accepts_pickup}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, accepts_pickup: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                  />
                  <span className="font-medium text-slate-800">Aceita Retirada</span>
                </label>

                <div>
                  <label
                    htmlFor="delivery-fee-input"
                    className="block font-medium text-slate-700 mb-1"
                  >
                    Taxa de entrega padrão (R$)
                  </label>
                  <input
                    id="delivery-fee-input"
                    data-testid="delivery-fee-input"
                    type="number"
                    min={0}
                    max={1000}
                    step="0.50"
                    disabled={isReadOnly}
                    value={values.delivery_fee}
                    onChange={(e) =>
                      setValues((prev) => ({
                        ...prev,
                        delivery_fee: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums disabled:bg-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                  />
                </div>

                <div>
                  <label
                    htmlFor="minimum-order-input"
                    className="block font-medium text-slate-700 mb-1"
                  >
                    Pedido mínimo (R$)
                  </label>
                  <input
                    id="minimum-order-input"
                    data-testid="minimum-order-input"
                    type="number"
                    min={0}
                    max={10000}
                    step="0.50"
                    disabled={isReadOnly}
                    value={values.minimum_order_amount}
                    onChange={(e) =>
                      setValues((prev) => ({
                        ...prev,
                        minimum_order_amount: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums disabled:bg-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                  />
                </div>
              </div>
            </section>

            {/* Section 4: MGW Gestão Operational Parameters */}
            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
                <Clock className="h-4 w-4 text-amber-700" aria-hidden="true" />
                <h3 className="font-semibold text-slate-900">
                  4. Parâmetros Operacionais do MGW Gestão
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div>
                  <label
                    htmlFor="start-date-input"
                    className="block font-medium text-slate-700 mb-1"
                  >
                    Data de início das operações
                  </label>
                  <input
                    id="start-date-input"
                    data-testid="start-date-input"
                    type="date"
                    disabled={isReadOnly}
                    value={values.start_date}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, start_date: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums disabled:bg-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                  />
                </div>

                <div>
                  <label
                    htmlFor="daily-goal-input"
                    className="block font-medium text-slate-700 mb-1"
                  >
                    Meta diária (R$)
                  </label>
                  <input
                    id="daily-goal-input"
                    data-testid="daily-goal-input"
                    type="number"
                    min={0}
                    step="10"
                    disabled={isReadOnly}
                    value={values.daily_goal}
                    onChange={(e) =>
                      setValues((prev) => ({
                        ...prev,
                        daily_goal: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums disabled:bg-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                  />
                </div>

                <div>
                  <label
                    htmlFor="monthly-goal-input"
                    className="block font-medium text-slate-700 mb-1"
                  >
                    Meta mensal (R$)
                  </label>
                  <input
                    id="monthly-goal-input"
                    data-testid="monthly-goal-input"
                    type="number"
                    min={0}
                    step="50"
                    disabled={isReadOnly}
                    value={values.monthly_goal}
                    onChange={(e) =>
                      setValues((prev) => ({
                        ...prev,
                        monthly_goal: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums disabled:bg-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                  />
                </div>

                {profile.identity.business_segment !== 'adega' && (
                  <div>
                    <label
                      htmlFor="xsalada-price-input"
                      className="block font-medium text-slate-700 mb-1"
                    >
                      Preço base X-Salada (R$)
                    </label>
                    <input
                      id="xsalada-price-input"
                      data-testid="xsalada-price-input"
                      type="number"
                      min={0.5}
                      max={10000}
                      step="0.50"
                      disabled={isReadOnly}
                      value={values.x_salada_price}
                      onChange={(e) =>
                        setValues((prev) => ({
                          ...prev,
                          x_salada_price: Number(e.target.value),
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums disabled:bg-slate-100 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                    />
                  </div>
                )}
              </div>
            </section>

            {/* Progress Status Decision (never auto-completes overall implementation) */}
            {!isReadOnly && (
              <section className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-slate-900">
                      Situação desta etapa de Dados da Loja
                    </h3>
                    <p className="text-slate-500">
                      Salva o progresso desta etapa sem concluir automaticamente a solicitação de implantação.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="store-progress-mode-select"
                      className="block font-medium text-slate-700 mb-1"
                    >
                      Estado ao salvar
                    </label>
                    <select
                      id="store-progress-mode-select"
                      data-testid="store-progress-mode-select"
                      value={progressMode}
                      onChange={(e) => setProgressMode(e.target.value as StoreDataProgressMode)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                    >
                      <option value="auto">
                        Automático (Dados configurados se completo, senão Em preenchimento)
                      </option>
                      <option value="in_progress">Salvar rascunho como Em preenchimento</option>
                      <option
                        value="configured"
                        disabled={!completeness.isReadyForConfigured}
                      >
                        Marcar como Dados configurados
                        {!completeness.isReadyForConfigured ? ' (complete os obrigatórios)' : ''}
                      </option>
                      <option value="pending_review">Marcar como Pendente de revisão</option>
                    </select>
                  </div>

                  {progressMode === 'pending_review' && (
                    <div>
                      <label
                        htmlFor="store-review-note-input"
                        className="block font-medium text-slate-700 mb-1"
                      >
                        Motivo da pendência de revisão *
                      </label>
                      <input
                        id="store-review-note-input"
                        data-testid="store-review-note-input"
                        type="text"
                        required
                        minLength={3}
                        maxLength={500}
                        value={reviewNote}
                        onChange={(e) => setReviewNote(e.target.value)}
                        placeholder="Ex: Confirmar número da loja e taxa de entrega com o cliente"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                      />
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* Modal Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
              <span className="text-[11px] text-slate-500">
                {isDirty ? 'Alterações pendentes de gravação.' : 'Sincronizado com o cadastro real.'}
              </span>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={requestClose}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  {isReadOnly ? 'Fechar' : 'Cancelar'}
                </button>

                {!isReadOnly && (
                  <button
                    type="submit"
                    disabled={saving}
                    data-testid="save-store-config-btn"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5B731] px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{saving ? 'Salvando dados...' : 'Salvar dados da loja'}</span>
                  </button>
                )}
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
