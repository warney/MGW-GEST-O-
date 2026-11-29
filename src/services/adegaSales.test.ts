import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildAdegaProductSaleOptions,
  calculateAdegaCartPlan,
  createAdegaSaleIdempotencyKey,
  getComboMaxAvailableForAdega,
  getSaleStatusBadgeSpec,
  normalizeSaleStatus,
  searchAdegaCatalog,
} from '../utils/adegaSales';
import {
  computeDashboardMetrics,
  computeFinancialControl,
  computeReportSummary,
  formatSaleItemsSummary,
  isLikelyDuplicateSale,
} from '../utils/finance';
import { computeSalesViewSummary } from '../utils/salesExpensesSummary';
import { fromSaleRecord } from '../utils/orderPrint';
import { EMPTY_INVENTORY_BUNDLE } from '../utils/inventory';
import { mapInventoryMovementRow, mapSaleRow } from './supabaseMappers';
import {
  addSale,
  createAdegaSale,
  reverseAdegaSale,
  saveAdegaComboWithComposition,
  transitionOnlineOrderStatus,
  type DataExecutionContext,
} from './dataService';
import { demoMutations } from './demoSandbox';
import type {
  ComboRecord,
  InventoryBalanceRecord,
  InventoryDataBundle,
  InventoryPackagingConversionRecord,
  OnlineOrderRecord,
  ProductRecord,
  SaleRecord,
} from '../types/finance';

let activeTestStore: Map<string, string> | null = null;

