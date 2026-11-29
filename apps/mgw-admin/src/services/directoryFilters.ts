import type { ClientRecord, EstablishmentRecord } from '../types/admin';

export type ClientAccountFilter =
  | 'all'
  | 'verified'
  | 'unconfirmed'
  | 'has_suspended'
  | 'platform_admin';

export type ClientRoleFilter = 'all' | 'owner' | 'team' | 'no_tenant';
export type ClientSortOption = 'newest' | 'last_sign_in' | 'alpha';

export interface ClientTimelineEvent {
  id: string;
  label: string;
  timestamp: string | null;
  detail: string;
  tone: 'success' | 'warning' | 'danger' | 'neutral';
}

export function filterAndSortClients(
  clients: ClientRecord[],
  options: {
    accountFilter: ClientAccountFilter;
    roleFilter: ClientRoleFilter;
    sortBy: ClientSortOption;
  },
): ClientRecord[] {
  const filtered = clients.filter((client) => {
    if (options.accountFilter === 'verified' && !client.email_confirmed_at) return false;
    if (options.accountFilter === 'unconfirmed' && client.email_confirmed_at) return false;
    if (
      options.accountFilter === 'has_suspended' &&
      !client.memberships.some((m) => !m.memberActive || m.tenantStatus === 'suspended')
    ) {
      return false;
    }
    if (options.accountFilter === 'platform_admin' && !client.is_platform_admin) return false;

    if (options.roleFilter === 'owner' && !client.memberships.some((m) => m.role === 'owner')) {
      return false;
    }
    if (
      options.roleFilter === 'team' &&
      !client.memberships.some((m) => m.role !== 'owner')
    ) {
      return false;
    }
    if (options.roleFilter === 'no_tenant' && client.memberships.length > 0) {
      return false;
    }

    return true;
  });

  return [...filtered].sort((a, b) => {
    if (options.sortBy === 'alpha') {
      const labelA = (a.full_name || a.email).toLowerCase();
      const labelB = (b.full_name || b.email).toLowerCase();
      return labelA.localeCompare(labelB, 'pt-BR');
    }
    if (options.sortBy === 'last_sign_in') {
      const timeA = a.last_sign_in_at ? new Date(a.last_sign_in_at).getTime() : 0;
      const timeB = b.last_sign_in_at ? new Date(b.last_sign_in_at).getTime() : 0;
      return timeB - timeA;
    }
    const createdA = new Date(a.created_at).getTime();
    const createdB = new Date(b.created_at).getTime();
    return createdB - createdA;
  });
}

export function resolveClientAccountStatus(client: ClientRecord): {
  status: string;
  label: string;
} {
  if (client.banned_until) {
    const bannedUntilTime = new Date(client.banned_until).getTime();
    if (Number.isNaN(bannedUntilTime) || bannedUntilTime > Date.now()) {
      return { status: 'suspended', label: 'Conta bloqueada (Auth)' };
    }
  }
  if (!client.email_confirmed_at) {
    return { status: 'pending', label: 'E-mail não confirmado' };
  }
  if (
    client.memberships.length > 0 &&
    client.memberships.every((m) => !m.memberActive || m.tenantStatus !== 'active')
  ) {
    return { status: 'suspended', label: 'Sem vínculo ativo' };
  }
  return { status: 'active', label: 'Conta ativa' };
}

export function buildClientRegistrationHistory(client: ClientRecord): ClientTimelineEvent[] {
  const events: ClientTimelineEvent[] = [
    {
      id: 'created',
      label: 'Cadastro no Supabase Auth',
      timestamp: client.created_at,
      detail: client.email,
      tone: 'neutral',
    },
    {
      id: 'confirmed',
      label: client.email_confirmed_at ? 'E-mail confirmado' : 'Confirmação de e-mail pendente',
      timestamp: client.email_confirmed_at,
      detail: client.email_confirmed_at ? 'Identidade verificada' : 'Aguardando verificação',
      tone: client.email_confirmed_at ? 'success' : 'warning',
    },
    {
      id: 'last-login',
      label: 'Último login registrado',
      timestamp: client.last_sign_in_at,
      detail: client.last_sign_in_at ? 'Sessão autenticada' : 'Nenhum acesso concluído',
      tone: client.last_sign_in_at ? 'success' : 'neutral',
    },
  ];

  if (client.banned_until) {
    events.push({
      id: 'ban',
      label: 'Restrição Auth configurada',
      timestamp: client.banned_until,
      detail: 'Campo banned_until preenchido em auth.users',
      tone: 'danger',
    });
  }

  return events;
}

