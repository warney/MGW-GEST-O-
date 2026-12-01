import * as XLSX from 'xlsx';
import type {
  ProductPackageType,
  ProductRecord,
} from '../types/finance';
import type { BusinessSegment } from '../types/segments';
import type {
  IntakeBinaryMediaPayload,
  IntakeInputMode,
  IntakeSpreadsheetPayload,
  MgwAiIntakeRequestPayload,
  MgwAiIntakeResponse,
  NormalizedIntakeItem,
} from '../services/mgwAiProductIntakeService';
import {
  LEGACY_PRODUCT_SALE_UNITS,
  MAX_PRODUCT_MONEY_VALUE,
  normalizeBarcodeInput,
  normalizeVolumeUnit,
  parseLocaleDecimalInput,
  PRODUCT_SALE_UNITS,
} from './universalProducts';

export const AI_BATCH_TEXT_TARGET_CHARS = 7_500;
export const AI_BATCH_TEXT_MAX_LINES = 45;
export const AI_BATCH_TEXT_TOTAL_MAX_CHARS = 90_000;
export const AI_BATCH_SPREADSHEET_MAX_ROWS_PER_CALL = 60;
export const AI_BATCH_SPREADSHEET_MAX_CHARS_PER_CALL = 20_000;
export const AI_BATCH_SPREADSHEET_MAX_TOTAL_ROWS = 500;
export const AI_MAX_QUEUED_IMAGES = 6;
export const AI_MAX_ANALYSIS_BATCHES = 10;

export interface IntakeAnalysisBatchSpec {
  batchIndex: number;
  label: string;
  sourceItemEstimate: number;
  payload: MgwAiIntakeRequestPayload;
}

export interface FailedIntakeBatchInfo {
  batch: IntakeAnalysisBatchSpec;
  error: string;
}

export interface ChunkedAnalysisProgress {
  totalBatches: number;
  completedBatches: number;
  failedBatchesCount: number;
  extractedItemsCount: number;
  currentBatchLabel: string;
}

export interface ChunkedAnalysisResult {
  responses: Array<{
    batchIndex: number;
    label: string;
    response: MgwAiIntakeResponse;
  }>;
  items: Array<{
    item: NormalizedIntakeItem;
    batchIndex: number;
    batchLabel: string;
    traceKey: string;
  }>;
  failedBatches: FailedIntakeBatchInfo[];
  segment: BusinessSegment | null;
  transcriptions: string[];
  warnings: string[];
}

export interface ParsedSpreadsheetBatchResult {
  fileName: string;
  sheetName: string;
  headers: string[];
  previewRows: string[][];
  totalDataRows: number;
  batches: Array<{
    batchIndex: number;
    startRow: number;
    endRow: number;
    payload: IntakeSpreadsheetPayload;
  }>;
}

export interface SimilarityMatchResult {
  matchedId?: string;
  matchedName: string;
  matchType: 'barcode' | 'exact_name' | 'similar_name';
  similarityScore: number;
  reason: string;
}

export interface UnitAndPackageSuggestion {
  saleUnit?: string;
  packageType?: ProductPackageType;
  unitsPerPackage?: string;
  volumeValue?: string;
  volumeUnit?: string;
  reason: string;
}

export interface CategorySuggestionResult {
  category: string;
  isExistingCategory: boolean;
  reason: string;
}

export interface DataQualityReport {
  suspiciousPriceWarnings: string[];
  consistencyWarnings: string[];
  missingCostNotice: string | null;
  barcodeCheckWarning: string | null;
}

export interface RecoverableDraftSnapshotV1 {
  version: 1;
  tenantId: string;
  segment: BusinessSegment;
  savedAtIso: string;
  drafts: Array<Record<string, unknown>>;
}

const ABBREVIATION_MAP: Record<string, string> = {
  'c/': 'com',
  cx: 'caixa',
  cxs: 'caixa',
  pct: 'pacote',
  pcts: 'pacote',
  pc: 'pacote',
  fd: 'fardo',
  fds: 'fardo',
  un: 'unidade',
  und: 'unidade',
  unid: 'unidade',
  grf: 'garrafa',
  gar: 'garrafa',
  lt: 'lata',
  lta: 'lata',
  ln: 'long neck',
  'l.n': 'long neck',
  refri: 'refrigerante',
  energ: 'energetico',
  cerv: 'cerveja',
  cig: 'cigarro',
  trad: 'tradicional',
  orig: 'original',
  esp: 'especial',
  desc: 'descartavel',
  plast: 'plastico',
};

const STOPWORDS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'com', 'para', 'em']);

function normalizeSimpleKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCompactVolumeUnits(raw: string): string {
  return raw
    .replace(/(\d+(?:[.,]\d+)?)\s*litros?\b/gi, (_, n: string) => {
      const val = Number(n.replace(',', '.'));
      return Number.isFinite(val) && val > 0 ? `${Math.round(val * 1000)}ml` : `${n}l`;
    })
    .replace(/(\d+(?:[.,]\d+)?)\s*l\b/gi, (_, n: string) => {
      const val = Number(n.replace(',', '.'));
      return Number.isFinite(val) && val > 0 ? `${Math.round(val * 1000)}ml` : `${n}l`;
    })
    .replace(/(\d+)\s*ml\b/gi, '$1ml')
    .replace(/(\d+(?:[.,]\d+)?)\s*kg\b/gi, (_, n: string) => {
      const val = Number(n.replace(',', '.'));
      return Number.isFinite(val) && val > 0 ? `${Math.round(val * 1000)}g` : `${n}kg`;
    })
    .replace(/(\d+)\s*g\b/gi, '$1g');
}

