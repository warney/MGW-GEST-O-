import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildLegacyItemsFromComponents,
  calculateComboCompositionMetrics,
  consolidateComboComponentInputs,
  createComboConsumptionIdempotencyKey,
  evaluateComboStockAvailability,
  extractNormalizedComboComponents,
  resolveComponentUnitCost,
  validateAdegaComboInput,
} from '../utils/combosComposition';
import { computeCartSummary, DEFAULT_DIGITAL_MENU_SETTINGS } from '../utils/onlineOrders';
import { EMPTY_INVENTORY_BUNDLE } from '../utils/inventory';
import {
  buildComboPayloadForSupabase,
  mapComboConsumptionItemRow,
  mapComboConsumptionRow,
  mapComboRow,
  mapPublicDigitalMenuRpcResponse,
} from './supabaseMappers';
import {
  checkComboAvailability,
  consumeComboComponents,
  saveAdegaComboWithComposition,
  type DataExecutionContext,
} from './dataService';
import { demoMutations } from './demoSandbox';
import { hasTenantPermission } from './rbacPolicy';
import type {
  ComboRecord,
  InventoryBalanceRecord,
  InventoryDataBundle,
  InventoryPackagingConversionRecord,
  ProductRecord,
  SaleRecord,
} from '../types/finance';

let activeTestStore: Map<string, string> | null = null;

function getDemoSnapshot(): {
  products: ProductRecord[];
  combos: ComboRecord[];
  sales: SaleRecord[];
  inventory: InventoryDataBundle;
} {
  const raw = activeTestStore?.get('mgw_demo_sandbox_state_v1');
  if (!raw) {
    return {
      products: [],
      combos: [],
      sales: [],
      inventory: { ...EMPTY_INVENTORY_BUNDLE },
    };
  }
  const parsed = JSON.parse(raw) as {
    products?: ProductRecord[];
    combos?: ComboRecord[];
    sales?: SaleRecord[];
    inventory?: InventoryDataBundle;
  };
  return {
    products: parsed.products ?? [],
    combos: parsed.combos ?? [],
    sales: parsed.sales ?? [],
    inventory: { ...EMPTY_INVENTORY_BUNDLE, ...(parsed.inventory ?? {}) },
  };
}

