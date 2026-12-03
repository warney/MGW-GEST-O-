import { isValidBrandingTenantStoragePath } from './catalogImageUpload';

export type BrandingConfigStatus =
  | 'not_started'
  | 'in_progress'
  | 'configured'
  | 'pending_review';

export type DigitalMenuHomeSectionKey =
  | 'best_sellers'
  | 'combos'
  | 'products'
  | 'reorder';

export type PromoBannerClickAction = 'none' | 'product' | 'combo';

export interface AdminDigitalMenuBrandingSettings {
  tenant_id: string;
  slug: string;
  is_active: boolean;
  is_open: boolean;
  store_name: string;
  description: string;
  phone_whatsapp: string;
  address: string;
  opening_hours: string;
  logo_url: string;
  logo_path: string;
  banner_url: string;
  banner_path: string;
  delivery_fee: number;
  minimum_order_amount: number;
  accepts_delivery: boolean;
  accepts_pickup: boolean;
  home_sections_order: DigitalMenuHomeSectionKey[];
}

export interface AdminPromoBannerRecord {
  id: string;
  tenant_id: string;
  sort_order: 1 | 2 | 3;
  image_url: string;
  image_path: string;
  is_active: boolean;
  click_action: PromoBannerClickAction;
  target_id: string | null;
  zoom: number;
  position_x: number;
  position_y: number;
  display_interval_seconds: 5 | 7 | 10 | 15;
  updated_at?: string | null;
}

export interface AdminBrandingCatalogProductOption {
  id: string;
  name: string;
  category: string;
  unit_price: number;
  image_url: string;
  active: boolean;
}

export interface AdminBrandingCatalogComboOption {
  id: string;
  name: string;
  sale_price: number;
  image_url: string;
  active: boolean;
}

export interface StoreImplementationBrandingResponse {
  identity: {
    implementation_id: string;
    tenant_id: string;
    establishment_name: string;
    tenant_slug: string;
    business_segment: string;
    implementation_status: string;
    branding_status: BrandingConfigStatus;
    branding_review_note: string;
    branding_updated_at: string | null;
  };
  settings: AdminDigitalMenuBrandingSettings;
  promoBanners: AdminPromoBannerRecord[];
  catalogSummary: {
    activeProductsCount: number;
    activeCombosCount: number;
    products: AdminBrandingCatalogProductOption[];
    combos: AdminBrandingCatalogComboOption[];
  };
}

export const BRANDING_ASSET_GUIDANCE = {
  logo: {
    title: 'Logotipo da Loja',
    dimensions: '512 × 512 px (proporção quadrada 1:1)',
    formats: 'JPG, PNG ou WebP · até 8 MB (otimizado para até 2 MB)',
    hint: 'Exibido em formato circular no cabeçalho do Cardápio Público. Prefira fundo sólido ou PNG transparente centralizado.',
  },
  banner: {
    title: 'Banner Principal de Capa',
    dimensions: '1440 × 560 px até 1440 × 720 px (horizontal panorâmico)',
    formats: 'JPG, PNG ou WebP · até 8 MB (otimizado para até 2 MB)',
    hint: 'Exibido como faixa horizontal no destaque inicial do cardápio quando não houver banners promocionais ativos.',
  },
  promoBanner: {
    title: 'Banners Promocionais do Carrossel',
    dimensions: '1440 × 560 px (horizontal)',
    formats: 'Até 3 slots independentes · JPG, PNG ou WebP até 8 MB',
    hint: 'Quando houver ao menos 1 banner promocional ativo, o carrossel substitui o banner de capa padrão e permite clicar para abrir um produto ou combo.',
  },
} as const;

export const DEFAULT_DIGITAL_MENU_HOME_SECTIONS_ORDER: readonly DigitalMenuHomeSectionKey[] = [
  'best_sellers',
  'combos',
  'products',
  'reorder',
] as const;

export const DIGITAL_MENU_HOME_SECTION_META: Record<
  DigitalMenuHomeSectionKey,
  { title: string; description: string; shortLabel: string }
> = {
  best_sellers: {
    title: 'Destaques (Mais vendidos da loja)',
    shortLabel: 'Mais pedidos',
    description: 'Carrossel automático com os produtos e combos mais vendidos nos últimos 30 dias.',
  },
  combos: {
    title: 'Combos Especiais',
    shortLabel: 'Combos',
    description: 'Grade com os combos promocionais ativos do estabelecimento.',
  },
  products: {
    title: 'Produtos por Categoria',
    shortLabel: 'Categorias',
    description: 'Abas de categorias e listagem completa dos produtos.',
  },
  reorder: {
    title: 'Peça de novo',
    shortLabel: 'Peça de novo',
    description: 'Atalho com os itens comprados anteriormente pelo cliente.',
  },
};

