import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { canAccessModule, MODULE_RULES } from '../services/rbac';
import {
  canMarkStoreImplementationCompleted,
  canTransitionStoreImplementationStatus,
  composeUnifiedStoreAddress,
  compute24hDeadlineIso,
  computeStoreImplementationKpis,
  evaluateStoreDataCompleteness,
  filterStoreImplementations,
  getAllowedNextStatuses,
  hasStoreFormUnsavedChanges,
  isStoreImplementationOverdue,
  resolveImplementationEventLabel,
  resolveStoreDataStatusMeta,
  resolveStoreImplementationSlaStatus,
  resolveStoreImplementationStatusLabel,
  sortStoreImplementationsForQueue,
  STORE_IMPLEMENTATION_STATUS_META,
  STORE_IMPLEMENTATION_STATUS_ORDER,
  validateStoreImplementationProfileForm,
  type StoreImplementationRequestRecord,
  type StoreImplementationStoreFormValues,
} from '../services/storeImplementation';
import {
  calculateComboEstimatedCost,
  computeCatalogKpis,
  computeProductFinancials,
  filterCatalogAddonGroups,
  filterCatalogCombos,
  filterCatalogProducts,
  resolveCatalogStatusMeta,
  validateAddonGroupInput,
  validateAddonOptionInput,
  validateCatalogComboInput,
  validateCategoryInput,
  validateUniversalCatalogProductInput,
  type AdminCatalogAddonGroup,
  type AdminCatalogCategory,
  type AdminCatalogCombo,
  type AdminCatalogProduct,
} from '../services/storeCatalog';
import {
  buildInitialStockConversionOptions,
  classifyAdminStockProductState,
  computeInitialStockKpis,
  convertInitialStockQuantity,
  doesProductRequireAdjustmentMode,
  filterInitialStockProducts,
  resolveStockMovementTypeLabel,
  resolveStockStatusMeta,
  validateInitialStockBatch,
  validateInitialStockEntry,
  validatePackagingConversionInput,
  validateStockStatusReviewUpdate,
  type AdminStockProductRecord,
} from '../services/storeInitialStock';

import {
  buildPublicDigitalMenuUrl,
  DEFAULT_DIGITAL_MENU_HOME_SECTIONS_ORDER,
  evaluateBrandingCompleteness,
  getStoreMonogram,
  moveDigitalMenuHomeSection,
  normalizeDigitalMenuHomeSectionsOrder,
  resolveBrandingStatusMeta,
  sanitizeMenuSlug,
  validateBrandingSettingsInput,
  validateBrandingStatusUpdate,
  validatePromoBannerInput,
} from '../services/storeBranding';
import {
  isValidBrandingTenantStoragePath,
  isValidMenuTenantStoragePath,
  validateCatalogImageFile,
} from '../services/catalogImageUpload';
import {
  buildHomologationMenuPreviewUrl,
  buildHomologationProbeList,
  computeHomologationSummary,
  groupHomologationChecksBySection,
  isStockBalanceCheckApplicableForSegment,
  mergeClientAssetProbes,
  resolveHomologationCheckStatusMeta,
  resolveHomologationStageStatusMeta,
  validateHomologationItemUpdate,
  validateHomologationSubmission,
  validateTenantsIsolationInProbeTargets,
  type HomologationAssetProbeTargets,
  type HomologationCheckItem,
} from '../services/storeHomologation';

const APP_ROOT = path.resolve(import.meta.dirname, '../..');
const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const STAGE2_MIGRATION_PATH = path.join(
  WORKSPACE_ROOT,
  'supabase/migrations/20261202190000_mgw_admin_store_implementations_stage2.sql',
);
const STAGE3_MIGRATION_PATH = path.join(
  WORKSPACE_ROOT,
  'supabase/migrations/20261202200000_mgw_admin_store_implementations_stage3_store_data.sql',
);
const STAGE4_MIGRATION_PATH = path.join(
  WORKSPACE_ROOT,
  'supabase/migrations/20261202210000_mgw_admin_store_implementations_stage4_catalog.sql',
);
const STAGE5_MIGRATION_PATH = path.join(
  WORKSPACE_ROOT,
  'supabase/migrations/20261203120000_mgw_admin_store_implementations_stage5_initial_stock.sql',
);
const STAGE6_MIGRATION_PATH = path.join(
  WORKSPACE_ROOT,
  'supabase/migrations/20261203150000_mgw_admin_store_implementations_stage6_branding.sql',
);
const STAGE7_MIGRATION_PATH = path.join(
  WORKSPACE_ROOT,
  'supabase/migrations/20261203170000_mgw_admin_store_implementations_stage7_homologation.sql',
);
const HARDENING_MIGRATION_PATH = path.join(
  WORKSPACE_ROOT,
  'supabase/migrations/20261203180000_mgw_store_implementation_hardening.sql',
);

const stage2Sql = fs.readFileSync(STAGE2_MIGRATION_PATH, 'utf8');
const stage3Sql = fs.readFileSync(STAGE3_MIGRATION_PATH, 'utf8');
const stage4Sql = fs.readFileSync(STAGE4_MIGRATION_PATH, 'utf8');

test('1. RBAC exposes Implantação de Lojas only to authorized operational roles and preserves existing items', () => {
  assert.equal(canAccessModule('super_admin', 'store_implementations'), true);
  assert.equal(canAccessModule('support', 'store_implementations'), true);
  assert.equal(canAccessModule('finance', 'store_implementations'), false);
  assert.equal(canAccessModule(null, 'store_implementations'), false);

  const rule = MODULE_RULES.find((item) => item.id === 'store_implementations');
  assert.equal(rule?.label, 'Implantação de Lojas');
  assert.equal(rule?.group, 'Operação');

  for (const id of [
    'dashboard',
    'clients',
    'establishments',
    'plans',
    'finance',
    'partners',
    'support',
    'monitoring',
    'settings',
    'admins',
    'analytics',
    'audit',
  ] as const) {
    assert.ok(MODULE_RULES.some((item) => item.id === id), `Missing existing module: ${id}`);
  }
});

test('2. Six official implementation states are defined with Portuguese labels and semantic tones', () => {
  assert.deepEqual(STORE_IMPLEMENTATION_STATUS_ORDER, [
    'awaiting_setup',
    'in_setup',
    'waiting_client_info',
    'in_review',
    'completed',
    'cancelled',
  ]);

  const actualLabels = STORE_IMPLEMENTATION_STATUS_ORDER.map(
    (status) => STORE_IMPLEMENTATION_STATUS_META[status].label,
  );
  assert.deepEqual(actualLabels, [
    'Aguardando implantação',
    'Em implantação',
    'Aguardando informações do cliente',
    'Em revisão',
    'Concluída',
    'Cancelada',
  ]);
  assert.equal(resolveStoreImplementationStatusLabel('in_setup'), 'Em implantação');
});

test('3. KPIs, queue prioritization (oldest awaiting_setup first), search, and filters work accurately', () => {
  assert.deepEqual(computeStoreImplementationKpis([]), {
    totalRequests: 0,
    awaitingSetup: 0,
    inSetup: 0,
    completed: 0,
    overdueCount: 0,
  });

  const nowMs = Date.parse('2026-12-03T15:00:00Z');
  const sample: StoreImplementationRequestRecord[] = [
    {
      id: 'req-in-setup-overdue',
      tenant_id: 'ten-2',
      establishment_name: 'Adega Porto',
      tenant_slug: 'adega-porto',
      business_segment: 'adega',
      responsible_name: 'Carla Dias',
      registered_email: 'carla@porto.com',
      requested_at: '2026-12-01T12:00:00Z',
      started_at: '2026-12-02T10:00:00Z',
      delivery_deadline_at: '2026-12-03T10:00:00Z', // overdue at 15:00Z
      status: 'in_setup',
      assigned_admin_email: 'suporte@mgw.com',
    },
    {
      id: 'req-awaiting-newer',
      tenant_id: 'ten-4',
      establishment_name: 'Burger Sul',
      tenant_slug: 'burger-sul',
      business_segment: 'lanchonete',
      responsible_name: 'Paulo',
      registered_email: 'paulo@burgersul.com',
      requested_at: '2026-12-02T14:00:00Z',
      delivery_deadline_at: null,
      status: 'awaiting_setup',
    },
    {
      id: 'req-awaiting-oldest',
      tenant_id: 'ten-1',
      establishment_name: 'Hamburgueria Central',
      tenant_slug: 'hamburgueria-central',
      business_segment: 'lanchonete',
      responsible_name: 'Marcos Lima',
      registered_email: 'marcos@central.com',
      requested_at: '2026-12-01T10:00:00Z',
      delivery_deadline_at: null,
      status: 'awaiting_setup',
    },
    {
      id: 'req-completed',
      tenant_id: 'ten-3',
      establishment_name: 'Lanchonete Norte',
      tenant_slug: 'lanchonete-norte',
      business_segment: 'lanchonete',
      responsible_name: 'João Pedro',
      registered_email: 'joao@norte.com',
      requested_at: '2026-11-29T10:00:00Z',
      started_at: '2026-11-29T11:00:00Z',
      delivery_deadline_at: '2026-11-30T11:00:00Z',
      completed_at: '2026-11-30T09:00:00Z',
      status: 'completed',
    },
  ];

  assert.deepEqual(computeStoreImplementationKpis(sample, nowMs), {
    totalRequests: 4,
    awaitingSetup: 2,
    inSetup: 1,
    completed: 1,
    overdueCount: 1,
  });

  // Queue prioritization places oldest awaiting_setup first
  const sorted = sortStoreImplementationsForQueue(sample);
  assert.deepEqual(
    sorted.map((item) => item.id),
    ['req-awaiting-oldest', 'req-awaiting-newer', 'req-completed', 'req-in-setup-overdue'],
  );

  // Overdue filter + email search
  assert.deepEqual(
    filterStoreImplementations(sample, { statusFilter: 'overdue', nowMs }).map((i) => i.id),
    ['req-in-setup-overdue'],
  );
  assert.deepEqual(
    filterStoreImplementations(sample, {
      statusFilter: 'all',
      searchQuery: 'carla@porto.com',
      nowMs,
    }).map((i) => i.id),
    ['req-in-setup-overdue'],
  );
});

