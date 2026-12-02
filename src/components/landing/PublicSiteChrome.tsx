import { useState } from 'react';
import { ArrowRight, Menu, X } from 'lucide-react';
import { WHATSAPP_SUPPORT_URL } from './landingLogic';
import { MGW_FOOTER_LOGO_SRC } from './landingMedia';

export interface PublicSiteNavItem {
  label: string;
  href?: string;
  sectionId?: string;
}

interface PublicSiteHeaderProps {
  onNavigate: (path: string) => void;
  navItems: PublicSiteNavItem[];
  activePath?: string;
  primaryCtaLabel?: string;
  primaryCtaPath?: string;
}

export function MgwBrandWordmark() {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <svg
        width="28"
        height="30"
        viewBox="0 0 36 38"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <path
          d="M11 4.5C15.5 2.5 23.5 3 27 8.5C30 13.2 27.5 19.5 21 23C16.5 25.4 13.5 28.5 14 33.5C8.5 31.8 6 27 7 22C8 17 13.5 14.8 16.5 12C18.5 10.1 17.5 7 11 4.5Z"
          fill="#F5B731"
        />
        <path
          d="M17.5 6.5C21.5 6.8 25 9.6 25.2 13.8C25.4 17.8 21.8 20.6 17.5 22.8"
          stroke="#D99B16"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
      <span className="font-display text-lg font-extrabold tracking-tight text-[#0F172A] whitespace-nowrap">
        MGW Gestão
      </span>
    </span>
  );
}

export function MgwFooterLogoMark() {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <span className="font-display text-lg font-extrabold tracking-tight text-white whitespace-nowrap">
        MGW <span className="text-[#F5B731]">GESTÃO</span>
      </span>
    );
  }

  const cropW = 1409;
  const cropH = 427;
  const widthPct = (1536 / cropW) * 100;
  const heightPct = (1024 / cropH) * 100;
  const leftPct = -(63 / cropW) * 100;
  const topPct = -(255 / cropH) * 100;

  return (
    <span
      className="relative block overflow-hidden select-none shrink-0 w-[205px] sm:w-[225px]"
      style={{ aspectRatio: `${cropW} / ${cropH}` }}
    >
      <img
        src={MGW_FOOTER_LOGO_SRC}
        alt="MGW Gestão"
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        style={{
          position: 'absolute',
          maxWidth: 'none',
          width: `${widthPct}%`,
          height: `${heightPct}%`,
          left: `${leftPct}%`,
          top: `${topPct}%`,
        }}
        className="pointer-events-none block"
      />
    </span>
  );
}

