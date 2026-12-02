import { useEffect, useState } from 'react';

export type MenuThemeMode = 'dark' | 'light';

export const MENU_THEME_STORAGE_KEY = 'mgw_menu_theme_v1';
export const MENU_THEME_CHANGE_EVENT = 'mgw-menu-theme-change';

interface StorageReader {
  getItem: (key: string) => string | null;
}

interface StorageWriter extends StorageReader {
  setItem: (key: string, value: string) => void;
}

function getSafeStorage(explicit?: StorageReader | StorageWriter | null): StorageWriter | null {
  if (explicit && 'setItem' in explicit) {
    return explicit;
  }
  if (typeof window !== 'undefined') {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }
  return null;
}

export function normalizeMenuTheme(raw: unknown): MenuThemeMode {
  return raw === 'light' ? 'light' : 'dark';
}

export function readStoredMenuTheme(
  storage?: StorageReader | null,
  fallback: MenuThemeMode = 'dark',
): MenuThemeMode {
  const target =
    storage ??
    (typeof window !== 'undefined'
      ? (() => {
          try {
            return window.localStorage;
          } catch {
            return null;
          }
        })()
      : null);

  if (!target) return fallback;
  try {
    const raw = target.getItem(MENU_THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark') {
      return raw;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function writeStoredMenuTheme(
  theme: MenuThemeMode,
  storage?: StorageWriter | null,
): void {
  const safeTheme = normalizeMenuTheme(theme);
  const target = getSafeStorage(storage);
  if (target) {
    try {
      target.setItem(MENU_THEME_STORAGE_KEY, safeTheme);
    } catch {
      // Ignora bloqueio de storage
    }
  }

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent<MenuThemeMode>(MENU_THEME_CHANGE_EVENT, {
          detail: safeTheme,
        }),
      );
    } catch {
      // Ignora erro de dispatch em ambientes legados
    }
  }
}

export function useMenuTheme(initialTheme?: MenuThemeMode) {
  const [theme, setThemeState] = useState<MenuThemeMode>(() =>
    initialTheme ? normalizeMenuTheme(initialTheme) : readStoredMenuTheme(null, 'dark'),
  );

  useEffect(() => {
    if (initialTheme) {
      setThemeState(normalizeMenuTheme(initialTheme));
      return;
    }
    setThemeState(readStoredMenuTheme(null, 'dark'));
  }, [initialTheme]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleStorage = (event: StorageEvent) => {
      if (event.key === MENU_THEME_STORAGE_KEY) {
        setThemeState(normalizeMenuTheme(event.newValue));
      }
    };

    const handleCustom = (event: Event) => {
      const custom = event as CustomEvent<MenuThemeMode>;
      if (custom.detail === 'light' || custom.detail === 'dark') {
        setThemeState(custom.detail);
      }
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener(MENU_THEME_CHANGE_EVENT, handleCustom);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(MENU_THEME_CHANGE_EVENT, handleCustom);
    };
  }, []);

  const setTheme = (next: MenuThemeMode) => {
    const normalized = normalizeMenuTheme(next);
    setThemeState(normalized);
    writeStoredMenuTheme(normalized);
  };

  const toggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  return {
    theme,
    isDark: theme === 'dark',
    setTheme,
    toggleTheme,
  };
}

export interface MenuThemeTokens {
  mode: MenuThemeMode;
  isDark: boolean;
  pageShell: string;
  headerShell: string;
  headerOverlay: string;
  headerFallbackBg: string;
  surfaceCard: string;
  surfaceCardHover: string;
  surfaceElevated: string;
  surfaceSubtle: string;
  surfaceDeep: string;
  mediaBox: string;
  borderSubtle: string;
  divider: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accentText: string;
  accentTextStrong: string;
  accentPillBg: string;
  primaryBtn: string;
  secondaryPillBtn: string;
  whatsappBtn: string;
  tabInactive: string;
  inputField: string;
  badgeNeutral: string;
  successBanner: string;
  successText: string;
  warningBanner: string;
  warningText: string;
  dangerBanner: string;
  dangerText: string;
  stepperShell: string;
  stepperMinusBtn: string;
  modalBackdrop: string;
  bottomBarBg: string;
  bottomBarCard: string;
}

