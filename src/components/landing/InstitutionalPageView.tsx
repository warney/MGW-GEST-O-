import { ArrowRight, Check, MessageCircle } from 'lucide-react';
import { DesktopFrame, PhoneFrame } from './DeviceFrames';
import { PLAN_PRICING, WHATSAPP_SUPPORT_DISPLAY, WHATSAPP_SUPPORT_URL } from './landingLogic';
import { LANDING_SCREENSHOTS } from './landingMedia';
import { PublicSiteFooter, PublicSiteHeader } from './PublicSiteChrome';

type InstitutionalPageKind =
  | 'gestao'
  | 'cardapio'
  | 'recursos'
  | 'planos'
  | 'parceiros'
  | 'contato';

interface InstitutionalPageViewProps {
  kind: InstitutionalPageKind;
  onNavigate: (path: string) => void;
}

interface InstitutionalFeatureItem {
  index: string;
  title: string;
  text: string;
  actionLabel?: string;
  actionPath?: string;
}

const PAGE_CONTENT: Record<
  InstitutionalPageKind,
  {
    eyebrow: string;
    title: string;
    description: string;
    frameKind: 'desktop' | 'phone';
    image: string;
    imageAlt: string;
    urlLabel: string;
    points: string[];
    sectionTitle: string;
    sectionText: string;
    features: InstitutionalFeatureItem[];
  }
