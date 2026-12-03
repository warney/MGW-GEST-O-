import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bike,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  Gift,
  Globe,
  Image as ImageIcon,
  Info,
  ListOrdered,
  Loader2,
  Lock,
  MapPin,
  Moon,
  Palette,
  RotateCcw,
  Save,
  Share2,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { SegmentIndicator } from './SegmentIndicator';
import { StatusIndicator } from './StatusIndicator';
import {
  deleteStoreImplementationPromoBanner,
  fetchStoreImplementationBranding,
  isPendingMigrationError,
  updateStoreImplementationBranding,
  updateStoreImplementationBrandingStatus,
  upsertStoreImplementationPromoBanner,
} from '../services/adminApi';
import {
  deleteBrandingImageViaEdge,
  uploadBrandingImageViaEdge,
  validateCatalogImageFile,
} from '../services/catalogImageUpload';
import { formatDateTimeBr } from '../services/rbac';
import { formatCurrencyBRL } from '../services/storeCatalog';
import { resolveStoreImplementationStatusLabel } from '../services/storeImplementation';
import {
  BRANDING_ASSET_GUIDANCE,
  buildPublicDigitalMenuUrl,
  DEFAULT_DIGITAL_MENU_HOME_SECTIONS_ORDER,
  DIGITAL_MENU_HOME_SECTION_META,
  evaluateBrandingCompleteness,
  getStoreMonogram,
  moveDigitalMenuHomeSection,
  normalizeDigitalMenuHomeSectionsOrder,
  PROMO_BANNER_INTERVALS,
  resolveBrandingStatusMeta,
  sanitizeMenuSlug,
  validateBrandingSettingsInput,
  validateBrandingStatusUpdate,
  validatePromoBannerInput,
  type AdminDigitalMenuBrandingSettings,
  type AdminPromoBannerRecord,
  type DigitalMenuHomeSectionKey,
  type PromoBannerClickAction,
  type StoreImplementationBrandingResponse,
} from '../services/storeBranding';

interface StoreImplementationBrandingModalProps {
  implementationId: string;
  establishmentName: string;
  onClose: () => void;
  onBrandingChanged: (message?: string) => Promise<void> | void;
}

interface PromoSlotDraft {
  id: string | null;
  sort_order: 1 | 2 | 3;
  image_url: string;
  image_path: string;
  is_active: boolean;
  click_action: PromoBannerClickAction;
  target_id: string;
  zoom: number;
  position_x: number;
  position_y: number;
  display_interval_seconds: 5 | 7 | 10 | 15;
}

function buildEmptyPromoSlot(slot: 1 | 2 | 3): PromoSlotDraft {
  return {
    id: null,
    sort_order: slot,
    image_url: '',
    image_path: '',
    is_active: false,
    click_action: 'none',
    target_id: '',
    zoom: 1,
    position_x: 50,
    position_y: 50,
    display_interval_seconds: 5,
  };
}

function toPromoSlotDraft(slot: 1 | 2 | 3, record?: AdminPromoBannerRecord): PromoSlotDraft {
  if (!record) return buildEmptyPromoSlot(slot);
  const interval = (PROMO_BANNER_INTERVALS as readonly number[]).includes(
    Number(record.display_interval_seconds),
  )
    ? (Number(record.display_interval_seconds) as 5 | 7 | 10 | 15)
    : 5;
  return {
    id: record.id,
    sort_order: slot,
    image_url: record.image_url || '',
    image_path: record.image_path || '',
    is_active: Boolean(record.is_active),
    click_action:
      record.click_action === 'product' || record.click_action === 'combo'
        ? record.click_action
        : 'none',
    target_id: record.target_id || '',
    zoom: Math.min(2.5, Math.max(1, Number(record.zoom) || 1)),
    position_x: Math.min(100, Math.max(0, Number(record.position_x) || 50)),
    position_y: Math.min(100, Math.max(0, Number(record.position_y) || 50)),
    display_interval_seconds: interval,
  };
}

