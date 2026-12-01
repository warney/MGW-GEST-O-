import * as XLSX from 'xlsx';
import type {
  AdegaIntegratedProductInput,
  AdegaIntegratedProductResult,
  ProductInput,
  ProductPackageType,
  ProductRecord,
  ProductVolumeUnit,
} from '../types/finance';
import type { BusinessSegment } from '../types/segments';
import type {
  IntakeBinaryMediaPayload,
  IntakeConfidenceLevel,
  IntakeSpreadsheetPayload,
  NormalizedIntakeItem,
} from '../services/mgwAiProductIntakeService';
import {
  isValidBarcodeFormat,
  LEGACY_PRODUCT_SALE_UNITS,
  MAX_PRODUCT_MONEY_VALUE,
  MAX_PRODUCT_VOLUME_VALUE,
  MAX_UNITS_PER_PACKAGE,
  normalizeBarcodeInput,
  normalizeExpiryDateInput,
  normalizePackageType,
  normalizeSaleUnit,
  normalizeVolumeUnit,
  parseLocaleDecimalInput,
  validateUniversalProductInput,
} from './universalProducts';
import { roundCurrency } from './finance';
import {
  type CategorySuggestionResult,
  type DataQualityReport,
  evaluateDataQualityChecks,
  findBatchSimilarityConflict,
  findBestCatalogSimilarityMatch,
  type SimilarityMatchResult,
  suggestCategoryFromCatalog,
  suggestUnitAndPackageFromName,
  type UnitAndPackageSuggestion,
} from './mgwAiProductIntelligence';

export const AI_MAX_TEXT_CHARS = 20_000;
export const AI_MAX_SPREADSHEET_ROWS = 100;
export const AI_MAX_SPREADSHEET_COLS = 25;
export const AI_MAX_SPREADSHEET_CELL_CHARS = 300;
export const AI_MAX_SPREADSHEET_SERIALIZED_CHARS = 30_000;
export const AI_MAX_IMAGES = 3;
export const AI_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const AI_MAX_TOTAL_IMAGES_BYTES = 6 * 1024 * 1024;
export const AI_MAX_AUDIO_BYTES = 6 * 1024 * 1024;

export const AI_ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export const AI_ALLOWED_AUDIO_MIME_TYPES = [
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
] as const;

export interface ParsedSpreadsheetPreview {
  fileName: string;
  sheetName: string;
  headers: string[];
  rows: string[][];
  totalDataRows: number;
  payload: IntakeSpreadsheetPayload;
}

export interface PreparedImageItem extends IntakeBinaryMediaPayload {
  id: string;
  fileName: string;
  byteLength: number;
  previewUrl?: string;
}

export interface PreparedAudioItem extends IntakeBinaryMediaPayload {
  fileName: string;
  byteLength: number;
  previewUrl?: string;
}

export type DraftSaveStatus = 'pending' | 'saving' | 'saved' | 'error';

export interface AiDraftReviewItem {
  localId: string;
  sourceIndex: number;
  selected: boolean;
  name: string;
  category: string;
  unitPrice: string;
  costPrice: string;
  description: string;
  brand: string;
  barcode: string;
  volumeValue: string;
  volumeUnit: string;
  saleUnit: string;
  packageType: ProductPackageType;
  unitsPerPackage: string;
  trackStock: boolean;
  expiryDate: string;
  active: boolean;
  countsAsXSalada: boolean;
  mentionedInitialStockHint: number | null;
  sourceSnippet: string | null;
  identifiedFields: string[];
  suggestedFields: string[];
  aiWarnings: string[];
  aiAmbiguities: string[];
  aiConfidence: IntakeConfidenceLevel;
  saveStatus: DraftSaveStatus;
  saveError?: string;
  savedProductId?: string;
  // Rastreabilidade e proteção de rascunhos (Fase 3)
  batchIndex: number;
  batchLabel: string;
  traceKey: string;
  userEditedFields: string[];
  acknowledgedSimilarityKeys: string[];
}

