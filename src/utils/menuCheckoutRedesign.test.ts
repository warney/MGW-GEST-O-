import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PublicMenuCartFlow, type PublicMenuCartFlowProps } from '../components/PublicMenuCartFlow';
import { PublicMenuView } from '../components/PublicMenuView';
import { PublicOrderTrackingView } from '../components/PublicOrderTrackingView';
import {
  addProduct,
  createPublicOnlineOrder,
  fetchPublicOrderByToken,
  saveDigitalMenuSettings,
  transitionOnlineOrderStatus,
  type DataExecutionContext,
} from '../services/dataService';
import { demoMutations } from '../services/demoSandbox';
import type {
  DeliveryCoverageResolution,
  DigitalMenuSettingsInput,
  OnlineOrderRecord,
  PublicCatalogCombo,
  PublicCatalogProduct,
  PublicDigitalMenuPayload,
  PublicOrderTrackingRecord,
} from '../types/finance';
import { resolveDeliveryCoverageAndFee } from './deliveryRegions';
import {
  composeDeliveryAddressLine,
  composeDeliveryReferenceLine,
  formatPhoneMaskBR,
  parseStoredCustomerProfile,
  serializeStoredCustomerProfile,
  splitLegacyDeliveryAddress,
  validateCustomerIdentificationStep,
} from './menuPresentation';
import {
  getMenuThemeTokens,
  MENU_THEME_STORAGE_KEY,
  normalizeMenuTheme,
  readStoredMenuTheme,
  writeStoredMenuTheme,
} from './menuTheme';
import { computeCartSummary, validateCheckoutPayload } from './onlineOrders';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

