import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  FileSpreadsheet,
  Image as ImageIcon,
  Loader2,
  Mic,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Type as TypeIcon,
  Upload,
  X,
} from 'lucide-react';
import type {
  AdegaIntegratedProductInput,
  AdegaIntegratedProductResult,
  ProductInput,
  ProductPackageType,
  ProductRecord,
} from '../types/finance';
import type { BusinessSegment } from '../types/segments';
import {
  invokeMgwAiProductIntake,
  type IntakeInputMode,
  type MgwAiIntakeRequestPayload,
  type MgwAiIntakeResponse,
} from '../services/mgwAiProductIntakeService';
import {
  AI_MAX_TOTAL_IMAGES_BYTES,
  type AiDraftReviewItem,
  applyAiOrganizationSuggestionsToDrafts,
  type BatchSaveSummary,
  buildDraftReviewItemsFromChunkedEntries,
  evaluateDraftItemValidation,
  formatBytesCompact,
  mergeRecoveredBatchItemsIntoDrafts,
  normalizeTextMatchKey,
  type PreparedAudioItem,
  prepareAudioBufferForIntake,
  type PreparedImageItem,
  prepareImageBufferForIntake,
  saveAiDraftBatch,
} from '../utils/mgwAiProductIntake';
import {
  AI_BATCH_SPREADSHEET_MAX_TOTAL_ROWS,
  AI_BATCH_TEXT_TOTAL_MAX_CHARS,
  AI_MAX_QUEUED_IMAGES,
  applyBulkEditToDrafts,
  buildImageIntakeBatches,
  type BulkEditPatch,
  type ChunkedAnalysisProgress,
  executeChunkedIntakeAnalysis,
  type FailedIntakeBatchInfo,
  getDraftRecoveryStorageKey,
  type IntakeAnalysisBatchSpec,
  parseRecoverableDrafts,
  type ParsedSpreadsheetBatchResult,
  parseSpreadsheetBufferToIntakeBatches,
  type RecoverableDraftSnapshotV1,
  serializeRecoverableDrafts,
  splitTextIntoIntakeBatches,
  type UnitAndPackageSuggestion,
} from '../utils/mgwAiProductIntelligence';
import {
  LEGACY_PRODUCT_SALE_UNITS,
  PRODUCT_PACKAGE_TYPES,
  PRODUCT_PACKAGE_TYPE_LABELS,
  PRODUCT_SALE_UNITS,
  PRODUCT_SALE_UNIT_LABELS,
  PRODUCT_VOLUME_UNITS,
  PRODUCT_VOLUME_UNIT_LABELS,
} from '../utils/universalProducts';

type ModalStep = 'input' | 'review' | 'result';
type ReviewFilterTab =
  | 'all'
  | 'ready'
  | 'fix'
  | 'duplicates'
  | 'suggested'
  | 'unsaved';

interface MgwAiProductIntakeModalProps {
  open: boolean;
  workspaceId: string;
  businessSegment: BusinessSegment;
  existingProducts: ProductRecord[];
  selectableCategories: string[];
  onCreateProduct: (input: ProductInput) => Promise<string>;
  onSaveAdegaIntegratedProduct?: (
    input: AdegaIntegratedProductInput,
  ) => Promise<AdegaIntegratedProductResult>;
  onBatchCompleted?: () => Promise<void> | void;
  onClose: () => void;
  onAnalyzeRequest?: (
    payload: MgwAiIntakeRequestPayload,
  ) => Promise<MgwAiIntakeResponse>;
}

const INPUT_MODE_TABS: ReadonlyArray<{
  id: IntakeInputMode;
  label: string;
  icon: typeof TypeIcon;
}> = [
  { id: 'text', label: 'Texto', icon: TypeIcon },
  { id: 'image', label: 'Imagem', icon: ImageIcon },
  { id: 'spreadsheet', label: 'Planilha', icon: FileSpreadsheet },
  { id: 'audio', label: 'Áudio', icon: Mic },
];

