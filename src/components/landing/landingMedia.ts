import editorialLanchoneteImg from '../../assets/images/editorial_lanchonete_operacao_1796235089831.jpg';
import editorialAdegaImg from '../../assets/images/editorial_adega_bebidas_1796235091391.jpg';
import editorialDeliveryImg from '../../assets/images/editorial_delivery_despacho_1796235090964.jpg';
import type { SegmentKey, SystemModuleKey } from './landingLogic';

export const MGW_FOOTER_LOGO_SRC =
  '/assets/aistudio/file_00000000e09c820e834438573c1d9cd3_cbe7fd03.png';

export const LANDING_SCREENSHOTS = {
  menu_light: '/assets/screenshots/v2-cardapio-claro.png',
  menu_dark: '/assets/screenshots/v2-cardapio-escuro.png',
  menu_checkout: '/assets/screenshots/v2-cardapio-sacola.png',
  menu_order_admin: '/assets/screenshots/v2-gestao-cardapio-ordem.png',
  dashboard_admin: '/assets/screenshots/v2-gestao-dashboard.png',
  orders_admin: '/assets/screenshots/v2-gestao-pedidos.png',
  mgw_ai_admin: '/assets/screenshots/v2-gestao-mgw-ai.png',
  expenses_admin: '/assets/screenshots/v2-gestao-despesas.png',
} as const;

export const EDITORIAL_PHOTOS: Record<SegmentKey | 'delivery', { src: string; alt: string }> = {
  lanchonete: {
    src: editorialLanchoneteImg,
    alt: 'Balcão moderno de lanchonete e hamburgueria com pedidos embalados para entrega e retirada',
  },
  adega: {
    src: editorialAdegaImg,
    alt: 'Adega e loja de bebidas contemporânea com prateleiras iluminadas e controle organizado de estoque',
  },
  delivery: {
    src: editorialDeliveryImg,
    alt: 'Estação moderna de despacho de pedidos com sacola térmica, tablet de gestão e impressora térmica',
  },
};

export const SYSTEM_MODULE_SCREENSHOTS: Record<
  SystemModuleKey,
  { src: string; alt: string }
> = {
  financeiro: {
    src: LANDING_SCREENSHOTS.dashboard_admin,
    alt: 'Tela atual do Dashboard Financeiro do MGW Gestão com faturamento de 7 dias, saúde financeira e lucro líquido',
  },
  pedidos: {
    src: LANDING_SCREENSHOTS.orders_admin,
    alt: 'Tela atual da Central de Pedidos do MGW Gestão com notificações, alerta sonoro e acompanhamento por etapa',
  },
  mgw_ai: {
    src: LANDING_SCREENSHOTS.mgw_ai_admin,
    alt: 'Modal do MGW AI Cadastro Assistido de Produtos com entradas por Texto, Imagem, Planilha e Áudio',
  },
  despesas: {
    src: LANDING_SCREENSHOTS.expenses_admin,
    alt: 'Tela atual do módulo de Despesas do MGW Gestão com gráfico por categoria e exportação CSV',
  },
};