export const BRANDING_STATUS_META: Record<
  BrandingConfigStatus,
  {
    id: BrandingConfigStatus;
    label: string;
    description: string;
    tone: 'neutral' | 'warning' | 'success' | 'danger';
  }
> = {
  not_started: {
    id: 'not_started',
    label: 'Não iniciado',
    description: 'Identidade visual (logo e banner) ainda não configurada.',
    tone: 'neutral',
  },
  in_progress: {
    id: 'in_progress',
    label: 'Em configuração',
    description: 'Parte da identidade visual ou apresentação foi preenchida.',
    tone: 'warning',
  },
  configured: {
    id: 'configured',
    label: 'Identidade configurada',
    description: 'Logo, capa/banner e apresentação pública validados para o cardápio.',
    tone: 'success',
  },
  pending_review: {
    id: 'pending_review',
    label: 'Aguardando material',
    description: 'Pendência registrada aguardando envio de logo, arte ou revisão.',
    tone: 'danger',
  },
};

export function resolveBrandingStatusMeta(
  raw: string | null | undefined,
): (typeof BRANDING_STATUS_META)[BrandingConfigStatus] {
  if (raw === 'in_progress' || raw === 'configured' || raw === 'pending_review') {
    return BRANDING_STATUS_META[raw];
  }
  return BRANDING_STATUS_META.not_started;
}

const VALID_HOME_SECTIONS = new Set<DigitalMenuHomeSectionKey>(
  DEFAULT_DIGITAL_MENU_HOME_SECTIONS_ORDER,
);

export function normalizeDigitalMenuHomeSectionsOrder(
  raw: unknown,
): DigitalMenuHomeSectionKey[] {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }
  const result: DigitalMenuHomeSectionKey[] = [];
  if (Array.isArray(parsed)) {
    for (const entry of parsed) {
      const candidate = String(entry || '').trim() as DigitalMenuHomeSectionKey;
      if (VALID_HOME_SECTIONS.has(candidate) && !result.includes(candidate)) {
        result.push(candidate);
      }
    }
  }
  for (const fallback of DEFAULT_DIGITAL_MENU_HOME_SECTIONS_ORDER) {
    if (!result.includes(fallback)) {
      result.push(fallback);
    }
  }
  return result;
}

export function moveDigitalMenuHomeSection(
  order: readonly DigitalMenuHomeSectionKey[],
  key: DigitalMenuHomeSectionKey,
  direction: 'up' | 'down',
): DigitalMenuHomeSectionKey[] {
  const normalized = normalizeDigitalMenuHomeSectionsOrder(order);
  const index = normalized.indexOf(key);
  if (index === -1) return normalized;
  const targetIndex = direction === 'up' ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= normalized.length) return normalized;
  const next = [...normalized];
  const [moved] = next.splice(index, 1);
  next.splice(targetIndex, 0, moved);
  return next;
}

const SLUG_REGEX = /^[a-z0-9][a-z0-9_-]{1,62}$/;

export function sanitizeMenuSlug(raw: string, fallback = ''): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
  if (SLUG_REGEX.test(cleaned)) return cleaned;
  const fb = String(fallback || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
  return SLUG_REGEX.test(fb) ? fb : cleaned;
}

export function isValidMenuSlug(slug: string): boolean {
  return SLUG_REGEX.test(String(slug || '').trim().toLowerCase());
}

export function buildPublicDigitalMenuUrl(slug: string, baseOrigin?: string): string {
  const cleanSlug = sanitizeMenuSlug(slug);
  const path = cleanSlug ? `/cardapio/${cleanSlug}` : '/cardapio';
  const origin = String(baseOrigin || '').trim().replace(/\/+$/, '');
  return origin ? `${origin}${path}` : path;
}

export function getStoreMonogram(storeName: string): string {
  const cleaned = String(storeName || '').trim();
  if (!cleaned) return 'M';
  const match = cleaned.match(/[A-Za-zÀ-ÿ0-9]/);
  return match ? match[0].toUpperCase() : cleaned.charAt(0).toUpperCase();
}

export interface BrandingSettingsFormInput {
  store_name: string;
  description: string;
  slug: string;
  is_active: boolean;
  is_open: boolean;
  logo_url: string;
  logo_path: string;
  banner_url: string;
  banner_path: string;
  home_sections_order: DigitalMenuHomeSectionKey[];
}

