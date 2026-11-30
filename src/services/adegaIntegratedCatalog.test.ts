import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdegaFirstSetupFlow } from '../components/adega/AdegaFirstSetupFlow';
import { ProductsCombosManager } from '../components/ProductsCombosManager';
import { EMPTY_INVENTORY_BUNDLE, buildInventoryOverviewSummary, buildProductInventoryRows } from '../utils/inventory';
import { computeAdegaAnalyticsBundle } from '../utils/adegaAnalytics';
import { buildAdegaProductSaleOptions } from '../utils/adegaSales';
import { computeCartSummary } from '../utils/onlineOrders';
import { buildPublicProductSaleOptions } from '../utils/menuPresentation';
import {
  createAdegaSale,
  createPublicOnlineOrder,
  fetchPublicDigitalMenu,
  reorderProductCategories,
  saveAdegaComboWithComposition,
  saveAdegaIntegratedProduct,
  saveDigitalMenuSettings,
  transitionOnlineOrderStatus,
  type DataExecutionContext,
} from './dataService';
import { demoMutations } from './demoSandbox';
import type {
  ComboRecord,
  ExpenseRecord,
  InventoryDataBundle,
  OnlineOrderRecord,
  ProductCategoryRecord,
  ProductRecord,
  SaleRecord,
  ShopSettings,
} from '../types/finance';
import { DEFAULT_SHOP_SETTINGS } from '../types/finance';

let activeTestStore: Map<string, string> | null = null;

function getDemoSnapshot(): {
  products: ProductRecord[];
  productCategories: ProductCategoryRecord[];
  combos: ComboRecord[];
  sales: SaleRecord[];
  expenses: ExpenseRecord[];
  orders: OnlineOrderRecord[];
  inventory: InventoryDataBundle;
} {
  const raw = activeTestStore?.get('mgw_demo_sandbox_state_v1');
  if (!raw) {
    return {
      products: [],
      productCategories: [],
      combos: [],
      sales: [],
      expenses: [],
      orders: [],
      inventory: { ...EMPTY_INVENTORY_BUNDLE },
    };
  }
  const parsed = JSON.parse(raw) as {
    products?: ProductRecord[];
    productCategories?: ProductCategoryRecord[];
    combos?: ComboRecord[];
    sales?: SaleRecord[];
    expenses?: ExpenseRecord[];
    orders?: OnlineOrderRecord[];
    inventory?: InventoryDataBundle;
  };
  return {
    products: parsed.products ?? [],
    productCategories: parsed.productCategories ?? [],
    combos: parsed.combos ?? [],
    sales: parsed.sales ?? [],
    expenses: parsed.expenses ?? [],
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
      uid: 'demo-owner',
      email: 'dono@adega.test',
      emailVerified: true,
    },
    tenant: {
      tenantId: 'demo-tenant',
      name: segment === 'adega' ? 'Adega Teste' : 'Lanchonete Teste',
      slug: segment === 'adega' ? 'adega-teste' : 'lanchonete-teste',
      role,
      isFounderAccount: false,
      billingExempt: false,
      subscriptionStatus: 'active',
      graceUntil: null,
      businessSegment: segment,
      status: 'active',
      accessAllowed: true,
      onboardingCompleted: true,
    } as DataExecutionContext['tenant'],
  };
}

function setupCleanAdegaEnv(): DataExecutionContext {
  demoMutations.setBusinessSegment('adega');
  const raw = activeTestStore?.get('mgw_demo_sandbox_state_v1');
  assert.ok(raw);
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  activeTestStore?.set(
    'mgw_demo_sandbox_state_v1',
    JSON.stringify({
      ...parsed,
      products: [],
      productCategories: [],
      combos: [],
      sales: [],
      expenses: [],
      orders: [],
      inventory: { ...EMPTY_INVENTORY_BUNDLE },
    }),
  );
  return makeCtx('adega');
}

test('SQL migration 20261130120000 defines track_stock, initial_stock, RPCs and multi-tenant checks', () => {
  const sql = fs.readFileSync(
    path.join(
      process.cwd(),
      'supabase/migrations/20261130120000_adega_integrated_product_inventory.sql',
    ),
    'utf8',
  );
  assert.match(sql, /track_stock\s+BOOLEAN\s+NOT\s+NULL\s+DEFAULT\s+true/i);
  assert.match(sql, /expiry_date\s+DATE/i);
  assert.match(sql, /'initial_stock'/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.adega_upsert_integrated_product/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.adega_reorder_product_categories/i);
  assert.match(sql, /p_track_stock/i);
});

