import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as XLSX from 'xlsx';
import type {
  AdegaIntegratedProductInput,
  ProductInput,
  ProductRecord,
} from '../types/finance';
import {
  invokeMgwAiProductIntake,
  MgwAiServiceError,
  type MgwAiIntakeResponse,
  type NormalizedIntakeItem,
} from './mgwAiProductIntakeService';
import {
  buildDraftReviewItems,
  evaluateDraftItemValidation,
  parseSpreadsheetBufferToIntakePayload,
  prepareAudioBufferForIntake,
  prepareImageBufferForIntake,
  saveAiDraftBatch,
} from '../utils/mgwAiProductIntake';
import { ProductsCombosManager } from '../components/ProductsCombosManager';
import { MgwAiProductIntakeModal } from '../components/MgwAiProductIntakeModal';

const TENANT_A_ID = '11111111-1111-4111-8111-111111111111';
const TENANT_B_ID = '22222222-2222-4222-8222-222222222222';

function makeExistingProduct(overrides: Partial<ProductRecord> = {}): ProductRecord {
  return {
    id: overrides.id ?? 'prod-existing-1',
    name: overrides.name ?? 'Heineken Long Neck 330ml',
    category: overrides.category ?? 'Cervejas',
    unitPrice: overrides.unitPrice ?? 9.5,
    costPrice: overrides.costPrice ?? 5.8,
    countsAsXSalada: overrides.countsAsXSalada ?? false,
    active: overrides.active ?? true,
    trackStock: overrides.trackStock ?? true,
    barcode: overrides.barcode ?? '7896045506217',
    brand: overrides.brand ?? 'Heineken',
    saleUnit: overrides.saleUnit ?? 'unidade',
    packageType: overrides.packageType ?? 'individual',
    unitsPerPackage: overrides.unitsPerPackage ?? 1,
    createdAtMs: overrides.createdAtMs ?? 1730455200000,
    updatedAtMs: overrides.updatedAtMs ?? 1730455200000,
    ownerId: overrides.ownerId ?? 'owner-1',
  };
}

function makeIntakeItem(overrides: Partial<NormalizedIntakeItem> = {}): NormalizedIntakeItem {
  return {
    index: overrides.index ?? 0,
    name: overrides.name !== undefined ? overrides.name : 'Gin Rocks 1L',
    category: overrides.category !== undefined ? overrides.category : 'Destilados',
    unitPrice: overrides.unitPrice !== undefined ? overrides.unitPrice : 49.9,
    costPrice: overrides.costPrice !== undefined ? overrides.costPrice : 32.0,
    description: overrides.description ?? null,
    brand: overrides.brand !== undefined ? overrides.brand : 'Rocks',
    barcode: overrides.barcode !== undefined ? overrides.barcode : '7891112223334',
    volumeValue: overrides.volumeValue !== undefined ? overrides.volumeValue : 1000,
    volumeUnit: overrides.volumeUnit !== undefined ? overrides.volumeUnit : 'ml',
    saleUnit: overrides.saleUnit ?? 'garrafa',
    packageType: overrides.packageType ?? 'individual',
    unitsPerPackage: overrides.unitsPerPackage ?? 1,
    trackStock: overrides.trackStock !== undefined ? overrides.trackStock : true,
    initialStock: overrides.initialStock !== undefined ? overrides.initialStock : 12,
    expiryDate: overrides.expiryDate ?? null,
    sourceSnippet: overrides.sourceSnippet ?? 'Gin Rocks 1L R$ 49,90',
    identifiedFields: overrides.identifiedFields ?? ['name', 'category', 'unitPrice'],
    suggestedFields: overrides.suggestedFields ?? ['brand'],
    missingFields: overrides.missingFields ?? [],
    confidence: overrides.confidence ?? 'high',
    warnings: overrides.warnings ?? [],
    ambiguities: overrides.ambiguities ?? [],
    duplicateMatch: overrides.duplicateMatch ?? null,
  };
}