export interface ValidatedBrandingSettingsPayload {
  store_name: string;
  description: string;
  slug: string;
  is_active: boolean;
  is_open: boolean;
  logo_url: string;
  logo_path: string;
  banner_url: string;
  banner_path: string;
  home_sections_order: DigitalMenuHomeSectionKey[];
}

export function validateBrandingSettingsInput(
  input: BrandingSettingsFormInput,
  tenantId: string,
  persistedBaseline?: Pick<
    AdminDigitalMenuBrandingSettings,
    'logo_url' | 'logo_path' | 'banner_url' | 'banner_path'
  >,
): {
  valid: boolean;
  errors: string[];
  payload?: ValidatedBrandingSettingsPayload;
} {
  const errors: string[] = [];
  const storeName = String(input.store_name || '').trim();
  const description = String(input.description || '').trim();
  const slug = String(input.slug || '').trim().toLowerCase();
  const logoUrl = String(input.logo_url || '').trim();
  const logoPath = String(input.logo_path || '').trim();
  const bannerUrl = String(input.banner_url || '').trim();
  const bannerPath = String(input.banner_path || '').trim();

  if (storeName.length < 2 || storeName.length > 120) {
    errors.push('Informe o nome público da loja no cardápio (entre 2 e 120 caracteres).');
  }
  if (description.length > 500) {
    errors.push('A descrição curta do cardápio deve ter no máximo 500 caracteres.');
  }
  if (!isValidMenuSlug(slug)) {
    errors.push(
      'Slug inválido: use de 2 a 63 caracteres com letras minúsculas, números, hífen (-) ou sublinhado (_).',
    );
  }

  const logoUnchangedFromLegacy = Boolean(
    persistedBaseline &&
      logoUrl === String(persistedBaseline.logo_url || '').trim() &&
      logoPath === String(persistedBaseline.logo_path || '').trim(),
  );

  if (logoUrl && !logoUnchangedFromLegacy) {
    if (!/^https?:\/\//i.test(logoUrl)) {
      errors.push('A URL do logotipo deve ser um endereço válido do Storage.');
    }
    if (!isValidBrandingTenantStoragePath(logoPath, tenantId, 'logo')) {
      errors.push('O caminho do logotipo não pertence ao estabelecimento autorizado.');
    }
  }

  const bannerUnchangedFromLegacy = Boolean(
    persistedBaseline &&
      bannerUrl === String(persistedBaseline.banner_url || '').trim() &&
      bannerPath === String(persistedBaseline.banner_path || '').trim(),
  );

  if (bannerUrl && !bannerUnchangedFromLegacy) {
    if (!/^https?:\/\//i.test(bannerUrl)) {
      errors.push('A URL do banner principal deve ser um endereço válido do Storage.');
    }
    if (!isValidBrandingTenantStoragePath(bannerPath, tenantId, 'banner')) {
      errors.push('O caminho do banner principal não pertence ao estabelecimento autorizado.');
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    payload: {
      store_name: storeName,
      description,
      slug,
      is_active: Boolean(input.is_active),
      is_open: Boolean(input.is_open),
      logo_url: logoUrl,
      logo_path: logoUrl ? logoPath : '',
      banner_url: bannerUrl,
      banner_path: bannerUrl ? bannerPath : '',
      home_sections_order: normalizeDigitalMenuHomeSectionsOrder(input.home_sections_order),
    },
  };
}

export interface PromoBannerFormInput {
  sort_order: number;
  image_url: string;
  image_path: string;
  is_active: boolean;
  click_action: PromoBannerClickAction;
  target_id: string | null;
  zoom: number;
  position_x: number;
  position_y: number;
  display_interval_seconds: number;
}

export const PROMO_BANNER_INTERVALS = [5, 7, 10, 15] as const;

export function validatePromoBannerInput(
  input: PromoBannerFormInput,
  tenantId: string,
  validTargets?: { productIds: Set<string>; comboIds: Set<string> },
): { valid: boolean; errors: string[]; payload?: PromoBannerFormInput } {
  const errors: string[] = [];
  const sortOrder = Math.trunc(Number(input.sort_order));
  if (sortOrder < 1 || sortOrder > 3) {
    errors.push('O slot do banner promocional deve estar entre 1 e 3.');
  }

  const imageUrl = String(input.image_url || '').trim();
  const imagePath = String(input.image_path || '').trim();
  if (!imageUrl) {
    errors.push('Envie a imagem do banner promocional antes de salvar este slot.');
  } else {
    if (!/^https?:\/\//i.test(imageUrl)) {
      errors.push('URL do banner promocional inválida.');
    }
    if (!isValidBrandingTenantStoragePath(imagePath, tenantId, 'banner')) {
      errors.push('Caminho do banner promocional inválido para este estabelecimento.');
    }
  }

  const clickAction: PromoBannerClickAction =
    input.click_action === 'product' || input.click_action === 'combo'
      ? input.click_action
      : 'none';
  const targetId = clickAction === 'none' ? null : String(input.target_id || '').trim() || null;

  if (clickAction !== 'none' && !targetId) {
    errors.push(
      clickAction === 'product'
        ? 'Selecione o produto vinculado ao clique do banner.'
        : 'Selecione o combo vinculado ao clique do banner.',
    );
  }
  if (clickAction === 'product' && targetId && validTargets && !validTargets.productIds.has(targetId)) {
    errors.push('O produto selecionado não pertence a este estabelecimento.');
  }
  if (clickAction === 'combo' && targetId && validTargets && !validTargets.comboIds.has(targetId)) {
    errors.push('O combo selecionado não pertence a este estabelecimento.');
  }

  const zoom = Math.min(2.5, Math.max(1, Number(input.zoom) || 1));
  const posX = Math.min(100, Math.max(0, Number.isFinite(Number(input.position_x)) ? Number(input.position_x) : 50));
  const posY = Math.min(100, Math.max(0, Number.isFinite(Number(input.position_y)) ? Number(input.position_y) : 50));
  const rawInterval = Number(input.display_interval_seconds);
  const interval = (PROMO_BANNER_INTERVALS as readonly number[]).includes(rawInterval)
    ? rawInterval
    : 5;

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    payload: {
      sort_order: sortOrder,
      image_url: imageUrl,
      image_path: imagePath,
      is_active: Boolean(input.is_active),
      click_action: clickAction,
      target_id: targetId,
      zoom: Math.round(zoom * 100) / 100,
      position_x: Math.round(posX * 100) / 100,
      position_y: Math.round(posY * 100) / 100,
      display_interval_seconds: interval,
    },
  };
}

