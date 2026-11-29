import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeCreatedDateRange,
  filterEstablishments,
  normalizePlatformOverview,
  resolveEstablishmentSegment,
  resolveNextRenewalAt,
} from '../services/directoryFilters';
import {
  canAccessModule,
  canManageSubscriptions,
  canMutateTenantsOrPlans,
} from '../services/rbac';
import {
  ADMIN_BUSINESS_SEGMENTS,
  ADMIN_SEGMENT_REGISTRY,
  getRegisteredSegmentDescriptors,
  getSegmentDescriptor,
  normalizeEstablishmentSegment,
} from '../services/segmentRegistry';
import type { EstablishmentRecord, PlatformOverview } from '../types/admin';

const APP_ROOT = path.resolve(import.meta.dirname, '../..');
const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');

const ETAPA9_MIGRATION_PATH = path.join(
  WORKSPACE_ROOT,
  'supabase/migrations/20261129130000_etapa9_super_admin_multisegment.sql',
);
const PHASE1_MIGRATION_PATH = path.join(
  WORKSPACE_ROOT,
  'supabase/migrations/20261126120000_mgw_admin_phase1_stability_and_rpcs.sql',
);
const SECURITY_MIGRATION_PATH = path.join(
  WORKSPACE_ROOT,
  'supabase/migrations/20261122171122_etapa4_1_platform_admin_security_and_audit.sql',
);

const etapa9Sql = fs.readFileSync(ETAPA9_MIGRATION_PATH, 'utf8');
const phase1Sql = fs.readFileSync(PHASE1_MIGRATION_PATH, 'utf8');
const securitySql = fs.readFileSync(SECURITY_MIGRATION_PATH, 'utf8');