test('1. Chama Edge Function autenticada com JWT, valida tenantId e bloqueia sandbox/erros HTTP', async () => {
  let capturedFn = '';
  let capturedToken = '';
  let capturedBody: Record<string, unknown> = {};

  const sampleResponse: MgwAiIntakeResponse = {
    tenantId: TENANT_A_ID,
    segment: 'adega',
    mode: 'text',
    model: 'gemini-2.5-flash',
    transcription: null,
    summary: {
      totalItems: 1,
      highConfidenceCount: 1,
      mediumConfidenceCount: 0,
      lowConfidenceCount: 0,
      itemsWithMissingFields: 0,
      itemsWithWarnings: 0,
    },
    warnings: [],
    items: [makeIntakeItem()],
    persisted: false,
  };

  // Mesmo se alguém injetasse campo extra `segment`, o cliente nunca envia para o backend
  const dirtyPayload = {
    tenantId: TENANT_A_ID.toUpperCase(),
    mode: 'text' as const,
    text: 'Gin Rocks 1L 49,90',
    segment: 'lanchonete',
  };

  const result = await invokeMgwAiProductIntake(dirtyPayload, {
    isDemoActive: () => false,
    getAccessToken: async () => 'jwt-token-supabase-123',
    invokeEdgeFunction: async ({ functionName, body, accessToken }) => {
      capturedFn = functionName;
      capturedToken = accessToken;
      capturedBody = body as unknown as Record<string, unknown>;
      return { data: sampleResponse, error: null };
    },
  });

  assert.equal(capturedFn, 'mgw-ai-product-intake');
  assert.equal(capturedToken, 'jwt-token-supabase-123');
  assert.equal(capturedBody.tenantId, TENANT_A_ID);
  assert.equal('segment' in capturedBody, false);
  assert.equal(result.persisted, false);
  assert.equal(result.segment, 'adega');

  // Demo Sandbox bloqueado
  await assert.rejects(
    () =>
      invokeMgwAiProductIntake(
        { tenantId: TENANT_A_ID, mode: 'text', text: 'Teste' },
        { isDemoActive: () => true },
      ),
    (err: unknown) =>
      err instanceof MgwAiServiceError && err.status === 403 && err.code === 'demo_mode_unsupported',
  );

  // Sessão ausente bloqueada (401)
  await assert.rejects(
    () =>
      invokeMgwAiProductIntake(
        { tenantId: TENANT_A_ID, mode: 'text', text: 'Teste' },
        { isDemoActive: () => false, getAccessToken: async () => null },
      ),
    (err: unknown) =>
      err instanceof MgwAiServiceError && err.status === 401 && err.code === 'missing_token',
  );

  // Divergência de tenantId na resposta rejeitada (isolamento multi-tenant)
  await assert.rejects(
    () =>
      invokeMgwAiProductIntake(
        { tenantId: TENANT_A_ID, mode: 'text', text: 'Teste' },
        {
          isDemoActive: () => false,
          getAccessToken: async () => 'jwt-ok',
          invokeEdgeFunction: async () => ({
            data: { ...sampleResponse, tenantId: TENANT_B_ID },
            error: null,
          }),
        },
      ),
    (err: unknown) =>
      err instanceof MgwAiServiceError && err.status === 403 && err.code === 'tenant_mismatch',
  );

  // Mapeamento de erros HTTP (429 / 403 / 503)
  await assert.rejects(
    () =>
      invokeMgwAiProductIntake(
        { tenantId: TENANT_A_ID, mode: 'text', text: 'Teste' },
        {
          isDemoActive: () => false,
          getAccessToken: async () => 'jwt-ok',
          invokeEdgeFunction: async () => ({
            data: null,
            error: {
              context: {
                status: 429,
                json: async () => ({
                  code: 'rate_limit_exceeded',
                  error: 'Limite temporário atingido.',
                }),
              },
            },
          }),
        },
      ),
    (err: unknown) =>
      err instanceof MgwAiServiceError &&
      err.status === 429 &&
      err.code === 'rate_limit_exceeded' &&
      err.message.includes('Limite temporário'),
  );
});

