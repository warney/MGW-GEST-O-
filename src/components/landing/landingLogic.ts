export type MenuThemePreviewMode = 'light' | 'dark';
export type SegmentKey = 'lanchonete' | 'adega';
export type SystemModuleKey = 'financeiro' | 'pedidos' | 'mgw_ai' | 'despesas';

export type DemoMenuSectionId =
  | 'best_sellers'
  | 'combos'
  | 'categories'
  | 'reorder';

export interface DemoMenuSectionItem {
  id: DemoMenuSectionId;
  label: string;
  description: string;
}

export interface MenuStageDefinition {
  step: string;
  label: string;
  title: string;
  description: string;
  highlights: string[];
  frameKind: 'phone' | 'desktop';
  caption: string;
  urlLabel?: string;
}

export interface SegmentProfileDefinition {
  key: SegmentKey;
  tabLabel: string;
  kicker: string;
  title: string;
  description: string;
  outcomes: string[];
  screenTitle: string;
  screenCaption: string;
}

export interface SystemModuleDefinition {
  key: SystemModuleKey;
  label: string;
  indexLabel: string;
  title: string;
  description: string;
  highlights: string[];
  urlLabel: string;
}

export interface BentoCapabilityItem {
  index: string;
  title: string;
  description: string;
  meta: string[];
  wide?: boolean;
  withEditorialPhoto?: boolean;
}

export interface FaqEntry {
  question: string;
  answer: string;
}

export const WHATSAPP_SUPPORT_URL = 'https://wa.me/559292845161';
export const WHATSAPP_SUPPORT_DISPLAY = '(92) 9284-5161';

export const PLAN_PRICING = {
  monthlyPriceLabel: 'R$ 49,90',
  trialDays: 3,
  commissionPercent: 0,
} as const;

export const DEFAULT_DEMO_MENU_SECTIONS: DemoMenuSectionItem[] = [
  {
    id: 'best_sellers',
    label: 'Destaques (Mais vendidos da loja)',
    description: 'Carrossel automático com os itens de maior saída logo abaixo dos banners.',
  },
  {
    id: 'combos',
    label: 'Combos Especiais',
    description: 'Ofertas agrupadas com badge promocional e adição em um toque.',
  },
  {
    id: 'categories',
    label: 'Produtos por Categoria',
    description: 'Abas interativas de categorias e busca instantânea por nome.',
  },
  {
    id: 'reorder',
    label: 'Peça de novo',
    description: 'Atalho inteligente com os últimos itens pedidos pelo cliente.',
  },
];

export const MENU_STAGE_DEFINITIONS: MenuStageDefinition[] = [
  {
    step: '01',
    label: 'Vitrine Claro e Escuro',
    title: 'Identidade profissional no claro ou no escuro, sem taxa por pedido',
    description:
      'Seu cliente escolhe o modo visual preferido, vê loja aberta, regras de entrega grátis, banners promocionais e a vitrine de Destaques Mais Vendidos logo no topo.',
    highlights: [
      'Alternância nativa entre Modo Claro e Modo Escuro sem perder legibilidade',
      'Seção Destaques com ranking #1 dos itens mais vendidos nos últimos 30 dias',
      'Banners horizontais e abas por categoria com botão de adição imediata',
    ],
    frameKind: 'phone',
    caption: 'Cardápio Digital MGW · Experiência móvel responsiva',
  },
  {
    step: '02',
    label: 'Ordenação Manual',
    title: 'Você decide a ordem exata das seções do cardápio da sua loja',
    description:
      'No painel do MGW Gestão, organize manualmente a posição vertical de Destaques, Combos Especiais, Categorias e Peça de novo abaixo do banner promocional.',
    highlights: [
      'Controles diretos de Subir e Descer para priorizar o que vende mais',
      'Seções sem itens no momento permanecem ocultas sem deixar vãos na tela',
      'Atualização instantânea no cardápio público da lanchonete ou adega',
    ],
    frameKind: 'desktop',
    caption: 'MGW Gestão · Organização das seções do Cardápio Digital',
    urlLabel: 'app.mgwgestao.com.br/cardapio-digital',
  },
  {
    step: '03',
    label: 'Sacola e Checkout',
    title: 'Fluxo de compra completo em 3 passos claros dentro do navegador',
    description:
      'Sacola limpa com escolha entre Entrega ou Retirada no balcão, observação por item, cálculo automático da taxa por bairro e identificação sem baixar aplicativo.',
    highlights: [
      'Etapas visíveis: 1. Sacola, 2. Identificação e 3. Pagamento',
      'Entrega condicional com taxa calculada por bairro ou retirada sem taxa',
      'Acompanhamento em tempo real do status do pedido pelo próprio link',
    ],
    frameKind: 'phone',
    caption: 'Cardápio Digital MGW · Fluxo completo da sacola ao pagamento',
  },
  {
    step: '04',
    label: 'Central de Pedidos',
    title: 'Do celular do cliente direto para a fila da cozinha e despacho',
    description:
      'Cada pedido enviado entra na Central de Pedidos com alerta sonoro, notificações Push, filtros por etapa e impressão térmica pronta para 58mm ou 80mm.',
    highlights: [
      'Painel em tempo real com Em Preparo, Prontos, Saiu para entrega e Entregues',
      'Notificações Push e aviso sonoro contínuo para não perder nenhum pedido',
      'Atribuição de entregador próprio ou terceirizado direto no pedido',
    ],
    frameKind: 'desktop',
    caption: 'MGW Gestão · Central de Pedidos integrada em tempo real',
    urlLabel: 'app.mgwgestao.com.br/pedidos',
  },
];