function buildSampleEstablishments(): EstablishmentRecord[] {
  return [
    {
      id: 't-lanche-legado',
      slug: 'mgw_lanches',
      name: 'MGW Lanches Clássico',
      business_segment: null, // estabelecimento antigo sem segment preenchido
      segment_locked: true,
      status: 'active',
      is_founder_account: true,
      billing_exempt: true,
      onboarding_completed: true,
      created_at: '2026-10-01T10:00:00Z',
      updated_at: '2026-11-28T12:00:00Z',
      owner_name: 'Carlos Fundador',
      owner_email: 'carlos@mgwlanches.com',
      timezone: 'America/Manaus',
      plan_code: 'founder_exempt',
      plan_amount_cents: 0,
      subscription_status: 'exempt',
      trial_starts_at: null,
      trial_ends_at: null,
      current_period_end: null,
      next_renewal_at: null,
      grace_until: null,
      retention_status: 'none',
      retention_ends_at: null,
      digital_menu_active: true,
      digital_menu_slug: 'mgw_lanches',
      active_members_count: 3,
      products_count: 28,
      combos_count: 4,
      sales_count: 350,
      online_orders_count: 85,
      inventory_items_count: 0,
      last_sale_at: '2026-11-28T19:00:00Z',
    },
    {
      id: 't-lanche-trial',
      slug: 'burger-norte',
      name: 'Burger do Norte',
      business_segment: 'lanchonete',
      segment_locked: true,
      status: 'active',
      is_founder_account: false,
      billing_exempt: false,
      onboarding_completed: false,
      created_at: '2026-11-26T14:00:00Z',
      updated_at: '2026-11-26T14:00:00Z',
      owner_name: 'Fernanda Souza',
      owner_email: 'fernanda@burgernorte.com',
      timezone: 'America/Manaus',
      plan_code: 'trial',
      plan_amount_cents: 0,
      subscription_status: 'trialing',
      trial_starts_at: '2026-11-26T14:00:00Z',
      trial_ends_at: '2026-11-29T14:00:00Z',
      current_period_end: '2026-11-29T14:00:00Z',
      next_renewal_at: null,
      grace_until: null,
      retention_status: 'none',
      retention_ends_at: null,
      digital_menu_active: false,
      digital_menu_slug: 'burger-norte',
      active_members_count: 1,
      products_count: 6,
      combos_count: 1,
      sales_count: 4,
      online_orders_count: 1,
      inventory_items_count: 0,
      last_sale_at: '2026-11-27T21:00:00Z',
    },
    {
      id: 't-adega-ativa',
      slug: 'adega-imperial',
      name: 'Adega Imperial Premium',
      business_segment: 'adega',
      segment_locked: true,
      status: 'active',
      is_founder_account: false,
      billing_exempt: false,
      onboarding_completed: true,
      created_at: '2026-11-15T10:00:00Z',
      updated_at: '2026-11-28T10:00:00Z',
      owner_name: 'Rafael Monteiro',
      owner_email: 'rafael@adegaimperial.com',
      timezone: 'America/Manaus',
      plan_code: 'pro_mensal',
      plan_amount_cents: 4990,
      subscription_status: 'authorized',
      trial_starts_at: '2026-11-15T10:00:00Z',
      trial_ends_at: '2026-11-18T10:00:00Z',
      current_period_end: '2026-12-18T10:00:00Z',
      next_renewal_at: '2026-12-18T10:00:00Z',
      grace_until: null,
      retention_status: 'none',
      retention_ends_at: null,
      digital_menu_active: true,
      digital_menu_slug: 'adega-imperial',
      active_members_count: 4,
      products_count: 140,
      combos_count: 12,
      sales_count: 420,
      online_orders_count: 96,
      inventory_items_count: 138,
      inventory_movements_count: 512,
      last_sale_at: '2026-11-29T02:00:00Z',
      last_order_at: '2026-11-29T01:40:00Z',
      last_inventory_movement_at: '2026-11-29T02:01:00Z',
    },
    {
      id: 't-adega-suspensa',
      slug: 'adega-central',
      name: 'Adega Central Beer',
      business_segment: 'adega',
      segment_locked: true,
      status: 'suspended',
      is_founder_account: false,
      billing_exempt: false,
      onboarding_completed: true,
      created_at: '2026-09-10T10:00:00Z',
      updated_at: '2026-11-20T10:00:00Z',
      owner_name: 'Juliana Ribeiro',
      owner_email: 'juliana@adegacentral.com',
      timezone: 'America/Manaus',
      plan_code: 'pro_mensal',
      plan_amount_cents: 4990,
      subscription_status: 'expired',
      trial_starts_at: '2026-09-10T10:00:00Z',
      trial_ends_at: '2026-09-13T10:00:00Z',
      current_period_end: '2026-11-10T10:00:00Z',
      next_renewal_at: null,
      grace_until: null,
      retention_status: 'active_retention',
      retention_ends_at: '2027-05-10T10:00:00Z',
      digital_menu_active: false,
      digital_menu_slug: 'adega-central',
      active_members_count: 2,
      products_count: 64,
      combos_count: 5,
      sales_count: 89,
      online_orders_count: 14,
      inventory_items_count: 60,
      inventory_movements_count: 190,
      last_sale_at: '2026-11-09T23:00:00Z',
    },
  ];
}

test('1-3. Identifica Lanchonetes, Adegas e trata estabelecimentos legados/nulos como lanchonete', () => {
  assert.equal(normalizeEstablishmentSegment(null), 'lanchonete');
  assert.equal(normalizeEstablishmentSegment(undefined), 'lanchonete');
  assert.equal(normalizeEstablishmentSegment(''), 'lanchonete');
  assert.equal(normalizeEstablishmentSegment('legacy'), 'lanchonete');
  assert.equal(normalizeEstablishmentSegment('ADEGA'), 'adega');

  const items = buildSampleEstablishments();
  const lanchonetes = filterEstablishments(items, {
    segmentFilter: ADMIN_BUSINESS_SEGMENTS.LANCHONETE,
    subscriptionFilter: 'all',
    menuFilter: 'all',
    onboardingFilter: 'all',
  });
  const adegas = filterEstablishments(items, {
    segmentFilter: ADMIN_BUSINESS_SEGMENTS.ADEGA,
    subscriptionFilter: 'all',
    menuFilter: 'all',
    onboardingFilter: 'all',
  });

  // Lanchonetes deve incluir o legado (business_segment: null) + burger-norte
  assert.deepEqual(
    lanchonetes.map((t) => t.id),
    ['t-lanche-legado', 't-lanche-trial'],
  );
  assert.equal(resolveEstablishmentSegment(items[0]), 'lanchonete');

  // Adegas deve retornar exclusivamente as duas adegas
  assert.deepEqual(
    adegas.map((t) => t.id),
    ['t-adega-ativa', 't-adega-suspensa'],
  );
});

