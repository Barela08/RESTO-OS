import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RestaurantTable, TableQRToken } from '../../types';
import { QRService, buildTableQRUrl } from '../../services/qrService';
import { Button } from '../ui/Button';
import {
  Download,
  RefreshCw,
  AlertTriangle,
  Printer,
  Copy,
  Check,
  Loader2,
  ExternalLink,
  QrCode,
} from 'lucide-react';

type QRDisplayStatus = 'loading' | 'ready' | 'missing' | 'error';
type QRDisplayFormat = 'svg' | 'png';

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for iframe or non-HTTPS contexts
  }
  try {
    if (typeof document === 'undefined') return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function useGeneratedQRCode(
  targetUrl: string,
  urlError?: string,
  isMissingToken?: boolean
) {
  const [status, setStatus] = useState<QRDisplayStatus>(() => {
    if (isMissingToken) return 'missing';
    if (urlError || !targetUrl) return 'error';
    return 'loading';
  });
  const [pngDataUrl, setPngDataUrl] = useState<string>('');
  const [svgDataUrl, setSvgDataUrl] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>(urlError || '');
  const [retryNonce, setRetryNonce] = useState(0);

  const retry = useCallback(() => {
    if (targetUrl) {
      QRService.clearCache(targetUrl);
    }
    setRetryNonce((n) => n + 1);
  }, [targetUrl]);

  useEffect(() => {
    let cancelled = false;

    if (isMissingToken) {
      setPngDataUrl('');
      setSvgDataUrl('');
      setErrorMessage('');
      setStatus('missing');
      return;
    }

    if (urlError || !targetUrl) {
      setPngDataUrl('');
      setSvgDataUrl('');
      setErrorMessage(urlError || 'Invalid QR destination URL.');
      setStatus('error');
      return;
    }

    setStatus('loading');
    setErrorMessage('');
    setPngDataUrl('');
    setSvgDataUrl('');

    QRService.generateQRAssets(targetUrl, {
      requireHttpUrl: true,
      bypassCache: retryNonce > 0,
    }).then((result) => {
      if (cancelled) return;
      if (result.ok && result.pngDataUrl && result.svgMarkup) {
        const encodedSvg = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svgMarkup)}`;
        setPngDataUrl(result.pngDataUrl);
        setSvgDataUrl(encodedSvg);
        setErrorMessage('');
        setStatus('ready');
      } else {
        setPngDataUrl('');
        setSvgDataUrl('');
        setErrorMessage(result.error || 'Failed to render QR code image.');
        setStatus('error');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [targetUrl, urlError, isMissingToken, retryNonce]);

  const markRenderError = useCallback(() => {
    setErrorMessage('QR image failed to decode in browser. Click Retry to regenerate.');
    setStatus('error');
  }, []);

  return {
    status,
    pngDataUrl,
    svgDataUrl,
    errorMessage,
    retry,
    markRenderError,
  };
}

interface QRCardProps {
  table: RestaurantTable;
  token?: TableQRToken;
  restaurantName: string;
  expectedMode?: 'permanent' | 'daily';
  isRegenerating?: boolean;
  onRegenerate?: () => void;
  onRevoke?: () => void;
}

export const QRCard: React.FC<QRCardProps> = ({
  table,
  token,
  restaurantName,
  expectedMode,
  isRegenerating = false,
  onRegenerate,
  onRevoke,
}) => {
  const [format, setFormat] = useState<QRDisplayFormat>('svg');
  const [copied, setCopied] = useState(false);

  const restId = table.restaurant_id || 'rest-001-main';

  const urlResult = useMemo(() => {
    if (!token?.token_hash) {
      return { ok: false, url: '', error: 'No active QR token found for this table.' };
    }
    return buildTableQRUrl({
      restaurantId: token.restaurant_id || restId,
      tableId: table.id,
      tokenHash: token.token_hash,
    });
  }, [token?.token_hash, token?.restaurant_id, restId, table.id]);

  const { status, pngDataUrl, svgDataUrl, errorMessage, retry, markRenderError } =
    useGeneratedQRCode(
      urlResult.ok ? urlResult.url : '',
      urlResult.ok ? undefined : urlResult.error,
      !token
    );

  const isPermanent = token ? Boolean(token.is_permanent) : expectedMode === 'permanent';
  const activeImageSrc = format === 'svg' ? svgDataUrl : pngDataUrl;

  const handleDownload = () => {
    if (!pngDataUrl) return;
    const modeSlug = isPermanent ? 'permanent' : token?.valid_date || 'daily';
    QRService.downloadPngDataUrl(pngDataUrl, `QR-Table-${table.table_number}-${modeSlug}.png`);
  };

  const handlePrint = () => {
    if (!pngDataUrl) return;
    QRService.printSingleQRCard({
      title: `TABLE ${table.table_number}`,
      subtitle: `${table.floor_area} • ${table.seating_capacity} Seats • ${
        isPermanent ? 'Permanent Table QR' : 'Daily Dynamic QR'
      }`,
      restaurantName,
      qrDataUrl: pngDataUrl,
      footerNote: urlResult.url,
    });
  };

  const handleCopyLink = async () => {
    if (!urlResult.ok || !urlResult.url) return;
    const ok = await copyTextSafe(urlResult.url);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleRetryAction = () => {
    if (!token && onRegenerate) {
      onRegenerate();
      return;
    }
    retry();
  };

  return (
    <div
      data-testid={`qr-card-${table.table_number}`}
      data-qr-status={status}
      data-qr-format={format}
      data-qr-url={urlResult.url}
      className="bg-white rounded-2xl border border-slate-200 shadow-card p-5 flex flex-col items-center text-center relative overflow-hidden transition-all hover:shadow-card-hover print:border-slate-300 print:shadow-none"
    >
      {/* Table Badge */}
      <div className="w-full flex items-center justify-between gap-2 mb-3">
        <span className="px-2.5 py-1 bg-slate-900 text-white rounded-lg text-xs font-bold tracking-wider shrink-0">
          TABLE {table.table_number}
        </span>
        <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full truncate">
          {table.floor_area} • {table.seating_capacity} Seats
        </span>
      </div>

      {/* Format Toggle (SVG / PNG) */}
      <div className="w-full flex items-center justify-between text-[10px] mb-1.5 no-print">
        <span className="font-semibold text-slate-400 uppercase tracking-wider">
          {status === 'ready'
            ? 'Ready to Scan'
            : status === 'loading'
            ? 'Rendering...'
            : status === 'missing'
            ? 'Token Needed'
            : 'Render Error'}
        </span>
        <div
          className="inline-flex bg-slate-100 p-0.5 rounded-lg font-bold"
          role="group"
          aria-label={`QR render format for Table ${table.table_number}`}
        >
          <button
            type="button"
            onClick={() => setFormat('svg')}
            className={`px-2 py-0.5 rounded-md transition-colors ${
              format === 'svg' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            SVG
          </button>
          <button
            type="button"
            onClick={() => setFormat('png')}
            className={`px-2 py-0.5 rounded-md transition-colors ${
              format === 'png' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            PNG
          </button>
        </div>
      </div>

      {/* High-Contrast QR Display Box (Pure white background + quiet zone) */}
      <div className="p-3 bg-white border-2 border-slate-900 rounded-2xl shadow-sm my-1.5 flex items-center justify-center">
        {status === 'ready' && activeImageSrc ? (
          <img
            src={activeImageSrc}
            alt={`Scannable QR code for Table ${table.table_number}`}
            decoding="async"
            onError={markRenderError}
            className="w-40 h-40 sm:w-44 sm:h-44 object-contain bg-white block"
          />
        ) : status === 'loading' ? (
          <div className="w-40 h-40 sm:w-44 sm:h-44 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 bg-slate-50 rounded-xl">
            <Loader2 className="w-6 h-6 text-brand-purple animate-spin" />
            <span className="font-semibold">Rendering QR...</span>
          </div>
        ) : status === 'missing' ? (
          <div className="w-40 h-40 sm:w-44 sm:h-44 flex flex-col items-center justify-center gap-2 px-3 text-xs text-amber-800 bg-amber-50/70 rounded-xl border border-amber-200">
            <QrCode className="w-7 h-7 text-amber-600" />
            <span className="font-bold leading-snug">QR Token Not Generated</span>
            {onRegenerate && (
              <button
                type="button"
                disabled={isRegenerating}
                onClick={onRegenerate}
                className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold hover:bg-slate-800 disabled:opacity-50"
              >
                {isRegenerating ? 'Generating...' : 'Generate QR'}
              </button>
            )}
          </div>
        ) : (
          <div className="w-40 h-40 sm:w-44 sm:h-44 flex flex-col items-center justify-center gap-2 px-3 text-xs text-red-700 bg-red-50 rounded-xl border border-red-200">
            <AlertTriangle className="w-6 h-6 text-red-600 shrink-0" />
            <span className="font-semibold leading-snug line-clamp-3">
              {errorMessage || 'QR rendering failed.'}
            </span>
            <button
              type="button"
              onClick={handleRetryAction}
              className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-bold hover:bg-red-700"
            >
              Retry Generation
            </button>
          </div>
        )}
      </div>

      <h4 className="font-bold text-slate-900 text-sm mt-1.5">{restaurantName}</h4>
      <p className="text-[11px] text-slate-500 font-medium mt-0.5">Scan with phone camera to order</p>

      {/* Validity Meta */}
      <div className="w-full my-3 py-2 px-3 bg-slate-50 rounded-xl text-left border border-slate-100 text-[11px] space-y-1 font-mono">
        <div className="flex items-center justify-between gap-2 text-slate-600">
          <span className="shrink-0">Type:</span>
          <strong className={`text-right truncate ${isPermanent ? 'text-green-700' : 'text-slate-900'}`}>
            {isPermanent ? 'Permanent Table QR' : 'Daily Dynamic QR'}
          </strong>
        </div>
        <div className="flex items-center justify-between gap-2 text-slate-600">
          <span className="shrink-0">Validity:</span>
          <span className={`text-right whitespace-nowrap font-bold ${isPermanent ? 'text-green-600' : 'text-amber-600'}`}>
            {token
              ? isPermanent
                ? 'No Expiry'
                : 'Ends 11:59 PM'
              : 'Not Issued'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 text-slate-500">
          <span className="shrink-0">Token:</span>
          <span className="text-right truncate max-w-[130px]" title={token?.token_hash || 'Missing'}>
            {token?.token_hash ? `${token.token_hash.substring(0, 14)}...` : '—'}
          </span>
        </div>
      </div>

      {/* Primary Actions: Download PNG, Print, Copy Link */}
      <div className="w-full space-y-2 no-print mt-auto">
        <div className="grid grid-cols-3 gap-1.5">
          <Button
            size="sm"
            variant="outline"
            className="text-[11px] px-2"
            disabled={status !== 'ready'}
            leftIcon={<Download className="w-3.5 h-3.5" />}
            onClick={handleDownload}
            aria-label={`Download PNG QR for Table ${table.table_number}`}
          >
            PNG
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="text-[11px] px-2"
            disabled={status !== 'ready'}
            leftIcon={<Printer className="w-3.5 h-3.5" />}
            onClick={handlePrint}
            aria-label={`Print QR for Table ${table.table_number}`}
          >
            Print
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="text-[11px] px-2"
            disabled={!urlResult.ok}
            leftIcon={
              copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )
            }
            onClick={handleCopyLink}
            aria-label={`Copy QR Link for Table ${table.table_number}`}
          >
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>

        {(onRegenerate || (onRevoke && token)) && (
          <div className="flex gap-1.5">
            {onRegenerate && (
              <Button
                size="sm"
                variant="secondary"
                className="flex-1 text-[11px]"
                disabled={isRegenerating}
                leftIcon={
                  <RefreshCw className={`w-3.5 h-3.5 ${isRegenerating ? 'animate-spin' : ''}`} />
                }
                onClick={onRegenerate}
              >
                {isRegenerating ? 'Generating...' : token ? 'Regenerate' : 'Generate QR'}
              </Button>
            )}
            {onRevoke && token && (
              <Button
                size="sm"
                variant="danger"
                className="px-2.5"
                title="Revoke Compromised QR"
                aria-label={`Revoke QR for Table ${table.table_number}`}
                onClick={onRevoke}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

interface DestinationQRCardProps {
  badgeLabel: string;
  title: string;
  subtitle: string;
  restaurantName: string;
  targetUrl: string;
  urlError?: string;
  fileNamePrefix: string;
  footerNote?: string;
  testId?: string;
}

export const DestinationQRCard: React.FC<DestinationQRCardProps> = ({
  badgeLabel,
  title,
  subtitle,
  restaurantName,
  targetUrl,
  urlError,
  fileNamePrefix,
  footerNote,
  testId,
}) => {
  const [format, setFormat] = useState<QRDisplayFormat>('svg');
  const [copied, setCopied] = useState(false);

  const { status, pngDataUrl, svgDataUrl, errorMessage, retry, markRenderError } =
    useGeneratedQRCode(targetUrl, urlError, false);

  const activeImageSrc = format === 'svg' ? svgDataUrl : pngDataUrl;

  const handleDownload = () => {
    if (!pngDataUrl) return;
    QRService.downloadPngDataUrl(pngDataUrl, `${fileNamePrefix}.png`);
  };

  const handlePrint = () => {
    if (!pngDataUrl) return;
    QRService.printSingleQRCard({
      title: badgeLabel,
      subtitle,
      restaurantName,
      qrDataUrl: pngDataUrl,
      footerNote: targetUrl,
    });
  };

  const handleCopyLink = async () => {
    if (!targetUrl || urlError) return;
    const ok = await copyTextSafe(targetUrl);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div
      data-testid={testId}
      data-qr-status={status}
      data-qr-format={format}
      data-qr-url={targetUrl}
      className="bg-white rounded-2xl border border-slate-200 shadow-card p-5 flex flex-col sm:flex-row items-center gap-5 transition-all hover:shadow-card-hover print:border-slate-300 print:shadow-none"
    >
      {/* Left: QR Image Box */}
      <div className="flex flex-col items-center shrink-0">
        <div className="p-3 bg-white border-2 border-slate-900 rounded-2xl shadow-sm flex items-center justify-center">
          {status === 'ready' && activeImageSrc ? (
            <img
              src={activeImageSrc}
              alt={`${title} QR Code`}
              decoding="async"
              onError={markRenderError}
              className="w-36 h-36 sm:w-40 sm:h-40 object-contain bg-white block"
            />
          ) : status === 'loading' ? (
            <div className="w-36 h-36 sm:w-40 sm:h-40 flex flex-col items-center justify-center gap-2 text-xs text-slate-500 bg-slate-50 rounded-xl">
              <Loader2 className="w-6 h-6 text-brand-purple animate-spin" />
              <span className="font-semibold">Rendering QR...</span>
            </div>
          ) : (
            <div className="w-36 h-36 sm:w-40 sm:h-40 flex flex-col items-center justify-center gap-2 px-3 text-center text-xs text-red-700 bg-red-50 rounded-xl border border-red-200">
              <AlertTriangle className="w-6 h-6 text-red-600 shrink-0" />
              <span className="font-semibold leading-snug line-clamp-3">
                {errorMessage || 'Invalid QR URL.'}
              </span>
              <button
                type="button"
                onClick={retry}
                className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-bold hover:bg-red-700"
              >
                Retry Generation
              </button>
            </div>
          )}
        </div>

        <div
          className="inline-flex bg-slate-100 p-0.5 rounded-lg text-[10px] font-bold mt-2 no-print"
          role="group"
          aria-label={`QR render format for ${title}`}
        >
          <button
            type="button"
            onClick={() => setFormat('svg')}
            className={`px-2.5 py-0.5 rounded-md transition-colors ${
              format === 'svg' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            SVG
          </button>
          <button
            type="button"
            onClick={() => setFormat('png')}
            className={`px-2.5 py-0.5 rounded-md transition-colors ${
              format === 'png' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            PNG
          </button>
        </div>
      </div>

      {/* Right: Metadata & Controls */}
      <div className="flex-1 min-w-0 w-full text-center sm:text-left space-y-2.5">
        <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
          <span className="px-2.5 py-1 bg-slate-900 text-white rounded-lg text-[11px] font-bold tracking-wider">
            {badgeLabel}
          </span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
              status === 'ready'
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : status === 'loading'
                ? 'bg-slate-100 text-slate-600'
                : 'bg-red-50 text-red-700 border border-red-200'
            }`}
          >
            {status === 'ready' ? 'Scannable' : status === 'loading' ? 'Generating' : 'Error'}
          </span>
        </div>

        <div>
          <h3 className="font-extrabold text-slate-900 text-base leading-snug">{title}</h3>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>

        <div className="p-2.5 bg-slate-50 border border-slate-100 rounded-xl text-[11px] font-mono text-slate-600 break-all">
          {urlError ? (
            <span className="text-red-600 font-sans font-semibold">{urlError}</span>
          ) : (
            targetUrl
          )}
        </div>

        {footerNote && <p className="text-[11px] text-slate-400">{footerNote}</p>}

        <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1 no-print">
          <Button
            size="sm"
            variant="primary"
            disabled={status !== 'ready'}
            leftIcon={<Download className="w-3.5 h-3.5" />}
            onClick={handleDownload}
          >
            Download PNG
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={status !== 'ready'}
            leftIcon={<Printer className="w-3.5 h-3.5" />}
            onClick={handlePrint}
          >
            Print QR
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!targetUrl || Boolean(urlError)}
            leftIcon={
              copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )
            }
            onClick={handleCopyLink}
          >
            {copied ? 'Link Copied' : 'Copy Link'}
          </Button>
          {status === 'error' ? (
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={retry}
            >
              Retry
            </Button>
          ) : (
            targetUrl &&
            !urlError && (
              <a
                href={targetUrl}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open</span>
              </a>
            )
          )}
        </div>
      </div>
    </div>
  );
};
