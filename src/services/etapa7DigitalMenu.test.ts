import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PublicMenuView } from '../components/PublicMenuView';
import { mapPublicDigitalMenuRpcResponse } from './supabaseMappers';
import {
  buildAgeConfirmedStorageKey,
  buildCartLineKey,
  buildPublicProductSaleOptions,
  computeComboSavings,
  formatProductVolumeBadge,
  getAdegaProductStockPresentation,
  groupProductsByCategory,
  matchesAdegaComboSearch,
  matchesAdegaProductSearch,
  parseStoredCart,
  serializeStoredCart,
} from '../utils/menuPresentation';
import {
  computeCartSummary,
  validateCheckoutPayload,
} from '../utils/onlineOrders';
import {
  buildPrintableOrderDocument,
  formatOnlineOrderItemsForPrint,
  fromOnlineOrderRecord,
  fromPublicTrackingRecord,
} from '../utils/orderPrint';
import { resolvePublicStoreSegmentConfig } from './segmentEngine';
import {
  addProduct,
  createPublicOnlineOrder,
  fetchPublicDigitalMenu,
  fetchPublicOrderByToken,
  saveDigitalMenuSettings,
  transitionOnlineOrderStatus,
  type DataExecutionContext,
} from './dataService';
import { demoMutations } from './demoSandbox';
import { EMPTY_INVENTORY_BUNDLE } from '../utils/inventory';
import type {
  DigitalMenuSettingsInput,
  InventoryDataBundle,
  OnlineOrderRecord,
  PublicCatalogCombo,
  PublicCatalogProduct,
  PublicDigitalMenuPayload,
  PublicOrderTrackingRecord,
} from '../types/finance';

let activeTestStore: Map<string, string> | null = null;