test('2 & 3. Prepara imagens com validação estrita de MIME e tamanho (<= 4 MB)', () => {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]);
  const prepared = prepareImageBufferForIntake({
    id: 'img-1',
    fileName: 'tabela-bebidas.jpg',
    mimeType: 'image/jpg',
    buffer: bytes.buffer,
  });

  assert.equal(prepared.mimeType, 'image/jpeg');
  assert.equal(prepared.byteLength, 6);
  assert.ok(prepared.dataBase64.length > 0);

  assert.throws(
    () =>
      prepareImageBufferForIntake({
        id: 'img-bad-mime',
        fileName: 'arquivo.pdf',
        mimeType: 'application/pdf',
        buffer: bytes.buffer,
      }),
    /JPG, PNG ou WebP/,
  );

  const oversized = new ArrayBuffer(4 * 1024 * 1024 + 1);
  assert.throws(
    () =>
      prepareImageBufferForIntake({
        id: 'img-huge',
        fileName: 'foto.png',
        mimeType: 'image/png',
        buffer: oversized,
      }),
    /4 MB/,
  );
});

test('4. Lê planilhas CSV e XLSX com segurança e rejeita arquivos fora dos limites', () => {
  // CSV
  const csv = 'Nome,Categoria,Preco,Custo\nVodka Smirnoff 998ml,Destilados,45.90,29.50\nGelo 5kg,Gelos,14.00,6.00';
  const csvBytes = new TextEncoder().encode(csv);
  const parsedCsv = parseSpreadsheetBufferToIntakePayload(
    csvBytes.buffer,
    'produtos-adega.csv',
  );

  assert.deepEqual(parsedCsv.headers, ['Nome', 'Categoria', 'Preco', 'Custo']);
  assert.equal(parsedCsv.totalDataRows, 2);
  assert.equal(parsedCsv.rows[0][0], 'Vodka Smirnoff 998ml');
  assert.equal(parsedCsv.payload.rows?.length, 2);

  // XLSX real gerado via biblioteca oficial
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Produto', 'Categoria', 'Valor', 'Codigo'],
    ['Skol Latão 473ml', 'Cervejas', '5,50', '7891149103300'],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Cardapio');
  const xlsxOut = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  const parsedXlsx = parseSpreadsheetBufferToIntakePayload(xlsxOut, 'lista.xlsx');
  assert.equal(parsedXlsx.sheetName, 'Cardapio');
  assert.equal(parsedXlsx.rows[0][0], 'Skol Latão 473ml');
  assert.equal(parsedXlsx.rows[0][2], '5,50');

  // Acima de 100 linhas bloqueado
  const tooManyRowsCsv = [
    'Nome,Preco',
    ...Array.from({ length: 101 }, (_, i) => `Produto ${i + 1},10.00`),
  ].join('\n');
  assert.throws(
    () =>
      parseSpreadsheetBufferToIntakePayload(
        new TextEncoder().encode(tooManyRowsCsv).buffer,
        'grande.csv',
      ),
    /acima do limite de 100 linhas/,
  );

  // Extensão inválida bloqueada
  assert.throws(
    () => parseSpreadsheetBufferToIntakePayload(csvBytes.buffer, 'lista.txt'),
    /CSV.*Excel/,
  );
});

test('5. Prepara áudio gravado ou enviado com normalização de codec e limite de 6 MB', () => {
  const bytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x99]);
  const prepared = prepareAudioBufferForIntake({
    fileName: 'gravacao-produtos.webm',
    mimeType: 'audio/webm;codecs=opus',
    buffer: bytes.buffer,
  });

  assert.equal(prepared.mimeType, 'audio/webm');
  assert.equal(prepared.byteLength, 5);
  assert.ok(prepared.dataBase64.length > 0);

  const oversized = new ArrayBuffer(6 * 1024 * 1024 + 1);
  assert.throws(
    () =>
      prepareAudioBufferForIntake({
        fileName: 'longo.mp3',
        mimeType: 'audio/mpeg',
        buffer: oversized,
      }),
    /6 MB/,
  );
});

