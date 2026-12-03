import { buildPublicDigitalMenuUrl } from './storeBranding';
import type { StoreImplementationStatus } from './storeImplementation';

export type HomologationStageStatus =
  | 'not_started'
  | 'in_progress'
  | 'attention_required'
  | 'approved';

export type HomologationCheckStatus =
  | 'pending'
  | 'approved'
  | 'attention'
  | 'not_applicable';

export type HomologationSectionCode = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

export type HomologationSubmissionAction = 'approve' | 'request_adjustments';

export interface HomologationStageStatusMeta {
  id: HomologationStageStatus;
  label: string;
  shortLabel: string;
  description: string;
  tone: 'neutral' | 'warning' | 'danger' | 'success';
}

export const HOMOLOGATION_STAGE_STATUS_META: Record<
  HomologationStageStatus,
  HomologationStageStatusMeta
> = {
  not_started: {
    id: 'not_started',
    label: 'Não iniciada',
    shortLabel: 'Não iniciada',
    description: 'Checklist de revisão e homologação técnica ainda não foi executado.',
    tone: 'neutral',
  },
  in_progress: {
    id: 'in_progress',
    label: 'Em verificação',
    shortLabel: 'Em verificação',
    description: 'Revisão em andamento; existem itens obrigatórios pendentes de conferência.',
    tone: 'warning',
  },
  attention_required: {
    id: 'attention_required',
    label: 'Ajustes solicitados',
    shortLabel: 'Atenção necessária',
    description: 'Foram apontadas pendências ou alertas que precisam ser corrigidos antes de aprovar.',
    tone: 'danger',
  },
  approved: {
    id: 'approved',
    label: 'Homologada',
    shortLabel: 'Homologada',
    description: 'Todos os requisitos obrigatórios foram aprovados; loja apta para a Etapa 08.',
    tone: 'success',
  },
};

export interface HomologationCheckStatusMeta {
  id: HomologationCheckStatus;
  label: string;
  tone: 'warning' | 'success' | 'danger' | 'neutral';
}

export const HOMOLOGATION_CHECK_STATUS_META: Record<
  HomologationCheckStatus,
  HomologationCheckStatusMeta
> = {
  pending: {
    id: 'pending',
    label: 'Pendente',
    tone: 'warning',
  },
  approved: {
    id: 'approved',
    label: 'Aprovado',
    tone: 'success',
  },
  attention: {
    id: 'attention',
    label: 'Atenção necessária',
    tone: 'danger',
  },
  not_applicable: {
    id: 'not_applicable',
    label: 'Não aplicável',
    tone: 'neutral',
  },
};

export interface HomologationSectionMeta {
  code: HomologationSectionCode;
  title: string;
  subtitle: string;
}

export const HOMOLOGATION_SECTIONS: readonly HomologationSectionMeta[] = [
  {
    code: 'A',
    title: 'Dados do estabelecimento',
    subtitle: 'Identificação, responsável, WhatsApp, endereço, horários e modalidades',
  },
  {
    code: 'B',
    title: 'Catálogo',
    subtitle: 'Categorias ativas, produtos com preços, vínculo de categorias, combos e mídias',
  },
  {
    code: 'C',
    title: 'Estoque',
    subtitle: 'Controle inicial para Adega e isenção quantitativa para Lanchonete',
  },
  {
    code: 'D',
    title: 'Identidade visual',
    subtitle: 'Logotipo, banner principal ou promocional, apresentação e ordem das seções',
  },
  {
    code: 'E',
    title: 'Cardápio Digital',
    subtitle: 'Link público único, ativação, itens renderizáveis e consistência comercial',
  },
  {
    code: 'F',
    title: 'Segurança e isolamento',
    subtitle: 'Vínculo estrito por tenant_id, Storage isolado e bloqueio de entrega prematura',
  },
] as const;

export interface HomologationCheckItem {
  key: string;
  section: HomologationSectionCode;
  sectionTitle: string;
  title: string;
  description: string;
  autoStatus: HomologationCheckStatus;
  status: HomologationCheckStatus;
  mandatory: boolean;
  evidence: string;
  remediationHint: string;
  observation: string;
  manualAttention: boolean;
  updatedByEmail: string;
  updatedByName: string;
  updatedAt: string | null;
}

export interface HomologationSummary {
  total: number;
  approved: number;
  pending: number;
  attention: number;
  notApplicable: number;
  applicableTotal: number;
  percent: number;
  readyForApproval: boolean;
  blockers: string[];
}