function getDemoSnapshot(): {
  inventory: InventoryDataBundle;
  orders: OnlineOrderRecord[];
} {
  const raw = activeTestStore?.get('mgw_demo_sandbox_state_v1');
  if (!raw) return { inventory: { ...EMPTY_INVENTORY_BUNDLE }, orders: [] };
  const parsed = JSON.parse(raw) as {
    inventory?: InventoryDataBundle;
    orders?: OnlineOrderRecord[];
  };
  return {
    inventory: { ...EMPTY_INVENTORY_BUNDLE, ...(parsed.inventory ?? {}) },
    orders: parsed.orders ?? [],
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
  tenantSlug: string,
): DataExecutionContext {
  return {
    user: {
      uid: 'u-owner',
      email: 'owner@mgw.test',
      emailVerified: true,
    },
    tenant: {
      tenantId: `tenant-${segment}`,
      slug: tenantSlug,
      name: segment === 'adega' ? 'Adega Central' : 'MGW Lanches',
      role: 'owner',
      isFounderAccount: false,
      billingExempt: true,
      subscriptionStatus: 'authorized',
      graceUntil: null,
      businessSegment: segment,
      accessAllowed: true,
      onboardingCompleted: true,
    },
  };
}

function createBaseStoreSettings(
  overrides: Partial<DigitalMenuSettingsInput> = {},
): DigitalMenuSettingsInput {
  return {
    slug: 'adega-central',
    isActive: true,
    isOpen: true,
    storeName: 'Adega Central',
    description: 'Bebidas geladas, destilados e combos.',
    phoneWhatsapp: '92999991111',
    address: 'Av. Brasil, 200',
    openingHours: '10h às 02h',
    pixKey: 'adega@pix.com.br',
    deliveryFee: 8,
    minimumOrderAmount: 20,
    acceptsDelivery: true,
    acceptsPickup: true,
    logoUrl: '',
    logoPath: '',
    bannerUrl: '',
    bannerPath: '',
    ...overrides,
  };
}

function makeAdegaFixture(): PublicDigitalMenuPayload {
  const products: PublicCatalogProduct[] = [
    {
      id: 'prod-heineken',
      name: 'Heineken Long Neck',
      category: 'Cervejas',
      unitPrice: 8.5,
      countsAsXSalada: false,
      description: 'Cerveja pilsen importada bem gelada',
      brand: 'Heineken',
      volumeValue: 330,
      volumeUnit: 'ml',
      saleUnit: 'unidade',
      packageType: 'fardo',
      unitsPerPackage: 6,
      barcode: '7891234567890',
      availableQty: 20,
      allowNegativeStock: false,
      packagingOptions: [
        {
          id: 'pkg-caixa-12',
          packageLabel: 'Caixa c/ 12',
          packageType: 'caixa',
          factorToBase: 12,
          active: true,
        },
        {
          id: 'pkg-inativa',
          packageLabel: 'Caixa c/ 24',
          packageType: 'caixa',
          factorToBase: 24,
          active: false,
        },
      ],
    },
    {
      id: 'prod-gin',
      name: 'Gin Tanqueray London Dry',
      category: 'Destilados',
      unitPrice: 120,
      countsAsXSalada: false,
      brand: 'Tanqueray',
      volumeValue: 750,
      volumeUnit: 'ml',
      saleUnit: 'garrafa',
      availableQty: 4,
      allowNegativeStock: false,
    },
    {
      id: 'prod-gelo',
      name: 'Gelo de Coco Saborizado',
      category: 'Gelo e Carvão',
      unitPrice: 5,
      countsAsXSalada: false,
      brand: 'CocoGel',
      volumeValue: 200,
      volumeUnit: 'g',
      saleUnit: 'unidade',
      availableQty: 0,
      allowNegativeStock: true,
    },
    {
      id: 'prod-vodka-zero',
      name: 'Vodka Grey Goose',
      category: 'Destilados',
      unitPrice: 220,
      countsAsXSalada: false,
      brand: 'Grey Goose',
      volumeValue: 750,
      volumeUnit: 'ml',
      saleUnit: 'garrafa',
      availableQty: 0,
      allowNegativeStock: false,
    },
  ];

  const combos: PublicCatalogCombo[] = [
    {
      id: 'combo-gin-festa',
      name: 'Combo Gin Tanqueray 1',
      description: 'Combo completo para esquenta',
      salePrice: 110,
      category: 'Combos',
      isAvailable: true,
      maxAvailableQty: 4,
      items: [
        {
          productId: 'prod-gin',
          productName: 'Gin Tanqueray London Dry',
          quantity: 1,
          countsAsXSalada: false,
        },
      ],
      components: [
        {
          productId: 'prod-gin',
          productName: 'Gin Tanqueray London Dry',
          quantity: 1,
          unitLabel: 'garrafa',
          conversionFactor: 1,
          baseQuantity: 1,
        },
      ],
    },
    {
      id: 'combo-esgotado',
      name: 'Combo Vodka VIP',
      description: 'Edição limitada',
      salePrice: 199,
      category: 'Combos',
      isAvailable: false,
      maxAvailableQty: 0,
      items: [
        {
          productId: 'prod-vodka-zero',
          productName: 'Vodka Grey Goose',
          quantity: 1,
          countsAsXSalada: false,
        },
      ],
      components: [
        {
          productId: 'prod-vodka-zero',
          productName: 'Vodka Grey Goose',
          quantity: 1,
          unitLabel: 'garrafa',
          conversionFactor: 1,
          baseQuantity: 1,
        },
      ],
    },
  ];

  return {
    found: true,
    store: {
      ...createBaseStoreSettings(),
      businessSegment: 'adega',
    },
    categories: [
      { id: 'cat-2', name: 'Destilados', sortOrder: 1, active: true },
      { id: 'cat-1', name: 'Cervejas', sortOrder: 2, active: true },
      { id: 'cat-3', name: 'Gelo e Carvão', sortOrder: 3, active: true },
    ],
    products,
    combos,
    deliveryRegions: [],
    deliveryPricing: null,
  };
}

test('Etapa 7 Cenario 1 & 2: adaptacao automatica por segmento e preservacao integral de Lanchonete', () => {
  const adegaPayload = makeAdegaFixture();
  assert.equal(resolvePublicStoreSegmentConfig(adegaPayload.store).id, 'adega');

  const adegaHtml = renderToStaticMarkup(
    createElement(PublicMenuView, {
      slug: 'adega-central',
      onOrderCreated: () => {},
      initialPayload: adegaPayload,
      initialActiveOrders: [],
    }),
  );

  assert.ok(adegaHtml.includes('data-store-segment="adega"'));
  assert.ok(adegaHtml.includes('Venda proibida a menores de 18 anos'));
  assert.ok(adegaHtml.includes('Combos da Adega'));
  assert.ok(!adegaHtml.includes('X-Salada'));

  const lanchonetePayload: PublicDigitalMenuPayload = mapPublicDigitalMenuRpcResponse({
    found: true,
    store: {
      slug: 'mgw_lanches',
      isActive: true,
      isOpen: true,
      storeName: 'MGW Lanches',
      description: 'X-Salada artesanal.',
      deliveryFee: 5,
      minimumOrderAmount: 15,
      acceptsDelivery: true,
      acceptsPickup: true,
    },
    products: [
      { id: 'p-x', name: 'X-Salada Duplo', category: 'Lanche', unitPrice: 18, countsAsXSalada: true },
      { id: 'p-refri', name: 'Coca-Cola 350ml', category: 'Bebida', unitPrice: 6, countsAsXSalada: false },
    ],
    combos: [
      {
        id: 'c-1',
        name: 'Combo 2 X-Salada',
        description: 'Acompanha refrigerante',
        salePrice: 36,
        items: [{ productId: 'p-x', productName: 'X-Salada Duplo', quantity: 2, countsAsXSalada: true }],
      },
    ],
  });

  assert.equal(resolvePublicStoreSegmentConfig(lanchonetePayload.store).id, 'lanchonete');
  const lanchoneteHtml = renderToStaticMarkup(
    createElement(PublicMenuView, {
      slug: 'mgw_lanches',
      onOrderCreated: () => {},
      initialPayload: lanchonetePayload,
      initialActiveOrders: [],
    }),
  );
  assert.ok(lanchoneteHtml.includes('data-store-segment="lanchonete"'));
  assert.ok(lanchoneteHtml.includes('Bebidas Geladas'));
  assert.ok(lanchoneteHtml.includes('Combos Especiais'));
  assert.ok(!lanchoneteHtml.includes('Venda proibida a menores de 18 anos'));
});

test('Etapa 7 Cenario 3: ordenacao de categorias por sort_order e agrupamento na adega', () => {
  const payload = makeAdegaFixture();
  const ordered = groupProductsByCategory(
    payload.products,
    payload.categories?.map((c) => c.name),
  );

  assert.deepEqual(
    ordered.map((g) => g.category),
    ['Destilados', 'Cervejas', 'Gelo e Carvão'],
  );

  const html = renderToStaticMarkup(
    createElement(PublicMenuView, {
      slug: 'adega-central',
      onOrderCreated: () => {},
      initialPayload: payload,
      initialActiveOrders: [],
    }),
  );
  const posDestilados = html.indexOf('id="public-cat-Destilados"');
  const posCervejas = html.indexOf('id="public-cat-Cervejas"');
  const posGelo = html.indexOf('id="public-cat-Gelo e Carvão"');
  assert.ok(posDestilados > 0 && posCervejas > posDestilados && posGelo > posCervejas);
});

test('Etapa 7 Cenario 4 & 5: opcoes de venda por embalagem, preco escalonado e linhas independentes no carrinho', () => {
  const payload = makeAdegaFixture();
  const heineken = payload.products[0];
  const options = buildPublicProductSaleOptions(heineken);

  assert.equal(options.length, 3); // base, product_package (Fardo c/ 6), custom active (Caixa c/ 12); ignora inativa
  assert.deepEqual(
    options.map((o) => [o.unitLabel, o.factorToBase, o.unitPrice]),
    [
      ['unidade', 1, 8.5],
      ['Fardo c/ 6', 6, 51],
      ['Caixa c/ 12', 12, 102],
    ],
  );

  const rawCart = [
    { kind: 'product' as const, id: heineken.id, quantity: 2, conversionSource: 'base' as const },
    {
      kind: 'product' as const,
      id: heineken.id,
      quantity: 1,
      conversionSource: 'custom' as const,
      packagingConversionId: 'pkg-caixa-12',
    },
  ];
  assert.notEqual(buildCartLineKey(rawCart[0]), buildCartLineKey(rawCart[1]));

  const serialized = serializeStoredCart(rawCart);
  const parsed = parseStoredCart(serialized);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[1].conversionSource, 'custom');
  assert.equal(parsed[1].packagingConversionId, 'pkg-caixa-12');

  const summary = computeCartSummary(
    parsed,
    payload.products,
    payload.combos,
    payload.store!,
    'pickup',
  );
  assert.equal(summary.lines.length, 2);
  assert.equal(summary.subtotal, 119); // 2 * 8.50 + 1 * 102
  assert.equal(summary.productDemandById[heineken.id], 14); // 2 + 12 = 14 <= 20
  assert.equal(summary.hasStockIssues, false);
});