> = {
  gestao: {
    eyebrow: 'MGW Gestão · Controle da Operação',
    title: 'Sua operação organizada e lucro líquido claro todos os dias.',
    description:
      'Acompanhe vendas de balcão e delivery, despesas por categoria, estoque, produtos, combos e margem líquida em um único painel desenhado para lanchonetes, hamburguerias e adegas.',
    frameKind: 'desktop',
    image: LANDING_SCREENSHOTS.dashboard_admin,
    imageAlt: 'Painel executivo atual do MGW Gestão',
    urlLabel: 'app.mgwgestao.com.br/dashboard',
    points: [
      'Indicadores de faturamento, despesas e margem em tempo real',
      'Operação dedicada para Lanchonetes, Hamburguerias e Adegas',
      'Impressão térmica 58mm/80mm e Central de Pedidos integrada',
    ],
    sectionTitle: 'Cada setor da loja conectado no mesmo sistema',
    sectionText:
      'Elimine planilhas paralelas e acompanhe o resultado financeiro real sem retrabalho no fechamento do caixa.',
    features: [
      {
        index: '01.',
        title: 'Painel financeiro e metas',
        text: 'Visualize faturamento de 7 e 30 dias, saúde financeira e comparativo por Pix, Dinheiro e Cartão.',
      },
      {
        index: '02.',
        title: 'Balcão rápido e estoque',
        text: 'Registre vendas em segundos com suporte a combos para lanchonetes e embalagens/fardos para adegas.',
      },
      {
        index: '03.',
        title: 'Pedidos e entregas integrados',
        text: 'Receba pedidos do Cardápio Digital com alerta sonoro, notificações Push e despacho de entregadores.',
      },
    ],
  },
  cardapio: {
    eyebrow: 'Cardápio Digital · Sem Comissão',
    title: 'Cardápio claro ou escuro com ordenação manual das seções da loja.',
    description:
      'Apresente seus produtos com Destaques Mais Vendidos, banners promocionais, seção Peça de novo e checkout completo em 3 passos, sem cobrar comissão sobre os pedidos.',
    frameKind: 'phone',
    image: LANDING_SCREENSHOTS.menu_light,
    imageAlt: 'Novo Cardápio Digital MGW em modo claro com Destaques Mais Vendidos',
    urlLabel: 'cardapio.mgwgestao.com.br',
    points: [
      'Modos Claro e Escuro disponíveis para o cliente escolher',
      'Ordenação manual de Destaques, Combos, Categorias e Peça de novo',
      'Sacola, checkout completo e acompanhamento ao vivo sem baixar app',
    ],
    sectionTitle: 'Da vitrine personalizada ao recebimento no painel',
    sectionText:
      'Um fluxo de compra limpo para elevar a conversão no WhatsApp e Instagram enquanto o pedido cai pronto na sua Central.',
    features: [
      {
        index: '01.',
        title: 'Destaques e Banners no topo',
        text: 'Mostre ofertas promocionais e os produtos mais vendidos dos últimos 30 dias logo na abertura.',
      },
      {
        index: '02.',
        title: 'Ordem controlada pela loja',
        text: 'Defina pelo painel a sequência vertical exata das seções do seu Cardápio Digital.',
      },
      {
        index: '03.',
        title: 'Checkout em 3 passos',
        text: 'Entrega condicional com taxa por bairro ou retirada no balcão, pagamento claro e link de rastreio.',
      },
    ],
  },
  recursos: {
    eyebrow: 'Recursos · Ecossistema Completo',
    title: 'MGW AI, Delivery, Estoque e Financeiro no mesmo ambiente.',
    description:
      'Conheça as ferramentas práticas que reduzem o trabalho manual no cadastro de produtos, organizam as entregas e mantêm os custos sob controle.',
    frameKind: 'desktop',
    image: LANDING_SCREENSHOTS.mgw_ai_admin,
    imageAlt: 'MGW AI Cadastro Assistido de Produtos por texto, imagem, planilha e áudio',
    urlLabel: 'app.mgwgestao.com.br/produtos',
    points: [
      'MGW AI para importar catálogos por texto, foto, planilha ou áudio',
      'MGW Delivery com clientes, entregadores, despacho e taxas por bairro',
      'Controle de despesas por categoria com exportação CSV',
    ],
    sectionTitle: 'Produtividade real da criação do catálogo à entrega',
    sectionText:
      'Cada módulo conversa automaticamente com os demais para evitar digitação dupla e erros no pedido.',
    features: [
      {
        index: '01.',
        title: 'MGW AI Cadastro Assistido',
        text: 'Envie foto de cardápio, planilha, lista em texto ou áudio; revise preços e duplicidades antes de salvar.',
      },
      {
        index: '02.',
        title: 'Central de Pedidos e Push',
        text: 'Acompanhe pedidos em preparo, prontos e entregues com alerta sonoro contínuo e cupom térmico.',
      },
      {
        index: '03.',
        title: 'MGW Delivery completo',
        text: 'Cadastre entregadores próprios ou terceirizados, bairros atendidos e confira acertos financeiros.',
      },
    ],
  },
  planos: {
    eyebrow: 'Planos · Assinatura Única Transparente',
    title: 'Comece com 3 dias grátis e pague apenas R$ 49,90 por mês.',
    description:
      'Todos os recursos do MGW Gestão, Cardápio Digital claro e escuro, MGW Delivery e MGW AI ficam disponíveis desde o primeiro dia, sem cartão de crédito no cadastro.',
    frameKind: 'desktop',
    image: LANDING_SCREENSHOTS.orders_admin,
    imageAlt: 'Central de Pedidos do MGW Gestão incluída na assinatura única',
    urlLabel: 'app.mgwgestao.com.br/planos',
    points: [
      `${PLAN_PRICING.trialDays} dias grátis para testar com seus próprios produtos`,
      'Sem cartão de crédito na abertura da conta',
      `${PLAN_PRICING.monthlyPriceLabel} por mês com 0% de comissão por pedido`,
    ],
    sectionTitle: 'Sem surpresas nem módulos bloqueados',
    sectionText:
      'Um plano único direto para pequenos e médios negócios operarem com ferramentas profissionais.',
    features: [
      {
        index: '01.',
        title: 'Teste prático de 3 dias',
        text: 'Monte seu cardápio digital, importe produtos com IA e teste a rotina antes de assinar.',
      },
      {
        index: '02.',
        title: 'Mensalidade fixa e previsível',
        text: 'Após o período de teste, apenas R$ 49,90/mês sem limite de pedidos online.',
      },
      {
        index: '03.',
        title: 'Suporte oficial no WhatsApp',
        text: 'Conte com atendimento pelo WhatsApp para tirar dúvidas durante a implantação.',
      },
    ],
  },
  parceiros: {
    eyebrow: 'Programa de Parceiros MGW',
    title: 'Indique lanchonetes e adegas e acompanhe suas oportunidades.',
    description:
      'Conecte estabelecimentos à plataforma MGW Gestão com link exclusivo de indicação, acompanhamento de leads e materiais comerciais no Portal do Parceiro.',
    frameKind: 'desktop',
    image: LANDING_SCREENSHOTS.dashboard_admin,
    imageAlt: 'Painel MGW Gestão apresentado no programa de parceiros',
    urlLabel: 'app.mgwgestao.com.br/parceiros',
    points: [
      'Link exclusivo com rastreamento de indicações',
      'Portal dedicado para acompanhar contatos encaminhados',
      'Materiais prontos para apresentação comercial',
    ],
    sectionTitle: 'Atuação comercial estruturada com a marca MGW',
    sectionText:
      'Gerencie indicações e acesse seu painel exclusivo de parceiro sem planilhas manuais.',
    features: [
      {
        index: '01.',
        title: 'Cadastro rápido de parceiro',
        text: 'Solicite seu acesso ao programa e receba seu identificador de indicação.',
        actionLabel: 'Quero ser parceiro',
        actionPath: '/parceiros/cadastro',
      },
      {
        index: '02.',
        title: 'Acompanhamento de oportunidades',
        text: 'Visualize acessos e estabelecimentos vinculados ao seu link de divulgação.',
        actionLabel: 'Criar conta parceiro',
        actionPath: '/parceiros/cadastro',
      },
      {
        index: '03.',
        title: 'Portal do Parceiro',
        text: 'Já possui acesso aprovado? Entre diretamente no painel de parceiros.',
        actionLabel: 'Acessar portal',
        actionPath: '/parceiros/login',
      },
    ],
  },
  contato: {
    eyebrow: 'Contato · Suporte e Comercial',
    title: 'Fale com a equipe MGW ou comece seu teste gratuito agora.',
    description:
      'Escolha criar sua conta para testar o sistema por 3 dias grátis, conversar com a Central de Suporte no WhatsApp ou acessar o Programa de Parceiros.',
    frameKind: 'desktop',
    image: LANDING_SCREENSHOTS.dashboard_admin,
    imageAlt: 'Plataforma MGW Gestão',
    urlLabel: 'app.mgwgestao.com.br/contato',
    points: [
      'Atendimento direto pela Central de Suporte no WhatsApp',
      'Liberação imediata do teste gratuito de 3 dias no cadastro',
      'Canal dedicado para parceiros comerciais',
    ],
    sectionTitle: 'Escolha o canal adequado para você',
    sectionText:
      'Direcionamos você rapidamente para iniciar sua operação ou falar com nossa equipe.',
    features: [
      {
        index: '01.',
        title: 'Testar a plataforma grátis',
        text: 'Crie sua conta em poucos passos e libere 3 dias gratuitos sem cartão.',
        actionLabel: 'Criar minha conta',
        actionPath: '/cadastro',
      },
      {
        index: '02.',
        title: 'Programa de Parceiros',
        text: 'Indique negócios de alimentação e bebidas e acompanhe resultados no portal.',
        actionLabel: 'Quero ser parceiro',
        actionPath: '/parceiros/cadastro',
      },
      {
        index: '03.',
        title: 'Área de Parceiros',
        text: 'Acesse seu portal para consultar leads, campanhas e materiais.',
        actionLabel: 'Acessar portal',
        actionPath: '/parceiros/login',
      },
    ],
  },
};

