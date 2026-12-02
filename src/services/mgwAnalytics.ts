const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? '').replace(/\/$/, '');
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

type AnalyticsSource = 'institutional' | 'digital_menu';

function getSessionId(): string {
  const key = 'mgw_analytics_session';
  try {
    const existing = sessionStorage.getItem(key);
    if (existing && /^[0-9a-f-]{36}$/i.test(existing)) return existing;
    const id = typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
          const r = Math.random() * 16 | 0;
          return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        });
    sessionStorage.setItem(key, id);
    return id;
  } catch {
    return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : '';
  }
}

export function classifyPath(pathname: string): AnalyticsSource | null {
  if (/^\/(cardapio(?:\/|$)|pedido\/)/i.test(pathname)) return 'digital_menu';
  const publicPages = ['/', '/mgw-gestao', '/cardapio-digital', '/recursos', '/planos', '/parceiros', '/contato'];
  return publicPages.includes(pathname.replace(/\/$/, '') || '/') ? 'institutional' : null;
}

function getDeviceType(): 'mobile' | 'tablet' | 'desktop' {
  const ua = navigator.userAgent;
  if (/ipad|tablet|playbook|silk/i.test(ua)) return 'tablet';
  if (/mobile|android|iphone|ipod/i.test(ua)) return 'mobile';
  return 'desktop';
}

export function trackMgwPageView(): void {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || typeof window === 'undefined') return;
  const source = classifyPath(window.location.pathname);
  if (!source) return;

  const sessionId = getSessionId();
  if (!sessionId) return;
  let referrerHost: string | null = null;
  try {
    if (document.referrer) referrerHost = new URL(document.referrer).hostname.slice(0, 180);
  } catch {
    referrerHost = null;
  }

  const query = new URLSearchParams(window.location.search);
  const payload = {
    source,
    session_id: sessionId,
    path: window.location.pathname.slice(0, 500),
    page_title: document.title.slice(0, 180),
    referrer_host: referrerHost,
    utm_source: (query.get('utm_source') || '').slice(0, 120) || null,
    device_type: getDeviceType(),
  };

  void fetch(`${SUPABASE_URL}/rest/v1/mgw_analytics_pageviews`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {
    // Analytics nunca deve bloquear a navegação ou a operação do sistema.
  });
}
