'use client';
import { useState, useEffect } from 'react';
import QRCodeLib from 'qrcode';
import { WidgetComponentProps, readableText } from '@firstform/campus-hub-widget-sdk';
import { AppIcon } from '@firstform/campus-hub-widget-sdk';
import { tintOn } from '@firstform/campus-hub-widgets-shared';

interface QRCodeConfig {
  text?: string;
  label?: string;
  fgColor?: string;
  bgColor?: string;
  errorCorrection?: 'L' | 'M' | 'Q' | 'H';
}

function resolveColor(value: string | undefined, fallback: string): string {
  return value?.trim() || fallback;
}

export default function QRCodeWidget({ config, theme }: WidgetComponentProps) {
  const qrConfig = config as QRCodeConfig | undefined;
  const text = qrConfig?.text ?? '';
  const label = qrConfig?.label ?? '';
  const bgColor = resolveColor(qrConfig?.bgColor, theme.primary);
  // Unset, the code must still scan when a theme's accent and primary are close.
  const fgColor = resolveColor(qrConfig?.fgColor, readableText(bgColor, theme.accent, 4.5));
  const errorCorrection = qrConfig?.errorCorrection ?? 'M';

  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!text) {
      setDataUrl(null);
      return;
    }

    QRCodeLib.toDataURL(text, {
      errorCorrectionLevel: errorCorrection,
      color: { dark: fgColor, light: bgColor },
      margin: 2,
      width: 1024,
    })
      .then(setDataUrl)
      .catch(() => setDataUrl(null));
  }, [text, fgColor, bgColor, errorCorrection]);

  if (!text) {
    return (
      <div
        className="h-full flex flex-col items-center justify-center p-6 text-center"
        style={{ backgroundColor: `${theme.primary}40` }}
      >
        <AppIcon name="qrCode" className="w-9 h-9 mb-3 text-white/70" />
        <span className="text-white/70 text-sm">No QR code configured</span>
        <span className="text-white/70 text-xs mt-1">Add text or a URL in settings</span>
      </div>
    );
  }

  return (
    <div className="h-full w-full flex flex-col items-center justify-center p-4 overflow-hidden">
      {dataUrl && (
        <img
          src={dataUrl}
          alt={label || 'QR Code'}
          className="min-h-0 max-w-full flex-1 rounded-lg"
          style={{ objectFit: 'contain' }}
        />
      )}
      {label && (
        <span
          className="mt-2 shrink-0 text-sm font-medium truncate max-w-full"
          style={{ color: tintOn(theme.background, theme.accent) }}
        >
          {label}
        </span>
      )}
    </div>
  );
}
