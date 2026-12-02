import { ArrowLeft, FileText, Shield } from 'lucide-react';
import { PublicSiteFooter, PublicSiteHeader } from './PublicSiteChrome';

interface LegalDocumentViewProps {
  kind: 'terms' | 'privacy';
  onNavigate: (path: string) => void;
}

export function LegalDocumentView({
  kind,
  onNavigate,
}: LegalDocumentViewProps) {
  const isTerms = kind === 'terms';

  return (
    <div className="mgw-institutional min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      <PublicSiteHeader
        onNavigate={onNavigate}
        navItems={[
          { label: 'Início', href: '/' },
          { label: 'MGW Gestão', href: '/mgw-gestao' },
          { label: 'Cardápio', href: '/cardapio-digital' },
          { label: 'Planos', href: '/planos' },
          { label: 'Entrar', href: '/login' },
        ]}
      />

      <main className="flex-1 max-w-4xl mx-auto w-full px-4 sm:px-6 py-12 sm:py-16">
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="mb-6 inline-flex items-center gap-2 text-sm font-semibold text-[#475569] hover:text-[#0F172A] cursor-pointer transition-colors"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" />
          Voltar para a página inicial
        </button>

        <div className="rounded-3xl border border-[#E2E8F0] bg-white p-6 sm:p-10 space-y-8">
          <div className="space-y-3 border-b border-[#E2E8F0] pb-6">
            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#9A6B00]">
              {isTerms ? (
                <FileText className="w-4 h-4" />
              ) : (
                <Shield className="w-4 h-4" />
              )}
              <span>{isTerms ? 'Termos de Uso' : 'Política de Privacidade'}</span>
            </div>
            <h1 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight text-[#0F172A]">
              {isTerms
                ? 'Termos de Uso do MGW Gestão'
                : 'Política de Privacidade do MGW Gestão'}
            </h1>
            <p className="text-sm text-[#475569]">
              Condições aplicáveis ao acesso e uso da plataforma MGW Gestão, MGW AI,
              MGW Delivery e Cardápio Digital integrado.
            </p>
          </div>

          {isTerms ? (
            <article className="space-y-6 text-sm sm:text-base leading-relaxed text-[#334155]">
              <section className="space-y-2">
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  1. Objeto e funcionamento do serviço
                </h2>
                <p>
                  O MGW Gestão é um sistema online voltado à organização operacional de
                  lanchonetes, hamburguerias, pastelarias, adegas e estabelecimentos
                  de alimentação e bebidas. O acesso inclui controle de vendas,
                  despesas, estoque, produtos, combos, categorias, adicionais, cadastro
                  assistido via MGW AI, central de pedidos, entregas e cardápio digital
                  compartilhável.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  2. Período de teste e assinatura
                </h2>
                <p>
                  Novos cadastros recebem 3 dias gratuitos para testar os recursos do
                  sistema com o seu próprio catálogo, sem exigência de cartão de
                  crédito na criação da conta. Após o período de teste, a continuidade
                  do acesso ao painel segue o plano mensal de R$ 49,90 por mês, sem
                  cobrança de comissão por pedido.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  3. Responsabilidade sobre dados, catálogo e pedidos
                </h2>
                <p>
                  Cada estabelecimento é responsável pelas informações cadastradas em
                  seu catálogo (inclusive rascunhos revisados e aprovados via MGW AI),
                  pelos preços exibidos no cardápio digital e pelo atendimento dos
                  pedidos recebidos de seus clientes, incluindo o recebimento dos
                  pagamentos combinados diretamente no atendimento, na entrega ou na
                  retirada.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  4. Acesso, segurança da conta e encerramento
                </h2>
                <p>
                  O acesso ao painel requer autenticação válida e é isolado por
                  estabelecimento conforme as permissões da conta. Recomendamos manter
                  seu e-mail e senha protegidos e restringir o acesso de membros da
                  equipe ao papel adequado na operação.
                </p>
              </section>
            </article>
          ) : (
            <article className="space-y-6 text-sm sm:text-base leading-relaxed text-[#334155]">
              <section className="space-y-2">
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  1. Dados coletados para operação
                </h2>
                <p>
                  Para viabilizar o acesso autenticado e a operação da loja, o MGW
                  Gestão armazena informações cadastrais da conta (nome, e-mail e nome
                  do estabelecimento), registros operacionais lançados pelo usuário
                  (produtos, combos, categorias, adicionais, vendas, despesas,
                  estoque e configurações) e dados informados pelos clientes no envio
                  de pedidos online.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  2. Isolamento entre estabelecimentos
                </h2>
                <p>
                  A base de dados utiliza autenticação e regras de segurança por
                  estabelecimento (Row Level Security no banco PostgreSQL), de modo que
                  os dados internos de vendas, despesas, estoque e pedidos de uma loja
                  não fiquem acessíveis a outros estabelecimentos cadastrados na
                  plataforma.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  3. Informações públicas do cardápio digital
                </h2>
                <p>
                  Apenas os dados configurados para exibição pública da loja — como
                  nome, descrição, horário, endereço, WhatsApp, tema, ordem das seções,
                  itens ativos e taxas do cardápio — ficam visíveis na página pública
                  do estabelecimento. Relatórios, despesas e registros administrativos
                  permanecem restritos aos usuários autenticados da loja.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  4. Armazenamento e contato
                </h2>
                <p>
                  Os dados são armazenados em infraestrutura na nuvem (Supabase) e
                  utilizados exclusivamente para o funcionamento dos módulos do MGW
                  Gestão. Solicitações relacionadas à conta ou à exclusão de dados
                  podem ser tratadas diretamente pelos canais oficiais de suporte
                  informados no ambiente da conta.
                </p>
              </section>
            </article>
          )}

          <div className="pt-6 border-t border-[#E2E8F0] flex flex-wrap items-center gap-4 text-xs text-[#475569]">
            <button
              type="button"
              onClick={() => onNavigate(isTerms ? '/privacidade' : '/termos')}
              className="font-semibold text-[#9A6B00] hover:underline cursor-pointer"
            >
              {isTerms ? 'Ler Política de Privacidade' : 'Ler Termos de Uso'}
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onNavigate('/login')}
              className="hover:text-[#0F172A] cursor-pointer"
            >
              Entrar no sistema
            </button>
          </div>
        </div>
      </main>

      <PublicSiteFooter onNavigate={onNavigate} />
    </div>
  );
}
