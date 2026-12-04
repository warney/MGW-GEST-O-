import type {
  ProductRecord,
  ProductVolumeUnit,
  StandardProductSaleUnit,
} from '../types/finance';
import { roundCurrency } from './finance';
import { roundQty } from './inventory';
import { parseLocaleDecimalInput } from './universalProducts';

export interface AdegaVolumePreset {
  id: string;
  label: string;
  volumeValue: string;
  volumeUnit: ProductVolumeUnit;
  suggestedSaleUnit?: StandardProductSaleUnit;
}

export const ADEGA_VOLUME_PRESETS: readonly AdegaVolumePreset[] = [
  {
    id: '269ml',
    label: '269ml',
    volumeValue: '269',
    volumeUnit: 'ml',
    suggestedSaleUnit: 'lata',
  },
  {
    id: '350ml',
    label: '350ml',
    volumeValue: '350',
    volumeUnit: 'ml',
    suggestedSaleUnit: 'lata',
  },
  {
    id: '473ml',
    label: '473ml',
    volumeValue: '473',
    volumeUnit: 'ml',
    suggestedSaleUnit: 'lata',
  },
  {
    id: '600ml',
    label: '600ml',
    volumeValue: '600',
    volumeUnit: 'ml',
    suggestedSaleUnit: 'garrafa',
  },
  {
    id: '1l',
    label: '1L',
    volumeValue: '1',
    volumeUnit: 'l',
    suggestedSaleUnit: 'garrafa',
  },
  {
    id: '5kg',
    label: '5kg',
    volumeValue: '5',
    volumeUnit: 'kg',
    suggestedSaleUnit: 'pacote_gelo',
  },
] as const;

export const ADEGA_DEFAULT_QUICK_CATEGORIES: readonly string[] = [
  'Cervejas',
  'Destilados',
  'Energéticos',
  'Gelo & Carvão',
  'Refrigerantes',
  'Cigarros',
] as const;

export const ADEGA_PACK_SIZE_PRESETS = [6, 12, 15, 24] as const;
export const ADEGA_STOCK_QUICK_INCREMENTS = [6, 12, 24] as const;
export const ADEGA_COMBO_DISCOUNT_PRESETS = [5, 10, 15] as const;

export function buildAdegaCategoryChips(
  existingCategories: readonly string[],
  currentCategory: string,
  maxChips = 7,
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (raw?: string) => {
    if (result.length >= maxChips) return;
    const clean = (raw || '').trim();
    if (!clean) return;
    const key = clean
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(clean);
  };

  existingCategories.forEach(pushUnique);
  pushUnique(currentCategory);
  ADEGA_DEFAULT_QUICK_CATEGORIES.forEach(pushUnique);

  return result;
}

export function incrementInitialStockDraft(
  currentRaw: string,
  delta: number,
): string {
  if (!Number.isFinite(delta)) return currentRaw;
  const parsed = currentRaw.trim() ? parseLocaleDecimalInput(currentRaw) : 0;
  const base = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  const next = Math.max(0, roundQty(base + delta));
  if (Number.isInteger(next)) {
    return String(next);
  }
  return String(next).replace('.', ',');
}

export function buildDualPackDefaults(factor: number): {
  label: string;
  packageType: 'fardo' | 'caixa';
} {
  const cleanFactor = Math.max(2, Math.round(factor));
  const isBox = cleanFactor >= 15;
  return {
    label: `${isBox ? 'Caixa' : 'Fardo'} c/ ${cleanFactor}`,
    packageType: isBox ? 'caixa' : 'fardo',
  };
}

export function calculateQuickComboDiscountPrice(
  standaloneTotal: number,
  discountPercent: number,
): number {
  if (
    !Number.isFinite(standaloneTotal) ||
    standaloneTotal <= 0 ||
    !Number.isFinite(discountPercent) ||
    discountPercent < 0 ||
    discountPercent >= 100
  ) {
    return 0;
  }
  return roundCurrency(standaloneTotal * (1 - discountPercent / 100));
}

export function filterComboSelectorProducts(
  products: readonly ProductRecord[],
  searchQuery: string,
  showInactive: boolean,
): ProductRecord[] {
  const q = searchQuery.trim().toLowerCase();
  return products.filter((p) => {
    if (!showInactive && !p.active) return false;
    if (!q) return true;
    const hay = `${p.name} ${p.category} ${p.brand || ''} ${p.barcode || ''} ${p.internalCode || ''}`.toLowerCase();
    return hay.includes(q);
  });
}

export function stepComboComponentQuantity(
  currentQty: number,
  delta: number,
): number {
  const base = Number.isFinite(currentQty) && currentQty > 0 ? currentQty : 1;
  const next = roundQty(base + delta);
  return Math.min(10000, Math.max(1, next));
}
