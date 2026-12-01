import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as XLSX from 'xlsx';
import type { AdegaIntegratedProductInput, ProductRecord } from '../types/finance';
import type {
  MgwAiIntakeRequestPayload,
  MgwAiIntakeResponse,
  NormalizedIntakeItem,
} from './mgwAiProductIntakeService';
import {
  applyAiOrganizationSuggestionsToDrafts,
  buildDraftReviewItems,
  buildDraftReviewItemsFromChunkedEntries,
  evaluateDraftItemValidation,
  mergeRecoveredBatchItemsIntoDrafts,
  saveAiDraftBatch,
} from '../utils/mgwAiProductIntake';
import {
  applyBulkEditToDrafts,
  buildImageIntakeBatches,
  computeNameSimilarityScore,
  evaluateDataQualityChecks,
  executeChunkedIntakeAnalysis,
  findBestCatalogSimilarityMatch,
  getDraftRecoveryStorageKey,
  hasValidEanCheckDigit,
  parseRecoverableDrafts,
  parseSpreadsheetBufferToIntakeBatches,
  serializeRecoverableDrafts,
  splitTextIntoIntakeBatches,
  suggestCategoryFromCatalog,
  suggestUnitAndPackageFromName,
} from '../utils/mgwAiProductIntelligence';
import { MgwAiProductIntakeModal } from '../components/MgwAiProductIntakeModal';

const TENANT_A_ID = '11111111-1111-4111-8111-111111111111';
const TENANT_B_ID = '22222222-2222-4222-8222-222222222222';

function makeProduct(overrides: Partial<ProductRecord> = {}): ProductRecord {
  return {
    id: overrides.id ?? 'prod-1',
    name: overrides.name ?? 'Heineken Long Neck 330ml',
    category: overrides.category ?? 'Cervejas',
    unitPrice: overrides.unitPrice ?? 9.5,
    costPrice: overrides.costPrice ?? 5.5,
    countsAsXSalada: overrides.countsAsXSalada ?? false,
    active: overrides.active ?? true,
    trackStock: overrides.trackStock ?? true,
    barcode: overrides.barcode !== undefined ? overrides.barcode : '7896045506217',
    brand: overrides.brand ?? 'Heineken',
    saleUnit: overrides.saleUnit ?? 'long_neck',
    packageType: overrides.packageType ?? 'individual',
    unitsPerPackage: overrides.unitsPerPackage ?? 1,
    createdAtMs: overrides.createdAtMs ?? 1730455200000,
    updatedAtMs: overrides.updatedAtMs ?? 1730455200000,
    ownerId: overrides.ownerId ?? TENANT_A_ID,
  };
}

function makeItem(overrides: Partial<NormalizedIntakeItem> = {}): NormalizedIntakeItem {
  return {
    index: overrides.index ?? 0,
    name: overrides.name !== undefined ? overrides.name : 'Brahma Duplo Malte 350ml',
    category: overrides.category !== undefined ? overrides.category : '',
    unitPrice: overrides.unitPrice !== undefined ? overrides.unitPrice : 5.5,
    costPrice: overrides.costPrice !== undefined ? overrides.costPrice : null,
    description: overrides.description ?? null,
    brand: overrides.brand !== undefined ? overrides.brand : '',
    barcode: overrides.barcode !== undefined ? overrides.barcode : null,
    volumeValue: overrides.volumeValue !== undefined ? overrides.volumeValue : null,
    volumeUnit: overrides.volumeUnit !== undefined ? overrides.volumeUnit : null,
    saleUnit: overrides.saleUnit ?? 'unidade',
    packageType: overrides.packageType ?? 'individual',
    unitsPerPackage: overrides.unitsPerPackage ?? 1,
    trackStock: overrides.trackStock !== undefined ? overrides.trackStock : true,
    initialStock: overrides.initialStock !== undefined ? overrides.initialStock : null,
    expiryDate: overrides.expiryDate ?? null,
    sourceSnippet: overrides.sourceSnippet ?? null,
    identifiedFields: overrides.identifiedFields ?? ['name', 'unitPrice'],
    suggestedFields: overrides.suggestedFields ?? [],
    missingFields: overrides.missingFields ?? [],
    confidence: overrides.confidence ?? 'high',
    warnings: overrides.warnings ?? [],
    ambiguities: overrides.ambiguities ?? [],
    duplicateMatch: overrides.duplicateMatch ?? null,
  };
}

