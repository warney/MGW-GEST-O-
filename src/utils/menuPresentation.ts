import type {
  DigitalMenuHomeSectionKey,
  OnlineOrderCartItem,
  OnlineOrderFulfillment,
  OnlineOrderPaymentMethod,
  PublicCatalogCombo,
  PublicCatalogProduct,
} from '../types/finance';
import { roundCurrency } from './finance';
import { roundQty } from './inventory';
import {
  formatProductVolumeLabel,
  formatSaleUnitLabel,
  normalizeSaleUnit,
} from './universalProducts';

export const CUSTOMER_PROFILE_STORAGE_KEY = 'mgw_menu_customer_profile_v1';

export function buildCustomerHistoryTokenStorageKey(slug: string): string {
  const clean = slug.trim().toLowerCase() || 'default';
  return `mgw_menu_customer_history_token_v1_${clean}`;
}

export function parseStoredCustomerHistoryToken(raw: string | null): string | null {
  if (!raw || raw.length > 256) return null;
  const token = raw.trim();
  return /^[a-f0-9]{48}$/i.test(token) ? token : null;
}

export interface StoredCustomerProfile {
  customerName: string;
  customerPhone: string;
  fulfillmentType: OnlineOrderFulfillment;
  deliveryAddress: string;
  deliveryReference: string;
  deliveryNeighborhood?: string;
  deliveryCity?: string;
  deliveryRegionId?: string;
  deliveryStreet?: string;
  deliveryNumber?: string;
  deliveryComplement?: string;
  hasNoNumber?: boolean;
  paymentMethod: OnlineOrderPaymentMethod;
}

export function buildCartStorageKey(slug: string): string {
  const clean = slug.trim().toLowerCase() || 'default';
  return `mgw_menu_cart_${clean}`;
}

export function buildAgeConfirmedStorageKey(slug: string): string {
  const clean = slug.trim().toLowerCase() || 'default';
  return `mgw_adega_age_verified_${clean}`;
}

export function buildCartLineKey(
  item: Pick<OnlineOrderCartItem, 'kind' | 'id' | 'conversionSource' | 'packagingConversionId'>,
): string {
  if (item.kind === 'combo') {
    return `combo::${item.id}`;
  }
  if (item.conversionSource === 'custom' && item.packagingConversionId) {
    return `product::${item.id}::custom::${item.packagingConversionId}`;
  }
  if (item.conversionSource === 'product_package') {
    return `product::${item.id}::product_package`;
  }
  return `product::${item.id}::base`;
}

export function getStoreMonogram(storeName: string): string {
  const cleaned = storeName.trim();
  if (!cleaned) return 'M';
  const match = cleaned.match(/[A-Za-zÀ-ÿ0-9]/);
  return match ? match[0].toUpperCase() : cleaned.charAt(0).toUpperCase();
}

export function formatComboComposition(
  items: Array<{ quantity: number; productName: string; unitLabel?: string }>,
): string {
  return items
    .filter((i) => i.quantity > 0 && i.productName.trim().length > 0)
    .map((i) =>
      i.unitLabel && i.unitLabel !== 'unidade'
        ? `${i.quantity}x ${i.productName.trim()} (${i.unitLabel})`
        : `${i.quantity}x ${i.productName.trim()}`,
    )
    .join(' + ');
}

function normalizeCompositionText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^inclui\s*:\s*/i, '')
    .replace(/\b(\d+)x(?=\s|$)/g, '$1')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => (token.length > 3 && token.endsWith('s') ? token.slice(0, -1) : token))
    .join(' ');
}

export function shouldShowComboComposition(
  description: string,
  items: Array<{ quantity: number; productName: string; unitLabel?: string }>,
): boolean {
  const composition = formatComboComposition(items);
  if (!composition) return false;
  const trimmedDesc = description.trim();
  if (!trimmedDesc) return true;

  const normDesc = normalizeCompositionText(trimmedDesc);
  const normComp = normalizeCompositionText(composition);
  if (!normDesc || !normComp) return true;

  return normDesc !== normComp;
}

