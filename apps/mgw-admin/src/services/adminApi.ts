import type {
  AdminSubscriptionRecord,
  ClientRecord,
  EstablishmentDetailResponse,
  EstablishmentRecord,
  FinanceSummary,
  MfaFactorSummary,
  PlanRecord,
  PlatformAdminProfile,
  PlatformAdminUserRecord,
  PlatformAuditLogRecord,
  PlatformOverview,
  PlatformPaymentRecord,
  PlatformRole,
  PlatformSettingsRecord,
  SupportTicketMessageRecord,
  SupportTicketRecord,
  WebhookEventRecord,
} from '../types/admin';
import { normalizePlatformOverview } from './directoryFilters';
import { normalizeEstablishmentSegment } from './segmentRegistry';
import { getSupabaseAdminClient } from './supabaseClient';

export class PendingMigrationError extends Error {
  readonly isPendingMigration = true;

  constructor(message: string) {
    super(message);
    this.name = 'PendingMigrationError';
  }
}

export function isPendingMigrationMessage(message: string): boolean {
  return (
    message.includes('PGRST202') ||
    message.includes('42883') ||
    message.includes('Could not find the function') ||
    (message.includes('function public.admin_') && message.includes('does not exist')) ||
    /migration 20261122(?:000001|171114|171122) pendente/i.test(message)
  );
}

export function isPendingMigrationError(error: unknown): boolean {
  if (error instanceof PendingMigrationError) return true;
  if (typeof error === 'object' && error !== null && 'isPendingMigration' in error) {
    return Boolean((error as { isPendingMigration: unknown }).isPendingMigration);
  }
  const msg = error instanceof Error ? error.message : String(error ?? '');
  return isPendingMigrationMessage(msg);
}

export function formatAdminError(error: unknown): string {
  if (!error) return 'Erro inesperado na comunicacao com o servidor.';
  const message =
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : String(error);

  if (isPendingMigrationMessage(message)) {
    return 'Os RPCs administrativos da Etapa 4.1 ainda nao estao disponiveis no Supabase remoto. Reconcile e aplique as migrations administrativas pendentes antes de usar este recurso.';
  }

  if (message.includes('MFA/AAL2')) {
    return 'Verificacao em duas etapas (MFA/AAL2) obrigatoria para confirmar esta acao critica.';
  }

  return message;
}

export async function signInAdmin(email: string, password: string): Promise<void> {
  const supabase = getSupabaseAdminClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });
  if (error) throw new Error(error.message);
}

export async function signOutAdmin(): Promise<void> {
  const supabase = getSupabaseAdminClient();
  await supabase.auth.signOut();
}

export async function getMfaStatus(): Promise<{
  currentLevel: 'aal1' | 'aal2' | null;
  nextLevel: 'aal1' | 'aal2' | null;
  verifiedFactors: MfaFactorSummary[];
}> {
  const supabase = getSupabaseAdminClient();
  const [{ data: aalData, error: aalError }, { data: factorsData, error: factorsError }] =
    await Promise.all([
      supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
      supabase.auth.mfa.listFactors(),
    ]);

  if (aalError) throw new Error(aalError.message);
  if (factorsError) throw new Error(factorsError.message);

  const totp = factorsData?.totp ?? [];
  const verifiedFactors: MfaFactorSummary[] = totp.map((factor) => ({
    id: factor.id,
    friendlyName: factor.friendly_name || 'Autenticador TOTP',
    status: factor.status === 'verified' ? 'verified' : 'unverified',
  }));

  return {
    currentLevel: (aalData?.currentLevel as 'aal1' | 'aal2' | null) ?? null,
    nextLevel: (aalData?.nextLevel as 'aal1' | 'aal2' | null) ?? null,
    verifiedFactors: verifiedFactors.filter((item) => item.status === 'verified'),
  };
}

export async function enrollTotpFactor(friendlyName = 'MGW Admin TOTP'): Promise<{
  factorId: string;
  qrCodeSvg: string;
  secret: string;
}> {
  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName,
  });
  if (error || !data) {
    throw new Error(error?.message || 'Nao foi possivel iniciar o registro MFA.');
  }
  return {
    factorId: data.id,
    qrCodeSvg: data.totp.qr_code,
    secret: data.totp.secret,
  };
}

export async function verifyTotpChallenge(factorId: string, code: string): Promise<void> {
  const supabase = getSupabaseAdminClient();
  const cleanCode = code.replace(/\D/g, '').slice(0, 6);
  if (cleanCode.length !== 6) {
    throw new Error('Informe o codigo de 6 digitos do aplicativo autenticador.');
  }
  const { error } = await supabase.auth.mfa.challengeAndVerify({
    factorId,
    code: cleanCode,
  });
  if (error) {
    throw new Error(error.message || 'Codigo TOTP invalido.');
  }
}

async function callRpc<T>(fnName: string, params?: Record<string, unknown>): Promise<T> {
  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase.rpc(fnName, params ?? {});
  if (error) {
    const formatted = formatAdminError(error);
    if (isPendingMigrationMessage(error.message || formatted)) {
      throw new PendingMigrationError(formatted);
    }
    throw new Error(formatted);
  }
  return data as T;
}

export async function fetchMyAdminProfile(): Promise<PlatformAdminProfile | null> {
  return callRpc<PlatformAdminProfile | null>('admin_get_my_profile');
}

export async function fetchPlatformOverview(segment = 'all'): Promise<PlatformOverview> {
  const normalizedSegment = segment.trim().toLowerCase() || 'all';
  try {
    const raw = await callRpc<PlatformOverview>('admin_get_platform_overview', {
      p_segment: normalizedSegment,
    });
    return normalizePlatformOverview(raw);
  } catch (err) {
    if (!isPendingMigrationError(err)) throw err;
    const legacy = await callRpc<PlatformOverview>('admin_get_platform_overview');
    return normalizePlatformOverview({
      ...legacy,
      appliedSegment: normalizedSegment,
    });
  }
}

export async function fetchClients(search = '', limit = 100, offset = 0): Promise<{
  total: number;
  items: ClientRecord[];
}> {
  const res = await callRpc<{ total: number; items: ClientRecord[] }>('admin_list_clients', {
    p_search: search,
    p_limit: limit,
    p_offset: offset,
  });
  return {
    total: res.total ?? 0,
    items: (res.items ?? []).map((client) => ({
      ...client,
      memberships: (client.memberships ?? []).map((m) => ({
        ...m,
        businessSegment: normalizeEstablishmentSegment(m.businessSegment),
      })),
    })),
  };
}

