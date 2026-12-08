import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  MonitorDown,
  Share,
  Smartphone,
} from 'lucide-react';
import { Modal } from '../ui/Modal';
import { RestoLogo } from './RestoLogo';
import { InstallableAppRole, ROLE_PWA_APPS } from '../../services/pwaInstallService';
import { usePWAInstall } from '../../hooks/usePWAInstall';

interface PWAInstallControlProps {
  role: InstallableAppRole;
  variant?: 'dark' | 'light';
  compactOnMobile?: boolean;
  showWhenInstalled?: boolean;
  className?: string;
}

export const PWAInstallControl: React.FC<PWAInstallControlProps> = ({
  role,
  variant = 'light',
  compactOnMobile = true,
  showWhenInstalled = false,
  className = '',
}) => {
  const { isInstalled, isIOS, canNativeInstall, triggerInstall, applyRoleManifest } =
    usePWAInstall(role);
  const [modalOpen, setModalOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [installOutcomeMsg, setInstallOutcomeMsg] = useState<string | null>(null);

  const meta = ROLE_PWA_APPS[role];
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const launchUrl = `${origin}${meta.startUrl}`;

  if (isInstalled && !showWhenInstalled) {
    return null;
  }

  const handleClick = async () => {
    setInstallOutcomeMsg(null);
    applyRoleManifest(role);
    if (canNativeInstall) {
      const outcome = await triggerInstall(role);
      if (outcome === 'accepted') {
        setInstallOutcomeMsg(`${meta.shortName} installed on your device.`);
        return;
      }
      if (outcome === 'dismissed') {
        return;
      }
    }
    setModalOpen(true);
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(launchUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure in restricted contexts
    }
  };

  const buttonClasses =
    variant === 'dark'
      ? 'px-2.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0'
      : 'px-3 py-1.5 rounded-xl bg-brand-purple/10 hover:bg-brand-purple/15 text-brand-purple border border-brand-purple/25 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0';

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        title={`${meta.buttonLabel} (${meta.startUrl})`}
        data-testid={`pwa-install-btn-${role}`}
        className={`${buttonClasses} ${className}`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className={compactOnMobile ? 'hidden sm:inline' : ''}>{meta.buttonLabel}</span>
      </button>

      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={`Install ${meta.shortName}`}
        description={`Dedicated ${meta.accentLabel} Web App (${meta.startUrl})`}
      >
        <div className="space-y-4 text-xs text-slate-700">
          <div className="flex items-center gap-3.5 p-3.5 rounded-2xl bg-slate-950 text-white border border-slate-800">
            <RestoLogo size="lg" className="border border-slate-700/70" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-white truncate">{meta.appName}</p>
              <p className="text-[11px] text-slate-300 mt-0.5 leading-snug">{meta.description}</p>
              <p className="text-[10px] font-mono text-amber-400 mt-1">Launch route: {meta.startUrl}</p>
            </div>
          </div>

          {installOutcomeMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
              {installOutcomeMsg}
            </div>
          )}

          {canNativeInstall ? (
            <button
              type="button"
              onClick={() => triggerInstall(role)}
              className="w-full py-2.5 px-4 rounded-xl bg-brand-purple hover:bg-brand-purple-hover text-white font-bold flex items-center justify-center gap-2 transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>Install {meta.shortName} Now</span>
            </button>
          ) : (
            <div className="space-y-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="font-bold text-slate-900 flex items-center gap-1.5">
                {isIOS ? (
                  <Share className="w-4 h-4 text-brand-purple" />
                ) : (
                  <MonitorDown className="w-4 h-4 text-brand-purple" />
                )}
                <span>
                  {isIOS
                    ? 'Install on iPhone / iPad (Safari)'
                    : 'Install on Desktop or Android Chrome / Edge'}
                </span>
              </p>
              {isIOS ? (
                <ol className="list-decimal list-inside space-y-1 text-slate-600 leading-relaxed">
                  <li>Open the direct station link in Safari using the button below.</li>
                  <li>
                    Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.
                  </li>
                  <li>
                    Select <strong>Add to Home Screen</strong> and confirm <strong>{meta.shortName}</strong>.
                  </li>
                </ol>
              ) : (
                <ol className="list-decimal list-inside space-y-1 text-slate-600 leading-relaxed">
                  <li>Open the dedicated station URL in a full Chrome or Edge browser tab.</li>
                  <li>
                    Click the <strong>Install App</strong> icon in the address bar (or open Browser Menu ⋮ →{' '}
                    <strong>Install {meta.shortName}</strong>).
                  </li>
                  <li>
                    It installs as an independent desktop/tablet app opening straight into{' '}
                    <span className="font-mono">{meta.startUrl}</span>.
                  </li>
                </ol>
              )}
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
            <a
              href={launchUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 py-2.5 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open {meta.shortName} Tab</span>
            </a>
            <button
              type="button"
              onClick={handleCopyLink}
              className="py-2.5 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Link Copied' : 'Copy App Link'}</span>
            </button>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-500 pt-1">
            <Smartphone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>Works offline-ready with the RESTO OS station launcher.</span>
          </div>
        </div>
      </Modal>
    </>
  );
};