export function parseStoredCart(raw: string | null): OnlineOrderCartItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const valid: OnlineOrderCartItem[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const kind = obj.kind === 'combo' || obj.kind === 'product' ? obj.kind : null;
      const id = typeof obj.id === 'string' ? obj.id.trim() : '';
      const qtyRaw = typeof obj.quantity === 'number' ? Math.floor(obj.quantity) : 0;
      const note = typeof obj.note === 'string' ? obj.note.slice(0, 200) : '';
      if (!kind || !id || qtyRaw <= 0) continue;

      const item: OnlineOrderCartItem = {
        kind,
        id,
        quantity: Math.min(99, qtyRaw),
        note,
      };

      if (kind === 'product') {
        if (obj.conversionSource === 'product_package') {
          item.conversionSource = 'product_package';
        } else if (
          obj.conversionSource === 'custom' &&
          typeof obj.packagingConversionId === 'string' &&
          obj.packagingConversionId.trim()
        ) {
          item.conversionSource = 'custom';
          item.packagingConversionId = obj.packagingConversionId.trim();
        }
        if (Array.isArray(obj.selectedAddons) && obj.selectedAddons.length > 0) {
          item.selectedAddons = obj.selectedAddons.filter(
            (a): a is { groupId: string; optionIds: string[] } =>
              Boolean(
                a &&
                  typeof a === 'object' &&
                  typeof (a as Record<string, unknown>).groupId === 'string' &&
                  Array.isArray((a as Record<string, unknown>).optionIds),
              ),
          );
        }
      }

      valid.push(item);
    }
    return valid;
  } catch {
    return [];
  }
}

export function serializeStoredCart(cart: OnlineOrderCartItem[]): string {
  const clean = cart
    .filter((item) => item.id && item.quantity > 0)
    .map((item) => {
      const base: OnlineOrderCartItem = {
        kind: item.kind,
        id: item.id,
        quantity: Math.min(99, Math.max(1, Math.floor(item.quantity))),
        note: (item.note || '').slice(0, 200),
      };
      if (item.kind === 'product') {
        if (item.conversionSource === 'product_package') {
          base.conversionSource = 'product_package';
        } else if (
          item.conversionSource === 'custom' &&
          typeof item.packagingConversionId === 'string' &&
          item.packagingConversionId.trim()
        ) {
          base.conversionSource = 'custom';
          base.packagingConversionId = item.packagingConversionId.trim();
        }
        if (item.selectedAddons && item.selectedAddons.length > 0) {
          base.selectedAddons = item.selectedAddons;
        }
      }
      return base;
    });
  return JSON.stringify(clean);
}

export function parseStoredCustomerProfile(
  raw: string | null,
): Partial<StoredCustomerProfile> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;

    const result: Partial<StoredCustomerProfile> = {};
    if (typeof obj.customerName === 'string') {
      result.customerName = obj.customerName.slice(0, 80);
    }
    if (typeof obj.customerPhone === 'string') {
      result.customerPhone = obj.customerPhone.slice(0, 24);
    }
    if (obj.fulfillmentType === 'delivery' || obj.fulfillmentType === 'pickup') {
      result.fulfillmentType = obj.fulfillmentType;
    }
    if (typeof obj.deliveryAddress === 'string') {
      result.deliveryAddress = obj.deliveryAddress.slice(0, 200);
    }
    if (typeof obj.deliveryReference === 'string') {
      result.deliveryReference = obj.deliveryReference.slice(0, 140);
    }
    if (typeof obj.deliveryNeighborhood === 'string') {
      result.deliveryNeighborhood = obj.deliveryNeighborhood.slice(0, 100);
    }
    if (typeof obj.deliveryCity === 'string') {
      result.deliveryCity = obj.deliveryCity.slice(0, 100);
    }
    if (typeof obj.deliveryRegionId === 'string') {
      result.deliveryRegionId = obj.deliveryRegionId.slice(0, 80);
    }
    if (typeof obj.deliveryStreet === 'string') {
      result.deliveryStreet = obj.deliveryStreet.slice(0, 140);
    }
    if (typeof obj.deliveryNumber === 'string') {
      result.deliveryNumber = obj.deliveryNumber.slice(0, 24);
    }
    if (typeof obj.deliveryComplement === 'string') {
      result.deliveryComplement = obj.deliveryComplement.slice(0, 80);
    }
    if (typeof obj.hasNoNumber === 'boolean') {
      result.hasNoNumber = obj.hasNoNumber;
    }
    if (
      obj.paymentMethod === 'Pix' ||
      obj.paymentMethod === 'Dinheiro' ||
      obj.paymentMethod === 'Cartão'
    ) {
      result.paymentMethod = obj.paymentMethod;
    }

    return Object.keys(result).length > 0 ? result : null;
  } catch {
    return null;
  }
}

