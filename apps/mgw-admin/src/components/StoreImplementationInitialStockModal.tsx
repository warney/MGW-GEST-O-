import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Boxes,
  Check,
  CheckCircle2,
  Copy,
  History,
  Info,
  Layers,
  Lock,
  Package,
  Plus,
  Power,
  Search,
  Settings2,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { SegmentIndicator } from './SegmentIndicator';
import { StatusIndicator } from './StatusIndicator';
import {
  applyStoreImplementationInitialStock,
  deleteStoreImplementationPackagingConversion,
  fetchStoreImplementationInitialStock,
  isPendingMigrationError,
  updateStoreImplementationProductStockConfig,
  revalueStoreImplementationProductCost,
  resetStoreImplementationProductStockCost,
  updateStoreImplementationStockStatus,
  upsertStoreImplementationPackagingConversion,
} from '../services/adminApi';
import { formatDateTimeBr } from '../services/rbac';
import { formatCurrencyBRL } from '../services/storeCatalog';
import { resolveStoreImplementationStatusLabel } from '../services/storeImplementation';
import {
  buildInitialStockConversionOptions,
  classifyAdminStockProductState,
  computeInitialStockKpis,
  convertInitialStockQuantity,
  createAdminStockIdempotencyKey,
  doesProductRequireAdjustmentMode,
  filterInitialStockProducts,
  formatSaleUnitLabel,
  formatStockQty,
  resolveStockMovementTypeLabel,
  resolveStockStatusMeta,
  validateInitialStockBatch,
  validateInitialStockEntry,
  validatePackagingConversionInput,
  validateStockStatusReviewUpdate,
  type AdminStockProductRecord,
  type InitialStockApplyItemInput,
  type InitialStockProductFilterState,
  type StoreImplementationInitialStockResponse,
} from '../services/storeInitialStock';

interface StoreImplementationInitialStockModalProps {
  implementationId: string;
  establishmentName: string;
  onClose: () => void;
  onStockChanged: (message?: string) => Promise<void> | void;
}

interface ProductDraftRow {
  quantity: string;
  optionKey: string;
  minStockQty: string;
  unitCost: string;
}

type StockTabKey = 'products' | 'movements';