export interface DraftValidationResult {
  missingFields: Array<'name' | 'category' | 'unitPrice'>;
  fieldErrors: string[];
  warnings: string[];
  duplicateCatalogMatch: {
    matchedName: string;
    matchType: 'barcode' | 'name';
  } | null;
  similarCatalogMatch: SimilarityMatchResult | null;
  similarBatchMatch: {
    matchedLocalId: string;
    matchedName: string;
    matchType: 'barcode' | 'exact_name' | 'similar_name';
    similarityScore: number;
    reason: string;
  } | null;
  batchDuplicateName: boolean;
  suggestedCategoryHint: CategorySuggestionResult | null;
  suggestedUnitHint: UnitAndPackageSuggestion | null;
  qualityReport: DataQualityReport;
  isNewCategoryCreation: boolean;
  isReadyToSave: boolean;
  needsAttention: boolean;
}

export interface BatchSaveItemOutcome {
  localId: string;
  name: string;
  status: 'saved' | 'failed';
  productId?: string;
  error?: string;
}

export interface BatchSaveSummary {
  totalAttempted: number;
  savedCount: number;
  failedCount: number;
  outcomes: BatchSaveItemOutcome[];
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
}

export function normalizeTextMatchKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function encodeArrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function normalizeImageMimeType(rawMime: string, fileName = ''): string | null {
  const cleanMime = rawMime.split(';')[0].trim().toLowerCase();
  if (cleanMime === 'image/jpg') return 'image/jpeg';
  if ((AI_ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(cleanMime)) {
    return cleanMime;
  }
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return null;
}

export function normalizeAudioMimeType(rawMime: string, fileName = ''): string | null {
  const cleanMime = rawMime.split(';')[0].trim().toLowerCase();
  if (cleanMime === 'audio/x-wav' || cleanMime === 'audio/wave') return 'audio/wav';
  if (cleanMime === 'audio/x-m4a' || cleanMime === 'video/mp4') return 'audio/mp4';
  if ((AI_ALLOWED_AUDIO_MIME_TYPES as readonly string[]).includes(cleanMime)) {
    return cleanMime;
  }
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.webm')) return 'audio/webm';
  if (lower.endsWith('.mp4') || lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.ogg') || lower.endsWith('.oga')) return 'audio/ogg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  return null;
}

export function prepareImageBufferForIntake(params: {
  id: string;
  fileName: string;
  mimeType: string;
  buffer: ArrayBuffer;
  previewUrl?: string;
}): PreparedImageItem {
  const normalizedMime = normalizeImageMimeType(params.mimeType, params.fileName);
  if (!normalizedMime) {
    throw new Error(
      `Formato inválido em "${params.fileName}". Envie apenas imagens JPG, PNG ou WebP.`,
    );
  }
  const byteLength = params.buffer.byteLength;
  if (byteLength <= 0) {
    throw new Error(`A imagem "${params.fileName}" está vazia.`);
  }
  if (byteLength > AI_MAX_IMAGE_BYTES) {
    throw new Error(
      `A imagem "${params.fileName}" excede o limite de 4 MB por arquivo.`,
    );
  }

  return {
    id: params.id,
    fileName: params.fileName,
    mimeType: normalizedMime,
    dataBase64: encodeArrayBufferToBase64(params.buffer),
    byteLength,
    previewUrl: params.previewUrl,
  };
}

export function prepareAudioBufferForIntake(params: {
  fileName: string;
  mimeType: string;
  buffer: ArrayBuffer;
  previewUrl?: string;
}): PreparedAudioItem {
  const normalizedMime = normalizeAudioMimeType(params.mimeType, params.fileName);
  if (!normalizedMime) {
    throw new Error(
      `Formato de áudio não suportado ("${params.fileName}"). Utilize WebM, MP3, MP4/M4A, OGG ou WAV.`,
    );
  }
  const byteLength = params.buffer.byteLength;
  if (byteLength <= 0) {
    throw new Error('O áudio selecionado está vazio.');
  }
  if (byteLength > AI_MAX_AUDIO_BYTES) {
    throw new Error('O áudio excede o limite máximo de 6 MB por envio.');
  }

  return {
    fileName: params.fileName,
    mimeType: normalizedMime,
    dataBase64: encodeArrayBufferToBase64(params.buffer),
    byteLength,
    previewUrl: params.previewUrl,
  };
}

export function parseSpreadsheetBufferToIntakePayload(
  buffer: ArrayBuffer,
  fileName: string,
): ParsedSpreadsheetPreview {
  const lower = fileName.trim().toLowerCase();
  if (!lower.endsWith('.csv') && !lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
    throw new Error(
      'Formato de planilha inválido. Utilize arquivos CSV (.csv) ou Excel (.xlsx / .xls).',
    );
  }

  if (buffer.byteLength <= 0) {
    throw new Error('A planilha selecionada está vazia.');
  }
  if (buffer.byteLength > 5 * 1024 * 1024) {
    throw new Error('O arquivo de planilha excede o limite de 5 MB.');
  }

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(new Uint8Array(buffer), {
      type: 'array',
      cellFormula: false,
      cellHTML: false,
      cellStyles: false,
    });
  } catch {
    throw new Error('Não foi possível ler esta planilha. Verifique se o arquivo não está corrompido.');
  }

  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('A planilha não possui abas válidas.');
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawMatrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: '',
    blankrows: false,
  });

  const nonEmptyRows = rawMatrix
    .map((row) =>
      (Array.isArray(row) ? row : [])
        .slice(0, AI_MAX_SPREADSHEET_COLS)
        .map((cell) =>
          String(cell ?? '')
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
            .trim()
            .slice(0, AI_MAX_SPREADSHEET_CELL_CHARS),
        ),
    )
    .filter((row) => row.some((cell) => cell.length > 0));

  if (nonEmptyRows.length === 0) {
    throw new Error('A planilha não contém linhas preenchidas para extração.');
  }

  const maxDetectedCols = rawMatrix.reduce(
    (max, row) => Math.max(max, Array.isArray(row) ? row.length : 0),
    0,
  );
  if (maxDetectedCols > AI_MAX_SPREADSHEET_COLS) {
    throw new Error(
      `A planilha possui ${maxDetectedCols} colunas, acima do limite de ${AI_MAX_SPREADSHEET_COLS} colunas por análise.`,
    );
  }

  let headers: string[] = [];
  let dataRows = nonEmptyRows;
  if (nonEmptyRows.length > 1) {
    headers = nonEmptyRows[0];
    dataRows = nonEmptyRows.slice(1);
  }

  if (dataRows.length > AI_MAX_SPREADSHEET_ROWS) {
    throw new Error(
      `A planilha possui ${dataRows.length} linhas de produtos, acima do limite de ${AI_MAX_SPREADSHEET_ROWS} linhas por envio. Divida em lotes menores.`,
    );
  }

  const serializedLength =
    headers.join(' | ').length +
    dataRows.reduce((acc, row) => acc + row.join(' | ').length + 12, 0);
  if (serializedLength > AI_MAX_SPREADSHEET_SERIALIZED_CHARS) {
    throw new Error(
      'O volume de texto da planilha excede o limite de 30.000 caracteres por envio.',
    );
  }

  return {
    fileName,
    sheetName: firstSheetName,
    headers,
    rows: dataRows,
    totalDataRows: dataRows.length,
    payload: {
      sheetName: firstSheetName.slice(0, 80),
      headers,
      rows: dataRows,
    },
  };
}