function makeResponse(
  items: NormalizedIntakeItem[],
  segment: 'adega' | 'lanchonete' = 'adega',
): MgwAiIntakeResponse {
  return {
    tenantId: TENANT_A_ID,
    segment,
    mode: 'text',
    model: 'gemini-2.5-flash',
    transcription: null,
    summary: {
      totalItems: items.length,
      highConfidenceCount: items.length,
      mediumConfidenceCount: 0,
      lowConfidenceCount: 0,
      itemsWithMissingFields: 0,
      itemsWithWarnings: 0,
    },
    warnings: [],
    items,
    persisted: false,
  };
}

test('F3-A1. Divide listas de texto grandes (>100 linhas) preservando cabeçalhos de seção e linhas inteiras', () => {
  const lines: string[] = ['CERVEJAS:'];
  for (let i = 1; i <= 60; i += 1) {
    lines.push(`Cerveja Teste ${i} 350ml - R$ 5,50`);
  }
  lines.push('DESTILADOS:');
  for (let i = 1; i <= 55; i += 1) {
    lines.push(`Vodka Destilada ${i} 1L - R$ 45,00`);
  }

  const batches = splitTextIntoIntakeBatches({
    tenantId: TENANT_A_ID,
    text: lines.join('\n'),
  });

  assert.equal(batches.length, 3);
  assert.match(batches[0].payload.text ?? '', /^CERVEJAS:/);
  assert.match(batches[1].payload.text ?? '', /^Seção atual: CERVEJAS:/);
  assert.match(batches[1].payload.text ?? '', /DESTILADOS:/);
  assert.match(batches[2].payload.text ?? '', /^Seção atual: DESTILADOS:/);

  const combinedProductLines = batches.reduce((acc, b) => {
    const ls = (b.payload.text ?? '')
      .split('\n')
      .filter((l) => l.includes('R$ '));
    return acc + ls.length;
  }, 0);
  assert.equal(combinedProductLines, 115);
});

test('F3-A2. Divide planilhas XLSX grandes (140 linhas) e filas de imagens (>3 imagens) em lotes seguros', () => {
  const rows: string[][] = [['Produto', 'Categoria', 'Preco']];
  for (let i = 1; i <= 140; i += 1) {
    rows.push([`Produto Planilha ${i}`, 'Bebidas', `${(5 + i * 0.1).toFixed(2)}`]);
  }
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Catalogo');
  const xlsxBuffer = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

  const parsed = parseSpreadsheetBufferToIntakeBatches(
    xlsxBuffer,
    'catalogo-grande.xlsx',
    TENANT_A_ID,
  );
  assert.equal(parsed.totalDataRows, 140);
  assert.equal(parsed.batches.length, 3); // 60 + 60 + 20
  assert.equal(parsed.batches[0].payload.rows?.length, 60);
  assert.equal(parsed.batches[1].payload.rows?.length, 60);
  assert.equal(parsed.batches[2].payload.rows?.length, 20);
  assert.deepEqual(parsed.batches[2].payload.headers, ['Produto', 'Categoria', 'Preco']);

  const images = Array.from({ length: 5 }, (_, i) => ({
    mimeType: 'image/jpeg',
    dataBase64: `ZmFrZS1pbWct${i}`,
    byteLength: 500_000,
  }));
  const imgBatches = buildImageIntakeBatches({
    tenantId: TENANT_A_ID,
    images,
  });
  assert.equal(imgBatches.length, 2);
  assert.equal(imgBatches[0].payload.images?.length, 3);
  assert.equal(imgBatches[1].payload.images?.length, 2);
});

