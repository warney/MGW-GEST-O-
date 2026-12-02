import { useState } from 'react';
import { Monitor, Smartphone } from 'lucide-react';

interface DesktopFrameProps {
  src: string;
  alt: string;
  urlLabel: string;
  priority?: boolean;
  className?: string;
  variant?: 'light' | 'dark';
  cropTopPercent?: number;
}

export function DesktopFrame({
  src,
  alt,
  urlLabel,
  priority = false,
  className = '',
  variant = 'light',
  cropTopPercent = 0,
}: DesktopFrameProps) {
  const [failed, setFailed] = useState(false);
  const isDark = variant === 'dark';

  return (
    <figure
      className={`rounded-2xl overflow-hidden border ${
        isDark
          ? 'border-white/12 bg-[#0F172A] shadow-[0_24px_60px_rgba(0,0,0,0.4)]'
          : 'border-[#E2E8F0] bg-white shadow-[0_18px_46px_rgba(15,23,42,0.07)]'
      } ${className}`}
    >
      <div
        className={`h-9 px-3.5 border-b flex items-center justify-between gap-3 ${
          isDark
            ? 'bg-[#172033] border-white/10'
            : 'bg-[#F8FAFC] border-[#E2E8F0]'
        }`}
      >
        <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              isDark ? 'bg-white/20' : 'bg-[#CBD5E1]'
            }`}
          />
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              isDark ? 'bg-white/20' : 'bg-[#CBD5E1]'
            }`}
          />
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              isDark ? 'bg-white/20' : 'bg-[#CBD5E1]'
            }`}
          />
        </div>
        <span
          className={`text-[11px] font-mono truncate ${
            isDark ? 'text-slate-400' : 'text-[#64748B]'
          }`}
        >
          {urlLabel}
        </span>
        <span className="w-8 shrink-0" aria-hidden="true" />
      </div>

      <div
        className={`relative aspect-[16/10] w-full overflow-hidden ${
          isDark ? 'bg-[#0B0E14]' : 'bg-[#F8FAFC]'
        }`}
      >
        {failed ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-xs text-[#64748B]">
            <Monitor className="w-6 h-6 text-[#D99B16]" />
            <span>{alt}</span>
          </div>
        ) : (
          <img
            src={src}
            alt={alt}
            loading={priority ? 'eager' : 'lazy'}
            decoding={priority ? 'sync' : 'async'}
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            style={
              cropTopPercent > 0
                ? {
                    height: `${100 + cropTopPercent}%`,
                    transform: `translateY(-${
                      (cropTopPercent / (100 + cropTopPercent)) * 100
                    }%)`,
                  }
                : undefined
            }
            className="w-full h-full object-cover object-top block"
          />
        )}
      </div>
    </figure>
  );
}

interface PhoneFrameProps {
  src: string;
  alt: string;
  priority?: boolean;
  className?: string;
  variant?: 'light' | 'dark';
  cropTopPercent?: number;
  cropBottomPercent?: number;
  aspectClassName?: string;
}

export function PhoneFrame({
  src,
  alt,
  priority = false,
  className = '',
  variant = 'light',
  cropTopPercent = 0,
  cropBottomPercent = 0,
  aspectClassName = 'aspect-[390/844]',
}: PhoneFrameProps) {
  const [failed, setFailed] = useState(false);
  const isDark = variant === 'dark';

  const totalExtra = cropTopPercent + cropBottomPercent;
  const imgHeightPercent = 100 + totalExtra;
  const shiftTopPercent =
    totalExtra > 0 ? (cropTopPercent / imgHeightPercent) * 100 : 0;

  return (
    <figure
      className={`rounded-[30px] p-1.5 border transition-colors ${
        isDark
          ? 'border-white/15 bg-[#111827] shadow-[0_24px_60px_rgba(15,23,42,0.4)]'
          : 'border-[#CBD5E1] bg-white shadow-[0_22px_54px_rgba(15,23,42,0.12)]'
      } ${className}`}
    >
      <div
        className={`rounded-[24px] overflow-hidden border ${
          isDark
            ? 'border-white/10 bg-[#0B0E14]'
            : 'border-[#E2E8F0] bg-[#F8FAFC]'
        }`}
      >
        <div
          className={`h-4 flex items-center justify-center border-b ${
            isDark
              ? 'bg-[#11151E] border-white/5'
              : 'bg-[#F8FAFC] border-[#E2E8F0]'
          }`}
          aria-hidden="true"
        >
          <span
            className={`w-11 h-1 rounded-full ${
              isDark ? 'bg-white/20' : 'bg-[#CBD5E1]'
            }`}
          />
        </div>

        <div
          className={`relative ${aspectClassName} w-full overflow-hidden ${
            isDark ? 'bg-[#0B0E14]' : 'bg-[#F8FAFC]'
          }`}
        >
          {failed ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-xs text-[#64748B]">
              <Smartphone className="w-6 h-6 text-[#D99B16]" />
              <span>{alt}</span>
            </div>
          ) : (
            <img
              src={src}
              alt={alt}
              loading={priority ? 'eager' : 'lazy'}
              decoding={priority ? 'sync' : 'async'}
              referrerPolicy="no-referrer"
              onError={() => setFailed(true)}
              style={{
                height: `${imgHeightPercent}%`,
                transform: `translateY(-${shiftTopPercent}%)`,
              }}
              className="w-full object-cover object-top block select-none"
            />
          )}
        </div>
      </div>
    </figure>
  );
}