test('4. 24-hour SLA calculation starts from started_at, detects on-time vs overdue, and terminal states are never overdue', () => {
  const startedAt = '2026-12-02T14:30:00.000Z';
  const deadline = compute24hDeadlineIso(startedAt);
  assert.equal(deadline, '2026-12-03T14:30:00.000Z');
  assert.equal(compute24hDeadlineIso(null), null);

  const activeItem: StoreImplementationRequestRecord = {
    id: 'req-sla',
    tenant_id: 'ten-sla',
    establishment_name: 'Teste SLA',
    tenant_slug: 'teste-sla',
    responsible_name: 'Ana',
    registered_email: 'ana@sla.com',
    requested_at: '2026-12-01T10:00:00.000Z',
    started_at: startedAt,
    delivery_deadline_at: deadline,
    status: 'in_setup',
  };

  // Before deadline -> on_time
  const beforeDeadlineMs = Date.parse('2026-12-03T10:00:00.000Z');
  assert.equal(isStoreImplementationOverdue(activeItem, beforeDeadlineMs), false);
  assert.equal(resolveStoreImplementationSlaStatus(activeItem, beforeDeadlineMs).state, 'on_time');

  // Even if paused waiting_client_info, deadline is NOT reset and overdue still applies
  const waitingClient: StoreImplementationRequestRecord = {
    ...activeItem,
    status: 'waiting_client_info',
  };
  const afterDeadlineMs = Date.parse('2026-12-03T16:00:00.000Z');
  assert.equal(isStoreImplementationOverdue(waitingClient, afterDeadlineMs), true);
  assert.equal(resolveStoreImplementationSlaStatus(waitingClient, afterDeadlineMs).state, 'overdue');

  // Completed or cancelled are never counted as active overdue
  assert.equal(
    isStoreImplementationOverdue({ ...activeItem, status: 'completed' }, afterDeadlineMs),
    false,
  );
  assert.equal(
    isStoreImplementationOverdue({ ...activeItem, status: 'cancelled' }, afterDeadlineMs),
    false,
  );
});

test('5. Strict status transition rules enforce start before review/completion and mandatory justification for waiting_client_info/cancelled', () => {
  const awaiting: StoreImplementationRequestRecord = {
    id: 'req-1',
    tenant_id: 'ten-1',
    establishment_name: 'Loja A',
    tenant_slug: 'loja-a',
    responsible_name: 'Ana',
    registered_email: 'ana@lojaa.com',
    requested_at: '2026-12-02T10:00:00Z',
    started_at: null,
    delivery_deadline_at: null,
    status: 'awaiting_setup',
  };

  // Cannot skip directly from awaiting_setup to completed or in_review
  assert.equal(canTransitionStoreImplementationStatus(awaiting, 'completed').allowed, false);
  assert.equal(canTransitionStoreImplementationStatus(awaiting, 'in_review').allowed, false);
  assert.deepEqual(getAllowedNextStatuses(awaiting), [
    'in_setup',
    'waiting_client_info',
    'cancelled',
  ]);

  // Starting implementation is allowed
  assert.equal(canTransitionStoreImplementationStatus(awaiting, 'in_setup').allowed, true);

  // waiting_client_info & cancelled require >= 3 char reason
  assert.equal(
    canTransitionStoreImplementationStatus(awaiting, 'waiting_client_info', '').allowed,
    false,
  );
  assert.equal(
    canTransitionStoreImplementationStatus(
      awaiting,
      'waiting_client_info',
      'Faltam fotos dos combos',
    ).allowed,
    true,
  );
  assert.equal(canTransitionStoreImplementationStatus(awaiting, 'cancelled', 'no').allowed, false);
  assert.equal(
    canTransitionStoreImplementationStatus(
      awaiting,
      'cancelled',
      'Cliente desistiu do serviço',
    ).allowed,
    true,
  );

  // Once started, the request can enter review, but cannot complete before server-approved homologation.
  const inSetupStarted: StoreImplementationRequestRecord = {
    ...awaiting,
    status: 'in_setup',
    started_at: '2026-12-02T11:00:00Z',
    delivery_deadline_at: '2026-12-03T11:00:00Z',
  };
  assert.equal(canTransitionStoreImplementationStatus(inSetupStarted, 'in_review').allowed, true);
  assert.equal(canTransitionStoreImplementationStatus(inSetupStarted, 'completed').allowed, false);
  assert.equal(getAllowedNextStatuses(inSetupStarted).includes('completed'), false);

  const homologated: StoreImplementationRequestRecord = {
    ...inSetupStarted,
    status: 'in_review',
    homologation_status: 'approved',
  };
  assert.equal(canMarkStoreImplementationCompleted(homologated).allowed, true);
  assert.equal(canTransitionStoreImplementationStatus(homologated, 'completed').allowed, true);
  assert.equal(getAllowedNextStatuses(homologated).includes('completed'), true);

  // Stale checklist flags no longer authorize completion without approved homologation.
  assert.equal(
    canMarkStoreImplementationCompleted({
      ...inSetupStarted,
      configuration_checklist_completed: true,
      categories_configured_count: 10,
      products_configured_count: 10,
      digital_menu_configured: true,
    }).allowed,
    false,
  );

  // Terminal states cannot transition anywhere
  assert.deepEqual(
    getAllowedNextStatuses({ status: 'completed', started_at: '2026-12-02T11:00:00Z' }),
    [],
  );
  assert.deepEqual(
    getAllowedNextStatuses({ status: 'cancelled', started_at: null }),
    [],
  );
  assert.equal(resolveImplementationEventLabel('deadline_updated'), 'Prazo ajustado');
});