test('4. Filtros por segmento, situação da conta, assinatura, período de cadastro e busca (nome/responsável/e-mail)', () => {
  const items = buildSampleEstablishments();

  // Busca por nome do responsável (owner_name)
  const byOwnerName = filterEstablishments(items, {
    segmentFilter: 'all',
    subscriptionFilter: 'all',
    menuFilter: 'all',
    onboardingFilter: 'all',
    searchQuery: 'Rafael Monteiro',
  });
  assert.equal(byOwnerName.length, 1);
  assert.equal(byOwnerName[0]?.id, 't-adega-ativa');

  // Filtro assinatura expirada + segmento adega
  const expiredAdegas = filterEstablishments(items, {
    segmentFilter: 'adega',
    statusFilter: 'suspended',
    subscriptionFilter: 'expired',
    menuFilter: 'all',
    onboardingFilter: 'all',
  });
  assert.equal(expiredAdegas.length, 1);
  assert.equal(expiredAdegas[0]?.id, 't-adega-suspensa');

  // Filtro de período de cadastro (últimos 7 dias a partir de 2026-11-29)
  const refNow = new Date('2026-11-29T12:00:00Z');
  const range7d = computeCreatedDateRange('7d', '', '', refNow);
  const recentOnly = filterEstablishments(items, {
    segmentFilter: 'all',
    subscriptionFilter: 'all',
    menuFilter: 'all',
    onboardingFilter: 'all',
    createdFrom: range7d.fromIso,
    createdTo: range7d.toIso,
  });
  assert.deepEqual(
    recentOnly.map((t) => t.id),
    ['t-lanche-trial'],
  );

  // Próxima renovação aparece apenas para assinaturas ativas não isentas
  assert.equal(resolveNextRenewalAt(items[0]), null);
  assert.equal(resolveNextRenewalAt(items[2]), '2026-12-18T10:00:00Z');
  assert.equal(resolveNextRenewalAt(items[3]), null);
});

