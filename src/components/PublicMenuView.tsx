import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Bike,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Crown,
  CupSoda,
  Flame,
  Gift,
  Hamburger,
  Info,
  MapPin,
  Menu,
  MessageCircle,
  Minus,
  Moon,
  Package,
  Phone,
  Plus,
  PlusCircle,
  RefreshCw,
  Repeat2,
  Search,
  TrendingUp,
  Share2,
  ShieldAlert,
  ShoppingBag,
  ShoppingCart,
  Store,
  Sun,
  ThumbsUp,
  Truck,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { MenuThemeToggle } from './MenuThemeToggle';
import { PublicMenuCartFlow, type CheckoutStep } from './PublicMenuCartFlow';
import { PWAInstallButton } from './PWAInstallButton';
import { PublicMenuPromoCarousel } from './DigitalMenuPromoBanners';
import {
  createPublicOnlineOrder,
  fetchPublicDigitalMenu,
  fetchPublicMenuMerchandising,
  fetchPublicOrderByToken,
} from '../services/dataService';
import { resolvePublicStoreSegmentConfig } from '../services/segmentEngine';
import type {
  OnlineOrderCartItem,
  OnlineOrderFulfillment,
  OnlineOrderPaymentMethod,
  ProductCategory,
  PublicCatalogCombo,
  PublicCatalogProduct,
  PublicDigitalMenuPayload,
  PublicMenuMerchandisingPayload,
} from '../types/finance';
import { formatCurrencyBRL } from '../utils/finance';
import { createAdegaSaleIdempotencyKey } from '../utils/adegaSales';
import { formatStockQty, roundQty } from '../utils/inventory';
import {
  getPublicServedNeighborhoodOptions,
  resolveDeliveryCoverageAndFee,
} from '../utils/deliveryRegions';
import {
  getMenuThemeTokens,
  type MenuThemeMode,
  useMenuTheme,
} from '../utils/menuTheme';
import {
  buildWhatsappUrl,
  computeCartSummary,
  formatOrderNumber,
  ORDER_STATUS_LABELS,
  validateCheckoutPayload,
} from '../utils/onlineOrders';
import {
  readActiveTrackedOrders,
  reconcileActiveTrackedOrders,
  type StoredTrackedOrder,
  upsertTrackedOrder,
} from '../utils/orderTrackingRecovery';
import {
  buildAgeConfirmedStorageKey,
  buildCartLineKey,
  buildCartStorageKey,
  buildCustomerHistoryTokenStorageKey,
  parseStoredCustomerHistoryToken,
  buildPublicProductSaleOptions,
  type ComboPromoBadge,
  composeDeliveryAddressLine,
  composeDeliveryReferenceLine,
  computeCashChangeAmount,
  computeComboSavings,
  computeMenuCategoryCounts,
  CUSTOMER_PROFILE_STORAGE_KEY,
  formatCategorySectionTitle,
  formatCategoryTabLabel,
  formatComboComposition,
  formatPhoneMaskBR,
  formatProductVolumeBadge,
  getAdegaProductStockPresentation,
  getStoreMonogram,
  groupProductsByCategory,
  isBeverageCategory,
  matchesAdegaComboSearch,
  matchesAdegaProductSearch,
  normalizeDigitalMenuHomeSectionsOrder,
  parseStoredCart,
  parseStoredCustomerProfile,
  type PublicProductSaleOption,
  resolveComboPromoBadges,
  serializeStoredCart,
  serializeStoredCustomerProfile,
  shouldShowComboComposition,
  splitComboTitleHighlight,
  splitLegacyDeliveryAddress,
  validateCustomerIdentificationStep,
} from '../utils/menuPresentation';

interface PublicMenuViewProps {
  slug?: string;
  onOrderCreated: (trackingToken: string) => void;
  initialPayload?: PublicDigitalMenuPayload | null;
  initialActiveOrders?: StoredTrackedOrder[];
  initialTheme?: MenuThemeMode;
  initialMerchandising?: PublicMenuMerchandisingPayload;
}

type MenuCategoryFilter = 'all' | 'combos' | string;

type InspectItemState =
  | { kind: 'combo'; combo: PublicCatalogCombo }
  | { kind: 'product'; product: PublicCatalogProduct }
  | null;

function CategoryGlyph({
  category,
  className = 'w-5 h-5 text-[#F5B900]',
}: {
  category: ProductCategory | 'combo' | 'all';
  className?: string;
}) {
  if (category === 'combo') return <Crown className={className} />;
  if (category === 'all') return <Hamburger className={className} />;
  if (isBeverageCategory(category)) return <CupSoda className={className} />;
  const normalized = category
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (
    normalized === 'lanche' ||
    normalized === 'lanches' ||
    normalized.includes('burger') ||
    normalized.includes('hamburguer')
  ) {
    return <Hamburger className={className} />;
  }
  if (normalized === 'adicional' || normalized.includes('adicional')) {
    return <PlusCircle className={className} />;
  }
  if (normalized === 'outro' || normalized === 'outros') {
    return <Package className={className} />;
  }
  return <UtensilsCrossed className={className} />;
}

function ComboPromoBadgePill({ badge }: { badge: ComboPromoBadge }) {
  const Icon =
    badge.kind === 'most_ordered'
      ? Flame
      : badge.kind === 'best_value'
        ? ThumbsUp
        : Users;

  return (
    <span className="pointer-events-none absolute top-1.5 left-1.5 z-10 max-w-[calc(100%-12px)] inline-flex items-center gap-1 rounded-full bg-[#F5B900] text-[#111827] px-2 py-0.5 shadow-[0_3px_10px_rgba(0,0,0,0.35)]">
      <Icon className="w-3 h-3 stroke-[2.5] shrink-0" aria-hidden="true" />
      <span className="text-[9.5px] font-extrabold tracking-tight uppercase truncate leading-tight">
        {badge.line1} {badge.line2}
      </span>
    </span>
  );
}

