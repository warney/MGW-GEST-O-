import type { FormEvent } from 'react';
import {
  ArrowLeft,
  Banknote,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  CreditCard,
  Crown,
  Gift,
  Home,
  Loader2,
  MapPin,
  Minus,
  Package,
  Phone,
  Plus,
  QrCode,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Store,
  Trash2,
  Truck,
  User,
  UserCheck,
} from 'lucide-react';
import type {
  DeliveryCoverageResolution,
  DigitalMenuSettingsInput,
  OnlineOrderFulfillment,
  OnlineOrderPaymentMethod,
  PublicCatalogCombo,
  PublicCatalogProduct,
} from '../types/finance';
import { formatCurrencyBRL } from '../utils/finance';
import { formatStockQty } from '../utils/inventory';
import { formatDeliveryFeeRuleLabel } from '../utils/deliveryRegions';
import type { ComputedCartSummary } from '../utils/onlineOrders';
import {
  composeDeliveryAddressLine,
  composeDeliveryReferenceLine,
  getStoreMonogram,
} from '../utils/menuPresentation';
import type { MenuThemeTokens } from '../utils/menuTheme';

export type CheckoutStep = 'cart' | 'customer' | 'payment';

export interface ServedNeighborhoodOption {
  city: string;
  neighborhood: string;
  regionId: string;
  regionName: string;
  deliveryFee: number;
  minimumOrderAmount: number;
  estimatedTime: string;
  isAvailableNow: boolean;
  unavailableReason: string;
}

export interface PublicMenuCartFlowProps {
  tokens: MenuThemeTokens;
  store: DigitalMenuSettingsInput;
  isAdega: boolean;
  isClosed: boolean;
  ageConfirmed: boolean;
  products: PublicCatalogProduct[];
  combos: PublicCatalogCombo[];
  cartSummary: ComputedCartSummary;
  fulfillmentType: OnlineOrderFulfillment;
  setFulfillmentType: (value: OnlineOrderFulfillment) => void;
  usesRegionalPricing: boolean;
  servedNeighborhoodOptions: ServedNeighborhoodOption[];
  coverageResolution: DeliveryCoverageResolution | null;
  onSelectServedNeighborhood: (value: string) => void;
  checkoutStep: CheckoutStep;
  setCheckoutStep: (step: CheckoutStep) => void;
  checkoutError: string | null;
  setCheckoutError: (err: string | null) => void;
  checkoutFieldError?: string | null;
  submitting: boolean;
  hasSavedProfile: boolean;
  onClearSavedProfile: () => void;
  // Customer identification fields
  customerName: string;
  setCustomerName: (v: string) => void;
  customerPhone: string;
  onChangePhone: (v: string) => void;
  deliveryNeighborhood: string;
  onChangeNeighborhood: (v: string) => void;
  deliveryCity: string;
  onChangeCity: (v: string) => void;
  deliveryStreet: string;
  setDeliveryStreet: (v: string) => void;
  deliveryNumber: string;
  setDeliveryNumber: (v: string) => void;
  hasNoNumber: boolean;
  onToggleHasNoNumber: (checked: boolean) => void;
  deliveryComplement: string;
  setDeliveryComplement: (v: string) => void;
  deliveryReference: string;
  setDeliveryReference: (v: string) => void;
  // Payment fields
  paymentMethod: OnlineOrderPaymentMethod;
  setPaymentMethod: (v: OnlineOrderPaymentMethod) => void;
  changeForInput: string;
  setChangeForInput: (v: string) => void;
  parsedChangeFor: number | null;
  cashChangeReturn: number | null;
  customerNote: string;
  setCustomerNote: (v: string) => void;
  // Item mutations & actions
  onUpdateItemQty: (
    kind: 'product' | 'combo',
    id: string,
    delta: number,
    presentation?: {
      conversionSource?: 'base' | 'product_package' | 'custom';
      packagingConversionId?: string | null;
      unitLabel?: string;
    },
  ) => void;
  onUpdateItemNote: (
    kind: 'product' | 'combo',
    id: string,
    note: string,
    conversionSource?: 'base' | 'product_package' | 'custom',
    packagingConversionId?: string | null,
  ) => void;
  onRemoveItem: (
    kind: 'product' | 'combo',
    id: string,
    conversionSource?: 'base' | 'product_package' | 'custom',
    packagingConversionId?: string | null,
  ) => void;
  onRequestAgeGate: (afterConfirm: () => void) => void;
  onAdvanceFromCustomer: (e: FormEvent) => void;
  onConfirmOrder: () => void;
  brokenImages: Record<string, boolean>;
  onMarkImageBroken: (url?: string) => void;
}

const STEP_ITEMS: Array<{ id: CheckoutStep; number: string; label: string }> = [
  { id: 'cart', number: '1', label: 'Sacola' },
  { id: 'customer', number: '2', label: 'Identificação' },
  { id: 'payment', number: '3', label: 'Pagamento' },
];

