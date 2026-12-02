import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Banknote,
  Bike,
  Check,
  CheckCircle2,
  ChefHat,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  FileText,
  Gift,
  Headset,
  Home,
  Info,
  MapPin,
  MessageCircle,
  Package,
  Printer,
  QrCode,
  RefreshCw,
  ShoppingBag,
  Store,
  Truck,
  XCircle,
} from 'lucide-react';
import {
  fetchPublicDigitalMenu,
  fetchPublicOrderByToken,
  subscribePublicOrderTracking,
} from '../services/dataService';
import type {
  OnlineOrderStatus,
  PublicDigitalMenuPayload,
  PublicOrderTrackingRecord,
} from '../types/finance';
import { formatCurrencyBRL } from '../utils/finance';
import { formatDeliveryFeeRuleLabel } from '../utils/deliveryRegions';
import { getStoreMonogram } from '../utils/menuPresentation';
import {
  buildWhatsappUrl,
  formatDateTimeBR,
  formatOrderNumber,
  formatTimeBR,
  getTrackingFlowSteps,
  isTerminalOrderStatus,
  normalizePixKeyInput,
  ORDER_STATUS_LABELS,
  shouldShowOrderPixPaymentBox,
} from '../utils/onlineOrders';
import {
  extractStepTimestamps,
  upsertTrackedOrder,
} from '../utils/orderTrackingRecovery';
import { fromPublicTrackingRecord } from '../utils/orderPrint';
import {
  getMenuThemeTokens,
  type MenuThemeMode,
  useMenuTheme,
} from '../utils/menuTheme';
import { MenuThemeToggle } from './MenuThemeToggle';
import { OrderPrintModal } from './OrderPrintModal';

interface PublicOrderTrackingViewProps {
  token: string;
  onBackToMenu?: (slug: string) => void;
  initialOrder?: PublicOrderTrackingRecord | null;
  initialStoreMenu?: PublicDigitalMenuPayload | null;
  initialTheme?: MenuThemeMode;
}

const STATUS_HEADLINES: Record<OnlineOrderStatus, string> = {
  received: 'Seu pedido foi recebido!',
  accepted: 'O estabelecimento confirmou seu pedido!',
  preparing: 'Seu pedido está sendo preparado!',
  ready: 'Seu pedido está pronto!',
  out_for_delivery: 'Seu pedido está a caminho!',
  ready_for_pickup: 'Seu pedido está disponível para retirada!',
  completed: 'Pedido concluído!',
  rejected: 'Pedido não aceito pelo estabelecimento',
  cancelled: 'Pedido cancelado',
};

const STATUS_DESCRIPTIONS: Record<OnlineOrderStatus, string> = {
  received: 'Aguardando a confirmação da loja. Esta tela atualiza automaticamente.',
  accepted: 'Pedido aceito! Em instantes começará a ser preparado.',
  preparing: 'Estamos preparando seu pedido com todo carinho.',
  ready: 'Seu pedido foi conferido e já está pronto.',
  out_for_delivery: 'O entregador já saiu com o seu pedido.',
  ready_for_pickup: 'Você já pode retirar seu pedido no balcão do estabelecimento.',
  completed: 'Entrega finalizada! Obrigado por escolher a gente.',
  rejected: 'Infelizmente o estabelecimento não pôde aceitar este pedido.',
  cancelled: 'Este pedido foi cancelado.',
};

const STEP_SHORT_LABELS: Record<OnlineOrderStatus, string> = {
  received: 'Pedido recebido',
  accepted: 'Pedido aceito',
  preparing: 'Em preparação',
  ready: 'Pedido pronto',
  out_for_delivery: 'Saiu para entrega',
  ready_for_pickup: 'Pronto p/ retirada',
  completed: 'Concluído',
  rejected: 'Recusado',
  cancelled: 'Cancelado',
};

function renderStepGlyph(status: OnlineOrderStatus, className: string) {
  switch (status) {
    case 'received':
      return <Clock className={className} aria-hidden="true" />;
    case 'accepted':
      return <Check className={className} aria-hidden="true" />;
    case 'preparing':
      return <ChefHat className={className} aria-hidden="true" />;
    case 'ready':
      return <Gift className={className} aria-hidden="true" />;
    case 'out_for_delivery':
      return <Truck className={className} aria-hidden="true" />;
    case 'ready_for_pickup':
      return <Store className={className} aria-hidden="true" />;
    case 'completed':
      return <CheckCircle2 className={className} aria-hidden="true" />;
    case 'rejected':
    case 'cancelled':
      return <XCircle className={className} aria-hidden="true" />;
  }
}

function renderStatusHeroIcon(order: PublicOrderTrackingRecord) {
  switch (order.status) {
    case 'preparing':
      return <ChefHat className="w-6 h-6 text-[#F5B900]" aria-hidden="true" />;
    case 'out_for_delivery':
      return <Bike className="w-6 h-6 text-[#F5B900]" aria-hidden="true" />;
    case 'ready':
    case 'ready_for_pickup':
      return <Gift className="w-6 h-6 text-[#F5B900]" aria-hidden="true" />;
    case 'completed':
      return <CheckCircle2 className="w-6 h-6 text-[#22C55E]" aria-hidden="true" />;
    case 'rejected':
    case 'cancelled':
      return <XCircle className="w-6 h-6 text-[#F87171]" aria-hidden="true" />;
    default:
      return order.fulfillmentType === 'delivery' ? (
        <Bike className="w-6 h-6 text-[#F5B900]" aria-hidden="true" />
      ) : (
        <ShoppingBag className="w-6 h-6 text-[#F5B900]" aria-hidden="true" />
      );
  }
}

