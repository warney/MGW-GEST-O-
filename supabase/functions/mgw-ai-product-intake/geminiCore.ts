import { type AuthoritativeSegment } from './auth.ts';
import {
  buildExtractionSystemInstruction,
  buildUntrustedUserPrompt,
  type ValidatedIntakeRequest,
} from './validator.ts';

export const GEMINI_EXTRACTION_MODEL = 'gemini-4-hydrogen' as const;
export const GEMINI_EXTRACTION_FALLBACK_MODEL = 'gemini-3.5-flash-lite' as const;
export const GEMINI_AUDIO_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe' as const;
export const GEMINI_USER_AGENT_HEADER = 'aistudio-build' as const;

export class AiIntakeGeminiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'AiIntakeGeminiError';
    this.status = status;
    this.code = code;
  }
}

export interface GeminiSchemaTypeEnum {
  STRING: unknown;
  NUMBER: unknown;
  INTEGER: unknown;
  BOOLEAN: unknown;
  ARRAY: unknown;
  OBJECT: unknown;
}

export interface GeminiClientLike {
  models: {
    generateContent(params: Record<string, unknown>): Promise<{
      text?: string;
    }>;
  };
}

export interface GeminiRunnerDependencies {
  apiKey: string;
  createClient: (options: {
    apiKey: string;
    httpOptions: { headers: Record<string, string> };
  }) => GeminiClientLike;
  schemaTypes: GeminiSchemaTypeEnum;
  thinkingLevelLow: unknown;
  sleepMs?: (ms: number) => Promise<void>;
}

export interface GeminiExtractionOutput {
  rawJsonText: string;
  model: string;
  transcription: string | null;
}

export function buildExtractionResponseSchema(types: GeminiSchemaTypeEnum): Record<string, unknown> {
  return {
    type: types.OBJECT,
    properties: {
      items: {
        type: types.ARRAY,
        description: 'Lista de produtos extraídos dos dados fornecidos pelo cliente.',
        items: {
          type: types.OBJECT,
          properties: {
            name: { type: types.STRING, nullable: true, description: 'Nome comercial do produto (máx 80 caracteres).' },
            category: { type: types.STRING, nullable: true, description: 'Categoria do produto (máx 60 caracteres).' },
            unitPrice: { type: types.NUMBER, nullable: true, description: 'Preço de venda unitário se explícito; null se ausente.' },
            costPrice: { type: types.NUMBER, nullable: true, description: 'Preço de custo de aquisição se explícito; null se ausente.' },
            description: { type: types.STRING, nullable: true, description: 'Descrição curta do item (máx 400 caracteres).' },
            brand: { type: types.STRING, nullable: true, description: 'Marca do produto quando aplicável (Adega).' },
            barcode: { type: types.STRING, nullable: true, description: 'Código de barras numérico (8 a 14 dígitos) se explícito; null caso contrário.' },
            volumeValue: { type: types.NUMBER, nullable: true, description: 'Valor numérico do volume/peso se explícito.' },
            volumeUnit: {
              type: types.STRING,
              nullable: true,
              enum: ['ml', 'l', 'g', 'kg', 'un'],
              description: 'Unidade do volume/peso quando volumeValue estiver preenchido.',
            },
            saleUnit: { type: types.STRING, nullable: true, description: 'Unidade de venda (unidade, garrafa, lata, long_neck, carteira, pacote, maco, caixa, fardo, pacote_gelo, kg, g, l, ml).' },
            packageType: {
              type: types.STRING,
              nullable: true,
              enum: ['individual', 'pacote', 'caixa', 'fardo'],
              description: 'Tipo de embalagem.',
            },
            unitsPerPackage: { type: types.INTEGER, nullable: true, description: 'Quantidade de unidades na embalagem (>= 1).' },
            trackStock: { type: types.BOOLEAN, nullable: true, description: 'Se controla estoque (apenas Adega).' },
            initialStock: { type: types.NUMBER, nullable: true, description: 'Estoque inicial SOMENTE se informado explicitamente na entrada; null caso contrário.' },
            expiryDate: { type: types.STRING, nullable: true, description: 'Data de validade no formato AAAA-MM-DD se informada.' },
            sourceSnippet: { type: types.STRING, nullable: true, description: 'Trecho curto original de onde o item foi extraído.' },
            identifiedFields: {
              type: types.ARRAY,
              items: { type: types.STRING },
              description: 'Nomes exatos dos campos explícitos encontrados na entrada.',
            },
            suggestedFields: {
              type: types.ARRAY,
              items: { type: types.STRING },
              description: 'Nomes exatos dos campos sugeridos/inferidos pelo assistente.',
            },
            missingFields: {
              type: types.ARRAY,
              items: { type: types.STRING },
              description: 'Campos essenciais ausentes (ex.: name, category, unitPrice).',
            },
            confidence: {
              type: types.STRING,
              enum: ['high', 'medium', 'low'],
              description: 'Nível de confiança da extração do item.',
            },
            warnings: {
              type: types.ARRAY,
              items: { type: types.STRING },
              description: 'Alertas sobre dados ambíguos, incompletos ou suspeitos.',
            },
            ambiguities: {
              type: types.ARRAY,
              items: { type: types.STRING },
              description: 'Dúvidas que precisam de confirmação humana antes do salvamento.',
            },
          },
          required: [
            'name',
            'category',
            'unitPrice',
            'identifiedFields',
            'suggestedFields',
            'missingFields',
            'confidence',
            'warnings',
            'ambiguities',
          ],
        },
      },
      warnings: {
        type: types.ARRAY,
        items: { type: types.STRING },
        description: 'Alertas gerais sobre o lote analisado.',
      },
    },
    required: ['items', 'warnings'],
  };
}

function getNumericStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const obj = err as Record<string, unknown>;
  if (typeof obj.status === 'number') return obj.status;
  if (typeof obj.statusCode === 'number') return obj.statusCode;
  if (obj.error && typeof obj.error === 'object') {
    const nested = obj.error as Record<string, unknown>;
    if (typeof nested.code === 'number') return nested.code;
  }
  return null;
}

export function mapGeminiApiError(err: unknown): AiIntakeGeminiError {
  if (err instanceof AiIntakeGeminiError) return err;

  const status = getNumericStatus(err);
  const rawMessage = err instanceof Error ? err.message : String(err || '');
  const upper = rawMessage.toUpperCase();

  if (status === 429 || upper.includes('RESOURCE_EXHAUSTED')) {
    return new AiIntakeGeminiError(
      429,
      'ai_quota_exceeded',
      'A cota da API Gemini foi temporariamente excedida. Aguarde alguns instantes e tente novamente.',
    );
  }

  if (status === 403 || upper.includes('PERMISSION_DENIED')) {
    return new AiIntakeGeminiError(
      502,
      'ai_permission_denied',
      'Credencial da API Gemini sem permissão no servidor.',
    );
  }

  if (status === 400 || upper.includes('API_KEY_INVALID')) {
    return new AiIntakeGeminiError(
      502,
      'ai_bad_request',
      'Não foi possível processar a requisição na API Gemini. Verifique a configuração da chave ou o formato enviado.',
    );
  }

  if (status === 404 || upper.includes('NOT_FOUND')) {
    return new AiIntakeGeminiError(
      502,
      'ai_model_unavailable',
      'Modelo Gemini configurado não está disponível no momento.',
    );
  }

  return new AiIntakeGeminiError(
    502,
    'ai_upstream_error',
    'Falha temporária de comunicação com a API Gemini. Tente novamente em instantes.',
  );
}

function isRetryableGeminiError(err: unknown): boolean {
  const status = getNumericStatus(err);
  if (status !== null) {
    return status >= 500 || status === 408;
  }
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    msg.includes('timeout') ||
    msg.includes('network') ||
    msg.includes('econnreset') ||
    msg.includes('fetch failed') ||
    msg.includes('unavailable')
  );
}

async function callWithTransientRetry<T>(
  fn: () => Promise<T>,
  sleepMs: (ms: number) => Promise<void>,
): Promise<T> {
  try {
    return await fn();
  } catch (firstErr) {
    if (!isRetryableGeminiError(firstErr)) {
      throw mapGeminiApiError(firstErr);
    }
    await sleepMs(350);
    try {
      return await fn();
    } catch (secondErr) {
      throw mapGeminiApiError(secondErr);
    }
  }
}