export function InstitutionalPageView({
  kind,
  onNavigate,
}: InstitutionalPageViewProps) {
  const content = PAGE_CONTENT[kind];
  const isPartner = kind === 'parceiros';
  const activePath =
    kind === 'gestao'
      ? '/mgw-gestao'
      : kind === 'cardapio'
        ? '/cardapio-digital'
        : kind === 'recursos'
          ? '/recursos'
          : kind === 'planos'
            ? '/planos'
            : kind === 'parceiros'
              ? '/parceiros'
              : '/contato';

  return (
    <div className="mgw-institutional min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      <PublicSiteHeader
        onNavigate={onNavigate}
        activePath={activePath}
        primaryCtaLabel={isPartner ? 'Seja parceiro' : 'Testar 3 dias grátis'}
        primaryCtaPath={isPartner ? '/parceiros/cadastro' : '/cadastro'}
        navItems={[
          { label: 'Início', href: '/' },
          { label: 'MGW Gestão', href: '/mgw-gestao' },
          { label: 'Cardápio', href: '/cardapio-digital' },
          { label: 'Recursos', href: '/recursos' },
          { label: 'Planos', href: '/planos' },
        ]}
      />

      <main className="flex-1">
        <section className="border-b border-[#E2E8F0] bg-white py-14 sm:py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <div className="lg:col-span-6 space-y-6">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#9A6B00]">
                {content.eyebrow}
              </p>

              <h1 className="font-display text-[clamp(2rem,3.4vw,3.1rem)] font-extrabold leading-[1.09] tracking-[-0.03em] text-[#0F172A] max-w-2xl">
                {content.title}
              </h1>

              <p className="text-base sm:text-[17px] leading-relaxed text-[#475569] max-w-xl">
                {content.description}
              </p>

              <ul className="space-y-2.5 text-sm text-[#334155]">
                {content.points.map((point) => (
                  <li key={point} className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>

              <div className="pt-2 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    onNavigate(isPartner ? '/parceiros/cadastro' : '/cadastro')
                  }
                  className="min-h-[48px] px-6 rounded-xl bg-[#F5B731] hover:bg-[#E7A81E] text-[#0F172A] text-sm font-bold inline-flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
                >
                  {isPartner ? 'Quero ser parceiro' : 'Começar 3 dias grátis'}
                  <ArrowRight className="w-4 h-4" />
                </button>

                <a
                  href={WHATSAPP_SUPPORT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[48px] px-5 rounded-xl border border-[#CBD5E1] bg-white hover:border-[#0F172A] text-sm font-semibold text-[#0F172A] inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                >
                  <MessageCircle className="w-4 h-4 text-[#15803D]" />
                  Suporte · {WHATSAPP_SUPPORT_DISPLAY}
                </a>
              </div>
            </div>

            <div className="lg:col-span-6 flex justify-center min-w-0">
              {content.frameKind === 'phone' ? (
                <div className="w-full max-w-[300px]">
                  <PhoneFrame
                    src={content.image}
                    alt={content.imageAlt}
                    variant="light"
                    priority
                  />
                </div>
              ) : (
                <div className="w-full">
                  <DesktopFrame
                    src={content.image}
                    alt={content.imageAlt}
                    urlLabel={content.urlLabel}
                    variant="light"
                    priority
                  />
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="max-w-7xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-10">
          <div className="max-w-2xl space-y-3">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#9A6B00]">
              Feito para a rotina real
            </p>
            <h2 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-[#0F172A]">
              {content.sectionTitle}
            </h2>
            <p className="text-sm sm:text-base leading-relaxed text-[#475569]">
              {content.sectionText}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {content.features.map((feature) => (
              <article
                key={feature.title}
                className="flex flex-col justify-between rounded-2xl border border-[#E2E8F0] bg-white p-6 sm:p-7 gap-4"
              >
                <div className="space-y-3">
                  <p className="font-mono tabular-nums text-xs font-bold text-[#9A6B00]">
                    {feature.index}
                  </p>
                  <h3 className="font-display text-lg font-bold text-[#0F172A]">
                    {feature.title}
                  </h3>
                  <p className="text-sm leading-relaxed text-[#475569]">
                    {feature.text}
                  </p>
                </div>

                {feature.actionLabel && feature.actionPath && (
                  <button
                    type="button"
                    onClick={() => onNavigate(feature.actionPath!)}
                    className="inline-flex items-center gap-1.5 text-sm font-bold text-[#9A6B00] hover:text-[#0F172A] cursor-pointer self-start transition-colors"
                  >
                    {feature.actionLabel}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
              </article>
            ))}
          </div>
        </section>

        <section className="border-t border-[#E2E8F0] bg-white px-4 py-14 sm:py-16 text-center">
          <div className="mx-auto max-w-2xl space-y-4">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#9A6B00]">
              MGW Gestão · Lanchonetes, Hamburguerias e Adegas
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0F172A]">
              Experimente a plataforma completa por 3 dias grátis.
            </h2>
            <p className="text-sm sm:text-base text-[#475569]">
              Sem cartão de crédito no cadastro. Depois, apenas {PLAN_PRICING.monthlyPriceLabel}/mês com 0% de comissão no Cardápio Digital.
            </p>
            <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('/cadastro')}
                className="min-h-[48px] px-7 rounded-xl bg-[#F5B731] hover:bg-[#E7A81E] text-[#0F172A] text-sm font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
              >
                Criar conta grátis
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/')}
                className="min-h-[48px] px-5 rounded-xl border border-[#CBD5E1] hover:border-[#0F172A] text-sm font-semibold text-[#0F172A] cursor-pointer transition-colors"
              >
                Voltar à página inicial
              </button>
            </div>
          </div>
        </section>
      </main>

      <PublicSiteFooter onNavigate={onNavigate} />
    </div>
  );
}
