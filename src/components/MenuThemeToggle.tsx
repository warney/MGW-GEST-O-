import { Moon, Sun } from 'lucide-react';
import type { MenuThemeMode } from '../utils/menuTheme';

interface MenuThemeToggleProps {
  theme: MenuThemeMode;
  onToggle: () => void;
  compact?: boolean;
}

export function MenuThemeToggle({
  theme,
  onToggle,
  compact = false,
}: MenuThemeToggleProps) {
  const isDark = theme === 'dark';

  return (
    <button
      type="button"
      data-testid="menu-theme-toggle"
      onClick={onToggle}
      aria-pressed={theme === 'light'}
      aria-label={isDark ? 'Mudar para modo claro' : 'Mudar para modo escuro'}
      title={isDark ? 'Mudar para modo claro' : 'Mudar para modo escuro'}
      className={`min-h-[38px] ${
        compact ? 'px-3' : 'px-3.5'
      } rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
        isDark
          ? 'border-[#2C3344] hover:border-[#F5B900]/60 bg-[#161922]/95 text-[#F3F4F6]'
          : 'border-[#D5D9E4] hover:border-[#F5B900] bg-white text-[#172033] shadow-[0_2px_8px_rgba(23,32,51,0.05)]'
      }`}
    >
      {isDark ? (
        <>
          <Sun className="w-3.5 h-3.5 text-[#F5B900] shrink-0" aria-hidden="true" />
          <span>{compact ? 'Claro' : 'Modo claro'}</span>
        </>
      ) : (
        <>
          <Moon className="w-3.5 h-3.5 text-[#8A5D00] shrink-0" aria-hidden="true" />
          <span>{compact ? 'Escuro' : 'Modo escuro'}</span>
        </>
      )}
    </button>
  );
}