export function serializeStoredCustomerProfile(
  profile: StoredCustomerProfile,
): string {
  const payload: Record<string, unknown> = {
    customerName: profile.customerName.trim().slice(0, 80),
    customerPhone: profile.customerPhone.trim().slice(0, 24),
    fulfillmentType: profile.fulfillmentType,
    deliveryAddress: profile.deliveryAddress.trim().slice(0, 200),
    deliveryReference: profile.deliveryReference.trim().slice(0, 140),
    deliveryNeighborhood: (profile.deliveryNeighborhood || '').trim().slice(0, 100),
    deliveryCity: (profile.deliveryCity || '').trim().slice(0, 100),
    deliveryRegionId: (profile.deliveryRegionId || '').trim().slice(0, 80),
    paymentMethod: profile.paymentMethod,
  };

  if (profile.deliveryStreet !== undefined) {
    payload.deliveryStreet = profile.deliveryStreet.trim().slice(0, 140);
  }
  if (profile.deliveryNumber !== undefined) {
    payload.deliveryNumber = profile.deliveryNumber.trim().slice(0, 24);
  }
  if (profile.deliveryComplement !== undefined) {
    payload.deliveryComplement = profile.deliveryComplement.trim().slice(0, 80);
  }
  if (profile.hasNoNumber !== undefined) {
    payload.hasNoNumber = Boolean(profile.hasNoNumber);
  }

  return JSON.stringify(payload);
}

export function splitLegacyDeliveryAddress(address: string): {
  street: string;
  number: string;
  hasNoNumber: boolean;
} {
  const clean = String(address || '').trim();
  if (!clean) {
    return { street: '', number: '', hasNoNumber: false };
  }

  const snMatch = clean.match(/^(.+?),\s*(S\/N|s\/n|sem n[uú]mero)(?:\s*[-·,].*)?$/i);
  if (snMatch) {
    return {
      street: snMatch[1].trim(),
      number: '',
      hasNoNumber: true,
    };
  }

  const numMatch = clean.match(/^(.+?),\s*(\d+[A-Za-z0-9/-]*)(?:\s*[-·,].*)?$/);
  if (numMatch) {
    return {
      street: numMatch[1].trim(),
      number: numMatch[2].trim(),
      hasNoNumber: false,
    };
  }

  return {
    street: clean,
    number: '',
    hasNoNumber: false,
  };
}

export function composeDeliveryAddressLine(params: {
  street: string;
  number?: string;
  hasNoNumber?: boolean;
  neighborhood?: string;
  city?: string;
}): string {
  const street = String(params.street || '').trim();
  const number = String(params.number || '').trim();
  const neighborhood = String(params.neighborhood || '').trim();
  const city = String(params.city || '').trim();

  if (!street) return '';

  const numPart = params.hasNoNumber ? 'S/N' : number;
  const baseLine = numPart ? `${street}, ${numPart}` : street;
  const locPart = [neighborhood, city].filter(Boolean).join(', ');
  const full = locPart ? `${baseLine} - ${locPart}` : baseLine;
  return full.slice(0, 200);
}

export function composeDeliveryReferenceLine(params: {
  complement?: string;
  reference?: string;
}): string {
  const complement = String(params.complement || '').trim();
  const reference = String(params.reference || '').trim();
  return [complement, reference ? `Ref: ${reference}` : '']
    .filter(Boolean)
    .join(' · ')
    .slice(0, 140);
}

export function formatPhoneMaskBR(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 11);
  if (digits.length === 0) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

