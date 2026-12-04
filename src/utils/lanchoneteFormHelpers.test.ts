import test from 'node:test';
import assert from 'node:assert/strict';
import type { ProductRecord } from '../types/finance';
import type { CatalogAddonGroup } from './catalogSummary';
import {
  buildLanchoneteCategoryChips,
  buildLanchoneteComboCategoryTabs,
  calculateComboDiscountPrice,
  calculateLanchoneteComboSummary,
  filterAddonGroupsForProductModal,
  filterLanchoneteComboProducts,
  shouldHighlightXSaladaToggle,
} from './lanchoneteFormHelpers';

function makeProduct(overrides: Partial<ProductRecord>): ProductRecord {
  return {
    id: overrides.id || 'p1',
    ownerId: overrides.ownerId || 'owner-1',
    name: overrides.name || 'X-Salada',
    category: overrides.category || 'Lanche',
    unitPrice: overrides.unitPrice ?? 20,
    costPrice: overrides.costPrice,
    countsAsXSalada: overrides.countsAsXSalada ?? true,
    active: overrides.active ?? true,
    description: overrides.description,
    createdAtMs: 0,
    updatedAtMs: 0,
  };
}

test('buildLanchoneteCategoryChips prioritizes store categories, deduplicates accents, and caps length', () => {
  const chips = buildLanchoneteCategoryChips(
    ['Lanche', 'Porcao', 'Bebida'],
    'Hambúrguer',
    6,
  );
  assert.equal(chips.length, 6);
  assert.equal(chips[0], 'Lanche');
  assert.equal(chips[1], 'Porcao');
  assert.equal(chips[2], 'Bebida');
  assert.equal(chips[3], 'Hambúrguer');
  // 'Porção' must not duplicate 'Porcao'
  assert.equal(
    chips.filter((c) => c.toLowerCase().startsWith('porc')).length,
    1,
  );
});

test('shouldHighlightXSaladaToggle distinguishes snack categories from beverages, portions, and addons', () => {
  assert.equal(shouldHighlightXSaladaToggle('Lanche'), true);
  assert.equal(shouldHighlightXSaladaToggle('Hambúrguer Artesanal'), true);
  assert.equal(shouldHighlightXSaladaToggle('Pastéis'), true);
  assert.equal(shouldHighlightXSaladaToggle('Bebida'), false);
  assert.equal(shouldHighlightXSaladaToggle('Porção'), false);
  assert.equal(shouldHighlightXSaladaToggle('Sobremesa'), false);
  assert.equal(shouldHighlightXSaladaToggle('Adicional'), false);
});

test('buildLanchoneteComboCategoryTabs and filterLanchoneteComboProducts filter by category, status, and text', () => {
  const items = [
    makeProduct({ id: 'p1', name: 'X-Salada', category: 'Lanche', active: true }),
    makeProduct({ id: 'p2', name: 'Refrigerante 350 ml', category: 'Bebida', active: true, countsAsXSalada: false }),
    makeProduct({ id: 'p3', name: 'X-Bacon Antigo', category: 'Lanche', active: false }),
  ];

  assert.deepEqual(buildLanchoneteComboCategoryTabs(items), [
    'Todas',
    'Lanche',
    'Bebida',
  ]);

  assert.deepEqual(
    filterLanchoneteComboProducts(items).map((p) => p.id),
    ['p1', 'p2'],
  );

  assert.deepEqual(
    filterLanchoneteComboProducts(items, { category: 'Bebida' }).map((p) => p.id),
    ['p2'],
  );

  assert.deepEqual(
    filterLanchoneteComboProducts(items, {
      search: 'bacon',
      showInactive: true,
    }).map((p) => p.id),
    ['p3'],
  );
});

test('calculateLanchoneteComboSummary and calculateComboDiscountPrice compute standalone sum, savings, cost, and margin', () => {
  const products = [
    makeProduct({ id: 'p1', name: 'X-Salada', unitPrice: 22, costPrice: 9.5 }),
    makeProduct({ id: 'p2', name: 'Batata Individual', unitPrice: 12, costPrice: 4 }),
    makeProduct({ id: 'p3', name: 'Refri 350 ml', unitPrice: 6 }),
  ];

  const items = [
    { productId: 'p1', productName: 'X-Salada', quantity: 1, countsAsXSalada: true },
    { productId: 'p2', productName: 'Batata Individual', quantity: 1, countsAsXSalada: false },
    { productId: 'p3', productName: 'Refri 350 ml', quantity: 1, countsAsXSalada: false },
  ];

  assert.equal(calculateComboDiscountPrice(40, 15), 34);

  const summary = calculateLanchoneteComboSummary(items, products, '34,00', '16,50');
  assert.equal(summary.totalUnits, 3);
  assert.equal(summary.standaloneTotal, 40);
  assert.equal(summary.suggestedCostTotal, 13.5);
  assert.equal(summary.productsWithCostCount, 2);
  assert.equal(summary.discountAmount, 6);
  assert.equal(summary.discountPercent, 15);
  assert.equal(summary.grossProfit, 17.5);
  assert.equal(summary.marginPercent, 51.5);
  assert.equal(
    summary.autoDescription,
    '1 X-Salada + 1 Batata Individual + 1 Refri 350 ml',
  );
});

test('filterAddonGroupsForProductModal matches group name or nested option names', () => {
  const groups: CatalogAddonGroup[] = [
    {
      id: 'g1',
      name: 'Ponto da Carne',
      isRequired: true,
      minSelect: 1,
      maxSelect: 1,
      active: true,
      sortOrder: 0,
      linkedProductIds: [],
      options: [
        { id: 'o1', groupId: 'g1', name: 'Ao ponto', price: 0, active: true, sortOrder: 0 },
      ],
    },
    {
      id: 'g2',
      name: 'Extras',
      isRequired: false,
      minSelect: 0,
      maxSelect: 4,
      active: true,
      sortOrder: 1,
      linkedProductIds: [],
      options: [
        { id: 'o2', groupId: 'g2', name: 'Bacon crocante', price: 4, active: true, sortOrder: 0 },
      ],
    },
  ];

  assert.deepEqual(
    filterAddonGroupsForProductModal(groups, 'bacon').map((g) => g.id),
    ['g2'],
  );
  assert.deepEqual(
    filterAddonGroupsForProductModal(groups, 'ponto').map((g) => g.id),
    ['g1'],
  );
});
