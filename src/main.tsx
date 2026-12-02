import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { trackMgwPageView } from './services/mgwAnalytics';
import './index.css';
import './design-system/tokens.css';
import './design-system/components.css';
import './design-system/app-shell.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  try {
    registerSW({
      immediate: true,
      onNeedRefresh() {
        // Mantém a versão atual ativa durante o uso; a atualização será aplicada
        // quando o usuário recarregar ou reabrir o aplicativo.
      },
    });
  } catch {
    // Fallback silencioso se o navegador bloquear Service Worker
  }
}

trackMgwPageView();
if (typeof window !== 'undefined') {
  const originalPushState = window.history.pushState.bind(window.history);
  window.history.pushState = ((...args: Parameters<History['pushState']>) => {
    originalPushState(...args);
    window.dispatchEvent(new Event('mgw:route-change'));
  }) as History['pushState'];
  window.addEventListener('popstate', trackMgwPageView);
  window.addEventListener('mgw:route-change', trackMgwPageView);
}
createRoot(document.getElementById('root')!).render(<App />);