export async function runGeminiExtractionPipeline(params: {
  request: ValidatedIntakeRequest;
  segment: AuthoritativeSegment;
  existingCategories: readonly string[];
  deps: GeminiRunnerDependencies;
}): Promise<GeminiExtractionOutput> {
  const cleanApiKey = (params.deps.apiKey || '').trim();
  if (!cleanApiKey) {
    throw new AiIntakeGeminiError(
      503,
      'ai_not_configured',
      'Serviço MGW AI indisponível: GEMINI_API_KEY não configurada no servidor.',
    );
  }

  const sleep =
    params.deps.sleepMs ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const ai = params.deps.createClient({
    apiKey: cleanApiKey,
    httpOptions: {
      headers: {
        'User-Agent': GEMINI_USER_AGENT_HEADER,
      },
    },
  });

  const systemInstruction = buildExtractionSystemInstruction({
    segment: params.segment,
    existingCategories: params.existingCategories,
  });
  const responseSchema = buildExtractionResponseSchema(params.deps.schemaTypes);

  let transcription: string | null = null;
  let contents: unknown;

  if (params.request.mode === 'audio' && params.request.audio) {
    const transcribeRes = await callWithTransientRetry(
      () =>
        ai.models.generateContent({
          model: GEMINI_AUDIO_TRANSCRIBE_MODEL,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: params.request.audio!.mimeType,
                  data: params.request.audio!.dataBase64,
                },
              },
              {
                text: 'Transcreva fielmente em português brasileiro os produtos, marcas, volumes, embalagens, preços e quantidades mencionados neste áudio. Não invente informações não ditas.',
              },
            ],
          },
        }),
      sleep,
    );

    const rawTranscript = (transcribeRes?.text ?? '').trim();
    if (!rawTranscript) {
      throw new AiIntakeGeminiError(
        422,
        'empty_audio_transcription',
        'Não foi possível identificar fala compreensível no áudio enviado.',
      );
    }
    transcription = rawTranscript.slice(0, 4000);
    contents = buildUntrustedUserPrompt(params.request, rawTranscript);
  } else if (params.request.mode === 'image' && params.request.images) {
    const parts: Array<Record<string, unknown>> = params.request.images.map((img) => ({
      inlineData: {
        mimeType: img.mimeType,
        data: img.dataBase64,
      },
    }));
    parts.push({
      text: buildUntrustedUserPrompt(params.request),
    });
    contents = { parts };
  } else {
    contents = buildUntrustedUserPrompt(params.request);
  }

  const extractionConfig = {
    systemInstruction,
    responseMimeType: 'application/json',
    responseSchema,
    thinkingConfig: {
      thinkingLevel: params.deps.thinkingLevelLow,
    },
  };

  let extractionRes: { text?: string };
  let extractionModel: string = GEMINI_EXTRACTION_MODEL;
  try {
    extractionRes = await callWithTransientRetry(
      () =>
        ai.models.generateContent({
          model: GEMINI_EXTRACTION_MODEL,
          contents,
          config: extractionConfig,
        }),
      sleep,
    );
  } catch (primaryError) {
    // Fallback apenas para falhas transitórias/desconhecidas do provedor.
    // Erros de chave, permissão, payload e modelo não são mascarados por fallback.
    if (
      !(primaryError instanceof AiIntakeGeminiError) ||
      primaryError.code !== 'ai_upstream_error'
    ) {
      throw primaryError;
    }

    extractionRes = await callWithTransientRetry(
      () =>
        ai.models.generateContent({
          model: GEMINI_EXTRACTION_FALLBACK_MODEL,
          contents,
          config: extractionConfig,
        }),
      sleep,
    );
    extractionModel = GEMINI_EXTRACTION_FALLBACK_MODEL;
  }

  const rawJsonText = (extractionRes?.text ?? '').trim();
  if (!rawJsonText) {
    throw new AiIntakeGeminiError(
      502,
      'ai_empty_response',
      'A IA não retornou dados estruturados para a entrada enviada.',
    );
  }

  return {
    rawJsonText,
    model: extractionModel,
    transcription,
  };
}