export async function setMemberActiveStatus(
  memberId: string,
  active: boolean,
  reason: string,
): Promise<{ memberId: string; active: boolean }> {
  return callRpc('admin_set_member_active', {
    p_member_id: memberId,
    p_active: active,
    p_reason: reason,
  });
}

export interface FetchEstablishmentsOptions {
  segment?: string;
  subscriptionStatus?: string;
  createdFrom?: string | null;
  createdTo?: string | null;
}

function normalizeEstablishmentRecord(item: EstablishmentRecord): EstablishmentRecord {
  const normalizedSegment = normalizeEstablishmentSegment(item.business_segment);
  return {
    ...item,
    business_segment: normalizedSegment,
    segment_locked: item.segment_locked ?? true,
    owner_name: item.owner_name ?? '',
  };
}

export async function fetchEstablishments(
  search = '',
  status = 'all',
  limit = 100,
  offset = 0,
  options?: FetchEstablishmentsOptions,
): Promise<{ total: number; items: EstablishmentRecord[] }> {
  const segment = (options?.segment ?? 'all').trim().toLowerCase() || 'all';
  const subscriptionStatus =
    (options?.subscriptionStatus ?? 'all').trim().toLowerCase() || 'all';
  const createdFrom = options?.createdFrom ?? null;
  const createdTo = options?.createdTo ?? null;

  try {
    const res = await callRpc<{ total: number; items: EstablishmentRecord[] }>(
      'admin_list_establishments',
      {
        p_search: search,
        p_status: status,
        p_limit: limit,
        p_offset: offset,
        p_segment: segment,
        p_subscription_status: subscriptionStatus,
        p_created_from: createdFrom,
        p_created_to: createdTo,
      },
    );
    return {
      total: res.total ?? 0,
      items: (res.items ?? []).map(normalizeEstablishmentRecord),
    };
  } catch (err) {
    if (!isPendingMigrationError(err)) throw err;
    const res = await callRpc<{ total: number; items: EstablishmentRecord[] }>(
      'admin_list_establishments',
      {
        p_search: search,
        p_status: status,
        p_limit: limit,
        p_offset: offset,
      },
    );
    return {
      total: res.total ?? 0,
      items: (res.items ?? []).map(normalizeEstablishmentRecord),
    };
  }
}

export interface EstablishmentMemberDetail {
  memberId: string;
  userId: string;
  email: string;
  fullName: string;
  emailConfirmedAt: string | null;
  lastSignInAt: string | null;
  role: string;
  memberActive: boolean;
  isFounder: boolean;
}

export async function fetchEstablishmentMembers(tenantId: string): Promise<{
  members: EstablishmentMemberDetail[];
  truncated: boolean;
}> {
  try {
    const members = await callRpc<EstablishmentMemberDetail[]>(
      'admin_list_establishment_members',
      { p_tenant_id: tenantId },
    );
    return {
      members: Array.isArray(members) ? members : [],
      truncated: false,
    };
  } catch (err) {
    if (!isPendingMigrationError(err)) {
      throw err;
    }

    const res = await fetchClients('', 200, 0);
    const members: EstablishmentMemberDetail[] = [];

    for (const client of res.items) {
      for (const membership of client.memberships) {
        if (membership.tenantId === tenantId) {
          members.push({
            memberId: membership.memberId,
            userId: client.user_id,
            email: client.email,
            fullName: client.full_name,
            emailConfirmedAt: client.email_confirmed_at,
            lastSignInAt: client.last_sign_in_at,
            role: membership.role,
            memberActive: membership.memberActive,
            isFounder: membership.isFounder,
          });
        }
      }
    }

    const rolePriority: Record<string, number> = {
      owner: 0,
      admin: 1,
      manager: 2,
      staff: 3,
    };
    members.sort((a, b) => (rolePriority[a.role] ?? 9) - (rolePriority[b.role] ?? 9));

    return {
      members,
      truncated: res.total > res.items.length,
    };
  }
}

export async function setEstablishmentStatus(
  tenantId: string,
  status: 'active' | 'suspended' | 'archived',
  reason: string,
): Promise<{ tenantId: string; status: string }> {
  return callRpc('admin_set_establishment_status', {
    p_tenant_id: tenantId,
    p_status: status,
    p_reason: reason,
  });
}

export async function fetchEstablishmentDetail(
  tenantId: string,
): Promise<EstablishmentDetailResponse | null> {
  try {
    const detail = await callRpc<EstablishmentDetailResponse>('admin_get_establishment_detail', {
      p_tenant_id: tenantId,
    });
    if (!detail) return null;
    return {
      ...detail,
      establishment: normalizeEstablishmentRecord(detail.establishment),
    };
  } catch (err) {
    if (isPendingMigrationError(err)) {
      return null;
    }
    throw err;
  }
}

export async function fetchPlansAndSubscriptions(
  status = 'all',
  search = '',
  segment = 'all',
): Promise<{ plans: PlanRecord[]; subscriptions: AdminSubscriptionRecord[] }> {
  const normalizedSegment = segment.trim().toLowerCase() || 'all';
  try {
    const res = await callRpc<{
      plans: PlanRecord[];
      subscriptions: AdminSubscriptionRecord[];
    }>('admin_list_plans_and_subscriptions', {
      p_status: status,
      p_search: search,
      p_segment: normalizedSegment,
    });
    return {
      plans: res.plans ?? [],
      subscriptions: (res.subscriptions ?? []).map((sub) => ({
        ...sub,
        business_segment: normalizeEstablishmentSegment(sub.business_segment),
      })),
    };
  } catch (err) {
    if (!isPendingMigrationError(err)) throw err;
    const legacy = await callRpc<{
      plans: PlanRecord[];
      subscriptions: AdminSubscriptionRecord[];
    }>('admin_list_plans_and_subscriptions', {
      p_status: status,
      p_search: search,
    });
    return {
      plans: legacy.plans ?? [],
      subscriptions: (legacy.subscriptions ?? [])
        .map((sub) => ({
          ...sub,
          business_segment: normalizeEstablishmentSegment(sub.business_segment),
        }))
        .filter(
          (sub) =>
            normalizedSegment === 'all' || sub.business_segment === normalizedSegment,
        ),
    };
  }
}

export async function updatePlan(params: {
  code: string;
  name: string;
  description: string;
  amountCents: number;
  maxMembers: number;
  active: boolean;
  reason: string;
}): Promise<{ code: string; updated: boolean }> {
  return callRpc('admin_update_plan', {
    p_code: params.code,
    p_name: params.name,
    p_description: params.description,
    p_amount_cents: params.amountCents,
    p_max_members: params.maxMembers,
    p_active: params.active,
    p_reason: params.reason,
  });
}