test('First-time Adega onboarding renders only for empty Adega and stays hidden for Lanchonete', async () => {
  await withDemoBrowserEnv(() => {
    const setupHtml = renderToStaticMarkup(
      createElement(AdegaFirstSetupFlow, {
        onStartProduct: () => {},
        onDismiss: () => {},
      }),
    );
    assert.match(
      setupHtml,
      /Vamos montar sua adega\? Cadastre seus produtos e deixe o MGW organizar automaticamente seu cardápio e seu estoque\./,
    );
    assert.match(setupHtml, /Sair e continuar depois/);
    assert.match(setupHtml, /Destilados/);

    const adegaEmptyHtml = renderToStaticMarkup(
      createElement(ProductsCombosManager, {
        workspaceId: 'demo-tenant',
        businessSegment: 'adega',
        products: [],
        combos: [],
        defaultXSaladaPrice: 25,
        onCreateProduct: async () => '',
        onUpdateProduct: async () => {},
        onCreateCombo: async () => '',
        onUpdateCombo: async () => {},
        onSaveAdegaIntegratedProduct: async () => ({
          productId: 'p1',
          categoryId: 'c1',
          created: true,
          trackStock: true,
          initialStockApplied: 0,
          movementId: null,
        }),
        onSeedCatalog: async () => {},
      }),
    );
    assert.match(adegaEmptyHtml, /Vamos montar sua adega\?/);

    const lanchoneteHtml = renderToStaticMarkup(
      createElement(ProductsCombosManager, {
        workspaceId: 'demo-tenant',
        businessSegment: 'lanchonete',
        products: [],
        combos: [],
        defaultXSaladaPrice: 25,
        onCreateProduct: async () => '',
        onUpdateProduct: async () => {},
        onCreateCombo: async () => '',
        onUpdateCombo: async () => {},
        onSeedCatalog: async () => {},
      }),
    );
    assert.doesNotMatch(lanchoneteHtml, /Vamos montar sua adega\?/);
    assert.match(lanchoneteHtml, /Criar catálogo inicial/);
  });
});

test('Quick integrated product flow updates catalog, digital menu and initial_stock without fake expenses', async () => {
  await withDemoBrowserEnv(async () => {
    const ctx = setupCleanAdegaEnv();
    await saveDigitalMenuSettings(ctx, {
      storeName: 'Adega Teste',
      slug: 'adega-teste',
      isActive: true,
      isOpen: true,
      description: 'Bebidas geladas',
      phoneWhatsapp: '92999999999',
      address: 'Rua A, 100',
      openingHours: '18h - 02h',
      pixKey: '',
      deliveryFee: 5,
      minimumOrderAmount: 0,
      acceptsDelivery: true,
      acceptsPickup: true,
    });

    const result = await saveAdegaIntegratedProduct(ctx, {
      name: 'Gin Rocks',
      category: 'Destilados',
      unitPrice: 49.9,
      costPrice: 28.5,
      saleUnit: 'garrafa',
      active: true,
      trackStock: true,
      initialStock: 13,
      idempotencyKey: 'test_gin_rocks_1',
    });

    assert.equal(result.created, true);
    assert.equal(result.trackStock, true);
    assert.equal(result.initialStockApplied, 13);
    assert.ok(result.movementId);

    const snap = getDemoSnapshot();
    assert.equal(snap.products.length, 1);
    assert.equal(snap.products[0].name, 'Gin Rocks');
    assert.equal(snap.products[0].category, 'Destilados');
    assert.equal(snap.products[0].saleUnit, 'garrafa');
    assert.equal(snap.products[0].trackStock, true);

    assert.equal(snap.productCategories.length, 1);
    assert.equal(snap.productCategories[0].name, 'Destilados');
    assert.equal(snap.productCategories[0].active, true);

    const bal = snap.inventory.balances.find((b) => b.productId === result.productId);
    assert.ok(bal);
    assert.equal(bal.availableQty, 13);

    const initMov = snap.inventory.movements.find((m) => m.id === result.movementId);
    assert.ok(initMov);
    assert.equal(initMov.movementType, 'initial_stock');
    assert.equal(initMov.originType, 'initial_stock');
    assert.equal(initMov.baseQuantity, 13);
    assert.equal(initMov.newBalance, 13);

    // Crucial: zero fake expenses or purchase orders
    assert.equal(snap.expenses.length, 0);
    assert.equal(snap.inventory.purchaseOrders.length, 0);

    // Idempotent replay with same key must NOT duplicate stock or products
    const replay = await saveAdegaIntegratedProduct(ctx, {
      name: 'Gin Rocks',
      category: 'Destilados',
      unitPrice: 49.9,
      saleUnit: 'garrafa',
      active: true,
      trackStock: true,
      initialStock: 13,
      idempotencyKey: 'test_gin_rocks_1',
    });
    assert.equal(replay.productId, result.productId);
    const snapAfterReplay = getDemoSnapshot();
    assert.equal(snapAfterReplay.products.length, 1);
    assert.equal(
      snapAfterReplay.inventory.balances.find((b) => b.productId === result.productId)?.availableQty,
      13,
    );

    // Second consecutive save in same category ("Salvar e adicionar outro")
    const second = await saveAdegaIntegratedProduct(ctx, {
      name: 'Whisky Red Label',
      category: 'Destilados',
      unitPrice: 119.9,
      saleUnit: 'garrafa',
      active: true,
      trackStock: true,
      initialStock: 6,
      idempotencyKey: 'test_red_label_2',
    });
    assert.equal(second.created, true);

    const publicMenu = await fetchPublicDigitalMenu('adega-teste');
    assert.equal(publicMenu.found, true);
    assert.equal(publicMenu.categories?.length, 1);
    assert.equal(publicMenu.categories?.[0].name, 'Destilados');
    const publicGin = publicMenu.products.find((p) => p.id === result.productId);
    assert.ok(publicGin);
    assert.equal(publicGin.availableQty, 13);
    assert.equal(publicGin.trackStock, true);
  });
});

