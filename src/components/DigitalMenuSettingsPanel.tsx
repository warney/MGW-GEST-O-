import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  Globe,
  ListOrdered,
  Loader2,
  MapPin,
  RotateCcw,
  Save,
  Store,
} from 'lucide-react';
import { deleteTenantMenuImage } from '../services/storageService';
import type {
  DigitalMenuHomeSectionKey,
  DigitalMenuSettings,
  DigitalMenuSettingsInput,
} from '../types/finance';
import { formatCurrencyBRL } from '../utils/finance';
import {
  DEFAULT_DIGITAL_MENU_HOME_SECTIONS_ORDER,
  DIGITAL_MENU_HOME_SECTION_META,
  moveDigitalMenuHomeSection,
  normalizeDigitalMenuHomeSectionsOrder,
} from '../utils/menuPresentation';
import {
  formatDigitalMenuSaveErrorMessage,
  normalizePixKeyInput,
  sanitizeMenuSlug,
} from '../utils/onlineOrders';
import { ImageUploadField } from './ImageUploadField';
import { DigitalMenuPromoManager } from './DigitalMenuPromoBanners';

interface DigitalMenuSettingsPanelProps {
  workspaceId: string;
  settings: DigitalMenuSettings;
  activeProductsCount: number;
  activeCombosCount: number;
  onSave: (input: DigitalMenuSettingsInput) => Promise<void>;
  onPreviewPublicMenu?: (slug: string) => void;
  onOpenDeliveryRegions?: () => void;
}