test('Etapa 7 Cenario 6: estoque agregado unidade + embalagem + combo e respeito a allowNegativeStock', () => {
  const payload = makeAdegaFixture();
  const heineken = payload.products[0]; // availableQty = 20

  // 1x Caixa c/ 12 (12) + 2x Fardo c/ 6 (12) = 24 > 20
  const overCart = [
    {
      kind: 'product' as const,
      id: heineken.id,
      quantity: 1,
      conversionSource: 'custom' as const,
      packagingConversionId: 'pkg-caixa-12',
    },
    {
      kind: 'product' as const,
      id: heineken.id,
      quantity: 2,
      conversionSource: 'product_package' as const,
    },
  ];
  const overSummary = computeCartSummary(
    overCart,
    payload.products,
    payload.combos,
    payload.store!,
    'pickup',
  );
  assert.equal(overSummary.hasStockIssues, true);
  assert.equal(overSummary.productDemandById[heineken.id], 24);
  assert.ok(overSummary.lines.every((l) => l.stockExceedsAvailable));

  // Produto com allowNegativeStock = true e saldo 0 permanece disponível
  const gelo = payload.products[2];
  const geloPresentation = getAdegaProductStockPresentation(gelo, 0);
  assert.equal(geloPresentation.status, 'available');

  const negativeSummary = computeCartSummary(
    [{ kind: 'product', id: gelo.id, quantity: 5 }],
    payload.products,
    payload.combos,
    payload.store!,
    'pickup',
  );
  assert.equal(negativeSummary.hasStockIssues, false);
});