export interface HomologationAssetProbeItem {
  id: string;
  kind: 'logo' | 'banner' | 'promo_banner' | 'product' | 'combo';
  label: string;
  imageUrl: string;
  status: 'untested' | 'ok' | 'error';
  detail?: string;
}

export interface HomologationAssetProbeReport {
  checkedAt: string | null;
  totalTested: number;
  passedCount: number;
  failedCount: number;
  items: HomologationAssetProbeItem[];
}

export interface HomologationAssetProbeTargets {
  slug: string;
  isPubliclyActive: boolean;
  logoUrl: string;
  bannerUrl: string;
  promoBannerUrls: Array<{ sortOrder: number; imageUrl: string }>;
  catalogImageUrls: Array<{
    kind: 'product' | 'combo';
    id: string;
    name: string;
    imageUrl: string;
  }>;
}

export interface HomologationRunRecord {
  id: string;
  implementation_id: string;
  tenant_id: string;
  action: HomologationSubmissionAction;
  result: 'approved' | 'changes_requested';
  actor_admin_id: string | null;
  actor_admin_email: string;
  actor_admin_name: string;
  notes: string;
  summary: Partial<HomologationSummary>;
  client_asset_report?: Partial<HomologationAssetProbeReport>;
  created_at: string;
}

export interface StoreImplementationHomologationIdentity {
  implementation_id: string;
  tenant_id: string;
  establishment_name: string;
  tenant_slug: string;
  business_segment: 'lanchonete' | 'adega';
  tenant_status: string;
  onboarding_completed: boolean;
  implementation_status: StoreImplementationStatus;
  started_at: string | null;
  homologation_status: HomologationStageStatus;
  homologation_notes: string;
  homologation_checked_at: string | null;
  homologation_approved_at: string | null;
  homologation_approved_by_email: string;
  homologation_approved_by_name: string;
  homologation_updated_at: string | null;
}

export interface StoreImplementationHomologationResponse {
  identity: StoreImplementationHomologationIdentity;
  checks: HomologationCheckItem[];
  summary: HomologationSummary;
  assetProbeTargets: HomologationAssetProbeTargets;
  runs: HomologationRunRecord[];
}

export function resolveHomologationStageStatusMeta(
  status: HomologationStageStatus | string | null | undefined,
): HomologationStageStatusMeta {
  if (status && status in HOMOLOGATION_STAGE_STATUS_META) {
    return HOMOLOGATION_STAGE_STATUS_META[status as HomologationStageStatus];
  }
  return HOMOLOGATION_STAGE_STATUS_META.not_started;
}

export function resolveHomologationCheckStatusMeta(
  status: HomologationCheckStatus | string | null | undefined,
): HomologationCheckStatusMeta {
  if (status && status in HOMOLOGATION_CHECK_STATUS_META) {
    return HOMOLOGATION_CHECK_STATUS_META[status as HomologationCheckStatus];
  }
  return HOMOLOGATION_CHECK_STATUS_META.pending;
}

export function isStockBalanceCheckApplicableForSegment(
  businessSegment: string | null | undefined,
): boolean {
  return (businessSegment ?? '').trim().toLowerCase() === 'adega';
}