export interface CustomerStepValidationInput {
  customerName: string;
  customerPhone: string;
  fulfillmentType: OnlineOrderFulfillment;
  usesRegionalPricing: boolean;
  deliveryNeighborhood: string;
  deliveryStreet: string;
  deliveryNumber: string;
  hasNoNumber: boolean;
  coverageAvailable?: boolean;
  coverageMessage?: string;
}

export function validateCustomerIdentificationStep(
  input: CustomerStepValidationInput,
): { valid: boolean; error?: string; field?: string } {
  if (input.customerName.trim().length < 2) {
    return {
      valid: false,
      field: 'customerName',
      error: 'Informe seu nome completo (mínimo 2 caracteres).',
    };
  }
  const phoneDigits = input.customerPhone.replace(/\D/g, '');
  if (phoneDigits.length < 8) {
    return {
      valid: false,
      field: 'customerPhone',
      error: 'Informe um WhatsApp ou telefone válido com DDD.',
    };
  }
  if (input.fulfillmentType === 'delivery') {
    if (input.usesRegionalPricing && input.deliveryNeighborhood.trim().length < 2) {
      return {
        valid: false,
        field: 'deliveryNeighborhood',
        error: 'Selecione ou informe seu bairro para calcular a entrega.',
      };
    }
    if (input.coverageAvailable === false) {
      return {
        valid: false,
        field: 'deliveryNeighborhood',
        error:
          input.coverageMessage ||
          'Não realizamos entregas para o bairro ou horário selecionado.',
      };
    }
    if (input.deliveryStreet.trim().length < 3) {
      return {
        valid: false,
        field: 'deliveryStreet',
        error: 'Informe o endereço completo (rua ou avenida) para entrega.',
      };
    }
    if (!input.hasNoNumber && input.deliveryNumber.trim().length === 0) {
      return {
        valid: false,
        field: 'deliveryNumber',
        error: 'Informe o número do endereço ou marque "Sem número".',
      };
    }
  }
  return { valid: true };
}

export interface MenuCategoryCounts {
  all: number;
  combos: number;
  Lanche: number;
  Bebida: number;
  Adicional: number;
  Outro: number;
}

export function computeMenuCategoryCounts(
  products: Array<{ category: string }>,
  combosCount: number,
): MenuCategoryCounts {
  const counts: MenuCategoryCounts = {
    all: products.length + combosCount,
    combos: combosCount,
    Lanche: 0,
    Bebida: 0,
    Adicional: 0,
    Outro: 0,
  };

  for (const product of products) {
    if (product.category === 'Lanche') counts.Lanche += 1;
    else if (product.category === 'Bebida') counts.Bebida += 1;
    else if (product.category === 'Adicional') counts.Adicional += 1;
    else counts.Outro += 1;
  }

  return counts;
}

export function computeCashChangeAmount(
  changeFor: number | null,
  totalAmount: number,
): number | null {
  if (changeFor === null || !Number.isFinite(changeFor) || changeFor <= totalAmount) {
    return null;
  }
  return Math.round((changeFor - totalAmount) * 100) / 100;
}

export function isBeverageCategory(category: string): boolean {
  const normalized = category
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return (
    normalized === 'bebida' ||
    normalized === 'bebidas' ||
    normalized.includes('bebida') ||
    normalized.includes('refrigerante') ||
    normalized.includes('suco')
  );
}

export function groupProductsByCategory<T extends { category: string }>(
  products: T[],
  categoryOrder?: string[],
): Array<{ category: string; isBeverage: boolean; items: T[] }> {
  const map = new Map<string, T[]>();
  for (const product of products) {
    const key = (product.category || '').trim() || 'Outro';
    const existing = map.get(key);
    if (existing) {
      existing.push(product);
    } else {
      map.set(key, [product]);
    }
  }

  const orderIndex = new Map<string, number>();
  if (categoryOrder && categoryOrder.length > 0) {
    categoryOrder.forEach((catName, index) => {
      const normalized = catName.trim().toLowerCase();
      if (normalized && !orderIndex.has(normalized)) {
        orderIndex.set(normalized, index);
      }
    });
  }

  return Array.from(map.entries())
    .sort(([a], [b]) => {
      if (orderIndex.size > 0) {
        const aIdx = orderIndex.get(a.trim().toLowerCase());
        const bIdx = orderIndex.get(b.trim().toLowerCase());
        if (aIdx !== undefined && bIdx !== undefined && aIdx !== bIdx) {
          return aIdx - bIdx;
        }
        if (aIdx !== undefined && bIdx === undefined) return -1;
        if (aIdx === undefined && bIdx !== undefined) return 1;
        return a.localeCompare(b, 'pt-BR');
      }
      const aBev = isBeverageCategory(a);
      const bBev = isBeverageCategory(b);
      if (aBev !== bBev) return aBev ? -1 : 1;
      return a.localeCompare(b, 'pt-BR');
    })
    .map(([category, items]) => ({
      category,
      isBeverage: isBeverageCategory(category),
      items,
    }));
}