export function PublicMenuView({
  slug,
  onOrderCreated,
  initialPayload,
  initialActiveOrders,
  initialTheme,
  initialMerchandising,
}: PublicMenuViewProps) {
  const { theme, isDark, toggleTheme } = useMenuTheme(initialTheme);
  const tokens = useMemo(() => getMenuThemeTokens(theme), [theme]);

  const initialStoredProfile = useMemo(() => {
    if (typeof window === 'undefined') return null;
    try {
      return parseStoredCustomerProfile(
        window.localStorage.getItem(CUSTOMER_PROFILE_STORAGE_KEY),
      );
    } catch {
      return null;
    }
  }, []);

  const legacyAddressSplit = useMemo(
    () => splitLegacyDeliveryAddress(initialStoredProfile?.deliveryAddress ?? ''),
    [initialStoredProfile],
  );

  const [payload, setPayload] = useState<PublicDigitalMenuPayload | null>(initialPayload ?? null);
  const [merchandising, setMerchandising] = useState<PublicMenuMerchandisingPayload>(
    () => initialMerchandising ?? { customerItems: [], bestSellers: [] },
  );
  const [historyToken, setHistoryToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      return parseStoredCustomerHistoryToken(window.localStorage.getItem(buildCustomerHistoryTokenStorageKey(slug || 'default')));
    } catch { return null; }
  });
  const [loading, setLoading] = useState(initialPayload === undefined);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTrackedOrders, setActiveTrackedOrders] = useState<StoredTrackedOrder[]>(
    initialActiveOrders ?? [],
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] =
    useState<MenuCategoryFilter>('all');

  const [cart, setCart] = useState<OnlineOrderCartItem[]>([]);
  const restoredCartSlugRef = useRef<string | null>(null);

  const [fulfillmentType, setFulfillmentType] =
    useState<OnlineOrderFulfillment>(
      initialStoredProfile?.fulfillmentType ?? 'delivery',
    );
  const [customerName, setCustomerName] = useState(
    initialStoredProfile?.customerName ?? '',
  );
  const [customerPhone, setCustomerPhone] = useState(
    initialStoredProfile?.customerPhone ?? '',
  );
  const [deliveryAddress, setDeliveryAddress] = useState(
    initialStoredProfile?.deliveryAddress ?? '',
  );
  const [deliveryStreet, setDeliveryStreet] = useState(
    initialStoredProfile?.deliveryStreet ?? legacyAddressSplit.street,
  );
  const [deliveryNumber, setDeliveryNumber] = useState(
    initialStoredProfile?.deliveryNumber ?? legacyAddressSplit.number,
  );
  const [hasNoNumber, setHasNoNumber] = useState(
    initialStoredProfile?.hasNoNumber ?? legacyAddressSplit.hasNoNumber,
  );
  const [deliveryComplement, setDeliveryComplement] = useState(
    initialStoredProfile?.deliveryComplement ?? '',
  );
  const [deliveryReference, setDeliveryReference] = useState(
    initialStoredProfile?.deliveryReference ?? '',
  );
  const [deliveryNeighborhood, setDeliveryNeighborhood] = useState(
    initialStoredProfile?.deliveryNeighborhood ?? '',
  );
  const [deliveryCity, setDeliveryCity] = useState(
    initialStoredProfile?.deliveryCity ?? '',
  );
  const [deliveryRegionId, setDeliveryRegionId] = useState(
    initialStoredProfile?.deliveryRegionId ?? '',
  );
  const [paymentMethod, setPaymentMethod] =
    useState<OnlineOrderPaymentMethod>(
      initialStoredProfile?.paymentMethod ?? 'Pix',
    );
  const [changeForInput, setChangeForInput] = useState('');
  const [customerNote, setCustomerNote] = useState('');
  const [hasSavedProfile, setHasSavedProfile] = useState(
    Boolean(
      initialStoredProfile?.customerName ||
        initialStoredProfile?.customerPhone ||
        initialStoredProfile?.deliveryAddress ||
        initialStoredProfile?.deliveryStreet ||
        initialStoredProfile?.deliveryNeighborhood,
    ),
  );

  const [checkoutStep, setCheckoutStep] = useState<CheckoutStep>('cart');
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [checkoutFieldError, setCheckoutFieldError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [storeMenuOpen, setStoreMenuOpen] = useState(false);
  const [searchExpanded, setSearchExpanded] = useState(false);

  const [inspectItem, setInspectItem] = useState<InspectItemState>(null);
  const [modalQty, setModalQty] = useState(1);
  const [modalNote, setModalNote] = useState('');
  const [modalAddonSelections, setModalAddonSelections] = useState<Record<string, string[]>>({});
  const [modalSaleOptionKey, setModalSaleOptionKey] = useState<string>('base');
  const [selectedSaleOptionByProductId, setSelectedSaleOptionByProductId] = useState<
    Record<string, string>
  >({});
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [showAgeModal, setShowAgeModal] = useState(false);
  const [ageCheckChecked, setAgeCheckChecked] = useState(false);
  const [pendingAgeAction, setPendingAgeAction] = useState<(() => void) | null>(null);
  const checkoutIdempotencyRef = useRef<string | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  function markImageBroken(url?: string) {
    if (!url) return;
    setBrokenImages((prev) => (prev[url] ? prev : { ...prev, [url]: true }));
  }

  function hasUsableImage(url?: string): url is string {
    return Boolean(url && !brokenImages[url]);
  }

  async function loadMenu() {
    setLoading(true);
    setLoadError(null);
    restoredCartSlugRef.current = null;
    try {
      const res = await fetchPublicDigitalMenu(slug);
      setPayload(res);
      if (res.store) {
        // A instalação pública abre o último cardápio visitado, sem expor o painel de gestão.
        try {
          window.localStorage.setItem('mgw_public_menu_last_slug', res.store.slug);
        } catch {
          // O cardápio continua funcionando mesmo com storage bloqueado.
        }
        if (!res.store.acceptsDelivery && res.store.acceptsPickup) {
          setFulfillmentType('pickup');
        } else if (res.store.acceptsDelivery && !res.store.acceptsPickup) {
          setFulfillmentType('delivery');
        }

        const productById = new Map(res.products.map((p) => [p.id, p]));
        const validComboIds = new Set(res.combos.map((c) => c.id));
        const cartKey = buildCartStorageKey(res.store.slug);
        try {
          const savedCart = parseStoredCart(window.localStorage.getItem(cartKey));
          const reconciledCart = savedCart.filter((entry) => {
            if (entry.kind === 'combo') {
              return validComboIds.has(entry.id);
            }
            const prod = productById.get(entry.id);
            if (!prod) return false;
            if (
              entry.conversionSource === 'custom' ||
              entry.conversionSource === 'product_package' ||
              entry.packagingConversionId
            ) {
              const opts = buildPublicProductSaleOptions(prod);
              return opts.some((opt) =>
                entry.packagingConversionId
                  ? opt.packagingConversionId === entry.packagingConversionId
                  : opt.conversionSource === entry.conversionSource,
              );
            }
            return true;
          });
          if (reconciledCart.length > 0) {
            setCart(reconciledCart);
          }
        } catch {
          // Ignora bloqueio de storage
        }
        restoredCartSlugRef.current = res.store.slug;

        const storedOrders = readActiveTrackedOrders(res.store.slug);
        setActiveTrackedOrders(storedOrders);
        if (storedOrders.length > 0) {
          void reconcileActiveTrackedOrders(
            res.store.slug,
            fetchPublicOrderByToken,
          ).then((reconciled) => {
            setActiveTrackedOrders(reconciled);
          });
        }
      }
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Não foi possível carregar o cardápio agora.',
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialPayload !== undefined) return;
    void loadMenu();
  }, [slug, initialPayload]);

  const store = payload?.store ?? null;
  const products = payload?.products ?? [];
  const combos = payload?.combos ?? [];
  const storeSegmentConfig = useMemo(
    () => resolvePublicStoreSegmentConfig(store),
    [store],
  );
  const storeSegment = storeSegmentConfig.id;
  const isAdega = storeSegment === 'adega';

  useEffect(() => {
    if (initialMerchandising !== undefined) {
      setMerchandising(initialMerchandising);
      return;
    }
    if (!store) {
      setMerchandising({ customerItems: [], bestSellers: [] });
      return;
    }
    let cancelled = false;
    let token = historyToken;
    try {
      const savedToken = parseStoredCustomerHistoryToken(
        window.localStorage.getItem(buildCustomerHistoryTokenStorageKey(store.slug)),
      );
      if (savedToken !== token) {
        setHistoryToken(savedToken);
        return;
      }
    } catch { /* Storage indisponível: usa token desta sessão. */ }
    void fetchPublicMenuMerchandising(store.slug, token, customerPhone)
      .then((result) => { if (!cancelled) setMerchandising(result); })
      .catch(() => { if (!cancelled) setMerchandising((current) => ({ ...current, customerItems: [] })); });
    return () => { cancelled = true; };
  }, [store?.slug, historyToken, customerPhone, initialMerchandising]);

  useEffect(() => {
    if (!store || !isAdega || typeof window === 'undefined') {
      setAgeConfirmed(false);
      return;
    }
    try {
      const storedAge =
        window.sessionStorage.getItem(buildAgeConfirmedStorageKey(store.slug)) ===
        'true';
      setAgeConfirmed(storedAge);
    } catch {
      setAgeConfirmed(false);
    }
  }, [store, isAdega]);

  useEffect(() => {
    checkoutIdempotencyRef.current = null;
  }, [cart]);

  useEffect(() => {
    if (!store || initialPayload !== undefined || typeof document === 'undefined') {
      return;
    }
    const storeSlug = store.slug;
    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      const stored = readActiveTrackedOrders(storeSlug);
      if (stored.length === 0) {
        setActiveTrackedOrders([]);
        return;
      }
      setActiveTrackedOrders(stored);
      void reconcileActiveTrackedOrders(storeSlug, fetchPublicOrderByToken).then(
        (reconciled) => setActiveTrackedOrders(reconciled),
      );
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [store, initialPayload]);

  useEffect(() => {
    if (!store) return;
    const prevTitle = document.title;
    document.title = `${store.storeName} — Cardápio Digital`;
    return () => {
      document.title = prevTitle;
    };
  }, [store]);

  useEffect(() => {
    if (!inspectItem && !mobileCartOpen && !showAgeModal && !storeMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (showAgeModal) {
          setShowAgeModal(false);
          setPendingAgeAction(null);
        } else if (storeMenuOpen) {
          setStoreMenuOpen(false);
        } else if (inspectItem) {
          setInspectItem(null);
        } else if (mobileCartOpen) {
          setMobileCartOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectItem, mobileCartOpen, showAgeModal, storeMenuOpen]);

  useEffect(() => {
    if (!store || restoredCartSlugRef.current !== store.slug) return;
    try {
      const cartKey = buildCartStorageKey(store.slug);
      if (cart.length === 0) {
        window.localStorage.removeItem(cartKey);
      } else {
        window.localStorage.setItem(cartKey, serializeStoredCart(cart));
      }
    } catch {
      // Ignora erro de storage
    }
  }, [cart, store]);

  const deliveryRegions = payload?.deliveryRegions ?? [];
  const deliveryPricing = payload?.deliveryPricing ?? null;

  const servedNeighborhoodOptions = useMemo(
    () => getPublicServedNeighborhoodOptions(deliveryRegions),
    [deliveryRegions],
  );

  const usesRegionalPricing =
    deliveryRegions.length > 0 && deliveryPricing?.pricingMode !== 'default_only';

  const rawCartSummary = useMemo(() => {
    if (!store) {
      return {
        lines: [],
        missingItems: [],
        totalItemsCount: 0,
        subtotal: 0,
        deliveryFee: 0,
        totalAmount: 0,
        minimumOrderAmount: 0,
        belowMinimum: false,
        missingForMinimum: 0,
        productDemandById: {},
        stockErrors: [],
        hasStockIssues: false,
      };
    }
    return computeCartSummary(cart, products, combos, store, fulfillmentType);
  }, [cart, products, combos, store, fulfillmentType]);

  const resolvedDeliveryAddress = useMemo(() => {
    const composed = composeDeliveryAddressLine({
      street: deliveryStreet,
      number: deliveryNumber,
      hasNoNumber,
      neighborhood: deliveryNeighborhood,
      city: deliveryCity,
    });
    return composed || deliveryAddress.trim();
  }, [
    deliveryStreet,
    deliveryNumber,
    hasNoNumber,
    deliveryNeighborhood,
    deliveryCity,
    deliveryAddress,
  ]);

  const resolvedDeliveryReference = useMemo(() => {
    const cleanRef = deliveryReference.trim();
    if (cleanRef.startsWith('Ref:') && !deliveryComplement.trim()) {
      return cleanRef.slice(0, 140);
    }
    return composeDeliveryReferenceLine({
      complement: deliveryComplement,
      reference: cleanRef,
    });
  }, [deliveryComplement, deliveryReference]);

  const coverageResolution = useMemo(() => {
    if (!store) return null;
    return resolveDeliveryCoverageAndFee({
      fulfillmentType,
      neighborhood: deliveryNeighborhood,
      city: deliveryCity,
      address: resolvedDeliveryAddress,
      regionId: deliveryRegionId || null,
      subtotal: rawCartSummary.subtotal,
      menuSettings: store,
      pricingSettings: deliveryPricing,
      regions: deliveryRegions,
      timezone: store.timezone,
    });
  }, [
    store,
    fulfillmentType,
    deliveryNeighborhood,
    deliveryCity,
    resolvedDeliveryAddress,
    deliveryRegionId,
    rawCartSummary.subtotal,
    deliveryPricing,
    deliveryRegions,
  ]);

  const cartSummary = useMemo(() => {
    if (!store) return rawCartSummary;
    return computeCartSummary(
      cart,
      products,
      combos,
      store,
      fulfillmentType,
      coverageResolution,
    );
  }, [
    store,
    cart,
    products,
    combos,
    fulfillmentType,
    coverageResolution,
    rawCartSummary,
  ]);

  const categoryCounts = useMemo(
    () => computeMenuCategoryCounts(products, combos.length),
    [products, combos.length],
  );

  function getSelectedProductOption(product: PublicCatalogProduct): PublicProductSaleOption {
    const options = buildPublicProductSaleOptions(product);
    const selectedKey = selectedSaleOptionByProductId[product.id];
    if (selectedKey) {
      const matched = options.find((opt) => opt.key === selectedKey);
      if (matched) return matched;
    }
    return options[0];
  }

  function getSaleOptionDisplayLabel(option: PublicProductSaleOption): string {
    if (!isAdega) return option.displayLabel;
    return option.displayLabel.replace(/\b(?:pacote|maço|maco)\b/gi, 'Carteira');
  }

  function runWithAgeGate(action: () => void) {
    if (!isAdega || ageConfirmed) {
      action();
      return;
    }
    setPendingAgeAction(() => action);
    setAgeCheckChecked(false);
    setShowAgeModal(true);
  }

  function handleConfirmAgeMajority() {
    if (!store) return;
    try {
      window.sessionStorage.setItem(buildAgeConfirmedStorageKey(store.slug), 'true');
    } catch {
      // Continua na sessão atual mesmo com storage restrito
    }
    setAgeConfirmed(true);
    setShowAgeModal(false);
    setCheckoutError(null);
    const pending = pendingAgeAction;
    setPendingAgeAction(null);
    if (pending) {
      pending();
    }
  }

  function checkProductAdditionStock(
    product: PublicCatalogProduct,
    option: PublicProductSaleOption,
    qtyToAdd = 1,
  ): { allowed: boolean; message?: string } {
    if (
      !isAdega ||
      product.trackStock === false ||
      typeof product.availableQty !== 'number' ||
      product.allowNegativeStock
    ) {
      return { allowed: true };
    }
    const pendingDemand = cartSummary.productDemandById[product.id] ?? 0;
    const requestedIncrement = roundQty(qtyToAdd * option.factorToBase);
    const available = roundQty(product.availableQty);
    if (roundQty(pendingDemand + requestedIncrement) > available) {
      const remaining = Math.max(0, roundQty(available - pendingDemand));
      return {
        allowed: false,
        message: `Estoque insuficiente para ${product.name}. Disponível restante: ${formatStockQty(remaining, product.saleUnit || 'unidade')}.`,
      };
    }
    return { allowed: true };
  }

  function checkComboAdditionStock(
    combo: PublicCatalogCombo,
    qtyToAdd = 1,
  ): { allowed: boolean; message?: string } {
    if (!isAdega) return { allowed: true };
    if (combo.isAvailable === false) {
      return { allowed: false, message: 'Combo indisponível no estoque no momento.' };
    }
    const currentComboQty = getItemQuantity('combo', combo.id);
    if (
      typeof combo.maxAvailableQty === 'number' &&
      currentComboQty + qtyToAdd > combo.maxAvailableQty
    ) {
      return {
        allowed: false,
        message: `Estoque insuficiente para adicionar mais unidades do combo "${combo.name}".`,
      };
    }
    const productById = new Map(products.map((p) => [p.id, p]));
    if (combo.components && combo.components.length > 0) {
      for (const comp of combo.components) {
        const prod = productById.get(comp.productId);
        if (
          !prod ||
          prod.trackStock === false ||
          typeof prod.availableQty !== 'number' ||
          prod.allowNegativeStock
        ) {
          continue;
        }
        const perUnitBase =
          typeof comp.baseQuantity === 'number' && comp.baseQuantity > 0
            ? comp.baseQuantity
            : comp.quantity * (comp.conversionFactor || 1);
        const pendingDemand = cartSummary.productDemandById[prod.id] ?? 0;
        if (roundQty(pendingDemand + perUnitBase * qtyToAdd) > roundQty(prod.availableQty)) {
          return {
            allowed: false,
            message: `Estoque insuficiente para "${comp.productName}" no combo "${combo.name}".`,
          };
        }
      }
    }
    return { allowed: true };
  }

  function getItemQuantity(
    kind: 'product' | 'combo',
    id: string,
    conversionSource: 'base' | 'product_package' | 'custom' = 'base',
    packagingConversionId: string | null = null,
  ): number {
    const targetKey = buildCartLineKey({
      kind,
      id,
      conversionSource,
      packagingConversionId,
    });
    return cart.find((item) => buildCartLineKey(item) === targetKey)?.quantity ?? 0;
  }

  function updateItemQuantity(
    kind: 'product' | 'combo',
    id: string,
    delta: number,
    presentation?: {
      conversionSource?: 'base' | 'product_package' | 'custom';
      packagingConversionId?: string | null;
      unitLabel?: string;
    },
  ) {
    const convSource = kind === 'product' ? (presentation?.conversionSource ?? 'base') : 'base';
    const pkgId = kind === 'product' ? (presentation?.packagingConversionId ?? null) : null;
    const targetKey = buildCartLineKey({
      kind,
      id,
      conversionSource: convSource,
      packagingConversionId: pkgId,
    });

    if (delta > 0 && isAdega) {
      if (kind === 'product') {
        const prod = products.find((p) => p.id === id);
        if (prod) {
          const opts = buildPublicProductSaleOptions(prod);
          const opt =
            opts.find((o) =>
              pkgId
                ? o.packagingConversionId === pkgId
                : o.conversionSource === convSource,
            ) ?? opts[0];
          const stockCheck = checkProductAdditionStock(prod, opt, delta);
          if (!stockCheck.allowed) {
            setCheckoutError(stockCheck.message ?? 'Estoque insuficiente.');
            return;
          }
        }
      } else {
        const combo = combos.find((c) => c.id === id);
        if (combo) {
          const stockCheck = checkComboAdditionStock(combo, delta);
          if (!stockCheck.allowed) {
            setCheckoutError(stockCheck.message ?? 'Estoque insuficiente.');
            return;
          }
        }
      }
    }

    const applyUpdate = () => {
      setCheckoutError(null);
      setCart((prev) => {
        const idx = prev.findIndex((i) => buildCartLineKey(i) === targetKey);
        if (idx === -1) {
          if (delta <= 0) return prev;
          return [
            ...prev,
            {
              kind,
              id,
              quantity: delta,
              note: '',
              ...(kind === 'product' && convSource !== 'base'
                ? {
                    conversionSource: convSource,
                    packagingConversionId: pkgId,
                    unitLabel: presentation?.unitLabel,
                  }
                : {}),
            },
          ];
        }
        const nextQty = prev[idx].quantity + delta;
        if (nextQty <= 0) {
          return prev.filter((_, i) => i !== idx);
        }
        return prev.map((entry, i) =>
          i === idx ? { ...entry, quantity: Math.min(99, nextQty) } : entry,
        );
      });
    };

    if (delta > 0 && isAdega && !ageConfirmed) {
      runWithAgeGate(applyUpdate);
      return;
    }

    applyUpdate();
  }

  function addItemFromDetailModal(
    kind: 'product' | 'combo',
    id: string,
    quantityToAdd: number,
    note: string,
    selectedAddons: Array<{ groupId: string; optionIds: string[] }> = [],
    presentation?: {
      conversionSource?: 'base' | 'product_package' | 'custom';
      packagingConversionId?: string | null;
      unitLabel?: string;
    },
  ) {
    const convSource = kind === 'product' ? (presentation?.conversionSource ?? 'base') : 'base';
    const pkgId = kind === 'product' ? (presentation?.packagingConversionId ?? null) : null;
    const targetKey = buildCartLineKey({
      kind,
      id,
      conversionSource: convSource,
      packagingConversionId: pkgId,
    });

    if (isAdega) {
      if (kind === 'product') {
        const prod = products.find((p) => p.id === id);
        if (prod) {
          const opts = buildPublicProductSaleOptions(prod);
          const opt =
            opts.find((o) =>
              pkgId
                ? o.packagingConversionId === pkgId
                : o.conversionSource === convSource,
            ) ?? opts[0];
          const stockCheck = checkProductAdditionStock(prod, opt, quantityToAdd);
          if (!stockCheck.allowed) {
            setCheckoutError(stockCheck.message ?? 'Estoque insuficiente.');
            return;
          }
        }
      } else {
        const combo = combos.find((c) => c.id === id);
        if (combo) {
          const stockCheck = checkComboAdditionStock(combo, quantityToAdd);
          if (!stockCheck.allowed) {
            setCheckoutError(stockCheck.message ?? 'Estoque insuficiente.');
            return;
          }
        }
      }
    }

    const applyAdd = () => {
      setCheckoutError(null);
      const cleanNote = note.trim().slice(0, 200);
      setCart((prev) => {
        const idx = prev.findIndex((i) => buildCartLineKey(i) === targetKey);
        if (idx === -1) {
          return [
            ...prev,
            {
              kind,
              id,
              quantity: Math.min(99, Math.max(1, quantityToAdd)),
              note: cleanNote,
              selectedAddons,
              ...(kind === 'product' && convSource !== 'base'
                ? {
                    conversionSource: convSource,
                    packagingConversionId: pkgId,
                    unitLabel: presentation?.unitLabel,
                  }
                : {}),
            },
          ];
        }
        const nextQty = Math.min(99, prev[idx].quantity + quantityToAdd);
        return prev.map((entry, i) =>
          i === idx
            ? { ...entry, quantity: nextQty, note: cleanNote || entry.note, selectedAddons }
            : entry,
        );
      });
      setInspectItem(null);
    };

    if (isAdega && !ageConfirmed) {
      runWithAgeGate(applyAdd);
      return;
    }

    applyAdd();
  }

  function updateItemNote(
    kind: 'product' | 'combo',
    id: string,
    note: string,
    conversionSource: 'base' | 'product_package' | 'custom' = 'base',
    packagingConversionId: string | null = null,
  ) {
    const targetKey = buildCartLineKey({
      kind,
      id,
      conversionSource,
      packagingConversionId,
    });
    setCart((prev) =>
      prev.map((entry) =>
        buildCartLineKey(entry) === targetKey
          ? { ...entry, note: note.slice(0, 200) }
          : entry,
      ),
    );
  }

  function removeItem(
    kind: 'product' | 'combo',
    id: string,
    conversionSource: 'base' | 'product_package' | 'custom' = 'base',
    packagingConversionId: string | null = null,
  ) {
    const targetKey = buildCartLineKey({
      kind,
      id,
      conversionSource,
      packagingConversionId,
    });
    setCart((prev) => prev.filter((i) => buildCartLineKey(i) !== targetKey));
  }

  function openItemInspector(
    item: InspectItemState,
    previousPurchase?: {
      selectedAddons?: Array<{ groupId: string; options: Array<{ id: string }> }>;
      conversionSource?: 'base' | 'product_package' | 'custom';
      packagingConversionId?: string | null;
    },
  ) {
    if (!item) return;
    const id = item.kind === 'combo' ? item.combo.id : item.product.id;
    let initialOptionKey = 'base';
    if (item.kind === 'product') {
      const options = buildPublicProductSaleOptions(item.product);
      const previousOption = options.find((option) =>
        option.conversionSource === (previousPurchase?.conversionSource ?? 'base') &&
        (option.packagingConversionId ?? null) === (previousPurchase?.packagingConversionId ?? null),
      );
      initialOptionKey = previousOption?.key ?? getSelectedProductOption(item.product).key;
      setSelectedSaleOptionByProductId((current) => ({ ...current, [item.product.id]: initialOptionKey }));
    }
    const existing =
      item.kind === 'product'
        ? cart.find((c) => c.kind === 'product' && c.id === id)
        : cart.find((c) => c.kind === 'combo' && c.id === id);
    const validPreviousSelections = item.kind === 'product'
      ? (previousPurchase?.selectedAddons ?? []).flatMap((selection) => {
          const group = item.product.addonGroups?.find((candidate) => candidate.id === selection.groupId && candidate.active);
          if (!group) return [];
          const validIds = selection.options
            .filter((option) => group.options.some((candidate) => candidate.id === option.id && candidate.active))
            .map((option) => option.id);
          return validIds.length > 0 ? [[selection.groupId, validIds] as const] : [];
        })
      : [];
    setCheckoutError(null);
    setModalQty(1);
    setModalSaleOptionKey(initialOptionKey);
    setModalNote(existing?.note ?? '');
    const addonSelections = existing?.selectedAddons
      ? Object.fromEntries(existing.selectedAddons.map((selection) => [selection.groupId, selection.optionIds]))
      : Object.fromEntries(validPreviousSelections);
    setModalAddonSelections(addonSelections);
    setInspectItem(item);
  }

  async function handleShareStore() {
    if (!store || typeof window === 'undefined') return;
    const shareUrl = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${store.storeName} — Cardápio Digital`,
          text: store.description || `Peça online em ${store.storeName}`,
          url: shareUrl,
        });
        return;
      } catch {
        // Fallback para copiar link se usuário cancelar ou não suportar
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2400);
    } catch {
      // Ignora erro de clipboard bloqueado
    }
  }

  const normalizedQuery = searchTerm.trim().toLowerCase();

  const filteredCombos = useMemo<PublicCatalogCombo[]>(() => {
    if (categoryFilter !== 'all' && categoryFilter !== 'combos') return [];
    if (!normalizedQuery) return combos;
    if (isAdega) {
      return combos.filter((c) => matchesAdegaComboSearch(c, normalizedQuery));
    }
    return combos.filter((c) => {
      const itemsText = c.items.map((i) => i.productName).join(' ');
      return `${c.name} ${c.description} ${itemsText}`
        .toLowerCase()
        .includes(normalizedQuery);
    });
  }, [combos, categoryFilter, normalizedQuery, isAdega]);

  const filteredProducts = useMemo<PublicCatalogProduct[]>(() => {
    if (categoryFilter === 'combos') return [];
    return products.filter((p) => {
      if (categoryFilter !== 'all' && p.category !== categoryFilter) {
        return false;
      }
      if (!normalizedQuery) return true;
      if (isAdega) {
        return matchesAdegaProductSearch(p, normalizedQuery);
      }
      return `${p.name} ${p.category}`.toLowerCase().includes(normalizedQuery);
    });
  }, [products, categoryFilter, normalizedQuery, isAdega]);

  function parsedChangeForValue(): number | null {
    if (paymentMethod !== 'Dinheiro') return null;
    const raw = changeForInput.trim().replace(',', '.');
    if (!raw) return null;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
  }

  function persistCustomerProfile() {
    try {
      window.localStorage.setItem(
        CUSTOMER_PROFILE_STORAGE_KEY,
        serializeStoredCustomerProfile({
          customerName,
          customerPhone,
          fulfillmentType,
          deliveryAddress: resolvedDeliveryAddress,
          deliveryReference: resolvedDeliveryReference,
          deliveryNeighborhood,
          deliveryCity,
          deliveryRegionId,
          deliveryStreet,
          deliveryNumber,
          deliveryComplement,
          hasNoNumber,
          paymentMethod,
        }),
      );
      setHasSavedProfile(true);
    } catch {
      // Ignora erro de storage
    }
  }

  function clearSavedCustomerProfile() {
    setCustomerName('');
    setCustomerPhone('');
    setDeliveryAddress('');
    setDeliveryStreet('');
    setDeliveryNumber('');
    setDeliveryComplement('');
    setHasNoNumber(false);
    setDeliveryReference('');
    setDeliveryNeighborhood('');
    setDeliveryCity('');
    setDeliveryRegionId('');
    setCheckoutFieldError(null);
    setHasSavedProfile(false);
    try {
      window.localStorage.removeItem(CUSTOMER_PROFILE_STORAGE_KEY);
      if (store) window.localStorage.removeItem(buildCustomerHistoryTokenStorageKey(store.slug));
      setHistoryToken(null);
    } catch {
      // Ignora erro de storage
    }
  }

  function handleSelectServedNeighborhood(value: string) {
    setCheckoutError(null);
    setCheckoutFieldError(null);
    if (!value || value === '__other__') {
      setDeliveryRegionId('');
      if (value === '__other__') {
        setDeliveryNeighborhood('');
        setDeliveryCity('');
      }
      return;
    }
    const [selectedRegionId, selectedNeighborhood] = value.split('::');
    const matched = servedNeighborhoodOptions.find(
      (opt) =>
        opt.regionId === selectedRegionId &&
        opt.neighborhood === selectedNeighborhood,
    );
    if (!matched) return;
    setDeliveryRegionId(matched.regionId);
    setDeliveryNeighborhood(matched.neighborhood);
    setDeliveryCity(matched.city);
  }

  function handleChangePhone(rawValue: string) {
    setCustomerPhone(formatPhoneMaskBR(rawValue));
    if (checkoutFieldError === 'customerPhone') {
      setCheckoutFieldError(null);
    }
  }

  function handleChangeNeighborhood(value: string) {
    setDeliveryNeighborhood(value);
    setDeliveryRegionId('');
    if (checkoutFieldError === 'deliveryNeighborhood') {
      setCheckoutFieldError(null);
    }
  }

  function handleChangeCity(value: string) {
    setDeliveryCity(value);
    setDeliveryRegionId('');
  }

  function handleToggleHasNoNumber(checked: boolean) {
    setHasNoNumber(checked);
    if (checked) {
      setDeliveryNumber('');
    }
    if (checkoutFieldError === 'deliveryNumber') {
      setCheckoutFieldError(null);
    }
  }

  function handleAdvanceFromCustomer(e: FormEvent) {
    e.preventDefault();
    if (!store) return;

    const effectiveNeighborhood =
      coverageResolution?.matchedNeighborhood || deliveryNeighborhood.trim();

    const stepCheck = validateCustomerIdentificationStep({
      customerName,
      customerPhone,
      fulfillmentType,
      usesRegionalPricing,
      deliveryNeighborhood: effectiveNeighborhood,
      deliveryStreet,
      deliveryNumber,
      hasNoNumber,
      coverageAvailable: coverageResolution?.available,
      coverageMessage: coverageResolution?.message,
    });

    if (!stepCheck.valid) {
      setCheckoutFieldError(stepCheck.field ?? null);
      setCheckoutError(stepCheck.error ?? 'Verifique seus dados para continuar.');
      return;
    }

    setDeliveryAddress(resolvedDeliveryAddress);
    persistCustomerProfile();
    setCheckoutFieldError(null);
    setCheckoutError(null);
    setCheckoutStep('payment');
  }

  async function handleConfirmOrder() {
    if (!store || submitting) return;

    if (!checkoutIdempotencyRef.current) {
      checkoutIdempotencyRef.current = createAdegaSaleIdempotencyKey('ord');
    }

    const payloadToSend = {
      slug: store.slug,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      fulfillmentType,
      deliveryAddress:
        fulfillmentType === 'delivery' ? resolvedDeliveryAddress : '',
      deliveryReference:
        fulfillmentType === 'delivery' ? resolvedDeliveryReference : '',
      deliveryNeighborhood:
        fulfillmentType === 'delivery'
          ? coverageResolution?.matchedNeighborhood || deliveryNeighborhood.trim()
          : '',
      deliveryCity:
        fulfillmentType === 'delivery'
          ? coverageResolution?.matchedCity || deliveryCity.trim()
          : '',
      deliveryRegionId:
        fulfillmentType === 'delivery'
          ? (coverageResolution?.matchedRegion?.id ?? (deliveryRegionId || null))
          : null,
      paymentMethod,
      changeFor: parsedChangeForValue(),
      customerNote: customerNote.trim(),
      idempotencyKey: checkoutIdempotencyRef.current,
      ageConfirmed: isAdega ? ageConfirmed : undefined,
      items: cart.map((item) => ({
        kind: item.kind,
        id: item.id,
        quantity: item.quantity,
        note: item.note || '',
        selectedAddons: item.kind === 'product' ? (item.selectedAddons || []) : [],
        ...(item.kind === 'product'
          ? {
              conversionSource: item.conversionSource ?? 'base',
              packagingConversionId: item.packagingConversionId ?? null,
            }
          : {}),
      })),
    };

    const validation = validateCheckoutPayload(
      payloadToSend,
      cartSummary,
      store,
      coverageResolution,
      { businessSegment: storeSegment },
    );
    if (!validation.valid) {
      if (isAdega && !ageConfirmed) {
        setShowAgeModal(true);
      }
      setCheckoutError(validation.error ?? 'Revise os dados do pedido.');
      return;
    }

    persistCustomerProfile();
    setCheckoutError(null);
    setSubmitting(true);
    try {
      const response = await createPublicOnlineOrder(payloadToSend);
      checkoutIdempotencyRef.current = null;
      if (response.trackingToken && store) {
        setHistoryToken(response.trackingToken);
        try {
          window.localStorage.setItem(buildCustomerHistoryTokenStorageKey(store.slug), response.trackingToken);
        } catch { /* O histórico continua disponível nesta sessão. */ }
      }
      try {
        window.localStorage.removeItem(buildCartStorageKey(store.slug));
      } catch {
        // Ignora erro de storage
      }
      setCart([]);

      if (response.trackingToken) {
        const nowMs = Date.now();
        const updatedOrders = upsertTrackedOrder(store.slug, {
          trackingToken: response.trackingToken,
          storeSlug: store.slug,
          orderNumber: response.orderNumber,
          orderCode: response.orderCode,
          status: response.status,
          fulfillmentType,
          totalAmount: response.totalAmount,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        });
        setActiveTrackedOrders(updatedOrders);
        onOrderCreated(response.trackingToken);
      } else if (response.duplicate) {
        setCheckoutStep('cart');
        setCheckoutError(
          `Este pedido (${response.orderCode || formatOrderNumber(response.orderNumber)}) já foi recebido anteriormente.`,
        );
      }
    } catch (err) {
      setCheckoutError(
        err instanceof Error
          ? err.message
          : 'Erro ao enviar seu pedido. Tente novamente.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div
        data-menu-theme={theme}
        className={`min-h-screen ${tokens.pageShell} p-4 sm:p-6`}
      >
        <div className="max-w-6xl mx-auto space-y-6">
          <div className={`h-52 rounded-2xl ${tokens.surfaceCard} animate-pulse`} />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 space-y-4">
              <div className={`h-24 rounded-2xl ${tokens.surfaceCard} animate-pulse`} />
              <div className="grid grid-cols-1 gap-3.5">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className={`h-32 rounded-2xl ${tokens.surfaceCard} animate-pulse`}
                  />
                ))}
              </div>
            </div>
            <div className={`hidden lg:block lg:col-span-5 h-72 rounded-2xl ${tokens.surfaceCard} animate-pulse`} />
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        data-menu-theme={theme}
        className={`min-h-screen ${tokens.pageShell} flex items-center justify-center p-6`}
      >
        <div className={`max-w-md w-full ${tokens.surfaceCard} rounded-2xl p-6 text-center space-y-4`}>
          <AlertCircle className="w-8 h-8 text-[#EF4444] mx-auto" />
          <div className="space-y-1">
            <h1 className={`text-base font-bold ${tokens.textPrimary}`}>
              Não foi possível abrir o cardápio
            </h1>
            <p className={`text-xs ${tokens.textMuted}`}>{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => void loadMenu()}
            className="min-h-[44px] px-5 rounded-xl bg-[#F5B900] hover:bg-[#FFC928] text-[#0B0D11] text-sm font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  if (!payload?.found || !store || !store.isActive) {
    return (
      <div
        data-menu-theme={theme}
        className={`min-h-screen ${tokens.pageShell} flex items-center justify-center p-6`}
      >
        <div className={`max-w-md w-full ${tokens.surfaceCard} rounded-2xl p-6 text-center space-y-3`}>
          <Store className={`w-8 h-8 ${tokens.accentText} mx-auto`} />
          <h1 className={`text-lg font-bold ${tokens.textPrimary}`}>
            Cardápio indisponível no momento
          </h1>
          <p className={`text-xs ${tokens.textMuted}`}>
            {store && !store.isActive
              ? `${store.storeName} ainda não ativou os pedidos online ou pausou o cardápio digital temporariamente.`
              : 'Nenhum cardápio digital foi encontrado neste endereço.'}
          </p>
        </div>
      </div>
    );
  }

  const whatsappStoreUrl = store.phoneWhatsapp
    ? buildWhatsappUrl(
        store.phoneWhatsapp,
        `Olá ${store.storeName}! Estou no cardápio digital.`,
      )
    : null;

  const isClosed = !store.isOpen;
  const parsedChangeFor = parsedChangeForValue();
  const cashChangeReturn = computeCashChangeAmount(
    parsedChangeFor,
    cartSummary.totalAmount,
  );

  const activeStoreCategories = (payload?.categories ?? [])
    .filter((cat) => cat.active !== false)
    .slice()
    .sort(
      (a, b) =>
        a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'pt-BR'),
    );

  const adegaCategoryOrder =
    isAdega && activeStoreCategories.length > 0
      ? activeStoreCategories.map((c) => c.name)
      : undefined;

  const categoryTabs: Array<{
    id: MenuCategoryFilter;
    label: string;
    count: number;
    glyph: ProductCategory | 'combo' | 'all';
  }> = (() => {
    if (isAdega) {
      const productCatsPresent = Array.from(
        new Set(products.map((p) => (p.category || '').trim() || 'Outro')),
      );
      const orderedCats: string[] = [];
      const seenLower = new Set<string>();
      for (const cat of activeStoreCategories) {
        const matched = productCatsPresent.find(
          (pc) => pc.toLowerCase() === cat.name.trim().toLowerCase(),
        );
        if (matched && !seenLower.has(matched.toLowerCase())) {
          orderedCats.push(matched);
          seenLower.add(matched.toLowerCase());
        }
      }
      for (const pc of productCatsPresent.sort((a, b) => a.localeCompare(b, 'pt-BR'))) {
        if (!seenLower.has(pc.toLowerCase())) {
          orderedCats.push(pc);
          seenLower.add(pc.toLowerCase());
        }
      }

      return [
        { id: 'all', label: 'Todos', count: categoryCounts.all, glyph: 'all' },
        { id: 'combos', label: 'Combos', count: categoryCounts.combos, glyph: 'combo' },
        ...orderedCats.map((category) => ({
          id: category,
          label: category,
          count: products.filter((p) => p.category === category).length,
          glyph: category,
        })),
      ];
    }

    return [
      { id: 'all', label: 'Todos', count: categoryCounts.all, glyph: 'all' },
      { id: 'combos', label: 'Combos', count: categoryCounts.combos, glyph: 'combo' },
      ...Array.from(new Set(products.map((p) => p.category)))
        .sort((a, b) => a.localeCompare(b, 'pt-BR'))
        .map((category) => ({
          id: category,
          label: formatCategoryTabLabel(category),
          count: products.filter((p) => p.category === category).length,
          glyph: category,
        })),
    ];
  })();

  const groupedProductSections = groupProductsByCategory(
    filteredProducts,
    adegaCategoryOrder,
  );
  const comboPromoBadges = resolveComboPromoBadges(combos, products);
  const homeSectionsOrder = normalizeDigitalMenuHomeSectionsOrder(store.homeSectionsOrder);
  const firstCatalogSectionKey =
    homeSectionsOrder.find((key) => key === 'combos' || key === 'products') ?? 'combos';
  const showMerchandisingSections = categoryFilter === 'all' && !normalizedQuery;
  const infoStripCount = [
    Boolean(store.openingHours),
    Boolean(store.address),
    Boolean(store.phoneWhatsapp),
  ].filter(Boolean).length;
  const cartPanelContent = (
    <PublicMenuCartFlow
      tokens={tokens}
      store={store}
      isAdega={isAdega}
      isClosed={isClosed}
      ageConfirmed={ageConfirmed}
      products={products}
      combos={combos}
      cartSummary={cartSummary}
      fulfillmentType={fulfillmentType}
      setFulfillmentType={setFulfillmentType}
      usesRegionalPricing={usesRegionalPricing}
      servedNeighborhoodOptions={servedNeighborhoodOptions}
      coverageResolution={coverageResolution}
      onSelectServedNeighborhood={handleSelectServedNeighborhood}
      checkoutStep={checkoutStep}
      setCheckoutStep={setCheckoutStep}
      checkoutError={checkoutError}
      setCheckoutError={setCheckoutError}
      checkoutFieldError={checkoutFieldError}
      submitting={submitting}
      hasSavedProfile={hasSavedProfile}
      onClearSavedProfile={clearSavedCustomerProfile}
      customerName={customerName}
      setCustomerName={(v) => {
        setCustomerName(v);
        if (checkoutFieldError === 'customerName') setCheckoutFieldError(null);
      }}
      customerPhone={customerPhone}
      onChangePhone={handleChangePhone}
      deliveryNeighborhood={deliveryNeighborhood}
      onChangeNeighborhood={handleChangeNeighborhood}
      deliveryCity={deliveryCity}
      onChangeCity={handleChangeCity}
      deliveryStreet={deliveryStreet}
      setDeliveryStreet={(v) => {
        setDeliveryStreet(v);
        if (checkoutFieldError === 'deliveryStreet') setCheckoutFieldError(null);
      }}
      deliveryNumber={deliveryNumber}
      setDeliveryNumber={(v) => {
        setDeliveryNumber(v);
        if (checkoutFieldError === 'deliveryNumber') setCheckoutFieldError(null);
      }}
      hasNoNumber={hasNoNumber}
      onToggleHasNoNumber={handleToggleHasNoNumber}
      deliveryComplement={deliveryComplement}
      setDeliveryComplement={setDeliveryComplement}
      deliveryReference={deliveryReference}
      setDeliveryReference={setDeliveryReference}
      paymentMethod={paymentMethod}
      setPaymentMethod={setPaymentMethod}
      changeForInput={changeForInput}
      setChangeForInput={setChangeForInput}
      parsedChangeFor={parsedChangeFor}
      cashChangeReturn={cashChangeReturn}
      customerNote={customerNote}
      setCustomerNote={setCustomerNote}
      onUpdateItemQty={updateItemQuantity}
      onUpdateItemNote={updateItemNote}
      onRemoveItem={removeItem}
      onRequestAgeGate={runWithAgeGate}
      onAdvanceFromCustomer={handleAdvanceFromCustomer}
      onConfirmOrder={() => void handleConfirmOrder()}
      brokenImages={brokenImages}
      onMarkImageBroken={markImageBroken}
    />
  );

  return (
    <div
      data-store-segment={storeSegment}
      data-menu-theme={theme}
      className={`min-h-screen w-full overflow-x-clip ${tokens.pageShell} pb-28 lg:pb-14 transition-colors duration-200`}
    >
      {/* 1. Compact Header + 2. Share/Info Pills + 3. 3-Col Horizontal Info Strip (Matches Reference 1) */}
      <header className={`${tokens.headerShell}`}>
        <div className="max-w-6xl mx-auto px-3.5 sm:px-6 pt-3.5 pb-2.5 sm:pt-5 sm:pb-3 space-y-2.5">
          {/* Sequence 1: Logo + Name + Open Status + Tagline + Top-right Menu */}
          <div className="flex items-start gap-3">
            <div
              className={`w-14 h-14 sm:w-[66px] sm:h-[66px] rounded-full overflow-hidden border-[2.5px] border-[#F5B900] flex items-center justify-center font-display font-extrabold text-xl sm:text-2xl shrink-0 ${
                isDark
                  ? 'bg-[#0D1017] text-[#F5B900] shadow-[0_6px_18px_rgba(0,0,0,0.45)]'
                  : 'bg-[#FFFDF5] text-[#111827] shadow-[0_6px_16px_rgba(17,24,39,0.1)]'
              }`}
            >
              {hasUsableImage(store.logoUrl) ? (
                <img
                  src={store.logoUrl}
                  alt={`Logo de ${store.storeName}`}
                  referrerPolicy="no-referrer"
                  onError={() => markImageBroken(store.logoUrl)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span aria-hidden="true">{getStoreMonogram(store.storeName)}</span>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <h1 className={`font-display text-lg sm:text-2xl font-extrabold tracking-tight ${tokens.textPrimary} truncate leading-tight`}>
                    {store.storeName}
                  </h1>

                  <div className="flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isClosed ? 'bg-[#EF4444]' : 'bg-[#22C55E]'
                      }`}
                    />
                    <span
                      className={`text-xs font-semibold ${
                        isClosed
                          ? isDark
                            ? 'text-[#F87171]'
                            : 'text-[#B91C1C]'
                          : isDark
                            ? 'text-[#4ADE80]'
                            : 'text-[#15803D]'
                      }`}
                    >
                      {isClosed ? 'Fechado no momento' : 'Aberto para pedidos'}
                    </span>
                  </div>
                </div>

                {/* Compact Right Utility Controls: Theme Toggle + Search Trigger + Hamburger Menu */}
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    data-testid="menu-theme-toggle"
                    onClick={toggleTheme}
                    aria-pressed={theme === 'light'}
                    aria-label={isDark ? 'Mudar para modo claro' : 'Mudar para modo escuro'}
                    title={isDark ? 'Mudar para modo claro' : 'Mudar para modo escuro'}
                    className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                      isDark
                        ? 'text-[#F5B900] hover:bg-[#1A1E28]'
                        : 'text-[#8A5D00] hover:bg-[#ECEEF4]'
                    }`}
                  >
                    {isDark ? (
                      <Sun className="w-[17px] h-[17px]" aria-hidden="true" />
                    ) : (
                      <Moon className="w-[17px] h-[17px]" aria-hidden="true" />
                    )}
                    <span className="sr-only">{isDark ? 'Modo claro' : 'Modo escuro'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSearchExpanded((v) => !v)}
                    aria-expanded={searchExpanded}
                    aria-label="Buscar no cardápio"
                    className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                      searchExpanded || searchTerm.length > 0
                        ? 'bg-[#F5B900] text-[#111827]'
                        : isDark
                          ? 'text-[#D1D5DB] hover:bg-[#1A1E28]'
                          : 'text-[#374151] hover:bg-[#ECEEF4]'
                    }`}
                  >
                    <Search className="w-[17px] h-[17px]" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    data-testid="menu-store-drawer-btn"
                    onClick={() => setStoreMenuOpen(true)}
                    aria-label="Abrir menu da loja"
                    className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                      isDark
                        ? 'text-white hover:bg-[#1A1E28]'
                        : 'text-[#111827] hover:bg-[#ECEEF4]'
                    }`}
                  >
                    <Menu className="w-5 h-5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {store.description && (
                <p className={`text-[11px] sm:text-xs ${tokens.textMuted} line-clamp-2 leading-snug`}>
                  {store.description}
                </p>
              )}
            </div>
          </div>

          {/* Sequence 2: Two Horizontal Pill Buttons (Compartilhar + Informações) */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => void handleShareStore()}
              aria-label="Compartilhar link do cardápio"
              className={`min-h-[38px] px-3 rounded-full text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap ${tokens.secondaryPillBtn}`}
            >
              {shareCopied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#22C55E]" aria-hidden="true" />
                  <span className={tokens.successText}>Link copiado</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5 text-[#F5B900]" aria-hidden="true" />
                  <span>Compartilhar</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setStoreMenuOpen(true)}
              aria-label="Ver informações da loja"
              className={`min-h-[38px] px-3 rounded-full text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap ${tokens.secondaryPillBtn}`}
            >
              <Info className="w-3.5 h-3.5 text-[#F5B900]" aria-hidden="true" />
              <span>Informações</span>
            </button>
          </div>

          {/* Sequence 3: Single Horizontal 3-Column Store Info Strip (Entrega | Grátis acima de | Endereço) */}
          <div className={`rounded-2xl ${tokens.surfaceCard} overflow-hidden`}>
            <div className={`grid grid-cols-[minmax(0,0.88fr)_minmax(0,0.94fr)_minmax(0,1.18fr)] sm:grid-cols-3 divide-x ${isDark ? 'divide-[#242936]' : 'divide-[#E6E9F2]'}`}>
              {/* Col 1: Delivery Fee */}
              <div className="px-2 sm:px-3 py-2 flex items-center gap-1.5 sm:gap-2 min-w-0">
                <Bike className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-[#F5B900] shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className={`text-[10px] font-medium ${tokens.textMuted} leading-none truncate`}>
                    {store.acceptsDelivery ? (usesRegionalPricing ? 'Entrega por bairro' : 'Entrega') : 'Modalidade'}
                  </p>
                  <p className={`text-[11px] sm:text-xs font-extrabold ${tokens.textPrimary} font-mono tabular-nums truncate mt-0.5`}>
                    {!store.acceptsDelivery
                      ? 'Somente retirada'
                      : usesRegionalPricing
                        ? (() => {
                            const activeList = deliveryRegions.filter(
                              (r) => r.status === 'active' && !r.isTemporarilySuspended,
                            );
                            const sample = activeList.length > 0 ? activeList : deliveryRegions;
                            const fees = sample.map((r) => r.deliveryFee);
                            const minFee = Math.min(...fees);
                            const maxFee = Math.max(...fees);
                            return minFee === maxFee
                              ? minFee <= 0
                                ? 'Entrega grátis'
                                : formatCurrencyBRL(minFee)
                              : `${formatCurrencyBRL(minFee)}–${formatCurrencyBRL(maxFee)}`;
                          })()
                        : store.deliveryFee <= 0
                          ? 'Entrega grátis'
                          : formatCurrencyBRL(store.deliveryFee)}
                  </p>
                </div>
              </div>

              {/* Col 2: Free Delivery Threshold OR Conditions */}
              <div className="px-2 sm:px-3 py-2 flex items-center gap-1.5 sm:gap-2 min-w-0">
                <Gift className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-[#F5B900] shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  {store.acceptsDelivery &&
                  deliveryPricing?.freeDeliveryEnabled &&
                  deliveryPricing.freeDeliveryMinAmount > 0 ? (
                    <>
                      <p className={`text-[10px] font-medium ${tokens.textMuted} leading-none truncate`}>
                        Grátis acima de
                      </p>
                      <p className={`text-[11px] sm:text-xs font-extrabold ${tokens.textPrimary} font-mono tabular-nums truncate mt-0.5`}>
                        {formatCurrencyBRL(deliveryPricing.freeDeliveryMinAmount)}
                      </p>
                    </>
                  ) : (
                    <>
                      <p className={`text-[10px] font-medium ${tokens.textMuted} leading-none truncate`}>
                        {store.minimumOrderAmount > 0 ? 'Pedido mín.' : 'Condições'}
                      </p>
                      <p className={`text-[11px] sm:text-xs font-extrabold ${tokens.textPrimary} truncate mt-0.5`}>
                        {store.minimumOrderAmount > 0
                          ? formatCurrencyBRL(store.minimumOrderAmount)
                          : store.acceptsDelivery && store.acceptsPickup
                            ? 'Entrega/Retirada'
                            : !store.acceptsDelivery && store.acceptsPickup
                              ? 'Retirada'
                              : 'Delivery ativo'}
                      </p>
                    </>
                  )}
                </div>
              </div>

              {/* Col 3: Address (opens Info modal) */}
              <button
                type="button"
                onClick={() => setStoreMenuOpen(true)}
                aria-label="Ver endereço e horários"
                className="px-2 sm:px-3 py-2 flex items-center justify-between gap-1 min-w-0 text-left cursor-pointer hover:opacity-85 transition-opacity"
              >
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                  <MapPin className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-[#F5B900] shrink-0" aria-hidden="true" />
                  <p className={`text-[10.5px] sm:text-xs font-semibold ${tokens.textPrimary} line-clamp-2 leading-tight`}>
                    {store.address || store.openingHours || store.storeName}
                  </p>
                </div>
                <ChevronRight className={`w-3.5 h-3.5 ${tokens.accentText} shrink-0`} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Grid */}
      <main className="max-w-6xl mx-auto px-3.5 sm:px-6 pt-1.5 pb-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Catalog Column */}
        <div className="lg:col-span-7 space-y-3.5 min-w-0">
          {/* Sequence 4 & 5: Horizontal Promo Banner + Dots directly after 3-col strip */}
          <PublicMenuPromoCarousel
            slug={store.slug}
            products={products}
            combos={combos}
            fallbackBannerUrl={hasUsableImage(store.bannerUrl) ? store.bannerUrl : undefined}
            storeName={store.storeName}
            isDark={isDark}
            onSelectProduct={(product) => openItemInspector({ kind: 'product', product })}
            onSelectCombo={(combo) => openItemInspector({ kind: 'combo', combo })}
            onViewOffers={() => {
              if (combos.length > 0) {
                setCategoryFilter('all');
                if (typeof document !== 'undefined') {
                  document.getElementById('public-combos-heading')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
              } else if (typeof document !== 'undefined') {
                document.getElementById('menu-category-tabs-anchor')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }
            }}
          />

          {/* Expandable Search Input (only shown when user opens search) */}
          {(searchExpanded || searchTerm.length > 0) && (
            <div className="relative">
              <Search
                className={`w-4 h-4 ${tokens.textMuted} absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none`}
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Buscar no cardápio"
                placeholder={
                  isAdega
                    ? 'Buscar bebidas, marcas, códigos ou combos...'
                    : 'Buscar combos, lanches ou bebidas...'
                }
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className={`w-full min-h-[44px] pl-11 pr-10 rounded-full text-sm transition-colors ${tokens.inputField}`}
              />
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  setSearchExpanded(false);
                }}
                aria-label="Limpar busca"
                className={`w-8 h-8 rounded-full ${tokens.textMuted} hover:text-[#F5B900] flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {homeSectionsOrder.map((sectionKey) => {
            const categoryTabsAndEmptyState =
              sectionKey === firstCatalogSectionKey ? (
                <>
                  {/* Rounded Horizontal Category Pills */}
                  <div
                    id="menu-category-tabs-anchor"
                    role="tablist"
                    aria-label="Filtrar categoria do cardápio"
                    data-testid="menu-category-tabs"
                    className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-0.5 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]"
                  >
                    {categoryTabs.map((tab) => {
                      const isSelected = categoryFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-label={tab.label}
                          aria-selected={isSelected}
                          onClick={() => setCategoryFilter(tab.id)}
                          className={`min-h-[38px] px-3.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer inline-flex items-center gap-1.5 ${
                            isSelected
                              ? 'bg-[#F5B900] text-[#111827] border border-[#F5B900] shadow-[0_4px_14px_rgba(245,185,0,0.3)]'
                              : tokens.tabInactive
                          }`}
                        >
                          <CategoryGlyph
                            category={tab.glyph}
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isSelected ? 'text-[#111827]' : tokens.accentText
                            }`}
                          />
                          <span>{tab.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {filteredCombos.length === 0 && filteredProducts.length === 0 && (
                    <div className={`${tokens.surfaceCard} rounded-2xl p-8 text-center space-y-2.5`}>
                      <Search className={`w-6 h-6 ${tokens.textMuted} mx-auto`} />
                      <p className={`text-sm font-semibold ${tokens.textPrimary}`}>
                        {products.length === 0 &&
                        combos.length === 0 &&
                        !searchTerm &&
                        categoryFilter === 'all' &&
                        storeSegment === 'adega'
                          ? storeSegmentConfig.digitalMenuConfig.emptyCatalogTitle
                          : 'Nenhum item encontrado neste filtro'}
                      </p>
                      <p className={`text-xs ${tokens.textMuted}`}>
                        {products.length === 0 &&
                        combos.length === 0 &&
                        !searchTerm &&
                        categoryFilter === 'all' &&
                        storeSegment === 'adega'
                          ? storeSegmentConfig.digitalMenuConfig.emptyCatalogDescription
                          : 'Tente buscar outro nome ou selecione a aba "Todos".'}
                      </p>
                      {(searchTerm || categoryFilter !== 'all') && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchTerm('');
                            setCategoryFilter('all');
                          }}
                          className={`min-h-[40px] px-4 rounded-full ${tokens.secondaryPillBtn} text-xs font-semibold ${tokens.accentText} cursor-pointer transition-colors`}
                        >
                          Mostrar todo o cardápio
                        </button>
                      )}
                    </div>
                  )}
                </>
              ) : null;

            if (sectionKey === 'best_sellers') {
              if (!showMerchandisingSections || merchandising.bestSellers.length === 0) {
                return null;
              }
              return (
                <section
                  key="best_sellers"
                  aria-labelledby="menu-bestsellers-title"
                  className="space-y-2.5 pt-0.5"
                  data-testid="menu-bestsellers-section"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <TrendingUp className={`h-4 w-4 ${tokens.accentText} shrink-0`} aria-hidden="true" />
                      <h2
                        id="menu-bestsellers-title"
                        className={`font-display text-base sm:text-lg font-extrabold ${tokens.textPrimary} truncate`}
                      >
                        Destaques
                      </h2>
                    </div>
                    <span className={`text-[11px] font-semibold ${tokens.textMuted} shrink-0 whitespace-nowrap`}>
                      Mais vendidos da loja
                    </span>
                  </div>
                  <div
                    className="flex gap-2.5 overflow-x-auto pb-1 snap-x snap-mandatory [&::-webkit-scrollbar]:hidden [scrollbar-width:none]"
                    aria-label="Produtos e combos mais vendidos"
                  >
                    {merchandising.bestSellers.slice(0, 5).map((entry, index) => {
                      const product =
                        entry.kind === 'product'
                          ? products.find((item) => item.id === entry.refId)
                          : undefined;
                      const combo =
                        entry.kind === 'combo'
                          ? combos.find((item) => item.id === entry.refId)
                          : undefined;
                      const item = product || combo;
                      if (!item) return null;
                      return (
                        <button
                          key={entry.kind + ':' + entry.refId}
                          type="button"
                          onClick={() =>
                            product
                              ? openItemInspector({ kind: 'product', product })
                              : combo && openItemInspector({ kind: 'combo', combo })
                          }
                          className={`w-[148px] min-w-[148px] sm:w-[162px] sm:min-w-[162px] snap-start rounded-2xl p-2 ${tokens.surfaceCardHover} text-left flex flex-col justify-between gap-1.5 transition-all duration-150 cursor-pointer`}
                          aria-label={`Ver destaque ${item.name}`}
                        >
                          <div className="space-y-1.5 min-w-0">
                            <div
                              className={`relative aspect-[4/3] w-full rounded-xl overflow-hidden flex items-center justify-center ${tokens.mediaBox}`}
                            >
                              {hasUsableImage(item.imageUrl) ? (
                                <img
                                  src={item.imageUrl}
                                  alt={item.name}
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  onError={() => markImageBroken(item.imageUrl)}
                                  className={`h-full w-full ${
                                    product && (isAdega || isBeverageCategory(product.category))
                                      ? 'object-contain p-1.5'
                                      : 'object-cover'
                                  }`}
                                />
                              ) : (
                                <CategoryGlyph
                                  category={combo ? 'combo' : (product?.category ?? 'all')}
                                  className={`h-7 w-7 ${tokens.accentText}`}
                                />
                              )}
                              <span className="absolute left-1.5 top-1.5 rounded-full bg-[#F5B900] px-2 py-0.5 text-[10px] font-black text-[#111827] shadow-[0_2px_8px_rgba(0,0,0,0.3)]">
                                #{index + 1}
                              </span>
                            </div>
                            <p className={`font-display text-xs font-extrabold ${tokens.textPrimary} leading-tight line-clamp-1 px-0.5`}>
                              {item.name}
                            </p>
                            <p className={`text-[10.5px] font-semibold ${tokens.accentTextStrong} leading-tight truncate px-0.5`}>
                              Mais vendido
                            </p>
                          </div>
                          <div className="flex items-center justify-between gap-1.5 px-0.5 pt-0.5">
                            <span className={`text-xs sm:text-sm font-extrabold font-mono tabular-nums whitespace-nowrap ${tokens.textPrimary}`}>
                              {formatCurrencyBRL(
                                product ? product.unitPrice : (combo as PublicCatalogCombo).salePrice,
                              )}
                            </span>
                            <ChevronRight className={`w-3.5 h-3.5 ${tokens.accentText} shrink-0`} aria-hidden="true" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            }

            if (sectionKey === 'reorder') {
              if (!showMerchandisingSections || merchandising.customerItems.length === 0) {
                return null;
              }
              return (
                <section
                  key="reorder"
                  aria-labelledby="menu-reorder-title"
                  className="space-y-2.5 pt-0.5"
                  data-testid="menu-reorder-section"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Repeat2 className={`h-4 w-4 ${tokens.accentText} shrink-0`} aria-hidden="true" />
                      <h2
                        id="menu-reorder-title"
                        className={`font-display text-base sm:text-lg font-extrabold ${tokens.textPrimary} truncate`}
                      >
                        Peça de novo
                      </h2>
                    </div>
                    <span className={`text-[11px] font-semibold ${tokens.textMuted} shrink-0 whitespace-nowrap`}>
                      Seus pedidos anteriores
                    </span>
                  </div>
                  <div
                    className="flex gap-2.5 overflow-x-auto pb-1 snap-x snap-mandatory [&::-webkit-scrollbar]:hidden [scrollbar-width:none]"
                    aria-label="Produtos e combos comprados anteriormente"
                  >
                    {merchandising.customerItems.slice(0, 5).map((entry) => {
                      const product =
                        entry.kind === 'product'
                          ? products.find((item) => item.id === entry.refId)
                          : undefined;
                      const combo =
                        entry.kind === 'combo'
                          ? combos.find((item) => item.id === entry.refId)
                          : undefined;
                      const item = product || combo;
                      if (!item) return null;
                      return (
                        <button
                          key={entry.kind + ':' + entry.refId}
                          type="button"
                          onClick={() =>
                            product
                              ? openItemInspector({ kind: 'product', product }, entry)
                              : combo && openItemInspector({ kind: 'combo', combo })
                          }
                          className={`w-[148px] min-w-[148px] sm:w-[162px] sm:min-w-[162px] snap-start rounded-2xl p-2 ${tokens.surfaceCardHover} text-left flex flex-col justify-between gap-1.5 transition-all duration-150 cursor-pointer`}
                          aria-label={`Pedir novamente ${item.name}`}
                        >
                          <div className="space-y-1.5 min-w-0">
                            <div
                              className={`aspect-[4/3] w-full rounded-xl overflow-hidden flex items-center justify-center ${tokens.mediaBox}`}
                            >
                              {hasUsableImage(item.imageUrl) ? (
                                <img
                                  src={item.imageUrl}
                                  alt={item.name}
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  onError={() => markImageBroken(item.imageUrl)}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <CategoryGlyph
                                  category={combo ? 'combo' : (product?.category ?? 'all')}
                                  className={`h-7 w-7 ${tokens.accentText}`}
                                />
                              )}
                            </div>
                            <p className={`font-display text-xs font-extrabold ${tokens.textPrimary} leading-tight line-clamp-1 px-0.5`}>
                              {item.name}
                            </p>
                            <p className={`inline-flex items-center gap-1 text-[10.5px] font-semibold ${tokens.accentTextStrong} leading-tight truncate px-0.5`}>
                              <Repeat2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>Compra anterior</span>
                            </p>
                          </div>
                          <div className="flex items-center justify-between gap-1.5 px-0.5 pt-0.5">
                            <span className={`text-xs sm:text-sm font-extrabold font-mono tabular-nums whitespace-nowrap ${tokens.textPrimary}`}>
                              {formatCurrencyBRL(
                                product ? product.unitPrice : (combo as PublicCatalogCombo).salePrice,
                              )}
                            </span>
                            <ChevronRight className={`w-3.5 h-3.5 ${tokens.accentText} shrink-0`} aria-hidden="true" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            }

            if (sectionKey === 'combos') {
              return (
                <Fragment key="combos">
                  {categoryTabsAndEmptyState}
                  {filteredCombos.length > 0 && (
                    <section
                      aria-labelledby="public-combos-heading"
                      data-testid="menu-combos-section"
                      className="space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h2
                          id="public-combos-heading"
                          className={`font-display text-base sm:text-lg font-extrabold ${tokens.textPrimary} truncate`}
                        >
                          {isAdega ? 'Combos da Adega' : 'Combos Especiais'}
                        </h2>

                        {categoryFilter !== 'combos' ? (
                          <button
                            type="button"
                            onClick={() => setCategoryFilter('combos')}
                            className={`inline-flex items-center gap-0.5 text-xs font-bold ${tokens.accentText} hover:opacity-80 cursor-pointer shrink-0 whitespace-nowrap`}
                          >
                            <span>Ver todos</span>
                            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        ) : (
                          <span className={`text-xs font-mono tabular-nums ${tokens.textMuted} shrink-0`}>
                            {filteredCombos.length}{' '}
                            {filteredCombos.length === 1 ? 'opção' : 'opções'}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 gap-2.5 sm:gap-3.5">
                        {filteredCombos.map((combo) => {
                          const qty = getItemQuantity('combo', combo.id);
                          const resolvedComboItems =
                            isAdega && combo.components && combo.components.length > 0
                              ? combo.components.map((c) => ({
                                  productName: c.productName,
                                  quantity: c.quantity,
                                  unitLabel: c.unitLabel,
                                }))
                              : combo.items;
                          const itemsSummary = formatComboComposition(resolvedComboItems);
                          const showComposition =
                            isAdega && combo.components && combo.components.length > 0
                              ? itemsSummary.length > 0
                              : shouldShowComboComposition(combo.description, combo.items);
                          const titleParts = splitComboTitleHighlight(combo.name);
                          const promoBadge = comboPromoBadges[combo.id];
                          const isComboUnavailable =
                            storeSegment === 'adega' && combo.isAvailable === false;
                          const comboSavings = isAdega
                            ? computeComboSavings(combo, products)
                            : null;
                          const comboAddCheck = checkComboAdditionStock(combo, 1);

                          return (
                            <article
                              key={combo.id}
                              data-testid={`menu-combo-card-${combo.id}`}
                              className={`group ${tokens.surfaceCardHover} rounded-2xl p-2 sm:p-2.5 flex flex-col justify-between gap-2 transition-all duration-150 ${
                                isComboUnavailable ? 'opacity-75' : ''
                              }`}
                            >
                              <div className="space-y-2 min-w-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    openItemInspector({ kind: 'combo', combo })
                                  }
                                  aria-label={`Ver detalhes de ${combo.name}`}
                                  className={`relative w-full aspect-[4/3] rounded-xl overflow-hidden ${tokens.mediaBox} flex flex-col items-center justify-center cursor-pointer transition-colors`}
                                >
                                  {promoBadge && <ComboPromoBadgePill badge={promoBadge} />}
                                  {hasUsableImage(combo.imageUrl) ? (
                                    <img
                                      src={combo.imageUrl}
                                      alt={combo.name}
                                      loading="lazy"
                                      referrerPolicy="no-referrer"
                                      onError={() => markImageBroken(combo.imageUrl)}
                                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                                    />
                                  ) : (
                                    <CategoryGlyph
                                      category="combo"
                                      className={`w-8 h-8 ${tokens.accentText}`}
                                    />
                                  )}
                                </button>

                                <div className="space-y-0.5 px-0.5 min-w-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openItemInspector({ kind: 'combo', combo })
                                    }
                                    className="text-left w-full cursor-pointer"
                                  >
                                    <h3 className={`font-display text-[13px] sm:text-sm font-extrabold ${tokens.textPrimary} leading-tight line-clamp-1`}>
                                      <span>{titleParts.prefix}</span>
                                      {titleParts.highlightNumber && (
                                        <span className={isDark ? 'text-[#F5B900]' : 'text-[#9E6B00]'}>
                                          {titleParts.highlightNumber}
                                        </span>
                                      )}
                                      {titleParts.suffix && <span>{titleParts.suffix}</span>}
                                    </h3>
                                  </button>

                                  {(combo.description || (showComposition && itemsSummary)) && (
                                    <p className={`text-[11px] ${tokens.textMuted} leading-snug line-clamp-2`}>
                                      {combo.description || itemsSummary}
                                    </p>
                                  )}

                                  {isAdega && comboSavings && (
                                    <p className={`text-[10px] font-bold ${tokens.successText} truncate`}>
                                      Economia de {formatCurrencyBRL(comboSavings.savingsAmount)} (-{comboSavings.savingsPercent}%)
                                    </p>
                                  )}

                                  {isComboUnavailable && (
                                    <p className={`text-[10px] font-semibold ${tokens.dangerText} truncate`}>
                                      Indisponível no estoque
                                    </p>
                                  )}

                                  {isAdega &&
                                    !isComboUnavailable &&
                                    typeof combo.maxAvailableQty === 'number' &&
                                    combo.maxAvailableQty > 0 &&
                                    combo.maxAvailableQty <= 5 && (
                                      <p className={`text-[10px] font-semibold ${tokens.warningText} truncate`}>
                                        Últimos {combo.maxAvailableQty} combos disponíveis
                                      </p>
                                    )}
                                </div>
                              </div>

                              <div className="flex items-center justify-between gap-1.5 px-0.5 pt-0.5">
                                <span className={`text-sm sm:text-base font-extrabold ${tokens.textPrimary} font-mono tabular-nums whitespace-nowrap`}>
                                  {formatCurrencyBRL(combo.salePrice)}
                                </span>

                                {isComboUnavailable ? (
                                  <span className={`text-[10px] font-bold px-2 py-1 rounded-full ${tokens.badgeNeutral} opacity-70`}>
                                    Esgotado
                                  </span>
                                ) : qty === 0 ? (
                                  <button
                                    type="button"
                                    disabled={!comboAddCheck.allowed}
                                    onClick={() =>
                                      updateItemQuantity('combo', combo.id, 1)
                                    }
                                    aria-label={`Adicionar ${combo.name}`}
                                    className={`w-8 h-8 rounded-full ${tokens.primaryBtn} disabled:opacity-45 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed transition-colors shrink-0`}
                                  >
                                    <Plus className="w-4 h-4 stroke-[2.7]" aria-hidden="true" />
                                  </button>
                                ) : (
                                  <div className={`inline-flex items-center gap-0.5 ${tokens.stepperShell} rounded-full p-0.5 shrink-0`}>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateItemQuantity('combo', combo.id, -1)
                                      }
                                      aria-label={`Diminuir ${combo.name}`}
                                      className={`w-6 h-6 rounded-full ${tokens.stepperMinusBtn} flex items-center justify-center cursor-pointer transition-colors`}
                                    >
                                      <Minus className="w-3 h-3" />
                                    </button>
                                    <span className={`w-4 text-center text-[11px] font-mono font-bold tabular-nums ${tokens.accentTextStrong}`}>
                                      {qty}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={!comboAddCheck.allowed}
                                      onClick={() =>
                                        updateItemQuantity('combo', combo.id, 1)
                                      }
                                      aria-label={`Aumentar ${combo.name}`}
                                      className="w-6 h-6 rounded-full bg-[#F5B900] hover:bg-[#FFC928] disabled:opacity-45 flex items-center justify-center text-[#111827] cursor-pointer disabled:cursor-not-allowed transition-colors"
                                    >
                                      <Plus className="w-3 h-3" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </section>
                  )}
                </Fragment>
              );
            }

            return (
              <Fragment key="products">
                {categoryTabsAndEmptyState}
                {groupedProductSections.map((group) => (
                  <section
                    key={group.category}
                    aria-labelledby={`public-cat-${group.category}`}
                    data-testid="menu-products-section"
                    className="space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h2
                        id={`public-cat-${group.category}`}
                        className={`font-display text-base sm:text-lg font-extrabold ${tokens.textPrimary} truncate`}
                      >
                        {isAdega
                          ? group.category
                          : formatCategorySectionTitle(group.category)}
                      </h2>

                      {categoryFilter !== group.category ? (
                        <button
                          type="button"
                          onClick={() => setCategoryFilter(group.category)}
                          className={`inline-flex items-center gap-0.5 text-xs font-bold ${tokens.accentText} hover:opacity-80 cursor-pointer shrink-0 whitespace-nowrap`}
                        >
                          <span>Ver todos</span>
                          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      ) : (
                        <span className={`text-xs font-mono tabular-nums ${tokens.textMuted} shrink-0`}>
                          {group.items.length}{' '}
                          {group.items.length === 1 ? 'item' : 'itens'}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 gap-2.5 sm:gap-3.5">
                      {group.items.map((product) => {
                        const saleOptions = isAdega
                          ? buildPublicProductSaleOptions(product)
                          : [];
                        const selectedOption = isAdega
                          ? getSelectedProductOption(product)
                          : null;
                        const qty = isAdega && selectedOption
                          ? getItemQuantity(
                              'product',
                              product.id,
                              selectedOption.conversionSource,
                              selectedOption.packagingConversionId,
                            )
                          : getItemQuantity('product', product.id);
                        const hasAddons = Boolean(
                          product.addonGroups?.some((g) => g.active && g.options.some((o) => o.active)),
                        );
                        const volumeBadge = isAdega
                          ? formatProductVolumeBadge(product)
                          : '';
                        const pendingDemand = isAdega
                          ? (cartSummary.productDemandById[product.id] ?? 0)
                          : 0;
                        const stockState = isAdega
                          ? getAdegaProductStockPresentation(product, pendingDemand)
                          : null;
                        const isOutOfStock = Boolean(
                          isAdega && stockState?.status === 'out_of_stock',
                        );
                        const addCheck =
                          isAdega && selectedOption
                            ? checkProductAdditionStock(product, selectedOption, 1)
                            : { allowed: true };
                        const displayPrice =
                          isAdega && selectedOption
                            ? selectedOption.unitPrice
                            : product.unitPrice;

                        return (
                          <article
                            key={product.id}
                            data-testid={`menu-product-card-${product.id}`}
                            className={`group ${tokens.surfaceCardHover} rounded-2xl p-2 sm:p-2.5 flex flex-col justify-between gap-2 transition-all duration-150 ${
                              isOutOfStock ? 'opacity-75' : ''
                            }`}
                          >
                            <div className="space-y-2 min-w-0">
                              <button
                                type="button"
                                onClick={() =>
                                  openItemInspector({ kind: 'product', product })
                                }
                                aria-label={`Ver detalhes de ${product.name}`}
                                className={`relative w-full aspect-[4/3] rounded-xl overflow-hidden ${tokens.mediaBox} flex items-center justify-center cursor-pointer transition-colors`}
                              >
                                {hasUsableImage(product.imageUrl) ? (
                                  <img
                                    src={product.imageUrl}
                                    alt={product.name}
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                    onError={() => markImageBroken(product.imageUrl)}
                                    className={`w-full h-full ${
                                      isAdega || group.isBeverage
                                        ? 'object-contain p-1.5'
                                        : 'object-cover'
                                    } group-hover:scale-105 transition-transform duration-200`}
                                  />
                                ) : (
                                  <CategoryGlyph
                                    category={product.category}
                                    className={`w-7 h-7 ${tokens.accentText}`}
                                  />
                                )}
                                {isAdega && volumeBadge && (
                                  <span className={`absolute bottom-1.5 right-1.5 text-[9.5px] font-mono font-bold px-1.5 py-0.5 rounded ${tokens.badgeNeutral}`}>
                                    {volumeBadge}
                                  </span>
                                )}
                              </button>

                              <div className="space-y-0.5 px-0.5 min-w-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    openItemInspector({ kind: 'product', product })
                                  }
                                  className="text-left w-full cursor-pointer"
                                >
                                  <h3 className={`font-display text-[13px] sm:text-sm font-extrabold ${tokens.textPrimary} leading-tight line-clamp-2`}>
                                    {product.name}
                                  </h3>
                                </button>

                                {product.description ? (
                                  <p className={`text-[11px] ${tokens.textMuted} leading-snug line-clamp-1`}>
                                    {product.description}
                                  </p>
                                ) : hasAddons ? (
                                  <p className={`text-[11px] ${tokens.textMuted} leading-snug line-clamp-1`}>
                                    Toque para escolher adicionais
                                  </p>
                                ) : isAdega && product.brand ? (
                                  <p className={`text-[11px] ${tokens.textMuted} leading-snug line-clamp-1`}>
                                    {product.brand}
                                  </p>
                                ) : null}

                                {isAdega && stockState && (
                                  <p
                                    className={`text-[10px] font-semibold ${
                                      stockState.status === 'out_of_stock'
                                        ? tokens.dangerText
                                        : stockState.status === 'low'
                                          ? tokens.warningText
                                          : tokens.successText
                                    }`}
                                  >
                                    {stockState.status === 'out_of_stock'
                                      ? 'Sem estoque'
                                      : stockState.status === 'low'
                                        ? `Restam ${formatStockQty(stockState.remainingQty, product.saleUnit || 'un')}`
                                        : 'Disponível'}
                                  </p>
                                )}

                                {isAdega && saleOptions.length > 1 && selectedOption && (
                                  <div className="flex flex-wrap gap-1 pt-0.5">
                                    {saleOptions.map((opt) => {
                                      const isOptSelected = opt.key === selectedOption.key;
                                      const optDisabled =
                                        stockState?.tracksStock &&
                                        !stockState.allowNegativeStock &&
                                        roundQty(stockState.remainingQty) < roundQty(opt.factorToBase) &&
                                        getItemQuantity(
                                          'product',
                                          product.id,
                                          opt.conversionSource,
                                          opt.packagingConversionId,
                                        ) === 0;
                                      return (
                                        <button
                                          key={opt.key}
                                          type="button"
                                          disabled={Boolean(optDisabled)}
                                          onClick={() =>
                                            setSelectedSaleOptionByProductId((prev) => ({
                                              ...prev,
                                              [product.id]: opt.key,
                                            }))
                                          }
                                          className={`px-1.5 py-0.5 rounded-md border text-[9.5px] font-semibold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                                            isOptSelected
                                              ? tokens.accentPillBg
                                              : `${tokens.surfaceSubtle} ${tokens.textSecondary}`
                                          }`}
                                        >
                                          {getSaleOptionDisplayLabel(opt)}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-1.5 px-0.5 pt-0.5">
                              <span className={`text-sm sm:text-base font-extrabold ${tokens.textPrimary} font-mono tabular-nums whitespace-nowrap`}>
                                {formatCurrencyBRL(displayPrice)}
                              </span>

                              {isOutOfStock && qty === 0 ? (
                                <span className={`text-[10px] font-bold px-2 py-1 rounded-full ${tokens.badgeNeutral} opacity-70`}>
                                  Esgotado
                                </span>
                              ) : qty === 0 ? (
                                <button
                                  type="button"
                                  disabled={!addCheck.allowed}
                                  onClick={() =>
                                    updateItemQuantity(
                                      'product',
                                      product.id,
                                      1,
                                      selectedOption
                                        ? {
                                            conversionSource: selectedOption.conversionSource,
                                            packagingConversionId:
                                              selectedOption.packagingConversionId,
                                            unitLabel: selectedOption.unitLabel,
                                          }
                                        : undefined,
                                    )
                                  }
                                  aria-label={`Adicionar ${product.name}`}
                                  className={`w-8 h-8 rounded-full ${tokens.primaryBtn} disabled:opacity-45 flex items-center justify-center cursor-pointer disabled:cursor-not-allowed transition-colors shrink-0`}
                                >
                                  <Plus className="w-4 h-4 stroke-[2.7]" aria-hidden="true" />
                                </button>
                              ) : (
                                <div className={`inline-flex items-center gap-0.5 ${tokens.stepperShell} rounded-full p-0.5 shrink-0`}>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateItemQuantity(
                                        'product',
                                        product.id,
                                        -1,
                                        selectedOption
                                          ? {
                                              conversionSource: selectedOption.conversionSource,
                                              packagingConversionId:
                                                selectedOption.packagingConversionId,
                                              unitLabel: selectedOption.unitLabel,
                                            }
                                          : undefined,
                                      )
                                    }
                                    aria-label={`Diminuir ${product.name}`}
                                    className={`w-6 h-6 rounded-full ${tokens.stepperMinusBtn} flex items-center justify-center cursor-pointer transition-colors`}
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <span className={`w-4 text-center text-[11px] font-mono font-bold tabular-nums ${tokens.accentTextStrong}`}>
                                    {qty}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={!addCheck.allowed}
                                    onClick={() =>
                                      updateItemQuantity(
                                        'product',
                                        product.id,
                                        1,
                                        selectedOption
                                          ? {
                                              conversionSource: selectedOption.conversionSource,
                                              packagingConversionId:
                                                selectedOption.packagingConversionId,
                                              unitLabel: selectedOption.unitLabel,
                                            }
                                          : undefined,
                                      )
                                    }
                                    aria-label={`Aumentar ${product.name}`}
                                    className="w-6 h-6 rounded-full bg-[#F5B900] hover:bg-[#FFC928] disabled:opacity-45 flex items-center justify-center text-[#111827] cursor-pointer disabled:cursor-not-allowed transition-colors"
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </Fragment>
            );
          })}

          {/* Active Order Recovery Banner placed below catalog so promo banner stays clear */}
          {activeTrackedOrders.length > 0 && (
            <section
              data-testid="active-orders-recovery-banner"
              aria-label="Recuperar acompanhamento de pedido em andamento"
              className={`rounded-2xl ${tokens.surfaceCard} !border-[#F5B900]/70 p-3.5 sm:p-4 space-y-2.5`}
            >
              <div className="flex items-center gap-2.5">
                <span className={`w-8 h-8 rounded-xl ${tokens.accentPillBg} flex items-center justify-center shrink-0`}>
                  <ShoppingBag className="w-4 h-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h2 className={`text-sm font-extrabold ${tokens.textPrimary} leading-tight`}>
                    {activeTrackedOrders.length === 1
                      ? 'Você tem um pedido em andamento'
                      : `Você tem ${activeTrackedOrders.length} pedidos em andamento`}
                  </h2>
                  <p className={`text-[11px] ${tokens.textMuted}`}>
                    Toque abaixo para acompanhar em tempo real.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                {activeTrackedOrders.map((entry) => (
                  <div
                    key={entry.trackingToken}
                    className={`rounded-xl ${tokens.surfaceSubtle} px-3 py-2 flex flex-wrap items-center justify-between gap-2`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`text-xs sm:text-sm font-extrabold font-mono tabular-nums ${tokens.textPrimary}`}>
                          Pedido {formatOrderNumber(entry.orderNumber)}
                        </span>
                        <span className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full ${tokens.accentPillBg}`}>
                          {ORDER_STATUS_LABELS[entry.status]}
                        </span>
                      </div>
                      {entry.totalAmount > 0 && (
                        <p className={`text-[11px] ${tokens.textMuted} font-mono tabular-nums`}>
                          Total {formatCurrencyBRL(entry.totalAmount)} ·{' '}
                          {entry.fulfillmentType === 'delivery' ? 'Entrega' : 'Retirada'}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onOrderCreated(entry.trackingToken)}
                      className={`min-h-[34px] px-3.5 rounded-full text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer transition-colors shrink-0 whitespace-nowrap ${tokens.primaryBtn}`}
                    >
                      <span>Acompanhar pedido</span>
                      <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Aviso Legal +18 para Adega placed cleanly at bottom of catalog */}
          {isAdega && (
            <div
              data-testid="adega-age-notice"
              className={`rounded-2xl ${tokens.surfaceCard} !border-[#F5B900]/45 px-3.5 py-3 flex flex-wrap items-center justify-between gap-3`}
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <span className={`w-8 h-8 rounded-xl ${tokens.accentPillBg} flex items-center justify-center shrink-0 mt-0.5`}>
                  <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 space-y-0.5">
                  <p className={`text-xs font-extrabold ${tokens.accentText} uppercase tracking-wide`}>
                    Venda proibida a menores de 18 anos
                  </p>
                  <p className={`text-[11px] ${tokens.textSecondary} leading-snug`}>
                    {ageConfirmed
                      ? 'Maioridade confirmada nesta sessão. A entrega ou retirada exige documento com foto do recebedor.'
                      : 'Para adicionar itens e enviar pedidos nesta adega, confirme ter 18 anos ou mais. Conferência com documento na entrega/retirada.'}
                  </p>
                </div>
              </div>
              {ageConfirmed ? (
                <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold shrink-0 ${tokens.successBanner} ${tokens.successText}`}>
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  +18 confirmado
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setPendingAgeAction(null);
                    setAgeCheckChecked(false);
                    setShowAgeModal(true);
                  }}
                  className={`min-h-[34px] px-3.5 rounded-full text-xs font-extrabold cursor-pointer transition-colors shrink-0 whitespace-nowrap ${tokens.primaryBtn}`}
                >
                  Confirmar +18
                </button>
              )}
            </div>
          )}
        </div>

        {/* Unified Responsive Cart & Checkout (Desktop Sticky Sidebar + Mobile Drawer Sheet) */}
        <aside
          aria-label="Sacola e finalização do pedido"
          className={
            mobileCartOpen
              ? `fixed inset-0 z-50 ${tokens.modalBackdrop} flex items-end sm:items-center justify-center p-0 sm:p-4 lg:static lg:inset-auto lg:z-auto lg:bg-transparent lg:backdrop-blur-none lg:block lg:col-span-5`
              : 'hidden lg:block lg:col-span-5 sticky top-4'
          }
        >
          <div
            className={
              mobileCartOpen
                ? `w-full max-w-lg max-h-[92vh] overflow-y-auto ${tokens.surfaceCard} rounded-t-2xl sm:rounded-2xl p-5 space-y-4 lg:max-w-none lg:max-h-none lg:overflow-visible lg:rounded-2xl`
                : `${tokens.surfaceCard} rounded-2xl p-5`
            }
          >
            {mobileCartOpen && (
              <div className="flex items-center justify-between gap-2 lg:hidden">
                <MenuThemeToggle theme={theme} onToggle={toggleTheme} compact />
                <button
                  type="button"
                  onClick={() => setMobileCartOpen(false)}
                  aria-label="Fechar sacola"
                  className={`w-9 h-9 rounded-lg border ${tokens.borderSubtle} flex items-center justify-center ${tokens.textMuted} hover:text-[#F5B900] cursor-pointer`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
            {cartPanelContent}
          </div>
        </aside>
      </main>

      {/* Storefront Footer */}
      <footer className={`max-w-6xl mx-auto px-4 sm:px-6 pt-4 pb-8 border-t ${tokens.divider} text-[11px] ${tokens.textMuted} flex flex-wrap items-center justify-between gap-2`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={`font-semibold ${tokens.textSecondary}`}>{store.storeName}</span>
          {store.openingHours && <span>{store.openingHours}</span>}
          {store.address && <span>{store.address}</span>}
          {store.phoneWhatsapp && <span className="font-mono">{store.phoneWhatsapp}</span>}
          {store.acceptsDelivery && store.acceptsPickup && <span>Retirada disponível</span>}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {isAdega && (
            <span className={`${tokens.accentText} font-semibold`}>
              Venda proibida a menores de 18 anos
            </span>
          )}
          {whatsappStoreUrl && (
            <a
              href={whatsappStoreUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`font-semibold inline-flex items-center gap-1 ${tokens.successText} hover:underline`}
            >
              <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Falar no WhatsApp</span>
            </a>
          )}
        </div>
      </footer>

      {/* Quick Item Inspector Modal */}
      {inspectItem && (() => {
        const modalProductOptions =
          inspectItem.kind === 'product' && isAdega
            ? buildPublicProductSaleOptions(inspectItem.product)
            : [];
        const modalSelectedOption =
          inspectItem.kind === 'product' && isAdega
            ? modalProductOptions.find((o) => o.key === modalSaleOptionKey) ??
              modalProductOptions[0]
            : null;
        const modalProductStock =
          inspectItem.kind === 'product' && isAdega
            ? getAdegaProductStockPresentation(
                inspectItem.product,
                cartSummary.productDemandById[inspectItem.product.id] ?? 0,
              )
            : null;
        const modalStockCheck =
          inspectItem.kind === 'combo'
            ? checkComboAdditionStock(inspectItem.combo, modalQty)
            : inspectItem.kind === 'product' && isAdega && modalSelectedOption
              ? checkProductAdditionStock(
                  inspectItem.product,
                  modalSelectedOption,
                  modalQty,
                )
              : { allowed: true };
        const isModalUnavailable =
          (inspectItem.kind === 'combo' &&
            storeSegment === 'adega' &&
            inspectItem.combo.isAvailable === false) ||
          (inspectItem.kind === 'product' &&
            isAdega &&
            modalProductStock?.status === 'out_of_stock');
        const modalResolvedItems =
          inspectItem.kind === 'combo' &&
          isAdega &&
          inspectItem.combo.components &&
          inspectItem.combo.components.length > 0
            ? inspectItem.combo.components.map((c) => ({
                productName: c.productName,
                quantity: c.quantity,
                unitLabel: c.unitLabel,
              }))
            : inspectItem.kind === 'combo'
              ? inspectItem.combo.items
              : [];
        const modalComboSavings =
          inspectItem.kind === 'combo' && isAdega
            ? computeComboSavings(inspectItem.combo, products)
            : null;
        const modalProductVolume =
          inspectItem.kind === 'product' && isAdega
            ? formatProductVolumeBadge(inspectItem.product)
            : '';

        return (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Detalhes do item"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInspectItem(null);
          }}
          className={`fixed inset-0 z-50 ${tokens.modalBackdrop} flex items-end sm:items-center justify-center p-0 sm:p-4`}
        >
          <div className={`w-full max-w-md max-h-[92vh] overflow-y-auto ${tokens.surfaceCard} rounded-t-2xl sm:rounded-2xl p-5 space-y-4`}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className={`w-12 h-12 rounded-xl ${tokens.mediaBox} flex items-center justify-center shrink-0`}>
                  <CategoryGlyph
                    category={
                      inspectItem.kind === 'combo'
                        ? 'combo'
                        : inspectItem.product.category
                    }
                    className={`w-5 h-5 ${tokens.accentText}`}
                  />
                </div>
                <div className="min-w-0">
                  <p className={`text-[11px] font-medium ${tokens.textMuted}`}>
                    {inspectItem.kind === 'combo'
                      ? 'Combo especial'
                      : isAdega && inspectItem.product.brand
                        ? `${inspectItem.product.brand} · ${inspectItem.product.category}`
                        : inspectItem.product.category}
                  </p>
                  <h3 className={`font-display text-base font-bold ${tokens.textPrimary} leading-snug`}>
                    {inspectItem.kind === 'combo'
                      ? inspectItem.combo.name
                      : inspectItem.product.name}
                  </h3>
                  {isAdega && inspectItem.kind === 'product' && modalProductVolume && (
                    <span className={`inline-block mt-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded ${tokens.badgeNeutral}`}>
                      {modalProductVolume}
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setInspectItem(null)}
                aria-label="Fechar detalhes do item"
                className={`w-9 h-9 rounded-lg border ${tokens.borderSubtle} flex items-center justify-center ${tokens.textMuted} hover:text-[#F5B900] cursor-pointer shrink-0`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {hasUsableImage(
              inspectItem.kind === 'combo'
                ? inspectItem.combo.imageUrl
                : inspectItem.product.imageUrl,
            ) && (
              <div className={`w-full h-44 sm:h-52 rounded-xl overflow-hidden ${tokens.mediaBox}`}>
                <img
                  src={
                    inspectItem.kind === 'combo'
                      ? inspectItem.combo.imageUrl
                      : inspectItem.product.imageUrl
                  }
                  alt={
                    inspectItem.kind === 'combo'
                      ? inspectItem.combo.name
                      : inspectItem.product.name
                  }
                  referrerPolicy="no-referrer"
                  onError={() =>
                    markImageBroken(
                      inspectItem.kind === 'combo'
                        ? inspectItem.combo.imageUrl
                        : inspectItem.product.imageUrl,
                    )
                  }
                  className={`w-full h-full ${
                    isAdega && inspectItem.kind === 'product'
                      ? 'object-contain p-3'
                      : 'object-cover'
                  }`}
                />
              </div>
            )}

            {inspectItem.kind === 'combo' && (
              <div className={`p-3.5 rounded-xl ${tokens.surfaceSubtle} space-y-1.5 text-xs`}>
                {inspectItem.combo.description && (
                  <p className={`${tokens.textSecondary} leading-relaxed`}>
                    {inspectItem.combo.description}
                  </p>
                )}
                {modalResolvedItems.length > 0 && (
                  <p className={tokens.textMuted}>
                    Composição: {formatComboComposition(modalResolvedItems)}
                  </p>
                )}
                {modalComboSavings && (
                  <p className={`${tokens.successText} font-semibold`}>
                    Economia de {formatCurrencyBRL(modalComboSavings.savingsAmount)} (-{modalComboSavings.savingsPercent}%)
                  </p>
                )}
              </div>
            )}

            {inspectItem.kind === 'product' && isAdega && (
              <div className="space-y-3">
                {inspectItem.product.description && (
                  <p className={`text-xs ${tokens.textSecondary} leading-relaxed`}>
                    {inspectItem.product.description}
                  </p>
                )}
                {modalProductOptions.length > 0 && modalSelectedOption && (
                  <div className="space-y-1.5">
                    <span className={`block text-xs font-medium ${tokens.textSecondary}`}>
                      Escolha a apresentação
                    </span>
                    <div className="grid grid-cols-1 gap-1.5">
                      {modalProductOptions.map((opt) => {
                        const selected = opt.key === modalSelectedOption.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => {
                              setModalSaleOptionKey(opt.key);
                              setSelectedSaleOptionByProductId((prev) => ({
                                ...prev,
                                [inspectItem.product.id]: opt.key,
                              }));
                            }}
                            className={`px-3 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                              selected
                                ? `${tokens.accentPillBg}`
                                : `${tokens.surfaceSubtle} ${tokens.textSecondary} hover:border-[#F5B900]/55`
                            }`}
                          >
                            <span className="font-semibold">
                              {getSaleOptionDisplayLabel(opt)}
                              {opt.factorToBase > 1
                                ? ` (${opt.factorToBase} un.)`
                                : ''}
                            </span>
                            <span className={`font-mono font-bold ${tokens.accentTextStrong}`}>
                              {formatCurrencyBRL(opt.unitPrice)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {inspectItem.kind === 'product' &&
              (inspectItem.product.addonGroups || [])
                .filter((g) => g.active)
                .map((group) => {
                  const selectedIds = modalAddonSelections[group.id] || [];
                  const toggleOption = (optionId: string) => {
                    setModalAddonSelections((prev) => {
                      const current = prev[group.id] || [];
                      const exists = current.includes(optionId);
                      const next = exists
                        ? current.filter((id) => id !== optionId)
                        : group.maxSelect === 1
                          ? [optionId]
                          : current.length < group.maxSelect
                            ? [...current, optionId]
                            : current;
                      return { ...prev, [group.id]: next };
                    });
                  };
                  return (
                    <section
                      key={group.id}
                      className={`rounded-xl ${tokens.surfaceSubtle} p-3 space-y-2`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <strong className={`text-xs ${tokens.textPrimary}`}>{group.name}</strong>
                        <span className={`text-[10px] ${tokens.textMuted}`}>
                          {group.isRequired ? 'Obrigatório' : 'Opcional'} · escolha{' '}
                          {group.minSelect} a {group.maxSelect}
                        </span>
                      </div>
                      {group.options
                        .filter((o) => o.active)
                        .map((option) => {
                          const checked = selectedIds.includes(option.id);
                          return (
                            <label
                              key={option.id}
                              className={`flex items-center justify-between gap-3 py-1 text-xs ${tokens.textSecondary} cursor-pointer`}
                            >
                              <span className="flex items-center gap-2">
                                <input
                                  type={group.maxSelect === 1 ? 'radio' : 'checkbox'}
                                  name={`addon-${group.id}`}
                                  checked={checked}
                                  onChange={() => toggleOption(option.id)}
                                  className="accent-[#F5B900]"
                                />
                                {option.name}
                              </span>
                              <span className="font-mono tabular-nums">
                                {option.price > 0
                                  ? `+${formatCurrencyBRL(option.price)}`
                                  : 'Grátis'}
                              </span>
                            </label>
                          );
                        })}
                    </section>
                  );
                })}

            <div>
              <label
                htmlFor="modal-item-note"
                className={`block text-xs font-medium ${tokens.textSecondary} mb-1.5`}
              >
                Observação (opcional)
              </label>
              <input
                id="modal-item-note"
                type="text"
                maxLength={200}
                value={modalNote}
                onChange={(e) => setModalNote(e.target.value)}
                placeholder={
                  isAdega
                    ? 'Ex: bem gelada, entregar na portaria...'
                    : 'Ex: sem cebola, maionese à parte...'
                }
                className={`w-full min-h-[42px] px-3 rounded-xl text-sm ${tokens.inputField}`}
              />
            </div>

            {checkoutError && (
              <div
                role="alert"
                className={`p-3 rounded-xl text-xs ${tokens.dangerBanner} ${tokens.dangerText}`}
              >
                {checkoutError}
              </div>
            )}

            {isModalUnavailable && (
              <div
                role="status"
                className={`p-3 rounded-xl text-xs font-semibold ${tokens.dangerBanner} ${tokens.dangerText}`}
              >
                Indisponível no estoque no momento.
              </div>
            )}

            {!isModalUnavailable && isAdega && !modalStockCheck.allowed && (
              <div
                role="status"
                className={`p-3 rounded-xl text-xs font-semibold ${tokens.warningBanner} ${tokens.warningText}`}
              >
                {modalStockCheck.message}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-1">
              <div className={`inline-flex items-center gap-2 ${tokens.stepperShell} rounded-xl p-1`}>
                <button
                  type="button"
                  disabled={isModalUnavailable}
                  onClick={() => setModalQty((q) => Math.max(1, q - 1))}
                  aria-label="Diminuir quantidade"
                  className={`w-9 h-9 rounded-lg ${tokens.stepperMinusBtn} flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed`}
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className={`w-6 text-center text-sm font-mono font-bold tabular-nums ${tokens.textPrimary}`}>
                  {modalQty}
                </span>
                <button
                  type="button"
                  disabled={isModalUnavailable}
                  onClick={() => setModalQty((q) => Math.min(99, q + 1))}
                  aria-label="Aumentar quantidade"
                  className={`w-9 h-9 rounded-lg ${tokens.stepperMinusBtn} flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed`}
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>

              <button
                type="button"
                disabled={isModalUnavailable || !modalStockCheck.allowed}
                onClick={() => {
                  if (isModalUnavailable || !modalStockCheck.allowed) {
                    return;
                  }
                  if (inspectItem.kind === 'product') {
                    const invalid = (inspectItem.product.addonGroups || []).find(
                      (g) =>
                        g.active &&
                        ((modalAddonSelections[g.id] || []).length < g.minSelect ||
                          (modalAddonSelections[g.id] || []).length > g.maxSelect),
                    );
                    if (invalid) {
                      setCheckoutError(
                        `Selecione entre ${invalid.minSelect} e ${invalid.maxSelect} opções em ${invalid.name}.`,
                      );
                      return;
                    }
                  }
                  setCheckoutError(null);
                  addItemFromDetailModal(
                    inspectItem.kind,
                    inspectItem.kind === 'combo'
                      ? inspectItem.combo.id
                      : inspectItem.product.id,
                    modalQty,
                    modalNote,
                    inspectItem.kind === 'product'
                      ? (inspectItem.product.addonGroups || [])
                          .filter((g) => (modalAddonSelections[g.id] || []).length > 0)
                          .map((g) => ({
                            groupId: g.id,
                            optionIds: modalAddonSelections[g.id] || [],
                          }))
                      : [],
                    modalSelectedOption
                      ? {
                          conversionSource: modalSelectedOption.conversionSource,
                          packagingConversionId:
                            modalSelectedOption.packagingConversionId,
                          unitLabel: modalSelectedOption.unitLabel,
                        }
                      : undefined,
                  );
                }}
                className={`flex-1 min-h-[46px] px-4 rounded-xl ${tokens.primaryBtn} disabled:opacity-45 text-xs sm:text-sm font-bold inline-flex items-center justify-between gap-2 cursor-pointer disabled:cursor-not-allowed transition-colors`}
              >
                <span>
                  {isModalUnavailable
                    ? 'Indisponível no estoque'
                    : 'Adicionar à sacola'}
                </span>
                <span className="font-mono tabular-nums">
                  {formatCurrencyBRL(
                    (inspectItem.kind === 'combo'
                      ? inspectItem.combo.salePrice
                      : (modalSelectedOption
                          ? modalSelectedOption.unitPrice
                          : inspectItem.product.unitPrice) +
                        (inspectItem.product.addonGroups || []).reduce(
                          (sum, group) =>
                            sum +
                            (modalAddonSelections[group.id] || []).reduce(
                              (groupSum, optionId) =>
                                groupSum +
                                (group.options.find((option) => option.id === optionId)
                                  ?.price || 0),
                              0,
                            ),
                          0,
                        )) * modalQty,
                  )}
                </span>
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {/* 18+ Legal Confirmation Modal for Adega */}
      {isAdega && showAgeModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirmação de maioridade"
          className={`fixed inset-0 z-[60] ${tokens.modalBackdrop} flex items-center justify-center p-4`}
        >
          <div className={`w-full max-w-md ${tokens.surfaceCard} !border-[#F5B900]/55 rounded-2xl p-5 space-y-4 shadow-[0_20px_50px_rgba(0,0,0,0.45)]`}>
            <div className="flex items-start gap-3">
              <div className={`w-10 h-10 rounded-xl ${tokens.accentPillBg} flex items-center justify-center shrink-0`}>
                <ShieldAlert className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h3 className={`font-display text-base font-extrabold ${tokens.textPrimary}`}>
                  Venda proibida a menores de 18 anos
                </h3>
                <p className={`text-xs ${tokens.textSecondary} leading-relaxed`}>
                  De acordo com a legislação brasileira, a venda de bebidas alcoólicas e produtos restritos para menores de 18 anos é proibida.
                </p>
              </div>
            </div>

            <div className={`p-3 rounded-xl ${tokens.surfaceSubtle} text-[11px] ${tokens.textMuted} leading-relaxed`}>
              A confirmação online declara sua maioridade, mas não dispensa a conferência de documento oficial com foto no momento da entrega ou retirada no balcão.
            </div>

            <label className={`flex items-start gap-2.5 text-xs ${tokens.textPrimary} cursor-pointer select-none`}>
              <input
                type="checkbox"
                checked={ageCheckChecked}
                onChange={(e) => setAgeCheckChecked(e.target.checked)}
                className="mt-0.5 accent-[#F5B900] w-4 h-4 shrink-0"
              />
              <span>
                Declaro ter 18 anos ou mais e estar ciente da conferência de documento com foto na entrega/retirada.
              </span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowAgeModal(false);
                  setPendingAgeAction(null);
                }}
                className={`min-h-[42px] px-4 rounded-xl ${tokens.secondaryPillBtn} text-xs font-semibold cursor-pointer`}
              >
                Agora não
              </button>
              <button
                type="button"
                disabled={!ageCheckChecked}
                onClick={handleConfirmAgeMajority}
                className={`min-h-[42px] px-4 rounded-xl ${tokens.primaryBtn} disabled:opacity-45 text-xs font-extrabold cursor-pointer disabled:cursor-not-allowed transition-colors`}
              >
                Tenho 18 anos ou mais
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Store Information & Menu Modal (opened by ≡ Menu or Informações button) */}
      {storeMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Informações do estabelecimento"
          onClick={(e) => {
            if (e.target === e.currentTarget) setStoreMenuOpen(false);
          }}
          className={`fixed inset-0 z-[55] ${tokens.modalBackdrop} flex items-end sm:items-center justify-center p-0 sm:p-4`}
        >
          <div className={`w-full max-w-md max-h-[90vh] overflow-y-auto ${tokens.surfaceCard} rounded-t-2xl sm:rounded-2xl p-5 space-y-4`}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className={`w-11 h-11 rounded-full border-2 border-[#F5B900] overflow-hidden flex items-center justify-center font-display font-extrabold text-base shrink-0 ${tokens.surfaceSubtle} ${tokens.textPrimary}`}>
                  {hasUsableImage(store.logoUrl) ? (
                    <img src={store.logoUrl} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <span>{getStoreMonogram(store.storeName)}</span>
                  )}
                </div>
                <div className="min-w-0">
                  <h3 className={`font-display text-base font-extrabold ${tokens.textPrimary} truncate`}>
                    {store.storeName}
                  </h3>
                  <p className={`text-xs font-semibold ${isClosed ? tokens.dangerText : tokens.successText}`}>
                    {isClosed ? 'Fechado no momento' : 'Aberto para pedidos'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setStoreMenuOpen(false)}
                aria-label="Fechar informações da loja"
                className={`w-9 h-9 rounded-full ${tokens.secondaryPillBtn} flex items-center justify-center cursor-pointer shrink-0`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className={`rounded-xl ${tokens.surfaceSubtle} p-3.5 space-y-2.5 text-xs`}>
              {store.address && (
                <div className="flex items-start gap-2.5">
                  <MapPin className={`w-4 h-4 ${tokens.accentText} shrink-0 mt-0.5`} aria-hidden="true" />
                  <div>
                    <p className={tokens.textMuted}>Endereço</p>
                    <p className={`font-semibold ${tokens.textPrimary}`}>{store.address}</p>
                  </div>
                </div>
              )}
              {store.openingHours && (
                <div className="flex items-start gap-2.5">
                  <Clock className={`w-4 h-4 ${tokens.accentText} shrink-0 mt-0.5`} aria-hidden="true" />
                  <div>
                    <p className={tokens.textMuted}>Horário de funcionamento</p>
                    <p className={`font-semibold ${tokens.textPrimary}`}>{store.openingHours}</p>
                  </div>
                </div>
              )}
              {store.phoneWhatsapp && (
                <div className="flex items-start gap-2.5">
                  <Phone className={`w-4 h-4 ${tokens.accentText} shrink-0 mt-0.5`} aria-hidden="true" />
                  <div>
                    <p className={tokens.textMuted}>Telefone / WhatsApp</p>
                    <p className={`font-semibold font-mono ${tokens.textPrimary}`}>{store.phoneWhatsapp}</p>
                  </div>
                </div>
              )}
              <div className="flex items-start gap-2.5">
                <Truck className={`w-4 h-4 ${tokens.accentText} shrink-0 mt-0.5`} aria-hidden="true" />
                <div>
                  <p className={tokens.textMuted}>Modalidades e pedido mínimo</p>
                  <p className={`font-semibold ${tokens.textPrimary}`}>
                    {store.acceptsDelivery && store.acceptsPickup
                      ? 'Entrega e Retirada disponível'
                      : !store.acceptsDelivery && store.acceptsPickup
                        ? 'Somente retirada no balcão'
                        : 'Somente entrega'}
                    {store.minimumOrderAmount > 0
                      ? ` · Pedido mín. ${formatCurrencyBRL(store.minimumOrderAmount)}`
                      : ''}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <MenuThemeToggle theme={theme} onToggle={toggleTheme} />
              <PWAInstallButton
                appName="MGW Cardápio Digital"
                installLabel="Instalar cardápio"
                tone={isDark ? 'dark' : 'light'}
                showManualFallback
              />
            </div>

            {whatsappStoreUrl && (
              <a
                href={whatsappStoreUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`w-full min-h-[44px] px-4 rounded-full text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors ${tokens.whatsappBtn}`}
              >
                <MessageCircle className="w-4 h-4 text-[#22C55E]" aria-hidden="true" />
                <span>Falar no WhatsApp</span>
              </a>
            )}
          </div>
        </div>
      )}

      {/* Sequence 9: Fixed Bottom Cart Bar ("Meu Pedido") */}
      {!mobileCartOpen && !inspectItem && (
        <div className={`lg:hidden fixed bottom-0 left-0 right-0 z-40 px-3.5 pt-2 pb-[max(0.65rem,env(safe-area-inset-bottom))] ${tokens.bottomBarBg}`}>
          <div className="max-w-lg mx-auto flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`relative w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                  isDark
                    ? 'bg-[#1D2230] border border-[#2C3344]'
                    : 'bg-[#FFF7DB] border border-[#F5B900]/45'
                }`}
              >
                <ShoppingCart className="w-5 h-5 text-[#F5B900]" aria-hidden="true" />
                <span
                  aria-hidden="true"
                  className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#EF4444] text-white text-[10px] font-extrabold font-mono tabular-nums flex items-center justify-center shadow-sm"
                >
                  {cartSummary.totalItemsCount}
                </span>
              </div>
              <div className="min-w-0">
                <p className={`text-sm font-extrabold ${tokens.textPrimary} leading-tight`}>Meu Pedido</p>
                <p className={`text-xs ${tokens.textSecondary} font-mono tabular-nums truncate`}>
                  {cartSummary.totalItemsCount}{' '}
                  {cartSummary.totalItemsCount === 1 ? 'item' : 'itens'} · {formatCurrencyBRL(cartSummary.totalAmount)}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setMobileCartOpen(true)}
              className={`min-h-[40px] px-4.5 rounded-full ${tokens.primaryBtn} text-xs sm:text-sm font-extrabold inline-flex items-center gap-1 cursor-pointer transition-colors shrink-0 whitespace-nowrap`}
            >
              <span>Ver Carrinho</span>
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