function getDemoSnapshot(): {
  products: ProductRecord[];
  combos: ComboRecord[];
  sales: SaleRecord[];
  orders: OnlineOrderRecord[];
  inventory: InventoryDataBundle;
} {
  const raw = activeTestStore?.get('mgw_demo_sandbox_state_v1');
  if (!raw) {
    return {
      products: [],
      combos: [],
      sales: [],
      orders: [],
      inventory: { ...EMPTY_INVENTORY_BUNDLE },
    };
  }
  const parsed = JSON.parse(raw) as {
    products?: ProductRecord[];
    combos?: ComboRecord[];
    sales?: SaleRecord[];
    orders?: OnlineOrderRecord[];
    inventory?: InventoryDataBundle;
  };
  return {
    products: parsed.products ?? [],
    combos: parsed.combos ?? [],
    sales: parsed.sales ?? [],
    orders: parsed.orders ?? [],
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
      uid: `u-${role}`,
      email: `${role}@mgw.test`,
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

function seedAdegaFixture() {
  demoMutations.setBusinessSegment('adega');

  const pGin = demoMutations.addProduct({
    name: 'Gin Tanqueray 750ml',
    category: 'Destilados',
    brand: 'Tanqueray',
    barcode: '7891234567890',
    unitPrice: 120,
    costPrice: 75,
    saleUnit: 'garrafa',
    countsAsXSalada: false,
    active: true,
  });

  const pEnergetico = demoMutations.addProduct({
    name: 'Energético Red Bull 250ml',
    category: 'Energéticos',
    brand: 'Red Bull',
    barcode: '7899876543210',
    unitPrice: 10,
    costPrice: 5,
    saleUnit: 'lata',
    packageType: 'fardo',
    unitsPerPackage: 6,
    countsAsXSalada: false,
    active: true,
  });

  const pGelo = demoMutations.addProduct({
    name: 'Gelo de Coco 200g',
    category: 'Conveniência',
    unitPrice: 5,
    costPrice: 2,
    saleUnit: 'unidade',
    countsAsXSalada: false,
    active: true,
  });

  const fardo12Id = demoMutations.upsertInventoryPackagingConversion({
    productId: pEnergetico,
    packageLabel: 'Fardo 12x',
    packageType: 'fardo',
    factorToBase: 12,
    isDefaultPurchase: false,
    active: true,
  });

  const caixa24InativaId = demoMutations.upsertInventoryPackagingConversion({
    productId: pEnergetico,
    packageLabel: 'Caixa 24x Inativa',
    packageType: 'caixa',
    factorToBase: 24,
    isDefaultPurchase: false,
    active: false,
  });

  demoMutations.recordInventoryMovement(
    {
      productId: pGin,
      movementType: 'manual_entry',
      inputQuantity: 10,
      inputUnit: 'garrafa',
      conversionFactor: 1,
      totalCost: 750,
    },
    'owner@mgw.test',
  );
  demoMutations.recordInventoryMovement(
    {
      productId: pEnergetico,
      movementType: 'manual_entry',
      inputQuantity: 20,
      inputUnit: 'lata',
      conversionFactor: 1,
      totalCost: 100,
    },
    'owner@mgw.test',
  );
  demoMutations.recordInventoryMovement(
    {
      productId: pGelo,
      movementType: 'manual_entry',
      inputQuantity: 15,
      inputUnit: 'unidade',
      conversionFactor: 1,
      totalCost: 30,
    },
    'owner@mgw.test',
  );

  return {
    pGin,
    pEnergetico,
    pGelo,
    fardo12Id,
    caixa24InativaId,
  };
}

test('Cigarros: carteira usa preço independente e mantém conversão de estoque', () => {
  const product: ProductRecord = {
    id: 'cig-1', ownerId: 'tenant-adega', name: 'Cigarro Marca X',
    category: 'Cigarros', unitPrice: 2, countsAsXSalada: false, active: true,
    saleUnit: 'unidade', packageType: 'individual', unitsPerPackage: 1,
    createdAtMs: 0, updatedAtMs: 0,
  };
  const conversion: InventoryPackagingConversionRecord = {
    id: 'pack-1', tenantId: 'tenant-adega', productId: 'cig-1',
    packageLabel: 'Carteira', packageType: 'pacote', factorToBase: 20,
    salePrice: 18, isDefaultPurchase: false, active: true,
    createdAtMs: 0, updatedAtMs: 0,
  };
  const options = buildAdegaProductSaleOptions(product, [conversion]);
  assert.equal(options.length, 2);
  assert.equal(options.find((option) => option.source === 'base')?.unitSalePrice, 2);
  assert.equal(options.find((option) => option.source === 'custom')?.unitSalePrice, 18);
  assert.equal(options.find((option) => option.source === 'custom')?.factorToBase, 20);
  const plan = calculateAdegaCartPlan({
    lines: [{
      lineKey: 'cigarette-line', kind: 'product', refId: product.id, quantity: 1,
      conversionSource: 'custom', packagingConversionId: conversion.id,
    }],
    products: [product], combos: [], balances: [{
      id: 'balance-cig-1', tenantId: 'tenant-adega', productId: product.id,
      availableQty: 20, reservedQty: 0, minStockQty: 0, averageUnitCost: 0,
      lastCostPrice: 0, allowNegativeStock: false, createdAtMs: 0, updatedAtMs: 0,
    }], packagingConversions: [conversion],
  });
  assert.equal(plan.valid, true);
  assert.equal(plan.resolvedLines[0].unitPrice, 18);
  assert.equal(plan.resolvedLines[0].baseQuantity, 20);
  assert.equal(plan.subtotalAmount, 18);
});

test('Cigarros: não oferece carteira sem preço independente configurado', () => {
  const product: ProductRecord = {
    id: 'cig-2', ownerId: 'tenant-adega', name: 'Cigarro Marca Y',
    category: 'Cigarros', unitPrice: 2, countsAsXSalada: false, active: true,
    saleUnit: 'unidade', packageType: 'individual', unitsPerPackage: 1,
    createdAtMs: 0, updatedAtMs: 0,
  };
  const conversion: InventoryPackagingConversionRecord = {
    id: 'pack-2', tenantId: 'tenant-adega', productId: 'cig-2',
    packageLabel: 'Carteira', packageType: 'pacote', factorToBase: 20,
    salePrice: null, isDefaultPurchase: false, active: true,
    createdAtMs: 0, updatedAtMs: 0,
  };
  const options = buildAdegaProductSaleOptions(product, [conversion]);
  assert.equal(options.length, 1);
  assert.equal(options[0].unitSalePrice, 2);
});

// ==================== CENÁRIOS 1, 2 & 3 — SEGMENTAÇÃO, UNIDADES E EMBALAGENS ====================

test('Cenário 1, 2 e 3: Lanchonete preservada; Adega vende por unidade e embalagem com conversão exata', async () => {
  await withDemoBrowserEnv(async () => {
    const lanchoneteCtx = makeCtx('lanchonete', 'owner');
    const adegaCtx = makeCtx('adega', 'owner');

    // Lanchonete NÃO pode invocar RPC Adega
    await assert.rejects(
      () =>
        createAdegaSale(lanchoneteCtx, {
          date: '2026-11-28',
          paymentMethod: 'Pix',
          note: '',
          items: [{ kind: 'product', refId: 'p1', quantity: 1 }],
        }),
      /exclusiva para estabelecimentos do segmento Adega/i,
    );

    // Lanchonete continua usando addSale normalmente sem alterar estoque
    demoMutations.setBusinessSegment('lanchonete');
    const lanchSale = await addSale(lanchoneteCtx, {
      date: '2026-11-28',
      quantity: 2,
      unitPrice: 25,
      paymentMethod: 'Pix',
      note: 'Balcão lanchonete',
      saleMode: 'individual',
      xSaladaCount: 2,
      combosCount: 0,
    });
    assert.equal(lanchSale.totalAmount, 50);
    assert.equal(getDemoSnapshot().inventory.movements.length, 0);

    // Adega setup
    const { pGin, pEnergetico, fardo12Id, caixa24InativaId } = seedAdegaFixture();
    const movCountInit = getDemoSnapshot().inventory.movements.length;

    // Opções comerciais devem incluir base + embalagem padrão do produto (6x) + Fardo 12x ativo (e ignorar inativa)
    const snap = getDemoSnapshot();
    const prodEne = snap.products.find((p) => p.id === pEnergetico)!;
    const options = buildAdegaProductSaleOptions(
      prodEne,
      snap.inventory.packagingConversions,
    );
    assert.equal(options.length, 3);
    assert.equal(options[0].factorToBase, 1);
    assert.equal(options[0].unitSalePrice, 10);
    assert.equal(options[1].source, 'product_package');
    assert.equal(options[1].factorToBase, 6);
    assert.equal(options[1].unitSalePrice, 60);
    assert.equal(options[2].packagingConversionId, fardo12Id);
    assert.equal(options[2].factorToBase, 12);
    assert.equal(options[2].unitSalePrice, 120);

    // Tentar vender embalagem inativa deve falhar
    await assert.rejects(
      () =>
        createAdegaSale(adegaCtx, {
          date: '2026-11-28',
          paymentMethod: 'Pix',
          note: '',
          items: [
            {
              kind: 'product',
              refId: pEnergetico,
              quantity: 1,
              conversionSource: 'custom',
              packagingConversionId: caixa24InativaId,
            },
          ],
          idempotencyKey: 'key_pkg_inativa_001',
        }),
      /inativa ou indisponível/i,
    );

    // Busca exata por código de barras
    const searchRes = searchAdegaCatalog('7891234567890', snap.products, snap.combos);
    assert.equal(searchRes.exactBarcodeProduct?.id, pGin);

    // Venda Adega com 1 garrafa Gin + 1 Fardo 12x Energético + 2 latas avulsas Energético -> baixa 1 Gin e 14 Energéticos
    const res = await createAdegaSale(adegaCtx, {
      date: '2026-11-28',
      paymentMethod: 'Cartão de crédito',
      discountAmount: 10,
      note: 'Venda unidades e fardo',
      items: [
        { kind: 'product', refId: pGin, quantity: 1, conversionSource: 'base' },
        {
          kind: 'product',
          refId: pEnergetico,
          quantity: 1,
          conversionSource: 'custom',
          packagingConversionId: fardo12Id,
        },
        { kind: 'product', refId: pEnergetico, quantity: 2, conversionSource: 'base' },
      ],
      idempotencyKey: 'key_adega_unit_pkg_001',
    });

    assert.equal(res.duplicate, false);
    assert.equal(res.sale.status, 'completed');
    assert.equal(res.sale.subtotalAmount, 260); // 120 + 120 + 20
    assert.equal(res.sale.discountAmount, 10);
    assert.equal(res.sale.totalAmount, 250);
    assert.equal(res.sale.stockDeducted, true);
    assert.equal(res.sale.items?.length, 3);
    assert.equal(res.sale.items?.[1].unitLabel, 'Fardo 12x');
    assert.equal(res.sale.items?.[1].conversionFactor, 12);
    assert.equal(res.sale.items?.[1].baseQuantity, 12);

    const after = getDemoSnapshot();
    assert.equal(after.inventory.balances.find((b) => b.productId === pGin)?.availableQty, 9);
    assert.equal(
      after.inventory.balances.find((b) => b.productId === pEnergetico)?.availableQty,
      6, // 20 - 12 - 2
    );
    const newMovs = after.inventory.movements.slice(
      0,
      after.inventory.movements.length - movCountInit,
    );
    assert.equal(newMovs.length, 3);
    assert.ok(newMovs.every((m) => m.movementType === 'sale_exit' && m.originId === res.sale.id));
  });
});

// ==================== CENÁRIOS 4, 5, 6 & 7 — COMBOS, SOMA COMBINADA, ALL-OR-NOTHING E NEGATIVO ====================

test('Cenários 4, 5, 6 e 7: Combos + avulso agregam demanda, bloqueiam atomicamente e respeitam allowNegativeStock', async () => {
  await withDemoBrowserEnv(async () => {
    const adegaOwnerCtx = makeCtx('adega', 'owner');
    const adegaStaffCtx = makeCtx('adega', 'staff');
    const { pGin, pEnergetico, pGelo } = seedAdegaFixture();

    const comboId = await saveAdegaComboWithComposition(adegaOwnerCtx, {
      name: 'Combo Tanqueray Noite',
      category: 'Combos de Gin',
      description: '1 Gin + 4 Energéticos + 2 Gelos',
      items: [],
      components: [
        { productId: pGin, quantity: 1, unitLabel: 'garrafa', conversionFactor: 1 },
        { productId: pEnergetico, quantity: 4, unitLabel: 'lata', conversionFactor: 1 },
        { productId: pGelo, quantity: 2, unitLabel: 'unidade', conversionFactor: 1 },
      ],
      salePrice: 155,
      estimatedCost: 99,
      active: true,
    });

    // Staff pode consultar disponibilidade no PDV e vender
    const snapBefore = getDemoSnapshot();
    const comboRec = snapBefore.combos.find((c) => c.id === comboId)!;
    const maxAvail = getComboMaxAvailableForAdega(
      comboRec,
      snapBefore.products,
      snapBefore.inventory.balances,
    );
    assert.equal(maxAvail.available, true);
    assert.equal(maxAvail.maxProducibleQty, 5); // 20 latas / 4 = 5

    const initialSalesCount = snapBefore.sales.length;

    // Venda combinada excedendo estoque somado de Energético:
    // 3 combos (12 latas) + 1 pacote 6x avulso (6 latas) + 4 latas avulsas = 22 latas > 20 disponíveis!
    // Mesmo Gin (10) e Gelo (15) tendo saldo suficiente, TUDO deve ser bloqueado sem baixar nada.
    await assert.rejects(
      () =>
        createAdegaSale(adegaStaffCtx, {
          date: '2026-11-28',
          paymentMethod: 'Pix',
          note: '',
          items: [
            { kind: 'combo', refId: comboId, quantity: 3 },
            { kind: 'product', refId: pEnergetico, quantity: 1, conversionSource: 'product_package' },
            { kind: 'product', refId: pEnergetico, quantity: 4, conversionSource: 'base' },
          ],
          idempotencyKey: 'key_combined_fail_001',
        }),
      /Estoque insuficiente.*Energético Red Bull/i,
    );

    const afterFail = getDemoSnapshot();
    assert.equal(afterFail.sales.length, initialSalesCount);
    assert.equal(afterFail.inventory.balances.find((b) => b.productId === pGin)?.availableQty, 10);
    assert.equal(
      afterFail.inventory.balances.find((b) => b.productId === pEnergetico)?.availableQty,
      20,
    );
    assert.equal(afterFail.inventory.balances.find((b) => b.productId === pGelo)?.availableQty, 15);
    assert.equal((afterFail.inventory.comboConsumptions ?? []).length, 0);

    // Venda combinada dentro do saldo: 1 Gin avulso + 2 Combos (2 Gin + 8 Energéticos + 4 Gelos) + 1 Pack 6x (6 Energéticos)
    // Total baixado: 3 Gin, 14 Energéticos, 4 Gelos
    const okSale = await createAdegaSale(adegaStaffCtx, {
      date: '2026-11-28',
      paymentMethod: 'Dinheiro',
      note: '',
      items: [
        { kind: 'product', refId: pGin, quantity: 1, conversionSource: 'base' },
        { kind: 'combo', refId: comboId, quantity: 2 },
        { kind: 'product', refId: pEnergetico, quantity: 1, conversionSource: 'product_package' },
      ],
      idempotencyKey: 'key_combined_ok_001',
    });

    assert.equal(okSale.sale.totalAmount, 120 + 310 + 60); // 490
    const afterOk = getDemoSnapshot();
    assert.equal(afterOk.inventory.balances.find((b) => b.productId === pGin)?.availableQty, 7);
    assert.equal(
      afterOk.inventory.balances.find((b) => b.productId === pEnergetico)?.availableQty,
      6,
    );
    assert.equal(afterOk.inventory.balances.find((b) => b.productId === pGelo)?.availableQty, 11);

    const consumptions = afterOk.inventory.comboConsumptions ?? [];
    assert.equal(consumptions.length, 1);
    assert.equal(consumptions[0].comboId, comboId);
    assert.equal(consumptions[0].comboQuantity, 2);
    assert.equal(consumptions[0].originId, okSale.sale.id);
    assert.equal(consumptions[0].totalCostSnapshot, 198); // 2 * (75 + 4*5 + 2*2)

    // Habilitar allowNegativeStock para Energético permite vender acima das 6 latas restantes
    demoMutations.upsertInventoryProductConfig(pEnergetico, 2, true);
    const negSale = await createAdegaSale(adegaOwnerCtx, {
      date: '2026-11-28',
      paymentMethod: 'Pix',
      note: '',
      items: [{ kind: 'product', refId: pEnergetico, quantity: 10, conversionSource: 'base' }],
      idempotencyKey: 'key_neg_allowed_001',
    });
    assert.equal(negSale.sale.totalAmount, 100);
    assert.equal(
      getDemoSnapshot().inventory.balances.find((b) => b.productId === pEnergetico)?.availableQty,
      -4,
    );
  });
});

// ==================== CENÁRIOS 8, 9, 10, 11 & 12 — IDEMPOTÊNCIA, REVERSÕES E IMUTABILIDADE ====================

test('Cenários 8, 9, 10, 11 e 12: idempotência, cancelamento, estorno, bloqueio de devolução duplicada e imutabilidade após edições', async () => {
  await withDemoBrowserEnv(async () => {
    const ownerCtx = makeCtx('adega', 'owner');
    const staffCtx = makeCtx('adega', 'staff');
    const { pGin, pEnergetico, pGelo, fardo12Id } = seedAdegaFixture();

    const comboId = await saveAdegaComboWithComposition(ownerCtx, {
      name: 'Combo Gelo & Red',
      category: 'Combos de Whisky',
      description: '1 Gin + 2 Energéticos + 1 Gelo',
      items: [],
      components: [
        { productId: pGin, quantity: 1, unitLabel: 'garrafa', conversionFactor: 1 },
        { productId: pEnergetico, quantity: 2, unitLabel: 'lata', conversionFactor: 1 },
        { productId: pGelo, quantity: 1, unitLabel: 'unidade', conversionFactor: 1 },
      ],
      salePrice: 140,
      estimatedCost: 87,
      active: true,
    });

    const idemKey = createAdegaSaleIdempotencyKey('adg_sale');
    const saleInput = {
      date: '2026-11-28',
      paymentMethod: 'Pix' as const,
      note: '',
      items: [
        { kind: 'combo' as const, refId: comboId, quantity: 1 },
        {
          kind: 'product' as const,
          refId: pEnergetico,
          quantity: 1,
          conversionSource: 'custom' as const,
          packagingConversionId: fardo12Id,
        },
      ],
      idempotencyKey: idemKey,
    };

    const salesCountBeforeIdem = getDemoSnapshot().sales.length;
    const first = await createAdegaSale(ownerCtx, saleInput);
    assert.equal(first.duplicate, false);

    // Replay idempotente: mesmo resultado, sem baixar novamente
    const replay = await createAdegaSale(ownerCtx, saleInput);
    assert.equal(replay.duplicate, true);
    assert.equal(replay.sale.id, first.sale.id);
    assert.equal(getDemoSnapshot().sales.length, salesCountBeforeIdem + 1);
    assert.equal(getDemoSnapshot().inventory.balances.find((b) => b.productId === pGin)?.availableQty, 9);
    assert.equal(
      getDemoSnapshot().inventory.balances.find((b) => b.productId === pEnergetico)?.availableQty,
      6, // 20 - 2 (combo) - 12 (fardo)
    );
    assert.equal(getDemoSnapshot().inventory.balances.find((b) => b.productId === pGelo)?.availableQty, 14);

    // Conflito de chave com payload divergente deve falhar
    await assert.rejects(
      () =>
        createAdegaSale(ownerCtx, {
          ...saleInput,
          discountAmount: 15,
        }),
      /dados diferentes/i,
    );

    // Staff NÃO pode cancelar ou estornar venda
    await assert.rejects(
      () =>
        reverseAdegaSale(staffCtx, {
          saleId: first.sale.id,
          action: 'cancelled',
          reason: 'Tentativa sem permissão',
        }),
      /proprietários, administradores ou gerentes/i,
    );

    // Cenário 12: Editar produto, editar composição do combo e desativar embalagem APÓS a venda
    demoMutations.updateProduct(pGin, {
      name: 'Gin Tanqueray Editado',
      category: 'Destilados',
      unitPrice: 199,
      costPrice: 120,
      saleUnit: 'garrafa',
      countsAsXSalada: false,
      active: true,
    });
    demoMutations.upsertInventoryPackagingConversion(
      {
        productId: pEnergetico,
        packageLabel: 'Fardo 12x Desativado',
        packageType: 'fardo',
        factorToBase: 24,
        isDefaultPurchase: false,
        active: false,
      },
      fardo12Id,
    );
    await saveAdegaComboWithComposition(ownerCtx, {
      name: 'Combo Gelo & Red v2',
      category: 'Combos de Whisky',
      description: 'Alterado após venda',
      items: [],
      components: [
        { productId: pGin, quantity: 3, unitLabel: 'garrafa', conversionFactor: 1 },
      ],
      salePrice: 390,
      estimatedCost: 360,
      active: true,
    }, comboId);

    // Snapshot histórico da venda continua imutável
    const historicalSale = getDemoSnapshot().sales.find((s) => s.id === first.sale.id)!;
    assert.equal(historicalSale.totalAmount, 260);
    assert.equal(historicalSale.items?.[0].name, 'Combo Gelo & Red');
    assert.equal(historicalSale.items?.[1].conversionFactor, 12);

    // Cancelar venda DEVE devolver exatamente 1 Gin, 14 Energéticos (2 do combo + 12 do fardo) e 1 Gelo — ignorando edições posteriores!
    const cancelled = await reverseAdegaSale(ownerCtx, {
      saleId: first.sale.id,
      action: 'cancelled',
      reason: 'Cliente cancelou antes da retirada',
    });
    assert.equal(cancelled.sale.status, 'cancelled');
    assert.equal(cancelled.sale.stockReturned, true);
    assert.equal(cancelled.sale.cancelledReason, 'Cliente cancelou antes da retirada');

    const afterCancel = getDemoSnapshot();
    assert.equal(afterCancel.sales.length, salesCountBeforeIdem + 1); // Registro preservado!
    assert.equal(afterCancel.inventory.balances.find((b) => b.productId === pGin)?.availableQty, 10);
    assert.equal(
      afterCancel.inventory.balances.find((b) => b.productId === pEnergetico)?.availableQty,
      20,
    );
    assert.equal(afterCancel.inventory.balances.find((b) => b.productId === pGelo)?.availableQty, 15);
    const returnMovs = afterCancel.inventory.movements.filter(
      (m) => m.movementType === 'sale_return' && m.originId === first.sale.id,
    );
    assert.equal(returnMovs.length, 4);
    assert.ok(returnMovs.every((m) => m.direction === 'in'));
    const energeticoReturnedSum = returnMovs
      .filter((m) => m.productId === pEnergetico)
      .reduce((acc, m) => acc + m.baseQuantity, 0);
    assert.equal(energeticoReturnedSum, 14);

    // Segunda tentativa de cancelar/estornar mesma venda NÃO devolve estoque novamente
    await assert.rejects(
      () =>
        reverseAdegaSale(ownerCtx, {
          saleId: first.sale.id,
          action: 'refunded',
          reason: 'Tentativa duplicada de estorno',
        }),
      /já foi cancelada ou estornada/i,
    );
    assert.equal(
      getDemoSnapshot().inventory.balances.find((b) => b.productId === pEnergetico)?.availableQty,
      20,
    );

    // Cenário 10: Estorno em nova venda válida
    const second = await createAdegaSale(ownerCtx, {
      date: '2026-11-28',
      paymentMethod: 'Pix',
      note: '',
      items: [{ kind: 'product', refId: pGelo, quantity: 5, conversionSource: 'base' }],
      idempotencyKey: 'key_for_refund_test_01',
    });
    assert.equal(getDemoSnapshot().inventory.balances.find((b) => b.productId === pGelo)?.availableQty, 10);

    const refunded = await reverseAdegaSale(ownerCtx, {
      saleId: second.sale.id,
      action: 'refunded',
      reason: 'Estorno via Pix realizado',
    });
    assert.equal(refunded.sale.status, 'refunded');
    assert.equal(refunded.sale.refundReason, 'Estorno via Pix realizado');
    assert.equal(getDemoSnapshot().inventory.balances.find((b) => b.productId === pGelo)?.availableQty, 15);
  });
});

// ==================== CENÁRIO 13 — PEDIDOS ONLINE MULTISSEGMENTO ====================

test('Cenário 13: Conclusão de pedido online deduz estoque apenas na Adega e suporta reversão sem afetar Lanchonetes', async () => {
  await withDemoBrowserEnv(async () => {
    const ownerCtx = makeCtx('adega', 'owner');
    const { pGin, pEnergetico } = seedAdegaFixture();

    const comboId = await saveAdegaComboWithComposition(ownerCtx, {
      name: 'Combo Online Tanqueray',
      category: 'Combos de Gin',
      description: '1 Gin + 2 Energéticos',
      items: [],
      components: [
        { productId: pGin, quantity: 1, unitLabel: 'garrafa', conversionFactor: 1 },
        { productId: pEnergetico, quantity: 2, unitLabel: 'lata', conversionFactor: 1 },
      ],
      salePrice: 145,
      estimatedCost: 85,
      active: true,
    });

    const createdOrder = await demoMutations.createPublicOrder({
      customerName: 'Lucas Adega',
      customerPhone: '11999998888',
      fulfillmentType: 'pickup',
      deliveryAddress: '',
      deliveryReference: '',
      paymentMethod: 'Pix',
      changeFor: null,
      customerNote: '',
      ageConfirmed: true,
      items: [
        { kind: 'combo', id: comboId, quantity: 2 },
        { kind: 'product', id: pEnergetico, quantity: 3 },
      ],
    });

    let snap = getDemoSnapshot();
    let order = snap.orders.find((o) => o.id === createdOrder.orderId)!;

    // Avança status até ready_for_pickup (ainda não deve baixar estoque)
    for (const nextSt of ['accepted', 'preparing', 'ready', 'ready_for_pickup'] as const) {
      await transitionOnlineOrderStatus(ownerCtx, order, nextSt);
      snap = getDemoSnapshot();
      order = snap.orders.find((o) => o.id === createdOrder.orderId)!;
    }
    assert.equal(snap.inventory.balances.find((b) => b.productId === pGin)?.availableQty, 10);

    // Ao concluir ('completed'), baixa 2 Gin e 7 Energéticos (4 dos combos + 3 avulsos)
    await transitionOnlineOrderStatus(ownerCtx, order, 'completed');
    snap = getDemoSnapshot();
    const completedOrder = snap.orders.find((o) => o.id === createdOrder.orderId)!;
    assert.ok(completedOrder.saleId);
    assert.equal(snap.inventory.balances.find((b) => b.productId === pGin)?.availableQty, 8);
    assert.equal(snap.inventory.balances.find((b) => b.productId === pEnergetico)?.availableQty, 13);

    // Cancelar/estornar a venda vinculada ao pedido devolve o estoque exato
    await reverseAdegaSale(ownerCtx, {
      saleId: completedOrder.saleId!,
      action: 'cancelled',
      reason: 'Pedido devolvido na retirada',
    });
    snap = getDemoSnapshot();
    assert.equal(snap.inventory.balances.find((b) => b.productId === pGin)?.availableQty, 10);
    assert.equal(snap.inventory.balances.find((b) => b.productId === pEnergetico)?.availableQty, 20);
  });
});

// ==================== CENÁRIO 14 — DESCONTOS, KPIs FINANCEIROS, MAPPERS, IMPRESSÃO E AUDITORIA SQL ====================

test('Cenário 14: Vendas canceladas/estornadas saem dos KPIs financeiros mas permanecem visíveis no histórico', () => {
  const sales: SaleRecord[] = [
    {
      id: 's1',
      ownerId: 'o1',
      date: '2026-11-28',
      quantity: 2,
      unitPrice: 120,
      subtotalAmount: 250,
      discountAmount: 10,
      totalAmount: 240,
      paymentMethod: 'Pix',
      note: 'Concluída com desconto',
      status: 'completed',
      stockDeducted: true,
      stockReturned: false,
      saleMode: 'individual',
      items: [
        {
          kind: 'product',
          refId: 'p1',
          name: 'Gin',
          quantity: 1,
          unitPrice: 120,
          lineTotal: 120,
          estimatedUnitCost: 75,
          xSaladasPerUnit: 0,
          unitLabel: 'Fardo 12x',
          conversionFactor: 12,
          baseQuantity: 12,
          components: [],
        },
        {
          kind: 'combo',
          refId: 'c1',
          name: 'Combo Gin',
          quantity: 1,
          unitPrice: 130,
          lineTotal: 130,
          estimatedUnitCost: 85,
          xSaladasPerUnit: 0,
          unitLabel: 'combo',
          conversionFactor: 1,
          baseQuantity: 1,
          components: [],
        },
      ],
      createdAtMs: 1000,
      updatedAtMs: 1000,
    },
    {
      id: 's2',
      ownerId: 'o1',
      date: '2026-11-28',
      quantity: 1,
      unitPrice: 500,
      subtotalAmount: 500,
      discountAmount: 0,
      totalAmount: 500,
      paymentMethod: 'Dinheiro',
      note: 'Cancelada',
      status: 'cancelled',
      stockDeducted: true,
      stockReturned: true,
      saleMode: 'individual',
      createdAtMs: 2000,
      updatedAtMs: 2500,
    },
    {
      id: 's3',
      ownerId: 'o1',
      date: '2026-11-28',
      quantity: 1,
      unitPrice: 300,
      subtotalAmount: 300,
      discountAmount: 0,
      totalAmount: 300,
      paymentMethod: 'Cartão de crédito',
      note: 'Estornada',
      status: 'refunded',
      stockDeducted: true,
      stockReturned: true,
      saleMode: 'individual',
      createdAtMs: 3000,
      updatedAtMs: 3500,
    },
  ];

  // Todos os agregadores financeiros ignoram cancelled e refunded
  const dash = computeDashboardMetrics(sales, [], '2026-11-28');
  assert.equal(dash.todayRevenue, 240);
  assert.equal(dash.todaySalesCount, 1);

  const fin = computeFinancialControl(sales, []);
  assert.equal(fin.totalRevenue, 240);
  assert.equal(fin.salesCount, 1);
  assert.equal(fin.netResult, 240);

  const rep = computeReportSummary(sales, [], 'last30', '2026-11-28');
  assert.equal(rep.totalRevenue, 240);
  assert.equal(rep.salesCount, 1);
  assert.equal(
    rep.paymentBreakdown.find((p) => p.paymentMethod === 'Dinheiro')?.amount ?? 0,
    0,
  );
  assert.equal(
    rep.paymentBreakdown.find((p) => p.paymentMethod === 'Pix')?.amount,
    240,
  );

  // SalesViewSummary exclui dos KPIs, mas mantém todas as 3 no histórico filtrado!
  const sv = computeSalesViewSummary(sales, 'last30', '2026-11-28');
  assert.equal(sv.totalRevenue, 240);
  assert.equal(sv.salesCount, 1);
  assert.equal(sv.filteredSales.length, 3);

  // Duplicidade ignora venda cancelada/estornada
  assert.equal(
    isLikelyDuplicateSale(
      sales,
      {
        date: '2026-11-28',
        quantity: 1,
        unitPrice: 500,
        paymentMethod: 'Dinheiro',
        note: 'Cancelada',
      },
      2500,
    ),
    false,
  );

  // Status badges & formatação & comprovante de impressão
  assert.equal(normalizeSaleStatus('CANCELLED'), 'cancelled');
  assert.equal(getSaleStatusBadgeSpec('refunded').label, 'Estornada');
  assert.match(formatSaleItemsSummary(sales[0]), /1x Gin \(Fardo 12x\)/);

  const printable = fromSaleRecord(sales[0], { storeName: 'Adega Teste' });
  assert.equal(printable.subtotalAmount, 250);
  assert.equal(printable.discountAmount, 10);
  assert.equal(printable.totalAmount, 240);
  assert.equal(printable.status, 'completed');

  // Cart plan valida desconto >= subtotal
  const prod: ProductRecord = {
    id: 'p1',
    ownerId: 'o1',
    name: 'Cerveja',
    category: 'Cervejas',
    unitPrice: 10,
    costPrice: 5,
    saleUnit: 'lata',
    countsAsXSalada: false,
    active: true,
    createdAtMs: 1,
    updatedAtMs: 1,
  };
  const invalidDiscountPlan = calculateAdegaCartPlan({
    lines: [{ lineKey: 'l1', kind: 'product', refId: 'p1', quantity: 2 }],
    products: [prod],
    combos: [],
    balances: [
      {
        id: 'b1',
        tenantId: 't1',
        productId: 'p1',
        availableQty: 10,
        reservedQty: 0,
        minStockQty: 0,
        averageUnitCost: 5,
        lastCostPrice: 5,
        allowNegativeStock: false,
        createdAtMs: 1,
        updatedAtMs: 1,
      },
    ],
    packagingConversions: [],
    discountAmount: 20,
  });
  assert.equal(invalidDiscountPlan.valid, false);
  assert.ok(invalidDiscountPlan.blockingErrors.some((e) => /menor que o subtotal/i.test(e)));
});

test('Mappers Supabase e verificações estáticas da migração SQL Etapa 6 e isolamento UI Lanchonete', () => {
  const mappedSale = mapSaleRow({
    id: 's-sql-1',
    tenant_id: 't-adega',
    owner_email: 'owner@adega.test',
    date: '2026-11-28',
    quantity: 12,
    unit_price: 10,
    subtotal_amount: 120,
    discount_amount: 10,
    total_amount: 110,
    payment_method: 'Pix',
    note: 'Teste mapper',
    sale_mode: 'product_only',
    status: 'cancelled',
    stock_deducted: true,
    stock_returned: true,
    cancelled_reason: 'Desistência',
    cancelled_by_email: 'owner@adega.test',
    items: [
      {
        kind: 'product',
        refId: 'p1',
        name: 'Cerveja',
        quantity: 1,
        unitPrice: 120,
        lineTotal: 120,
        unitLabel: 'Fardo 12x',
        conversionFactor: 12,
        packagingConversionId: 'pkg-1',
        baseQuantity: 12,
      },
    ],
    created_at: '2026-11-28T10:00:00.000Z',
    updated_at: '2026-11-28T11:00:00.000Z',
  });
  assert.equal(mappedSale.status, 'cancelled');
  assert.equal(mappedSale.subtotalAmount, 120);
  assert.equal(mappedSale.discountAmount, 10);
  assert.equal(mappedSale.stockDeducted, true);
  assert.equal(mappedSale.stockReturned, true);
  assert.equal(mappedSale.items?.[0].conversionFactor, 12);
  assert.equal(mappedSale.items?.[0].baseQuantity, 12);

  const mappedMov = mapInventoryMovementRow({
    id: 'm-1',
    tenant_id: 't-adega',
    product_id: 'p1',
    movement_type: 'sale_return',
    direction: 'in',
    input_quantity: 12,
    input_unit: 'lata',
    conversion_factor_used: 1,
    base_quantity: 12,
    previous_balance: 8,
    new_balance: 20,
    unit_cost: 5,
    total_cost: 60,
    previous_avg_cost: 5,
    new_avg_cost: 5,
    reason: 'Devolução cancelamento',
    notes: '',
    origin_type: 'return',
    origin_id: 's-sql-1',
    supplier_id: null,
    packaging_conversion_id: null,
    idempotency_key: 'ret_1',
    actor_user_id: 'u1',
    actor_email: 'owner@adega.test',
    created_at: '2026-11-28T11:00:00.000Z',
  });
  assert.equal(mappedMov.movementType, 'sale_return');
  assert.equal(mappedMov.direction, 'in');

  // Auditoria SQL Etapa 6
  const sql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/20261128120000_etapa6_adega_sales_integration.sql'),
    'utf8',
  );
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.sale_inventory_allocations/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.adega_create_sale/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.adega_reverse_sale/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.adega_get_pos_inventory_snapshot/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.transition_online_order_status/);
  assert.match(sql, /FOR UPDATE/);
  assert.match(sql, /is_adega_tenant/);
  assert.match(sql, /uq_sales_tenant_idempotency/);
  assert.match(sql, /trg_sales_prevent_adega_stocked_delete/);
  assert.match(sql, /'sale_exit'/);
  assert.match(sql, /'sale_return'/);
  assert.doesNotMatch(sql, /DROP POLICY .* ON public\.(sales|online_orders|products|combos)/i);

  // Confirma isolamento de UI Lanchonete em SaleModal e SalesView
  const saleModalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/SaleModal.tsx'),
    'utf8',
  );
  assert.match(saleModalSrc, /props\.businessSegment === 'adega'/);
  assert.match(saleModalSrc, /return <LanchoneteSaleModal \{\.\.\.props\} \/>/);

  const salesViewSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/SalesView.tsx'),
    'utf8',
  );
  assert.match(salesViewSrc, /const isAdega = businessSegment === 'adega'/);
  assert.match(salesViewSrc, /AdegaSaleReversalDialog/);
});