export interface ComboTitleHighlightParts {
  prefix: string;
  highlightNumber: string | null;
  suffix: string;
}

export function splitComboTitleHighlight(title: string): ComboTitleHighlightParts {
  const clean = title.trim();
  const match = clean.match(/^(.*?\b)(\d{1,2})(?![0-9a-zA-ZÀ-ÿ])(.*)$/);
  if (!match || !match[1].trim()) {
    return { prefix: clean, highlightNumber: null, suffix: '' };
  }
  return {
    prefix: match[1],
    highlightNumber: match[2],
    suffix: match[3] || '',
  };
}

export type ComboPromoBadgeKind = 'most_ordered' | 'best_value' | 'shareable';

export interface ComboPromoBadge {
  kind: ComboPromoBadgeKind;
  line1: string;
  line2: string;
}

export interface ComboPromoCandidate {
  id: string;
  name: string;
  description: string;
  salePrice: number;
  items: Array<{
    productId: string;
    productName: string;
    quantity: number;
    countsAsXSalada: boolean;
  }>;
  orderCount?: number;
  salesCount?: number;
  isMostOrdered?: boolean;
  promoTag?: string;
}

export interface ProductPriceLookupItem {
  id: string;
  unitPrice: number;
}

export function resolveComboPromoBadges(
  combos: ComboPromoCandidate[],
  products: ProductPriceLookupItem[],
): Record<string, ComboPromoBadge> {
  const result: Record<string, ComboPromoBadge> = {};
  if (combos.length === 0) return result;

  const productPriceById = new Map<string, number>();
  for (const p of products) {
    if (p.id && Number.isFinite(p.unitPrice) && p.unitPrice > 0) {
      productPriceById.set(p.id, p.unitPrice);
    }
  }

  // 1) MAIS PEDIDO — strictly from explicit admin config or positive real sales/order count
  let topOrderComboId: string | null = null;
  let topOrderCount = 0;
  for (const combo of combos) {
    if (combo.promoTag === 'MAIS PEDIDO' || combo.isMostOrdered) {
      result[combo.id] = { kind: 'most_ordered', line1: 'MAIS', line2: 'PEDIDO' };
    }
    const count = Math.max(
      0,
      Number(combo.orderCount ?? combo.salesCount ?? 0) || 0,
    );
    if (count > topOrderCount) {
      topOrderCount = count;
      topOrderComboId = combo.id;
    }
  }
  if (topOrderComboId && !Object.values(result).some((b) => b.kind === 'most_ordered')) {
    result[topOrderComboId] = { kind: 'most_ordered', line1: 'MAIS', line2: 'PEDIDO' };
  }

  // 2) MELHOR CUSTO-BENEFÍCIO — strictly computed from real standalone product prices vs combo salePrice
  let bestValueComboId: string | null = null;
  let bestSavingsPct = 0;
  let bestAbsoluteSavings = 0;

  for (const combo of combos) {
    if (result[combo.id]) continue;
    if (combo.promoTag === 'MELHOR CUSTO-BENEFÍCIO') {
      result[combo.id] = {
        kind: 'best_value',
        line1: 'MELHOR',
        line2: 'CUSTO-BENEFÍCIO',
      };
      continue;
    }
    if (combo.items.length === 0 || combo.salePrice <= 0) continue;

    let allResolved = true;
    let standaloneTotal = 0;
    for (const item of combo.items) {
      const unitPrice = productPriceById.get(item.productId);
      if (unitPrice === undefined || item.quantity <= 0) {
        allResolved = false;
        break;
      }
      standaloneTotal += unitPrice * item.quantity;
    }

    if (!allResolved || standaloneTotal <= combo.salePrice) continue;
    const absoluteSavings = standaloneTotal - combo.salePrice;
    const savingsPct = absoluteSavings / standaloneTotal;
    if (savingsPct < 0.05) continue;

    if (
      savingsPct > bestSavingsPct + 0.0001 ||
      (Math.abs(savingsPct - bestSavingsPct) <= 0.0001 &&
        absoluteSavings > bestAbsoluteSavings)
    ) {
      bestValueComboId = combo.id;
      bestSavingsPct = savingsPct;
      bestAbsoluteSavings = absoluteSavings;
    }
  }

  if (bestValueComboId) {
    result[bestValueComboId] = {
      kind: 'best_value',
      line1: 'MELHOR',
      line2: 'CUSTO-BENEFÍCIO',
    };
  }

  // 3) IDEAL PARA COMPARTILHAR — strictly grounded in >= 3 main snack units or explicit sharing text
  for (const combo of combos) {
    if (result[combo.id]) continue;
    const totalMainUnits = combo.items.reduce(
      (sum, item) => sum + (item.countsAsXSalada ? Math.max(0, item.quantity) : 0),
      0,
    );
    const mentionsSharing = /\b(compartilhar|fam[ií]lia|galera|amigos)\b/i.test(
      `${combo.name} ${combo.description}`,
    );

    if (
      combo.promoTag === 'IDEAL PARA COMPARTILHAR' ||
      totalMainUnits >= 3 ||
      mentionsSharing
    ) {
      result[combo.id] = {
        kind: 'shareable',
        line1: 'IDEAL',
        line2: 'PARA COMPARTILHAR',
      };
    }
  }

  return result;
}

