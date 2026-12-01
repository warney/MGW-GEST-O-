export type AuthoritativeSegment = 'lanchonete' | 'adega';

export type CatalogWriteRole = 'owner' | 'admin' | 'manager';

export const CATALOG_WRITE_ROLES: readonly CatalogWriteRole[] = [
  'owner',
  'admin',
  'manager',
] as const;

export class AiIntakeAuthError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AiIntakeAuthError';
    this.status = status;
    this.code = code;
  }
}

export interface TenantMemberAuthRow {
  tenant_id: string;
  role: string;
}

export interface TenantAuthRow {
  id: string;
  status: string;
  billing_exempt: boolean;
  business_segment?: string | null;
}

export interface SubscriptionAuthRow {
  status: string | null;
  trial_ends_at: string | null;
  grace_until: string | null;
  current_period_end: string | null;
  retention_status: string | null;
}

export interface AuthorizedAiIntakeContext {
  userId: string;
  userEmail: string;
  tenantId: string;
  role: CatalogWriteRole;
  segment: AuthoritativeSegment;
  billingExempt: boolean;
}

export interface AiIntakeAdminClient {
  auth: {
    getUser(token: string): Promise<{
      data: {
        user: {
          id?: string | null;
          email?: string | null;
          email_confirmed_at?: string | null;
        } | null;
      } | null;
      error: { message?: string } | null;
    }>;
  };
  from(table: string): {
    select(columns: string): any;
  };
}

const UUID_TENANT_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const DEFAULT_DEV_AND_APP_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'https://mgwgestao.com.br',
  'https://mgw-gestao.com.br',
  'https://app.mgwgestao.com.br',
  'https://www.mgwgestao.com.br',
  'https://mgw-gest-o.vercel.app',
] as const;

const PREVIEW_RUN_APP_ORIGIN_REGEX = /^https:\/\/[a-z0-9-]+\.run\.app$/i;
const PREVIEW_VERCEL_ORIGIN_REGEX =
  /^https:\/\/mgw-gest-[a-z0-9-]*-warney-fernandes-projects\.vercel\.app$/i;

function extractOriginFromUrl(rawUrl?: string | null): string | null {
  const clean = (rawUrl || '').trim();
  if (!clean) return null;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function normalizeTenantId(rawTenantId: unknown): string {
  const normalized =
    typeof rawTenantId === 'string' ? rawTenantId.trim().toLowerCase() : '';
  if (!UUID_TENANT_REGEX.test(normalized)) {
    throw new AiIntakeAuthError(
      400,
      'invalid_tenant_id',
      'Identificador de estabelecimento inválido.',
    );
  }
  return normalized;
}

export function extractBearerToken(req: Request): string {
  const value = req.headers.get('authorization')?.trim() || '';
  return value.toLowerCase().startsWith('bearer ') ? value.slice(7).trim() : '';
}

/**
 * CORS estrito para rota autenticada: nunca retorna wildcard '*'.
 * Quando ALLOWED_ORIGINS / MGW_ALLOWED_ORIGINS estiver definido, aceita
 * exclusivamente origens listadas explicitamente.
 */
export function resolveCorsOrigin(
  requestOrigin: string | null,
  allowedOriginsEnv?: string,
  extraAppUrls: readonly (string | undefined | null)[] = [],
): string | null {
  const origin = (requestOrigin || '').trim();
  if (!origin) return null;

  const rawEnv = (allowedOriginsEnv || '').trim();
  if (rawEnv) {
    const explicitAllowlist = rawEnv
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => Boolean(entry) && entry !== '*');
    return explicitAllowlist.includes(origin) ? origin : null;
  }

  const configuredUrls = extraAppUrls
    .map((candidate) => extractOriginFromUrl(candidate))
    .filter((value): value is string => Boolean(value));

  if (
    (DEFAULT_DEV_AND_APP_ORIGINS as readonly string[]).includes(origin) ||
    configuredUrls.includes(origin) ||
    PREVIEW_RUN_APP_ORIGIN_REGEX.test(origin) ||
    PREVIEW_VERCEL_ORIGIN_REGEX.test(origin)
  ) {
    return origin;
  }

  return null;
}

export function buildCorsHeaders(params: {
  requestOrigin: string | null;
  allowedOriginsEnv?: string;
  extraAppUrls?: readonly (string | undefined | null)[];
}): Record<string, string> {
  const origin = resolveCorsOrigin(
    params.requestOrigin,
    params.allowedOriginsEnv,
    params.extraAppUrls,
  );

  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };

  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
  }

  return headers;
}

