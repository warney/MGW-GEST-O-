export type StoreImplementationStatus =
  | 'awaiting_setup'
  | 'in_setup'
  | 'waiting_client_info'
  | 'in_review'
  | 'completed'
  | 'cancelled';

export type StoreImplementationEventType =
  | 'created'
  | 'status_changed'
  | 'assigned_admin'
  | 'deadline_updated'
  | 'notes_updated'
  | 'store_data_updated'
  | 'store_data_review_requested'
  | 'catalog_updated'
  | 'initial_stock_configured'
  | 'initial_stock_adjusted'
  | 'stock_product_config_updated'
  | 'stock_packaging_updated'
  | 'stock_status_updated'
  | 'branding_updated'
  | 'branding_promo_banner_updated'
  | 'branding_status_updated'
  | 'homologation_evaluated'
  | 'homologation_item_updated'
  | 'homologation_approved'
  | 'homologation_changes_requested';

export type StoreDataConfigStatus =
  | 'not_started'
  | 'in_progress'
  | 'configured'
  | 'pending_review';

export type StoreDataProgressMode = 'auto' | 'in_progress' | 'configured' | 'pending_review';

export interface StoreImplementationRequestRecord {
  id: string;
  tenant_id: string;
  owner_user_id?: string | null;
  establishment_name: string;
  tenant_slug: string;
  business_segment?: string | null;
  tenant_status?: string | null;
  tenant_created_at?: string | null;
  responsible_name: string;
  registered_email: string;
  requested_at: string;
  started_at?: string | null;
  delivery_deadline_at: string | null;
  completed_at?: string | null;
  cancelled_at?: string | null;
  status: StoreImplementationStatus;
  store_data_status?: StoreDataConfigStatus | null;
  store_data_review_note?: string | null;
  store_data_updated_at?: string | null;
  catalog_status?: import('./storeCatalog').CatalogConfigStatus | null;
  catalog_updated_at?: string | null;
  catalog_categories_count?: number;
  catalog_products_count?: number;
  catalog_active_products_count?: number;
  catalog_addon_groups_count?: number;
  catalog_combos_count?: number;
  stock_status?: import('./storeInitialStock').StockConfigStatus | null;
  stock_review_note?: string | null;
  stock_updated_at?: string | null;
  stock_tracked_products_count?: number;
  stock_configured_products_count?: number;
  branding_status?: import('./storeBranding').BrandingConfigStatus | null;
  branding_review_note?: string | null;
  branding_updated_at?: string | null;
  digital_menu_has_logo?: boolean;
  digital_menu_has_banner?: boolean;
  homologation_status?: import('./storeHomologation').HomologationStageStatus | null;
  homologation_summary?: Partial<import('./storeHomologation').HomologationSummary> | null;
  homologation_notes?: string | null;
  homologation_checked_at?: string | null;
  homologation_approved_at?: string | null;
  homologation_approved_by_email?: string | null;
  homologation_approved_by_name?: string | null;
  homologation_updated_at?: string | null;
  homologation_runs_count?: number;
  assigned_admin_id?: string | null;
  assigned_admin_email?: string | null;
  assigned_admin_name?: string | null;
  admin_notes?: string | null;
  last_status_reason?: string | null;
  subscription_status?: string | null;
  plan_code?: string | null;
  plan_amount_cents?: number | null;
  trial_ends_at?: string | null;
  current_period_end?: string | null;
  is_founder_account?: boolean;
  billing_exempt?: boolean;
  onboarding_completed?: boolean;
  shop_timezone?: string | null;
  shop_whatsapp?: string | null;
  shop_address?: string | null;
  shop_opening_hours?: string | null;
  digital_menu_slug?: string | null;
  digital_menu_active?: boolean;
  digital_menu_open?: boolean;
  accepts_delivery?: boolean;
  accepts_pickup?: boolean;
  is_overdue?: boolean;
  created_at?: string | null;
  updated_at?: string | null;
  // Optional Stage 03+ setup checklist flags (when present)
  configuration_checklist_completed?: boolean;
  products_configured_count?: number;
  categories_configured_count?: number;
  digital_menu_configured?: boolean;
  notes?: string | null;
}