export interface BrandingCompletenessSummary {
  hasLogo: boolean;
  hasMainBanner: boolean;
  hasActivePromoBanner: boolean;
  hasAnyBanner: boolean;
  hasPresentation: boolean;
  canConfirmConfigured: boolean;
  missingRecommended: string[];
}

export function evaluateBrandingCompleteness(
  settings: Pick<
    BrandingSettingsFormInput,
    'store_name' | 'description' | 'slug' | 'logo_url' | 'banner_url'
  >,
  promoBanners: Array<Pick<AdminPromoBannerRecord, 'image_url' | 'is_active'>>,
): BrandingCompletenessSummary {
  const hasLogo = Boolean(String(settings.logo_url || '').trim());
  const hasMainBanner = Boolean(String(settings.banner_url || '').trim());
  const hasActivePromoBanner = promoBanners.some(
    (b) => b.is_active && Boolean(String(b.image_url || '').trim()),
  );
  const hasAnyBanner = hasMainBanner || hasActivePromoBanner;
  const hasStoreName = String(settings.store_name || '').trim().length >= 2;
  const hasValidSlug = isValidMenuSlug(settings.slug);
  const hasDescription = String(settings.description || '').trim().length > 0;
  const hasPresentation = hasStoreName && hasValidSlug;

  const missingRecommended: string[] = [];
  if (!hasLogo) missingRecommended.push('Logotipo da loja');
  if (!hasAnyBanner) missingRecommended.push('Banner principal ou banner promocional ativo');
  if (!hasDescription) missingRecommended.push('Descrição curta de apresentação');

  return {
    hasLogo,
    hasMainBanner,
    hasActivePromoBanner,
    hasAnyBanner,
    hasPresentation,
    canConfirmConfigured: hasPresentation && (hasLogo || hasAnyBanner),
    missingRecommended,
  };
}

export function validateBrandingStatusUpdate(
  targetStatus: 'in_progress' | 'configured' | 'pending_review',
  reviewNote: string,
  completeness: BrandingCompletenessSummary,
): { valid: boolean; error?: string } {
  if (targetStatus === 'pending_review' && String(reviewNote || '').trim().length < 3) {
    return {
      valid: false,
      error: 'Informe o motivo da pendência de identidade visual (mínimo 3 caracteres).',
    };
  }
  if (targetStatus === 'configured' && !completeness.canConfirmConfigured) {
    return {
      valid: false,
      error:
        'Configure e salve o nome público, slug válido e ao menos um logotipo ou banner antes de concluir esta etapa.',
    };
  }
  return { valid: true };
}