test('6. UI exibe Cadastrar com IA apenas com permissão catalog:write e preserva fluxo manual + 4 modos', () => {
  const baseProps = {
    workspaceId: TENANT_A_ID,
    businessSegment: 'adega' as const,
    products: [makeExistingProduct()],
    combos: [],
    defaultXSaladaPrice: 28,
    onCreateProduct: async () => 'p-new',
    onUpdateProduct: async () => undefined,
    onCreateCombo: async () => 'c-new',
    onUpdateCombo: async () => undefined,
    onSeedCatalog: async () => undefined,
  };

  const ownerHtml = renderToStaticMarkup(
    createElement(ProductsCombosManager, {
      ...baseProps,
      canWriteCatalog: true,
    }),
  );
  assert.match(ownerHtml, /Cadastrar com IA/);
  assert.match(ownerHtml, /Novo Produto/);

  const staffHtml = renderToStaticMarkup(
    createElement(ProductsCombosManager, {
      ...baseProps,
      canWriteCatalog: false,
    }),
  );
  assert.doesNotMatch(staffHtml, /Cadastrar com IA/);
  assert.match(staffHtml, /Novo Produto/);

  const modalHtml = renderToStaticMarkup(
    createElement(MgwAiProductIntakeModal, {
      open: true,
      workspaceId: TENANT_A_ID,
      businessSegment: 'adega',
      existingProducts: [makeExistingProduct()],
      selectableCategories: ['Destilados', 'Cervejas'],
      onCreateProduct: async () => 'p-1',
      onClose: () => undefined,
    }),
  );
  assert.match(modalHtml, /MGW AI · Cadastro Assistido de Produtos/);
  assert.match(modalHtml, /Texto/);
  assert.match(modalHtml, /Imagem/);
  assert.match(modalHtml, /Planilha/);
  assert.match(modalHtml, /Áudio/);
  assert.match(modalHtml, /Analisar com MGW AI/);
});

test('7 & 8. Constrói rascunhos sem inventar preço, destaca campos faltantes/ambíguos e detecta duplicidades', () => {
  const existing = [
    makeExistingProduct({
      id: 'prod-1',
      name: 'Heineken Long Neck 330ml',
      barcode: '7896045506217',
    }),
  ];

  const drafts = buildDraftReviewItems(
    [
      makeIntakeItem({
        index: 0,
        name: 'Energético Red Bull 250ml',
        category: 'Energéticos',
        unitPrice: null, // IA não inventa preço
        missingFields: ['unitPrice'],
        confidence: 'low',
        ambiguities: ['Preço de venda não informado no texto'],
        warnings: ['Verifique se é unidade ou fardo'],
      }),
      makeIntakeItem({
        index: 1,
        name: 'Heineken Long Neck 330ml',
        barcode: '7896045506217',
        unitPrice: 9.9,
      }),
      makeIntakeItem({
        index: 2,
        name: 'Água Mineral 500ml',
        category: 'Águas',
        unitPrice: 3.5,
      }),
      makeIntakeItem({
        index: 3,
        name: 'Agua Mineral 500ml', // duplicado no próprio lote (sem acento)
        category: 'Águas',
        unitPrice: 3.5,
      }),
    ],
    'adega',
  );

  assert.equal(drafts[0].unitPrice, '');
  const v0 = evaluateDraftItemValidation(drafts[0], drafts, existing, 'adega');
  assert.deepEqual(v0.missingFields, ['unitPrice']);
  assert.equal(v0.isReadyToSave, false);
  assert.equal(v0.needsAttention, true);

  const v1 = evaluateDraftItemValidation(drafts[1], drafts, existing, 'adega');
  assert.equal(v1.duplicateCatalogMatch?.matchType, 'barcode');
  assert.equal(v1.isReadyToSave, false);

  const v2 = evaluateDraftItemValidation(drafts[2], drafts, existing, 'adega');
  assert.equal(v2.batchDuplicateName, true);
  assert.equal(v2.isReadyToSave, false);
});

