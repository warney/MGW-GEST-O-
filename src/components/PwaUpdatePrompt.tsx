import { useEffect, useState } from 'react';
import { APP_VERSION } from '../config/appVersion';
import { registerSW } from 'virtual:pwa-register';


export default function PwaUpdatePrompt() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [applyUpdate, setApplyUpdate] = useState<null | (() => Promise<void>)>(null);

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
    <div className="fixed bottom-4 right-4 z-[100] flex w-[calc(100vw-2rem)] max-w-sm flex-col items-end gap-2">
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


    </div>
  );
}
