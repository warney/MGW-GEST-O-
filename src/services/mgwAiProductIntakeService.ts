import { getSupabaseClient } from '../lib/supabase';
import { isDemoSandboxActive } from './demoSandbox';

export type IntakeInputMode = 'text' | 'spreadsheet' | 'image' | 'audio';
export type IntakeConfidenceLevel = 'high' | 'medium' | 'low';
export type AuthoritativeSegment = 'lanchonete' | 'adega';
export type IntakeVolumeUnit = 'ml' | 'l' | 'g' | 'kg' | 'un';
export type IntakePackageType = 'individual' | 'pacote' | 'caixa' | 'fardo';

export interface IntakeBinaryMediaPayload {
  mimeType: string;
  dataBase64: string;
}

export interface IntakeSpreadsheetPayload {
  sheetName?: string;
  headers?: string[];
  rows?: string[][];
  csvText?: string;
}

export interface MgwAiIntakeRequestPayload {
  tenantId: string;
  mode: IntakeInputMode;
  text?: string;
  spreadsheet?: IntakeSpreadsheetPayload;
  images?: IntakeBinaryMediaPayload[];
  audio?: IntakeBinaryMediaPayload;
}

export interface NormalizedIntakeItem {
  index: number;
  name: string | null;
  category: string | null;
  unitPrice: number | null;
  costPrice: number | null;
  description: string | null;
  brand: string | null;
  barcode: string | null;
  volumeValue: number | null;
  volumeUnit: IntakeVolumeUnit | null;
  saleUnit: string;
  packageType: IntakePackageType;
  unitsPerPackage: number;
  trackStock: boolean | null;
  initialStock: number | null;
  expiryDate: string | null;
  sourceSnippet: string | null;
  identifiedFields: string[];
  suggestedFields: string[];
  missingFields: string[];
  confidence: IntakeConfidenceLevel;
  warnings: string[];
  ambiguities: string[];
  duplicateMatch: {
    matchedName: string;
    matchType: 'barcode' | 'name';
  } | null;
}

export interface MgwAiIntakeResponse {
  tenantId: string;
  segment: AuthoritativeSegment;
  mode: IntakeInputMode;
  model: string;
  transcription: string | null;
  summary: {
    totalItems: number;
    highConfidenceCount: number;
    mediumConfidenceCount: number;
    lowConfidenceCount: number;
    itemsWithMissingFields: number;
    itemsWithWarnings: number;
  };
  warnings: string[];
  items: NormalizedIntakeItem[];
  persisted: false;
}

export class MgwAiServiceError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'MgwAiServiceError';
    this.status = status;
    this.code = code;
  }
}