export function normalizeProductComparisonTokens(rawName: string): {
  canonicalText: string;
  tokens: string[];
  volumeSignatures: string[];
} {
  const base = normalizeCompactVolumeUnits(
    rawName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/c\//g, ' com ')
      .replace(/[()[\]{},.;:+/\\_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );

  const rawWords = base.split(' ').filter(Boolean);
  const expanded: string[] = [];
  for (const word of rawWords) {
    const mapped = ABBREVIATION_MAP[word] ?? word;
    for (const part of mapped.split(' ')) {
      if (part && !STOPWORDS.has(part)) {
        expanded.push(part);
      }
    }
  }

  const volumeSignatures = expanded.filter((t) => /^\d+(?:ml|g)$/.test(t));

  return {
    canonicalText: expanded.join(' '),
    tokens: expanded,
    volumeSignatures,
  };
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);

  for (let j = 0; j <= b.length; j += 1) {
    prev[j] = j;
  }

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j += 1) {
      prev[j] = curr[j];
    }
  }

  return prev[b.length];
}

export function computeNameSimilarityScore(nameA: string, nameB: string): number {
  const normA = normalizeProductComparisonTokens(nameA);
  const normB = normalizeProductComparisonTokens(nameB);

  if (!normA.canonicalText || !normB.canonicalText) return 0;
  if (normA.canonicalText === normB.canonicalText) return 1;

  // Se ambos explicitam volumes diferentes (ex.: 350ml vs 2000ml), evita falso positivo de duplicidade
  if (
    normA.volumeSignatures.length > 0 &&
    normB.volumeSignatures.length > 0 &&
    normA.volumeSignatures.join('|') !== normB.volumeSignatures.join('|')
  ) {
    return 0;
  }

  const setA = new Set(normA.tokens);
  const setB = new Set(normB.tokens);

  let intersection = 0;
  for (const tok of setA) {
    if (setB.has(tok)) intersection += 1;
  }
  const union = new Set([...setA, ...setB]).size;
  const jaccard = union > 0 ? intersection / union : 0;

  const maxLen = Math.max(normA.canonicalText.length, normB.canonicalText.length);
  const dist = levenshteinDistance(normA.canonicalText, normB.canonicalText);
  const editRatio = maxLen > 0 ? Math.max(0, 1 - dist / maxLen) : 0;

  // Considera prefixo/subconjunto apenas quando há pelo menos 2 tokens em comum
  const subsetBonus =
    intersection >= 2 && (intersection === setA.size || intersection === setB.size)
      ? 0.86
      : 0;

  return Math.max(editRatio, jaccard * 0.65 + editRatio * 0.35, subsetBonus);
}

export function findBestCatalogSimilarityMatch(params: {
  name: string;
  barcode?: string | null;
  existingProducts: readonly ProductRecord[];
}): SimilarityMatchResult | null {
  const cleanBarcode = normalizeBarcodeInput(params.barcode ?? '');
  if (cleanBarcode) {
    const byBarcode = params.existingProducts.find(
      (p) => normalizeBarcodeInput(p.barcode) === cleanBarcode,
    );
    if (byBarcode) {
      return {
        matchedId: byBarcode.id,
        matchedName: byBarcode.name,
        matchType: 'barcode',
        similarityScore: 1,
        reason: `Mesmo código de barras (${cleanBarcode}) já cadastrado no catálogo.`,
      };
    }
  }

  const cleanName = params.name.trim();
  if (!cleanName) return null;

  const exactKey = normalizeSimpleKey(cleanName);
  const exactMatch = params.existingProducts.find(
    (p) => normalizeSimpleKey(p.name) === exactKey,
  );
  if (exactMatch) {
    return {
      matchedId: exactMatch.id,
      matchedName: exactMatch.name,
      matchType: 'exact_name',
      similarityScore: 1,
      reason: `Nome idêntico ao produto "${exactMatch.name}" já cadastrado.`,
    };
  }

  let bestMatch: SimilarityMatchResult | null = null;
  for (const prod of params.existingProducts) {
    const score = computeNameSimilarityScore(cleanName, prod.name);
    if (score >= 0.78 && (!bestMatch || score > bestMatch.similarityScore)) {
      const pct = Math.round(score * 100);
      bestMatch = {
        matchedId: prod.id,
        matchedName: prod.name,
        matchType: 'similar_name',
        similarityScore: score,
        reason: `Nome semelhante (${pct}%) ao produto "${prod.name}" do catálogo.`,
      };
    }
  }

  return bestMatch;
}

