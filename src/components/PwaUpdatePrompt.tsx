import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

const APP_VERSION = '1.0.1';
const RELEASES = [
  {
    version: '1.0.1',
    date: '04/12/2026',
    notes: ['Aviso de novas versões com atualização por escolha do usuário.', 'Identificação da versão instalada e histórico de novidades.'],
  },
  {
    version: '1.0.0',
    date: '04/12/2026',
    notes: ['Versão inicial do controle de versões da MGW Gestão.'],
  },
];

export default function PwaUpdatePrompt() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [applyUpdate, setApplyUpdate] = useState<null | (() => Promise<void>)>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    try {
      const updateSW = registerSW({
        immediate: true,
        onNeedRefresh() {
          setUpdateAvailable(true);
        },
        onRegisteredSW(_swUrl, registration) {
          if (registration) void registration.update().catch(() => undefined);
        },
      });
      setApplyUpdate(() => () => updateSW(true));
    } catch {
      // O app continua utilizável mesmo quando o navegador bloqueia o Service Worker.
    }
  }, []);

  return (
    <div className="fixed bottom-4 right-4 z-[100] flex max-w-[min( calc(100vw-2rem), 24rem)] flex-col items-end gap-2">
      {updateAvailable && (
        <section
          role="status"
          aria-live="polite"
          className="w-full rounded-2xl border border-amber-300 bg-white p-4 text-slate-800 shadow-2xl"
        >
          <div className="flex items-start gap-3">
            <span className="mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-lg">↻</span>
            <div className="min-w-0">
              <h2 className="font-semibold">Nova atualização disponível</h2>
              <p className="mt-1 text-sm text-slate-600">
                A versão {APP_VERSION} está pronta. Salve o que estiver editando antes de atualizar.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { if (applyUpdate) void applyUpdate(); }}
            className="mt-3 w-full rounded-xl bg-amber-400 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-amber-300 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2"
          >
            Atualizar agora
          </button>
        </section>
      )}

      {historyOpen && (
        <section className="w-full rounded-2xl border border-slate-200 bg-white p-4 text-slate-800 shadow-2xl">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Sobre a MGW Gestão</h2>
            <button type="button" onClick={() => setHistoryOpen(false)} aria-label="Fechar histórico" className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100">✕</button>
          </div>
          <p className="mb-3 text-sm text-slate-600">Versão instalada: <strong className="text-slate-900">v{APP_VERSION}</strong></p>
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Histórico de atualizações</h3>
          <div className="max-h-56 space-y-3 overflow-y-auto">
            {RELEASES.map((release) => (
              <div key={release.version} className="border-l-2 border-amber-400 pl-3">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-sm">v{release.version}</strong>
                  <span className="text-xs text-slate-500">{release.date}</span>
                </div>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-600">
                  {release.notes.map((note) => <li key={note}>{note}</li>)}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}

      <button
        type="button"
        onClick={() => setHistoryOpen((open) => !open)}
        aria-expanded={historyOpen}
        className="rounded-full border border-slate-200 bg-white/95 px-3 py-2 text-xs font-semibold text-slate-600 shadow-lg backdrop-blur transition hover:border-amber-400 hover:text-slate-900"
      >
        MGW Gestão · v{APP_VERSION}
      </button>
    </div>
  );
}