test('Cigarettes flow supports direct Carteira or Unidade + Carteira packaging price', async () => {
  await withDemoBrowserEnv(async () => {
    const ctx = setupCleanAdegaEnv();
    await saveDigitalMenuSettings(ctx, {
      storeName: 'Adega Teste',
      slug: 'adega-teste',
      isActive: true,
      isOpen: true,
      description: 'Bebidas',
      phoneWhatsapp: '92999999999',
      address: 'Rua A, 100',
      openingHours: '18h - 02h',
      pixKey: '',
      deliveryFee: 5,
      minimumOrderAmount: 0,
      acceptsDelivery: true,
      acceptsPickup: true,
    });

    // Mode 1: Direct Carteira
    const directPack = await saveAdegaIntegratedProduct(ctx, {
      name: 'Malboro Vermelho',
      category: 'Cigarros',
      unitPrice: 14,
      saleUnit: 'carteira',
      active: true,
      trackStock: true,
      initialStock: 10,
      idempotencyKey: 'cig_direct_1',
    });

    // Mode 2: Unidade + Carteira c/ 20 packaging option with custom salePrice
    const unitWithPack = await saveAdegaIntegratedProduct(ctx, {
      name: 'Rothmans Azul',
      category: 'Cigarros',
      unitPrice: 1.25,
      saleUnit: 'unidade',
      active: true,
      trackStock: true,
      initialStock: 40,
      packagingLabel: 'Carteira',
      packagingType: 'carteira',
      packagingFactor: 20,
      packagingSalePrice: 12,
      packagingIsDefaultPurchase: true,
      idempotencyKey: 'cig_unit_pack_1',
    });

    const snap = getDemoSnapshot();
    const rothmans = snap.products.find((p) => p.id === unitWithPack.productId);
    assert.ok(rothmans);

    const posOptions = buildAdegaProductSaleOptions(
      rothmans,
      snap.inventory.packagingConversions,
    );
    assert.equal(posOptions.length, 2);
    assert.equal(posOptions[0].unitSalePrice, 1.25);
    assert.equal(posOptions[1].unitLabel, 'Carteira');
    assert.equal(posOptions[1].factorToBase, 20);
    assert.equal(posOptions[1].unitSalePrice, 12);

    const menu = await fetchPublicDigitalMenu('adega-teste');
    const pubDirect = menu.products.find((p) => p.id === directPack.productId);
    const pubRothmans = menu.products.find((p) => p.id === unitWithPack.productId);
    assert.ok(pubDirect);
    assert.equal(pubDirect.saleUnit, 'carteira');
    assert.ok(pubRothmans);
    const menuOptions = buildPublicProductSaleOptions(pubRothmans);
    assert.equal(menuOptions.length, 2);
    assert.equal(menuOptions[1].unitLabel, 'Carteira');
    assert.equal(menuOptions[1].unitPrice, 12);
  });
});

