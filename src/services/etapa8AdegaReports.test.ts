import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type {
  ComboRecord,
  ExpenseRecord,
  InventoryDataBundle,
  ProductRecord,
  SaleRecord,
  ShopSettings,
} from '../types/finance';
import { normalizeBusinessSegment } from './segmentEngine';
import { computeDashboardHeroMetrics } from '../utils/dashboardSummary';
import {
  computeAdegaAnalyticsBundle,
  resolveAdegaDateRange,
} from '../utils/adegaAnalytics';
import {
  buildAdegaCsvContent,
  buildAdegaPdfDocument,
  buildAdegaWorkbook,
  sanitizeSpreadsheetCell,
} from '../utils/adegaExporters';

const SETTINGS: ShopSettings = {
  ownerId: 'tenant-adega-1',
  establishmentName: 'Adega Real Manaus',
  xSaladaPrice: 22,
  dailyGoal: 1200,
  monthlyGoal: 30000,
  startDate: '2026-01-01',
  timezone: 'America/Manaus',
};

function buildFixtures(): {
  products: ProductRecord[];
  combos: ComboRecord[];
  inventory: InventoryDataBundle;
  sales: SaleRecord[];
  expenses: ExpenseRecord[];
} {
  const now = new Date('2026-11-29T18:00:00Z').getTime(); // 14:00 America/Manaus (2026-11-29)
  const prodGin: ProductRecord = {
    id: 'prod_gin',
    ownerId: 'tenant-adega-1',
    name: 'Gin Tanqueray 750ml',
    category: 'Destilados',
    unitPrice: 140,
    costPrice: 80,
    brand: 'Tanqueray',
    saleUnit: 'garrafa',
    packageType: 'individual',
    unitsPerPackage: 1,
    countsAsXSalada: false,
    active: true,
    createdAtMs: now - 86400000 * 30,
    updatedAtMs: now - 86400000,
  };
  const prodEnerg: ProductRecord = {
    id: 'prod_energ',
    ownerId: 'tenant-adega-1',
    name: 'Energético Red Bull 250ml',
    category: 'Energéticos',
    unitPrice: 12,
    costPrice: 6,
    brand: 'Red Bull',
    saleUnit: 'lata',
    packageType: 'individual',
    unitsPerPackage: 1,
    countsAsXSalada: false,
    active: true,
    createdAtMs: now - 86400000 * 30,
    updatedAtMs: now - 86400000,
  };
  const prodCervejaZero: ProductRecord = {
    id: 'prod_cerveja_zero',
    ownerId: 'tenant-adega-1',
    name: 'Cerveja Heineken Long Neck',
    category: 'Cervejas',
    unitPrice: 10,
    costPrice: 5,
    brand: 'Heineken',
    saleUnit: 'garrafa',
    packageType: 'caixa',
    unitsPerPackage: 12,
    countsAsXSalada: false,
    active: true,
    createdAtMs: now - 86400000 * 30,
    updatedAtMs: now - 86400000,
  };
  const prodSemCusto: ProductRecord = {
    id: 'prod_gelo',
    ownerId: 'tenant-adega-1',
    name: 'Gelo Saborizado Maracujá',
    category: 'Gelo & Guloseimas',
    unitPrice: 8,
    costPrice: 0,
    saleUnit: 'unidade',
    packageType: 'individual',
    unitsPerPackage: 1,
    countsAsXSalada: false,
    active: true,
    createdAtMs: now - 86400000 * 20,
    updatedAtMs: now - 86400000,
  };
  const prodDesativado: ProductRecord = {
    id: 'prod_desativado',
    ownerId: 'tenant-adega-1',
    name: 'Vodka Edição Antiga (Atualizada)',
    category: 'Destilados',
    unitPrice: 90,
    costPrice: 50,
    saleUnit: 'garrafa',
    packageType: 'individual',
    unitsPerPackage: 1,
    countsAsXSalada: false,
    active: false,
    createdAtMs: now - 86400000 * 60,
    updatedAtMs: now - 86400000,
  };

  const combos: ComboRecord[] = [
    {
      id: 'combo_esquenta',
      ownerId: 'tenant-adega-1',
      name: 'Combo Esquenta Gin',
      description: '1 Gin Tanqueray + 4 Red Bull',
      category: 'Combos Gin',
      items: [
        { productId: 'prod_gin', productName: 'Gin Tanqueray 750ml', quantity: 1, countsAsXSalada: false },
        { productId: 'prod_energ', productName: 'Energético Red Bull 250ml', quantity: 4, countsAsXSalada: false },
      ],
      components: [
        {
          id: 'cc_1',
          tenantId: 'tenant-adega-1',
          comboId: 'combo_esquenta',
          productId: 'prod_gin',
          quantity: 1,
          unitLabel: 'garrafa',
          conversionFactor: 1,
          packagingConversionId: null,
          baseQuantity: 1,
          unitCostSnapshot: 80,
          totalCostSnapshot: 80,
          sortOrder: 0,
          createdAtMs: now,
          updatedAtMs: now,
        },
        {
          id: 'cc_2',
          tenantId: 'tenant-adega-1',
          comboId: 'combo_esquenta',
          productId: 'prod_energ',
          quantity: 4,
          unitLabel: 'lata',
          conversionFactor: 1,
          packagingConversionId: null,
          baseQuantity: 4,
          unitCostSnapshot: 6,
          totalCostSnapshot: 24,
          sortOrder: 1,
          createdAtMs: now,
          updatedAtMs: now,
        },
      ],
      salePrice: 180,
      estimatedCost: 104,
      active: true,
      createdAtMs: now - 86400000 * 15,
      updatedAtMs: now,
    },
  ];

  const inventory: InventoryDataBundle = {
    balances: [
      {
        id: 'bal_gin',
        tenantId: 'tenant-adega-1',
        productId: 'prod_gin',
        availableQty: 4,
        reservedQty: 0,
        minStockQty: 5,
        averageUnitCost: 80,
        lastCostPrice: 80,
        allowNegativeStock: false,
        createdAtMs: now,
        updatedAtMs: now,
      },
      {
        id: 'bal_energ',
        tenantId: 'tenant-adega-1',
        productId: 'prod_energ',
        availableQty: 48,
        reservedQty: 0,
        minStockQty: 12,
        averageUnitCost: 6,
        lastCostPrice: 6,
        allowNegativeStock: false,
        createdAtMs: now,
        updatedAtMs: now,
      },
      {
        id: 'bal_cerv',
        tenantId: 'tenant-adega-1',
        productId: 'prod_cerveja_zero',
        availableQty: 0,
        reservedQty: 0,
        minStockQty: 6,
        averageUnitCost: 5,
        lastCostPrice: 5,
        allowNegativeStock: false,
        createdAtMs: now,
        updatedAtMs: now,
      },
      {
        id: 'bal_gelo',
        tenantId: 'tenant-adega-1',
        productId: 'prod_gelo',
        availableQty: 20,
        reservedQty: 0,
        minStockQty: 5,
        averageUnitCost: 0,
        lastCostPrice: 0,
        allowNegativeStock: false,
        createdAtMs: now,
        updatedAtMs: now,
      },
    ],
    packagingConversions: [],
    movements: [
      {
        id: 'mov_1',
        tenantId: 'tenant-adega-1',
        productId: 'prod_energ',
        movementType: 'purchase_receipt',
        direction: 'in',
        inputQuantity: 2,
        inputUnit: 'fardo 24un',
        conversionFactorUsed: 24,
        baseQuantity: 48,
        previousBalance: 12,
        newBalance: 60,
        unitCost: 144,
        totalCost: 288,
        previousAvgCost: 6,
        newAvgCost: 6,
        reason: 'Compra fornecedor Ambev',
        notes: '',
        originType: 'purchase_receipt',
        originId: 'po_1',
        supplierId: null,
        packagingConversionId: null,
        idempotencyKey: 'k_mov_1',
        actorUserId: 'u1',
        actorEmail: 'dono@adega.com',
        createdAtMs: new Date('2026-11-29T15:00:00Z').getTime(),
      },
      {
        id: 'mov_2',
        tenantId: 'tenant-adega-1',
        productId: 'prod_gin',
        movementType: 'combo_consumption',
        direction: 'out',
        inputQuantity: 2,
        inputUnit: 'garrafa',
        conversionFactorUsed: 1,
        baseQuantity: 2,
        previousBalance: 6,
        newBalance: 4,
        unitCost: 80,
        totalCost: 160,
        previousAvgCost: 80,
        newAvgCost: 80,
        reason: 'Venda Combo Esquenta Gin',
        notes: '',
        originType: 'sale',
        originId: 'sale_today_combo',
        supplierId: null,
        packagingConversionId: null,
        idempotencyKey: 'k_mov_2',
        actorUserId: 'u1',
        actorEmail: 'dono@adega.com',
        createdAtMs: new Date('2026-11-29T16:00:00Z').getTime(),
      },
      {
        id: 'mov_3',
        tenantId: 'tenant-adega-1',
        productId: 'prod_energ',
        movementType: 'sale_exit',
        direction: 'out',
        inputQuantity: 6,
        inputUnit: 'lata',
        conversionFactorUsed: 1,
        baseQuantity: 6,
        previousBalance: 60,
        newBalance: 54,
        unitCost: 6,
        totalCost: 36,
        previousAvgCost: 6,
        newAvgCost: 6,
        reason: 'Venda balcão',
        notes: '',
        originType: 'sale',
        originId: 'sale_yesterday',
        supplierId: null,
        packagingConversionId: null,
        idempotencyKey: 'k_mov_3',
        actorUserId: 'u1',
        actorEmail: 'dono@adega.com',
        createdAtMs: new Date('2026-11-28T16:00:00Z').getTime(),
      },
      {
        id: 'mov_4',
        tenantId: 'tenant-adega-1',
        productId: 'prod_cerveja_zero',
        movementType: 'loss',
        direction: 'out',
        inputQuantity: 2,
        inputUnit: 'garrafa',
        conversionFactorUsed: 1,
        baseQuantity: 2,
        previousBalance: 2,
        newBalance: 0,
        unitCost: 5,
        totalCost: 10,
        previousAvgCost: 5,
        newAvgCost: 5,
        reason: 'Garrafa quebrada',
        notes: '',
        originType: 'manual',
        originId: null,
        supplierId: null,
        packagingConversionId: null,
        idempotencyKey: 'k_mov_4',
        actorUserId: 'u1',
        actorEmail: 'dono@adega.com',
        createdAtMs: new Date('2026-11-29T16:30:00Z').getTime(),
      },
    ],
    suppliers: [],
    productSuppliers: [],
    purchaseOrders: [],
    purchaseOrderItems: [],
    purchaseReceipts: [],
    purchaseReceiptItems: [],
    inventoryCounts: [],
    inventoryCountItems: [],
    comboConsumptions: [],
  };

  const sales: SaleRecord[] = [
    // Hoje (2026-11-29): 2x Combo Esquenta (360 bruto - 20 desconto = 340 liquido)
    {
      id: 'sale_today_combo',
      ownerId: 'tenant-adega-1',
      date: '2026-11-29',
      quantity: 2,
      unitPrice: 180,
      subtotalAmount: 360,
      discountAmount: 20,
      totalAmount: 340,
      status: 'completed',
      paymentMethod: 'Pix',
      note: 'Balcão',
      saleMode: 'combo',
      combosCount: 2,
      saleOrigin: 'manual',
      items: [
        {
          kind: 'combo',
          refId: 'combo_esquenta',
          name: 'Combo Esquenta Gin',
          quantity: 2,
          unitPrice: 180,
          lineTotal: 360,
          estimatedUnitCost: 104, // total custo = 208
          xSaladasPerUnit: 0,
          unitLabel: 'combo',
          conversionFactor: 1,
          baseQuantity: 2,
          components: [
            {
              productId: 'prod_gin',
              productName: 'Gin Tanqueray 750ml',
              quantityPerUnit: 1,
              totalQuantity: 2,
              baseQuantity: 2,
              unitLabel: 'garrafa',
              conversionFactor: 1,
              countsAsXSalada: false,
            },
            {
              productId: 'prod_energ',
              productName: 'Energético Red Bull 250ml',
              quantityPerUnit: 4,
              totalQuantity: 8,
              baseQuantity: 8,
              unitLabel: 'lata',
              conversionFactor: 1,
              countsAsXSalada: false,
            },
          ],
        },
      ],
      createdAtMs: now - 3600000,
      updatedAtMs: now - 3600000,
    },
    // Hoje (2026-11-29): Venda por embalagem (1 caixa de cerveja = 12 garrafas * 10 = 120, custo = 60)
    {
      id: 'sale_today_pkg',
      ownerId: 'tenant-adega-1',
      date: '2026-11-29',
      quantity: 1,
      unitPrice: 120,
      subtotalAmount: 120,
      discountAmount: 0,
      totalAmount: 120,
      status: 'completed',
      paymentMethod: 'Cartão de crédito',
      note: 'Pedido online #101',
      saleMode: 'individual',
      saleOrigin: 'online',
      items: [
        {
          kind: 'product',
          refId: 'prod_cerveja_zero',
          name: 'Cerveja Heineken Long Neck',
          quantity: 1,
          unitPrice: 120,
          lineTotal: 120,
          estimatedUnitCost: 60, // 12 * 5
          xSaladasPerUnit: 0,
          unitLabel: 'Caixa 12un',
          conversionFactor: 12,
          conversionSource: 'product_package',
          baseQuantity: 12,
          components: [],
        },
      ],
      createdAtMs: now - 1800000,
      updatedAtMs: now - 1800000,
    },
    // Hoje cancelada (nao entra no faturamento nem no ticket medio)
    {
      id: 'sale_today_cancelled',
      ownerId: 'tenant-adega-1',
      date: '2026-11-29',
      quantity: 1,
      unitPrice: 140,
      totalAmount: 140,
      status: 'cancelled',
      paymentMethod: 'Dinheiro',
      note: 'Cliente desistiu',
      saleOrigin: 'manual',
      items: [
        {
          kind: 'product',
          refId: 'prod_gin',
          name: 'Gin Tanqueray 750ml',
          quantity: 1,
          unitPrice: 140,
          lineTotal: 140,
          estimatedUnitCost: 80,
          xSaladasPerUnit: 0,
          unitLabel: 'garrafa',
          conversionFactor: 1,
          baseQuantity: 1,
          components: [],
        },
      ],
      createdAtMs: now - 900000,
      updatedAtMs: now - 900000,
    },
    // Ontem (2026-11-28): 6 latas energetico (72, custo 36)
    {
      id: 'sale_yesterday',
      ownerId: 'tenant-adega-1',
      date: '2026-11-28',
      quantity: 6,
      unitPrice: 12,
      totalAmount: 72,
      status: 'completed',
      paymentMethod: 'Dinheiro',
      note: '',
      saleOrigin: 'manual',
      items: [
        {
          kind: 'product',
          refId: 'prod_energ',
          name: 'Energético Red Bull 250ml',
          quantity: 6,
          unitPrice: 12,
          lineTotal: 72,
          estimatedUnitCost: 6,
          xSaladasPerUnit: 0,
          unitLabel: 'lata',
          conversionFactor: 1,
          baseQuantity: 6,
          components: [],
        },
      ],
      createdAtMs: now - 86400000,
      updatedAtMs: now - 86400000,
    },
    // Historico no mes (2026-11-15): produto desativado com nome antigo preservado no snapshot + produto removido
    {
      id: 'sale_historical_nov',
      ownerId: 'tenant-adega-1',
      date: '2026-11-15',
      quantity: 2,
      unitPrice: 90,
      totalAmount: 180,
      status: 'completed',
      paymentMethod: 'Pix',
      note: 'Venda histórica',
      saleOrigin: 'manual',
      items: [
        {
          kind: 'product',
          refId: 'prod_desativado',
          name: 'Vodka Edição Antiga (Snapshot Original)',
          quantity: 1,
          unitPrice: 90,
          lineTotal: 90,
          estimatedUnitCost: 50,
          xSaladasPerUnit: 0,
          unitLabel: 'garrafa',
          conversionFactor: 1,
          baseQuantity: 1,
          components: [],
        },
        {
          kind: 'product',
          refId: 'prod_removido_999',
          name: 'Licor Removido do Catálogo',
          quantity: 1,
          unitPrice: 90,
          lineTotal: 90,
          estimatedUnitCost: 40,
          xSaladasPerUnit: 0,
          unitLabel: 'garrafa',
          conversionFactor: 1,
          baseQuantity: 1,
          components: [],
        },
      ],
      createdAtMs: now - 86400000 * 14,
      updatedAtMs: now - 86400000 * 14,
    },
    // Mes anterior (2026-10-18) para comparacao entre periodos + estornada
    {
      id: 'sale_prev_month',
      ownerId: 'tenant-adega-1',
      date: '2026-10-18',
      quantity: 2,
      unitPrice: 140,
      totalAmount: 280,
      status: 'completed',
      paymentMethod: 'Pix',
      note: 'Mês anterior',
      saleOrigin: 'manual',
      items: [
        {
          kind: 'product',
          refId: 'prod_gin',
          name: 'Gin Tanqueray 750ml',
          quantity: 2,
          unitPrice: 140,
          lineTotal: 280,
          estimatedUnitCost: 80,
          xSaladasPerUnit: 0,
          unitLabel: 'garrafa',
          conversionFactor: 1,
          baseQuantity: 2,
          components: [],
        },
      ],
      createdAtMs: now - 86400000 * 42,
      updatedAtMs: now - 86400000 * 42,
    },
    {
      id: 'sale_this_month_refunded',
      ownerId: 'tenant-adega-1',
      date: '2026-11-20',
      quantity: 1,
      unitPrice: 140,
      totalAmount: 140,
      status: 'refunded',
      paymentMethod: 'Cartão de débito',
      note: 'Estorno pix errado',
      saleOrigin: 'online',
      items: [
        {
          kind: 'product',
          refId: 'prod_gin',
          name: 'Gin Tanqueray 750ml',
          quantity: 1,
          unitPrice: 140,
          lineTotal: 140,
          estimatedUnitCost: 80,
          xSaladasPerUnit: 0,
          unitLabel: 'garrafa',
          conversionFactor: 1,
          baseQuantity: 1,
          components: [],
        },
      ],
      createdAtMs: now - 86400000 * 9,
      updatedAtMs: now - 86400000 * 9,
    },
  ];

  const expenses: ExpenseRecord[] = [
    {
      id: 'exp_1',
      ownerId: 'tenant-adega-1',
      description: 'Compra de gelo e insumos',
      amount: 100,
      category: 'Bebidas',
      date: '2026-11-29',
      paymentMethod: 'Dinheiro',
      note: '',
      createdAtMs: now - 3000000,
      updatedAtMs: now - 3000000,
    },
    {
      id: 'exp_2',
      ownerId: 'tenant-adega-1',
      description: 'Energia elétrica',
      amount: 220,
      category: 'Energia',
      date: '2026-11-10',
      paymentMethod: 'Pix',
      note: '',
      createdAtMs: now - 86400000 * 19,
      updatedAtMs: now - 86400000 * 19,
    },
    {
      id: 'exp_prev',
      ownerId: 'tenant-adega-1',
      description: 'Compra mês passado',
      amount: 120,
      category: 'Bebidas',
      date: '2026-10-15',
      paymentMethod: 'Pix',
      note: '',
      createdAtMs: now - 86400000 * 45,
      updatedAtMs: now - 86400000 * 45,
    },
  ];

  return {
    products: [prodGin, prodEnerg, prodCervejaZero, prodSemCusto, prodDesativado],
    combos,
    inventory,
    sales,
    expenses,
  };
}