export const SEGMENT_PROFILES: Record<SegmentKey, SegmentProfileDefinition> = {
  lanchonete: {
    key: 'lanchonete',
    tabLabel: 'Lanchonetes & Hamburguerias',
    kicker: 'Segmento Alimentação Rápida',
    title: 'Do balcão à chapa: combos, adicionais e impressão térmica em segundos.',
    description:
      'Feito para o ritmo de pico de lanchonetes, hamburguerias e pastelarias. Monte combos com bebida incluída, configure adicionais obrigatórios ou opcionais e imprima o cupom da cozinha sem atraso.',
    outcomes: [
      'Combos com composição automática e destaque de melhor custo-benefício',
      'Grupos de adicionais e observações por lanche refletidos no cupom 58mm/80mm',
      'Indicadores diários de X-Saladas, lanches e combos vendidos em tempo real',
      'Cardápio Digital com Destaques Mais Vendidos e botão Peça de novo',
    ],
    screenTitle: 'Operação de balcão, cozinha e delivery integrada',
    screenCaption: 'Ambiente preparado para alto giro em lanchonetes e hamburguerias',
  },
  adega: {
    key: 'adega',
    tabLabel: 'Adegas & Bebidas',
    kicker: 'Segmento Bebidas & Conveniência',
    title: 'Controle de fardos, embalagens, estoque e venda ágil para adegas.',
    description:
      'Organize bebidas por unidade, caixa ou fardo com conversão automática de estoque, venda rápida no balcão e despacho por região sem depender de planilhas paralelas.',
    outcomes: [
      'Conversão de embalagens e fardos para controle exato do estoque real',
      'Venda rápida no balcão para bebidas geladas, combos e conveniência',
      'Gestão de fornecedores, compras e apuração clara de margem por item',
      'Cardápio Digital pronto para pedidos noturnos com taxa por bairro',
    ],
    screenTitle: 'Controle de estoque, fardos e giro rápido de bebidas',
    screenCaption: 'Módulo dedicado para adegas, distribuidoras e conveniências',
  },
};

