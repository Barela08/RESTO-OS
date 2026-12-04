import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RestaurantTable, TableQRToken } from '../../types';
import { QRCodeAssets, QRService } from '../../services/qrService';
import { Button } from '../ui/Button';
import {
  Download,
  RefreshCw,
  AlertTriangle,
  Copy,
  Check,
  QrCode,
  Printer,
  CheckCircle2,
  Loader2,
} from 'lucide-react';

export type QRRenderFormat = 'svg' | 'png';

interface QRMatrixState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  assets: QRCodeAssets | null;
  error: string | null;
}

const RENDER_TIMEOUT_MS = 6000;

export function triggerSingleCardPrint(cardEl: HTMLElement | null) {
  if (typeof window === 'undefined' || !cardEl) {
    window?.print?.();
    return;
  }
  document.body.setAttribute('data-print-single', 'true');
  cardEl.setAttribute('data-print-active', 'true');

  const cleanup = () => {
    document.body.removeAttribute('data-print-single');
    cardEl.removeAttribute('data-print-active');
    window.removeEventListener('afterprint', cleanup);
  };

  window.addEventListener('afterprint', cleanup);
  window.print();
  // Fallback cleanup if browser does not fire afterprint
  setTimeout(cleanup, 1200);
}

interface QRMatrixPreviewProps {
  contentUrl: string;
  alt: string;
  format: QRRenderFormat;
  sizeClassName?: string;
  emptyTitle?: string;
  emptyAction?: React.ReactNode;
  onAssetsChange?: (state: QRMatrixState) => void;
  retrySignal?: number;
}

export const QRMatrixPreview: React.FC<QRMatrixPreviewProps> = ({
  contentUrl,
  alt,
  format,
  sizeClassName = 'w-44 h-44',
  emptyTitle = 'No Active QR',
  emptyAction,
  onAssetsChange,
  retrySignal = 0,
}) => {
  const [state, setState] = useState<QRMatrixState>({
    status: contentUrl ? 'loading' : 'idle',
    assets: null,
    error: null,
  });
  const [localRetryTick, setLocalRetryTick] = useState(0);

  const emitState = useCallback(
    (next: QRMatrixState) => {
      setState(next);
      onAssetsChange?.(next);
    },
    [onAssetsChange]
  );

  useEffect(() => {
    let cancelled = false;
    const trimmed = (contentUrl || '').trim();

    if (!trimmed) {
      emitState({ status: 'idle', assets: null, error: null });
      return () => {
        cancelled = true;
      };
    }

    const forceRefresh = localRetryTick > 0 || retrySignal > 0;
    emitState({ status: 'loading', assets: null, error: null });

    let timeoutId: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      if (!cancelled) {
        emitState({
          status: 'error',
          assets: null,
          error: 'QR rendering timed out. Please retry.',
        });
      }
    }, RENDER_TIMEOUT_MS);

    QRService.generateQRCodeAssets(trimmed, { forceRefresh })
      .then((assets) => {
        if (cancelled) return;
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        emitState({ status: 'ready', assets, error: null });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        const message = err instanceof Error ? err.message : 'Unable to generate QR code.';
        emitState({ status: 'error', assets: null, error: message });
      });

    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [contentUrl, localRetryTick, retrySignal, emitState]);

  if (!contentUrl?.trim()) {
    return (
      <div
        className={`${sizeClassName} flex flex-col items-center justify-center gap-2 text-xs text-slate-600 bg-slate-50 rounded-xl p-3 text-center`}
      >
        <QrCode className="w-8 h-8 text-slate-400" />
        <span className="font-semibold text-slate-800">{emptyTitle}</span>
        {emptyAction}
      </div>
    );
  }

  if (state.status === 'loading') {
    return (
      <div
        className={`${sizeClassName} flex flex-col items-center justify-center gap-2 text-xs text-slate-600 bg-slate-50 rounded-xl p-3`}
      >
        <Loader2 className="w-6 h-6 text-slate-700 animate-spin" />
        <span className="font-semibold text-slate-700">Generating QR...</span>
      </div>
    );
  }

  if (state.status === 'error' || !state.assets) {
    return (
      <div
        className={`${sizeClassName} flex flex-col items-center justify-center gap-2 text-xs text-red-700 bg-red-50 rounded-xl p-3 text-center`}
      >
        <AlertTriangle className="w-6 h-6 text-red-600 shrink-0" />
        <span className="font-semibold leading-snug">
          {state.error || 'QR render failed'}
        </span>
        <button
          type="button"
          onClick={() => setLocalRetryTick((n) => n + 1)}
          className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-bold hover:bg-red-700 transition-colors no-print"
        >
          Retry Generation
        </button>
      </div>
    );
  }

  if (format === 'png') {
    return (
      <img
        src={state.assets.pngDataUrl}
        alt={alt}
        decoding="async"
        className={`${sizeClassName} block bg-white object-contain select-none`}
      />
    );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={state.assets.svgViewBox}
      shapeRendering="crispEdges"
      role="img"
      aria-label={alt}
      className={`${sizeClassName} block bg-white select-none`}
    >
      <rect width="100%" height="100%" fill="#FFFFFF" />
      <path d={state.assets.svgPath} fill="#0B1220" />
    </svg>
  );
};

