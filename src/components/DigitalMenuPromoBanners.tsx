import { useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, Loader2, Trash2, ChevronLeft, ChevronRight } from 'lucide-react';
import { getSupabaseClient } from '../lib/supabase';
import { isDemoSandboxActive } from '../services/demoSandbox';
import { deleteTenantMenuImage, uploadTenantMenuImage } from '../services/storageService';
import type { PublicCatalogCombo, PublicCatalogProduct } from '../types/finance';

type PromoAction = 'none' | 'product' | 'combo';
interface PromoBanner {
  id: string;
  tenant_id: string;
  sort_order: number;
  image_url: string;
  image_path: string;
  is_active: boolean;
  click_action: PromoAction;
  target_id: string | null;
  zoom: number;
  position_x: number;
  position_y: number;
  display_interval_seconds: number;
}
interface PublicPromoBanner {
  id: string;
  imageUrl: string;
  zoom: number;
  positionX: number;
  positionY: number;
  clickAction: PromoAction;
  targetId: string | null;
  sortOrder: number;
  displayIntervalSeconds: number;
}
const INTERVALS = [5, 7, 10, 15];

export function PublicMenuPromoCarousel({
  slug,
  products,
  combos,
  onSelectProduct,
  onSelectCombo,
  onViewOffers,
  fallbackBannerUrl,
  storeName,
  isDark = true,
}: {
  slug: string;
  products: PublicCatalogProduct[];
  combos: PublicCatalogCombo[];
  onSelectProduct: (product: PublicCatalogProduct) => void;
  onSelectCombo: (combo: PublicCatalogCombo) => void;
  onViewOffers?: () => void;
  fallbackBannerUrl?: string;
  storeName?: string;
  isDark?: boolean;
}) {
  const [banners, setBanners] = useState<PublicPromoBanner[]>([]);
  const [active, setActive] = useState(0);
  const touchStartX = useRef<number | null>(null);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const { data, error } = await getSupabaseClient().rpc('get_public_menu_promo_banners', { p_slug: slug });
        if (!alive || error || !Array.isArray(data)) return;
        const rows = data.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'));
        setBanners(rows.map((row): PublicPromoBanner => ({
          id: String(row.id || ''),
          imageUrl: String(row.imageUrl || ''),
          zoom: Math.min(2.5, Math.max(1, Number(row.zoom) || 1)),
          positionX: Math.min(100, Math.max(0, Number(row.positionX) || 50)),
          positionY: Math.min(100, Math.max(0, Number(row.positionY) || 50)),
          clickAction: row.clickAction === 'product' || row.clickAction === 'combo' ? row.clickAction : 'none',
          targetId: typeof row.targetId === 'string' ? row.targetId : null,
          sortOrder: Number(row.sortOrder) || 0,
          displayIntervalSeconds: INTERVALS.includes(Number(row.displayIntervalSeconds)) ? Number(row.displayIntervalSeconds) : 5,
        })).filter((item) => item.imageUrl).sort((a, b) => a.sortOrder - b.sortOrder));
      } catch {
        // Ignora falha silenciosa de banners promocionais
      }
    };
    void load();
    return () => { alive = false; };
  }, [slug]);

  const slides: PublicPromoBanner[] = useMemo(() => {
    if (banners.length > 0) return banners;
    if (fallbackBannerUrl) {
      return [
        {
          id: 'store-banner-fallback',
          imageUrl: fallbackBannerUrl,
          zoom: 1,
          positionX: 50,
          positionY: 50,
          clickAction: 'none',
          targetId: null,
          sortOrder: 0,
          displayIntervalSeconds: 6,
        },
      ];
    }
    return [];
  }, [banners, fallbackBannerUrl]);

  useEffect(() => {
    if (active >= slides.length && slides.length > 0) {
      setActive(0);
    }
  }, [slides.length, active]);

  useEffect(() => {
    if (slides.length < 2) return;
    const interval = slides[active]?.displayIntervalSeconds ?? 5;
    const timer = window.setTimeout(() => setActive((current) => (current + 1) % slides.length), interval * 1000);
    return () => window.clearTimeout(timer);
  }, [slides, active]);

  if (!slides.length) return null;
  const safeIndex = active < slides.length ? active : 0;
  const current = slides[safeIndex];
  const activate = () => {
    if (current.targetId) {
      if (current.clickAction === 'product') {
        const product = products.find((item) => item.id === current.targetId);
        if (product) {
          onSelectProduct(product);
          return;
        }
      } else if (current.clickAction === 'combo') {
        const combo = combos.find((item) => item.id === current.targetId);
        if (combo) {
          onSelectCombo(combo);
          return;
        }
      }
    }
    onViewOffers?.();
  };

  return (
    <section aria-label="Ofertas e promoções" data-testid="menu-promo-carousel" className="space-y-2">
      <div
        className={`relative overflow-hidden rounded-2xl border aspect-[16/7.2] sm:aspect-[16/5.4] min-h-[136px] sm:min-h-[168px] max-h-[220px] ${
          isDark
            ? 'border-[#242936] bg-[#14171F] shadow-[0_8px_24px_rgba(0,0,0,0.34)]'
            : 'border-[#E6E9F2] bg-white shadow-[0_6px_20px_rgba(17,24,39,0.08)]'
        }`}
        onTouchStart={(event) => { touchStartX.current = event.touches[0]?.clientX ?? null; }}
        onTouchEnd={(event) => {
          const start = touchStartX.current;
          const end = event.changedTouches[0]?.clientX;
          touchStartX.current = null;
          if (start === null || end === undefined || slides.length < 2) return;
          const delta = end - start;
          if (Math.abs(delta) < 35) return;
          setActive((currentIndex) => (currentIndex + (delta < 0 ? 1 : slides.length - 1)) % slides.length);
        }}
      >
        <img
          src={current.imageUrl}
          alt={storeName ? `Oferta de ${storeName}` : 'Banner promocional'}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
          style={{ transform: `scale(${current.zoom})`, objectPosition: `${current.positionX}% ${current.positionY}%` }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent"
        />

        <div className="absolute inset-x-3 bottom-3 flex items-center justify-center sm:justify-start">
          <button
            type="button"
            onClick={activate}
            className="min-h-[34px] px-4 rounded-full bg-[#F5B900] hover:bg-[#FFC928] text-[#111827] text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer shadow-[0_4px_14px_rgba(0,0,0,0.45)] transition-colors"
          >
            <span>Ver ofertas</span>
            <ChevronRight className="w-3.5 h-3.5 stroke-[2.6]" aria-hidden="true" />
          </button>
        </div>

        {slides.length > 1 && <>
          <button type="button" aria-label="Banner anterior" onClick={() => setActive((safeIndex - 1 + slides.length) % slides.length)} className="absolute left-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center cursor-pointer transition-colors"><ChevronLeft className="w-4 h-4" /></button>
          <button type="button" aria-label="Próximo banner" onClick={() => setActive((safeIndex + 1) % slides.length)} className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center cursor-pointer transition-colors"><ChevronRight className="w-4 h-4" /></button>
        </>}
      </div>
      <div className="flex items-center justify-center gap-1.5" role="tablist" aria-label="Selecionar promoção">
        {slides.map((banner, index) => (
          <button
            key={banner.id}
            type="button"
            role="tab"
            aria-selected={index === safeIndex}
            aria-label={`Mostrar banner ${index + 1}`}
            onClick={() => setActive(index)}
            className={`h-2 rounded-full transition-all cursor-pointer ${
              index === safeIndex
                ? 'w-5 bg-[#F5B900]'
                : isDark
                  ? 'w-2 bg-[#4B5563]'
                  : 'w-2 bg-[#CBD5E1]'
            }`}
          />
        ))}
      </div>
    </section>
  );
}