export async function manageSubscription(params: {
  tenantId: string;
  action:
    | 'extend_trial'
    | 'grant_exempt'
    | 'revoke_exempt'
    | 'activate_manual'
    | 'suspend_nonpayment'
    | 'reactivate_tenant';
  days?: number;
  reason: string;
}): Promise<{ tenantId: string; action: string; ok: boolean }> {
  return callRpc('admin_manage_subscription', {
    p_tenant_id: params.tenantId,
    p_action: params.action,
    p_days: params.days ?? null,
    p_reason: params.reason,
  });
}

export async function manageSubscriptionExpiry(params: {
  tenantId: string;
  mode: 'extend' | 'set' | 'expire';
  duration?: number;
  unit?: 'days' | 'months' | 'years';
  expiresAt?: string;
  reason: string;
}): Promise<{ tenantId: string; action: string; ok: boolean; expiresAt?: string }> {
  return callRpc('admin_set_subscription_expiry', {
    p_tenant_id: params.tenantId,
    p_mode: params.mode,
    p_duration: params.duration ?? null,
    p_unit: params.unit ?? 'days',
    p_expires_at: params.expiresAt ?? null,
    p_reason: params.reason,
  });
}

export interface MercadoPagoHealth {
  status: 'healthy' | 'awaiting_event' | 'recent_webhook_error' | 'configuration_incomplete' | 'webhook_secret_missing' | 'unknown';
  environment: string | null;
  accessTokenConfigured: boolean;
  webhookSecretConfigured: boolean;
  webhookUrl: string;
  lastWebhookAt: string | null;
  lastWebhookStatus: string | null;
  lastWebhookSignatureVerified: boolean | null;
  recentWebhookCount: number;
  failedWebhookCount: number;
}

export async function fetchMercadoPagoHealth(): Promise<MercadoPagoHealth> {
  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase.functions.invoke('admin-mp-health', { body: {} });
  if (error) throw new Error(error.message || 'Falha ao consultar diagnóstico do Mercado Pago.');
  if (!data || typeof data.status !== 'string') throw new Error('Resposta inválida do diagnóstico do Mercado Pago.');
  return data as MercadoPagoHealth;
}

export async function fetchFinanceSummary(segment = 'all'): Promise<FinanceSummary> {
  const normalizedSegment = segment.trim().toLowerCase() || 'all';
  try {
    const res = await callRpc<FinanceSummary>('admin_get_finance_summary', {
      p_segment: normalizedSegment,
    });
    return {
      ...res,
      appliedSegment: res.appliedSegment ?? normalizedSegment,
      bySegment: (res.bySegment ?? []).map((item) => ({
        ...item,
        segment: normalizeEstablishmentSegment(item.segment),
      })),
    };
  } catch (err) {
    if (!isPendingMigrationError(err)) throw err;
    const legacy = await callRpc<FinanceSummary>('admin_get_finance_summary');
    return {
      ...legacy,
      appliedSegment: normalizedSegment,
    };
  }
}

export async function fetchPayments(
  status = 'all',
  limit = 100,
  segment = 'all',
): Promise<PlatformPaymentRecord[]> {
  const normalizedSegment = segment.trim().toLowerCase() || 'all';
  try {
    const items = await callRpc<PlatformPaymentRecord[]>('admin_list_payments', {
      p_status: status,
      p_limit: limit,
      p_segment: normalizedSegment,
    });
    return (items ?? []).map((pay) => ({
      ...pay,
      business_segment: normalizeEstablishmentSegment(pay.business_segment),
    }));
  } catch (err) {
    if (!isPendingMigrationError(err)) throw err;
    const legacy = await callRpc<PlatformPaymentRecord[]>('admin_list_payments', {
      p_status: status,
      p_limit: limit,
    });
    return (legacy ?? [])
      .map((pay) => ({
        ...pay,
        business_segment: normalizeEstablishmentSegment(pay.business_segment),
      }))
      .filter(
        (pay) =>
          normalizedSegment === 'all' || pay.business_segment === normalizedSegment,
      );
  }
}

export async function recordManualPayment(params: {
  tenantId: string;
  amountCents: number;
  paymentMethod: string;
  payerEmail: string;
  status: 'approved' | 'pending' | 'refunded';
  reason: string;
}): Promise<{ id: string; tenantId: string; amountCents: number; status: string; ok: boolean }> {
  return callRpc('admin_record_manual_payment', {
    p_tenant_id: params.tenantId,
    p_amount_cents: params.amountCents,
    p_payment_method: params.paymentMethod,
    p_payer_email: params.payerEmail,
    p_status: params.status,
    p_reason: params.reason,
  });
}

export async function fetchWebhookEvents(
  status = 'all',
  limit = 100,
): Promise<WebhookEventRecord[]> {
  return callRpc('admin_list_webhook_events', {
    p_status: status,
    p_limit: limit,
  });
}

export async function fetchTickets(
  status = 'all',
  priority = 'all',
  search = '',
): Promise<SupportTicketRecord[]> {
  return callRpc('admin_list_tickets', {
    p_status: status,
    p_priority: priority,
    p_search: search,
  });
}

export async function createTicket(params: {
  tenantId: string | null;
  requesterEmail: string;
  subject: string;
  category: string;
  priority: string;
  initialMessage: string;
}): Promise<{ id: string; ticketNumber: number }> {
  return callRpc('admin_create_ticket', {
    p_tenant_id: params.tenantId,
    p_requester_email: params.requesterEmail,
    p_subject: params.subject,
    p_category: params.category,
    p_priority: params.priority,
    p_initial_message: params.initialMessage,
  });
}

export async function fetchTicketMessages(
  ticketId: string,
): Promise<SupportTicketMessageRecord[]> {
  return callRpc('admin_get_ticket_messages', {
    p_ticket_id: ticketId,
  });
}

export async function replyOrUpdateTicket(params: {
  ticketId: string;
  status?: string;
  priority?: string;
  message?: string;
  isInternalNote?: boolean;
}): Promise<{ ticketId: string; ok: boolean }> {
  return callRpc('admin_reply_or_update_ticket', {
    p_ticket_id: params.ticketId,
    p_status: params.status ?? null,
    p_priority: params.priority ?? null,
    p_message: params.message ?? null,
    p_is_internal_note: params.isInternalNote ?? false,
  });
}

export async function fetchPlatformSettings(): Promise<PlatformSettingsRecord> {
  return callRpc('admin_get_platform_settings');
}

