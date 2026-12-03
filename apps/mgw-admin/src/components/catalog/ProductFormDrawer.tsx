import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  ImagePlus,
  Loader2,
  Package,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteCatalogImageViaEdge,
  uploadCatalogImageViaEdge,
  validateCatalogImageFile,
} from '../../services/catalogImageUpload';
import {
  computeProductFinancials,
  formatCurrencyBRL,
  PRODUCT_PACKAGE_TYPE_LABELS,
  PRODUCT_PACKAGE_TYPES,
  PRODUCT_SALE_UNIT_LABELS,
  PRODUCT_SALE_UNITS,
  PRODUCT_VOLUME_UNIT_LABELS,
  PRODUCT_VOLUME_UNITS,
  validateUniversalCatalogProductInput,
  type AdminCatalogAddonGroup,
  type AdminCatalogCategory,
  type AdminCatalogProduct,
  type UniversalCatalogProductPayload,
} from '../../services/storeCatalog';

interface ProductFormDrawerProps {
  open: boolean;
  readOnly: boolean;
  tenantId: string;
  businessSegment: string;
  editingProduct: AdminCatalogProduct | null;
  categories: AdminCatalogCategory[];
  existingProducts: AdminCatalogProduct[];
  addonGroups: AdminCatalogAddonGroup[];
  onClose: () => void;
  onSubmit: (payload: UniversalCatalogProductPayload) => Promise<void>;
}