test('9, 10 & 11. Salvamento em lote exige aprovação, respeita Adega/Lanchonete, zera initialStock e recupera falha parcial', async () => {
  // 9. Itens desmarcados (cancelamento/exclusão de seleção) não gravam nada
  const adegaCalls: AdegaIntegratedProductInput[] = [];
  const legacyCalls: ProductInput[] = [];

  const draftsAdega = buildDraftReviewItems(
    [
      makeIntakeItem({
        index: 0,
        name: 'Vodka Absolut 1L',
        category: 'Destilados',
        unitPrice: 119.9,
        initialStock: 24, // mesmo se mencionado, nunca deve gerar movimentação inicial automática
      }),
      makeIntakeItem({
        index: 1,
        name: 'Whisky Red Label 1L',
        category: 'Destilados',
        unitPrice: 109.9,
        barcode: null,
      }),
    ],
    'adega',
  );

  // Usuário desmarca tudo -> zero gravações
  const noneSelected = draftsAdega.map((d) => ({ ...d, selected: false }));
  const cancelSummary = await saveAiDraftBatch(noneSelected, {
    segment: 'adega',
    existingProducts: [],
    onCreateProduct: async (input) => {
      legacyCalls.push(input);
      return 'legacy-1';
    },
    onSaveAdegaIntegratedProduct: async (input) => {
      adegaCalls.push(input);
      return {
        productId: 'adega-1',
        categoryId: 'cat-1',
        created: true,
        trackStock: input.trackStock,
        initialStockApplied: 0,
        movementId: null,
      };
    },
  });
  assert.equal(cancelSummary.totalAttempted, 0);
  assert.equal(adegaCalls.length, 0);
  assert.equal(legacyCalls.length, 0);

  // 10 & 11. Adega: item 1 salva com initialStock = null; item 2 falha; retry tenta só item 2
  let shouldFailSecond = true;
  const firstRun = await saveAiDraftBatch(draftsAdega, {
    segment: 'adega',
    existingProducts: [],
    onCreateProduct: async (input) => {
      legacyCalls.push(input);
      return 'legacy-unexpected';
    },
    onSaveAdegaIntegratedProduct: async (input) => {
      if (shouldFailSecond && input.name.includes('Red Label')) {
        throw new Error('Falha transitória de rede no item 2');
      }
      adegaCalls.push(input);
      return {
        productId: `adega-${adegaCalls.length}`,
        categoryId: 'cat-1',
        created: true,
        trackStock: input.trackStock,
        initialStockApplied: 0,
        movementId: null,
      };
    },
    onItemResult: (outcome) => {
      const target = draftsAdega.find((d) => d.localId === outcome.localId);
      if (target) {
        if (outcome.status === 'saved') {
          target.saveStatus = 'saved';
          target.savedProductId = outcome.productId;
        } else {
          target.saveStatus = 'error';
          target.saveError = outcome.error;
        }
      }
    },
  });

  assert.equal(firstRun.savedCount, 1);
  assert.equal(firstRun.failedCount, 1);
  assert.equal(adegaCalls.length, 1);
  assert.equal(adegaCalls[0].initialStock, null); // ZERO movimentação automática
  assert.equal(legacyCalls.length, 0);

  // Retry após falha parcial: NÃO regrava Vodka Absolut, grava apenas Whisky Red Label
  shouldFailSecond = false;
  const retryRun = await saveAiDraftBatch(draftsAdega, {
    segment: 'adega',
    existingProducts: [makeExistingProduct({ id: 'adega-1', name: 'Vodka Absolut 1L', barcode: '7891112223334' })],
    onCreateProduct: async () => 'legacy-unexpected',
    onSaveAdegaIntegratedProduct: async (input) => {
      adegaCalls.push(input);
      return {
        productId: `adega-${adegaCalls.length}`,
        categoryId: 'cat-1',
        created: true,
        trackStock: input.trackStock,
        initialStockApplied: 0,
        movementId: null,
      };
    },
  });

  assert.equal(retryRun.totalAttempted, 1);
  assert.equal(retryRun.savedCount, 1);
  assert.equal(adegaCalls.length, 2);
  assert.equal(adegaCalls[1].name, 'Whisky Red Label 1L');
  assert.equal(adegaCalls[1].initialStock, null);

  // Lanchonete usa onCreateProduct oficial preservando regras de lanchonete
  const draftsLanchonete = buildDraftReviewItems(
    [
      makeIntakeItem({
        index: 0,
        name: 'X-Bacon Artesanal',
        category: 'Lanche',
        unitPrice: 34.5,
        saleUnit: 'long_neck', // unidade exclusiva de adega -> normalizada para unidade em lanchonete
        brand: 'Interna',
      }),
    ],
    'lanchonete',
  );
  draftsLanchonete[0].countsAsXSalada = true;

  const lanchoneteSummary = await saveAiDraftBatch(draftsLanchonete, {
    segment: 'lanchonete',
    existingProducts: [],
    onCreateProduct: async (input) => {
      legacyCalls.push(input);
      return 'lanche-1';
    },
  });

  assert.equal(lanchoneteSummary.savedCount, 1);
  assert.equal(legacyCalls.length, 1);
  assert.equal(legacyCalls[0].name, 'X-Bacon Artesanal');
  assert.equal(legacyCalls[0].saleUnit, 'unidade');
  assert.equal(legacyCalls[0].countsAsXSalada, true);
  assert.equal(legacyCalls[0].brand, undefined);
});