export function StoreImplementationBrandingModal({
  implementationId,
  establishmentName,
  onClose,
  onBrandingChanged,
}: StoreImplementationBrandingModalProps) {
  const [loading, setLoading] = useState(true);
  const [pendingMigration, setPendingMigration] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [data, setData] = useState<StoreImplementationBrandingResponse | null>(null);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedTenantId, setCopiedTenantId] = useState(false);
  const [copiedPublicUrl, setCopiedPublicUrl] = useState(false);

  // Settings form state
  const [storeName, setStoreName] = useState('');
  const [description, setDescription] = useState('');
  const [slug, setSlug] = useState('');
  const [isActive, setIsActive] = useState(false);
  const [isOpen, setIsOpen] = useState(true);
  const [logoUrl, setLogoUrl] = useState('');
  const [logoPath, setLogoPath] = useState('');
  const [bannerUrl, setBannerUrl] = useState('');
  const [bannerPath, setBannerPath] = useState('');
  const [homeSectionsOrder, setHomeSectionsOrder] = useState<DigitalMenuHomeSectionKey[]>(() => [
    ...DEFAULT_DIGITAL_MENU_HOME_SECTIONS_ORDER,
  ]);

  // Baseline for legacy-safe preservation and cleanup tracking
  const [baselineSettings, setBaselineSettings] =
    useState<AdminDigitalMenuBrandingSettings | null>(null);
  const [stagedUploadPaths, setStagedUploadPaths] = useState<string[]>([]);

  // Upload & save locks
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // Promo banners (slots 1..3)
  const [promoSlots, setPromoSlots] = useState<PromoSlotDraft[]>(() => [
    buildEmptyPromoSlot(1),
    buildEmptyPromoSlot(2),
    buildEmptyPromoSlot(3),
  ]);
  const [uploadingPromoSlot, setUploadingPromoSlot] = useState<number | null>(null);
  const [savingPromoSlot, setSavingPromoSlot] = useState<number | null>(null);
  const [deletingPromoSlot, setDeletingPromoSlot] = useState<number | null>(null);

  // Preview mode (mirrors real PublicMenuView dark/light visitor switcher)
  const [previewTheme, setPreviewTheme] = useState<'dark' | 'light'>('dark');

  // Review/completion status update state
  const [statusSubmitting, setStatusSubmitting] = useState(false);
  const [reviewFormOpen, setReviewFormOpen] = useState(false);
  const [reviewNote, setReviewNote] = useState('');

  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);

  const applyServerResponse = useCallback((res: StoreImplementationBrandingResponse) => {
    setData(res);
    setBaselineSettings(res.settings);
    setStoreName(res.settings.store_name || res.identity.establishment_name || '');
    setDescription(res.settings.description || '');
    setSlug(res.settings.slug || res.identity.tenant_slug || '');
    setIsActive(Boolean(res.settings.is_active));
    setIsOpen(Boolean(res.settings.is_open));
    setLogoUrl(res.settings.logo_url || '');
    setLogoPath(res.settings.logo_path || '');
    setBannerUrl(res.settings.banner_url || '');
    setBannerPath(res.settings.banner_path || '');
    setHomeSectionsOrder(
      normalizeDigitalMenuHomeSectionsOrder(res.settings.home_sections_order),
    );
    setReviewNote(res.identity.branding_review_note || '');

    const bySlot = new Map(res.promoBanners.map((b) => [b.sort_order, b]));
    setPromoSlots([
      toPromoSlotDraft(1, bySlot.get(1)),
      toPromoSlotDraft(2, bySlot.get(2)),
      toPromoSlotDraft(3, bySlot.get(3)),
    ]);
  }, []);

  const loadBranding = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setPendingMigration(false);
    try {
      const res = await fetchStoreImplementationBranding(implementationId);
      applyServerResponse(res);
    } catch (err) {
      if (isPendingMigrationError(err)) {
        setPendingMigration(true);
      } else {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Erro ao carregar a identidade visual do estabelecimento.',
        );
      }
    } finally {
      setLoading(false);
    }
  }, [applyServerResponse, implementationId]);

  useEffect(() => {
    void loadBranding();
  }, [loadBranding]);

  const isTerminalState =
    data?.identity.implementation_status === 'completed' ||
    data?.identity.implementation_status === 'cancelled';

  const statusMeta = resolveBrandingStatusMeta(data?.identity.branding_status);

  const normalizedSlug = useMemo(
    () => sanitizeMenuSlug(slug || storeName, data?.identity.tenant_slug || ''),
    [slug, storeName, data?.identity.tenant_slug],
  );

  const publicMenuRelativePath = useMemo(
    () => buildPublicDigitalMenuUrl(normalizedSlug),
    [normalizedSlug],
  );

  const publicMenuAbsoluteUrl = useMemo(() => {
    const customOrigin =
      (import.meta.env?.VITE_PUBLIC_MENU_ORIGIN as string | undefined)?.trim() || '';
    if (customOrigin) {
      return buildPublicDigitalMenuUrl(normalizedSlug, customOrigin);
    }
    return publicMenuRelativePath;
  }, [normalizedSlug, publicMenuRelativePath]);

  const isDefaultSectionsOrder =
    homeSectionsOrder.join(',') === DEFAULT_DIGITAL_MENU_HOME_SECTIONS_ORDER.join(',');

  const completeness = useMemo(
    () =>
      evaluateBrandingCompleteness(
        {
          store_name: storeName,
          description,
          slug: normalizedSlug || slug,
          logo_url: logoUrl,
          banner_url: bannerUrl,
        },
        promoSlots.map((p) => ({
          image_url: p.image_url,
          is_active: p.is_active,
        })),
      ),
    [storeName, description, normalizedSlug, slug, logoUrl, bannerUrl, promoSlots],
  );

  const hasUnsavedMainChanges = useMemo(() => {
    if (!baselineSettings) return false;
    return (
      storeName !== (baselineSettings.store_name || '') ||
      description !== (baselineSettings.description || '') ||
      (normalizedSlug || slug) !== (baselineSettings.slug || '') ||
      isActive !== Boolean(baselineSettings.is_active) ||
      isOpen !== Boolean(baselineSettings.is_open) ||
      logoUrl !== (baselineSettings.logo_url || '') ||
      logoPath !== (baselineSettings.logo_path || '') ||
      bannerUrl !== (baselineSettings.banner_url || '') ||
      bannerPath !== (baselineSettings.banner_path || '') ||
      homeSectionsOrder.join(',') !==
        normalizeDigitalMenuHomeSectionsOrder(baselineSettings.home_sections_order).join(',')
    );
  }, [
    baselineSettings,
    storeName,
    description,
    normalizedSlug,
    slug,
    isActive,
    isOpen,
    logoUrl,
    logoPath,
    bannerUrl,
    bannerPath,
    homeSectionsOrder,
  ]);

  const activePromoPreview = useMemo(
    () => promoSlots.find((s) => s.is_active && Boolean(s.image_url.trim())) ?? null,
    [promoSlots],
  );

  const previewBannerSource = useMemo(() => {
    if (activePromoPreview) {
      return {
        kind: 'promo' as const,
        slot: activePromoPreview.sort_order,
        imageUrl: activePromoPreview.image_url,
        zoom: activePromoPreview.zoom,
        positionX: activePromoPreview.position_x,
        positionY: activePromoPreview.position_y,
      };
    }
    if (bannerUrl.trim()) {
      return {
        kind: 'main_banner' as const,
        slot: 0,
        imageUrl: bannerUrl.trim(),
        zoom: 1,
        positionX: 50,
        positionY: 50,
      };
    }
    return null;
  }, [activePromoPreview, bannerUrl]);

  const validTargetSets = useMemo(
    () => ({
      productIds: new Set(
        (data?.catalogSummary.products ?? []).map((item) => item.id),
      ),
      comboIds: new Set(
        (data?.catalogSummary.combos ?? []).map((item) => item.id),
      ),
    }),
    [data?.catalogSummary.products, data?.catalogSummary.combos],
  );

  const handleCopyTenantId = async () => {
    if (!data?.identity.tenant_id || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(data.identity.tenant_id);
      setCopiedTenantId(true);
      window.setTimeout(() => setCopiedTenantId(false), 1800);
    } catch {
      // ignora erro de clipboard
    }
  };

  const handleCopyPublicUrl = async () => {
    if (!navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(publicMenuAbsoluteUrl);
      setCopiedPublicUrl(true);
      window.setTimeout(() => setCopiedPublicUrl(false), 2000);
    } catch {
      setActionError('Não foi possível copiar o link automaticamente.');
    }
  };

  const handleLogoFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !data || isTerminalState) return;

    setActionError(null);
    setFeedback(null);
    setUploadingLogo(true);
    try {
      validateCatalogImageFile(file);
      const previousUnsavedPath =
        logoPath && logoPath !== baselineSettings?.logo_path ? logoPath : null;

      const uploaded = await uploadBrandingImageViaEdge({
        tenantId: data.identity.tenant_id,
        kind: 'logo',
        file,
      });

      setLogoUrl(uploaded.imageUrl);
      setLogoPath(uploaded.imagePath);
      setStagedUploadPaths((prev) => [...prev, uploaded.imagePath]);
      setFeedback('Logotipo enviado para pré-visualização. Clique em "Salvar Identidade e Apresentação" para aplicar no Cardápio Público.');

      if (previousUnsavedPath) {
        void deleteBrandingImageViaEdge({
          tenantId: data.identity.tenant_id,
          kind: 'logo',
          imagePath: previousUnsavedPath,
        });
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Não foi possível enviar o logotipo.',
      );
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleBannerFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !data || isTerminalState) return;

    setActionError(null);
    setFeedback(null);
    setUploadingBanner(true);
    try {
      validateCatalogImageFile(file);
      const previousUnsavedPath =
        bannerPath && bannerPath !== baselineSettings?.banner_path ? bannerPath : null;

      const uploaded = await uploadBrandingImageViaEdge({
        tenantId: data.identity.tenant_id,
        kind: 'banner',
        file,
      });

      setBannerUrl(uploaded.imageUrl);
      setBannerPath(uploaded.imagePath);
      setStagedUploadPaths((prev) => [...prev, uploaded.imagePath]);
      setFeedback('Banner principal enviado para pré-visualização. Clique em "Salvar Identidade e Apresentação" para publicar.');

      if (previousUnsavedPath) {
        void deleteBrandingImageViaEdge({
          tenantId: data.identity.tenant_id,
          kind: 'banner',
          imagePath: previousUnsavedPath,
        });
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Não foi possível enviar o banner principal.',
      );
    } finally {
      setUploadingBanner(false);
    }
  };

  const handleRemoveStagedOrCurrentLogo = () => {
    if (isTerminalState || !data) return;
    if (logoPath && logoPath !== baselineSettings?.logo_path) {
      void deleteBrandingImageViaEdge({
        tenantId: data.identity.tenant_id,
        kind: 'logo',
        imagePath: logoPath,
      });
    }
    setLogoUrl('');
    setLogoPath('');
    setActionError(null);
    setFeedback('Logotipo removido do rascunho. Salve para aplicar no cardápio.');
  };

  const handleRemoveStagedOrCurrentBanner = () => {
    if (isTerminalState || !data) return;
    if (bannerPath && bannerPath !== baselineSettings?.banner_path) {
      void deleteBrandingImageViaEdge({
        tenantId: data.identity.tenant_id,
        kind: 'banner',
        imagePath: bannerPath,
      });
    }
    setBannerUrl('');
    setBannerPath('');
    setActionError(null);
    setFeedback('Banner principal removido do rascunho. Salve para aplicar no cardápio.');
  };

  const handleSaveBrandingSettings = async () => {
    if (!data || isTerminalState || savingSettings || uploadingLogo || uploadingBanner) return;

    setActionError(null);
    setFeedback(null);

    const validation = validateBrandingSettingsInput(
      {
        store_name: storeName,
        description,
        slug: normalizedSlug || slug,
        is_active: isActive,
        is_open: isOpen,
        logo_url: logoUrl,
        logo_path: logoPath,
        banner_url: bannerUrl,
        banner_path: bannerPath,
        home_sections_order: homeSectionsOrder,
      },
      data.identity.tenant_id,
      baselineSettings ?? undefined,
    );

    if (!validation.valid || !validation.payload) {
      setActionError(validation.errors[0] || 'Verifique os campos antes de salvar.');
      return;
    }

    setSavingSettings(true);
    try {
      const result = await updateStoreImplementationBranding(
        implementationId,
        validation.payload,
      );

      // Limpa arquivos substituídos no Storage somente após gravação confirmada no Supabase
      if (result.previousLogoPath) {
        void deleteBrandingImageViaEdge({
          tenantId: data.identity.tenant_id,
          kind: 'logo',
          imagePath: result.previousLogoPath,
        });
      }
      if (result.previousBannerPath) {
        void deleteBrandingImageViaEdge({
          tenantId: data.identity.tenant_id,
          kind: 'banner',
          imagePath: result.previousBannerPath,
        });
      }

      setStagedUploadPaths((prev) =>
        prev.filter((p) => p !== validation.payload?.logo_path && p !== validation.payload?.banner_path),
      );

      await loadBranding();
      const msg = `Identidade visual e apresentação do cardápio (/cardapio/${result.slug}) salvas com sucesso.`;
      setFeedback(msg);
      await onBrandingChanged(msg);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Não foi possível salvar a identidade visual do estabelecimento.',
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const updatePromoSlotDraft = (
    slot: 1 | 2 | 3,
    patch: Partial<PromoSlotDraft>,
  ) => {
    setPromoSlots((prev) =>
      prev.map((item) => (item.sort_order === slot ? { ...item, ...patch } : item)),
    );
  };

  const handlePromoFileChange = async (
    slot: 1 | 2 | 3,
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !data || isTerminalState) return;

    setActionError(null);
    setFeedback(null);
    setUploadingPromoSlot(slot);
    try {
      validateCatalogImageFile(file);
      const currentSlot = promoSlots.find((s) => s.sort_order === slot);
      const persistedSlot = data.promoBanners.find((b) => b.sort_order === slot);
      const oldStagedPath =
        currentSlot?.image_path && currentSlot.image_path !== persistedSlot?.image_path
          ? currentSlot.image_path
          : null;

      const uploaded = await uploadBrandingImageViaEdge({
        tenantId: data.identity.tenant_id,
        kind: 'banner',
        file,
      });

      updatePromoSlotDraft(slot, {
        image_url: uploaded.imageUrl,
        image_path: uploaded.imagePath,
        is_active: true,
      });
      setStagedUploadPaths((prev) => [...prev, uploaded.imagePath]);
      setFeedback(`Imagem enviada no Banner Promocional ${slot}. Salve o slot para aplicar.`);

      if (oldStagedPath) {
        void deleteBrandingImageViaEdge({
          tenantId: data.identity.tenant_id,
          kind: 'banner',
          imagePath: oldStagedPath,
        });
      }
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : `Não foi possível enviar a imagem do banner promocional ${slot}.`,
      );
    } finally {
      setUploadingPromoSlot(null);
    }
  };

  const handleSavePromoSlot = async (slot: PromoSlotDraft) => {
    if (!data || isTerminalState || savingPromoSlot !== null) return;

    setActionError(null);
    setFeedback(null);

    const validation = validatePromoBannerInput(
      {
        sort_order: slot.sort_order,
        image_url: slot.image_url,
        image_path: slot.image_path,
        is_active: slot.is_active,
        click_action: slot.click_action,
        target_id: slot.target_id || null,
        zoom: slot.zoom,
        position_x: slot.position_x,
        position_y: slot.position_y,
        display_interval_seconds: slot.display_interval_seconds,
      },
      data.identity.tenant_id,
      validTargetSets,
    );

    if (!validation.valid || !validation.payload) {
      setActionError(validation.errors[0] || 'Dados inválidos no banner promocional.');
      return;
    }

    setSavingPromoSlot(slot.sort_order);
    try {
      const res = await upsertStoreImplementationPromoBanner(
        implementationId,
        validation.payload,
      );
      if (res.previousImagePath) {
        void deleteBrandingImageViaEdge({
          tenantId: data.identity.tenant_id,
          kind: 'banner',
          imagePath: res.previousImagePath,
        });
      }
      await loadBranding();
      const msg = `Banner promocional (slot ${slot.sort_order}) salvo no Cardápio Digital.`;
      setFeedback(msg);
      await onBrandingChanged(msg);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : `Falha ao salvar o banner promocional ${slot.sort_order}.`,
      );
    } finally {
      setSavingPromoSlot(null);
    }
  };

  const handleDeletePromoSlot = async (slot: PromoSlotDraft) => {
    if (!data || isTerminalState || deletingPromoSlot !== null) return;
    setActionError(null);
    setFeedback(null);

    if (!slot.id) {
      if (slot.image_path) {
        void deleteBrandingImageViaEdge({
          tenantId: data.identity.tenant_id,
          kind: 'banner',
          imagePath: slot.image_path,
        });
      }
      setPromoSlots((prev) =>
        prev.map((item) =>
          item.sort_order === slot.sort_order
            ? buildEmptyPromoSlot(slot.sort_order)
            : item,
        ),
      );
      return;
    }

    setDeletingPromoSlot(slot.sort_order);
    try {
      const res = await deleteStoreImplementationPromoBanner(implementationId, slot.id);
      if (res.imagePath) {
        void deleteBrandingImageViaEdge({
          tenantId: data.identity.tenant_id,
          kind: 'banner',
          imagePath: res.imagePath,
        });
      }
      await loadBranding();
      const msg = `Banner promocional (slot ${slot.sort_order}) removido.`;
      setFeedback(msg);
      await onBrandingChanged(msg);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : `Falha ao remover banner promocional ${slot.sort_order}.`,
      );
    } finally {
      setDeletingPromoSlot(null);
    }
  };

  const handleUpdateBrandingStatus = async (
    targetStatus: 'configured' | 'pending_review',
  ) => {
    if (!data || isTerminalState || statusSubmitting) return;

    setActionError(null);
    setFeedback(null);

    if (hasUnsavedMainChanges) {
      setActionError(
        'Existem alterações não salvas na identidade visual. Clique em "Salvar Identidade e Apresentação" antes de atualizar o status.',
      );
      return;
    }

    const check = validateBrandingStatusUpdate(targetStatus, reviewNote, completeness);
    if (!check.valid) {
      setActionError(check.error || 'Não foi possível atualizar o status.');
      return;
    }

    setStatusSubmitting(true);
    try {
      const res = await updateStoreImplementationBrandingStatus(
        implementationId,
        targetStatus,
        targetStatus === 'pending_review' ? reviewNote.trim() : '',
      );
      setReviewFormOpen(false);
      await loadBranding();
      const msg =
        res.brandingStatus === 'configured'
          ? 'Identidade visual marcada como configurada para a entrega do cardápio.'
          : 'Pendência de identidade visual registrada na implantação.';
      setFeedback(msg);
      await onBrandingChanged(msg);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Não foi possível atualizar o status de identidade visual.',
      );
    } finally {
      setStatusSubmitting(false);
    }
  };

  const handleCloseModal = () => {
    // Remove uploads temporários que nunca chegaram a ser salvos no banco
    if (data) {
      for (const path of stagedUploadPaths) {
        if (
          path &&
          path !== baselineSettings?.logo_path &&
          path !== baselineSettings?.banner_path &&
          !data.promoBanners.some((b) => b.image_path === path)
        ) {
          const kind = path.includes('/branding/logo/') ? 'logo' : 'banner';
          void deleteBrandingImageViaEdge({
            tenantId: data.identity.tenant_id,
            kind,
            imagePath: path,
          });
        }
      }
    }
    onClose();
  };

  const isPreviewDark = previewTheme === 'dark';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="branding-modal-title"
      data-testid="store-branding-modal"
    >
      <div className="w-full max-w-6xl rounded-2xl border border-slate-200 bg-[#F8FAFC] shadow-2xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 sm:px-5 sm:py-4 bg-white border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 border border-amber-300 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                <Palette className="h-3 w-3 shrink-0" aria-hidden="true" />
                Etapa 06 · Identidade Visual e Cardápio
              </span>
              {data?.identity.business_segment && (
                <SegmentIndicator segment={data.identity.business_segment} />
              )}
              <StatusIndicator
                status={data?.identity.branding_status ?? 'not_started'}
                labelOverride={statusMeta.label}
                toneOverride={statusMeta.tone}
              />
              {data?.identity.implementation_status && (
                <span className="text-[11px] font-mono text-slate-500">
                  Implantação:{' '}
                  {resolveStoreImplementationStatusLabel(
                    data.identity.implementation_status,
                  )}
                </span>
              )}
            </div>
            <h2
              id="branding-modal-title"
              className="text-sm sm:text-lg font-semibold text-slate-900 truncate"
            >
              Identidade Visual e Apresentação —{' '}
              {data?.identity.establishment_name || establishmentName}
            </h2>
            {data?.identity.tenant_id && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                <span className="font-mono truncate max-w-[230px] sm:max-w-none">
                  tenant_id: {data.identity.tenant_id}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyTenantId()}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                >
                  {copiedTenantId ? (
                    <>
                      <Check className="h-2.5 w-2.5 text-emerald-600" />
                      <span>Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-2.5 w-2.5" />
                      <span>Copiar ID</span>
                    </>
                  )}
                </button>
                {data.identity.branding_updated_at && (
                  <span className="font-mono hidden sm:inline">
                    Última alteração: {formatDateTimeBr(data.identity.branding_updated_at)}
                  </span>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleCloseModal}
            aria-label="Fechar modal de identidade visual"
            className="rounded-lg p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {loading ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 space-y-3">
                <div className="h-44 rounded-xl bg-white border border-slate-200 animate-pulse" />
                <div className="h-64 rounded-xl bg-white border border-slate-200 animate-pulse" />
              </div>
              <div className="lg:col-span-5">
                <div className="h-96 rounded-xl bg-white border border-slate-200 animate-pulse" />
              </div>
            </div>
          ) : pendingMigration ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-xs space-y-2">
              <div className="flex items-center gap-2 font-semibold text-amber-900">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                <span>Migration da Etapa 06 aguardando aplicação no Supabase</span>
              </div>
              <p className="text-slate-700 leading-relaxed">
                Aplique a migration{' '}
                <code className="font-mono text-[11px] bg-white px-1.5 py-0.5 rounded border border-amber-200">
                  20261203150000_mgw_admin_store_implementations_stage6_branding.sql
                </code>{' '}
                e publique a Edge Function{' '}
                <code className="font-mono text-[11px] bg-white px-1.5 py-0.5 rounded border border-amber-200">
                  menu-storage
                </code>{' '}
                atualizada para habilitar o gerenciamento da identidade visual no ambiente remoto.
              </p>
            </div>
          ) : loadError || !data ? (
            <div className="rounded-xl border border-rose-300 bg-rose-50 p-5 text-xs space-y-3">
              <p className="font-semibold text-rose-900">
                {loadError || 'Não foi possível carregar os dados da loja.'}
              </p>
              <button
                type="button"
                onClick={() => void loadBranding()}
                className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer"
              >
                Tentar novamente
              </button>
            </div>
          ) : (
            <>
              {isTerminalState && (
                <div className="rounded-xl border border-slate-300 bg-slate-100 px-4 py-3 flex items-center gap-2.5 text-xs text-slate-700">
                  <Lock className="h-4 w-4 text-slate-600 shrink-0" />
                  <span>
                    Esta solicitação de implantação foi encerrada ({resolveStoreImplementationStatusLabel(data.identity.implementation_status)}). A identidade visual está em modo somente leitura.
                  </span>
                </div>
              )}

              {data.identity.branding_status === 'pending_review' &&
                data.identity.branding_review_note && (
                  <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 flex items-start gap-2.5 text-xs text-rose-900">
                    <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Pendência registrada na identidade visual</p>
                      <p className="mt-0.5">{data.identity.branding_review_note}</p>
                    </div>
                  </div>
                )}

              {feedback && (
                <div
                  role="status"
                  className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 flex items-center justify-between gap-2 text-xs text-emerald-900"
                >
                  <span>{feedback}</span>
                  <button
                    type="button"
                    onClick={() => setFeedback(null)}
                    aria-label="Fechar aviso"
                    className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {actionError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 flex items-start justify-between gap-2 text-xs text-rose-900"
                >
                  <span>{actionError}</span>
                  <button
                    type="button"
                    onClick={() => setActionError(null)}
                    aria-label="Fechar erro"
                    className="text-rose-700 hover:text-rose-950 cursor-pointer shrink-0"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* Main 2-column Editor + Live Preview */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Left Column: Real Identity + Presentation Controls */}
                <div className="lg:col-span-7 space-y-4">
                  {/* Section 1: Identidade Visual (Logo & Banner Principal) */}
                  <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                          <ImageIcon className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
                          <span>Identidade do Estabelecimento (Bucket mgw-cardapios)</span>
                        </h3>
                        <p className="text-slate-500 mt-0.5">
                          Grava diretamente em <code className="font-mono text-[11px]">digital_menu_settings</code> com isolamento estrito para o tenant atual.
                        </p>
                      </div>
                      <span className="font-mono text-[10px] text-slate-500 bg-slate-100 px-2 py-0.5 rounded border border-slate-200 shrink-0">
                        tenants/{data.identity.tenant_id.slice(0, 8)}.../branding/
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Logo Card */}
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {BRANDING_ASSET_GUIDANCE.logo.title}
                          </span>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                              logoUrl
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {logoUrl ? 'Enviado' : 'Monograma'}
                          </span>
                        </div>

                        <div className="flex items-center gap-3">
                          <div className="w-20 h-20 rounded-full border-2 border-[#F5B731] bg-slate-900 text-[#F5B731] flex items-center justify-center overflow-hidden shrink-0 shadow-sm">
                            {logoUrl ? (
                              <img
                                src={logoUrl}
                                alt={`Logotipo de ${storeName || establishmentName}`}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span className="text-2xl font-bold">
                                {getStoreMonogram(storeName || establishmentName)}
                              </span>
                            )}
                          </div>
                          <div className="space-y-1 text-[11px] text-slate-600 leading-relaxed min-w-0">
                            <p className="font-medium text-slate-800">
                              {BRANDING_ASSET_GUIDANCE.logo.dimensions}
                            </p>
                            <p>{BRANDING_ASSET_GUIDANCE.logo.formats}</p>
                          </div>
                        </div>

                        <p className="text-[11px] text-slate-500 leading-relaxed">
                          {BRANDING_ASSET_GUIDANCE.logo.hint}
                        </p>

                        <input
                          ref={logoInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(e) => void handleLogoFileChange(e)}
                          className="sr-only"
                          aria-label="Selecionar arquivo de logotipo"
                          data-testid="branding-logo-file-input"
                          disabled={isTerminalState || uploadingLogo}
                        />

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isTerminalState || uploadingLogo}
                            onClick={() => logoInputRef.current?.click()}
                            data-testid="branding-logo-upload-btn"
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5B731] px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 cursor-pointer"
                          >
                            {uploadingLogo ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Upload className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {uploadingLogo
                                ? 'Enviando...'
                                : logoUrl
                                  ? 'Substituir logotipo'
                                  : 'Enviar logotipo'}
                            </span>
                          </button>

                          {logoUrl && !isTerminalState && (
                            <button
                              type="button"
                              onClick={handleRemoveStagedOrCurrentLogo}
                              data-testid="branding-logo-remove-btn"
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Remover</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Main Banner Card */}
                      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {BRANDING_ASSET_GUIDANCE.banner.title}
                          </span>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                              bannerUrl
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {bannerUrl ? 'Configurado' : 'Sem capa'}
                          </span>
                        </div>

                        <div className="w-full h-24 rounded-lg border border-slate-200 bg-slate-900/90 overflow-hidden flex items-center justify-center">
                          {bannerUrl ? (
                            <img
                              src={bannerUrl}
                              alt={`Banner principal de ${storeName || establishmentName}`}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="text-center px-3 text-[11px] text-slate-300">
                              Nenhum banner de capa enviado
                            </div>
                          )}
                        </div>

                        <div className="space-y-1 text-[11px] text-slate-600 leading-relaxed">
                          <p className="font-medium text-slate-800">
                            {BRANDING_ASSET_GUIDANCE.banner.dimensions}
                          </p>
                          <p>{BRANDING_ASSET_GUIDANCE.banner.formats}</p>
                        </div>

                        <input
                          ref={bannerInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(e) => void handleBannerFileChange(e)}
                          className="sr-only"
                          aria-label="Selecionar arquivo de banner principal"
                          data-testid="branding-banner-file-input"
                          disabled={isTerminalState || uploadingBanner}
                        />

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={isTerminalState || uploadingBanner}
                            onClick={() => bannerInputRef.current?.click()}
                            data-testid="branding-banner-upload-btn"
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5B731] px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 cursor-pointer"
                          >
                            {uploadingBanner ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Upload className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {uploadingBanner
                                ? 'Enviando...'
                                : bannerUrl
                                  ? 'Substituir banner'
                                  : 'Enviar banner'}
                            </span>
                          </button>

                          {bannerUrl && !isTerminalState && (
                            <button
                              type="button"
                              onClick={handleRemoveStagedOrCurrentBanner}
                              data-testid="branding-banner-remove-btn"
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Remover</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* Section 2: Apresentacao do Cardapio */}
                  <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                          <Globe className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
                          <span>Apresentação do Cardápio Público</span>
                        </h3>
                        <p className="text-slate-500 mt-0.5">
                          Define nome, descrição de vitrine, slug público, status e ordem real das seções no Cardápio Digital.
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="branding-store-name"
                          className="block font-medium text-slate-700 mb-1"
                        >
                          Nome público da loja no cardápio *
                        </label>
                        <input
                          id="branding-store-name"
                          type="text"
                          value={storeName}
                          disabled={isTerminalState}
                          onChange={(e) => setStoreName(e.target.value)}
                          maxLength={120}
                          placeholder="Ex.: Hamburgueria Central"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label
                            htmlFor="branding-slug"
                            className="font-medium text-slate-700"
                          >
                            Link público (/cardapio/slug) *
                          </label>
                          {!isTerminalState && (
                            <button
                              type="button"
                              onClick={() =>
                                setSlug(sanitizeMenuSlug(storeName, data.identity.tenant_slug))
                              }
                              className="text-[11px] font-medium text-amber-700 hover:underline cursor-pointer"
                            >
                              Gerar pelo nome
                            </button>
                          )}
                        </div>
                        <input
                          id="branding-slug"
                          type="text"
                          value={slug}
                          disabled={isTerminalState}
                          onChange={(e) =>
                            setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))
                          }
                          maxLength={63}
                          placeholder="minha-loja"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 disabled:bg-slate-100"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label
                          htmlFor="branding-description"
                          className="font-medium text-slate-700"
                        >
                          Descrição curta de apresentação
                        </label>
                        <span className="font-mono text-[10px] text-slate-400">
                          {description.length}/500
                        </span>
                      </div>
                      <textarea
                        id="branding-description"
                        rows={2}
                        value={description}
                        disabled={isTerminalState}
                        onChange={(e) => setDescription(e.target.value)}
                        maxLength={500}
                        placeholder="Ex.: Lanches artesanais na brasa, bebidas geladas e entrega rápida na sua região."
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100"
                      />
                    </div>

                    {/* Link Preview + Publication Toggles */}
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[11px] font-medium text-slate-600">
                            Endereço público do cardápio
                          </p>
                          <p
                            className="font-mono text-xs font-semibold text-slate-900 truncate"
                            data-testid="branding-public-url"
                          >
                            {publicMenuAbsoluteUrl}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleCopyPublicUrl()}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            {copiedPublicUrl ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-600" />
                                <span>Copiado</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                <span>Copiar link</span>
                              </>
                            )}
                          </button>
                          {publicMenuAbsoluteUrl.startsWith('http') && (
                            <a
                              href={publicMenuAbsoluteUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span>Abrir</span>
                            </a>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                        <label className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 cursor-pointer">
                          <div>
                            <span className="block font-semibold text-slate-900">
                              Cardápio publicado
                            </span>
                            <span className="block text-[11px] text-slate-500">
                              Disponível no link público para clientes
                            </span>
                          </div>
                          <input
                            type="checkbox"
                            checked={isActive}
                            disabled={isTerminalState}
                            onChange={(e) => setIsActive(e.target.checked)}
                            data-testid="branding-is-active-toggle"
                            className="h-4 w-4 accent-[#F5B731]"
                          />
                        </label>

                        <label className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 cursor-pointer">
                          <div>
                            <span className="block font-semibold text-slate-900">
                              Loja aberta agora
                            </span>
                            <span className="block text-[11px] text-slate-500">
                              Exibe selo &quot;Aberto para pedidos&quot;
                            </span>
                          </div>
                          <input
                            type="checkbox"
                            checked={isOpen}
                            disabled={isTerminalState}
                            onChange={(e) => setIsOpen(e.target.checked)}
                            data-testid="branding-is-open-toggle"
                            className="h-4 w-4 accent-[#F5B731]"
                          />
                        </label>
                      </div>
                    </div>

                    {/* Home Sections Order */}
                    <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <ListOrdered className="h-4 w-4 text-amber-600" aria-hidden="true" />
                          <span className="font-semibold text-slate-900">
                            Ordem das Seções na Página Inicial
                          </span>
                        </div>
                        {!isDefaultSectionsOrder && !isTerminalState && (
                          <button
                            type="button"
                            onClick={() =>
                              setHomeSectionsOrder([...DEFAULT_DIGITAL_MENU_HOME_SECTIONS_ORDER])
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 hover:underline cursor-pointer"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Restaurar padrão</span>
                          </button>
                        )}
                      </div>

                      <div className="space-y-1.5" data-testid="branding-home-sections-list">
                        {homeSectionsOrder.map((key, index) => {
                          const meta = DIGITAL_MENU_HOME_SECTION_META[key];
                          return (
                            <div
                              key={key}
                              data-testid={`home-section-row-${key}`}
                              className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900 truncate">
                                  {index + 1}. {meta.title}
                                </p>
                                <p className="text-[11px] text-slate-500 truncate">
                                  {meta.description}
                                </p>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  disabled={isTerminalState || index === 0}
                                  onClick={() =>
                                    setHomeSectionsOrder((prev) =>
                                      moveDigitalMenuHomeSection(prev, key, 'up'),
                                    )
                                  }
                                  aria-label={`Mover ${meta.shortLabel} para cima`}
                                  data-testid={`section-move-up-${key}`}
                                  className="rounded border border-slate-200 bg-slate-50 p-1 text-slate-700 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                                >
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={
                                    isTerminalState || index === homeSectionsOrder.length - 1
                                  }
                                  onClick={() =>
                                    setHomeSectionsOrder((prev) =>
                                      moveDigitalMenuHomeSection(prev, key, 'down'),
                                    )
                                  }
                                  aria-label={`Mover ${meta.shortLabel} para baixo`}
                                  data-testid={`section-move-down-${key}`}
                                  className="rounded border border-slate-200 bg-slate-50 p-1 text-slate-700 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                                >
                                  <ArrowDown className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Theme note grounded in real system capabilities */}
                    <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2.5 flex items-start gap-2 text-[11px] text-amber-900">
                      <Sparkles className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        O Cardápio Público utiliza a identidade visual padrão MGW (Dourado{' '}
                        <code className="font-mono">#F5B900</code>) com alternância nativa entre{' '}
                        <strong>Modo Claro e Modo Escuro</strong> para o cliente visitante. Use o seletor ao lado para pré-visualizar ambos os modos.
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-1">
                      <span className="text-[11px] text-slate-500">
                        {hasUnsavedMainChanges
                          ? 'Alterações pendentes de salvamento.'
                          : 'Sincronizado com o cadastro real do estabelecimento.'}
                      </span>
                      <button
                        type="button"
                        disabled={
                          isTerminalState ||
                          savingSettings ||
                          uploadingLogo ||
                          uploadingBanner
                        }
                        onClick={() => void handleSaveBrandingSettings()}
                        data-testid="save-branding-settings-btn"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5B731] px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        {savingSettings ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {savingSettings
                            ? 'Salvando...'
                            : 'Salvar Identidade e Apresentação'}
                        </span>
                      </button>
                    </div>
                  </section>

                  {/* Section 3: Banners Promocionais (Carrossel até 3 slots) */}
                  <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Banners Promocionais do Carrossel (Opcional · até 3 slots)
                      </h3>
                      <p className="text-slate-500 mt-0.5">
                        {BRANDING_ASSET_GUIDANCE.promoBanner.hint}
                      </p>
                    </div>

                    <div className="space-y-3">
                      {promoSlots.map((slot) => {
                        const isUploading = uploadingPromoSlot === slot.sort_order;
                        const isSaving = savingPromoSlot === slot.sort_order;
                        const isDeleting = deletingPromoSlot === slot.sort_order;
                        const inputId = `promo-banner-file-${slot.sort_order}`;

                        return (
                          <div
                            key={slot.sort_order}
                            data-testid={`promo-banner-slot-${slot.sort_order}`}
                            className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-slate-900">
                                  Slot {slot.sort_order}
                                </span>
                                <span
                                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                    slot.is_active && slot.image_url
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : slot.image_url
                                        ? 'bg-amber-100 text-amber-800'
                                        : 'bg-slate-200 text-slate-600'
                                  }`}
                                >
                                  {slot.is_active && slot.image_url
                                    ? 'Ativo no carrossel'
                                    : slot.image_url
                                      ? 'Inativo'
                                      : 'Vazio'}
                                </span>
                              </div>

                              <div className="flex items-center gap-2">
                                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={slot.is_active}
                                    disabled={isTerminalState || !slot.image_url}
                                    onChange={(e) =>
                                      updatePromoSlotDraft(slot.sort_order, {
                                        is_active: e.target.checked,
                                      })
                                    }
                                    className="h-3.5 w-3.5 accent-[#F5B731]"
                                  />
                                  <span>Ativo</span>
                                </label>
                                {(slot.id || slot.image_url) && !isTerminalState && (
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={() => void handleDeletePromoSlot(slot)}
                                    className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 cursor-pointer"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    <span>{isDeleting ? 'Removendo...' : 'Remover'}</span>
                                  </button>
                                )}
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                              <div className="sm:col-span-5 space-y-2">
                                <div className="w-full aspect-[18/7] rounded-lg border border-slate-200 bg-slate-900 overflow-hidden flex items-center justify-center">
                                  {slot.image_url ? (
                                    <img
                                      src={slot.image_url}
                                      alt={`Banner promocional ${slot.sort_order}`}
                                      className="w-full h-full object-cover"
                                      style={{
                                        objectPosition: `${slot.position_x}% ${slot.position_y}%`,
                                        transform: `scale(${slot.zoom})`,
                                      }}
                                    />
                                  ) : (
                                    <span className="text-[11px] text-slate-300 px-2 text-center">
                                      1440 × 560 px · JPG/PNG/WebP
                                    </span>
                                  )}
                                </div>

                                <input
                                  id={inputId}
                                  type="file"
                                  accept="image/jpeg,image/png,image/webp"
                                  onChange={(e) =>
                                    void handlePromoFileChange(slot.sort_order, e)
                                  }
                                  disabled={isTerminalState || isUploading}
                                  className="sr-only"
                                />
                                <label
                                  htmlFor={inputId}
                                  className={`w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 ${
                                    isTerminalState || isUploading
                                      ? 'opacity-50 pointer-events-none'
                                      : 'cursor-pointer'
                                  }`}
                                >
                                  {isUploading ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Upload className="h-3 w-3" />
                                  )}
                                  <span>
                                    {isUploading
                                      ? 'Enviando...'
                                      : slot.image_url
                                        ? 'Trocar imagem'
                                        : 'Enviar imagem'}
                                  </span>
                                </label>
                              </div>

                              <div className="sm:col-span-7 space-y-2">
                                <div className="grid grid-cols-2 gap-2">
                                  <div>
                                    <label className="block text-[11px] font-medium text-slate-700 mb-0.5">
                                      Ação ao clicar
                                    </label>
                                    <select
                                      value={slot.click_action}
                                      disabled={isTerminalState}
                                      onChange={(e) =>
                                        updatePromoSlotDraft(slot.sort_order, {
                                          click_action: e.target
                                            .value as PromoBannerClickAction,
                                          target_id: '',
                                        })
                                      }
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] text-slate-900"
                                    >
                                      <option value="none">Rolar para ofertas</option>
                                      <option value="product">Abrir produto</option>
                                      <option value="combo">Abrir combo</option>
                                    </select>
                                  </div>

                                  <div>
                                    <label className="block text-[11px] font-medium text-slate-700 mb-0.5">
                                      Tempo de troca
                                    </label>
                                    <select
                                      value={slot.display_interval_seconds}
                                      disabled={isTerminalState}
                                      onChange={(e) =>
                                        updatePromoSlotDraft(slot.sort_order, {
                                          display_interval_seconds: Number(
                                            e.target.value,
                                          ) as 5 | 7 | 10 | 15,
                                        })
                                      }
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] text-slate-900"
                                    >
                                      {PROMO_BANNER_INTERVALS.map((sec) => (
                                        <option key={sec} value={sec}>
                                          {sec} segundos
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                </div>

                                {slot.click_action !== 'none' && (
                                  <div>
                                    <label className="block text-[11px] font-medium text-slate-700 mb-0.5">
                                      {slot.click_action === 'product'
                                        ? 'Produto vinculado'
                                        : 'Combo vinculado'}
                                    </label>
                                    <select
                                      value={slot.target_id}
                                      disabled={isTerminalState}
                                      onChange={(e) =>
                                        updatePromoSlotDraft(slot.sort_order, {
                                          target_id: e.target.value,
                                        })
                                      }
                                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-[11px] text-slate-900"
                                    >
                                      <option value="">Selecione...</option>
                                      {slot.click_action === 'product'
                                        ? data.catalogSummary.products.map((prod) => (
                                            <option key={prod.id} value={prod.id}>
                                              {prod.name} ({formatCurrencyBRL(prod.unit_price)})
                                              {!prod.active ? ' [Inativo]' : ''}
                                            </option>
                                          ))
                                        : data.catalogSummary.combos.map((combo) => (
                                            <option key={combo.id} value={combo.id}>
                                              {combo.name} ({formatCurrencyBRL(combo.sale_price)})
                                              {!combo.active ? ' [Inativo]' : ''}
                                            </option>
                                          ))}
                                    </select>
                                  </div>
                                )}

                                <div className="grid grid-cols-3 gap-2 text-[10px] text-slate-600">
                                  <label className="block">
                                    Zoom ({slot.zoom.toFixed(2)}x)
                                    <input
                                      type="range"
                                      min={1}
                                      max={2.5}
                                      step={0.05}
                                      value={slot.zoom}
                                      disabled={isTerminalState || !slot.image_url}
                                      onChange={(e) =>
                                        updatePromoSlotDraft(slot.sort_order, {
                                          zoom: Number(e.target.value),
                                        })
                                      }
                                      className="w-full accent-[#F5B731]"
                                    />
                                  </label>
                                  <label className="block">
                                    Posição X ({Math.round(slot.position_x)}%)
                                    <input
                                      type="range"
                                      min={0}
                                      max={100}
                                      step={1}
                                      value={slot.position_x}
                                      disabled={isTerminalState || !slot.image_url}
                                      onChange={(e) =>
                                        updatePromoSlotDraft(slot.sort_order, {
                                          position_x: Number(e.target.value),
                                        })
                                      }
                                      className="w-full accent-[#F5B731]"
                                    />
                                  </label>
                                  <label className="block">
                                    Posição Y ({Math.round(slot.position_y)}%)
                                    <input
                                      type="range"
                                      min={0}
                                      max={100}
                                      step={1}
                                      value={slot.position_y}
                                      disabled={isTerminalState || !slot.image_url}
                                      onChange={(e) =>
                                        updatePromoSlotDraft(slot.sort_order, {
                                          position_y: Number(e.target.value),
                                        })
                                      }
                                      className="w-full accent-[#F5B731]"
                                    />
                                  </label>
                                </div>

                                <div className="flex justify-end">
                                  <button
                                    type="button"
                                    disabled={
                                      isTerminalState || isSaving || !slot.image_url
                                    }
                                    onClick={() => void handleSavePromoSlot(slot)}
                                    data-testid={`save-promo-slot-${slot.sort_order}`}
                                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-45 cursor-pointer"
                                  >
                                    <Save className="h-3 w-3" />
                                    <span>
                                      {isSaving
                                        ? 'Salvando...'
                                        : `Salvar slot ${slot.sort_order}`}
                                    </span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                </div>

                {/* Right Column: Sticky Live Preview matching PublicMenuView */}
                <div className="lg:col-span-5 lg:sticky lg:top-0 space-y-3">
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Eye className="h-4 w-4 text-amber-600" aria-hidden="true" />
                        <h3 className="text-xs font-semibold text-slate-900">
                          Pré-visualização do Cardápio Público
                        </h3>
                      </div>

                      <div
                        role="group"
                        aria-label="Alternar tema da pré-visualização"
                        className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px]"
                      >
                        <button
                          type="button"
                          onClick={() => setPreviewTheme('light')}
                          data-testid="branding-preview-light-btn"
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium cursor-pointer transition-colors ${
                            !isPreviewDark
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Sun className="h-3 w-3 text-amber-600" />
                          <span>Claro</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewTheme('dark')}
                          data-testid="branding-preview-dark-btn"
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium cursor-pointer transition-colors ${
                            isPreviewDark
                              ? 'bg-slate-900 text-[#F5B900] shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Moon className="h-3 w-3" />
                          <span>Escuro</span>
                        </button>
                      </div>
                    </div>

                    {/* Simulated PublicMenuView Shell */}
                    <div
                      data-testid="branding-live-preview"
                      data-preview-theme={previewTheme}
                      className={`rounded-2xl border overflow-hidden transition-colors duration-200 ${
                        isPreviewDark
                          ? 'bg-[#0A0C10] border-[#242936] text-[#F3F4F6]'
                          : 'bg-[#F5F6FA] border-[#DCE1EC] text-[#111827]'
                      }`}
                    >
                      <div className="p-3.5 space-y-2.5">
                        {/* Header Logo + Name + Open Status */}
                        <div className="flex items-start gap-2.5">
                          <div
                            className={`w-12 h-12 rounded-full overflow-hidden border-2 border-[#F5B900] flex items-center justify-center font-bold text-lg shrink-0 ${
                              isPreviewDark
                                ? 'bg-[#0D1017] text-[#F5B900]'
                                : 'bg-[#FFFDF5] text-[#111827]'
                            }`}
                          >
                            {logoUrl ? (
                              <img
                                src={logoUrl}
                                alt={`Prévia do logo de ${storeName || establishmentName}`}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <span>{getStoreMonogram(storeName || establishmentName)}</span>
                            )}
                          </div>

                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-start justify-between gap-1.5">
                              <p className="text-sm font-extrabold tracking-tight truncate">
                                {storeName || establishmentName}
                              </p>
                              <span
                                className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${
                                  isActive
                                    ? isPreviewDark
                                      ? 'bg-[#22C55E]/15 text-[#4ADE80]'
                                      : 'bg-[#E7F8EE] text-[#15803D]'
                                    : isPreviewDark
                                      ? 'bg-amber-500/15 text-amber-300'
                                      : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {isActive ? 'Publicado' : 'Rascunho'}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                              <span
                                className={`w-2 h-2 rounded-full ${
                                  isOpen ? 'bg-[#22C55E]' : 'bg-[#EF4444]'
                                }`}
                              />
                              <span
                                className={
                                  isOpen
                                    ? isPreviewDark
                                      ? 'text-[#4ADE80]'
                                      : 'text-[#15803D]'
                                    : isPreviewDark
                                      ? 'text-[#F87171]'
                                      : 'text-[#B91C1C]'
                                }
                              >
                                {isOpen ? 'Aberto para pedidos' : 'Fechado no momento'}
                              </span>
                            </div>

                            {description.trim() && (
                              <p
                                className={`text-[11px] line-clamp-2 leading-snug ${
                                  isPreviewDark ? 'text-[#9CA3AF]' : 'text-[#64748B]'
                                }`}
                              >
                                {description.trim()}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Share & Info Buttons */}
                        <div className="grid grid-cols-2 gap-2">
                          <div
                            className={`rounded-full py-1.5 px-2.5 text-[11px] font-bold flex items-center justify-center gap-1.5 border ${
                              isPreviewDark
                                ? 'bg-[#181B24] border-[#272D3B] text-[#F3F4F6]'
                                : 'bg-[#ECEEF4] border-[#E2E6F0] text-[#111827]'
                            }`}
                          >
                            <Share2 className="h-3 w-3 text-[#F5B900]" />
                            <span>Compartilhar</span>
                          </div>
                          <div
                            className={`rounded-full py-1.5 px-2.5 text-[11px] font-bold flex items-center justify-center gap-1.5 border ${
                              isPreviewDark
                                ? 'bg-[#181B24] border-[#272D3B] text-[#F3F4F6]'
                                : 'bg-[#ECEEF4] border-[#E2E6F0] text-[#111827]'
                            }`}
                          >
                            <Info className="h-3 w-3 text-[#F5B900]" />
                            <span>Informações</span>
                          </div>
                        </div>

                        {/* 3-col Store Info Strip */}
                        <div
                          className={`rounded-xl border grid grid-cols-3 divide-x text-[10px] ${
                            isPreviewDark
                              ? 'bg-[#14171F] border-[#242936] divide-[#242936]'
                              : 'bg-white border-[#E6E9F2] divide-[#E6E9F2]'
                          }`}
                        >
                          <div className="px-2 py-1.5 flex items-center gap-1.5 min-w-0">
                            <Bike className="h-3.5 w-3.5 text-[#F5B900] shrink-0" />
                            <div className="min-w-0">
                              <p
                                className={`truncate leading-none ${
                                  isPreviewDark ? 'text-[#9CA3AF]' : 'text-[#64748B]'
                                }`}
                              >
                                Entrega
                              </p>
                              <p className="font-bold truncate mt-0.5">
                                {!data.settings.accepts_delivery
                                  ? 'Retirada'
                                  : data.settings.delivery_fee <= 0
                                    ? 'Grátis'
                                    : formatCurrencyBRL(data.settings.delivery_fee)}
                              </p>
                            </div>
                          </div>

                          <div className="px-2 py-1.5 flex items-center gap-1.5 min-w-0">
                            <Gift className="h-3.5 w-3.5 text-[#F5B900] shrink-0" />
                            <div className="min-w-0">
                              <p
                                className={`truncate leading-none ${
                                  isPreviewDark ? 'text-[#9CA3AF]' : 'text-[#64748B]'
                                }`}
                              >
                                {data.settings.minimum_order_amount > 0
                                  ? 'Pedido mín.'
                                  : 'Modalidade'}
                              </p>
                              <p className="font-bold truncate mt-0.5">
                                {data.settings.minimum_order_amount > 0
                                  ? formatCurrencyBRL(data.settings.minimum_order_amount)
                                  : data.settings.accepts_delivery && data.settings.accepts_pickup
                                    ? 'Entrega/Retirada'
                                    : 'Delivery'}
                              </p>
                            </div>
                          </div>

                          <div className="px-2 py-1.5 flex items-center justify-between gap-1 min-w-0">
                            <div className="flex items-center gap-1 min-w-0">
                              <MapPin className="h-3.5 w-3.5 text-[#F5B900] shrink-0" />
                              <p className="font-semibold truncate">
                                {data.settings.address ||
                                  data.settings.opening_hours ||
                                  storeName ||
                                  establishmentName}
                              </p>
                            </div>
                            <ChevronRight className="h-3 w-3 text-[#F5B900] shrink-0" />
                          </div>
                        </div>

                        {/* Hero / Promo Banner Preview */}
                        {previewBannerSource ? (
                          <div className="space-y-1">
                            <div className="w-full aspect-[18/7] rounded-xl overflow-hidden border border-[#F5B900]/30 relative">
                              <img
                                src={previewBannerSource.imageUrl}
                                alt="Pré-visualização do banner no cardápio"
                                className="w-full h-full object-cover"
                                style={{
                                  objectPosition: `${previewBannerSource.positionX}% ${previewBannerSource.positionY}%`,
                                  transform: `scale(${previewBannerSource.zoom})`,
                                }}
                              />
                              <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-medium text-white">
                                {previewBannerSource.kind === 'promo'
                                  ? `Banner Promocional ${previewBannerSource.slot}`
                                  : 'Banner Principal'}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <div
                            className={`rounded-xl border border-dashed px-3 py-4 text-center text-[11px] ${
                              isPreviewDark
                                ? 'border-[#2C3344] bg-[#10131A] text-[#9CA3AF]'
                                : 'border-[#CBD5E1] bg-white text-[#64748B]'
                            }`}
                          >
                            Envie o Banner Principal ou ative um Banner Promocional para exibir a faixa visual nesta posição.
                          </div>
                        )}

                        {/* Ordered Home Sections Preview */}
                        <div className="space-y-1.5 pt-1">
                          <p
                            className={`text-[10px] font-semibold uppercase tracking-wide ${
                              isPreviewDark ? 'text-[#9CA3AF]' : 'text-[#64748B]'
                            }`}
                          >
                            Ordem das seções exibida ao cliente
                          </p>
                          <div className="space-y-1" data-testid="branding-preview-sections">
                            {homeSectionsOrder.map((key, idx) => (
                              <div
                                key={key}
                                className={`rounded-lg border px-2.5 py-1.5 flex items-center justify-between text-[11px] ${
                                  isPreviewDark
                                    ? 'bg-[#14171F] border-[#242936]'
                                    : 'bg-white border-[#E6E9F2]'
                                }`}
                              >
                                <span className="font-semibold">
                                  {idx + 1}. {DIGITAL_MENU_HOME_SECTION_META[key].shortLabel}
                                </span>
                                <span
                                  className={`text-[10px] ${
                                    isPreviewDark ? 'text-[#F5B900]' : 'text-[#9E6B00]'
                                  }`}
                                >
                                  {key === 'products'
                                    ? `${data.catalogSummary.activeProductsCount} produto(s)`
                                    : key === 'combos'
                                      ? `${data.catalogSummary.activeCombosCount} combo(s)`
                                      : key === 'best_sellers'
                                        ? 'Destaques'
                                        : 'Histórico'}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Readiness checklist */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-[11px]">
                      <p className="font-semibold text-slate-900">
                        Checklist da Identidade Visual
                      </p>
                      <ul className="space-y-1 text-slate-700">
                        <li className="flex items-center gap-1.5">
                          <CheckCircle2
                            className={`h-3.5 w-3.5 ${
                              completeness.hasLogo ? 'text-emerald-600' : 'text-slate-300'
                            }`}
                          />
                          <span>Logotipo configurado</span>
                        </li>
                        <li className="flex items-center gap-1.5">
                          <CheckCircle2
                            className={`h-3.5 w-3.5 ${
                              completeness.hasAnyBanner
                                ? 'text-emerald-600'
                                : 'text-slate-300'
                            }`}
                          />
                          <span>Banner principal ou banner promocional ativo</span>
                        </li>
                        <li className="flex items-center gap-1.5">
                          <CheckCircle2
                            className={`h-3.5 w-3.5 ${
                              completeness.hasPresentation
                                ? 'text-emerald-600'
                                : 'text-slate-300'
                            }`}
                          />
                          <span>Nome público e slug válido (/cardapio/{normalizedSlug || 'loja'})</span>
                        </li>
                      </ul>
                    </div>
                  </div>
                </div>
              </div>

              {/* Pending review form (when opened) */}
              {reviewFormOpen && !isTerminalState && (
                <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-rose-900">
                      Registrar pendência de material ou revisão visual
                    </span>
                    <button
                      type="button"
                      onClick={() => setReviewFormOpen(false)}
                      className="text-rose-700 hover:underline cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder="Ex.: Aguardando envio de logotipo em alta resolução pelo cliente..."
                    className="w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs text-slate-900"
                    data-testid="branding-review-note-input"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={statusSubmitting}
                      onClick={() => void handleUpdateBrandingStatus('pending_review')}
                      data-testid="confirm-branding-pending-review-btn"
                      className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                    >
                      {statusSubmitting ? 'Registrando...' : 'Confirmar pendência'}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 sm:px-5 sm:py-3.5 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {!loading && !pendingMigration && data && !isTerminalState && (
              <>
                <button
                  type="button"
                  disabled={statusSubmitting}
                  onClick={() => void handleUpdateBrandingStatus('configured')}
                  data-testid="mark-branding-configured-btn"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 sm:px-3 py-1.5 font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                  <span>Confirmar identidade concluída</span>
                </button>
                <button
                  type="button"
                  disabled={statusSubmitting}
                  onClick={() => setReviewFormOpen((v) => !v)}
                  data-testid="toggle-branding-pending-review-btn"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-2.5 sm:px-3 py-1.5 font-semibold text-rose-800 hover:bg-rose-50 disabled:opacity-50 cursor-pointer"
                >
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                  <span>Aguardando material</span>
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={handleCloseModal}
            className="rounded-lg border border-slate-300 bg-white px-3.5 sm:px-4 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
