import { useEffect, useState, type FormEvent } from 'react';
import { PackagePlus, Pencil, Settings2, Trash2, X } from 'lucide-react';
import type {
  InventoryBalanceRecord,
  InventoryPackagingConversionInput,
  InventoryPackagingConversionRecord,
  ProductRecord,
  ProductSaleUnit,
} from '../../types/finance';
import { buildProductConversionOptions, formatStockQty } from '../../utils/inventory';

interface InventoryProductConfigModalProps {
  isOpen: boolean;
  product: ProductRecord | null;
  balance: InventoryBalanceRecord | null;
  conversions: InventoryPackagingConversionRecord[];
  onClose: () => void;
  onSetCurrentQuantity: (productId: string, quantity: number) => Promise<void>;
  onSaveConfig: (
    productId: string,
    minStockQty: number,
    allowNegativeStock: boolean,
  ) => Promise<void>;
  onSaveConversion: (
    input: InventoryPackagingConversionInput,
    conversionId?: string,
  ) => Promise<string>;
  onDeleteConversion: (conversionId: string) => Promise<void>;
}

const PACKAGING_TYPES: Array<{ value: ProductSaleUnit; label: string }> = [
  { value: 'caixa', label: 'Caixa' },
  { value: 'fardo', label: 'Fardo' },
  { value: 'pacote', label: 'Pacote' },
  { value: 'garrafa', label: 'Garrafa' },
  { value: 'lata', label: 'Lata' },
  { value: 'unidade', label: 'Unidade' },
];