test('12. Isolamento multi-tenant e auditoria de segurança do frontend MGW AI', () => {
  // Tenant B pode cadastrar produto com nome existente apenas no Tenant A
  const tenantAProducts = [makeExistingProduct({ name: 'Cerveja Stella 330ml', ownerId: TENANT_A_ID })];
  const tenantBProducts = [makeExistingProduct({ name: 'Água Tônica 350ml', barcode: null, ownerId: TENANT_B_ID })];
  const draft = buildDraftReviewItems(
    [makeIntakeItem({ name: 'Cerveja Stella 330ml', barcode: null, unitPrice: 8.5 })],
    'adega',
  );

  const inTenantA = evaluateDraftItemValidation(draft[0], draft, tenantAProducts, 'adega');
  const inTenantB = evaluateDraftItemValidation(draft[0], draft, tenantBProducts, 'adega');
  assert.equal(inTenantA.duplicateCatalogMatch?.matchType, 'name');
  assert.equal(inTenantB.duplicateCatalogMatch, null);
  assert.equal(inTenantB.isReadyToSave, true);

  // Auditoria estática dos arquivos da Fase 2: sem GEMINI_API_KEY, sem @google/genai, sem Firebase
  const filesToCheck = [
    path.resolve(process.cwd(), 'src/services/mgwAiProductIntakeService.ts'),
    path.resolve(process.cwd(), 'src/utils/mgwAiProductIntake.ts'),
    path.resolve(process.cwd(), 'src/components/MgwAiProductIntakeModal.tsx'),
    path.resolve(process.cwd(), 'src/components/ProductsCombosManager.tsx'),
  ];

  for (const filePath of filesToCheck) {
    const content = fs.readFileSync(filePath, 'utf8');
    assert.doesNotMatch(content, /GEMINI_API_KEY/);
    assert.doesNotMatch(content, /@google\/genai/);
    assert.doesNotMatch(content, /firebase/i);
  }
});