export function assertCatalogWritePermission(
  role: unknown,
): asserts role is CatalogWriteRole {
  if (
    typeof role !== 'string' ||
    !(CATALOG_WRITE_ROLES as readonly string[]).includes(role)
  ) {
    throw new AiIntakeAuthError(
      403,
      'insufficient_role',
      'Seu perfil possui apenas leitura ou não tem permissão para cadastrar produtos no catálogo.',
    );
  }
}

export function resolveAuthoritativeSegment(
  rawSegment: unknown,
): AuthoritativeSegment {
  if (typeof rawSegment === 'string') {
    const normalized = rawSegment.trim().toLowerCase();
    if (normalized === 'adega') return 'adega';
  }
  return 'lanchonete';
}

export function isSubscriptionBillingActive(params: {
  billingExempt: boolean;
  sub: SubscriptionAuthRow | null | undefined;
  nowMs?: number;
}): boolean {
  const { billingExempt, sub, nowMs = Date.now() } = params;
  const subStatus = sub?.status ?? '';
  const retentionBlocked = Boolean(
    sub?.retention_status && sub.retention_status !== 'none',
  );
  if (retentionBlocked) {
    return false;
  }

  if (billingExempt || ['authorized', 'active', 'exempt', 'free'].includes(subStatus)) {
    return true;
  }

  const trialActive =
    subStatus === 'trialing' &&
    Boolean(sub?.trial_ends_at) &&
    Date.parse(sub?.trial_ends_at ?? '') > nowMs;
  const graceActive =
    (subStatus === 'paused' || subStatus === 'past_due') &&
    Boolean(sub?.grace_until) &&
    Date.parse(sub?.grace_until ?? '') > nowMs;
  const cancelledActive =
    subStatus === 'cancelled' &&
    Boolean(sub?.current_period_end) &&
    Date.parse(sub?.current_period_end ?? '') > nowMs;

  return Boolean(trialActive || graceActive || cancelledActive);
}

export async function authorizeAiIntakeTenant(
  admin: AiIntakeAdminClient,
  token: string,
  requestedTenantId: unknown,
  nowMs: number = Date.now(),
): Promise<AuthorizedAiIntakeContext> {
  if (!token) {
    throw new AiIntakeAuthError(
      401,
      'missing_token',
      'Sessão Supabase ausente. Entre novamente.',
    );
  }

  const { data: userData, error: userError } = await admin.auth.getUser(token);
  const user = userData?.user;
  if (userError || !user?.id || !user.email || !user.email_confirmed_at) {
    throw new AiIntakeAuthError(
      401,
      'invalid_session',
      'Sessão inválida ou e-mail ainda não confirmado.',
    );
  }

  const tenantId = normalizeTenantId(requestedTenantId);

  const { data: member, error: memberError } = await admin
    .from('tenant_members')
    .select('tenant_id,role')
    .eq('tenant_id', tenantId)
    .eq('user_id', user.id)
    .eq('active', true)
    .maybeSingle();

  if (memberError || !member) {
    throw new AiIntakeAuthError(
      403,
      'tenant_mismatch',
      'Você não tem vínculo ativo com este estabelecimento.',
    );
  }

  assertCatalogWritePermission((member as TenantMemberAuthRow).role);
  const role = (member as TenantMemberAuthRow).role as CatalogWriteRole;

  const { data: tenant, error: tenantError } = await admin
    .from('tenants')
    .select('id,status,billing_exempt,business_segment')
    .eq('id', tenantId)
    .maybeSingle();

  const tenantRow = tenant as TenantAuthRow | null;
  if (tenantError || !tenantRow || tenantRow.status !== 'active') {
    throw new AiIntakeAuthError(
      403,
      'tenant_inactive',
      'Este estabelecimento está suspenso ou inativo.',
    );
  }

  const { data: sub } = await admin
    .from('subscriptions')
    .select('status,trial_ends_at,grace_until,current_period_end,retention_status')
    .eq('tenant_id', tenantId)
    .maybeSingle();

  const billingActive = isSubscriptionBillingActive({
    billingExempt: Boolean(tenantRow.billing_exempt),
    sub: sub as SubscriptionAuthRow | null,
    nowMs,
  });

  if (!billingActive) {
    throw new AiIntakeAuthError(
      403,
      'billing_inactive',
      'O acesso deste estabelecimento está suspenso ou aguardando ativação.',
    );
  }

  return {
    userId: user.id,
    userEmail: user.email,
    tenantId,
    role,
    segment: resolveAuthoritativeSegment(tenantRow.business_segment),
    billingExempt: Boolean(tenantRow.billing_exempt),
  };
}
