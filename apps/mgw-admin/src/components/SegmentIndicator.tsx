import { Lock, Store, Wine } from 'lucide-react';
import {
  ADMIN_BUSINESS_SEGMENTS,
  getSegmentDescriptor,
  normalizeEstablishmentSegment,
} from '../services/segmentRegistry';

export function SegmentIndicator({
  segment,
  plural = false,
  locked = false,
}: {
  segment?: string | null;
  plural?: boolean;
  locked?: boolean;
}) {
  const normalized = normalizeEstablishmentSegment(segment);
  const descriptor = getSegmentDescriptor(normalized);
  const Icon =
    normalized === ADMIN_BUSINESS_SEGMENTS.ADEGA ? Wine : Store;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${descriptor.accentBgClass} ${descriptor.accentBorderClass} ${descriptor.accentTextClass}`}
      title={descriptor.description}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{plural ? descriptor.pluralLabel : descriptor.label}</span>
      {locked && <Lock className="h-2.5 w-2.5 shrink-0 opacity-75" aria-hidden="true" />}
    </span>
  );
}