// 1. Preservação integral do Dashboard/Relatórios de Lanchonete (e tenants legados)
test('Etapa 8 [1/16]: Lanchonete e tenants legados preservam fluxo atual intacto', () => {
  assert.equal(normalizeBusinessSegment(undefined), 'lanchonete');
  assert.equal(normalizeBusinessSegment(null), 'lanchonete');
  assert.equal(normalizeBusinessSegment('lanchonete'), 'lanchonete');
  assert.equal(normalizeBusinessSegment('adega'), 'adega');

  const appSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/App.tsx'),
    'utf8',
  );
  assert.ok(appSource.includes("activeSegment === 'adega' ?"));
  assert.ok(appSource.includes('<DashboardView'));
  assert.ok(appSource.includes('<ReportsView'));

  const hero = computeDashboardHeroMetrics(
    [
      {
        id: 's1',
        ownerId: 'lanch-1',
        date: '2026-11-29',
        quantity: 2,
        unitPrice: 22,
        totalAmount: 44,
        paymentMethod: 'Pix',
        note: '',
        xSaladaCount: 2,
        createdAtMs: 1,
        updatedAtMs: 1,
      },
    ],
    [],
    { ...SETTINGS, ownerId: 'lanch-1' },
    'today',
    '2026-11-29',
  );
  assert.equal(hero.reportSummary.totalRevenue, 44);
  assert.equal(hero.reportSummary.totalXSaladas, 2);
});