export function PublicSiteHeader({
  onNavigate,
  navItems,
  activePath,
  primaryCtaLabel = 'Testar 3 dias grátis',
  primaryCtaPath = '/cadastro',
}: PublicSiteHeaderProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  function handleNavAction(item: PublicSiteNavItem) {
    setMobileMenuOpen(false);
    if (item.sectionId) {
      const target = document.getElementById(item.sectionId);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
    }
    if (item.href) {
      onNavigate(item.href);
    }
  }

  return (
    <header className="sticky top-0 z-40 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-[72px] flex items-center justify-between gap-8">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            setMobileMenuOpen(false);
            onNavigate('/');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          aria-label="MGW Gestão — Página inicial"
          className="flex items-center shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D99B16] rounded-lg"
        >
          <MgwBrandWordmark />
        </a>

        <nav
          aria-label="Navegação principal"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-[#475569]"
        >
          {navItems.map((item) => {
            const isCurrent = Boolean(item.href && activePath === item.href);
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => handleNavAction(item)}
                className={`cursor-pointer whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-[#0F172A] hover:underline underline-offset-4 decoration-[#F5B731] decoration-2 ${
                  isCurrent ? 'text-[#0F172A] font-semibold' : ''
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate(primaryCtaPath)}
            className="hidden sm:inline-flex min-h-[42px] px-4 rounded-xl bg-[#F5B731] hover:bg-[#E7A81E] text-[#0F172A] text-sm font-bold items-center gap-1.5 cursor-pointer transition-colors duration-150 whitespace-nowrap shrink-0"
          >
            {primaryCtaLabel}
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-expanded={mobileMenuOpen}
            aria-label={mobileMenuOpen ? 'Fechar menu de navegação' : 'Abrir menu de navegação'}
            className="md:hidden min-w-[44px] min-h-[44px] rounded-xl border border-[#CBD5E1] bg-white text-[#0F172A] flex items-center justify-center cursor-pointer hover:bg-[#F8FAFC] transition-colors"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {mobileMenuOpen && (
        <div className="md:hidden border-t border-[#E2E8F0] bg-white px-4 py-4 space-y-1.5">
          {navItems.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => handleNavAction(item)}
              className="w-full min-h-[44px] px-3 rounded-xl text-left text-sm font-medium text-[#334155] hover:bg-[#F8FAFC] hover:text-[#0F172A] cursor-pointer"
            >
              {item.label}
            </button>
          ))}
          <div className="pt-3 mt-2 border-t border-[#E2E8F0] grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onNavigate('/login');
              }}
              className="min-h-[44px] px-3 rounded-xl border border-[#CBD5E1] bg-white text-sm font-semibold text-[#0F172A] cursor-pointer"
            >
              Entrar
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onNavigate(primaryCtaPath);
              }}
              className="min-h-[44px] px-3 rounded-xl bg-[#F5B731] text-[#0F172A] text-sm font-bold cursor-pointer"
            >
              Testar grátis
            </button>
          </div>
        </div>
      )}
    </header>
  );
}

interface PublicSiteFooterProps {
  onNavigate: (path: string) => void;
}

export function PublicSiteFooter({ onNavigate }: PublicSiteFooterProps) {
  return (
    <footer className="bg-[#0F172A] text-slate-300 py-14 border-t border-white/10">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 md:grid-cols-12 gap-10">
        <div className="md:col-span-5 space-y-4">
          <MgwFooterLogoMark />
          <p className="text-sm text-slate-400 leading-relaxed max-w-sm">
            Plataforma completa de gestão financeira, controle de estoque, entregas e
            Cardápio Digital sem comissão por pedido para lanchonetes, hamburguerias e
            adegas.
          </p>
        </div>

        <div className="md:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-8 text-sm">
          <div className="space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-white">
              Plataforma
            </p>
            <ul className="space-y-2 text-slate-400">
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/mgw-gestao')}
                  className="hover:text-[#F5B731] cursor-pointer transition-colors text-left"
                >
                  MGW Gestão
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/cardapio-digital')}
                  className="hover:text-[#F5B731] cursor-pointer transition-colors text-left"
                >
                  Cardápio Digital
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/recursos')}
                  className="hover:text-[#F5B731] cursor-pointer transition-colors text-left"
                >
                  Recursos e MGW AI
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/planos')}
                  className="hover:text-[#F5B731] cursor-pointer transition-colors text-left"
                >
                  Plano único
                </button>
              </li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-white">
              Acesso e Parceiros
            </p>
            <ul className="space-y-2 text-slate-400">
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/cadastro')}
                  className="hover:text-[#F5B731] cursor-pointer transition-colors text-left"
                >
                  Criar conta grátis
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/login')}
                  className="hover:text-[#F5B731] cursor-pointer transition-colors text-left"
                >
                  Entrar no painel
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/parceiros')}
                  className="hover:text-[#F5B731] cursor-pointer transition-colors text-left"
                >
                  Programa de Parceiros
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/parceiros/login')}
                  className="hover:text-[#F5B731] cursor-pointer transition-colors text-left"
                >
                  Área do parceiro
                </button>
              </li>
            </ul>
          </div>

          <div className="space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-white">
              Suporte e Legal
            </p>
            <ul className="space-y-2 text-slate-400">
              <li>
                <a
                  href={WHATSAPP_SUPPORT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[#F5B731] transition-colors inline-block"
                >
                  Suporte via WhatsApp
                </a>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/contato')}
                  className="hover:text-[#F5B731] cursor-pointer transition-colors text-left"
                >
                  Contato comercial
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/termos')}
                  className="hover:text-[#F5B731] cursor-pointer transition-colors text-left"
                >
                  Termos de uso
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('/privacidade')}
                  className="hover:text-[#F5B731] cursor-pointer transition-colors text-left"
                >
                  Privacidade
                </button>
              </li>
            </ul>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 mt-12 pt-6 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-400">
        <span>© {new Date().getFullYear()} MGW Gestão. Todos os direitos reservados.</span>
        <span className="font-mono tabular-nums">
          R$ 49,90/mês · 3 dias grátis sem cartão
        </span>
      </div>
    </footer>
  );
}