export type EstablishmentSubscriptionFilter =
  | 'all'
  | 'trialing'
  | 'paid'
  | 'authorized'
  | 'exempt'
  | 'past_due'
  | 'expired'
  | 'cancelled'
  | 'suspended'
  | 'blocked';

export type EstablishmentMenuFilter = 'all' | 'published' | 'unpublished';
export type EstablishmentOnboardingFilter = 'all' | 'completed' | 'pending';
export type EstablishmentCreatedPeriodFilter = 'all' | '7d' | '30d' | 'month' | '90d' | 'custom';

import type {
  PlatformOverview,
  SegmentOverviewBreakdownItem,
} from '../types/admin';
import {
  ADMIN_BUSINESS_SEGMENTS,
  getRegisteredSegmentDescriptors,
  normalizeEstablishmentSegment,
} from './segmentRegistry';

export function computeCreatedDateRange(
  period: EstablishmentCreatedPeriodFilter,
  customFrom = '',
  customTo = '',
  now = new Date(),
): { fromIso: string | null; toIso: string | null } {
  if (period === 'all') {
    return { fromIso: null, toIso: null };
  }
  if (period === 'custom') {
    return {
      fromIso: customFrom ? new Date(`${customFrom}T00:00:00`).toISOString() : null,
      toIso: customTo ? new Date(`${customTo}T23:59:59.999`).toISOString() : null,
    };
  }
  if (period === 'month') {
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    return { fromIso: startOfMonth.toISOString(), toIso: null };
  }
  const days = period === '7d' ? 7 : period === '30d' ? 30 : 90;
  const from = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return { fromIso: from.toISOString(), toIso: null };
}

export function resolveEstablishmentSegment(tenant: {
  business_segment?: string | null;
}): string {
  return normalizeEstablishmentSegment(tenant.business_segment);
}

export function resolveNextRenewalAt(tenant: {
  subscription_status?: string | null;
  billing_exempt?: boolean;
  current_period_end?: string | null;
  next_renewal_at?: string | null;
}): string | null {
  if (tenant.next_renewal_at) return tenant.next_renewal_at;
  if (
    !tenant.billing_exempt &&
    ['authorized', 'active'].includes(tenant.subscription_status ?? '')
  ) {
    return tenant.current_period_end ?? null;
  }
  return null;
}

export function filterEstablishments(
  items: EstablishmentRecord[],
  options: {
    segmentFilter?: string;
    statusFilter?: string;
    subscriptionFilter: EstablishmentSubscriptionFilter;
    menuFilter: EstablishmentMenuFilter;
    onboardingFilter: EstablishmentOnboardingFilter;
    createdFrom?: string | null;
    createdTo?: string | null;
    searchQuery?: string;
  },
): EstablishmentRecord[] {
  const normalizedSegmentFilter = (options.segmentFilter ?? 'all').trim().toLowerCase() || 'all';
  const normalizedStatusFilter = (options.statusFilter ?? 'all').trim().toLowerCase() || 'all';
  const search = (options.searchQuery ?? '').trim().toLowerCase();
  const fromMs = options.createdFrom ? new Date(options.createdFrom).getTime() : null;
  const toMs = options.createdTo ? new Date(options.createdTo).getTime() : null;

  return items.filter((tenant) => {
    const subStatus = tenant.subscription_status ?? '';
    const tenantSegment = resolveEstablishmentSegment(tenant);

    if (normalizedSegmentFilter !== 'all' && tenantSegment !== normalizedSegmentFilter) {
      return false;
    }

    if (normalizedStatusFilter !== 'all' && tenant.status !== normalizedStatusFilter) {
      return false;
    }

    if (options.subscriptionFilter === 'trialing' && subStatus !== 'trialing') {
      return false;
    }
    if (
      (options.subscriptionFilter === 'paid' || options.subscriptionFilter === 'authorized') &&
      !['authorized', 'active'].includes(subStatus)
    ) {
      return false;
    }
    if (
      options.subscriptionFilter === 'exempt' &&
      !tenant.billing_exempt &&
      !tenant.is_founder_account &&
      subStatus !== 'exempt'
    ) {
      return false;
    }
    if (
      options.subscriptionFilter === 'past_due' &&
      !['past_due', 'paused', 'pending'].includes(subStatus)
    ) {
      return false;
    }
    if (options.subscriptionFilter === 'expired' && subStatus !== 'expired') {
      return false;
    }
    if (options.subscriptionFilter === 'cancelled' && subStatus !== 'cancelled') {
      return false;
    }
    if (
      options.subscriptionFilter === 'suspended' &&
      subStatus !== 'suspended' &&
      tenant.status !== 'suspended'
    ) {
      return false;
    }
    if (
      options.subscriptionFilter === 'blocked' &&
      !['suspended', 'cancelled', 'expired'].includes(subStatus) &&
      tenant.status === 'active'
    ) {
      return false;
    }

    if (options.menuFilter === 'published' && !tenant.digital_menu_active) return false;
    if (options.menuFilter === 'unpublished' && tenant.digital_menu_active) return false;

    if (options.onboardingFilter === 'completed' && !tenant.onboarding_completed) return false;
    if (options.onboardingFilter === 'pending' && tenant.onboarding_completed) return false;

    if (fromMs !== null && !Number.isNaN(fromMs)) {
      const createdMs = new Date(tenant.created_at).getTime();
      if (Number.isNaN(createdMs) || createdMs < fromMs) return false;
    }
    if (toMs !== null && !Number.isNaN(toMs)) {
      const createdMs = new Date(tenant.created_at).getTime();
      if (Number.isNaN(createdMs) || createdMs > toMs) return false;
    }

    if (search) {
      const haystacks = [
        tenant.name,
        tenant.slug,
        tenant.owner_email ?? '',
        tenant.owner_name ?? '',
      ];
      if (!haystacks.some((val) => val.toLowerCase().includes(search))) {
        return false;
      }
    }

    return true;
  });
}