test('F3-A3 & F2. Executa lotes em sequência, tolera falha parcial e recupera apenas lote falho sem sobrescrever edições manuais', async () => {
  const lines = Array.from({ length: 100 }, (_, i) => `Item Grande ${i + 1} - R$ 10,00`);
  const batches = splitTextIntoIntakeBatches({
    tenantId: TENANT_A_ID,
    text: lines.join('\n'),
  });
  assert.equal(batches.length, 3);

  let failSecondBatch = true;
  const calledIndices: number[] = [];
  const progressSnapshots: number[] = [];

  const firstRun = await executeChunkedIntakeAnalysis(
    batches,
    async (payload: MgwAiIntakeRequestPayload) => {
      const text = payload.text ?? '';
      if (text.includes('Item Grande 46')) {
        calledIndices.push(1);
        if (failSecondBatch) {
          throw new Error('Timeout temporário no bloco 2');
        }
        return makeResponse([
          makeItem({ index: 0, name: 'Item Grande 46', unitPrice: 10 }),
          makeItem({ index: 1, name: 'Item Grande 47', unitPrice: 12 }),
        ]);
      }
      if (text.includes('Item Grande 1 - ')) {
        calledIndices.push(0);
        return makeResponse([
          makeItem({ index: 0, name: 'Item Grande 1', unitPrice: 10 }),
        ]);
      }
      calledIndices.push(2);
      return makeResponse([
        makeItem({ index: 0, name: 'Item Grande 91', unitPrice: 15 }),
      ]);
    },
    (p) => progressSnapshots.push(p.completedBatches),
  );

  assert.deepEqual(calledIndices, [0, 1, 2]);
  assert.equal(firstRun.items.length, 2);
  assert.equal(firstRun.failedBatches.length, 1);
  assert.equal(firstRun.failedBatches[0].batch.batchIndex, 1);
  assert.ok(progressSnapshots.includes(3));

  // Constrói rascunhos e simula usuário editando manualmente Item Grande 1
  const drafts = buildDraftReviewItemsFromChunkedEntries(firstRun.items, 'adega');
  drafts[0] = {
    ...drafts[0],
    name: 'Item Grande 1 Editado Manualmente',
    unitPrice: '19.90',
    userEditedFields: ['name', 'unitPrice'],
  };

  // Reprocessa APENAS o lote que falhou
  failSecondBatch = false;
  calledIndices.length = 0;
  const retryRun = await executeChunkedIntakeAnalysis(
    firstRun.failedBatches.map((f) => f.batch),
    async (payload) => {
      assert.match(payload.text ?? '', /Item Grande 46/);
      calledIndices.push(1);
      return makeResponse([
        makeItem({ index: 0, name: 'Item Grande 46', unitPrice: 10 }),
        makeItem({ index: 1, name: 'Item Grande 47', unitPrice: 12 }),
      ]);
    },
  );
  assert.deepEqual(calledIndices, [1]);
  assert.equal(retryRun.failedBatches.length, 0);

  const { mergedDrafts, addedCount } = mergeRecoveredBatchItemsIntoDrafts(
    drafts,
    retryRun.items,
    'adega',
  );
  assert.equal(addedCount, 2);
  assert.equal(mergedDrafts.length, 4);
  // Edição manual preservada e ordem de lote mantida
  assert.equal(mergedDrafts[0].name, 'Item Grande 1 Editado Manualmente');
  assert.equal(mergedDrafts[0].unitPrice, '19.90');
  assert.equal(mergedDrafts[1].name, 'Item Grande 46');
  assert.equal(mergedDrafts[2].name, 'Item Grande 47');
  assert.equal(mergedDrafts[3].name, 'Item Grande 91');

  // Reaplicar os mesmos itens recuperados não duplica (idempotente por traceKey)
  const secondMerge = mergeRecoveredBatchItemsIntoDrafts(
    mergedDrafts,
    retryRun.items,
    'adega',
  );
  assert.equal(secondMerge.addedCount, 0);
  assert.equal(secondMerge.mergedDrafts.length, 4);
});