export async function updatePlatformSettings(params: {
  platformName: string;
  trialDays: number;
  graceDays: number;
  retentionMonths: number;
  supportEmail: string;
  supportWhatsapp: string;
  allowPublicSignup: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  reason: string;
}): Promise<PlatformSettingsRecord> {
  return callRpc('admin_update_platform_settings', {
    p_platform_name: params.platformName,
    p_trial_days: params.trialDays,
    p_grace_days: params.graceDays,
    p_retention_months: params.retentionMonths,
    p_support_email: params.supportEmail,
    p_support_whatsapp: params.supportWhatsapp,
    p_allow_public_signup: params.allowPublicSignup,
    p_maintenance_mode: params.maintenanceMode,
    p_maintenance_message: params.maintenanceMessage,
    p_reason: params.reason,
  });
}

export async function fetchPlatformAdmins(): Promise<PlatformAdminUserRecord[]> {
  return callRpc('admin_list_platform_admins');
}

export async function upsertPlatformAdmin(params: {
  email: string;
  role: PlatformRole;
  fullName: string;
  active: boolean;
  notes: string;
  reason: string;
}): Promise<PlatformAdminUserRecord> {
  return callRpc('admin_upsert_platform_admin', {
    p_email: params.email,
    p_role: params.role,
    p_full_name: params.fullName,
    p_active: params.active,
    p_notes: params.notes,
    p_reason: params.reason,
  });
}

export async function fetchAuditLogs(
  action = 'all',
  targetType = 'all',
  limit = 150,
): Promise<PlatformAuditLogRecord[]> {
  return callRpc('admin_list_audit_logs', {
    p_action: action,
    p_target_type: targetType,
    p_limit: limit,
  });
}

export interface MgwPartnerAdminRecord {
  id:string; email:string; full_name:string; referral_code:string; status:'active'|'suspended'|'blocked';
  created_at:string; referral_count:number; converted_count:number; pending_cents:number; paid_cents:number;
}
export interface MgwPartnerProgramSettings { id:number; commission_percent:number; payout_enabled:boolean; payout_schedule_day:'friday'; }
export async function fetchMgwPartners():Promise<MgwPartnerAdminRecord[]> { return callRpc('admin_list_mgw_partners'); }
export async function fetchMgwPartnerSettings():Promise<MgwPartnerProgramSettings> { return callRpc('admin_get_mgw_partner_settings'); }
export async function updateMgwPartnerStatus(partnerId:string,status:'active'|'suspended'|'blocked',reason:string):Promise<unknown>{
  return callRpc('admin_update_mgw_partner',{p_partner_id:partnerId,p_status:status,p_reason:reason});
}
export async function updateMgwPartnerProgram(params:{commissionPercent:number;reason:string}):Promise<MgwPartnerProgramSettings>{
  return callRpc('admin_update_mgw_partner_settings',{p_commission_percent:params.commissionPercent,p_reason:params.reason});
}

export interface MgwPartnerCommissionRecord {
  id:string; partner_id:string; partner_name:string; partner_email:string; referral_code:string;
  base_amount_cents:number; commission_percent:number; amount_cents:number;
  status:'available'|'paid'|'cancelled'; created_at:string; paid_at:string|null;
  payment_reference:string|null; payment_method:string|null; payment_note:string; reversal_required:boolean;
  has_pix_key:boolean; pix_key_type:string|null; pix_holder_name:string|null;
}
export interface MgwPartnerPixDetails { pix_key:string; pix_key_type:string; holder_name:string; }
export async function fetchMgwPartnerCommissions(status:'available'|'paid'|'all'='available'):Promise<MgwPartnerCommissionRecord[]> {
  return callRpc('admin_list_mgw_partner_commissions',{p_status:status});
}
export async function markMgwPartnerCommissionPaid(params:{commissionId:string;paymentReference:string;paymentNote?:string}):Promise<{id:string;status:string;amount_cents:number;paid_at:string}> {
  return callRpc('admin_mark_mgw_partner_commission_paid',{
    p_commission_id:params.commissionId,p_payment_reference:params.paymentReference,p_payment_note:params.paymentNote??'',
  });
}
export async function revealMgwPartnerPix(partnerId:string):Promise<MgwPartnerPixDetails> {
  const supabase=getSupabaseAdminClient();
  const {data,error}=await supabase.functions.invoke('admin-partner-pix',{body:{partnerId}});
  if(error) throw new Error(error.message||'Nao foi possivel consultar a chave Pix.');
  if(!data?.pix_key) throw new Error(data?.error||'Chave Pix indisponivel.');
  return data as MgwPartnerPixDetails;
}

export interface MgwPartnerCampaignRecord {
  id:string; slug:string; name:string; objective:string; target_segment:string; instructions:string;
  status:string; starts_at:string|null; ends_at:string|null; created_at:string;
}
export interface MgwPartnerMaterialRecord {
  id:string; title:string; description:string; category:string; resource_url:string;
  resource_type:string; active:boolean; created_at:string;
}
export interface MgwPartnerLeadAdminRecord {
  id:string; partner_id:string; contact_name:string; establishment_name:string; phone:string;
  email:string; segment:string; city:string; stage:string; created_at:string;
  partner_name:string; partner_email:string;
}
export async function fetchAdminMgwPartnerCampaigns():Promise<MgwPartnerCampaignRecord[]> {
  return callRpc('admin_list_mgw_partner_campaigns');
}
export async function fetchAdminMgwPartnerMaterials():Promise<MgwPartnerMaterialRecord[]> {
  return callRpc('admin_list_mgw_partner_materials');
}
export async function fetchAdminMgwPartnerLeads(limit=300):Promise<MgwPartnerLeadAdminRecord[]> {
  return callRpc('admin_list_mgw_partner_leads',{p_limit:limit});
}
export async function createAdminMgwPartnerCampaign(input:{slug:string;name:string;objective:string;targetSegment:string;instructions:string;startsAt:string|null;endsAt:string|null}):Promise<MgwPartnerCampaignRecord> {
  return callRpc('admin_create_mgw_partner_campaign',{p_slug:input.slug,p_name:input.name,p_objective:input.objective,p_target_segment:input.targetSegment,p_instructions:input.instructions,p_starts_at:input.startsAt,p_ends_at:input.endsAt});
}
export async function setAdminMgwPartnerCampaignStatus(id:string,status:'active'|'ended'|'archived'):Promise<MgwPartnerCampaignRecord> {
  return callRpc('admin_set_mgw_partner_campaign_status',{p_campaign_id:id,p_status:status});
}
export async function createAdminMgwPartnerMaterial(input:{title:string;description:string;category:string;resourceUrl:string;resourceType:string;campaignId:string|null}):Promise<MgwPartnerMaterialRecord> {
  return callRpc('admin_create_mgw_partner_material',{p_title:input.title,p_description:input.description,p_category:input.category,p_resource_url:input.resourceUrl,p_resource_type:input.resourceType,p_campaign_id:input.campaignId});
}
export async function setAdminMgwPartnerMaterialActive(id:string,active:boolean):Promise<MgwPartnerMaterialRecord> {
  return callRpc('admin_set_mgw_partner_material_active',{p_material_id:id,p_active:active});
}