export function formatCategorySectionTitle(category: string): string {
  const clean = category.trim();
  if (!clean) return 'Outros';
  const normalized = clean
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (normalized === 'bebida' || normalized === 'bebidas') {
    return 'Bebidas Geladas';
  }
  if (normalized === 'lanche') {
    return 'Lanches';
  }
  return clean;
}

export function formatCategoryTabLabel(category: string): string {
  const clean = category.trim();
  if (!clean) return 'Outros';
  const normalized = clean
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (normalized === 'bebida') return 'Bebidas';
  if (normalized === 'lanche') return 'Lanches';
  return clean;
}

export interface PublicProductSaleOption {
  key: string;
  conversionSource: 'base' | 'product_package' | 'custom';
  packagingConversionId: string | null;
  unitLabel: string;
  displayLabel: string;
  factorToBase: number;
  unitPrice: number;
}

const PACKAGE_TYPE_TITLE_MAP: Record<string, string> = {
  pacote: 'Pacote',
  caixa: 'Caixa',
  fardo: 'Fardo',
};

const SALE_UNIT_TITLE_MAP: Record<string, string> = {
  unidade: 'Unidade',
  garrafa: 'Garrafa',
  lata: 'Lata',
  long_neck: 'Long Neck',
  carteira: 'Carteira',
  pacote: 'Pacote',
  maco: 'Maço',
  caixa: 'Caixa',
  fardo: 'Fardo',
  pacote_gelo: 'Pacote de Gelo',
  kg: 'Kg',
  g: 'g',
  l: 'Litro',
  ml: 'ml',
};