// 2, 3, 4, 5. Indicadores da Adega: Faturamento diário, mensal e ticket médio
test('Etapa 8 [2-5/16]: Adega calcula faturamento diário, mensal e ticket médio sem contar canceladas/estornadas', () => {
  const fx = buildFixtures();
  const now = new Date('2026-11-29T18:00:00Z');
  const bundle = computeAdegaAnalyticsBundle({
    establishmentName: 'Adega Real Manaus',
    ...fx,
    settings: SETTINGS,
    filters: { preset: 'thisMonth' },
    now,
  });

  // Hoje: 340 (combo) + 120 (cerveja caixa) = 460 (cancelada 140 ignorada)
  assert.equal(bundle.todayKpis.revenue, 460);
  assert.equal(bundle.todayKpis.salesCount, 2);
  assert.equal(bundle.todayKpis.averageTicket, 230);

  // Mês (Nov/2026): 340 + 120 + 72 + 180 = 712 em 4 vendas (cancelada 140 e estornada 140 ignoradas)
  assert.equal(bundle.monthKpis.revenue, 712);
  assert.equal(bundle.monthKpis.salesCount, 4);
  assert.equal(bundle.periodKpis.revenue, 712);
  assert.equal(bundle.periodKpis.averageTicket, 178);
});

// 6. Cálculo de custos e lucro bruto (individual + combos + custo ausente honesto)
test('Etapa 8 [6/16]: Cálculo de custos, lucro bruto e aviso honesto quando falta custo', () => {
  const fx = buildFixtures();
  const now = new Date('2026-11-29T18:00:00Z');
  const bundle = computeAdegaAnalyticsBundle({
    establishmentName: 'Adega Real Manaus',
    ...fx,
    settings: SETTINGS,
    filters: { preset: 'thisMonth' },
    now,
  });

  // Custos de Nov/2026: Combo(208) + Cerveja Caixa(60) + Energ(36) + Hist(50+40) = 394
  assert.equal(bundle.periodKpis.costCoverage, 'complete');
  assert.equal(bundle.periodKpis.estimatedCost, 394);
  assert.equal(bundle.periodKpis.grossProfit, 318); // 712 - 394
  assert.equal(bundle.periodKpis.grossMarginPercent, 44.66);

  // Caso sem custo cadastrado: lucro bruto deve retornar null (Indisponível) e nunca 100% fictício
  const semCustoBundle = computeAdegaAnalyticsBundle({
    establishmentName: 'Adega Teste',
    products: fx.products,
    combos: [],
    inventory: { ...fx.inventory, balances: [] },
    expenses: [],
    settings: SETTINGS,
    filters: { preset: 'today' },
    now,
    sales: [
      {
        id: 'sale_no_cost',
        ownerId: 'tenant-adega-1',
        date: '2026-11-29',
        quantity: 2,
        unitPrice: 8,
        totalAmount: 16,
        status: 'completed',
        paymentMethod: 'Pix',
        note: '',
        items: [
          {
            kind: 'product',
            refId: 'prod_gelo',
            name: 'Gelo Saborizado Maracujá',
            quantity: 2,
            unitPrice: 8,
            lineTotal: 16,
            estimatedUnitCost: 0,
            xSaladasPerUnit: 0,
            unitLabel: 'unidade',
            conversionFactor: 1,
            baseQuantity: 2,
            components: [],
          },
        ],
        createdAtMs: now.getTime(),
        updatedAtMs: now.getTime(),
      },
    ],
  });

  assert.equal(semCustoBundle.periodKpis.costCoverage, 'unavailable');
  assert.equal(semCustoBundle.periodKpis.grossProfit, null);
  assert.equal(semCustoBundle.periodKpis.grossMarginPercent, null);

  // Venda antiga sem snapshot: usa o custo atual do produto como estimativa explícita.
  const legacySaleWithCurrentCost = computeAdegaAnalyticsBundle({
    establishmentName: 'Adega Teste',
    products: fx.products,
    combos: [],
    inventory: fx.inventory,
    expenses: [],
    settings: SETTINGS,
    filters: { preset: 'today' },
    now,
    sales: [{
      id: 'sale_legacy_cost_fallback',
      ownerId: 'tenant-adega-1',
      date: '2026-11-29',
      quantity: 1,
      unitPrice: 140,
      totalAmount: 140,
      status: 'completed',
      paymentMethod: 'Pix',
      note: '',
      items: [{
        kind: 'product',
        refId: 'prod_gin',
        name: 'Gin Tanqueray 750ml',
        quantity: 1,
        unitPrice: 140,
        lineTotal: 140,
        estimatedUnitCost: 0,
        xSaladasPerUnit: 0,
        unitLabel: 'garrafa',
        conversionFactor: 1,
        baseQuantity: 1,
        components: [],
      }],
      createdAtMs: now.getTime(),
      updatedAtMs: now.getTime(),
    }],
  });
  assert.equal(legacySaleWithCurrentCost.periodKpis.grossProfit, 60);
  assert.equal(legacySaleWithCurrentCost.periodKpis.retroactivelyEstimatedItemsCount, 1);
});