export function DigitalMenuSettingsPanel({
  workspaceId,
  settings,
  activeProductsCount,
  activeCombosCount,
  onSave,
  onPreviewPublicMenu,
  onOpenDeliveryRegions,
}: DigitalMenuSettingsPanelProps) {
  const effectiveWorkspaceId = workspaceId || settings.tenantId || 'mgw_lanches';
  const [isActive, setIsActive] = useState(settings.isActive);
  const [isOpen, setIsOpen] = useState(settings.isOpen);
  const [storeName, setStoreName] = useState(settings.storeName);
  const [slug, setSlug] = useState(settings.slug);
  const [description, setDescription] = useState(settings.description);
  const [phoneWhatsapp, setPhoneWhatsapp] = useState(settings.phoneWhatsapp);
  const [address, setAddress] = useState(settings.address);
  const [openingHours, setOpeningHours] = useState(settings.openingHours);
  const [pixKey, setPixKey] = useState(settings.pixKey || '');
  const [deliveryFee, setDeliveryFee] = useState(String(settings.deliveryFee));
  const [minimumOrderAmount, setMinimumOrderAmount] = useState(
    String(settings.minimumOrderAmount),
  );
  const [acceptsDelivery, setAcceptsDelivery] = useState(settings.acceptsDelivery);
  const [acceptsPickup, setAcceptsPickup] = useState(settings.acceptsPickup);
  const [logoUrl, setLogoUrl] = useState(settings.logoUrl || '');
  const [logoPath, setLogoPath] = useState(settings.logoPath || '');
  const [bannerUrl, setBannerUrl] = useState(settings.bannerUrl || '');
  const [bannerPath, setBannerPath] = useState(settings.bannerPath || '');
  const [homeSectionsOrder, setHomeSectionsOrder] = useState<DigitalMenuHomeSectionKey[]>(() =>
    normalizeDigitalMenuHomeSectionsOrder(settings.homeSectionsOrder),
  );

  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setIsActive(settings.isActive);
    setIsOpen(settings.isOpen);
    setStoreName(settings.storeName);
    setSlug(settings.slug);
    setDescription(settings.description);
    setPhoneWhatsapp(settings.phoneWhatsapp);
    setAddress(settings.address);
    setOpeningHours(settings.openingHours);
    setPixKey(settings.pixKey || '');
    setDeliveryFee(String(settings.deliveryFee));
    setMinimumOrderAmount(String(settings.minimumOrderAmount));
    setAcceptsDelivery(settings.acceptsDelivery);
    setAcceptsPickup(settings.acceptsPickup);
    setLogoUrl(settings.logoUrl || '');
    setLogoPath(settings.logoPath || '');
    setBannerUrl(settings.bannerUrl || '');
    setBannerPath(settings.bannerPath || '');
    setHomeSectionsOrder(normalizeDigitalMenuHomeSectionsOrder(settings.homeSectionsOrder));
  }, [settings]);

  const isDefaultSectionsOrder =
    homeSectionsOrder.join(',') === DEFAULT_DIGITAL_MENU_HOME_SECTIONS_ORDER.join(',');

  const normalizedSlug = useMemo(
    () => sanitizeMenuSlug(slug || storeName || settings.slug, settings.slug),
    [slug, storeName, settings.slug],
  );

  const shareUrls = useMemo(() => {
    const origin =
      typeof window !== 'undefined' && window.location.origin
        ? window.location.origin
        : '';
    const demoSuffix =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('demo') === '1'
        ? '?demo=1'
        : '';
    return {
      slugPath: `/cardapio/${normalizedSlug}${demoSuffix}`,
      slugFull: `${origin}/cardapio/${normalizedSlug}${demoSuffix}`,
      defaultFull: `${origin}/cardapio${demoSuffix}`,
    };
  }, [normalizedSlug]);

  async function handleCopyLink(text: string) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const input = document.createElement('input');
        input.value = text;
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
      }
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 3000);
    } catch {
      setError('Não foi possível copiar o link automaticamente.');
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isSaving || uploadingLogo || uploadingBanner) return;

    setError(null);
    setIsSaving(true);

    const previousSavedLogoPath = settings.logoPath || '';
    const previousSavedBannerPath = settings.bannerPath || '';

    try {
      const cleanName = storeName.trim();
      const cleanSlug = sanitizeMenuSlug(slug || cleanName, settings.slug);
      const parsedDeliveryFee = Number(String(deliveryFee).replace(',', '.'));
      const parsedMinimumOrder = Number(
        String(minimumOrderAmount).replace(',', '.'),
      );
      const rawPixTrimmed = pixKey.trim().replace(/\s+/g, ' ');

      if (!cleanName) {
        throw new Error('Informe o nome público da loja para o cardápio.');
      }
      if (!cleanSlug) {
        throw new Error('Informe um slug válido (letras e números separados por hífen).');
      }
      if (rawPixTrimmed.length > 140) {
        throw new Error('A chave Pix deve ter no máximo 140 caracteres.');
      }
      if (!Number.isFinite(parsedDeliveryFee) || parsedDeliveryFee < 0) {
        throw new Error('Informe uma taxa de entrega válida (0 ou maior).');
      }
      if (!Number.isFinite(parsedMinimumOrder) || parsedMinimumOrder < 0) {
        throw new Error('Informe um valor de pedido mínimo válido (0 ou maior).');
      }
      if (!acceptsDelivery && !acceptsPickup) {
        throw new Error('Selecione pelo menos uma modalidade: Entrega ou Retirada.');
      }

      const normalizedPix = normalizePixKeyInput(rawPixTrimmed);

      await onSave({
        isActive,
        isOpen,
        storeName: cleanName,
        slug: cleanSlug,
        description: description.trim(),
        phoneWhatsapp: phoneWhatsapp.trim(),
        address: address.trim(),
        openingHours: openingHours.trim(),
        pixKey: normalizedPix,
        deliveryFee: Math.round(parsedDeliveryFee * 100) / 100,
        minimumOrderAmount: Math.round(parsedMinimumOrder * 100) / 100,
        acceptsDelivery,
        acceptsPickup,
        logoUrl,
        logoPath,
        bannerUrl,
        bannerPath,
        homeSectionsOrder,
      });

      if (previousSavedLogoPath && previousSavedLogoPath !== logoPath) {
        void deleteTenantMenuImage(effectiveWorkspaceId, previousSavedLogoPath);
      }
      if (previousSavedBannerPath && previousSavedBannerPath !== bannerPath) {
        void deleteTenantMenuImage(effectiveWorkspaceId, previousSavedBannerPath);
      }

      setPixKey(normalizedPix);
      setSlug(cleanSlug);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 3500);
    } catch (err) {
      console.error(
        'Erro ao validar ou salvar Cardápio Digital (Chave Pix / configurações):',
        err,
      );
      setError(formatDigitalMenuSaveErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section className="max-w-3xl bg-[#FFFFFF] border border-[#E5E7EB] rounded-2xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-[#E5E7EB] pb-4">
        <div>
          <h2 className="text-lg font-bold text-[#111827] flex items-center gap-2">
            <Globe className="w-5 h-5 text-[#EAB308]" />
            Cardápio Digital e Pedidos Online
          </h2>
          <p className="text-xs text-[#6B7280] mt-1">
            Sincronizado automaticamente com seus produtos e combos ativos ({activeCombosCount}{' '}
            combo{activeCombosCount === 1 ? '' : 's'} · {activeProductsCount} produto
            {activeProductsCount === 1 ? '' : 's'}).
          </p>
        </div>

        <span
          className={`text-xs font-semibold shrink-0 ${
            !isActive
              ? 'text-[#6B7280]'
              : isOpen
                ? 'text-[#22C55E]'
                : 'text-[#EAB308]'
          }`}
        >
          {!isActive
            ? 'Cardápio desativado'
            : isOpen
              ? 'Loja aberta para pedidos'
              : 'Loja fechada (somente visualização)'}
        </span>
      </div>

      {/* Shareable Public Link Card */}
      <div className="bg-[#F9FAFB] border border-[#E5E7EB] rounded-xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-[#111827]">
              Link público do cardápio
            </p>
            <p className="text-[11px] text-[#6B7280]">
              Compartilhe com seus clientes no WhatsApp, Instagram ou balcão.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyLink(shareUrls.slugFull)}
              className="min-h-[40px] px-3.5 rounded-lg border border-[#E5E7EB] hover:border-[#EAB308]/50 bg-[#FFFFFF] text-xs font-semibold text-[#111827] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              {copiedLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                  Link copiado
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-[#EAB308]" />
                  Copiar link
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                if (onPreviewPublicMenu) {
                  onPreviewPublicMenu(normalizedSlug);
                } else {
                  window.location.assign(shareUrls.slugPath);
                }
              }}
              className="min-h-[40px] px-3.5 rounded-lg bg-[#EAB308] hover:bg-[#F5C842] text-[#F9FAFB] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Abrir cardápio
            </button>
          </div>
        </div>

        <div className="px-3 py-2 rounded-lg bg-[#FFFFFF] border border-[#E5E7EB] text-xs font-mono text-[#4B5563] truncate">
          {shareUrls.slugFull}
        </div>
        <p className="text-[11px] text-[#6B7280] font-mono truncate">
          Link direto alternativo: {shareUrls.defaultFull}
        </p>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-[#EF4444]/10 border border-[#EF4444]/30 text-xs text-[#FCA5A5] break-words"
          >
            {error}
          </div>
        )}

        {savedToast && (
          <div
            role="status"
            className="p-3 rounded-xl bg-[#22C55E]/10 border border-[#22C55E]/30 text-xs text-[#86EFAC] flex items-center gap-2"
          >
            <Check className="w-4 h-4 shrink-0" />
            <span>Configurações do cardápio digital salvas com sucesso.</span>
          </div>
        )}

        <div className="pt-1">
          <h3 className="text-sm font-semibold text-[#111827]">Status de funcionamento</h3>
          <p className="text-xs text-[#6B7280] mt-1">Controle a disponibilidade do cardápio e o recebimento de pedidos.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#EAB308] cursor-pointer"
            />
            <div>
              <span className="block text-sm font-semibold text-[#111827]">
                Ativar cardápio digital
              </span>
              <span className="block text-xs text-[#6B7280] mt-0.5">
                Quando desativado, o link público exibe cardápio indisponível.
              </span>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] cursor-pointer">
            <input
              type="checkbox"
              checked={isOpen}
              onChange={(e) => setIsOpen(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#22C55E] cursor-pointer"
            />
            <div>
              <span className="block text-sm font-semibold text-[#111827]">
                Loja aberta agora
              </span>
              <span className="block text-xs text-[#6B7280] mt-0.5">
                Se fechado, o cliente navega no cardápio sem finalizar pedido.
              </span>
            </div>
          </label>
        </div>

        <div className="pt-4 border-t border-[#E5E7EB]">
          <h3 className="text-sm font-semibold text-[#111827]">Dados do estabelecimento</h3>
          <p className="text-xs text-[#6B7280] mt-1">Nome público, endereço do cardápio e apresentação da lanchonete para os clientes.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="dm-store-name"
              className="block text-xs font-medium text-[#4B5563] mb-1.5"
            >
              Nome público da loja
            </label>
            <input
              id="dm-store-name"
              type="text"
              maxLength={80}
              value={storeName}
              onChange={(e) => setStoreName(e.target.value)}
              required
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] focus:border-[#EAB308] focus:outline-none text-sm text-[#111827]"
            />
          </div>

          <div>
            <label
              htmlFor="dm-slug"
              className="block text-xs font-medium text-[#4B5563] mb-1.5"
            >
              Slug / endereço do cardápio
            </label>
            <input
              id="dm-slug"
              type="text"
              maxLength={60}
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="mgw-lanches"
              required
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] focus:border-[#EAB308] focus:outline-none text-sm text-[#111827] font-mono"
            />
            <p className="text-[11px] text-[#6B7280] mt-1 font-mono">
              URL final: /cardapio/{normalizedSlug}
            </p>
          </div>
        </div>

        <div>
          <label
            htmlFor="dm-description"
            className="block text-xs font-medium text-[#4B5563] mb-1.5"
          >
            Descrição curta da lanchonete
          </label>
          <textarea
            id="dm-description"
            rows={2}
            maxLength={300}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Lanches artesanais, combos especiais e entrega rápida."
            className="w-full px-3.5 py-2.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] focus:border-[#EAB308] focus:outline-none text-sm text-[#111827]"
          />
        </div>

        <div className="pt-4 border-t border-[#E5E7EB]">
          <h3 className="text-sm font-semibold text-[#111827]">Identidade visual</h3>
          <p className="text-xs text-[#6B7280] mt-1">Logo e banner exibidos no cabeçalho do cardápio público.</p>
        </div>
        <div className="space-y-3 pt-1">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#EAB308]">
              Identidade visual (Logo e Banner)
            </h3>
            <p className="text-[11px] text-[#6B7280] mt-0.5">
              Personalize o topo do seu cardápio público. Depois de enviar ou remover, clique em Salvar Cardápio Digital.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <ImageUploadField
              label="Logo da loja"
              helperText="Exibida no topo do cardápio (quadrada, otimizada automaticamente)."
              workspaceId={effectiveWorkspaceId}
              folder="branding"
              entityHint="logo"
              preset="logo"
              valueUrl={logoUrl}
              valuePath={logoPath}
              savedPath={settings.logoPath || ''}
              onChange={({ url, path }) => {
                setLogoUrl(url);
                setLogoPath(path);
              }}
              onUploadingChange={setUploadingLogo}
              disabled={isSaving}
            />

            <ImageUploadField
              label="Banner principal do cardápio"
              helperText="Fundo de destaque do cabeçalho (horizontal). Opcional."
              workspaceId={effectiveWorkspaceId}
              folder="branding"
              entityHint="banner"
              preset="banner"
              valueUrl={bannerUrl}
              valuePath={bannerPath}
              savedPath={settings.bannerPath || ''}
              onChange={({ url, path }) => {
                setBannerUrl(url);
                setBannerPath(path);
              }}
              onUploadingChange={setUploadingBanner}
              disabled={isSaving}
            />
          </div>
        </div>

        <DigitalMenuPromoManager workspaceId={effectiveWorkspaceId} />

        {/* Manual ordering of Digital Menu home sections */}
        <div
          data-testid="digital-menu-sections-order-editor"
          className="pt-4 border-t border-[#E5E7EB] space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#111827] flex items-center gap-2">
                <ListOrdered className="w-4 h-4 text-[#EAB308]" aria-hidden="true" />
                Organização das seções do Cardápio Digital
              </h3>
              <p className="text-xs text-[#6B7280] mt-1">
                Defina a posição vertical das seções exibidas abaixo do banner promocional no cardápio público.
              </p>
            </div>

            {!isDefaultSectionsOrder && (
              <button
                type="button"
                data-testid="reset-sections-order-btn"
                onClick={() =>
                  setHomeSectionsOrder([...DEFAULT_DIGITAL_MENU_HOME_SECTIONS_ORDER])
                }
                disabled={isSaving}
                className="min-h-[34px] px-3 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] hover:border-[#EAB308]/60 text-xs font-semibold text-[#374151] inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 self-start"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#EAB308]" aria-hidden="true" />
                <span>Restaurar padrão</span>
              </button>
            )}
          </div>

          <ol className="space-y-2" aria-label="Ordem das seções da página inicial do cardápio">
            {homeSectionsOrder.map((sectionKey, index) => {
              const meta = DIGITAL_MENU_HOME_SECTION_META[sectionKey];
              const isFirst = index === 0;
              const isLast = index === homeSectionsOrder.length - 1;
              return (
                <li
                  key={sectionKey}
                  data-testid={`home-section-order-item-${sectionKey}`}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB]"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      className={`w-7 h-7 rounded-lg text-xs font-extrabold font-mono flex items-center justify-center shrink-0 mt-0.5 ${
                        isFirst
                          ? 'bg-[#EAB308] text-[#111827]'
                          : 'bg-[#FFFFFF] border border-[#E5E7EB] text-[#4B5563]'
                      }`}
                    >
                      {index + 1}º
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#111827]">
                          {meta.title}
                        </span>
                        {isFirst && (
                          <span className="px-2 py-0.5 rounded-full bg-[#FEF3C7] border border-[#FDE68A] text-[10px] font-bold text-[#92400E]">
                            Logo abaixo do banner promocional
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#6B7280] mt-0.5">{meta.description}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      data-testid={`move-section-up-${sectionKey}`}
                      aria-label={`Mover ${meta.title} para cima`}
                      disabled={isFirst || isSaving}
                      onClick={() =>
                        setHomeSectionsOrder((prev) =>
                          moveDigitalMenuHomeSection(prev, sectionKey, 'up'),
                        )
                      }
                      className="min-h-[34px] px-2.5 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] hover:border-[#EAB308]/60 text-xs font-semibold text-[#111827] inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">Subir</span>
                    </button>
                    <button
                      type="button"
                      data-testid={`move-section-down-${sectionKey}`}
                      aria-label={`Mover ${meta.title} para baixo`}
                      disabled={isLast || isSaving}
                      onClick={() =>
                        setHomeSectionsOrder((prev) =>
                          moveDigitalMenuHomeSection(prev, sectionKey, 'down'),
                        )
                      }
                      className="min-h-[34px] px-2.5 rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] hover:border-[#EAB308]/60 text-xs font-semibold text-[#111827] inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">Descer</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>

          <p className="text-[11px] text-[#6B7280]">
            Se alguma seção não tiver itens ativos no momento (ex.: nenhum histórico de compras para &ldquo;Peça de novo&rdquo;), ela permanece oculta automaticamente sem deixar espaços vazios.
          </p>
        </div>

        <div className="pt-4 border-t border-[#E5E7EB]">
          <h3 className="text-sm font-semibold text-[#111827]">Contato e funcionamento</h3>
          <p className="text-xs text-[#6B7280] mt-1">Informações que ajudam o cliente a entrar em contato e saber quando a loja atende.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="dm-whatsapp"
              className="block text-xs font-medium text-[#4B5563] mb-1.5"
            >
              WhatsApp da loja
            </label>
            <input
              id="dm-whatsapp"
              type="tel"
              maxLength={32}
              value={phoneWhatsapp}
              onChange={(e) => setPhoneWhatsapp(e.target.value)}
              placeholder="(11) 99999-9999"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] focus:border-[#EAB308] focus:outline-none text-sm text-[#111827] font-mono"
            />
          </div>

          <div>
            <label
              htmlFor="dm-hours"
              className="block text-xs font-medium text-[#4B5563] mb-1.5"
            >
              Horário de funcionamento
            </label>
            <textarea
              id="dm-hours"
              rows={2}
              maxLength={500}
              value={openingHours}
              onChange={(e) => setOpeningHours(e.target.value)}
              placeholder="Segunda a sexta: 18h às 23h\nSábado e domingo: 18h às 00h"
              className="w-full min-h-[76px] px-3.5 py-2.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] focus:border-[#EAB308] focus:outline-none text-sm text-[#111827] resize-y"
            />
            <p className="text-[11px] text-[#6B7280] mt-1">Você pode informar os dias e horários em linhas separadas. Esse texto será exibido no cardápio público.</p>
          </div>
        </div>

        <div>
          <label
            htmlFor="dm-address"
            className="block text-xs font-medium text-[#4B5563] mb-1.5"
          >
            Endereço para retirada / referência
          </label>
          <input
            id="dm-address"
            type="text"
            maxLength={240}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Rua Principal, 123 - Centro"
            className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] focus:border-[#EAB308] focus:outline-none text-sm text-[#111827]"
          />
        </div>

        <div className="pt-4 border-t border-[#E5E7EB]">
          <h3 className="text-sm font-semibold text-[#111827]">Entrega, retirada e pagamento</h3>
          <p className="text-xs text-[#6B7280] mt-1">Configure taxas, pedido mínimo, modalidades disponíveis e a chave Pix exibida ao cliente.</p>
        </div>
        <div>
          <label
            htmlFor="dm-pix-key"
            className="block text-xs font-medium text-[#4B5563] mb-1.5"
          >
            Chave Pix da loja (opcional)
          </label>
          <input
            id="dm-pix-key"
            type="text"
            maxLength={140}
            value={pixKey}
            onChange={(e) => setPixKey(e.target.value)}
            placeholder="CPF, CNPJ, e-mail, telefone ou chave aleatória"
            className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] focus:border-[#EAB308] focus:outline-none text-sm text-[#111827] font-mono"
          />
          <p className="text-[11px] text-[#6B7280] mt-1">
            Quando preenchida, clientes que escolherem Pix poderão copiar a chave na tela final do pedido (ou pagar na entrega/retirada).
          </p>
        </div>

        {/* Fees & Rules */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="dm-delivery-fee"
              className="block text-xs font-medium text-[#4B5563] mb-1.5"
            >
              Taxa base / fallback de entrega (R$)
            </label>
            <input
              id="dm-delivery-fee"
              type="number"
              min="0"
              step="0.50"
              inputMode="decimal"
              value={deliveryFee}
              onChange={(e) => setDeliveryFee(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] focus:border-[#EAB308] focus:outline-none text-sm text-[#111827] font-mono tabular-nums"
            />
            <p className="text-[11px] text-[#6B7280] mt-1 font-mono tabular-nums">
              {Number(deliveryFee || 0) <= 0
                ? 'Entrega base grátis'
                : `Valor base quando não houver regra específica por bairro (${formatCurrencyBRL(Number(deliveryFee) || 0)})`}
            </p>
          </div>

          <div>
            <label
              htmlFor="dm-min-order"
              className="block text-xs font-medium text-[#4B5563] mb-1.5"
            >
              Pedido mínimo base (R$)
            </label>
            <input
              id="dm-min-order"
              type="number"
              min="0"
              step="1"
              inputMode="decimal"
              value={minimumOrderAmount}
              onChange={(e) => setMinimumOrderAmount(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] focus:border-[#EAB308] focus:outline-none text-sm text-[#111827] font-mono tabular-nums"
            />
            <p className="text-[11px] text-[#6B7280] mt-1">
              0 para não exigir valor mínimo base em itens.
            </p>
          </div>
        </div>

        <div className="rounded-xl bg-[#FFFBEB] border border-[#FDE68A] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <MapPin className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="text-xs text-[#92400E] leading-relaxed">
              <strong className="font-semibold text-[#172033]">
                Taxas por região, bairros e entrega grátis:
              </strong>{' '}
              os campos acima funcionam como valores base / fallback. Quando houver regiões, bairros ou regra de entrega grátis configurados em{' '}
              <strong>Regiões e taxas (MGW Delivery)</strong>, eles prevalecem automaticamente no Cardápio Digital.
            </div>
          </div>
          {onOpenDeliveryRegions && (
            <button
              type="button"
              onClick={onOpenDeliveryRegions}
              className="min-h-[38px] px-3.5 rounded-xl bg-white border border-[#FDE68A] hover:bg-[#FEF3C7] text-xs font-semibold text-[#92400E] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-center"
            >
              <span>Gerenciar regiões e taxas</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Fulfillment Options */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <label className="flex items-center gap-3 p-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] cursor-pointer">
            <input
              type="checkbox"
              checked={acceptsDelivery}
              onChange={(e) => setAcceptsDelivery(e.target.checked)}
              className="w-4 h-4 accent-[#EAB308] cursor-pointer"
            />
            <Store className="w-4 h-4 text-[#EAB308] shrink-0" />
            <span className="text-sm font-medium text-[#111827]">
              Aceitar pedidos para Entrega
            </span>
          </label>

          <label className="flex items-center gap-3 p-3.5 rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] cursor-pointer">
            <input
              type="checkbox"
              checked={acceptsPickup}
              onChange={(e) => setAcceptsPickup(e.target.checked)}
              className="w-4 h-4 accent-[#EAB308] cursor-pointer"
            />
            <Store className="w-4 h-4 text-[#22C55E] shrink-0" />
            <span className="text-sm font-medium text-[#111827]">
              Aceitar Retirada no balcão
            </span>
          </label>
        </div>

        <div className="pt-2">
          <button
            type="submit"
            disabled={isSaving || uploadingLogo || uploadingBanner}
            aria-busy={isSaving}
            className="w-full sm:w-auto min-h-[46px] px-6 rounded-xl bg-[#EAB308] hover:bg-[#F5C842] text-[#F9FAFB] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Salvando...
              </>
            ) : uploadingLogo || uploadingBanner ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Aguarde o envio da imagem...
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                Salvar Cardápio Digital
              </>
            )}
          </button>
        </div>
      </form>
    </section>
  );
}