export function normalizePlatformOverview(
  overview: PlatformOverview,
  now = new Date(),
): PlatformOverview {
  const recentTenants = (overview.recentTenants ?? []).map((item) => ({
    ...item,
    business_segment: normalizeEstablishmentSegment(item.business_segment),
  }));

  const breakdownMap = new Map<string, SegmentOverviewBreakdownItem>();
  for (const row of overview.segmentBreakdown ?? []) {
    const seg = normalizeEstablishmentSegment(row.segment);
    breakdownMap.set(seg, { ...row, segment: seg });
  }

  const descriptors = getRegisteredSegmentDescriptors(breakdownMap.keys());
  const normalizedBreakdown: SegmentOverviewBreakdownItem[] = descriptors.map((desc) => {
    const existing = breakdownMap.get(desc.id);
    if (existing) return existing;
    return {
      segment: desc.id,
      totalTenants:
        desc.id === ADMIN_BUSINESS_SEGMENTS.LANCHONETE
          ? (overview.lanchoneteTenants ?? 0)
          : desc.id === ADMIN_BUSINESS_SEGMENTS.ADEGA
            ? (overview.adegaTenants ?? 0)
            : 0,
      activeTenants: 0,
      suspendedTenants: 0,
      archivedTenants: 0,
      trialActive: 0,
      paidActive: 0,
      expiredSubscriptions: 0,
      cancelledSubscriptions: 0,
      exemptTenants: 0,
      newTenantsMonth: 0,
      newTenantsPrevMonth: 0,
      newTenants30d: 0,
      mrrCents: 0,
      approvedMonthCents: 0,
      approvedTotalCents: 0,
    };
  });

  const lanchoneteRow = normalizedBreakdown.find(
    (item) => item.segment === ADMIN_BUSINESS_SEGMENTS.LANCHONETE,
  );
  const adegaRow = normalizedBreakdown.find(
    (item) => item.segment === ADMIN_BUSINESS_SEGMENTS.ADEGA,
  );

  const monthStartMs = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const latestMonth = overview.monthlySeries[overview.monthlySeries.length - 1];
  const recentMonthCount = recentTenants.filter(
    (t) => new Date(t.created_at).getTime() >= monthStartMs,
  ).length;

  return {
    ...overview,
    appliedSegment: overview.appliedSegment ?? 'all',
    lanchoneteTenants: overview.lanchoneteTenants ?? lanchoneteRow?.totalTenants ?? 0,
    adegaTenants: overview.adegaTenants ?? adegaRow?.totalTenants ?? 0,
    newTenants7d: overview.newTenants7d ?? 0,
    newTenants30d: overview.newTenants30d ?? 0,
    newTenantsMonth:
      overview.newTenantsMonth ?? latestMonth?.new_tenants ?? recentMonthCount,
    expiredSubscriptions: overview.expiredSubscriptions ?? 0,
    cancelledSubscriptions: overview.cancelledSubscriptions ?? 0,
    approvedMonthCents: overview.approvedMonthCents ?? 0,
    recentTenants,
    segmentBreakdown: normalizedBreakdown,
  };
}

