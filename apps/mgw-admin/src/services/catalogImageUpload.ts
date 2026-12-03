import { getSupabaseAdminClient } from './supabaseClient';

export type CatalogImageKind = 'product' | 'combo';
export type BrandingImageKind = 'logo' | 'banner';
export type MenuImageKind = CatalogImageKind | BrandingImageKind;

export const ALLOWED_CATALOG_RAW_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export const MAX_RAW_CATALOG_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_STORAGE_CATALOG_IMAGE_BYTES = 2 * 1024 * 1024;

interface EdgeSignedUploadResponse {
  bucket?: string;
  tenantId?: string;
  path?: string;
  signedUrl?: string;
  publicUrl?: string;
  contentType?: string;
  error?: string;
  code?: string;
}

const IMAGE_COMPRESSION_PRESETS: Record<
  MenuImageKind,
  { maxWidth: number; maxHeight: number; quality: number }
> = {
  logo: { maxWidth: 512, maxHeight: 512, quality: 0.85 },
  banner: { maxWidth: 1440, maxHeight: 720, quality: 0.82 },
  product: { maxWidth: 800, maxHeight: 800, quality: 0.82 },
  combo: { maxWidth: 800, maxHeight: 800, quality: 0.82 },
};

function resolveMenuStorageEdgeUrl(): { edgeUrl: string; anonKey: string } {
  const supabaseUrl = (import.meta.env?.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const anonKey = (import.meta.env?.VITE_SUPABASE_ANON_KEY ?? '').trim();
  if (!supabaseUrl || !anonKey) {
    throw new Error(
      'Configuração do Supabase Storage ausente no ambiente (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).',
    );
  }
  return {
    edgeUrl: `${supabaseUrl}/functions/v1/menu-storage`,
    anonKey,
  };
}

export function validateCatalogImageFile(file: File): void {
  const mime = (file.type || '').trim().toLowerCase();
  if (!(ALLOWED_CATALOG_RAW_MIME_TYPES as readonly string[]).includes(mime)) {
    throw new Error('Formato inválido. Envie uma imagem JPG, PNG ou WebP.');
  }
  if (file.size <= 0) {
    throw new Error('O arquivo selecionado está vazio.');
  }
  if (file.size > MAX_RAW_CATALOG_IMAGE_BYTES) {
    throw new Error('A imagem selecionada excede 8 MB. Escolha um arquivo menor.');
  }
}

export function isValidCatalogTenantStoragePath(
  path: string,
  tenantId: string,
  kind: CatalogImageKind,
): boolean {
  const cleanTenant = tenantId.trim().toLowerCase();
  if (!cleanTenant) return false;
  const folder = kind === 'product' ? 'products' : 'combos';
  const pattern = new RegExp(
    `^tenants/${cleanTenant}/${folder}/[a-zA-Z0-9_-]{1,80}/[a-zA-Z0-9_.-]{3,160}$`,
  );
  return pattern.test(path.trim());
}

export function isValidBrandingTenantStoragePath(
  path: string,
  tenantId: string,
  kind: BrandingImageKind,
): boolean {
  const cleanTenant = tenantId.trim().toLowerCase();
  if (!cleanTenant) return false;
  const subFolder = kind === 'logo' ? 'logo' : 'banner';
  const pattern = new RegExp(
    `^tenants/${cleanTenant}/branding/${subFolder}/[a-zA-Z0-9_.-]{3,160}$`,
  );
  return pattern.test(path.trim());
}

export function isValidMenuTenantStoragePath(
  path: string,
  tenantId: string,
  kind: MenuImageKind,
): boolean {
  if (kind === 'logo' || kind === 'banner') {
    return isValidBrandingTenantStoragePath(path, tenantId, kind);
  }
  return isValidCatalogTenantStoragePath(path, tenantId, kind);
}

async function compressMenuImage(
  file: File,
  kind: MenuImageKind,
): Promise<{
  blob: Blob;
  contentType: 'image/webp' | 'image/jpeg' | 'image/png';
}> {
  validateCatalogImageFile(file);

  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    if (file.size <= MAX_STORAGE_CATALOG_IMAGE_BYTES) {
      return {
        blob: file,
        contentType: file.type as 'image/webp' | 'image/jpeg' | 'image/png',
      };
    }
    throw new Error('Ambiente atual não suporta redimensionamento de imagem acima de 2 MB.');
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const preset = IMAGE_COMPRESSION_PRESETS[kind];
    const scale = Math.min(
      1,
      preset.maxWidth / Math.max(bitmap.width, 1),
      preset.maxHeight / Math.max(bitmap.height, 1),
    );
    const targetW = Math.max(1, Math.round(bitmap.width * scale));
    const targetH = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas indisponível para compressão da imagem.');
    }
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    const tryEncode = (mime: 'image/webp' | 'image/jpeg', quality: number) =>
      new Promise<Blob | null>((resolve) => {
        canvas.toBlob((blob) => resolve(blob), mime, quality);
      });

    let blob = await tryEncode('image/webp', preset.quality);
    let contentType: 'image/webp' | 'image/jpeg' = 'image/webp';

    if (!blob || blob.type !== 'image/webp') {
      blob = await tryEncode('image/jpeg', Math.min(0.88, preset.quality + 0.03));
      contentType = 'image/jpeg';
    }

    if (blob && blob.size > MAX_STORAGE_CATALOG_IMAGE_BYTES) {
      blob = await tryEncode(contentType, 0.7);
    }

    if (!blob || blob.size > MAX_STORAGE_CATALOG_IMAGE_BYTES) {
      throw new Error('Não foi possível comprimir a imagem para até 2 MB.');
    }

    return { blob, contentType };
  } catch (err) {
    if (file.size <= MAX_STORAGE_CATALOG_IMAGE_BYTES) {
      return {
        blob: file,
        contentType: file.type as 'image/webp' | 'image/jpeg' | 'image/png',
      };
    }
    throw err instanceof Error
      ? err
      : new Error('Falha ao processar a imagem selecionada.');
  } finally {
    bitmap?.close();
  }
}