test('Etapa 7 Cenario 7 & 8: economia de combos, indisponibilidade, busca por marca/EAN/volume/componentes', () => {
  const payload = makeAdegaFixture();
  const savings = computeComboSavings(payload.combos[0], payload.products);
  assert.ok(savings);
  assert.equal(savings.standaloneTotal, 120);
  assert.equal(savings.savingsAmount, 10);
  assert.equal(savings.savingsPercent, 8);

  const html = renderToStaticMarkup(
    createElement(PublicMenuView, {
      slug: 'adega-central',
      onOrderCreated: () => {},
      initialPayload: payload,
      initialActiveOrders: [],
    }),
  );
  assert.ok(html.includes('Economia de'));
  assert.ok(html.includes('Indisponível no estoque'));
  assert.ok(html.includes('Últimos 4 combos disponíveis'));

  assert.equal(formatProductVolumeBadge(payload.products[0]), '330 ml');
  assert.equal(matchesAdegaProductSearch(payload.products[0], '7891234567890'), true);
  assert.equal(matchesAdegaProductSearch(payload.products[0], 'Tanqueray'), false);
  assert.equal(matchesAdegaProductSearch(payload.products[1], 'Tanqueray'), true);
  assert.equal(matchesAdegaProductSearch(payload.products[0], '330 ml'), true);
  assert.equal(matchesAdegaComboSearch(payload.combos[0], 'Tanqueray'), true);
});

test('Etapa 7 Cenario 9: validacao de maioridade +18 obrigatoria para Adega e dispensada para Lanchonete', () => {
  const payload = makeAdegaFixture();
  const summary = computeCartSummary(
    [{ kind: 'product', id: payload.products[1].id, quantity: 1 }],
    payload.products,
    payload.combos,
    payload.store!,
    'pickup',
  );

  assert.equal(buildAgeConfirmedStorageKey('adega-central'), 'mgw_adega_age_verified_adega-central');

  const blockedAdega = validateCheckoutPayload(
    {
      slug: 'adega-central',
      customerName: 'Carlos Silva',
      customerPhone: '92999998888',
      fulfillmentType: 'pickup',
      deliveryAddress: '',
      deliveryReference: '',
      paymentMethod: 'Pix',
      changeFor: null,
      customerNote: '',
      ageConfirmed: false,
    },
    summary,
    payload.store!,
    null,
    { businessSegment: 'adega' },
  );
  assert.equal(blockedAdega.valid, false);
  assert.ok(blockedAdega.error?.includes('18 anos'));

  const allowedAdega = validateCheckoutPayload(
    {
      slug: 'adega-central',
      customerName: 'Carlos Silva',
      customerPhone: '92999998888',
      fulfillmentType: 'pickup',
      deliveryAddress: '',
      deliveryReference: '',
      paymentMethod: 'Pix',
      changeFor: null,
      customerNote: '',
      ageConfirmed: true,
    },
    summary,
    payload.store!,
    null,
    { businessSegment: 'adega' },
  );
  assert.equal(allowedAdega.valid, true);

  const allowedLanchonete = validateCheckoutPayload(
    {
      slug: 'mgw_lanches',
      customerName: 'Ana Paula',
      customerPhone: '92999997777',
      fulfillmentType: 'pickup',
      deliveryAddress: '',
      deliveryReference: '',
      paymentMethod: 'Pix',
      changeFor: null,
      customerNote: '',
    },
    summary,
    payload.store!,
    null,
    { businessSegment: 'lanchonete' },
  );
  assert.equal(allowedLanchonete.valid, true);
});

