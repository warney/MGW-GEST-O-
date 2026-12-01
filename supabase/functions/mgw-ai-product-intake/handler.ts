import {
  type AiIntakeAdminClient,
  AiIntakeAuthError,
  type AuthoritativeSegment,
  authorizeAiIntakeTenant,
  buildCorsHeaders,
  extractBearerToken,
} from './auth.ts';
import { AiIntakeGeminiError, type GeminiExtractionOutput } from './geminiCore.ts';
import {
  AiIntakeValidationError,
  type ExistingCatalogProductHint,
  InMemoryRateLimiter,
  MAX_RAW_REQUEST_BYTES,
  validateAndNormalizeAiExtraction,
  type ValidatedIntakeRequest,
  validateIntakeRequestPayload,
} from './validator.ts';

export interface AiIntakeHandlerDependencies {
  getEnv: (key: string) => string | undefined;
  createAdminClient: (supabaseUrl: string, serviceRoleKey: string) => AiIntakeAdminClient;
  extractWithGemini: (params: {
    apiKey: string;
    request: ValidatedIntakeRequest;
    segment: AuthoritativeSegment;
    existingCategories: readonly string[];
  }) => Promise<GeminiExtractionOutput>;
  rateLimiter?: InMemoryRateLimiter;
}

function jsonResponse(
  body: unknown,
  status: number,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, max-age=0',
      Pragma: 'no-cache',
    },
  });
}

async function readReadOnlyTenantCatalogContext(
  admin: AiIntakeAdminClient,
  tenantId: string,
): Promise<{
  existingCategories: string[];
  existingProducts: ExistingCatalogProductHint[];
}> {
  const [categoriesResult, productsResult] = await Promise.all([
    admin
      .from('product_categories')
      .select('name')
      .eq('tenant_id', tenantId)
      .eq('active', true)
      .order('sort_order', { ascending: true })
      .limit(80),
    admin
      .from('products')
      .select('name,category,barcode')
      .eq('tenant_id', tenantId)
      .limit(400),
  ]);

  const catRows = (categoriesResult?.data ?? []) as Array<{ name?: string | null }>;
  const prodRows = (productsResult?.data ?? []) as Array<{
    name?: string | null;
    category?: string | null;
    barcode?: string | null;
  }>;

  const categorySet = new Set<string>();
  const existingCategories: string[] = [];
  for (const row of catRows) {
    const clean = typeof row?.name === 'string' ? row.name.trim() : '';
    if (clean && !categorySet.has(clean.toLowerCase())) {
      categorySet.add(clean.toLowerCase());
      existingCategories.push(clean);
    }
  }

  const existingProducts: ExistingCatalogProductHint[] = [];
  for (const row of prodRows) {
    const cleanName = typeof row?.name === 'string' ? row.name.trim() : '';
    if (!cleanName) continue;
    const cleanCat = typeof row?.category === 'string' ? row.category.trim() : '';
    if (cleanCat && !categorySet.has(cleanCat.toLowerCase())) {
      categorySet.add(cleanCat.toLowerCase());
      existingCategories.push(cleanCat);
    }
    existingProducts.push({
      name: cleanName,
      category: cleanCat || null,
      barcode: typeof row?.barcode === 'string' ? row.barcode : null,
    });
  }

  return { existingCategories, existingProducts };
}