// 7. Vendas por unidade e embalagem
test('Etapa 8 [7/16]: Vendas por unidade e embalagem preservam fator de conversão e equivalente base', () => {
  const fx = buildFixtures();
  const bundle = computeAdegaAnalyticsBundle({
    establishmentName: 'Adega Real Manaus',
    ...fx,
    settings: SETTINGS,
    filters: { preset: 'today' },
    now: new Date('2026-11-29T18:00:00Z'),
  });

  assert.equal(bundle.packagingSales.length, 1);
  const pkgRow = bundle.packagingSales[0];
  assert.equal(pkgRow.productId, 'prod_cerveja_zero');
  assert.equal(pkgRow.unitLabel, 'Caixa 12un');
  assert.equal(pkgRow.conversionFactor, 12);
  assert.equal(pkgRow.quantitySoldInPackage, 1);
  assert.equal(pkgRow.baseQuantitySold, 12);
  assert.equal(pkgRow.revenue, 120);
});

// 8. Vendas de combos, análise de componentes e impacto no estoque
test('Etapa 8 [8/16]: Análise de combos consolida receita, custo de componentes, margem e impacto no estoque', () => {
  const fx = buildFixtures();
  const bundle = computeAdegaAnalyticsBundle({
    establishmentName: 'Adega Real Manaus',
    ...fx,
    settings: SETTINGS,
    filters: { preset: 'today' },
    now: new Date('2026-11-29T18:00:00Z'),
  });

  assert.equal(bundle.comboAnalysis.length, 1);
  const combo = bundle.comboAnalysis[0];
  assert.equal(combo.comboId, 'combo_esquenta');
  assert.equal(combo.quantitySold, 2);
  assert.equal(combo.revenue, 340); // líquido após desconto de R$20
  assert.equal(combo.estimatedCost, 208); // 2 * 104
  assert.equal(combo.grossProfit, 132);

  // Impacto dos componentes: 2 garrafas de Gin e 8 latas de Energético
  const ginImpact = bundle.comboComponentImpact.find((c) => c.productId === 'prod_gin');
  const energImpact = bundle.comboComponentImpact.find((c) => c.productId === 'prod_energ');
  assert.equal(ginImpact?.totalBaseQtyConsumed, 2);
  assert.equal(energImpact?.totalBaseQtyConsumed, 8);
});