test('Etapa 7 Cenario 10: ciclo completo no demoSandbox (pedido online -> estoque -> Central/Impressao/Tracking)', async () => {
  await withDemoBrowserEnv(async () => {
    const slug = 'adega-e2e-7';
    const ctx = makeCtx('adega', slug);
    demoMutations.setBusinessSegment('adega');

    await saveDigitalMenuSettings(
      ctx,
      createBaseStoreSettings({ slug, isActive: true, isOpen: true }),
    );

    const savedProdId = await addProduct(
      ctx,
      {
        name: 'Brahma Duplo Malte',
        category: 'Cervejas',
        unitPrice: 5.5,
        countsAsXSalada: false,
        active: true,
        saleUnit: 'lata',
        packageType: 'fardo',
        unitsPerPackage: 12,
        brand: 'Brahma',
        volumeValue: 350,
        volumeUnit: 'ml',
      },
    );

    demoMutations.recordInventoryMovement(
      {
        productId: savedProdId,
        movementType: 'manual_entry',
        inputQuantity: 30,
        totalCost: 105,
        notes: 'Estoque inicial teste Etapa 7',
        idempotencyKey: 'init_etapa7_brahma',
      },
      'owner@mgw.test',
    );

    const publicMenu = await fetchPublicDigitalMenu(slug);
    assert.equal(publicMenu.found, true);
    assert.equal(publicMenu.store?.businessSegment, 'adega');

    const created = await createPublicOnlineOrder({
      slug,
      customerName: 'Roberto Almeida',
      customerPhone: '92991234567',
      fulfillmentType: 'pickup',
      deliveryAddress: '',
      deliveryReference: '',
      paymentMethod: 'Pix',
      changeFor: null,
      customerNote: '',
      idempotencyKey: 'idem_etapa7_001',
      ageConfirmed: true,
      items: [
        {
          kind: 'product',
          id: savedProdId,
          quantity: 2,
          conversionSource: 'product_package',
        },
      ],
    });

    assert.equal(created.totalAmount, 132); // 2 * (12 * 5.50)

    // Replay idempotente retorna o mesmo pedido sem duplicar
    const replay = await createPublicOnlineOrder({
      slug,
      customerName: 'Roberto Almeida',
      customerPhone: '92991234567',
      fulfillmentType: 'pickup',
      deliveryAddress: '',
      deliveryReference: '',
      paymentMethod: 'Pix',
      changeFor: null,
      customerNote: '',
      idempotencyKey: 'idem_etapa7_001',
      ageConfirmed: true,
      items: [
        {
          kind: 'product',
          id: savedProdId,
          quantity: 2,
          conversionSource: 'product_package',
        },
      ],
    });
    assert.equal(replay.duplicate, true);
    assert.equal(replay.orderId, created.orderId);

    const tracked = await fetchPublicOrderByToken(created.trackingToken);
    assert.ok(tracked);
    assert.equal(tracked.items[0].conversionFactor, 12);
    assert.equal(tracked.items[0].baseQuantity, 24);
    assert.equal(tracked.items[0].unitLabel, 'Fardo c/ 12');

    // Impressão preserva rótulo de embalagem
    const printItems = formatOnlineOrderItemsForPrint(tracked.items);
    assert.equal(printItems[0].itemName, 'Brahma Duplo Malte (Fardo c/ 12)');
    const printableDoc = buildPrintableOrderDocument(
      fromPublicTrackingRecord(tracked),
      'complete',
    );
    assert.equal(printableDoc.lines[0].name, 'Brahma Duplo Malte (Fardo c/ 12)');

    // Transiciona pedido até conclusão e verifica dedução exata (30 - 24 = 6)
    const createdOrder = getDemoSnapshot().orders.find((o) => o.id === created.orderId);
    assert.ok(createdOrder);
    await transitionOnlineOrderStatus(ctx, createdOrder, 'accepted');
    await transitionOnlineOrderStatus(ctx, createdOrder, 'preparing');
    await transitionOnlineOrderStatus(ctx, createdOrder, 'ready');
    await transitionOnlineOrderStatus(ctx, createdOrder, 'ready_for_pickup');
    await transitionOnlineOrderStatus(ctx, createdOrder, 'completed');

    const snapshotAfter = getDemoSnapshot();
    const balance = snapshotAfter.inventory.balances.find((b) => b.productId === savedProdId);
    assert.ok(balance);
    assert.equal(balance.availableQty, 6);

    const completedOrder = snapshotAfter.orders.find((o) => o.id === created.orderId);
    assert.ok(completedOrder);
    const orderDoc = buildPrintableOrderDocument(
      fromOnlineOrderRecord(completedOrder, { storeName: 'Adega Central' }),
      'complete',
    );
    assert.equal(orderDoc.lines[0].name, 'Brahma Duplo Malte (Fardo c/ 12)');
  });
});