export function PublicMenuCartFlow(props: PublicMenuCartFlowProps) {
  const {
    tokens,
    store,
    isAdega,
    isClosed,
    ageConfirmed,
    products,
    combos,
    cartSummary,
    fulfillmentType,
    setFulfillmentType,
    usesRegionalPricing,
    servedNeighborhoodOptions,
    coverageResolution,
    onSelectServedNeighborhood,
    checkoutStep,
    setCheckoutStep,
    checkoutError,
    setCheckoutError,
    checkoutFieldError,
    submitting,
    hasSavedProfile,
    onClearSavedProfile,
    customerName,
    setCustomerName,
    customerPhone,
    onChangePhone,
    deliveryNeighborhood,
    onChangeNeighborhood,
    deliveryCity,
    onChangeCity,
    deliveryStreet,
    setDeliveryStreet,
    deliveryNumber,
    setDeliveryNumber,
    hasNoNumber,
    onToggleHasNoNumber,
    deliveryComplement,
    setDeliveryComplement,
    deliveryReference,
    setDeliveryReference,
    paymentMethod,
    setPaymentMethod,
    changeForInput,
    setChangeForInput,
    parsedChangeFor,
    cashChangeReturn,
    customerNote,
    setCustomerNote,
    onUpdateItemQty,
    onUpdateItemNote,
    onRemoveItem,
    onRequestAgeGate,
    onAdvanceFromCustomer,
    onConfirmOrder,
    brokenImages,
    onMarkImageBroken,
  } = props;

  const productImageById = new Map(
    products.filter((p) => p.imageUrl).map((p) => [p.id, p.imageUrl!]),
  );
  const comboImageById = new Map(
    combos.filter((c) => c.imageUrl).map((c) => [c.id, c.imageUrl!]),
  );

  const getItemImage = (kind: 'product' | 'combo', id: string): string | undefined => {
    const url = kind === 'combo' ? comboImageById.get(id) : productImageById.get(id);
    if (!url || brokenImages[url]) return undefined;
    return url;
  };

  const minimumProgressPct =
    cartSummary.minimumOrderAmount > 0
      ? Math.min(
          100,
          Math.round((cartSummary.subtotal / cartSummary.minimumOrderAmount) * 100),
        )
      : 100;

  const freeDeliveryThreshold = coverageResolution?.freeDeliveryThreshold ?? 0;
  const freeDeliveryProgressPct =
    freeDeliveryThreshold > 0
      ? Math.min(100, Math.round((cartSummary.subtotal / freeDeliveryThreshold) * 100))
      : 0;

  const composedAddressPreview = composeDeliveryAddressLine({
    street: deliveryStreet,
    number: deliveryNumber,
    hasNoNumber,
    neighborhood:
      coverageResolution?.matchedNeighborhood || deliveryNeighborhood.trim(),
    city: coverageResolution?.matchedCity || deliveryCity.trim(),
  });
  const composedReferencePreview = composeDeliveryReferenceLine({
    complement: deliveryComplement,
    reference: deliveryReference,
  });

  const stepIndex = STEP_ITEMS.findIndex((s) => s.id === checkoutStep);

  const stepTitle =
    checkoutStep === 'cart'
      ? 'Meu Pedido'
      : checkoutStep === 'customer'
        ? 'Seus Dados'
        : 'Pagamento e Confirmação';

  return (
    <div className="space-y-4">
      {/* Header with Back Arrow, Store Identity & 3-Step Indicator */}
      <div className={`border-b ${tokens.divider} pb-3.5 space-y-3`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {checkoutStep !== 'cart' ? (
              <button
                type="button"
                onClick={() => {
                  setCheckoutError(null);
                  setCheckoutStep(checkoutStep === 'payment' ? 'customer' : 'cart');
                }}
                aria-label={
                  checkoutStep === 'payment'
                    ? 'Voltar para identificação'
                    : 'Voltar para sacola'
                }
                className={`w-9 h-9 rounded-full ${tokens.surfaceSubtle} hover:border-[#F5B900] flex items-center justify-center ${tokens.textPrimary} cursor-pointer transition-colors shrink-0`}
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              </button>
            ) : (
              <div
                className={`w-9 h-9 rounded-full overflow-hidden border-[1.5px] border-[#F5B900] flex items-center justify-center shrink-0 text-xs font-extrabold ${
                  tokens.isDark
                    ? 'bg-[#181C24] text-[#F5B900]'
                    : 'bg-[#FFFBEB] text-[#8A5D00]'
                }`}
              >
                {store.logoUrl && !brokenImages[store.logoUrl] ? (
                  <img
                    src={store.logoUrl}
                    alt={store.storeName}
                    referrerPolicy="no-referrer"
                    onError={() => onMarkImageBroken(store.logoUrl)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span aria-hidden="true">{getStoreMonogram(store.storeName)}</span>
                )}
              </div>
            )}

            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                {checkoutStep === 'cart' && (
                  <ShoppingCart
                    className={`w-3.5 h-3.5 ${tokens.accentText} shrink-0`}
                    aria-hidden="true"
                  />
                )}
                <h2 className={`font-display text-base font-extrabold ${tokens.textPrimary} truncate`}>
                  {stepTitle}
                </h2>
              </div>
              <p className={`text-[11px] ${tokens.textMuted} truncate`}>
                {store.storeName}
              </p>
            </div>
          </div>

          {cartSummary.totalItemsCount > 0 && (
            <span
              className={`text-[11px] font-mono font-bold tabular-nums px-2.5 py-1 rounded-full ${tokens.badgeNeutral} shrink-0`}
            >
              {cartSummary.totalItemsCount}{' '}
              {cartSummary.totalItemsCount === 1 ? 'item' : 'itens'}
            </span>
          )}
        </div>

        {/* Visual Step Progress */}
        {cartSummary.lines.length > 0 && (
          <nav
            aria-label="Etapas do pedido"
            data-testid="checkout-stepper"
            className={`grid grid-cols-3 gap-1 p-1 rounded-xl ${tokens.surfaceSubtle}`}
          >
            {STEP_ITEMS.map((step, idx) => {
              const isCurrent = step.id === checkoutStep;
              const isCompleted = idx < stepIndex;
              const canJump = isCompleted;
              return (
                <button
                  key={step.id}
                  type="button"
                  disabled={!canJump}
                  onClick={() => {
                    if (canJump) {
                      setCheckoutError(null);
                      setCheckoutStep(step.id);
                    }
                  }}
                  className={`min-h-[32px] px-2 rounded-lg text-[11px] font-bold inline-flex items-center justify-center gap-1 transition-colors ${
                    isCurrent
                      ? 'bg-[#F5B900] text-[#111827] shadow-sm'
                      : isCompleted
                        ? `${tokens.successBanner} ${tokens.successText} cursor-pointer`
                        : `${tokens.textMuted} cursor-default`
                  }`}
                >
                  {isCompleted ? (
                    <Check className="w-3 h-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <span className="font-mono">{step.number}.</span>
                  )}
                  <span className="truncate">{step.label}</span>
                </button>
              );
            })}
          </nav>
        )}
      </div>

      {/* Global Alerts */}
      {isClosed && (
        <div
          role="status"
          className={`p-3 rounded-xl text-xs ${tokens.dangerBanner} ${tokens.dangerText}`}
        >
          {isAdega
            ? 'O estabelecimento está fechado no momento. Você pode consultar o catálogo, mas o envio de pedidos está temporariamente indisponível.'
            : 'A lanchonete está fechada no momento. Você pode consultar o cardápio, mas o envio de pedidos está temporariamente indisponível.'}
        </div>
      )}

      {cartSummary.missingItems.length > 0 && (
        <div
          role="status"
          className={`p-3 rounded-xl text-xs ${tokens.warningBanner} ${tokens.warningText}`}
        >
          Alguns itens selecionados ficaram indisponíveis e foram removidos do cálculo.
        </div>
      )}

      {isAdega && cartSummary.stockErrors.length > 0 && (
        <div
          role="alert"
          className={`p-3 rounded-xl text-xs space-y-1 ${tokens.dangerBanner} ${tokens.dangerText}`}
        >
          {cartSummary.stockErrors.map((errMsg, idx) => (
            <p key={idx}>{errMsg}</p>
          ))}
        </div>
      )}

      {checkoutError && (
        <div
          role="alert"
          data-testid="checkout-error-alert"
          className={`p-3 rounded-xl text-xs font-medium ${tokens.dangerBanner} ${tokens.dangerText}`}
        >
          {checkoutError}
        </div>
      )}

      {/* Empty Bag State */}
      {cartSummary.lines.length === 0 ? (
        <div className="py-8 text-center space-y-2.5">
          <div
            className={`w-12 h-12 rounded-2xl ${tokens.surfaceElevated} flex items-center justify-center mx-auto`}
          >
            <ShoppingBag className={`w-5 h-5 ${tokens.accentText}`} aria-hidden="true" />
          </div>
          <p className={`text-sm font-bold ${tokens.textPrimary}`}>
            Sua sacola está vazia
          </p>
          <p className={`text-xs ${tokens.textMuted} max-w-[240px] mx-auto`}>
            {isAdega
              ? 'Escolha bebidas, gelo ou combos da adega para montar seu pedido em segundos.'
              : 'Escolha combos ou lanches do cardápio para montar seu pedido em segundos.'}
          </p>
        </div>
      ) : checkoutStep === 'cart' ? (
        /* ========================= ETAPA 2 — SACOLA ========================= */
        <div data-testid="checkout-step-bag" className="space-y-4">
          {/* Item Cards with Photos */}
          <div className="space-y-3 max-h-[370px] overflow-y-auto pr-0.5">
            {cartSummary.lines.map((line) => {
              const photoUrl = getItemImage(line.kind, line.id);
              return (
                <div
                  key={line.lineKey}
                  data-testid={`bag-item-${line.id}`}
                  className={`p-3.5 rounded-2xl ${tokens.surfaceCard} space-y-3 ${
                    line.stockExceedsAvailable ? '!border-[#EF4444]' : ''
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {/* Product / Combo Thumbnail */}
                    <div
                      className={`w-16 h-16 rounded-xl overflow-hidden ${tokens.mediaBox} flex items-center justify-center shrink-0`}
                    >
                      {photoUrl ? (
                        <img
                          src={photoUrl}
                          alt={line.name}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          onError={() => onMarkImageBroken(photoUrl)}
                          className={`w-full h-full ${
                            isAdega && line.kind === 'product'
                              ? 'object-contain p-1'
                              : 'object-cover'
                          }`}
                        />
                      ) : line.kind === 'combo' ? (
                        <Crown className={`w-5 h-5 ${tokens.accentText}`} aria-hidden="true" />
                      ) : (
                        <ShoppingBag
                          className={`w-5 h-5 ${tokens.accentText}`}
                          aria-hidden="true"
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className={`text-sm font-extrabold ${tokens.textPrimary} leading-snug`}>
                            {line.name}
                          </p>
                          <p className={`text-[11px] ${tokens.textMuted} font-mono tabular-nums`}>
                            {formatCurrencyBRL(line.unitPrice)} / un
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onRemoveItem(
                              line.kind,
                              line.id,
                              line.conversionSource,
                              line.packagingConversionId,
                            )
                          }
                          aria-label={`Excluir ${line.name} do carrinho`}
                          className={`w-7 h-7 rounded-lg ${tokens.textMuted} hover:text-[#EF4444] flex items-center justify-center cursor-pointer transition-colors shrink-0 -mt-0.5`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      {line.kind === 'product' &&
                        (line.conversionFactor > 1 ||
                          (isAdega && line.unitLabel && line.unitLabel !== 'unidade')) && (
                          <p className={`text-[10.5px] font-bold ${tokens.accentText}`}>
                            {line.unitLabel}
                            {line.conversionFactor > 1
                              ? ` · Consome ${formatStockQty(line.baseQuantity, 'un')} do estoque`
                              : ''}
                          </p>
                        )}

                      {line.selectedAddons.map((group) => (
                        <p key={group.groupId} className={`text-[11px] ${tokens.textSecondary}`}>
                          <span className={`font-semibold ${tokens.accentText}`}>
                            {group.groupName}:
                          </span>{' '}
                          {group.options.map((option) => option.name).join(', ')}
                        </p>
                      ))}

                      <div className="flex items-center justify-between gap-2 pt-1.5">
                        <div
                          className={`inline-flex items-center gap-1.5 rounded-full p-0.5 ${tokens.stepperShell}`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateItemQty(line.kind, line.id, -1, {
                                conversionSource: line.conversionSource,
                                packagingConversionId: line.packagingConversionId,
                                unitLabel: line.unitLabel,
                              })
                            }
                            aria-label={`Remover 1 ${line.name}`}
                            className={`w-7 h-7 rounded-full ${tokens.stepperMinusBtn} flex items-center justify-center cursor-pointer transition-colors`}
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span
                            className={`w-5 text-center text-xs font-mono font-extrabold tabular-nums ${tokens.textPrimary}`}
                          >
                            {line.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateItemQty(line.kind, line.id, 1, {
                                conversionSource: line.conversionSource,
                                packagingConversionId: line.packagingConversionId,
                                unitLabel: line.unitLabel,
                              })
                            }
                            aria-label={`Adicionar 1 ${line.name}`}
                            className="w-7 h-7 rounded-full bg-[#F5B900] hover:bg-[#FFC928] flex items-center justify-center text-[#111827] cursor-pointer transition-colors"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <span className={`text-sm font-extrabold font-mono tabular-nums ${tokens.textPrimary}`}>
                          {formatCurrencyBRL(line.lineTotal)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className={`p-2.5 rounded-xl ${tokens.surfaceSubtle} space-y-1`}>
                    <label
                      htmlFor={`bag-note-${line.lineKey}`}
                      className={`block text-[10.5px] font-semibold ${tokens.textSecondary}`}
                    >
                      Observação (opcional)
                    </label>
                    <input
                      id={`bag-note-${line.lineKey}`}
                      type="text"
                      maxLength={200}
                      value={line.note}
                      onChange={(e) =>
                        onUpdateItemNote(
                          line.kind,
                          line.id,
                          e.target.value,
                          line.conversionSource,
                          line.packagingConversionId,
                        )
                      }
                      placeholder={
                        isAdega
                          ? 'Ex: bem gelada, entregar na portaria...'
                          : 'Ex: sem cebola, bem passado...'
                      }
                      aria-label={`Observação para ${line.name}`}
                      className={`w-full min-h-[34px] px-2.5 rounded-lg text-xs ${tokens.inputField}`}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Fulfillment Stacked Radio Cards (Matches Reference Image 2 Panel 2) */}
          <div className="space-y-2.5">
            {store.acceptsDelivery && (
              <button
                type="button"
                onClick={() => setFulfillmentType('delivery')}
                className={`w-full p-3.5 rounded-2xl text-left flex items-center justify-between gap-3 cursor-pointer transition-all ${
                  fulfillmentType === 'delivery'
                    ? tokens.isDark
                      ? 'bg-[#F5B900]/12 border-2 border-[#F5B900]'
                      : 'bg-[#FFFBEB] border-2 border-[#F5B900] shadow-[0_4px_14px_rgba(245,185,0,0.14)]'
                    : `${tokens.surfaceCard} hover:border-[#F5B900]/60`
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                      fulfillmentType === 'delivery'
                        ? 'bg-[#F5B900] text-[#111827]'
                        : `${tokens.surfaceSubtle} ${tokens.accentText}`
                    }`}
                  >
                    <Truck className="w-5 h-5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className={`text-sm font-extrabold ${tokens.textPrimary} leading-tight`}>
                      Entrega
                    </p>
                    <p className={`text-xs ${tokens.textMuted} truncate mt-0.5`}>
                      {coverageResolution &&
                      fulfillmentType === 'delivery' &&
                      (deliveryNeighborhood.trim() ||
                        deliveryStreet.trim() ||
                        !usesRegionalPricing)
                        ? `Receba em casa · ${
                            cartSummary.deliveryFee <= 0
                              ? 'Grátis'
                              : formatCurrencyBRL(cartSummary.deliveryFee)
                          }`
                        : usesRegionalPricing
                          ? 'Receba em casa · taxa por bairro'
                          : `Receba em casa · ${
                              store.deliveryFee <= 0
                                ? 'Grátis'
                                : formatCurrencyBRL(store.deliveryFee)
                            }`}
                    </p>
                  </div>
                </div>

                <span
                  aria-hidden="true"
                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                    fulfillmentType === 'delivery'
                      ? tokens.isDark
                        ? 'bg-[#F5B900] text-[#111827]'
                        : 'bg-[#111827] text-[#F5B900]'
                      : `border-2 ${tokens.isDark ? 'border-[#3B4254]' : 'border-[#CBD5E1]'}`
                  }`}
                >
                  {fulfillmentType === 'delivery' && (
                    <Check className="w-3 h-3 stroke-[3]" />
                  )}
                </span>
              </button>
            )}

            {store.acceptsPickup && (
              <button
                type="button"
                onClick={() => setFulfillmentType('pickup')}
                className={`w-full p-3.5 rounded-2xl text-left flex items-center justify-between gap-3 cursor-pointer transition-all ${
                  fulfillmentType === 'pickup'
                    ? tokens.isDark
                      ? 'bg-[#F5B900]/12 border-2 border-[#F5B900]'
                      : 'bg-[#FFFBEB] border-2 border-[#F5B900] shadow-[0_4px_14px_rgba(245,185,0,0.14)]'
                    : `${tokens.surfaceCard} hover:border-[#F5B900]/60`
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                      fulfillmentType === 'pickup'
                        ? 'bg-[#F5B900] text-[#111827]'
                        : `${tokens.surfaceSubtle} ${tokens.accentText}`
                    }`}
                  >
                    <Store className="w-5 h-5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className={`text-sm font-extrabold ${tokens.textPrimary} leading-tight`}>
                      Retirada no balcão
                    </p>
                    <p className={`text-xs ${tokens.textMuted} truncate mt-0.5`}>
                      Retire no estabelecimento · sem taxa
                    </p>
                  </div>
                </div>

                <span
                  aria-hidden="true"
                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                    fulfillmentType === 'pickup'
                      ? tokens.isDark
                        ? 'bg-[#F5B900] text-[#111827]'
                        : 'bg-[#111827] text-[#F5B900]'
                      : `border-2 ${tokens.isDark ? 'border-[#3B4254]' : 'border-[#CBD5E1]'}`
                  }`}
                >
                  {fulfillmentType === 'pickup' && (
                    <Check className="w-3 h-3 stroke-[3]" />
                  )}
                </span>
              </button>
            )}

            {fulfillmentType === 'delivery' &&
              usesRegionalPricing &&
              servedNeighborhoodOptions.length > 0 && (
                <div className={`p-3 rounded-2xl ${tokens.surfaceSubtle} space-y-2`}>
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="cart-neighborhood-select"
                      className={`inline-flex items-center gap-1.5 text-xs font-bold ${tokens.textPrimary}`}
                    >
                      <MapPin className={`w-3.5 h-3.5 ${tokens.accentText} shrink-0`} aria-hidden="true" />
                      <span>
                        {coverageResolution?.matchedNeighborhood
                          ? `${coverageResolution.matchedNeighborhood}${
                              coverageResolution.matchedCity
                                ? ` (${coverageResolution.matchedCity})`
                                : ''
                            }`
                          : 'Bairro de entrega'}
                      </span>
                    </label>
                    <span className={`text-[11px] font-mono tabular-nums font-semibold ${tokens.textSecondary}`}>
                      {coverageResolution?.matchedRegion
                        ? cartSummary.deliveryFee <= 0
                          ? 'Grátis'
                          : formatCurrencyBRL(cartSummary.deliveryFee)
                        : 'Selecione'}
                    </span>
                  </div>
                  <select
                    id="cart-neighborhood-select"
                    value={
                      coverageResolution?.matchedRegion &&
                      coverageResolution.matchedNeighborhood
                        ? `${coverageResolution.matchedRegion.id}::${coverageResolution.matchedNeighborhood}`
                        : ''
                    }
                    onChange={(e) => onSelectServedNeighborhood(e.target.value)}
                    className={`w-full min-h-[42px] px-3 rounded-xl text-xs ${tokens.inputField}`}
                  >
                    <option value="">Selecione seu bairro...</option>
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

            {/* Free Delivery Progress Indicator (Matches Reference Green Banner) */}
            {fulfillmentType === 'delivery' &&
              coverageResolution &&
              coverageResolution.freeDeliveryApplied && (
                <div
                  data-testid="bag-free-delivery-applied"
                  className={`px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 ${tokens.successBanner} ${tokens.successText}`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Entrega grátis aplicada neste pedido!</span>
                </div>
              )}

            {fulfillmentType === 'delivery' &&
              coverageResolution &&
              !coverageResolution.freeDeliveryApplied &&
              coverageResolution.missingForFreeDelivery > 0 && (
                <div
                  data-testid="bag-free-delivery-progress"
                  className={`p-3 rounded-xl space-y-2 ${tokens.successBanner}`}
                >
                  <div className={`flex items-center gap-2 text-xs font-bold font-mono tabular-nums ${tokens.successText}`}>
                    <Gift className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      Faltam {formatCurrencyBRL(coverageResolution.missingForFreeDelivery)} para ganhar entrega grátis!
                    </span>
                  </div>
                  <div className={`h-1.5 rounded-full overflow-hidden ${tokens.isDark ? 'bg-[#0B0D11]' : 'bg-white/90'}`}>
                    <div
                      className="h-full bg-[#22C55E] rounded-full transition-all duration-200"
                      style={{ width: `${freeDeliveryProgressPct}%` }}
                    />
                  </div>
                </div>
              )}

            {fulfillmentType === 'delivery' &&
              coverageResolution &&
              !coverageResolution.available &&
              coverageResolution.reasonCode !== 'missing_neighborhood' && (
                <div
                  className={`p-3 rounded-xl text-[11px] space-y-1.5 ${tokens.dangerBanner} ${tokens.dangerText}`}
                >
                  <p>{coverageResolution.message}</p>
                  {store.acceptsPickup && (
                    <button
                      type="button"
                      onClick={() => setFulfillmentType('pickup')}
                      className={`text-[11px] font-bold ${tokens.accentText} hover:underline cursor-pointer`}
                    >
                      Trocar para Retirada no balcão
                    </button>
                  )}
                </div>
              )}
          </div>

          {/* Bag Totals */}
          <div className={`pt-2 border-t ${tokens.divider} space-y-2 text-xs`}>
            <div className={`flex justify-between ${tokens.textSecondary}`}>
              <span>Subtotal</span>
              <span className={`font-mono tabular-nums font-bold ${tokens.textPrimary}`}>
                {formatCurrencyBRL(cartSummary.subtotal)}
              </span>
            </div>
            <div className={`flex justify-between items-start gap-2 ${tokens.textSecondary}`}>
              <span>
                {fulfillmentType === 'delivery' ? 'Entrega' : 'Retirada'}
                {fulfillmentType === 'delivery' &&
                  coverageResolution?.matchedRegion?.name && (
                    <span className={`block text-[10.5px] ${tokens.textMuted}`}>
                      {coverageResolution.matchedNeighborhood ||
                        coverageResolution.matchedRegion.name}
                      {coverageResolution.estimatedTime
                        ? ` · ${coverageResolution.estimatedTime}`
                        : ''}
                    </span>
                  )}
              </span>
              <span className={`font-mono tabular-nums font-bold ${tokens.textPrimary} shrink-0`}>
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
            <div className={`flex justify-between items-baseline text-base font-extrabold ${tokens.textPrimary} pt-2 border-t ${tokens.divider}`}>
              <span>Total</span>
              <span className={`text-lg font-mono tabular-nums ${tokens.accentTextStrong}`}>
                {formatCurrencyBRL(cartSummary.totalAmount)}
              </span>
            </div>
          </div>

          {cartSummary.belowMinimum && (
            <div className={`p-3 rounded-xl space-y-1.5 ${tokens.warningBanner}`}>
              <p className={`text-xs font-semibold font-mono tabular-nums ${tokens.warningText}`}>
                Faltam {formatCurrencyBRL(cartSummary.missingForMinimum)} para atingir o pedido mínimo de{' '}
                {formatCurrencyBRL(cartSummary.minimumOrderAmount)}.
              </p>
              <div className={`h-1.5 rounded-full overflow-hidden ${tokens.isDark ? 'bg-[#0B0D11]' : 'bg-white/90'}`}>
                <div
                  className="h-full bg-[#F5B900] rounded-full transition-all duration-200"
                  style={{ width: `${minimumProgressPct}%` }}
                />
              </div>
            </div>
          )}

          <button
            type="button"
            data-testid="checkout-continue-to-customer-btn"
            disabled={isClosed || cartSummary.belowMinimum || (isAdega && cartSummary.hasStockIssues)}
            onClick={() => {
              const proceed = () => {
                setCheckoutError(null);
                setCheckoutStep('customer');
              };
              if (isAdega && !ageConfirmed) {
                onRequestAgeGate(proceed);
                return;
              }
              proceed();
            }}
            className={`w-full min-h-[50px] px-5 rounded-full text-sm font-extrabold uppercase tracking-wide inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${tokens.primaryBtn}`}
          >
            <span>
              {isClosed
                ? 'Loja fechada no momento'
                : isAdega && cartSummary.hasStockIssues
                  ? 'Ajuste o estoque dos itens para continuar'
                  : 'CONTINUAR'}
            </span>
            {!isClosed && !(isAdega && cartSummary.hasStockIssues) && (
              <ChevronRight className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      ) : checkoutStep === 'customer' ? (
        /* ========================= ETAPA 3 — IDENTIFICAÇÃO ========================= */
        <form
          onSubmit={onAdvanceFromCustomer}
          data-testid="checkout-step-customer"
          className="space-y-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setCheckoutError(null);
                setCheckoutStep('cart');
              }}
              className={`text-xs font-semibold ${tokens.accentText} hover:underline inline-flex items-center gap-1 cursor-pointer`}
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Voltar para sacola
            </button>

            {hasSavedProfile && (
              <button
                type="button"
                onClick={onClearSavedProfile}
                className={`text-[11px] ${tokens.textMuted} hover:underline cursor-pointer`}
              >
                Limpar dados salvos
              </button>
            )}
          </div>

          <div className={`p-3 rounded-xl ${tokens.surfaceSubtle} flex items-center gap-2.5 text-xs`}>
            <UserCheck className={`w-4 h-4 ${tokens.accentText} shrink-0`} aria-hidden="true" />
            <span className={tokens.textSecondary}>
              Seus dados ficam salvos apenas neste aparelho para agilizar próximos pedidos.
            </span>
          </div>

          <div>
            <label
              htmlFor="ck-name"
              className={`flex items-center gap-1.5 text-xs font-semibold ${tokens.textSecondary} mb-1.5`}
            >
              <User className={`w-3.5 h-3.5 ${tokens.textMuted}`} aria-hidden="true" />
              <span>Nome completo *</span>
            </label>
            <input
              id="ck-name"
              type="text"
              required
              maxLength={80}
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Ex: João Pedro Silva"
              aria-invalid={checkoutFieldError === 'customerName'}
              className={`w-full min-h-[46px] px-3.5 rounded-xl text-sm ${tokens.inputField} ${
                checkoutFieldError === 'customerName' ? '!border-[#EF4444]' : ''
              }`}
            />
          </div>

          <div>
            <label
              htmlFor="ck-phone"
              className={`flex items-center gap-1.5 text-xs font-semibold ${tokens.textSecondary} mb-1.5`}
            >
              <Phone className={`w-3.5 h-3.5 ${tokens.textMuted}`} aria-hidden="true" />
              <span>WhatsApp / Telefone *</span>
            </label>
            <input
              id="ck-phone"
              type="tel"
              required
              maxLength={24}
              value={customerPhone}
              onChange={(e) => onChangePhone(e.target.value)}
              placeholder="(92) 99999-9999"
              aria-invalid={checkoutFieldError === 'customerPhone'}
              className={`w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono ${tokens.inputField} ${
                checkoutFieldError === 'customerPhone' ? '!border-[#EF4444]' : ''
              }`}
            />
          </div>

          {fulfillmentType === 'delivery' ? (
            <div className="space-y-3 pt-0.5">
              {usesRegionalPricing && servedNeighborhoodOptions.length > 0 && (
                <div>
                  <label
                    htmlFor="ck-neighborhood-select"
                    className={`flex items-center gap-1.5 text-xs font-semibold ${tokens.textSecondary} mb-1.5`}
                  >
                    <MapPin className={`w-3.5 h-3.5 ${tokens.textMuted}`} aria-hidden="true" />
                    <span>Bairro atendido *</span>
                  </label>
                  <select
                    id="ck-neighborhood-select"
                    value={
                      coverageResolution?.matchedRegion &&
                      coverageResolution.matchedNeighborhood
                        ? `${coverageResolution.matchedRegion.id}::${coverageResolution.matchedNeighborhood}`
                        : deliveryNeighborhood.trim()
                          ? '__other__'
                          : ''
                    }
                    onChange={(e) => onSelectServedNeighborhood(e.target.value)}
                    className={`w-full min-h-[46px] px-3.5 rounded-xl text-sm ${tokens.inputField}`}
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
                    className={`flex items-center gap-1.5 text-xs font-semibold ${tokens.textSecondary} mb-1.5`}
                  >
                    <MapPin className={`w-3.5 h-3.5 ${tokens.textMuted}`} aria-hidden="true" />
                    <span>Bairro {usesRegionalPricing ? '*' : '(opcional)'}</span>
                  </label>
                  <input
                    id="ck-neighborhood"
                    type="text"
                    required={usesRegionalPricing}
                    maxLength={100}
                    value={deliveryNeighborhood}
                    onChange={(e) => onChangeNeighborhood(e.target.value)}
                    placeholder="Ex: Centro, Parque 10"
                    aria-invalid={checkoutFieldError === 'deliveryNeighborhood'}
                    className={`w-full min-h-[46px] px-3.5 rounded-xl text-sm ${tokens.inputField} ${
                      checkoutFieldError === 'deliveryNeighborhood' ? '!border-[#EF4444]' : ''
                    }`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="ck-city"
                    className={`flex items-center gap-1.5 text-xs font-semibold ${tokens.textSecondary} mb-1.5`}
                  >
                    <MapPin className={`w-3.5 h-3.5 ${tokens.textMuted}`} aria-hidden="true" />
                    <span>Cidade / Município</span>
                  </label>
                  <input
                    id="ck-city"
                    type="text"
                    maxLength={100}
                    value={deliveryCity}
                    onChange={(e) => onChangeCity(e.target.value)}
                    placeholder="Ex: Manaus"
                    className={`w-full min-h-[46px] px-3.5 rounded-xl text-sm ${tokens.inputField}`}
                  />
                </div>
              </div>

              {coverageResolution && !coverageResolution.available && (
                <div
                  role="alert"
                  className={`p-3 rounded-xl text-xs space-y-1.5 ${tokens.dangerBanner} ${tokens.dangerText}`}
                >
                  <p>{coverageResolution.message}</p>
                  {store.acceptsPickup && (
                    <button
                      type="button"
                      onClick={() => {
                        setCheckoutError(null);
                        setFulfillmentType('pickup');
                      }}
                      className={`text-xs font-bold ${tokens.accentText} hover:underline cursor-pointer`}
                    >
                      Trocar para Retirada no balcão
                    </button>
                  )}
                </div>
              )}

              {coverageResolution &&
                coverageResolution.available &&
                (coverageResolution.matchedRegion || usesRegionalPricing) && (
                  <div className={`p-3 rounded-xl text-xs space-y-0.5 ${tokens.successBanner}`}>
                    <p className={`font-bold ${tokens.successText}`}>
                      {coverageResolution.matchedRegion
                        ? `Área atendida: ${coverageResolution.matchedRegion.name} (${coverageResolution.matchedCity || coverageResolution.matchedRegion.city})`
                        : coverageResolution.message}
                    </p>
                    <p className={`text-[11px] ${tokens.textSecondary} font-mono tabular-nums`}>
                      Taxa:{' '}
                      {coverageResolution.appliedDeliveryFee <= 0
                        ? 'Grátis'
                        : formatCurrencyBRL(coverageResolution.appliedDeliveryFee)}{' '}
                      ·{' '}
                      {formatDeliveryFeeRuleLabel(
                        coverageResolution.feeRule,
                        coverageResolution.freeDeliveryApplied,
                      )}
                      {coverageResolution.estimatedTime
                        ? ` · Previsão: ${coverageResolution.estimatedTime}`
                        : ''}
                    </p>
                  </div>
                )}

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-8">
                  <label
                    htmlFor="ck-street"
                    className={`flex items-center gap-1.5 text-xs font-semibold ${tokens.textSecondary} mb-1.5`}
                  >
                    <Home className={`w-3.5 h-3.5 ${tokens.textMuted}`} aria-hidden="true" />
                    <span>Endereço completo (Rua / Av.) *</span>
                  </label>
                  <input
                    id="ck-street"
                    type="text"
                    required
                    maxLength={140}
                    value={deliveryStreet}
                    onChange={(e) => setDeliveryStreet(e.target.value)}
                    placeholder="Ex: Rua das Flores"
                    aria-invalid={checkoutFieldError === 'deliveryStreet'}
                    className={`w-full min-h-[46px] px-3.5 rounded-xl text-sm ${tokens.inputField} ${
                      checkoutFieldError === 'deliveryStreet' ? '!border-[#EF4444]' : ''
                    }`}
                  />
                </div>

                <div className="sm:col-span-4">
                  <label
                    htmlFor="ck-number"
                    className={`block text-xs font-semibold ${tokens.textSecondary} mb-1.5`}
                  >
                    Número {!hasNoNumber ? '*' : ''}
                  </label>
                  <input
                    id="ck-number"
                    type="text"
                    required={!hasNoNumber}
                    disabled={hasNoNumber}
                    maxLength={24}
                    value={hasNoNumber ? 'S/N' : deliveryNumber}
                    onChange={(e) => setDeliveryNumber(e.target.value)}
                    placeholder="123"
                    aria-invalid={checkoutFieldError === 'deliveryNumber'}
                    className={`w-full min-h-[46px] px-3.5 rounded-xl text-sm font-mono ${tokens.inputField} disabled:opacity-60 ${
                      checkoutFieldError === 'deliveryNumber' ? '!border-[#EF4444]' : ''
                    }`}
                  />
                </div>
              </div>

              <label className={`inline-flex items-center gap-2 text-xs ${tokens.textSecondary} cursor-pointer select-none`}>
                <input
                  id="ck-no-number"
                  type="checkbox"
                  checked={hasNoNumber}
                  onChange={(e) => onToggleHasNoNumber(e.target.checked)}
                  className="w-4 h-4 accent-[#F5B900] rounded"
                />
                <span>Endereço sem número (S/N)</span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="ck-complement"
                    className={`block text-xs font-semibold ${tokens.textSecondary} mb-1.5`}
                  >
                    Complemento (opcional)
                  </label>
                  <input
                    id="ck-complement"
                    type="text"
                    maxLength={80}
                    value={deliveryComplement}
                    onChange={(e) => setDeliveryComplement(e.target.value)}
                    placeholder="Apto 202, Bloco B, Casa 2"
                    className={`w-full min-h-[46px] px-3.5 rounded-xl text-sm ${tokens.inputField}`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="ck-reference"
                    className={`block text-xs font-semibold ${tokens.textSecondary} mb-1.5`}
                  >
                    Ponto de referência (opcional)
                  </label>
                  <input
                    id="ck-reference"
                    type="text"
                    maxLength={100}
                    value={deliveryReference}
                    onChange={(e) => setDeliveryReference(e.target.value)}
                    placeholder="Próx. ao supermercado"
                    className={`w-full min-h-[46px] px-3.5 rounded-xl text-sm ${tokens.inputField}`}
                  />
                </div>
              </div>
            </div>
          ) : (
            /* Pickup Location Info Box */
            <div className={`p-3.5 rounded-2xl ${tokens.surfaceSubtle} space-y-1.5 text-xs`}>
              <div className="flex items-center gap-2">
                <Store className={`w-4 h-4 ${tokens.accentText} shrink-0`} aria-hidden="true" />
                <span className={`font-bold ${tokens.textPrimary}`}>
                  Retirada no balcão — {store.storeName}
                </span>
              </div>
              {store.address && (
                <p className={`${tokens.textSecondary} flex items-start gap-1.5`}>
                  <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{store.address}</span>
                </p>
              )}
              {store.openingHours && (
                <p className={`${tokens.textMuted} flex items-center gap-1.5`}>
                  <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{store.openingHours}</span>
                </p>
              )}
            </div>
          )}

          <button
            type="submit"
            data-testid="checkout-continue-to-payment-btn"
            disabled={isClosed}
            className={`w-full min-h-[50px] px-5 rounded-full text-sm font-extrabold uppercase tracking-wide inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 ${tokens.primaryBtn}`}
          >
            <span>CONTINUAR PARA PAGAMENTO</span>
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </form>
      ) : (
        /* ===================== ETAPA 4 — PAGAMENTO E CONFIRMAÇÃO ===================== */
        <div data-testid="checkout-step-payment" className="space-y-4">
          <button
            type="button"
            onClick={() => {
              setCheckoutError(null);
              setCheckoutStep('customer');
            }}
            className={`text-xs font-semibold ${tokens.accentText} hover:underline inline-flex items-center gap-1 cursor-pointer`}
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Voltar para identificação
          </button>

          {/* ÁREA A — FORMA DE PAGAMENTO (Stacked Radio Cards, Image 2 Panel 4) */}
          <section
            aria-label="Forma de pagamento"
            className={`p-3.5 rounded-2xl ${tokens.surfaceCard} space-y-2.5`}
          >
            <h3 className={`text-xs font-extrabold uppercase tracking-wide ${tokens.textPrimary}`}>
              A. Forma de pagamento
            </h3>

            <div className="space-y-2">
              {(
                [
                  {
                    id: 'Pix',
                    title: 'Pix',
                    hint: 'Pagamento instantâneo',
                    icon: QrCode,
                    iconColor: 'text-[#10B981]',
                    iconBg: tokens.isDark ? 'bg-[#10B981]/15' : 'bg-[#ECFDF5]',
                  },
                  {
                    id: 'Dinheiro',
                    title: 'Dinheiro',
                    hint: 'Pagamento na entrega ou retirada',
                    icon: Banknote,
                    iconColor: 'text-[#22C55E]',
                    iconBg: tokens.isDark ? 'bg-[#22C55E]/15' : 'bg-[#ECFDF3]',
                  },
                  {
                    id: 'Cartão',
                    title: 'Cartão de Crédito / Débito',
                    hint: 'Visa, Mastercard e outros · maquininha',
                    icon: CreditCard,
                    iconColor: tokens.accentText,
                    iconBg: tokens.isDark ? 'bg-[#F5B900]/15' : 'bg-[#FFFBEB]',
                  },
                ] as const
              ).map(({ id: pm, title, hint, icon: PayIcon, iconColor, iconBg }) => {
                const selected = paymentMethod === pm;
                return (
                  <button
                    key={pm}
                    type="button"
                    onClick={() => setPaymentMethod(pm)}
                    className={`w-full p-3 rounded-xl text-left flex items-center justify-between gap-3 cursor-pointer transition-all ${
                      selected
                        ? tokens.isDark
                          ? 'bg-[#F5B900]/12 border-2 border-[#F5B900]'
                          : 'bg-[#FFFBEB] border-2 border-[#F5B900] shadow-[0_3px_10px_rgba(245,185,0,0.12)]'
                        : `${tokens.surfaceSubtle} hover:border-[#F5B900]/55`
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-9 h-9 rounded-xl ${iconBg} flex items-center justify-center shrink-0`}
                      >
                        <PayIcon className={`w-4 h-4 ${iconColor}`} aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className={`text-xs sm:text-[13px] font-extrabold ${tokens.textPrimary} leading-tight`}>
                          {title}
                        </p>
                        <p className={`text-[11px] ${tokens.textMuted} truncate mt-0.5`}>
                          {hint}
                        </p>
                      </div>
                    </div>

                    <span
                      aria-hidden="true"
                      className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                        selected
                          ? tokens.isDark
                            ? 'bg-[#F5B900] text-[#111827]'
                            : 'bg-[#111827] text-[#F5B900]'
                          : `border-2 ${tokens.isDark ? 'border-[#3B4254]' : 'border-[#CBD5E1]'}`
                      }`}
                    >
                      {selected && <Check className="w-3 h-3 stroke-[3]" />}
                    </span>
                  </button>
                );
              })}
            </div>

            {paymentMethod === 'Pix' && store.pixKey.trim().length > 0 && (
              <div className={`p-2.5 rounded-xl text-[11px] ${tokens.warningBanner} ${tokens.warningText}`}>
                Após confirmar o pedido, você receberá a chave Pix da loja para copiar se quiser antecipar, ou poderá pagar na {fulfillmentType === 'delivery' ? 'entrega' : 'retirada'}.
              </div>
            )}

            {paymentMethod === 'Dinheiro' && (
              <div className={`p-3 rounded-xl ${tokens.surfaceSubtle} space-y-1.5`}>
                <label
                  htmlFor="ck-change"
                  className={`block text-xs font-semibold ${tokens.textSecondary}`}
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
                  className={`w-full min-h-[44px] px-3 rounded-xl text-sm font-mono tabular-nums ${tokens.inputField}`}
                />
                {cashChangeReturn !== null && (
                  <p className={`text-xs font-bold font-mono tabular-nums ${tokens.successText}`}>
                    Troco a levar: {formatCurrencyBRL(cashChangeReturn)}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* ÁREA B — RESUMO COMPLETO DO PEDIDO */}
          <section
            aria-label="Resumo completo do pedido"
            data-testid="checkout-order-summary"
            className={`p-3.5 rounded-2xl ${tokens.surfaceCard} space-y-3 text-xs`}
          >
            <h3 className={`text-xs font-extrabold uppercase tracking-wide ${tokens.textPrimary}`}>
              B. Resumo do pedido
            </h3>

            {/* Customer & Fulfillment Details */}
            <div className={`p-3 rounded-xl ${tokens.surfaceSubtle} space-y-2`}>
              <div>
                <p className={`text-[10.5px] ${tokens.textMuted}`}>Cliente</p>
                <p className={`font-bold ${tokens.textPrimary}`}>
                  {customerName.trim()} · <span className="font-mono">{customerPhone.trim()}</span>
                </p>
              </div>

              <div>
                <p className={`text-[10.5px] ${tokens.textMuted}`}>
                  {fulfillmentType === 'delivery'
                    ? 'Endereço de entrega'
                    : 'Local de retirada'}
                </p>
                {fulfillmentType === 'delivery' ? (
                  <>
                    <p className={`font-bold ${tokens.textPrimary} leading-snug`}>
                      {composedAddressPreview}
                    </p>
                    {composedReferencePreview && (
                      <p className={`text-[11px] ${tokens.textSecondary} mt-0.5`}>
                        {composedReferencePreview}
                      </p>
                    )}
                    {coverageResolution?.estimatedTime && (
                      <p className={`text-[11px] ${tokens.textMuted} mt-0.5`}>
                        Previsão estimada: {coverageResolution.estimatedTime}
                      </p>
                    )}
                  </>
                ) : (
                  <p className={`font-bold ${tokens.textPrimary}`}>
                    Retirada no balcão{store.address ? ` · ${store.address}` : ''}
                  </p>
                )}
              </div>

              <div>
                <p className={`text-[10.5px] ${tokens.textMuted}`}>Pagamento escolhido</p>
                <p className={`font-bold ${tokens.textPrimary}`}>
                  {paymentMethod}
                  {paymentMethod === 'Dinheiro' && parsedChangeFor
                    ? ` · Troco para ${formatCurrencyBRL(parsedChangeFor)}`
                    : ''}
                </p>
              </div>
            </div>

            {/* Itemized List */}
            <div className={`space-y-2.5 pb-2.5 border-b ${tokens.divider}`}>
              <p className={`text-[11px] font-semibold ${tokens.textMuted}`}>
                Itens ({cartSummary.totalItemsCount})
              </p>
              {cartSummary.lines.map((line) => {
                const photoUrl = getItemImage(line.kind, line.id);
                return (
                  <div
                    key={line.lineKey}
                    className="flex items-start justify-between gap-2.5"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div
                        className={`w-11 h-11 rounded-xl overflow-hidden ${tokens.mediaBox} flex items-center justify-center shrink-0`}
                      >
                        {photoUrl ? (
                          <img
                            src={photoUrl}
                            alt={line.name}
                            referrerPolicy="no-referrer"
                            onError={() => onMarkImageBroken(photoUrl)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Package className={`w-4 h-4 ${tokens.accentText}`} aria-hidden="true" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className={`font-bold ${tokens.textPrimary} leading-snug`}>
                          {line.quantity}x {line.name}
                          {line.kind === 'product' &&
                          (line.conversionFactor > 1 ||
                            (isAdega && line.unitLabel && line.unitLabel !== 'unidade'))
                            ? ` (${line.unitLabel})`
                            : ''}
                        </p>
                        {line.selectedAddons.length > 0 && (
                          <p className={`text-[10.5px] ${tokens.textMuted}`}>
                            {line.selectedAddons
                              .map((g) => g.options.map((o) => o.name).join(', '))
                              .join(' · ')}
                          </p>
                        )}
                        {line.note && (
                          <p className={`text-[10.5px] ${tokens.textMuted}`}>
                            Obs: {line.note}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className={`font-mono tabular-nums font-bold ${tokens.textPrimary} shrink-0`}>
                      {formatCurrencyBRL(line.lineTotal)}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Totals Breakdown */}
            <div className="space-y-1.5">
              <div className={`flex justify-between ${tokens.textMuted}`}>
                <span>Subtotal</span>
                <span className={`font-mono tabular-nums font-semibold ${tokens.textPrimary}`}>
                  {formatCurrencyBRL(cartSummary.subtotal)}
                </span>
              </div>
              <div className={`flex justify-between items-start gap-2 ${tokens.textMuted}`}>
                <span>
                  {fulfillmentType === 'delivery' ? 'Taxa de entrega' : 'Retirada'}
                  {fulfillmentType === 'delivery' && coverageResolution && (
                    <span className={`block text-[10px] ${tokens.textMuted}`}>
                      {formatDeliveryFeeRuleLabel(
                        coverageResolution.feeRule,
                        coverageResolution.freeDeliveryApplied,
                      )}
                    </span>
                  )}
                </span>
                <span className={`font-mono tabular-nums font-semibold ${tokens.textPrimary} shrink-0`}>
                  {cartSummary.deliveryFee <= 0
                    ? 'Grátis'
                    : formatCurrencyBRL(cartSummary.deliveryFee)}
                </span>
              </div>
              <div className={`flex justify-between items-baseline text-base font-extrabold pt-2 border-t ${tokens.divider}`}>
                <span className={tokens.textPrimary}>Total final</span>
                <span className={`text-lg font-mono tabular-nums ${tokens.accentTextStrong}`}>
                  {formatCurrencyBRL(cartSummary.totalAmount)}
                </span>
              </div>
            </div>

            <div className={`p-2.5 rounded-xl ${tokens.surfaceSubtle} space-y-1`}>
              <label
                htmlFor="ck-note"
                className={`block text-[11px] font-semibold ${tokens.textSecondary}`}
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
                    : 'Ex: sem cebola, entregar na portaria...'
                }
                className={`w-full px-3 py-2 rounded-xl text-xs sm:text-sm ${tokens.inputField}`}
              />
            </div>
          </section>

          <div className={`flex items-center justify-center gap-1.5 text-[11px] font-semibold ${tokens.textMuted}`}>
            <ShieldCheck className={`w-4 h-4 ${tokens.accentText} shrink-0`} aria-hidden="true" />
            <span>Pedido seguro e protegido</span>
          </div>

          <button
            type="button"
            data-testid="checkout-confirm-order-btn"
            disabled={submitting || isClosed || cartSummary.belowMinimum || (isAdega && cartSummary.hasStockIssues)}
            onClick={onConfirmOrder}
            className={`w-full min-h-[50px] px-5 rounded-full text-sm font-extrabold uppercase tracking-wide inline-flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${tokens.primaryBtn}`}
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Enviando pedido...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>CONFIRMAR PEDIDO</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