// 9 e 10. Relatórios de estoque, giro por unidade base (sem misturar unidades incompatíveis), entradas e saídas
test('Etapa 8 [9-10/16]: Estoque separa estoque baixo/zerado, entradas/saídas e agrupa giro por unidade compatível', () => {
  const fx = buildFixtures();
  const bundle = computeAdegaAnalyticsBundle({
    establishmentName: 'Adega Real Manaus',
    ...fx,
    settings: SETTINGS,
    filters: { preset: 'thisMonth' },
    now: new Date('2026-11-29T18:00:00Z'),
  });

  assert.equal(bundle.outOfStockProducts.length, 1);
  assert.equal(bundle.outOfStockProducts[0].productId, 'prod_cerveja_zero');
  assert.equal(bundle.lowStockProducts.length, 1);
  assert.equal(bundle.lowStockProducts[0].productId, 'prod_gin');

  // Entradas e saídas
  assert.equal(bundle.stockMovementsSummary.entriesCount, 1);
  assert.equal(bundle.stockMovementsSummary.purchaseEntriesCost, 288);
  assert.equal(bundle.stockMovementsSummary.saleExitsCount, 1);
  assert.equal(bundle.stockMovementsSummary.comboConsumptionsMovementsCount, 1);
  assert.equal(bundle.stockMovementsSummary.lossesCount, 1);
  assert.equal(bundle.stockMovementsSummary.lossesCost, 10);

  // Nunca soma unidades incompatíveis: deve haver grupos distintos para garrafa, lata e unidade
  const units = bundle.stockByUnit.map((g) => g.unit).sort();
  assert.deepEqual(units, ['garrafa', 'lata', 'unidade']);
  const lataGrp = bundle.stockByUnit.find((g) => g.unit === 'lata');
  assert.equal(lataGrp?.totalEntriesQty, 48);
  assert.equal(lataGrp?.totalSaleExitsQty, 6);
});