async function withDemoBrowserEnv<T>(
  fn: (readOrders: () => OnlineOrderRecord[]) => Promise<T> | T,
): Promise<T> {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const localMap = new Map<string, string>();
  const sessionMap = new Map<string, string>([['mgw_demo_sandbox_enabled', '1']]);

  (globalThis as Record<string, unknown>).window = {
    location: { search: '?demo=1', pathname: '/' },
    localStorage: {
      getItem: (key: string) => localMap.get(key) ?? null,
      setItem: (key: string, val: string) => {
        localMap.set(key, String(val));
      },
      removeItem: (key: string) => {
        localMap.delete(key);
      },
    },
    sessionStorage: {
      getItem: (key: string) => sessionMap.get(key) ?? null,
      setItem: (key: string, val: string) => {
        sessionMap.set(key, String(val));
      },
      removeItem: (key: string) => {
        sessionMap.delete(key);
      },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  };

  const readOrders = (): OnlineOrderRecord[] => {
    const raw = localMap.get('mgw_demo_sandbox_state_v1');
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { orders?: OnlineOrderRecord[] };
    return parsed.orders ?? [];
  };

  try {
    return await fn(readOrders);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  }
}

function makeFixtureStore(overrides: Partial<DigitalMenuSettingsInput> = {}): DigitalMenuSettingsInput {
  return {
    slug: 'mgw-burger-teste',
    isActive: true,
    isOpen: true,
    storeName: 'MGW Burger Oficial',
    description: 'Os melhores burgers artesanais da cidade.',
    phoneWhatsapp: '92991112233',
    address: 'Rua das Flores, 500 - Centro',
    openingHours: '18h às 23h30',
    pixKey: 'pix@mgwburger.com.br',
    deliveryFee: 8,
    minimumOrderAmount: 20,
    acceptsDelivery: true,
    acceptsPickup: true,
    logoUrl: 'https://cdn.example.com/mgw-logo.png',
    bannerUrl: 'https://cdn.example.com/mgw-banner.jpg',
    ...overrides,
  };
}

function makeFixtureProducts(): PublicCatalogProduct[] {
  return [
    {
      id: 'prod-smash',
      name: 'Smash Duplo Bacon',
      category: 'Lanche',
      unitPrice: 32,
      countsAsXSalada: true,
      imageUrl: 'https://cdn.example.com/smash-duplo.jpg',
    },
    {
      id: 'prod-refri',
      name: 'Guaraná Lata 350ml',
      category: 'Bebida',
      unitPrice: 7,
      countsAsXSalada: false,
      imageUrl: 'https://cdn.example.com/guarana.png',
    },
  ];
}

function makeFixtureCombos(): PublicCatalogCombo[] {
  return [
    {
      id: 'combo-casal',
      name: 'COMBO 2 Casal',
      description: '2 Smash Duplo Bacon + 2 Guaranás',
      salePrice: 68,
      imageUrl: 'https://cdn.example.com/combo-casal.jpg',
      items: [
        {
          productId: 'prod-smash',
          productName: 'Smash Duplo Bacon',
          quantity: 2,
          countsAsXSalada: true,
        },
      ],
    },
  ];
}

function makeMenuPayload(): PublicDigitalMenuPayload {
  return {
    found: true,
    store: makeFixtureStore(),
    products: makeFixtureProducts(),
    combos: makeFixtureCombos(),
    deliveryPricing: {
      pricingMode: 'by_neighborhood',
      defaultFeeEnabled: false,
      defaultDeliveryFee: 8,
      defaultMinimumOrderAmount: 20,
      defaultEstimatedTime: '35 - 45 min',
      freeDeliveryEnabled: true,
      freeDeliveryMinAmount: 100,
    },
    deliveryRegions: [
      {
        id: 'reg-centro',
        name: 'Zona Centro',
        city: 'Manaus',
        neighborhoods: ['Centro', 'Nossa Senhora das Graças'],
        description: '',
        deliveryFee: 6,
        minimumOrderAmount: 20,
        estimatedTime: '25 - 35 min',
        status: 'active',
        isTemporarilySuspended: false,
        suspensionReason: '',
        scheduleEnabled: false,
        scheduleDays: [0, 1, 2, 3, 4, 5, 6],
        scheduleStart: '18:00',
        scheduleEnd: '23:59',
      },
    ],
  };
}

function makeCartFlowProps(overrides: Partial<PublicMenuCartFlowProps> = {}): PublicMenuCartFlowProps {
  const payload = makeMenuPayload();
  const store = payload.store!;
  const products = payload.products;
  const combos = payload.combos;

  const coverage: DeliveryCoverageResolution = resolveDeliveryCoverageAndFee({
    fulfillmentType: 'delivery',
    neighborhood: 'Centro',
    city: 'Manaus',
    address: 'Av. Eduardo Ribeiro, 240',
    regionId: 'reg-centro',
    subtotal: 64,
    menuSettings: store,
    pricingSettings: payload.deliveryPricing,
    regions: payload.deliveryRegions,
    timezone: 'America/Manaus',
  });

  const summary = computeCartSummary(
    [{ kind: 'product', id: 'prod-smash', quantity: 2, note: 'Sem picles' }],
    products,
    combos,
    store,
    'delivery',
    coverage,
  );

  return {
    tokens: getMenuThemeTokens('dark'),
    store,
    isAdega: false,
    isClosed: false,
    ageConfirmed: true,
    products,
    combos,
    cartSummary: summary,
    fulfillmentType: 'delivery',
    setFulfillmentType: () => {},
    usesRegionalPricing: true,
    servedNeighborhoodOptions: [
      {
        city: 'Manaus',
        neighborhood: 'Centro',
        regionId: 'reg-centro',
        regionName: 'Zona Centro',
        deliveryFee: 6,
        minimumOrderAmount: 20,
        estimatedTime: '25 - 35 min',
        isAvailableNow: true,
        unavailableReason: '',
      },
    ],
    coverageResolution: coverage,
    onSelectServedNeighborhood: () => {},
    checkoutStep: 'cart',
    setCheckoutStep: () => {},
    checkoutError: null,
    setCheckoutError: () => {},
    checkoutFieldError: null,
    submitting: false,
    hasSavedProfile: true,
    onClearSavedProfile: () => {},
    customerName: 'Mariana Costa',
    setCustomerName: () => {},
    customerPhone: '(92) 99123-4567',
    onChangePhone: () => {},
    deliveryNeighborhood: 'Centro',
    onChangeNeighborhood: () => {},
    deliveryCity: 'Manaus',
    onChangeCity: () => {},
    deliveryStreet: 'Av. Eduardo Ribeiro',
    setDeliveryStreet: () => {},
    deliveryNumber: '240',
    setDeliveryNumber: () => {},
    hasNoNumber: false,
    onToggleHasNoNumber: () => {},
    deliveryComplement: 'Sala 102',
    setDeliveryComplement: () => {},
    deliveryReference: 'Em frente ao teatro',
    setDeliveryReference: () => {},
    paymentMethod: 'Pix',
    setPaymentMethod: () => {},
    changeForInput: '',
    setChangeForInput: () => {},
    parsedChangeFor: null,
    cashChangeReturn: null,
    customerNote: 'Caprichar no guardanapo',
    setCustomerNote: () => {},
    onUpdateItemQty: () => {},
    onUpdateItemNote: () => {},
    onRemoveItem: () => {},
    onRequestAgeGate: (fn) => fn(),
    onAdvanceFromCustomer: () => {},
    onConfirmOrder: () => {},
    brokenImages: {},
    onMarkImageBroken: () => {},
    ...overrides,
  };
}

test('Redesign Etapa 1 & 5: Persistência do tema Claro/Escuro e renderização Light/Dark sem alterar fotos', () => {
  const storage = createMemoryStorage();
  assert.equal(readStoredMenuTheme(storage), 'dark');
  assert.equal(normalizeMenuTheme('invalid'), 'dark');
  assert.equal(normalizeMenuTheme('light'), 'light');

  writeStoredMenuTheme('light', storage);
  assert.equal(storage.getItem(MENU_THEME_STORAGE_KEY), 'light');
  assert.equal(readStoredMenuTheme(storage), 'light');

  writeStoredMenuTheme('dark', storage);
  assert.equal(readStoredMenuTheme(storage), 'dark');

  const menuPayload = makeMenuPayload();
  const darkHtml = renderToStaticMarkup(
    createElement(PublicMenuView, {
      slug: 'mgw-burger-teste',
      onOrderCreated: () => {},
      initialPayload: menuPayload,
      initialTheme: 'dark',
    }),
  );
  const lightHtml = renderToStaticMarkup(
    createElement(PublicMenuView, {
      slug: 'mgw-burger-teste',
      onOrderCreated: () => {},
      initialPayload: menuPayload,
      initialTheme: 'light',
    }),
  );

  assert.ok(darkHtml.includes('data-menu-theme="dark"'));
  assert.ok(darkHtml.includes('bg-[#0A0C10]'));
  assert.ok(darkHtml.includes('data-testid="menu-theme-toggle"'));
  assert.ok(darkHtml.includes('Modo claro'));

  assert.ok(lightHtml.includes('data-menu-theme="light"'));
  assert.ok(lightHtml.includes('bg-[#F5F6FA]'));
  assert.ok(lightHtml.includes('Modo escuro'));
  assert.ok(lightHtml.includes('aria-pressed="true"'));

  // Fotos dos produtos e combos permanecem íntegras nos dois temas
  for (const url of [
    'https://cdn.example.com/mgw-logo.png',
    'https://cdn.example.com/mgw-banner.jpg',
    'https://cdn.example.com/combo-casal.jpg',
    'https://cdn.example.com/smash-duplo.jpg',
  ]) {
    assert.ok(darkHtml.includes(url));
    assert.ok(lightHtml.includes(url));
  }

  // Etapa 5 — PublicOrderTrackingView também respeita Modo Claro e Escuro sincronizados
  const baseMs = new Date(2026, 10, 29, 20, 0, 0).getTime();
  const trackingOrder: PublicOrderTrackingRecord = {
    orderId: 'ord-101',
    orderNumber: 101,
    orderCode: '#0101',
    status: 'preparing',
    fulfillmentType: 'delivery',
    customerName: 'Mariana Costa',
    deliveryAddress: 'Av. Eduardo Ribeiro, 240 - Centro, Manaus',
    deliveryReference: 'Sala 102 · Ref: Em frente ao teatro',
    paymentMethod: 'Pix',
    changeFor: null,
    customerNote: '',
    subtotalAmount: 64,
    deliveryFee: 6,
    totalAmount: 70,
    rejectionReason: '',
    storeName: 'MGW Burger Oficial',
    storeSlug: 'mgw-burger-teste',
    storeWhatsapp: '92991112233',
    storeAddress: 'Rua das Flores, 500 - Centro',
    storePixKey: 'pix@mgwburger.com.br',
    createdAtMs: baseMs,
    updatedAtMs: baseMs + 120_000,
    items: [
      {
        id: 'oi-1',
        itemKind: 'product',
        refId: 'prod-smash',
        itemName: 'Smash Duplo Bacon',
        quantity: 2,
        unitPrice: 32,
        lineTotal: 64,
        selectedAddons: [],
        itemNote: 'Sem picles',
      },
    ],
    statusHistory: [
      { id: 'h1', fromStatus: null, toStatus: 'received', reason: '', createdAtMs: baseMs },
      { id: 'h2', fromStatus: 'received', toStatus: 'accepted', reason: '', createdAtMs: baseMs + 60_000 },
      { id: 'h3', fromStatus: 'accepted', toStatus: 'preparing', reason: '', createdAtMs: baseMs + 120_000 },
    ],
  };

  const trackLight = renderToStaticMarkup(
    createElement(PublicOrderTrackingView, {
      token: 'tok-101',
      onBackToMenu: () => {},
      initialOrder: trackingOrder,
      initialStoreMenu: menuPayload,
      initialTheme: 'light',
    }),
  );
  assert.ok(trackLight.includes('data-menu-theme="light"'));
  assert.ok(trackLight.includes('bg-[#F5F6FA]'));
  assert.ok(trackLight.includes('Acompanhar Pedido'));
  assert.ok(trackLight.includes('data-testid="menu-theme-toggle"'));
  assert.ok(trackLight.includes('https://cdn.example.com/smash-duplo.jpg'));
  assert.ok(trackLight.includes('data-testid="tracking-pix-card"'));
});

test('Redesign Etapa 2 — Sacola exibe fotos dos itens, barra de frete grátis, quantidades, observação e botão CONTINUAR nos dois temas', () => {
  const belowThresholdHtml = renderToStaticMarkup(
    createElement(PublicMenuCartFlow, makeCartFlowProps({ tokens: getMenuThemeTokens('light') })),
  );

  assert.ok(belowThresholdHtml.includes('data-testid="checkout-stepper"'));
  assert.ok(belowThresholdHtml.includes('data-testid="checkout-step-bag"'));
  assert.ok(belowThresholdHtml.includes('data-testid="bag-item-prod-smash"'));
  assert.ok(belowThresholdHtml.includes('https://cdn.example.com/smash-duplo.jpg'));
  assert.ok(belowThresholdHtml.includes('data-testid="bag-free-delivery-progress"'));
  assert.ok(belowThresholdHtml.includes('para ganhar entrega grátis!'));
  assert.ok(belowThresholdHtml.includes('Observação (opcional)'));
  assert.ok(belowThresholdHtml.includes('data-testid="checkout-continue-to-customer-btn"'));
  assert.ok(belowThresholdHtml.includes('CONTINUAR'));

  // Quando atinge entrega grátis
  const payload = makeMenuPayload();
  const freeCoverage = resolveDeliveryCoverageAndFee({
    fulfillmentType: 'delivery',
    neighborhood: 'Centro',
    city: 'Manaus',
    address: 'Av. Eduardo Ribeiro, 240',
    regionId: 'reg-centro',
    subtotal: 128,
    menuSettings: payload.store!,
    pricingSettings: payload.deliveryPricing,
    regions: payload.deliveryRegions,
  });
  const freeSummary = computeCartSummary(
    [{ kind: 'product', id: 'prod-smash', quantity: 4, note: '' }],
    payload.products,
    payload.combos,
    payload.store!,
    'delivery',
    freeCoverage,
  );
  const freeHtml = renderToStaticMarkup(
    createElement(
      PublicMenuCartFlow,
      makeCartFlowProps({
        tokens: getMenuThemeTokens('dark'),
        cartSummary: freeSummary,
        coverageResolution: freeCoverage,
      }),
    ),
  );
  assert.ok(freeHtml.includes('data-testid="bag-free-delivery-applied"'));
  assert.ok(freeHtml.includes('Entrega grátis aplicada neste pedido!'));
});

test('Redesign Etapa 3 — Helpers de endereço estruturado, máscara de telefone, validação e renderização da Identificação', () => {
  assert.equal(formatPhoneMaskBR('92991234567'), '(92) 99123-4567');
  assert.equal(formatPhoneMaskBR('1133445566'), '(11) 3344-5566');

  assert.deepEqual(splitLegacyDeliveryAddress('Rua das Flores, 245 - Centro, Manaus'), {
    street: 'Rua das Flores',
    number: '245',
    hasNoNumber: false,
  });
  assert.deepEqual(splitLegacyDeliveryAddress('Travessa do Porto, S/N'), {
    street: 'Travessa do Porto',
    number: '',
    hasNoNumber: true,
  });

  assert.equal(
    composeDeliveryAddressLine({
      street: 'Av. Eduardo Ribeiro',
      number: '240',
      neighborhood: 'Centro',
      city: 'Manaus',
    }),
    'Av. Eduardo Ribeiro, 240 - Centro, Manaus',
  );
  assert.equal(
    composeDeliveryAddressLine({
      street: 'Rua B',
      hasNoNumber: true,
      neighborhood: 'Flores',
    }),
    'Rua B, S/N - Flores',
  );
  assert.equal(
    composeDeliveryReferenceLine({
      complement: 'Apto 402',
      reference: 'Perto da praça',
    }),
    'Apto 402 · Ref: Perto da praça',
  );

  // Persistência retrocompatível de perfil estruturado
  const serialized = serializeStoredCustomerProfile({
    customerName: 'Lucas Andrade',
    customerPhone: '(92) 99988-7766',
    fulfillmentType: 'delivery',
    deliveryAddress: 'Av. Djalma Batista, 1200 - Chapada',
    deliveryReference: 'Bloco C · Ref: Ao lado do posto',
    deliveryNeighborhood: 'Chapada',
    deliveryCity: 'Manaus',
    deliveryRegionId: 'reg-1',
    deliveryStreet: 'Av. Djalma Batista',
    deliveryNumber: '1200',
    deliveryComplement: 'Bloco C',
    hasNoNumber: false,
    paymentMethod: 'Pix',
  });
  const parsed = parseStoredCustomerProfile(serialized);
  assert.equal(parsed?.deliveryStreet, 'Av. Djalma Batista');
  assert.equal(parsed?.deliveryNumber, '1200');
  assert.equal(parsed?.deliveryComplement, 'Bloco C');
  assert.equal(parsed?.hasNoNumber, false);

  // Validação da Etapa 3
  assert.equal(
    validateCustomerIdentificationStep({
      customerName: 'A',
      customerPhone: '(92) 99123-4567',
      fulfillmentType: 'delivery',
      usesRegionalPricing: true,
      deliveryNeighborhood: 'Centro',
      deliveryStreet: 'Rua A',
      deliveryNumber: '10',
      hasNoNumber: false,
    }).field,
    'customerName',
  );
  assert.equal(
    validateCustomerIdentificationStep({
      customerName: 'Lucas',
      customerPhone: '123',
      fulfillmentType: 'delivery',
      usesRegionalPricing: true,
      deliveryNeighborhood: 'Centro',
      deliveryStreet: 'Rua A',
      deliveryNumber: '10',
      hasNoNumber: false,
    }).field,
    'customerPhone',
  );
  assert.equal(
    validateCustomerIdentificationStep({
      customerName: 'Lucas',
      customerPhone: '(92) 99123-4567',
      fulfillmentType: 'delivery',
      usesRegionalPricing: true,
      deliveryNeighborhood: 'Centro',
      deliveryStreet: 'Rua A',
      deliveryNumber: '',
      hasNoNumber: false,
    }).field,
    'deliveryNumber',
  );
  assert.equal(
    validateCustomerIdentificationStep({
      customerName: 'Lucas',
      customerPhone: '(92) 99123-4567',
      fulfillmentType: 'delivery',
      usesRegionalPricing: true,
      deliveryNeighborhood: 'Centro',
      deliveryStreet: 'Rua A',
      deliveryNumber: '',
      hasNoNumber: true,
      coverageAvailable: true,
    }).valid,
    true,
  );

  // Renderização Etapa 3 entrega vs retirada
  const customerDeliveryHtml = renderToStaticMarkup(
    createElement(
      PublicMenuCartFlow,
      makeCartFlowProps({
        checkoutStep: 'customer',
        tokens: getMenuThemeTokens('light'),
      }),
    ),
  );
  assert.ok(customerDeliveryHtml.includes('data-testid="checkout-step-customer"'));
  assert.ok(customerDeliveryHtml.includes('Seus Dados'));
  assert.ok(customerDeliveryHtml.includes('id="ck-name"'));
  assert.ok(customerDeliveryHtml.includes('id="ck-phone"'));
  assert.ok(customerDeliveryHtml.includes('id="ck-street"'));
  assert.ok(customerDeliveryHtml.includes('id="ck-number"'));
  assert.ok(customerDeliveryHtml.includes('id="ck-no-number"'));
  assert.ok(customerDeliveryHtml.includes('id="ck-complement"'));
  assert.ok(customerDeliveryHtml.includes('id="ck-reference"'));
  assert.ok(customerDeliveryHtml.includes('Área atendida: Zona Centro (Manaus)'));
  assert.ok(customerDeliveryHtml.includes('CONTINUAR PARA PAGAMENTO'));

  const customerPickupHtml = renderToStaticMarkup(
    createElement(
      PublicMenuCartFlow,
      makeCartFlowProps({
        checkoutStep: 'customer',
        fulfillmentType: 'pickup',
      }),
    ),
  );
  assert.ok(customerPickupHtml.includes('Retirada no balcão — MGW Burger Oficial'));
  assert.ok(!customerPickupHtml.includes('id="ck-street"'));
});

test('Redesign Etapa 4 — Pagamento (Pix, Dinheiro com troco, Cartão), Resumo completo e estado de envio/erro', () => {
  const cashHtml = renderToStaticMarkup(
    createElement(
      PublicMenuCartFlow,
      makeCartFlowProps({
        checkoutStep: 'payment',
        tokens: getMenuThemeTokens('light'),
        paymentMethod: 'Dinheiro',
        changeForInput: '100',
        parsedChangeFor: 100,
        cashChangeReturn: 30,
        submitting: false,
      }),
    ),
  );

  assert.ok(cashHtml.includes('data-testid="checkout-step-payment"'));
  assert.ok(cashHtml.includes('A. Forma de pagamento'));
  assert.ok(cashHtml.includes('Troco a levar:'));
  assert.ok(cashHtml.includes('data-testid="checkout-order-summary"'));
  assert.ok(cashHtml.includes('B. Resumo do pedido'));
  assert.ok(cashHtml.includes('Mariana Costa'));
  assert.ok(cashHtml.includes('Av. Eduardo Ribeiro, 240 - Centro, Manaus'));
  assert.ok(cashHtml.includes('Sala 102 · Ref: Em frente ao teatro'));
  assert.ok(cashHtml.includes('Troco para'));
  assert.ok(cashHtml.includes('https://cdn.example.com/smash-duplo.jpg'));
  assert.ok(cashHtml.includes('data-testid="checkout-confirm-order-btn"'));
  assert.ok(cashHtml.includes('Pedido seguro e protegido'));
  assert.ok(cashHtml.includes('CONFIRMAR PEDIDO'));

  const submittingWithErrHtml = renderToStaticMarkup(
    createElement(
      PublicMenuCartFlow,
      makeCartFlowProps({
        checkoutStep: 'payment',
        submitting: true,
        checkoutError: 'Falha momentânea ao conectar com a loja.',
      }),
    ),
  );
  assert.ok(submittingWithErrHtml.includes('Enviando pedido...'));
  assert.ok(submittingWithErrHtml.includes('data-testid="checkout-error-alert"'));
  assert.ok(submittingWithErrHtml.includes('Falha momentânea ao conectar com a loja.'));
});

test('Redesign E2E — Fluxo completo (Sacola -> Identificação -> Pagamento -> Central de Pedidos -> Tracking Light/Dark)', async () => {
  await withDemoBrowserEnv(async (readOrders) => {
    const slug = 'burger-redesign-e2e';
    const ctx: DataExecutionContext = {
      user: { uid: 'u-e2e', email: 'e2e@mgw.test', emailVerified: true },
      tenant: {
        tenantId: 'tenant-e2e',
        slug,
        name: 'Burger Redesign',
        role: 'owner',
        isFounderAccount: false,
        billingExempt: true,
        subscriptionStatus: 'authorized',
        graceUntil: null,
        businessSegment: 'lanchonete',
        accessAllowed: true,
        onboardingCompleted: true,
      },
    };
    demoMutations.setBusinessSegment('lanchonete');
    await saveDigitalMenuSettings(
      ctx,
      makeFixtureStore({ slug, storeName: 'Burger Redesign', deliveryFee: 6, minimumOrderAmount: 20 }),
    );
    const prodId = await addProduct(ctx, {
      name: 'Burger Artesanal Duplo',
      category: 'Lanche',
      unitPrice: 28,
      countsAsXSalada: true,
      active: true,
    });

    const composedAddress = composeDeliveryAddressLine({
      street: 'Av. Constantino Nery',
      number: '1500',
      neighborhood: 'Chapada',
      city: 'Manaus',
    });
    const composedRef = composeDeliveryReferenceLine({
      complement: 'Casa 04',
      reference: 'Portão preto',
    });

    const stepValidation = validateCustomerIdentificationStep({
      customerName: 'Fernanda Souza',
      customerPhone: '(92) 99222-3344',
      fulfillmentType: 'delivery',
      usesRegionalPricing: false,
      deliveryNeighborhood: 'Chapada',
      deliveryStreet: 'Av. Constantino Nery',
      deliveryNumber: '1500',
      hasNoNumber: false,
      coverageAvailable: true,
    });
    assert.equal(stepValidation.valid, true);

    const store = makeFixtureStore({ slug, deliveryFee: 6, minimumOrderAmount: 20 });
    const products: PublicCatalogProduct[] = [
      { id: prodId, name: 'Burger Artesanal Duplo', category: 'Lanche', unitPrice: 28, countsAsXSalada: true },
    ];
    const summary = computeCartSummary(
      [{ kind: 'product', id: prodId, quantity: 2, note: 'Ponto médio' }],
      products,
      [],
      store,
      'delivery',
    );
    const finalValidation = validateCheckoutPayload(
      {
        slug,
        customerName: 'Fernanda Souza',
        customerPhone: '(92) 99222-3344',
        fulfillmentType: 'delivery',
        deliveryAddress: composedAddress,
        deliveryReference: composedRef,
        deliveryNeighborhood: 'Chapada',
        deliveryCity: 'Manaus',
        paymentMethod: 'Pix',
        changeFor: null,
        customerNote: 'Entregar na portaria',
      },
      summary,
      store,
    );
    assert.equal(finalValidation.valid, true);

    const created = await createPublicOnlineOrder({
      slug,
      customerName: 'Fernanda Souza',
      customerPhone: '(92) 99222-3344',
      fulfillmentType: 'delivery',
      deliveryAddress: composedAddress,
      deliveryReference: composedRef,
      deliveryNeighborhood: 'Chapada',
      deliveryCity: 'Manaus',
      paymentMethod: 'Pix',
      changeFor: null,
      customerNote: 'Entregar na portaria',
      idempotencyKey: 'idem_redesign_e2e_1',
      items: [{ kind: 'product', id: prodId, quantity: 2, note: 'Ponto médio' }],
    });

    assert.equal(created.totalAmount, 61); // 2*28 + 5 entrega padrão do sandbox

    // Proteção idempotente impede duplicidade no clique repetido
    const replay = await createPublicOnlineOrder({
      slug,
      customerName: 'Fernanda Souza',
      customerPhone: '(92) 99222-3344',
      fulfillmentType: 'delivery',
      deliveryAddress: composedAddress,
      deliveryReference: composedRef,
      deliveryNeighborhood: 'Chapada',
      deliveryCity: 'Manaus',
      paymentMethod: 'Pix',
      changeFor: null,
      customerNote: 'Entregar na portaria',
      idempotencyKey: 'idem_redesign_e2e_1',
      items: [{ kind: 'product', id: prodId, quantity: 2, note: 'Ponto médio' }],
    });
    assert.equal(replay.duplicate, true);
    assert.equal(replay.orderId, created.orderId);

    // Central de Pedidos recebe o pedido e atualiza status para o cliente acompanhar
    const orders = readOrders();
    const placed = orders.find((o) => o.id === created.orderId);
    assert.ok(placed);
    assert.equal(placed.subtotalAmount, 56);
    assert.equal(placed.deliveryFee, 5);
    assert.equal(placed.deliveryAddress, composedAddress);
    assert.equal(placed.deliveryReference, composedRef);

    await transitionOnlineOrderStatus(ctx, placed, 'accepted');
    const acceptedOrder = readOrders().find((o) => o.id === created.orderId)!;
    await transitionOnlineOrderStatus(ctx, acceptedOrder, 'preparing');

    const tracked = await fetchPublicOrderByToken(created.trackingToken);
    assert.ok(tracked);
    assert.equal(tracked.status, 'preparing');

    const lightTrackHtml = renderToStaticMarkup(
      createElement(PublicOrderTrackingView, {
        token: created.trackingToken,
        initialOrder: tracked,
        initialTheme: 'light',
      }),
    );
    assert.ok(lightTrackHtml.includes('data-menu-theme="light"'));
    assert.ok(lightTrackHtml.includes('Av. Constantino Nery, 1500 - Chapada, Manaus'));
    assert.ok(lightTrackHtml.includes('Em preparação'));
  });
});