export interface MgwAiClientDependencies {
  isDemoActive?: () => boolean;
  getAccessToken?: () => Promise<string | null>;
  invokeEdgeFunction?: (params: {
    functionName: string;
    body: MgwAiIntakeRequestPayload;
    accessToken: string;
  }) => Promise<{ data: unknown; error: unknown }>;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function mapStatusAndCodeToMessage(
  status: number,
  code: string,
  serverMessage?: string,
): string {
  const cleanServer = typeof serverMessage === 'string' ? serverMessage.trim() : '';

  if (code === 'missing_token' || code === 'invalid_session' || status === 401) {
    return cleanServer || 'Sua sessão expirou ou é inválida. Entre novamente para usar o MGW AI.';
  }
  if (code === 'insufficient_role') {
    return cleanServer || 'Você não possui permissão para cadastrar produtos no catálogo deste estabelecimento.';
  }
  if (code === 'tenant_mismatch' || code === 'tenant_inactive' || code === 'billing_inactive') {
    return cleanServer || 'Este estabelecimento não possui permissão ou assinatura ativa para usar o MGW AI.';
  }
  if (code === 'rate_limit_exceeded' || status === 429) {
    return cleanServer || 'Muitas análises seguidas. Aguarde alguns instantes e tente novamente.';
  }
  if (code === 'ai_not_configured' || status === 503) {
    return cleanServer || 'O assistente MGW AI ainda não está configurado no servidor.';
  }
  if (code === 'empty_audio_transcription' || status === 422) {
    return cleanServer || 'Não foi possível compreender fala no áudio enviado. Tente gravar novamente em ambiente silencioso.';
  }
  if (status === 413) {
    return cleanServer || 'Os dados ou arquivos enviados excedem o tamanho máximo permitido.';
  }
  if (status === 502) {
    return cleanServer || 'Não foi possível interpretar a resposta da IA no momento. Tente novamente.';
  }
  if (cleanServer) {
    return cleanServer;
  }
  return 'Falha ao consultar o assistente MGW AI. Verifique sua conexão e tente novamente.';
}

async function parseEdgeInvokeError(error: unknown): Promise<MgwAiServiceError> {
  if (error instanceof MgwAiServiceError) {
    return error;
  }

  let status = 500;
  let code = 'edge_invoke_failed';
  let serverMessage: string | undefined;

  if (error && typeof error === 'object') {
    const errObj = error as Record<string, unknown>;
    const context = errObj.context;

    if (context && typeof context === 'object') {
      const ctxRecord = context as Record<string, unknown>;
      if (typeof ctxRecord.status === 'number') {
        status = ctxRecord.status;
      }
      if (typeof ctxRecord.json === 'function') {
        try {
          const parsedBody = (await (ctxRecord.json as () => Promise<unknown>)()) as Record<
            string,
            unknown
          > | null;
          if (parsedBody && typeof parsedBody === 'object') {
            if (typeof parsedBody.code === 'string') code = parsedBody.code;
            if (typeof parsedBody.error === 'string') serverMessage = parsedBody.error;
          }
        } catch {
          // ignore non-json error responses
        }
      }
    }

    if (!serverMessage && typeof errObj.message === 'string') {
      const msg = errObj.message.trim();
      if (msg && !msg.startsWith('Edge Function returned a non-2xx')) {
        serverMessage = msg;
      }
    }
  }

  return new MgwAiServiceError(
    status,
    code,
    mapStatusAndCodeToMessage(status, code, serverMessage),
  );
}

export async function invokeMgwAiProductIntake(
  payload: MgwAiIntakeRequestPayload,
  deps: MgwAiClientDependencies = {},
): Promise<MgwAiIntakeResponse> {
  const demoCheck = deps.isDemoActive ?? isDemoSandboxActive;
  if (demoCheck()) {
    throw new MgwAiServiceError(
      403,
      'demo_mode_unsupported',
      'O MGW AI funciona exclusivamente em contas autenticadas conectadas ao Supabase.',
    );
  }

  const normalizedTenantId =
    typeof payload.tenantId === 'string' ? payload.tenantId.trim().toLowerCase() : '';
  if (!UUID_REGEX.test(normalizedTenantId)) {
    throw new MgwAiServiceError(
      400,
      'invalid_tenant_id',
      'Identificador do estabelecimento inválido para análise com IA.',
    );
  }

  const getToken =
    deps.getAccessToken ??
    (async () => {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.auth.getSession();
      if (error) return null;
      return data.session?.access_token ?? null;
    });

  const accessToken = await getToken();
  if (!accessToken || !accessToken.trim()) {
    throw new MgwAiServiceError(
      401,
      'missing_token',
      'Sessão Supabase ausente. Entre novamente para usar o MGW AI.',
    );
  }

  // Constrói payload estritamente aderente ao contrato da Fase 1 (nunca envia segment pelo cliente)
  const sanitizedPayload: MgwAiIntakeRequestPayload = {
    tenantId: normalizedTenantId,
    mode: payload.mode,
    ...(payload.mode === 'text' ? { text: payload.text } : {}),
    ...(payload.mode === 'spreadsheet' ? { spreadsheet: payload.spreadsheet } : {}),
    ...(payload.mode === 'image' ? { images: payload.images } : {}),
    ...(payload.mode === 'audio' ? { audio: payload.audio } : {}),
  };

  const invoker =
    deps.invokeEdgeFunction ??
    (async ({ functionName, body, accessToken: token }) => {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.functions.invoke(functionName, {
        body,
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      return { data, error };
    });

  const { data, error } = await invoker({
    functionName: 'mgw-ai-product-intake',
    body: sanitizedPayload,
    accessToken: accessToken.trim(),
  });

  if (error) {
    throw await parseEdgeInvokeError(error);
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new MgwAiServiceError(
      502,
      'invalid_response',
      'Resposta inesperada do servidor de análise do MGW AI.',
    );
  }

  const maybeErr = data as { error?: string; code?: string; items?: unknown };
  if (maybeErr.error && !Array.isArray(maybeErr.items)) {
    throw new MgwAiServiceError(
      400,
      maybeErr.code || 'intake_error',
      maybeErr.error || 'Não foi possível processar a análise.',
    );
  }
  const response = data as MgwAiIntakeResponse;

  if (
    typeof response.tenantId === 'string' &&
    response.tenantId.toLowerCase() !== normalizedTenantId
  ) {
    throw new MgwAiServiceError(
      403,
      'tenant_mismatch',
      'Resposta rejeitada por divergência de estabelecimento.',
    );
  }

  if (!Array.isArray(response.items)) {
    throw new MgwAiServiceError(
      502,
      'missing_items',
      'O servidor não retornou uma lista válida de produtos extraídos.',
    );
  }

  return {
    ...response,
    persisted: false,
  };
}
