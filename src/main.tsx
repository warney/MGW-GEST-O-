import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import PwaUpdatePrompt from './components/PwaUpdatePrompt';
import { trackMgwPageView } from './services/mgwAnalytics';
import './index.css';
import './design-system/tokens.css';
import './design-system/components.css';
import './design-system/app-shell.css';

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
createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <PwaUpdatePrompt />
  </>,
);