export function findBatchSimilarityConflict(params: {
  localId: string;
  name: string;
  barcode?: string | null;
  allDrafts: ReadonlyArray<{
    localId: string;
    name: string;
    barcode?: string;
    selected: boolean;
    saveStatus: string;
  }>;
}): {
  matchedLocalId: string;
  matchedName: string;
  matchType: 'barcode' | 'exact_name' | 'similar_name';
  similarityScore: number;
  reason: string;
} | null {
  const cleanBarcode = normalizeBarcodeInput(params.barcode ?? '');
  const cleanName = params.name.trim();
  const exactKey = cleanName ? normalizeSimpleKey(cleanName) : '';

  let bestSimilar: {
    matchedLocalId: string;
    matchedName: string;
    matchType: 'barcode' | 'exact_name' | 'similar_name';
    similarityScore: number;
    reason: string;
  } | null = null;

  for (const other of params.allDrafts) {
    if (
      other.localId === params.localId ||
      !other.selected ||
      other.saveStatus === 'saved'
    ) {
      continue;
    }

    const otherBarcode = normalizeBarcodeInput(other.barcode ?? '');
    if (cleanBarcode && otherBarcode && cleanBarcode === otherBarcode) {
      return {
        matchedLocalId: other.localId,
        matchedName: other.name || 'outro item',
        matchType: 'barcode',
        similarityScore: 1,
        reason: `Mesmo código de barras que outro item selecionado no lote ("${other.name}").`,
      };
    }

    const otherName = other.name.trim();
    if (!exactKey || !otherName) continue;

    if (normalizeSimpleKey(otherName) === exactKey) {
      return {
        matchedLocalId: other.localId,
        matchedName: otherName,
        matchType: 'exact_name',
        similarityScore: 1,
        reason: `Nome repetido em outro rascunho selecionado neste lote ("${otherName}").`,
      };
    }

    const score = computeNameSimilarityScore(cleanName, otherName);
    if (score >= 0.8 && (!bestSimilar || score > bestSimilar.similarityScore)) {
      bestSimilar = {
        matchedLocalId: other.localId,
        matchedName: otherName,
        matchType: 'similar_name',
        similarityScore: score,
        reason: `Semelhante (${Math.round(score * 100)}%) a outro rascunho selecionado ("${otherName}").`,
      };
    }
  }

  return bestSimilar;
}

// ============================================================================
// A. PROCESSAMENTO INTELIGENTE DE LISTAS GRANDES (CHUNKING + PROGRESSO)
// ============================================================================

function looksLikeSectionHeaderLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 50) return false;
  if (/\d+[,.]\d{2}/.test(trimmed) || /r\$/i.test(trimmed)) return false;
  return (
    /^(===|---|\[|#)/.test(trimmed) ||
    trimmed.endsWith(':') ||
    (trimmed === trimmed.toUpperCase() && /[A-ZÀ-Ú]{3,}/.test(trimmed) && !/\d/.test(trimmed))
  );
}

export function splitTextIntoIntakeBatches(params: {
  tenantId: string;
  text: string;
}): IntakeAnalysisBatchSpec[] {
  const cleanText = params.text.trim();
  if (!cleanText) {
    throw new Error('Digite ou cole os produtos antes de analisar.');
  }
  if (cleanText.length > AI_BATCH_TEXT_TOTAL_MAX_CHARS) {
    throw new Error(
      `A lista excede o máximo de ${AI_BATCH_TEXT_TOTAL_MAX_CHARS.toLocaleString('pt-BR')} caracteres por importação. Divida em duas importações.`,
    );
  }

  // Envio direto em lote único quando dentro do tamanho ideal para 1 chamada Gemini
  const rawLines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (
    cleanText.length <= AI_BATCH_TEXT_TARGET_CHARS &&
    rawLines.length <= AI_BATCH_TEXT_MAX_LINES
  ) {
    return [
      {
        batchIndex: 0,
        label: 'Lista completa',
        sourceItemEstimate: Math.max(1, rawLines.length),
        payload: {
          tenantId: params.tenantId,
          mode: 'text',
          text: cleanText,
        },
      },
    ];
  }

  // Divide preservando linhas inteiras e carregando cabeçalho de seção quando aplicável
  const chunks: Array<{ lines: string[]; headerContext: string | null }> = [];
  let currentLines: string[] = [];
  let currentChars = 0;
  let activeHeader: string | null = null;
  let chunkStartHeader: string | null = null;

  for (const line of rawLines) {
    if (looksLikeSectionHeaderLine(line)) {
      activeHeader = line;
    }

    const lineLen = line.length + 1;
    const wouldExceedChars =
      currentLines.length > 0 && currentChars + lineLen > AI_BATCH_TEXT_TARGET_CHARS;
    const wouldExceedLines = currentLines.length >= AI_BATCH_TEXT_MAX_LINES;

    if (wouldExceedChars || wouldExceedLines) {
      chunks.push({ lines: currentLines, headerContext: chunkStartHeader });
      currentLines = [];
      currentChars = 0;
      chunkStartHeader = activeHeader && !looksLikeSectionHeaderLine(line) ? activeHeader : null;
    }

    // Caso uma única linha gigantesca exceda o limite, fragmenta por separadores (; ou ,)
    if (line.length > AI_BATCH_TEXT_TARGET_CHARS) {
      const segments = line.split(/\s*[;|]\s*/).filter(Boolean);
      for (const seg of segments) {
        if (
          currentLines.length > 0 &&
          (currentChars + seg.length + 1 > AI_BATCH_TEXT_TARGET_CHARS ||
            currentLines.length >= AI_BATCH_TEXT_MAX_LINES)
        ) {
          chunks.push({ lines: currentLines, headerContext: chunkStartHeader });
          currentLines = [];
          currentChars = 0;
          chunkStartHeader = activeHeader;
        }
        const safeSeg = seg.slice(0, AI_BATCH_TEXT_TARGET_CHARS);
        currentLines.push(safeSeg);
        currentChars += safeSeg.length + 1;
      }
      continue;
    }

    currentLines.push(line);
    currentChars += lineLen;
  }

  if (currentLines.length > 0) {
    chunks.push({ lines: currentLines, headerContext: chunkStartHeader });
  }

  if (chunks.length > AI_MAX_ANALYSIS_BATCHES) {
    throw new Error(
      `A lista exigiria ${chunks.length} lotes, acima do limite seguro de ${AI_MAX_ANALYSIS_BATCHES} lotes por solicitação. Divida a lista em partes menores.`,
    );
  }

  return chunks.map((chunk, idx) => {
    const bodyLines =
      chunk.headerContext && !looksLikeSectionHeaderLine(chunk.lines[0] ?? '')
        ? [`Seção atual: ${chunk.headerContext}`, ...chunk.lines]
        : chunk.lines;

    return {
      batchIndex: idx,
      label: `Bloco ${idx + 1} de ${chunks.length}`,
      sourceItemEstimate: chunk.lines.length,
      payload: {
        tenantId: params.tenantId,
        mode: 'text',
        text: bodyLines.join('\n'),
      },
    };
  });
}

export function parseSpreadsheetBufferToIntakeBatches(
  buffer: ArrayBuffer,
  fileName: string,
  tenantId = '',
): ParsedSpreadsheetBatchResult {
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
    throw new Error(
      'Não foi possível ler esta planilha. Verifique se o arquivo não está corrompido.',
    );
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

  const maxDetectedCols = rawMatrix.reduce(
    (max, row) => Math.max(max, Array.isArray(row) ? row.length : 0),
    0,
  );
  if (maxDetectedCols > 25) {
    throw new Error(
      `A planilha possui ${maxDetectedCols} colunas, acima do limite de 25 colunas por análise.`,
    );
  }

  const nonEmptyRows = rawMatrix
    .map((row) =>
      (Array.isArray(row) ? row : [])
        .slice(0, 25)
        .map((cell) =>
          String(cell ?? '')
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
            .trim()
            .slice(0, 300),
        ),
    )
    .filter((row) => row.some((cell) => cell.length > 0));

  if (nonEmptyRows.length === 0) {
    throw new Error('A planilha não contém linhas preenchidas para extração.');
  }

  let headers: string[] = [];
  let dataRows = nonEmptyRows;
  if (nonEmptyRows.length > 1) {
    headers = nonEmptyRows[0];
    dataRows = nonEmptyRows.slice(1);
  }

  if (dataRows.length > AI_BATCH_SPREADSHEET_MAX_TOTAL_ROWS) {
    throw new Error(
      `A planilha possui ${dataRows.length} linhas de produtos. Para segurança e estabilidade, envie no máximo ${AI_BATCH_SPREADSHEET_MAX_TOTAL_ROWS} linhas por vez.`,
    );
  }

  const batches: ParsedSpreadsheetBatchResult['batches'] = [];
  let cursor = 0;

  while (cursor < dataRows.length) {
    const slice: string[][] = [];
    let serializedChars = headers.join(' | ').length + 40;

    while (cursor < dataRows.length && slice.length < AI_BATCH_SPREADSHEET_MAX_ROWS_PER_CALL) {
      const nextRow = dataRows[cursor];
      const nextCost = nextRow.join(' | ').length + 14;
      if (
        slice.length > 0 &&
        serializedChars + nextCost > AI_BATCH_SPREADSHEET_MAX_CHARS_PER_CALL
      ) {
        break;
      }
      slice.push(nextRow);
      serializedChars += nextCost;
      cursor += 1;
    }

    const startRow = cursor - slice.length + 1;
    const endRow = cursor;
    batches.push({
      batchIndex: batches.length,
      startRow,
      endRow,
      payload: {
        sheetName: firstSheetName.slice(0, 80),
        headers,
        rows: slice,
      },
    });
  }

  if (batches.length > AI_MAX_ANALYSIS_BATCHES) {
    throw new Error(
      `A planilha excede ${AI_MAX_ANALYSIS_BATCHES} lotes internos. Divida o arquivo para evitar bloqueio temporário de requisições.`,
    );
  }

  // Garante compatibilidade caso tenantId ainda seja preenchido ao montar os lotes de envio
  void tenantId;

  return {
    fileName,
    sheetName: firstSheetName,
    headers,
    previewRows: dataRows.slice(0, 5),
    totalDataRows: dataRows.length,
    batches,
  };
}

export function buildImageIntakeBatches(params: {
  tenantId: string;
  images: ReadonlyArray<IntakeBinaryMediaPayload & { byteLength: number }>;
}): IntakeAnalysisBatchSpec[] {
  if (params.images.length === 0) {
    throw new Error('Selecione ao menos 1 imagem para extrair os produtos.');
  }
  const batches: IntakeAnalysisBatchSpec[] = [];
  let current: IntakeBinaryMediaPayload[] = [];
  let currentBytes = 0;

  for (const img of params.images) {
    if (
      current.length >= 3 ||
      (current.length > 0 && currentBytes + img.byteLength > 6 * 1024 * 1024)
    ) {
      batches.push({
        batchIndex: batches.length,
        label: `Lote de imagens ${batches.length + 1}`,
        sourceItemEstimate: current.length,
        payload: {
          tenantId: params.tenantId,
          mode: 'image',
          images: current,
        },
      });
      current = [];
      currentBytes = 0;
    }
    current.push({ mimeType: img.mimeType, dataBase64: img.dataBase64 });
    currentBytes += img.byteLength;
  }

  if (current.length > 0) {
    batches.push({
      batchIndex: batches.length,
      label:
        batches.length === 0
          ? 'Imagens selecionadas'
          : `Lote de imagens ${batches.length + 1}`,
      sourceItemEstimate: current.length,
      payload: {
        tenantId: params.tenantId,
        mode: 'image',
        images: current,
      },
    });
  }

  return batches.map((b, idx) => ({
    ...b,
    label: batches.length > 1 ? `Lote de imagens ${idx + 1} de ${batches.length}` : b.label,
  }));
}

export async function executeChunkedIntakeAnalysis(
  batches: readonly IntakeAnalysisBatchSpec[],
  analyzeFn: (payload: MgwAiIntakeRequestPayload) => Promise<MgwAiIntakeResponse>,
  onProgress?: (progress: ChunkedAnalysisProgress) => void,
): Promise<ChunkedAnalysisResult> {
  const responses: ChunkedAnalysisResult['responses'] = [];
  const items: ChunkedAnalysisResult['items'] = [];
  const failedBatches: FailedIntakeBatchInfo[] = [];
  const transcriptions: string[] = [];
  const warnings: string[] = [];
  let authoritativeSegment: BusinessSegment | null = null;
  let completedCount = 0;

  for (const batch of batches) {
    onProgress?.({
      totalBatches: batches.length,
      completedBatches: completedCount,
      failedBatchesCount: failedBatches.length,
      extractedItemsCount: items.length,
      currentBatchLabel: batch.label,
    });

    try {
      const res = await analyzeFn(batch.payload);
      if (!authoritativeSegment) {
        authoritativeSegment = res.segment;
      }
      if (res.transcription) {
        transcriptions.push(res.transcription);
      }
      if (Array.isArray(res.warnings)) {
        for (const w of res.warnings) {
          if (w && !warnings.includes(w)) warnings.push(w);
        }
      }
      responses.push({
        batchIndex: batch.batchIndex,
        label: batch.label,
        response: res,
      });

      res.items.forEach((item, localPos) => {
        items.push({
          item,
          batchIndex: batch.batchIndex,
          batchLabel: batch.label,
          traceKey: `b${batch.batchIndex}_i${localPos}_${item.index}`,
        });
      });
    } catch (err) {
      failedBatches.push({
        batch,
        error:
          err instanceof Error
            ? err.message
            : `Falha ao processar ${batch.label}.`,
      });
    }

    completedCount += 1;
    onProgress?.({
      totalBatches: batches.length,
      completedBatches: completedCount,
      failedBatchesCount: failedBatches.length,
      extractedItemsCount: items.length,
      currentBatchLabel: batch.label,
    });
  }

  return {
    responses,
    items,
    failedBatches,
    segment: authoritativeSegment,
    transcriptions,
    warnings,
  };
}

// ============================================================================
// C. ORGANIZAÇÃO, CATEGORIZAÇÃO E SUGESTÃO DE UNIDADES
// ============================================================================

const CATEGORY_KEYWORD_GROUPS: ReadonlyArray<{
  keywords: string[];
  categoryCandidates: string[];
}> = [
  {
    keywords: ['heineken', 'skol', 'brahma', 'antarctica', 'budweiser', 'stella', 'corona', 'amstel', 'bohemia', 'spaten', 'itaipava', 'kaiser', 'cerveja', 'chopp'],
    categoryCandidates: ['cervejas', 'cerveja'],
  },
  {
    keywords: ['gin', 'vodka', 'whisky', 'whiskey', 'rum', 'tequila', 'cachaca', 'conhaque', 'campari', 'aperol', 'licor', 'destilado'],
    categoryCandidates: ['destilados', 'destilado'],
  },
  {
    keywords: ['red bull', 'monster', 'bally', 'tnt', 'fusion', 'energetico'],
    categoryCandidates: ['energeticos', 'energetico'],
  },
  {
    keywords: ['coca', 'guarana', 'pepsi', 'fanta', 'sprite', 'soda', 'tonica', 'agua', 'suco', 'del valle', 'h2oh', 'refrigerante'],
    categoryCandidates: ['refrigerantes', 'nao alcoolicos', 'bebidas', 'bebida'],
  },
  {
    keywords: ['vinho', 'espumante', 'prosecco', 'sangria', 'chandon'],
    categoryCandidates: ['vinhos', 'vinho'],
  },
  {
    keywords: ['cigarro', 'rothmans', 'marlboro', 'dunhill', 'lucky strike', 'palheiro', 'seda', 'piteira', 'essencia', 'narguile', 'carvao', 'tabacaria'],
    categoryCandidates: ['tabacaria', 'cigarros', 'cigarro', 'conveniencia'],
  },
  {
    keywords: ['gelo', 'copo', 'copos', 'canudo'],
    categoryCandidates: ['gelo & carvao', 'gelo', 'gelos', 'conveniencia', 'acessorios'],
  },
  {
    keywords: ['x-salada', 'x salada', 'x-bacon', 'x-tudo', 'hamburguer', 'burger', 'lanche', 'sanduiche', 'hot dog', 'cachorro quente'],
    categoryCandidates: ['lanche', 'lanches', 'hamburgueres', 'artesanal'],
  },
  {
    keywords: ['pastel', 'coxinha', 'esfiha', 'empada', 'salgado', 'kibe'],
    categoryCandidates: ['pastel', 'salgados', 'lanches'],
  },
  {
    keywords: ['porcao', 'batata frita', 'calabresa', 'frango a passarinho', 'anel de cebola'],
    categoryCandidates: ['porcoes', 'porcao'],
  },
];

export function suggestCategoryFromCatalog(params: {
  productName: string;
  currentCategory: string;
  selectableCategories: readonly string[];
  existingProducts: readonly ProductRecord[];
}): CategorySuggestionResult | null {
  const catalogCategories = Array.from(
    new Set(
      [
        ...params.selectableCategories,
        ...params.existingProducts.map((p) => p.category),
      ]
        .map((c) => c.trim())
        .filter(Boolean),
    ),
  );

  if (catalogCategories.length === 0) return null;

  const currentClean = params.currentCategory.trim();
  if (currentClean) {
    const currentKey = normalizeSimpleKey(currentClean);
    // Correspondência direta ou singular/plural com categoria real do estabelecimento
    const exactOrPlural = catalogCategories.find((cat) => {
      const k = normalizeSimpleKey(cat);
      return (
        k === currentKey ||
        `${k}s` === currentKey ||
        k === `${currentKey}s`
      );
    });
    if (exactOrPlural && exactOrPlural !== currentClean) {
      return {
        category: exactOrPlural,
        isExistingCategory: true,
        reason: `Padroniza para a categoria existente "${exactOrPlural}".`,
      };
    }
    return null;
  }

  // Categoria vazia: tentar deduzir exclusivamente a partir das categorias existentes no estabelecimento
  const nameKey = normalizeSimpleKey(params.productName);
  if (!nameKey) return null;

  for (const group of CATEGORY_KEYWORD_GROUPS) {
    if (!group.keywords.some((kw) => nameKey.includes(kw))) continue;
    for (const candidate of group.categoryCandidates) {
      const matched = catalogCategories.find(
        (cat) => normalizeSimpleKey(cat) === candidate || normalizeSimpleKey(cat).includes(candidate),
      );
      if (matched) {
        return {
          category: matched,
          isExistingCategory: true,
          reason: `Sugerida com base nas categorias existentes do estabelecimento ("${matched}").`,
        };
      }
    }
  }

  // Fallback: procurar produto existente no estabelecimento com palavra-chave relevante em comum
  const tokens = normalizeProductComparisonTokens(params.productName).tokens.filter(
    (t) => t.length >= 4 && !/^\d+$/.test(t),
  );
  if (tokens.length > 0) {
    const matchedProd = params.existingProducts.find((p) => {
      const pKey = normalizeSimpleKey(p.name);
      return tokens.some((t) => pKey.includes(t));
    });
    if (matchedProd?.category) {
      return {
        category: matchedProd.category,
        isExistingCategory: true,
        reason: `Categoria sugerida por semelhança com "${matchedProd.name}".`,
      };
    }
  }

  return null;
}

export function suggestUnitAndPackageFromName(params: {
  name: string;
  currentSaleUnit: string;
  currentPackageType: ProductPackageType;
  currentUnitsPerPackage: string;
  currentVolumeValue: string;
  currentVolumeUnit: string;
  segment: BusinessSegment;
}): UnitAndPackageSuggestion | null {
  const lower = normalizeSimpleKey(params.name);
  if (!lower) return null;

  const allowedUnits =
    params.segment === 'lanchonete' ? LEGACY_PRODUCT_SALE_UNITS : PRODUCT_SALE_UNITS;

  const suggestion: UnitAndPackageSuggestion = { reason: '' };
  const reasons: string[] = [];

  // Volume explícito no nome (apenas Adega preenche campos de volume)
  if (params.segment === 'adega' && !params.currentVolumeValue.trim()) {
    const volMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*(ml|l|kg|g)\b/);
    if (volMatch) {
      const numVal = volMatch[1].replace(',', '.');
      const unit = normalizeVolumeUnit(volMatch[2]);
      if (unit) {
        suggestion.volumeValue = numVal;
        suggestion.volumeUnit = unit;
        reasons.push(`volume ${numVal}${unit}`);
      }
    }
  }

  // Unidade de venda coerente
  let inferredSaleUnit: string | null = null;
  if (/\blong\s*neck\b|\bln\b/.test(lower)) {
    inferredSaleUnit = params.segment === 'adega' ? 'long_neck' : 'garrafa';
  } else if (/\blata\b|\blatao\b|\blatinha\b|\blta\b/.test(lower)) {
    inferredSaleUnit = 'lata';
  } else if (/\bcarteira\b|\bmaco\b/.test(lower)) {
    inferredSaleUnit =
      params.segment === 'adega'
        ? lower.includes('maco')
          ? 'maco'
          : 'carteira'
        : 'pacote';
  } else if (/\bgelo\b/.test(lower) && params.segment === 'adega') {
    inferredSaleUnit = 'pacote_gelo';
  } else if (/\bfardo\b/.test(lower)) {
    inferredSaleUnit = 'fardo';
  } else if (/\bcaixa\b|\bcx\b/.test(lower)) {
    inferredSaleUnit = 'caixa';
  } else if (/\bgarrafa\b|\bvodka\b|\bgin\b|\bwhisky\b|\bvinho\b|\blitrao\b/.test(lower)) {
    inferredSaleUnit = 'garrafa';
  }

  if (
    inferredSaleUnit &&
    (allowedUnits as readonly string[]).includes(inferredSaleUnit) &&
    inferredSaleUnit !== params.currentSaleUnit &&
    params.currentSaleUnit === 'unidade'
  ) {
    suggestion.saleUnit = inferredSaleUnit;
    reasons.push(`unidade "${inferredSaleUnit}"`);
  }

  // Embalagem + quantidade por embalagem (ex.: "c/ 12", "caixa 24", "fardo com 6")
  const packMatch = lower.match(/\b(fardo|caixa|cx|pacote|pct|fd)\b.*?\b(?:c\/|com|x)?\s*(\d{1,3})\b/);
  if (packMatch && params.currentPackageType === 'individual') {
    const rawPkg = packMatch[1];
    const pkgType: ProductPackageType =
      rawPkg.startsWith('f')
        ? 'fardo'
        : rawPkg.startsWith('c')
          ? 'caixa'
          : 'pacote';
    const count = Number(packMatch[2]);
    if (Number.isInteger(count) && count >= 2 && count <= 1000) {
      suggestion.packageType = pkgType;
      suggestion.unitsPerPackage = String(count);
      reasons.push(`${pkgType} com ${count} un`);
    }
  }

  if (reasons.length === 0) return null;
  suggestion.reason = `Sugestão IA identificada no nome: ${reasons.join(', ')}.`;
  return suggestion;
}