export function StoreImplementationInitialStockModal({
  implementationId,
  establishmentName,
  onClose,
  onStockChanged,
}: StoreImplementationInitialStockModalProps) {
  const [loading, setLoading] = useState(true);
  const [pendingMigration, setPendingMigration] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [data, setData] = useState<StoreImplementationInitialStockResponse | null>(null);

  const [activeTab, setActiveTab] = useState<StockTabKey>('products');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [copiedTenantId, setCopiedTenantId] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [stockFilter, setStockFilter] = useState<InitialStockProductFilterState>('all');

  // Inline drafts per product ID for initial stock entry
  const [drafts, setDrafts] = useState<Record<string, ProductDraftRow>>({});

  // Controlled adjustment modal
  const [adjustProduct, setAdjustProduct] = useState<AdminStockProductRecord | null>(null);
  const [adjustQtyRaw, setAdjustQtyRaw] = useState('');
  const [adjustOptionKey, setAdjustOptionKey] = useState('base');
  const [adjustUnitCostRaw, setAdjustUnitCostRaw] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  // Product config + packaging modal
  const [configProduct, setConfigProduct] = useState<AdminStockProductRecord | null>(null);
  const [cfgTrackStock, setCfgTrackStock] = useState(true);
  const [cfgMinStockRaw, setCfgMinStockRaw] = useState('0');
  const [cfgAllowNegative, setCfgAllowNegative] = useState(false);
  const [cfgCostPriceRaw, setCfgCostPriceRaw] = useState('0');
  const [cfgRevalueExistingStock, setCfgRevalueExistingStock] = useState(false);
  const [pkgLabel, setPkgLabel] = useState('');
  const [pkgType, setPkgType] = useState('caixa');
  const [pkgFactorRaw, setPkgFactorRaw] = useState('');
  const [pkgSalePriceRaw, setPkgSalePriceRaw] = useState('');
  const [pkgIsDefaultPurchase, setPkgIsDefaultPurchase] = useState(true);

  // Pending review modal
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [costResetConfirmOpen, setCostResetConfirmOpen] = useState(false);
  const [reviewNoteDraft, setReviewNoteDraft] = useState('');

  const loadInitialStock = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setPendingMigration(false);
    try {
      const response = await fetchStoreImplementationInitialStock(implementationId);
      setData(response);
      setDrafts((prev) => {
        const next: Record<string, ProductDraftRow> = {};
        for (const prod of response.products) {
          const existing = prev[prod.id];
          const isConfigured = doesProductRequireAdjustmentMode(prod) || prod.balance !== null;
          if (existing && !isConfigured) {
            next[prod.id] = existing;
          } else if (!isConfigured) {
            next[prod.id] = {
              quantity: '',
              optionKey: 'base',
              minStockQty: String(prod.balance?.min_stock_qty ?? 0),
              unitCost: prod.cost_price > 0 ? String(prod.cost_price) : '',
            };
          }
        }
        return next;
      });
    } catch (err) {
      if (isPendingMigrationError(err)) {
        setPendingMigration(true);
      } else {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Não foi possível carregar o estoque inicial da loja.',
        );
      }
    } finally {
      setLoading(false);
    }
  }, [implementationId]);

  useEffect(() => {
    void loadInitialStock();
  }, [loadInitialStock]);

  const isTerminal =
    data?.implementation.status === 'completed' ||
    data?.implementation.status === 'cancelled';

  const isAdega = data?.identity.business_segment === 'adega';

  const kpis = useMemo(
    () => computeInitialStockKpis(data?.products ?? []),
    [data?.products],
  );

  const filteredProducts = useMemo(
    () =>
      filterInitialStockProducts(data?.products ?? [], {
        search,
        category: categoryFilter,
        stockFilter,
      }),
    [data?.products, search, categoryFilter, stockFilter],
  );

  const categoryChoices = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const c of data?.categories ?? []) {
      const trimmed = c.trim();
      if (!trimmed) continue;
      if (!seen.has(trimmed.toLowerCase())) {
        seen.add(trimmed.toLowerCase());
        list.push(trimmed);
      }
    }
    for (const p of data?.products ?? []) {
      const trimmed = p.category.trim();
      if (!trimmed) continue;
      if (!seen.has(trimmed.toLowerCase())) {
        seen.add(trimmed.toLowerCase());
        list.push(trimmed);
      }
    }
    return list;
  }, [data?.categories, data?.products]);

  const stockStatusMeta = resolveStockStatusMeta(
    data?.implementation.stock_status,
    data?.identity.business_segment,
  );

  const batchReadyItems = useMemo(() => {
    if (!data || !isAdega || isTerminal) return [];
    const prepared: InitialStockApplyItemInput[] = [];
    for (const product of data.products) {
      if (!product.track_stock || doesProductRequireAdjustmentMode(product)) continue;
      const draft = drafts[product.id];
      if (!draft || draft.quantity.trim() === '') continue;
      const qtyNum = Number(draft.quantity.replace(',', '.'));
      if (Number.isNaN(qtyNum)) continue;
      const options = buildInitialStockConversionOptions(product);
      const selectedOption =
        options.find((opt) => opt.key === draft.optionKey) ?? options[0];
      const minQtyNum =
        draft.minStockQty.trim() !== ''
          ? Number(draft.minStockQty.replace(',', '.'))
          : 0;
      const unitCostNum =
        draft.unitCost.trim() !== ''
          ? Number(draft.unitCost.replace(',', '.'))
          : null;

      prepared.push({
        product,
        mode: 'initial',
        quantity: qtyNum,
        option: selectedOption,
        min_stock_qty: Number.isFinite(minQtyNum) ? minQtyNum : 0,
        unit_cost: unitCostNum !== null && Number.isFinite(unitCostNum) ? unitCostNum : null,
        allow_negative_stock: product.balance?.allow_negative_stock ?? false,
        idempotency_key: createAdminStockIdempotencyKey(`init_${product.id.slice(0, 8)}`),
      });
    }
    return prepared;
  }, [data, drafts, isAdega, isTerminal]);

  const updateDraft = (productId: string, patch: Partial<ProductDraftRow>) => {
    setDrafts((prev) => {
      const base = prev[productId] ?? {
        quantity: '',
        optionKey: 'base',
        minStockQty: '0',
        unitCost: '',
      };
      return {
        ...prev,
        [productId]: { ...base, ...patch },
      };
    });
  };

  const handleCopyTenantId = async () => {
    const tid = data?.identity.tenant_id;
    if (!tid) return;
    try {
      await navigator.clipboard.writeText(tid);
      setCopiedTenantId(true);
      setTimeout(() => setCopiedTenantId(false), 1800);
    } catch {
      // ignore clipboard unavailability
    }
  };

  const handleApplySingleInitial = async (product: AdminStockProductRecord) => {
    if (!data || isTerminal) return;
    setActionError(null);
    setFeedback(null);

    const draft = drafts[product.id];
    const qtyRaw = (draft?.quantity ?? '').trim();
    if (qtyRaw === '') {
      setActionError(`Informe a quantidade inicial para "${product.name}".`);
      return;
    }

    const qtyNum = Number(qtyRaw.replace(',', '.'));
    const options = buildInitialStockConversionOptions(product);
    const option = options.find((o) => o.key === draft?.optionKey) ?? options[0];
    const minStockNum =
      draft?.minStockQty.trim() !== ''
        ? Number(draft.minStockQty.replace(',', '.'))
        : 0;
    const unitCostNum =
      draft?.unitCost.trim() !== ''
        ? Number(draft.unitCost.replace(',', '.'))
        : null;

    const validation = validateInitialStockEntry({
      product,
      mode: 'initial',
      quantity: qtyNum,
      option,
      min_stock_qty: Number.isFinite(minStockNum) ? minStockNum : 0,
      unit_cost: unitCostNum !== null && Number.isFinite(unitCostNum) ? unitCostNum : null,
      allow_negative_stock: product.balance?.allow_negative_stock ?? false,
      idempotency_key: createAdminStockIdempotencyKey(`init_${product.id.slice(0, 8)}`),
    });

    if (!validation.valid || !validation.payload) {
      setActionError(validation.errors[0] ?? 'Dados inválidos para lançamento inicial.');
      return;
    }

    setBusyKey(`apply:${product.id}`);
    try {
      await applyStoreImplementationInitialStock(implementationId, [validation.payload]);
      await loadInitialStock();
      const msg = `Estoque inicial de "${product.name}" registrado (${formatStockQty(validation.baseQuantity)} ${product.sale_unit}).`;
      setFeedback(msg);
      await onStockChanged(msg);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Erro ao aplicar estoque inicial do produto.',
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleApplyBatch = async () => {
    if (!data || isTerminal) return;
    setActionError(null);
    setFeedback(null);

    const check = validateInitialStockBatch(data.identity.business_segment, batchReadyItems);
    if (!check.valid) {
      setActionError(check.errors[0] ?? 'Revise as quantidades preenchidas no lote.');
      return;
    }

    setBusyKey('batch');
    try {
      const res = await applyStoreImplementationInitialStock(implementationId, check.entries);
      await loadInitialStock();
      const msg = `Estoque inicial aplicado em lote para ${res.appliedCount} produto(s).`;
      setFeedback(msg);
      await onStockChanged(msg);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Erro ao aplicar lote de estoque inicial.',
      );
    } finally {
      setBusyKey(null);
    }
  };

  const openAdjustModal = (product: AdminStockProductRecord) => {
    setActionError(null);
    setAdjustProduct(product);
    setAdjustQtyRaw(String(product.balance?.available_qty ?? 0));
    setAdjustOptionKey('base');
    const currentCost = product.balance?.average_unit_cost || product.cost_price || 0;
    setAdjustUnitCostRaw(currentCost > 0 ? String(currentCost) : '');
    setAdjustReason('');
  };

  const handleConfirmAdjustment = async (e: FormEvent) => {
    e.preventDefault();
    if (!adjustProduct || isTerminal) return;
    setActionError(null);

    const qtyNum = Number(adjustQtyRaw.replace(',', '.'));
    const options = buildInitialStockConversionOptions(adjustProduct);
    const option = options.find((o) => o.key === adjustOptionKey) ?? options[0];
    const unitCostNum =
      adjustUnitCostRaw.trim() !== ''
        ? Number(adjustUnitCostRaw.replace(',', '.'))
        : null;

    const validation = validateInitialStockEntry({
      product: adjustProduct,
      mode: 'adjustment',
      quantity: qtyNum,
      option,
      unit_cost: unitCostNum !== null && Number.isFinite(unitCostNum) ? unitCostNum : null,
      reason: adjustReason,
      idempotency_key: createAdminStockIdempotencyKey(`adj_${adjustProduct.id.slice(0, 8)}`),
    });

    if (!validation.valid || !validation.payload) {
      setActionError(validation.errors[0] ?? 'Revise os dados do ajuste.');
      return;
    }

    setBusyKey('adjust');
    try {
      await applyStoreImplementationInitialStock(implementationId, [validation.payload]);
      const targetName = adjustProduct.name;
      const targetUnit = adjustProduct.sale_unit;
      setAdjustProduct(null);
      await loadInitialStock();
      const msg = `Ajuste controlado registrado para "${targetName}" (novo saldo: ${formatStockQty(validation.baseQuantity)} ${targetUnit}).`;
      setFeedback(msg);
      await onStockChanged(msg);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao registrar ajuste de estoque.');
    } finally {
      setBusyKey(null);
    }
  };

  const openConfigModal = (product: AdminStockProductRecord) => {
    setActionError(null);
    setConfigProduct(product);
    setCfgTrackStock(Boolean(product.track_stock));
    setCfgMinStockRaw(String(product.balance?.min_stock_qty ?? 0));
    setCfgAllowNegative(Boolean(product.balance?.allow_negative_stock));
    setCfgCostPriceRaw(String(product.cost_price ?? 0));
    setCfgRevalueExistingStock(false);
    setPkgLabel('');
    setPkgType('caixa');
    setPkgFactorRaw('');
    setPkgSalePriceRaw('');
    setPkgIsDefaultPurchase(true);
  };

  const handleResetProductCost = async () => {
    if (!configProduct || isTerminal) return;
    setActionError(null);
    setBusyKey('cost-reset');
    try {
      await resetStoreImplementationProductStockCost(
        implementationId,
        configProduct.id,
        'Zeragem manual do custo acumulado solicitada no painel Admin.',
      );
      await loadInitialStock();
      const msg = `Custo do estoque de "${configProduct.name}" zerado; quantidade preservada.`;
      setFeedback(msg);
      await onStockChanged(msg);
      setConfigProduct(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao zerar custo do produto.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveProductConfig = async (e: FormEvent) => {
    e.preventDefault();
    if (!configProduct || isTerminal) return;
    setActionError(null);

    const minStock = Number(cfgMinStockRaw.replace(',', '.'));
    const costPrice = Number(cfgCostPriceRaw.replace(',', '.'));
    if (!Number.isFinite(minStock) || minStock < 0 || minStock > 1_000_000) {
      setActionError('Informe um estoque mínimo válido (0 a 1.000.000).');
      return;
    }
    if (!Number.isFinite(costPrice) || costPrice < 0 || costPrice > 100_000) {
      setActionError('Informe um custo de aquisição válido (R$ 0,00 a R$ 100.000,00).');
      return;
    }

    setBusyKey('config-save');
    try {
      await updateStoreImplementationProductStockConfig(implementationId, {
        product_id: configProduct.id,
        track_stock: cfgTrackStock,
        min_stock_qty: Math.round(minStock * 1000) / 1000,
        allow_negative_stock: cfgAllowNegative,
        cost_price: Math.round(costPrice * 100) / 100,
      });
      if (cfgTrackStock && cfgRevalueExistingStock) {
        await revalueStoreImplementationProductCost(
          implementationId,
          configProduct.id,
          'Reavaliacao solicitada no painel Admin pelo custo de aquisicao cadastrado.',
        );
      }
      await loadInitialStock();
      setConfigProduct(null);
      const msg = `Configuração de estoque de "${configProduct.name}" atualizada.`;
      setFeedback(msg);
      await onStockChanged(msg);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Erro ao salvar configuração de estoque.',
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddPackagingConversion = async (e: FormEvent) => {
    e.preventDefault();
    if (!data || !configProduct || isTerminal) return;
    setActionError(null);

    const factor = Number(pkgFactorRaw.replace(',', '.'));
    const salePrice =
      pkgSalePriceRaw.trim() !== '' ? Number(pkgSalePriceRaw.replace(',', '.')) : null;

    const validation = validatePackagingConversionInput(data.identity.business_segment, {
      product_id: configProduct.id,
      package_label: pkgLabel,
      package_type: pkgType,
      factor_to_base: factor,
      sale_price: salePrice,
      is_default_purchase: pkgIsDefaultPurchase,
    });

    if (!validation.valid || !validation.payload) {
      setActionError(validation.errors[0] ?? 'Dados inválidos de embalagem.');
      return;
    }

    setBusyKey('pkg-add');
    try {
      await upsertStoreImplementationPackagingConversion(
        implementationId,
        validation.payload,
      );
      setPkgLabel('');
      setPkgFactorRaw('');
      setPkgSalePriceRaw('');
      const refreshed = await fetchStoreImplementationInitialStock(implementationId);
      setData(refreshed);
      const updatedProd = refreshed.products.find((p) => p.id === configProduct.id) ?? null;
      if (updatedProd) setConfigProduct(updatedProd);
      setFeedback(`Conversão "${validation.payload.package_label}" adicionada.`);
      await onStockChanged();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Erro ao salvar conversão de embalagem.',
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteConversion = async (conversionId: string) => {
    if (!configProduct || isTerminal) return;
    setActionError(null);
    setBusyKey(`pkg-del:${conversionId}`);
    try {
      await deleteStoreImplementationPackagingConversion(implementationId, conversionId);
      const refreshed = await fetchStoreImplementationInitialStock(implementationId);
      setData(refreshed);
      const updatedProd = refreshed.products.find((p) => p.id === configProduct.id) ?? null;
      if (updatedProd) setConfigProduct(updatedProd);
      setFeedback('Conversão de embalagem removida.');
      await onStockChanged();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Erro ao remover conversão de embalagem.',
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleLanchoneteActive = async (product: AdminStockProductRecord) => {
    if (isTerminal) return;
    setActionError(null);
    setBusyKey(`toggle:${product.id}`);
    try {
      await updateStoreImplementationProductStockConfig(implementationId, {
        product_id: product.id,
        active: !product.active,
      });
      await loadInitialStock();
      const msg = `"${product.name}" marcado como ${!product.active ? 'Disponível' : 'Pausado'} no cardápio.`;
      setFeedback(msg);
      await onStockChanged(msg);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Erro ao atualizar disponibilidade do item.',
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleMarkConfigured = async () => {
    if (!data || isTerminal) return;
    setActionError(null);
    const check = validateStockStatusReviewUpdate(
      'configured',
      '',
      data.identity.business_segment,
      kpis,
    );
    if (!check.valid) {
      setActionError(check.errors[0] ?? 'Ainda há itens pendentes.');
      return;
    }

    setBusyKey('status-configured');
    try {
      await updateStoreImplementationStockStatus(implementationId, 'configured', '');
      await loadInitialStock();
      const msg = isAdega
        ? 'Estoque inicial da Adega confirmado como configurado.'
        : 'Disponibilidade da Lanchonete confirmada com sucesso.';
      setFeedback(msg);
      await onStockChanged(msg);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Erro ao confirmar status do estoque.',
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmPendingReview = async (e: FormEvent) => {
    e.preventDefault();
    if (!data || isTerminal) return;
    setActionError(null);
    const check = validateStockStatusReviewUpdate(
      'pending_review',
      reviewNoteDraft,
      data.identity.business_segment,
      kpis,
    );
    if (!check.valid) {
      setActionError(check.errors[0] ?? 'Informe o motivo da pendência.');
      return;
    }

    setBusyKey('status-review');
    try {
      await updateStoreImplementationStockStatus(
        implementationId,
        'pending_review',
        reviewNoteDraft.trim(),
      );
      setReviewModalOpen(false);
      await loadInitialStock();
      const msg = 'Pendência de estoque registrada na implantação.';
      setFeedback(msg);
      await onStockChanged(msg);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Erro ao registrar pendência de estoque.',
      );
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="impl-initial-stock-modal-title"
      data-testid="initial-stock-modal"
    >
      <div className="w-full max-w-6xl rounded-xl border border-slate-200 bg-white overflow-hidden my-auto shadow-xl">
        {/* Header */}
        <div className="bg-slate-50/90 px-5 py-4 flex items-start justify-between gap-4 border-b border-slate-200">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-600">
              <span>Etapa 05 · Estoque Inicial</span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              {data && (
                <>
                  <span>Slug: {data.identity.tenant_slug}</span>
                  <SegmentIndicator segment={data.identity.business_segment} />
                  <StatusIndicator
                    status={data.implementation.stock_status}
                    labelOverride={stockStatusMeta.label}
                    toneOverride={stockStatusMeta.tone}
                  />
                </>
              )}
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-amber-100 text-amber-800 shrink-0">
                <Boxes className="h-4 w-4" aria-hidden="true" />
              </span>
              <h2
                id="impl-initial-stock-modal-title"
                className="text-base sm:text-lg font-bold text-slate-900 truncate"
              >
                Estoque Inicial · {data?.identity.establishment_name || establishmentName}
              </h2>
            </div>

            {data && (
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
                <span className="font-mono inline-flex items-center gap-1">
                  Tenant: {data.identity.tenant_id.slice(0, 8)}…
                  <button
                    type="button"
                    onClick={() => void handleCopyTenantId()}
                    className="text-amber-700 hover:text-amber-900 inline-flex items-center gap-0.5 font-medium cursor-pointer"
                    aria-label="Copiar ID completo do estabelecimento"
                  >
                    {copiedTenantId ? (
                      <>
                        <Check className="h-3 w-3" />
                        <span>Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Copiar ID</span>
                      </>
                    )}
                  </button>
                </span>
                <span>
                  Solicitação:{' '}
                  <strong className="text-slate-900">
                    {resolveStoreImplementationStatusLabel(data.implementation.status)}
                  </strong>
                </span>
                {data.implementation.stock_updated_at && (
                  <span className="font-mono">
                    Atualizado: {formatDateTimeBr(data.implementation.stock_updated_at)}
                  </span>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer"
            aria-label="Fechar configuração de estoque inicial"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[84vh] overflow-y-auto">
          {pendingMigration && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
              <div className="space-y-1">
                <p className="font-semibold">
                  Migração da Etapa 05 ainda não aplicada no Supabase
                </p>
                <p className="leading-relaxed">
                  Aplique a migração{' '}
                  <code className="font-mono">
                    20261203120000_mgw_admin_store_implementations_stage5_initial_stock.sql
                  </code>{' '}
                  no projeto Supabase para habilitar os RPCs de configuração de estoque inicial.
                </p>
              </div>
            </div>
          )}

          {loadError && (
            <div className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {loadError}
              </span>
              <button
                type="button"
                onClick={() => void loadInitialStock()}
                className="rounded border border-rose-300 bg-white px-2.5 py-1 font-semibold hover:bg-rose-50 cursor-pointer"
              >
                Tentar novamente
              </button>
            </div>
          )}

          {actionError && (
            <div
              role="alert"
              className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 flex items-center justify-between gap-2"
            >
              <span className="inline-flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {actionError}
              </span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                className="text-rose-700 hover:text-rose-900 cursor-pointer"
                aria-label="Fechar alerta"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {feedback && (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                {feedback}
              </span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
                aria-label="Fechar confirmação"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {loading ? (
            <div className="space-y-3 py-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="h-20 rounded-xl bg-slate-100 animate-pulse" />
                <div className="h-20 rounded-xl bg-slate-100 animate-pulse" />
                <div className="h-20 rounded-xl bg-slate-100 animate-pulse" />
                <div className="h-20 rounded-xl bg-slate-100 animate-pulse" />
              </div>
              <div className="h-56 rounded-xl bg-slate-100 animate-pulse" />
            </div>
          ) : data ? (
            <>
              {isTerminal && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 flex items-center gap-2">
                  <Lock className="h-4 w-4 text-slate-500 shrink-0" />
                  <span>
                    Implantação encerrada ({resolveStoreImplementationStatusLabel(data.implementation.status)}). Visualização somente leitura do estoque.
                  </span>
                </div>
              )}

              {data.implementation.stock_status === 'pending_review' &&
                data.implementation.stock_review_note && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-700" />
                    <div>
                      <span className="font-semibold">Pendência de estoque registrada: </span>
                      <span>{data.implementation.stock_review_note}</span>
                    </div>
                  </div>
                )}

              {/* Segment Banner */}
              {isAdega ? (
                <div
                  data-testid="stock-segment-banner-adega"
                  className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-slate-800 flex items-start gap-2.5"
                >
                  <Info className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-semibold text-slate-900">
                      Adega · Estoque oficial integrado (<code className="font-mono">inventory_balances</code> +{' '}
                      <code className="font-mono">inventory_movements</code>)
                    </p>
                    <p className="text-slate-600 leading-relaxed">
                      Cada lançamento inicial grava saldo real e histórico imutável do produto. Produtos que já possuem saldo inicial exigem <strong>Ajuste controlado com justificativa</strong> — nunca há duplicidade acidental nem geração de despesa artificial.
                    </p>
                  </div>
                </div>
              ) : (
                <div
                  data-testid="stock-segment-banner-lanchonete"
                  className="rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-xs text-slate-800 flex items-start gap-2.5"
                >
                  <Info className="h-4 w-4 text-sky-700 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-semibold text-slate-900">
                      Lanchonete · Controle por disponibilidade do cardápio (sem módulo de saldo)
                    </p>
                    <p className="text-slate-600 leading-relaxed">
                      Por arquitetura do MGW Gestão, estabelecimentos do segmento Lanchonete não utilizam controle quantitativo de estoque nem movimentações de saldo. Utilize esta etapa para revisar quais itens ficarão disponíveis ou pausados no cardápio.
                    </p>
                  </div>
                </div>
              )}

              {/* Tabs (Adega includes immutable movement history) */}
              {isAdega && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="stock-tab-products"
                      onClick={() => setActiveTab('products')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                        activeTab === 'products'
                          ? 'bg-[#202733] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      <Package className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Produtos e Saldos ({data.products.length})</span>
                    </button>
                    <button
                      type="button"
                      data-testid="stock-tab-movements"
                      onClick={() => setActiveTab('movements')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                        activeTab === 'movements'
                          ? 'bg-[#202733] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      <History className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Movimentações ({data.recentMovements.length})</span>
                    </button>
                  </div>

                  {!isTerminal && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="open-stock-review-btn"
                        onClick={() => {
                          setReviewNoteDraft(data.implementation.stock_review_note || '');
                          setReviewModalOpen(true);
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        Registrar pendência
                      </button>
                      <button
                        type="button"
                        data-testid="confirm-stock-configured-btn"
                        disabled={busyKey === 'status-configured' || kpis.pendingTrackedProducts > 0}
                        onClick={() => void handleMarkConfigured()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Confirmar estoque configurado</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Tab 1: Products */}
              {(activeTab === 'products' || !isAdega) && (
                <div className="space-y-4">
                  {/* KPIs */}
                  {isAdega ? (
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                        <p className="text-slate-500">Configurados (Adega)</p>
                        <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                          {kpis.configuredTrackedProducts}{' '}
                          <span className="text-xs font-normal text-slate-500">
                            / {kpis.trackedProducts} controlados
                          </span>
                        </p>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                        <p className="text-slate-500">Sem saldo inicial</p>
                        <p className="mt-1 text-lg font-bold text-amber-700 tabular-nums">
                          {kpis.pendingTrackedProducts}
                        </p>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                        <p className="text-slate-500">Baixo / Zerado</p>
                        <p className="mt-1 text-lg font-bold text-rose-700 tabular-nums">
                          {kpis.lowStockProducts + kpis.outOfStockProducts}
                        </p>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                        <p className="text-slate-500">Custo em estoque</p>
                        <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                          {formatCurrencyBRL(kpis.totalEstimatedCostValue)}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="grid grid-cols-3 gap-3 text-xs flex-1 min-w-[280px]">
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                          <p className="text-slate-500">Produtos no cardápio</p>
                          <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                            {kpis.totalProducts}
                          </p>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                          <p className="text-slate-500">Disponíveis</p>
                          <p className="mt-1 text-lg font-bold text-emerald-700 tabular-nums">
                            {kpis.activeMenuProducts}
                          </p>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                          <p className="text-slate-500">Pausados</p>
                          <p className="mt-1 text-lg font-bold text-slate-600 tabular-nums">
                            {kpis.pausedMenuProducts}
                          </p>
                        </div>
                      </div>

                      {!isTerminal && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            data-testid="open-stock-review-btn"
                            onClick={() => {
                              setReviewNoteDraft(data.implementation.stock_review_note || '');
                              setReviewModalOpen(true);
                            }}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            Registrar pendência
                          </button>
                          <button
                            type="button"
                            data-testid="confirm-stock-configured-btn"
                            disabled={busyKey === 'status-configured'}
                            onClick={() => void handleMarkConfigured()}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#F5B731] px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 cursor-pointer"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Confirmar disponibilidade conferida</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Filter Bar */}
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
                    <div className="md:col-span-2 relative">
                      <Search
                        className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Buscar por nome, categoria, marca ou código de barras..."
                        aria-label="Buscar produtos para configurar estoque"
                        className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-2 text-xs text-slate-900"
                      />
                    </div>

                    <select
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value)}
                      aria-label="Filtrar por categoria"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                    >
                      <option value="all">Todas as categorias</option>
                      {categoryChoices.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>

                    {isAdega ? (
                      <select
                        value={stockFilter}
                        onChange={(e) =>
                          setStockFilter(e.target.value as InitialStockProductFilterState)
                        }
                        aria-label="Filtrar por situação de estoque"
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                      >
                        <option value="all">Todos os status de estoque</option>
                        <option value="not_configured">Sem saldo inicial</option>
                        <option value="configured">Já configurados</option>
                        <option value="low_or_zero">Estoque baixo ou zerado</option>
                        <option value="untracked">Sem controle de estoque</option>
                        <option value="inactive">Pausados no cardápio</option>
                      </select>
                    ) : (
                      <select
                        value={stockFilter}
                        onChange={(e) =>
                          setStockFilter(e.target.value as InitialStockProductFilterState)
                        }
                        aria-label="Filtrar por disponibilidade"
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                      >
                        <option value="all">Todos os produtos</option>
                        <option value="inactive">Somente pausados</option>
                      </select>
                    )}
                  </div>

                  {/* Batch launch bar for Adega */}
                  {isAdega && batchReadyItems.length > 0 && !isTerminal && (
                    <div
                      data-testid="stock-batch-bar"
                      className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2 text-slate-900">
                        <Layers className="h-4 w-4 text-amber-700" aria-hidden="true" />
                        <span>
                          <strong>{batchReadyItems.length}</strong> produto(s) com quantidade inicial preenchida e pronta para gravação.
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setDrafts((prev) => {
                              const cleared: Record<string, ProductDraftRow> = {};
                              for (const [k, v] of Object.entries(prev)) {
                                cleared[k] = { ...v, quantity: '' };
                              }
                              return cleared;
                            })
                          }
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          Limpar quantidades
                        </button>
                        <button
                          type="button"
                          data-testid="stock-batch-submit-btn"
                          disabled={busyKey === 'batch'}
                          onClick={() => void handleApplyBatch()}
                          className="rounded-lg bg-[#F5B731] px-4 py-1.5 font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 cursor-pointer"
                        >
                          {busyKey === 'batch'
                            ? 'Lançando estoque...'
                            : `Lançar estoque inicial (${batchReadyItems.length})`}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Products Table / Empty State */}
                  {data.products.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-600 space-y-1">
                      <p className="font-semibold text-slate-800">
                        Nenhum produto cadastrado nesta loja ainda.
                      </p>
                      <p>
                        Cadastre os produtos na Etapa 04 (<strong>Produtos e Cardápio</strong>) antes de configurar o estoque inicial.
                      </p>
                    </div>
                  ) : filteredProducts.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-600">
                      Nenhum produto encontrado com os filtros aplicados.
                    </div>
                  ) : (
                    <div className="rounded-xl border border-slate-200 overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="py-2.5 px-3 font-semibold">Produto</th>
                            {isAdega ? (
                              <>
                                <th className="py-2.5 px-3 font-semibold">Saldo / Situação</th>
                                <th className="py-2.5 px-3 font-semibold">
                                  Lançamento Inicial / Ajuste
                                </th>
                                <th className="py-2.5 px-3 font-semibold text-right">
                                  Regras e Embalagens
                                </th>
                              </>
                            ) : (
                              <>
                                <th className="py-2.5 px-3 font-semibold">Preço de venda</th>
                                <th className="py-2.5 px-3 font-semibold">Disponibilidade</th>
                                <th className="py-2.5 px-3 font-semibold text-right">Ação</th>
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 bg-white">
                          {filteredProducts.map((product) => {
                            if (!isAdega) {
                              return (
                                <tr key={product.id} className="hover:bg-slate-50/70">
                                  <td className="py-3 px-3 align-top">
                                    <p className="font-semibold text-slate-900">{product.name}</p>
                                    <p className="text-[11px] text-slate-500">
                                      {product.category}
                                    </p>
                                  </td>
                                  <td className="py-3 px-3 align-top font-mono text-slate-800 tabular-nums">
                                    {formatCurrencyBRL(product.unit_price)}
                                  </td>
                                  <td className="py-3 px-3 align-top">
                                    <StatusIndicator
                                      status={product.active ? 'active' : 'paused'}
                                      labelOverride={product.active ? 'Disponível' : 'Pausado'}
                                      toneOverride={product.active ? 'success' : 'neutral'}
                                    />
                                  </td>
                                  <td className="py-3 px-3 align-top text-right">
                                    {!isTerminal && (
                                      <button
                                        type="button"
                                        disabled={busyKey === `toggle:${product.id}`}
                                        onClick={() => void handleToggleLanchoneteActive(product)}
                                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                                      >
                                        <Power className="h-3 w-3" aria-hidden="true" />
                                        <span>{product.active ? 'Pausar item' : 'Ativar item'}</span>
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            }

                            const state = classifyAdminStockProductState(product);
                            const requiresAdjustment = doesProductRequireAdjustmentMode(product);
                            const options = buildInitialStockConversionOptions(product);
                            const draft = drafts[product.id] ?? {
                              quantity: '',
                              optionKey: options[0]?.key ?? 'base',
                              minStockQty: String(product.balance?.min_stock_qty ?? 0),
                              unitCost: product.cost_price > 0 ? String(product.cost_price) : '',
                            };
                            const selectedOpt =
                              options.find((o) => o.key === draft.optionKey) ?? options[0];
                            const draftQtyNum = Number(draft.quantity.replace(',', '.'));
                            const previewBase =
                              draft.quantity.trim() !== '' &&
                              Number.isFinite(draftQtyNum) &&
                              draftQtyNum >= 0
                                ? convertInitialStockQuantity(draftQtyNum, selectedOpt.factor)
                                : null;

                            return (
                              <tr
                                key={product.id}
                                data-testid={`stock-row-${product.id}`}
                                className="hover:bg-slate-50/70"
                              >
                                <td className="py-3 px-3 align-top max-w-[230px]">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <p className="font-semibold text-slate-900">{product.name}</p>
                                    {!product.active && (
                                      <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                                        Inativo
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-slate-500 mt-0.5">
                                    {product.category}
                                    {product.brand ? ` · ${product.brand}` : ''}
                                  </p>
                                  <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                                    Base: {formatSaleUnitLabel(product.sale_unit)} · Custo:{' '}
                                    {formatCurrencyBRL(
                                      product.balance?.average_unit_cost || product.cost_price || 0,
                                    )}
                                  </p>
                                  {product.conversions.length > 0 && (
                                    <p className="text-[10px] text-amber-800 mt-1">
                                      {product.conversions.length} embalagem(ns) configurada(s)
                                    </p>
                                  )}
                                </td>

                                <td className="py-3 px-3 align-top whitespace-nowrap">
                                  {state === 'untracked' ? (
                                    <div className="space-y-1">
                                      <StatusIndicator
                                        status="untracked"
                                        labelOverride="Não controla estoque"
                                        toneOverride="neutral"
                                      />
                                      <p className="text-[11px] text-slate-500">
                                        Vende sem baixa de saldo
                                      </p>
                                    </div>
                                  ) : state === 'not_configured' ? (
                                    <div className="space-y-1">
                                      <StatusIndicator
                                        status="not_configured"
                                        labelOverride="Sem saldo inicial"
                                        toneOverride="warning"
                                      />
                                      <p className="text-[11px] text-slate-500">
                                        Aguardando lançamento
                                      </p>
                                    </div>
                                  ) : (
                                    <div className="space-y-1">
                                      <div className="flex items-center gap-1.5">
                                        <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                                          {formatStockQty(product.balance?.available_qty ?? 0)}{' '}
                                          {product.sale_unit}
                                        </span>
                                        <StatusIndicator
                                          status={state}
                                          labelOverride={
                                            state === 'out_of_stock'
                                              ? 'Zerado'
                                              : state === 'low_stock'
                                                ? 'Baixo'
                                                : 'Configurado'
                                          }
                                          toneOverride={
                                            state === 'out_of_stock'
                                              ? 'danger'
                                              : state === 'low_stock'
                                                ? 'warning'
                                                : 'success'
                                          }
                                        />
                                      </div>
                                      <p className="text-[11px] text-slate-500 font-mono">
                                        Mín: {formatStockQty(product.balance?.min_stock_qty ?? 0)}
                                        {product.balance?.allow_negative_stock
                                          ? ' · Negativo liberado'
                                          : ''}
                                      </p>
                                      {product.has_initial_stock_movement && (
                                        <p className="text-[10px] text-emerald-700 font-medium">
                                          Estoque inicial já registrado
                                        </p>
                                      )}
                                    </div>
                                  )}
                                </td>

                                <td className="py-3 px-3 align-top">
                                  {!product.track_stock ? (
                                    <span className="text-[11px] text-slate-500">
                                      Ative o controle de estoque em "Configurar" para informar saldo.
                                    </span>
                                  ) : requiresAdjustment ? (
                                    <div className="flex flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={isTerminal}
                                        data-testid={`adjust-stock-btn-${product.id}`}
                                        onClick={() => openAdjustModal(product)}
                                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                                      >
                                        <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                                        <span>Ajuste controlado</span>
                                      </button>
                                      <span className="text-[11px] text-slate-500">
                                        Exige justificativa
                                      </span>
                                    </div>
                                  ) : isTerminal ? (
                                    <span className="text-[11px] text-slate-500">Somente leitura</span>
                                  ) : (
                                    <div className="space-y-1.5">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <input
                                          type="number"
                                          min="0"
                                          step="0.001"
                                          value={draft.quantity}
                                          onChange={(e) =>
                                            updateDraft(product.id, { quantity: e.target.value })
                                          }
                                          placeholder="Qtd"
                                          aria-label={`Quantidade inicial de ${product.name}`}
                                          data-testid={`initial-qty-input-${product.id}`}
                                          className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 tabular-nums"
                                        />

                                        <select
                                          value={draft.optionKey}
                                          onChange={(e) =>
                                            updateDraft(product.id, { optionKey: e.target.value })
                                          }
                                          aria-label={`Unidade ou embalagem de ${product.name}`}
                                          data-testid={`initial-unit-select-${product.id}`}
                                          className="max-w-[170px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                                        >
                                          {options.map((opt) => (
                                            <option key={opt.key} value={opt.key}>
                                              {opt.label}
                                            </option>
                                          ))}
                                        </select>

                                        <input
                                          type="number"
                                          min="0"
                                          step="0.001"
                                          value={draft.minStockQty}
                                          onChange={(e) =>
                                            updateDraft(product.id, { minStockQty: e.target.value })
                                          }
                                          placeholder="Mín"
                                          title="Estoque mínimo de alerta"
                                          aria-label={`Estoque mínimo de ${product.name}`}
                                          className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 tabular-nums"
                                        />

                                        <input
                                          type="number"
                                          min="0"
                                          step="0.01"
                                          value={draft.unitCost}
                                          onChange={(e) =>
                                            updateDraft(product.id, { unitCost: e.target.value })
                                          }
                                          placeholder="Custo R$"
                                          title="Custo unitário base (opcional)"
                                          aria-label={`Custo unitário de ${product.name}`}
                                          className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 tabular-nums"
                                        />

                                        <button
                                          type="button"
                                          disabled={
                                            busyKey === `apply:${product.id}` ||
                                            draft.quantity.trim() === ''
                                          }
                                          onClick={() => void handleApplySingleInitial(product)}
                                          data-testid={`apply-single-stock-${product.id}`}
                                          className="rounded-lg bg-[#F5B731] px-2.5 py-1 text-[11px] font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-40 cursor-pointer"
                                        >
                                          {busyKey === `apply:${product.id}` ? 'Salvando...' : 'Lançar'}
                                        </button>
                                      </div>

                                      {previewBase !== null && (
                                        <p className="text-[11px] font-mono text-slate-600">
                                          Equivale a{' '}
                                          <strong className="text-slate-900">
                                            {formatStockQty(previewBase)} {product.sale_unit}
                                          </strong>{' '}
                                          no saldo base
                                        </p>
                                      )}
                                    </div>
                                  )}
                                </td>

                                <td className="py-3 px-3 align-top text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    disabled={isTerminal}
                                    data-testid={`config-stock-btn-${product.id}`}
                                    onClick={() => openConfigModal(product)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                                  >
                                    <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Configurar / Embalagens</span>
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Tab 2: Recent Inventory Movements (Adega only) */}
              {isAdega && activeTab === 'movements' && (
                <div className="space-y-3">
                  {data.recentMovements.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-8 text-center text-xs text-slate-600">
                      Nenhuma movimentação de estoque registrada ainda para este estabelecimento.
                    </div>
                  ) : (
                    <div className="rounded-xl border border-slate-200 overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="py-2.5 px-3 font-semibold">Data/Hora</th>
                            <th className="py-2.5 px-3 font-semibold">Produto</th>
                            <th className="py-2.5 px-3 font-semibold">Tipo</th>
                            <th className="py-2.5 px-3 font-semibold">Entrada / Conversão</th>
                            <th className="py-2.5 px-3 font-semibold">Saldo</th>
                            <th className="py-2.5 px-3 font-semibold">Motivo / Responsável</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 bg-white">
                          {data.recentMovements.map((mov) => (
                            <tr key={mov.id} className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap tabular-nums">
                                {formatDateTimeBr(mov.created_at)}
                              </td>
                              <td className="py-2.5 px-3 font-semibold text-slate-900">
                                {mov.product_name || 'Produto'}
                              </td>
                              <td className="py-2.5 px-3">
                                <StatusIndicator
                                  status={mov.movement_type}
                                  labelOverride={resolveStockMovementTypeLabel(mov.movement_type)}
                                  toneOverride={mov.direction === 'in' ? 'success' : 'warning'}
                                />
                              </td>
                              <td className="py-2.5 px-3 font-mono text-[11px] text-slate-800 whitespace-nowrap tabular-nums">
                                {mov.direction === 'in' ? '+' : '-'}
                                {formatStockQty(mov.input_quantity)} {mov.input_unit}
                                {mov.conversion_factor_used !== 1
                                  ? ` (x${formatStockQty(mov.conversion_factor_used)} = ${formatStockQty(mov.base_quantity)} ${mov.sale_unit})`
                                  : ''}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-[11px] text-slate-800 whitespace-nowrap tabular-nums">
                                {formatStockQty(mov.previous_balance)} →{' '}
                                <strong>{formatStockQty(mov.new_balance)}</strong> {mov.sale_unit}
                              </td>
                              <td className="py-2.5 px-3 text-[11px] text-slate-600">
                                <p className="text-slate-800">{mov.reason || '—'}</p>
                                <p className="font-mono text-[10px] text-slate-500">
                                  {mov.actor_email || 'Sistema'}
                                </p>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : null}

          <div className="flex justify-end pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Fechar estoque inicial
            </button>
          </div>
        </div>
      </div>

      {/* Sub-modal: Controlled Adjustment */}
      {adjustProduct && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="adjust-stock-modal-title"
          data-testid="adjust-stock-modal"
        >
          <form
            onSubmit={handleConfirmAdjustment}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 id="adjust-stock-modal-title" className="text-sm font-semibold text-slate-900">
                  Ajuste Controlado de Estoque
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {adjustProduct.name} · Saldo atual:{' '}
                  <strong className="font-mono text-slate-800">
                    {formatStockQty(adjustProduct.balance?.available_qty ?? 0)}{' '}
                    {adjustProduct.sale_unit}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustProduct(null)}
                className="rounded p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                aria-label="Cancelar ajuste"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900">
              Este produto já possui estoque inicial ou movimentações. A alteração não apaga o histórico: será registrada uma movimentação auditada de ajuste (<code className="font-mono">adjustment_in</code> ou{' '}
              <code className="font-mono">adjustment_out</code>).
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label
                  htmlFor="adjust-target-qty"
                  className="block font-medium text-slate-700 mb-1"
                >
                  Novo saldo final desejado *
                </label>
                <input
                  id="adjust-target-qty"
                  type="number"
                  step="0.001"
                  min="0"
                  required
                  value={adjustQtyRaw}
                  onChange={(e) => setAdjustQtyRaw(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums"
                />
              </div>

              <div>
                <label
                  htmlFor="adjust-unit-select"
                  className="block font-medium text-slate-700 mb-1"
                >
                  Unidade informada
                </label>
                <select
                  id="adjust-unit-select"
                  value={adjustOptionKey}
                  onChange={(e) => setAdjustOptionKey(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {buildInitialStockConversionOptions(adjustProduct).map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {(() => {
              const opts = buildInitialStockConversionOptions(adjustProduct);
              const opt = opts.find((o) => o.key === adjustOptionKey) ?? opts[0];
              const targetNum = Number(adjustQtyRaw.replace(',', '.'));
              const prevBase = Number(adjustProduct.balance?.available_qty ?? 0);
              if (!Number.isFinite(targetNum) || targetNum < 0) return null;
              const newBase = convertInitialStockQuantity(targetNum, opt.factor);
              const delta = Math.round((newBase - prevBase) * 1000) / 1000;
              return (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-mono text-slate-700">
                  Novo saldo base: <strong>{formatStockQty(newBase)} {adjustProduct.sale_unit}</strong>{' '}
                  · Diferença:{' '}
                  <strong className={delta > 0 ? 'text-emerald-700' : delta < 0 ? 'text-rose-700' : ''}>
                    {delta > 0 ? `+${formatStockQty(delta)}` : formatStockQty(delta)}
                  </strong>
                </div>
              );
            })()}

            <div className="text-xs">
              <label
                htmlFor="adjust-unit-cost"
                className="block font-medium text-slate-700 mb-1"
              >
                Custo unitário base (opcional, R$)
              </label>
              <input
                id="adjust-unit-cost"
                type="number"
                step="0.01"
                min="0"
                value={adjustUnitCostRaw}
                onChange={(e) => setAdjustUnitCostRaw(e.target.value)}
                placeholder="Mantém custo médio atual"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums"
              />
            </div>

            <div className="text-xs">
              <label
                htmlFor="adjust-reason-input"
                className="block font-medium text-slate-700 mb-1"
              >
                Justificativa obrigatória do ajuste *
              </label>
              <textarea
                id="adjust-reason-input"
                rows={2}
                required
                minLength={5}
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="Ex: Recontagem física informada pelo cliente antes da entrega da loja"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setAdjustProduct(null)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busyKey === 'adjust'}
                data-testid="confirm-adjust-stock-btn"
                className="rounded-lg bg-[#F5B731] px-4 py-1.5 text-xs font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 cursor-pointer"
              >
                {busyKey === 'adjust' ? 'Aplicando ajuste...' : 'Confirmar ajuste controlado'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Sub-modal: Product Stock Rules & Packaging Conversions */}
      {configProduct && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="config-stock-modal-title"
          data-testid="config-stock-modal"
        >
          <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-5 space-y-5 shadow-2xl my-auto">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 id="config-stock-modal-title" className="text-sm font-semibold text-slate-900">
                  Regras de Estoque e Embalagens · {configProduct.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Unidade base de venda: <strong className="font-mono">{configProduct.sale_unit}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfigProduct(null)}
                className="rounded p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                aria-label="Fechar configuração do produto"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProductConfig} className="space-y-3 text-xs">
              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cfgTrackStock}
                  onChange={(e) => setCfgTrackStock(e.target.checked)}
                  data-testid="cfg-track-stock-checkbox"
                  className="mt-0.5"
                />
                <span>
                  <strong className="block text-slate-900">
                    Controlar estoque deste produto (<code className="font-mono">track_stock</code>)
                  </strong>
                  <span className="text-slate-600">
                    Desmarque para itens sem controle quantitativo (ex.: gelo avulso, serviços ou cortesias). Eles continuarão disponíveis para venda normalmente.
                  </span>
                </span>
              </label>

              {cfgTrackStock && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="cfg-min-stock"
                      className="block font-medium text-slate-700 mb-1"
                    >
                      Estoque mínimo de alerta
                    </label>
                    <input
                      id="cfg-min-stock"
                      type="number"
                      min="0"
                      step="0.001"
                      value={cfgMinStockRaw}
                      onChange={(e) => setCfgMinStockRaw(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cfg-cost-price"
                      className="block font-medium text-slate-700 mb-1"
                    >
                      Custo de aquisição (R$)
                    </label>
                    <input
                      id="cfg-cost-price"
                      type="number"
                      min="0"
                      step="0.01"
                      value={cfgCostPriceRaw}
                      onChange={(e) => setCfgCostPriceRaw(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 tabular-nums"
                    />
                  </div>
                  <label className="sm:col-span-2 flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgAllowNegative}
                      onChange={(e) => setCfgAllowNegative(e.target.checked)}
                    />
                    <span>Permitir saldo negativo nas vendas deste produto</span>
                  </label>
                  <label className="sm:col-span-2 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfgRevalueExistingStock}
                      onChange={(e) => setCfgRevalueExistingStock(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <strong className="block">Reavaliar o saldo atual pelo custo cadastrado</strong>
                      Atualiza o custo médio de todo o saldo disponível sem alterar quantidades ou movimentações históricas.
                    </span>
                  </label>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={Boolean(busyKey) || !cfgTrackStock}
                  onClick={() => setCostResetConfirmOpen(true)}
                  className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 cursor-pointer"
                  data-testid="reset-product-stock-cost-btn"
                >
                  {busyKey === 'cost-reset' ? 'Zerando custo...' : 'Zerar custo acumulado'}
                </button>
                <button
                  type="submit"
                  disabled={busyKey === 'config-save'}
                  data-testid="save-product-stock-config-btn"
                  className="rounded-lg bg-[#F5B731] px-4 py-1.5 font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 cursor-pointer"
                >
                  {busyKey === 'config-save' ? 'Salvando...' : 'Salvar regra do produto'}
                </button>
              </div>
            </form>

            {/* Packaging conversions section */}
            <div className="border-t border-slate-200 pt-4 space-y-3 text-xs">
              <div>
                <h4 className="font-semibold text-slate-900">
                  Conversões de Embalagem (<code className="font-mono">inventory_packaging_conversions</code>)
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Configure caixas, fardos ou carteiras vinculadas à unidade base ({configProduct.sale_unit}).
                </p>
              </div>

              {configProduct.conversions.length > 0 && (
                <ul className="space-y-1.5">
                  {configProduct.conversions.map((conv) => (
                    <li
                      key={conv.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
                    >
                      <div>
                        <span className="font-semibold text-slate-900">{conv.package_label}</span>
                        <span className="ml-2 font-mono text-[11px] text-slate-600">
                          1 = {formatStockQty(conv.factor_to_base)} {configProduct.sale_unit}
                        </span>
                        {conv.sale_price != null && (
                          <span className="ml-2 font-mono text-[11px] text-emerald-700">
                            Venda: {formatCurrencyBRL(conv.sale_price)}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={busyKey === `pkg-del:${conv.id}`}
                        onClick={() => void handleDeleteConversion(conv.id)}
                        className="rounded p-1 text-rose-600 hover:bg-rose-50 cursor-pointer"
                        aria-label={`Remover embalagem ${conv.package_label}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <form
                onSubmit={handleAddPackagingConversion}
                className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2.5"
              >
                <p className="font-semibold text-slate-800">Adicionar embalagem</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    value={pkgLabel}
                    onChange={(e) => setPkgLabel(e.target.value)}
                    placeholder="Ex: Fardo c/ 12"
                    aria-label="Nome da embalagem"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                  <select
                    value={pkgType}
                    onChange={(e) => setPkgType(e.target.value)}
                    aria-label="Tipo de embalagem"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    <option value="caixa">Caixa</option>
                    <option value="fardo">Fardo</option>
                    <option value="pacote">Pacote</option>
                    <option value="carteira">Carteira</option>
                    <option value="maco">Maço</option>
                  </select>
                  <input
                    type="number"
                    required
                    min="0.001"
                    step="0.001"
                    value={pkgFactorRaw}
                    onChange={(e) => setPkgFactorRaw(e.target.value)}
                    placeholder={`Qtd de ${configProduct.sale_unit}`}
                    aria-label="Fator para unidade base"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 tabular-nums"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={pkgSalePriceRaw}
                      onChange={(e) => setPkgSalePriceRaw(e.target.value)}
                      placeholder="Preço venda opcional (R$)"
                      aria-label="Preço de venda opcional da embalagem"
                      className="w-44 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 tabular-nums"
                    />
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pkgIsDefaultPurchase}
                        onChange={(e) => setPkgIsDefaultPurchase(e.target.checked)}
                      />
                      <span>Padrão de compra</span>
                    </label>
                  </div>
                  <button
                    type="submit"
                    disabled={busyKey === 'pkg-add'}
                    data-testid="add-packaging-conversion-btn"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{busyKey === 'pkg-add' ? 'Adicionando...' : 'Adicionar embalagem'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {costResetConfirmOpen && configProduct && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-stock-cost-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 space-y-3 shadow-2xl">
            <h3 id="reset-stock-cost-title" className="text-sm font-semibold text-slate-900">
              Zerar custo acumulado?
            </h3>
            <p className="text-xs text-slate-600">
              O custo de <strong>{configProduct.name}</strong> sera zerado. A quantidade atual permanece no estoque, mas o valor estimado deste produto passa a R$ 0,00. As proximas entradas voltarao a formar o custo medio.
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setCostResetConfirmOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => {
                  setCostResetConfirmOpen(false);
                  void handleResetProductCost();
                }}
                className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                Confirmar zeramento
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sub-modal: Register pending review */}
      {reviewModalOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="stock-review-modal-title"
        >
          <form
            onSubmit={handleConfirmPendingReview}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 space-y-3 shadow-2xl"
          >
            <h3 id="stock-review-modal-title" className="text-sm font-semibold text-slate-900">
              Registrar Pendência de Estoque
            </h3>
            <p className="text-xs text-slate-600">
              Informe o que precisa ser conferido com o cliente (ex.: contagem física de bebidas pendente).
            </p>
            <textarea
              rows={3}
              required
              minLength={3}
              value={reviewNoteDraft}
              onChange={(e) => setReviewNoteDraft(e.target.value)}
              placeholder="Descreva a pendência de conferência de estoque..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setReviewModalOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busyKey === 'status-review'}
                className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {busyKey === 'status-review' ? 'Salvando...' : 'Salvar pendência'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