const DARK_TOKENS: MenuThemeTokens = {
  mode: 'dark',
  isDark: true,
  pageShell: 'bg-[#0A0C10] text-[#F3F4F6]',
  headerShell: 'bg-[#0A0C10]',
  headerOverlay: 'bg-gradient-to-b from-[#0A0C10]/45 via-[#0A0C10]/82 to-[#0A0C10]',
  headerFallbackBg:
    'bg-[radial-gradient(ellipse_at_top_right,rgba(245,185,0,0.08),transparent_55%)]',
  surfaceCard: 'bg-[#14171F] border border-[#242936] shadow-[0_8px_22px_rgba(0,0,0,0.28)]',
  surfaceCardHover: 'bg-[#14171F] border border-[#242936] hover:border-[#F5B900]/55',
  surfaceElevated: 'bg-[#181C24] border border-[#2C3344]',
  surfaceSubtle: 'bg-[#10131A] border border-[#242936]',
  surfaceDeep: 'bg-[#0D1017] border border-[#242936]',
  mediaBox: 'bg-[#10131A] border border-[#232836]',
  borderSubtle: 'border-[#242936]',
  divider: 'border-[#242936]',
  textPrimary: 'text-white',
  textSecondary: 'text-[#D1D5DB]',
  textMuted: 'text-[#9CA3AF]',
  accentText: 'text-[#F5B900]',
  accentTextStrong: 'text-[#F5B900]',
  accentPillBg: 'bg-[#F5B900]/15 border border-[#F5B900]/45 text-[#F5B900]',
  primaryBtn:
    'bg-[#F5B900] hover:bg-[#FFC928] text-[#111827] shadow-[0_6px_18px_rgba(245,185,0,0.26)]',
  secondaryPillBtn:
    'border border-[#272D3B] hover:border-[#F5B900]/55 bg-[#181B24] hover:bg-[#1F2430] text-[#F3F4F6]',
  whatsappBtn:
    'border border-[#22C55E]/70 hover:border-[#22C55E] bg-[#0E2417]/95 hover:bg-[#13311F] text-white',
  tabInactive: 'bg-[#161922] border border-[#262B38] text-white hover:border-[#F5B900]/45',
  inputField:
    'bg-[#0D1016] border border-[#262C3A] focus:border-[#F5B900] focus:outline-none text-[#F3F4F6] placeholder:text-[#6B7280]',
  badgeNeutral: 'bg-[#1D2230] border border-[#2C3344] text-[#D1D5DB]',
  successBanner: 'bg-[#22C55E]/12 border border-[#22C55E]/30',
  successText: 'text-[#4ADE80]',
  warningBanner: 'bg-[#F5B900]/10 border border-[#F5B900]/35',
  warningText: 'text-[#FCD34D]',
  dangerBanner: 'bg-[#EF4444]/10 border border-[#EF4444]/35',
  dangerText: 'text-[#FCA5A5]',
  stepperShell: 'bg-[#0A0C10] border border-[#F5B900]/65',
  stepperMinusBtn: 'bg-[#181C24] hover:bg-[#232834] text-white',
  modalBackdrop: 'bg-black/75 backdrop-blur-sm',
  bottomBarBg: 'bg-[#11141B]/96 backdrop-blur-md border-t border-[#232836] shadow-[0_-10px_28px_rgba(0,0,0,0.45)]',
  bottomBarCard:
    'bg-[#14171F] border border-[#272D3B] shadow-[0_10px_28px_rgba(0,0,0,0.5)]',
};

