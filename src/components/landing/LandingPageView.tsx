import { useState, type ReactNode } from 'react';
import { MotionConfig, AnimatePresence, motion } from 'motion/react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  Handshake,
  MessageCircle,
  Moon,
  RotateCcw,
  Sun,
} from 'lucide-react';
import { DesktopFrame, PhoneFrame } from './DeviceFrames';
import {
  BENTO_CAPABILITIES,
  DEFAULT_DEMO_MENU_SECTIONS,
  FAQ_ENTRIES,
  MENU_STAGE_DEFINITIONS,
  PLAN_INCLUDED_ITEMS,
  PLAN_PRICING,
  SYSTEM_MODULES,
  WHATSAPP_SUPPORT_DISPLAY,
  WHATSAPP_SUPPORT_URL,
  getSegmentProfile,
  reorderDemoSections,
  resolveMenuStagePreview,
  type DemoMenuSectionItem,
  type MenuThemePreviewMode,
  type SegmentKey,
  type SystemModuleKey,
} from './landingLogic';
import {
  EDITORIAL_PHOTOS,
  LANDING_SCREENSHOTS,
  SYSTEM_MODULE_SCREENSHOTS,
} from './landingMedia';
import { PublicSiteFooter, PublicSiteHeader } from './PublicSiteChrome';

interface LandingPageViewProps {
  onNavigate: (path: string) => void;
}