export interface MgwPartnerCrmOverview {
  partners:number; clicks:number; clicks_30d:number; leads:number; open_leads:number;
  converted_leads:number; campaigns_active:number; materials_active:number;
  by_partner:Array<{partner_id:string;partner_name:string;email:string;clicks:number;leads:number;converted_leads:number;referrals:number;converted_referrals:number}>;
  by_campaign:Array<{campaign_id:string;name:string;status:string;clicks:number;leads:number}>;
}
export async function fetchMgwPartnerCrmOverview():Promise<MgwPartnerCrmOverview> {
  return callRpc('admin_get_partner_crm_overview');
}

export async function requestTenantDeletion(tenantId:string, reason:string):Promise<{ok:boolean;requestId:string;retentionUntil:string}> {
  return callRpc('admin_request_tenant_deletion',{p_tenant_id:tenantId,p_reason:reason});
}
export async function cancelTenantDeletion(requestId:string, reason:string):Promise<{ok:boolean;tenantId:string}> {
  return callRpc('admin_cancel_tenant_deletion',{p_request_id:requestId,p_reason:reason});
}
export async function purgeTenantAfterRetention(requestId:string, confirmation:string, reason:string):Promise<{ok:boolean;requestId:string;deletedTables:Record<string,number>}> {
  return callRpc('admin_purge_tenant_after_retention',{p_request_id:requestId,p_confirmation:confirmation,p_reason:reason});
}

export interface TenantDeletionRequestRecord {
  id:string;
  status:'retention'|'cancelled'|'purged';
  reason:string;
  requestedAt:string;
  retentionUntil:string;
  cancelledAt:string|null;
  purgedAt:string|null;
}
export async function fetchTenantDeletionRequest(tenantId:string):Promise<TenantDeletionRequestRecord|null> {
  return callRpc('admin_get_tenant_deletion_request',{p_tenant_id:tenantId});
}


export interface TestAccountDeletionScope {
  userId: string;
  email: string;
  fullName: string;
  tenantIds: string[];
  tenantCount: number;
  eligible: boolean;
}

export async function fetchTestAccountDeletionScope(userId: string): Promise<TestAccountDeletionScope> {
  return callRpc('admin_get_test_account_deletion_scope', { p_user_id: userId });
}

export async function deleteTestAccount(userId: string, reason: string): Promise<{
  ok: boolean;
  userId: string;
  deletedTenantCount: number;
  removedStorageFiles: number;
  authUserDeleted: boolean;
}> {
  const supabase = getSupabaseAdminClient();
  const { data, error } = await supabase.functions.invoke('admin-delete-test-account', {
    body: {
      userId,
      confirmation: 'EXCLUIR CONTA DE TESTE',
      reason,
    },
  });
  if (error) {
    let details = data && typeof data === 'object' && 'error' in data
      ? String((data as { error: unknown }).error)
      : '';
    const context = (error as { context?: Response }).context;
    if (!details && context && typeof context.json === 'function') {
      try {
        const payload = await context.clone().json() as { error?: unknown };
        details = typeof payload?.error === 'string' ? payload.error : '';
      } catch {
        details = '';
      }
    }
    throw new Error(details || error.message || 'Não foi possível concluir a exclusão definitiva.');
  }
  if (!data?.ok) throw new Error(data?.error || 'O servidor não confirmou a exclusão definitiva.');
  return data as {
    ok: boolean;
    userId: string;
    deletedTenantCount: number;
    removedStorageFiles: number;
    authUserDeleted: boolean;
  };
}


export interface TestAccountFlagRecord {
  userId: string;
  email: string;
  markedAt: string;
  reason: string;
}

export async function fetchTestAccountFlags(): Promise<TestAccountFlagRecord[]> {
  return callRpc('admin_list_test_account_flags');
}

export async function setTestAccountFlag(userId: string, active: boolean, reason: string): Promise<{
  ok: boolean;
  userId: string;
  testAccount: boolean;
}> {
  return callRpc('admin_set_test_account_flag', {
    p_user_id: userId,
    p_active: active,
    p_reason: reason,
  });
}

export async function fetchStoreImplementations(
  status = 'all',
  search = '',
): Promise<{
  items: import('./storeImplementation').StoreImplementationRequestRecord[];
  backendReady: boolean;
}> {
  try {
    const items = await callRpc<
      import('./storeImplementation').StoreImplementationRequestRecord[]
    >('admin_list_store_implementations', {
      p_status: status,
      p_search: search,
    });
    return {
      items: Array.isArray(items)
        ? items.map((item) => ({
            ...item,
            business_segment: item.business_segment
              ? normalizeEstablishmentSegment(item.business_segment)
              : item.business_segment,
          }))
        : [],
      backendReady: true,
    };
  } catch (err) {
    if (isPendingMigrationError(err)) {
      return {
        items: [],
        backendReady: false,
      };
    }
    throw err;
  }
}

export async function fetchStoreImplementationDetail(
  implementationId: string,
): Promise<import('./storeImplementation').StoreImplementationDetailResponse> {
  const detail = await callRpc<
    import('./storeImplementation').StoreImplementationDetailResponse
  >('admin_get_store_implementation_detail', {
    p_implementation_id: implementationId,
  });
  return {
    request: {
      ...detail.request,
      business_segment: detail.request.business_segment
        ? normalizeEstablishmentSegment(detail.request.business_segment)
        : detail.request.business_segment,
    },
    history: Array.isArray(detail.history) ? detail.history : [],
  };
}

export async function fetchStoreImplementationCandidates(
  search = '',
): Promise<import('./storeImplementation').StoreImplementationCandidate[]> {
  const items = await callRpc<
    import('./storeImplementation').StoreImplementationCandidate[]
  >('admin_list_store_implementation_candidates', {
    p_search: search,
  });
  return Array.isArray(items)
    ? items.map((c) => ({
        ...c,
        business_segment: c.business_segment
          ? normalizeEstablishmentSegment(c.business_segment)
          : c.business_segment,
      }))
    : [];
}