test('5-6. Indicadores gerais, comparativo entre segmentos, extensibilidade e separação estrita da receita da plataforma', () => {
  const rawOverview: PlatformOverview = {
    totalClients: 20,
    totalTenants: 4,
    activeTenants: 3,
    suspendedTenants: 1,
    founderTenants: 1,
    trialActive: 1,
    paidActive: 1,
    pastDue: 0,
    cancelledOrExpired: 1,
    retentionActive: 1,
    mrrCents: 4990,
    approvedPaymentsCents: 14970,
    pendingPaymentsCount: 0,
    failedPaymentsCount: 0,
    openTicketsCount: 0,
    webhookFailedCount: 0,
    salesCount30d: 863,
    onlineOrdersCount30d: 196,
    monthlySeries: [
      {
        month_key: '2026-11',
        label: 'Nov/26',
        new_tenants: 2,
        new_lanchonete: 1,
        new_adega: 1,
        new_paid: 1,
        cancellations_count: 1,
        sales_count: 500,
        subscription_revenue_cents: 4990,
        revenue_lanchonete_cents: 0,
        revenue_adega_cents: 4990,
      },
    ],
    recentTenants: [
      {
        id: 't-lanche-legado',
        slug: 'mgw_lanches',
        name: 'MGW Lanches',
        business_segment: null,
        status: 'active',
        is_founder: true,
        billing_exempt: true,
        onboarding_completed: true,
        created_at: '2026-11-01T10:00:00Z',
        subscription_status: 'exempt',
        plan_code: 'founder_exempt',
        trial_ends_at: null,
      },
    ],
    segmentBreakdown: [
      {
        segment: 'lanchonete',
        totalTenants: 2,
        activeTenants: 2,
        suspendedTenants: 0,
        archivedTenants: 0,
        trialActive: 1,
        paidActive: 0,
        expiredSubscriptions: 0,
        cancelledSubscriptions: 0,
        exemptTenants: 1,
        newTenantsMonth: 1,
        newTenantsPrevMonth: 1,
        newTenants30d: 1,
        mrrCents: 0,
        approvedMonthCents: 0,
        approvedTotalCents: 4990,
      },
      {
        segment: 'adega',
        totalTenants: 2,
        activeTenants: 1,
        suspendedTenants: 1,
        archivedTenants: 0,
        trialActive: 0,
        paidActive: 1,
        expiredSubscriptions: 1,
        cancelledSubscriptions: 0,
        exemptTenants: 0,
        newTenantsMonth: 1,
        newTenantsPrevMonth: 0,
        newTenants30d: 1,
        mrrCents: 4990,
        approvedMonthCents: 4990,
        approvedTotalCents: 9980,
      },
      // Extensibilidade: um futuro 3º segmento vindo do backend entra no painel sem quebrar
      {
        segment: 'mercadinho',
        totalTenants: 1,
        activeTenants: 1,
        suspendedTenants: 0,
        archivedTenants: 0,
        trialActive: 1,
        paidActive: 0,
        expiredSubscriptions: 0,
        cancelledSubscriptions: 0,
        exemptTenants: 0,
        newTenantsMonth: 1,
        newTenantsPrevMonth: 0,
        newTenants30d: 1,
        mrrCents: 0,
        approvedMonthCents: 0,
        approvedTotalCents: 0,
      },
    ],
  };

  const normalized = normalizePlatformOverview(rawOverview, new Date('2026-11-29T10:00:00Z'));
  assert.equal(normalized.recentTenants[0]?.business_segment, 'lanchonete');
  assert.equal(normalized.lanchoneteTenants, 2);
  assert.equal(normalized.adegaTenants, 2);
  assert.equal(normalized.segmentBreakdown?.length, 3);

  const thirdDesc = getSegmentDescriptor('mercadinho');
  assert.equal(thirdDesc.label, 'Mercadinho');
  assert.equal(thirdDesc.allowAdminSegmentSwitch, false);

  const registered = getRegisteredSegmentDescriptors(['mercadinho']);
  assert.ok(registered.some((d) => d.id === 'lanchonete'));
  assert.ok(registered.some((d) => d.id === 'adega'));
  assert.ok(registered.some((d) => d.id === 'mercadinho'));

  // SQL MRR e receita devem somar exclusivamente subscriptions & platform_payments, nunca public.sales.total
  assert.doesNotMatch(etapa9Sql, /sum\([^)]*sa\.(total|total_cents|amount)/i);
  assert.match(etapa9Sql, /sum\(s\.plan_amount_cents\)/i);
  assert.match(etapa9Sql, /sum\(pay\.amount_cents\)/i);
});

test('7. Proteção de segmento (somente leitura) e métricas específicas de Adega (estoque + combos)', () => {
  assert.equal(ADMIN_SEGMENT_REGISTRY.lanchonete.allowAdminSegmentSwitch, false);
  assert.equal(ADMIN_SEGMENT_REGISTRY.adega.allowAdminSegmentSwitch, false);
  assert.equal(ADMIN_SEGMENT_REGISTRY.lanchonete.usageMetrics.includes('inventory'), false);
  assert.equal(ADMIN_SEGMENT_REGISTRY.adega.usageMetrics.includes('inventory'), true);

  // SQL retorna segment_locked = true e não cria RPC para mutar business_segment
  assert.match(etapa9Sql, /true AS segment_locked/i);
  assert.equal(/UPDATE\s+public\.tenants\s+SET\s+business_segment/i.test(etapa9Sql), false);
  assert.match(etapa9Sql, /inventory_balances/i);
  assert.match(etapa9Sql, /inventory_movements/i);
  assert.match(etapa9Sql, /combos_count/i);

  const establishmentsView = fs.readFileSync(
    path.join(APP_ROOT, 'src/views/EstablishmentsView.tsx'),
    'utf8',
  );
  assert.match(establishmentsView, /Segmento \(somente leitura\)/);
  assert.match(establishmentsView, /inventory_items_count/);
  assert.match(establishmentsView, /inventory_movements_count/);
});