test('F3-B. Detecta nomes semelhantes, variações de abreviação e código de barras sem falso positivo por volume', () => {
  const existing = [
    makeProduct({
      id: 'p-heineken',
      name: 'Heineken Long Neck 330ml',
      barcode: '7896045506217',
    }),
    makeProduct({
      id: 'p-coca-lata',
      name: 'Coca Cola Lata 350ml',
      barcode: '7894900010015',
    }),
    makeProduct({
      id: 'p-xsalada',
      name: 'X-Salada',
      barcode: null,
    }),
  ];

  // Heineken LN 330 ml ~= Heineken Long Neck 330ml
  const simHeineken = findBestCatalogSimilarityMatch({
    name: 'Heineken LN 330 ml',
    barcode: null,
    existingProducts: existing,
  });
  assert.ok(simHeineken);
  assert.equal(simHeineken.matchedId, 'p-heineken');
  assert.ok(simHeineken.similarityScore >= 0.85);

  // Coca Cola 2L NÃO colide com Coca Cola Lata 350ml
  assert.equal(computeNameSimilarityScore('Coca Cola 2L', 'Coca Cola Lata 350ml'), 0);

  // X Salada vs X-Salada reconhecido
  const simSalada = findBestCatalogSimilarityMatch({
    name: 'X Salada',
    existingProducts: existing,
  });
  assert.ok(simSalada);
  assert.equal(simSalada.matchedId, 'p-xsalada');

  // Em lote: barcode igual bloqueia; nome semelhante permite "Manter mesmo assim"
  const drafts = buildDraftReviewItems(
    [
      makeItem({ index: 0, name: 'Cerveja Nova', barcode: '7896045506217', category: 'Cervejas' }),
      makeItem({ index: 1, name: 'Heineken LN 330 ml', barcode: null, category: 'Cervejas' }),
    ],
    'adega',
  );
  const valBarcode = evaluateDraftItemValidation(drafts[0], drafts, existing, 'adega');
  assert.equal(valBarcode.duplicateCatalogMatch?.matchType, 'barcode');
  assert.equal(valBarcode.isReadyToSave, false);

  const valSimilarBeforeAck = evaluateDraftItemValidation(drafts[1], drafts, existing, 'adega');
  assert.equal(valSimilarBeforeAck.similarCatalogMatch?.matchedName, 'Heineken Long Neck 330ml');
  assert.equal(valSimilarBeforeAck.isReadyToSave, true);

  const ackDraft = {
    ...drafts[1],
    acknowledgedSimilarityKeys: ['cat:heineken long neck 330ml'],
  };
  const valSimilarAfterAck = evaluateDraftItemValidation(ackDraft, drafts, existing, 'adega');
  assert.equal(valSimilarAfterAck.similarCatalogMatch, null);
});

test('F3-C. Sugere apenas categorias existentes e unidades coerentes sem inventar preços ou sobrescrever usuário', () => {
  const existing = [
    makeProduct({ id: 'p-1', name: 'Skol Lata 350ml', category: 'Cervejas' }),
    makeProduct({ id: 'p-2', name: 'Red Bull Tradicional', category: 'Energéticos' }),
  ];

  // Sugere "Cervejas" existente quando vazio
  const sugCerveja = suggestCategoryFromCatalog({
    productName: 'Brahma Chopp 350ml',
    currentCategory: '',
    selectableCategories: ['Cervejas', 'Destilados', 'Energéticos'],
    existingProducts: existing,
  });
  assert.equal(sugCerveja?.category, 'Cervejas');
  assert.equal(sugCerveja?.isExistingCategory, true);

  // Padroniza singular "Cerveja" para "Cervejas" existente
  const sugSingular = suggestCategoryFromCatalog({
    productName: 'Corona 330ml',
    currentCategory: 'Cerveja',
    selectableCategories: ['Cervejas', 'Destilados'],
    existingProducts: existing,
  });
  assert.equal(sugSingular?.category, 'Cervejas');

  // Não inventa categoria se estabelecimento não tem correspondente
  const sugDesconhecida = suggestCategoryFromCatalog({
    productName: 'Carvão Vegetal 3kg',
    currentCategory: '',
    selectableCategories: ['Cervejas'],
    existingProducts: existing,
  });
  assert.equal(sugDesconhecida, null);

  // Adega: extrai volume e long_neck + fardo com 12
  const unitAdega = suggestUnitAndPackageFromName({
    name: 'Heineken Long Neck 330ml Fardo c/ 12',
    currentSaleUnit: 'unidade',
    currentPackageType: 'individual',
    currentUnitsPerPackage: '1',
    currentVolumeValue: '',
    currentVolumeUnit: '',
    segment: 'adega',
  });
  assert.equal(unitAdega?.saleUnit, 'long_neck');
  assert.equal(unitAdega?.packageType, 'fardo');
  assert.equal(unitAdega?.unitsPerPackage, '12');
  assert.equal(unitAdega?.volumeValue, '330');
  assert.equal(unitAdega?.volumeUnit, 'ml');

  // Lanchonete: nunca sugere unidade exclusiva de Adega nem volume
  const unitLanchonete = suggestUnitAndPackageFromName({
    name: 'Long Neck 330ml',
    currentSaleUnit: 'unidade',
    currentPackageType: 'individual',
    currentUnitsPerPackage: '1',
    currentVolumeValue: '',
    currentVolumeUnit: '',
    segment: 'lanchonete',
  });
  assert.equal(unitLanchonete?.saleUnit, 'garrafa');
  assert.equal(unitLanchonete?.volumeValue, undefined);

  // Aplicação automática em lote respeita userEditedFields e nunca inventa preço
  const drafts = buildDraftReviewItems(
    [
      makeItem({ index: 0, name: 'Heineken Long Neck 330ml', category: '', unitPrice: null }),
      makeItem({ index: 1, name: 'Skol Lata 350ml', category: '', unitPrice: null }),
    ],
    'adega',
  );
  drafts[0].category = 'Minha Categoria Manual';
  drafts[0].userEditedFields = ['category'];

  const { updatedDrafts } = applyAiOrganizationSuggestionsToDrafts(drafts, {
    segment: 'adega',
    selectableCategories: ['Cervejas', 'Destilados'],
    existingProducts: existing,
  });

  assert.equal(updatedDrafts[0].category, 'Minha Categoria Manual'); // preservada
  assert.equal(updatedDrafts[0].saleUnit, 'long_neck');
  assert.equal(updatedDrafts[0].unitPrice, ''); // preço nunca inventado
  assert.equal(updatedDrafts[1].category, 'Cervejas'); // preenchida da lista real
  assert.ok(updatedDrafts[1].suggestedFields.includes('category'));
});

