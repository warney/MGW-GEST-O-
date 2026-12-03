import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  ImagePlus,
  Layers,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteCatalogImageViaEdge,
  uploadCatalogImageViaEdge,
  validateCatalogImageFile,
} from '../../services/catalogImageUpload';
import {
  ADEGA_COMBO_CATEGORIES,
  calculateComboEstimatedCost,
  formatCurrencyBRL,
  validateCatalogComboInput,
  type AdminCatalogCombo,
  type AdminCatalogProduct,
  type ComboEntryDraft,
  type ValidatedCatalogComboPayload,
} from '../../services/storeCatalog';

interface ComboFormDrawerProps {
  open: boolean;
  readOnly: boolean;
  tenantId: string;
  businessSegment: string;
  editingCombo: AdminCatalogCombo | null;
  products: AdminCatalogProduct[];
  onClose: () => void;
  onSubmit: (payload: ValidatedCatalogComboPayload) => Promise<void>;
}

export function ComboFormDrawer({
  open,
  readOnly,
  tenantId,
  businessSegment,
  editingCombo,
  products,
  onClose,
  onSubmit,
}: ComboFormDrawerProps) {
  const isAdega = businessSegment === 'adega';

  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');
  const [salePriceRaw, setSalePriceRaw] = useState('');
  const [estimatedCostRaw, setEstimatedCostRaw] = useState('');
  const [active, setActive] = useState(true);
  const [imageUrl, setImageUrl] = useState('');
  const [imagePath, setImagePath] = useState('');
  const [entries, setEntries] = useState<ComboEntryDraft[]>([]);

  const [selectedProdId, setSelectedProdId] = useState('');
  const [addQtyRaw, setAddQtyRaw] = useState('1');
  const [addFactorRaw, setAddFactorRaw] = useState('1');
  const [addUnitLabel, setAddUnitLabel] = useState('');

  const [draftEntityId] = useState(() => `combo_${Date.now()}`);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (editingCombo) {
      setName(editingCombo.name);
      setCategory(editingCombo.category ?? '');
      setDescription(editingCombo.description ?? '');
      setNotes(editingCombo.notes ?? '');
      setSalePriceRaw(editingCombo.sale_price > 0 ? String(editingCombo.sale_price) : '');
      setEstimatedCostRaw(
        editingCombo.estimated_cost > 0 ? String(editingCombo.estimated_cost) : '',
      );
      setActive(Boolean(editingCombo.active));
      setImageUrl(editingCombo.image_url ?? '');
      setImagePath(editingCombo.image_path ?? '');

      if (isAdega && editingCombo.components && editingCombo.components.length > 0) {
        setEntries(
          editingCombo.components.map((comp) => ({
            productId: comp.product_id,
            productName: comp.product_name,
            quantity: Number(comp.quantity),
            unitLabel: comp.unit_label,
            conversionFactor: Number(comp.conversion_factor || 1),
          })),
        );
      } else {
        setEntries(
          (editingCombo.items ?? []).map((item) => ({
            productId: item.productId,
            productName: item.productName,
            quantity: Number(item.quantity),
            unitLabel: 'unidade',
            conversionFactor: 1,
          })),
        );
      }
    } else {
      setName('');
      setCategory('');
      setDescription('');
      setNotes('');
      setSalePriceRaw('');
      setEstimatedCostRaw('');
      setActive(true);
      setImageUrl('');
      setImagePath('');
      setEntries([]);
    }

    const firstProd = products.find((p) => p.active) ?? products[0];
    setSelectedProdId(firstProd?.id ?? '');
    setAddQtyRaw('1');
    setAddFactorRaw('1');
    setAddUnitLabel(firstProd?.sale_unit || 'unidade');
  }, [open, editingCombo, products, isAdega]);

  const computedCost = useMemo(
    () => calculateComboEstimatedCost(entries, products),
    [entries, products],
  );

  const salePriceNum = Number(String(salePriceRaw).replace(',', '.'));
  const effectiveCost =
    !isAdega && estimatedCostRaw.trim() !== '' && Number.isFinite(Number(estimatedCostRaw.replace(',', '.')))
      ? Number(estimatedCostRaw.replace(',', '.'))
      : computedCost;
  const grossProfit =
    Number.isFinite(salePriceNum) && salePriceNum > 0
      ? Number((salePriceNum - effectiveCost).toFixed(2))
      : null;
  const marginPercent =
    grossProfit !== null && salePriceNum > 0 && effectiveCost > 0
      ? Number(((grossProfit / salePriceNum) * 100).toFixed(1))
      : null;

  if (!open) return null;

  const handleSelectProduct = (prodId: string) => {
    setSelectedProdId(prodId);
    const found = products.find((p) => p.id === prodId);
    setAddUnitLabel(found?.sale_unit || 'unidade');
    setAddFactorRaw('1');
  };

  const handleAddComponent = () => {
    if (readOnly || !selectedProdId) return;
    setErrorMsg(null);
    const prod = products.find((p) => p.id === selectedProdId);
    if (!prod) return;

    const qty = Number(String(addQtyRaw).replace(',', '.'));
    if (!Number.isFinite(qty) || qty <= 0) {
      setErrorMsg('Informe uma quantidade válida maior que zero para adicionar ao combo.');
      return;
    }
    if (!isAdega && !Number.isInteger(qty)) {
      setErrorMsg('Para lanchonetes, informe uma quantidade inteira (ex: 1, 2).');
      return;
    }
    const factor = isAdega ? Math.max(0.001, Number(String(addFactorRaw).replace(',', '.')) || 1) : 1;

    setEntries((prev) => {
      const existingIdx = prev.findIndex((item) => item.productId === prod.id);
      if (existingIdx >= 0) {
        return prev.map((item, idx) =>
          idx === existingIdx
            ? { ...item, quantity: Number((item.quantity + qty).toFixed(3)) }
            : item,
        );
      }
      return [
        ...prev,
        {
          productId: prod.id,
          productName: prod.name,
          quantity: qty,
          unitLabel: (addUnitLabel || prod.sale_unit || 'unidade').trim(),
          conversionFactor: factor,
        },
      ];
    });
    setAddQtyRaw('1');
  };

  const handleRemoveEntry = (productId: string) => {
    if (readOnly) return;
    setEntries((prev) => prev.filter((item) => item.productId !== productId));
  };

  const handleImageFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || readOnly) return;

    setErrorMsg(null);
    try {
      validateCatalogImageFile(file);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Arquivo de imagem inválido.');
      return;
    }

    setUploadingImage(true);
    const oldTempPath =
      imagePath && (!editingCombo || editingCombo.image_path !== imagePath)
        ? imagePath
        : null;

    try {
      const uploaded = await uploadCatalogImageViaEdge({
        tenantId,
        kind: 'combo',
        entityId: editingCombo?.id ?? draftEntityId,
        file,
      });
      setImageUrl(uploaded.imageUrl);
      setImagePath(uploaded.imagePath);
      if (oldTempPath && oldTempPath !== uploaded.imagePath) {
        void deleteCatalogImageViaEdge({
          tenantId,
          kind: 'combo',
          imagePath: oldTempPath,
        });
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Não foi possível enviar a foto do combo.',
      );
    } finally {
      setUploadingImage(false);
    }
  };

  const handleRemoveImage = () => {
    if (readOnly) return;
    const isUnpersistedTemp =
      imagePath && (!editingCombo || editingCombo.image_path !== imagePath);
    if (isUnpersistedTemp) {
      void deleteCatalogImageViaEdge({
        tenantId,
        kind: 'combo',
        imagePath,
      });
    }
    setImageUrl('');
    setImagePath('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (readOnly || uploadingImage) return;
    setErrorMsg(null);

    let payload: ValidatedCatalogComboPayload;
    try {
      payload = validateCatalogComboInput({
        id: editingCombo?.id,
        name,
        description,
        category,
        notes,
        salePriceRaw,
        estimatedCostRaw: isAdega ? undefined : estimatedCostRaw,
        active,
        imageUrl,
        imagePath,
        entries,
        products,
        businessSegment,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Verifique os dados do combo.');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(payload);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar combo.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/65 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={editingCombo ? `Editar combo ${editingCombo.name}` : 'Novo combo promocional'}
      onClick={() => !submitting && !uploadingImage && onClose()}
    >
      <div
        data-testid="catalog-combo-drawer"
        className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {editingCombo ? 'Editar Combo Promocional' : 'Novo Combo Promocional'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isAdega
                ? 'Monte o kit com componentes reais da loja; a composição grava em combos e combo_components.'
                : 'Monte o combo selecionando produtos reais do estabelecimento.'}
            </p>
          </div>
          <button
            type="button"
            disabled={submitting || uploadingImage}
            onClick={onClose}
            aria-label="Fechar formulário de combo"
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {errorMsg && (
          <div
            role="alert"
            data-testid="combo-form-error"
            className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 flex items-start gap-2 text-xs text-rose-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label htmlFor="combo-name-input" className="block font-medium text-slate-700 mb-1">
                Nome do combo *
              </label>
              <input
                id="combo-name-input"
                type="text"
                required
                maxLength={80}
                disabled={readOnly}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isAdega ? 'Ex: Combo Esquenta Gin + Energético + Gelo' : 'Ex: Combo Duplo Bacon + Fritas + Refri'}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none disabled:bg-slate-100"
              />
            </div>

            <div>
              <label htmlFor="combo-price-input" className="block font-medium text-slate-700 mb-1">
                Preço promocional (R$) *
              </label>
              <input
                id="combo-price-input"
                type="text"
                inputMode="decimal"
                required
                disabled={readOnly}
                value={salePriceRaw}
                onChange={(e) => setSalePriceRaw(e.target.value)}
                placeholder="0,00"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 tabular-nums focus:border-amber-500 focus:outline-none disabled:bg-slate-100"
              />
            </div>

            <div>
              <label htmlFor="combo-cat-input" className="block font-medium text-slate-700 mb-1">
                Categoria do combo (opcional)
              </label>
              <input
                id="combo-cat-input"
                list="combo-category-suggestions"
                maxLength={60}
                disabled={readOnly}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Ex: Combos Especiais"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none disabled:bg-slate-100"
              />
              {isAdega && (
                <datalist id="combo-category-suggestions">
                  {ADEGA_COMBO_CATEGORIES.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              )}
            </div>
          </div>

          {/* Composicao do combo */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-semibold text-slate-900">
                Produtos que compõem o combo ({entries.length})
              </h4>
              <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                Custo calculado: <strong className="text-slate-900">{formatCurrencyBRL(computedCost)}</strong>
                {grossProfit !== null && (
                  <>
                    {' '}
                    · Lucro bruto:{' '}
                    <strong className={grossProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                      {formatCurrencyBRL(grossProfit)}
                      {marginPercent !== null ? ` (${marginPercent}%)` : ''}
                    </strong>
                  </>
                )}
              </div>
            </div>

            {products.length === 0 ? (
              <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                Cadastre pelo menos um produto na aba Produtos antes de montar combos.
              </p>
            ) : (
              !readOnly && (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                  <div className={isAdega ? 'sm:col-span-5' : 'sm:col-span-7'}>
                    <label htmlFor="combo-add-product" className="block text-[11px] font-medium text-slate-700 mb-1">
                      Selecionar produto da loja
                    </label>
                    <select
                      id="combo-add-product"
                      value={selectedProdId}
                      onChange={(e) => handleSelectProduct(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} · {formatCurrencyBRL(p.unit_price)}
                          {!p.active ? ' (inativo)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-2">
                    <label htmlFor="combo-add-qty" className="block text-[11px] font-medium text-slate-700 mb-1">
                      Qtd.
                    </label>
                    <input
                      id="combo-add-qty"
                      type="number"
                      min={isAdega ? '0.001' : '1'}
                      step={isAdega ? '0.5' : '1'}
                      value={addQtyRaw}
                      onChange={(e) => setAddQtyRaw(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900"
                    />
                  </div>

                  {isAdega && (
                    <div className="sm:col-span-2">
                      <label htmlFor="combo-add-factor" className="block text-[11px] font-medium text-slate-700 mb-1">
                        Fator un.
                      </label>
                      <input
                        id="combo-add-factor"
                        type="number"
                        min="0.001"
                        step="1"
                        value={addFactorRaw}
                        onChange={(e) => setAddFactorRaw(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900"
                      />
                    </div>
                  )}

                  <div className="sm:col-span-3">
                    <button
                      type="button"
                      data-testid="combo-add-component-btn"
                      onClick={handleAddComponent}
                      className="w-full inline-flex items-center justify-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-amber-100 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Adicionar item</span>
                    </button>
                  </div>
                </div>
              )
            )}

            {entries.length > 0 && (
              <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                {entries.map((item) => {
                  const prod = products.find((p) => p.id === item.productId);
                  return (
                    <li
                      key={item.productId}
                      className="px-3 py-2 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">
                          {item.quantity}x {prod?.name ?? item.productName}
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {isAdega && item.conversionFactor && item.conversionFactor !== 1
                            ? `Fator ${item.conversionFactor} (${item.unitLabel || 'un'}) · `
                            : ''}
                          Custo base: {formatCurrencyBRL((prod?.cost_price ?? 0) * item.quantity * (item.conversionFactor ?? 1))}
                        </p>
                      </div>
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => handleRemoveEntry(item.productId)}
                          className="rounded p-1 text-rose-700 hover:bg-rose-50 cursor-pointer"
                          aria-label={`Remover ${item.productName} do combo`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {!isAdega && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label htmlFor="combo-est-cost" className="block font-medium text-slate-700 mb-1">
                    Custo estimado manual (opcional, R$)
                  </label>
                  <input
                    id="combo-est-cost"
                    type="text"
                    inputMode="decimal"
                    disabled={readOnly}
                    value={estimatedCostRaw}
                    onChange={(e) => setEstimatedCostRaw(e.target.value)}
                    placeholder={`Automático: ${computedCost.toFixed(2)}`}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900 disabled:bg-slate-100"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Imagem e textos */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-start">
            <div className="space-y-2">
              <span className="block font-medium text-slate-700">Foto do combo</span>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-col items-center gap-2.5">
                {imageUrl ? (
                  <img
                    src={imageUrl}
                    alt={name || 'Prévia do combo'}
                    className="h-28 w-full rounded-lg object-cover border border-slate-200 bg-white"
                  />
                ) : (
                  <div className="h-28 w-full rounded-lg border border-dashed border-slate-300 bg-white flex flex-col items-center justify-center text-slate-400 gap-1">
                    <Layers className="h-6 w-6" aria-hidden="true" />
                    <span className="text-[11px]">Sem imagem</span>
                  </div>
                )}

                {!readOnly && (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer">
                      {uploadingImage ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <ImagePlus className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                      )}
                      <span>{uploadingImage ? 'Enviando...' : imageUrl ? 'Trocar foto' : 'Enviar foto'}</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        disabled={uploadingImage || readOnly}
                        onChange={handleImageFileChange}
                        className="sr-only"
                      />
                    </label>
                    {imageUrl && (
                      <button
                        type="button"
                        disabled={uploadingImage}
                        onClick={handleRemoveImage}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        <span>Remover</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="sm:col-span-2 space-y-3">
              <div>
                <label htmlFor="combo-desc-input" className="block font-medium text-slate-700 mb-1">
                  Descrição exibida no Cardápio Digital (se vazio, gera pelos itens)
                </label>
                <textarea
                  id="combo-desc-input"
                  rows={2}
                  maxLength={240}
                  disabled={readOnly}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ex: 2x X-Bacon + 1x Batata G + 1x Coca-Cola 2L"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none disabled:bg-slate-100"
                />
              </div>

              <div>
                <label htmlFor="combo-notes-input" className="block font-medium text-slate-700 mb-1">
                  Observações internas do combo
                </label>
                <input
                  id="combo-notes-input"
                  type="text"
                  maxLength={600}
                  disabled={readOnly}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Opcional..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 disabled:bg-slate-100"
                />
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                <span className="font-medium text-slate-800">Combo ativo no Cardápio Digital</span>
              </label>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              disabled={submitting || uploadingImage}
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancelar
            </button>
            {!readOnly && (
              <button
                type="submit"
                disabled={submitting || uploadingImage || products.length === 0}
                data-testid="submit-catalog-combo"
                className="rounded-lg bg-[#F5B731] px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 cursor-pointer"
              >
                {submitting
                  ? 'Salvando...'
                  : editingCombo
                    ? 'Salvar alterações do combo'
                    : 'Adicionar combo'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