// ============================================================================
// E. QUALIDADE E CONSISTÊNCIA DOS DADOS
// ============================================================================

export function hasValidEanCheckDigit(barcode: string): boolean {
  if (!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(barcode)) {
    return true; // códigos internos de 9-11 dígitos não seguem dígito EAN padrão
  }
  const digits = barcode.split('').map(Number);
  const check = digits[digits.length - 1];
  const payload = digits.slice(0, -1);
  let sum = 0;
  for (let i = 0; i < payload.length; i += 1) {
    const fromRight = payload.length - i;
    const weight = fromRight % 2 === 1 ? 3 : 1;
    sum += payload[i] * weight;
  }
  const expected = (10 - (sum % 10)) % 10;
  return check === expected;
}

export function evaluateDataQualityChecks(params: {
  name: string;
  unitPrice: string;
  costPrice: string;
  saleUnit: string;
  packageType: ProductPackageType;
  unitsPerPackage: string;
  volumeValue: string;
  volumeUnit: string;
  barcode: string;
  segment: BusinessSegment;
}): DataQualityReport {
  const suspiciousPriceWarnings: string[] = [];
  const consistencyWarnings: string[] = [];
  let missingCostNotice: string | null = null;
  let barcodeCheckWarning: string | null = null;

  const cleanPriceRaw = params.unitPrice.trim();
  const cleanCostRaw = params.costPrice.trim();

  const parsedPrice = cleanPriceRaw ? parseLocaleDecimalInput(cleanPriceRaw) : NaN;
  const parsedCost = cleanCostRaw ? parseLocaleDecimalInput(cleanCostRaw) : NaN;

  if (cleanPriceRaw && Number.isFinite(parsedPrice)) {
    if (parsedPrice === 0) {
      suspiciousPriceWarnings.push(
        'Preço de venda zerado (R$ 0,00). Confirme se o valor está correto.',
      );
    } else if (parsedPrice > 0 && parsedPrice < 0.5) {
      suspiciousPriceWarnings.push(
        'Preço de venda muito baixo (abaixo de R$ 0,50). Verifique possível erro de digitação.',
      );
    } else if (parsedPrice > 10_000 && parsedPrice <= MAX_PRODUCT_MONEY_VALUE) {
      suspiciousPriceWarnings.push(
        'Preço de venda elevado (acima de R$ 10.000,00). Confirme antes de salvar.',
      );
    }

    if (cleanCostRaw && Number.isFinite(parsedCost)) {
      if (parsedCost > parsedPrice) {
        suspiciousPriceWarnings.push(
          'Preço de custo está maior que o preço de venda (margem negativa).',
        );
      } else if (parsedCost > 0 && parsedPrice / parsedCost > 25) {
        suspiciousPriceWarnings.push(
          'Diferença incomum entre custo e preço de venda (acima de 25x). Confira unidade/embalagem.',
        );
      }
    }
  }

  if (!cleanCostRaw) {
    missingCostNotice = 'Custo não informado (opcional — lucro e CMV ficarão incompletos até informar).';
  }

  // Checagens de consistência entre nome, unidade, embalagem e volume
  const lowerName = normalizeSimpleKey(params.name);
  const parsedUnits = Number(params.unitsPerPackage.trim() || '1');

  if (params.packageType !== 'individual' && parsedUnits === 1) {
    consistencyWarnings.push(
      `Embalagem marcada como "${params.packageType}", mas a quantidade por embalagem está em 1.`,
    );
  }
  if (
    params.packageType === 'individual' &&
    /\b(fardo|caixa|cx)\b/.test(lowerName) &&
    Number.isInteger(parsedUnits) &&
    parsedUnits === 1
  ) {
    consistencyWarnings.push(
      'O nome cita caixa ou fardo, mas o item está configurado como venda individual (1 un).',
    );
  }

  if (params.segment === 'adega') {
    const parsedVol = params.volumeValue.trim()
      ? parseLocaleDecimalInput(params.volumeValue)
      : NaN;
    const cleanVolUnit = params.volumeUnit.trim().toLowerCase();

    if (Number.isFinite(parsedVol) && cleanVolUnit) {
      if (cleanVolUnit === 'ml' && parsedVol > 0 && parsedVol <= 5) {
        consistencyWarnings.push(
          `Volume ${parsedVol} ml parece pequeno — verifique se a unidade correta é Litros (L).`,
        );
      }
      if (cleanVolUnit === 'l' && parsedVol >= 50) {
        consistencyWarnings.push(
          `Volume ${parsedVol} L parece alto — verifique se a unidade correta é mililitros (ml).`,
        );
      }
      if (
        (cleanVolUnit === 'ml' || cleanVolUnit === 'l') &&
        (params.saleUnit === 'kg' || params.saleUnit === 'g')
      ) {
        consistencyWarnings.push(
          `Volume em ${cleanVolUnit} incompatível com unidade de venda "${params.saleUnit}".`,
        );
      }
    }

    const cleanBarcode = normalizeBarcodeInput(params.barcode);
    if (
      cleanBarcode &&
      /^[0-9]{8,14}$/.test(cleanBarcode) &&
      !hasValidEanCheckDigit(cleanBarcode)
    ) {
      barcodeCheckWarning =
        'O dígito verificador EAN deste código de barras não confere. Confirme se o código foi lido corretamente.';
    }
  }

  return {
    suspiciousPriceWarnings,
    consistencyWarnings,
    missingCostNotice,
    barcodeCheckWarning,
  };
}