test('Editing integrated product preserves inventory balance and never triggers initial_stock', async () => {
  await withDemoBrowserEnv(async () => {
    const ctx = setupCleanAdegaEnv();
    const created = await saveAdegaIntegratedProduct(ctx, {
      name: 'Heineken 330ml',
      category: 'Cervejas',
      unitPrice: 9.5,
      saleUnit: 'unidade',
      active: true,
      trackStock: true,
      initialStock: 24,
      idempotencyKey: 'edit_test_create',
    });

    // Simulate a sale reducing balance from 24 -> 20
    await createAdegaSale(ctx, {
      date: '2026-11-30',
      paymentMethod: 'Pix',
      note: '',
      items: [
        {
          kind: 'product',
          refId: created.productId,
          quantity: 4,
          conversionSource: 'base',
        },
      ],
    });

    const beforeEdit = getDemoSnapshot();
    assert.equal(
      beforeEdit.inventory.balances.find((b) => b.productId === created.productId)?.availableQty,
      20,
    );
    const movCountBefore = beforeEdit.inventory.movements.length;

    // Edit name, price, category — even if initialStock were accidentally passed, balance MUST stay 20
    const edited = await saveAdegaIntegratedProduct(ctx, {
      productId: created.productId,
      name: 'Heineken Long Neck 330ml',
      category: 'Cervejas Premium',
      unitPrice: 10.5,
      saleUnit: 'unidade',
      active: true,
      trackStock: true,
      initialStock: 999,
      minStockQty: 6,
      idempotencyKey: 'edit_test_update',
    });

    assert.equal(edited.created, false);
    assert.equal(edited.initialStockApplied, 0);
    assert.equal(edited.movementId, null);

    const afterEdit = getDemoSnapshot();
    const bal = afterEdit.inventory.balances.find((b) => b.productId === created.productId);
    assert.equal(bal?.availableQty, 20);
    assert.equal(bal?.minStockQty, 6);
    assert.equal(afterEdit.inventory.movements.length, movCountBefore);
    assert.equal(afterEdit.products[0].name, 'Heineken Long Neck 330ml');
    assert.equal(afterEdit.products[0].unitPrice, 10.5);
  });
});

