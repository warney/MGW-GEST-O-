export const ADMIN_BUSINESS_SEGMENTS = {
  LANCHONETE: 'lanchonete',
  ADEGA: 'adega',
} as const;

export type KnownBusinessSegment =
  (typeof ADMIN_BUSINESS_SEGMENTS)[keyof typeof ADMIN_BUSINESS_SEGMENTS];

export type SegmentFilterValue = 'all' | string;

export interface AdminSegmentDescriptor {
  id: string;
  label: string;
  pluralLabel: string;
  description: string;
  accentDotClass: string;
  accentTextClass: string;
  accentBgClass: string;
  accentBorderClass: string;
  chartBarClass: string;
  usageMetrics: readonly ('products' | 'combos' | 'inventory' | 'sales' | 'online_orders')[];
  allowAdminSegmentSwitch: boolean;
  segmentLockExplanation: string;
}

/**
 * Registro central de segmentos da plataforma para o Super Admin.
 * Novos segmentos futuros devem ser registrados apenas aqui para atualizar
 * filtros, listagens, KPIs, comparativos e tela de detalhes automaticamente.
 */
export const ADMIN_SEGMENT_REGISTRY: Record<string, AdminSegmentDescriptor> = {
  [ADMIN_BUSINESS_SEGMENTS.LANCHONETE]: {
    id: ADMIN_BUSINESS_SEGMENTS.LANCHONETE,
    label: 'Lanchonete',
    pluralLabel: 'Lanchonetes',
    description: 'Lanches, porções, combos tradicionais e cardápio digital clássico.',
    accentDotClass: 'bg-amber-500',
    accentTextClass: 'text-amber-800',
    accentBgClass: 'bg-amber-50',
    accentBorderClass: 'border-amber-200',
    chartBarClass: 'bg-[#F5B731]',
    usageMetrics: ['products', 'combos', 'sales', 'online_orders'],
    allowAdminSegmentSwitch: false,
    segmentLockExplanation:
      'Segmento definido no cadastro/onboarding (ou padrão legado). A troca direta no painel é bloqueada para preservar cardápio, combos e histórico operacional.',
  },
  [ADMIN_BUSINESS_SEGMENTS.ADEGA]: {
    id: ADMIN_BUSINESS_SEGMENTS.ADEGA,
    label: 'Adega',
    pluralLabel: 'Adegas',
    description: 'Bebidas, packs/unidades, composição de combos e estoque integrado.',
    accentDotClass: 'bg-sky-600',
    accentTextClass: 'text-sky-800',
    accentBgClass: 'bg-sky-50',
    accentBorderClass: 'border-sky-200',
    chartBarClass: 'bg-sky-600',
    usageMetrics: ['products', 'combos', 'inventory', 'sales', 'online_orders'],
    allowAdminSegmentSwitch: false,
    segmentLockExplanation:
      'Segmento definido no cadastro/onboarding. A troca direta no painel é bloqueada para proteger saldos de estoque, movimentações e embalagens.',
  },
};

export function normalizeEstablishmentSegment(value: unknown): string {
  if (typeof value !== 'string') return ADMIN_BUSINESS_SEGMENTS.LANCHONETE;
  const cleaned = value.trim().toLowerCase();
  if (!cleaned) return ADMIN_BUSINESS_SEGMENTS.LANCHONETE;
  if (cleaned in ADMIN_SEGMENT_REGISTRY) return cleaned;
  // Permite extensibilidade caso novos segmentos cheguem do banco antes do registro local,
  // mas trata valores vazios/legados como 'lanchonete'.
  if (/^[a-z0-9_-]{2,40}$/.test(cleaned) && cleaned !== 'legacy' && cleaned !== 'default') {
    return cleaned;
  }
  return ADMIN_BUSINESS_SEGMENTS.LANCHONETE;
}

export function getSegmentDescriptor(segment: unknown): AdminSegmentDescriptor {
  const normalized = normalizeEstablishmentSegment(segment);
  const registered = ADMIN_SEGMENT_REGISTRY[normalized];
  if (registered) return registered;

  const formattedLabel =
    normalized.charAt(0).toUpperCase() + normalized.slice(1).replace(/[_-]+/g, ' ');

  return {
    id: normalized,
    label: formattedLabel,
    pluralLabel: `${formattedLabel}s`,
    description: 'Segmento cadastrado na plataforma.',
    accentDotClass: 'bg-emerald-600',
    accentTextClass: 'text-emerald-800',
    accentBgClass: 'bg-emerald-50',
    accentBorderClass: 'border-emerald-200',
    chartBarClass: 'bg-emerald-600',
    usageMetrics: ['products', 'combos', 'sales', 'online_orders'],
    allowAdminSegmentSwitch: false,
    segmentLockExplanation:
      'Segmento protegido no painel administrativo para evitar incompatibilidade estrutural dos dados do estabelecimento.',
  };
}

export function getRegisteredSegmentDescriptors(
  dynamicSegments?: Iterable<string | null | undefined>,
): AdminSegmentDescriptor[] {
  const seen = new Set<string>(Object.keys(ADMIN_SEGMENT_REGISTRY));
  if (dynamicSegments) {
    for (const seg of dynamicSegments) {
      if (typeof seg === 'string' && seg.trim()) {
        seen.add(normalizeEstablishmentSegment(seg));
      }
    }
  }
  return Array.from(seen).map((id) => getSegmentDescriptor(id));
}
