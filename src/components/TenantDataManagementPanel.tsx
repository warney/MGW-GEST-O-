import { useState } from 'react';
import { AlertTriangle, Loader2, RotateCcw, ShieldCheck } from 'lucide-react';
import { getSupabaseClient } from '../lib/supabase';

interface TenantDataManagementPanelProps {
  tenantId: string;
  tenantName: string;
}

export function TenantDataManagementPanel({ tenantId, tenantName }: TenantDataManagementPanelProps) {
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  async function resetData() {
    if (busy || confirmation.trim().toUpperCase() !== 'RESETAR') return;
    setBusy(true);
    setMessage(null);
    try {
      const { data, error } = await getSupabaseClient().rpc('tenant_reset_all_operational_data', {
        p_tenant_id: tenantId,
        p_confirmation: confirmation.trim(),
      });
      if (error) throw error;
      const count = Object.values(data?.deletedTables ?? {}).reduce(
        (sum: number, value: unknown) => sum + Number(value || 0), 0,
      );
      setMessage({ type: 'ok', text: `Limpeza concluída. ${count} registros operacionais removidos. Configurações e assinatura preservadas.` });
      setConfirmation('');
      setOpen(false);
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Não foi possível limpar os dados.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="max-w-4xl rounded-2xl border border-rose-200 bg-white p-5 sm:p-6 space-y-3">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
          <ShieldCheck className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-bold text-slate-900">Gerenciamento e limpeza de dados</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            Limpa os dados operacionais de {tenantName}, como vendas, despesas, pedidos, estoque,
            clientes e catálogo. Mantém a conta, os membros, a assinatura, os pagamentos da plataforma,
            as configurações da loja e a identidade visual do cardápio.
          </p>
        </div>
      </div>
      {message && (
        <div role="status" className={`rounded-xl border p-3 text-xs ${message.type === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-800'}`}>
          {message.text}
        </div>
      )}
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-rose-200 px-3.5 text-xs font-semibold text-rose-700 hover:bg-rose-50">
          <RotateCcw className="h-4 w-4" /> Limpar dados operacionais
        </button>
      ) : (
        <div className="space-y-3 rounded-xl border border-rose-200 bg-rose-50/60 p-4">
          <div className="flex items-start gap-2 text-xs text-rose-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>Esta ação é irreversível. Somente o proprietário do estabelecimento pode executá-la. Digite <strong>RESETAR</strong> para confirmar.</p>
          </div>
          <input
            aria-label="Digite RESETAR para confirmar"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            placeholder="Digite RESETAR"
            autoComplete="off"
            className="min-h-11 w-full rounded-lg border border-rose-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-rose-400"
          />
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => { setOpen(false); setConfirmation(''); }} className="min-h-10 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700">Cancelar</button>
            <button type="button" disabled={busy || confirmation.trim().toUpperCase() !== 'RESETAR'} onClick={() => void resetData()} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-rose-600 px-4 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
              {busy ? 'Limpando...' : 'Confirmar limpeza'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