test('6. Stage 02 SQL migration enforces schema, duplicate active lock, immutability, SLA preservation, RLS isolation, and audited RPCs', () => {
  assert.match(stage2Sql, /CREATE TABLE IF NOT EXISTS public\.store_implementations/i);
  assert.match(stage2Sql, /CREATE TABLE IF NOT EXISTS public\.store_implementation_history/i);
  assert.match(stage2Sql, /uq_store_implementations_active_tenant/i);
  assert.match(
    stage2Sql,
    /BEFORE UPDATE OR DELETE ON public\.store_implementation_history/i,
  );
  assert.match(stage2Sql, /guard_store_implementation_sla_invariants/i);
  assert.match(stage2Sql, /has_tenant_role\(tenant_id, ARRAY\['owner', 'admin'\]\)/i);
  assert.match(stage2Sql, /event_type <> 'notes_updated'/i);
  assert.match(stage2Sql, /assert_platform_admin\(ARRAY\['super_admin', 'support'\], false\)/i);
  assert.match(stage2Sql, /assert_platform_admin\(ARRAY\['super_admin'\], true\)/i);
  assert.match(stage2Sql, /write_platform_audit_log\(/i);
  assert.match(
    stage2Sql,
    /REVOKE ALL ON FUNCTION public\.admin_create_store_implementation\(uuid, uuid, text, boolean\) FROM PUBLIC, anon/i,
  );
  assert.match(
    stage2Sql,
    /REVOKE ALL ON FUNCTION public\.admin_transition_store_implementation_status\(uuid, text, text, uuid\) FROM PUBLIC, anon/i,
  );

  // Additive only: never drops existing operational tables or policies
  assert.equal(/DROP TABLE/i.test(stage2Sql), false);
  assert.equal(/DROP POLICY IF EXISTS (sales|tenants|products|online_orders)_/i.test(stage2Sql), false);
});

test('7. Stage 02 UI maintains security hygiene, zero direct supabase.from, zero mock data, and zero Stage 03+ scope creep', () => {
  const viewSource = fs.readFileSync(
    path.join(APP_ROOT, 'src/views/StoreImplementationsView.tsx'),
    'utf8',
  );
  assert.match(viewSource, /Implantação de Lojas/);
  assert.equal(/supabase\.from\(/.test(viewSource), false);
  assert.equal(/example\.com|teste@|João Silva/i.test(viewSource), false);
  assert.equal(/window\.(alert|confirm|prompt)\(/.test(viewSource), false);
  // Zero Stage 03+ store setup builders inside Stage 02 view
  assert.equal(/upload.*logo|criar categoria|cadastrar produto|importar estoque/i.test(viewSource), false);
});

const SAMPLE_COMPLETE_FORM: StoreImplementationStoreFormValues = {
  store_name: 'Hamburgueria Central',
  responsible_name: 'Marcos Lima',
  phone_whatsapp: '(92) 99123-4567',
  address: 'Av. Djalma Batista, 1200 - Chapada - Manaus/AM',
  description: 'Lanches artesanais na brasa.',
  opening_hours: 'Ter a Dom · 18:00 às 23:30',
  pix_key: 'pix@central.com.br',
  is_open: true,
  accepts_delivery: true,
  accepts_pickup: true,
  delivery_fee: 7,
  minimum_order_amount: 25,
  timezone: 'America/Manaus',
  start_date: '2026-12-01',
  daily_goal: 1200,
  monthly_goal: 25000,
  x_salada_price: 24,
};

test('8. Stage 03 completeness evaluator detects default placeholders, missing phone/address/hours, and ready state', () => {
  const ready = evaluateStoreDataCompleteness(SAMPLE_COMPLETE_FORM);
  assert.equal(ready.isReadyForConfigured, true);
  assert.equal(ready.completedCount, 6);
  assert.equal(ready.totalCount, 6);
  assert.equal(ready.percent, 100);

  const incomplete = evaluateStoreDataCompleteness({
    ...SAMPLE_COMPLETE_FORM,
    store_name: 'Meu Estabelecimento',
    phone_whatsapp: '9912',
    address: 'Rua',
    opening_hours: 'Consulte nosso horário de funcionamento',
    accepts_delivery: false,
    accepts_pickup: false,
  });
  assert.equal(incomplete.isReadyForConfigured, false);
  assert.equal(incomplete.completedCount, 1); // only responsible_name satisfied
  assert.equal(incomplete.missingRequiredLabels.length, 5);
});

test('9. Stage 03 validation enforces MGW Gestao limits, blocks configured when incomplete, and validates pending_review notes', () => {
  const okCheck = validateStoreImplementationProfileForm({
    values: SAMPLE_COMPLETE_FORM,
    businessSegment: 'lanchonete',
    progressMode: 'configured',
    reviewNote: '',
  });
  assert.equal(okCheck.valid, true);

  // Incomplete form cannot be forced into configured
  const blockedConfigured = validateStoreImplementationProfileForm({
    values: { ...SAMPLE_COMPLETE_FORM, phone_whatsapp: '' },
    businessSegment: 'lanchonete',
    progressMode: 'configured',
    reviewNote: '',
  });
  assert.equal(blockedConfigured.valid, false);
  assert.match(blockedConfigured.errors.join(' '), /Dados configurados/);

  // Draft save with empty phone is permitted under in_progress
  const allowedDraft = validateStoreImplementationProfileForm({
    values: { ...SAMPLE_COMPLETE_FORM, phone_whatsapp: '' },
    businessSegment: 'lanchonete',
    progressMode: 'in_progress',
    reviewNote: '',
  });
  assert.equal(allowedDraft.valid, true);

  // Opening hours <= 160 chars & description <= 300 & pending_review note required
  const invalidLimits = validateStoreImplementationProfileForm({
    values: {
      ...SAMPLE_COMPLETE_FORM,
      opening_hours: 'A'.repeat(161),
      description: 'B'.repeat(301),
      delivery_fee: 1500,
    },
    businessSegment: 'lanchonete',
    progressMode: 'pending_review',
    reviewNote: 'ok',
  });
  assert.equal(invalidLimits.valid, false);
  assert.ok(invalidLimits.errors.some((e) => e.includes('160')));
  assert.ok(invalidLimits.errors.some((e) => e.includes('300')));
  assert.ok(invalidLimits.errors.some((e) => e.includes('1.000,00')));
  assert.ok(invalidLimits.errors.some((e) => e.includes('pendência de revisão')));

  // Adega segment ignores x_salada_price validation when 0
  const adegaOk = validateStoreImplementationProfileForm({
    values: { ...SAMPLE_COMPLETE_FORM, x_salada_price: 0 },
    businessSegment: 'adega',
    progressMode: 'auto',
    reviewNote: '',
  });
  assert.equal(adegaOk.valid, true);
});

test('10. Stage 03 address composer, unsaved-change guard, and status/event labels work accurately', () => {
  const composed = composeUnifiedStoreAddress({
    street: 'Av. Eduardo Ribeiro',
    number: '450',
    complement: 'Loja 02',
    neighborhood: 'Centro',
    cityState: 'Manaus/AM',
    cep: '69010-001',
  });
  assert.equal(
    composed,
    'Av. Eduardo Ribeiro, 450 - Loja 02 - Centro - Manaus/AM · CEP 69010-001',
  );
  assert.ok(
    composeUnifiedStoreAddress({
      street: 'R'.repeat(260),
      number: '10',
      neighborhood: 'Centro',
      cityState: 'Manaus/AM',
    }).length <= 240,
  );

  assert.equal(
    hasStoreFormUnsavedChanges({
      initial: SAMPLE_COMPLETE_FORM,
      current: { ...SAMPLE_COMPLETE_FORM },
      initialProgressMode: 'auto',
      currentProgressMode: 'auto',
      initialReviewNote: '',
      currentReviewNote: '',
    }),
    false,
  );
  assert.equal(
    hasStoreFormUnsavedChanges({
      initial: SAMPLE_COMPLETE_FORM,
      current: { ...SAMPLE_COMPLETE_FORM, delivery_fee: 9 },
      initialProgressMode: 'auto',
      currentProgressMode: 'auto',
      initialReviewNote: '',
      currentReviewNote: '',
    }),
    true,
  );

  assert.equal(resolveStoreDataStatusMeta('configured').label, 'Dados configurados');
  assert.equal(resolveImplementationEventLabel('store_data_updated'), 'Dados da loja atualizados');
  assert.equal(
    resolveImplementationEventLabel('store_data_review_requested'),
    'Revisão de dados solicitada',
  );
});

test('11. Stage 03 SQL migration updates existing store records safely without duplicating tenants or wiping menu media', () => {
  assert.match(stage3Sql, /ADD COLUMN IF NOT EXISTS store_data_status/i);
  assert.match(stage3Sql, /admin_get_store_implementation_store_profile/i);
  assert.match(stage3Sql, /admin_save_store_implementation_store_profile/i);
  assert.match(stage3Sql, /WHERE id = v_impl\.tenant_id\s+FOR UPDATE/i);
  assert.match(stage3Sql, /UPDATE public\.tenants/i);
  assert.match(stage3Sql, /INSERT INTO public\.shop_settings/i);
  assert.match(stage3Sql, /INSERT INTO public\.digital_menu_settings/i);
  assert.match(stage3Sql, /INSERT INTO public\.store_implementation_history/i);
  assert.match(stage3Sql, /write_platform_audit_log\(/i);
  assert.match(
    stage3Sql,
    /REVOKE ALL ON FUNCTION public\.admin_save_store_implementation_store_profile\(uuid, jsonb\) FROM PUBLIC, anon/i,
  );

  // Never inserts into tenants or auth.users, never drops tables, never overwrites logo/banner/home_sections_order
  assert.equal(/INSERT INTO public\.tenants/i.test(stage3Sql), false);
  assert.equal(/INSERT INTO auth\.users/i.test(stage3Sql), false);
  assert.equal(/DROP TABLE/i.test(stage3Sql), false);
  assert.equal(/logo_url\s*=|banner_url\s*=|home_sections_order\s*=/i.test(stage3Sql), false);
});

test('12. Stage 03 Config Modal keeps security hygiene, zero direct supabase.from, zero mock data, and strict Stage 03 scope', () => {
  const modalSource = fs.readFileSync(
    path.join(APP_ROOT, 'src/components/StoreImplementationConfigModal.tsx'),
    'utf8',
  );
  assert.match(modalSource, /Configurar dados da loja/);
  assert.equal(/supabase\.from\(/.test(modalSource), false);
  assert.equal(/example\.com|teste@|João Silva/i.test(modalSource), false);
  assert.equal(/window\.(alert|confirm|prompt)\(/.test(modalSource), false);
  assert.equal(
    /upload.*logo|criar categoria|cadastrar produto|importar estoque/i.test(modalSource),
    false,
  );
});

const SAMPLE_CATEGORIES: AdminCatalogCategory[] = [
  {
    id: 'cat-1',
    tenant_id: 'ten-1',
    name: 'Lanches',
    sort_order: 0,
    active: true,
    product_count: 1,
    active_product_count: 1,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  },
  {
    id: 'cat-2',
    tenant_id: 'ten-1',
    name: 'Bebidas',
    sort_order: 1,
    active: true,
    product_count: 1,
    active_product_count: 1,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  },
];

const SAMPLE_PRODUCTS: AdminCatalogProduct[] = [
  {
    id: 'prod-1',
    tenant_id: 'ten-1',
    name: 'X-Burger Clássico',
    category: 'Lanches',
    unit_price: 28,
    cost_price: 11,
    counts_as_x_salada: true,
    active: true,
    track_stock: true,
    expiry_date: null,
    image_url: '',
    image_path: '',
    description: 'Pão brioche, 160g e queijo',
    internal_code: 'LAN-01',
    brand: '',
    notes: '',
    barcode: null,
    volume_value: null,
    volume_unit: null,
    sale_unit: 'unidade',
    package_type: 'individual',
    units_per_package: 1,
    addon_group_ids: ['grp-1'],
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  },
  {
    id: 'prod-2',
    tenant_id: 'ten-1',
    name: 'Coca-Cola Lata',
    category: 'Bebidas',
    unit_price: 7,
    cost_price: 3.2,
    counts_as_x_salada: false,
    active: true,
    track_stock: true,
    expiry_date: null,
    image_url: '',
    image_path: '',
    description: 'Gelada 350ml',
    internal_code: null,
    brand: 'Coca-Cola',
    notes: '',
    barcode: '7894900010015',
    volume_value: 350,
    volume_unit: 'ml',
    sale_unit: 'lata',
    package_type: 'individual',
    units_per_package: 1,
    addon_group_ids: [],
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  },
];

const SAMPLE_GROUPS: AdminCatalogAddonGroup[] = [
  {
    id: 'grp-1',
    tenant_id: 'ten-1',
    name: 'Adicionais do Lanche',
    is_required: false,
    min_select: 0,
    max_select: 3,
    active: true,
    sort_order: 0,
    options: [
      {
        id: 'opt-1',
        tenant_id: 'ten-1',
        group_id: 'grp-1',
        name: 'Bacon Crocante',
        price: 5,
        active: true,
        sort_order: 0,
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-01T10:00:00Z',
      },
    ],
    linked_product_ids: ['prod-1'],
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  },
];

const SAMPLE_COMBOS: AdminCatalogCombo[] = [
  {
    id: 'combo-1',
    tenant_id: 'ten-1',
    name: 'Combo Clássico',
    description: '1x X-Burger Clássico + 1x Coca-Cola Lata',
    category: 'Combos',
    notes: '',
    items: [
      { productId: 'prod-1', productName: 'X-Burger Clássico', quantity: 1, countsAsXSalada: true },
      { productId: 'prod-2', productName: 'Coca-Cola Lata', quantity: 1, countsAsXSalada: false },
    ],
    components: [],
    sale_price: 32,
    estimated_cost: 14.2,
    active: true,
    image_url: '',
    image_path: '',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  },
];

test('13. Stage 04 category and universal product validators match MGW Gestao constraints', () => {
  const catOk = validateCategoryInput({ name: '  Porções  ' }, SAMPLE_CATEGORIES);
  assert.equal(catOk.name, 'Porções');
  assert.throws(() => validateCategoryInput({ name: 'lanches' }, SAMPLE_CATEGORIES), /Já existe/);

  // Product validation (barcode uniqueness, volume pair, segment adega counts_as_x_salada=false)
  assert.throws(
    () =>
      validateUniversalCatalogProductInput(
        {
          name: 'Guaraná Lata',
          category: 'Bebidas',
          unitPriceRaw: '6,50',
          barcode: '7894900010015',
        },
        SAMPLE_PRODUCTS,
        { businessSegment: 'adega' },
      ),
    /código de barras já está cadastrado/,
  );

  assert.throws(
    () =>
      validateUniversalCatalogProductInput(
        {
          name: 'Suco',
          category: 'Bebidas',
          unitPriceRaw: '10',
          volumeValueRaw: '500',
          volumeUnit: '',
        },
        SAMPLE_PRODUCTS,
        { businessSegment: 'lanchonete' },
      ),
    /unidade de medida/,
  );

  const adegaProd = validateUniversalCatalogProductInput(
    {
      name: 'Heineken Long Neck',
      category: 'Cervejas',
      unitPriceRaw: '9,90',
      costPriceRaw: '5,10',
      volumeValueRaw: '330',
      volumeUnit: 'ml',
      saleUnit: 'long_neck',
      countsAsXSalada: true, // must be forced false for adega
      barcode: '7896045506019',
      addonGroupIds: ['grp-1', 'grp-1'],
    },
    SAMPLE_PRODUCTS,
    { businessSegment: 'adega' },
  );
  assert.equal(adegaProd.counts_as_x_salada, false);
  assert.equal(adegaProd.unit_price, 9.9);
  assert.equal(adegaProd.cost_price, 5.1);
  assert.deepEqual(adegaProd.addon_group_ids, ['grp-1']);

  const fin = computeProductFinancials({ unitPrice: 10, costPrice: 4 });
  assert.equal(fin.grossProfitPerUnit, 6);
  assert.equal(fin.marginPercent, 60);
});

test('14. Stage 04 addon groups, addon options, and Lanchonete/Adega combo validators enforce domain rules', () => {
  assert.throws(
    () =>
      validateAddonGroupInput(
        {
          name: 'Molhos',
          isRequired: true,
          minSelect: 3,
          maxSelect: 2,
        },
        SAMPLE_GROUPS,
      ),
    /seleção mínima/i,
  );

  const reqGroup = validateAddonGroupInput(
    {
      name: 'Ponto da Carne',
      isRequired: true,
      minSelect: 0,
      maxSelect: 1,
    },
    SAMPLE_GROUPS,
  );
  assert.equal(reqGroup.min_select, 1);

  const opt = validateAddonOptionInput({
    groupId: 'grp-1',
    name: 'Queijo Cheddar',
    priceRaw: '4,50',
  });
  assert.equal(opt.price, 4.5);

  // Lanchonete combo requires integer quantity & composes fallback description
  assert.throws(
    () =>
      validateCatalogComboInput({
        name: 'Combo Teste',
        salePriceRaw: '30',
        entries: [{ productId: 'prod-1', productName: 'X-Burger Clássico', quantity: 1.5 }],
        products: SAMPLE_PRODUCTS,
        businessSegment: 'lanchonete',
      }),
    /inteira/,
  );

  // Duplicate product inside combo blocked
  assert.throws(
    () =>
      validateCatalogComboInput({
        name: 'Combo Duplicado',
        salePriceRaw: '35',
        entries: [
          { productId: 'prod-1', productName: 'X-Burger Clássico', quantity: 1 },
          { productId: 'prod-1', productName: 'X-Burger Clássico', quantity: 2 },
        ],
        products: SAMPLE_PRODUCTS,
        businessSegment: 'adega',
      }),
    /duplicado/i,
  );

  // Adega combo computes cost from factor * quantity * cost_price
  const adegaCombo = validateCatalogComboInput({
    name: 'Pack Coca + Lanche',
    salePriceRaw: '45,00',
    entries: [
      {
        productId: 'prod-2',
        productName: 'Coca-Cola Lata',
        quantity: 2,
        unitLabel: 'pack',
        conversionFactor: 6,
      },
    ],
    products: SAMPLE_PRODUCTS,
    businessSegment: 'adega',
  });
  assert.equal(adegaCombo.estimated_cost, 38.4);
  assert.equal(adegaCombo.items[0].quantity, 12);
  assert.equal(adegaCombo.components[0].conversionFactor, 6);
  assert.equal(
    calculateComboEstimatedCost(
      [{ productId: 'prod-2', productName: 'Coca', quantity: 1, conversionFactor: 6 }],
      SAMPLE_PRODUCTS,
    ),
    19.2,
  );
});

test('15. Stage 04 KPIs, catalog filters, status metadata, and event labels behave accurately', () => {
  const kpis = computeCatalogKpis({
    categories: SAMPLE_CATEGORIES,
    products: SAMPLE_PRODUCTS,
    addonGroups: SAMPLE_GROUPS,
    combos: SAMPLE_COMBOS,
  });
  assert.deepEqual(kpis, {
    totalCategories: 2,
    activeCategories: 2,
    totalProducts: 2,
    activeProducts: 2,
    totalAddonGroups: 1,
    activeAddonGroups: 1,
    totalCombos: 1,
    activeCombos: 1,
  });

  assert.equal(
    filterCatalogProducts(SAMPLE_PRODUCTS, { search: '7894900010015' }).length,
    1,
  );
  assert.equal(
    filterCatalogProducts(SAMPLE_PRODUCTS, { category: 'Lanches', status: 'active' }).length,
    1,
  );
  assert.equal(filterCatalogCombos(SAMPLE_COMBOS, { search: 'Coca-Cola' }).length, 1);
  assert.equal(filterCatalogAddonGroups(SAMPLE_GROUPS, 'Bacon').length, 1);

  assert.equal(resolveCatalogStatusMeta('configured').label, 'Catálogo montado');
  assert.equal(resolveImplementationEventLabel('catalog_updated'), 'Catálogo atualizado');
});

test('16. Stage 04 SQL migration reuses original catalog tables, locks tenant_id, blocks unsafe deletes, and isolates combos by segment', () => {
  assert.match(stage4Sql, /ADD COLUMN IF NOT EXISTS catalog_status/i);
  assert.match(stage4Sql, /admin_get_store_implementation_catalog/i);
  assert.match(stage4Sql, /admin_upsert_store_implementation_category/i);
  assert.match(stage4Sql, /admin_reorder_store_implementation_categories/i);
  assert.match(stage4Sql, /admin_delete_store_implementation_category/i);
  assert.match(stage4Sql, /admin_upsert_store_implementation_product/i);
  assert.match(stage4Sql, /admin_delete_store_implementation_product/i);
  assert.match(stage4Sql, /admin_upsert_store_implementation_combo/i);
  assert.match(stage4Sql, /admin_delete_store_implementation_combo/i);
  assert.match(stage4Sql, /WHERE id = v_impl\.tenant_id\s+FOR UPDATE/i);
  assert.match(stage4Sql, /INSERT INTO public\.product_categories/i);
  assert.match(stage4Sql, /INSERT INTO public\.products/i);
  assert.match(stage4Sql, /INSERT INTO public\.combos/i);
  assert.match(stage4Sql, /INSERT INTO public\.combo_components/i);
  assert.match(stage4Sql, /online_order_items[\s\S]*Desative o produto/i);
  assert.match(stage4Sql, /write_platform_audit_log\(/i);
  assert.match(
    stage4Sql,
    /REVOKE ALL ON FUNCTION public\.admin_upsert_store_implementation_product\(uuid, jsonb\) FROM PUBLIC, anon/i,
  );

  // Never creates parallel product tables, never touches inventory_balances/inventory_movements, never drops tables
  assert.equal(/CREATE TABLE/i.test(stage4Sql), false);
  assert.equal(/INSERT INTO public\.(inventory_balances|inventory_movements)/i.test(stage4Sql), false);
  assert.equal(/DROP TABLE/i.test(stage4Sql), false);
});

test('17. Edge Function menu-storage authorizes active platform_admins for active implementation catalog/branding while keeping manager/staff blocked on branding', () => {
  const menuStorageAuth = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'supabase/functions/menu-storage/auth.ts'),
    'utf8',
  );
  const menuStorageIndex = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'supabase/functions/menu-storage/index.ts'),
    'utf8',
  );

  assert.match(menuStorageAuth, /platform_catalog_admin/);
  assert.match(
    menuStorageAuth,
    /kind === 'logo' \|\| kind === 'banner'\s*\?\s*\['owner', 'admin', 'platform_catalog_admin'\]/,
  );
  assert.match(menuStorageIndex, /from\('platform_admins'\)/);
  assert.match(menuStorageIndex, /from\('store_implementations'\)/);
  assert.match(menuStorageIndex, /retention_status/);
  assert.equal(/@ts-nocheck/.test(menuStorageIndex), false);
});

test('18. Stage 04 Catalog Modal and drawers maintain security hygiene, zero supabase.from, zero mock data, and zero Stage 05+ scope creep', () => {
  const catalogFiles = [
    'src/components/StoreImplementationCatalogModal.tsx',
    'src/components/catalog/ProductFormDrawer.tsx',
    'src/components/catalog/ComboFormDrawer.tsx',
  ];

  for (const relPath of catalogFiles) {
    const src = fs.readFileSync(path.join(APP_ROOT, relPath), 'utf8');
    assert.equal(/supabase\.from\(/.test(src), false, `${relPath} must not call supabase.from`);
    assert.equal(/window\.(alert|confirm|prompt)\(/.test(src), false, `${relPath} must not use native dialogs`);
    assert.equal(/example\.com|teste@|João Silva/i.test(src), false, `${relPath} must not contain mock fixtures`);
    assert.equal(
      /upload.*logo|banner principal|estoque inicial|importar estoque|movimentação de estoque/i.test(src),
      false,
      `${relPath} must stay inside Stage 04 scope`,
    );
  }
});

function makeStockProduct(
  overrides: Partial<AdminStockProductRecord> = {},
): AdminStockProductRecord {
  return {
    id: 'prod-1',
    tenant_id: 'tenant-adega',
    name: 'Heineken 330ml',
    category: 'Cervejas',
    unit_price: 9.5,
    cost_price: 5.5,
    active: true,
    track_stock: true,
    expiry_date: null,
    brand: 'Heineken',
    barcode: null,
    internal_code: null,
    sale_unit: 'long_neck',
    package_type: 'individual',
    units_per_package: 1,
    balance: null,
    conversions: [],
    has_initial_stock_movement: false,
    movements_count: 0,
    last_movement: null,
    ...overrides,
  };
}

test('19. Stage 05 builds unit and packaging conversions accurately without assuming default packs', () => {
  const simpleProd = makeStockProduct({
    sale_unit: 'garrafa',
    package_type: 'individual',
    units_per_package: 1,
  });
  const simpleOpts = buildInitialStockConversionOptions(simpleProd);
  assert.equal(simpleOpts.length, 1);
  assert.equal(simpleOpts[0].factor, 1);

  const packProd = makeStockProduct({
    sale_unit: 'lata',
    package_type: 'fardo',
    units_per_package: 12,
    conversions: [
      {
        id: 'conv-cx-24',
        product_id: 'prod-1',
        package_label: 'Caixa c/ 24',
        package_type: 'caixa',
        factor_to_base: 24,
        sale_price: null,
        is_default_purchase: true,
        active: true,
      },
      {
        id: 'conv-inactive',
        product_id: 'prod-1',
        package_label: 'Inativa',
        package_type: 'caixa',
        factor_to_base: 48,
        sale_price: null,
        is_default_purchase: false,
        active: false,
      },
    ],
  });
  const opts = buildInitialStockConversionOptions(packProd);
  assert.equal(opts.length, 3);
  assert.equal(opts[1].source, 'product_package');
  assert.equal(opts[1].factor, 12);
  assert.equal(opts[2].source, 'custom');
  assert.equal(opts[2].packagingConversionId, 'conv-cx-24');
  assert.equal(convertInitialStockQuantity(3, opts[2].factor), 72);
  assert.equal(convertInitialStockQuantity(1.25, 4), 5);
});

test('20. Stage 05 validates initial stock entries, blocks duplicate initial stock, and enforces adjustment reason', () => {
  const unconfigured = makeStockProduct();
  const [baseOpt] = buildInitialStockConversionOptions(unconfigured);

  const okInitial = validateInitialStockEntry({
    product: unconfigured,
    mode: 'initial',
    quantity: 24,
    option: baseOpt,
    min_stock_qty: 6,
    unit_cost: 5.5,
    idempotency_key: 'init_prod1_abcdef12',
  });
  assert.equal(okInitial.valid, true);
  assert.equal(okInitial.baseQuantity, 24);
  assert.equal(okInitial.payload?.mode, 'initial');

  // Untracked product cannot receive quantitative balance
  const untracked = makeStockProduct({ track_stock: false });
  const badUntracked = validateInitialStockEntry({
    product: untracked,
    mode: 'initial',
    quantity: 10,
    option: baseOpt,
    idempotency_key: 'init_prod1_untracked',
  });
  assert.equal(badUntracked.valid, false);
  assert.match(badUntracked.errors[0], /Não controlar estoque/i);

  // Already initialized product blocks second direct initial launch
  const alreadyInitialized = makeStockProduct({
    has_initial_stock_movement: true,
    movements_count: 1,
    balance: {
      id: 'bal-1',
      available_qty: 24,
      reserved_qty: 0,
      min_stock_qty: 6,
      average_unit_cost: 5.5,
      last_cost_price: 5.5,
      allow_negative_stock: false,
      updated_at: '2026-12-03T10:00:00.000Z',
    },
  });
  assert.equal(doesProductRequireAdjustmentMode(alreadyInitialized), true);
  const dupInitial = validateInitialStockEntry({
    product: alreadyInitialized,
    mode: 'initial',
    quantity: 12,
    option: baseOpt,
    idempotency_key: 'init_prod1_duplicate',
  });
  assert.equal(dupInitial.valid, false);
  assert.match(dupInitial.errors[0], /Ajuste controlado/i);

  // Controlled adjustment without justification is rejected
  const adjNoReason = validateInitialStockEntry({
    product: alreadyInitialized,
    mode: 'adjustment',
    quantity: 30,
    option: baseOpt,
    reason: 'ok',
    idempotency_key: 'adj_prod1_noreason',
  });
  assert.equal(adjNoReason.valid, false);

  const adjValid = validateInitialStockEntry({
    product: alreadyInitialized,
    mode: 'adjustment',
    quantity: 30,
    option: baseOpt,
    reason: 'Recontagem física de prateleira',
    idempotency_key: 'adj_prod1_valid123',
  });
  assert.equal(adjValid.valid, true);
  assert.equal(adjValid.payload?.mode, 'adjustment');
});

test('21. Stage 05 batch validator isolates Lanchonete, rejects duplicates, and validates packaging conversions', () => {
  const prod = makeStockProduct();
  const [opt] = buildInitialStockConversionOptions(prod);

  const lanchoneteBlocked = validateInitialStockBatch('lanchonete', [
    {
      product: prod,
      mode: 'initial',
      quantity: 10,
      option: opt,
      idempotency_key: 'init_lanchonete_1234',
    },
  ]);
  assert.equal(lanchoneteBlocked.valid, false);
  assert.match(lanchoneteBlocked.errors[0], /exclusivo.*Adega/i);

  const dupInBatch = validateInitialStockBatch('adega', [
    { product: prod, mode: 'initial', quantity: 5, option: opt, idempotency_key: 'init_a_12345678' },
    { product: prod, mode: 'initial', quantity: 8, option: opt, idempotency_key: 'init_b_12345678' },
  ]);
  assert.equal(dupInBatch.valid, false);
  assert.match(dupInBatch.errors[0], /duplicado/i);

  const pkgLanchonete = validatePackagingConversionInput('lanchonete', {
    product_id: 'prod-1',
    package_label: 'Caixa 12',
    package_type: 'caixa',
    factor_to_base: 12,
    is_default_purchase: true,
  });
  assert.equal(pkgLanchonete.valid, false);

  const pkgAdega = validatePackagingConversionInput('adega', {
    product_id: 'prod-1',
    package_label: 'Maço c/ 10',
    package_type: 'maco',
    factor_to_base: 10,
    sale_price: 95,
    is_default_purchase: true,
  });
  assert.equal(pkgAdega.valid, true);
  assert.equal(pkgAdega.payload?.sale_price, 95);
});

test('22. Stage 05 KPIs, product classification, filters, and status review rules behave accurately', () => {
  const products: AdminStockProductRecord[] = [
    makeStockProduct({ id: 'p-pending', name: 'Vodka Absolut', category: 'Destilados' }),
    makeStockProduct({
      id: 'p-ok',
      name: 'Brahma Lata',
      category: 'Cervejas',
      cost_price: 3,
      balance: {
        id: 'b-ok',
        available_qty: 20,
        reserved_qty: 0,
        min_stock_qty: 6,
        average_unit_cost: 3,
        last_cost_price: 3,
        allow_negative_stock: false,
        updated_at: '2026-12-03T10:00:00.000Z',
      },
      has_initial_stock_movement: true,
      movements_count: 1,
    }),
    makeStockProduct({
      id: 'p-low',
      name: 'Whisky Red Label',
      category: 'Destilados',
      cost_price: 70,
      balance: {
        id: 'b-low',
        available_qty: 2,
        reserved_qty: 0,
        min_stock_qty: 3,
        average_unit_cost: 70,
        last_cost_price: 70,
        allow_negative_stock: false,
        updated_at: '2026-12-03T10:00:00.000Z',
      },
      movements_count: 1,
    }),
    makeStockProduct({
      id: 'p-untracked',
      name: 'Gelo 5kg Avulso',
      category: 'Gelos',
      track_stock: false,
    }),
  ];

  assert.equal(classifyAdminStockProductState(products[0]), 'not_configured');
  assert.equal(classifyAdminStockProductState(products[1]), 'ok');
  assert.equal(classifyAdminStockProductState(products[2]), 'low_stock');
  assert.equal(classifyAdminStockProductState(products[3]), 'untracked');

  const kpis = computeInitialStockKpis(products);
  assert.equal(kpis.totalProducts, 4);
  assert.equal(kpis.trackedProducts, 3);
  assert.equal(kpis.untrackedProducts, 1);
  assert.equal(kpis.configuredTrackedProducts, 2);
  assert.equal(kpis.pendingTrackedProducts, 1);
  assert.equal(kpis.lowStockProducts, 1);
  assert.equal(kpis.totalEstimatedCostValue, 200);

  assert.equal(filterInitialStockProducts(products, { stockFilter: 'not_configured' }).length, 1);
  assert.equal(filterInitialStockProducts(products, { stockFilter: 'low_or_zero' }).length, 1);
  assert.equal(filterInitialStockProducts(products, { stockFilter: 'untracked' }).length, 1);
  assert.equal(filterInitialStockProducts(products, { search: 'brahma' }).length, 1);

  assert.equal(
    validateStockStatusReviewUpdate('configured', '', 'adega', kpis).valid,
    false,
  );
  assert.equal(
    validateStockStatusReviewUpdate('configured', '', 'lanchonete', kpis).valid,
    true,
  );
  assert.equal(
    validateStockStatusReviewUpdate('pending_review', 'Falta contagem de whisky', 'adega', kpis).valid,
    true,
  );
  assert.equal(resolveStockStatusMeta('configured', 'lanchonete').label, 'Disponibilidade conferida');
  assert.equal(resolveStockMovementTypeLabel('initial_stock'), 'Estoque inicial');
  assert.equal(resolveImplementationEventLabel('initial_stock_configured'), 'Estoque inicial configurado');
});

test('23. Stage 05 SQL migration reuses official inventory tables, enforces Adega isolation, and blocks duplicate initial_stock', () => {
  const stage5Sql = fs.readFileSync(STAGE5_MIGRATION_PATH, 'utf8');

  assert.match(stage5Sql, /ADD COLUMN IF NOT EXISTS stock_status text/i);
  assert.match(stage5Sql, /assert_platform_admin\(ARRAY\['super_admin', 'support'\], false\)/i);
  assert.match(stage5Sql, /normalize_tenant_segment\(v_tenant\.business_segment\)/i);
  assert.match(stage5Sql, /v_segment <> 'adega'/i);
  assert.match(stage5Sql, /INSERT INTO public\.inventory_balances/i);
  assert.match(stage5Sql, /INSERT INTO public\.inventory_movements/i);
  assert.match(stage5Sql, /'initial_stock'/i);
  assert.match(stage5Sql, /'adjustment_in'/i);
  assert.match(stage5Sql, /'adjustment_out'/i);
  assert.match(stage5Sql, /INSERT INTO public\.inventory_packaging_conversions/i);
  assert.match(stage5Sql, /v_has_initial_mov/i);
  assert.match(stage5Sql, /write_platform_audit_log\(/i);
  assert.match(
    stage5Sql,
    /REVOKE ALL ON FUNCTION public\.admin_apply_store_implementation_initial_stock\(uuid, jsonb\) FROM PUBLIC, anon/i,
  );

  // Never creates parallel stock tables, never deletes movements, never drops tables
  assert.equal(/CREATE TABLE/i.test(stage5Sql), false);
  assert.equal(/DELETE FROM public\.inventory_movements/i.test(stage5Sql), false);
  assert.equal(/UPDATE public\.inventory_movements/i.test(stage5Sql), false);
  assert.equal(/DROP TABLE/i.test(stage5Sql), false);
});

test('24. Stage 05 Initial Stock modal maintains security hygiene, zero supabase.from, zero mock fixtures, and zero Stage 06 scope creep', () => {
  const src = fs.readFileSync(
    path.join(APP_ROOT, 'src/components/StoreImplementationInitialStockModal.tsx'),
    'utf8',
  );
  assert.equal(/supabase\.from\(/.test(src), false);
  assert.equal(/window\.(alert|confirm|prompt)\(/.test(src), false);
  assert.equal(/example\.com|teste@|João Silva/i.test(src), false);
  assert.equal(
    /upload.*logo|banner principal|cor primária|tema escuro do cardápio|entregar loja/i.test(src),
    false,
  );
});

test('25. Stage 06 validates branding storage paths strictly per tenant and rejects unsupported image formats', () => {
  const tenantA = 'a1b2c3d4-e5f6-4789-abcd-0123456789ef';
  const tenantB = 'ffffffff-1111-4222-8333-444444444444';

  assert.equal(
    isValidBrandingTenantStoragePath(
      `tenants/${tenantA}/branding/logo/1700000000_logo.webp`,
      tenantA,
      'logo',
    ),
    true,
  );
  assert.equal(
    isValidBrandingTenantStoragePath(
      `tenants/${tenantB}/branding/logo/1700000000_logo.webp`,
      tenantA,
      'logo',
    ),
    false,
  );
  assert.equal(
    isValidMenuTenantStoragePath(
      `tenants/${tenantA}/branding/banner/1700000000_banner.jpg`,
      tenantA,
      'banner',
    ),
    true,
  );
  assert.equal(
    isValidMenuTenantStoragePath(
      `tenants/${tenantA}/branding/banner/1700000000_banner.jpg`,
      tenantA,
      'logo',
    ),
    false,
  );

  assert.throws(
    () => validateCatalogImageFile({ type: 'image/svg+xml', size: 1024 } as File),
    /Formato inválido/i,
  );
  assert.throws(
    () => validateCatalogImageFile({ type: 'image/webp', size: 9 * 1024 * 1024 } as File),
    /excede 8 MB/i,
  );
  assert.doesNotThrow(() =>
    validateCatalogImageFile({ type: 'image/png', size: 150_000 } as File),
  );
});

test('26. Stage 06 validates digital_menu_settings branding payload, preserves legacy URLs if untouched, and blocks cross-tenant asset paths', () => {
  const tenantId = 'a1b2c3d4-e5f6-4789-abcd-0123456789ef';
  const otherTenantId = '11111111-2222-4333-8444-555555555555';

  const valid = validateBrandingSettingsInput(
    {
      store_name: 'Hamburgueria Central',
      description: 'Lanches artesanais na brasa e entrega expressa.',
      slug: 'hamburgueria-central',
      is_active: true,
      is_open: true,
      logo_url: 'https://cdn.example.invalid/storage/v1/object/public/mgw-cardapios/logo.webp',
      logo_path: `tenants/${tenantId}/branding/logo/1700000000_logo.webp`,
      banner_url: 'https://cdn.example.invalid/storage/v1/object/public/mgw-cardapios/banner.webp',
      banner_path: `tenants/${tenantId}/branding/banner/1700000000_banner.webp`,
      home_sections_order: ['combos', 'best_sellers', 'products', 'reorder'],
    },
    tenantId,
  );
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.payload?.home_sections_order, [
    'combos',
    'best_sellers',
    'products',
    'reorder',
  ]);

  // Cross-tenant path must be rejected
  const crossTenant = validateBrandingSettingsInput(
    {
      store_name: 'Hamburgueria Central',
      description: '',
      slug: 'hamburgueria-central',
      is_active: true,
      is_open: true,
      logo_url: 'https://cdn.example.invalid/logo.webp',
      logo_path: `tenants/${otherTenantId}/branding/logo/1700000000_logo.webp`,
      banner_url: '',
      banner_path: '',
      home_sections_order: [...DEFAULT_DIGITAL_MENU_HOME_SECTIONS_ORDER],
    },
    tenantId,
  );
  assert.equal(crossTenant.valid, false);
  assert.match(crossTenant.errors[0], /não pertence ao estabelecimento/i);

  // Untouched legacy URL/path should remain valid when editing description/slug only
  const legacyBaseline = {
    logo_url: 'https://legacy-host.invalid/old-logo.png',
    logo_path: '',
    banner_url: '',
    banner_path: '',
  };
  const preserved = validateBrandingSettingsInput(
    {
      store_name: 'Loja Antiga',
      description: 'Nova descrição',
      slug: 'loja-antiga',
      is_active: true,
      is_open: true,
      logo_url: legacyBaseline.logo_url,
      logo_path: legacyBaseline.logo_path,
      banner_url: '',
      banner_path: '',
      home_sections_order: [...DEFAULT_DIGITAL_MENU_HOME_SECTIONS_ORDER],
    },
    tenantId,
    legacyBaseline,
  );
  assert.equal(preserved.valid, true);
});

test('27. Stage 06 handles home section reordering, slug sanitization, promo banner validation, and readiness checks', () => {
  assert.equal(sanitizeMenuSlug('Adega São João & Cia'), 'adega-sao-joao-cia');
  assert.equal(buildPublicDigitalMenuUrl('Adega São João'), '/cardapio/adega-sao-joao');
  assert.equal(getStoreMonogram('  burguer prime '), 'B');

  const normalized = normalizeDigitalMenuHomeSectionsOrder(['combos', 'invalid_key', 'combos']);
  assert.deepEqual(normalized, ['combos', 'best_sellers', 'products', 'reorder']);
  const moved = moveDigitalMenuHomeSection(normalized, 'best_sellers', 'up');
  assert.deepEqual(moved, ['best_sellers', 'combos', 'products', 'reorder']);

  const tenantId = 'a1b2c3d4-e5f6-4789-abcd-0123456789ef';
  const promoInvalid = validatePromoBannerInput(
    {
      sort_order: 1,
      image_url: 'https://cdn.example.invalid/promo.webp',
      image_path: `tenants/${tenantId}/branding/banner/1700000000_promo.webp`,
      is_active: true,
      click_action: 'product',
      target_id: 'prod-other-tenant',
      zoom: 1.2,
      position_x: 50,
      position_y: 50,
      display_interval_seconds: 5,
    },
    tenantId,
    { productIds: new Set(['prod-own']), comboIds: new Set() },
  );
  assert.equal(promoInvalid.valid, false);
  assert.match(promoInvalid.errors[0], /não pertence a este estabelecimento/i);

  const incomplete = evaluateBrandingCompleteness(
    {
      store_name: 'Loja Sem Arte',
      description: '',
      slug: 'loja-sem-arte',
      logo_url: '',
      banner_url: '',
    },
    [],
  );
  assert.equal(incomplete.canConfirmConfigured, false);
  assert.equal(
    validateBrandingStatusUpdate('configured', '', incomplete).valid,
    false,
  );
  assert.equal(
    validateBrandingStatusUpdate('pending_review', 'Cliente vai enviar logo sexta', incomplete).valid,
    true,
  );
  assert.equal(resolveBrandingStatusMeta('configured').label, 'Identidade configurada');
  assert.equal(resolveImplementationEventLabel('branding_updated'), 'Identidade visual atualizada');
});

test('28. Stage 06 SQL migration reuses digital_menu_settings and digital_menu_promo_banners, validates tenant paths, and audits writes', () => {
  const stage6Sql = fs.readFileSync(STAGE6_MIGRATION_PATH, 'utf8');

  assert.match(stage6Sql, /ADD COLUMN IF NOT EXISTS branding_status text/i);
  assert.match(stage6Sql, /admin_get_store_implementation_branding/i);
  assert.match(stage6Sql, /admin_update_store_implementation_branding/i);
  assert.match(stage6Sql, /admin_upsert_store_implementation_promo_banner/i);
  assert.match(stage6Sql, /admin_delete_store_implementation_promo_banner/i);
  assert.match(stage6Sql, /admin_update_store_implementation_branding_status/i);
  assert.match(stage6Sql, /UPDATE public\.digital_menu_settings/i);
  assert.match(stage6Sql, /INSERT INTO public\.digital_menu_promo_banners/i);
  assert.match(stage6Sql, /branding\/logo\//i);
  assert.match(stage6Sql, /branding\/banner\//i);
  assert.match(stage6Sql, /write_platform_audit_log\(/i);
  assert.match(
    stage6Sql,
    /REVOKE ALL ON FUNCTION public\.admin_update_store_implementation_branding\(uuid, jsonb\) FROM PUBLIC, anon/i,
  );

  // Never creates a second visual identity table or drops existing tables
  assert.equal(/CREATE TABLE/i.test(stage6Sql), false);
  assert.equal(/DROP TABLE/i.test(stage6Sql), false);
});

test('29. Stage 06 Visual Identity modal maintains security hygiene, zero supabase.from, zero fake color pickers, and zero Stage 07 scope creep', () => {
  const src = fs.readFileSync(
    path.join(APP_ROOT, 'src/components/StoreImplementationBrandingModal.tsx'),
    'utf8',
  );
  assert.equal(/supabase\.from\(/.test(src), false);
  assert.equal(/window\.(alert|confirm|prompt)\(/.test(src), false);
  assert.equal(/example\.com|teste@|João Silva/i.test(src), false);
  assert.equal(/<input[^>]*type=["']color["']/i.test(src), false);
  assert.equal(
    /entregar loja ao cliente|finalizar e entregar|termo de entrega/i.test(src),
    false,
  );
});

function buildSampleCheck(
  key: string,
  section: HomologationCheckItem['section'],
  status: HomologationCheckItem['status'],
  title = key,
): HomologationCheckItem {
  return {
    key,
    section,
    sectionTitle: `Seção ${section}`,
    title,
    description: 'Verificação real de homologação.',
    autoStatus: status,
    status,
    mandatory: status !== 'not_applicable',
    evidence: 'Evidência real do banco.',
    remediationHint: status === 'pending' || status === 'attention' ? 'Corrigir item.' : '',
    observation: '',
    manualAttention: false,
    updatedByEmail: '',
    updatedByName: '',
    updatedAt: null,
  };
}

test('30. Stage 07 evaluates complete Adega homologation across all 6 sections (A-F) as ready for next stage', () => {
  assert.equal(isStockBalanceCheckApplicableForSegment('adega'), true);
  assert.equal(isStockBalanceCheckApplicableForSegment('lanchonete'), false);

  const adegaChecks: HomologationCheckItem[] = [
    buildSampleCheck('store_identity_and_contact', 'A', 'approved'),
    buildSampleCheck('store_address_and_hours', 'A', 'approved'),
    buildSampleCheck('store_fulfillment_and_settings', 'A', 'approved'),
    buildSampleCheck('store_data_stage_status', 'A', 'approved'),
    buildSampleCheck('catalog_active_categories', 'B', 'approved'),
    buildSampleCheck('catalog_active_products', 'B', 'approved'),
    buildSampleCheck('catalog_category_integrity', 'B', 'approved'),
    buildSampleCheck('catalog_combos_integrity', 'B', 'approved'),
    buildSampleCheck('catalog_media_urls', 'B', 'approved'),
    buildSampleCheck('stock_adega_balances', 'C', 'approved'),
    buildSampleCheck('stock_catalog_consistency', 'C', 'approved'),
    buildSampleCheck('branding_logo_configured', 'D', 'approved'),
    buildSampleCheck('branding_banner_configured', 'D', 'approved'),
    buildSampleCheck('branding_presentation_and_status', 'D', 'approved'),
    buildSampleCheck('digital_menu_slug_and_uniqueness', 'E', 'approved'),
    buildSampleCheck('digital_menu_public_availability', 'E', 'approved'),
    buildSampleCheck('digital_menu_renderable_catalog', 'E', 'approved'),
    buildSampleCheck('digital_menu_commercial_consistency', 'E', 'approved'),
    buildSampleCheck('security_tenant_ownership', 'F', 'approved'),
    buildSampleCheck('security_implementation_lifecycle', 'F', 'approved'),
  ];

  const summary = computeHomologationSummary(adegaChecks, {
    startedAt: '2026-12-03T10:00:00Z',
    implementationStatus: 'in_setup',
  });

  assert.equal(summary.total, 20);
  assert.equal(summary.applicableTotal, 20);
  assert.equal(summary.approved, 20);
  assert.equal(summary.pending, 0);
  assert.equal(summary.attention, 0);
  assert.equal(summary.notApplicable, 0);
  assert.equal(summary.percent, 100);
  assert.equal(summary.readyForApproval, true);
  assert.deepEqual(summary.blockers, []);
});

test('31. Stage 07 marks Lanchonete quantitative stock checks and absent combos strictly as not_applicable without blocking readiness', () => {
  const lanchoneteChecks: HomologationCheckItem[] = [
    buildSampleCheck('store_identity_and_contact', 'A', 'approved'),
    buildSampleCheck('store_address_and_hours', 'A', 'approved'),
    buildSampleCheck('store_fulfillment_and_settings', 'A', 'approved'),
    buildSampleCheck('store_data_stage_status', 'A', 'approved'),
    buildSampleCheck('catalog_active_categories', 'B', 'approved'),
    buildSampleCheck('catalog_active_products', 'B', 'approved'),
    buildSampleCheck('catalog_category_integrity', 'B', 'approved'),
    buildSampleCheck('catalog_combos_integrity', 'B', 'not_applicable'),
    buildSampleCheck('catalog_media_urls', 'B', 'approved'),
    buildSampleCheck('stock_adega_balances', 'C', 'not_applicable'),
    buildSampleCheck('stock_catalog_consistency', 'C', 'approved'),
    buildSampleCheck('branding_logo_configured', 'D', 'approved'),
    buildSampleCheck('branding_banner_configured', 'D', 'approved'),
    buildSampleCheck('branding_presentation_and_status', 'D', 'approved'),
    buildSampleCheck('digital_menu_slug_and_uniqueness', 'E', 'approved'),
    buildSampleCheck('digital_menu_public_availability', 'E', 'approved'),
    buildSampleCheck('digital_menu_renderable_catalog', 'E', 'approved'),
    buildSampleCheck('digital_menu_commercial_consistency', 'E', 'approved'),
    buildSampleCheck('security_tenant_ownership', 'F', 'approved'),
    buildSampleCheck('security_implementation_lifecycle', 'F', 'approved'),
  ];

  const summary = computeHomologationSummary(lanchoneteChecks, {
    startedAt: '2026-12-03T10:00:00Z',
    implementationStatus: 'in_setup',
  });

  assert.equal(summary.total, 20);
  assert.equal(summary.notApplicable, 2);
  assert.equal(summary.applicableTotal, 18);
  assert.equal(summary.approved, 18);
  assert.equal(summary.percent, 100);
  assert.equal(summary.readyForApproval, true);
  assert.equal(resolveHomologationCheckStatusMeta('not_applicable').label, 'Não aplicável');
});

test('32. Stage 07 blocks homologation approval whenever mandatory items are pending/attention, SLA not started, terminal, or images failed', () => {
  const checksWithPending = [
    buildSampleCheck('store_identity_and_contact', 'A', 'approved', 'Nome comercial'),
    buildSampleCheck('branding_logo_configured', 'D', 'pending', 'Logotipo'),
    buildSampleCheck('digital_menu_commercial_consistency', 'E', 'attention', 'Consistência de nome'),
  ];

  const pendingSummary = computeHomologationSummary(checksWithPending, {
    startedAt: '2026-12-03T10:00:00Z',
    implementationStatus: 'in_setup',
  });
  assert.equal(pendingSummary.readyForApproval, false);
  assert.equal(pendingSummary.pending, 1);
  assert.equal(pendingSummary.attention, 1);
  assert.deepEqual(pendingSummary.blockers, ['[D] Logotipo', '[E] Consistência de nome']);

  const blockResult = validateHomologationSubmission({
    action: 'approve',
    notes: 'Tentativa prematura',
    summary: pendingSummary,
    implementationStatus: 'in_setup',
    startedAt: '2026-12-03T10:00:00Z',
  });
  assert.equal(blockResult.valid, false);
  assert.match(blockResult.error ?? '', /1 item\(ns\) pendente\(s\) e 1 item\(ns\) com atenção/i);

  const readyChecks = [buildSampleCheck('store_identity_and_contact', 'A', 'approved')];
  const notStartedSummary = computeHomologationSummary(readyChecks, {
    startedAt: null,
    implementationStatus: 'awaiting_setup',
  });
  assert.equal(notStartedSummary.readyForApproval, false);
  assert.equal(
    validateHomologationSubmission({
      action: 'approve',
      notes: '',
      summary: notStartedSummary,
      implementationStatus: 'awaiting_setup',
      startedAt: null,
    }).valid,
    false,
  );

  // Broken image in browser media probe must also block approval
  const readySummary = computeHomologationSummary(readyChecks, {
    startedAt: '2026-12-03T10:00:00Z',
    implementationStatus: 'in_setup',
  });
  const brokenMediaBlock = validateHomologationSubmission({
    action: 'approve',
    notes: 'Tudo certo',
    summary: readySummary,
    implementationStatus: 'in_setup',
    startedAt: '2026-12-03T10:00:00Z',
    assetReport: {
      checkedAt: '2026-12-03T12:00:00Z',
      totalTested: 2,
      passedCount: 1,
      failedCount: 1,
      items: [
        {
          id: 'logo',
          kind: 'logo',
          label: 'Logotipo da loja',
          imageUrl: 'https://cdn.example.invalid/logo.webp',
          status: 'error',
        },
      ],
    },
  });
  assert.equal(brokenMediaBlock.valid, false);
  assert.match(brokenMediaBlock.error ?? '', /imagem\(ns\) com falha/i);
});

test('33. Stage 07 allows approval only when all mandatory requirements pass and zero media probes fail', () => {
  const readyChecks = [
    buildSampleCheck('store_identity_and_contact', 'A', 'approved'),
    buildSampleCheck('stock_adega_balances', 'C', 'not_applicable'),
  ];
  const summary = computeHomologationSummary(readyChecks, {
    startedAt: '2026-12-03T10:00:00Z',
    implementationStatus: 'in_setup',
  });
  assert.equal(summary.readyForApproval, true);

  const valid = validateHomologationSubmission({
    action: 'approve',
    notes: '  Loja conferida e validada para seguir à Etapa 08.  ',
    summary,
    implementationStatus: 'in_setup',
    startedAt: '2026-12-03T10:00:00Z',
    assetReport: {
      checkedAt: '2026-12-03T12:05:00Z',
      totalTested: 1,
      passedCount: 1,
      failedCount: 0,
      items: [
        {
          id: 'logo',
          kind: 'logo',
          label: 'Logotipo da loja',
          imageUrl: 'https://cdn.example.invalid/logo.webp',
          status: 'ok',
        },
      ],
    },
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.cleanNotes, 'Loja conferida e validada para seguir à Etapa 08.');
});

test('34. Stage 07 validates per-item observations, manual attention flags, and adjustment requests', () => {
  const invalidManual = validateHomologationItemUpdate({
    observation: 'ok',
    manualAttention: true,
  });
  assert.equal(invalidManual.valid, false);
  assert.match(invalidManual.error ?? '', /mínimo 3 caracteres/i);

  const tooLong = validateHomologationItemUpdate({
    observation: 'a'.repeat(601),
    manualAttention: false,
  });
  assert.equal(tooLong.valid, false);

  const validManual = validateHomologationItemUpdate({
    observation: 'Banner está cortado nas laterais no mobile.',
    manualAttention: true,
  });
  assert.equal(validManual.valid, true);

  const summaryBlocked = computeHomologationSummary([
    buildSampleCheck('branding_banner_configured', 'D', 'attention'),
  ]);
  assert.equal(
    validateHomologationSubmission({
      action: 'request_adjustments',
      notes: 'oi',
      summary: summaryBlocked,
      implementationStatus: 'in_setup',
      startedAt: '2026-12-03T10:00:00Z',
    }).valid,
    false,
  );
  assert.equal(
    validateHomologationSubmission({
      action: 'request_adjustments',
      notes: 'Solicitar novo banner horizontal para melhor enquadramento.',
      summary: summaryBlocked,
      implementationStatus: 'in_setup',
      startedAt: '2026-12-03T10:00:00Z',
    }).valid,
    true,
  );
});

test('35. Stage 07 maps audit event labels and enforces immutable homologation runs with actor metadata in SQL', () => {
  assert.equal(
    resolveImplementationEventLabel('homologation_evaluated'),
    'Checklist de homologação verificado',
  );
  assert.equal(
    resolveImplementationEventLabel('homologation_item_updated'),
    'Item do checklist comentado',
  );
  assert.equal(
    resolveImplementationEventLabel('homologation_approved'),
    'Homologação aprovada',
  );
  assert.equal(
    resolveImplementationEventLabel('homologation_changes_requested'),
    'Ajustes solicitados na homologação',
  );

  const stage7Sql = fs.readFileSync(STAGE7_MIGRATION_PATH, 'utf8');
  assert.match(stage7Sql, /CREATE TABLE IF NOT EXISTS public\.store_implementation_homologation_runs/i);
  assert.match(stage7Sql, /prevent_store_impl_homologation_run_mutation/i);
  assert.match(stage7Sql, /BEFORE UPDATE OR DELETE ON public\.store_implementation_homologation_runs/i);
  assert.match(stage7Sql, /actor_admin_id/i);
  assert.match(stage7Sql, /actor_admin_email/i);
  assert.match(stage7Sql, /actor_admin_name/i);
  assert.match(stage7Sql, /homologation_approved_by_email/i);
  assert.match(stage7Sql, /homologation_approved_by_name/i);
});

test('36. Stage 07 enforces strict multi-tenant isolation on probe targets and merges broken client images cleanly', () => {
  const tenantA = 'a1b2c3d4-e5f6-4789-abcd-0123456789ef';
  const tenantB = 'ffffffff-1111-4222-8333-444444444444';

  const targets: HomologationAssetProbeTargets = {
    slug: 'adega-a',
    isPubliclyActive: true,
    logoUrl: `https://cdn.example.invalid/storage/v1/object/public/mgw-cardapios/tenants/${tenantA}/branding/logo/logo.webp`,
    bannerUrl: `https://cdn.example.invalid/storage/v1/object/public/mgw-cardapios/tenants/${tenantB}/branding/banner/wrong.webp`,
    promoBannerUrls: [],
    catalogImageUrls: [
      {
        kind: 'product',
        id: 'p1',
        name: 'Cerveja 600ml',
        imageUrl: `https://cdn.example.invalid/storage/v1/object/public/mgw-cardapios/tenants/${tenantA}/products/p1/cerveja.webp`,
      },
    ],
  };

  const violations = validateTenantsIsolationInProbeTargets(targets, tenantA);
  assert.equal(violations.length, 1);
  assert.match(violations[0], new RegExp(tenantB, 'i'));

  const baseChecks = [
    buildSampleCheck('catalog_media_urls', 'B', 'approved'),
    buildSampleCheck('branding_logo_configured', 'D', 'approved'),
    buildSampleCheck('security_tenant_ownership', 'F', 'approved'),
  ];

  const merged = mergeClientAssetProbes({
    checks: baseChecks,
    assetTargets: targets,
    expectedTenantId: tenantA,
    assetReport: {
      checkedAt: '2026-12-03T12:00:00Z',
      totalTested: 2,
      passedCount: 1,
      failedCount: 1,
      items: [
        {
          id: 'product_p1',
          kind: 'product',
          label: 'Produto: Cerveja 600ml',
          imageUrl: targets.catalogImageUrls[0].imageUrl,
          status: 'error',
        },
      ],
    },
  });

  assert.equal(merged.find((c) => c.key === 'security_tenant_ownership')?.status, 'attention');
  assert.equal(merged.find((c) => c.key === 'catalog_media_urls')?.status, 'attention');
  assert.equal(merged.find((c) => c.key === 'branding_logo_configured')?.status, 'approved');
  assert.equal(buildHomologationProbeList(targets).length, 3);
  assert.equal(buildHomologationMenuPreviewUrl(targets.slug), '/cardapio/adega-a');
});

test('37. Stage 07 SQL migration executes zero stock/financial mutations, preserves prior events, and never auto-completes onboarding', () => {
  const stage7Sql = fs.readFileSync(STAGE7_MIGRATION_PATH, 'utf8');

  assert.match(stage7Sql, /admin_get_store_implementation_homologation/i);
  assert.match(stage7Sql, /admin_save_store_implementation_homologation_item/i);
  assert.match(stage7Sql, /admin_submit_store_implementation_homologation/i);
  assert.match(stage7Sql, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(stage7Sql, /REVOKE ALL ON FUNCTION public\.admin_submit_store_implementation_homologation\(uuid, text, text, jsonb\) FROM PUBLIC, anon/i);
  assert.match(stage7Sql, /assert_platform_admin/i);

  // Must preserve all Stage 02-06 history events
  for (const prevEvent of [
    'created',
    'status_changed',
    'store_data_updated',
    'catalog_updated',
    'initial_stock_configured',
    'branding_updated',
  ]) {
    assert.ok(stage7Sql.includes(`'${prevEvent}'`), `Expected event ${prevEvent} preserved`);
  }

  // Must NEVER mutate stock, orders, sales, or mark onboarding_completed / status = completed automatically
  assert.equal(/INSERT INTO public\.inventory_movements/i.test(stage7Sql), false);
  assert.equal(/INSERT INTO public\.inventory_balances/i.test(stage7Sql), false);
  assert.equal(/UPDATE public\.inventory_balances/i.test(stage7Sql), false);
  assert.equal(/onboarding_completed\s*=\s*true/i.test(stage7Sql), false);
  assert.equal(/v_next_impl_status\s*:=\s*'completed'/i.test(stage7Sql), false);
  assert.equal(/DROP TABLE/i.test(stage7Sql), false);
});

test('38. Stage 07 Homologation modal maintains security hygiene, zero supabase.from, and zero Stage 08 delivery actions', () => {
  const src = fs.readFileSync(
    path.join(APP_ROOT, 'src/components/StoreImplementationHomologationModal.tsx'),
    'utf8',
  );
  assert.equal(/supabase\.from\(/.test(src), false);
  assert.equal(/window\.(alert|confirm|prompt|open)\(/.test(src), false);
  assert.equal(/example\.com|teste@|João Silva/i.test(src), false);
  assert.equal(/liberar loja agora|enviar credenciais|onboarding_completed\s*=\s*true/i.test(src), false);
});

test('39. Stage 07 groups checks cleanly across Sections A-F and resolves all stage status labels', () => {
  const checks = [
    buildSampleCheck('a1', 'A', 'approved'),
    buildSampleCheck('b1', 'B', 'pending'),
    buildSampleCheck('c1', 'C', 'not_applicable'),
    buildSampleCheck('d1', 'D', 'approved'),
    buildSampleCheck('e1', 'E', 'attention'),
    buildSampleCheck('f1', 'F', 'approved'),
  ];
  const grouped = groupHomologationChecksBySection(checks);
  assert.equal(grouped.length, 6);
  assert.deepEqual(
    grouped.map((g) => g.section.code),
    ['A', 'B', 'C', 'D', 'E', 'F'],
  );
  assert.equal(grouped[2].applicableCount, 0);
  assert.equal(grouped[4].attentionCount, 1);

  assert.equal(resolveHomologationStageStatusMeta('not_started').label, 'Não iniciada');
  assert.equal(resolveHomologationStageStatusMeta('in_progress').label, 'Em verificação');
  assert.equal(resolveHomologationStageStatusMeta('attention_required').label, 'Ajustes solicitados');
  assert.equal(resolveHomologationStageStatusMeta('approved').label, 'Homologada');
});

test('40. Store implementation hardening migration enforces server-side completion, synchronized names, active categories, and Lanchonete descriptions', () => {
  const sql = fs.readFileSync(HARDENING_MIGRATION_PATH, 'utf8');
  assert.match(sql, /guard_store_implementation_completion_homologation/i);
  assert.match(sql, /NEW\.homologation_status IS DISTINCT FROM 'approved'/i);
  assert.match(sql, /NEW\.homologation_approved_at IS NULL/i);
  assert.match(sql, /sync_store_implementation_commercial_name/i);
  assert.match(sql, /UPDATE public\.tenants[\s\S]*SET name = v_name/i);
  assert.match(sql, /UPDATE public\.shop_settings[\s\S]*SET establishment_name = v_name/i);
  assert.match(sql, /guard_product_active_category_assignment/i);
  assert.match(sql, /NEW\.category IS NOT DISTINCT FROM OLD\.category/i);
  assert.match(sql, /public\.product_categories pc[\s\S]*pc\.active = true/i);
  assert.match(sql, /'description', coalesce\(p\.description, ''\)/i);
  assert.match(sql, /CREATE TRIGGER trg_store_implementation_completion_homologation/i);
  assert.match(sql, /CREATE TRIGGER trg_sync_store_implementation_commercial_name/i);
  assert.match(sql, /CREATE TRIGGER trg_guard_product_active_category_assignment/i);
  assert.equal(/DROP TABLE/i.test(sql), false);
});