export async function fetchImplementationAssignees(): Promise<
  import('./storeImplementation').StoreImplementationAssignee[]
> {
  const items = await callRpc<
    import('./storeImplementation').StoreImplementationAssignee[]
  >('admin_list_implementation_assignees');
  return Array.isArray(items) ? items : [];
}

export async function createStoreImplementation(params: {
  tenantId: string;
  assignedAdminId?: string | null;
  notes?: string;
  allowReimplementation?: boolean;
}): Promise<{ id: string; tenantId: string; status: string; requestedAt: string }> {
  return callRpc('admin_create_store_implementation', {
    p_tenant_id: params.tenantId,
    p_assigned_admin_id: params.assignedAdminId ?? null,
    p_notes: params.notes ?? '',
    p_allow_reimplementation: params.allowReimplementation ?? false,
  });
}

export async function transitionStoreImplementationStatus(params: {
  implementationId: string;
  nextStatus: import('./storeImplementation').StoreImplementationStatus;
  reason?: string;
  assignedAdminId?: string | null;
}): Promise<{
  id: string;
  status: import('./storeImplementation').StoreImplementationStatus;
  started_at: string | null;
  delivery_deadline_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
}> {
  return callRpc('admin_transition_store_implementation_status', {
    p_implementation_id: params.implementationId,
    p_next_status: params.nextStatus,
    p_reason: params.reason ?? '',
    p_assigned_admin_id: params.assignedAdminId ?? null,
  });
}

export async function updateStoreImplementationNotes(params: {
  implementationId: string;
  adminNotes: string;
  assignedAdminId?: string | null;
}): Promise<{
  id: string;
  updated: boolean;
  admin_notes?: string;
  assigned_admin_id?: string | null;
  assigned_admin_email?: string;
  assigned_admin_name?: string;
}> {
  return callRpc('admin_update_store_implementation_notes', {
    p_implementation_id: params.implementationId,
    p_admin_notes: params.adminNotes,
    p_assigned_admin_id: params.assignedAdminId ?? null,
  });
}

export async function updateStoreImplementationDeadline(params: {
  implementationId: string;
  newDeadlineAt: string;
  reason: string;
}): Promise<{ id: string; delivery_deadline_at: string }> {
  return callRpc('admin_update_store_implementation_deadline', {
    p_implementation_id: params.implementationId,
    p_new_deadline_at: params.newDeadlineAt,
    p_reason: params.reason,
  });
}

export async function fetchStoreImplementationStoreProfile(
  implementationId: string,
): Promise<import('./storeImplementation').StoreImplementationStoreProfileResponse> {
  const res = await callRpc<
    import('./storeImplementation').StoreImplementationStoreProfileResponse
  >('admin_get_store_implementation_store_profile', {
    p_implementation_id: implementationId,
  });
  return {
    ...res,
    identity: {
      ...res.identity,
      business_segment: normalizeEstablishmentSegment(res.identity.business_segment),
    },
  };
}

export async function saveStoreImplementationStoreProfile(params: {
  implementationId: string;
  values: import('./storeImplementation').StoreImplementationStoreFormValues;
  progressMode: import('./storeImplementation').StoreDataProgressMode;
  reviewNote: string;
}): Promise<{
  implementationId: string;
  tenantId: string;
  storeDataStatus: import('./storeImplementation').StoreDataConfigStatus;
  storeDataReviewNote: string;
  allRequiredOk: boolean;
  updatedAt: string;
}> {
  return callRpc('admin_save_store_implementation_store_profile', {
    p_implementation_id: params.implementationId,
    p_payload: {
      store_name: params.values.store_name,
      responsible_name: params.values.responsible_name,
      phone_whatsapp: params.values.phone_whatsapp,
      address: params.values.address,
      description: params.values.description,
      opening_hours: params.values.opening_hours,
      pix_key: params.values.pix_key,
      is_open: params.values.is_open,
      accepts_delivery: params.values.accepts_delivery,
      accepts_pickup: params.values.accepts_pickup,
      delivery_fee: params.values.delivery_fee,
      minimum_order_amount: params.values.minimum_order_amount,
      timezone: params.values.timezone,
      start_date: params.values.start_date,
      daily_goal: params.values.daily_goal,
      monthly_goal: params.values.monthly_goal,
      x_salada_price: params.values.x_salada_price,
      progress_mode: params.progressMode,
      review_note: params.reviewNote,
    },
  });
}

export async function fetchStoreImplementationCatalog(
  implementationId: string,
): Promise<import('./storeCatalog').StoreImplementationCatalogResponse> {
  const res = await callRpc<import('./storeCatalog').StoreImplementationCatalogResponse>(
    'admin_get_store_implementation_catalog',
    { p_implementation_id: implementationId },
  );
  return {
    ...res,
    identity: {
      ...res.identity,
      business_segment: normalizeEstablishmentSegment(res.identity.business_segment),
    },
    categories: Array.isArray(res.categories) ? res.categories : [],
    unregisteredCategories: Array.isArray(res.unregisteredCategories)
      ? res.unregisteredCategories
      : [],
    products: Array.isArray(res.products) ? res.products : [],
    addonGroups: Array.isArray(res.addonGroups) ? res.addonGroups : [],
    combos: Array.isArray(res.combos) ? res.combos : [],
  };
}

export async function upsertStoreImplementationCategory(
  implementationId: string,
  payload: { id?: string; name: string; active: boolean },
): Promise<{
  categoryId: string;
  name: string;
  active: boolean;
  sortOrder: number;
  renamedProductsCount: number;
  catalogStatus: import('./storeCatalog').CatalogConfigStatus;
}> {
  return callRpc('admin_upsert_store_implementation_category', {
    p_implementation_id: implementationId,
    p_payload: payload,
  });
}

export async function reorderStoreImplementationCategories(
  implementationId: string,
  orderedIds: string[],
): Promise<{ ok: boolean; catalogStatus: import('./storeCatalog').CatalogConfigStatus }> {
  return callRpc('admin_reorder_store_implementation_categories', {
    p_implementation_id: implementationId,
    p_ordered_ids: orderedIds,
  });
}

export async function deleteStoreImplementationCategory(
  implementationId: string,
  categoryId: string,
): Promise<{
  deleted: boolean;
  categoryId: string;
  catalogStatus: import('./storeCatalog').CatalogConfigStatus;
}> {
  return callRpc('admin_delete_store_implementation_category', {
    p_implementation_id: implementationId,
    p_category_id: categoryId,
  });
}