export function createAiIntakeHandler(deps: AiIntakeHandlerDependencies) {
  const rateLimiter = deps.rateLimiter ?? new InMemoryRateLimiter();

  return async function handleRequest(req: Request): Promise<Response> {
    const corsHeaders = buildCorsHeaders({
      requestOrigin: req.headers.get('origin'),
      allowedOriginsEnv:
        deps.getEnv('ALLOWED_ORIGINS') ?? deps.getEnv('MGW_ALLOWED_ORIGINS'),
      extraAppUrls: [
        deps.getEnv('SITE_URL'),
        deps.getEnv('APP_URL'),
        deps.getEnv('PUBLIC_APP_URL'),
      ],
    });

    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (req.method !== 'POST') {
      return jsonResponse(
        { error: 'Método não permitido. Use POST.', code: 'method_not_allowed' },
        405,
        corsHeaders,
      );
    }

    try {
      const supabaseUrl = (deps.getEnv('SUPABASE_URL') || '').trim();
      const serviceRoleKey = (deps.getEnv('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
      if (!supabaseUrl || !serviceRoleKey) {
        console.error('[mgw-ai-product-intake] SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY ausente.');
        return jsonResponse(
          { error: 'Configuração de servidor do Supabase incompleta.', code: 'server_misconfigured' },
          500,
          corsHeaders,
        );
      }

      const contentLengthHeader = Number(req.headers.get('content-length') || '0');
      if (Number.isFinite(contentLengthHeader) && contentLengthHeader > MAX_RAW_REQUEST_BYTES) {
        return jsonResponse(
          { error: 'Requisição excede o tamanho máximo permitido.', code: 'payload_too_large' },
          413,
          corsHeaders,
        );
      }

      const rawText = await req.text();
      if (new TextEncoder().encode(rawText).byteLength > MAX_RAW_REQUEST_BYTES) {
        return jsonResponse(
          { error: 'Requisição excede o tamanho máximo permitido.', code: 'payload_too_large' },
          413,
          corsHeaders,
        );
      }

      let rawBody: unknown = null;
      try {
        rawBody = JSON.parse(rawText);
      } catch {
        return jsonResponse(
          { error: 'Corpo JSON inválido.', code: 'invalid_json' },
          400,
          corsHeaders,
        );
      }

      const admin = deps.createAdminClient(supabaseUrl, serviceRoleKey);
      const token = extractBearerToken(req);

      // 1. Autenticação, tenant ativo, permissão catalog:write, assinatura e segmento oficial do banco
      const auth = await authorizeAiIntakeTenant(
        admin,
        token,
        rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
          ? (rawBody as Record<string, unknown>).tenantId
          : undefined,
      );

      // 2. Rate limiting por usuário/estabelecimento autenticado
      rateLimiter.consume(`${auth.tenantId}:${auth.userId}`);

      // 3. Validação estrita do payload de entrada
      const validatedRequest = validateIntakeRequestPayload(rawBody);

      // 4. Consulta estritamente somente leitura para normalização de categorias e alerta de duplicidade
      const { existingCategories, existingProducts } =
        await readReadOnlyTenantCatalogContext(admin, auth.tenantId);

      // 5. Extração via Gemini exclusivamente no backend (sem persistir nada no banco)
      const geminiApiKey = (deps.getEnv('GEMINI_API_KEY') || '').trim();
      const aiOutput = await deps.extractWithGemini({
        apiKey: geminiApiKey,
        request: validatedRequest,
        segment: auth.segment,
        existingCategories,
      });

      // 6. Validação e normalização pós-IA seguindo exatamente regras do MGW Gestão
      const normalized = validateAndNormalizeAiExtraction({
        rawJsonText: aiOutput.rawJsonText,
        segment: auth.segment,
        existingCategories,
        existingProducts,
      });

      const warnings = [...normalized.warnings];
      if (validatedRequest.clientSegmentIgnored) {
        warnings.push(
          'O segmento informado na requisição foi desconsiderado; foi utilizado exclusivamente o segmento oficial do estabelecimento no Supabase.',
        );
      }

      return jsonResponse(
        {
          tenantId: auth.tenantId,
          segment: auth.segment,
          mode: validatedRequest.mode,
          model: aiOutput.model,
          transcription: aiOutput.transcription,
          summary: normalized.summary,
          warnings,
          items: normalized.items,
          persisted: false,
        },
        200,
        corsHeaders,
      );
    } catch (err) {
      if (
        err instanceof AiIntakeAuthError ||
        err instanceof AiIntakeValidationError ||
        err instanceof AiIntakeGeminiError
      ) {
        return jsonResponse(
          { error: err.message, code: err.code },
          err.status,
          corsHeaders,
        );
      }

      console.error(
        '[mgw-ai-product-intake] Erro inesperado:',
        err instanceof Error ? err.message : 'unknown',
      );
      return jsonResponse(
        {
          error: 'Erro interno ao processar extração inteligente de produtos.',
          code: 'internal_error',
        },
        500,
        corsHeaders,
      );
    }
  };
}