// 11. Despesas, resultado financeiro, descontos, cancelamentos e estornos
test('Etapa 8 [11/16]: Distingue Faturamento, Lucro Bruto e Resultado Financeiro + rastreia descontos, cancelamentos e estornos', () => {
  const fx = buildFixtures();
  const bundle = computeAdegaAnalyticsBundle({
    establishmentName: 'Adega Real Manaus',
    ...fx,
    settings: SETTINGS,
    filters: { preset: 'thisMonth' },
    now: new Date('2026-11-29T18:00:00Z'),
  });

  assert.equal(bundle.periodKpis.grossSubtotalBeforeDiscounts, 732);
  assert.equal(bundle.periodKpis.discountsTotal, 20);
  assert.equal(bundle.periodKpis.revenue, 712);
  assert.equal(bundle.periodKpis.grossProfit, 318);
  assert.equal(bundle.periodKpis.expensesTotal, 320); // 100 + 220
  assert.equal(bundle.periodKpis.financialResult, 392); // 712 - 320
  assert.equal(bundle.periodKpis.cancelledCount, 1);
  assert.equal(bundle.periodKpis.cancelledAmount, 140);
  assert.equal(bundle.periodKpis.refundedCount, 1);
  assert.equal(bundle.periodKpis.refundedAmount, 140);
});