test('Products with trackStock = false sell freely standalone and inside combos without stock deductions or alerts', async () => {
  await withDemoBrowserEnv(async () => {
    const ctx = setupCleanAdegaEnv();
    await saveDigitalMenuSettings(ctx, {
      storeName: 'Adega Teste',
      slug: 'adega-teste',
      isActive: true,
      isOpen: true,
      description: 'Bebidas',
      phoneWhatsapp: '92999999999',
      address: 'Rua A, 100',
      openingHours: '18h - 02h',
      pixKey: '',
      deliveryFee: 5,
      minimumOrderAmount: 0,
      acceptsDelivery: true,
      acceptsPickup: true,
    });

    const gin = await saveAdegaIntegratedProduct(ctx, {
      name: 'Gin Tanqueray',
      category: 'Destilados',
      unitPrice: 120,
      costPrice: 80,
      saleUnit: 'garrafa',
      active: true,
      trackStock: true,
      initialStock: 5,
      idempotencyKey: 'untracked_gin',
    });

    const gelinho = await saveAdegaIntegratedProduct(ctx, {
      name: 'Gelinho de Coco',
      category: 'Gelo & Carvão',
      unitPrice: 3,
      costPrice: 0.8,
      saleUnit: 'unidade',
      active: true,
      trackStock: false,
      initialStock: 50, // ignored when trackStock = false
      idempotencyKey: 'untracked_gelinho',
    });

    assert.equal(gelinho.trackStock, false);
    assert.equal(gelinho.initialStockApplied, 0);
    assert.equal(gelinho.movementId, null);

    const copos = await saveAdegaIntegratedProduct(ctx, {
      name: 'Copo Descartável 500ml',
      category: 'Conveniência',
      unitPrice: 1,
      costPrice: 0.25,
      saleUnit: 'unidade',
      active: true,
      trackStock: false,
      idempotencyKey: 'untracked_copo',
    });

    // Create a combo mixing tracked Gin + untracked Gelinho & Copos
    const comboId = await saveAdegaComboWithComposition(ctx, {
      name: 'Combo Gin + 8 Gelinhos + 3 Copos',
      description: '1 Gin + 8 gelinhos + 3 copos',
      category: 'Combos de Destilados',
      items: [
        { productId: gin.productId, productName: 'Gin Tanqueray', quantity: 1, countsAsXSalada: false },
        { productId: gelinho.productId, productName: 'Gelinho de Coco', quantity: 8, countsAsXSalada: false },
        { productId: copos.productId, productName: 'Copo Descartável 500ml', quantity: 3, countsAsXSalada: false },
      ],
      components: [
        {
          productId: gin.productId,
          quantity: 1,
          unitLabel: 'garrafa',
          conversionFactor: 1,
        },
        {
          productId: gelinho.productId,
          quantity: 8,
          unitLabel: 'unidade',
          conversionFactor: 1,
        },
        {
          productId: copos.productId,
          quantity: 3,
          unitLabel: 'unidade',
          conversionFactor: 1,
        },
      ],
      salePrice: 145,
      estimatedCost: 87.15,
      active: true,
    });

    // 1. Standalone sale of ONLY untracked product succeeds and sets stockDeducted = false
    const standaloneSale = await createAdegaSale(ctx, {
      date: '2026-11-30',
      paymentMethod: 'Dinheiro',
      note: '',
      items: [
        {
          kind: 'product',
          refId: gelinho.productId,
          quantity: 10,
          conversionSource: 'base',
        },
      ],
    });
    assert.equal(standaloneSale.sale.stockDeducted, false);

    // 2. Combo sale deducts ONLY tracked Gin (5 -> 4), zero movements for gelinho/copos
    const comboSale = await createAdegaSale(ctx, {
      date: '2026-11-30',
      paymentMethod: 'Pix',
      note: '',
      items: [
        {
          kind: 'combo',
          refId: comboId,
          quantity: 1,
        },
      ],
    });
    assert.equal(comboSale.sale.stockDeducted, true);

    const snapAfterPos = getDemoSnapshot();
    assert.equal(
      snapAfterPos.inventory.balances.find((b) => b.productId === gin.productId)?.availableQty,
      4,
    );
    assert.equal(
      snapAfterPos.inventory.movements.filter((m) => m.productId === gelinho.productId).length,
      0,
    );
    assert.equal(
      snapAfterPos.inventory.movements.filter((m) => m.productId === copos.productId).length,
      0,
    );

    // 3. Public Digital Menu exposes trackStock: false & cartSummary ignores stock limit for untracked items
    const publicMenu = await fetchPublicDigitalMenu('adega-teste');
    const pubGelinho = publicMenu.products.find((p) => p.id === gelinho.productId);
    const pubCombo = publicMenu.combos.find((c) => c.id === comboId);
    assert.equal(pubGelinho?.trackStock, false);
    assert.equal(pubCombo?.isAvailable, true);
    assert.equal(pubCombo?.maxAvailableQty, 4);

    const summary = computeCartSummary(
      [
        { kind: 'product', id: gelinho.productId, quantity: 99, note: '' },
        { kind: 'combo', id: comboId, quantity: 2, note: '' },
      ],
      publicMenu.products,
      publicMenu.combos,
      publicMenu.store ?? { deliveryFee: 5, minimumOrderAmount: 0 },
      'pickup',
    );
    assert.equal(summary.hasStockIssues, false);
    assert.equal(summary.productDemandById[gelinho.productId], undefined);
    assert.equal(summary.productDemandById[gin.productId], 2);

    // Online order completion succeeds and deducts only Gin (4 -> 3)
    const createdOrder = await createPublicOnlineOrder({
      slug: 'adega-teste',
      customerName: 'Cliente Teste',
      customerPhone: '92988887777',
      fulfillmentType: 'pickup',
      deliveryAddress: '',
      deliveryReference: '',
      paymentMethod: 'Pix',
      changeFor: null,
      customerNote: '',
      items: [{ kind: 'combo', id: comboId, quantity: 1 }],
      ageConfirmed: true,
    });
    for (const nextStatus of ['accepted', 'preparing', 'ready', 'ready_for_pickup', 'completed'] as const) {
      const currentOrder = getDemoSnapshot().orders.find((o) => o.id === createdOrder.orderId)!;
      await transitionOnlineOrderStatus(ctx, currentOrder, nextStatus);
    }

    const snapAfterOnline = getDemoSnapshot();
    assert.equal(
      snapAfterOnline.inventory.balances.find((b) => b.productId === gin.productId)?.availableQty,
      3,
    );
    assert.equal(
      snapAfterOnline.inventory.movements.filter((m) => m.productId === gelinho.productId).length,
      0,
    );

    // 4. Inventory Overview and Adega Analytics exclude untracked items from out_of_stock alerts
    const invRows = buildProductInventoryRows(
      snapAfterOnline.products,
      snapAfterOnline.inventory.balances,
    );
    const invOverview = buildInventoryOverviewSummary(invRows, snapAfterOnline.inventory);
    assert.equal(invOverview.totalTrackedProducts, 1);
    assert.equal(invOverview.outOfStockCount, 0);

    const analytics = computeAdegaAnalyticsBundle({
      establishmentName: 'Adega Teste',
      sales: snapAfterOnline.sales,
      expenses: [],
      products: snapAfterOnline.products,
      combos: snapAfterOnline.combos,
      inventory: snapAfterOnline.inventory,
      settings: { ownerId: 'demo-owner', ...DEFAULT_SHOP_SETTINGS } as ShopSettings,
    });
    assert.equal(analytics.outOfStockProducts.length, 0);
    assert.equal(analytics.stockProducts.length, 1);
  });
});

