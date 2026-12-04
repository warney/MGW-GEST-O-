import test from 'node:test';
import assert from 'node:assert/strict';
import type { ProductRecord } from '../types/finance';
import {
  ADEGA_VOLUME_PRESETS,
  buildAdegaCategoryChips,
  buildDualPackDefaults,
  calculateQuickComboDiscountPrice,
  filterComboSelectorProducts,
  incrementInitialStockDraft,
  stepComboComponentQuantity,
} from './adegaFormHelpers';

function makeProduct(overrides: Partial<ProductRecord>): ProductRecord {
  return {
    id: overrides.id || 'p1',
    ownerId: overrides.ownerId || 'owner-1',
    name: overrides.name || 'Produto',
    category: overrides.category || 'Cervejas',
    unitPrice: overrides.unitPrice ?? 10,
    countsAsXSalada: false,
    active: overrides.active ?? true,
    brand: overrides.brand || '',
    barcode: overrides.barcode ?? null,
    internalCode: overrides.internalCode ?? null,
    createdAtMs: 0,
    updatedAtMs: 0,
  };
}

test('ADEGA_VOLUME_PRESETS covers standard beverage containers', () => {
  const labels = ADEGA_VOLUME_PRESETS.map((p) => p.label);
  assert.deepEqual(labels, ['269ml', '350ml', '473ml', '600ml', '1L', '5kg']);
});

test('buildAdegaCategoryChips prioritizes existing categories, deduplicates accents, and caps length', () => {
  const chips = buildAdegaCategoryChips(
    ['Copão', 'Energeticos', 'Cervejas'],
    'Whisky',
    6,
  );
  assert.equal(chips.length, 6);
  assert.equal(chips[0], 'Copão');
  assert.equal(chips[1], 'Energeticos');
  assert.equal(chips[2], 'Cervejas');
  assert.equal(chips[3], 'Whisky');
  // 'Energéticos' must not duplicate 'Energeticos'
  assert.equal(
    chips.filter((c) => c.toLowerCase().includes('energ')).length,
    1,
  );
});

test('incrementInitialStockDraft handles empty, integer, and comma-decimal inputs', () => {
  assert.equal(incrementInitialStockDraft('', 12), '12');
  assert.equal(incrementInitialStockDraft('12', 6), '18');
  assert.equal(incrementInitialStockDraft('2,5', 6), '8,5');
  assert.equal(incrementInitialStockDraft('4', -10), '0');
});

test('buildDualPackDefaults chooses fardo vs caixa sensibly', () => {
  assert.deepEqual(buildDualPackDefaults(6), {
    label: 'Fardo c/ 6',
    packageType: 'fardo',
  });
  assert.deepEqual(buildDualPackDefaults(12), {
    label: 'Fardo c/ 12',
    packageType: 'fardo',
  });
  assert.deepEqual(buildDualPackDefaults(24), {
    label: 'Caixa c/ 24',
    packageType: 'caixa',
  });
});

test('calculateQuickComboDiscountPrice computes rounded commercial discount prices', () => {
  assert.equal(calculateQuickComboDiscountPrice(100, 10), 90);
  assert.equal(calculateQuickComboDiscountPrice(149.9, 15), 127.42);
  assert.equal(calculateQuickComboDiscountPrice(0, 10), 0);
  assert.equal(calculateQuickComboDiscountPrice(100, 100), 0);
});

test('filterComboSelectorProducts hides inactive products by default and matches brand/barcode/category', () => {
  const items = [
    makeProduct({ id: 'p1', name: 'Heineken 350ml', brand: 'Heineken', active: true }),
    makeProduct({ id: 'p2', name: 'Copão Cavalo Branco', active: false }),
    makeProduct({ id: 'p3', name: 'Red Bull 250ml', barcode: '9002490100070', active: true }),
  ];

  const activeOnly = filterComboSelectorProducts(items, '', false);
  assert.deepEqual(
    activeOnly.map((p) => p.id),
    ['p1', 'p3'],
  );

  const withInactive = filterComboSelectorProducts(items, '', true);
  assert.deepEqual(
    withInactive.map((p) => p.id),
    ['p1', 'p2', 'p3'],
  );

  const byBarcode = filterComboSelectorProducts(items, '9002490100070', false);
  assert.deepEqual(
    byBarcode.map((p) => p.id),
    ['p3'],
  );
});

test('stepComboComponentQuantity increments and clamps at 1..10000', () => {
  assert.equal(stepComboComponentQuantity(1, 1), 2);
  assert.equal(stepComboComponentQuantity(1, -1), 1);
  assert.equal(stepComboComponentQuantity(4, -1), 3);
  assert.equal(stepComboComponentQuantity(10000, 1), 10000);
});