// ============================================================================
// D & F. EDIÇÃO EM MASSA + PROTEÇÃO / RECUPERAÇÃO SEGURA POR TENANT
// ============================================================================

export interface BulkEditPatch {
  category?: string;
  saleUnit?: string;
  packageType?: ProductPackageType;
  unitsPerPackage?: string;
  brand?: string;
  active?: boolean;
  trackStock?: boolean;
}

export function applyBulkEditToDrafts<
  T extends {
    localId: string;
    selected: boolean;
    saveStatus: string;
    category: string;
    saleUnit: string;
    packageType: ProductPackageType;
    unitsPerPackage: string;
    brand: string;
    active: boolean;
    trackStock: boolean;
    userEditedFields: string[];
    suggestedFields: string[];
    saveError?: string;
  },
>(
  drafts: readonly T[],
  patch: BulkEditPatch,
  segment: BusinessSegment,
): { updatedDrafts: T[]; affectedCount: number } {
  const allowedUnits =
    segment === 'lanchonete' ? LEGACY_PRODUCT_SALE_UNITS : PRODUCT_SALE_UNITS;

  let affectedCount = 0;
  const updatedDrafts = drafts.map((item) => {
    if (!item.selected || item.saveStatus === 'saved') {
      return item;
    }

    const next: T = {
      ...item,
      userEditedFields: [...item.userEditedFields],
      suggestedFields: [...item.suggestedFields],
    };
    let changed = false;

    const markEdited = (field: string) => {
      if (!next.userEditedFields.includes(field)) {
        next.userEditedFields.push(field);
      }
      next.suggestedFields = next.suggestedFields.filter((f) => f !== field);
      changed = true;
    };

    if (patch.category !== undefined && patch.category.trim() !== '') {
      next.category = patch.category.trim().slice(0, 60);
      markEdited('category');
    }

    if (
      patch.saleUnit !== undefined &&
      patch.saleUnit.trim() !== '' &&
      (allowedUnits as readonly string[]).includes(patch.saleUnit)
    ) {
      next.saleUnit = patch.saleUnit;
      markEdited('saleUnit');
    }

    if (patch.packageType !== undefined) {
      next.packageType = patch.packageType;
      markEdited('packageType');
    }

    if (patch.unitsPerPackage !== undefined && patch.unitsPerPackage.trim() !== '') {
      const n = Number(patch.unitsPerPackage.trim());
      if (Number.isInteger(n) && n >= 1 && n <= 1000) {
        next.unitsPerPackage = String(n);
        markEdited('unitsPerPackage');
      }
    }

    if (segment === 'adega' && patch.brand !== undefined && patch.brand.trim() !== '') {
      next.brand = patch.brand.trim().slice(0, 80);
      markEdited('brand');
    }

    if (patch.active !== undefined) {
      next.active = patch.active;
      markEdited('active');
    }

    if (segment === 'adega' && patch.trackStock !== undefined) {
      next.trackStock = patch.trackStock;
      markEdited('trackStock');
    }

    if (changed) {
      affectedCount += 1;
      if (next.saveStatus === 'error') {
        next.saveStatus = 'pending';
        next.saveError = undefined;
      }
    }
    return next;
  });

  return { updatedDrafts, affectedCount };
}

