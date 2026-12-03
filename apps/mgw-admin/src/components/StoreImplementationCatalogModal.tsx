import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  FolderOpen,
  Layers,
  ListPlus,
  Lock,
  Package,
  Plus,
  Power,
  Search,
  Tag,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { SegmentIndicator } from './SegmentIndicator';
import { StatusIndicator } from './StatusIndicator';
import { ComboFormDrawer } from './catalog/ComboFormDrawer';
import { ProductFormDrawer } from './catalog/ProductFormDrawer';
import {
  deleteStoreImplementationAddonGroup,
  deleteStoreImplementationAddonOption,
  deleteStoreImplementationCategory,
  deleteStoreImplementationCombo,
  deleteStoreImplementationProduct,
  fetchStoreImplementationCatalog,
  isPendingMigrationError,
  reorderStoreImplementationCategories,
  upsertStoreImplementationAddonGroup,
  upsertStoreImplementationAddonOption,
  upsertStoreImplementationCategory,
  upsertStoreImplementationCombo,
  upsertStoreImplementationProduct,
} from '../services/adminApi';
import { deleteCatalogImageViaEdge } from '../services/catalogImageUpload';
import { formatDateTimeBr } from '../services/rbac';
import {
  computeCatalogKpis,
  computeProductFinancials,
  filterCatalogAddonGroups,
  filterCatalogCombos,
  filterCatalogProducts,
  formatCurrencyBRL,
  formatProductPackagingLabel,
  formatProductVolumeLabel,
  resolveCatalogStatusMeta,
  validateAddonGroupInput,
  validateAddonOptionInput,
  validateCategoryInput,
  validateUniversalCatalogProductInput,
  validateCatalogComboInput,
  type AdminCatalogAddonGroup,
  type AdminCatalogAddonOption,
  type AdminCatalogCategory,
  type AdminCatalogCombo,
  type AdminCatalogProduct,
  type StoreImplementationCatalogResponse,
  type UniversalCatalogProductPayload,
  type ValidatedCatalogComboPayload,
} from '../services/storeCatalog';
import { resolveStoreImplementationStatusLabel } from '../services/storeImplementation';

interface StoreImplementationCatalogModalProps {
  implementationId: string;
  establishmentName: string;
  onClose: () => void;
  onCatalogChanged: (message?: string) => Promise<void> | void;
}

type CatalogTabKey = 'products' | 'combos' | 'categories' | 'addons';

type PendingDeleteTarget =
  | { kind: 'category'; id: string; label: string }
  | { kind: 'product'; id: string; label: string }
  | { kind: 'combo'; id: string; label: string }
  | { kind: 'addon_group'; id: string; label: string }
  | { kind: 'addon_option'; id: string; label: string };