async function withDemoBrowserEnv<T>(fn: () => Promise<T> | T): Promise<T> {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const store = new Map<string, string>();
  const sessionStore = new Map<string, string>([
    ['mgw_demo_sandbox_enabled', '1'],
  ]);
  activeTestStore = store;
  const mockWindow = {
    location: { search: '?demo=1', pathname: '/' },
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => {
        store.set(key, String(val));
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
    sessionStorage: {
      getItem: (key: string) => sessionStore.get(key) ?? null,
      setItem: (key: string, val: string) => {
        sessionStore.set(key, String(val));
      },
      removeItem: (key: string) => {
        sessionStore.delete(key);
      },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };
  (globalThis as Record<string, unknown>).window = mockWindow;
  try {
    return await fn();
  } finally {
    activeTestStore = null;
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
}

function makeCtx(
  segment: 'lanchonete' | 'adega',
  role: 'owner' | 'admin' | 'manager' | 'staff' = 'owner',
): DataExecutionContext {
  return {
    user: {
      uid: 'u-1',
      email: 'gestor@mgw.test',
      emailVerified: true,
    },
    tenant: {
      tenantId: `tenant-${segment}`,
      slug: `loja-${segment}`,
      name: segment === 'adega' ? 'Adega Central' : 'Lanchonete Central',
      role,
      isFounderAccount: false,
      billingExempt: true,
      subscriptionStatus: 'active',
      graceUntil: null,
      accessAllowed: true,
      onboardingCompleted: true,
      businessSegment: segment,
    },
  };
}

// ==================== CENÁRIO A — PRESERVAÇÃO LANCHONETES & RBAC ====================

test('Cenário A: Lanchonete permanece isolada das RPCs Adega, mappers legados e RBAC funcionam intactos', async () => {
  await withDemoBrowserEnv(async () => {
    const lanchoneteOwnerCtx = makeCtx('lanchonete', 'owner');
    await assert.rejects(
      () =>
        saveAdegaComboWithComposition(lanchoneteOwnerCtx, {
          name: 'Combo Proibido Lanchonete',
          description: 'Teste',
          items: [{ productId: 'p1', productName: 'X', quantity: 1, countsAsXSalada: false }],
          salePrice: 30,
          estimatedCost: 10,
          active: true,
        }),
      /exclusivas do segmento Adega/i,
    );
    await assert.rejects(
      () => checkComboAvailability(lanchoneteOwnerCtx, 'cmb-1', 1),
      /exclusivas do segmento Adega/i,
    );
    await assert.rejects(
      () =>
        consumeComboComponents(lanchoneteOwnerCtx, {
          comboId: 'cmb-1',
          comboQuantity: 1,
          idempotencyKey: 'key_lanchonete_001',
        }),
      /exclusivas do segmento Adega/i,
    );

    // Staff de adega NÃO pode criar/editar composição de combo (catalog:write = false)
    const adegaStaffCtx = makeCtx('adega', 'staff');
    assert.equal(hasTenantPermission('staff', 'catalog:write'), false);
    assert.equal(hasTenantPermission('manager', 'catalog:write'), true);
    assert.equal(hasTenantPermission('owner', 'catalog:write'), true);
    await assert.rejects(
      () =>
        saveAdegaComboWithComposition(adegaStaffCtx, {
          name: 'Combo Staff',
          description: 'Sem permissão',
          items: [],
          salePrice: 50,
          estimatedCost: 20,
          active: true,
        }),
      /Permissão insuficiente/i,
    );

    // Lanchonete tradicional continua adicionando/editando combo normalmente no demoSandbox
    const legacyComboId = demoMutations.addCombo({
      name: 'Combo Casal Lanchonete',
      description: '2x X-Salada + 1x Refri 1L',
      items: [
        {
          productId: 'demo_prod_xsalada',
          productName: 'X-Salada Artesanal',
          quantity: 2,
          countsAsXSalada: true,
        },
      ],
      salePrice: 48,
      estimatedCost: 20,
      active: true,
    });
    demoMutations.updateCombo(legacyComboId, {
      name: 'Combo Casal Lanchonete Atualizado',
      description: '2x X-Salada',
      items: [
        {
          productId: 'demo_prod_xsalada',
          productName: 'X-Salada Artesanal',
          quantity: 2,
          countsAsXSalada: true,
        },
      ],
      salePrice: 50,
      estimatedCost: 20,
      active: true,
    });

    // Cardápio público de lanchonete nunca expõe flags de estoque Adega (isAvailable permanece undefined)
    const publicMenu = demoMutations.fetchPublicMenu();
    assert.equal(publicMenu.found, true);
    assert.equal(publicMenu.store?.businessSegment, 'lanchonete');
    const legacyMenuCombo = publicMenu.combos.find((c) => c.id === legacyComboId);
    assert.ok(legacyMenuCombo);
    assert.equal(legacyMenuCombo.isAvailable, undefined);
    assert.equal(legacyMenuCombo.maxAvailableQty, undefined);
  });

  // Mapper legado omite category e notes quando não enviados por Lanchonetes
  const legacyPayload = buildComboPayloadForSupabase({
    name: 'Combo Clássico',
    description: '2x X-Salada',
    items: [
      {
        productId: 'p1',
        productName: 'X-Salada',
        quantity: 2,
        countsAsXSalada: true,
      },
    ],
    salePrice: 44,
    estimatedCost: 18,
    active: true,
  });
  assert.equal('category' in legacyPayload, false);
  assert.equal('notes' in legacyPayload, false);

  const mappedLegacyRow = mapComboRow({
    id: 'cmb-legacy-1',
    tenant_id: 't1',
    name: 'Combo Clássico',
    description: '2x X-Salada',
    items: [{ productId: 'p1', productName: 'X-Salada', quantity: 2, countsAsXSalada: true }],
    sale_price: 44,
    estimated_cost: 18,
    active: true,
    created_at: '2026-01-01T10:00:00.000Z',
    updated_at: '2026-01-01T10:00:00.000Z',
  });
  assert.equal(mappedLegacyRow.components, undefined);
  assert.equal(mappedLegacyRow.category, undefined);
});

// ==================== CENÁRIO B — COMPOSIÇÃO, EMBALAGENS ATIVAS E CUSTOS/MARGENS ====================

test('Cenário B: composição Gin + Energético + Gelo saborizado com embalagem ativa, cálculo financeiro e validações', () => {
  const products: ProductRecord[] = [
    {
      id: 'p-gin',
      ownerId: 'o1',
      name: 'Gin Tanqueray 750ml',
      category: 'Destilados',
      unitPrice: 135,
      costPrice: 90,
      saleUnit: 'garrafa',
      countsAsXSalada: false,
      active: true,
      createdAtMs: 1,
      updatedAtMs: 1,
    },
    {
      id: 'p-ene',
      ownerId: 'o1',
      name: 'Energético Red Bull 250ml',
      category: 'Energéticos',
      unitPrice: 12,
      costPrice: 7.5,
      saleUnit: 'lata',
      countsAsXSalada: false,
      active: true,
      createdAtMs: 1,
      updatedAtMs: 1,
    },
    {
      id: 'p-gelo',
      ownerId: 'o1',
      name: 'Gelo Saborizado Coco 200g',
      category: 'Conveniência',
      unitPrice: 6,
      costPrice: 2.5,
      saleUnit: 'unidade',
      countsAsXSalada: false,
      active: true,
      createdAtMs: 1,
      updatedAtMs: 1,
    },
  ];

  // Prioridade de custo: averageUnitCost (82) > product.costPrice (90) > lastCostPrice (85)
  const balances: InventoryBalanceRecord[] = [
    {
      id: 'b-gin',
      tenantId: 't-adega',
      productId: 'p-gin',
      availableQty: 15,
      reservedQty: 0,
      minStockQty: 3,
      averageUnitCost: 82,
      lastCostPrice: 85,
      allowNegativeStock: false,
      createdAtMs: 1,
      updatedAtMs: 1,
    },
    {
      id: 'b-ene',
      tenantId: 't-adega',
      productId: 'p-ene',
      availableQty: 40,
      reservedQty: 0,
      minStockQty: 12,
      averageUnitCost: 0, // zero -> cai para product.costPrice = 7.5
      lastCostPrice: 7.2,
      allowNegativeStock: false,
      createdAtMs: 1,
      updatedAtMs: 1,
    },
    {
      id: 'b-gelo',
      tenantId: 't-adega',
      productId: 'p-gelo',
      availableQty: 30,
      reservedQty: 0,
      minStockQty: 10,
      averageUnitCost: 2,
      lastCostPrice: 2.2,
      allowNegativeStock: false,
      createdAtMs: 1,
      updatedAtMs: 1,
    },
  ];

  assert.equal(resolveComponentUnitCost(products[0], balances[0]), 82);
  assert.equal(resolveComponentUnitCost(products[1], balances[1]), 7.5);
  assert.equal(resolveComponentUnitCost({ costPrice: 0 }, { averageUnitCost: 0, lastCostPrice: 3.4 }), 3.4);

  const conversions: InventoryPackagingConversionRecord[] = [
    {
      id: 'pkg-fardo-ene',
      tenantId: 't-adega',
      productId: 'p-ene',
      packageLabel: 'Fardo c/ 6 latas',
      packageType: 'fardo',
      factorToBase: 6,
      isDefaultPurchase: true,
      active: true,
      createdAtMs: 1,
      updatedAtMs: 1,
    },
    {
      id: 'pkg-inativa-ene',
      tenantId: 't-adega',
      productId: 'p-ene',
      packageLabel: 'Caixa Inativa c/ 24',
      packageType: 'caixa',
      factorToBase: 24,
      isDefaultPurchase: false,
      active: false,
      createdAtMs: 1,
      updatedAtMs: 1,
    },
  ];

  const validated = validateAdegaComboInput({
    name: '  Combo Gin   Tanqueray VIP ',
    category: 'Combos de Gin',
    salePrice: 189.9,
    active: true,
    components: [
      { productId: 'p-gin', quantity: 1, unitLabel: 'garrafa', conversionFactor: 1 },
      {
        productId: 'p-ene',
        quantity: 1,
        packagingConversionId: 'pkg-fardo-ene',
      },
      { productId: 'p-gelo', quantity: 3, unitLabel: 'unidade', conversionFactor: 1 },
    ],
    products,
    balances,
    packagingConversions: conversions,
    editingComboIds: new Set(['cmb-other']),
  });

  // 1 Gin (82) + 6 Energéticos (6 * 7.5 = 45) + 3 Gelos (3 * 2 = 6) => custo real = 133.00
  // Avulso = 1*135 + 6*12 + 3*6 = 135 + 72 + 18 = 225.00
  // Lucro = 189.90 - 133.00 = 56.90; Economia cliente = 225.00 - 189.90 = 35.10
  assert.equal(validated.comboInput.name, 'Combo Gin Tanqueray VIP');
  assert.equal(validated.metrics.totalBaseUnits, 10);
  assert.equal(validated.metrics.realComponentCost, 133);
  assert.equal(validated.metrics.standaloneTotalPrice, 225);
  assert.equal(validated.metrics.estimatedProfit, 56.9);
  assert.equal(validated.metrics.savingsVsStandalone, 35.1);
  assert.ok(
    validated.metrics.marginPercent !== null &&
      Math.abs(validated.metrics.marginPercent - 30) < 0.2,
  );

  // Legado items sincronizado para compatibilidade de relatórios/pedidos
  const eneLegacy = validated.comboInput.items.find((i) => i.productId === 'p-ene');
  assert.equal(eneLegacy?.quantity, 6);

  // Rejeições obrigatórias: quantidade <= 0, duplicidade, embalagem inativa, embalagem de outro produto, combo dentro de combo
  assert.throws(
    () =>
      consolidateComboComponentInputs([
        { productId: 'p-gin', quantity: 0 },
      ]),
    /maior que zero/i,
  );
  assert.throws(
    () =>
      consolidateComboComponentInputs([
        { productId: 'p-gin', quantity: 1 },
        { productId: 'p-gin', quantity: 2 },
      ]),
    /já foi adicionado/i,
  );
  assert.throws(
    () =>
      validateAdegaComboInput({
        name: 'Combo Embalagem Inativa',
        salePrice: 100,
        active: true,
        components: [
          {
            productId: 'p-ene',
            quantity: 1,
            packagingConversionId: 'pkg-inativa-ene',
          },
        ],
        products,
        balances,
        packagingConversions: conversions,
      }),
    /Embalagem de conversão inválida/i,
  );
  assert.throws(
    () =>
      validateAdegaComboInput({
        name: 'Combo Embalagem Errada',
        salePrice: 100,
        active: true,
        components: [
          {
            productId: 'p-gin',
            quantity: 1,
            packagingConversionId: 'pkg-fardo-ene', // pertence a p-ene
          },
        ],
        products,
        balances,
        packagingConversions: conversions,
      }),
    /Embalagem de conversão inválida/i,
  );
  assert.throws(
    () =>
      validateAdegaComboInput({
        name: 'Combo Aninhado',
        salePrice: 100,
        active: true,
        components: [{ productId: 'cmb-other', quantity: 1 }],
        products,
        editingComboIds: new Set(['cmb-other']),
      }),
    /combo como componente/i,
  );

  // Mesmo se calculateComboCompositionMetrics receber packagingConversionId inativa diretamente, ignora o fator da inativa
  const metricsFallback = calculateComboCompositionMetrics({
    components: [
      {
        productId: 'p-ene',
        quantity: 2,
        conversionFactor: 1,
        packagingConversionId: 'pkg-inativa-ene',
      },
    ],
    products,
    balances,
    packagingConversions: conversions,
    salePrice: 20,
  });
  assert.equal(metricsFallback.totalBaseUnits, 2);
});

// ==================== CENÁRIO C — DISPONIBILIDADE REAL E GARGALO ====================

test('Cenário C: avaliação multicomponente detecta gargalo exato, zeragem e allowNegativeStock', () => {
  const products: ProductRecord[] = [
    {
      id: 'p-gin',
      ownerId: 'o1',
      name: 'Gin Bombay 750ml',
      category: 'Destilados',
      unitPrice: 140,
      saleUnit: 'garrafa',
      countsAsXSalada: false,
      active: true,
      createdAtMs: 1,
      updatedAtMs: 1,
    },
    {
      id: 'p-gelo',
      ownerId: 'o1',
      name: 'Gelo Maracujá',
      category: 'Conveniência',
      unitPrice: 5,
      saleUnit: 'unidade',
      countsAsXSalada: false,
      active: true,
      createdAtMs: 1,
      updatedAtMs: 1,
    },
    {
      id: 'p-ene',
      ownerId: 'o1',
      name: 'Red Bull Tropical',
      category: 'Energéticos',
      unitPrice: 12,
      saleUnit: 'lata',
      countsAsXSalada: false,
      active: true,
      createdAtMs: 1,
      updatedAtMs: 1,
    },
  ];

  const combo: ComboRecord = {
    id: 'cmb-gin-bom',
    ownerId: 'o1',
    name: 'Combo Bombay Verão',
    description: '1 Gin + 1 Gelo + 1 Red Bull',
    items: buildLegacyItemsFromComponents(
      [
        { productId: 'p-gin', quantity: 1, conversionFactor: 1 },
        { productId: 'p-gelo', quantity: 1, conversionFactor: 1 },
        { productId: 'p-ene', quantity: 1, conversionFactor: 1 },
      ],
      products,
    ),
    components: [
      {
        id: 'c1',
        tenantId: 't1',
        comboId: 'cmb-gin-bom',
        productId: 'p-gin',
        quantity: 1,
        unitLabel: 'garrafa',
        conversionFactor: 1,
        packagingConversionId: null,
        baseQuantity: 1,
        unitCostSnapshot: 90,
        totalCostSnapshot: 90,
        sortOrder: 0,
        createdAtMs: 1,
        updatedAtMs: 1,
      },
      {
        id: 'c2',
        tenantId: 't1',
        comboId: 'cmb-gin-bom',
        productId: 'p-gelo',
        quantity: 1,
        unitLabel: 'unidade',
        conversionFactor: 1,
        packagingConversionId: null,
        baseQuantity: 1,
        unitCostSnapshot: 2,
        totalCostSnapshot: 2,
        sortOrder: 1,
        createdAtMs: 1,
        updatedAtMs: 1,
      },
      {
        id: 'c3',
        tenantId: 't1',
        comboId: 'cmb-gin-bom',
        productId: 'p-ene',
        quantity: 1,
        unitLabel: 'lata',
        conversionFactor: 1,
        packagingConversionId: null,
        baseQuantity: 1,
        unitCostSnapshot: 7,
        totalCostSnapshot: 7,
        sortOrder: 2,
        createdAtMs: 1,
        updatedAtMs: 1,
      },
    ],
    salePrice: 165,
    estimatedCost: 99,
    active: true,
    createdAtMs: 1,
    updatedAtMs: 1,
  };

  // 50 Gin, 40 Gelo, 2 Red Bull -> gargalo = Red Bull (máximo 2 combos)
  const res2 = evaluateComboStockAvailability({
    combo,
    products,
    balances: [
      {
        id: 'b1',
        tenantId: 't1',
        productId: 'p-gin',
        availableQty: 50,
        reservedQty: 0,
        minStockQty: 5,
        averageUnitCost: 90,
        lastCostPrice: 90,
        allowNegativeStock: false,
        createdAtMs: 1,
        updatedAtMs: 1,
      },
      {
        id: 'b2',
        tenantId: 't1',
        productId: 'p-gelo',
        availableQty: 40,
        reservedQty: 0,
        minStockQty: 5,
        averageUnitCost: 2,
        lastCostPrice: 2,
        allowNegativeStock: false,
        createdAtMs: 1,
        updatedAtMs: 1,
      },
      {
        id: 'b3',
        tenantId: 't1',
        productId: 'p-ene',
        availableQty: 2,
        reservedQty: 0,
        minStockQty: 5,
        averageUnitCost: 7,
        lastCostPrice: 7,
        allowNegativeStock: false,
        createdAtMs: 1,
        updatedAtMs: 1,
      },
    ],
    requestedQuantity: 2,
  });

  assert.equal(res2.available, true);
  assert.equal(res2.maxProducibleQty, 2);
  assert.equal(res2.limitingProductId, 'p-ene');
  assert.equal(res2.limitingProductName, 'Red Bull Tropical');

  // Pedir 3 combos quando há apenas 2 Red Bulls deve acusar indisponível
  const res3 = evaluateComboStockAvailability({
    combo,
    products,
    balances: [
      {
        id: 'b1',
        tenantId: 't1',
        productId: 'p-gin',
        availableQty: 50,
        reservedQty: 0,
        minStockQty: 5,
        averageUnitCost: 90,
        lastCostPrice: 90,
        allowNegativeStock: false,
        createdAtMs: 1,
        updatedAtMs: 1,
      },
      {
        id: 'b2',
        tenantId: 't1',
        productId: 'p-gelo',
        availableQty: 40,
        reservedQty: 0,
        minStockQty: 5,
        averageUnitCost: 2,
        lastCostPrice: 2,
        allowNegativeStock: false,
        createdAtMs: 1,
        updatedAtMs: 1,
      },
      {
        id: 'b3',
        tenantId: 't1',
        productId: 'p-ene',
        availableQty: 2,
        reservedQty: 0,
        minStockQty: 5,
        averageUnitCost: 7,
        lastCostPrice: 7,
        allowNegativeStock: false,
        createdAtMs: 1,
        updatedAtMs: 1,
      },
    ],
    requestedQuantity: 3,
  });
  assert.equal(res3.available, false);
  const eneDetail = res3.components.find((c) => c.productId === 'p-ene');
  assert.equal(eneDetail?.sufficient, false);

  // Sem estoque de energético -> available = false
  const zeroEne = evaluateComboStockAvailability({
    combo,
    products,
    balances: [
      {
        id: 'b1',
        tenantId: 't1',
        productId: 'p-gin',
        availableQty: 50,
        reservedQty: 0,
        minStockQty: 5,
        averageUnitCost: 90,
        lastCostPrice: 90,
        allowNegativeStock: false,
        createdAtMs: 1,
        updatedAtMs: 1,
      },
      {
        id: 'b2',
        tenantId: 't1',
        productId: 'p-gelo',
        availableQty: 40,
        reservedQty: 0,
        minStockQty: 5,
        averageUnitCost: 2,
        lastCostPrice: 2,
        allowNegativeStock: false,
        createdAtMs: 1,
        updatedAtMs: 1,
      },
    ],
    requestedQuantity: 1,
  });
  assert.equal(zeroEne.available, false);
  assert.equal(zeroEne.maxProducibleQty, 0);

  // Com allowNegativeStock: true em todos os componentes -> available = true, maxProducibleQty = null
  const negAllowed = evaluateComboStockAvailability({
    combo,
    products,
    balances: products.map((p, idx) => ({
      id: `bn-${idx}`,
      tenantId: 't1',
      productId: p.id,
      availableQty: 0,
      reservedQty: 0,
      minStockQty: 0,
      averageUnitCost: 10,
      lastCostPrice: 10,
      allowNegativeStock: true,
      createdAtMs: 1,
      updatedAtMs: 1,
    })),
    requestedQuantity: 5,
  });
  assert.equal(negAllowed.available, true);
  assert.equal(negAllowed.maxProducibleQty, null);

  // Extração de combo legado (sem components[]) faz fallback limpo sobre items[]
  const extracted = extractNormalizedComboComponents(
    { items: combo.items, components: undefined },
    products,
  );
  assert.equal(extracted.length, 3);
  assert.equal(extracted[0].conversionFactor, 1);
});

// ==================== CENÁRIO D & E — CONSUMO ATÔMICO, IDEMPOTÊNCIA, CONFLITO E HISTÓRICO ====================

test('Cenários D e E: baixa atômica all-or-nothing, idempotência, conflito de chave e preservação histórica após edição', async () => {
  await withDemoBrowserEnv(async () => {
    const adegaOwnerCtx = makeCtx('adega', 'owner');
    demoMutations.setBusinessSegment('adega');

    const pGin = demoMutations.addProduct({
      name: 'Gin Gordon 750ml',
      category: 'Destilados',
      unitPrice: 110,
      costPrice: 70,
      saleUnit: 'garrafa',
      countsAsXSalada: false,
      active: true,
    });
    const pTonica = demoMutations.addProduct({
      name: 'Água Tônica 350ml',
      category: 'Refrigerantes',
      unitPrice: 7,
      costPrice: 3,
      saleUnit: 'lata',
      countsAsXSalada: false,
      active: true,
    });
    const pGelo = demoMutations.addProduct({
      name: 'Gelo Maracujá 200g',
      category: 'Conveniência',
      unitPrice: 5,
      costPrice: 2,
      saleUnit: 'unidade',
      countsAsXSalada: false,
      active: true,
    });

    const fardoTonicaId = demoMutations.upsertInventoryPackagingConversion({
      productId: pTonica,
      packageLabel: 'Fardo c/ 4 latas',
      packageType: 'fardo',
      factorToBase: 4,
      isDefaultPurchase: false,
      active: true,
    });

    // Entradas iniciais: 10 Gin, 10 Tônicas, 3 Gelos
    demoMutations.recordInventoryMovement(
      {
        productId: pGin,
        movementType: 'manual_entry',
        inputQuantity: 10,
        inputUnit: 'garrafa',
        conversionFactor: 1,
        totalCost: 700,
      },
      'owner@adega.test',
    );
    demoMutations.recordInventoryMovement(
      {
        productId: pTonica,
        movementType: 'manual_entry',
        inputQuantity: 10,
        inputUnit: 'lata',
        conversionFactor: 1,
        totalCost: 30,
      },
      'owner@adega.test',
    );
    demoMutations.recordInventoryMovement(
      {
        productId: pGelo,
        movementType: 'manual_entry',
        inputQuantity: 3,
        inputUnit: 'unidade',
        conversionFactor: 1,
        totalCost: 6,
      },
      'owner@adega.test',
    );

    // Salva combo via dataService (1 Gin + 1 Pack c/4 Tônica + 2 Gelos)
    const comboId = await saveAdegaComboWithComposition(adegaOwnerCtx, {
      name: 'Combo Gordon Tônica',
      category: 'Combos de Gin',
      description: '1x Gin Gordon + 1x Pack Tônica (4 latas) + 2x Gelos',
      items: [],
      components: [
        { productId: pGin, quantity: 1, unitLabel: 'garrafa', conversionFactor: 1 },
        {
          productId: pTonica,
          quantity: 1,
          packagingConversionId: fardoTonicaId,
        },
        { productId: pGelo, quantity: 2, unitLabel: 'unidade', conversionFactor: 1 },
      ],
      salePrice: 145,
      estimatedCost: 86,
      active: true,
    });

    // Chave curta explícita (< 8 chars) deve falhar antes de qualquer dedução
    await assert.rejects(
      () =>
        consumeComboComponents(adegaOwnerCtx, {
          comboId,
          comboQuantity: 1,
          idempotencyKey: 'curta',
        }),
      /mínimo de 8 caracteres/i,
    );

    // Falha parcial all-or-nothing: pedir 2 combos exige 4 Gelos, mas há apenas 3 -> NÃO deve deduzir Gin nem Tônica
    await assert.rejects(
      () =>
        consumeComboComponents(adegaOwnerCtx, {
          comboId,
          comboQuantity: 2,
          idempotencyKey: 'key_falha_parcial_001',
        }),
      /Estoque insuficiente.*Gelo Maracujá/i,
    );
    let snap = getDemoSnapshot();
    assert.equal(snap.inventory.balances.find((b) => b.productId === pGin)?.availableQty, 10);
    assert.equal(snap.inventory.balances.find((b) => b.productId === pTonica)?.availableQty, 10);
    assert.equal(snap.inventory.balances.find((b) => b.productId === pGelo)?.availableQty, 3);
    assert.equal((snap.inventory.comboConsumptions ?? []).length, 0);

    // Consumo válido de 1 combo com chave idempotente
    const idemKey = createComboConsumptionIdempotencyKey('cmb');
    assert.ok(idemKey.length >= 8 && idemKey.length <= 120);
    const firstConsume = await consumeComboComponents(adegaOwnerCtx, {
      comboId,
      comboQuantity: 1,
      originType: 'combo_consumption',
      notes: 'Consumo balcão teste',
      idempotencyKey: idemKey,
    });
    assert.equal(firstConsume.idempotentReplay, false);
    assert.equal(firstConsume.totalCost, 86); // 70 + 4*3 + 2*2 = 86

    snap = getDemoSnapshot();
    assert.equal(snap.inventory.balances.find((b) => b.productId === pGin)?.availableQty, 9);
    assert.equal(snap.inventory.balances.find((b) => b.productId === pTonica)?.availableQty, 6);
    assert.equal(snap.inventory.balances.find((b) => b.productId === pGelo)?.availableQty, 1);

    const comboMovs = snap.inventory.movements.filter(
      (m) => m.movementType === 'combo_consumption',
    );
    assert.equal(comboMovs.length, 3);
    assert.ok(comboMovs.every((m) => m.direction === 'out'));
    const consumptionsAfterFirst = snap.inventory.comboConsumptions ?? [];
    assert.equal(consumptionsAfterFirst.length, 1);
    assert.equal(consumptionsAfterFirst[0].items.length, 3);

    // Replay com a mesma chave e mesmo payload retorna idempotentReplay: true sem baixar novamente
    const replayConsume = await consumeComboComponents(adegaOwnerCtx, {
      comboId,
      comboQuantity: 1,
      originType: 'combo_consumption',
      idempotencyKey: idemKey,
    });
    assert.equal(replayConsume.idempotentReplay, true);
    assert.equal(replayConsume.consumptionId, firstConsume.consumptionId);

    snap = getDemoSnapshot();
    assert.equal(snap.inventory.balances.find((b) => b.productId === pGin)?.availableQty, 9);
    assert.equal((snap.inventory.comboConsumptions ?? []).length, 1);

    // Reutilizar mesma idempotencyKey com payload divergente deve lançar conflito
    await assert.rejects(
      () =>
        consumeComboComponents(adegaOwnerCtx, {
          comboId,
          comboQuantity: 2,
          originType: 'combo_consumption',
          idempotencyKey: idemKey,
        }),
      /dados diferentes/i,
    );

    // Preservação histórica (Cenário E): registrar venda manual e depois editar composição/preço do combo
    const priorSale = demoMutations.addSale({
      date: '2026-11-28',
      quantity: 1,
      unitPrice: 145,
      paymentMethod: 'Pix',
      note: 'Venda antes de alterar combo',
      saleMode: 'combo',
      combosCount: 1,
      items: [
        {
          kind: 'combo',
          refId: comboId,
          name: 'Combo Gordon Tônica',
          quantity: 1,
          unitPrice: 145,
          lineTotal: 145,
          estimatedUnitCost: 86,
          xSaladasPerUnit: 0,
          components: [],
        },
      ],
    });

    await saveAdegaComboWithComposition(
      adegaOwnerCtx,
      {
        name: 'Combo Gordon Tônica V2',
        category: 'Combos de Gin',
        description: 'Versão atualizada sem gelo',
        items: [],
        components: [
          { productId: pGin, quantity: 1, unitLabel: 'garrafa', conversionFactor: 1 },
          { productId: pTonica, quantity: 2, unitLabel: 'lata', conversionFactor: 1 },
        ],
        salePrice: 160,
        estimatedCost: 76,
        active: true,
      },
      comboId,
    );

    snap = getDemoSnapshot();
    const savedCons = (snap.inventory.comboConsumptions ?? []).find(
      (c) => c.id === firstConsume.consumptionId,
    );
    assert.ok(savedCons);
    assert.equal(savedCons.comboNameSnapshot, 'Combo Gordon Tônica');
    assert.equal(savedCons.salePriceSnapshot, 145);
    assert.equal(savedCons.totalCostSnapshot, 86);
    assert.equal(savedCons.items.length, 3);
    const savedSale = snap.sales.find((s) => s.id === priorSale.id);
    assert.equal(savedSale?.unitPrice, 145);
    assert.equal(savedSale?.items?.[0]?.name, 'Combo Gordon Tônica');
  });
});

// ==================== CENÁRIO F — CARDÁPIO DIGITAL ADEGA & FRONTEIRA COM ETAPA 6 ====================

test('Cenário F: cardápio digital Adega reflete disponibilidade por componentes e não antecipa baixa da Etapa 6', async () => {
  await withDemoBrowserEnv(async () => {
    const adegaOwnerCtx = makeCtx('adega', 'owner');
    demoMutations.setBusinessSegment('adega');
    demoMutations.saveDigitalMenuSettings({
      ...DEFAULT_DIGITAL_MENU_SETTINGS,
      slug: 'adega_teste',
      isActive: true,
      isOpen: true,
      storeName: 'Adega Teste',
    });

    const pWhisky = demoMutations.addProduct({
      name: 'Whisky Red Label 1L',
      category: 'Destilados',
      unitPrice: 120,
      costPrice: 80,
      saleUnit: 'garrafa',
      countsAsXSalada: false,
      active: true,
    });
    const pGeloCoco = demoMutations.addProduct({
      name: 'Gelo de Coco',
      category: 'Conveniência',
      unitPrice: 5,
      costPrice: 2,
      saleUnit: 'unidade',
      countsAsXSalada: false,
      active: true,
    });

    // Estoque para Whisky = 5, Gelo = 0 -> Combo sem gelo fica indisponível; combo só com whisky disponível
    demoMutations.recordInventoryMovement(
      {
        productId: pWhisky,
        movementType: 'manual_entry',
        inputQuantity: 5,
        inputUnit: 'garrafa',
        conversionFactor: 1,
        totalCost: 400,
      },
      'owner@adega.test',
    );

    const comboSemEstoqueId = await saveAdegaComboWithComposition(adegaOwnerCtx, {
      name: 'Combo Red Label + Gelo Coco',
      category: 'Combos de Whisky',
      description: '1 Whisky + 2 Gelos',
      items: [],
      components: [
        { productId: pWhisky, quantity: 1, unitLabel: 'garrafa', conversionFactor: 1 },
        { productId: pGeloCoco, quantity: 2, unitLabel: 'unidade', conversionFactor: 1 },
      ],
      salePrice: 125,
      estimatedCost: 84,
      active: true,
    });

    const comboDisponivelId = await saveAdegaComboWithComposition(adegaOwnerCtx, {
      name: 'Garrafa Red Label Promocional',
      category: 'Combos de Whisky',
      description: '1 Whisky',
      items: [],
      components: [
        { productId: pWhisky, quantity: 1, unitLabel: 'garrafa', conversionFactor: 1 },
      ],
      salePrice: 115,
      estimatedCost: 80,
      active: true,
    });

    const menu = demoMutations.fetchPublicMenu('adega_teste');
    assert.equal(menu.found, true);
    assert.equal(menu.store?.businessSegment, 'adega');

    const cOut = menu.combos.find((c) => c.id === comboSemEstoqueId);
    const cIn = menu.combos.find((c) => c.id === comboDisponivelId);
    assert.ok(cOut && cIn);
    assert.equal(cOut.isAvailable, false);
    assert.equal(cOut.maxAvailableQty, 0);
    assert.equal(cIn.isAvailable, true);
    assert.equal(cIn.maxAvailableQty, 5);

    // computeCartSummary bloqueia combo Adega sem estoque em missingItems
    const blockedCart = computeCartSummary(
      [{ kind: 'combo', id: comboSemEstoqueId, quantity: 1 }],
      menu.products,
      menu.combos,
      DEFAULT_DIGITAL_MENU_SETTINGS,
      'pickup',
    );
    assert.equal(blockedCart.missingItems.length, 1);
    assert.equal(blockedCart.lines.length, 0);

    // Registrar venda via addSale (fluxo legado) e avançar até ready_for_pickup não deduzem estoque;
    // ao concluir o pedido online na Etapa 6 (Adega), o estoque do combo é baixado automaticamente.
    const movCountBefore = getDemoSnapshot().inventory.movements.length;
    const whiskyQtyBefore = getDemoSnapshot().inventory.balances.find(
      (b) => b.productId === pWhisky,
    )!.availableQty;

    demoMutations.addSale({
      date: '2026-11-28',
      quantity: 1,
      unitPrice: 115,
      paymentMethod: 'Pix',
      note: 'Venda legado não deduz estoque',
      saleMode: 'combo',
      combosCount: 1,
    });
    assert.equal(getDemoSnapshot().inventory.movements.length, movCountBefore);

    const orderRes = await demoMutations.createPublicOrder({
      fulfillmentType: 'pickup',
      customerName: 'Carlos Cliente',
      customerPhone: '11988887777',
      deliveryAddress: '',
      deliveryReference: '',
      paymentMethod: 'Pix',
      changeFor: null,
      customerNote: '',
      ageConfirmed: true,
      items: [{ kind: 'combo', id: comboDisponivelId, quantity: 1 }],
    });
    demoMutations.transitionOrderStatus(orderRes.orderId, 'accepted', '');
    demoMutations.transitionOrderStatus(orderRes.orderId, 'preparing', '');
    demoMutations.transitionOrderStatus(orderRes.orderId, 'ready', '');
    demoMutations.transitionOrderStatus(orderRes.orderId, 'ready_for_pickup', '');
    assert.equal(getDemoSnapshot().inventory.movements.length, movCountBefore);

    demoMutations.transitionOrderStatus(orderRes.orderId, 'completed', '');
    const snapAfter = getDemoSnapshot();
    assert.equal(snapAfter.inventory.movements.length, movCountBefore + 1);
    assert.equal(
      snapAfter.inventory.balances.find((b) => b.productId === pWhisky)?.availableQty,
      whiskyQtyBefore - 1,
    );
  });
});

// ==================== MAPPERS SUPABASE & VERIFICAÇÕES ESTÁTICAS / SQL ====================

test('Mappers Supabase de consumo e RPC pública preservam compatibilidade entre segmentos', () => {
  const mappedItem = mapComboConsumptionItemRow({
    id: 'ci-1',
    tenant_id: 't1',
    consumption_id: 'cc-1',
    product_id: 'p1',
    product_name_snapshot: 'Gin',
    component_qty_per_combo: 1,
    unit_label: 'garrafa',
    conversion_factor: 1,
    base_qty_per_combo: 1,
    total_base_qty_deducted: 2,
    unit_cost_snapshot: 80,
    total_cost_snapshot: 160,
    movement_id: 'm1',
    created_at: '2026-11-28T10:00:00.000Z',
  });
  const mappedConsumption = mapComboConsumptionRow(
    {
      id: 'cc-1',
      tenant_id: 't1',
      combo_id: 'cmb-1',
      combo_name_snapshot: 'Combo Gin',
      combo_quantity: 2,
      sale_price_snapshot: 150,
      total_cost_snapshot: 160,
      origin_type: 'combo_consumption',
      origin_id: null,
      notes: 'Teste',
      idempotency_key: 'cmb_12345678',
      actor_user_id: 'u1',
      actor_email: 'owner@adega.test',
      created_at: '2026-11-28T10:00:00.000Z',
    },
    [mappedItem],
  );
  assert.equal(mappedConsumption.items.length, 1);
  assert.equal(mappedConsumption.items[0].totalBaseQtyDeducted, 2);

  const lanchoneteMenu = mapPublicDigitalMenuRpcResponse({
    found: true,
    store: {
      slug: 'lanchonete_ok',
      storeName: 'Lanchonete OK',
      businessSegment: 'lanchonete',
      isActive: true,
      isOpen: true,
      description: '',
      phoneWhatsapp: '',
      address: '',
      openingHours: '',
      pixKey: '',
      logoUrl: '',
      bannerUrl: '',
      deliveryFee: 0,
      minimumOrderAmount: 0,
      acceptsDelivery: true,
      acceptsPickup: true,
    },
    products: [],
    combos: [
      {
        id: 'c1',
        name: 'Combo Lanche',
        description: '',
        items: [],
        salePrice: 35,
      },
    ],
  });
  assert.equal(lanchoneteMenu.combos[0].isAvailable, undefined);

  const adegaMenu = mapPublicDigitalMenuRpcResponse({
    found: true,
    store: {
      slug: 'adega_ok',
      storeName: 'Adega OK',
      businessSegment: 'adega',
      isActive: true,
      isOpen: true,
      description: '',
      phoneWhatsapp: '',
      address: '',
      openingHours: '',
      pixKey: '',
      logoUrl: '',
      bannerUrl: '',
      deliveryFee: 0,
      minimumOrderAmount: 0,
      acceptsDelivery: true,
      acceptsPickup: true,
    },
    products: [],
    combos: [
      {
        id: 'c2',
        name: 'Combo Whisky',
        description: '',
        category: 'Combos de Whisky',
        items: [],
        salePrice: 150,
        isAvailable: false,
        maxAvailableQty: 0,
      },
    ],
  });
  assert.equal(adegaMenu.combos[0].isAvailable, false);
  assert.equal(adegaMenu.combos[0].maxAvailableQty, 0);
  assert.equal(adegaMenu.combos[0].category, 'Combos de Whisky');
});

test('Verificações estáticas: migração Etapa 5, isolamento de UI Lanchonete e sem antecipação da Etapa 6', () => {
  const migrationPath = path.resolve(
    process.cwd(),
    'supabase/migrations/20261127180000_etapa5_adega_combos.sql',
  );
  const sql = fs.readFileSync(migrationPath, 'utf8');

  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.combo_components/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.combo_consumptions/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.combo_consumption_items/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.combo_save_with_composition/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.combo_check_availability/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.combo_consume_components/);
  assert.match(sql, /FOR UPDATE/);
  assert.match(sql, /idempotency_key/);
  assert.match(sql, /pc\.active = true/);
  assert.match(sql, /is_adega_tenant/);
  assert.doesNotMatch(sql, /DROP POLICY .* ON public\.(combos|products|sales|online_orders)/i);

  const managerSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ProductsCombosManager.tsx'),
    'utf8',
  );
  assert.match(managerSrc, /\{isAdega \? \(\s*<AdegaComboFormModal/);
  assert.match(managerSrc, /\) : \(\s*<ComboFormModal/);

  const publicMenuSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/PublicMenuView.tsx'),
    'utf8',
  );
  assert.match(
    publicMenuSrc,
    /storeSegment === 'adega' && combo\.isAvailable === false/,
  );

  // Confirma que Etapa 6 não foi antecipada em dataService (nenhum consumo automático em addSale/transitionOnlineOrderStatus)
  const dataServiceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/dataService.ts'),
    'utf8',
  );
  const addSaleSection = dataServiceSrc.slice(
    dataServiceSrc.indexOf('export async function addSale('),
    dataServiceSrc.indexOf('export async function updateSale('),
  );
  assert.doesNotMatch(addSaleSection, /combo_consume_components|consumeComboComponents/);
});