test('8-11. Controles de assinatura, extensão de validade (dias/meses/anos), bloqueio/reativação e auditoria preservados', () => {
  // Migration Phase 1 + Security mantêm RPCs oficiais de controle de validade, bloqueio, isenção e auditoria
  assert.match(phase1Sql, /admin_set_subscription_expiry/i);
  assert.match(phase1Sql, /v_unit NOT IN \('days', 'months', 'years'\)/i);
  assert.match(phase1Sql, /'expire'/i);
  assert.match(phase1Sql, /is_founder_account/i);
  assert.match(securitySql, /admin_manage_subscription/i);
  assert.match(securitySql, /admin_set_establishment_status/i);
  assert.match(securitySql, /write_platform_audit_log/i);

  // Etapa 9 detalhamento traz pagamentos e trilha de auditoria recentes para o estabelecimento
  assert.match(etapa9Sql, /platform_audit_logs/i);
  assert.match(etapa9Sql, /recentPayments/i);
  assert.match(etapa9Sql, /recentAuditLogs/i);

  // EstablishmentsView integra os controles reais com ReasonConfirmModal & manageSubscriptionExpiry
  const establishmentsView = fs.readFileSync(
    path.join(APP_ROOT, 'src/views/EstablishmentsView.tsx'),
    'utf8',
  );
  assert.match(establishmentsView, /manageSubscriptionExpiry/);
  assert.match(establishmentsView, /manageSubscription/);
  assert.match(establishmentsView, /setEstablishmentStatus/);
  assert.match(establishmentsView, /<ReasonConfirmModal/);
});

test('12-14. Permissões estritas (RBAC + MFA + zero anon), isolamento multi-tenant e preservação administrativa', () => {
  // Todos os RPCs Etapa 9 exigem assert_platform_admin e revogam PUBLIC/anon
  assert.match(etapa9Sql, /assert_platform_admin\(ARRAY\['super_admin', 'support', 'finance'\], false\)/i);
  assert.match(etapa9Sql, /assert_platform_admin\(ARRAY\['super_admin', 'finance'\], false\)/i);

  const rpcNames = [
    'normalize_tenant_segment(text)',
    'admin_get_platform_overview(text)',
    'admin_list_clients(text, integer, integer)',
    'admin_list_establishments(text, text, integer, integer, text, text, timestamptz, timestamptz)',
    'admin_get_establishment_detail(uuid)',
    'admin_list_plans_and_subscriptions(text, text, text)',
    'admin_get_finance_summary(text)',
    'admin_list_payments(text, integer, text)',
  ];
  for (const sig of rpcNames) {
    assert.ok(
      etapa9Sql.includes(`REVOKE ALL ON FUNCTION public.${sig} FROM PUBLIC, anon`),
      `Missing REVOKE FROM PUBLIC, anon on ${sig}`,
    );
    assert.ok(
      etapa9Sql.includes(`GRANT EXECUTE ON FUNCTION public.${sig} TO authenticated, service_role`),
      `Missing GRANT EXECUTE on ${sig}`,
    );
  }

  // Isolamento multi-tenant: migration Etapa 9 nunca remove ou altera policies operacionais nem modifica dados de tenants
  assert.equal(/DROP POLICY/i.test(etapa9Sql), false);
  assert.equal(/ALTER POLICY/i.test(etapa9Sql), false);
  assert.equal(/DELETE FROM/i.test(etapa9Sql), false);
  assert.equal(/\bUPDATE\s+public\.tenants\b/i.test(etapa9Sql), false);

  // RBAC mantém restrições por papel
  assert.equal(canAccessModule('support', 'finance'), false);
  assert.equal(canAccessModule('finance', 'admins'), false);
  assert.equal(canMutateTenantsOrPlans('support'), false);
  assert.equal(canManageSubscriptions('finance'), true);
});