// 12 e 13. Filtros de período, fuso horário e comparação entre períodos
test('Etapa 8 [12-13/16]: Filtros de período, fuso horário America/Manaus e comparação entre períodos', () => {
  // 2026-11-30T02:30:00Z ainda é 2026-11-29 22:30 em America/Manaus (UTC-4)
  const lateUtc = new Date('2026-11-30T02:30:00Z');
  const rangeManaus = resolveAdegaDateRange('today', 'America/Manaus', undefined, undefined, lateUtc);
  assert.equal(rangeManaus.today, '2026-11-29');

  const yestRange = resolveAdegaDateRange('yesterday', 'America/Manaus', undefined, undefined, lateUtc);
  assert.equal(yestRange.start, '2026-11-28');
  assert.equal(yestRange.prevStart, '2026-11-27');

  const last7 = resolveAdegaDateRange('last7', 'America/Manaus', undefined, undefined, lateUtc);
  assert.equal(last7.start, '2026-11-23');
  assert.equal(last7.end, '2026-11-29');

  const last30 = resolveAdegaDateRange('last30', 'America/Manaus', undefined, undefined, lateUtc);
  assert.equal(last30.start, '2026-10-31');

  const custom = resolveAdegaDateRange('custom', 'America/Manaus', '2026-11-29', '2026-11-25', lateUtc);
  assert.equal(custom.start, '2026-11-25');
  assert.equal(custom.end, '2026-11-29');
  assert.equal(custom.prevStart, '2026-11-20');
  assert.equal(custom.prevEnd, '2026-11-24');

  // Comparação Este Mês vs Mês Anterior
  const fx = buildFixtures();
  const bundle = computeAdegaAnalyticsBundle({
    establishmentName: 'Adega Real Manaus',
    ...fx,
    settings: SETTINGS,
    filters: { preset: 'thisMonth' },
    now: new Date('2026-11-29T18:00:00Z'),
  });
  assert.equal(bundle.previousPeriodKpis.revenue, 280);
  assert.equal(bundle.previousPeriodKpis.expensesTotal, 120);
  assert.equal(bundle.previousPeriodKpis.financialResult, 160);
  assert.equal(bundle.deltas.revenueDeltaPct, 154.29); // (712 - 280) / 280 * 100
});