export const SYSTEM_MODULES: SystemModuleDefinition[] = [
  {
    key: 'financeiro',
    label: 'Painel Financeiro',
    indexLabel: '01. Visão Executiva',
    title: 'Faturamento bruto não é lucro: enxergue a margem líquida real da loja.',
    description:
      'Acompanhe faturamento, despesas, lucro líquido e saúde financeira dos últimos 7 e 30 dias com metas configuradas por você e separação por Pix, Dinheiro e Cartão.',
    highlights: [
      'Cards comparativos de Faturamento, Despesas, Lucro e Pedidos',
      'Termômetro automático de Saúde Financeira e margem percentual',
      'Metas diária e mensal com acompanhamento do Cardápio Digital',
    ],
    urlLabel: 'app.mgwgestao.com.br/dashboard',
  },
  {
    key: 'pedidos',
    label: 'Pedidos & Delivery',
    indexLabel: '02. Operação Online',
    title: 'Central de Pedidos com alerta sonoro, Push e despacho de entregadores.',
    description:
      'Gerencie todos os pedidos recebidos pelo Cardápio Digital em um único painel, acompanhe cada etapa da produção e controle entregadores, clientes e taxas por bairro.',
    highlights: [
      'Notificações Push ativas e alerta sonoro configurável no navegador',
      'Contadores imediatos: Pedidos Hoje, Em Preparo, Prontos e Entregues',
      'Integração direta com o módulo MGW Delivery e regiões atendidas',
    ],
    urlLabel: 'app.mgwgestao.com.br/pedidos',
  },
  {
    key: 'mgw_ai',
    label: 'MGW AI Cadastro',
    indexLabel: '03. Inteligência Operacional',
    title: 'Cadastre catálogos grandes por texto, foto, planilha ou áudio com revisão.',
    description:
      'Envie a foto do cardápio, uma planilha ou liste seus produtos em texto ou áudio. O MGW AI estrutura os rascunhos, detecta duplicidades e só salva após sua revisão explícita.',
    highlights: [
      'Entrada multimodal: Texto, Imagem, Planilha e Áudio',
      'Divisão automática de listas extensas em lotes seguros sem perder itens',
      'Revisão completa de preços, categorias e unidades antes da gravação',
    ],
    urlLabel: 'app.mgwgestao.com.br/produtos',
  },
  {
    key: 'despesas',
    label: 'Despesas & Custos',
    indexLabel: '04. Controle de Saídas',
    title: 'Registre compras de insumos, bebidas e embalagens com exportação CSV.',
    description:
      'Visualize quanto cada categoria pesa no orçamento da operação, consulte qualquer lançamento pelo histórico pesquisável e exporte relatórios limpos quando precisar.',
    highlights: [
      'Distribuição percentual por categoria (insumos, bebidas, gás, entregas)',
      'Histórico completo com busca instantânea, edição e conferência rápida',
      'Exportação em CSV em um clique para controle contábil',
    ],
    urlLabel: 'app.mgwgestao.com.br/despesas',
  },
];

export const BENTO_CAPABILITIES: BentoCapabilityItem[] = [
  {
    index: '01',
    title: 'MGW AI: Cadastro Assistido sem perder controle comercial',
    description:
      'Importe listas extensas de lanches ou bebidas a partir de texto, foto de cardápio, planilha ou áudio. A plataforma identifica campos ausentes, evita itens duplicados e aguarda sua confirmação para salvar.',
    meta: ['Texto, Foto, Planilha e Áudio', 'Detecção de duplicidades', 'Aprovação explícita'],
    wide: true,
  },
  {
    index: '02',
    title: 'Venda rápida e cupom 58mm / 80mm',
    description:
      'Lance vendas do balcão em segundos vinculando clientes salvos e imprima cupons térmicos limpos para cozinha e entrega.',
    meta: ['Pix, Dinheiro e Cartão', 'Bobina 58mm e 80mm'],
    wide: false,
  },
  {
    index: '03',
    title: 'MGW Delivery, rotas e taxas por bairro',
    description:
      'Cadastre entregadores próprios ou terceirizados, configure taxas por região, acompanhe despachos e organize o acerto financeiro das entregas.',
    meta: ['Despacho direto', 'Taxas por bairro'],
    wide: false,
    withEditorialPhoto: true,
  },
  {
    index: '04',
    title: 'Isolamento multi-loja (RLS), permissões e Central de Suporte',
    description:
      'Dados protegidos em banco PostgreSQL com isolamento por estabelecimento, papéis distintos para proprietário, gerência e equipe, além de suporte direto pelo WhatsApp.',
    meta: ['Isolamento RLS PostgreSQL', 'Papéis de equipe', 'Suporte no WhatsApp'],
    wide: true,
  },
];