export function MgwAiProductIntakeModal({
  open,
  workspaceId,
  businessSegment,
  existingProducts,
  selectableCategories,
  onCreateProduct,
  onSaveAdegaIntegratedProduct,
  onBatchCompleted,
  onClose,
  onAnalyzeRequest = invokeMgwAiProductIntake,
}: MgwAiProductIntakeModalProps) {
  const isAdega = businessSegment === 'adega';
  const categoryListId = 'mgw-ai-existing-categories';

  const [step, setStep] = useState<ModalStep>('input');
  const [activeMode, setActiveMode] = useState<IntakeInputMode>('text');

  // Entradas por modalidade
  const [textInput, setTextInput] = useState('');
  const [selectedImages, setSelectedImages] = useState<PreparedImageItem[]>([]);
  const [spreadsheetPreview, setSpreadsheetPreview] =
    useState<ParsedSpreadsheetBatchResult | null>(null);
  const [selectedAudio, setSelectedAudio] = useState<PreparedAudioItem | null>(
    null,
  );

  // Gravação de áudio
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);

  // Estado de análise, progresso em lotes e erros
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisProgress, setAnalysisProgress] =
    useState<ChunkedAnalysisProgress | null>(null);
  const [failedAnalysisBatches, setFailedAnalysisBatches] = useState<
    FailedIntakeBatchInfo[]
  >([]);
  const [inputError, setInputError] = useState<string | null>(null);
  const [aiResponseMeta, setAiResponseMeta] = useState<{
    segment: BusinessSegment;
    transcription: string | null;
    warnings: string[];
  } | null>(null);

  // Rascunhos em revisão, filtros, edição em massa e resultado do salvamento
  const [drafts, setDrafts] = useState<AiDraftReviewItem[]>([]);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilterTab>('all');
  const [savingBatch, setSavingBatch] = useState(false);
  const [batchSummary, setBatchSummary] = useState<BatchSaveSummary | null>(null);
  const [recoverableSnapshot, setRecoverableSnapshot] =
    useState<RecoverableDraftSnapshotV1 | null>(null);

  // Estado da barra de edição em massa
  const [bulkPanelOpen, setBulkPanelOpen] = useState(false);
  const [bulkCategory, setBulkCategory] = useState('');
  const [bulkSaleUnit, setBulkSaleUnit] = useState('');
  const [bulkPackageType, setBulkPackageType] = useState<'' | ProductPackageType>('');
  const [bulkUnitsPerPackage, setBulkUnitsPerPackage] = useState('');
  const [bulkBrand, setBulkBrand] = useState('');
  const [bulkActive, setBulkActive] = useState<'' | 'true' | 'false'>('');
  const [bulkTrackStock, setBulkTrackStock] = useState<'' | 'true' | 'false'>('');
  const [bulkUndoSnapshot, setBulkUndoSnapshot] = useState<
    AiDraftReviewItem[] | null
  >(null);
  const [bulkNotice, setBulkNotice] = useState<string | null>(null);

  const imagesRef = useRef<PreparedImageItem[]>([]);
  const audioRef = useRef<PreparedAudioItem | null>(null);
  imagesRef.current = selectedImages;
  audioRef.current = selectedAudio;

  function stopActiveRecordingHardware() {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore stop errors on teardown
      }
    }
    mediaRecorderRef.current = null;
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    setIsRecording(false);
  }

  function revokeMediaPreviewUrls() {
    for (const img of imagesRef.current) {
      if (img.previewUrl) URL.revokeObjectURL(img.previewUrl);
    }
    if (audioRef.current?.previewUrl) {
      URL.revokeObjectURL(audioRef.current.previewUrl);
    }
  }

  function clearPersistedDraftRecovery() {
    if (typeof window === 'undefined' || !workspaceId) return;
    try {
      window.sessionStorage.removeItem(getDraftRecoveryStorageKey(workspaceId));
    } catch {
      // ignore storage errors
    }
  }

  function resetAllState() {
    stopActiveRecordingHardware();
    revokeMediaPreviewUrls();
    setStep('input');
    setActiveMode('text');
    setTextInput('');
    setSelectedImages([]);
    setSpreadsheetPreview(null);
    setSelectedAudio(null);
    setRecordingSeconds(0);
    setAnalyzing(false);
    setAnalysisProgress(null);
    setFailedAnalysisBatches([]);
    setInputError(null);
    setAiResponseMeta(null);
    setDrafts([]);
    setReviewFilter('all');
    setSavingBatch(false);
    setBatchSummary(null);
    setBulkPanelOpen(false);
    setBulkCategory('');
    setBulkSaleUnit('');
    setBulkPackageType('');
    setBulkUnitsPerPackage('');
    setBulkBrand('');
    setBulkActive('');
    setBulkTrackStock('');
    setBulkUndoSnapshot(null);
    setBulkNotice(null);
  }

  useEffect(() => {
    if (!open) {
      resetAllState();
    } else if (typeof window !== 'undefined' && workspaceId) {
      try {
        const raw = window.sessionStorage.getItem(
          getDraftRecoveryStorageKey(workspaceId),
        );
        setRecoverableSnapshot(parseRecoverableDrafts(raw, workspaceId));
      } catch {
        setRecoverableSnapshot(null);
      }
    }
    return () => {
      stopActiveRecordingHardware();
      revokeMediaPreviewUrls();
    };
  }, [open, workspaceId]);

  useEffect(() => {
    if (!open || typeof window === 'undefined' || !workspaceId) return;
    if (step !== 'review' && step !== 'result') return;
    try {
      const key = getDraftRecoveryStorageKey(workspaceId);
      const serialized = serializeRecoverableDrafts({
        tenantId: workspaceId,
        segment: aiResponseMeta?.segment ?? businessSegment,
        drafts: drafts as unknown as Array<
          Record<string, unknown> & { saveStatus?: unknown }
        >,
      });
      if (serialized) {
        window.sessionStorage.setItem(key, serialized);
      } else {
        window.sessionStorage.removeItem(key);
      }
    } catch {
      // ignore sessionStorage quota failures
    }
  }, [open, workspaceId, step, drafts, aiResponseMeta?.segment, businessSegment]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !analyzing && !savingBatch) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, analyzing, savingBatch, onClose]);

  const effectiveSegment: BusinessSegment = aiResponseMeta?.segment ?? businessSegment;

  const validationsById = useMemo(() => {
    const map = new Map<
      string,
      ReturnType<typeof evaluateDraftItemValidation>
    >();
    for (const item of drafts) {
      map.set(
        item.localId,
        evaluateDraftItemValidation(
          item,
          drafts,
          existingProducts,
          effectiveSegment,
          selectableCategories,
        ),
      );
    }
    return map;
  }, [drafts, existingProducts, effectiveSegment, selectableCategories]);

  const reviewStats = useMemo(() => {
    let selectedCount = 0;
    let readySelectedCount = 0;
    let missingCount = 0;
    let needsCorrectionCount = 0;
    let duplicateCount = 0;
    let aiSuggestedCount = 0;
    let unsavedCount = 0;
    let savedCount = 0;

    for (const item of drafts) {
      if (item.saveStatus === 'saved') {
        savedCount += 1;
        continue;
      }
      unsavedCount += 1;
      const val = validationsById.get(item.localId);
      if (!val) continue;
      const hasHardIssue =
        val.missingFields.length > 0 || val.fieldErrors.length > 0;
      const hasConflict =
        Boolean(val.duplicateCatalogMatch) ||
        val.batchDuplicateName ||
        Boolean(val.similarCatalogMatch) ||
        Boolean(val.similarBatchMatch);
      const hasAiSuggestion =
        item.suggestedFields.length > 0 ||
        Boolean(val.suggestedCategoryHint) ||
        Boolean(val.suggestedUnitHint);

      if (val.missingFields.length > 0) missingCount += 1;
      if (hasHardIssue || val.needsAttention) needsCorrectionCount += 1;
      if (hasConflict) duplicateCount += 1;
      if (hasAiSuggestion) aiSuggestedCount += 1;
      if (item.selected) {
        selectedCount += 1;
        if (val.isReadyToSave) readySelectedCount += 1;
      }
    }

    return {
      total: drafts.length,
      selectedCount,
      readySelectedCount,
      missingCount,
      needsCorrectionCount,
      duplicateCount,
      aiSuggestedCount,
      unsavedCount,
      savedCount,
    };
  }, [drafts, validationsById]);

  const filteredDrafts = useMemo(() => {
    return drafts.filter((item) => {
      if (reviewFilter === 'all') return true;
      const val = validationsById.get(item.localId);
      if (reviewFilter === 'unsaved') return item.saveStatus !== 'saved';
      if (item.saveStatus === 'saved') return false;
      if (!val) return true;
      if (reviewFilter === 'ready') return val.isReadyToSave;
      if (reviewFilter === 'fix') {
        return (
          val.missingFields.length > 0 ||
          val.fieldErrors.length > 0 ||
          val.needsAttention
        );
      }
      if (reviewFilter === 'duplicates') {
        return (
          Boolean(val.duplicateCatalogMatch) ||
          val.batchDuplicateName ||
          Boolean(val.similarCatalogMatch) ||
          Boolean(val.similarBatchMatch)
        );
      }
      if (reviewFilter === 'suggested') {
        return (
          item.suggestedFields.length > 0 ||
          Boolean(val.suggestedCategoryHint) ||
          Boolean(val.suggestedUnitHint)
        );
      }
      return true;
    });
  }, [drafts, reviewFilter, validationsById]);

  const totalImagesBytes = useMemo(
    () => selectedImages.reduce((acc, item) => acc + item.byteLength, 0),
    [selectedImages],
  );

  const plannedTextBatchesCount = useMemo(() => {
    const clean = textInput.trim();
    if (!clean) return 0;
    try {
      return splitTextIntoIntakeBatches({
        tenantId: workspaceId || 'preview',
        text: clean,
      }).length;
    } catch {
      return 0;
    }
  }, [textInput, workspaceId]);

  // ---------------- HANDLERS DE ENTRADA ----------------
  async function handleSelectImages(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setInputError(null);

    const remainingSlots = AI_MAX_QUEUED_IMAGES - selectedImages.length;
    if (remainingSlots <= 0) {
      setInputError(`Você já selecionou o máximo de ${AI_MAX_QUEUED_IMAGES} imagens na fila.`);
      return;
    }

    const incoming = Array.from(fileList).slice(0, remainingSlots);
    if (fileList.length > remainingSlots) {
      setInputError(
        `Limite de ${AI_MAX_QUEUED_IMAGES} imagens por envio; apenas as primeiras foram adicionadas.`,
      );
    }

    const nextPrepared: PreparedImageItem[] = [];

    for (const file of incoming) {
      try {
        const buffer = await file.arrayBuffer();
        const previewUrl = URL.createObjectURL(file);
        const prepared = prepareImageBufferForIntake({
          id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          fileName: file.name,
          mimeType: file.type,
          buffer,
          previewUrl,
        });

        if (
          prepared.byteLength > AI_MAX_TOTAL_IMAGES_BYTES
        ) {
          URL.revokeObjectURL(previewUrl);
          setInputError(
            'Cada imagem deve respeitar os limites individuais para envio em lote.',
          );
          break;
        }
        nextPrepared.push(prepared);
      } catch (err) {
        setInputError(
          err instanceof Error ? err.message : 'Falha ao ler imagem selecionada.',
        );
      }
    }

    if (nextPrepared.length > 0) {
      setSelectedImages((prev) => [...prev, ...nextPrepared]);
    }
  }

  function handleRemoveImage(id: string) {
    setSelectedImages((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
    setInputError(null);
  }

  async function handleSelectSpreadsheet(fileList: FileList | null) {
    const file = fileList?.[0];
    if (!file) return;
    setInputError(null);
    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseSpreadsheetBufferToIntakeBatches(
        buffer,
        file.name,
        workspaceId,
      );
      setSpreadsheetPreview(parsed);
    } catch (err) {
      setSpreadsheetPreview(null);
      setInputError(
        err instanceof Error ? err.message : 'Não foi possível ler a planilha.',
      );
    }
  }

  async function handleSelectAudioFile(fileList: FileList | null) {
    const file = fileList?.[0];
    if (!file) return;
    setInputError(null);
    try {
      const buffer = await file.arrayBuffer();
      const previewUrl = URL.createObjectURL(file);
      const prepared = prepareAudioBufferForIntake({
        fileName: file.name,
        mimeType: file.type,
        buffer,
        previewUrl,
      });
      if (selectedAudio?.previewUrl) {
        URL.revokeObjectURL(selectedAudio.previewUrl);
      }
      setSelectedAudio(prepared);
    } catch (err) {
      setInputError(
        err instanceof Error ? err.message : 'Falha ao carregar o arquivo de áudio.',
      );
    }
  }

  async function handleStartAudioRecording() {
    setInputError(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setInputError(
        'Gravação pelo microfone indisponível neste navegador. Você pode enviar um arquivo de áudio logo abaixo.',
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const candidateMimeTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const supportedMime = candidateMimeTypes.find((type) =>
        typeof MediaRecorder.isTypeSupported === 'function'
          ? MediaRecorder.isTypeSupported(type)
          : false,
      );

      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);

      recordingChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordingChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = async () => {
        const rawMime = recorder.mimeType || supportedMime || 'audio/webm';
        const blob = new Blob(recordingChunksRef.current, { type: rawMime });
        recordingChunksRef.current = [];
        if (mediaStreamRef.current) {
          for (const track of mediaStreamRef.current.getTracks()) {
            track.stop();
          }
          mediaStreamRef.current = null;
        }
        if (blob.size <= 0) {
          setInputError('Nenhum som foi capturado na gravação. Tente novamente.');
          return;
        }
        try {
          const buffer = await blob.arrayBuffer();
          const previewUrl = URL.createObjectURL(blob);
          const ext = rawMime.includes('mp4')
            ? 'm4a'
            : rawMime.includes('ogg')
              ? 'ogg'
              : 'webm';
          const prepared = prepareAudioBufferForIntake({
            fileName: `gravacao-produtos.${ext}`,
            mimeType: rawMime,
            buffer,
            previewUrl,
          });
          if (audioRef.current?.previewUrl) {
            URL.revokeObjectURL(audioRef.current.previewUrl);
          }
          setSelectedAudio(prepared);
        } catch (err) {
          setInputError(
            err instanceof Error
              ? err.message
              : 'Erro ao preparar gravação para envio.',
          );
        }
      };

      mediaRecorderRef.current = recorder;
      setRecordingSeconds(0);
      setIsRecording(true);
      recorder.start();

      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => {
          if (prev + 1 >= 120) {
            stopActiveRecordingHardware();
            return 120;
          }
          return prev + 1;
        });
      }, 1000);
    } catch (err) {
      stopActiveRecordingHardware();
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setInputError(
          'Permissão do microfone negada. Libere o acesso no navegador ou envie um arquivo de áudio.',
        );
      } else if (errName === 'NotFoundError') {
        setInputError(
          'Nenhum microfone detectado. Envie um arquivo de áudio gravado.',
        );
      } else {
        setInputError(
          'Não foi possível iniciar a gravação de áudio. Tente enviar um arquivo.',
        );
      }
    }
  }

  function handleStopAudioRecording() {
    stopActiveRecordingHardware();
  }

  function handleRemoveAudio() {
    if (selectedAudio?.previewUrl) URL.revokeObjectURL(selectedAudio.previewUrl);
    setSelectedAudio(null);
    setInputError(null);
  }

  // ---------------- ANÁLISE VIA EDGE FUNCTION (COM SUPORTE A LOTES GRANDES) ----------------
  async function handleAnalyzeSubmit() {
    if (analyzing || isRecording) return;
    setInputError(null);

    let batches: IntakeAnalysisBatchSpec[] = [];

    try {
      if (activeMode === 'text') {
        batches = splitTextIntoIntakeBatches({
          tenantId: workspaceId,
          text: textInput,
        });
      } else if (activeMode === 'image') {
        batches = buildImageIntakeBatches({
          tenantId: workspaceId,
          images: selectedImages,
        });
      } else if (activeMode === 'spreadsheet') {
        if (!spreadsheetPreview) {
          setInputError('Selecione uma planilha CSV ou Excel (.xlsx) válida.');
          return;
        }
        batches = spreadsheetPreview.batches.map((b) => ({
          batchIndex: b.batchIndex,
          label:
            spreadsheetPreview.batches.length > 1
              ? `Linhas ${b.startRow}–${b.endRow}`
              : 'Planilha completa',
          sourceItemEstimate: b.payload.rows?.length ?? 1,
          payload: {
            tenantId: workspaceId,
            mode: 'spreadsheet',
            spreadsheet: b.payload,
          },
        }));
      } else {
        if (!selectedAudio) {
          setInputError('Grave ou envie um arquivo de áudio antes de analisar.');
          return;
        }
        batches = [
          {
            batchIndex: 0,
            label: 'Áudio enviado',
            sourceItemEstimate: 1,
            payload: {
              tenantId: workspaceId,
              mode: 'audio',
              audio: {
                mimeType: selectedAudio.mimeType,
                dataBase64: selectedAudio.dataBase64,
              },
            },
          },
        ];
      }
    } catch (err) {
      setInputError(
        err instanceof Error ? err.message : 'Verifique os dados antes de analisar.',
      );
      return;
    }

    setAnalyzing(true);
    setFailedAnalysisBatches([]);
    setAnalysisProgress({
      totalBatches: batches.length,
      completedBatches: 0,
      failedBatchesCount: 0,
      extractedItemsCount: 0,
      currentBatchLabel: batches[0]?.label ?? 'Iniciando',
    });

    try {
      const result = await executeChunkedIntakeAnalysis(
        batches,
        onAnalyzeRequest,
        (progress) => setAnalysisProgress(progress),
      );

      if (result.items.length === 0 && result.failedBatches.length > 0) {
        setInputError(result.failedBatches[0].error);
        return;
      }

      const resolvedSeg = result.segment ?? businessSegment;
      const nextDrafts = buildDraftReviewItemsFromChunkedEntries(
        result.items,
        resolvedSeg,
      );

      setAiResponseMeta({
        segment: resolvedSeg,
        transcription:
          result.transcriptions.length > 0
            ? result.transcriptions.join('\n')
            : null,
        warnings: result.warnings,
      });
      setFailedAnalysisBatches(result.failedBatches);
      setDrafts(nextDrafts);
      setReviewFilter('all');
      setBulkUndoSnapshot(null);
      setBulkNotice(null);
      setBatchSummary(null);
      setRecoverableSnapshot(null);
      setStep('review');
    } catch (err) {
      setInputError(
        err instanceof Error
          ? err.message
          : 'Não foi possível analisar os dados enviados.',
      );
    } finally {
      setAnalyzing(false);
      setAnalysisProgress(null);
    }
  }

  async function handleRetryFailedAnalysisBatches() {
    if (analyzing || failedAnalysisBatches.length === 0) return;
    setAnalyzing(true);
    const pendingBatches = failedAnalysisBatches.map((f) => f.batch);
    setAnalysisProgress({
      totalBatches: pendingBatches.length,
      completedBatches: 0,
      failedBatchesCount: 0,
      extractedItemsCount: 0,
      currentBatchLabel: pendingBatches[0]?.label ?? 'Reprocessando',
    });

    try {
      const retryRes = await executeChunkedIntakeAnalysis(
        pendingBatches,
        onAnalyzeRequest,
        (progress) => setAnalysisProgress(progress),
      );
      const resolvedSeg =
        retryRes.segment ?? aiResponseMeta?.segment ?? businessSegment;
      if (retryRes.items.length > 0) {
        setDrafts((prev) => {
          const { mergedDrafts } = mergeRecoveredBatchItemsIntoDrafts(
            prev,
            retryRes.items,
            resolvedSeg,
          );
          return mergedDrafts;
        });
      }
      setFailedAnalysisBatches(retryRes.failedBatches);
      if (retryRes.warnings.length > 0) {
        setAiResponseMeta((prev) =>
          prev
            ? {
                ...prev,
                warnings: Array.from(new Set([...prev.warnings, ...retryRes.warnings])),
              }
            : prev,
        );
      }
      setBulkNotice(
        retryRes.items.length > 0
          ? `${retryRes.items.length} produto(s) recuperado(s) sem alterar suas edições manuais.`
          : 'Nenhum novo item retornado nos lotes reprocessados.',
      );
    } finally {
      setAnalyzing(false);
      setAnalysisProgress(null);
    }
  }

  function handleRestoreRecoverableDrafts() {
    if (!recoverableSnapshot) return;
    const restored = (recoverableSnapshot.drafts as unknown as AiDraftReviewItem[]).map(
      (d) => ({
        ...d,
        userEditedFields: Array.isArray(d.userEditedFields)
          ? d.userEditedFields
          : [],
        acknowledgedSimilarityKeys: Array.isArray(d.acknowledgedSimilarityKeys)
          ? d.acknowledgedSimilarityKeys
          : [],
        batchIndex: typeof d.batchIndex === 'number' ? d.batchIndex : 0,
        batchLabel: typeof d.batchLabel === 'string' ? d.batchLabel : 'Recuperado',
        traceKey: typeof d.traceKey === 'string' ? d.traceKey : d.localId,
      }),
    );
    setAiResponseMeta({
      segment: recoverableSnapshot.segment,
      transcription: null,
      warnings: [],
    });
    setDrafts(restored);
    setFailedAnalysisBatches([]);
    setRecoverableSnapshot(null);
    setStep('review');
  }

  function handleDiscardRecoverableDrafts() {
    clearPersistedDraftRecovery();
    setRecoverableSnapshot(null);
  }

  // ---------------- REVISÃO, EDIÇÃO EM MASSA & SALVAMENTO EM LOTE ----------------
  function updateDraftField<K extends keyof AiDraftReviewItem>(
    localId: string,
    field: K,
    value: AiDraftReviewItem[K],
  ) {
    setDrafts((prev) =>
      prev.map((item) => {
        if (item.localId !== localId) return item;
        const trackManual =
          field !== 'selected' && field !== 'acknowledgedSimilarityKeys';
        const fieldName = String(field);
        const nextUserEdited = trackManual
          ? item.userEditedFields.includes(fieldName)
            ? item.userEditedFields
            : [...item.userEditedFields, fieldName]
          : item.userEditedFields;
        const nextSuggested = trackManual
          ? item.suggestedFields.filter((f) => f !== fieldName)
          : item.suggestedFields;

        return {
          ...item,
          [field]: value,
          userEditedFields: nextUserEdited,
          suggestedFields: nextSuggested,
          saveStatus: item.saveStatus === 'error' ? 'pending' : item.saveStatus,
          saveError: item.saveStatus === 'error' ? undefined : item.saveError,
        };
      }),
    );
  }

  function acknowledgeSimilarityMatch(localId: string, ackKey: string) {
    setDrafts((prev) =>
      prev.map((item) => {
        if (item.localId !== localId) return item;
        const current = item.acknowledgedSimilarityKeys ?? [];
        if (current.includes(ackKey)) return item;
        return {
          ...item,
          acknowledgedSimilarityKeys: [...current, ackKey],
        };
      }),
    );
  }

  function applySingleUnitHint(localId: string, hint: UnitAndPackageSuggestion) {
    setDrafts((prev) =>
      prev.map((item) => {
        if (item.localId !== localId) return item;
        return {
          ...item,
          saleUnit: hint.saleUnit ?? item.saleUnit,
          packageType: hint.packageType ?? item.packageType,
          unitsPerPackage: hint.unitsPerPackage ?? item.unitsPerPackage,
          volumeValue:
            effectiveSegment === 'adega' && hint.volumeValue
              ? hint.volumeValue
              : item.volumeValue,
          volumeUnit:
            effectiveSegment === 'adega' && hint.volumeUnit
              ? hint.volumeUnit
              : item.volumeUnit,
          userEditedFields: Array.from(
            new Set([
              ...item.userEditedFields,
              ...(hint.saleUnit ? ['saleUnit'] : []),
              ...(hint.packageType ? ['packageType'] : []),
              ...(hint.unitsPerPackage ? ['unitsPerPackage'] : []),
            ]),
          ),
        };
      }),
    );
  }

  function removeDraftItem(localId: string) {
    setDrafts((prev) => prev.filter((item) => item.localId !== localId));
  }

  function handleBulkSelectScope(
    scope: 'visible' | 'none' | 'pending' | 'missing_category',
  ) {
    const visibleIds = new Set(filteredDrafts.map((d) => d.localId));
    setDrafts((prev) =>
      prev.map((item) => {
        if (item.saveStatus === 'saved') return item;
        if (scope === 'none') return { ...item, selected: false };
        if (scope === 'visible') {
          return visibleIds.has(item.localId) ? { ...item, selected: true } : item;
        }
        if (scope === 'pending') {
          return { ...item, selected: true };
        }
        if (scope === 'missing_category') {
          return { ...item, selected: item.category.trim().length === 0 };
        }
        return item;
      }),
    );
  }

  function handleApplyBulkEdit() {
    const patch: BulkEditPatch = {
      ...(bulkCategory.trim() ? { category: bulkCategory.trim() } : {}),
      ...(bulkSaleUnit ? { saleUnit: bulkSaleUnit } : {}),
      ...(bulkPackageType ? { packageType: bulkPackageType } : {}),
      ...(bulkUnitsPerPackage.trim()
        ? { unitsPerPackage: bulkUnitsPerPackage.trim() }
        : {}),
      ...(effectiveSegment === 'adega' && bulkBrand.trim()
        ? { brand: bulkBrand.trim() }
        : {}),
      ...(bulkActive !== '' ? { active: bulkActive === 'true' } : {}),
      ...(effectiveSegment === 'adega' && bulkTrackStock !== ''
        ? { trackStock: bulkTrackStock === 'true' }
        : {}),
    };

    if (Object.keys(patch).length === 0) {
      setBulkNotice('Escolha ao menos um campo acima antes de aplicar em massa.');
      return;
    }

    setBulkUndoSnapshot(drafts);
    const { updatedDrafts, affectedCount } = applyBulkEditToDrafts(
      drafts,
      patch,
      effectiveSegment,
    );
    setDrafts(updatedDrafts);
    setBulkNotice(
      affectedCount > 0
        ? `Edição em massa aplicada em ${affectedCount} rascunho(s) selecionado(s).`
        : 'Nenhum rascunho selecionado elegível para atualização.',
    );
  }

  function handleApplyAiSuggestionsBulk() {
    setBulkUndoSnapshot(drafts);
    const { updatedDrafts, appliedCount } = applyAiOrganizationSuggestionsToDrafts(
      drafts,
      {
        segment: effectiveSegment,
        selectableCategories,
        existingProducts,
        onlySelected: true,
      },
    );
    setDrafts(updatedDrafts);
    setBulkNotice(
      appliedCount > 0
        ? `Sugestões da IA aplicadas em ${appliedCount} rascunho(s) sem sobrescrever seus ajustes manuais.`
        : 'Nenhuma sugestão pendente para os itens selecionados.',
    );
  }

  function handleRemoveSelectedDrafts() {
    const removableCount = drafts.filter(
      (d) => d.selected && d.saveStatus !== 'saved',
    ).length;
    if (removableCount === 0) return;
    setBulkUndoSnapshot(drafts);
    setDrafts((prev) =>
      prev.filter((d) => !(d.selected && d.saveStatus !== 'saved')),
    );
    setBulkNotice(`${removableCount} rascunho(s) selecionado(s) removido(s).`);
  }

  function handleUndoBulkEdit() {
    if (!bulkUndoSnapshot) return;
    setDrafts(bulkUndoSnapshot);
    setBulkUndoSnapshot(null);
    setBulkNotice('Última edição em massa desfeita.');
  }

  function handleCancelWithoutSaving() {
    clearPersistedDraftRecovery();
    onClose();
  }

  async function handleConfirmBatchSave() {
    if (savingBatch) return;
    const pendingSelected = drafts.filter(
      (d) => d.selected && d.saveStatus !== 'saved',
    );
    if (pendingSelected.length === 0) return;

    setSavingBatch(true);
    try {
      const summary = await saveAiDraftBatch(drafts, {
        segment: effectiveSegment,
        existingProducts,
        onCreateProduct,
        onSaveAdegaIntegratedProduct:
          effectiveSegment === 'adega' ? onSaveAdegaIntegratedProduct : undefined,
        onItemResult: (outcome) => {
          setDrafts((prev) =>
            prev.map((item) => {
              if (item.localId !== outcome.localId) return item;
              if (outcome.status === 'saved') {
                return {
                  ...item,
                  saveStatus: 'saved',
                  saveError: undefined,
                  savedProductId: outcome.productId,
                };
              }
              return {
                ...item,
                saveStatus: 'error',
                saveError: outcome.error,
              };
            }),
          );
        },
      });

      setBatchSummary(summary);
      if (summary.savedCount > 0) {
        await onBatchCompleted?.();
      }
      setStep('result');
    } finally {
      setSavingBatch(false);
    }
  }

  if (!open) return null;

  const allowedSaleUnits =
    effectiveSegment === 'lanchonete'
      ? LEGACY_PRODUCT_SALE_UNITS
      : PRODUCT_SALE_UNITS;

  const canAnalyzeCurrentMode =
    !analyzing &&
    !isRecording &&
    ((activeMode === 'text' && textInput.trim().length > 0) ||
      (activeMode === 'image' && selectedImages.length > 0) ||
      (activeMode === 'spreadsheet' && Boolean(spreadsheetPreview)) ||
      (activeMode === 'audio' && Boolean(selectedAudio)));

  const modalContent = (
    <div
      className="fixed inset-0 z-[100] bg-[#172033]/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mgw-ai-modal-title"
    >
      <div className="w-full max-w-4xl bg-white border border-[#E8EAF0] rounded-2xl shadow-2xl overflow-hidden my-auto flex flex-col max-h-[92vh]">
        {/* Cabeçalho do modal */}
        <div className="px-5 py-4 border-b border-[#E8EAF0] flex items-center justify-between gap-4 bg-white shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-[#B38300] flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h2
                  id="mgw-ai-modal-title"
                  className="text-base sm:text-lg font-extrabold text-[#172033] tracking-tight truncate"
                >
                  MGW AI · Cadastro Assistido de Produtos
                </h2>
                <p className="text-xs text-[#778094] truncate">
                  {step === 'input' &&
                    `Segmento ${isAdega ? 'Adega' : 'Lanchonete'} · Envie texto, fotos, planilha ou áudio para extrair rascunhos`}
                  {step === 'review' &&
                    'Revise e corrija todos os campos antes de confirmar o cadastro'}
                  {step === 'result' &&
                    'Resumo do processamento em lote no seu catálogo'}
                </p>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={analyzing || savingBatch}
            aria-label="Fechar assistente MGW AI"
            className="w-10 h-10 rounded-xl border border-[#E8EAF0] hover:border-[#D5D9E4] bg-white text-[#778094] hover:text-[#172033] flex items-center justify-center cursor-pointer disabled:opacity-50 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Corpo com rolagem */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1 bg-[#F7F8FC]/60">
          {step === 'input' && (
            <>
              {/* Navegação das 4 modalidades */}
              <div
                role="tablist"
                aria-label="Forma de envio para o MGW AI"
                className="inline-flex flex-wrap p-1 bg-white border border-[#E8EAF0] rounded-xl gap-1"
              >
                {INPUT_MODE_TABS.map((tab) => {
                  const Icon = tab.icon;
                  const active = activeMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      disabled={analyzing || isRecording}
                      onClick={() => {
                        setActiveMode(tab.id);
                        setInputError(null);
                      }}
                      className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50 ${
                        active
                          ? 'bg-[#FFF2BE] text-[#172033] font-bold shadow-[inset_0_0_0_1px_rgba(245,185,0,0.28)]'
                          : 'text-[#778094] hover:text-[#172033]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Erro de entrada ou API */}
              {inputError && (
                <div
                  role="alert"
                  className="px-4 py-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs sm:text-sm text-[#B91C1C] flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{inputError}</span>
                </div>
              )}

              {/* Recuperação de rascunhos não salvos deste estabelecimento */}
              {recoverableSnapshot && (
                <div className="bg-white border border-[#FDE68A] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-xs sm:text-sm font-bold text-[#172033]">
                      Rascunhos pendentes encontrados ({recoverableSnapshot.drafts.length})
                    </p>
                    <p className="text-xs text-[#778094]">
                      Há itens analisados anteriormente neste estabelecimento que ainda não foram salvos no catálogo.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleDiscardRecoverableDrafts}
                      className="mgw-btn-secondary whitespace-nowrap shrink-0"
                    >
                      Descartar
                    </button>
                    <button
                      type="button"
                      onClick={handleRestoreRecoverableDrafts}
                      className="mgw-btn-primary whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Continuar revisão</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Modalidade 1: Texto */}
              {activeMode === 'text' && (
                <div className="bg-white border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="mgw-ai-text-input"
                      className="text-xs sm:text-sm font-bold text-[#172033]"
                    >
                      Descreva ou cole sua lista de produtos
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-[#778094]">
                      {textInput.length.toLocaleString('pt-BR')} /{' '}
                      {AI_BATCH_TEXT_TOTAL_MAX_CHARS.toLocaleString('pt-BR')}
                      {plannedTextBatchesCount > 1
                        ? ` · ${plannedTextBatchesCount} lotes internos`
                        : ''}
                    </span>
                  </div>

                  <textarea
                    id="mgw-ai-text-input"
                    rows={7}
                    maxLength={AI_BATCH_TEXT_TOTAL_MAX_CHARS}
                    value={textInput}
                    onChange={(e) => {
                      setTextInput(e.target.value);
                      if (inputError) setInputError(null);
                    }}
                    placeholder={
                      isAdega
                        ? 'Exemplo:\nHeineken Long Neck 330ml - Cervejas - R$ 9,50\nGin Rocks 1L - Destilados - R$ 48,00 (custo R$ 31,00)\nGelo de Coco Pacote 5kg - Gelo & Carvão - R$ 14,00'
                        : 'Exemplo:\nX-Salada Especial - Lanches - R$ 28,00\nPorção de Batata Frita Grande - Porções - R$ 32,00\nCoca-Cola Lata 350ml - Bebidas - R$ 7,00'
                    }
                    className="w-full p-3.5 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] focus:bg-white focus:border-[#F5B900] focus:outline-none text-xs sm:text-sm text-[#172033] placeholder:text-[#778094] leading-relaxed"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#778094]">
                    <span>
                      Listas grandes são divididas automaticamente em blocos seguros para preservar todos os itens. Preços ou categorias ausentes ficam marcados na revisão.
                    </span>
                    {textInput.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setTextInput('')}
                        className="text-xs font-semibold text-[#778094] hover:text-[#172033] cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Limpar texto
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Modalidade 2: Imagem */}
              {activeMode === 'image' && (
                <div className="bg-white border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs sm:text-sm font-bold text-[#172033]">
                        Fotos de cardápio, anotações ou tabelas de preço
                      </p>
                      <p className="text-xs text-[#778094]">
                        Envie até {AI_MAX_QUEUED_IMAGES} imagens (JPG, PNG ou WebP · processadas em blocos de até 3 por análise).
                      </p>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-[#778094]">
                      {selectedImages.length} / {AI_MAX_QUEUED_IMAGES} selecionadas ·{' '}
                      {formatBytesCompact(totalImagesBytes)}
                    </span>
                  </div>

                  <label className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#D5D9E4] hover:border-[#F5B900] bg-[#F7F8FC] px-4 py-6 cursor-pointer transition-colors text-center">
                    <Upload className="w-5 h-5 text-[#778094]" aria-hidden="true" />
                    <span className="text-xs sm:text-sm font-semibold text-[#172033]">
                      Selecionar imagens do dispositivo
                    </span>
                    <span className="text-[11px] text-[#778094]">
                      Formatos aceitos: JPG, PNG e WebP
                    </span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      disabled={analyzing || selectedImages.length >= AI_MAX_QUEUED_IMAGES}
                      onChange={(e) => {
                        void handleSelectImages(e.target.files);
                        e.target.value = '';
                      }}
                      className="sr-only"
                    />
                  </label>

                  {selectedImages.length > 0 && (
                    <ul className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {selectedImages.map((img) => (
                        <li
                          key={img.id}
                          className="border border-[#E8EAF0] rounded-xl overflow-hidden bg-white flex flex-col"
                        >
                          <div className="h-28 bg-[#F7F8FC] border-b border-[#E8EAF0] overflow-hidden flex items-center justify-center">
                            {img.previewUrl ? (
                              <img
                                src={img.previewUrl}
                                alt={img.fileName}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <ImageIcon className="w-5 h-5 text-[#778094]" />
                            )}
                          </div>
                          <div className="p-2.5 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[#172033] truncate">
                                {img.fileName}
                              </p>
                              <p className="text-[11px] font-mono tabular-nums text-[#778094]">
                                {formatBytesCompact(img.byteLength)}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemoveImage(img.id)}
                              aria-label={`Remover ${img.fileName}`}
                              className="w-8 h-8 rounded-lg border border-[#E8EAF0] hover:border-[#FECACA] hover:bg-[#FEF2F2] text-[#778094] hover:text-[#B91C1C] flex items-center justify-center cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* Modalidade 3: Planilha CSV / XLSX */}
              {activeMode === 'spreadsheet' && (
                <div className="bg-white border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 space-y-4">
                  <div>
                    <p className="text-xs sm:text-sm font-bold text-[#172033]">
                      Importar planilha CSV ou Excel
                    </p>
                    <p className="text-xs text-[#778094]">
                      Aceita arquivos .csv, .xlsx e .xls com até {AI_BATCH_SPREADSHEET_MAX_TOTAL_ROWS} linhas (divididos automaticamente em lotes internos seguros).
                    </p>
                  </div>

                  {!spreadsheetPreview ? (
                    <label className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#D5D9E4] hover:border-[#F5B900] bg-[#F7F8FC] px-4 py-6 cursor-pointer transition-colors text-center">
                      <FileSpreadsheet
                        className="w-5 h-5 text-[#778094]"
                        aria-hidden="true"
                      />
                      <span className="text-xs sm:text-sm font-semibold text-[#172033]">
                        Escolher arquivo CSV ou XLSX
                      </span>
                      <span className="text-[11px] text-[#778094]">
                        Máximo de {AI_BATCH_SPREADSHEET_MAX_TOTAL_ROWS} linhas e 25 colunas por importação
                      </span>
                      <input
                        type="file"
                        accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                        disabled={analyzing}
                        onChange={(e) => {
                          void handleSelectSpreadsheet(e.target.files);
                          e.target.value = '';
                        }}
                        className="sr-only"
                      />
                    </label>
                  ) : (
                    <div className="border border-[#E8EAF0] rounded-xl overflow-hidden bg-white">
                      <div className="px-3.5 py-2.5 bg-[#F7F8FC] border-b border-[#E8EAF0] flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#172033] truncate">
                            {spreadsheetPreview.fileName}
                          </p>
                          <p className="text-[11px] text-[#778094] font-mono tabular-nums">
                            Aba {spreadsheetPreview.sheetName} ·{' '}
                            {spreadsheetPreview.totalDataRows} linha(s) pronta(s) ·{' '}
                            {spreadsheetPreview.batches.length} lote(s) interno(s)
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSpreadsheetPreview(null)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-[#E8EAF0] bg-white hover:border-[#FECACA] hover:text-[#B91C1C] text-xs font-semibold text-[#778094] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remover</span>
                        </button>
                      </div>

                      <div className="overflow-x-auto max-h-48">
                        <table className="w-full text-left border-collapse text-xs">
                          {spreadsheetPreview.headers.length > 0 && (
                            <thead className="bg-[#F7F8FC] border-b border-[#E8EAF0] text-[#778094]">
                              <tr>
                                {spreadsheetPreview.headers.slice(0, 8).map((h, idx) => (
                                  <th
                                    key={idx}
                                    className="px-3 py-2 font-semibold whitespace-nowrap"
                                  >
                                    {h || `Col ${idx + 1}`}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                          )}
                          <tbody className="divide-y divide-[#E8EAF0] text-[#172033]">
                            {spreadsheetPreview.previewRows.map((row, rIdx) => (
                              <tr key={rIdx}>
                                {row.slice(0, 8).map((cell, cIdx) => (
                                  <td
                                    key={cIdx}
                                    className="px-3 py-2 whitespace-nowrap max-w-[180px] truncate font-mono tabular-nums"
                                  >
                                    {cell || '—'}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {spreadsheetPreview.totalDataRows > 5 && (
                        <div className="px-3.5 py-2 border-t border-[#E8EAF0] bg-[#F7F8FC] text-[11px] text-[#778094] font-mono tabular-nums">
                          Prévia de 5 de {spreadsheetPreview.totalDataRows} linhas.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Modalidade 4: Áudio */}
              {activeMode === 'audio' && (
                <div className="bg-white border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 space-y-4">
                  <div>
                    <p className="text-xs sm:text-sm font-bold text-[#172033]">
                      Ditar produtos por voz ou enviar gravação
                    </p>
                    <p className="text-xs text-[#778094]">
                      Fale pausadamente o nome, categoria e preço de cada produto (até 2 min ou 6 MB).
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {!isRecording ? (
                      <button
                        type="button"
                        disabled={analyzing}
                        onClick={() => void handleStartAudioRecording()}
                        className="mgw-btn-secondary min-h-[42px] inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Mic className="w-4 h-4 text-[#D97706]" aria-hidden="true" />
                        <span>Gravar pelo microfone</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleStopAudioRecording}
                        className="min-h-[42px] px-4 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                        <span className="font-mono tabular-nums">
                          Parar gravação ({String(Math.floor(recordingSeconds / 60)).padStart(2, '0')}:
                          {String(recordingSeconds % 60).padStart(2, '0')})
                        </span>
                      </button>
                    )}

                    <label className="min-h-[42px] px-4 rounded-xl border border-[#E8EAF0] hover:border-[#F5B900] bg-[#F7F8FC] text-xs font-semibold text-[#172033] inline-flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0">
                      <Upload className="w-4 h-4 text-[#778094]" aria-hidden="true" />
                      <span>Enviar arquivo de áudio</span>
                      <input
                        type="file"
                        accept="audio/webm,audio/mp4,audio/mpeg,audio/mp3,audio/ogg,audio/wav,.m4a,.mp3,.ogg,.wav,.webm"
                        disabled={analyzing || isRecording}
                        onChange={(e) => {
                          void handleSelectAudioFile(e.target.files);
                          e.target.value = '';
                        }}
                        className="sr-only"
                      />
                    </label>
                  </div>

                  {selectedAudio && (
                    <div className="border border-[#E8EAF0] rounded-xl p-3.5 bg-[#F7F8FC] space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#172033] truncate">
                            {selectedAudio.fileName}
                          </p>
                          <p className="text-[11px] font-mono tabular-nums text-[#778094]">
                            {selectedAudio.mimeType} ·{' '}
                            {formatBytesCompact(selectedAudio.byteLength)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleRemoveAudio}
                          aria-label="Remover áudio selecionado"
                          className="min-h-[34px] px-2.5 rounded-lg border border-[#E8EAF0] bg-white hover:border-[#FECACA] hover:text-[#B91C1C] text-xs font-semibold text-[#778094] inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remover</span>
                        </button>
                      </div>
                      {selectedAudio.previewUrl && (
                        <audio
                          controls
                          src={selectedAudio.previewUrl}
                          className="w-full h-9"
                        />
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Estado de processamento com progresso em lotes */}
              {analyzing && (
                <div
                  role="status"
                  aria-live="polite"
                  className="bg-white border border-[#FDE68A] rounded-2xl p-4 space-y-2.5 text-xs sm:text-sm text-[#172033]"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Loader2 className="w-5 h-5 text-[#D97706] animate-spin shrink-0" />
                      <div className="min-w-0">
                        <p className="font-bold truncate">
                          Analisando{' '}
                          {analysisProgress && analysisProgress.totalBatches > 1
                            ? `${analysisProgress.currentBatchLabel}`
                            : activeMode === 'audio'
                              ? 'e transcrevendo áudio'
                              : 'informações'}{' '}
                          no servidor...
                        </p>
                        <p className="text-xs text-[#778094]">
                          Nada será gravado no catálogo até você revisar e aprovar os itens.
                        </p>
                      </div>
                    </div>
                    {analysisProgress && (
                      <span className="text-xs font-mono tabular-nums text-[#778094] whitespace-nowrap shrink-0">
                        {analysisProgress.completedBatches}/{analysisProgress.totalBatches} lotes ·{' '}
                        {analysisProgress.extractedItemsCount} itens
                      </span>
                    )}
                  </div>
                  {analysisProgress && analysisProgress.totalBatches > 1 && (
                    <div className="h-1.5 w-full bg-[#F7F8FC] rounded-full overflow-hidden border border-[#E8EAF0]">
                      <div
                        className="h-full bg-[#F5B900] transition-all"
                        style={{
                          width: `${Math.max(
                            8,
                            Math.round(
                              (analysisProgress.completedBatches /
                                Math.max(1, analysisProgress.totalBatches)) *
                                100,
                            ),
                          )}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {step === 'review' && (
            <>
              <datalist id={categoryListId}>
                {selectableCategories.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>

              {/* Resumo de produtividade e rastreabilidade */}
              <div className="bg-white border border-[#E8EAF0] rounded-2xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs sm:text-sm font-bold text-[#172033]">
                    Conferência obrigatória antes do salvamento
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-[#778094]">
                    <span>{reviewStats.total} identificado(s)</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#16A36A] font-semibold">
                      {reviewStats.readySelectedCount} pronto(s)
                    </span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        reviewStats.needsCorrectionCount > 0
                          ? 'text-[#B91C1C] font-semibold'
                          : ''
                      }
                    >
                      {reviewStats.needsCorrectionCount} para correção
                    </span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        reviewStats.duplicateCount > 0
                          ? 'text-[#D97706] font-semibold'
                          : ''
                      }
                    >
                      {reviewStats.duplicateCount} possível(is) duplicidade(s)
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{reviewStats.aiSuggestedCount} com sugestão IA</span>
                    <span aria-hidden="true">·</span>
                    <span>{reviewStats.unsavedCount} não salvo(s)</span>
                  </div>
                </div>

                <p className="text-xs text-[#778094] leading-relaxed">
                  Nenhum item foi gravado no banco ainda. Produtos existentes não têm preços, custos ou saldos substituídos, e produtos novos são salvos sem movimentação automática de estoque.
                </p>

                {/* Recuperação de lotes que falharam durante extração de listas grandes */}
                {failedAnalysisBatches.length > 0 && (
                  <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] flex flex-wrap items-center justify-between gap-2.5 text-xs">
                    <div className="space-y-0.5 text-[#B91C1C]">
                      <p className="font-bold">
                        {failedAnalysisBatches.length} bloco(s) da lista grande falharam na extração ({failedAnalysisBatches.map((f) => f.batch.label).join(', ')}).
                      </p>
                      <p>
                        Os produtos já extraídos foram preservados. Você pode revisar agora ou tentar reprocessar apenas os blocos com falha.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={analyzing || savingBatch}
                      onClick={() => void handleRetryFailedAnalysisBatches()}
                      className="min-h-[36px] px-3 rounded-lg bg-white border border-[#FECACA] text-[#B91C1C] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      {analyzing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>Reprocessar blocos com falha ({failedAnalysisBatches.length})</span>
                    </button>
                  </div>
                )}

                {aiResponseMeta?.transcription && (
                  <details className="pt-1">
                    <summary className="text-xs font-semibold text-[#172033] cursor-pointer">
                      Ver transcrição identificada do áudio
                    </summary>
                    <p className="mt-1.5 p-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] text-xs text-[#172033] leading-relaxed">
                      {aiResponseMeta.transcription}
                    </p>
                  </details>
                )}

                {aiResponseMeta?.warnings && aiResponseMeta.warnings.length > 0 && (
                  <div className="pt-1 space-y-1">
                    {aiResponseMeta.warnings.map((warn, idx) => (
                      <p
                        key={idx}
                        className="text-xs text-[#D97706] flex items-start gap-1.5"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{warn}</span>
                      </p>
                    ))}
                  </div>
                )}
              </div>

              {/* Barra de filtros e edição em massa */}
              {drafts.length > 0 && (
                <div className="bg-white border border-[#E8EAF0] rounded-2xl p-3.5 sm:p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div
                      role="tablist"
                      aria-label="Filtrar rascunhos na revisão"
                      className="inline-flex flex-wrap p-1 bg-[#F7F8FC] border border-[#E8EAF0] rounded-xl gap-1"
                    >
                      {(
                        [
                          { id: 'all', label: `Todos (${drafts.length})` },
                          { id: 'ready', label: 'Prontos' },
                          {
                            id: 'fix',
                            label: `Corrigir (${reviewStats.needsCorrectionCount})`,
                          },
                          {
                            id: 'duplicates',
                            label: `Duplicidades (${reviewStats.duplicateCount})`,
                          },
                          {
                            id: 'suggested',
                            label: `Sugestões IA (${reviewStats.aiSuggestedCount})`,
                          },
                          {
                            id: 'unsaved',
                            label: `Não salvos (${reviewStats.unsavedCount})`,
                          },
                        ] as const
                      ).map((tab) => {
                        const active = reviewFilter === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => setReviewFilter(tab.id)}
                            className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                              active
                                ? 'bg-white text-[#172033] font-bold shadow-sm'
                                : 'text-[#778094] hover:text-[#172033]'
                            }`}
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {bulkUndoSnapshot && (
                        <button
                          type="button"
                          disabled={savingBatch}
                          onClick={handleUndoBulkEdit}
                          className="min-h-[36px] px-3 rounded-lg border border-[#E8EAF0] bg-white hover:border-[#D5D9E4] text-xs font-semibold text-[#172033] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Desfazer lote</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={savingBatch}
                        onClick={() => setBulkPanelOpen((v) => !v)}
                        className={`min-h-[36px] px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                          bulkPanelOpen
                            ? 'bg-[#FFF2BE] border-[#F5B900] text-[#172033]'
                            : 'bg-white border-[#E8EAF0] text-[#172033] hover:border-[#D5D9E4]'
                        }`}
                      >
                        <span>Edição em massa ({reviewStats.selectedCount})</span>
                      </button>
                    </div>
                  </div>

                  {bulkNotice && (
                    <p className="text-xs text-[#16A36A] font-semibold">
                      {bulkNotice}
                    </p>
                  )}

                  {bulkPanelOpen && (
                    <div className="pt-3 border-t border-[#E8EAF0] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleBulkSelectScope('visible')}
                            className="px-2.5 py-1.5 rounded-lg border border-[#E8EAF0] bg-[#F7F8FC] hover:bg-white text-[#172033] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Marcar visíveis
                          </button>
                          <button
                            type="button"
                            onClick={() => handleBulkSelectScope('none')}
                            className="px-2.5 py-1.5 rounded-lg border border-[#E8EAF0] bg-[#F7F8FC] hover:bg-white text-[#778094] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Desmarcar todos
                          </button>
                          <button
                            type="button"
                            onClick={() => handleBulkSelectScope('missing_category')}
                            className="px-2.5 py-1.5 rounded-lg border border-[#E8EAF0] bg-[#F7F8FC] hover:bg-white text-[#172033] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Sem categoria
                          </button>
                          <button
                            type="button"
                            onClick={handleApplyAiSuggestionsBulk}
                            className="px-2.5 py-1.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#172033] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Aplicar sugestões da IA nos selecionados
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={reviewStats.selectedCount === 0}
                          onClick={handleRemoveSelectedDrafts}
                          className="px-2.5 py-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] font-semibold cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          Remover selecionados ({reviewStats.selectedCount})
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                            Categoria em lote
                          </label>
                          <input
                            type="text"
                            list={categoryListId}
                            value={bulkCategory}
                            onChange={(e) => setBulkCategory(e.target.value)}
                            placeholder="Manter atual"
                            className="w-full min-h-[38px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] text-xs text-[#172033] focus:bg-white focus:border-[#F5B900] focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                            Unidade de venda em lote
                          </label>
                          <select
                            value={bulkSaleUnit}
                            onChange={(e) => setBulkSaleUnit(e.target.value)}
                            className="w-full min-h-[38px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] text-xs text-[#172033] focus:bg-white focus:border-[#F5B900] focus:outline-none"
                          >
                            <option value="">Manter atual</option>
                            {allowedSaleUnits.map((u) => (
                              <option key={u} value={u}>
                                {PRODUCT_SALE_UNIT_LABELS[u] || u}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                            Embalagem em lote
                          </label>
                          <select
                            value={bulkPackageType}
                            onChange={(e) =>
                              setBulkPackageType(
                                e.target.value as '' | ProductPackageType,
                              )
                            }
                            className="w-full min-h-[38px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] text-xs text-[#172033] focus:bg-white focus:border-[#F5B900] focus:outline-none"
                          >
                            <option value="">Manter atual</option>
                            {PRODUCT_PACKAGE_TYPES.map((pkg) => (
                              <option key={pkg} value={pkg}>
                                {PRODUCT_PACKAGE_TYPE_LABELS[pkg]}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                            Qtd por embalagem
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={1000}
                            value={bulkUnitsPerPackage}
                            onChange={(e) => setBulkUnitsPerPackage(e.target.value)}
                            placeholder="Manter atual"
                            className="w-full min-h-[38px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] text-xs font-mono tabular-nums text-[#172033] focus:bg-white focus:border-[#F5B900] focus:outline-none"
                          />
                        </div>

                        {effectiveSegment === 'adega' && (
                          <div>
                            <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                              Marca em lote
                            </label>
                            <input
                              type="text"
                              value={bulkBrand}
                              onChange={(e) => setBulkBrand(e.target.value)}
                              placeholder="Manter atual"
                              className="w-full min-h-[38px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] text-xs text-[#172033] focus:bg-white focus:border-[#F5B900] focus:outline-none"
                            />
                          </div>
                        )}

                        <div>
                          <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                            Cardápio digital
                          </label>
                          <select
                            value={bulkActive}
                            onChange={(e) =>
                              setBulkActive(e.target.value as '' | 'true' | 'false')
                            }
                            className="w-full min-h-[38px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] text-xs text-[#172033] focus:bg-white focus:border-[#F5B900] focus:outline-none"
                          >
                            <option value="">Manter atual</option>
                            <option value="true">Disponível</option>
                            <option value="false">Oculto</option>
                          </select>
                        </div>

                        {effectiveSegment === 'adega' && (
                          <div>
                            <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                              Controle de estoque
                            </label>
                            <select
                              value={bulkTrackStock}
                              onChange={(e) =>
                                setBulkTrackStock(
                                  e.target.value as '' | 'true' | 'false',
                                )
                              }
                              className="w-full min-h-[38px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] text-xs text-[#172033] focus:bg-white focus:border-[#F5B900] focus:outline-none"
                            >
                              <option value="">Manter atual</option>
                              <option value="true">Controlar saldo</option>
                              <option value="false">Sem controle</option>
                            </select>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="text-[11px] text-[#778094]">
                          Altera apenas os {reviewStats.selectedCount} rascunho(s) selecionado(s) nesta tela; produtos já salvos no catálogo permanecem intactos.
                        </span>
                        <button
                          type="button"
                          disabled={reviewStats.selectedCount === 0}
                          onClick={handleApplyBulkEdit}
                          className="mgw-btn-primary min-h-[38px] text-xs whitespace-nowrap shrink-0 disabled:opacity-50"
                        >
                          Aplicar nos selecionados ({reviewStats.selectedCount})
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {drafts.length === 0 ? (
                <div className="bg-white border border-[#E8EAF0] rounded-2xl p-8 text-center space-y-3">
                  <p className="text-sm font-bold text-[#172033]">
                    Nenhum produto restante na lista de revisão.
                  </p>
                  <p className="text-xs text-[#778094]">
                    Volte para enviar novos dados ou cancele para usar o cadastro manual.
                  </p>
                  <button
                    type="button"
                    onClick={() => setStep('input')}
                    className="mgw-btn-secondary inline-flex items-center gap-1.5"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Voltar para entrada</span>
                  </button>
                </div>
              ) : filteredDrafts.length === 0 ? (
                <div className="bg-white border border-[#E8EAF0] rounded-2xl p-6 text-center space-y-2">
                  <p className="text-xs sm:text-sm font-bold text-[#172033]">
                    Nenhum rascunho neste filtro.
                  </p>
                  <button
                    type="button"
                    onClick={() => setReviewFilter('all')}
                    className="mgw-btn-secondary text-xs"
                  >
                    Ver todos os rascunhos ({drafts.length})
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredDrafts.map((item, idx) => {
                    const validation = validationsById.get(item.localId)!;
                    const isSaved = item.saveStatus === 'saved';

                    return (
                      <article
                        key={item.localId}
                        className={`bg-white border rounded-2xl p-4 space-y-3 ${
                          isSaved
                            ? 'border-[#A7F3D0] bg-[#ECFDF5]/40'
                            : validation.duplicateCatalogMatch ||
                                validation.missingFields.length > 0 ||
                                validation.fieldErrors.length > 0
                              ? 'border-[#FECACA]'
                              : validation.needsAttention
                                ? 'border-[#FDE68A]'
                                : 'border-[#E8EAF0]'
                        }`}
                      >
                        {/* Cabeçalho do item */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E8EAF0]">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              aria-label={`Incluir item ${idx + 1} no salvamento`}
                              checked={item.selected}
                              disabled={isSaved || savingBatch}
                              onChange={(e) =>
                                updateDraftField(
                                  item.localId,
                                  'selected',
                                  e.target.checked,
                                )
                              }
                              className="w-4 h-4 accent-[#F5B900] cursor-pointer shrink-0"
                            />
                            <span className="text-xs font-bold text-[#172033] font-mono tabular-nums">
                              #{item.sourceIndex + 1}
                            </span>
                            <span className="text-xs text-[#778094] truncate">
                              {isSaved
                                ? 'Salvo no catálogo'
                                : validation.duplicateCatalogMatch
                                  ? `Duplicidade (${validation.duplicateCatalogMatch.matchedName})`
                                  : validation.missingFields.length > 0
                                    ? 'Incompleto · requer preenchimento'
                                    : validation.similarCatalogMatch ||
                                        validation.similarBatchMatch
                                      ? 'Semelhança detectada · confirmar'
                                      : item.aiConfidence === 'low' ||
                                          item.aiAmbiguities.length > 0
                                        ? 'Conferir informações duvidosas'
                                        : 'Pronto para salvar'}
                              {item.batchLabel ? ` · ${item.batchLabel}` : ''}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            {!isSaved && (
                              <button
                                type="button"
                                disabled={savingBatch}
                                onClick={() => removeDraftItem(item.localId)}
                                aria-label={`Remover item ${item.name || idx + 1}`}
                                className="min-h-[34px] px-2.5 rounded-lg border border-[#E8EAF0] hover:border-[#FECACA] hover:bg-[#FEF2F2] text-xs font-semibold text-[#778094] hover:text-[#B91C1C] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Remover</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Alertas explícitos de duplicidade, semelhança, qualidade e sugestões */}
                        {(validation.duplicateCatalogMatch ||
                          validation.similarCatalogMatch ||
                          validation.similarBatchMatch ||
                          validation.missingFields.length > 0 ||
                          validation.fieldErrors.length > 0 ||
                          item.aiAmbiguities.length > 0 ||
                          validation.warnings.length > 0 ||
                          validation.suggestedCategoryHint ||
                          validation.suggestedUnitHint ||
                          validation.isNewCategoryCreation ||
                          validation.qualityReport.missingCostNotice ||
                          item.saveError) && (
                          <div className="space-y-1.5 text-xs">
                            {item.saveError && (
                              <p className="text-[#B91C1C] font-semibold flex items-start gap-1.5">
                                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>Falha ao salvar: {item.saveError}</span>
                              </p>
                            )}
                            {validation.duplicateCatalogMatch && (
                              <p className="text-[#B91C1C] font-semibold flex items-start gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>
                                  Duplicidade exata com produto existente (
                                  {validation.duplicateCatalogMatch.matchType === 'barcode'
                                    ? 'mesmo código de barras'
                                    : 'mesmo nome'}
                                  : &ldquo;{validation.duplicateCatalogMatch.matchedName}&rdquo;). Altere o nome/código ou remova este rascunho.
                                </span>
                              </p>
                            )}
                            {validation.similarCatalogMatch && !isSaved && (
                              <div className="p-2.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex flex-wrap items-center justify-between gap-2 text-[#92400E]">
                                <span className="flex items-start gap-1.5">
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                  <span>{validation.similarCatalogMatch.reason}</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    acknowledgeSimilarityMatch(
                                      item.localId,
                                      `cat:${normalizeTextMatchKey(
                                        validation.similarCatalogMatch!.matchedName,
                                      )}`,
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg border border-[#FDE68A] bg-white text-[#172033] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  Manter como produto diferente
                                </button>
                              </div>
                            )}
                            {validation.similarBatchMatch && !isSaved && (
                              <div className="p-2.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex flex-wrap items-center justify-between gap-2 text-[#92400E]">
                                <span className="flex items-start gap-1.5">
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                  <span>{validation.similarBatchMatch.reason}</span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    acknowledgeSimilarityMatch(
                                      item.localId,
                                      `batch:${normalizeTextMatchKey(
                                        validation.similarBatchMatch!.matchedName,
                                      )}`,
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg border border-[#FDE68A] bg-white text-[#172033] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  Manter mesmo assim
                                </button>
                              </div>
                            )}
                            {validation.suggestedCategoryHint && !isSaved && (
                              <div className="p-2.5 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] flex flex-wrap items-center justify-between gap-2 text-[#172033]">
                                <span>
                                  <strong>Sugestão IA (Categoria):</strong>{' '}
                                  {validation.suggestedCategoryHint.reason}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraftField(
                                      item.localId,
                                      'category',
                                      validation.suggestedCategoryHint!.category,
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg border border-[#E8EAF0] bg-white hover:border-[#F5B900] text-[#172033] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  Usar &ldquo;{validation.suggestedCategoryHint.category}&rdquo;
                                </button>
                              </div>
                            )}
                            {validation.suggestedUnitHint && !isSaved && (
                              <div className="p-2.5 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] flex flex-wrap items-center justify-between gap-2 text-[#172033]">
                                <span>
                                  <strong>Sugestão IA (Unidade):</strong>{' '}
                                  {validation.suggestedUnitHint.reason}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    applySingleUnitHint(
                                      item.localId,
                                      validation.suggestedUnitHint!,
                                    )
                                  }
                                  className="px-2.5 py-1 rounded-lg border border-[#E8EAF0] bg-white hover:border-[#F5B900] text-[#172033] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                                >
                                  Aplicar unidade sugerida
                                </button>
                              </div>
                            )}
                            {validation.isNewCategoryCreation && !isSaved && (
                              <p className="text-[#778094] flex items-start gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0 mt-0.5" />
                                <span>
                                  Categoria &ldquo;{item.category}&rdquo; ainda não existe no estabelecimento e será criada somente se você confirmar o salvamento.
                                </span>
                              </p>
                            )}
                            {validation.missingFields.length > 0 && (
                              <p className="text-[#B91C1C] flex items-start gap-1.5">
                                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>
                                  Campos obrigatórios ausentes:{' '}
                                  {validation.missingFields
                                    .map((f) =>
                                      f === 'name'
                                        ? 'Nome'
                                        : f === 'category'
                                          ? 'Categoria'
                                          : 'Preço de venda',
                                    )
                                    .join(', ')}.
                                </span>
                              </p>
                            )}
                            {validation.fieldErrors.map((err, eIdx) => (
                              <p
                                key={eIdx}
                                className="text-[#B91C1C] flex items-start gap-1.5"
                              >
                                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>{err}</span>
                              </p>
                            ))}
                            {item.aiAmbiguities.map((amb, aIdx) => (
                              <p
                                key={aIdx}
                                className="text-[#D97706] flex items-start gap-1.5"
                              >
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>Dúvida identificada: {amb}</span>
                              </p>
                            ))}
                            {validation.warnings.map((w, wIdx) => (
                              <p
                                key={wIdx}
                                className="text-[#D97706] flex items-start gap-1.5"
                              >
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>{w}</span>
                              </p>
                            ))}
                            {validation.qualityReport.missingCostNotice && !isSaved && (
                              <p className="text-[#778094]">
                                {validation.qualityReport.missingCostNotice}
                              </p>
                            )}
                          </div>
                        )}

                        {/* Formulário editável do item */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                          <div className="lg:col-span-2">
                            <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                              Nome do produto *
                            </label>
                            <input
                              type="text"
                              maxLength={80}
                              disabled={isSaved || savingBatch}
                              value={item.name}
                              onChange={(e) =>
                                updateDraftField(item.localId, 'name', e.target.value)
                              }
                              placeholder="Informe o nome"
                              className={`w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FC] border text-xs sm:text-sm text-[#172033] focus:bg-white focus:outline-none ${
                                validation.missingFields.includes('name')
                                  ? 'border-[#DC2626]'
                                  : 'border-[#E8EAF0] focus:border-[#F5B900]'
                              }`}
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                              Categoria *
                              {item.suggestedFields.includes('category') && (
                                <span className="ml-1 text-[#D97706]">· Sugestão IA</span>
                              )}
                            </label>
                            <input
                              type="text"
                              list={categoryListId}
                              maxLength={60}
                              disabled={isSaved || savingBatch}
                              value={item.category}
                              onChange={(e) =>
                                updateDraftField(
                                  item.localId,
                                  'category',
                                  e.target.value,
                                )
                              }
                              placeholder="Ex.: Lanches ou Cervejas"
                              className={`w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FC] border text-xs sm:text-sm text-[#172033] focus:bg-white focus:outline-none ${
                                validation.missingFields.includes('category')
                                  ? 'border-[#DC2626]'
                                  : 'border-[#E8EAF0] focus:border-[#F5B900]'
                              }`}
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                              Preço de venda (R$) *
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              disabled={isSaved || savingBatch}
                              value={item.unitPrice}
                              onChange={(e) =>
                                updateDraftField(
                                  item.localId,
                                  'unitPrice',
                                  e.target.value,
                                )
                              }
                              placeholder="Não informado"
                              className={`w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FC] border text-xs sm:text-sm font-mono tabular-nums text-[#172033] focus:bg-white focus:outline-none ${
                                validation.missingFields.includes('unitPrice')
                                  ? 'border-[#DC2626]'
                                  : 'border-[#E8EAF0] focus:border-[#F5B900]'
                              }`}
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                              Custo (R$)
                            </label>
                            <input
                              type="text"
                              inputMode="decimal"
                              disabled={isSaved || savingBatch}
                              value={item.costPrice}
                              onChange={(e) =>
                                updateDraftField(
                                  item.localId,
                                  'costPrice',
                                  e.target.value,
                                )
                              }
                              placeholder="Opcional"
                              className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] focus:bg-white focus:border-[#F5B900] focus:outline-none text-xs sm:text-sm font-mono tabular-nums text-[#172033]"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                              Unidade de venda
                            </label>
                            <select
                              disabled={isSaved || savingBatch}
                              value={item.saleUnit}
                              onChange={(e) =>
                                updateDraftField(
                                  item.localId,
                                  'saleUnit',
                                  e.target.value,
                                )
                              }
                              className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] focus:bg-white focus:border-[#F5B900] focus:outline-none text-xs sm:text-sm text-[#172033]"
                            >
                              {allowedSaleUnits.map((u) => (
                                <option key={u} value={u}>
                                  {PRODUCT_SALE_UNIT_LABELS[u] || u}
                                </option>
                              ))}
                              {!(allowedSaleUnits as readonly string[]).includes(
                                item.saleUnit,
                              ) &&
                                item.saleUnit && (
                                  <option value={item.saleUnit}>{item.saleUnit}</option>
                                )}
                            </select>
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                              Embalagem
                            </label>
                            <select
                              disabled={isSaved || savingBatch}
                              value={item.packageType}
                              onChange={(e) =>
                                updateDraftField(
                                  item.localId,
                                  'packageType',
                                  e.target.value as ProductPackageType,
                                )
                              }
                              className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] focus:bg-white focus:border-[#F5B900] focus:outline-none text-xs sm:text-sm text-[#172033]"
                            >
                              {PRODUCT_PACKAGE_TYPES.map((pkg) => (
                                <option key={pkg} value={pkg}>
                                  {PRODUCT_PACKAGE_TYPE_LABELS[pkg]}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                              Qtd por embalagem
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={1000}
                              step={1}
                              disabled={isSaved || savingBatch}
                              value={item.unitsPerPackage}
                              onChange={(e) =>
                                updateDraftField(
                                  item.localId,
                                  'unitsPerPackage',
                                  e.target.value,
                                )
                              }
                              className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] focus:bg-white focus:border-[#F5B900] focus:outline-none text-xs sm:text-sm font-mono tabular-nums text-[#172033]"
                            />
                          </div>

                          {effectiveSegment === 'adega' && (
                            <>
                              <div>
                                <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                                  Marca
                                </label>
                                <input
                                  type="text"
                                  maxLength={80}
                                  disabled={isSaved || savingBatch}
                                  value={item.brand}
                                  onChange={(e) =>
                                    updateDraftField(
                                      item.localId,
                                      'brand',
                                      e.target.value,
                                    )
                                  }
                                  placeholder="Ex.: Heineken"
                                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] focus:bg-white focus:border-[#F5B900] focus:outline-none text-xs sm:text-sm text-[#172033]"
                                />
                              </div>

                              <div>
                                <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                                  Código de barras (EAN)
                                </label>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  maxLength={14}
                                  disabled={isSaved || savingBatch}
                                  value={item.barcode}
                                  onChange={(e) =>
                                    updateDraftField(
                                      item.localId,
                                      'barcode',
                                      e.target.value,
                                    )
                                  }
                                  placeholder="8 a 14 dígitos"
                                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] focus:bg-white focus:border-[#F5B900] focus:outline-none text-xs sm:text-sm font-mono tabular-nums text-[#172033]"
                                />
                              </div>

                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                                    Volume
                                  </label>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    disabled={isSaved || savingBatch}
                                    value={item.volumeValue}
                                    onChange={(e) =>
                                      updateDraftField(
                                        item.localId,
                                        'volumeValue',
                                        e.target.value,
                                      )
                                    }
                                    placeholder="Ex.: 350"
                                    className="w-full min-h-[40px] px-2.5 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] focus:bg-white focus:border-[#F5B900] focus:outline-none text-xs font-mono tabular-nums text-[#172033]"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                                    Unid.
                                  </label>
                                  <select
                                    disabled={isSaved || savingBatch}
                                    value={item.volumeUnit}
                                    onChange={(e) =>
                                      updateDraftField(
                                        item.localId,
                                        'volumeUnit',
                                        e.target.value,
                                      )
                                    }
                                    className="w-full min-h-[40px] px-2 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] focus:bg-white focus:border-[#F5B900] focus:outline-none text-xs text-[#172033]"
                                  >
                                    <option value="">—</option>
                                    {PRODUCT_VOLUME_UNITS.map((vu) => (
                                      <option key={vu} value={vu}>
                                        {PRODUCT_VOLUME_UNIT_LABELS[vu]}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </div>

                              <div>
                                <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                                  Validade (opcional)
                                </label>
                                <input
                                  type="date"
                                  disabled={isSaved || savingBatch}
                                  value={item.expiryDate}
                                  onChange={(e) =>
                                    updateDraftField(
                                      item.localId,
                                      'expiryDate',
                                      e.target.value,
                                    )
                                  }
                                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] focus:bg-white focus:border-[#F5B900] focus:outline-none text-xs text-[#172033]"
                                />
                              </div>
                            </>
                          )}

                          <div className="sm:col-span-2 lg:col-span-4">
                            <label className="block text-[11px] font-semibold text-[#778094] mb-1">
                              Descrição (opcional)
                            </label>
                            <input
                              type="text"
                              maxLength={400}
                              disabled={isSaved || savingBatch}
                              value={item.description}
                              onChange={(e) =>
                                updateDraftField(
                                  item.localId,
                                  'description',
                                  e.target.value,
                                )
                              }
                              placeholder="Detalhes exibidos no cardápio digital"
                              className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FC] border border-[#E8EAF0] focus:bg-white focus:border-[#F5B900] focus:outline-none text-xs sm:text-sm text-[#172033]"
                            />
                          </div>
                        </div>

                        {/* Flags segmentadas e nota informativa de estoque */}
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-[#778094]">
                          <div className="flex flex-wrap items-center gap-4">
                            <label className="inline-flex items-center gap-2 cursor-pointer text-[#172033]">
                              <input
                                type="checkbox"
                                disabled={isSaved || savingBatch}
                                checked={item.active}
                                onChange={(e) =>
                                  updateDraftField(
                                    item.localId,
                                    'active',
                                    e.target.checked,
                                  )
                                }
                                className="w-4 h-4 accent-[#F5B900]"
                              />
                              <span>Disponível no cardápio</span>
                            </label>

                            {effectiveSegment === 'adega' ? (
                              <label className="inline-flex items-center gap-2 cursor-pointer text-[#172033]">
                                <input
                                  type="checkbox"
                                  disabled={isSaved || savingBatch}
                                  checked={item.trackStock}
                                  onChange={(e) =>
                                    updateDraftField(
                                      item.localId,
                                      'trackStock',
                                      e.target.checked,
                                    )
                                  }
                                  className="w-4 h-4 accent-[#F5B900]"
                                />
                                <span>Controlar saldo no Estoque Profissional</span>
                              </label>
                            ) : (
                              <label className="inline-flex items-center gap-2 cursor-pointer text-[#172033]">
                                <input
                                  type="checkbox"
                                  disabled={isSaved || savingBatch}
                                  checked={item.countsAsXSalada}
                                  onChange={(e) =>
                                    updateDraftField(
                                      item.localId,
                                      'countsAsXSalada',
                                      e.target.checked,
                                    )
                                  }
                                  className="w-4 h-4 accent-[#F5B900]"
                                />
                                <span>Contar como X-Salada nos indicadores</span>
                              </label>
                            )}
                          </div>

                          {effectiveSegment === 'adega' &&
                            item.mentionedInitialStockHint !== null && (
                              <span className="text-[11px] text-[#778094]">
                                Menção na origem: {item.mentionedInitialStockHint} un (informe estoque inicial manualmente após cadastrar).
                              </span>
                            )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {step === 'result' && batchSummary && (
            <div className="space-y-4">
              <div className="bg-white border border-[#E8EAF0] rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-sm font-extrabold text-[#172033]">
                    {batchSummary.failedCount === 0
                      ? 'Cadastro em lote concluído com sucesso'
                      : 'Processamento em lote finalizado com pendências'}
                  </p>
                  <p className="text-xs text-[#778094] font-mono tabular-nums">
                    {batchSummary.savedCount} salvo(s) · {batchSummary.failedCount} com falha
                  </p>
                </div>

                {batchSummary.failedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setStep('review')}
                    className="mgw-btn-secondary inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Corrigir itens com falha</span>
                  </button>
                )}
              </div>

              <ul className="bg-white border border-[#E8EAF0] rounded-2xl divide-y divide-[#E8EAF0]">
                {batchSummary.outcomes.map((outcome) => (
                  <li
                    key={outcome.localId}
                    className="px-4 py-3 flex items-start justify-between gap-3 text-xs sm:text-sm"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {outcome.status === 'saved' ? (
                        <CheckCircle2 className="w-4 h-4 text-[#16A36A] shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-[#B91C1C] shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <p className="font-bold text-[#172033] truncate">
                          {outcome.name}
                        </p>
                        {outcome.error && (
                          <p className="text-xs text-[#B91C1C] mt-0.5">
                            {outcome.error}
                          </p>
                        )}
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
                        outcome.status === 'saved'
                          ? 'text-[#16A36A]'
                          : 'text-[#B91C1C]'
                      }`}
                    >
                      {outcome.status === 'saved' ? 'Salvo' : 'Falhou'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Rodapé de ações */}
        <div className="px-5 py-3.5 border-t border-[#E8EAF0] bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          {step === 'input' && (
            <>
              <button
                type="button"
                onClick={onClose}
                disabled={analyzing}
                className="mgw-btn-secondary whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!canAnalyzeCurrentMode}
                onClick={() => void handleAnalyzeSubmit()}
                className="mgw-btn-primary whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {analyzing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Processando...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>Analisar com MGW AI</span>
                  </>
                )}
              </button>
            </>
          )}

          {step === 'review' && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={savingBatch}
                  onClick={() => setStep('input')}
                  className="mgw-btn-secondary inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Voltar</span>
                </button>
                <button
                  type="button"
                  disabled={savingBatch}
                  onClick={handleCancelWithoutSaving}
                  className="mgw-btn-secondary whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  Cancelar sem salvar
                </button>
              </div>

              <button
                type="button"
                disabled={savingBatch || reviewStats.readySelectedCount === 0}
                onClick={() => void handleConfirmBatchSave()}
                className="mgw-btn-primary whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {savingBatch ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Salvando aprovados...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    <span>
                      Salvar {reviewStats.readySelectedCount} produto(s) aprovado(s)
                    </span>
                  </>
                )}
              </button>
            </>
          )}

          {step === 'result' && (
            <>
              {batchSummary && batchSummary.failedCount > 0 ? (
                <button
                  type="button"
                  onClick={() => setStep('review')}
                  className="mgw-btn-secondary inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Revisar itens com falha</span>
                </button>
              ) : (
                <span className="text-xs text-[#778094]">
                  Todos os itens aprovados foram cadastrados.
                </span>
              )}

              <button
                type="button"
                onClick={() => {
                  if (reviewStats.unsavedCount === 0) {
                    clearPersistedDraftRecovery();
                  }
                  onClose();
                }}
                className="mgw-btn-primary whitespace-nowrap shrink-0"
              >
                Concluir
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') {
    return modalContent;
  }

  return createPortal(modalContent, document.body);
}