// 14. Exportações PDF, Excel e CSV refletindo exatamente os filtros e dados da tela
test('Etapa 8 [14/16]: Exportações CSV, Excel e PDF refletem filtros ativos e neutralizam formula injection', () => {
  const fx = buildFixtures();
  const bundle = computeAdegaAnalyticsBundle({
    establishmentName: '=SUM(1,2) Adega Real',
    ...fx,
    settings: SETTINGS,
    filters: { preset: 'today', category: 'Combos Gin' },
    now: new Date('2026-11-29T18:00:00Z'),
  });

  assert.equal(sanitizeSpreadsheetCell('=CMD()'), "'=CMD()");

  const csv = buildAdegaCsvContent(bundle);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('MGW GESTÃO — RELATÓRIO GERENCIAL (SEGMENTO ADEGA)'));
  assert.ok(csv.includes("'=SUM(1,2) Adega Real"));
  assert.ok(csv.includes('Categoria: Combos Gin'));
  assert.ok(csv.includes('Combo Esquenta Gin'));
  assert.ok(!csv.includes('Cerveja Heineken Long Neck'));

  const wb = buildAdegaWorkbook(bundle);
  assert.ok(wb.SheetNames.includes('Resumo_Adega'));
  assert.ok(wb.SheetNames.includes('Combos'));
  assert.ok(wb.SheetNames.includes('Estoque_Giro'));

  const pdf = buildAdegaPdfDocument(bundle);
  assert.ok(pdf.getNumberOfPages() >= 1);
});

// 15. Segurança Multi-tenant & Verificação da Migration SQL
test('Etapa 8 [15/16]: Migration SQL impõe auth.uid(), acesso ativo, RBAC e segmento Adega sem expor dados cross-tenant', () => {
  const sql = fs.readFileSync(
    path.resolve(
      process.cwd(),
      'supabase/migrations/20261129100000_etapa8_adega_dashboard_reports.sql',
    ),
    'utf8',
  );

  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.adega_get_reports_bundle'));
  assert.ok(sql.includes('SECURITY DEFINER'));
  assert.ok(sql.includes('SET search_path = pg_catalog, public'));
  assert.ok(sql.includes('auth.uid()'));
  assert.ok(sql.includes('public.has_active_tenant_access(p_tenant_id)'));
  assert.ok(sql.includes("public.has_tenant_role(p_tenant_id, ARRAY['owner', 'admin', 'manager'])"));
  assert.ok(sql.includes('public.is_adega_tenant(p_tenant_id)'));
  assert.ok(sql.includes('REVOKE ALL ON FUNCTION public.adega_get_reports_bundle(uuid, date, date, date, date, date) FROM PUBLIC, anon;'));
  assert.ok(sql.includes('GRANT EXECUTE ON FUNCTION public.adega_get_reports_bundle(uuid, date, date, date, date, date) TO authenticated, service_role;'));
});

// 16. Preservação dos dados históricos (produtos/categorias editados ou removidos)
test('Etapa 8 [16/16]: Preserva snapshots históricos de nomes e custos mesmo após alteração ou desativação do produto', () => {
  const fx = buildFixtures();
  const bundle = computeAdegaAnalyticsBundle({
    establishmentName: 'Adega Real Manaus',
    ...fx,
    settings: SETTINGS,
    filters: { preset: 'thisMonth' },
    now: new Date('2026-11-29T18:00:00Z'),
  });

  const inactiveProdRow = bundle.productSales.find((p) => p.productId === 'prod_desativado');
  assert.ok(inactiveProdRow);
  assert.equal(inactiveProdRow.name, 'Vodka Edição Antiga (Snapshot Original)');
  assert.equal(inactiveProdRow.active, false);
  assert.equal(inactiveProdRow.directSalesRevenue, 90);

  const removedProdRow = bundle.productSales.find((p) => p.productId === 'prod_removido_999');
  assert.ok(removedProdRow);
  assert.equal(removedProdRow.isHistoricalSnapshotOnly, true);
  assert.equal(removedProdRow.category, 'Produtos (histórico)');
  assert.equal(removedProdRow.estimatedCost, 40);
});