export const PLAN_INCLUDED_ITEMS: string[] = [
  'Painel executivo com faturamento, despesas, metas e margem líquida real',
  'Cardápio Digital com modos Claro e Escuro e ordenação manual de seções',
  'Destaques Mais Vendidos, Peça de novo, combos, adicionais e checkout em 3 passos',
  'MGW AI para cadastro assistido por texto, foto, planilha ou áudio',
  'Central de Pedidos em tempo real com Push, alerta sonoro e impressão 58mm/80mm',
  'MGW Delivery completo com clientes, entregadores, despacho e taxas por bairro',
  'Operação preparada para Lanchonetes, Hamburguerias e Adegas com controle de estoque',
];

export const FAQ_ENTRIES: FaqEntry[] = [
  {
    question: 'Existe comissão ou porcentagem por pedido no Cardápio Digital?',
    answer:
      'Não. Você paga apenas a assinatura fixa de R$ 49,90 por mês. Todos os pedidos enviados pelo seu link vão integralmente para o seu faturamento, com 0% de comissão.',
  },
  {
    question: 'O Cardápio Digital funciona nos modos claro e escuro e aceita mudar a ordem?',
    answer:
      'Sim. Seus clientes podem alternar entre Modo Claro e Modo Escuro diretamente no cardápio, e você define no painel do MGW Gestão a ordem exata de exibição de Destaques, Combos Especiais, Categorias e Peça de novo.',
  },
  {
    question: 'O sistema atende tanto lanchonetes quanto adegas e depósitos de bebidas?',
    answer:
      'Sim. A plataforma possui suporte para a operação de lanchonetes e hamburguerias (combos, adicionais e cozinha) e também para adegas e bebidas (controle de estoque, embalagens/fardos e venda rápida).',
  },
  {
    question: 'Como funciona o MGW AI para cadastrar produtos?',
    answer:
      'Você pode colar uma lista em texto, enviar foto de um cardápio ou tabela, subir uma planilha ou gravar áudio. O MGW AI extrai os rascunhos, sinaliza duplicidades ou campos ausentes e só grava no catálogo após sua aprovação.',
  },
  {
    question: 'Posso testar antes de assinar e preciso cadastrar cartão?',
    answer:
      'Sim. Ao criar sua conta você recebe 3 dias grátis para cadastrar seu catálogo, configurar o Cardápio Digital e testar toda a rotina sem precisar informar cartão de crédito.',
  },
  {
    question: 'Como tiro dúvidas se precisar de ajuda para configurar minha loja?',
    answer:
      'Você conta com acesso direto à nossa Central de Suporte oficial pelo WhatsApp, tanto antes de começar quanto dentro do painel do sistema.',
  },
];

export function reorderDemoSections(
  sections: DemoMenuSectionItem[],
  index: number,
  direction: 'up' | 'down',
): DemoMenuSectionItem[] {
  const targetIndex = direction === 'up' ? index - 1 : index + 1;
  if (
    index < 0 ||
    index >= sections.length ||
    targetIndex < 0 ||
    targetIndex >= sections.length
  ) {
    return sections;
  }
  const copy = [...sections];
  const [moved] = copy.splice(index, 1);
  copy.splice(targetIndex, 0, moved);
  return copy;
}

export function getSegmentProfile(key: SegmentKey): SegmentProfileDefinition {
  return SEGMENT_PROFILES[key];
}

export function resolveMenuStagePreview(
  stageIndex: number,
  themeMode: MenuThemePreviewMode,
): {
  stage: MenuStageDefinition;
  usesDarkFrame: boolean;
  screenshotKey: 'menu_light' | 'menu_dark' | 'menu_checkout' | 'menu_order_admin' | 'orders_admin';
} {
  const safeIndex = Math.max(
    0,
    Math.min(MENU_STAGE_DEFINITIONS.length - 1, stageIndex),
  );
  const stage = MENU_STAGE_DEFINITIONS[safeIndex];

  if (safeIndex === 0) {
    return {
      stage,
      usesDarkFrame: themeMode === 'dark',
      screenshotKey: themeMode === 'dark' ? 'menu_dark' : 'menu_light',
    };
  }
  if (safeIndex === 1) {
    return {
      stage,
      usesDarkFrame: false,
      screenshotKey: 'menu_order_admin',
    };
  }
  if (safeIndex === 2) {
    return {
      stage,
      usesDarkFrame: false,
      screenshotKey: 'menu_checkout',
    };
  }
  return {
    stage,
    usesDarkFrame: false,
    screenshotKey: 'orders_admin',
  };
}