function EditorialReveal({
  children,
  className = '',
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.12 }}
      transition={{ duration: 0.45, delay, ease: [0.16, 1, 0.3, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function LandingPageView({ onNavigate }: LandingPageViewProps) {
  const [menuThemeMode, setMenuThemeMode] = useState<MenuThemePreviewMode>('light');
  const [activeMenuStage, setActiveMenuStage] = useState<number>(0);
  const [demoSections, setDemoSections] = useState<DemoMenuSectionItem[]>(
    DEFAULT_DEMO_MENU_SECTIONS,
  );
  const [activeSegment, setActiveSegment] = useState<SegmentKey>('lanchonete');
  const [activeSystemModule, setActiveSystemModule] =
    useState<SystemModuleKey>('financeiro');
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [editorialPhotoErrors, setEditorialPhotoErrors] = useState<
    Record<string, boolean>
  >({});

  const resolvedMenuPreview = resolveMenuStagePreview(
    activeMenuStage,
    menuThemeMode,
  );
  const segmentProfile = getSegmentProfile(activeSegment);
  const currentSystemModule =
    SYSTEM_MODULES.find((item) => item.key === activeSystemModule) ??
    SYSTEM_MODULES[0];

  const menuScreenshotSrc =
    LANDING_SCREENSHOTS[
      resolvedMenuPreview.screenshotKey === 'menu_dark'
        ? 'menu_dark'
        : resolvedMenuPreview.screenshotKey === 'menu_light'
          ? 'menu_light'
          : resolvedMenuPreview.screenshotKey === 'menu_checkout'
            ? 'menu_checkout'
            : resolvedMenuPreview.screenshotKey === 'menu_order_admin'
              ? 'menu_order_admin'
              : 'orders_admin'
    ];

  function scrollToSection(id: string) {
    const target = document.getElementById(id);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function handleReorderDemo(index: number, direction: 'up' | 'down') {
    setDemoSections((prev) => reorderDemoSections(prev, index, direction));
  }

  function markPhotoFailed(key: string) {
    setEditorialPhotoErrors((prev) => ({ ...prev, [key]: true }));
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="mgw-landing min-h-screen bg-[#F8FAFC] text-[#0F172A] overflow-x-clip">
        <PublicSiteHeader
          onNavigate={onNavigate}
          navItems={[
            { label: 'Soluções', sectionId: 'sistema' },
            { label: 'Cardápio', sectionId: 'cardapio' },
            { label: 'Segmentos', sectionId: 'segmentos' },
            { label: 'Plano', sectionId: 'preco' },
            { label: 'Entrar', href: '/login' },
          ]}
        />

        <main id="topo">
          {/* SEÇÃO 1 — HERO EDITORIAL CORPORATIVO */}
          <section className="bg-white border-b border-[#E2E8F0] pt-10 pb-14 sm:pt-14 sm:pb-20 lg:pt-16 lg:pb-24">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.48, ease: [0.16, 1, 0.3, 1] }}
                className="lg:col-span-6 space-y-6"
              >
                <p className="text-xs font-bold tracking-[0.14em] uppercase text-[#9A6B00]">
                  Lanchonetes · Hamburguerias · Adegas
                </p>

                <h1 className="font-display text-[clamp(2.1rem,3.6vw,3.35rem)] font-extrabold tracking-[-0.03em] leading-[1.08] text-[#0F172A] max-w-2xl">
                  Gestão completa e Cardápio Digital próprio para vender mais sem taxas por pedido.
                </h1>

                <p className="text-base sm:text-[17px] text-[#475569] leading-relaxed max-w-xl">
                  Reúna frente de caixa, lucro líquido real, controle de estoque, entrega por região, cadastro de catálogo com MGW AI e o novo Cardápio Digital claro e escuro na mesma plataforma.
                </p>

                <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => onNavigate('/cadastro')}
                    className="min-h-[48px] px-6 rounded-xl bg-[#F5B731] hover:bg-[#E7A81E] text-[#0F172A] text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors duration-150 whitespace-nowrap shrink-0"
                  >
                    Começar {PLAN_PRICING.trialDays} dias grátis
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => scrollToSection('cardapio')}
                    className="min-h-[48px] px-5 rounded-xl border border-[#CBD5E1] bg-white hover:border-[#0F172A] text-[#0F172A] text-sm sm:text-base font-semibold inline-flex items-center justify-center cursor-pointer transition-colors duration-150 whitespace-nowrap shrink-0"
                  >
                    Ver novo Cardápio Digital
                  </button>
                </div>

                <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs sm:text-sm text-[#475569]">
                  <span>Sem cartão de crédito</span>
                  <span aria-hidden="true" className="hidden sm:inline text-[#CBD5E1]">
                    ·
                  </span>
                  <span className="tabular-nums font-medium text-[#0F172A]">
                    {PLAN_PRICING.monthlyPriceLabel}/mês após o teste
                  </span>
                  <span aria-hidden="true" className="hidden sm:inline text-[#CBD5E1]">
                    ·
                  </span>
                  <span>Computador e celular</span>
                </div>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.55, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
                className="lg:col-span-6 min-w-0"
              >
                <div className="relative rounded-3xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 sm:p-5">
                  <DesktopFrame
                    src={LANDING_SCREENSHOTS.dashboard_admin}
                    alt="Painel atual do MGW Gestão mostrando faturamento, despesas, lucro e saúde financeira"
                    urlLabel="app.mgwgestao.com.br/dashboard"
                    variant="light"
                    priority
                    cropTopPercent={0}
                  />

                  <div className="mt-4 sm:mt-0 sm:absolute sm:-bottom-6 sm:-right-3 w-[210px] sm:w-[195px] mx-auto sm:mx-0">
                    <PhoneFrame
                      src={LANDING_SCREENSHOTS.menu_light}
                      alt="Novo Cardápio Digital MGW com Destaques Mais Vendidos e modo claro"
                      variant="light"
                      priority
                      cropTopPercent={0}
                      cropBottomPercent={0}
                    />
                  </div>
                </div>
              </motion.div>
            </div>
          </section>

          {/* SEÇÃO 2 — ANCORAGEM QUANTITATIVA (CLAIM-TO-PROOF ADJACENCY) */}
          <section className="bg-[#F8FAFC] border-b border-[#E2E8F0] py-10 sm:py-12">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 md:grid-cols-3 gap-8">
              <EditorialReveal delay={0}>
                <div className="flex items-start gap-4">
                  <span className="font-display tabular-nums tracking-tight text-3xl font-extrabold text-[#9A6B00] shrink-0">
                    0%
                  </span>
                  <div className="space-y-1">
                    <h2 className="font-display text-base font-bold text-[#0F172A]">
                      Comissão por pedido online
                    </h2>
                    <p className="text-sm text-[#475569] leading-relaxed">
                      Venda pelo seu próprio link no WhatsApp e Instagram sem dividir sua margem com aplicativos intermediários.
                    </p>
                  </div>
                </div>
              </EditorialReveal>

              <EditorialReveal delay={0.05}>
                <div className="flex items-start gap-4 md:border-l md:border-[#E2E8F0] md:pl-8">
                  <span className="font-display tabular-nums tracking-tight text-3xl font-extrabold text-[#0F172A] shrink-0">
                    3 dias
                  </span>
                  <div className="space-y-1">
                    <h2 className="font-display text-base font-bold text-[#0F172A]">
                      Teste gratuito sem cartão
                    </h2>
                    <p className="text-sm text-[#475569] leading-relaxed">
                      Cadastre seus produtos com MGW AI, teste o Cardápio Digital claro/escuro e opere o fluxo real antes de pagar.
                    </p>
                  </div>
                </div>
              </EditorialReveal>

              <EditorialReveal delay={0.1}>
                <div className="flex items-start gap-4 md:border-l md:border-[#E2E8F0] md:pl-8">
                  <span className="font-display tabular-nums tracking-tight text-3xl font-extrabold text-[#0F172A] shrink-0">
                    {PLAN_PRICING.monthlyPriceLabel}
                  </span>
                  <div className="space-y-1">
                    <h2 className="font-display text-base font-bold text-[#0F172A]">
                      Tudo incluído por mês
                    </h2>
                    <p className="text-sm text-[#475569] leading-relaxed">
                      Gestão financeira, Cardápio Digital, Central de Pedidos, MGW Delivery e MGW AI em assinatura única.
                    </p>
                  </div>
                </div>
              </EditorialReveal>
            </div>
          </section>

          {/* SEÇÃO 3 — PALCO INTERATIVO: NOVO CARDÁPIO DIGITAL (CLARO, ESCURO E ORDENÁVEL) */}
          <section
            id="cardapio"
            className="scroll-mt-20 bg-white border-b border-[#E2E8F0] py-16 sm:py-24"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-10">
              <EditorialReveal className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
                <div className="max-w-2xl space-y-3">
                  <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#9A6B00]">
                    Novo Cardápio Digital MGW
                  </p>
                  <h2 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-[#0F172A]">
                    Vitrine clara ou escura e controle manual da ordem de cada seção.
                  </h2>
                  <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
                    Alterne entre os modos Claro e Escuro, explore os Destaques Mais Vendidos abaixo do banner promocional e veja como você organiza a posição de cada bloco da loja.
                  </p>
                </div>

                {/* Controle Segmented Funcional: Modo Claro / Modo Escuro */}
                <div
                  role="group"
                  aria-label="Alternar prévia entre Modo Claro e Modo Escuro do Cardápio Digital"
                  className="inline-flex items-center p-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] shrink-0 self-start lg:self-auto"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setMenuThemeMode('light');
                      if (activeMenuStage !== 0 && activeMenuStage !== 2) {
                        setActiveMenuStage(0);
                      }
                    }}
                    aria-pressed={menuThemeMode === 'light'}
                    className={`min-h-[40px] px-3.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors duration-150 whitespace-nowrap shrink-0 ${
                      menuThemeMode === 'light'
                        ? 'bg-white text-[#0F172A] shadow-sm border border-[#E2E8F0]'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    <Sun className="w-4 h-4 text-[#D99B16] shrink-0" />
                    Modo Claro
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuThemeMode('dark');
                      setActiveMenuStage(0);
                    }}
                    aria-pressed={menuThemeMode === 'dark'}
                    className={`min-h-[40px] px-3.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors duration-150 whitespace-nowrap shrink-0 ${
                      menuThemeMode === 'dark'
                        ? 'bg-[#0F172A] text-white shadow-sm'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    <Moon className="w-4 h-4 text-[#F5B731] shrink-0" />
                    Modo Escuro
                  </button>
                </div>
              </EditorialReveal>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
                {/* Coluna Esquerda: 4 Etapas + Simulador Interativo de Ordenação */}
                <div className="lg:col-span-6 space-y-5">
                  <div className="space-y-3">
                    {MENU_STAGE_DEFINITIONS.map((stage, index) => {
                      const isActive = index === activeMenuStage;
                      return (
                        <button
                          key={stage.step}
                          type="button"
                          onClick={() => setActiveMenuStage(index)}
                          aria-pressed={isActive}
                          className={`w-full text-left rounded-2xl border p-4 sm:p-5 transition-colors duration-150 cursor-pointer ${
                            isActive
                              ? 'bg-[#F8FAFC] border-[#D99B16]'
                              : 'bg-white border-[#E2E8F0] hover:border-[#CBD5E1]'
                          }`}
                        >
                          <div className="flex items-start gap-3.5">
                            <span
                              className={`font-mono tabular-nums text-xs font-bold px-2.5 py-1 rounded-lg shrink-0 ${
                                isActive
                                  ? 'bg-[#F5B731] text-[#0F172A]'
                                  : 'bg-[#F1F5F9] text-[#475569]'
                              }`}
                            >
                              {stage.step}
                            </span>
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <p className="text-xs font-semibold text-[#9A6B00]">
                                {stage.label}
                              </p>
                              <h3 className="font-display text-base sm:text-lg font-bold text-[#0F172A] leading-snug">
                                {stage.title}
                              </h3>
                              <p className="text-xs sm:text-sm text-[#475569] leading-relaxed">
                                {stage.description}
                              </p>
                              {isActive && (
                                <ul className="pt-2 space-y-1.5">
                                  {stage.highlights.map((item) => (
                                    <li
                                      key={item}
                                      className="flex items-start gap-2 text-xs text-[#334155]"
                                    >
                                      <Check className="w-3.5 h-3.5 text-[#15803D] shrink-0 mt-0.5" />
                                      <span>{item}</span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Mini Demonstração Interativa de Ordenação Manual */}
                  <div className="rounded-2xl border border-[#E2E8F0] bg-white overflow-hidden">
                    <div className="px-4 sm:px-5 py-4 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <p className="text-xs font-bold text-[#0F172A]">
                          Experimente a ordenação manual das seções
                        </p>
                        <p className="text-xs text-[#64748B]">
                          Defina o que aparece logo abaixo do banner promocional da loja.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setDemoSections(DEFAULT_DEMO_MENU_SECTIONS)}
                        aria-label="Restaurar ordem padrão das seções"
                        className="min-h-[36px] px-2.5 rounded-lg border border-[#CBD5E1] bg-white hover:border-[#0F172A] text-xs font-medium text-[#334155] inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Padrão
                      </button>
                    </div>

                    <ol
                      className="divide-y divide-[#E2E8F0]"
                      aria-label="Simulação de ordem das seções do cardápio"
                    >
                      {demoSections.map((section, idx) => (
                        <li
                          key={section.id}
                          className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="font-mono tabular-nums text-xs font-bold text-[#9A6B00] w-6 shrink-0">
                              0{idx + 1}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs sm:text-sm font-semibold text-[#0F172A] truncate">
                                {section.label}
                              </p>
                              <p className="text-[11px] text-[#64748B] truncate">
                                {section.description}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleReorderDemo(idx, 'up')}
                              disabled={idx === 0}
                              aria-label={`Mover ${section.label} para cima`}
                              className="min-w-[34px] min-h-[34px] rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:border-[#0F172A] disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center text-[#0F172A] cursor-pointer"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReorderDemo(idx, 'down')}
                              disabled={idx === demoSections.length - 1}
                              aria-label={`Mover ${section.label} para baixo`}
                              className="min-w-[34px] min-h-[34px] rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:border-[#0F172A] disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center text-[#0F172A] cursor-pointer"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>

                {/* Coluna Direita: Palco Visual com Alternância Clara/Escura e Desktop/Mobile */}
                <div className="lg:col-span-6 lg:sticky lg:top-24">
                  <div
                    className={`rounded-3xl border p-6 sm:p-8 transition-colors duration-200 flex flex-col items-center gap-5 ${
                      resolvedMenuPreview.usesDarkFrame
                        ? 'bg-[#0F172A] border-[#1E293B] text-white'
                        : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#0F172A]'
                    }`}
                  >
                    <AnimatePresence mode="wait">
                      <motion.div
                        key={`${resolvedMenuPreview.stage.step}-${resolvedMenuPreview.screenshotKey}`}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                        className="w-full flex justify-center"
                      >
                        {resolvedMenuPreview.stage.frameKind === 'phone' ? (
                          <div className="w-full max-w-[290px] sm:max-w-[310px]">
                            <PhoneFrame
                              src={menuScreenshotSrc}
                              alt={resolvedMenuPreview.stage.title}
                              variant={
                                resolvedMenuPreview.usesDarkFrame ? 'dark' : 'light'
                              }
                            />
                          </div>
                        ) : (
                          <div className="w-full">
                            <DesktopFrame
                              src={menuScreenshotSrc}
                              alt={resolvedMenuPreview.stage.title}
                              urlLabel={
                                resolvedMenuPreview.stage.urlLabel ??
                                'app.mgwgestao.com.br'
                              }
                              variant="light"
                            />
                          </div>
                        )}
                      </motion.div>
                    </AnimatePresence>

                    <div className="w-full flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-current/10 text-xs">
                      <span
                        className={
                          resolvedMenuPreview.usesDarkFrame
                            ? 'text-slate-300'
                            : 'text-[#475569]'
                        }
                      >
                        {resolvedMenuPreview.stage.caption}
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('/cardapio-digital')}
                        className={`font-semibold inline-flex items-center gap-1 cursor-pointer hover:underline ${
                          resolvedMenuPreview.usesDarkFrame
                            ? 'text-[#F5B731]'
                            : 'text-[#9A6B00]'
                        }`}
                      >
                        Detalhes do Cardápio
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* SEÇÃO 4 — SEGMENTOS DEDICADOS: LANCHONETES & HAMBURGUERIAS VS ADEGAS */}
          <section
            id="segmentos"
            className="scroll-mt-20 bg-[#F8FAFC] border-b border-[#E2E8F0] py-16 sm:py-24"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-10">
              <EditorialReveal className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
                <div className="max-w-2xl space-y-3">
                  <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#9A6B00]">
                    Operação por Segmento
                  </p>
                  <h2 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-[#0F172A]">
                    Estruturado para o ritmo de lanchonetes, hamburguerias e adegas.
                  </h2>
                  <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
                    Selecione o seu tipo de negócio para ver como o MGW Gestão adapta o fluxo de catálogo, estoque, combos e vendas rápidas.
                  </p>
                </div>

                <div
                  role="tablist"
                  aria-label="Escolher segmento de operação"
                  className="inline-flex flex-wrap sm:flex-nowrap items-center p-1 rounded-xl border border-[#E2E8F0] bg-white shrink-0 self-start lg:self-auto gap-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeSegment === 'lanchonete'}
                    onClick={() => setActiveSegment('lanchonete')}
                    className={`min-h-[42px] px-4 rounded-lg text-xs sm:text-sm font-semibold cursor-pointer transition-colors duration-150 whitespace-nowrap shrink-0 ${
                      activeSegment === 'lanchonete'
                        ? 'bg-[#0F172A] text-white'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    Lanchonetes & Hamburguerias
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeSegment === 'adega'}
                    onClick={() => setActiveSegment('adega')}
                    className={`min-h-[42px] px-4 rounded-lg text-xs sm:text-sm font-semibold cursor-pointer transition-colors duration-150 whitespace-nowrap shrink-0 ${
                      activeSegment === 'adega'
                        ? 'bg-[#0F172A] text-white'
                        : 'text-[#475569] hover:text-[#0F172A]'
                    }`}
                  >
                    Adegas & Bebidas
                  </button>
                </div>
              </EditorialReveal>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
                <div className="lg:col-span-6 rounded-2xl overflow-hidden border border-[#E2E8F0] bg-white flex flex-col">
                  <div className="relative aspect-[4/3] lg:flex-1 w-full overflow-hidden bg-[#F1F5F9]">
                    {editorialPhotoErrors[activeSegment] ? (
                      <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-sm text-[#64748B]">
                        <p className="font-semibold text-[#0F172A]">
                          {segmentProfile.screenTitle}
                        </p>
                        <p className="mt-1 text-xs">{segmentProfile.screenCaption}</p>
                      </div>
                    ) : (
                      <img
                        src={EDITORIAL_PHOTOS[activeSegment].src}
                        alt={EDITORIAL_PHOTOS[activeSegment].alt}
                        referrerPolicy="no-referrer"
                        onError={() => markPhotoFailed(activeSegment)}
                        className="w-full h-full object-cover block"
                      />
                    )}
                  </div>
                  <div className="px-5 py-3.5 border-t border-[#E2E8F0] flex items-center justify-between gap-3 text-xs text-[#475569]">
                    <span className="font-medium text-[#0F172A]">
                      {segmentProfile.screenTitle}
                    </span>
                    <span className="hidden sm:inline text-[#64748B]">
                      {segmentProfile.screenCaption}
                    </span>
                  </div>
                </div>

                <div className="lg:col-span-6 rounded-2xl border border-[#E2E8F0] bg-white p-6 sm:p-8 flex flex-col justify-between gap-6">
                  <div className="space-y-4">
                    <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#9A6B00]">
                      {segmentProfile.kicker}
                    </p>
                    <h3 className="font-display text-xl sm:text-3xl font-extrabold text-[#0F172A] leading-snug">
                      {segmentProfile.title}
                    </h3>
                    <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
                      {segmentProfile.description}
                    </p>

                    <ul className="pt-2 space-y-3 text-sm text-[#334155]">
                      {segmentProfile.outcomes.map((outcome) => (
                        <li key={outcome} className="flex items-start gap-2.5">
                          <Check className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                          <span>{outcome}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="pt-4 border-t border-[#E2E8F0] flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => onNavigate('/cadastro')}
                      className="min-h-[46px] px-5 rounded-xl bg-[#F5B731] hover:bg-[#E7A81E] text-[#0F172A] text-sm font-bold inline-flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
                    >
                      Começar teste de {PLAN_PRICING.trialDays} dias
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('/recursos')}
                      className="min-h-[46px] px-4 rounded-xl border border-[#CBD5E1] hover:border-[#0F172A] text-sm font-semibold text-[#0F172A] cursor-pointer transition-colors whitespace-nowrap"
                    >
                      Ver todos os recursos
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* SEÇÃO 5 — MÓDULOS DA PLATAFORMA & MGW AI (EXPLORADOR + BENTO GRID) */}
          <section
            id="sistema"
            className="scroll-mt-20 bg-white border-b border-[#E2E8F0] py-16 sm:py-24"
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 space-y-14">
              <EditorialReveal className="space-y-6">
                <div className="max-w-2xl space-y-3">
                  <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#9A6B00]">
                    MGW Gestão por dentro
                  </p>
                  <h2 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-[#0F172A]">
                    Do caixa ao cadastro inteligente com IA, tudo em telas claras e objetivas.
                  </h2>
                  <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
                    Explore as telas reais atualizadas do painel administrativo que acompanha sua loja no computador e no celular.
                  </p>
                </div>

                <div
                  role="tablist"
                  aria-label="Módulos reais do MGW Gestão"
                  className="flex flex-nowrap sm:flex-wrap overflow-x-auto gap-2 pb-1"
                >
                  {SYSTEM_MODULES.map((mod) => {
                    const isActive = mod.key === activeSystemModule;
                    return (
                      <button
                        key={mod.key}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => setActiveSystemModule(mod.key)}
                        className={`min-h-[42px] px-4 rounded-xl border text-xs sm:text-sm font-semibold cursor-pointer transition-colors duration-150 whitespace-nowrap shrink-0 ${
                          isActive
                            ? 'bg-[#0F172A] border-[#0F172A] text-white'
                            : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]'
                        }`}
                      >
                        {mod.label}
                      </button>
                    );
                  })}
                </div>
              </EditorialReveal>

              {/* Active Module Stage */}
              <div className="rounded-3xl border border-[#E2E8F0] bg-[#F8FAFC] p-5 sm:p-8 lg:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
                <div className="lg:col-span-5 space-y-5">
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={currentSystemModule.key}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                      className="space-y-4"
                    >
                      <p className="font-mono text-xs font-bold text-[#9A6B00]">
                        {currentSystemModule.indexLabel}
                      </p>
                      <h3 className="font-display text-xl sm:text-2xl font-extrabold text-[#0F172A] leading-snug">
                        {currentSystemModule.title}
                      </h3>
                      <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
                        {currentSystemModule.description}
                      </p>
                      <ul className="space-y-2.5 pt-1 text-sm text-[#334155]">
                        {currentSystemModule.highlights.map((point) => (
                          <li key={point} className="flex items-start gap-2.5">
                            <Check className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                            <span>{point}</span>
                          </li>
                        ))}
                      </ul>
                    </motion.div>
                  </AnimatePresence>

                  <div className="pt-2 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => onNavigate('/cadastro')}
                      className="min-h-[44px] px-5 rounded-xl bg-[#F5B731] hover:bg-[#E7A81E] text-[#0F172A] text-sm font-bold inline-flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
                    >
                      Testar este painel grátis
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('/mgw-gestao')}
                      className="min-h-[44px] px-4 rounded-xl border border-[#CBD5E1] bg-white hover:border-[#0F172A] text-sm font-semibold text-[#0F172A] cursor-pointer transition-colors whitespace-nowrap"
                    >
                      Explorar MGW Gestão
                    </button>
                  </div>
                </div>

                <div className="lg:col-span-7 min-w-0">
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={currentSystemModule.key}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.2 }}
                    >
                      <DesktopFrame
                        src={SYSTEM_MODULE_SCREENSHOTS[currentSystemModule.key].src}
                        alt={SYSTEM_MODULE_SCREENSHOTS[currentSystemModule.key].alt}
                        urlLabel={currentSystemModule.urlLabel}
                        variant="light"
                      />
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>

              {/* Asymmetric Bento Grid */}
              <div className="space-y-6">
                <div className="max-w-2xl space-y-2">
                  <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#9A6B00]">
                    Infraestrutura Operacional
                  </p>
                  <h3 className="font-display text-xl sm:text-3xl font-extrabold text-[#0F172A]">
                    Tecnologia desenhada para dar velocidade ao atendimento.
                  </h3>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  {BENTO_CAPABILITIES.map((card) => (
                    <article
                      key={card.index}
                      className={`rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-6 sm:p-7 flex flex-col justify-between gap-5 ${
                        card.wide ? 'md:col-span-2' : 'md:col-span-1'
                      }`}
                    >
                      <div className="space-y-3">
                        <p className="font-mono tabular-nums text-xs font-bold text-[#9A6B00]">
                          {card.index}.
                        </p>
                        <h4 className="font-display text-lg sm:text-xl font-bold text-[#0F172A] leading-snug">
                          {card.title}
                        </h4>
                        <p className="text-sm text-[#475569] leading-relaxed">
                          {card.description}
                        </p>
                      </div>

                      {card.withEditorialPhoto && (
                        <div className="rounded-xl overflow-hidden border border-[#E2E8F0] bg-white aspect-[16/9]">
                          {editorialPhotoErrors.delivery ? (
                            <div className="w-full h-full flex items-center justify-center p-4 text-xs text-[#64748B]">
                              Despacho e entregas integradas ao painel
                            </div>
                          ) : (
                            <img
                              src={EDITORIAL_PHOTOS.delivery.src}
                              alt={EDITORIAL_PHOTOS.delivery.alt}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              onError={() => markPhotoFailed('delivery')}
                              className="w-full h-full object-cover block"
                            />
                          )}
                        </div>
                      )}

                      <div className="pt-4 border-t border-[#E2E8F0] flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs font-medium text-[#334155]">
                        {card.meta.map((item, idx) => (
                          <span key={item} className="inline-flex items-center gap-3">
                            {idx > 0 && (
                              <span aria-hidden="true" className="text-[#CBD5E1]">
                                ·
                              </span>
                            )}
                            <span>{item}</span>
                          </span>
                        ))}
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* SEÇÃO 6 — PLANO ÚNICO TRANSPARENTE */}
          <section
            id="preco"
            className="scroll-mt-20 bg-[#F8FAFC] border-b border-[#E2E8F0] py-16 sm:py-24"
          >
            <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-10">
              <EditorialReveal className="text-center space-y-3 max-w-2xl mx-auto">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#9A6B00]">
                  Preço transparente
                </p>
                <h2 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-[#0F172A]">
                  Um único plano com todo o ecossistema MGW liberado.
                </h2>
                <p className="text-sm sm:text-base text-[#475569]">
                  Sem cobranças por módulo extra, sem comissão por venda no cardápio e com suporte humano pelo WhatsApp.
                </p>
              </EditorialReveal>

              <div className="rounded-3xl border border-[#CBD5E1] bg-white p-6 sm:p-10 grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
                <div className="md:col-span-5 space-y-5 md:border-r md:border-[#E2E8F0] md:pr-8">
                  <div className="space-y-1">
                    <h3 className="font-display text-lg font-bold text-[#0F172A]">
                      Plano Completo MGW
                    </h3>
                    <p className="text-xs text-[#64748B]">
                      Gestão · Cardápio Digital · Delivery · MGW AI
                    </p>
                  </div>

                  <div className="flex items-baseline gap-2">
                    <span className="font-display tabular-nums tracking-tight text-4xl sm:text-[44px] font-extrabold text-[#0F172A]">
                      {PLAN_PRICING.monthlyPriceLabel}
                    </span>
                    <span className="text-sm font-medium text-[#64748B]">
                      / mês
                    </span>
                  </div>

                  <p className="text-sm font-semibold text-[#15803D]">
                    {PLAN_PRICING.trialDays} dias grátis para testar · Sem cartão de crédito
                  </p>

                  <div className="space-y-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => onNavigate('/cadastro')}
                      className="w-full min-h-[48px] px-5 rounded-xl bg-[#F5B731] hover:bg-[#E7A81E] text-[#0F172A] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
                    >
                      Criar conta grátis agora
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    <a
                      href={WHATSAPP_SUPPORT_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full min-h-[44px] px-4 rounded-xl border border-[#CBD5E1] hover:border-[#0F172A] bg-white text-xs sm:text-sm font-semibold text-[#0F172A] inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                    >
                      <MessageCircle className="w-4 h-4 text-[#15803D]" />
                      Tirar dúvidas · {WHATSAPP_SUPPORT_DISPLAY}
                    </a>
                  </div>
                </div>

                <div className="md:col-span-7 space-y-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
                    Recursos incluídos na assinatura
                  </p>
                  <ul className="space-y-3 text-sm text-[#334155]">
                    {PLAN_INCLUDED_ITEMS.map((item) => (
                      <li key={item} className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </section>

          {/* SEÇÃO 7 — PERGUNTAS FREQUENTES */}
          <section
            id="duvidas"
            className="scroll-mt-20 bg-white border-b border-[#E2E8F0] py-16 sm:py-24"
          >
            <div className="max-w-4xl mx-auto px-4 sm:px-6 space-y-8">
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#9A6B00]">
                  Perguntas frequentes
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0F172A]">
                  Respostas objetivas antes de criar sua conta
                </h2>
              </div>

              <div className="space-y-3">
                {FAQ_ENTRIES.map((faq, index) => {
                  const isOpen = openFaqIndex === index;
                  return (
                    <div
                      key={faq.question}
                      className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] overflow-hidden"
                    >
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setOpenFaqIndex(isOpen ? null : index)}
                        className="w-full min-h-[56px] px-5 py-4 text-left flex items-center justify-between gap-4 cursor-pointer"
                      >
                        <span className="font-display text-sm sm:text-base font-bold text-[#0F172A]">
                          {faq.question}
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-[#475569] shrink-0 transition-transform duration-150 ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {isOpen && (
                        <div className="px-5 pb-4 pt-2 text-sm text-[#475569] leading-relaxed border-t border-[#E2E8F0] bg-white">
                          {faq.answer}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* SEÇÃO 8 — PARCEIROS + CHAMADA FINAL CORPORATIVA */}
          <section className="bg-[#F8FAFC] py-14 sm:py-16 border-b border-[#E2E8F0]">
            <div className="max-w-7xl mx-auto px-4 sm:px-6">
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                <div className="flex items-start gap-4 max-w-2xl">
                  <span className="w-11 h-11 rounded-xl bg-[#FFF7E0] border border-[#F5B731]/40 text-[#9A6B00] flex items-center justify-center shrink-0">
                    <Handshake className="w-5 h-5" />
                  </span>
                  <div className="space-y-1">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#9A6B00]">
                      Programa de Parceiros MGW
                    </p>
                    <h3 className="font-display text-lg sm:text-xl font-bold text-[#0F172A]">
                      Indique lanchonetes e adegas e acompanhe oportunidades no Portal do Parceiro
                    </h3>
                    <p className="text-sm text-[#475569] leading-relaxed">
                      Compartilhe seu link exclusivo, acompanhe leads e acesse materiais comerciais em um ambiente dedicado.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => onNavigate('/parceiros/cadastro')}
                    className="min-h-[44px] px-5 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white text-sm font-semibold cursor-pointer transition-colors whitespace-nowrap"
                  >
                    Quero ser parceiro
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('/parceiros/login')}
                    className="min-h-[44px] px-4 rounded-xl border border-[#CBD5E1] bg-white hover:border-[#0F172A] text-sm font-semibold text-[#0F172A] cursor-pointer transition-colors whitespace-nowrap"
                  >
                    Área do parceiro
                  </button>
                </div>
              </div>
            </div>
          </section>

          <section className="bg-[#0F172A] text-white py-16 sm:py-20">
            <div className="max-w-3xl mx-auto px-4 sm:px-6 text-center space-y-6">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#F5B731]">
                Comece hoje mesmo
              </p>
              <h2 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight text-white">
                Organize sua operação e venda com Cardápio Digital próprio desde o primeiro dia.
              </h2>
              <p className="text-sm sm:text-base text-slate-300 max-w-xl mx-auto leading-relaxed">
                Teste gratuitamente por {PLAN_PRICING.trialDays} dias sem informar cartão de crédito. Depois, assinatura mensal única de{' '}
                <strong className="font-mono tabular-nums text-[#F5B731]">
                  {PLAN_PRICING.monthlyPriceLabel}/mês
                </strong>
                .
              </p>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('/cadastro')}
                  className="w-full sm:w-auto min-h-[50px] px-7 rounded-xl bg-[#F5B731] hover:bg-[#E7A81E] text-[#0F172A] text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  Começar {PLAN_PRICING.trialDays} dias grátis
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('/login')}
                  className="w-full sm:w-auto min-h-[50px] px-6 rounded-xl border border-white/20 hover:border-white/40 bg-white/5 text-sm font-semibold text-white cursor-pointer transition-colors"
                >
                  Entrar no painel
                </button>
              </div>
            </div>
          </section>
        </main>

        <PublicSiteFooter onNavigate={onNavigate} />
      </div>
    </MotionConfig>
  );
}