test('F3-E. Sinaliza alertas de preço zerado, margem negativa, volume incompatível, EAN inválido e custo ausente', () => {
  assert.equal(hasValidEanCheckDigit('7896045506217'), true);
  assert.equal(hasValidEanCheckDigit('7896045506219'), false);

  const reportZero = evaluateDataQualityChecks({
    name: 'Produto Fardo c/ 12',
    unitPrice: '0',
    costPrice: '',
    saleUnit: 'kg',
    packageType: 'individual',
    unitsPerPackage: '1',
    volumeValue: '2',
    volumeUnit: 'ml',
    barcode: '7896045506219',
    segment: 'adega',
  });

  assert.ok(reportZero.suspiciousPriceWarnings.some((w) => w.includes('zerado')));
  assert.ok(reportZero.missingCostNotice?.includes('Custo não informado'));
  assert.ok(reportZero.consistencyWarnings.some((w) => w.includes('individual')));
  assert.ok(reportZero.consistencyWarnings.some((w) => w.includes('2 ml')));
  assert.ok(reportZero.consistencyWarnings.some((w) => w.includes('incompatível')));
  assert.ok(reportZero.barcodeCheckWarning?.includes('EAN'));

  const reportCostAbove = evaluateDataQualityChecks({
    name: 'Gin Importado 750ml',
    unitPrice: '80.00',
    costPrice: '95.00',
    saleUnit: 'garrafa',
    packageType: 'individual',
    unitsPerPackage: '1',
    volumeValue: '750',
    volumeUnit: 'ml',
    barcode: '',
    segment: 'adega',
  });
  assert.ok(reportCostAbove.suspiciousPriceWarnings.some((w) => w.includes('margem negativa')));
});

test('F3-D. Edição em massa altera apenas rascunhos selecionados não salvos, respeita segmento e preserva catálogo', () => {
  const drafts = buildDraftReviewItems(
    [
      makeItem({ index: 0, name: 'Item 1', category: '' }),
      makeItem({ index: 1, name: 'Item 2', category: '' }),
      makeItem({ index: 2, name: 'Item 3 Salvo', category: 'Original' }),
    ],
    'lanchonete',
  );
  drafts[0].selected = true;
  drafts[0].suggestedFields = ['category'];
  drafts[1].selected = false;
  drafts[2].selected = true;
  drafts[2].saveStatus = 'saved';

  const { updatedDrafts, affectedCount } = applyBulkEditToDrafts(
    drafts,
    {
      category: 'Lanches',
      saleUnit: 'long_neck', // inválido em lanchonete -> ignorado
      brand: 'Marca Adega', // ignorado em lanchonete
      trackStock: true, // ignorado em lanchonete
      active: false,
    },
    'lanchonete',
  );

  assert.equal(affectedCount, 1);
  assert.equal(updatedDrafts[0].category, 'Lanches');
  assert.equal(updatedDrafts[0].saleUnit, 'unidade'); // unidade não permitida ignorada
  assert.equal(updatedDrafts[0].brand, '');
  assert.equal(updatedDrafts[0].active, false);
  assert.ok(updatedDrafts[0].userEditedFields.includes('category'));
  assert.equal(updatedDrafts[0].suggestedFields.includes('category'), false);

  assert.equal(updatedDrafts[1].category, ''); // não selecionado intacto
  assert.equal(updatedDrafts[2].category, 'Original'); // já salvo intacto
});