interface QRCardProps {
  table: RestaurantTable;
  token?: TableQRToken;
  restaurantName: string;
  onRegenerate?: () => void | Promise<void>;
  onRevoke?: () => void;
  isLoading?: boolean;
  errorMessage?: string | null;
}

export const QRCard: React.FC<QRCardProps> = ({
  table,
  token,
  restaurantName,
  onRegenerate,
  onRevoke,
  isLoading = false,
  errorMessage = null,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [format, setFormat] = useState<QRRenderFormat>('svg');
  const [matrixState, setMatrixState] = useState<QRMatrixState>({
    status: 'idle',
    assets: null,
    error: null,
  });
  const [isActionBusy, setIsActionBusy] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [justGenerated, setJustGenerated] = useState<boolean>(false);
  const prevTokenIdRef = useRef<string | undefined>(token?.id);

  const orderUrl = useMemo(() => {
    if (!token || !token.token_hash) return '';
    return QRService.buildTableOrderUrl({
      restaurantId: token.restaurant_id || table.restaurant_id || 'rest-001-main',
      tableId: table.id,
      tokenHash: token.token_hash,
    });
  }, [token, table.id, table.restaurant_id]);

  useEffect(() => {
    if (token?.id && prevTokenIdRef.current && prevTokenIdRef.current !== token.id) {
      setJustGenerated(true);
      const t = setTimeout(() => setJustGenerated(false), 3000);
      prevTokenIdRef.current = token.id;
      return () => clearTimeout(t);
    }
    prevTokenIdRef.current = token?.id;
  }, [token?.id]);

  const handleDownloadPng = () => {
    if (!matrixState.assets?.pngDataUrl) return;
    const suffix = token?.is_permanent ? 'PERMANENT' : token?.valid_date || 'daily';
    QRService.downloadPng(
      matrixState.assets.pngDataUrl,
      `QR-${table.table_number}-${suffix}.png`
    );
  };

  const handleCopyLink = async () => {
    if (!orderUrl) return;
    const ok = await QRService.copyText(orderUrl);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handlePrint = () => {
    if (matrixState.status !== 'ready') return;
    triggerSingleCardPrint(cardRef.current);
  };

  const handleRegenerateClick = async () => {
    if (!onRegenerate || isActionBusy || isLoading) return;
    setIsActionBusy(true);
    try {
      await onRegenerate();
      setJustGenerated(true);
      setTimeout(() => setJustGenerated(false), 3000);
    } finally {
      setIsActionBusy(false);
    }
  };

  const busy = isLoading || isActionBusy;
  const isReady = matrixState.status === 'ready' && Boolean(matrixState.assets);

  return (
    <div
      ref={cardRef}
      className="print-qr-candidate print-break-inside-avoid bg-white rounded-2xl border border-slate-200 shadow-card p-5 flex flex-col items-center text-center relative overflow-hidden transition-all hover:shadow-card-hover print:border-slate-300 print:shadow-none"
    >
      {/* Header Row */}
      <div className="w-full flex items-center justify-between mb-3 gap-2">
        <span className="px-2.5 py-1 bg-slate-900 text-white rounded-md text-xs font-bold tracking-wider">
          TABLE {table.table_number}
        </span>
        <span className="text-[11px] font-semibold text-slate-600 truncate">
          {table.floor_area} • {table.seating_capacity} Seats
        </span>
      </div>

      {/* Format Switcher (SVG / PNG) */}
      {token && (
        <div className="w-full flex items-center justify-between mb-2 no-print">
          <span className="text-[11px] font-semibold text-slate-500">
            {justGenerated ? (
              <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                <CheckCircle2 className="w-3.5 h-3.5" />
                QR Ready
              </span>
            ) : isReady ? (
              <span className="text-emerald-700 font-semibold">Active & Scannable</span>
            ) : (
              <span>Preparing...</span>
            )}
          </span>
          <div className="inline-flex bg-slate-100 p-0.5 rounded-lg text-[10px] font-bold">
            <button
              type="button"
              onClick={() => setFormat('svg')}
              className={`px-2 py-0.5 rounded-md transition-colors ${
                format === 'svg' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              SVG
            </button>
            <button
              type="button"
              onClick={() => setFormat('png')}
              className={`px-2 py-0.5 rounded-md transition-colors ${
                format === 'png' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              PNG
            </button>
          </div>
        </div>
      )}

      {/* High-Contrast QR Display Frame */}
      <div className="p-3 bg-white border-2 border-[#0B1220] rounded-2xl shadow-sm my-1">
        <QRMatrixPreview
          contentUrl={orderUrl}
          alt={`QR code for Table ${table.table_number}`}
          format={format}
          sizeClassName="w-40 h-40"
          emptyTitle={errorMessage ? 'QR Issue Detected' : 'No Active QR'}
          onAssetsChange={setMatrixState}
          emptyAction={
            onRegenerate ? (
              <Button
                size="sm"
                variant="primary"
                className="text-xs no-print"
                isLoading={busy}
                disabled={busy}
                onClick={handleRegenerateClick}
              >
                {errorMessage ? 'Retry Generation' : 'Generate QR'}
              </Button>
            ) : undefined
          }
        />
      </div>

      <h4 className="font-bold text-slate-900 text-sm mt-2">{restaurantName}</h4>
      <p className="text-[11px] text-slate-500 font-medium mt-0.5">Scan with phone camera to order</p>

      {/* Validity Meta */}
      <div className="w-full my-3 py-2 px-3 bg-slate-50 rounded-xl text-left border border-slate-200/80 text-[11px] space-y-1 font-mono tabular-nums">
        <div className="flex justify-between text-slate-600 gap-2">
          <span>Type:</span>
          <strong className={token?.is_permanent ? 'text-emerald-700' : 'text-slate-900'}>
            {token ? (token.is_permanent ? 'Permanent Table QR' : 'Daily Dynamic QR') : 'Not Issued'}
          </strong>
        </div>
        <div className="flex justify-between text-slate-600 gap-2">
          <span>Validity:</span>
          <span
            className={
              !token
                ? 'text-slate-500 font-semibold'
                : token.is_permanent
                ? 'text-emerald-700 font-bold'
                : 'text-amber-700 font-bold'
            }
          >
            {!token ? 'Generate to activate' : token.is_permanent ? 'Permanent (No Expiry)' : 'Expires 11:59:59 PM'}
          </span>
        </div>
        <div className="flex justify-between text-slate-500 gap-2">
          <span>Token:</span>
          <span className="truncate max-w-[140px]">
            {token?.token_hash ? `${token.token_hash.substring(0, 14)}...` : '—'}
          </span>
        </div>
      </div>

      {/* Primary Action Bar */}
      <div className="w-full flex flex-wrap gap-1.5 no-print mt-auto">
        <Button
          size="sm"
          variant="outline"
          className="flex-1 min-w-[78px] text-xs"
          disabled={!isReady}
          leftIcon={<Download className="w-3.5 h-3.5" />}
          onClick={handleDownloadPng}
          title="Download QR as PNG"
        >
          PNG
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="px-2.5 text-xs"
          disabled={!isReady}
          title="Print QR Standee"
          onClick={handlePrint}
        >
          <Printer className="w-3.5 h-3.5" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="px-2.5 text-xs"
          disabled={!orderUrl}
          title={copied ? 'Copied QR link' : 'Copy QR link'}
          onClick={handleCopyLink}
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
        </Button>
        {onRegenerate && (
          <Button
            size="sm"
            variant="secondary"
            className="px-2.5 text-xs"
            title={token ? 'Regenerate QR Token' : 'Generate QR Token'}
            disabled={busy}
            onClick={handleRegenerateClick}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
          </Button>
        )}
        {onRevoke && token && (
          <Button
            size="sm"
            variant="danger"
            className="px-2.5 text-xs"
            title="Revoke Compromised QR"
            disabled={busy}
            onClick={onRevoke}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
          </Button>
        )}
      </div>
    </div>
  );
};

interface EntryQRCardProps {
  title: string;
  subtitle: string;
  badgeText: string;
  targetUrl: string;
  restaurantName: string;
  downloadFilename: string;
}

export const EntryQRCard: React.FC<EntryQRCardProps> = ({
  title,
  subtitle,
  badgeText,
  targetUrl,
  restaurantName,
  downloadFilename,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [format, setFormat] = useState<QRRenderFormat>('svg');
  const [matrixState, setMatrixState] = useState<QRMatrixState>({
    status: 'idle',
    assets: null,
    error: null,
  });
  const [copied, setCopied] = useState(false);

  const isReady = matrixState.status === 'ready' && Boolean(matrixState.assets);

  const handleDownloadPng = () => {
    if (!matrixState.assets?.pngDataUrl) return;
    QRService.downloadPng(matrixState.assets.pngDataUrl, downloadFilename);
  };

  const handleCopy = async () => {
    if (!targetUrl) return;
    const ok = await QRService.copyText(targetUrl);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div
      ref={cardRef}
      className="print-qr-candidate print-break-inside-avoid bg-white rounded-2xl border border-slate-200 shadow-card p-5 flex flex-col sm:flex-row items-center gap-5 print:border-slate-300 print:shadow-none"
    >
      {/* Crisp QR Container */}
      <div className="shrink-0 flex flex-col items-center gap-2">
        <div className="p-3 bg-white border-2 border-[#0B1220] rounded-2xl shadow-sm">
          <QRMatrixPreview
            contentUrl={targetUrl}
            alt={title}
            format={format}
            sizeClassName="w-36 h-36"
            emptyTitle="URL Missing"
            onAssetsChange={setMatrixState}
          />
        </div>
        <div className="inline-flex bg-slate-100 p-0.5 rounded-lg text-[10px] font-bold no-print">
          <button
            type="button"
            onClick={() => setFormat('svg')}
            className={`px-2 py-0.5 rounded-md transition-colors ${
              format === 'svg' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            SVG
          </button>
          <button
            type="button"
            onClick={() => setFormat('png')}
            className={`px-2 py-0.5 rounded-md transition-colors ${
              format === 'png' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            PNG
          </button>
        </div>
      </div>

      {/* Info & Controls */}
      <div className="flex-1 w-full text-center sm:text-left space-y-2.5 min-w-0">
        <div>
          <span className="inline-block px-2 py-0.5 rounded-md bg-slate-900 text-white text-[10px] font-bold uppercase tracking-wider">
            {badgeText}
          </span>
          <h3 className="text-base font-extrabold text-slate-900 mt-1.5">{title}</h3>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
          <p className="text-[11px] font-semibold text-slate-700 mt-1">{restaurantName}</p>
        </div>

        <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200/80 text-[11px] font-mono text-slate-600 truncate">
          {targetUrl || 'Invalid restaurant URL'}
        </div>

        <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 no-print">
          <Button
            size="sm"
            variant="outline"
            disabled={!isReady}
            leftIcon={<Download className="w-3.5 h-3.5" />}
            onClick={handleDownloadPng}
          >
            Download PNG
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!isReady}
            leftIcon={<Printer className="w-3.5 h-3.5" />}
            onClick={() => triggerSingleCardPrint(cardRef.current)}
          >
            Print QR
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!targetUrl}
            leftIcon={copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            onClick={handleCopy}
          >
            {copied ? 'Copied Link' : 'Copy Link'}
          </Button>
        </div>
      </div>
    </div>
  );
};