const LIGHT_TOKENS: MenuThemeTokens = {
  mode: 'light',
  isDark: false,
  pageShell: 'bg-[#F5F6FA] text-[#111827]',
  headerShell: 'bg-[#F5F6FA]',
  headerOverlay: 'bg-gradient-to-b from-white/78 via-white/92 to-[#F5F6FA]',
  headerFallbackBg:
    'bg-[radial-gradient(ellipse_at_top_right,rgba(245,185,0,0.08),transparent_55%)]',
  surfaceCard: 'bg-white border border-[#E6E9F2] shadow-[0_4px_16px_rgba(17,24,39,0.05)]',
  surfaceCardHover:
    'bg-white border border-[#E6E9F2] hover:border-[#F5B900] shadow-[0_4px_16px_rgba(17,24,39,0.05)]',
  surfaceElevated: 'bg-[#F8F9FC] border border-[#DCE1EC]',
  surfaceSubtle: 'bg-[#F4F6FA] border border-[#E6E9F2]',
  surfaceDeep: 'bg-[#F1F4F9] border border-[#DCE2ED]',
  mediaBox: 'bg-[#F4F6FA] border border-[#E6E9F2]',
  borderSubtle: 'border-[#E6E9F2]',
  divider: 'border-[#E6E9F2]',
  textPrimary: 'text-[#111827]',
  textSecondary: 'text-[#374151]',
  textMuted: 'text-[#64748B]',
  accentText: 'text-[#9E6B00]',
  accentTextStrong: 'text-[#111827]',
  accentPillBg: 'bg-[#FFF7DB] border border-[#F5B900]/70 text-[#8A5D00]',
  primaryBtn:
    'bg-[#F5B900] hover:bg-[#FFC928] text-[#111827] shadow-[0_6px_18px_rgba(245,185,0,0.28)]',
  secondaryPillBtn:
    'border border-[#E2E6F0] hover:border-[#F5B900] bg-[#ECEEF4] hover:bg-[#E4E7EF] text-[#111827]',
  whatsappBtn:
    'border border-[#16A34A]/50 hover:border-[#16A34A] bg-[#ECFDF3] hover:bg-[#DCFCE7] text-[#14532D]',
  tabInactive:
    'bg-white border border-[#E4E7F0] text-[#111827] hover:border-[#F5B900] shadow-[0_2px_8px_rgba(17,24,39,0.04)]',
  inputField:
    'bg-[#F8F9FC] border border-[#DCE1EC] focus:bg-white focus:border-[#F5B900] focus:outline-none text-[#111827] placeholder:text-[#848D9F]',
  badgeNeutral: 'bg-[#F1F4F9] border border-[#DCE1EB] text-[#374151]',
  successBanner: 'bg-[#E7F8EE] border border-[#86EFAC]',
  successText: 'text-[#15803D]',
  warningBanner: 'bg-[#FFFBEB] border border-[#FCD34D]',
  warningText: 'text-[#92400E]',
  dangerBanner: 'bg-[#FEF2F2] border border-[#FCA5A5]',
  dangerText: 'text-[#B91C1C]',
  stepperShell: 'bg-white border border-[#DCE1EC]',
  stepperMinusBtn: 'bg-[#F4F6FA] hover:bg-[#E5E8F0] text-[#111827]',
  modalBackdrop: 'bg-[#172033]/55 backdrop-blur-sm',
  bottomBarBg: 'bg-white/96 backdrop-blur-md border-t border-[#E6E9F2] shadow-[0_-8px_24px_rgba(17,24,39,0.07)]',
  bottomBarCard:
    'bg-white border border-[#E6E9F2] shadow-[0_10px_28px_rgba(17,24,39,0.1)]',
};

export function getMenuThemeTokens(theme: MenuThemeMode): MenuThemeTokens {
  return theme === 'light' ? LIGHT_TOKENS : DARK_TOKENS;
}