export interface StoreImplementationHistoryEvent {
  id: string;
  implementation_id: string;
  tenant_id: string;
  event_type: StoreImplementationEventType;
  from_status: StoreImplementationStatus | null;
  to_status: StoreImplementationStatus | null;
  actor_admin_id: string | null;
  actor_admin_email: string;
  actor_admin_name: string;
  reason: string;
  notes_snapshot: string | null;
  previous_deadline_at: string | null;
  new_deadline_at: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface StoreImplementationDetailResponse {
  request: StoreImplementationRequestRecord;
  history: StoreImplementationHistoryEvent[];
}

export interface StoreImplementationCandidate {
  tenant_id: string;
  establishment_name: string;
  tenant_slug: string;
  business_segment: string | null;
  tenant_status: string;
  is_founder_account: boolean;
  billing_exempt: boolean;
  tenant_created_at: string;
  owner_user_id: string | null;
  responsible_name: string | null;
  registered_email: string | null;
  subscription_status: string | null;
  plan_code: string | null;
  active_implementation_id: string | null;
  active_implementation_status: StoreImplementationStatus | null;
  last_completed_implementation_id: string | null;
  last_completed_at: string | null;
}

export interface StoreImplementationAssignee {
  id: string;
  user_id: string;
  email: string;
  display_name: string;
  full_name: string;
  role: 'super_admin' | 'support';
}

export interface StoreDataStatusMeta {
  id: StoreDataConfigStatus;
  label: string;
  shortLabel: string;
  description: string;
  tone: 'neutral' | 'warning' | 'success' | 'danger';
}

export const STORE_DATA_STATUS_META: Record<StoreDataConfigStatus, StoreDataStatusMeta> = {
  not_started: {
    id: 'not_started',
    label: 'Não iniciado',
    shortLabel: 'Não iniciado',
    description: 'Nenhum dado comercial da loja foi configurado pela equipe MGW.',
    tone: 'neutral',
  },
  in_progress: {
    id: 'in_progress',
    label: 'Em preenchimento',
    shortLabel: 'Em preenchimento',
    description: 'Rascunho salvo com pendência de informações obrigatórias ou em edição.',
    tone: 'warning',
  },
  configured: {
    id: 'configured',
    label: 'Dados configurados',
    shortLabel: 'Configurado',
    description: 'Dados comerciais, contato, endereço e horários validados no cadastro real.',
    tone: 'success',
  },
  pending_review: {
    id: 'pending_review',
    label: 'Pendente de revisão',
    shortLabel: 'Pend. revisão',
    description: 'Necessita validação adicional ou confirmação de informação com o cliente.',
    tone: 'danger',
  },
};

export interface StoreImplementationStoreProfileResponse {
  implementation: {
    id: string;
    tenant_id: string;
    owner_user_id: string | null;
    status: StoreImplementationStatus;
    store_data_status: StoreDataConfigStatus;
    store_data_review_note: string;
    store_data_updated_at: string | null;
  };
  identity: {
    tenant_id: string;
    tenant_slug: string;
    tenant_name: string;
    business_segment: string;
    tenant_status: string;
    is_founder_account: boolean;
    billing_exempt: boolean;
    onboarding_completed: boolean;
    owner_user_id: string | null;
    registered_email: string;
    owner_email: string;
    subscription_status: string | null;
    plan_code: string | null;
  };
  storeProfile: StoreImplementationStoreFormValues & {
    digital_menu_slug: string;
    digital_menu_active: boolean;
  };
}

export interface StoreImplementationStoreFormValues {
  store_name: string;
  responsible_name: string;
  phone_whatsapp: string;
  address: string;
  description: string;
  opening_hours: string;
  pix_key: string;
  is_open: boolean;
  accepts_delivery: boolean;
  accepts_pickup: boolean;
  delivery_fee: number;
  minimum_order_amount: number;
  timezone: string;
  start_date: string;
  daily_goal: number;
  monthly_goal: number;
  x_salada_price: number;
}

export interface StoreDataCompletenessItem {
  key: string;
  label: string;
  satisfied: boolean;
  required: boolean;
}

export interface StoreDataCompletenessResult {
  items: StoreDataCompletenessItem[];
  completedCount: number;
  totalCount: number;
  percent: number;
  isReadyForConfigured: boolean;
  missingRequiredLabels: string[];
}

export const BRAZIL_TIMEZONES = [
  { value: 'America/Manaus', label: 'Amazonas / Roraima / Rondônia (America/Manaus)' },
  { value: 'America/Sao_Paulo', label: 'Brasília / Sudeste / Sul / Nordeste (America/Sao_Paulo)' },
  { value: 'America/Cuiaba', label: 'Mato Grosso / Mato Grosso do Sul (America/Cuiaba)' },
  { value: 'America/Belem', label: 'Pará / Amapá (America/Belem)' },
  { value: 'America/Fortaleza', label: 'Ceará / Maranhão / Piauí / RN / PB (America/Fortaleza)' },
  { value: 'America/Rio_Branco', label: 'Acre (America/Rio_Branco)' },
  { value: 'America/Noronha', label: 'Fernando de Noronha (America/Noronha)' },
] as const;

export const OPENING_HOURS_PRESETS = [
  'Todos os dias · 18:00 às 23:30',
  'Seg a Sáb · 18:00 às 23:30 · Dom 18:00 às 22:30',
  'Ter a Dom · 18:00 às 23:59',
  'Seg a Sex · 09:00 às 22:00 · Sáb e Dom 10:00 às 23:00',
] as const;

export interface StoreImplementationStatusMeta {
  id: StoreImplementationStatus;
  label: string;
  shortLabel: string;
  description: string;
  tone: 'warning' | 'accent' | 'neutral' | 'success' | 'danger';
}

export const STORE_IMPLEMENTATION_STATUS_ORDER: StoreImplementationStatus[] = [
  'awaiting_setup',
  'in_setup',
  'waiting_client_info',
  'in_review',
  'completed',
  'cancelled',
];

export const STORE_IMPLEMENTATION_STATUS_META: Record<
  StoreImplementationStatus,
  StoreImplementationStatusMeta
> = {
  awaiting_setup: {
    id: 'awaiting_setup',
    label: 'Aguardando implantação',
    shortLabel: 'Aguardando',
    description: 'Solicitação registrada e aguardando início pela equipe MGW.',
    tone: 'warning',
  },
  in_setup: {
    id: 'in_setup',
    label: 'Em implantação',
    shortLabel: 'Em implantação',
    description: 'Configuração inicial da loja em andamento pela equipe MGW.',
    tone: 'accent',
  },
  waiting_client_info: {
    id: 'waiting_client_info',
    label: 'Aguardando informações do cliente',
    shortLabel: 'Aguard. cliente',
    description: 'Pendente de envio de dados comerciais, cardápio ou arquivos pelo cliente.',
    tone: 'warning',
  },
  in_review: {
    id: 'in_review',
    label: 'Em revisão',
    shortLabel: 'Em revisão',
    description: 'Configuração executada e em validação final antes da entrega.',
    tone: 'neutral',
  },
  completed: {
    id: 'completed',
    label: 'Concluída',
    shortLabel: 'Concluída',
    description: 'Implantação validada e loja entregue operacional ao estabelecimento.',
    tone: 'success',
  },
  cancelled: {
    id: 'cancelled',
    label: 'Cancelada',
    shortLabel: 'Cancelada',
    description: 'Solicitação cancelada antes da conclusão da implantação.',
    tone: 'danger',
  },
};

export const VALID_STORE_IMPLEMENTATION_TRANSITIONS: Record<
  StoreImplementationStatus,
  StoreImplementationStatus[]
> = {
  awaiting_setup: ['in_setup', 'waiting_client_info', 'cancelled'],
  in_setup: ['waiting_client_info', 'in_review', 'completed', 'cancelled'],
  waiting_client_info: ['in_setup', 'in_review', 'cancelled'],
  in_review: ['in_setup', 'waiting_client_info', 'completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

export function doesTransitionRequireReason(nextStatus: StoreImplementationStatus): boolean {
  return nextStatus === 'waiting_client_info' || nextStatus === 'cancelled';
}

export function getAllowedNextStatuses(
  item: Pick<StoreImplementationRequestRecord, 'status' | 'started_at'>,
): StoreImplementationStatus[] {
  const candidates = VALID_STORE_IMPLEMENTATION_TRANSITIONS[item.status] ?? [];
  return candidates.filter((next) => {
    if ((next === 'in_review' || next === 'completed') && !item.started_at) {
      return false;
    }
    return true;
  });
}

export interface StoreImplementationKpis {
  totalRequests: number;
  awaitingSetup: number;
  inSetup: number;
  completed: number;
  overdueCount: number;
}

export const SLA_24_HOURS_MS = 24 * 60 * 60 * 1000;

export function compute24hDeadlineIso(startedAtIso: string | null | undefined): string | null {
  if (!startedAtIso) return null;
  const startedMs = Date.parse(startedAtIso);
  if (Number.isNaN(startedMs)) return null;
  return new Date(startedMs + SLA_24_HOURS_MS).toISOString();
}

export function isStoreImplementationOverdue(
  item: Pick<StoreImplementationRequestRecord, 'status' | 'delivery_deadline_at'>,
  nowMs = Date.now(),
): boolean {
  if (item.status === 'completed' || item.status === 'cancelled') return false;
  if (!item.delivery_deadline_at) return false;
  const deadlineMs = Date.parse(item.delivery_deadline_at);
  if (Number.isNaN(deadlineMs)) return false;
  return nowMs > deadlineMs;
}

export interface StoreImplementationSlaSummary {
  state: 'not_started' | 'on_time' | 'overdue' | 'completed' | 'cancelled';
  label: string;
  detail: string;
}

function formatDurationCompact(absMs: number): string {
  const totalMinutes = Math.max(1, Math.round(absMs / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 48) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${minutes}m`;
}

export function resolveStoreImplementationSlaStatus(
  item: Pick<
    StoreImplementationRequestRecord,
    'status' | 'started_at' | 'delivery_deadline_at' | 'completed_at'
  >,
  nowMs = Date.now(),
): StoreImplementationSlaSummary {
  if (item.status === 'cancelled') {
    return {
      state: 'cancelled',
      label: 'Cancelada',
      detail: 'Encerrada',
    };
  }

  if (item.status === 'completed') {
    if (item.delivery_deadline_at && item.completed_at) {
      const completedMs = Date.parse(item.completed_at);
      const deadlineMs = Date.parse(item.delivery_deadline_at);
      if (!Number.isNaN(completedMs) && !Number.isNaN(deadlineMs)) {
        return completedMs <= deadlineMs
          ? { state: 'completed', label: 'No prazo', detail: 'Concluída em até 24h' }
          : {
              state: 'completed',
              label: 'Após o prazo',
              detail: `+${formatDurationCompact(completedMs - deadlineMs)}`,
            };
      }
    }
    return {
      state: 'completed',
      label: 'Concluída',
      detail: 'Entrega validada',
    };
  }

  if (!item.delivery_deadline_at || !item.started_at) {
    return {
      state: 'not_started',
      label: 'Aguarda início',
      detail: '24h inicia no atendimento',
    };
  }

  const deadlineMs = Date.parse(item.delivery_deadline_at);
  if (Number.isNaN(deadlineMs)) {
    return {
      state: 'not_started',
      label: 'Prazo indisponível',
      detail: 'Data inválida',
    };
  }

  const diffMs = deadlineMs - nowMs;
  if (diffMs < 0) {
    return {
      state: 'overdue',
      label: 'Em atraso',
      detail: `Atrasada há ${formatDurationCompact(Math.abs(diffMs))}`,
    };
  }

  return {
    state: 'on_time',
    label: 'No prazo',
    detail: `Restam ${formatDurationCompact(diffMs)}`,
  };
}

export function computeStoreImplementationKpis(
  items: StoreImplementationRequestRecord[],
  nowMs = Date.now(),
): StoreImplementationKpis {
  let awaitingSetup = 0;
  let inSetup = 0;
  let completed = 0;
  let overdueCount = 0;

  for (const item of items) {
    if (item.status === 'awaiting_setup') awaitingSetup += 1;
    else if (item.status === 'in_setup') inSetup += 1;
    else if (item.status === 'completed') completed += 1;

    if (isStoreImplementationOverdue(item, nowMs)) {
      overdueCount += 1;
    }
  }

  return {
    totalRequests: items.length,
    awaitingSetup,
    inSetup,
    completed,
    overdueCount,
  };
}

export function sortStoreImplementationsForQueue(
  items: StoreImplementationRequestRecord[],
): StoreImplementationRequestRecord[] {
  return [...items].sort((a, b) => {
    const aAwaiting = a.status === 'awaiting_setup' ? 0 : 1;
    const bAwaiting = b.status === 'awaiting_setup' ? 0 : 1;
    if (aAwaiting !== bAwaiting) return aAwaiting - bAwaiting;

    const aTime = Date.parse(a.requested_at || '') || 0;
    const bTime = Date.parse(b.requested_at || '') || 0;
    if (aTime !== bTime) return aTime - bTime;

    return a.establishment_name.localeCompare(b.establishment_name, 'pt-BR');
  });
}

export function filterStoreImplementations(
  items: StoreImplementationRequestRecord[],
  options: {
    statusFilter: 'all' | 'overdue' | StoreImplementationStatus;
    searchQuery?: string;
    nowMs?: number;
  },
): StoreImplementationRequestRecord[] {
  const query = (options.searchQuery ?? '').trim().toLowerCase();
  const nowMs = options.nowMs ?? Date.now();

  const filtered = items.filter((item) => {
    if (options.statusFilter === 'overdue') {
      if (!isStoreImplementationOverdue(item, nowMs)) return false;
    } else if (options.statusFilter !== 'all' && item.status !== options.statusFilter) {
      return false;
    }

    if (query) {
      const haystacks = [
        item.establishment_name,
        item.tenant_slug,
        item.responsible_name,
        item.registered_email,
        item.assigned_admin_email ?? '',
        item.assigned_admin_name ?? '',
      ];
      if (!haystacks.some((val) => (val ?? '').toLowerCase().includes(query))) {
        return false;
      }
    }

    return true;
  });

  return sortStoreImplementationsForQueue(filtered);
}

export function canMarkStoreImplementationCompleted(
  item: StoreImplementationRequestRecord,
): { allowed: boolean; reason: string } {
  if (item.status === 'cancelled') {
    return {
      allowed: false,
      reason: 'Uma implantação cancelada não pode ser marcada como concluída.',
    };
  }

  if (item.status === 'completed') {
    return {
      allowed: false,
      reason: 'Esta implantação já foi concluída.',
    };
  }

  if (item.status === 'awaiting_setup' || item.status === 'waiting_client_info') {
    return {
      allowed: false,
      reason:
        'A implantação só pode ser concluída a partir de Em implantação ou Em revisão, após ter sido iniciada.',
    };
  }

  if (!item.started_at) {
    return {
      allowed: false,
      reason:
        'Não é possível marcar como concluída uma solicitação cuja implantação nunca foi iniciada.',
    };
  }

  // When detailed Stage 03+ setup flags are explicitly provided, validate them as well
  const hasExplicitSetupFlags =
    item.configuration_checklist_completed !== undefined ||
    item.categories_configured_count !== undefined ||
    item.products_configured_count !== undefined ||
    item.digital_menu_configured !== undefined;

  if (hasExplicitSetupFlags) {
    const hasChecklist = Boolean(item.configuration_checklist_completed);
    const hasCategories = (item.categories_configured_count ?? 0) > 0;
    const hasProducts = (item.products_configured_count ?? 0) > 0;
    const hasMenu = Boolean(item.digital_menu_configured);

    if (!hasChecklist || !hasCategories || !hasProducts || !hasMenu) {
      return {
        allowed: false,
        reason:
          'A implantação só pode ser marcada como concluída após a conclusão do processo real de configuração (dados, categorias, produtos e cardápio digital).',
      };
    }
  }

  return {
    allowed: true,
    reason: 'Requisitos de início e etapa anterior verificados para conclusão.',
  };
}

export function canTransitionStoreImplementationStatus(
  item: StoreImplementationRequestRecord,
  nextStatus: StoreImplementationStatus,
  reason = '',
): { allowed: boolean; reason: string } {
  if (item.status === nextStatus) {
    return { allowed: false, reason: 'A solicitação já se encontra neste estado.' };
  }

  if (item.status === 'completed' || item.status === 'cancelled') {
    return {
      allowed: false,
      reason: 'Solicitações concluídas ou canceladas não permitem novas movimentações.',
    };
  }

  const allowedTargets = VALID_STORE_IMPLEMENTATION_TRANSITIONS[item.status] ?? [];
  if (!allowedTargets.includes(nextStatus)) {
    return {
      allowed: false,
      reason: `Transição de "${resolveStoreImplementationStatusLabel(item.status)}" para "${resolveStoreImplementationStatusLabel(nextStatus)}" não permitida.`,
    };
  }

  if (nextStatus === 'in_review' && !item.started_at) {
    return {
      allowed: false,
      reason: 'Inicie a implantação antes de enviá-la para revisão.',
    };
  }

  if (nextStatus === 'completed') {
    const completionGuard = canMarkStoreImplementationCompleted(item);
    if (!completionGuard.allowed) return completionGuard;
  }

  if (doesTransitionRequireReason(nextStatus) && reason.trim().length < 3) {
    return {
      allowed: false,
      reason:
        nextStatus === 'cancelled'
          ? 'Informe uma justificativa obrigatória (mínimo 3 caracteres) para cancelar a solicitação.'
          : 'Informe o motivo ou pendência (mínimo 3 caracteres) aguardada do cliente.',
    };
  }

  return { allowed: true, reason: 'Transição válida.' };
}

export function resolveStoreImplementationStatusLabel(status: string): string {
  if (status in STORE_IMPLEMENTATION_STATUS_META) {
    return STORE_IMPLEMENTATION_STATUS_META[status as StoreImplementationStatus].label;
  }
  return status || '—';
}

export function resolveImplementationEventLabel(
  eventType: StoreImplementationEventType | string,
): string {
  switch (eventType) {
    case 'created':
      return 'Solicitação registrada';
    case 'status_changed':
      return 'Mudança de status';
    case 'assigned_admin':
      return 'Responsável atribuído';
    case 'deadline_updated':
      return 'Prazo ajustado';
    case 'notes_updated':
      return 'Observações atualizadas';
    case 'store_data_updated':
      return 'Dados da loja atualizados';
    case 'store_data_review_requested':
      return 'Revisão de dados solicitada';
    case 'catalog_updated':
      return 'Catálogo atualizado';
    case 'initial_stock_configured':
      return 'Estoque inicial configurado';
    case 'initial_stock_adjusted':
      return 'Estoque ajustado';
    case 'stock_product_config_updated':
      return 'Regra de estoque do produto atualizada';
    case 'stock_packaging_updated':
      return 'Conversão de embalagem atualizada';
    case 'stock_status_updated':
      return 'Status do estoque atualizado';
    case 'branding_updated':
      return 'Identidade visual atualizada';
    case 'branding_promo_banner_updated':
      return 'Banner promocional atualizado';
    case 'branding_status_updated':
      return 'Status da identidade visual atualizado';
    case 'homologation_evaluated':
      return 'Checklist de homologação verificado';
    case 'homologation_item_updated':
      return 'Item do checklist comentado';
    case 'homologation_approved':
      return 'Homologação aprovada';
    case 'homologation_changes_requested':
      return 'Ajustes solicitados na homologação';
    default:
      return eventType || 'Evento';
  }
}

export function resolveStoreDataStatusMeta(
  status: StoreDataConfigStatus | string | null | undefined,
): StoreDataStatusMeta {
  if (status && status in STORE_DATA_STATUS_META) {
    return STORE_DATA_STATUS_META[status as StoreDataConfigStatus];
  }
  return STORE_DATA_STATUS_META.not_started;
}

export function evaluateStoreDataCompleteness(
  values: StoreImplementationStoreFormValues,
): StoreDataCompletenessResult {
  const storeNameTrim = values.store_name.trim();
  const responsibleTrim = values.responsible_name.trim();
  const phoneDigits = values.phone_whatsapp.replace(/\D/g, '');
  const addressTrim = values.address.trim();
  const openingTrim = values.opening_hours.trim();
  const openingLower = openingTrim.toLowerCase();

  const isDefaultHoursPlaceholder =
    openingLower === 'consulte nosso horário de funcionamento' ||
    openingLower === 'consulte nosso horario de funcionamento';

  const items: StoreDataCompletenessItem[] = [
    {
      key: 'store_name',
      label: 'Nome comercial real',
      satisfied:
        storeNameTrim.length >= 2 && storeNameTrim.toLowerCase() !== 'meu estabelecimento',
      required: true,
    },
    {
      key: 'responsible_name',
      label: 'Responsável identificado',
      satisfied: responsibleTrim.length >= 2,
      required: true,
    },
    {
      key: 'phone_whatsapp',
      label: 'WhatsApp / telefone com DDD',
      satisfied: phoneDigits.length >= 10,
      required: true,
    },
    {
      key: 'address',
      label: 'Endereço completo',
      satisfied: addressTrim.length >= 5,
      required: true,
    },
    {
      key: 'opening_hours',
      label: 'Dias e horários de funcionamento',
      satisfied: openingTrim.length >= 4 && !isDefaultHoursPlaceholder,
      required: true,
    },
    {
      key: 'fulfillment',
      label: 'Modalidade Entrega ou Retirada ativa',
      satisfied: Boolean(values.accepts_delivery || values.accepts_pickup),
      required: true,
    },
  ];

  const completedCount = items.filter((item) => item.satisfied).length;
  const totalCount = items.length;
  const percent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
  const missingRequiredLabels = items.filter((item) => !item.satisfied).map((item) => item.label);

  return {
    items,
    completedCount,
    totalCount,
    percent,
    isReadyForConfigured: missingRequiredLabels.length === 0,
    missingRequiredLabels,
  };
}

export interface ComposeUnifiedAddressInput {
  street: string;
  number: string;
  neighborhood: string;
  complement?: string;
  cityState: string;
  cep?: string;
}

export function composeUnifiedStoreAddress(parts: ComposeUnifiedAddressInput): string {
  const street = parts.street.trim();
  const number = parts.number.trim();
  const neighborhood = parts.neighborhood.trim();
  const complement = (parts.complement ?? '').trim();
  const cityState = parts.cityState.trim();
  const cep = (parts.cep ?? '').trim();

  const firstPart = [street, number].filter(Boolean).join(', ');
  const middleParts = [firstPart, complement, neighborhood, cityState].filter(Boolean);
  let formatted = middleParts.join(' - ');
  if (cep) {
    formatted = formatted ? `${formatted} · CEP ${cep}` : `CEP ${cep}`;
  }
  return formatted.slice(0, 240);
}

export function validateStoreImplementationProfileForm(params: {
  values: StoreImplementationStoreFormValues;
  businessSegment: string;
  progressMode: StoreDataProgressMode;
  reviewNote: string;
}): { valid: boolean; errors: string[] } {
  const { values, businessSegment, progressMode, reviewNote } = params;
  const errors: string[] = [];

  const storeName = values.store_name.trim();
  if (storeName.length < 2 || storeName.length > 80) {
    errors.push('Nome comercial deve ter entre 2 e 80 caracteres.');
  }

  const responsibleName = values.responsible_name.trim();
  if (responsibleName.length < 2 || responsibleName.length > 120) {
    errors.push('Nome do responsável deve ter entre 2 e 120 caracteres.');
  }

  const phoneRaw = values.phone_whatsapp.trim();
  const phoneDigits = phoneRaw.replace(/\D/g, '');
  if (phoneRaw.length > 32) {
    errors.push('Telefone/WhatsApp deve ter no máximo 32 caracteres.');
  } else if (phoneRaw !== '' && phoneDigits.length < 10) {
    errors.push(
      'Informe um WhatsApp/telefone válido com DDD (mínimo 10 dígitos) ou deixe em branco no rascunho.',
    );
  }

  if (values.address.trim().length > 240) {
    errors.push('Endereço completo deve ter no máximo 240 caracteres.');
  }

  if (values.opening_hours.trim().length > 160) {
    errors.push('Horário de funcionamento deve ter no máximo 160 caracteres (compatível com MGW Gestão).');
  }

  if (values.description.trim().length > 300) {
    errors.push('Descrição da loja deve ter no máximo 300 caracteres.');
  }

  if (values.pix_key.trim().replace(/\s+/g, ' ').length > 140) {
    errors.push('Chave Pix deve ter no máximo 140 caracteres.');
  }

  if (!Number.isFinite(values.delivery_fee) || values.delivery_fee < 0 || values.delivery_fee > 1000) {
    errors.push('Taxa de entrega deve estar entre R$ 0,00 e R$ 1.000,00.');
  }

  if (
    !Number.isFinite(values.minimum_order_amount) ||
    values.minimum_order_amount < 0 ||
    values.minimum_order_amount > 10000
  ) {
    errors.push('Pedido mínimo deve estar entre R$ 0,00 e R$ 10.000,00.');
  }

  if (!values.accepts_delivery && !values.accepts_pickup) {
    errors.push('Ative pelo menos uma modalidade: Entrega ou Retirada no balcão.');
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.start_date.trim())) {
    errors.push('Informe uma data de início válida no formato AAAA-MM-DD.');
  }

  if (!Number.isFinite(values.daily_goal) || values.daily_goal < 0) {
    errors.push('Meta diária deve ser maior ou igual a zero.');
  }

  if (!Number.isFinite(values.monthly_goal) || values.monthly_goal < 0) {
    errors.push('Meta mensal deve ser maior ou igual a zero.');
  }

  if (
    businessSegment !== 'adega' &&
    (!Number.isFinite(values.x_salada_price) ||
      values.x_salada_price <= 0 ||
      values.x_salada_price > 10000)
  ) {
    errors.push('Preço base do X-Salada deve ser maior que zero e até R$ 10.000,00.');
  }

  const completeness = evaluateStoreDataCompleteness(values);
  if (progressMode === 'configured' && !completeness.isReadyForConfigured) {
    errors.push(
      `Não é possível marcar como Dados configurados com pendências obrigatórias: ${completeness.missingRequiredLabels.join(', ')}.`,
    );
  }

  if (progressMode === 'pending_review' && reviewNote.trim().length < 3) {
    errors.push('Informe o motivo da pendência de revisão (mínimo 3 caracteres).');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function hasStoreFormUnsavedChanges(params: {
  initial: StoreImplementationStoreFormValues;
  current: StoreImplementationStoreFormValues;
  initialProgressMode: StoreDataProgressMode;
  currentProgressMode: StoreDataProgressMode;
  initialReviewNote: string;
  currentReviewNote: string;
}): boolean {
  const {
    initial,
    current,
    initialProgressMode,
    currentProgressMode,
    initialReviewNote,
    currentReviewNote,
  } = params;

  if (initialProgressMode !== currentProgressMode) return true;
  if (initialReviewNote.trim() !== currentReviewNote.trim()) return true;

  return (
    initial.store_name !== current.store_name ||
    initial.responsible_name !== current.responsible_name ||
    initial.phone_whatsapp !== current.phone_whatsapp ||
    initial.address !== current.address ||
    initial.description !== current.description ||
    initial.opening_hours !== current.opening_hours ||
    initial.pix_key !== current.pix_key ||
    initial.is_open !== current.is_open ||
    initial.accepts_delivery !== current.accepts_delivery ||
    initial.accepts_pickup !== current.accepts_pickup ||
    Number(initial.delivery_fee) !== Number(current.delivery_fee) ||
    Number(initial.minimum_order_amount) !== Number(current.minimum_order_amount) ||
    initial.timezone !== current.timezone ||
    initial.start_date !== current.start_date ||
    Number(initial.daily_goal) !== Number(current.daily_goal) ||
    Number(initial.monthly_goal) !== Number(current.monthly_goal) ||
    Number(initial.x_salada_price) !== Number(current.x_salada_price)
  );
}