test('Category reordering updates sortOrder and Digital Menu category order', async () => {
  await withDemoBrowserEnv(async () => {
    const ctx = setupCleanAdegaEnv();
    await saveDigitalMenuSettings(ctx, {
      storeName: 'Adega Teste',
      slug: 'adega-teste',
      isActive: true,
      isOpen: true,
      description: 'Bebidas',
      phoneWhatsapp: '92999999999',
      address: 'Rua A, 100',
      openingHours: '18h - 02h',
      pixKey: '',
      deliveryFee: 5,
      minimumOrderAmount: 0,
      acceptsDelivery: true,
      acceptsPickup: true,
    });

    const catA = await saveAdegaIntegratedProduct(ctx, {
      name: 'Cerveja A',
      category: 'Cervejas',
      unitPrice: 8,
      saleUnit: 'unidade',
      active: true,
      trackStock: false,
      idempotencyKey: 'cat_order_1',
    });
    const catB = await saveAdegaIntegratedProduct(ctx, {
      name: 'Gin B',
      category: 'Destilados',
      unitPrice: 90,
      saleUnit: 'garrafa',
      active: true,
      trackStock: false,
      idempotencyKey: 'cat_order_2',
    });

    await reorderProductCategories(ctx, [catB.categoryId, catA.categoryId]);

    const menu = await fetchPublicDigitalMenu('adega-teste');
    assert.equal(menu.categories?.[0].name, 'Destilados');
    assert.equal(menu.categories?.[1].name, 'Cervejas');
  });
});

test('Lanchonete segment and viewer role are rejected by saveAdegaIntegratedProduct', async () => {
  await withDemoBrowserEnv(async () => {
    demoMutations.setBusinessSegment('lanchonete');
    const lanchoneteCtx = makeCtx('lanchonete', 'owner');
    await assert.rejects(
      () =>
        saveAdegaIntegratedProduct(lanchoneteCtx, {
          name: 'X-Salada',
          category: 'Lanche',
          unitPrice: 25,
          active: true,
          trackStock: true,
        }),
      /apenas para estabelecimentos do segmento Adega/i,
    );

    const staffCtx = makeCtx('adega', 'staff');
    await assert.rejects(
      () =>
        saveAdegaIntegratedProduct(staffCtx, {
          name: 'Gin',
          category: 'Destilados',
          unitPrice: 80,
          active: true,
          trackStock: true,
        }),
      /Permissão insuficiente/i,
    );
  });
});
