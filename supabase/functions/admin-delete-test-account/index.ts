import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

function decodeClaims(jwt: string): Record<string, unknown> {
  const part = jwt.split(".")[1];
  if (!part) throw new Error("JWT inválido.");
  const value = part.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(value.padEnd(Math.ceil(value.length / 4) * 4, "="));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0))));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function listFilesRecursively(
  storage: ReturnType<ReturnType<typeof createClient>["storage"]["from"]>,
  path: string,
): Promise<string[]> {
  const files: string[] = [];
  let offset = 0;
  while (true) {
    const { data, error } = await storage.list(path, { limit: 100, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error("Falha ao listar arquivos do estabelecimento: " + error.message);
    const entries = data ?? [];
    for (const entry of entries) {
      const entryPath = path ? path + "/" + entry.name : entry.name;
      if (entry.id === null && entry.metadata === null) {
        files.push(...await listFilesRecursively(storage, entryPath));
      } else {
        files.push(entryPath);
      }
    }
    if (entries.length < 100) break;
    offset += entries.length;
  }
  return files;
}

async function removeTenantStorage(service: ReturnType<typeof createClient>, tenantId: string): Promise<number> {
  const prefix = "tenants/" + tenantId;
  const { data: buckets, error } = await service.storage.listBuckets();
  if (error) throw new Error("Falha ao consultar buckets do Storage: " + error.message);
  let removed = 0;
  for (const bucket of buckets ?? []) {
    const storage = service.storage.from(bucket.name);
    const files = await listFilesRecursively(storage, prefix);
    for (let i = 0; i < files.length; i += 100) {
      const batch = files.slice(i, i + 100);
      if (batch.length === 0) continue;
      const { error: removeError } = await storage.remove(batch);
      if (removeError) throw new Error("Falha ao remover arquivos do estabelecimento: " + removeError.message);
      removed += batch.length;
    }
  }
  return removed;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);

  const url = Deno.env.get("SUPABASE_URL") || "";
  const anon = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!url || !anon || !serviceKey) return json({ error: "Serviço de exclusão indisponível." }, 503);
  if (!jwt) return json({ error: "Sessão administrativa não encontrada." }, 401);

  try {
    const claims = decodeClaims(jwt);
    if (claims.aal !== "aal2") return json({ error: "MFA/AAL2 obrigatório para excluir contas." }, 403);

    const caller = createClient(url, anon, {
      global: { headers: { Authorization: "Bearer " + jwt } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await caller.auth.getUser(jwt);
    const adminUser = authData.user;
    if (authError || !adminUser?.id || !adminUser.email_confirmed_at || claims.sub !== adminUser.id) {
      return json({ error: "Sessão administrativa inválida." }, 401);
    }

    const service = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: admin, error: adminError } = await service
      .from("platform_admins")
      .select("user_id, role, active")
      .eq("user_id", adminUser.id)
      .eq("role", "super_admin")
      .eq("active", true)
      .maybeSingle();
    if (adminError || !admin) return json({ error: "Acesso restrito ao Superadmin." }, 403);

    const body = await req.json() as Record<string, unknown>;
    const userId = typeof body.userId === "string" ? body.userId : "";
    const confirmation = typeof body.confirmation === "string" ? body.confirmation : "";
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!UUID.test(userId)) return json({ error: "Conta selecionada inválida." }, 400);
    if (confirmation !== "EXCLUIR CONTA DE TESTE") return json({ error: "Digite EXCLUIR CONTA DE TESTE para confirmar." }, 400);
    if (reason.length < 3 || reason.length > 500) return json({ error: "Informe um motivo entre 3 e 500 caracteres." }, 400);

    const { data: scope, error: scopeError } = await caller.rpc("admin_get_test_account_deletion_scope", { p_user_id: userId });
    if (scopeError) return json({ error: scopeError.message }, 403);
    const tenantIds = Array.isArray(scope?.tenantIds) ? scope.tenantIds.filter((id: unknown) => typeof id === "string" && UUID.test(id)) as string[] : [];

    const { data: deletion, error: deletionError } = await caller.rpc("admin_delete_test_account", {
      p_user_id: userId,
      p_confirmation: confirmation,
      p_reason: reason,
    });
    if (deletionError) return json({ error: deletionError.message }, 400);

    let removedFiles = 0;
    try {
      for (const tenantId of tenantIds) {
        removedFiles += await removeTenantStorage(service, tenantId);
        const { error: markError } = await caller.rpc("admin_mark_test_account_storage_cleaned", {
          p_user_id: userId,
          p_tenant_id: tenantId,
        });
        if (markError) throw new Error("Arquivos removidos, mas não foi possível registrar a limpeza: " + markError.message);
      }
    } catch (storageError) {
      console.error("[admin-delete-test-account] storage cleanup pending", storageError instanceof Error ? storageError.message : "unknown");
      return json({
        error: "Os dados do estabelecimento foram excluídos, mas a limpeza de imagens ficou pendente. Repita a exclusão desta conta para concluir a limpeza.",
        databaseDeleted: true,
        storageCleanupPending: true,
      }, 502);
    }

    const { error: authDeleteError } = await service.auth.admin.deleteUser(userId);
    if (authDeleteError) {
      console.error("[admin-delete-test-account] auth deletion failed", authDeleteError.message);
      return json({
        error: "Os dados do estabelecimento e arquivos foram excluídos, mas o login ainda não foi removido. Repita a ação para concluir.",
        databaseDeleted: true,
        storageCleanupPending: false,
      }, 502);
    }

    return json({
      ok: true,
      userId,
      deletedTenantCount: Array.isArray(deletion?.tenantIds) ? deletion.tenantIds.length : 0,
      removedStorageFiles: removedFiles,
      authUserDeleted: true,
    });
  } catch (error) {
    console.error("[admin-delete-test-account] unexpected error", error instanceof Error ? error.message : "unknown");
    return json({ error: "Não foi possível concluir a exclusão definitiva da conta." }, 500);
  }
});