export function DigitalMenuPromoManager({ workspaceId }: { workspaceId: string }) {
  const [banners, setBanners] = useState<PromoBanner[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [interval, setInterval] = useState(5);
  const [message, setMessage] = useState('');
  const [products, setProducts] = useState<Array<{id:string;name:string}>>([]);
  const [combos, setCombos] = useState<Array<{id:string;name:string}>>([]);
  const supabase = useMemo(() => {
    try {
      return getSupabaseClient();
    } catch {
      return null;
    }
  }, []);

  const refresh = async () => {
    if (!supabase || isDemoSandboxActive()) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [productResult, comboResult] = await Promise.all([
      supabase.from('products').select('id,name').eq('tenant_id', workspaceId).eq('active', true).order('name'),
      supabase.from('combos').select('id,name').eq('tenant_id', workspaceId).eq('active', true).order('name'),
    ]);
    setProducts((productResult.data || []) as Array<{id:string;name:string}>);
    setCombos((comboResult.data || []) as Array<{id:string;name:string}>);
    const { data, error } = await supabase.from('digital_menu_promo_banners').select('*').eq('tenant_id', workspaceId).order('sort_order');
    if (error) setMessage(error.message);
    else {
      const rows = (data || []) as PromoBanner[];
      setBanners(rows);
      if (rows[0]?.display_interval_seconds) setInterval(rows[0].display_interval_seconds);
    }
    setLoading(false);
  };
  useEffect(() => { void refresh(); }, [workspaceId]);

  const save = async (banner: PromoBanner) => {
    if (!supabase) return;
    const { error } = await supabase.from('digital_menu_promo_banners').upsert({
      id: banner.id, tenant_id: workspaceId, sort_order: banner.sort_order,
      image_url: banner.image_url, image_path: banner.image_path, is_active: banner.is_active,
      click_action: banner.click_action, target_id: banner.click_action === 'none' ? null : banner.target_id,
      zoom: banner.zoom, position_x: banner.position_x, position_y: banner.position_y,
      display_interval_seconds: interval, updated_at: new Date().toISOString(),
    }, { onConflict: 'id' });
    if (error) throw error;
  };

  const upload = async (slot: number, file?: File) => {
    if (!file) return;
    setBusy(slot); setMessage('');
    try {
      const uploaded = await uploadTenantMenuImage({ workspaceId, folder: 'branding', entityHint: 'banner', entityId: `promo_${slot}`, file, preset: 'banner' });
      const existing = banners.find((item) => item.sort_order === slot);
      const next: PromoBanner = {
        id: existing?.id || crypto.randomUUID(), tenant_id: workspaceId, sort_order: slot,
        image_url: uploaded.url, image_path: uploaded.path, is_active: true,
        click_action: existing?.click_action || 'none', target_id: existing?.target_id || null,
        zoom: existing?.zoom || 1, position_x: existing?.position_x ?? 50, position_y: existing?.position_y ?? 50,
        display_interval_seconds: interval,
      };
      await save(next);
      if (existing?.image_path && existing.image_path !== uploaded.path) void deleteTenantMenuImage(workspaceId, existing.image_path);
      await refresh();
      setMessage('Banner salvo com sucesso.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível salvar o banner.'); }
    finally { setBusy(null); }
  };

  const patch = async (banner: PromoBanner, changes: Partial<PromoBanner>) => {
    if (changes.click_action && changes.click_action !== 'none') {
      setBanners((prev) => prev.map((item) => item.id === banner.id ? { ...item, ...changes, target_id: null } : item));
      setMessage('Agora selecione o produto ou combo para salvar o destino.');
      return;
    }
    if (banner.click_action !== 'none' && Object.prototype.hasOwnProperty.call(changes, 'target_id') && !changes.target_id) {
      setMessage('Selecione um produto ou combo válido.');
      return;
    }
    setBusy(banner.sort_order); setMessage('');
    try { await save({ ...banner, ...changes }); await refresh(); setMessage('Configuração salva.'); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível salvar.'); }
    finally { setBusy(null); }
  };

  const remove = async (banner: PromoBanner) => {
    if (!supabase) return;
    setBusy(banner.sort_order); setMessage('');
    try {
      const { error } = await supabase.from('digital_menu_promo_banners').delete().eq('id', banner.id).eq('tenant_id', workspaceId);
      if (error) throw error;
      if (banner.image_path) void deleteTenantMenuImage(workspaceId, banner.image_path);
      await refresh(); setMessage('Banner removido.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Não foi possível remover.'); }
    finally { setBusy(null); }
  };

  const targets = (kind: PromoAction) => kind === 'product' ? products : combos;
  return <section className="rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-5 space-y-4">
    <div className="flex items-start justify-between gap-3"><div><h3 className="text-sm font-bold text-[#111827]">Banners promocionais</h3><p className="text-xs text-[#6B7280] mt-1">Até 3 imagens horizontais entre a busca e as categorias do cardápio público.</p></div><span className="text-[10px] font-semibold rounded-full bg-[#FEF3C7] text-[#92400E] px-2.5 py-1">Até 3</span></div>
    <div className="max-w-xs space-y-1"><label className="text-xs font-semibold text-[#374151]">Troca automática</label><select value={interval} onChange={async (e) => { const value = Number(e.target.value); setInterval(value); if (!supabase || isDemoSandboxActive()) return; setBusy(0); setMessage(''); const { error } = await supabase.from('digital_menu_promo_banners').update({ display_interval_seconds: value, updated_at: new Date().toISOString() }).eq('tenant_id', workspaceId); if (error) setMessage(error.message); else { await refresh(); setMessage('Intervalo atualizado.'); } setBusy(null); }} className="w-full min-h-[40px] rounded-xl border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]">{INTERVALS.map((value) => <option key={value} value={value}>{value} segundos</option>)}</select></div>
    {loading ? <div className="py-6 text-center text-xs text-[#6B7280]"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Carregando banners...</div> : <div className="grid grid-cols-1 gap-4">
      {[1,2,3].map((slot) => {
        const banner = banners.find((item) => item.sort_order === slot);
        return <article key={slot} className="rounded-xl border border-[#E5E7EB] p-3 space-y-3">
          <div className="flex items-center justify-between"><strong className="text-xs text-[#111827]">Banner {slot}</strong>{banner && <button type="button" onClick={() => void remove(banner)} disabled={busy !== null} className="text-xs text-red-600 inline-flex items-center gap-1"><Trash2 className="w-3.5 h-3.5"/>Remover</button>}</div>
          <div className="relative aspect-[16/5] min-h-[86px] max-h-[150px] overflow-hidden rounded-lg bg-[#F3F4F6] border border-[#E5E7EB]">
            {banner?.image_url ? <img src={banner.image_url} alt={`Prévia do banner ${slot}`} className="w-full h-full object-cover" style={{ transform: `scale(${banner.zoom})`, objectPosition: `${banner.position_x}% ${banner.position_y}%` }} /> : <div className="w-full h-full flex items-center justify-center text-xs text-[#9CA3AF]"><ImagePlus className="w-5 h-5 mr-2"/>Imagem horizontal 16:5</div>}
          </div>
          <label className="inline-flex min-h-[38px] items-center gap-2 rounded-lg border border-[#E5E7EB] px-3 text-xs font-semibold text-[#374151] cursor-pointer"><ImagePlus className="w-4 h-4"/>{busy === slot ? 'Enviando...' : banner ? 'Trocar imagem' : 'Enviar imagem'}<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={busy !== null} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; void upload(slot, file); }}/></label>
          {banner && <>
            <div className="grid grid-cols-2 gap-3"><label className="text-[11px] text-[#4B5563]">Zoom · {banner.zoom.toFixed(2)}x<input type="range" min="1" max="2.5" step="0.05" value={banner.zoom} onChange={(e) => setBanners((prev) => prev.map((x) => x.id === banner.id ? { ...x, zoom: Number(e.target.value) } : x))} onMouseUp={() => void patch(banner, { zoom: banner.zoom })} onTouchEnd={() => void patch(banner, { zoom: banner.zoom })} className="block w-full accent-[#EAB308]"/></label>
              <label className="text-[11px] text-[#4B5563]">Posição horizontal<input type="range" min="0" max="100" value={banner.position_x} onChange={(e) => setBanners((prev) => prev.map((x) => x.id === banner.id ? { ...x, position_x: Number(e.target.value) } : x))} onMouseUp={() => void patch(banner, { position_x: banner.position_x })} onTouchEnd={() => void patch(banner, { position_x: banner.position_x })} className="block w-full accent-[#EAB308]"/></label>
            </div>
            <label className="block text-[11px] text-[#4B5563]">Posição vertical<input type="range" min="0" max="100" value={banner.position_y} onChange={(e) => setBanners((prev) => prev.map((x) => x.id === banner.id ? { ...x, position_y: Number(e.target.value) } : x))} onMouseUp={() => void patch(banner, { position_y: banner.position_y })} onTouchEnd={() => void patch(banner, { position_y: banner.position_y })} className="block w-full accent-[#EAB308]"/></label>
            <label className="flex items-center gap-2 text-xs text-[#374151]"><input type="checkbox" checked={banner.is_active} onChange={(e) => void patch(banner, { is_active: e.target.checked })} className="accent-[#EAB308]"/>Exibir no cardápio público</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2"><select value={banner.click_action} onChange={(e) => { const click_action = e.target.value as PromoAction; void patch(banner, { click_action, target_id: click_action === 'none' ? null : '' }); }} className="min-h-[40px] rounded-lg border border-[#E5E7EB] px-2 text-xs text-[#111827]"><option value="none">Sem ação ao clicar</option><option value="product">Abrir produto</option><option value="combo">Abrir combo</option></select>
              {banner.click_action !== 'none' && <select value={banner.target_id || ''} onChange={(e) => void patch(banner, { target_id: e.target.value })} className="min-h-[40px] rounded-lg border border-[#E5E7EB] px-2 text-xs text-[#111827]"><option value="">Selecione o destino</option>{targets(banner.click_action).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}
            </div>
          </>}
        </article>;
      })}
    </div>}
    {message && <p role="status" className="text-xs text-[#4B5563]">{message}</p>}
    <p className="text-[10px] text-[#6B7280]">Formato recomendado: 16:5. Imagens JPG, PNG ou WebP de até 8 MB antes da otimização.</p>
  </section>;
}