export function buildDraftReviewItems(
  items: readonly NormalizedIntakeItem[],
  segment: BusinessSegment,
  meta: { batchIndex?: number; batchLabel?: string } = {},
): AiDraftReviewItem[] {
  const batchIndex = meta.batchIndex ?? 0;
  const batchLabel = meta.batchLabel ?? 'Lote principal';

  return items.map((item, idx) => {
    const cleanSaleUnit =
      segment === 'lanchonete'
        ? (LEGACY_PRODUCT_SALE_UNITS as readonly string[]).includes(item.saleUnit)
          ? item.saleUnit
          : 'unidade'
        : normalizeSaleUnit(item.saleUnit);

    return {
      localId: `ai_draft_${batchIndex}_${idx}_${Math.random().toString(36).slice(2, 8)}`,
      sourceIndex: item.index,
      selected: true,
      name: item.name ?? '',
      category: item.category ?? '',
      unitPrice: item.unitPrice !== null ? String(item.unitPrice) : '',
      costPrice: item.costPrice !== null ? String(item.costPrice) : '',
      description: item.description ?? '',
      brand: segment === 'adega' ? (item.brand ?? '') : '',
      barcode: segment === 'adega' ? (item.barcode ?? '') : '',
      volumeValue:
        segment === 'adega' && item.volumeValue !== null ? String(item.volumeValue) : '',
      volumeUnit: segment === 'adega' ? (item.volumeUnit ?? '') : '',
      saleUnit: cleanSaleUnit,
      packageType: normalizePackageType(item.packageType),
      unitsPerPackage: String(
        item.unitsPerPackage && item.unitsPerPackage >= 1 ? item.unitsPerPackage : 1,
      ),
      trackStock: segment === 'adega' ? item.trackStock !== false : false,
      expiryDate: segment === 'adega' ? (item.expiryDate ?? '') : '',
      active: true,
      countsAsXSalada: false,
      mentionedInitialStockHint:
        segment === 'adega' && item.initialStock !== null ? item.initialStock : null,
      sourceSnippet: item.sourceSnippet,
      identifiedFields: [...item.identifiedFields],
      suggestedFields: [...item.suggestedFields],
      aiWarnings: [...item.warnings],
      aiAmbiguities: [...item.ambiguities],
      aiConfidence: item.confidence,
      saveStatus: 'pending',
      batchIndex,
      batchLabel,
      traceKey: `b${batchIndex}_i${idx}_${item.index}`,
      userEditedFields: [],
      acknowledgedSimilarityKeys: [],
    };
  });
}