export function getDraftRecoveryStorageKey(tenantId: string): string {
  return `mgw_ai_intake_drafts_v1:${tenantId.trim().toLowerCase()}`;
}

export function serializeRecoverableDrafts(params: {
  tenantId: string;
  segment: BusinessSegment;
  drafts: ReadonlyArray<Record<string, unknown> & { saveStatus?: unknown }>;
}): string | null {
  const unsaved = params.drafts.filter((d) => d.saveStatus !== 'saved');
  if (unsaved.length === 0) return null;

  const snapshot: RecoverableDraftSnapshotV1 = {
    version: 1,
    tenantId: params.tenantId.trim().toLowerCase(),
    segment: params.segment,
    savedAtIso: new Date().toISOString(),
    drafts: unsaved.slice(0, 500),
  };
  return JSON.stringify(snapshot);
}

export function parseRecoverableDrafts(
  rawJson: string | null,
  expectedTenantId: string,
): RecoverableDraftSnapshotV1 | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as Partial<RecoverableDraftSnapshotV1>;
    if (
      !parsed ||
      parsed.version !== 1 ||
      typeof parsed.tenantId !== 'string' ||
      parsed.tenantId.toLowerCase() !== expectedTenantId.trim().toLowerCase() ||
      (parsed.segment !== 'adega' && parsed.segment !== 'lanchonete') ||
      !Array.isArray(parsed.drafts) ||
      parsed.drafts.length === 0
    ) {
      return null;
    }
    return parsed as RecoverableDraftSnapshotV1;
  } catch {
    return null;
  }
}

export type IntakeModeLabelMap = Record<IntakeInputMode, string>;