export function InventoryProductConfigModal({
  isOpen,
  product,
  balance,
  conversions,
  onClose,
  onSetCurrentQuantity,
  onSaveConfig,
  onSaveConversion,
  onDeleteConversion,
}: InventoryProductConfigModalProps) {
  const [currentQuantity, setCurrentQuantity] = useState('0');
  const [quantityUnitId, setQuantityUnitId] = useState('');
  const [savingQuantity, setSavingQuantity] = useState(false);
  const [minStockQty, setMinStockQty] = useState('0');
  const [allowNegative, setAllowNegative] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  const [newLabel, setNewLabel] = useState('');
  const [newType, setNewType] = useState<ProductSaleUnit>('caixa');
  const [newFactor, setNewFactor] = useState('12');
  const [newDefaultPurchase, setNewDefaultPurchase] = useState(true);
  const [newSalePrice, setNewSalePrice] = useState('');
  const [editingConversionId, setEditingConversionId] = useState<string | undefined>();
  const [savingConv, setSavingConv] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !product) return;
    setCurrentQuantity(String(balance?.availableQty ?? 0));
    setQuantityUnitId(`base_${product.id}`);
    setMinStockQty(String(balance?.minStockQty ?? 0));
    setAllowNegative(Boolean(balance?.allowNegativeStock));
    setNewLabel('');
    setNewType('caixa');
    setNewFactor('12');
    setNewDefaultPurchase(true);
    setNewSalePrice('');
    setEditingConversionId(undefined);
    setError(null);
  }, [isOpen, product, balance]);

  if (!isOpen || !product) return null;

  const productConversions = conversions.filter((c) => c.productId === product.id);
  const baseUnit = product.saleUnit || 'unidade';
  const isCigarette = product.category.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === 'cigarros';
  const quantityOptions = buildProductConversionOptions(product, conversions);
  const selectedQuantityOption = quantityOptions.find((option) => option.id === quantityUnitId) || quantityOptions[0];

  async function handleSaveProductSettings(e: FormEvent) {
    e.preventDefault();
    if (!product) return;
    const parsedMin = Number(minStockQty.replace(',', '.'));
    if (!Number.isFinite(parsedMin) || parsedMin < 0) {
      setError('Informe um estoque mínimo válido (maior ou igual a zero).');
      return;
    }
    setSavingConfig(true);
    setError(null);
    try {
      await onSaveConfig(product.id, parsedMin, allowNegative);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar configuração.');
    } finally {
      setSavingConfig(false);
    }
  }

  async function handleAddConversion(e: FormEvent) {
    e.preventDefault();
    if (!product) return;
    const factor = Number(newFactor.replace(',', '.'));
    if (!newLabel.trim()) {
      setError('Informe o rótulo da embalagem (ex.: Caixa c/ 12).');
      return;
    }
    if (!Number.isFinite(factor) || factor <= 0) {
      setError('Fator de conversão deve ser maior que zero.');
      return;
    }
    const parsedSalePrice = newSalePrice.trim() ? Number(newSalePrice.replace(',', '.')) : null;
    if (isCigarette && (parsedSalePrice === null || !Number.isFinite(parsedSalePrice) || parsedSalePrice < 0)) {
      setError('Informe o preço de venda da carteira.');
      return;
    }
    setSavingConv(true);
    setError(null);
    try {
      await onSaveConversion({
        productId: product.id,
        packageLabel: newLabel.trim(),
        packageType: newType,
        factorToBase: factor,
        salePrice: isCigarette ? parsedSalePrice : null,
        isDefaultPurchase: newDefaultPurchase,
        active: true,
      }, editingConversionId);
      setNewLabel('');
      setNewFactor('12');
      setNewSalePrice('');
      setEditingConversionId(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar embalagem.');
    } finally {
      setSavingConv(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-[#172033]/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inv-cfg-modal-title"
    >
      <div className="bg-white border border-[#E8EAF0] rounded-2xl w-full max-w-2xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 border-b border-[#E8EAF0] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#F5F6FA] border border-[#E8EAF0] text-[#172033] flex items-center justify-center shrink-0">
              <Settings2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="inv-cfg-modal-title"
                className="text-base font-bold text-[#172033] truncate"
              >
                Configurar Estoque · {product.name}
              </h2>
              <p className="text-xs text-[#778094] truncate">
                Unidade base: {baseUnit} · Saldo atual:{' '}
                {formatStockQty(balance?.availableQty ?? 0, baseUnit)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl border border-[#E8EAF0] text-[#778094] hover:text-[#172033] flex items-center justify-center cursor-pointer"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-6 overflow-y-auto">
          {error && (
            <div
              role="alert"
              className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3.5 py-2.5 text-xs text-[#E35D62] font-medium"
            >
              {error}
            </div>
          )}

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!product) return;
              const enteredQuantity = Number(currentQuantity.replace(',', '.'));
              const target = Math.round(enteredQuantity * (selectedQuantityOption?.factorToBase || 1) * 1000) / 1000;
              if (!Number.isFinite(enteredQuantity) || enteredQuantity < 0) {
                setError('Informe uma quantidade válida, igual ou maior que zero.');
                return;
              }
              setSavingQuantity(true);
              setError(null);
              try {
                await onSetCurrentQuantity(product.id, target);
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Não foi possível atualizar a quantidade.');
              } finally {
                setSavingQuantity(false);
              }
            }}
            className="rounded-2xl border border-[#E8EAF0] bg-[#F8FAFC] p-4 space-y-3"
          >
            <div>
              <h3 className="text-sm font-bold text-[#172033]">Quanto você tem desse produto?</h3>
              <p className="text-xs text-[#778094] mt-1">Informe o total que existe fisicamente na adega. Não precisa calcular entradas ou saídas.</p>
            </div>
            <label className="block text-xs font-semibold text-[#172033]">
              Quantidade atual
              <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_180px] gap-2 mt-1.5">
                <input
                  type="number"
                  step="0.001"
                  min="0"
                  inputMode="decimal"
                  value={currentQuantity}
                  onChange={(e) => setCurrentQuantity(e.target.value)}
                  className="mgw-input text-xl font-bold tabular-nums"
                />
                <select
                  value={selectedQuantityOption?.id || ''}
                  onChange={(e) => {
                    const next = quantityOptions.find((option) => option.id === e.target.value);
                    if (!next) return;
                    const baseQty = balance?.availableQty ?? 0;
                    const converted = next.factorToBase > 0 ? baseQty / next.factorToBase : baseQty;
                    setQuantityUnitId(next.id);
                    setCurrentQuantity(String(Number(converted.toFixed(3))));
                  }}
                  className="mgw-input"
                  aria-label="Unidade da quantidade atual"
                >
                  {quantityOptions.map((option) => (
                    <option key={option.id} value={option.id}>{option.label}</option>
                  ))}
                </select>
              </div>
              <p className="text-[11px] text-[#778094] mt-1">
                Equivalente no estoque: {formatStockQty((Number(currentQuantity.replace(',', '.')) || 0) * (selectedQuantityOption?.factorToBase || 1), baseUnit)}
              </p>
            </label>
            <div className="flex items-center justify-between gap-3">
              <p className="text-[11px] text-[#778094]">Saldo registrado: {formatStockQty(balance?.availableQty ?? 0, baseUnit)}</p>
              <button type="submit" disabled={savingQuantity || Math.round((Number(currentQuantity.replace(',', '.')) || 0) * (selectedQuantityOption?.factorToBase || 1) * 1000) / 1000 === (balance?.availableQty ?? 0)} className="mgw-btn-primary min-h-[42px] px-4 cursor-pointer disabled:opacity-50">
                {savingQuantity ? 'Salvando...' : 'Salvar quantidade'}
              </button>
            </div>
          </form>

          <details className="border-t border-[#E8EAF0] pt-4">
            <summary className="cursor-pointer text-sm font-semibold text-[#172033]">
              Configurações avançadas de estoque
            </summary>
            <div className="pt-4 space-y-6">
          <form onSubmit={handleSaveProductSettings} className="space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#778094]">
              Parâmetros de Saldo e Alerta
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <div>
                <label className="block text-xs font-semibold text-[#172033] mb-1.5">
                  Estoque mínimo ({baseUnit})
                </label>
                <input
                  type="number"
                  step="0.001"
                  min="0"
                  value={minStockQty}
                  onChange={(e) => setMinStockQty(e.target.value)}
                  className="mgw-input tabular-nums"
                />
              </div>

              <label className="flex items-center gap-2.5 min-h-[42px] px-3.5 rounded-xl border border-[#E8EAF0] bg-[#F5F6FA] cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowNegative}
                  onChange={(e) => setAllowNegative(e.target.checked)}
                />
                <span className="text-xs font-medium text-[#172033]">
                  Permitir exceção de saldo negativo (com confirmação)
                </span>
              </label>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingConfig}
                className="mgw-btn-primary min-h-[40px] px-4 cursor-pointer disabled:opacity-50"
              >
                {savingConfig ? 'Salvando...' : 'Salvar Parâmetros'}
              </button>
            </div>
          </form>

          <div className="border-t border-[#E8EAF0] pt-5 space-y-4">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#778094]">
                Conversões de Embalagens (Compra / Entrada / Ajuste)
              </h3>
              <p className="text-xs text-[#778094] mt-0.5">
                Configure embalagens como Caixa c/ 12, Fardo c/ 6 ou Pacote. Alterar fatores aqui nunca altera movimentações históricas já gravadas.
              </p>
            </div>

            {productConversions.length > 0 && (
              <div className="divide-y divide-[#E8EAF0] border border-[#E8EAF0] rounded-xl overflow-hidden">
                {productConversions.map((conv) => (
                  <div
                    key={conv.id}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#172033] truncate">
                        {conv.packageLabel}
                        {conv.isDefaultPurchase ? ' · Padrão p/ compra' : ''}
                      </p>
                      <p className="text-[#778094] tabular-nums">
                        1 {conv.packageType} = {conv.factorToBase} {baseUnit}
                        {isCigarette && conv.salePrice !== null && conv.salePrice !== undefined && <span className="ml-2 font-semibold text-[#16A36A]">· Venda: R$ {conv.salePrice.toFixed(2).replace('.', ',')}</span>}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingConversionId(conv.id);
                        setNewLabel(conv.packageLabel);
                        setNewType(conv.packageType);
                        setNewFactor(String(conv.factorToBase));
                        setNewDefaultPurchase(conv.isDefaultPurchase);
                        setNewSalePrice(conv.salePrice === null ? '' : String(conv.salePrice));
                      }}
                      className="w-8 h-8 rounded-lg border border-[#E8EAF0] text-[#778094] hover:text-[#172033] flex items-center justify-center cursor-pointer shrink-0"
                      aria-label={`Editar ${conv.packageLabel}`}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteConversion(conv.id)}
                      className="w-8 h-8 rounded-lg border border-[#E8EAF0] text-[#778094] hover:text-[#E35D62] hover:border-[#FECACA] flex items-center justify-center cursor-pointer shrink-0"
                      aria-label={`Remover ${conv.packageLabel}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <form
              onSubmit={handleAddConversion}
              className="rounded-xl bg-[#F5F6FA] border border-[#E8EAF0] p-3.5 space-y-3"
            >
              <p className="text-xs font-semibold text-[#172033] flex items-center gap-1.5">
                <PackagePlus className="w-3.5 h-3.5 text-[#B38300]" />
                Adicionar nova conversão de embalagem
              </p>
              <div className={`grid grid-cols-1 ${isCigarette ? 'sm:grid-cols-2' : 'sm:grid-cols-3'} gap-2.5`}>
                <input
                  type="text"
                  maxLength={60}
                  placeholder="Rótulo (ex.: Caixa c/ 12)"
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  className="mgw-input"
                />
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as ProductSaleUnit)}
                  className="mgw-input"
                >
                  {PACKAGING_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.001"
                  min="0.001"
                  placeholder={`Qtd em ${baseUnit}`}
                  value={newFactor}
                  onChange={(e) => setNewFactor(e.target.value)}
                  className="mgw-input tabular-nums"
                />
                {isCigarette && <input type="number" min="0" step="0.01" inputMode="decimal" placeholder="Preço da carteira (R$)" value={newSalePrice} onChange={(e) => setNewSalePrice(e.target.value)} className="mgw-input tabular-nums" required />}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs text-[#172033] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newDefaultPurchase}
                    onChange={(e) => setNewDefaultPurchase(e.target.checked)}
                  />
                  Sugerir como embalagem padrão em compras
                </label>
                <button
                  type="submit"
                  disabled={savingConv}
                  className="mgw-btn-secondary min-h-[38px] px-3.5 text-xs cursor-pointer disabled:opacity-50"
                >
                  {savingConv ? 'Salvando...' : editingConversionId ? 'Salvar alterações' : 'Adicionar Conversão'}
                </button>
              </div>
            </form>
            </div>
            </div>
          </details>
          </div>
        </div>
      </div>
  );
}
