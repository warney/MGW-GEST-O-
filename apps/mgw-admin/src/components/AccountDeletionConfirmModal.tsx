import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, ShieldAlert, X } from 'lucide-react';

interface AccountDeletionConfirmModalProps {
  open: boolean;
  accountName: string;
  email: string;
  establishmentCount: number;
  mfaVerified: boolean;
  onRequestMfa: () => void;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}

const CONFIRMATION = 'EXCLUIR CONTA DE TESTE';

export function AccountDeletionConfirmModal({
  open,
  accountName,
  email,
  establishmentCount,
  mfaVerified,
  onRequestMfa,
  onClose,
  onConfirm,
}: AccountDeletionConfirmModalProps) {
  const [phrase, setPhrase] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setPhrase('');
      setReason('');
      setSubmitting(false);
      setError(null);
    }
  }, [open]);

  if (!open) return null;

  const close = () => {
    if (submitting) return;
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (phrase.trim() !== CONFIRMATION) {
      setError('Digite exatamente EXCLUIR CONTA DE TESTE.');
      return;
    }
    if (reason.trim().length < 3) {
      setError('Informe o motivo da exclusão.');
      return;
    }
    if (!mfaVerified) {
      setError('Valide o MFA AAL2 antes de continuar.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível concluir a exclusão.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4" role="dialog" aria-modal="true" aria-labelledby="account-delete-title">
      <div className="w-full max-w-lg rounded-2xl border border-rose-200 bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 shrink-0 text-rose-600" />
            <h2 id="account-delete-title" className="text-base font-bold text-slate-900">Excluir conta e todos os dados</h2>
          </div>
          <button type="button" onClick={close} disabled={submitting} aria-label="Fechar" className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 cursor-pointer disabled:opacity-40">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={submit} className="space-y-4 pt-4">
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs leading-relaxed text-rose-900">
            <p className="font-bold">{accountName || email}</p>
            <p className="font-mono break-all">{email}</p>
            <p className="mt-1">Estabelecimentos vinculados que serão removidos: <strong>{establishmentCount}</strong>.</p>
            <p className="mt-2">A ação apaga o login, os estabelecimentos de propriedade exclusiva desta conta, dados operacionais, produtos, vendas, pedidos, configurações e imagens do cardápio. Registros financeiros e trilhas de auditoria exigidos para rastreabilidade serão preservados sem vínculo ativo com o estabelecimento.</p>
            <p className="mt-2 font-bold">A exclusão é irreversível. Contas administrativas, MGW Parceiros, contas fundadoras, membros de lojas de terceiros e lojas com outro proprietário são bloqueados.</p>
          </div>

          {!mfaVerified && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
              <div className="flex items-start gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
                <span>Esta operação exige sessão elevada <code className="font-mono font-semibold">MFA AAL2</code>.</span>
              </div>
              <button type="button" onClick={onRequestMfa} className="rounded-md border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer">Validar MFA agora</button>
            </div>
          )}

          <div>
            <label htmlFor="account-delete-phrase" className="mb-1.5 block text-xs font-semibold text-slate-700">Digite EXCLUIR CONTA DE TESTE</label>
            <input id="account-delete-phrase" value={phrase} onChange={(event) => setPhrase(event.target.value)} autoComplete="off" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-400/20" />
          </div>
          <div>
            <label htmlFor="account-delete-reason" className="mb-1.5 block text-xs font-semibold text-slate-700">Motivo obrigatório (registrado na auditoria)</label>
            <textarea id="account-delete-reason" rows={3} value={reason} onChange={(event) => setReason(event.target.value)} minLength={3} required className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-400/20" placeholder="Ex.: conta criada apenas para testes internos." />
          </div>

          {error && <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800">{error}</div>}

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={close} disabled={submitting} className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">Cancelar</button>
            <button type="submit" disabled={submitting || !mfaVerified || phrase.trim() !== CONFIRMATION || reason.trim().length < 3} className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer">{submitting ? 'Excluindo dados...' : 'Excluir definitivamente'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