test('F3-F. Recuperação de rascunhos isola tenants, exige aprovação para gravar e mantém segurança frontend', async () => {
  const drafts = buildDraftReviewItems(
    [
      makeItem({ index: 0, name: 'Gin Rocks 1L', category: 'Destilados', unitPrice: 49.9, initialStock: 20 }),
      makeItem({ index: 1, name: 'Produto Já Salvo', category: 'Destilados', unitPrice: 20 }),
    ],
    'adega',
  );
  drafts[1].saveStatus = 'saved';

  const keyA = getDraftRecoveryStorageKey(TENANT_A_ID);
  const keyB = getDraftRecoveryStorageKey(TENANT_B_ID);
  assert.notEqual(keyA, keyB);

  const serialized = serializeRecoverableDrafts({
    tenantId: TENANT_A_ID,
    segment: 'adega',
    drafts: drafts as unknown as Array<Record<string, unknown> & { saveStatus?: unknown }>,
  });
  assert.ok(serialized);

  // Só recupera rascunhos não salvos e somente para o tenant dono
  const parsedA = parseRecoverableDrafts(serialized, TENANT_A_ID);
  assert.ok(parsedA);
  assert.equal(parsedA.drafts.length, 1);
  assert.equal(parsedA.drafts[0].name, 'Gin Rocks 1L');

  const parsedCrossTenant = parseRecoverableDrafts(serialized, TENANT_B_ID);
  assert.equal(parsedCrossTenant, null);

  // Renderização do modal nunca grava sem confirmação do usuário
  let saveCalls = 0;
  const adegaSavedInputs: AdegaIntegratedProductInput[] = [];
  const modalHtml = renderToStaticMarkup(
    createElement(MgwAiProductIntakeModal, {
      open: true,
      workspaceId: TENANT_A_ID,
      businessSegment: 'adega',
      existingProducts: [makeProduct()],
      selectableCategories: ['Cervejas', 'Destilados'],
      onCreateProduct: async () => {
        saveCalls += 1;
        return 'p-unexpected';
      },
      onSaveAdegaIntegratedProduct: async (input) => {
        saveCalls += 1;
        adegaSavedInputs.push(input);
        return {
          productId: 'p-1',
          categoryId: 'cat-1',
          created: true,
          trackStock: input.trackStock,
          initialStockApplied: 0,
          movementId: null,
        };
      },
      onClose: () => undefined,
    }),
  );
  assert.match(modalHtml, /Analisar com MGW AI/);
  assert.equal(saveCalls, 0);

  // Confirmação explícita grava apenas selecionados não salvos e mantém initialStock = null
  const summary = await saveAiDraftBatch(drafts, {
    segment: 'adega',
    existingProducts: [],
    onCreateProduct: async () => 'unused',
    onSaveAdegaIntegratedProduct: async (input) => {
      adegaSavedInputs.push(input);
      return {
        productId: 'p-new',
        categoryId: 'cat-1',
        created: true,
        trackStock: input.trackStock,
        initialStockApplied: 0,
        movementId: null,
      };
    },
  });
  assert.equal(summary.totalAttempted, 1);
  assert.equal(summary.savedCount, 1);
  assert.equal(adegaSavedInputs[0].initialStock, null);

  // Auditoria estática de segurança nos arquivos da Fase 3
  const filesToAudit = [
    path.resolve(process.cwd(), 'src/utils/mgwAiProductIntelligence.ts'),
    path.resolve(process.cwd(), 'src/utils/mgwAiProductIntake.ts'),
    path.resolve(process.cwd(), 'src/components/MgwAiProductIntakeModal.tsx'),
    path.resolve(process.cwd(), 'src/services/mgwAiProductIntakeService.ts'),
  ];
  for (const filePath of filesToAudit) {
    const content = fs.readFileSync(filePath, 'utf8');
    assert.doesNotMatch(content, /GEMINI_API_KEY/);
    assert.doesNotMatch(content, /@google\/genai/);
    assert.doesNotMatch(content, /firebase/i);
  }
});
