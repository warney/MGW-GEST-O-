import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Banknote,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  CreditCard,
  Crown,
  CupSoda,
  Flame,
  Hamburger,
  Layers,
  MapPin,
  MessageCircle,
  Minus,
  Package,
  Phone,
  Plus,
  PlusCircle,
  QrCode,
  RefreshCw,
  Repeat2,
  Search,
  TrendingUp,
  Share2,
  ShieldAlert,
  ShoppingBag,
  ShoppingCart,
  Store,
  ThumbsUp,
  Trash2,
  Truck,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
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
  formatDeliveryFeeRuleLabel,
  getPublicServedNeighborhoodOptions,
  resolveDeliveryCoverageAndFee,
} from '../utils/deliveryRegions';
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
  computeCashChangeAmount,
  computeComboSavings,
  computeMenuCategoryCounts,
  CUSTOMER_PROFILE_STORAGE_KEY,
  formatCategorySectionTitle,
  formatCategoryTabLabel,
  formatComboComposition,
  formatProductVolumeBadge,
  getAdegaProductStockPresentation,
  getStoreMonogram,
  groupProductsByCategory,
  isBeverageCategory,
  matchesAdegaComboSearch,
  matchesAdegaProductSearch,
  parseStoredCart,
  parseStoredCustomerProfile,
  type PublicProductSaleOption,
  resolveComboPromoBadges,
  serializeStoredCart,
  serializeStoredCustomerProfile,
  shouldShowComboComposition,
  splitComboTitleHighlight,
} from '../utils/menuPresentation';

interface PublicMenuViewProps {
  slug?: string;
  onOrderCreated: (trackingToken: string) => void;
  initialPayload?: PublicDigitalMenuPayload | null;
  initialActiveOrders?: StoredTrackedOrder[];
}

type MenuCategoryFilter = 'all' | 'combos' | string;

type CheckoutStep = 'cart' | 'details' | 'review';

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
    <span className="pointer-events-none absolute top-2 left-2 z-10 inline-flex items-center gap-1.5 rounded-full bg-[#0B0D11]/88 backdrop-blur-sm border border-[#F5B900]/35 px-2 py-1 shadow-[0_4px_12px_rgba(0,0,0,0.55)]">
      <span className="w-5 h-5 rounded-full bg-[#F5B900] text-[#0B0D11] flex items-center justify-center shrink-0">
        <Icon className="w-3 h-3 stroke-[2.4]" aria-hidden="true" />
      </span>
      <span className="flex flex-col leading-none text-left">
        <span className="text-[9px] font-extrabold tracking-wide text-[#F5B900] uppercase">
          {badge.line1}
        </span>
        <span className="text-[8.5px] font-extrabold tracking-wide text-white uppercase mt-0.5">
          {badge.line2}
        </span>
      </span>
    </span>
  );
}