test('Etapa 7 Cenario 11 & 12: migracao SQL e PWA independente do Cardapio Digital', () => {
  const migrationPath = path.resolve(
    process.cwd(),
    'supabase/migrations/20261129070000_etapa7_adega_digital_menu.sql',
  );
  const sql = fs.readFileSync(migrationPath, 'utf8');

  assert.ok(sql.includes('DROP FUNCTION IF EXISTS public.create_public_online_order('));
  assert.ok(sql.includes('p_age_confirmed'));
  assert.ok(sql.includes('p_idempotency_key'));
  assert.ok(sql.includes('allow_negative_stock'));
  assert.ok(sql.includes('FOR UPDATE'));
  assert.ok(sql.includes('transition_online_order_status'));
  assert.ok(!sql.includes("'tokenHash'"));

  const manifestPath = path.resolve(
    process.cwd(),
    'public/manifest-cardapio.webmanifest',
  );
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    name: string;
    start_url: string;
    scope: string;
    icons: Array<{ src: string }>;
  };
  assert.equal(manifest.name, 'MGW Cardápio Digital');
  assert.equal(manifest.start_url, '/cardapio/');
  assert.equal(manifest.scope, '/cardapio/');
  assert.ok(fs.existsSync(path.resolve(process.cwd(), 'public/cardapio-192x192.png')));
  assert.ok(fs.existsSync(path.resolve(process.cwd(), 'public/cardapio-512x512.png')));
  assert.ok(fs.existsSync(path.resolve(process.cwd(), 'public/apple-touch-icon-cardapio.png')));

  const trackingMock: PublicOrderTrackingRecord = {
    orderId: 'o1',
    orderNumber: 7,
    orderCode: 'ADEGA-007',
    status: 'received',
    fulfillmentType: 'pickup',
    customerName: 'Cliente',
    deliveryAddress: '',
    deliveryReference: '',
    paymentMethod: 'Pix',
    changeFor: null,
    customerNote: '',
    subtotalAmount: 102,
    deliveryFee: 0,
    totalAmount: 102,
    rejectionReason: '',
    storeName: 'Adega Central',
    storeSlug: 'adega-central',
    storeWhatsapp: '',
    storeAddress: '',
    storePixKey: '',
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
    statusHistory: [],
    items: [
      {
        id: 'oi-1',
        itemKind: 'product',
        refId: 'p1',
        itemName: 'Heineken Long Neck',
        quantity: 1,
        unitPrice: 102,
        lineTotal: 102,
        itemNote: '',
        unitLabel: 'Caixa c/ 12',
        conversionFactor: 12,
        baseQuantity: 12,
        selectedAddons: [],
      },
    ],
  };
  assert.equal(
    formatOnlineOrderItemsForPrint(trackingMock.items)[0].itemName,
    'Heineken Long Neck (Caixa c/ 12)',
  );
});
