import type { ComboProductItem, ProductRecord } from '../types/finance';
import type { CatalogAddonGroup } from './catalogSummary';

export const LANCHONETE_DEFAULT_QUICK_CATEGORIES: readonly string[] = [
  'Lanche',
  'Hambúrguer',
  'Porção',
  'Bebida',
  'Sobremesa',
  'Adicional',
];

export const LANCHONETE_COMBO_DISCOUNT_PRESETS = [10, 15, 20] as const;

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase();
}

function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function buildLanchoneteCategoryChips(
  selectableCategories: string[],
  currentCategory: string,
  maxChips = 7,
): string[] {
  const seen = new Set<string>();
  const chips: string[] = [];

  const pushUnique = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    const key = normalizeText(clean);
    if (!key || seen.has(key)) return;
    seen.add(key);
    chips.push(clean);
  };

  for (const cat of selectableCategories) {
    if (chips.length >= maxChips) break;
    pushUnique(cat);
  }

  if (currentCategory.trim()) {
    const currentKey = normalizeText(currentCategory);
    if (!seen.has(currentKey)) {
      if (chips.length >= maxChips && chips.length > 0) {
        chips[chips.length - 1] = currentCategory.trim();
        seen.add(currentKey);
      } else {
        pushUnique(currentCategory);
      }
    }
  }

  for (const fallback of LANCHONETE_DEFAULT_QUICK_CATEGORIES) {
    if (chips.length >= maxChips) break;
    pushUnique(fallback);
  }

  return chips;
}

const NON_SNACK_CATEGORY_KEYWORDS = [
  'bebida',
  'refrigerante',
  'suco',
  'agua',
  'cerveja',
  'sobremesa',
  'doce',
  'acai',
  'sorvete',
  'adicional',
  'molho',
  'porcao',
  'batata',
  'acompanhamento',
  'combo',
];

export function shouldHighlightXSaladaToggle(category: string): boolean {
  const key = normalizeText(category);
  if (!key) return true;
  return !NON_SNACK_CATEGORY_KEYWORDS.some((kw) => key.includes(kw));
}

export function buildLanchoneteComboCategoryTabs(
  products: ProductRecord[],
): string[] {
  const seen = new Set<string>();
  const categories: string[] = [];

  for (const product of products) {
    const clean = (product.category || '').trim();
    if (!clean) continue;
    const key = normalizeText(clean);
    if (seen.has(key)) continue;
    seen.add(key);
    categories.push(clean);
  }

  return ['Todas', ...categories];
}

export function filterLanchoneteComboProducts(
  products: ProductRecord[],
  options: {
    search?: string;
    category?: string;
    showInactive?: boolean;
  } = {},
): ProductRecord[] {
  const query = normalizeText(options.search || '');
  const categoryFilter = normalizeText(options.category || '');
  const includeInactive = Boolean(options.showInactive);

  return products.filter((product) => {
    if (!includeInactive && !product.active) return false;
    if (
      categoryFilter &&
      categoryFilter !== 'todas' &&
      normalizeText(product.category || '') !== categoryFilter
    ) {
      return false;
    }
    if (!query) return true;
    const haystack = normalizeText(
      `${product.name} ${product.category || ''} ${product.description || ''}`,
    );
    return haystack.includes(query);
  });
}

export function calculateComboDiscountPrice(
  standaloneTotal: number,
  discountPercent: number,
): number {
  if (!Number.isFinite(standaloneTotal) || standaloneTotal <= 0) return 0;
  const clampedDiscount = Math.min(99, Math.max(1, discountPercent));
  return roundCurrency(standaloneTotal * (1 - clampedDiscount / 100));
}

export interface LanchoneteComboSummary {
  totalUnits: number;
  standaloneTotal: number;
  suggestedCostTotal: number;
  productsWithCostCount: number;
  parsedSalePrice: number;
  parsedEstimatedCost: number;
  discountAmount: number;
  discountPercent: number;
  grossProfit: number | null;
  marginPercent: number | null;
  autoDescription: string;
}

function parseLocaleNumber(raw: string): number {
  const normalized = String(raw || '').trim().replace(',', '.');
  if (!normalized) return 0;
  const num = Number(normalized);
  return Number.isFinite(num) ? num : 0;
}

export function calculateLanchoneteComboSummary(
  items: ComboProductItem[],
  products: ProductRecord[],
  salePriceRaw: string,
  estimatedCostRaw: string,
): LanchoneteComboSummary {
  const productById = new Map(products.map((p) => [p.id, p]));

  let totalUnits = 0;
  let standaloneTotal = 0;
  let suggestedCostTotal = 0;
  let productsWithCostCount = 0;

  for (const item of items) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    totalUnits += qty;
    const prod = productById.get(item.productId);
    if (prod) {
      standaloneTotal += (Number(prod.unitPrice) || 0) * qty;
      const unitCost = Number(prod.costPrice);
      if (Number.isFinite(unitCost) && unitCost > 0) {
        suggestedCostTotal += unitCost * qty;
        productsWithCostCount += 1;
      }
    }
  }

  standaloneTotal = roundCurrency(standaloneTotal);
  suggestedCostTotal = roundCurrency(suggestedCostTotal);

  const parsedSalePrice = Math.max(0, parseLocaleNumber(salePriceRaw));
  const parsedEstimatedCost = Math.max(0, parseLocaleNumber(estimatedCostRaw));

  const discountAmount =
    parsedSalePrice > 0 && standaloneTotal > parsedSalePrice
      ? roundCurrency(standaloneTotal - parsedSalePrice)
      : 0;
  const discountPercent =
    discountAmount > 0 && standaloneTotal > 0
      ? Number(((discountAmount / standaloneTotal) * 100).toFixed(1))
      : 0;

  const hasCost = parsedEstimatedCost > 0 && parsedSalePrice > 0;
  const grossProfit = hasCost
    ? roundCurrency(parsedSalePrice - parsedEstimatedCost)
    : null;
  const marginPercent =
    hasCost && grossProfit !== null
      ? Number(((grossProfit / parsedSalePrice) * 100).toFixed(1))
      : null;

  const autoDescription = items
    .map((i) => `${i.quantity} ${i.productName}`)
    .join(' + ');

  return {
    totalUnits,
    standaloneTotal,
    suggestedCostTotal,
    productsWithCostCount,
    parsedSalePrice,
    parsedEstimatedCost,
    discountAmount,
    discountPercent,
    grossProfit,
    marginPercent,
    autoDescription,
  };
}

export function filterAddonGroupsForProductModal(
  groups: CatalogAddonGroup[],
  search: string,
): CatalogAddonGroup[] {
  const query = normalizeText(search);
  if (!query) return groups;
  return groups.filter((group) => {
    if (normalizeText(group.name).includes(query)) return true;
    return group.options.some((opt) =>
      normalizeText(opt.name).includes(query),
    );
  });
}