export function ProductFormDrawer({
  open,
  readOnly,
  tenantId,
  businessSegment,
  editingProduct,
  categories,
  existingProducts,
  addonGroups,
  onClose,
  onSubmit,
}: ProductFormDrawerProps) {
  const isAdega = businessSegment === 'adega';

  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [customCategoryMode, setCustomCategoryMode] = useState(false);
  const [unitPriceRaw, setUnitPriceRaw] = useState('');
  const [costPriceRaw, setCostPriceRaw] = useState('');
  const [description, setDescription] = useState('');
  const [brand, setBrand] = useState('');
  const [barcode, setBarcode] = useState('');
  const [internalCode, setInternalCode] = useState('');
  const [volumeValueRaw, setVolumeValueRaw] = useState('');
  const [volumeUnit, setVolumeUnit] = useState('');
  const [saleUnit, setSaleUnit] = useState('unidade');
  const [packageType, setPackageType] = useState('individual');
  const [unitsPerPackageRaw, setUnitsPerPackageRaw] = useState('1');
  const [expiryDate, setExpiryDate] = useState('');
  const [countsAsXSalada, setCountsAsXSalada] = useState(false);
  const [active, setActive] = useState(true);
  const [trackStock, setTrackStock] = useState(true);
  const [notes, setNotes] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [imagePath, setImagePath] = useState('');
  const [addonGroupIds, setAddonGroupIds] = useState<string[]>([]);

  const [draftEntityId] = useState(() => `prod_${Date.now()}`);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (editingProduct) {
      setName(editingProduct.name);
      setCategory(editingProduct.category);
      const matchesExistingCat = categories.some(
        (c) => c.name.trim().toLowerCase() === editingProduct.category.trim().toLowerCase(),
      );
      setCustomCategoryMode(!matchesExistingCat && categories.length > 0);
      setUnitPriceRaw(String(editingProduct.unit_price ?? 0));
      setCostPriceRaw(
        editingProduct.cost_price > 0 ? String(editingProduct.cost_price) : '',
      );
      setDescription(editingProduct.description ?? '');
      setBrand(editingProduct.brand ?? '');
      setBarcode(editingProduct.barcode ?? '');
      setInternalCode(editingProduct.internal_code ?? '');
      setVolumeValueRaw(
        editingProduct.volume_value != null ? String(editingProduct.volume_value) : '',
      );
      setVolumeUnit(editingProduct.volume_unit ?? '');
      setSaleUnit(editingProduct.sale_unit || 'unidade');
      setPackageType(editingProduct.package_type || 'individual');
      setUnitsPerPackageRaw(String(editingProduct.units_per_package || 1));
      setExpiryDate(editingProduct.expiry_date ?? '');
      setCountsAsXSalada(Boolean(editingProduct.counts_as_x_salada));
      setActive(Boolean(editingProduct.active));
      setTrackStock(editingProduct.track_stock !== false);
      setNotes(editingProduct.notes ?? '');
      setImageUrl(editingProduct.image_url ?? '');
      setImagePath(editingProduct.image_path ?? '');
      setAddonGroupIds(editingProduct.addon_group_ids ?? []);
    } else {
      setName('');
      const firstActiveCat = categories.find((c) => c.active) ?? categories[0];
      setCategory(firstActiveCat?.name ?? '');
      setCustomCategoryMode(categories.length === 0);
      setUnitPriceRaw('');
      setCostPriceRaw('');
      setDescription('');
      setBrand('');
      setBarcode('');
      setInternalCode('');
      setVolumeValueRaw('');
      setVolumeUnit(isAdega ? 'ml' : '');
      setSaleUnit('unidade');
      setPackageType('individual');
      setUnitsPerPackageRaw('1');
      setExpiryDate('');
      setCountsAsXSalada(false);
      setActive(true);
      setTrackStock(true);
      setNotes('');
      setImageUrl('');
      setImagePath('');
      setAddonGroupIds([]);
    }
  }, [open, editingProduct, categories, isAdega]);

  const financials = useMemo(() => {
    const unitNum = Number(String(unitPriceRaw).replace(',', '.'));
    const costNum = Number(String(costPriceRaw).replace(',', '.'));
    return computeProductFinancials({
      unitPrice: Number.isFinite(unitNum) ? unitNum : 0,
      costPrice: Number.isFinite(costNum) ? costNum : 0,
    });
  }, [unitPriceRaw, costPriceRaw]);

  if (!open) return null;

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
      imagePath && (!editingProduct || editingProduct.image_path !== imagePath)
        ? imagePath
        : null;

    try {
      const uploaded = await uploadCatalogImageViaEdge({
        tenantId,
        kind: 'product',
        entityId: editingProduct?.id ?? draftEntityId,
        file,
      });
      setImageUrl(uploaded.imageUrl);
      setImagePath(uploaded.imagePath);
      if (oldTempPath && oldTempPath !== uploaded.imagePath) {
        void deleteCatalogImageViaEdge({
          tenantId,
          kind: 'product',
          imagePath: oldTempPath,
        });
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível enviar a foto do produto.',
      );
    } finally {
      setUploadingImage(false);
    }
  };

  const handleRemoveImage = () => {
    if (readOnly) return;
    const isUnpersistedTemp =
      imagePath && (!editingProduct || editingProduct.image_path !== imagePath);
    if (isUnpersistedTemp) {
      void deleteCatalogImageViaEdge({
        tenantId,
        kind: 'product',
        imagePath,
      });
    }
    setImageUrl('');
    setImagePath('');
  };

  const toggleAddonGroup = (groupId: string) => {
    if (readOnly) return;
    setAddonGroupIds((prev) =>
      prev.includes(groupId)
        ? prev.filter((id) => id !== groupId)
        : [...prev, groupId],
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (readOnly || uploadingImage) return;
    setErrorMsg(null);

    let payload: UniversalCatalogProductPayload;
    try {
      payload = validateUniversalCatalogProductInput(
        {
          id: editingProduct?.id,
          name,
          category,
          unitPriceRaw,
          costPriceRaw,
          description,
          internalCode,
          brand,
          notes,
          barcode,
          volumeValueRaw,
          volumeUnit,
          saleUnit,
          packageType,
          unitsPerPackageRaw,
          countsAsXSalada,
          active,
          trackStock,
          expiryDate,
          imageUrl,
          imagePath,
          addonGroupIds,
        },
        existingProducts,
        {
          editingProductId: editingProduct?.id,
          businessSegment,
        },
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Verifique os campos do produto.');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(payload);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar produto.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/65 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={editingProduct ? `Editar produto ${editingProduct.name}` : 'Novo produto no catálogo'}
      onClick={() => !submitting && !uploadingImage && onClose()}
    >
      <div
        data-testid="catalog-product-drawer"
        className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {editingProduct ? 'Editar Produto' : 'Novo Produto no Catálogo'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Salvo diretamente na base oficial da loja para uso imediato no PDV e Cardápio Digital.
            </p>
          </div>
          <button
            type="button"
            disabled={submitting || uploadingImage}
            onClick={onClose}
            aria-label="Fechar formulário de produto"
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {errorMsg && (
          <div
            role="alert"
            data-testid="product-form-error"
            className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 flex items-start gap-2 text-xs text-rose-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5 text-xs">
          {/* Identificacao e categoria */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="sm:col-span-2">
              <label htmlFor="prod-name-input" className="block font-medium text-slate-700 mb-1">
                Nome do produto *
              </label>
              <input
                id="prod-name-input"
                type="text"
                required
                maxLength={80}
                disabled={readOnly}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isAdega ? 'Ex: Heineken Long Neck 330ml' : 'Ex: X-Burger Artesanal'}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30 disabled:bg-slate-100"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="prod-category-input" className="font-medium text-slate-700">
                  Categoria *
                </label>
                {categories.length > 0 && !readOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomCategoryMode((prev) => {
                        const next = !prev;
                        if (!next && categories[0]) {
                          setCategory(categories[0].name);
                        } else if (next) {
                          setCategory('');
                        }
                        return next;
                      });
                    }}
                    className="text-[11px] font-semibold text-amber-800 hover:underline cursor-pointer"
                  >
                    {customCategoryMode ? 'Escolher existente' : '+ Nova categoria'}
                  </button>
                )}
              </div>
              {customCategoryMode || categories.length === 0 ? (
                <input
                  id="prod-category-input"
                  type="text"
                  required
                  maxLength={60}
                  disabled={readOnly}
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder={isAdega ? 'Ex: Cervejas Long Neck' : 'Ex: Hambúrgueres Artesanais'}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30 disabled:bg-slate-100"
                />
              ) : (
                <select
                  id="prod-category-input"
                  required
                  disabled={readOnly}
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30 disabled:bg-slate-100"
                >
                  <option value="">Selecione...</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.name}>
                      {cat.name}
                      {cat.active ? '' : ' (inativa)'}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label htmlFor="prod-brand-input" className="block font-medium text-slate-700 mb-1">
                Marca / Fabricante
              </label>
              <input
                id="prod-brand-input"
                type="text"
                maxLength={80}
                disabled={readOnly}
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder={isAdega ? 'Ex: Heineken, Amstel, Jack Daniel’s' : 'Opcional'}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-400/30 disabled:bg-slate-100"
              />
            </div>
          </div>

          {/* Preco, custo e margem */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="prod-price-input" className="block font-medium text-slate-700 mb-1">
                  Preço de venda (R$) *
                </label>
                <input
                  id="prod-price-input"
                  type="text"
                  inputMode="decimal"
                  required
                  disabled={readOnly}
                  value={unitPriceRaw}
                  onChange={(e) => setUnitPriceRaw(e.target.value)}
                  placeholder="0,00"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 tabular-nums focus:border-amber-500 focus:outline-none disabled:bg-slate-100"
                />
              </div>
              <div>
                <label htmlFor="prod-cost-input" className="block font-medium text-slate-700 mb-1">
                  Custo unitário (R$)
                </label>
                <input
                  id="prod-cost-input"
                  type="text"
                  inputMode="decimal"
                  disabled={readOnly}
                  value={costPriceRaw}
                  onChange={(e) => setCostPriceRaw(e.target.value)}
                  placeholder="0,00"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 tabular-nums focus:border-amber-500 focus:outline-none disabled:bg-slate-100"
                />
              </div>
              <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 flex flex-col justify-center">
                <span className="text-[11px] text-slate-500">Lucro / Margem estimada</span>
                {financials.hasValidCost ? (
                  <span className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                    {formatCurrencyBRL(financials.grossProfitPerUnit)}
                    {financials.marginPercent !== null ? ` · ${financials.marginPercent}%` : ''}
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-400 mt-0.5">Informe o custo para calcular</span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                <span className="font-medium text-slate-800">Produto ativo no Cardápio Digital</span>
              </label>

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={readOnly}
                  checked={trackStock}
                  onChange={(e) => setTrackStock(e.target.checked)}
                  className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                />
                <span className="text-slate-700">Habilitar rastreio no inventário (Etapa 05)</span>
              </label>

              {!isAdega && (
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={countsAsXSalada}
                    onChange={(e) => setCountsAsXSalada(e.target.checked)}
                    className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                  />
                  <span className="text-slate-700">Contabilizar como X-Salada nos relatórios</span>
                </label>
              )}
            </div>
          </div>

          {/* Imagem e Descricao */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-start">
            <div className="space-y-2">
              <span className="block font-medium text-slate-700">Foto do produto</span>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-col items-center gap-2.5">
                {imageUrl ? (
                  <img
                    src={imageUrl}
                    alt={name || 'Prévia do produto'}
                    className="h-28 w-full rounded-lg object-cover border border-slate-200 bg-white"
                  />
                ) : (
                  <div className="h-28 w-full rounded-lg border border-dashed border-slate-300 bg-white flex flex-col items-center justify-center text-slate-400 gap-1">
                    <Package className="h-6 w-6" aria-hidden="true" />
                    <span className="text-[11px]">Sem imagem</span>
                  </div>
                )}

                {!readOnly && (
                  <div className="flex flex-wrap items-center justify-center gap-2 w-full">
                    <label
                      data-testid="product-image-upload-label"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                    >
                      {uploadingImage ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <ImagePlus className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                      )}
                      <span>{uploadingImage ? 'Enviando...' : imageUrl ? 'Trocar foto' : 'Enviar foto'}</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        data-testid="product-image-file-input"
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
                <p className="text-[10px] text-slate-500 text-center">
                  JPG, PNG ou WebP até 8 MB (otimizado para o Cardápio Digital).
                </p>
              </div>
            </div>

            <div className="sm:col-span-2 space-y-3">
              <div>
                <label htmlFor="prod-desc-input" className="block font-medium text-slate-700 mb-1">
                  Descrição comercial no Cardápio Digital ({description.length}/400)
                </label>
                <textarea
                  id="prod-desc-input"
                  rows={3}
                  maxLength={400}
                  disabled={readOnly}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Descreva ingredientes, preparo, volume ou diferenciais para o cliente final..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-500 focus:outline-none disabled:bg-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="prod-barcode-input" className="block font-medium text-slate-700 mb-1">
                    Código de barras (EAN 8–14 dígitos)
                  </label>
                  <input
                    id="prod-barcode-input"
                    type="text"
                    maxLength={14}
                    disabled={readOnly}
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    placeholder="Ex: 7891991010856"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-amber-500 focus:outline-none disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="prod-sku-input" className="block font-medium text-slate-700 mb-1">
                    Código interno / SKU
                  </label>
                  <input
                    id="prod-sku-input"
                    type="text"
                    maxLength={40}
                    disabled={readOnly}
                    value={internalCode}
                    onChange={(e) => setInternalCode(e.target.value)}
                    placeholder="Opcional"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-amber-500 focus:outline-none disabled:bg-slate-100"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Volume, unidade e embalagem */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
            <h4 className="font-semibold text-slate-900">Unidade de venda, volume e embalagem</h4>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div>
                <label htmlFor="prod-vol-val" className="block font-medium text-slate-700 mb-1">
                  Volume / Peso
                </label>
                <input
                  id="prod-vol-val"
                  type="text"
                  inputMode="decimal"
                  disabled={readOnly}
                  value={volumeValueRaw}
                  onChange={(e) => setVolumeValueRaw(e.target.value)}
                  placeholder="Ex: 350"
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900 disabled:bg-slate-100"
                />
              </div>
              <div>
                <label htmlFor="prod-vol-unit" className="block font-medium text-slate-700 mb-1">
                  Medida
                </label>
                <select
                  id="prod-vol-unit"
                  disabled={readOnly}
                  value={volumeUnit}
                  onChange={(e) => setVolumeUnit(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-100"
                >
                  <option value="">Sem volume</option>
                  {PRODUCT_VOLUME_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {PRODUCT_VOLUME_UNIT_LABELS[u]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="prod-sale-unit" className="block font-medium text-slate-700 mb-1">
                  Unidade venda
                </label>
                <select
                  id="prod-sale-unit"
                  disabled={readOnly}
                  value={saleUnit}
                  onChange={(e) => setSaleUnit(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-100"
                >
                  {PRODUCT_SALE_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {PRODUCT_SALE_UNIT_LABELS[u]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="prod-pkg-type" className="block font-medium text-slate-700 mb-1">
                  Embalagem
                </label>
                <select
                  id="prod-pkg-type"
                  disabled={readOnly}
                  value={packageType}
                  onChange={(e) => setPackageType(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-100"
                >
                  {PRODUCT_PACKAGE_TYPES.map((p) => (
                    <option key={p} value={p}>
                      {PRODUCT_PACKAGE_TYPE_LABELS[p]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="prod-pkg-units" className="block font-medium text-slate-700 mb-1">
                  Qtd. / embalagem
                </label>
                <input
                  id="prod-pkg-units"
                  type="number"
                  min={1}
                  max={1000}
                  disabled={readOnly}
                  value={unitsPerPackageRaw}
                  onChange={(e) => setUnitsPerPackageRaw(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900 disabled:bg-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="prod-expiry-input" className="block font-medium text-slate-700 mb-1">
                  Data de validade (opcional)
                </label>
                <input
                  id="prod-expiry-input"
                  type="date"
                  disabled={readOnly}
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900 disabled:bg-slate-100"
                />
              </div>
              <div>
                <label htmlFor="prod-notes-input" className="block font-medium text-slate-700 mb-1">
                  Observações internas do item
                </label>
                <input
                  id="prod-notes-input"
                  type="text"
                  maxLength={400}
                  disabled={readOnly}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Notas internas de fornecimento ou preparo..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-100"
                />
              </div>
            </div>
          </div>

          {/* Grupos de adicionais vinculados */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-semibold text-slate-900">
                Grupos de adicionais / variações vinculados ({addonGroupIds.length})
              </h4>
              <span className="text-[11px] text-slate-500">
                Exibidos ao cliente no Cardápio Digital
              </span>
            </div>
            {addonGroups.length === 0 ? (
              <p className="text-slate-500">
                Nenhum grupo de adicionais cadastrado nesta loja ainda. Você pode criá-los na aba Adicionais.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {addonGroups.map((group) => {
                  const checked = addonGroupIds.includes(group.id);
                  return (
                    <label
                      key={group.id}
                      className={`flex items-start gap-2 rounded-lg border p-2.5 cursor-pointer transition-colors ${
                        checked
                          ? 'border-amber-400 bg-amber-50/70'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={readOnly}
                        checked={checked}
                        onChange={() => toggleAddonGroup(group.id)}
                        className="mt-0.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                      />
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">
                          {group.name}
                          {!group.active ? ' (inativo)' : ''}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {group.is_required ? 'Obrigatório' : 'Opcional'} · {group.min_select} a{' '}
                          {group.max_select} · {group.options.length} item(ns)
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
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
                disabled={submitting || uploadingImage}
                data-testid="submit-catalog-product"
                className="rounded-lg bg-[#F5B731] px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 cursor-pointer"
              >
                {submitting
                  ? 'Salvando...'
                  : editingProduct
                    ? 'Salvar alterações do produto'
                    : 'Adicionar produto'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