function DeliveryScooterAccentSvg() {
  return (
    <svg
      viewBox="0 0 96 72"
      aria-hidden="true"
      className="w-20 h-14 sm:w-24 sm:h-16 shrink-0 select-none pointer-events-none"
      fill="none"
    >
      <path
        d="M8 62 L92 48 L92 66 L8 66 Z"
        fill="#F5B900"
        fillOpacity="0.18"
      />
      <path
        d="M12 63 L92 50"
        stroke="#F5B900"
        strokeWidth="2"
        strokeLinecap="round"
        strokeOpacity="0.7"
      />
      <circle cx="29" cy="51" r="8.5" stroke="#F5B900" strokeWidth="3.2" fill="#14171F" />
      <circle cx="29" cy="51" r="2.8" fill="#F5B900" />
      <circle cx="71" cy="46" r="8.5" stroke="#F5B900" strokeWidth="3.2" fill="#14171F" />
      <circle cx="71" cy="46" r="2.8" fill="#F5B900" />
      <rect x="19" y="27" width="16" height="12" rx="3" fill="#F5B900" />
      <path
        d="M24 44 L45 44 L54 34 L63 34 L69 44"
        stroke="#F5B900"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="52" cy="18" r="5" fill="#F5B900" />
      <path
        d="M44 27 C46 24 52 24 55 27 L61 32 L54 36 L44 35 Z"
        fill="#F5B900"
      />
      <path
        d="M61 24 L66 24 L68 38"
        stroke="#F5B900"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function renderPaymentMethodIcon(method: PublicOrderTrackingRecord['paymentMethod']) {
  if (method === 'Pix') {
    return <QrCode className="w-4 h-4 text-[#22C55E] shrink-0" aria-hidden="true" />;
  }
  if (method === 'Dinheiro') {
    return <Banknote className="w-4 h-4 text-[#F5B900] shrink-0" aria-hidden="true" />;
  }
  return <CreditCard className="w-4 h-4 text-[#F5B900] shrink-0" aria-hidden="true" />;
}

export function PublicOrderTrackingView({
  token,
  onBackToMenu,
  initialOrder,
  initialStoreMenu,
  initialTheme,
}: PublicOrderTrackingViewProps) {
  const { theme, isDark, toggleTheme } = useMenuTheme(initialTheme);
  const tokens = useMemo(() => getMenuThemeTokens(theme), [theme]);

  const [order, setOrder] = useState<PublicOrderTrackingRecord | null>(
    initialOrder ?? null,
  );
  const [storeMenu, setStoreMenu] = useState<PublicDigitalMenuPayload | null>(
    initialStoreMenu ?? null,
  );
  const [loading, setLoading] = useState(initialOrder === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [printingOpen, setPrintingOpen] = useState(false);
  const [copiedPix, setCopiedPix] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});

  function markImageBroken(url?: string) {
    if (!url) return;
    setBrokenImages((prev) => (prev[url] ? prev : { ...prev, [url]: true }));
  }

  function hasUsableImage(url?: string): url is string {
    return Boolean(url && !brokenImages[url]);
  }

  async function handleCopyPixKey(rawKey: string) {
    const cleanKey = normalizePixKeyInput(rawKey);
    if (!cleanKey) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(cleanKey);
      } else {
        const input = document.createElement('input');
        input.value = cleanKey;
        input.setAttribute('readonly', '');
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        input.setSelectionRange(0, cleanKey.length);
        document.execCommand('copy');
        document.body.removeChild(input);
      }
      setCopiedPix(true);
      setTimeout(() => setCopiedPix(false), 3500);
    } catch {
      try {
        const input = document.createElement('input');
        input.value = cleanKey;
        input.setAttribute('readonly', '');
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        input.select();
        input.setSelectionRange(0, cleanKey.length);
        document.execCommand('copy');
        document.body.removeChild(input);
        setCopiedPix(true);
        setTimeout(() => setCopiedPix(false), 3500);
      } catch {
        setCopiedPix(false);
      }
    }
  }

  async function loadInitial(isManualRefresh = false) {
    if (isManualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const data = await fetchPublicOrderByToken(token);
      setOrder(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao consultar status do pedido.',
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    if (initialOrder !== undefined) return;
    void loadInitial(false);
  }, [token, initialOrder]);

  // Synchronize local active-order tracking persistence cleanly per store slug
  useEffect(() => {
    if (!order || !order.storeSlug) return;
    try {
      window.localStorage.setItem('mgw_public_menu_last_slug', order.storeSlug);
    } catch {
      // Ignora bloqueio de storage
    }
    upsertTrackedOrder(order.storeSlug, {
      trackingToken: token,
      storeSlug: order.storeSlug,
      orderNumber: order.orderNumber,
      orderCode: order.orderCode,
      status: order.status,
      fulfillmentType: order.fulfillmentType,
      totalAmount: order.totalAmount,
      createdAtMs: order.createdAtMs,
      updatedAtMs: order.updatedAtMs,
    });
  }, [order, token]);

  // Enrich with establishment's own logo, banner, tagline and item photos
  useEffect(() => {
    if (initialStoreMenu !== undefined || !order?.storeSlug) return;
    let active = true;
    void fetchPublicDigitalMenu(order.storeSlug)
      .then((menuRes) => {
        if (active && menuRes.found) {
          setStoreMenu(menuRes);
        }
      })
      .catch(() => {
        // Silencioso: tela continua completa mesmo sem fotos extras
      });
    return () => {
      active = false;
    };
  }, [order?.storeSlug, initialStoreMenu]);

  useEffect(() => {
    if (!order) return;
    const prevTitle = document.title;
    document.title = `Pedido ${formatOrderNumber(order.orderNumber)} — ${order.storeName}`;
    return () => {
      document.title = prevTitle;
    };
  }, [order]);

  const hasLoadedOrder = order !== null;
  const isTerminalOrder = order ? isTerminalOrderStatus(order.status) : false;

  useEffect(() => {
    if (!hasLoadedOrder || isTerminalOrder || initialOrder !== undefined) return;
    const unsub = subscribePublicOrderTracking(
      token,
      (updated) => {
        if (updated) {
          setOrder(updated);
        }
      },
      () => {
        // Falha transitória silenciosa na atualização automática; o botão Atualizar continua disponível
      },
    );
    return unsub;
  }, [token, hasLoadedOrder, isTerminalOrder, initialOrder]);

  const itemImagesMap = useMemo(() => {
    const map = new Map<string, string>();
    if (!storeMenu) return map;
    for (const p of storeMenu.products) {
      if (p.id && p.imageUrl) map.set(`product:${p.id}`, p.imageUrl);
    }
    for (const c of storeMenu.combos) {
      if (c.id && c.imageUrl) map.set(`combo:${c.id}`, c.imageUrl);
    }
    return map;
  }, [storeMenu]);

  if (loading) {
    return (
      <div
        data-menu-theme={theme}
        className={`min-h-screen ${tokens.pageShell} flex items-center justify-center p-6`}
      >
        <div
          className={`max-w-md w-full ${tokens.surfaceCard} rounded-2xl p-6 text-center space-y-2.5`}
        >
          <RefreshCw className={`w-6 h-6 ${tokens.accentText} animate-spin mx-auto`} />
          <p className={`text-sm font-bold ${tokens.textPrimary}`}>Localizando seu pedido...</p>
          <p className={`text-xs ${tokens.textMuted}`}>
            Conectando ao acompanhamento em tempo real.
          </p>
        </div>
      </div>
    );
  }

  if (error || !order) {
    return (
      <div
        data-menu-theme={theme}
        className={`min-h-screen ${tokens.pageShell} flex items-center justify-center p-6`}
      >
        <div
          className={`max-w-md w-full ${tokens.surfaceCard} rounded-2xl p-6 text-center space-y-4`}
        >
          <AlertCircle className="w-8 h-8 text-[#EF4444] mx-auto" />
          <div className="space-y-1">
            <h1 className={`text-base font-bold ${tokens.textPrimary}`}>Pedido não encontrado</h1>
            <p className={`text-xs ${tokens.textMuted}`}>
              {error ||
                'O link de acompanhamento informado é inválido ou não existe.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => void loadInitial(true)}
              className={`min-h-[42px] px-4 rounded-xl text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer transition-colors ${tokens.primaryBtn}`}
            >
              <RefreshCw className="w-4 h-4" />
              Atualizar
            </button>
            {onBackToMenu && (
              <button
                type="button"
                onClick={() => onBackToMenu('')}
                className={`min-h-[42px] px-4 rounded-xl ${tokens.secondaryPillBtn} text-xs font-semibold cursor-pointer`}
              >
                Ir ao cardápio
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const steps = getTrackingFlowSteps(order.fulfillmentType);
  const currentStepIndex = steps.indexOf(order.status);
  const isNegativeTerminal =
    order.status === 'rejected' || order.status === 'cancelled';
  const stepTimestamps = extractStepTimestamps(order);

  const storeProfile = storeMenu?.store ?? null;
  const bannerUrl = storeProfile?.bannerUrl;
  const logoUrl = storeProfile?.logoUrl;
  const storeDescription = storeProfile?.description;
  const storeIsOpen = storeProfile ? storeProfile.isOpen : null;

  const storeWhatsappUrl = order.storeWhatsapp
    ? buildWhatsappUrl(
        order.storeWhatsapp,
        `Olá ${order.storeName}, gostaria de falar sobre meu pedido ${formatOrderNumber(order.orderNumber)}.`,
      )
    : null;

  const paymentStatusText =
    order.status === 'completed'
      ? 'Confirmado'
      : isNegativeTerminal
        ? 'Encerrado'
        : order.paymentMethod === 'Pix' && shouldShowOrderPixPaymentBox(order)
          ? 'Pix disponível ou na entrega'
          : order.fulfillmentType === 'delivery'
            ? 'Pagar na entrega'
            : 'Pagar na retirada';

  return (
    <div
      data-menu-theme={theme}
      className={`min-h-screen w-full overflow-x-clip ${tokens.pageShell} pb-10 transition-colors duration-150`}
    >
      {/* Store Branded Header */}
      <header className={`relative overflow-hidden ${tokens.headerShell}`}>
        {hasUsableImage(bannerUrl) ? (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <img
              src={bannerUrl}
              alt=""
              referrerPolicy="no-referrer"
              onError={() => markImageBroken(bannerUrl)}
              className={`w-full h-full object-cover object-center ${
                isDark ? 'opacity-50' : 'opacity-25'
              }`}
            />
            <div className={`absolute inset-0 ${tokens.headerOverlay}`} />
          </div>
        ) : (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 ${tokens.headerFallbackBg}`}
          />
        )}

        <div className="relative max-w-2xl mx-auto px-3.5 sm:px-6 pt-3.5 pb-3 space-y-3.5">
          {/* Top Bar */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              {onBackToMenu && (
                <button
                  type="button"
                  onClick={() => onBackToMenu(order.storeSlug)}
                  aria-label="Voltar ao cardápio"
                  className={`w-9 h-9 rounded-full ${tokens.secondaryPillBtn} flex items-center justify-center shrink-0 cursor-pointer transition-colors`}
                >
                  <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
              <span className={`font-display text-base sm:text-lg font-extrabold tracking-tight ${tokens.textPrimary} truncate`}>
                Acompanhar Pedido
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <MenuThemeToggle theme={theme} onToggle={toggleTheme} compact />
              <button
                type="button"
                onClick={() => setPrintingOpen(true)}
                aria-label={`Imprimir pedido ${formatOrderNumber(order.orderNumber)}`}
                className={`min-h-[36px] px-3 rounded-full ${tokens.secondaryPillBtn} text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors`}
              >
                <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Imprimir</span>
              </button>
              {storeWhatsappUrl && (
                <a
                  href={storeWhatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Atendimento via WhatsApp"
                  className={`w-9 h-9 rounded-full ${tokens.secondaryPillBtn} flex items-center justify-center shrink-0 transition-colors`}
                >
                  <Headset className="w-4 h-4" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>

          {/* Store Identity Row */}
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-12 h-12 sm:w-14 sm:h-14 rounded-full overflow-hidden border-2 border-[#F5B900] flex items-center justify-center font-display font-extrabold text-lg shrink-0 ${
                isDark
                  ? 'bg-gradient-to-br from-[#F5B900]/25 via-[#181C24] to-[#0A0C10] text-[#F5B900] shadow-[0_8px_22px_rgba(0,0,0,0.45)]'
                  : 'bg-[#FFFBEB] text-[#8A5D00] shadow-[0_6px_16px_rgba(23,32,51,0.12)]'
              }`}
            >
              {hasUsableImage(logoUrl) ? (
                <img
                  src={logoUrl}
                  alt={`Logo de ${order.storeName}`}
                  referrerPolicy="no-referrer"
                  onError={() => markImageBroken(logoUrl)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span aria-hidden="true">{getStoreMonogram(order.storeName)}</span>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <h2 className={`font-display text-base sm:text-lg font-extrabold ${tokens.textPrimary} truncate`}>
                  {order.storeName}
                </h2>
                {storeIsOpen !== null && (
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-semibold shrink-0 ${
                      storeIsOpen
                        ? isDark
                          ? 'text-[#22C55E]'
                          : 'text-[#15803D]'
                        : isDark
                          ? 'text-[#F87171]'
                          : 'text-[#B91C1C]'
                    }`}
                  >
                    {storeIsOpen ? (
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {storeIsOpen ? 'Aberto para pedidos' : 'Fechado no momento'}
                    </span>
                  </span>
                )}
              </div>

              {storeDescription && (
                <p className={`text-xs ${tokens.textSecondary} line-clamp-1 leading-snug`}>
                  {storeDescription}
                </p>
              )}
            </div>
          </div>

          {/* Order Number & Refresh Hero Header */}
          <div className={`rounded-2xl ${tokens.surfaceCard} px-4 py-3 flex items-center justify-between gap-3`}>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className={`font-display text-lg sm:text-xl font-extrabold ${tokens.textPrimary} tracking-tight tabular-nums`}>
                  Pedido {formatOrderNumber(order.orderNumber)}
                </h1>
                <span
                  data-testid="tracking-current-status"
                  className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                    isNegativeTerminal
                      ? `${tokens.dangerBanner} ${tokens.dangerText}`
                      : order.status === 'completed'
                        ? `${tokens.successBanner} ${tokens.successText}`
                        : tokens.accentPillBg
                  }`}
                >
                  {ORDER_STATUS_LABELS[order.status]}
                </span>
              </div>
              <p className={`text-xs ${tokens.textSecondary} mt-0.5`}>
                {order.status === 'completed'
                  ? `Concluído em ${formatDateTimeBR(order.updatedAtMs)}`
                  : isNegativeTerminal
                    ? `Encerrado em ${formatDateTimeBR(order.updatedAtMs)}`
                    : `Realizado em ${formatDateTimeBR(order.createdAtMs)}`}
              </p>
            </div>

            <button
              type="button"
              onClick={() => void loadInitial(true)}
              disabled={refreshing}
              aria-busy={refreshing}
              className={`min-h-[38px] px-4 rounded-full border border-[#F5B900]/80 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 disabled:opacity-60 ${
                isDark
                  ? 'bg-[#1B1F2A] hover:bg-[#F5B900]/15 text-[#F5B900]'
                  : 'bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#8A5D00]'
              }`}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Atualizar</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Cards */}
      <main className="max-w-2xl mx-auto px-3.5 sm:px-6 pt-3 space-y-4">
        {/* Connected Visual Timeline & Status Hero Highlight Card */}
        <section
          aria-label="Andamento e linha do tempo do pedido"
          className={`rounded-2xl ${tokens.surfaceCard} p-4 sm:p-5 space-y-4`}
        >
          {/* Connected Horizontal Visual Timeline */}
          {!isNegativeTerminal && (
            <div className="overflow-x-auto pb-1 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
              <ol
                aria-label="Etapas do pedido"
                className="flex items-start min-w-[390px] pt-1"
              >
                {steps.map((step, idx) => {
                  const isCompletedOrder = order.status === 'completed';
                  const isDone =
                    isCompletedOrder ? true : currentStepIndex > idx;
                  const isCurrent =
                    !isCompletedOrder && currentStepIndex === idx;
                  const stepTime = stepTimestamps[step];
                  const isLast = idx === steps.length - 1;
                  const connectorActive = currentStepIndex > idx;

                  return (
                    <li
                      key={step}
                      aria-current={isCurrent ? 'step' : undefined}
                      className="relative flex-1 min-w-[64px] flex flex-col items-center text-center px-1"
                    >
                      {/* Connector Line to Next Step */}
                      {!isLast && (
                        <span
                          aria-hidden="true"
                          className={`absolute top-4 left-1/2 w-full h-[2.5px] z-0 ${
                            connectorActive
                              ? 'bg-[#F5B900]'
                              : isDark
                                ? 'bg-[#2B3140]'
                                : 'bg-[#DCE1EB]'
                          }`}
                        />
                      )}

                      {/* Node Circle (solid MGW Gold for done & current to match reference) */}
                      <span
                        className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center transition-all ${
                          isCurrent
                            ? 'bg-[#F5B900] text-[#111827] ring-4 ring-[#F5B900]/25 shadow-[0_0_18px_rgba(245,185,0,0.45)]'
                            : isDone
                              ? 'bg-[#F5B900] text-[#111827]'
                              : isDark
                                ? 'bg-[#1D222E] border border-[#2F3648] text-[#8E96A8]'
                                : 'bg-[#EEF1F7] border border-[#D4DBE7] text-[#64748B]'
                        }`}
                      >
                        {isDone ? (
                          <Check className="w-4 h-4 stroke-[2.8]" aria-hidden="true" />
                        ) : (
                          renderStepGlyph(step, 'w-4 h-4')
                        )}
                      </span>

                      {/* Step Label */}
                      <span
                        className={`mt-2 text-[10.5px] leading-tight font-semibold ${
                          isCurrent || isDone
                            ? `${tokens.textPrimary} font-bold`
                            : tokens.textMuted
                        }`}
                      >
                        {STEP_SHORT_LABELS[step]}
                      </span>

                      {/* Real Timestamp or "Agora" Pill */}
                      {isCurrent ? (
                        <span className="mt-1.5 inline-flex items-center px-2 py-0.5 rounded-full bg-[#F5B900] text-[#111827] text-[9.5px] font-extrabold tracking-wide">
                          Agora
                        </span>
                      ) : stepTime ? (
                        <span className={`mt-1 text-[10px] font-mono tabular-nums ${tokens.textMuted}`}>
                          {formatTimeBR(stepTime)}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          {/* Negative Terminal Reason */}
          {isNegativeTerminal && (
            <div
              role="alert"
              className={`p-4 rounded-xl space-y-1.5 ${tokens.dangerBanner}`}
            >
              <p className={`text-xs font-bold ${tokens.dangerText}`}>
                {order.status === 'rejected'
                  ? 'Este pedido foi recusado pelo estabelecimento.'
                  : 'Este pedido foi cancelado.'}
              </p>
              {order.rejectionReason && (
                <p className={`text-sm font-medium ${tokens.textPrimary}`}>
                  Motivo: {order.rejectionReason}
                </p>
              )}
            </div>
          )}

          {/* Current Status Gradient Highlight Banner (matches Ref 2 Panel 5) */}
          <div
            className={`relative overflow-hidden rounded-2xl p-4 flex items-center justify-between gap-3 border ${
              isNegativeTerminal
                ? tokens.dangerBanner
                : isDark
                  ? 'bg-gradient-to-r from-[#16140F] via-[#1B170C] to-[#3B2C06] border-[#F5B900]/45'
                  : 'bg-gradient-to-r from-[#FFFDF5] via-[#FFF8DE] to-[#FDEAA7] border-[#F5B900]/65'
            }`}
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div
                className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border ${
                  isNegativeTerminal
                    ? tokens.dangerBanner
                    : isDark
                      ? 'bg-[#F5B900]/15 border-[#F5B900]/40'
                      : 'bg-white border-[#F5B900]/55 shadow-sm'
                }`}
              >
                {renderStatusHeroIcon(order)}
              </div>
              <div className="min-w-0 space-y-0.5">
                <h2 className={`font-display text-sm sm:text-base font-extrabold ${tokens.textPrimary} leading-snug`}>
                  {STATUS_HEADLINES[order.status]}
                </h2>
                <p className={`text-xs ${tokens.textSecondary} leading-snug`}>
                  {STATUS_DESCRIPTIONS[order.status]}
                </p>
              </div>
            </div>

            {!isNegativeTerminal && order.fulfillmentType === 'delivery' && (
              <div className="hidden min-[390px]:block">
                <DeliveryScooterAccentSvg />
              </div>
            )}
          </div>

          {/* Honest Forecast & Order Type Box */}
          <div className={`rounded-xl ${tokens.surfaceDeep} p-3 grid grid-cols-1 min-[360px]:grid-cols-2 gap-3`}>
            <div className={`flex items-start gap-2.5 min-w-0 min-[360px]:pr-2 min-[360px]:border-r ${tokens.divider}`}>
              <Clock className={`w-5 h-5 ${tokens.accentText} shrink-0 mt-0.5`} aria-hidden="true" />
              <div className="min-w-0">
                <p className={`text-[11px] ${tokens.textMuted}`}>
                  {order.fulfillmentType === 'delivery'
                    ? 'Previsão de entrega'
                    : 'Previsão de retirada'}
                </p>
                {order.status === 'completed' ? (
                  <p className={`text-sm font-extrabold ${tokens.successText} mt-0.5`}>
                    Concluído às {formatTimeBR(stepTimestamps.completed || order.updatedAtMs)}
                  </p>
                ) : isNegativeTerminal ? (
                  <p className={`text-sm font-extrabold ${tokens.dangerText} mt-0.5`}>
                    Pedido encerrado
                  </p>
                ) : (
                  <>
                    <p className={`text-sm font-extrabold ${tokens.accentTextStrong} mt-0.5`}>
                      Atualização em andamento
                    </p>
                    <p className={`text-[10.5px] ${tokens.textMuted} leading-tight mt-0.5`}>
                      O estabelecimento atualizará o andamento do pedido.
                    </p>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-start gap-2.5 min-w-0">
              {order.fulfillmentType === 'delivery' ? (
                <Home className={`w-5 h-5 ${tokens.accentText} shrink-0 mt-0.5`} aria-hidden="true" />
              ) : (
                <Store className={`w-5 h-5 ${tokens.accentText} shrink-0 mt-0.5`} aria-hidden="true" />
              )}
              <div className="min-w-0">
                <p className={`text-[11px] ${tokens.textMuted}`}>Tipo de pedido</p>
                <p className={`text-sm sm:text-base font-extrabold ${tokens.textPrimary} mt-0.5`}>
                  {order.fulfillmentType === 'delivery'
                    ? 'Entrega'
                    : 'Retirada no balcão'}
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Optional Pix Copy-and-Paste Card */}
        {shouldShowOrderPixPaymentBox(order) && (
          <section
            data-testid="tracking-pix-card"
            className={`rounded-2xl ${tokens.surfaceCard} !border-[#F5B900]/65 p-4 sm:p-5 space-y-3`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h2 className={`text-sm font-bold ${tokens.textPrimary}`}>
                  Pagar com Pix (opcional antecipar)
                </h2>
                <p className={`text-xs ${tokens.textMuted}`}>
                  Se preferir, você também pode pagar na{' '}
                  {order.fulfillmentType === 'delivery'
                    ? 'entrega'
                    : 'retirada no balcão'}
                  .
                </p>
              </div>
              <span className={`font-mono tabular-nums text-sm font-extrabold px-2.5 py-1 rounded-lg ${tokens.accentPillBg}`}>
                {formatCurrencyBRL(order.totalAmount)}
              </span>
            </div>

            <div className={`p-3 rounded-xl ${tokens.surfaceDeep} flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
              <div className="min-w-0">
                <p className={`text-[11px] ${tokens.textMuted}`}>Chave Pix da loja</p>
                <p
                  data-testid="tracking-pix-key-value"
                  className={`text-sm font-mono font-semibold ${tokens.textPrimary} break-all select-all mt-0.5`}
                >
                  {order.storePixKey}
                </p>
              </div>

              <button
                type="button"
                data-testid="copy-pix-key-btn"
                onClick={() => void handleCopyPixKey(order.storePixKey)}
                className={`min-h-[40px] px-4 rounded-full text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                  copiedPix
                    ? 'bg-[#22C55E] text-[#0B0D11]'
                    : tokens.primaryBtn
                }`}
              >
                {copiedPix ? (
                  <>
                    <Check className="w-4 h-4" />
                    Chave Pix copiada!
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    Copiar chave Pix
                  </>
                )}
              </button>
            </div>
          </section>
        )}

        {/* Order Summary Card */}
        <section
          aria-label="Resumo do pedido"
          className={`rounded-2xl ${tokens.surfaceCard} p-4 sm:p-5 space-y-4`}
        >
          <div className={`flex items-center justify-between gap-2 border-b ${tokens.divider} pb-3`}>
            <div className="flex items-center gap-2 min-w-0">
              <FileText className={`w-4 h-4 ${tokens.accentText} shrink-0`} aria-hidden="true" />
              <h2 className={`text-sm sm:text-base font-extrabold ${tokens.textPrimary}`}>
                Resumo do Pedido
              </h2>
            </div>

            <button
              type="button"
              onClick={() => setDetailsExpanded((v) => !v)}
              aria-expanded={detailsExpanded}
              className={`inline-flex items-center gap-0.5 text-xs font-semibold ${tokens.accentText} hover:underline cursor-pointer shrink-0 whitespace-nowrap`}
            >
              <span>{detailsExpanded ? 'Ocultar histórico' : 'Ver detalhes'}</span>
              <ChevronRight
                className={`w-3.5 h-3.5 transition-transform ${
                  detailsExpanded ? 'rotate-90' : ''
                }`}
                aria-hidden="true"
              />
            </button>
          </div>

          {/* Items List */}
          <div className={`divide-y ${isDark ? 'divide-[#242936]' : 'divide-[#E2E6EF]'}`}>
            {order.items.map((item) => {
              const photoUrl = itemImagesMap.get(`${item.itemKind}:${item.refId}`);
              return (
                <div
                  key={item.id}
                  className="py-3 first:pt-0 last:pb-0 flex items-center gap-3"
                >
                  <div className={`w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden ${tokens.mediaBox} flex items-center justify-center shrink-0`}>
                    {hasUsableImage(photoUrl) ? (
                      <img
                        src={photoUrl}
                        alt={item.itemName}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={() => markImageBroken(photoUrl)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <ShoppingBag className={`w-5 h-5 ${tokens.accentText}`} aria-hidden="true" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <p className={`text-sm sm:text-[15px] font-extrabold ${tokens.textPrimary} leading-snug`}>
                      {item.itemName}
                    </p>
                    {item.itemKind === 'product' &&
                      item.unitLabel &&
                      ((item.conversionFactor ?? 1) > 1 ||
                        (item.unitLabel !== 'unidade' && item.unitLabel !== 'combo')) && (
                        <p className={`text-xs ${tokens.textSecondary}`}>
                          {item.unitLabel}
                          {item.conversionFactor &&
                          item.conversionFactor > 1 &&
                          item.baseQuantity
                            ? ` · ${item.baseQuantity} un no total`
                            : ''}
                        </p>
                      )}
                    {item.selectedAddons?.map((group) => (
                      <p key={group.groupId} className={`text-xs ${tokens.textSecondary}`}>
                        <span className={`font-semibold ${tokens.accentText}`}>{group.groupName}:</span>{' '}
                        {group.options.map((option) => option.name).join(', ')}
                      </p>
                    ))}
                    {item.itemNote && (
                      <p className={`text-xs ${tokens.textMuted}`}>Obs: {item.itemNote}</p>
                    )}
                    <p className={`text-base font-extrabold ${tokens.accentTextStrong} font-mono tabular-nums pt-0.5`}>
                      {formatCurrencyBRL(item.lineTotal)}
                    </p>
                  </div>

                  <span className={`px-3 py-1.5 rounded-xl ${tokens.surfaceDeep} text-xs font-bold ${tokens.textPrimary} font-mono tabular-nums shrink-0`}>
                    Qtd: {item.quantity}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Payment & Totals Breakdown */}
          <div className={`pt-3 border-t ${tokens.divider} space-y-2.5 text-xs sm:text-sm`}>
            <div className={`flex items-center justify-between gap-2 ${tokens.textSecondary}`}>
              <div className="flex items-center gap-2 min-w-0">
                <CreditCard className={`w-4 h-4 ${tokens.accentText} shrink-0`} aria-hidden="true" />
                <span>Subtotal</span>
              </div>
              <span className={`font-mono tabular-nums font-semibold ${tokens.textPrimary}`}>
                {formatCurrencyBRL(order.subtotalAmount)}
              </span>
            </div>

            <div className={`flex items-center justify-between gap-2 ${tokens.textSecondary}`}>
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                <span className={tokens.textMuted}>Pagamento</span>
                <span className={`inline-flex items-center gap-1.5 font-bold ${tokens.textPrimary}`}>
                  {renderPaymentMethodIcon(order.paymentMethod)}
                  <span>{order.paymentMethod}</span>
                </span>
                <span className={`text-[11px] px-2 py-0.5 rounded-full ${tokens.surfaceDeep} ${tokens.textMuted}`}>
                  {paymentStatusText}
                </span>
              </div>
              {order.paymentMethod === 'Dinheiro' && order.changeFor ? (
                <span className={`text-xs font-mono tabular-nums font-semibold ${tokens.accentTextStrong} shrink-0`}>
                  Troco p/ {formatCurrencyBRL(order.changeFor)}
                </span>
              ) : null}
            </div>

            <div className={`flex items-center justify-between gap-2 ${tokens.textSecondary}`}>
              <div className="flex items-center gap-2 min-w-0">
                <Truck className={`w-4 h-4 ${tokens.accentText} shrink-0`} aria-hidden="true" />
                <div className="min-w-0">
                  <span>
                    {order.fulfillmentType === 'delivery'
                      ? 'Taxa de entrega'
                      : 'Retirada no balcão'}
                  </span>
                  {order.fulfillmentType === 'delivery' &&
                    (order.deliveryFeeRule || order.deliveryFreeApplied) && (
                      <span className={`block text-[11px] ${tokens.textMuted} truncate`}>
                        {formatDeliveryFeeRuleLabel(
                          order.deliveryFeeRule,
                          order.deliveryFreeApplied,
                        )}
                      </span>
                    )}
                </div>
              </div>
              <span className={`font-mono tabular-nums font-semibold ${tokens.textPrimary} shrink-0`}>
                {order.deliveryFee <= 0
                  ? 'Grátis'
                  : formatCurrencyBRL(order.deliveryFee)}
              </span>
            </div>

            <div className={`flex items-center justify-between pt-2.5 border-t ${tokens.divider}`}>
              <span className={`text-base sm:text-lg font-extrabold ${tokens.accentTextStrong}`}>
                Total
              </span>
              <span className={`text-lg sm:text-xl font-extrabold ${tokens.accentTextStrong} font-mono tabular-nums`}>
                {formatCurrencyBRL(order.totalAmount)}
              </span>
            </div>
          </div>

          {/* Fulfillment Address / Pickup Details */}
          <div className={`p-3.5 rounded-xl ${tokens.surfaceDeep} space-y-2 text-xs`}>
            <div className="flex items-start gap-2.5">
              <MapPin className={`w-4 h-4 ${tokens.accentText} shrink-0 mt-0.5`} aria-hidden="true" />
              <div className="min-w-0 space-y-0.5">
                <p className={tokens.textMuted}>
                  {order.fulfillmentType === 'delivery'
                    ? 'Endereço de entrega'
                    : 'Local de retirada'}
                </p>
                {order.fulfillmentType === 'delivery' ? (
                  <>
                    <p className={`font-semibold ${tokens.textPrimary} leading-snug`}>
                      {order.deliveryAddress}
                    </p>
                    {(order.deliveryNeighborhood ||
                      order.deliveryCity ||
                      order.deliveryRegionName) && (
                      <p className={tokens.textSecondary}>
                        {[
                          order.deliveryNeighborhood
                            ? `Bairro ${order.deliveryNeighborhood}`
                            : order.deliveryRegionName,
                          order.deliveryCity,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    {order.deliveryReference && (
                      <p className={tokens.textMuted}>
                        Referência / Complemento: {order.deliveryReference}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <p className={`font-semibold ${tokens.textPrimary} leading-snug`}>
                      {order.storeAddress || order.storeName}
                    </p>
                    <p className={tokens.textMuted}>
                      O pedido será retirado diretamente no local.
                    </p>
                  </>
                )}
              </div>
            </div>

            {order.customerNote && (
              <div className={`flex items-start gap-2.5 pt-2 border-t ${tokens.divider}`}>
                <Package className={`w-4 h-4 ${tokens.accentText} shrink-0 mt-0.5`} aria-hidden="true" />
                <div className="min-w-0">
                  <p className={tokens.textMuted}>Observação do pedido</p>
                  <p className={`font-medium ${tokens.textPrimary} mt-0.5`}>
                    {order.customerNote}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Expanded History Timeline */}
          {detailsExpanded && order.statusHistory.length > 0 && (
            <div className={`pt-2 border-t ${tokens.divider} space-y-2.5`}>
              <h3 className={`text-xs font-bold uppercase tracking-wide ${tokens.textMuted}`}>
                Histórico de atualizações
              </h3>
              <div className="space-y-2">
                {order.statusHistory.map((ev) => (
                  <div
                    key={ev.id}
                    className={`flex items-start justify-between gap-3 text-xs border-b ${tokens.divider} last:border-b-0 pb-2 last:pb-0`}
                  >
                    <div>
                      <p className={`font-semibold ${tokens.textPrimary}`}>
                        {ORDER_STATUS_LABELS[ev.toStatus]}
                      </p>
                      {ev.reason && (
                        <p className={`${tokens.textMuted} mt-0.5`}>Motivo: {ev.reason}</p>
                      )}
                    </div>
                    <span className={`font-mono tabular-nums ${tokens.textMuted} shrink-0`}>
                      {formatTimeBR(ev.createdAtMs)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* WhatsApp Contact CTA */}
        {storeWhatsappUrl && (
          <a
            href={storeWhatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={`w-full min-h-[50px] px-4 rounded-2xl ${tokens.surfaceCard} hover:border-[#22C55E]/70 text-sm font-bold ${tokens.textPrimary} flex items-center justify-between gap-3 transition-colors`}
          >
            <span className="inline-flex items-center gap-3 min-w-0">
              <span className="w-8 h-8 rounded-full bg-[#22C55E]/15 border border-[#22C55E]/40 flex items-center justify-center shrink-0">
                <MessageCircle className="w-4 h-4 text-[#22C55E]" aria-hidden="true" />
              </span>
              <span className="truncate">
                Falar com o estabelecimento no WhatsApp
              </span>
            </span>
            <ChevronRight className="w-4 h-4 text-[#22C55E] shrink-0" aria-hidden="true" />
          </a>
        )}

        {/* Persistent Return Assurance Notice */}
        <div className={`rounded-2xl ${tokens.surfaceCard} px-4 py-3 flex items-center gap-3`}>
          <span className="w-8 h-8 rounded-full bg-[#F5B900]/15 border border-[#F5B900]/40 flex items-center justify-center shrink-0">
            <Info className={`w-4 h-4 ${tokens.accentText}`} aria-hidden="true" />
          </span>
          <p className={`text-xs sm:text-[13px] ${tokens.textSecondary} leading-snug`}>
            Você pode voltar aqui a qualquer momento para acompanhar seu pedido.
          </p>
        </div>

        {/* Bottom Return to Menu Button */}
        {onBackToMenu && (
          <button
            type="button"
            onClick={() => onBackToMenu(order.storeSlug)}
            className={`w-full min-h-[50px] px-5 rounded-full ${tokens.surfaceCard} !border-2 !border-[#F5B900] hover:bg-[#F5B900]/10 text-sm font-extrabold ${tokens.textPrimary} inline-flex items-center justify-center gap-2 cursor-pointer transition-colors`}
          >
            <Home className={`w-4 h-4 ${tokens.accentText}`} aria-hidden="true" />
            <span>Voltar para o cardápio</span>
          </button>
        )}
      </main>

      <OrderPrintModal
        order={printingOpen ? fromPublicTrackingRecord(order) : null}
        allowKitchenToggle={false}
        onClose={() => setPrintingOpen(false)}
      />
    </div>
  );
}