export function buildPublicProductSaleOptions(
  product: Pick<
    PublicCatalogProduct,
    'unitPrice' | 'category' | 'saleUnit' | 'packageType' | 'unitsPerPackage' | 'packagingOptions'
  >,
): PublicProductSaleOption[] {
  const baseUnitLabel = normalizeSaleUnit(product.saleUnit);
  const basePrice = roundCurrency(Math.max(0, Number(product.unitPrice) || 0));
  const normalizedCategory = String(product.category || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const isCigarette = normalizedCategory === 'cigarros';
  const options: PublicProductSaleOption[] = [
    {
      key: 'base',
      conversionSource: 'base',
      packagingConversionId: null,
      unitLabel: baseUnitLabel,
      displayLabel: SALE_UNIT_TITLE_MAP[baseUnitLabel] || formatSaleUnitLabel(baseUnitLabel),
      factorToBase: 1,
      unitPrice: basePrice,
    },
  ];

  if (
    !isCigarette && product.packageType &&
    product.packageType !== 'individual' &&
    typeof product.unitsPerPackage === 'number' &&
    Number.isFinite(product.unitsPerPackage) &&
    product.unitsPerPackage > 1
  ) {
    const pkgTitle = PACKAGE_TYPE_TITLE_MAP[product.packageType] || product.packageType;
    const factor = roundQty(product.unitsPerPackage);
    const label = `${pkgTitle} c/ ${factor}`;
    options.push({
      key: 'product_package',
      conversionSource: 'product_package',
      packagingConversionId: null,
      unitLabel: label,
      displayLabel: label,
      factorToBase: factor,
      unitPrice: roundCurrency(basePrice * factor),
    });
  }

  const customOpts = (product.packagingOptions || [])
    .filter((opt) => opt && opt.active !== false && Number(opt.factorToBase) > 0 && opt.id && (!isCigarette || (opt.salePrice !== null && opt.salePrice !== undefined)))
    .slice()
    .sort((a, b) => a.factorToBase - b.factorToBase || a.packageLabel.localeCompare(b.packageLabel, 'pt-BR'));

  for (const opt of customOpts) {
    const factor = roundQty(opt.factorToBase);
    options.push({
      key: `custom:${opt.id}`,
      conversionSource: 'custom',
      packagingConversionId: opt.id,
      unitLabel: opt.packageLabel,
      displayLabel: opt.packageLabel,
      factorToBase: factor,
      unitPrice: isCigarette ? roundCurrency(Math.max(0, Number(opt.salePrice) || 0)) : roundCurrency(basePrice * factor),
    });
  }

  return options;
}

export function formatProductVolumeBadge(
  product: Pick<PublicCatalogProduct, 'volumeValue' | 'volumeUnit'>,
): string {
  return formatProductVolumeLabel(product.volumeValue, product.volumeUnit);
}

export function matchesAdegaProductSearch(
  product: PublicCatalogProduct,
  query: string,
): boolean {
  const clean = query.trim().toLowerCase();
  if (!clean) return true;

  const volumeBadge = formatProductVolumeBadge(product).toLowerCase();
  const searchable = [
    product.name,
    product.category,
    product.brand || '',
    product.description || '',
    volumeBadge,
    product.saleUnit || '',
    product.barcode || '',
  ]
    .join(' ')
    .toLowerCase();

  if (searchable.includes(clean)) return true;
  const queryDigits = clean.replace(/\D/g, '');
  if (queryDigits.length >= 4 && (product.barcode || '').includes(queryDigits)) {
    return true;
  }
  return false;
}

export function matchesAdegaComboSearch(
  combo: PublicCatalogCombo,
  query: string,
): boolean {
  const clean = query.trim().toLowerCase();
  if (!clean) return true;
  const itemNames = (combo.items || []).map((i) => i.productName).join(' ');
  const compNames = (combo.components || [])
    .map((c) => `${c.productName} ${c.unitLabel}`)
    .join(' ');
  return `${combo.name} ${combo.description} ${combo.category || ''} ${itemNames} ${compNames}`
    .toLowerCase()
    .includes(clean);
}

export interface ComboSavingsSummary {
  standaloneTotal: number;
  savingsAmount: number;
  savingsPercent: number;
}

export function computeComboSavings(
  combo: PublicCatalogCombo,
  products: PublicCatalogProduct[],
): ComboSavingsSummary | null {
  if (combo.salePrice <= 0) return null;
  const productById = new Map(products.map((p) => [p.id, p]));
  let standaloneTotal = 0;

  if (combo.components && combo.components.length > 0) {
    for (const comp of combo.components) {
      const prod = productById.get(comp.productId);
      if (!prod || prod.unitPrice <= 0) return null;
      const baseQty =
        typeof comp.baseQuantity === 'number' && comp.baseQuantity > 0
          ? comp.baseQuantity
          : comp.quantity * (comp.conversionFactor || 1);
      if (baseQty <= 0) return null;
      standaloneTotal += prod.unitPrice * baseQty;
    }
  } else if (combo.items && combo.items.length > 0) {
    for (const item of combo.items) {
      const prod = productById.get(item.productId);
      if (!prod || prod.unitPrice <= 0 || item.quantity <= 0) return null;
      standaloneTotal += prod.unitPrice * item.quantity;
    }
  } else {
    return null;
  }

  const roundedStandalone = roundCurrency(standaloneTotal);
  const roundedSale = roundCurrency(combo.salePrice);
  if (roundedStandalone <= roundedSale) return null;

  const savingsAmount = roundCurrency(roundedStandalone - roundedSale);
  const savingsPercent = Math.round((savingsAmount / roundedStandalone) * 100);
  if (savingsAmount <= 0 || savingsPercent <= 0) return null;

  return {
    standaloneTotal: roundedStandalone,
    savingsAmount,
    savingsPercent,
  };
}

export interface AdegaProductStockPresentation {
  tracksStock: boolean;
  availableQty: number;
  remainingQty: number;
  allowNegativeStock: boolean;
  status: 'available' | 'low' | 'out_of_stock';
}

export function getAdegaProductStockPresentation(
  product: Pick<PublicCatalogProduct, 'trackStock' | 'availableQty' | 'allowNegativeStock'>,
  pendingBaseDemand = 0,
): AdegaProductStockPresentation {
  if (
    product.trackStock === false ||
    typeof product.availableQty !== 'number' ||
    !Number.isFinite(product.availableQty)
  ) {
    return {
      tracksStock: false,
      availableQty: 0,
      remainingQty: 0,
      allowNegativeStock: true,
      status: 'available',
    };
  }

  const availableQty = roundQty(product.availableQty);
  const allowNegativeStock = Boolean(product.allowNegativeStock);
  const remainingQty = roundQty(availableQty - Math.max(0, pendingBaseDemand));

  if (allowNegativeStock) {
    return {
      tracksStock: true,
      availableQty,
      remainingQty,
      allowNegativeStock: true,
      status: 'available',
    };
  }

  if (availableQty <= 0 || remainingQty <= 0) {
    return {
      tracksStock: true,
      availableQty,
      remainingQty: Math.max(0, remainingQty),
      allowNegativeStock: false,
      status: 'out_of_stock',
    };
  }

  if (remainingQty <= 5) {
    return {
      tracksStock: true,
      availableQty,
      remainingQty,
      allowNegativeStock: false,
      status: 'low',
    };
  }

  return {
    tracksStock: true,
    availableQty,
    remainingQty,
    allowNegativeStock: false,
    status: 'available',
  };
}

export const DEFAULT_DIGITAL_MENU_HOME_SECTIONS_ORDER: readonly DigitalMenuHomeSectionKey[] = [
  'best_sellers',
  'combos',
  'products',
  'reorder',
] as const;

export const DIGITAL_MENU_HOME_SECTION_META: Record<
  DigitalMenuHomeSectionKey,
  { title: string; description: string }
> = {
  best_sellers: {
    title: 'Destaques (Mais vendidos da loja)',
    description: 'Carrossel automático com os produtos e combos mais vendidos nos últimos 30 dias.',
  },
  combos: {
    title: 'Combos Especiais',
    description: 'Grade com os combos promocionais ativos do estabelecimento.',
  },
  products: {
    title: 'Produtos por Categoria',
    description: 'Abas de categorias e listagem completa dos produtos.',
  },
  reorder: {
    title: 'Peça de novo',
    description: 'Atalho com os itens comprados anteriormente pelo cliente.',
  },
};

const VALID_HOME_SECTION_KEYS = new Set<DigitalMenuHomeSectionKey>(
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
    for (const item of parsed) {
      const candidate = String(item || '').trim() as DigitalMenuHomeSectionKey;
      if (VALID_HOME_SECTION_KEYS.has(candidate) && !result.includes(candidate)) {
        result.push(candidate);
      }
    }
  }
  for (const fallbackKey of DEFAULT_DIGITAL_MENU_HOME_SECTIONS_ORDER) {
    if (!result.includes(fallbackKey)) {
      result.push(fallbackKey);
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



