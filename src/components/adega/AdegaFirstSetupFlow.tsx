import { useState } from 'react';
import { ArrowRight, CheckCircle2, Layers, PackagePlus, Sparkles, X } from 'lucide-react';

export const ADEGA_STARTER_CATEGORIES = [
  'Cervejas',
  'Destilados',
  'Energéticos',
  'Gelo & Carvão',
  'Refrigerantes',
  'Cigarros',
  'Conveniência',
] as const;

interface AdegaFirstSetupFlowProps {
  onStartProduct: (initialCategory?: string) => void;
  onDismiss: () => void;
  compact?: boolean;
}

export function AdegaFirstSetupFlow({
  onStartProduct,
  onDismiss,
  compact = false,
}: AdegaFirstSetupFlowProps) {
  const [selectedCategory, setSelectedCategory] = useState<string>('Cervejas');
  const [customCategory, setCustomCategory] = useState('');

  const resolvedCategory = customCategory.trim() || selectedCategory;

  return (
    <section
      aria-label="Montagem inicial da adega"
      className={`mgw-card bg-white border border-[#E8EAF0] ${
        compact ? 'p-5 sm:p-6' : 'p-6 sm:p-7'
      } space-y-5`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="space-y-2 max-w-2xl">
          <div className="inline-flex items-center gap-2 text-xs font-bold text-[#B38300]">
            <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Montagem rápida da adega</span>
          </div>
          <h2 className="font-display text-lg sm:text-xl font-extrabold text-[#172033] tracking-tight leading-snug">
            Vamos montar sua adega? Cadastre seus produtos e deixe o MGW organizar automaticamente seu cardápio e seu estoque.
          </h2>
          <p className="text-xs sm:text-sm text-[#778094] leading-relaxed">
            Você cadastra uma única vez: o produto entra no catálogo, já aparece pronto no Cardápio Digital e registra o saldo inicial no Estoque Profissional — sem lançar despesas fictícias.
          </p>
        </div>

        <button
          type="button"
          onClick={onDismiss}
          className="self-start min-h-[40px] px-3 rounded-xl border border-[#E8EAF0] hover:border-[#D1D5DB] bg-white text-xs font-semibold text-[#778094] hover:text-[#172033] inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Sair e continuar depois</span>
        </button>
      </div>

      {/* Resumo visual direto (3 passos sem burocracia) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] p-3.5 space-y-1">
          <p className="text-xs font-bold text-[#172033] flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[#D97706]" aria-hidden="true" />
            1. Categoria do produto
          </p>
          <p className="text-[11px] text-[#778094] leading-relaxed">
            Escolha uma sugestão abaixo ou crie qualquer categoria na hora.
          </p>
        </div>
        <div className="rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] p-3.5 space-y-1">
          <p className="text-xs font-bold text-[#172033] flex items-center gap-1.5">
            <PackagePlus className="w-3.5 h-3.5 text-[#D97706]" aria-hidden="true" />
            2. Preço e estoque atual
          </p>
          <p className="text-[11px] text-[#778094] leading-relaxed">
            Informe quanto tem na prateleira ou desative o controle se preferir.
          </p>
        </div>
        <div className="rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] p-3.5 space-y-1">
          <p className="text-xs font-bold text-[#172033] flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#16A36A]" aria-hidden="true" />
            3. Tudo conectado
          </p>
          <p className="text-[11px] text-[#778094] leading-relaxed">
            Catálogo, Cardápio Digital, PDV e Estoque sincronizados automaticamente.
          </p>
        </div>
      </div>

      {/* Sugestoes nao obrigatorias de categorias iniciais */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#172033]">
            Escolha por onde começar (opcional):
          </span>
          <span className="text-[11px] text-[#778094]">
            Categoria selecionada:{' '}
            <strong className="text-[#172033]">{resolvedCategory}</strong>
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {ADEGA_STARTER_CATEGORIES.map((cat) => {
            const active =
              !customCategory.trim() &&
              selectedCategory.toLowerCase() === cat.toLowerCase();
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setCustomCategory('');
                  setSelectedCategory(cat);
                }}
                className={`min-h-[38px] px-3.5 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#FFFBEB] border-[#F5B900] text-[#172033]'
                    : 'bg-white border-[#E8EAF0] hover:border-[#F5B900]/60 text-[#4B5563]'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-1">
          <input
            type="text"
            value={customCategory}
            onChange={(e) => setCustomCategory(e.target.value)}
            maxLength={60}
            placeholder="Ou digite uma categoria personalizada (ex.: Vinhos, Whiskies)..."
            aria-label="Categoria personalizada inicial"
            className="mgw-input flex-1 text-xs"
          />
          <button
            type="button"
            onClick={() => onStartProduct(resolvedCategory)}
            className="mgw-btn-primary min-h-[44px] px-5 text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer shrink-0"
          >
            <PackagePlus className="w-4 h-4" aria-hidden="true" />
            <span>Cadastrar primeiro produto</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