export async function upsertStoreImplementationAddonGroup(
  implementationId: string,
  payload: {
    id?: string;
    name: string;
    is_required: boolean;
    min_select: number;
    max_select: number;
    active: boolean;
    linked_product_ids?: string[];
  },
): Promise<{
  groupId: string;
  catalogStatus: import('./storeCatalog').CatalogConfigStatus;
}> {
  return callRpc('admin_upsert_store_implementation_addon_group', {
    p_implementation_id: implementationId,
    p_payload: payload,
  });
}

export async function deleteStoreImplementationAddonGroup(
  implementationId: string,
  groupId: string,
): Promise<{
  deleted: boolean;
  groupId: string;
  catalogStatus: import('./storeCatalog').CatalogConfigStatus;
}> {
  return callRpc('admin_delete_store_implementation_addon_group', {
    p_implementation_id: implementationId,
    p_group_id: groupId,
  });
}

export async function upsertStoreImplementationAddonOption(
  implementationId: string,
  payload: {
    id?: string;
    group_id: string;
    name: string;
    price: number;
    active: boolean;
  },
): Promise<{
  optionId: string;
  groupId: string;
  catalogStatus: import('./storeCatalog').CatalogConfigStatus;
}> {
  return callRpc('admin_upsert_store_implementation_addon_option', {
    p_implementation_id: implementationId,
    p_payload: payload,
  });
}

export async function deleteStoreImplementationAddonOption(
  implementationId: string,
  optionId: string,
): Promise<{
  deleted: boolean;
  optionId: string;
  catalogStatus: import('./storeCatalog').CatalogConfigStatus;
}> {
  return callRpc('admin_delete_store_implementation_addon_option', {
    p_implementation_id: implementationId,
    p_option_id: optionId,
  });
}

export async function upsertStoreImplementationProduct(
  implementationId: string,
  payload: import('./storeCatalog').UniversalCatalogProductPayload,
): Promise<{
  productId: string;
  previousImagePath: string | null;
  catalogStatus: import('./storeCatalog').CatalogConfigStatus;
}> {
  return callRpc('admin_upsert_store_implementation_product', {
    p_implementation_id: implementationId,
    p_payload: payload,
  });
}

export async function deleteStoreImplementationProduct(
  implementationId: string,
  productId: string,
): Promise<{
  deleted: boolean;
  productId: string;
  imagePath: string | null;
  catalogStatus: import('./storeCatalog').CatalogConfigStatus;
}> {
  return callRpc('admin_delete_store_implementation_product', {
    p_implementation_id: implementationId,
    p_product_id: productId,
  });
}

export async function upsertStoreImplementationCombo(
  implementationId: string,
  payload: import('./storeCatalog').ValidatedCatalogComboPayload,
): Promise<{
  comboId: string;
  estimatedCost: number;
  previousImagePath: string | null;
  catalogStatus: import('./storeCatalog').CatalogConfigStatus;
}> {
  return callRpc('admin_upsert_store_implementation_combo', {
    p_implementation_id: implementationId,
    p_payload: payload,
  });
}

export async function deleteStoreImplementationCombo(
  implementationId: string,
  comboId: string,
): Promise<{
  deleted: boolean;
  comboId: string;
  imagePath: string | null;
  catalogStatus: import('./storeCatalog').CatalogConfigStatus;
}> {
  return callRpc('admin_delete_store_implementation_combo', {
    p_implementation_id: implementationId,
    p_combo_id: comboId,
  });
}

export async function fetchStoreImplementationInitialStock(
  implementationId: string,
): Promise<import('./storeInitialStock').StoreImplementationInitialStockResponse> {
  const res = await callRpc<
    import('./storeInitialStock').StoreImplementationInitialStockResponse
  >('admin_get_store_implementation_initial_stock', {
    p_implementation_id: implementationId,
  });
  return {
    ...res,
    identity: {
      ...res.identity,
      business_segment: normalizeEstablishmentSegment(res.identity.business_segment),
    },
    categories: Array.isArray(res.categories) ? res.categories : [],
    products: Array.isArray(res.products) ? res.products : [],
    recentMovements: Array.isArray(res.recentMovements) ? res.recentMovements : [],
  };
}

export async function applyStoreImplementationInitialStock(
  implementationId: string,
  entries: import('./storeInitialStock').ValidatedInitialStockEntryPayload[],
): Promise<{
  appliedCount: number;
  initialCount: number;
  adjustedCount: number;
  stockStatus: import('./storeInitialStock').StockConfigStatus;
  results: Array<{
    productId: string;
    mode?: 'initial' | 'adjustment';
    duplicate?: boolean;
    movementId: string | null;
    previousBalance: number;
    newBalance: number;
  }>;
}> {
  return callRpc('admin_apply_store_implementation_initial_stock', {
    p_implementation_id: implementationId,
    p_payload: { entries },
  });
}

export async function updateStoreImplementationProductStockConfig(
  implementationId: string,
  payload: {
    product_id: string;
    active?: boolean;
    track_stock?: boolean;
    cost_price?: number | null;
    min_stock_qty?: number;
    allow_negative_stock?: boolean;
  },
): Promise<{
  productId: string;
  stockStatus: import('./storeInitialStock').StockConfigStatus;
}> {
  return callRpc('admin_update_store_implementation_product_stock_config', {
    p_implementation_id: implementationId,
    p_payload: payload,
  });
}

export async function resetStoreImplementationProductStockCost(
  implementationId: string,
  productId: string,
  reason: string,
): Promise<{
  revaluationId: string;
  productId: string;
  availableQty: number;
  previousUnitCost: number;
  newUnitCost: number;
  previousStockValue: number;
  newStockValue: number;
  quantityChanged: false;
}> {
  return callRpc('admin_reset_store_implementation_product_cost', {
    p_implementation_id: implementationId,
    p_product_id: productId,
    p_reason: reason,
  });
}

export async function revalueStoreImplementationProductCost(
  implementationId: string,
  productId: string,
  reason: string,
): Promise<{
  revaluationId: string;
  productId: string;
  availableQty: number;
  previousUnitCost: number;
  newUnitCost: number;
  previousStockValue: number;
  newStockValue: number;
  quantityChanged: false;
}> {
  return callRpc('admin_revalue_store_implementation_product_cost', {
    p_implementation_id: implementationId,
    p_product_id: productId,
    p_reason: reason,
  });
}

export async function upsertStoreImplementationPackagingConversion(
  implementationId: string,
  payload: import('./storeInitialStock').PackagingConversionFormInput,
): Promise<{ conversionId: string }> {
  return callRpc('admin_upsert_store_implementation_packaging_conversion', {
    p_implementation_id: implementationId,
    p_payload: payload,
  });
}