export function StoreImplementationCatalogModal({
  implementationId,
  establishmentName,
  onClose,
  onCatalogChanged,
}: StoreImplementationCatalogModalProps) {
  const [loading, setLoading] = useState(true);
  const [pendingMigration, setPendingMigration] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<StoreImplementationCatalogResponse | null>(null);

  const [activeTab, setActiveTab] = useState<CatalogTabKey>('products');
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDeleteTarget | null>(null);
  const [copiedTenantId, setCopiedTenantId] = useState(false);

  // Filters
  const [productSearch, setProductSearch] = useState('');
  const [productCategoryFilter, setProductCategoryFilter] = useState('all');
  const [productStatusFilter, setProductStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const [comboSearch, setComboSearch] = useState('');
  const [comboStatusFilter, setComboStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const [addonSearch, setAddonSearch] = useState('');

  // Drawers (Product & Combo)
  const [productDrawerOpen, setProductDrawerOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<AdminCatalogProduct | null>(null);

  const [comboDrawerOpen, setComboDrawerOpen] = useState(false);
  const [editingCombo, setEditingCombo] = useState<AdminCatalogCombo | null>(null);

  // Category inline form
  const [newCategoryName, setNewCategoryName] = useState('');
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [editingCategoryName, setEditingCategoryName] = useState('');
  const [editingCategoryActive, setEditingCategoryActive] = useState(true);

  // Addon Group inline form
  const [addonGroupFormOpen, setAddonGroupFormOpen] = useState(false);
  const [editingAddonGroupId, setEditingAddonGroupId] = useState<string | null>(null);
  const [addonGroupName, setAddonGroupName] = useState('');
  const [addonGroupRequired, setAddonGroupRequired] = useState(false);
  const [addonGroupMin, setAddonGroupMin] = useState('0');
  const [addonGroupMax, setAddonGroupMax] = useState('1');
  const [addonGroupActive, setAddonGroupActive] = useState(true);
  const [addonGroupLinkedProducts, setAddonGroupLinkedProducts] = useState<string[]>([]);

  // Per-group inline Addon Option creation/edit
  const [newOptionByGroup, setNewOptionByGroup] = useState<
    Record<string, { name: string; price: string }>
  >({});
  const [editingOption, setEditingOption] = useState<{
    id: string;
    groupId: string;
    name: string;
    price: string;
    active: boolean;
  } | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setPendingMigration(false);
    setLoadError(null);
    try {
      const data = await fetchStoreImplementationCatalog(implementationId);
      setCatalog(data);
    } catch (err) {
      if (isPendingMigrationError(err)) {
        setPendingMigration(true);
      } else {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Não foi possível carregar o catálogo atual da loja.',
        );
      }
    } finally {
      setLoading(false);
    }
  }, [implementationId]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const isReadOnly =
    catalog?.implementation.status === 'completed' ||
    catalog?.implementation.status === 'cancelled';

  const kpis = useMemo(
    () =>
      catalog
        ? computeCatalogKpis(catalog)
        : {
            totalCategories: 0,
            activeCategories: 0,
            totalProducts: 0,
            activeProducts: 0,
            totalAddonGroups: 0,
            activeAddonGroups: 0,
            totalCombos: 0,
            activeCombos: 0,
          },
    [catalog],
  );

  const visibleProducts = useMemo(
    () =>
      catalog
        ? filterCatalogProducts(catalog.products, {
            search: productSearch,
            category: productCategoryFilter,
            status: productStatusFilter,
          })
        : [],
    [catalog, productSearch, productCategoryFilter, productStatusFilter],
  );

  const visibleCombos = useMemo(
    () =>
      catalog
        ? filterCatalogCombos(catalog.combos, {
            search: comboSearch,
            status: comboStatusFilter,
          })
        : [],
    [catalog, comboSearch, comboStatusFilter],
  );

  const visibleAddonGroups = useMemo(
    () => (catalog ? filterCatalogAddonGroups(catalog.addonGroups, addonSearch) : []),
    [catalog, addonSearch],
  );

  const syncAfterMutation = async (message: string) => {
    setActionFeedback(message);
    setActionError(null);
    await loadCatalog();
    await onCatalogChanged(message);
  };

  const handleCopyTenantId = async () => {
    if (!catalog?.identity.tenant_id || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(catalog.identity.tenant_id);
      setCopiedTenantId(true);
      setTimeout(() => setCopiedTenantId(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  // --- Categories handlers ---
  const handleCreateCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!catalog || isReadOnly) return;
    setActionError(null);
    setActionFeedback(null);

    let validated: { name: string; active: boolean };
    try {
      validated = validateCategoryInput({ name: newCategoryName, active: true }, catalog.categories);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Categoria inválida.');
      return;
    }

    setBusyKey('create-category');
    try {
      await upsertStoreImplementationCategory(implementationId, validated);
      setNewCategoryName('');
      await syncAfterMutation(`Categoria "${validated.name}" criada no catálogo da loja.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao criar categoria.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleImportUnregisteredCategory = async (catName: string) => {
    if (!catalog || isReadOnly) return;
    setBusyKey(`import-cat-${catName}`);
    setActionError(null);
    try {
      await upsertStoreImplementationCategory(implementationId, { name: catName, active: true });
      await syncAfterMutation(`Categoria "${catName}" oficializada na tabela da loja.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao importar categoria.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveEditedCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!catalog || !editingCategoryId || isReadOnly) return;
    setActionError(null);

    let validated: { id?: string; name: string; active: boolean };
    try {
      validated = validateCategoryInput(
        { id: editingCategoryId, name: editingCategoryName, active: editingCategoryActive },
        catalog.categories,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Categoria inválida.');
      return;
    }

    setBusyKey(`edit-cat-${editingCategoryId}`);
    try {
      const res = await upsertStoreImplementationCategory(implementationId, validated);
      setEditingCategoryId(null);
      const extra =
        res.renamedProductsCount > 0
          ? ` (${res.renamedProductsCount} produto(s) atualizado(s))`
          : '';
      await syncAfterMutation(`Categoria "${res.name}" atualizada${extra}.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao atualizar categoria.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleCategoryActive = async (cat: AdminCatalogCategory) => {
    if (isReadOnly) return;
    setBusyKey(`toggle-cat-${cat.id}`);
    setActionError(null);
    try {
      await upsertStoreImplementationCategory(implementationId, {
        id: cat.id,
        name: cat.name,
        active: !cat.active,
      });
      await syncAfterMutation(
        `Categoria "${cat.name}" ${!cat.active ? 'ativada' : 'desativada'} no cardápio.`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao alterar status da categoria.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleMoveCategory = async (index: number, direction: -1 | 1) => {
    if (!catalog || isReadOnly) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= catalog.categories.length) return;

    const reordered = [...catalog.categories];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);

    setBusyKey(`reorder-${moved.id}`);
    setActionError(null);
    try {
      await reorderStoreImplementationCategories(
        implementationId,
        reordered.map((c) => c.id),
      );
      await syncAfterMutation('Ordem das categorias atualizada.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao reordenar categorias.');
    } finally {
      setBusyKey(null);
    }
  };

  // --- Products handlers ---
  const handleSaveProduct = async (payload: UniversalCatalogProductPayload) => {
    if (!catalog) return;
    const res = await upsertStoreImplementationProduct(implementationId, payload);
    if (res.previousImagePath) {
      void deleteCatalogImageViaEdge({
        tenantId: catalog.identity.tenant_id,
        kind: 'product',
        imagePath: res.previousImagePath,
      });
    }
    setProductDrawerOpen(false);
    setEditingProduct(null);
    await syncAfterMutation(
      payload.id
        ? `Produto "${payload.name}" atualizado no catálogo oficial.`
        : `Produto "${payload.name}" cadastrado no catálogo oficial.`,
    );
  };

  const handleToggleProductActive = async (product: AdminCatalogProduct) => {
    if (!catalog || isReadOnly) return;
    setBusyKey(`toggle-prod-${product.id}`);
    setActionError(null);
    try {
      const payload = validateUniversalCatalogProductInput(
        {
          id: product.id,
          name: product.name,
          category: product.category,
          unitPriceRaw: product.unit_price,
          costPriceRaw: product.cost_price,
          description: product.description,
          internalCode: product.internal_code ?? undefined,
          brand: product.brand,
          notes: product.notes,
          barcode: product.barcode ?? undefined,
          volumeValueRaw: product.volume_value,
          volumeUnit: product.volume_unit,
          saleUnit: product.sale_unit,
          packageType: product.package_type,
          unitsPerPackageRaw: product.units_per_package,
          countsAsXSalada: product.counts_as_x_salada,
          active: !product.active,
          trackStock: product.track_stock,
          expiryDate: product.expiry_date,
          imageUrl: product.image_url,
          imagePath: product.image_path,
          addonGroupIds: product.addon_group_ids,
        },
        catalog.products,
        {
          editingProductId: product.id,
          businessSegment: catalog.identity.business_segment,
        },
      );
      await upsertStoreImplementationProduct(implementationId, payload);
      await syncAfterMutation(
        `Produto "${product.name}" ${!product.active ? 'ativado' : 'desativado'} no cardápio.`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao atualizar status do produto.');
    } finally {
      setBusyKey(null);
    }
  };

  // --- Addon groups & options handlers ---
  const openAddonGroupForm = (group?: AdminCatalogAddonGroup) => {
    setActionError(null);
    if (group) {
      setEditingAddonGroupId(group.id);
      setAddonGroupName(group.name);
      setAddonGroupRequired(group.is_required);
      setAddonGroupMin(String(group.min_select));
      setAddonGroupMax(String(group.max_select));
      setAddonGroupActive(group.active);
      setAddonGroupLinkedProducts(group.linked_product_ids ?? []);
    } else {
      setEditingAddonGroupId(null);
      setAddonGroupName('');
      setAddonGroupRequired(false);
      setAddonGroupMin('0');
      setAddonGroupMax('1');
      setAddonGroupActive(true);
      setAddonGroupLinkedProducts([]);
    }
    setAddonGroupFormOpen(true);
  };

  const handleSaveAddonGroup = async (e: FormEvent) => {
    e.preventDefault();
    if (!catalog || isReadOnly) return;
    setActionError(null);

    let validated;
    try {
      validated = validateAddonGroupInput(
        {
          id: editingAddonGroupId ?? undefined,
          name: addonGroupName,
          isRequired: addonGroupRequired,
          minSelect: Number(addonGroupMin),
          maxSelect: Number(addonGroupMax),
          active: addonGroupActive,
          linkedProductIds: addonGroupLinkedProducts,
        },
        catalog.addonGroups,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Dados inválidos do grupo.');
      return;
    }

    setBusyKey('save-addon-group');
    try {
      await upsertStoreImplementationAddonGroup(implementationId, validated);
      setAddonGroupFormOpen(false);
      setEditingAddonGroupId(null);
      await syncAfterMutation(
        editingAddonGroupId
          ? `Grupo de adicionais "${validated.name}" atualizado.`
          : `Grupo de adicionais "${validated.name}" criado.`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao salvar grupo de adicionais.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateAddonOption = async (groupId: string) => {
    if (isReadOnly) return;
    const draft = newOptionByGroup[groupId] ?? { name: '', price: '' };
    setActionError(null);

    let validated;
    try {
      validated = validateAddonOptionInput({
        groupId,
        name: draft.name,
        priceRaw: draft.price,
        active: true,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Dados inválidos do adicional.');
      return;
    }

    setBusyKey(`add-opt-${groupId}`);
    try {
      await upsertStoreImplementationAddonOption(implementationId, validated);
      setNewOptionByGroup((prev) => ({ ...prev, [groupId]: { name: '', price: '' } }));
      await syncAfterMutation(`Adicional "${validated.name}" adicionado ao grupo.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao salvar opção adicional.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveEditedOption = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingOption || isReadOnly) return;
    setActionError(null);

    let validated;
    try {
      validated = validateAddonOptionInput({
        id: editingOption.id,
        groupId: editingOption.groupId,
        name: editingOption.name,
        priceRaw: editingOption.price,
        active: editingOption.active,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Dados inválidos do adicional.');
      return;
    }

    setBusyKey(`edit-opt-${editingOption.id}`);
    try {
      await upsertStoreImplementationAddonOption(implementationId, validated);
      setEditingOption(null);
      await syncAfterMutation(`Adicional "${validated.name}" atualizado.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao atualizar opção.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleOptionActive = async (opt: AdminCatalogAddonOption) => {
    if (isReadOnly) return;
    setBusyKey(`toggle-opt-${opt.id}`);
    setActionError(null);
    try {
      await upsertStoreImplementationAddonOption(implementationId, {
        id: opt.id,
        group_id: opt.group_id,
        name: opt.name,
        price: opt.price,
        active: !opt.active,
      });
      await syncAfterMutation(
        `Adicional "${opt.name}" ${!opt.active ? 'ativado' : 'desativado'}.`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao alterar adicional.');
    } finally {
      setBusyKey(null);
    }
  };

  // --- Combos handlers ---
  const handleSaveCombo = async (payload: ValidatedCatalogComboPayload) => {
    if (!catalog) return;
    const res = await upsertStoreImplementationCombo(implementationId, payload);
    if (res.previousImagePath) {
      void deleteCatalogImageViaEdge({
        tenantId: catalog.identity.tenant_id,
        kind: 'combo',
        imagePath: res.previousImagePath,
      });
    }
    setComboDrawerOpen(false);
    setEditingCombo(null);
    await syncAfterMutation(
      payload.id
        ? `Combo "${payload.name}" atualizado no catálogo oficial.`
        : `Combo "${payload.name}" cadastrado no catálogo oficial.`,
    );
  };

  const handleToggleComboActive = async (combo: AdminCatalogCombo) => {
    if (!catalog || isReadOnly) return;
    setBusyKey(`toggle-combo-${combo.id}`);
    setActionError(null);
    try {
      const entries =
        catalog.identity.business_segment === 'adega' && combo.components.length > 0
          ? combo.components.map((c) => ({
              productId: c.product_id,
              productName: c.product_name,
              quantity: Number(c.quantity),
              unitLabel: c.unit_label,
              conversionFactor: Number(c.conversion_factor || 1),
            }))
          : combo.items.map((i) => ({
              productId: i.productId,
              productName: i.productName,
              quantity: Number(i.quantity),
            }));

      const payload = validateCatalogComboInput({
        id: combo.id,
        name: combo.name,
        description: combo.description,
        category: combo.category,
        notes: combo.notes,
        salePriceRaw: combo.sale_price,
        estimatedCostRaw:
          catalog.identity.business_segment === 'adega'
            ? undefined
            : combo.estimated_cost,
        active: !combo.active,
        imageUrl: combo.image_url,
        imagePath: combo.image_path,
        entries,
        products: catalog.products,
        businessSegment: catalog.identity.business_segment,
      });
      await upsertStoreImplementationCombo(implementationId, payload);
      await syncAfterMutation(
        `Combo "${combo.name}" ${!combo.active ? 'ativado' : 'desativado'} no cardápio.`,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao atualizar status do combo.');
    } finally {
      setBusyKey(null);
    }
  };

  // --- Unified Confirmed Delete ---
  const handleExecuteDelete = async () => {
    if (!catalog || !pendingDelete || isReadOnly) return;
    setBusyKey('confirm-delete');
    setActionError(null);
    try {
      if (pendingDelete.kind === 'category') {
        await deleteStoreImplementationCategory(implementationId, pendingDelete.id);
        setPendingDelete(null);
        await syncAfterMutation(`Categoria "${pendingDelete.label}" excluída.`);
      } else if (pendingDelete.kind === 'product') {
        const res = await deleteStoreImplementationProduct(implementationId, pendingDelete.id);
        if (res.imagePath) {
          void deleteCatalogImageViaEdge({
            tenantId: catalog.identity.tenant_id,
            kind: 'product',
            imagePath: res.imagePath,
          });
        }
        setPendingDelete(null);
        await syncAfterMutation(`Produto "${pendingDelete.label}" excluído com segurança.`);
      } else if (pendingDelete.kind === 'combo') {
        const res = await deleteStoreImplementationCombo(implementationId, pendingDelete.id);
        if (res.imagePath) {
          void deleteCatalogImageViaEdge({
            tenantId: catalog.identity.tenant_id,
            kind: 'combo',
            imagePath: res.imagePath,
          });
        }
        setPendingDelete(null);
        await syncAfterMutation(`Combo "${pendingDelete.label}" excluído com segurança.`);
      } else if (pendingDelete.kind === 'addon_group') {
        await deleteStoreImplementationAddonGroup(implementationId, pendingDelete.id);
        setPendingDelete(null);
        await syncAfterMutation(`Grupo "${pendingDelete.label}" excluído.`);
      } else if (pendingDelete.kind === 'addon_option') {
        await deleteStoreImplementationAddonOption(implementationId, pendingDelete.id);
        setPendingDelete(null);
        await syncAfterMutation(`Adicional "${pendingDelete.label}" excluído.`);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Não foi possível concluir a exclusão.');
      setPendingDelete(null);
    } finally {
      setBusyKey(null);
    }
  };

  const statusMeta = resolveCatalogStatusMeta(catalog?.implementation.catalog_status);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Produtos e Cardápio — ${establishmentName}`}
      onClick={onClose}
    >
      <div
        data-testid="store-implementation-catalog-modal"
        className="w-full max-w-5xl max-h-[94vh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/80 flex items-start justify-between gap-3 shrink-0">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-600">
              <span>Etapa 04 · Produtos e Cardápio</span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              {catalog?.identity && (
                <>
                  <span>Slug: {catalog.identity.tenant_slug}</span>
                  <SegmentIndicator segment={catalog.identity.business_segment} />
                </>
              )}
              <StatusIndicator
                status={catalog?.implementation.catalog_status ?? 'not_started'}
                labelOverride={statusMeta.label}
                toneOverride={statusMeta.tone}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <UtensilsCrossed className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
              <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                {catalog?.identity.establishment_name || establishmentName}
              </h2>
            </div>

            {catalog?.identity.tenant_id && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500">
                <span>Estabelecimento original travado: {catalog.identity.tenant_id}</span>
                <button
                  type="button"
                  onClick={() => void handleCopyTenantId()}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  {copiedTenantId ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-700" />
                      <span>Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copiar ID</span>
                    </>
                  )}
                </button>
                {catalog.implementation.catalog_updated_at && (
                  <span>
                    · Última edição: {formatDateTimeBr(catalog.implementation.catalog_updated_at)}
                  </span>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de Produtos e Cardápio"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {loading ? (
            <div className="space-y-3 py-6">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-20 rounded-xl bg-slate-100 animate-pulse" />
                ))}
              </div>
              <div className="h-56 rounded-xl bg-slate-100 animate-pulse" />
            </div>
          ) : pendingMigration ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2 text-amber-950">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
                <span>Estrutura da Etapa 04 pronta · aguardando aplicação da migration no Supabase</span>
              </div>
              <p className="leading-relaxed">
                Aplique a migration{' '}
                <code className="font-mono text-[11px]">
                  20261202210000_mgw_admin_store_implementations_stage4_catalog.sql
                </code>{' '}
                no ambiente Supabase para habilitar a gestão completa de categorias, produtos, adicionais e combos pelo MGW Admin.
              </p>
            </div>
          ) : loadError ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 bg-rose-50 p-4 flex items-start gap-2.5 text-rose-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">Erro ao carregar catálogo da loja</p>
                <p>{loadError}</p>
                <button
                  type="button"
                  onClick={() => void loadCatalog()}
                  className="mt-1 rounded border border-rose-300 bg-white px-2.5 py-1 font-semibold hover:bg-rose-100 cursor-pointer"
                >
                  Tentar novamente
                </button>
              </div>
            </div>
          ) : catalog ? (
            <>
              {isReadOnly && (
                <div className="rounded-xl border border-slate-300 bg-slate-100 px-4 py-3 flex items-center gap-2.5 text-slate-800">
                  <Lock className="h-4 w-4 text-slate-600 shrink-0" aria-hidden="true" />
                  <span>
                    Solicitação no estado{' '}
                    <strong>
                      {resolveStoreImplementationStatusLabel(catalog.implementation.status)}
                    </strong>
                    . O catálogo é exibido apenas para conferência sem novas alterações.
                  </span>
                </div>
              )}

              {/* 4 KPI Summary Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="flex items-center justify-between text-slate-500">
                    <span>Categorias</span>
                    <FolderOpen className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                  </div>
                  <p
                    data-testid="catalog-kpi-categories"
                    className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums"
                  >
                    {kpis.activeCategories}{' '}
                    <span className="text-xs font-normal text-slate-500">
                      / {kpis.totalCategories}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500">ativas no cardápio</p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="flex items-center justify-between text-slate-500">
                    <span>Produtos</span>
                    <Package className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                  </div>
                  <p
                    data-testid="catalog-kpi-products"
                    className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums"
                  >
                    {kpis.activeProducts}{' '}
                    <span className="text-xs font-normal text-slate-500">
                      / {kpis.totalProducts}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500">ativos na loja</p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="flex items-center justify-between text-slate-500">
                    <span>Adicionais</span>
                    <ListPlus className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                  </div>
                  <p
                    data-testid="catalog-kpi-addons"
                    className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums"
                  >
                    {kpis.totalAddonGroups}
                  </p>
                  <p className="text-[11px] text-slate-500">grupos reutilizáveis</p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="flex items-center justify-between text-slate-500">
                    <span>Combos</span>
                    <Layers className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                  </div>
                  <p
                    data-testid="catalog-kpi-combos"
                    className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums"
                  >
                    {kpis.activeCombos}{' '}
                    <span className="text-xs font-normal text-slate-500">
                      / {kpis.totalCombos}
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500">ofertas montadas</p>
                </div>
              </div>

              {actionFeedback && (
                <div
                  role="status"
                  data-testid="catalog-action-feedback"
                  className="rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 flex items-center justify-between gap-2 text-emerald-900"
                >
                  <span className="inline-flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
                    <span>{actionFeedback}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setActionFeedback(null)}
                    className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
                    aria-label="Fechar aviso"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {actionError && (
                <div
                  role="alert"
                  data-testid="catalog-action-error"
                  className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 flex items-start justify-between gap-2 text-rose-800"
                >
                  <span className="inline-flex items-start gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{actionError}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setActionError(null)}
                    className="text-rose-700 hover:text-rose-900 cursor-pointer"
                    aria-label="Fechar erro"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* Inline Confirmation Bar for Deletion */}
              {pendingDelete && (
                <div
                  role="alertdialog"
                  data-testid="catalog-delete-confirm-bar"
                  className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-rose-950"
                >
                  <div className="space-y-0.5">
                    <p className="font-semibold">
                      Confirmar exclusão de "{pendingDelete.label}"?
                    </p>
                    <p className="text-[11px] text-rose-800">
                      Itens já vinculados a pedidos, vendas ou estoque serão bloqueados automaticamente para preservar o histórico real da loja.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyKey === 'confirm-delete'}
                      onClick={() => setPendingDelete(null)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      data-testid="catalog-confirm-delete-btn"
                      disabled={busyKey === 'confirm-delete'}
                      onClick={() => void handleExecuteDelete()}
                      className="rounded-lg bg-rose-600 px-3.5 py-1.5 font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                    >
                      {busyKey === 'confirm-delete' ? 'Excluindo...' : 'Confirmar exclusão'}
                    </button>
                  </div>
                </div>
              )}

              {/* Unregistered legacy categories notice */}
              {catalog.unregisteredCategories.length > 0 && !isReadOnly && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900">
                      Categorias encontradas em produtos ainda não ordenadas no cardápio:
                    </p>
                    <p className="text-[11px] text-slate-600">
                      Clique para oficializar em <code className="font-mono">product_categories</code>.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {catalog.unregisteredCategories.map((catName) => (
                      <button
                        key={catName}
                        type="button"
                        disabled={busyKey === `import-cat-${catName}`}
                        onClick={() => void handleImportUnregisteredCategory(catName)}
                        className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                      >
                        + Oficializar "{catName}"
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Sub-navigation Tabs */}
              <div
                role="tablist"
                aria-label="Seções do catálogo da loja"
                className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-3"
              >
                {(
                  [
                    { id: 'products', label: 'Produtos', count: kpis.totalProducts },
                    { id: 'combos', label: 'Combos', count: kpis.totalCombos },
                    { id: 'categories', label: 'Categorias', count: kpis.totalCategories },
                    { id: 'addons', label: 'Adicionais', count: kpis.totalAddonGroups },
                  ] as const
                ).map((tab) => {
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-testid={`catalog-tab-${tab.id}`}
                      onClick={() => {
                        setActiveTab(tab.id);
                        setPendingDelete(null);
                      }}
                      className={`rounded-lg px-3.5 py-2 font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-[#F5B731] text-slate-900'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70 hover:text-slate-900'
                      }`}
                    >
                      {tab.label} ({tab.count})
                    </button>
                  );
                })}
              </div>

              {/* TAB 1: PRODUTOS */}
              {activeTab === 'products' && (
                <div className="space-y-4">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 flex-1">
                      <div className="relative flex-1 min-w-[200px]">
                        <Search
                          className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                          aria-hidden="true"
                        />
                        <input
                          type="text"
                          value={productSearch}
                          onChange={(e) => setProductSearch(e.target.value)}
                          placeholder="Buscar produto, marca ou código de barras..."
                          aria-label="Buscar produtos no catálogo"
                          className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900"
                        />
                      </div>

                      <select
                        value={productCategoryFilter}
                        onChange={(e) => setProductCategoryFilter(e.target.value)}
                        aria-label="Filtrar por categoria"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        <option value="all">Todas as categorias</option>
                        {catalog.categories.map((cat) => (
                          <option key={cat.id} value={cat.name}>
                            {cat.name}
                          </option>
                        ))}
                      </select>

                      <select
                        value={productStatusFilter}
                        onChange={(e) =>
                          setProductStatusFilter(e.target.value as 'all' | 'active' | 'inactive')
                        }
                        aria-label="Filtrar por status do produto"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        <option value="all">Todos ({catalog.products.length})</option>
                        <option value="active">Ativos ({kpis.activeProducts})</option>
                        <option value="inactive">
                          Inativos ({catalog.products.length - kpis.activeProducts})
                        </option>
                      </select>
                    </div>

                    {!isReadOnly && (
                      <button
                        type="button"
                        data-testid="catalog-new-product-btn"
                        onClick={() => {
                          setEditingProduct(null);
                          setProductDrawerOpen(true);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#F5B731] px-3.5 py-2 font-semibold text-slate-900 hover:bg-[#e5a824] cursor-pointer shrink-0"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Novo produto</span>
                      </button>
                    )}
                  </div>

                  {visibleProducts.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center space-y-2">
                      <Package className="h-7 w-7 text-slate-400 mx-auto" aria-hidden="true" />
                      <p className="font-semibold text-slate-900">
                        {catalog.products.length === 0
                          ? 'Nenhum produto cadastrado neste estabelecimento ainda'
                          : 'Nenhum produto encontrado com os filtros aplicados'}
                      </p>
                      <p className="text-slate-500 max-w-md mx-auto">
                        {catalog.products.length === 0
                          ? 'Comece adicionando os produtos do cliente; todos ficarão disponíveis imediatamente no MGW Gestão e no Cardápio Digital.'
                          : 'Limpe a busca ou troque o filtro de categoria para visualizar os demais itens.'}
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
                      {visibleProducts.map((product) => {
                        const fin = computeProductFinancials({
                          unitPrice: product.unit_price,
                          costPrice: product.cost_price,
                        });
                        const volumeLabel = formatProductVolumeLabel(
                          product.volume_value,
                          product.volume_unit,
                        );
                        const pkgLabel = formatProductPackagingLabel(product);
                        const detailParts = [
                          product.category,
                          product.brand,
                          volumeLabel,
                          pkgLabel,
                          product.barcode ? `EAN ${product.barcode}` : '',
                        ].filter(Boolean);

                        return (
                          <div
                            key={product.id}
                            data-testid={`catalog-product-row-${product.id}`}
                            className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                              product.active ? '' : 'bg-slate-50/75 opacity-80'
                            }`}
                          >
                            <div className="flex items-start gap-3 min-w-0">
                              {product.image_url ? (
                                <img
                                  src={product.image_url}
                                  alt={product.name}
                                  className="h-14 w-14 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
                                />
                              ) : (
                                <div className="h-14 w-14 rounded-lg border border-slate-200 bg-slate-100 flex items-center justify-center text-slate-400 shrink-0">
                                  <Package className="h-5 w-5" aria-hidden="true" />
                                </div>
                              )}

                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold text-slate-900 text-sm">
                                    {product.name}
                                  </span>
                                  <StatusIndicator
                                    status={product.active ? 'active' : 'inactive'}
                                    labelOverride={product.active ? 'Ativo' : 'Inativo'}
                                    toneOverride={product.active ? 'success' : 'neutral'}
                                  />
                                  {product.addon_group_ids.length > 0 && (
                                    <span className="text-[11px] font-mono text-amber-800">
                                      · {product.addon_group_ids.length} grupo(s) de adicionais
                                    </span>
                                  )}
                                </div>

                                <p className="text-[11px] text-slate-600 truncate">
                                  {detailParts.join(' · ')}
                                </p>

                                {product.description && (
                                  <p className="text-[11px] text-slate-500 line-clamp-1">
                                    {product.description}
                                  </p>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                              <div className="text-left sm:text-right font-mono tabular-nums">
                                <p className="text-sm font-bold text-slate-900">
                                  {formatCurrencyBRL(product.unit_price)}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  {fin.hasValidCost
                                    ? `Custo ${formatCurrencyBRL(fin.costPrice)}${
                                        fin.marginPercent !== null ? ` · ${fin.marginPercent}%` : ''
                                      }`
                                    : 'Sem custo informado'}
                                </p>
                              </div>

                              {!isReadOnly && (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={busyKey === `toggle-prod-${product.id}`}
                                    onClick={() => void handleToggleProductActive(product)}
                                    title={product.active ? 'Desativar produto' : 'Ativar produto'}
                                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                  >
                                    <Power className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`edit-product-btn-${product.id}`}
                                    onClick={() => {
                                      setEditingProduct(product);
                                      setProductDrawerOpen(true);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                  >
                                    <Edit3 className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                                    <span>Editar</span>
                                  </button>
                                  <button
                                    type="button"
                                    data-testid={`delete-product-btn-${product.id}`}
                                    onClick={() =>
                                      setPendingDelete({
                                        kind: 'product',
                                        id: product.id,
                                        label: product.name,
                                      })
                                    }
                                    aria-label={`Excluir produto ${product.name}`}
                                    className="rounded-lg border border-rose-200 bg-white p-1.5 text-rose-700 hover:bg-rose-50 cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: COMBOS */}
              {activeTab === 'combos' && (
                <div className="space-y-4">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 flex-1">
                      <div className="relative flex-1 min-w-[200px]">
                        <Search
                          className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                          aria-hidden="true"
                        />
                        <input
                          type="text"
                          value={comboSearch}
                          onChange={(e) => setComboSearch(e.target.value)}
                          placeholder="Buscar combo ou produto integrante..."
                          aria-label="Buscar combos"
                          className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900"
                        />
                      </div>

                      <select
                        value={comboStatusFilter}
                        onChange={(e) =>
                          setComboStatusFilter(e.target.value as 'all' | 'active' | 'inactive')
                        }
                        aria-label="Filtrar status dos combos"
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        <option value="all">Todos ({catalog.combos.length})</option>
                        <option value="active">Ativos ({kpis.activeCombos})</option>
                        <option value="inactive">
                          Inativos ({catalog.combos.length - kpis.activeCombos})
                        </option>
                      </select>
                    </div>

                    {!isReadOnly && (
                      <button
                        type="button"
                        data-testid="catalog-new-combo-btn"
                        disabled={catalog.products.length === 0}
                        onClick={() => {
                          setEditingCombo(null);
                          setComboDrawerOpen(true);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#F5B731] px-3.5 py-2 font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Novo combo</span>
                      </button>
                    )}
                  </div>

                  {catalog.products.length === 0 && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900">
                      Cadastre os produtos individuais primeiro na aba Produtos para poder selecioná-los na montagem de combos.
                    </div>
                  )}

                  {visibleCombos.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center space-y-2">
                      <Layers className="h-7 w-7 text-slate-400 mx-auto" aria-hidden="true" />
                      <p className="font-semibold text-slate-900">
                        {catalog.combos.length === 0
                          ? 'Nenhum combo cadastrado nesta loja ainda'
                          : 'Nenhum combo encontrado com os filtros aplicados'}
                      </p>
                      <p className="text-slate-500 max-w-md mx-auto">
                        Combos promocionais são exibidos com destaque na seção Combos Especiais do Cardápio Digital.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
                      {visibleCombos.map((combo) => {
                        const fin = computeProductFinancials({
                          unitPrice: combo.sale_price,
                          costPrice: combo.estimated_cost,
                        });
                        const itemsSummary =
                          combo.components.length > 0
                            ? combo.components
                                .map((c) => `${c.quantity}x ${c.product_name}`)
                                .join(' + ')
                            : combo.items
                                .map((i) => `${i.quantity}x ${i.productName}`)
                                .join(' + ');

                        return (
                          <div
                            key={combo.id}
                            data-testid={`catalog-combo-row-${combo.id}`}
                            className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                              combo.active ? '' : 'bg-slate-50/75 opacity-80'
                            }`}
                          >
                            <div className="flex items-start gap-3 min-w-0">
                              {combo.image_url ? (
                                <img
                                  src={combo.image_url}
                                  alt={combo.name}
                                  className="h-14 w-14 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
                                />
                              ) : (
                                <div className="h-14 w-14 rounded-lg border border-slate-200 bg-slate-100 flex items-center justify-center text-slate-400 shrink-0">
                                  <Layers className="h-5 w-5" aria-hidden="true" />
                                </div>
                              )}
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold text-slate-900 text-sm">
                                    {combo.name}
                                  </span>
                                  <StatusIndicator
                                    status={combo.active ? 'active' : 'inactive'}
                                    labelOverride={combo.active ? 'Ativo' : 'Inativo'}
                                    toneOverride={combo.active ? 'success' : 'neutral'}
                                  />
                                  {combo.category && (
                                    <span className="text-[11px] text-slate-500">
                                      · {combo.category}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-700 truncate">
                                  {itemsSummary || combo.description}
                                </p>
                                {combo.description && combo.description !== itemsSummary && (
                                  <p className="text-[11px] text-slate-500 line-clamp-1">
                                    {combo.description}
                                  </p>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                              <div className="text-left sm:text-right font-mono tabular-nums">
                                <p className="text-sm font-bold text-slate-900">
                                  {formatCurrencyBRL(combo.sale_price)}
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  Custo {formatCurrencyBRL(combo.estimated_cost)}
                                  {fin.marginPercent !== null ? ` · ${fin.marginPercent}%` : ''}
                                </p>
                              </div>

                              {!isReadOnly && (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={busyKey === `toggle-combo-${combo.id}`}
                                    onClick={() => void handleToggleComboActive(combo)}
                                    title={combo.active ? 'Desativar combo' : 'Ativar combo'}
                                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                  >
                                    <Power className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingCombo(combo);
                                      setComboDrawerOpen(true);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                  >
                                    <Edit3 className="h-3.5 w-3.5 text-amber-700" aria-hidden="true" />
                                    <span>Editar</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPendingDelete({
                                        kind: 'combo',
                                        id: combo.id,
                                        label: combo.name,
                                      })
                                    }
                                    aria-label={`Excluir combo ${combo.name}`}
                                    className="rounded-lg border border-rose-200 bg-white p-1.5 text-rose-700 hover:bg-rose-50 cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 3: CATEGORIAS */}
              {activeTab === 'categories' && (
                <div className="space-y-4">
                  {!isReadOnly && (
                    <form
                      onSubmit={handleCreateCategory}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
                    >
                      <div className="flex-1">
                        <label
                          htmlFor="new-category-name-input"
                          className="block font-medium text-slate-700 mb-1"
                        >
                          Nova categoria de produtos
                        </label>
                        <input
                          id="new-category-name-input"
                          type="text"
                          maxLength={60}
                          required
                          value={newCategoryName}
                          onChange={(e) => setNewCategoryName(e.target.value)}
                          placeholder="Ex: Hambúrgueres, Cervejas, Porções, Bebidas..."
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                        />
                      </div>
                      <button
                        type="submit"
                        data-testid="catalog-create-category-btn"
                        disabled={busyKey === 'create-category'}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#F5B731] px-4 py-2 font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{busyKey === 'create-category' ? 'Criando...' : 'Adicionar categoria'}</span>
                      </button>
                    </form>
                  )}

                  {catalog.categories.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center space-y-2">
                      <Tag className="h-7 w-7 text-slate-400 mx-auto" aria-hidden="true" />
                      <p className="font-semibold text-slate-900">
                        Nenhuma categoria cadastrada até o momento
                      </p>
                      <p className="text-slate-500">
                        Crie as categorias acima e use as setas para definir a ordem de exibição no Cardápio Digital.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
                      {catalog.categories.map((cat, idx) => {
                        const isEditing = editingCategoryId === cat.id;
                        return (
                          <div
                            key={cat.id}
                            data-testid={`catalog-category-row-${cat.id}`}
                            className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            {isEditing ? (
                              <form
                                onSubmit={handleSaveEditedCategory}
                                className="flex flex-1 flex-wrap items-center gap-2"
                              >
                                <input
                                  type="text"
                                  required
                                  maxLength={60}
                                  value={editingCategoryName}
                                  onChange={(e) => setEditingCategoryName(e.target.value)}
                                  className="flex-1 min-w-[180px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                                />
                                <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={editingCategoryActive}
                                    onChange={(e) => setEditingCategoryActive(e.target.checked)}
                                    className="rounded border-slate-300 text-amber-600"
                                  />
                                  <span>Ativa</span>
                                </label>
                                <button
                                  type="submit"
                                  disabled={busyKey === `edit-cat-${cat.id}`}
                                  className="rounded-lg bg-[#F5B731] px-3 py-1.5 font-semibold text-slate-900 cursor-pointer"
                                >
                                  Salvar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingCategoryId(null)}
                                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-slate-700 cursor-pointer"
                                >
                                  Cancelar
                                </button>
                              </form>
                            ) : (
                              <>
                                <div className="space-y-0.5 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                      #{idx + 1}
                                    </span>
                                    <span className="font-semibold text-slate-900 text-sm">
                                      {cat.name}
                                    </span>
                                    <StatusIndicator
                                      status={cat.active ? 'active' : 'inactive'}
                                      labelOverride={cat.active ? 'Ativa' : 'Inativa'}
                                      toneOverride={cat.active ? 'success' : 'neutral'}
                                    />
                                  </div>
                                  <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                                    {cat.product_count} produto(s) vinculado(s) ({cat.active_product_count} ativo(s))
                                  </p>
                                </div>

                                {!isReadOnly && (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={idx === 0 || Boolean(busyKey)}
                                      onClick={() => void handleMoveCategory(idx, -1)}
                                      title="Mover categoria para cima"
                                      aria-label={`Mover ${cat.name} para cima`}
                                      className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                                    >
                                      <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={idx === catalog.categories.length - 1 || Boolean(busyKey)}
                                      onClick={() => void handleMoveCategory(idx, 1)}
                                      title="Mover categoria para baixo"
                                      aria-label={`Mover ${cat.name} para baixo`}
                                      className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                                    >
                                      <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={Boolean(busyKey)}
                                      onClick={() => void handleToggleCategoryActive(cat)}
                                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                    >
                                      {cat.active ? 'Desativar' : 'Ativar'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingCategoryId(cat.id);
                                        setEditingCategoryName(cat.name);
                                        setEditingCategoryActive(cat.active);
                                      }}
                                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                    >
                                      Renomear
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPendingDelete({
                                          kind: 'category',
                                          id: cat.id,
                                          label: cat.name,
                                        })
                                      }
                                      aria-label={`Excluir categoria ${cat.name}`}
                                      className="rounded-lg border border-rose-200 bg-white p-1.5 text-rose-700 hover:bg-rose-50 cursor-pointer"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: ADICIONAIS */}
              {activeTab === 'addons' && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="relative flex-1 max-w-sm">
                      <Search
                        className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                        aria-hidden="true"
                      />
                      <input
                        type="text"
                        value={addonSearch}
                        onChange={(e) => setAddonSearch(e.target.value)}
                        placeholder="Buscar grupo ou adicional..."
                        className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900"
                      />
                    </div>

                    {!isReadOnly && (
                      <button
                        type="button"
                        data-testid="catalog-new-addon-group-btn"
                        onClick={() => openAddonGroupForm()}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#F5B731] px-3.5 py-2 font-semibold text-slate-900 hover:bg-[#e5a824] cursor-pointer shrink-0"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Novo grupo de adicionais</span>
                      </button>
                    )}
                  </div>

                  {addonGroupFormOpen && !isReadOnly && (
                    <form
                      onSubmit={handleSaveAddonGroup}
                      className="rounded-xl border border-amber-300 bg-amber-50/50 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="font-semibold text-slate-900">
                          {editingAddonGroupId
                            ? 'Editar grupo de adicionais'
                            : 'Novo grupo de adicionais'}
                        </h4>
                        <button
                          type="button"
                          onClick={() => setAddonGroupFormOpen(false)}
                          className="text-slate-500 hover:text-slate-900 cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <div className="sm:col-span-2">
                          <label htmlFor="addon-group-name-input" className="block font-medium text-slate-700 mb-1">
                            Nome do grupo *
                          </label>
                          <input
                            id="addon-group-name-input"
                            type="text"
                            required
                            maxLength={80}
                            value={addonGroupName}
                            onChange={(e) => setAddonGroupName(e.target.value)}
                            placeholder="Ex: Adicionais do Lanche, Ponto da Carne, Molhos..."
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                          />
                        </div>
                        <div>
                          <label htmlFor="addon-group-min" className="block font-medium text-slate-700 mb-1">
                            Mín. seleção
                          </label>
                          <input
                            id="addon-group-min"
                            type="number"
                            min={addonGroupRequired ? 1 : 0}
                            max={30}
                            value={addonGroupMin}
                            onChange={(e) => setAddonGroupMin(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900"
                          />
                        </div>
                        <div>
                          <label htmlFor="addon-group-max" className="block font-medium text-slate-700 mb-1">
                            Máx. seleção
                          </label>
                          <input
                            id="addon-group-max"
                            type="number"
                            min={1}
                            max={30}
                            value={addonGroupMax}
                            onChange={(e) => setAddonGroupMax(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-4">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={addonGroupRequired}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setAddonGroupRequired(checked);
                              if (checked && Number(addonGroupMin) < 1) {
                                setAddonGroupMin('1');
                              }
                            }}
                            className="rounded border-slate-300 text-amber-600"
                          />
                          <span>Seleção obrigatória no Cardápio Digital</span>
                        </label>
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={addonGroupActive}
                            onChange={(e) => setAddonGroupActive(e.target.checked)}
                            className="rounded border-slate-300 text-amber-600"
                          />
                          <span>Grupo ativo</span>
                        </label>
                      </div>

                      {catalog.products.length > 0 && (
                        <div className="space-y-1.5">
                          <span className="block font-medium text-slate-700">
                            Vincular aos produtos ({addonGroupLinkedProducts.length}):
                          </span>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 max-h-36 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2">
                            {catalog.products.map((prod) => {
                              const checked = addonGroupLinkedProducts.includes(prod.id);
                              return (
                                <label
                                  key={prod.id}
                                  className="inline-flex items-center gap-1.5 text-[11px] text-slate-800 cursor-pointer truncate"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      setAddonGroupLinkedProducts((prev) =>
                                        prev.includes(prod.id)
                                          ? prev.filter((id) => id !== prod.id)
                                          : [...prev, prod.id],
                                      )
                                    }
                                    className="rounded border-slate-300 text-amber-600"
                                  />
                                  <span className="truncate">{prod.name}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div className="flex justify-end">
                        <button
                          type="submit"
                          data-testid="submit-addon-group-btn"
                          disabled={busyKey === 'save-addon-group'}
                          className="rounded-lg bg-[#F5B731] px-4 py-1.5 font-semibold text-slate-900 hover:bg-[#e5a824] disabled:opacity-50 cursor-pointer"
                        >
                          {busyKey === 'save-addon-group' ? 'Salvando...' : 'Salvar grupo'}
                        </button>
                      </div>
                    </form>
                  )}

                  {visibleAddonGroups.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center space-y-2">
                      <ListPlus className="h-7 w-7 text-slate-400 mx-auto" aria-hidden="true" />
                      <p className="font-semibold text-slate-900">
                        Nenhum grupo de adicionais cadastrado nesta loja
                      </p>
                      <p className="text-slate-500">
                        Crie grupos reutilizáveis (ex: Bordas, Extras, Molhos, Gelo/Energético) e vincule aos produtos.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {visibleAddonGroups.map((group) => {
                        const newOpt = newOptionByGroup[group.id] ?? { name: '', price: '' };
                        return (
                          <div
                            key={group.id}
                            data-testid={`addon-group-card-${group.id}`}
                            className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h4 className="text-sm font-semibold text-slate-900">
                                    {group.name}
                                  </h4>
                                  <StatusIndicator
                                    status={group.active ? 'active' : 'inactive'}
                                    labelOverride={group.active ? 'Ativo' : 'Inativo'}
                                    toneOverride={group.active ? 'success' : 'neutral'}
                                  />
                                  <span className="text-[11px] font-mono text-slate-500">
                                    · {group.is_required ? 'Obrigatório' : 'Opcional'} ({group.min_select}–
                                    {group.max_select})
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-500">
                                  {group.linked_product_ids.length} produto(s) vinculado(s) ·{' '}
                                  {group.options.length} opção(ões) cadastrada(s)
                                </p>
                              </div>

                              {!isReadOnly && (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openAddonGroupForm(group)}
                                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                                  >
                                    Editar grupo
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPendingDelete({
                                        kind: 'addon_group',
                                        id: group.id,
                                        label: group.name,
                                      })
                                    }
                                    aria-label={`Excluir grupo ${group.name}`}
                                    className="rounded-lg border border-rose-200 bg-white p-1.5 text-rose-700 hover:bg-rose-50 cursor-pointer"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              )}
                            </div>

                            {/* Options inside group */}
                            {group.options.length > 0 && (
                              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/50">
                                {group.options.map((opt) => {
                                  const isOptEditing = editingOption?.id === opt.id;
                                  return (
                                    <div
                                      key={opt.id}
                                      className="px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                                    >
                                      {isOptEditing ? (
                                        <form
                                          onSubmit={handleSaveEditedOption}
                                          className="flex flex-1 flex-wrap items-center gap-2"
                                        >
                                          <input
                                            type="text"
                                            required
                                            maxLength={80}
                                            value={editingOption.name}
                                            onChange={(e) =>
                                              setEditingOption((prev) =>
                                                prev ? { ...prev, name: e.target.value } : null,
                                              )
                                            }
                                            className="flex-1 min-w-[140px] rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                                          />
                                          <input
                                            type="text"
                                            inputMode="decimal"
                                            value={editingOption.price}
                                            onChange={(e) =>
                                              setEditingOption((prev) =>
                                                prev ? { ...prev, price: e.target.value } : null,
                                              )
                                            }
                                            className="w-24 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-mono"
                                          />
                                          <button
                                            type="submit"
                                            disabled={busyKey === `edit-opt-${opt.id}`}
                                            className="rounded bg-[#F5B731] px-2.5 py-1 font-semibold text-slate-900 cursor-pointer"
                                          >
                                            Salvar
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setEditingOption(null)}
                                            className="rounded border border-slate-200 bg-white px-2.5 py-1 text-slate-600 cursor-pointer"
                                          >
                                            Cancelar
                                          </button>
                                        </form>
                                      ) : (
                                        <>
                                          <div className="flex items-center gap-2 min-w-0">
                                            <span
                                              className={`font-medium ${
                                                opt.active
                                                  ? 'text-slate-900'
                                                  : 'text-slate-400 line-through'
                                              }`}
                                            >
                                              {opt.name}
                                            </span>
                                            <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                                              {opt.price > 0
                                                ? `+ ${formatCurrencyBRL(opt.price)}`
                                                : 'Grátis'}
                                            </span>
                                          </div>
                                          {!isReadOnly && (
                                            <div className="flex items-center gap-1.5">
                                              <button
                                                type="button"
                                                disabled={busyKey === `toggle-opt-${opt.id}`}
                                                onClick={() => void handleToggleOptionActive(opt)}
                                                className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100 cursor-pointer"
                                              >
                                                {opt.active ? 'Desativar' : 'Ativar'}
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setEditingOption({
                                                    id: opt.id,
                                                    groupId: group.id,
                                                    name: opt.name,
                                                    price: String(opt.price),
                                                    active: opt.active,
                                                  })
                                                }
                                                className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100 cursor-pointer"
                                              >
                                                Editar
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setPendingDelete({
                                                    kind: 'addon_option',
                                                    id: opt.id,
                                                    label: opt.name,
                                                  })
                                                }
                                                aria-label={`Excluir adicional ${opt.name}`}
                                                className="rounded border border-rose-200 bg-white p-1 text-rose-700 hover:bg-rose-50 cursor-pointer"
                                              >
                                                <Trash2 className="h-3 w-3" aria-hidden="true" />
                                              </button>
                                            </div>
                                          )}
                                        </>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {/* Inline add option row */}
                            {!isReadOnly && (
                              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                                <input
                                  type="text"
                                  maxLength={80}
                                  value={newOpt.name}
                                  onChange={(e) =>
                                    setNewOptionByGroup((prev) => ({
                                      ...prev,
                                      [group.id]: { ...newOpt, name: e.target.value },
                                    }))
                                  }
                                  placeholder="Nome do item adicional (ex: Bacon extra)"
                                  aria-label={`Novo item para ${group.name}`}
                                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                                />
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={newOpt.price}
                                  onChange={(e) =>
                                    setNewOptionByGroup((prev) => ({
                                      ...prev,
                                      [group.id]: { ...newOpt, price: e.target.value },
                                    }))
                                  }
                                  placeholder="Preço (R$ 0,00)"
                                  aria-label={`Preço do novo item para ${group.name}`}
                                  className="w-full sm:w-32 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono text-slate-900"
                                />
                                <button
                                  type="button"
                                  data-testid={`add-option-btn-${group.id}`}
                                  disabled={busyKey === `add-opt-${group.id}`}
                                  onClick={() => void handleCreateAddonOption(group.id)}
                                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-3 py-1.5 font-semibold text-slate-900 hover:bg-amber-100 cursor-pointer shrink-0"
                                >
                                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Adicionar opção</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0 text-xs">
          <span className="text-slate-500">
            Dados sincronizados em tempo real com MGW Gestão e Cardápio Digital.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[#F5B731] px-4 py-1.5 font-semibold text-slate-900 hover:bg-[#e5a824] cursor-pointer"
          >
            Concluir e voltar
          </button>
        </div>
      </div>

      {/* Drawers */}
      {catalog && (
        <>
          <ProductFormDrawer
            open={productDrawerOpen}
            readOnly={isReadOnly}
            tenantId={catalog.identity.tenant_id}
            businessSegment={catalog.identity.business_segment}
            editingProduct={editingProduct}
            categories={catalog.categories}
            existingProducts={catalog.products}
            addonGroups={catalog.addonGroups}
            onClose={() => {
              setProductDrawerOpen(false);
              setEditingProduct(null);
            }}
            onSubmit={handleSaveProduct}
          />

          <ComboFormDrawer
            open={comboDrawerOpen}
            readOnly={isReadOnly}
            tenantId={catalog.identity.tenant_id}
            businessSegment={catalog.identity.business_segment}
            editingCombo={editingCombo}
            products={catalog.products}
            onClose={() => {
              setComboDrawerOpen(false);
              setEditingCombo(null);
            }}
            onSubmit={handleSaveCombo}
          />
        </>
      )}
    </div>
  );
}