export function buildDraftReviewItemsFromChunkedEntries(
  entries: ReadonlyArray<{
    item: NormalizedIntakeItem;
    batchIndex: number;
    batchLabel: string;
    traceKey: string;
  }>,
  segment: BusinessSegment,
): AiDraftReviewItem[] {
  return entries.map((entry, idx) => {
    const built = buildDraftReviewItems([entry.item], segment, {
      batchIndex: entry.batchIndex,
      batchLabel: entry.batchLabel,
    })[0];
    return {
      ...built,
      localId: `ai_draft_${entry.traceKey}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      traceKey: entry.traceKey,
    };
  });
}

export function mergeRecoveredBatchItemsIntoDrafts(
  existingDrafts: readonly AiDraftReviewItem[],
  recoveredEntries: ReadonlyArray<{
    item: NormalizedIntakeItem;
    batchIndex: number;
    batchLabel: string;
    traceKey: string;
  }>,
  segment: BusinessSegment,
): { mergedDrafts: AiDraftReviewItem[]; addedCount: number } {
  const existingTraceKeys = new Set(existingDrafts.map((d) => d.traceKey));
  const freshEntries = recoveredEntries.filter((e) => !existingTraceKeys.has(e.traceKey));
  if (freshEntries.length === 0) {
    return { mergedDrafts: [...existingDrafts], addedCount: 0 };
  }
  const nextItems = buildDraftReviewItemsFromChunkedEntries(freshEntries, segment);
  const merged = [...existingDrafts, ...nextItems].sort(
    (a, b) => a.batchIndex - b.batchIndex || a.sourceIndex - b.sourceIndex,
  );
  return { mergedDrafts: merged, addedCount: nextItems.length };
}

export function applyAiOrganizationSuggestionsToDrafts(
  drafts: readonly AiDraftReviewItem[],
  params: {
    segment: BusinessSegment;
    selectableCategories: readonly string[];
    existingProducts: readonly ProductRecord[];
    onlySelected?: boolean;
  },
): { updatedDrafts: AiDraftReviewItem[]; appliedCount: number } {
  let appliedCount = 0;
  const updatedDrafts = drafts.map((draft) => {
    if (draft.saveStatus === 'saved') return draft;
    if (params.onlySelected && !draft.selected) return draft;

    const editedSet = new Set(draft.userEditedFields);
    const next: AiDraftReviewItem = {
      ...draft,
      suggestedFields: [...draft.suggestedFields],
    };
    let changed = false;

    if (!editedSet.has('category')) {
      const catSug = suggestCategoryFromCatalog({
        productName: draft.name,
        currentCategory: draft.category,
        selectableCategories: params.selectableCategories,
        existingProducts: params.existingProducts,
      });
      if (catSug && catSug.category !== draft.category) {
        next.category = catSug.category;
        if (!next.suggestedFields.includes('category')) {
          next.suggestedFields.push('category');
        }
        changed = true;
      }
    }

    const unitSug = suggestUnitAndPackageFromName({
      name: draft.name,
      currentSaleUnit: draft.saleUnit,
      currentPackageType: draft.packageType,
      currentUnitsPerPackage: draft.unitsPerPackage,
      currentVolumeValue: draft.volumeValue,
      currentVolumeUnit: draft.volumeUnit,
      segment: params.segment,
    });
    if (unitSug) {
      if (unitSug.saleUnit && !editedSet.has('saleUnit')) {
        next.saleUnit = unitSug.saleUnit;
        if (!next.suggestedFields.includes('saleUnit')) next.suggestedFields.push('saleUnit');
        changed = true;
      }
      if (unitSug.packageType && !editedSet.has('packageType')) {
        next.packageType = unitSug.packageType;
        if (!next.suggestedFields.includes('packageType')) next.suggestedFields.push('packageType');
        changed = true;
      }
      if (unitSug.unitsPerPackage && !editedSet.has('unitsPerPackage')) {
        next.unitsPerPackage = unitSug.unitsPerPackage;
        if (!next.suggestedFields.includes('unitsPerPackage')) {
          next.suggestedFields.push('unitsPerPackage');
        }
        changed = true;
      }
      if (params.segment === 'adega') {
        if (unitSug.volumeValue && !editedSet.has('volumeValue')) {
          next.volumeValue = unitSug.volumeValue;
          if (!next.suggestedFields.includes('volumeValue')) next.suggestedFields.push('volumeValue');
          changed = true;
        }
        if (unitSug.volumeUnit && !editedSet.has('volumeUnit')) {
          next.volumeUnit = unitSug.volumeUnit;
          if (!next.suggestedFields.includes('volumeUnit')) next.suggestedFields.push('volumeUnit');
          changed = true;
        }
      }
    }

    if (changed) {
      appliedCount += 1;
    }
    return next;
  });

  return { updatedDrafts, appliedCount };
}

export function evaluateDraftItemValidation(
  draft: AiDraftReviewItem,
  allDrafts: readonly AiDraftReviewItem[],
  existingProducts: readonly ProductRecord[],
  segment: BusinessSegment,
  selectableCategories: readonly string[] = [],
): DraftValidationResult {
  const missingFields: Array<'name' | 'category' | 'unitPrice'> = [];
  const fieldErrors: string[] = [];
  const warnings: string[] = [...draft.aiWarnings];

  const cleanName = draft.name.trim();
  const cleanCategory = draft.category.trim();
  const cleanUnitPriceRaw = draft.unitPrice.trim();

  if (!cleanName) {
    missingFields.push('name');
  } else if (cleanName.length > 80) {
    fieldErrors.push('O nome deve ter no máximo 80 caracteres.');
  }

  if (!cleanCategory) {
    missingFields.push('category');
  } else if (cleanCategory.length > 60) {
    fieldErrors.push('A categoria deve ter no máximo 60 caracteres.');
  }

  if (!cleanUnitPriceRaw) {
    missingFields.push('unitPrice');
  } else {
    const parsedPrice = parseLocaleDecimalInput(cleanUnitPriceRaw);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0 || parsedPrice > MAX_PRODUCT_MONEY_VALUE) {
      fieldErrors.push('Preço de venda inválido (entre R$ 0,00 e R$ 100.000,00).');
    }
  }

  const cleanCostRaw = draft.costPrice.trim();
  if (cleanCostRaw) {
    const parsedCost = parseLocaleDecimalInput(cleanCostRaw);
    if (!Number.isFinite(parsedCost) || parsedCost < 0 || parsedCost > MAX_PRODUCT_MONEY_VALUE) {
      fieldErrors.push('Custo inválido (entre R$ 0,00 e R$ 100.000,00).');
    }
  }

  let cleanBarcode: string | null = null;
  if (segment === 'adega') {
    cleanBarcode = normalizeBarcodeInput(draft.barcode);
    if (cleanBarcode !== null && !isValidBarcodeFormat(cleanBarcode)) {
      fieldErrors.push('Código de barras deve conter de 8 a 14 dígitos numéricos.');
    }

    const volValRaw = draft.volumeValue.trim();
    const volUnitRaw = draft.volumeUnit.trim().toLowerCase();
    if (volValRaw || volUnitRaw) {
      if (!volValRaw || !volUnitRaw) {
        fieldErrors.push('Informe o valor e a unidade do volume juntos.');
      } else {
        const parsedVol = parseLocaleDecimalInput(volValRaw);
        if (!Number.isFinite(parsedVol) || parsedVol <= 0 || parsedVol > MAX_PRODUCT_VOLUME_VALUE) {
          fieldErrors.push('Volume deve ser maior que zero.');
        }
        if (!normalizeVolumeUnit(volUnitRaw)) {
          fieldErrors.push('Unidade de volume inválida.');
        }
      }
    }

    const expiryRaw = draft.expiryDate.trim();
    if (expiryRaw && !normalizeExpiryDateInput(expiryRaw)) {
      fieldErrors.push('Validade inválida (use AAAA-MM-DD).');
    }
  }

  const parsedUnits = Number(draft.unitsPerPackage.trim() || '1');
  if (
    !Number.isInteger(parsedUnits) ||
    parsedUnits < 1 ||
    parsedUnits > MAX_UNITS_PER_PACKAGE
  ) {
    fieldErrors.push('Unidades por embalagem deve ser inteiro entre 1 e 1.000.');
  }

  if (segment === 'lanchonete') {
    const cleanSaleUnit = normalizeSaleUnit(draft.saleUnit);
    if (!(LEGACY_PRODUCT_SALE_UNITS as readonly string[]).includes(cleanSaleUnit)) {
      fieldErrors.push('Unidade de venda não suportada no segmento Lanchonete.');
    }
  }

  // Duplicidade e semelhança inteligente (catálogo existente e lote atual)
  let duplicateCatalogMatch: DraftValidationResult['duplicateCatalogMatch'] = null;
  const catalogMatch = findBestCatalogSimilarityMatch({
    name: cleanName,
    barcode: segment === 'adega' ? cleanBarcode : null,
    existingProducts,
  });

  let similarCatalogMatch: SimilarityMatchResult | null = null;
  if (catalogMatch) {
    if (catalogMatch.matchType === 'barcode') {
      duplicateCatalogMatch = { matchedName: catalogMatch.matchedName, matchType: 'barcode' };
    } else if (catalogMatch.matchType === 'exact_name') {
      duplicateCatalogMatch = { matchedName: catalogMatch.matchedName, matchType: 'name' };
    } else {
      const ackKey = `cat:${normalizeTextMatchKey(catalogMatch.matchedName)}`;
      if (!(draft.acknowledgedSimilarityKeys ?? []).includes(ackKey)) {
        similarCatalogMatch = catalogMatch;
      }
    }
  }

  let batchDuplicateName = false;
  let similarBatchMatch: DraftValidationResult['similarBatchMatch'] = null;
  if (draft.selected && draft.saveStatus !== 'saved') {
    const batchConflict = findBatchSimilarityConflict({
      localId: draft.localId,
      name: cleanName,
      barcode: segment === 'adega' ? cleanBarcode : null,
      allDrafts,
    });
    if (batchConflict) {
      if (batchConflict.matchType === 'exact_name' || batchConflict.matchType === 'barcode') {
        batchDuplicateName = true;
        fieldErrors.push(batchConflict.reason);
      } else {
        const ackKey = `batch:${normalizeTextMatchKey(batchConflict.matchedName)}`;
        if (!(draft.acknowledgedSimilarityKeys ?? []).includes(ackKey)) {
          similarBatchMatch = batchConflict;
        }
      }
    }
  }

  // Sugestões inteligentes de categoria e unidade (sempre respeitando segmento e catálogo real)
  const suggestedCategoryHint = suggestCategoryFromCatalog({
    productName: cleanName,
    currentCategory: cleanCategory,
    selectableCategories,
    existingProducts,
  });

  const suggestedUnitHint = suggestUnitAndPackageFromName({
    name: cleanName,
    currentSaleUnit: draft.saleUnit,
    currentPackageType: draft.packageType,
    currentUnitsPerPackage: draft.unitsPerPackage,
    currentVolumeValue: draft.volumeValue,
    currentVolumeUnit: draft.volumeUnit,
    segment,
  });

  // Qualidade e consistência dos dados (nunca inventa valores)
  const qualityReport = evaluateDataQualityChecks({
    name: cleanName,
    unitPrice: draft.unitPrice,
    costPrice: draft.costPrice,
    saleUnit: draft.saleUnit,
    packageType: draft.packageType,
    unitsPerPackage: draft.unitsPerPackage,
    volumeValue: draft.volumeValue,
    volumeUnit: draft.volumeUnit,
    barcode: draft.barcode,
    segment,
  });

  for (const w of qualityReport.suspiciousPriceWarnings) {
    if (!warnings.includes(w)) warnings.push(w);
  }
  for (const w of qualityReport.consistencyWarnings) {
    if (!warnings.includes(w)) warnings.push(w);
  }
  if (qualityReport.barcodeCheckWarning && !warnings.includes(qualityReport.barcodeCheckWarning)) {
    warnings.push(qualityReport.barcodeCheckWarning);
  }

  const knownCategoriesSet = new Set(
    [...selectableCategories, ...existingProducts.map((p) => p.category)]
      .map((c) => normalizeTextMatchKey(c))
      .filter(Boolean),
  );
  const isNewCategoryCreation =
    Boolean(cleanCategory) &&
    knownCategoriesSet.size > 0 &&
    !knownCategoriesSet.has(normalizeTextMatchKey(cleanCategory));

  const isReadyToSave =
    missingFields.length === 0 &&
    fieldErrors.length === 0 &&
    duplicateCatalogMatch === null;

  const needsAttention =
    !isReadyToSave ||
    draft.aiConfidence === 'low' ||
    draft.aiAmbiguities.length > 0 ||
    warnings.length > 0 ||
    similarCatalogMatch !== null ||
    similarBatchMatch !== null;

  return {
    missingFields,
    fieldErrors,
    warnings,
    duplicateCatalogMatch,
    similarCatalogMatch,
    similarBatchMatch,
    batchDuplicateName,
    suggestedCategoryHint,
    suggestedUnitHint,
    qualityReport,
    isNewCategoryCreation,
    isReadyToSave,
    needsAttention,
  };
}

export interface SaveAiDraftBatchDependencies {
  segment: BusinessSegment;
  existingProducts: readonly ProductRecord[];
  onCreateProduct: (input: ProductInput) => Promise<string>;
  onSaveAdegaIntegratedProduct?: (
    input: AdegaIntegratedProductInput,
  ) => Promise<AdegaIntegratedProductResult>;
  onItemResult?: (outcome: BatchSaveItemOutcome) => void;
}

/**
 * Executa o salvamento em lote SOMENTE após aprovação explícita do usuário,
 * usando exclusivamente os fluxos oficiais de criação de produto do MGW Gestão.
 * Nunca altera produtos existentes, nunca altera estoque existente e nunca
 * cria movimentações automáticas de estoque (initialStock sempre null).
 */
export async function saveAiDraftBatch(
  drafts: readonly AiDraftReviewItem[],
  deps: SaveAiDraftBatchDependencies,
): Promise<BatchSaveSummary> {
  const candidates = drafts.filter(
    (d) => d.selected && d.saveStatus !== 'saved',
  );
  const outcomes: BatchSaveItemOutcome[] = [];
  const runtimeCatalog: ProductRecord[] = [...deps.existingProducts];

  for (const draft of candidates) {
    const validation = evaluateDraftItemValidation(
      draft,
      drafts,
      runtimeCatalog,
      deps.segment,
    );

    if (!validation.isReadyToSave) {
      const reason = validation.duplicateCatalogMatch
        ? `Produto já existe no catálogo ("${validation.duplicateCatalogMatch.matchedName}").`
        : validation.fieldErrors[0] ||
          `Preencha os campos obrigatórios: ${validation.missingFields
            .map((f) => (f === 'name' ? 'Nome' : f === 'category' ? 'Categoria' : 'Preço'))
            .join(', ')}.`;
      const outcome: BatchSaveItemOutcome = {
        localId: draft.localId,
        name: draft.name.trim() || 'Item sem nome',
        status: 'failed',
        error: reason,
      };
      outcomes.push(outcome);
      deps.onItemResult?.(outcome);
      continue;
    }

    try {
      const validatedProduct = validateUniversalProductInput(
        {
          name: draft.name,
          category: draft.category,
          unitPriceRaw: draft.unitPrice,
          costPriceRaw: draft.costPrice || undefined,
          description: draft.description,
          brand: deps.segment === 'adega' ? draft.brand : undefined,
          barcode: deps.segment === 'adega' ? draft.barcode : undefined,
          volumeValueRaw: deps.segment === 'adega' ? draft.volumeValue : undefined,
          volumeUnit: deps.segment === 'adega' ? draft.volumeUnit : undefined,
          saleUnit: draft.saleUnit,
          packageType: draft.packageType,
          unitsPerPackageRaw: draft.unitsPerPackage,
          countsAsXSalada:
            deps.segment === 'lanchonete' ? draft.countsAsXSalada : false,
          active: draft.active,
          trackStock: deps.segment === 'adega' ? draft.trackStock : false,
          expiryDate: deps.segment === 'adega' ? draft.expiryDate : undefined,
        },
        runtimeCatalog,
        { segment: deps.segment },
      );

      let createdId = '';

      if (deps.segment === 'adega' && deps.onSaveAdegaIntegratedProduct) {
        const integratedResult = await deps.onSaveAdegaIntegratedProduct({
          name: validatedProduct.name,
          category: validatedProduct.category,
          unitPrice: validatedProduct.unitPrice,
          costPrice: validatedProduct.costPrice ?? 0,
          saleUnit: validatedProduct.saleUnit ?? 'unidade',
          packageType: validatedProduct.packageType ?? 'individual',
          unitsPerPackage: validatedProduct.unitsPerPackage ?? 1,
          active: validatedProduct.active,
          trackStock: draft.trackStock,
          description: validatedProduct.description ?? '',
          brand: validatedProduct.brand ?? '',
          barcode: validatedProduct.barcode ?? null,
          internalCode: null,
          volumeValue: (validatedProduct.volumeValue ?? null) as number | null,
          volumeUnit: (validatedProduct.volumeUnit ?? null) as ProductVolumeUnit | null,
          expiryDate: validatedProduct.expiryDate ?? null,
          notes: '',
          imageUrl: '',
          imagePath: '',
          // Regra obrigatória: estoque inicial nunca é presumido ou lançado automaticamente pela IA
          initialStock: null,
          idempotencyKey: `ai_batch_${draft.localId}_${Date.now()}`,
        });
        createdId = integratedResult.productId;
      } else if (deps.segment === 'lanchonete') {
        const lanchoneteInput: ProductInput = {
          name: validatedProduct.name,
          category: validatedProduct.category,
          unitPrice: roundCurrency(validatedProduct.unitPrice),
          countsAsXSalada: Boolean(draft.countsAsXSalada),
          active: validatedProduct.active,
          imageUrl: '',
          imagePath: '',
          ...(validatedProduct.description
            ? { description: validatedProduct.description }
            : {}),
          ...(validatedProduct.costPrice && validatedProduct.costPrice > 0
            ? { costPrice: validatedProduct.costPrice }
            : {}),
          saleUnit: validatedProduct.saleUnit,
          packageType: validatedProduct.packageType,
          unitsPerPackage: validatedProduct.unitsPerPackage,
        };
        createdId = await deps.onCreateProduct(lanchoneteInput);
      } else {
        createdId = await deps.onCreateProduct(validatedProduct);
      }

      runtimeCatalog.push({
        id: createdId || draft.localId,
        name: validatedProduct.name,
        category: validatedProduct.category,
        unitPrice: validatedProduct.unitPrice,
        costPrice: validatedProduct.costPrice ?? 0,
        countsAsXSalada: validatedProduct.countsAsXSalada,
        active: validatedProduct.active,
        trackStock: deps.segment === 'adega' ? draft.trackStock : undefined,
        barcode: validatedProduct.barcode ?? null,
        brand: validatedProduct.brand ?? '',
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
        ownerId: '',
      });

      const outcome: BatchSaveItemOutcome = {
        localId: draft.localId,
        name: validatedProduct.name,
        status: 'saved',
        productId: createdId,
      };
      outcomes.push(outcome);
      deps.onItemResult?.(outcome);
    } catch (err) {
      const outcome: BatchSaveItemOutcome = {
        localId: draft.localId,
        name: draft.name.trim() || 'Item sem nome',
        status: 'failed',
        error:
          err instanceof Error
            ? err.message
            : 'Não foi possível salvar este item.',
      };
      outcomes.push(outcome);
      deps.onItemResult?.(outcome);
    }
  }

  const savedCount = outcomes.filter((o) => o.status === 'saved').length;
  const failedCount = outcomes.filter((o) => o.status === 'failed').length;

  return {
    totalAttempted: outcomes.length,
    savedCount,
    failedCount,
    outcomes,
  };
}
