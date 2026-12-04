// @ts-expect-error Deno Edge Runtime types are provided by Supabase during function deployment.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...HEADERS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
});

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "Diagnóstico administrativo indisponível." }, 503);

  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\\s+/i, "").trim();
  if (!jwt) return json({ error: "Sessão administrativa não encontrada." }, 401);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const { data: authData, error: authError } = await admin.auth.getUser(jwt);
    const user = authData?.user;
    if (authError || !user?.id || !user.email || !user.email_confirmed_at) {
      return json({ error: "Sessão inválida ou e-mail não confirmado." }, 401);
    }

    const { data: profile, error: profileError } = await admin
      .from("platform_admins")
      .select("role")
      .eq("user_id", user.id)
      .eq("active", true)
      .maybeSingle();
    if (profileError || !profile || !["super_admin", "finance"].includes(String(profile.role))) {
      return json({ error: "Acesso restrito ao financeiro da plataforma." }, 403);
    }

    const environment = (Deno.env.get("MP_ENVIRONMENT") || "").trim().toLowerCase();
    const isProduction = environment === "production";
    const accessTokenConfigured = Boolean((Deno.env.get(isProduction ? "MP_ACCESS_TOKEN" : "MP_ACCESS_TOKEN_TEST") || "").trim());
    const webhookSecretConfigured = Boolean((Deno.env.get(isProduction ? "MP_WEBHOOK_SECRET" : "MP_WEBHOOK_SECRET_TEST") || "").trim());
    const configuredEnvironment = environment === "production" || environment === "test" ? environment : null;
    const webhookUrl = supabaseUrl.replace(/\\/$/, "") + "/functions/v1/mp-webhook";
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

    const [{ data: recentEvents, error: recentError }, { data: latestEvents, error: latestError }] = await Promise.all([
      admin.from("mp_webhook_events")
        .select("received_at,processing_status,signature_verified,error_message")
        .gte("received_at", since)
        .order("received_at", { ascending: false })
        .limit(100),
      admin.from("mp_webhook_events")
        .select("received_at,processing_status,signature_verified,error_message")
        .order("received_at", { ascending: false })
        .limit(1),
    ]);
    if (recentError || latestError) {
      console.error("[admin-mp-health] Falha ao consultar histórico de webhooks.");
      return json({ error: "Não foi possível consultar o histórico de notificações." }, 500);
    }

    const events = recentEvents || [];
    const latest = latestEvents?.[0] || null;
    const failedWebhookCount = events.filter((event) => event.processing_status === "failed").length;
    const lastWebhookAt = latest?.received_at || null;
    const latestAgeMs = lastWebhookAt ? Date.now() - Date.parse(lastWebhookAt) : Number.POSITIVE_INFINITY;
    let status = "healthy";
    if (!configuredEnvironment || !accessTokenConfigured || !serviceRoleKey) status = "configuration_incomplete";
    else if (!webhookSecretConfigured) status = "webhook_secret_missing";
    else if (latest && latest.processing_status === "failed") status = "recent_webhook_error";
    else if (!latest || !Number.isFinite(latestAgeMs) || latestAgeMs > 7 * 24 * 60 * 60 * 1000) status = "awaiting_event";

    return json({
      status,
      environment: configuredEnvironment,
      accessTokenConfigured,
      webhookSecretConfigured,
      webhookUrl,
      lastWebhookAt,
      lastWebhookStatus: latest?.processing_status || null,
      lastWebhookSignatureVerified: typeof latest?.signature_verified === "boolean" ? latest.signature_verified : null,
      recentWebhookCount: events.length,
      failedWebhookCount,
      lastWebhookError: latest?.processing_status === "failed" ? (latest.error_message || "Falha sem detalhe registrado.") : null,
      webhookRegistrationVerified: false,
    });
  } catch (error) {
    console.error("[admin-mp-health] Erro inesperado:", error instanceof Error ? error.message : "unknown");
    return json({ error: "Erro interno ao diagnosticar Mercado Pago." }, 500);
  }
});