export async function deleteStoreImplementationPackagingConversion(
  implementationId: string,
  conversionId: string,
): Promise<{ deleted: boolean; conversionId: string }> {
  return callRpc('admin_delete_store_implementation_packaging_conversion', {
    p_implementation_id: implementationId,
    p_conversion_id: conversionId,
  });
}

export async function updateStoreImplementationStockStatus(
  implementationId: string,
  status: 'in_progress' | 'configured' | 'pending_review',
  reviewNote = '',
): Promise<{
  stockStatus: import('./storeInitialStock').StockConfigStatus;
  stockReviewNote: string;
  updatedAt: string;
}> {
  return callRpc('admin_update_store_implementation_stock_status', {
    p_implementation_id: implementationId,
    p_status: status,
    p_review_note: reviewNote,
  });
}

export async function fetchStoreImplementationBranding(
  implementationId: string,
): Promise<import('./storeBranding').StoreImplementationBrandingResponse> {
  const res = await callRpc<
    import('./storeBranding').StoreImplementationBrandingResponse
  >('admin_get_store_implementation_branding', {
    p_implementation_id: implementationId,
  });
  return {
    ...res,
    identity: {
      ...res.identity,
      business_segment: normalizeEstablishmentSegment(res.identity.business_segment),
    },
    promoBanners: Array.isArray(res.promoBanners) ? res.promoBanners : [],
    catalogSummary: {
      activeProductsCount: res.catalogSummary?.activeProductsCount ?? 0,
      activeCombosCount: res.catalogSummary?.activeCombosCount ?? 0,
      products: Array.isArray(res.catalogSummary?.products)
        ? res.catalogSummary.products
        : [],
      combos: Array.isArray(res.catalogSummary?.combos)
        ? res.catalogSummary.combos
        : [],
    },
  };
}

export async function updateStoreImplementationBranding(
  implementationId: string,
  payload: import('./storeBranding').ValidatedBrandingSettingsPayload,
): Promise<{
  tenantId: string;
  slug: string;
  brandingStatus: import('./storeBranding').BrandingConfigStatus;
  previousLogoPath: string | null;
  previousBannerPath: string | null;
  updatedAt: string;
}> {
  return callRpc('admin_update_store_implementation_branding', {
    p_implementation_id: implementationId,
    p_payload: payload,
  });
}

export async function upsertStoreImplementationPromoBanner(
  implementationId: string,
  payload: import('./storeBranding').PromoBannerFormInput,
): Promise<{
  bannerId: string;
  sortOrder: number;
  previousImagePath: string | null;
  brandingStatus: import('./storeBranding').BrandingConfigStatus;
  updatedAt: string;
}> {
  return callRpc('admin_upsert_store_implementation_promo_banner', {
    p_implementation_id: implementationId,
    p_payload: payload,
  });
}

export async function deleteStoreImplementationPromoBanner(
  implementationId: string,
  bannerId: string,
): Promise<{
  deleted: boolean;
  bannerId: string;
  imagePath: string | null;
  brandingStatus: import('./storeBranding').BrandingConfigStatus;
  updatedAt: string;
}> {
  return callRpc('admin_delete_store_implementation_promo_banner', {
    p_implementation_id: implementationId,
    p_banner_id: bannerId,
  });
}

export async function updateStoreImplementationBrandingStatus(
  implementationId: string,
  status: 'in_progress' | 'configured' | 'pending_review',
  reviewNote = '',
): Promise<{
  brandingStatus: import('./storeBranding').BrandingConfigStatus;
  brandingReviewNote: string;
  updatedAt: string;
}> {
  return callRpc('admin_update_store_implementation_branding_status', {
    p_implementation_id: implementationId,
    p_status: status,
    p_review_note: reviewNote,
  });
}

export async function fetchStoreImplementationHomologation(
  implementationId: string,
): Promise<import('./storeHomologation').StoreImplementationHomologationResponse> {
  const res = await callRpc<
    import('./storeHomologation').StoreImplementationHomologationResponse
  >('admin_get_store_implementation_homologation', {
    p_implementation_id: implementationId,
  });
  return {
    ...res,
    identity: {
      ...res.identity,
      business_segment:
        normalizeEstablishmentSegment(res.identity.business_segment) === 'adega'
          ? 'adega'
          : 'lanchonete',
    },
    checks: Array.isArray(res.checks) ? res.checks : [],
    runs: Array.isArray(res.runs) ? res.runs : [],
    assetProbeTargets: {
      slug: res.assetProbeTargets?.slug ?? res.identity.tenant_slug ?? '',
      isPubliclyActive: Boolean(res.assetProbeTargets?.isPubliclyActive),
      logoUrl: res.assetProbeTargets?.logoUrl ?? '',
      bannerUrl: res.assetProbeTargets?.bannerUrl ?? '',
      promoBannerUrls: Array.isArray(res.assetProbeTargets?.promoBannerUrls)
        ? res.assetProbeTargets.promoBannerUrls
        : [],
      catalogImageUrls: Array.isArray(res.assetProbeTargets?.catalogImageUrls)
        ? res.assetProbeTargets.catalogImageUrls
        : [],
    },
  };
}

export async function saveStoreImplementationHomologationItem(
  implementationId: string,
  checkKey: string,
  observation: string,
  manualAttention: boolean,
): Promise<{
  checkKey: string;
  homologationStatus: import('./storeHomologation').HomologationStageStatus;
  summary: import('./storeHomologation').HomologationSummary;
  updatedAt: string;
}> {
  return callRpc('admin_save_store_implementation_homologation_item', {
    p_implementation_id: implementationId,
    p_check_key: checkKey,
    p_observation: observation,
    p_manual_attention: manualAttention,
  });
}

export async function submitStoreImplementationHomologation(
  implementationId: string,
  action: import('./storeHomologation').HomologationSubmissionAction,
  notes: string,
  clientAssetReport?: import('./storeHomologation').HomologationAssetProbeReport | null,
): Promise<{
  runId: string;
  action: import('./storeHomologation').HomologationSubmissionAction;
  implementationStatus: import('./storeImplementation').StoreImplementationStatus;
  homologationStatus: import('./storeHomologation').HomologationStageStatus;
  approvedAt: string | null;
  approvedByEmail: string;
  approvedByName: string;
  summary: import('./storeHomologation').HomologationSummary;
  updatedAt: string;
}> {
  return callRpc('admin_submit_store_implementation_homologation', {
    p_implementation_id: implementationId,
    p_action: action,
    p_notes: notes,
    p_client_asset_report: clientAssetReport ?? {},
  });
}





