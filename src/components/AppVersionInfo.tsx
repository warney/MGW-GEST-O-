import { History, Info } from 'lucide-react';
import { APP_RELEASES, APP_VERSION } from '../config/appVersion';

export function AppVersionInfo() {
  return (
    <section
      aria-labelledby="app-version-heading"
      className="rounded-2xl border border-[#E5E7EB] bg-white p-4 sm:p-5 space-y-4"
    >
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EAB308]/10 text-[#A16207]">
          <Info className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <h2 id="app-version-heading" className="text-sm font-bold text-[#111827]">
            Versão do aplicativo
          </h2>
          <p className="mt-0.5 text-xs text-[#6B7280]">
            MGW Gestão · <strong className="text-[#111827]">v{APP_VERSION}</strong>
          </p>
        </div>
      </div>

      <div className="border-t border-[#E5E7EB] pt-3">
        <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-[#4B5563]">
          <History className="h-4 w-4" />
          Histórico de atualizações
        </div>
        <div className="space-y-3">
          {APP_RELEASES.map((release) => (
            <article key={release.version} className="border-l-2 border-[#EAB308] pl-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-xs text-[#111827]">v{release.version}</strong>
                <time className="text-[11px] text-[#6B7280]">{release.date}</time>
              </div>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-[#6B7280]">
                {release.notes.map((note) => <li key={note}>{note}</li>)}
              </ul>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