export function PublicMenuView({
  slug,
  onOrderCreated,
  initialPayload,
  initialActiveOrders,
}: PublicMenuViewProps) {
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

  const [payload, setPayload] = useState<PublicDigitalMenuPayload | null>(initialPayload ?? null);
  const [merchandising, setMerchandising] = useState<PublicMenuMerchandisingPayload>({ customerItems: [], bestSellers: [] });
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
        initialStoredProfile?.deliveryNeighborhood,
    ),
  );

  const [checkoutStep, setCheckoutStep] = useState<CheckoutStep>('cart');
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);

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

  useEffect(() => {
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
        token = savedToken;
        setHistoryToken(savedToken);
      }
    } catch { /* Storage indisponível: usa token desta sessão. */ }
    void fetchPublicMenuMerchandising(store.slug, token, customerPhone)
      .then((result) => { if (!cancelled) setMerchandising(result); })
      .catch(() => { if (!cancelled) setMerchandising((current) => ({ ...current, customerItems: [] })); });
    return () => { cancelled = true; };
  }, [store?.slug, historyToken, customerPhone]);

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
    if (!inspectItem && !mobileCartOpen && !showAgeModal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (showAgeModal) {
          setShowAgeModal(false);
          setPendingAgeAction(null);
        } else if (inspectItem) {
          setInspectItem(null);
        } else if (mobileCartOpen) {
          setMobileCartOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectItem, mobileCartOpen, showAgeModal]);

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

  const coverageResolution = useMemo(() => {
    if (!store) return null;
    return resolveDeliveryCoverageAndFee({
      fulfillmentType,
      neighborhood: deliveryNeighborhood,
      city: deliveryCity,
      address: deliveryAddress,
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
    deliveryAddress,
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
          deliveryAddress,
          deliveryReference,
          deliveryNeighborhood,
          deliveryCity,
          deliveryRegionId,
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
    setDeliveryReference('');
    setDeliveryNeighborhood('');
    setDeliveryCity('');
    setDeliveryRegionId('');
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

  function handleAdvanceToReview(e: React.FormEvent) {
    e.preventDefault();
    if (!store) return;

    const validation = validateCheckoutPayload(
      {
        slug: store.slug,
        customerName,
        customerPhone,
        fulfillmentType,
        deliveryAddress,
        deliveryReference,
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
        customerNote,
        ageConfirmed: isAdega ? ageConfirmed : true,
      },
      cartSummary,
      store,
      coverageResolution,
      { businessSegment: storeSegment },
    );

    if (!validation.valid) {
      if (isAdega && !ageConfirmed) {
        setShowAgeModal(true);
      }
      setCheckoutError(validation.error ?? 'Verifique os dados do pedido.');
      return;
    }

    persistCustomerProfile();
    setCheckoutError(null);
    setCheckoutStep('review');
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
        fulfillmentType === 'delivery' ? deliveryAddress.trim() : '',
      deliveryReference:
        fulfillmentType === 'delivery' ? deliveryReference.trim() : '',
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
      <div className="min-h-screen bg-[#0A0C10] text-[#F3F4F6] p-4 sm:p-6">
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="h-52 rounded-2xl bg-[#14171F] border border-[#242936] animate-pulse" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 space-y-4">
              <div className="h-24 rounded-2xl bg-[#14171F] border border-[#242936] animate-pulse" />
              <div className="grid grid-cols-1 gap-3.5">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-32 rounded-2xl bg-[#14171F] border border-[#242936] animate-pulse"
                  />
                ))}
              </div>
            </div>
            <div className="hidden lg:block lg:col-span-5 h-72 rounded-2xl bg-[#14171F] border border-[#242936] animate-pulse" />
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#0A0C10] text-[#F3F4F6] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#14171F] border border-[#242936] rounded-2xl p-6 text-center space-y-4">
          <AlertCircle className="w-8 h-8 text-[#EF4444] mx-auto" />
          <div className="space-y-1">
            <h1 className="text-base font-bold text-[#F3F4F6]">
              Não foi possível abrir o cardápio
            </h1>
            <p className="text-xs text-[#A0A8B8]">{loadError}</p>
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
      <div className="min-h-screen bg-[#0A0C10] text-[#F3F4F6] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#14171F] border border-[#242936] rounded-2xl p-6 text-center space-y-3">
          <Store className="w-8 h-8 text-[#F5B900] mx-auto" />
          <h1 className="text-lg font-bold text-[#F3F4F6]">
            Cardápio indisponível no momento
          </h1>
          <p className="text-xs text-[#A0A8B8]">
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
  const minimumProgressPct =
    cartSummary.minimumOrderAmount > 0
      ? Math.min(
          100,
          Math.round((cartSummary.subtotal / cartSummary.minimumOrderAmount) * 100),
        )
      : 100;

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
  const infoStripCount = [
    Boolean(store.openingHours),
    Boolean(store.address),
    Boolean(store.phoneWhatsapp),
  ].filter(Boolean).length;
  const cartPanelContent = (
    <div className="space-y-4">
      <div className="flex items-center justify-between border-b border-[#242936] pb-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <ShoppingCart className="w-4 h-4 text-[#F5B900]" />
            <h2 className="text-sm font-bold text-[#F3F4F6]">
              {checkoutStep === 'cart'
                ? 'Meu Pedido'
                : checkoutStep === 'details'
                  ? 'Entrega e Pagamento'
                  : 'Revisar e Confirmar Pedido'}
            </h2>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-[#9CA3AF]">
            <span className={checkoutStep === 'cart' ? 'text-[#F5B731] font-semibold' : ''}>
              1. Sacola
            </span>
            <span aria-hidden="true">·</span>
            <span className={checkoutStep === 'details' ? 'text-[#F5B731] font-semibold' : ''}>
              2. Dados
            </span>
            <span aria-hidden="true">·</span>
            <span className={checkoutStep === 'review' ? 'text-[#F5B731] font-semibold' : ''}>
              3. Confirmar
            </span>
          </div>
        </div>
        {cartSummary.totalItemsCount > 0 && (
          <span className="text-xs font-mono tabular-nums text-[#9CA3AF]">
            {cartSummary.totalItemsCount}{' '}
            {cartSummary.totalItemsCount === 1 ? 'item' : 'itens'}
          </span>
        )}
      </div>

      {isClosed && (
        <div className="p-3 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#FCA5A5]">
          {isAdega
            ? 'O estabelecimento está fechado no momento. Você pode consultar o catálogo, mas o envio de pedidos está temporariamente indisponível.'
            : 'A lanchonete está fechada no momento. Você pode consultar o cardápio, mas o envio de pedidos está temporariamente indisponível.'}
        </div>
      )}

      {cartSummary.missingItems.length > 0 && (
        <div className="p-3 rounded-xl bg-[#F5B731]/10 border border-[#F5B731]/30 text-xs text-[#FCD34D]">
          Alguns itens selecionados ficaram indisponíveis e foram removidos do cálculo.
        </div>
      )}

      {isAdega && cartSummary.stockErrors.length > 0 && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#FCA5A5] space-y-1"
        >
          {cartSummary.stockErrors.map((errMsg, idx) => (
            <p key={idx}>{errMsg}</p>
          ))}
        </div>
      )}

      {checkoutError && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#FCA5A5]"
        >
          {checkoutError}
        </div>
      )}

      {cartSummary.lines.length === 0 ? (
        <div className="py-8 text-center space-y-2.5">
          <div className="w-12 h-12 rounded-2xl bg-[#181C24] border border-[#232834] flex items-center justify-center mx-auto">
            <ShoppingBag className="w-5 h-5 text-[#F5B731]" />
          </div>
          <p className="text-sm font-semibold text-[#F3F4F6]">
            Sua sacola está vazia
          </p>
          <p className="text-xs text-[#9CA3AF] max-w-[240px] mx-auto">
            {isAdega
              ? 'Escolha bebidas, gelo ou combos da adega para montar seu pedido em segundos.'
              : 'Escolha combos ou lanches do cardápio para montar seu pedido em segundos.'}
          </p>
        </div>
      ) : checkoutStep === 'cart' ? (
        <>
          <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
            {cartSummary.lines.map((line) => (
              <div
                key={line.lineKey}
                className={`p-3 rounded-xl bg-[#0B0D11] border space-y-2 ${
                  line.stockExceedsAvailable
                    ? 'border-[#EF4444]/60'
                    : 'border-[#232834]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#F3F4F6] truncate">
                      {line.name}
                    </p>
                    {line.kind === 'product' &&
                      (line.conversionFactor > 1 ||
                        (isAdega && line.unitLabel && line.unitLabel !== 'unidade')) && (
                        <p className="text-[10px] font-semibold text-[#F5B900] mt-0.5">
                          {line.unitLabel}
                          {line.conversionFactor > 1
                            ? ` · Consome ${formatStockQty(line.baseQuantity, 'un')} do estoque`
                            : ''}
                        </p>
                      )}
                    {line.selectedAddons.map((group) => (
                      <p key={group.groupId} className="text-[11px] text-[#D1D5DB] mt-1">
                        <span className="text-[#F5B731]">{group.groupName}:</span>{' '}
                        {group.options.map((option) => option.name).join(', ')}
                      </p>
                    ))}
                    <p className="text-[11px] text-[#9CA3AF] font-mono tabular-nums mt-0.5">
                      {formatCurrencyBRL(line.unitPrice)} cada · Total{' '}
                      <span className="text-[#F5B731] font-semibold">
                        {formatCurrencyBRL(line.lineTotal)}
                      </span>
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        updateItemQuantity(line.kind, line.id, -1, {
                          conversionSource: line.conversionSource,
                          packagingConversionId: line.packagingConversionId,
                          unitLabel: line.unitLabel,
                        })
                      }
                      aria-label={`Remover 1 ${line.name}`}
                      className="w-8 h-8 rounded-lg bg-[#181C24] border border-[#232834] flex items-center justify-center text-[#F3F4F6] hover:border-[#F5B731]/50 cursor-pointer transition-colors"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-6 text-center text-xs font-mono font-bold tabular-nums text-[#F3F4F6]">
                      {line.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updateItemQuantity(line.kind, line.id, 1, {
                          conversionSource: line.conversionSource,
                          packagingConversionId: line.packagingConversionId,
                          unitLabel: line.unitLabel,
                        })
                      }
                      aria-label={`Adicionar 1 ${line.name}`}
                      className="w-8 h-8 rounded-lg bg-[#181C24] border border-[#232834] flex items-center justify-center text-[#F3F4F6] hover:border-[#F5B731]/50 cursor-pointer transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        removeItem(
                          line.kind,
                          line.id,
                          line.conversionSource,
                          line.packagingConversionId,
                        )
                      }
                      aria-label={`Excluir ${line.name} do carrinho`}
                      className="w-8 h-8 rounded-lg text-[#9CA3AF] hover:text-[#F87171] flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <input
                  type="text"
                  maxLength={200}
                  value={line.note}
                  onChange={(e) =>
                    updateItemNote(
                      line.kind,
                      line.id,
                      e.target.value,
                      line.conversionSource,
                      line.packagingConversionId,
                    )
                  }
                  placeholder={
                    isAdega
                      ? 'Observação do item (ex: bem gelada, entregar na portaria)'
                      : 'Observação do item (ex: sem cebola, bem passado)'
                  }
                  aria-label={`Observação para ${line.name}`}
                  className="w-full min-h-[34px] px-2.5 rounded-lg bg-[#12151C] border border-[#232834] focus:border-[#F5B731] focus:outline-none text-xs text-[#F3F4F6] placeholder:text-[#6B7280]"
                />
              </div>
            ))}
          </div>

          {/* Fulfillment selector */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#D1D5DB]">
              Como deseja receber?
            </span>
            <div className="grid grid-cols-2 gap-2">
              {store.acceptsDelivery && (
                <button
                  type="button"
                  onClick={() => setFulfillmentType('delivery')}
                  className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                    fulfillmentType === 'delivery'
                      ? 'bg-[#F5B731] border-[#F5B731] text-[#0B0D11]'
                      : 'bg-[#0B0D11] border-[#232834] text-[#D1D5DB] hover:border-[#374151]'
                  }`}
                >
                  {coverageResolution &&
                  fulfillmentType === 'delivery' &&
                  (deliveryNeighborhood.trim() || deliveryAddress.trim() || !usesRegionalPricing)
                    ? cartSummary.deliveryFee <= 0
                      ? 'Entrega (Grátis)'
                      : `Entrega (${formatCurrencyBRL(cartSummary.deliveryFee)})`
                    : usesRegionalPricing
                      ? 'Entrega (por bairro)'
                      : `Entrega (${store.deliveryFee <= 0 ? 'Grátis' : formatCurrencyBRL(store.deliveryFee)})`}
                </button>
              )}
              {store.acceptsPickup && (
                <button
                  type="button"
                  onClick={() => setFulfillmentType('pickup')}
                  className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                    fulfillmentType === 'pickup'
                      ? 'bg-[#F5B731] border-[#F5B731] text-[#0B0D11]'
                      : 'bg-[#0B0D11] border-[#232834] text-[#D1D5DB] hover:border-[#374151]'
                  }`}
                >
                  Retirada no balcão
                </button>
              )}
            </div>

            {fulfillmentType === 'delivery' &&
              usesRegionalPricing &&
              servedNeighborhoodOptions.length > 0 && (
                <div className="pt-1 space-y-1.5">
                  <label
                    htmlFor="cart-neighborhood-select"
                    className="block text-[11px] font-medium text-[#9CA3AF]"
                  >
                    Simular taxa por bairro (opcional aqui)
                  </label>
                  <select
                    id="cart-neighborhood-select"
                    value={
                      coverageResolution?.matchedRegion && coverageResolution.matchedNeighborhood
                        ? `${coverageResolution.matchedRegion.id}::${coverageResolution.matchedNeighborhood}`
                        : ''
                    }
                    onChange={(e) => handleSelectServedNeighborhood(e.target.value)}
                    className="w-full min-h-[38px] px-3 rounded-xl bg-[#0B0D11] border border-[#232834] focus:border-[#F5B731] focus:outline-none text-xs text-[#F3F4F6]"
                  >
                    <option value="">Selecione seu bairro para calcular a taxa...</option>
                    {servedNeighborhoodOptions.map((opt) => (
                      <option
                        key={`${opt.regionId}::${opt.neighborhood}`}
                        value={`${opt.regionId}::${opt.neighborhood}`}
                      >
                        {opt.neighborhood} ({opt.city}) —{' '}
                        {opt.deliveryFee <= 0 ? 'Grátis' : formatCurrencyBRL(opt.deliveryFee)}
                        {opt.isAvailableNow ? '' : ` · ${opt.unavailableReason}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}

            {fulfillmentType === 'delivery' &&
              coverageResolution &&
              coverageResolution.freeDeliveryApplied && (
                <div className="px-3 py-2 rounded-xl bg-[#22C55E]/10 border border-[#22C55E]/30 text-[11px] font-semibold text-[#4ADE80]">
                  Entrega grátis aplicada neste pedido!
                </div>
              )}

            {fulfillmentType === 'delivery' &&
              coverageResolution &&
              !coverageResolution.freeDeliveryApplied &&
              coverageResolution.missingForFreeDelivery > 0 && (
                <div className="px-3 py-2 rounded-xl bg-[#F5B731]/10 border border-[#F5B731]/30 text-[11px] text-[#FCD34D] font-mono tabular-nums">
                  Faltam {formatCurrencyBRL(coverageResolution.missingForFreeDelivery)} em itens para ganhar entrega grátis!
                </div>
              )}

            {fulfillmentType === 'delivery' &&
              coverageResolution &&
              !coverageResolution.available &&
              coverageResolution.reasonCode !== 'missing_neighborhood' && (
                <div className="p-2.5 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 text-[11px] text-[#FCA5A5] space-y-1.5">
                  <p>{coverageResolution.message}</p>
                  {store.acceptsPickup && (
                    <button
                      type="button"
                      onClick={() => setFulfillmentType('pickup')}
                      className="text-[11px] font-bold text-[#F5B731] hover:underline cursor-pointer"
                    >
                      Trocar para Retirada no balcão
                    </button>
                  )}
                </div>
              )}
          </div>

          {/* Totals */}
          <div className="p-3.5 rounded-xl bg-[#0B0D11] border border-[#232834] space-y-1.5 text-xs">
            <div className="flex justify-between text-[#9CA3AF]">
              <span>Subtotal dos itens</span>
              <span className="font-mono tabular-nums text-[#F3F4F6]">
                {formatCurrencyBRL(cartSummary.subtotal)}
              </span>
            </div>
            <div className="flex justify-between items-start gap-2 text-[#9CA3AF]">
              <span>
                {fulfillmentType === 'delivery' ? 'Taxa de entrega' : 'Retirada'}
                {fulfillmentType === 'delivery' &&
                  coverageResolution?.matchedRegion?.name && (
                    <span className="block text-[10px] text-[#9CA3AF]">
                      {coverageResolution.matchedNeighborhood || coverageResolution.matchedRegion.name}
                      {coverageResolution.estimatedTime
                        ? ` · ${coverageResolution.estimatedTime}`
                        : ''}
                    </span>
                  )}
              </span>
              <span className="font-mono tabular-nums text-[#F3F4F6] shrink-0">
                {fulfillmentType === 'pickup'
                  ? 'Grátis'
                  : usesRegionalPricing &&
                      !coverageResolution?.matchedRegion &&
                      coverageResolution?.reasonCode === 'missing_neighborhood'
                    ? 'A calcular'
                    : cartSummary.deliveryFee <= 0
                      ? 'Grátis'
                      : formatCurrencyBRL(cartSummary.deliveryFee)}
              </span>
            </div>
            <div className="flex justify-between text-sm font-bold text-[#F3F4F6] pt-1.5 border-t border-[#232834]">
              <span>Total</span>
              <span className="text-[#F5B731] font-mono tabular-nums">
                {formatCurrencyBRL(cartSummary.totalAmount)}
              </span>
            </div>
          </div>

          {cartSummary.belowMinimum && (
            <div className="p-3 rounded-xl bg-[#F5B731]/10 border border-[#F5B731]/30 space-y-1.5">
              <p className="text-xs text-[#F5B731] font-mono tabular-nums">
                Faltam {formatCurrencyBRL(cartSummary.missingForMinimum)} para atingir o pedido mínimo de{' '}
                {formatCurrencyBRL(cartSummary.minimumOrderAmount)}.
              </p>
              <div className="h-1.5 rounded-full bg-[#0B0D11] overflow-hidden">
                <div
                  className="h-full bg-[#F5B731] rounded-full transition-all duration-200"
                  style={{ width: `${minimumProgressPct}%` }}
                />
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={isClosed || cartSummary.belowMinimum || (isAdega && cartSummary.hasStockIssues)}
            onClick={() => {
              const proceed = () => {
                setCheckoutError(null);
                setCheckoutStep('details');
              };
              if (isAdega && !ageConfirmed) {
                runWithAgeGate(proceed);
                return;
              }
              proceed();
            }}
            className="w-full min-h-[46px] px-4 rounded-xl bg-[#F5B731] hover:bg-[#FCD34D] text-[#0B0D11] text-sm font-bold cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isClosed
              ? 'Loja fechada no momento'
              : isAdega && cartSummary.hasStockIssues
                ? 'Ajuste o estoque dos itens para continuar'
                : 'Continuar para entrega e pagamento'}
          </button>
        </>
      ) : checkoutStep === 'details' ? (
        <form onSubmit={handleAdvanceToReview} className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setCheckoutError(null);
                setCheckoutStep('cart');
              }}
              className="text-xs text-[#F5B731] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Voltar para sacola
            </button>

            {hasSavedProfile && (
              <button
                type="button"
                onClick={clearSavedCustomerProfile}
                className="text-[11px] text-[#9CA3AF] hover:text-[#F3F4F6] underline cursor-pointer"
              >
                Limpar dados salvos
              </button>
            )}
          </div>

          <div>
            <label
              htmlFor="ck-name"
              className="block text-xs font-medium text-[#D1D5DB] mb-1"
            >
              Seu nome *
            </label>
            <input
              id="ck-name"
              type="text"
              required
              maxLength={80}
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Ex: João Silva"
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0D11] border border-[#232834] focus:border-[#F5B731] focus:outline-none text-sm text-[#F3F4F6]"
            />
          </div>

          <div>
            <label
              htmlFor="ck-phone"
              className="block text-xs font-medium text-[#D1D5DB] mb-1"
            >
              WhatsApp / Telefone *
            </label>
            <input
              id="ck-phone"
              type="tel"
              required
              maxLength={24}
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="(11) 99999-9999"
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0D11] border border-[#232834] focus:border-[#F5B731] focus:outline-none text-sm text-[#F3F4F6] font-mono"
            />
          </div>

          {fulfillmentType === 'delivery' && (
            <>
              {usesRegionalPricing && servedNeighborhoodOptions.length > 0 && (
                <div>
                  <label
                    htmlFor="ck-neighborhood-select"
                    className="block text-xs font-medium text-[#D1D5DB] mb-1"
                  >
                    Selecione o bairro atendido *
                  </label>
                  <select
                    id="ck-neighborhood-select"
                    value={
                      coverageResolution?.matchedRegion && coverageResolution.matchedNeighborhood
                        ? `${coverageResolution.matchedRegion.id}::${coverageResolution.matchedNeighborhood}`
                        : deliveryNeighborhood.trim()
                          ? '__other__'
                          : ''
                    }
                    onChange={(e) => handleSelectServedNeighborhood(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0D11] border border-[#232834] focus:border-[#F5B731] focus:outline-none text-sm text-[#F3F4F6]"
                  >
                    <option value="">Escolha seu bairro...</option>
                    {servedNeighborhoodOptions.map((opt) => (
                      <option
                        key={`${opt.regionId}::${opt.neighborhood}`}
                        value={`${opt.regionId}::${opt.neighborhood}`}
                      >
                        {opt.neighborhood} ({opt.city}) —{' '}
                        {opt.deliveryFee <= 0 ? 'Grátis' : formatCurrencyBRL(opt.deliveryFee)}
                        {opt.isAvailableNow ? '' : ` · ${opt.unavailableReason}`}
                      </option>
                    ))}
                    <option value="__other__">Outro bairro (digitar manualmente)</option>
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="ck-neighborhood"
                    className="block text-xs font-medium text-[#D1D5DB] mb-1"
                  >
                    Bairro {usesRegionalPricing ? '*' : '(opcional)'}
                  </label>
                  <input
                    id="ck-neighborhood"
                    type="text"
                    required={usesRegionalPricing}
                    maxLength={100}
                    value={deliveryNeighborhood}
                    onChange={(e) => {
                      setDeliveryNeighborhood(e.target.value);
                      setDeliveryRegionId('');
                    }}
                    placeholder="Ex: Centro, Cidade Nova"
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0D11] border border-[#232834] focus:border-[#F5B731] focus:outline-none text-sm text-[#F3F4F6]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="ck-city"
                    className="block text-xs font-medium text-[#D1D5DB] mb-1"
                  >
                    Cidade / Município (opcional)
                  </label>
                  <input
                    id="ck-city"
                    type="text"
                    maxLength={100}
                    value={deliveryCity}
                    onChange={(e) => {
                      setDeliveryCity(e.target.value);
                      setDeliveryRegionId('');
                    }}
                    placeholder="Ex: Manaus"
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0D11] border border-[#232834] focus:border-[#F5B731] focus:outline-none text-sm text-[#F3F4F6]"
                  />
                </div>
              </div>

              {coverageResolution && !coverageResolution.available && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#FCA5A5] space-y-1.5"
                >
                  <p>{coverageResolution.message}</p>
                  {store.acceptsPickup && (
                    <button
                      type="button"
                      onClick={() => {
                        setCheckoutError(null);
                        setFulfillmentType('pickup');
                      }}
                      className="text-xs font-bold text-[#F5B731] hover:underline cursor-pointer"
                    >
                      Trocar para Retirada no balcão
                    </button>
                  )}
                </div>
              )}

              {coverageResolution &&
                coverageResolution.available &&
                (coverageResolution.matchedRegion || usesRegionalPricing) && (
                  <div className="p-3 rounded-xl bg-[#22C55E]/10 border border-[#22C55E]/25 text-xs text-[#E5E7EB] space-y-0.5">
                    <p className="font-semibold text-[#4ADE80]">
                      {coverageResolution.matchedRegion
                        ? `Área atendida: ${coverageResolution.matchedRegion.name} (${coverageResolution.matchedCity || coverageResolution.matchedRegion.city})`
                        : coverageResolution.message}
                    </p>
                    <p className="text-[11px] text-[#D1D5DB] font-mono tabular-nums">
                      Taxa:{' '}
                      {coverageResolution.appliedDeliveryFee <= 0
                        ? 'Grátis'
                        : formatCurrencyBRL(coverageResolution.appliedDeliveryFee)}{' '}
                      · {formatDeliveryFeeRuleLabel(coverageResolution.feeRule, coverageResolution.freeDeliveryApplied)}
                      {coverageResolution.estimatedTime
                        ? ` · Previsão: ${coverageResolution.estimatedTime}`
                        : ''}
                    </p>
                  </div>
                )}

              <div>
                <label
                  htmlFor="ck-address"
                  className="block text-xs font-medium text-[#D1D5DB] mb-1"
                >
                  Endereço completo para entrega *
                </label>
                <input
                  id="ck-address"
                  type="text"
                  required
                  maxLength={200}
                  value={deliveryAddress}
                  onChange={(e) => setDeliveryAddress(e.target.value)}
                  placeholder="Rua, número, bairro"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0D11] border border-[#232834] focus:border-[#F5B731] focus:outline-none text-sm text-[#F3F4F6]"
                />
              </div>

              <div>
                <label
                  htmlFor="ck-reference"
                  className="block text-xs font-medium text-[#D1D5DB] mb-1"
                >
                  Complemento / ponto de referência (opcional)
                </label>
                <input
                  id="ck-reference"
                  type="text"
                  maxLength={140}
                  value={deliveryReference}
                  onChange={(e) => setDeliveryReference(e.target.value)}
                  placeholder="Apto, casa dos fundos, próximo a..."
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0D11] border border-[#232834] focus:border-[#F5B731] focus:outline-none text-sm text-[#F3F4F6]"
                />
              </div>
            </>
          )}

          <div>
            <span className="block text-xs font-medium text-[#D1D5DB] mb-1.5">
              Forma de pagamento *
            </span>
            <div className="grid grid-cols-3 gap-2">
              {([
                { id: 'Pix', icon: QrCode },
                { id: 'Dinheiro', icon: Banknote },
                { id: 'Cartão', icon: CreditCard },
              ] as const).map(({ id: pm, icon: PayIcon }) => (
                <button
                  key={pm}
                  type="button"
                  onClick={() => setPaymentMethod(pm)}
                  className={`min-h-[44px] px-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
                    paymentMethod === pm
                      ? 'bg-[#F5B731] border-[#F5B731] text-[#0B0D11]'
                      : 'bg-[#0B0D11] border-[#232834] text-[#D1D5DB] hover:border-[#374151]'
                  }`}
                >
                  <PayIcon className="w-3.5 h-3.5 shrink-0" />
                  <span>{pm}</span>
                </button>
              ))}
            </div>
            {paymentMethod === 'Pix' && store.pixKey.trim().length > 0 && (
              <p className="text-[11px] text-[#9CA3AF] mt-1.5">
                Após enviar o pedido, você poderá copiar a chave Pix ou pagar na entrega/retirada.
              </p>
            )}
          </div>

          {paymentMethod === 'Dinheiro' && (
            <div className="space-y-1">
              <label
                htmlFor="ck-change"
                className="block text-xs font-medium text-[#D1D5DB]"
              >
                Troco para quanto? (deixe vazio se não precisar)
              </label>
              <input
                id="ck-change"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={changeForInput}
                onChange={(e) => setChangeForInput(e.target.value)}
                placeholder={`Ex: ${Math.ceil(cartSummary.totalAmount / 10) * 10}`}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0D11] border border-[#232834] focus:border-[#F5B731] focus:outline-none text-sm text-[#F3F4F6] font-mono tabular-nums"
              />
              {cashChangeReturn !== null && (
                <p className="text-[11px] text-[#22C55E] font-mono tabular-nums">
                  Troco a levar: {formatCurrencyBRL(cashChangeReturn)}
                </p>
              )}
            </div>
          )}

          <div>
            <label
              htmlFor="ck-note"
              className="block text-xs font-medium text-[#D1D5DB] mb-1"
            >
              Observação geral do pedido (opcional)
            </label>
            <textarea
              id="ck-note"
              rows={2}
              maxLength={240}
              value={customerNote}
              onChange={(e) => setCustomerNote(e.target.value)}
              placeholder={
                isAdega
                  ? 'Algum recado extra para a separação ou entrega?'
                  : 'Algum recado extra para a cozinha ou entrega?'
              }
              className="w-full px-3 py-2 rounded-xl bg-[#0B0D11] border border-[#232834] focus:border-[#F5B731] focus:outline-none text-sm text-[#F3F4F6]"
            />
          </div>

          <button
            type="submit"
            disabled={isClosed}
            className="w-full min-h-[46px] px-4 rounded-xl bg-[#F5B731] hover:bg-[#FCD34D] text-[#0B0D11] text-sm font-bold cursor-pointer transition-colors disabled:opacity-50"
          >
            Revisar pedido
          </button>
        </form>
      ) : (
        /* Final Confirmation Step */
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => {
              setCheckoutError(null);
              setCheckoutStep('details');
            }}
            className="text-xs text-[#F5B731] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Alterar dados
          </button>

          <div className="p-3.5 rounded-xl bg-[#0B0D11] border border-[#232834] space-y-2.5 text-xs">
            <div>
              <p className="text-[#9CA3AF]">Cliente</p>
              <p className="font-semibold text-[#F3F4F6]">
                {customerName.trim()} · {customerPhone.trim()}
              </p>
            </div>

            <div>
              <p className="text-[#9CA3AF]">Recebimento</p>
              <p className="font-semibold text-[#F3F4F6]">
                {fulfillmentType === 'delivery'
                  ? `Entrega: ${deliveryAddress.trim()}${
                      deliveryReference.trim()
                        ? ` (${deliveryReference.trim()})`
                        : ''
                    }`
                  : `Retirada no balcão${store.address ? ` · ${store.address}` : ''}`}
              </p>
              {fulfillmentType === 'delivery' &&
                (coverageResolution?.matchedNeighborhood ||
                  deliveryNeighborhood.trim() ||
                  coverageResolution?.matchedRegion) && (
                  <p className="text-[11px] text-[#9CA3AF] mt-0.5">
                    Bairro:{' '}
                    {coverageResolution?.matchedNeighborhood ||
                      deliveryNeighborhood.trim() ||
                      coverageResolution?.matchedRegion?.name}
                    {(coverageResolution?.matchedCity || deliveryCity.trim())
                      ? ` · ${coverageResolution?.matchedCity || deliveryCity.trim()}`
                      : ''}
                    {coverageResolution?.estimatedTime
                      ? ` · Previsão ${coverageResolution.estimatedTime}`
                      : ''}
                  </p>
                )}
            </div>

            <div>
              <p className="text-[#9CA3AF]">Pagamento</p>
              <p className="font-semibold text-[#F3F4F6]">
                {paymentMethod}
                {paymentMethod === 'Dinheiro' && parsedChangeFor
                  ? ` · Troco para ${formatCurrencyBRL(parsedChangeFor)}`
                  : ''}
              </p>
            </div>

            <div className="border-t border-[#232834] pt-2 space-y-1">
              <p className="text-[#9CA3AF] font-medium">Itens</p>
              {cartSummary.lines.map((line) => (
                <div
                  key={line.lineKey}
                  className="flex justify-between gap-2 text-[#F3F4F6]"
                >
                  <span className="truncate">
                    {line.quantity}x {line.name}
                    {line.kind === 'product' &&
                    (line.conversionFactor > 1 ||
                      (isAdega && line.unitLabel && line.unitLabel !== 'unidade'))
                      ? ` (${line.unitLabel})`
                      : ''}
                    {line.note ? ` (${line.note})` : ''}
                  </span>
                  <span className="font-mono tabular-nums shrink-0">
                    {formatCurrencyBRL(line.lineTotal)}
                  </span>
                </div>
              ))}
            </div>

            <div className="border-t border-[#232834] pt-2 space-y-1">
              <div className="flex justify-between text-[#9CA3AF]">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">
                  {formatCurrencyBRL(cartSummary.subtotal)}
                </span>
              </div>
              <div className="flex justify-between items-start gap-2 text-[#9CA3AF]">
                <span>
                  Entrega
                  {fulfillmentType === 'delivery' && coverageResolution && (
                    <span className="block text-[10px] text-[#9CA3AF]">
                      {formatDeliveryFeeRuleLabel(
                        coverageResolution.feeRule,
                        coverageResolution.freeDeliveryApplied,
                      )}
                    </span>
                  )}
                </span>
                <span className="font-mono tabular-nums shrink-0">
                  {cartSummary.deliveryFee <= 0
                    ? 'Grátis'
                    : formatCurrencyBRL(cartSummary.deliveryFee)}
                </span>
              </div>
              <div className="flex justify-between text-sm font-bold text-[#F5B731] pt-1">
                <span>Total a pagar</span>
                <span className="font-mono tabular-nums">
                  {formatCurrencyBRL(cartSummary.totalAmount)}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting || isClosed}
            onClick={() => void handleConfirmOrder()}
            className="w-full min-h-[48px] px-4 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-[#0B0D11] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />
            {submitting ? 'Enviando pedido...' : 'Confirmar Pedido'}
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div
      data-store-segment={storeSegment}
      className="min-h-screen w-full overflow-x-clip bg-[#0A0C10] text-[#F3F4F6] pb-28 lg:pb-14"
    >
      {/* Dark Premium Multi-Tenant Storefront Header */}
      <header className="relative overflow-hidden bg-[#0E1117]">
        {hasUsableImage(store.bannerUrl) ? (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <img
              src={store.bannerUrl}
              alt=""
              referrerPolicy="no-referrer"
              onError={() => markImageBroken(store.bannerUrl)}
              className="w-full h-full object-cover object-center opacity-50"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-[#0A0C10]/45 via-[#0A0C10]/82 to-[#0A0C10]" />
          </div>
        ) : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(245,185,0,0.14),transparent_60%),linear-gradient(180deg,rgba(20,23,31,0.92)_0%,rgba(10,12,16,1)_100%)]"
          />
        )}

        <div className="relative max-w-6xl mx-auto px-3.5 sm:px-6 pt-4 pb-3 sm:pt-6 sm:pb-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            {/* Store Logo + Name + Open Status + Custom Tagline */}
            <div className="flex items-center gap-3 sm:gap-4 min-w-0">
              <div className="w-16 h-16 sm:w-[74px] sm:h-[74px] rounded-full overflow-hidden bg-gradient-to-br from-[#F5B900]/25 via-[#181C24] to-[#0A0C10] border-2 border-[#F5B900]/75 flex items-center justify-center text-[#F5B900] font-display font-extrabold text-2xl shadow-[0_8px_24px_rgba(0,0,0,0.5)] shrink-0">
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
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <h1 className="font-display text-xl sm:text-2xl lg:text-[28px] font-extrabold tracking-tight text-white truncate">
                    {store.storeName}
                  </h1>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold shrink-0 ${
                      isClosed ? 'text-[#F87171]' : 'text-[#22C55E]'
                    }`}
                  >
                    {isClosed ? (
                      <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {isClosed ? 'Fechado no momento' : 'Aberto para pedidos'}
                    </span>
                  </span>
                </div>

                {store.description && (
                  <p className="text-xs sm:text-sm text-[#D1D5DB] line-clamp-2 max-w-2xl leading-snug">
                    {store.description}
                  </p>
                )}
              </div>
            </div>

            {/* Header Actions: Share + WhatsApp + PWA Install */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleShareStore()}
                aria-label="Compartilhar link do cardápio"
                className="min-h-[38px] px-4 rounded-full border border-[#2C3344] hover:border-[#F5B900]/60 bg-[#161922]/95 text-xs font-semibold text-[#F3F4F6] inline-flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                {shareCopied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#22C55E]" aria-hidden="true" />
                    <span className="text-[#22C55E]">Link copiado</span>
                  </>
                ) : (
                  <>
                    <Share2 className="w-3.5 h-3.5 text-[#F5B900]" aria-hidden="true" />
                    <span>Compartilhar</span>
                  </>
                )}
              </button>

              {whatsappStoreUrl && (
                <a
                  href={whatsappStoreUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Falar no WhatsApp da loja"
                  className="min-h-[38px] px-4 rounded-full border border-[#22C55E]/70 hover:border-[#22C55E] bg-[#0E2417]/95 hover:bg-[#13311F] text-xs font-semibold text-white inline-flex items-center gap-2 shrink-0 transition-colors whitespace-nowrap"
                >
                  <MessageCircle className="w-4 h-4 text-[#22C55E]" aria-hidden="true" />
                  <span>Falar no WhatsApp</span>
                </a>
              )}

              <PWAInstallButton
                appName="MGW Cardápio Digital"
                installLabel="Instalar cardápio"
                tone="dark"
                showManualFallback
              />
            </div>
          </div>

          {/* Compact store information: hours, address and contact */}
          {infoStripCount > 0 && (
            <div className="mt-2.5 border-y border-[#242936]/75 py-2 grid grid-cols-3 gap-2 text-[10px] sm:text-xs text-[#D1D5DB]">
              {store.openingHours && (
                <div className="flex items-start gap-1.5 min-w-0">
                  <Clock className="w-3.5 h-3.5 text-[#F5B900] shrink-0 mt-px" aria-hidden="true" />
                  <span className="leading-[1.25] min-w-0 break-words">{store.openingHours}</span>
                </div>
              )}
              {store.address && (
                <div className="flex items-start gap-1.5 min-w-0">
                  <MapPin className="w-3.5 h-3.5 text-[#F5B900] shrink-0 mt-px" aria-hidden="true" />
                  <span className="leading-[1.25] min-w-0 break-words">{store.address}</span>
                </div>
              )}
              {store.phoneWhatsapp && (
                <div className="flex items-start gap-1.5 min-w-0">
                  <Phone className="w-3.5 h-3.5 text-[#F5B900] shrink-0 mt-px" aria-hidden="true" />
                  <span className="leading-[1.25] min-w-0 break-all font-mono tabular-nums">{store.phoneWhatsapp}</span>
                </div>
              )}
            </div>
          )}

          {/* Compact delivery and pickup conditions */}
          <div className="py-2 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[10px] sm:text-xs font-semibold text-white">
            {store.acceptsDelivery && (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <Truck className="w-3.5 h-3.5 text-[#F5B900] shrink-0" aria-hidden="true" />
                <span className="font-mono tabular-nums">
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
                              : `Entrega ${formatCurrencyBRL(minFee)}`
                            : `Entrega ${formatCurrencyBRL(minFee)} a ${formatCurrencyBRL(maxFee)} por bairro`;
                        })()
                      : store.deliveryFee <= 0
                        ? 'Entrega grátis'
                        : `Entrega ${formatCurrencyBRL(store.deliveryFee)}`}
                </span>
              </span>
            )}
            {store.acceptsDelivery &&
              deliveryPricing?.freeDeliveryEnabled &&
              deliveryPricing.freeDeliveryMinAmount > 0 && (
                <span className="text-[#4ADE80] font-mono tabular-nums whitespace-nowrap">
                  Grátis acima de {formatCurrencyBRL(deliveryPricing.freeDeliveryMinAmount)}
                </span>
              )}
            {store.acceptsDelivery && store.acceptsPickup && (
              <span className="whitespace-nowrap text-[#D1D5DB]">Retirada disponível</span>
            )}
            {!store.acceptsDelivery && store.acceptsPickup && (
              <span className="whitespace-nowrap text-[#D1D5DB]">Somente retirada</span>
            )}
            {store.minimumOrderAmount > 0 && (
              <span className="text-[#D1D5DB] font-mono tabular-nums whitespace-nowrap">
                Pedido mín. {formatCurrencyBRL(store.minimumOrderAmount)}
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Grid */}
      <main className="max-w-6xl mx-auto px-3.5 sm:px-6 pt-2 pb-4 sm:py-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Catalog Column */}
        <div className="lg:col-span-7 space-y-4 min-w-0">
          {/* Active Order Recovery Banner */}
          {activeTrackedOrders.length > 0 && (
            <section
              data-testid="active-orders-recovery-banner"
              aria-label="Recuperar acompanhamento de pedido em andamento"
              className="rounded-2xl bg-[#14171F] border border-[#F5B900]/70 p-3.5 sm:p-4 space-y-3 shadow-[0_10px_28px_rgba(245,185,0,0.12)]"
            >
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-xl bg-[#F5B900]/15 border border-[#F5B900]/40 flex items-center justify-center shrink-0">
                  <ShoppingBag className="w-4 h-4 text-[#F5B900]" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-sm sm:text-[15px] font-extrabold text-white leading-tight">
                    {activeTrackedOrders.length === 1
                      ? 'Você tem um pedido em andamento'
                      : `Você tem ${activeTrackedOrders.length} pedidos em andamento`}
                  </h2>
                  <p className="text-[11px] text-[#A0A8B8]">
                    Toque abaixo para voltar ao acompanhamento em tempo real.
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                {activeTrackedOrders.map((entry) => (
                  <div
                    key={entry.trackingToken}
                    className="rounded-xl bg-[#0B0D11] border border-[#282D3A] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold font-mono tabular-nums text-white">
                          Pedido {formatOrderNumber(entry.orderNumber)}
                        </span>
                        <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#F5B900]/15 border border-[#F5B900]/45 text-[#F5B900]">
                          {ORDER_STATUS_LABELS[entry.status]}
                        </span>
                      </div>
                      {entry.totalAmount > 0 && (
                        <p className="text-xs text-[#9CA3AF] font-mono tabular-nums">
                          Total {formatCurrencyBRL(entry.totalAmount)} ·{' '}
                          {entry.fulfillmentType === 'delivery'
                            ? 'Entrega'
                            : 'Retirada'}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onOrderCreated(entry.trackingToken)}
                      className="min-h-[38px] px-3.5 rounded-xl bg-[#F5B900] hover:bg-[#FFC928] text-[#0B0D11] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 whitespace-nowrap shadow-[0_4px_12px_rgba(245,185,0,0.22)]"
                    >
                      <span>Acompanhar pedido</span>
                      <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Aviso Legal +18 para Adega */}
          {isAdega && (
            <div
              data-testid="adega-age-notice"
              className="rounded-2xl bg-[#14171F] border border-[#F5B900]/40 px-3.5 py-3 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <span className="w-8 h-8 rounded-xl bg-[#F5B900]/15 border border-[#F5B900]/40 flex items-center justify-center shrink-0 mt-0.5">
                  <ShieldAlert className="w-4 h-4 text-[#F5B900]" aria-hidden="true" />
                </span>
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-extrabold text-[#F5B900] uppercase tracking-wide">
                    Venda proibida a menores de 18 anos
                  </p>
                  <p className="text-[11px] text-[#D1D5DB] leading-snug">
                    {ageConfirmed
                      ? 'Maioridade confirmada nesta sessão. A entrega ou retirada exige documento com foto do recebedor.'
                      : 'Para adicionar itens e enviar pedidos nesta adega, confirme ter 18 anos ou mais. Conferência com documento na entrega/retirada.'}
                  </p>
                </div>
              </div>
              {ageConfirmed ? (
                <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#22C55E]/15 border border-[#22C55E]/35 px-3 py-1.5 text-[11px] font-bold text-[#4ADE80] shrink-0">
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
                  className="min-h-[36px] px-3.5 rounded-xl bg-[#F5B900] hover:bg-[#FFC928] text-[#0B0D11] text-xs font-extrabold cursor-pointer transition-colors shrink-0 whitespace-nowrap"
                >
                  Confirmar +18
                </button>
              )}
            </div>
          )}

          {/* Search Bar & Dynamic Category Filters */}
          <div className="space-y-3">
            <div className="relative">
              <Search
                className="w-4 h-4 text-[#9CA3AF] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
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
                className="w-full min-h-[48px] pl-11 pr-10 rounded-2xl bg-[#14171F] border border-[#262B38] focus:border-[#F5B900] focus:outline-none text-sm text-white placeholder:text-[#7B8396] transition-colors"
              />
              {searchTerm.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  aria-label="Limpar busca"
                  className="w-8 h-8 rounded-lg text-[#9CA3AF] hover:text-white flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <PublicMenuPromoCarousel
              slug={store.slug}
              products={products}
              combos={combos}
              onSelectProduct={(product) => openItemInspector({ kind: 'product', product })}
              onSelectCombo={(combo) => openItemInspector({ kind: 'combo', combo })}
            />

            {merchandising.customerItems.length > 0 && (
              <section aria-labelledby="menu-reorder-title" className="space-y-2" data-testid="menu-reorder-section">
                <div className="flex items-center gap-2">
                  <Repeat2 className="h-4 w-4 text-[#F5B900]" aria-hidden="true" />
                  <h2 id="menu-reorder-title" className="text-sm font-extrabold text-white">Peça de novo</h2>
                  <span className="text-[10px] text-[#8F98AA]">Seus pedidos anteriores</span>
                </div>
                <div className="flex gap-2.5 overflow-x-auto pb-1 snap-x snap-mandatory [&::-webkit-scrollbar]:hidden [scrollbar-width:none]" aria-label="Produtos e combos comprados anteriormente">
                  {merchandising.customerItems.slice(0, 5).map((entry) => {
                    const product = entry.kind === 'product' ? products.find((item) => item.id === entry.refId) : undefined;
                    const combo = entry.kind === 'combo' ? combos.find((item) => item.id === entry.refId) : undefined;
                    const item = product || combo;
                    if (!item) return null;
                    return (
                      <button key={entry.kind + ':' + entry.refId} type="button"
                        onClick={() => product ? openItemInspector({ kind: 'product', product }, entry) : combo && openItemInspector({ kind: 'combo', combo })}
                        className="w-[142px] min-w-[142px] snap-start overflow-hidden rounded-xl border border-[#292E3A] bg-[#14171F] text-left transition-colors hover:border-[#F5B900]/60"
                        aria-label={`Pedir novamente ${item.name}`}>
                        <div className="flex h-[76px] items-center justify-center bg-[#0E1117]">
                          {item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" /> : <UtensilsCrossed className="h-6 w-6 text-[#737B8D]" aria-hidden="true" />}
                        </div>
                        <div className="space-y-1 p-2">
                          <p className="truncate text-[11px] font-bold text-white">{item.name}</p>
                          <p className="text-xs font-extrabold text-[#F5B900]">{formatCurrencyBRL(product ? product.unitPrice : (combo as PublicCatalogCombo).salePrice)}</p>
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#C7CCD6]"><Repeat2 className="h-3 w-3" /> Comprar novamente</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {merchandising.bestSellers.length > 0 && (
              <section aria-labelledby="menu-bestsellers-title" className="space-y-2" data-testid="menu-bestsellers-section">
                <div className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-[#F5B900]" aria-hidden="true" />
                  <h2 id="menu-bestsellers-title" className="text-sm font-extrabold text-white">Destaques</h2>
                  <span className="text-[10px] text-[#8F98AA]">Mais vendidos da loja</span>
                </div>
                <div className="flex gap-2.5 overflow-x-auto pb-1 snap-x snap-mandatory [&::-webkit-scrollbar]:hidden [scrollbar-width:none]" aria-label="Produtos e combos mais vendidos">
                  {merchandising.bestSellers.slice(0, 5).map((entry, index) => {
                    const product = entry.kind === 'product' ? products.find((item) => item.id === entry.refId) : undefined;
                    const combo = entry.kind === 'combo' ? combos.find((item) => item.id === entry.refId) : undefined;
                    const item = product || combo;
                    if (!item) return null;
                    return (
                      <button key={entry.kind + ':' + entry.refId} type="button"
                        onClick={() => product ? openItemInspector({ kind: 'product', product }) : combo && openItemInspector({ kind: 'combo', combo })}
                        className="w-[142px] min-w-[142px] snap-start overflow-hidden rounded-xl border border-[#292E3A] bg-[#14171F] text-left transition-colors hover:border-[#F5B900]/60"
                        aria-label={`Ver destaque ${item.name}`}>
                        <div className="relative flex h-[76px] items-center justify-center bg-[#0E1117]">
                          {item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" /> : <UtensilsCrossed className="h-6 w-6 text-[#737B8D]" aria-hidden="true" />}
                          <span className="absolute left-1.5 top-1.5 rounded-full bg-[#F5B900] px-1.5 py-0.5 text-[9px] font-black text-[#111318]">#{index + 1}</span>
                        </div>
                        <div className="space-y-1 p-2">
                          <p className="truncate text-[11px] font-bold text-white">{item.name}</p>
                          <p className="text-xs font-extrabold text-[#F5B900]">{formatCurrencyBRL(product ? product.unitPrice : (combo as PublicCatalogCombo).salePrice)}</p>
                          <span className="text-[10px] font-semibold text-[#C7CCD6]">Mais vendido</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            <div
              role="tablist"
              aria-label="Filtrar categoria do cardápio"
              data-testid="menu-category-tabs"
              className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-1 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]"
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
                    className={`min-h-[38px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer inline-flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-[#F5B900] text-[#0B0D11] border border-[#F5B900] shadow-[0_4px_14px_rgba(245,185,0,0.28)]'
                        : 'bg-[#14171F] border border-[#262B38] text-white hover:border-[#F5B900]/45'
                    }`}
                  >
                    <CategoryGlyph
                      category={tab.glyph}
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isSelected ? 'text-[#0B0D11]' : 'text-[#F5B900]'
                      }`}
                    />
                    <span>{tab.label}</span>
                    <span
                      aria-hidden="true"
                      className={`text-[11px] font-mono tabular-nums ${
                        isSelected ? 'text-[#0B0D11]/80' : 'text-[#9CA3AF]'
                      }`}
                    >
                      ({tab.count})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {filteredCombos.length === 0 && filteredProducts.length === 0 && (
            <div className="bg-[#14171F] border border-[#242936] rounded-2xl p-8 text-center space-y-2.5">
              <Search className="w-6 h-6 text-[#7B8396] mx-auto" />
              <p className="text-sm font-semibold text-white">
                {products.length === 0 &&
                combos.length === 0 &&
                !searchTerm &&
                categoryFilter === 'all' &&
                storeSegment === 'adega'
                  ? storeSegmentConfig.digitalMenuConfig.emptyCatalogTitle
                  : 'Nenhum item encontrado neste filtro'}
              </p>
              <p className="text-xs text-[#9CA3AF]">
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
                  className="min-h-[40px] px-4 rounded-xl border border-[#262B38] hover:border-[#F5B900]/60 text-xs font-semibold text-[#F5B900] cursor-pointer transition-colors"
                >
                  Mostrar todo o cardápio
                </button>
              )}
            </div>
          )}

          {/* Combos Especiais */}
          {filteredCombos.length > 0 && (
            <section aria-labelledby="public-combos-heading" className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Crown className="w-5 h-5 text-[#F5B900] shrink-0" aria-hidden="true" />
                  <h2
                    id="public-combos-heading"
                    className="font-display text-base sm:text-lg font-extrabold text-white truncate"
                  >
                    {isAdega ? 'Combos da Adega' : 'Combos Especiais'}
                  </h2>
                </div>

                {categoryFilter !== 'combos' ? (
                  <button
                    type="button"
                    onClick={() => setCategoryFilter('combos')}
                    className="inline-flex items-center gap-0.5 text-xs font-semibold text-[#F5B900] hover:text-[#FFC928] cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <span>Ver todos</span>
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                ) : (
                  <span className="text-xs font-mono tabular-nums text-[#9CA3AF] shrink-0">
                    {filteredCombos.length}{' '}
                    {filteredCombos.length === 1 ? 'opção' : 'opções'}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3.5">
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
                      className={`group bg-[#14171F] border border-[#282D3A] hover:border-[#F5B900]/55 rounded-2xl p-2.5 sm:p-3.5 transition-colors duration-150 shadow-[0_8px_24px_rgba(0,0,0,0.28)] ${
                        isComboUnavailable ? 'opacity-75' : ''
                      }`}
                    >
                      <div className="flex items-stretch gap-3 sm:gap-4">
                        <button
                          type="button"
                          onClick={() =>
                            openItemInspector({ kind: 'combo', combo })
                          }
                          aria-label={`Ver detalhes de ${combo.name}`}
                          className="relative w-[44%] sm:w-[45%] min-h-[142px] sm:min-h-[168px] rounded-xl overflow-hidden bg-gradient-to-br from-[#1C212E] via-[#141821] to-[#0A0C10] border border-[#262C3A] flex flex-col items-center justify-center shrink-0 cursor-pointer group-hover:border-[#F5B900]/40 transition-colors"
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
                            <>
                              <CategoryGlyph
                                category="combo"
                                className="w-7 h-7 text-[#F5B900]"
                              />
                              <span className="text-[11px] font-medium text-[#9CA3AF] mt-1">
                                Combo
                              </span>
                            </>
                          )}
                        </button>

                        <div className="flex-1 min-w-0 flex flex-col justify-between gap-2 py-0.5">
                          <div className="space-y-1.5 min-w-0">
                            <button
                              type="button"
                              onClick={() =>
                                openItemInspector({ kind: 'combo', combo })
                              }
                              className="text-left w-full cursor-pointer"
                            >
                              <h3 className="font-display text-base sm:text-xl font-extrabold text-white group-hover:text-[#FFC928] transition-colors leading-tight tracking-tight">
                                <span>{titleParts.prefix}</span>
                                {titleParts.highlightNumber && (
                                  <span className="text-[#F5B900]">
                                    {titleParts.highlightNumber}
                                  </span>
                                )}
                                {titleParts.suffix && <span>{titleParts.suffix}</span>}
                              </h3>
                            </button>

                            {combo.description && (
                              <p className="text-xs sm:text-[13px] text-[#D1D5DB] leading-snug line-clamp-2">
                                {combo.description}
                              </p>
                            )}
                            {showComposition && itemsSummary && (
                              <p className="text-xs text-[#9CA3AF] line-clamp-2">
                                Inclui: {itemsSummary}
                              </p>
                            )}
                            {isAdega && comboSavings && (
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                <span className="line-through text-[#9CA3AF] font-mono tabular-nums">
                                  {formatCurrencyBRL(comboSavings.standaloneTotal)}
                                </span>
                                <span className="px-2 py-0.5 rounded-full bg-[#22C55E]/15 border border-[#22C55E]/35 text-[#4ADE80] font-bold">
                                  Economia de {formatCurrencyBRL(comboSavings.savingsAmount)} (-{comboSavings.savingsPercent}%)
                                </span>
                              </div>
                            )}
                            {isComboUnavailable ? (
                              <p className="text-xs font-semibold text-[#FCA5A5]">
                                Indisponível no estoque
                              </p>
                            ) : (
                              isAdega &&
                              typeof combo.maxAvailableQty === 'number' &&
                              combo.maxAvailableQty > 0 &&
                              combo.maxAvailableQty <= 5 && (
                                <p className="text-[11px] font-semibold text-[#FCD34D]">
                                  Últimos {combo.maxAvailableQty} combos disponíveis
                                </p>
                              )
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <span className="text-lg sm:text-2xl font-extrabold text-[#F5B900] font-mono tabular-nums whitespace-nowrap">
                              {formatCurrencyBRL(combo.salePrice)}
                            </span>

                            {isComboUnavailable ? (
                              <button
                                type="button"
                                disabled
                                className="min-h-[38px] sm:min-h-[40px] px-3 sm:px-4 rounded-xl bg-[#242936] text-[#9CA3AF] text-xs font-bold inline-flex items-center gap-1.5 cursor-not-allowed shrink-0 whitespace-nowrap"
                              >
                                <span>Indisponível</span>
                              </button>
                            ) : qty === 0 ? (
                              <button
                                type="button"
                                disabled={!comboAddCheck.allowed}
                                onClick={() =>
                                  updateItemQuantity('combo', combo.id, 1)
                                }
                                className="min-h-[38px] sm:min-h-[40px] px-3 sm:px-4 rounded-xl bg-[#F5B900] hover:bg-[#FFC928] disabled:bg-[#242936] disabled:text-[#9CA3AF] text-[#0B0D11] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed transition-colors shrink-0 whitespace-nowrap shadow-[0_4px_12px_rgba(245,185,0,0.22)]"
                              >
                                <ShoppingCart className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Adicionar</span>
                              </button>
                            ) : (
                              <div className="inline-flex items-center gap-1.5 bg-[#0A0C10] border border-[#F5B900]/60 rounded-xl p-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateItemQuantity('combo', combo.id, -1)
                                  }
                                  aria-label={`Diminuir ${combo.name}`}
                                  className="w-8 h-8 rounded-lg bg-[#181C24] hover:bg-[#232834] flex items-center justify-center text-white cursor-pointer transition-colors"
                                >
                                  <Minus className="w-4 h-4" />
                                </button>
                                <span className="w-6 text-center text-sm font-mono font-bold tabular-nums text-[#F5B900]">
                                  {qty}
                                </span>
                                <button
                                  type="button"
                                  disabled={!comboAddCheck.allowed}
                                  onClick={() =>
                                    updateItemQuantity('combo', combo.id, 1)
                                  }
                                  aria-label={`Aumentar ${combo.name}`}
                                  className="w-8 h-8 rounded-lg bg-[#F5B900] hover:bg-[#FFC928] disabled:bg-[#242936] disabled:text-[#9CA3AF] flex items-center justify-center text-[#0B0D11] cursor-pointer disabled:cursor-not-allowed transition-colors"
                                >
                                  <Plus className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* Dynamic Category Product Sections (Bebidas Geladas + Lanches/Other Cards + Adega Catalog) */}
          {groupedProductSections.map((group) => (
            <section
              key={group.category}
              aria-labelledby={`public-cat-${group.category}`}
              className="space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CategoryGlyph
                    category={group.category}
                    className="w-5 h-5 text-[#F5B900] shrink-0"
                  />
                  <h2
                    id={`public-cat-${group.category}`}
                    className="font-display text-base sm:text-lg font-extrabold text-white truncate"
                  >
                    {isAdega
                      ? group.category
                      : formatCategorySectionTitle(group.category)}
                  </h2>
                </div>

                {categoryFilter !== group.category ? (
                  <button
                    type="button"
                    onClick={() => setCategoryFilter(group.category)}
                    className="inline-flex items-center gap-0.5 text-xs font-semibold text-[#F5B900] hover:text-[#FFC928] cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <span>Ver todos</span>
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                ) : (
                  <span className="text-xs font-mono tabular-nums text-[#9CA3AF] shrink-0">
                    {group.items.length}{' '}
                    {group.items.length === 1 ? 'item' : 'itens'}
                  </span>
                )}
              </div>

              {group.isBeverage && !isAdega ? (
                <div
                  className={
                    categoryFilter === group.category
                      ? 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 sm:gap-3'
                      : 'flex flex-nowrap overflow-x-auto gap-2.5 pb-1 sm:grid sm:grid-cols-3 md:grid-cols-4 sm:gap-3 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]'
                  }
                >
                  {group.items.map((product) => {
                    const qty = getItemQuantity('product', product.id);
                    return (
                      <article
                        key={product.id}
                        className={`group bg-[#14171F] border border-[#282D3A] hover:border-[#F5B900]/55 rounded-2xl p-2.5 flex flex-col justify-between gap-1.5 transition-colors duration-150 ${
                          categoryFilter === group.category
                            ? 'w-full'
                            : 'w-[110px] sm:w-auto shrink-0'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            openItemInspector({ kind: 'product', product })
                          }
                          aria-label={`Ver detalhes de ${product.name}`}
                          className="w-full h-20 sm:h-24 rounded-xl overflow-hidden bg-[#0D1017]/70 flex items-center justify-center cursor-pointer transition-colors"
                        >
                          {hasUsableImage(product.imageUrl) ? (
                            <img
                              src={product.imageUrl}
                              alt={product.name}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              onError={() => markImageBroken(product.imageUrl)}
                              className="w-full h-full object-contain p-1 group-hover:scale-105 transition-transform duration-200"
                            />
                          ) : (
                            <CategoryGlyph
                              category={product.category}
                              className="w-7 h-7 text-[#F5B900]"
                            />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            openItemInspector({ kind: 'product', product })
                          }
                          className="text-center w-full cursor-pointer px-0.5"
                        >
                          <h3 className="text-[11px] sm:text-xs font-bold text-white group-hover:text-[#F5B900] transition-colors leading-tight line-clamp-2 min-h-[2rem] flex items-center justify-center">
                            {product.name}
                          </h3>
                        </button>

                        <div className="flex items-center justify-between gap-1 pt-0.5">
                          <span className="text-[13px] sm:text-sm font-extrabold text-[#F5B900] font-mono tabular-nums whitespace-nowrap">
                            {formatCurrencyBRL(product.unitPrice)}
                          </span>

                          {qty === 0 ? (
                            <button
                              type="button"
                              onClick={() =>
                                updateItemQuantity('product', product.id, 1)
                              }
                              aria-label={`Adicionar ${product.name}`}
                              className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-[#F5B900] hover:bg-[#FFC928] text-[#0B0D11] flex items-center justify-center cursor-pointer transition-colors shrink-0 shadow-[0_4px_12px_rgba(245,185,0,0.28)]"
                            >
                              <Plus className="w-4 h-4 stroke-[2.7]" />
                            </button>
                          ) : (
                            <div className="inline-flex items-center gap-0.5 bg-[#0A0C10] border border-[#F5B900]/60 rounded-full p-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  updateItemQuantity('product', product.id, -1)
                                }
                                aria-label={`Diminuir ${product.name}`}
                                className="w-6 h-6 rounded-full bg-[#181C24] hover:bg-[#232834] flex items-center justify-center text-white cursor-pointer transition-colors"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="w-4 text-center text-[11px] font-mono font-bold tabular-nums text-[#F5B900]">
                                {qty}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  updateItemQuantity('product', product.id, 1)
                                }
                                aria-label={`Aumentar ${product.name}`}
                                className="w-6 h-6 rounded-full bg-[#F5B900] hover:bg-[#FFC928] flex items-center justify-center text-[#0B0D11] cursor-pointer transition-colors"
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
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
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
                        className={`group bg-[#14171F] border border-[#282D3A] hover:border-[#F5B900]/55 rounded-2xl p-2.5 sm:p-3 flex items-stretch gap-3 transition-colors duration-150 shadow-[0_6px_20px_rgba(0,0,0,0.22)] ${
                          isOutOfStock ? 'opacity-75' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            openItemInspector({ kind: 'product', product })
                          }
                          aria-label={`Ver detalhes de ${product.name}`}
                          className="w-28 h-24 sm:w-32 sm:h-28 rounded-xl overflow-hidden bg-gradient-to-br from-[#1C212E] via-[#141821] to-[#0A0C10] border border-[#262C3A] flex items-center justify-center shrink-0 cursor-pointer group-hover:border-[#F5B900]/40 transition-colors"
                        >
                          {hasUsableImage(product.imageUrl) ? (
                            <img
                              src={product.imageUrl}
                              alt={product.name}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              onError={() => markImageBroken(product.imageUrl)}
                              className={`w-full h-full ${
                                isAdega ? 'object-contain p-1.5' : 'object-cover'
                              } group-hover:scale-105 transition-transform duration-200`}
                            />
                          ) : (
                            <CategoryGlyph
                              category={product.category}
                              className="w-6 h-6 text-[#F5B900]"
                            />
                          )}
                        </button>

                        <div className="min-w-0 flex-1 flex flex-col justify-between gap-2 py-0.5">
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-[11px] font-medium text-[#9CA3AF]">
                                {isAdega && product.brand
                                  ? `${product.brand} · ${product.category}`
                                  : product.category}
                              </p>
                              {isAdega && volumeBadge && (
                                <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#1D2230] border border-[#2C3344] text-[#D1D5DB]">
                                  {volumeBadge}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                openItemInspector({ kind: 'product', product })
                              }
                              className="text-left w-full cursor-pointer"
                            >
                              <h3 className="font-display text-sm sm:text-[15px] font-extrabold text-white group-hover:text-[#F5B900] transition-colors leading-snug line-clamp-2">
                                {product.name}
                              </h3>
                            </button>
                            {isAdega && product.description && (
                              <p className="text-[11px] text-[#9CA3AF] line-clamp-1">
                                {product.description}
                              </p>
                            )}
                            {isAdega && stockState && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                {stockState.status === 'out_of_stock' ? (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#EF4444]/15 border border-[#EF4444]/35 text-[#FCA5A5]">
                                    Sem estoque
                                  </span>
                                ) : stockState.status === 'low' ? (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#F5B900]/15 border border-[#F5B900]/35 text-[#FCD34D]">
                                    Últimas unidades ({formatStockQty(stockState.remainingQty, product.saleUnit || 'un')})
                                  </span>
                                ) : (
                                  <span className="text-[10px] font-semibold text-[#4ADE80]">
                                    Disponível
                                  </span>
                                )}
                              </div>
                            )}
                            {isAdega && saleOptions.length > 1 && selectedOption && (
                              <div className="flex flex-wrap gap-1 pt-1">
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
                                      className={`px-2 py-0.5 rounded-lg border text-[10px] font-semibold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                                        isOptSelected
                                          ? 'bg-[#F5B900]/20 border-[#F5B900] text-[#F5B900]'
                                          : 'bg-[#0B0D11] border-[#262C3A] text-[#D1D5DB] hover:border-[#374151]'
                                      }`}
                                    >
                                      {getSaleOptionDisplayLabel(opt)}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                            {hasAddons && (
                              <p className="text-[11px] text-[#A0A8B8]">
                                Toque para escolher adicionais
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <div className="flex flex-col">
                              <span className="text-base sm:text-lg font-extrabold text-[#F5B900] font-mono tabular-nums whitespace-nowrap">
                                {formatCurrencyBRL(displayPrice)}
                              </span>
                              {isAdega && selectedOption && selectedOption.factorToBase > 1 && (
                                <span className="text-[10px] text-[#9CA3AF]">
                                  {getSaleOptionDisplayLabel(selectedOption)}
                                </span>
                              )}
                            </div>

                            {isOutOfStock && qty === 0 ? (
                              <button
                                type="button"
                                disabled
                                className="min-h-[36px] px-3 rounded-xl bg-[#242936] text-[#9CA3AF] text-xs font-bold inline-flex items-center gap-1.5 cursor-not-allowed whitespace-nowrap"
                              >
                                <span>Indisponível</span>
                              </button>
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
                                className="min-h-[36px] px-3 rounded-xl bg-[#F5B900] hover:bg-[#FFC928] disabled:bg-[#242936] disabled:text-[#9CA3AF] text-[#0B0D11] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed transition-colors whitespace-nowrap shadow-[0_4px_12px_rgba(245,185,0,0.2)]"
                              >
                                <ShoppingCart className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Adicionar</span>
                              </button>
                            ) : (
                              <div className="inline-flex items-center gap-1.5 bg-[#0A0C10] border border-[#F5B900]/60 rounded-xl p-1">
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
                                  className="w-7 h-7 rounded-lg bg-[#181C24] hover:bg-[#232834] flex items-center justify-center text-white cursor-pointer transition-colors"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <span className="w-5 text-center text-xs font-mono font-bold tabular-nums text-[#F5B900]">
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
                                  className="w-7 h-7 rounded-lg bg-[#F5B900] hover:bg-[#FFC928] disabled:bg-[#242936] disabled:text-[#9CA3AF] flex items-center justify-center text-[#0B0D11] cursor-pointer disabled:cursor-not-allowed transition-colors"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          ))}
        </div>

        {/* Unified Responsive Cart & Checkout (Desktop Sticky Sidebar + Mobile Drawer Sheet) */}
        <aside
          aria-label="Sacola e finalização do pedido"
          className={
            mobileCartOpen
              ? 'fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 lg:static lg:inset-auto lg:z-auto lg:bg-transparent lg:backdrop-blur-none lg:block lg:col-span-5'
              : 'hidden lg:block lg:col-span-5 sticky top-4'
          }
        >
          <div
            className={
              mobileCartOpen
                ? 'w-full max-w-lg max-h-[92vh] overflow-y-auto bg-[#14171F] border-t sm:border border-[#242936] rounded-t-2xl sm:rounded-2xl p-5 space-y-4 lg:max-w-none lg:max-h-none lg:overflow-visible lg:border lg:rounded-2xl'
                : 'bg-[#14171F] border border-[#242936] rounded-2xl p-5'
            }
          >
            {mobileCartOpen && (
              <div className="flex items-center justify-between lg:hidden">
                <span className="text-xs font-semibold text-[#A0A8B8]">
                  {store.storeName}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileCartOpen(false)}
                  aria-label="Fechar sacola"
                  className="w-9 h-9 rounded-lg border border-[#242936] flex items-center justify-center text-[#9CA3AF] hover:text-white cursor-pointer"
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
      <footer className="max-w-6xl mx-auto px-4 sm:px-6 pt-4 pb-6 border-t border-[#242936]/80 text-xs text-[#7B8396] flex flex-wrap items-center justify-between gap-2">
        <span>{store.storeName} · Pedido online direto com a loja</span>
        {isAdega && (
          <span className="text-[#F5B900] font-semibold">
            Venda proibida a menores de 18 anos
          </span>
        )}
        {store.address && <span>{store.address}</span>}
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
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full max-w-md max-h-[92vh] overflow-y-auto bg-[#14171F] border-t sm:border border-[#242936] rounded-t-2xl sm:rounded-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#1C212E] to-[#0A0C10] border border-[#262C3A] flex items-center justify-center shrink-0">
                  <CategoryGlyph
                    category={
                      inspectItem.kind === 'combo'
                        ? 'combo'
                        : inspectItem.product.category
                    }
                    className="w-5 h-5 text-[#F5B900]"
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-[#A0A8B8]">
                    {inspectItem.kind === 'combo'
                      ? 'Combo especial'
                      : isAdega && inspectItem.product.brand
                        ? `${inspectItem.product.brand} · ${inspectItem.product.category}`
                        : inspectItem.product.category}
                  </p>
                  <h3 className="font-display text-base font-bold text-white leading-snug">
                    {inspectItem.kind === 'combo'
                      ? inspectItem.combo.name
                      : inspectItem.product.name}
                  </h3>
                  {isAdega && inspectItem.kind === 'product' && modalProductVolume && (
                    <span className="inline-block mt-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-[#1D2230] border border-[#2C3344] text-[#D1D5DB]">
                      {modalProductVolume}
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setInspectItem(null)}
                aria-label="Fechar detalhes do item"
                className="w-9 h-9 rounded-lg border border-[#242936] flex items-center justify-center text-[#9CA3AF] hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {hasUsableImage(
              inspectItem.kind === 'combo'
                ? inspectItem.combo.imageUrl
                : inspectItem.product.imageUrl,
            ) && (
              <div className="w-full h-44 sm:h-52 rounded-xl overflow-hidden border border-[#242936] bg-[#0A0C10]">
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
              <div className="p-3.5 rounded-xl bg-[#0A0C10] border border-[#242936] space-y-1.5 text-xs">
                {inspectItem.combo.description && (
                  <p className="text-[#D1D5DB] leading-relaxed">
                    {inspectItem.combo.description}
                  </p>
                )}
                {modalResolvedItems.length > 0 && (
                  <p className="text-[#9CA3AF]">
                    Composição: {formatComboComposition(modalResolvedItems)}
                  </p>
                )}
                {modalComboSavings && (
                  <p className="text-[#4ADE80] font-semibold">
                    Economia de {formatCurrencyBRL(modalComboSavings.savingsAmount)} (-{modalComboSavings.savingsPercent}%)
                  </p>
                )}
              </div>
            )}

            {inspectItem.kind === 'product' && isAdega && (
              <div className="space-y-3">
                {inspectItem.product.description && (
                  <p className="text-xs text-[#D1D5DB] leading-relaxed">
                    {inspectItem.product.description}
                  </p>
                )}
                {modalProductOptions.length > 0 && modalSelectedOption && (
                  <div className="space-y-1.5">
                    <span className="block text-xs font-medium text-[#D1D5DB]">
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
                                ? 'bg-[#F5B900]/15 border-[#F5B900] text-white'
                                : 'bg-[#0A0C10] border-[#242936] text-[#D1D5DB] hover:border-[#374151]'
                            }`}
                          >
                            <span className="font-semibold">
                              {getSaleOptionDisplayLabel(opt)}
                              {opt.factorToBase > 1
                                ? ` (${opt.factorToBase} un.)`
                                : ''}
                            </span>
                            <span className="font-mono font-bold text-[#F5B900]">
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
                      className="rounded-xl border border-[#2D3444] bg-[#0A0C10] p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-xs text-white">{group.name}</strong>
                        <span className="text-[10px] text-[#A0A8B8]">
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
                              className="flex items-center justify-between gap-3 py-1 text-xs text-[#D1D5DB] cursor-pointer"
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
                className="block text-xs font-medium text-[#D1D5DB] mb-1.5"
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
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0A0C10] border border-[#242936] focus:border-[#F5B900] focus:outline-none text-sm text-white"
              />
            </div>

            {checkoutError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#FCA5A5]"
              >
                {checkoutError}
              </div>
            )}

            {isModalUnavailable && (
              <div
                role="status"
                className="p-3 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs font-semibold text-[#FCA5A5]"
              >
                Indisponível no estoque no momento.
              </div>
            )}

            {!isModalUnavailable && isAdega && !modalStockCheck.allowed && (
              <div
                role="status"
                className="p-3 rounded-xl bg-[#F5B900]/10 border border-[#F5B900]/30 text-xs font-semibold text-[#FCD34D]"
              >
                {modalStockCheck.message}
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="inline-flex items-center gap-2 bg-[#0A0C10] border border-[#242936] rounded-xl p-1">
                <button
                  type="button"
                  disabled={isModalUnavailable}
                  onClick={() => setModalQty((q) => Math.max(1, q - 1))}
                  aria-label="Diminuir quantidade"
                  className="w-9 h-9 rounded-lg bg-[#181C24] flex items-center justify-center text-white cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-6 text-center text-sm font-mono font-bold tabular-nums text-white">
                  {modalQty}
                </span>
                <button
                  type="button"
                  disabled={isModalUnavailable}
                  onClick={() => setModalQty((q) => Math.min(99, q + 1))}
                  aria-label="Aumentar quantidade"
                  className="w-9 h-9 rounded-lg bg-[#181C24] flex items-center justify-center text-white cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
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
                className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#F5B900] hover:bg-[#FFC928] disabled:bg-[#242936] disabled:text-[#9CA3AF] text-[#0B0D11] text-xs sm:text-sm font-bold inline-flex items-center justify-between gap-2 cursor-pointer disabled:cursor-not-allowed transition-colors"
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
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-[#14171F] border border-[#F5B900]/50 rounded-2xl p-5 space-y-4 shadow-[0_20px_50px_rgba(0,0,0,0.65)]">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#F5B900]/15 border border-[#F5B900]/40 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5 text-[#F5B900]" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display text-base font-extrabold text-white">
                  Venda proibida a menores de 18 anos
                </h3>
                <p className="text-xs text-[#D1D5DB] leading-relaxed">
                  De acordo com a legislação brasileira, a venda de bebidas alcoólicas e produtos restritos para menores de 18 anos é proibida.
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#0B0D11] border border-[#242936] text-[11px] text-[#9CA3AF] leading-relaxed">
              A confirmação online declara sua maioridade, mas não dispensa a conferência de documento oficial com foto no momento da entrega ou retirada no balcão.
            </div>

            <label className="flex items-start gap-2.5 text-xs text-white cursor-pointer select-none">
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
                className="min-h-[42px] px-4 rounded-xl border border-[#242936] text-xs font-semibold text-[#D1D5DB] hover:text-white cursor-pointer"
              >
                Agora não
              </button>
              <button
                type="button"
                disabled={!ageCheckChecked}
                onClick={handleConfirmAgeMajority}
                className="min-h-[42px] px-4 rounded-xl bg-[#F5B900] hover:bg-[#FFC928] disabled:bg-[#242936] disabled:text-[#9CA3AF] text-[#0B0D11] text-xs font-extrabold cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                Tenho 18 anos ou mais
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fixed Bottom Cart Bar ("Meu Pedido") */}
      {!mobileCartOpen && !inspectItem && (
        <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 px-3 pt-2 pb-[max(0.65rem,env(safe-area-inset-bottom))] bg-[#0A0C10]/95 backdrop-blur-md">
          <div className="max-w-lg mx-auto rounded-2xl bg-[#101319] border border-[#F5B900]/75 px-3.5 py-2 flex items-center justify-between gap-3 shadow-[0_8px_28px_rgba(0,0,0,0.55)]">
            <div className="flex items-center gap-3 min-w-0">
              <ShoppingCart className="w-5 h-5 text-[#F5B900] shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-bold text-white leading-tight">Meu Pedido</p>
                <p className="text-xs text-[#A0A8B8] font-mono tabular-nums truncate">
                  {cartSummary.totalItemsCount}{' '}
                  {cartSummary.totalItemsCount === 1 ? 'item' : 'itens'}
                  {cartSummary.totalItemsCount > 0
                    ? ` · ${formatCurrencyBRL(cartSummary.totalAmount)}`
                    : ''}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setMobileCartOpen(true)}
              className="min-h-[42px] px-5 rounded-full bg-[#F5B900] hover:bg-[#FFC928] text-[#0B0D11] text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 whitespace-nowrap shadow-[0_4px_14px_rgba(245,185,0,0.28)]"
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