async function uploadMenuImageInternal(params: {
  tenantId: string;
  kind: MenuImageKind;
  entityId?: string;
  file: File;
}): Promise<{ imageUrl: string; imagePath: string }> {
  const cleanTenant = params.tenantId.trim().toLowerCase();
  if (!cleanTenant) {
    throw new Error('Estabelecimento não identificado para envio da imagem.');
  }

  const { edgeUrl, anonKey } = resolveMenuStorageEdgeUrl();
  const supabase = getSupabaseAdminClient();
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (sessionError || !accessToken) {
    throw new Error('Sessão administrativa expirada. Entre novamente para enviar imagens.');
  }

  const compressed = await compressMenuImage(params.file, params.kind);
  const safeEntityId =
    params.kind === 'logo' || params.kind === 'banner'
      ? undefined
      : (params.entityId ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) ||
        `${params.kind}_${Date.now()}`;

  const edgeRes = await fetch(edgeUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      action: 'create-upload-url',
      tenantId: cleanTenant,
      kind: params.kind,
      ...(safeEntityId ? { entityId: safeEntityId } : {}),
      contentType: compressed.contentType,
      fileSize: compressed.blob.size,
    }),
  });

  const payload = (await edgeRes.json().catch(() => ({}))) as EdgeSignedUploadResponse;
  if (!edgeRes.ok) {
    if (
      edgeRes.status === 403 &&
      payload.code === 'insufficient_role' &&
      (params.kind === 'logo' || params.kind === 'banner')
    ) {
      throw new Error(
        'A Edge Function menu-storage publicada no Supabase ainda não foi atualizada para liberar upload de logo e banner via MGW Admin (código: insufficient_role).',
      );
    }
    throw new Error(
      payload.error || `Falha ao autorizar envio da imagem (HTTP ${edgeRes.status}).`,
    );
  }

  const signedUrl = String(payload.signedUrl ?? '').trim();
  const publicUrl = String(payload.publicUrl ?? '').trim();
  const canonicalPath = String(payload.path ?? '').trim();

  if (
    !signedUrl ||
    !publicUrl ||
    !isValidMenuTenantStoragePath(canonicalPath, cleanTenant, params.kind)
  ) {
    throw new Error('Resposta inválida do servidor de armazenamento do Cardápio Digital.');
  }

  const putRes = await fetch(signedUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': compressed.contentType,
      'cache-control': 'max-age=31536000',
      'x-upsert': 'false',
    },
    body: compressed.blob,
  });

  if (!putRes.ok) {
    throw new Error(`Falha ao gravar imagem no Storage (HTTP ${putRes.status}).`);
  }

  return {
    imageUrl: publicUrl,
    imagePath: canonicalPath,
  };
}

async function deleteMenuImageInternal(params: {
  tenantId: string;
  kind: MenuImageKind;
  imagePath: string | null | undefined;
}): Promise<void> {
  const cleanTenant = params.tenantId.trim().toLowerCase();
  const cleanPath = String(params.imagePath ?? '').trim();
  if (!cleanTenant || !cleanPath) return;
  if (!isValidMenuTenantStoragePath(cleanPath, cleanTenant, params.kind)) return;

  try {
    const { edgeUrl, anonKey } = resolveMenuStorageEdgeUrl();
    const supabase = getSupabaseAdminClient();
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    if (!accessToken) return;

    await fetch(edgeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        action: 'delete',
        tenantId: cleanTenant,
        path: cleanPath,
      }),
    });
  } catch {
    // Remoção de imagem antiga não deve interromper o fluxo principal de salvamento.
  }
}

export async function uploadCatalogImageViaEdge(params: {
  tenantId: string;
  kind: CatalogImageKind;
  entityId: string;
  file: File;
}): Promise<{ imageUrl: string; imagePath: string }> {
  return uploadMenuImageInternal(params);
}

export async function deleteCatalogImageViaEdge(params: {
  tenantId: string;
  kind: CatalogImageKind;
  imagePath: string | null | undefined;
}): Promise<void> {
  return deleteMenuImageInternal(params);
}

export async function uploadBrandingImageViaEdge(params: {
  tenantId: string;
  kind: BrandingImageKind;
  file: File;
}): Promise<{ imageUrl: string; imagePath: string }> {
  return uploadMenuImageInternal({
    tenantId: params.tenantId,
    kind: params.kind,
    file: params.file,
  });
}

export async function deleteBrandingImageViaEdge(params: {
  tenantId: string;
  kind: BrandingImageKind;
  imagePath: string | null | undefined;
}): Promise<void> {
  return deleteMenuImageInternal(params);
}