export function extractTenantIdFromStorageUrl(urlOrPath: string): string | null {
  const match = urlOrPath.match(/tenants\/([0-9a-f-]{36})\//i);
  return match ? match[1].toLowerCase() : null;
}

export function validateTenantsIsolationInProbeTargets(
  targets: HomologationAssetProbeTargets,
  expectedTenantId: string,
): string[] {
  const normalizedTenant = expectedTenantId.trim().toLowerCase();
  if (!normalizedTenant) return [];
  const violations: string[] = [];

  const inspect = (label: string, url: string) => {
    const clean = url.trim();
    if (!clean) return;
    const urlTenant = extractTenantIdFromStorageUrl(clean);
    if (urlTenant && urlTenant !== normalizedTenant) {
      violations.push(`${label} referencia outro estabelecimento (${urlTenant}).`);
    }
  };

  inspect('Logotipo', targets.logoUrl);
  inspect('Banner principal', targets.bannerUrl);
  for (const promo of targets.promoBannerUrls ?? []) {
    inspect(`Banner promocional #${promo.sortOrder}`, promo.imageUrl);
  }
  for (const item of targets.catalogImageUrls ?? []) {
    inspect(`Imagem de ${item.kind === 'combo' ? 'combo' : 'produto'} "${item.name}"`, item.imageUrl);
  }

  return violations;
}

export function computeHomologationSummary(
  checks: HomologationCheckItem[],
  options?: {
    startedAt?: string | null;
    implementationStatus?: StoreImplementationStatus;
  },
): HomologationSummary {
  let approved = 0;
  let pending = 0;
  let attention = 0;
  let notApplicable = 0;
  const blockers: string[] = [];

  for (const item of checks) {
    if (item.status === 'approved') {
      approved += 1;
    } else if (item.status === 'pending') {
      pending += 1;
      blockers.push(`[${item.section}] ${item.title}`);
    } else if (item.status === 'attention') {
      attention += 1;
      blockers.push(`[${item.section}] ${item.title}`);
    } else {
      notApplicable += 1;
    }
  }

  const total = checks.length;
  const applicableTotal = Math.max(0, total - notApplicable);
  const percent =
    applicableTotal > 0 ? Math.round((approved / applicableTotal) * 100) : total > 0 ? 100 : 0;

  const hasStarted = options?.startedAt !== undefined ? Boolean(options.startedAt) : true;
  const isTerminal =
    options?.implementationStatus === 'completed' ||
    options?.implementationStatus === 'cancelled';

  const readyForApproval =
    pending === 0 && attention === 0 && applicableTotal > 0 && hasStarted && !isTerminal;

  return {
    total,
    approved,
    pending,
    attention,
    notApplicable,
    applicableTotal,
    percent,
    readyForApproval,
    blockers,
  };
}

export function mergeClientAssetProbes(params: {
  checks: HomologationCheckItem[];
  assetReport: HomologationAssetProbeReport | null;
  assetTargets: HomologationAssetProbeTargets;
  expectedTenantId: string;
}): HomologationCheckItem[] {
  const { checks, assetReport, assetTargets, expectedTenantId } = params;
  const crossTenantViolations = validateTenantsIsolationInProbeTargets(
    assetTargets,
    expectedTenantId,
  );
  const failedItems = (assetReport?.items ?? []).filter((item) => item.status === 'error');

  return checks.map((check) => {
    if (check.key === 'security_tenant_ownership' && crossTenantViolations.length > 0) {
      return {
        ...check,
        status: 'attention',
        evidence: `${check.evidence} · Alerta: ${crossTenantViolations.join(' ')}`,
      };
    }

    if (!assetReport || failedItems.length === 0) {
      return check;
    }

    if (check.key === 'branding_logo_configured') {
      const logoErr = failedItems.find((f) => f.kind === 'logo');
      if (logoErr) {
        return {
          ...check,
          status: 'attention',
          evidence: `${check.evidence} · Erro ao carregar imagem do logotipo no navegador.`,
        };
      }
    }

    if (check.key === 'branding_banner_configured') {
      const bannerErr = failedItems.filter(
        (f) => f.kind === 'banner' || f.kind === 'promo_banner',
      );
      if (bannerErr.length > 0) {
        return {
          ...check,
          status: 'attention',
          evidence: `${check.evidence} · ${bannerErr.length} banner(s) falharam ao carregar no navegador.`,
        };
      }
    }

    if (check.key === 'catalog_media_urls') {
      const catalogErr = failedItems.filter(
        (f) => f.kind === 'product' || f.kind === 'combo',
      );
      if (catalogErr.length > 0) {
        return {
          ...check,
          status: 'attention',
          evidence: `${check.evidence} · ${catalogErr.length} foto(s) do catálogo não carregaram (${catalogErr.map((c) => c.label).join(', ')}).`,
        };
      }
    }

    return check;
  });
}

export function groupHomologationChecksBySection(
  checks: HomologationCheckItem[],
): Array<{
  section: HomologationSectionMeta;
  items: HomologationCheckItem[];
  approvedCount: number;
  applicableCount: number;
  pendingCount: number;
  attentionCount: number;
}> {
  return HOMOLOGATION_SECTIONS.map((section) => {
    const items = checks.filter((c) => c.section === section.code);
    const approvedCount = items.filter((c) => c.status === 'approved').length;
    const notApplicableCount = items.filter((c) => c.status === 'not_applicable').length;
    const pendingCount = items.filter((c) => c.status === 'pending').length;
    const attentionCount = items.filter((c) => c.status === 'attention').length;
    return {
      section,
      items,
      approvedCount,
      applicableCount: Math.max(0, items.length - notApplicableCount),
      pendingCount,
      attentionCount,
    };
  });
}

export function validateHomologationItemUpdate(params: {
  observation: string;
  manualAttention: boolean;
}): { valid: boolean; error: string | null; cleanObservation: string } {
  const cleanObservation = params.observation.trim();
  if (cleanObservation.length > 600) {
    return {
      valid: false,
      error: 'A observação do item deve ter no máximo 600 caracteres.',
      cleanObservation,
    };
  }
  if (params.manualAttention && cleanObservation.length < 3) {
    return {
      valid: false,
      error: 'Descreva o motivo na observação (mínimo 3 caracteres) ao sinalizar atenção.',
      cleanObservation,
    };
  }
  return {
    valid: true,
    error: null,
    cleanObservation,
  };
}

export function validateHomologationSubmission(params: {
  action: HomologationSubmissionAction;
  notes: string;
  summary: HomologationSummary;
  implementationStatus: StoreImplementationStatus;
  startedAt: string | null;
  assetReport?: HomologationAssetProbeReport | null;
}): { valid: boolean; error: string | null; cleanNotes: string } {
  const cleanNotes = params.notes.trim();

  if (
    params.implementationStatus === 'completed' ||
    params.implementationStatus === 'cancelled'
  ) {
    return {
      valid: false,
      error: 'Implantação encerrada não permite registrar nova homologação.',
      cleanNotes,
    };
  }

  if (cleanNotes.length > 2000) {
    return {
      valid: false,
      error: 'As observações finais da homologação devem ter no máximo 2000 caracteres.',
      cleanNotes,
    };
  }

  if (params.action === 'request_adjustments') {
    if (cleanNotes.length < 3) {
      return {
        valid: false,
        error: 'Informe os ajustes ou pendências encontradas (mínimo 3 caracteres).',
        cleanNotes,
      };
    }
    return { valid: true, error: null, cleanNotes };
  }

  // Approve strict gates
  if (!params.startedAt) {
    return {
      valid: false,
      error: 'Inicie a implantação (status Em implantação) antes de aprovar a homologação.',
      cleanNotes,
    };
  }

  if ((params.assetReport?.failedCount ?? 0) > 0) {
    return {
      valid: false,
      error: `Foram detectadas ${params.assetReport?.failedCount} imagem(ns) com falha de carregamento no teste visual. Corrija antes de aprovar.`,
      cleanNotes,
    };
  }

  if (!params.summary.readyForApproval) {
    return {
      valid: false,
      error: `Não é possível aprovar a homologação enquanto houver ${params.summary.pending} item(ns) pendente(s) e ${params.summary.attention} item(ns) com atenção necessária.`,
      cleanNotes,
    };
  }

  return { valid: true, error: null, cleanNotes };
}

export function buildHomologationMenuPreviewUrl(slug: string): string {
  return buildPublicDigitalMenuUrl(slug);
}

export function buildHomologationProbeList(
  targets: HomologationAssetProbeTargets,
): HomologationAssetProbeItem[] {
  const list: HomologationAssetProbeItem[] = [];
  if (targets.logoUrl.trim()) {
    list.push({
      id: 'logo',
      kind: 'logo',
      label: 'Logotipo da loja',
      imageUrl: targets.logoUrl.trim(),
      status: 'untested',
    });
  }
  if (targets.bannerUrl.trim()) {
    list.push({
      id: 'banner',
      kind: 'banner',
      label: 'Banner principal',
      imageUrl: targets.bannerUrl.trim(),
      status: 'untested',
    });
  }
  for (const pb of targets.promoBannerUrls ?? []) {
    if (pb.imageUrl.trim()) {
      list.push({
        id: `promo_${pb.sortOrder}`,
        kind: 'promo_banner',
        label: `Banner promocional #${pb.sortOrder}`,
        imageUrl: pb.imageUrl.trim(),
        status: 'untested',
      });
    }
  }
  for (const item of targets.catalogImageUrls ?? []) {
    if (item.imageUrl.trim()) {
      list.push({
        id: `${item.kind}_${item.id}`,
        kind: item.kind,
        label: `${item.kind === 'combo' ? 'Combo' : 'Produto'}: ${item.name}`,
        imageUrl: item.imageUrl.trim(),
        status: 'untested',
      });
    }
  }
  return list;
}
