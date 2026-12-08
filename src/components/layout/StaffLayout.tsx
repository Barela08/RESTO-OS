import React, { useState, useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Volume2, VolumeX, LogOut, ArrowLeft, RefreshCw, Mic, Bell, BellOff, Wifi, UtensilsCrossed, User } from 'lucide-react';
import { audioService } from '../../services/audioService';
import { voiceAnnouncementService } from '../../services/voiceAnnouncementService';
import { dbAdapter } from '../../services/databaseAdapter';
import { useAuthStore } from '../../store/authStore';
import { fcmService } from '../../services/firebase/fcmService';
import { notificationEventService, NotificationDiagnosticsSnapshot } from '../../services/firebase/notificationEventService';
import { BackToTopButton } from '../ui/BackToTopButton';
import { RestoLogo } from '../common/RestoLogo';
import { PWAInstallControl } from '../common/PWAInstallControl';

interface StaffLayoutProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
  activeRole: 'waiter' | 'kitchen' | 'counter';
  onProfileClick?: () => void;
}

export const StaffLayout: React.FC<StaffLayoutProps> = ({
  title,
  subtitle,
  children,
  actions,
  activeRole,
  onProfileClick,
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { currentProfile, logout } = useAuthStore();
  const [isMuted, setIsMuted] = useState(audioService.getIsMuted());
  const [isAudioUnlocked, setIsAudioUnlocked] = useState(voiceAnnouncementService.getIsAudioUnlocked());
  const [voiceSettings, setVoiceSettings] = useState(dbAdapter.getVoiceSettings());
  const [diag, setDiag] = useState<NotificationDiagnosticsSnapshot>(() =>
    notificationEventService.getDiagnosticsSnapshot()
  );
  const [pushStatusMsg, setPushStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('resto_active_role', activeRole);
    }
    notificationEventService.setActiveStationRole(activeRole);

    const updateVoice = () => {
      setVoiceSettings(dbAdapter.getVoiceSettings());
    };
    const unsubDb = dbAdapter.subscribe(updateVoice);
    const unsubDiag = notificationEventService.subscribeDiagnostics(setDiag);
    const unsubUnlock = voiceAnnouncementService.subscribeUnlock(setIsAudioUnlocked);

    return () => {
      unsubDb();
      unsubDiag();
      unsubUnlock();
      notificationEventService.setActiveStationRole(null);
    };
  }, [activeRole]);

  const toggleSound = () => {
    const next = !isMuted;
    audioService.setMuted(next);
    if (!next) {
      voiceAnnouncementService.unlockAudio(true);
    }
    setIsMuted(next);
  };

  const handleUnlockAudio = () => {
    voiceAnnouncementService.unlockAudio(true);
    setIsAudioUnlocked(true);
    voiceAnnouncementService.testSpeech(
      voiceSettings.language === 'hi'
        ? `Audio active ho gaya hai. ${activeRole} station ready hai.`
        : `Audio activated. ${activeRole} station is ready.`,
      voiceSettings.language,
      voiceSettings.volume,
      voiceSettings.speech_rate
    );
  };

  const handleEnableBrowserAlerts = async () => {
    setPushStatusMsg(null);
    const token = await fcmService.requestPermissionAndGetToken(activeRole);
    if (token) {
      setPushStatusMsg('Push alerts active on this device.');
    } else if (fcmService.getPermissionState() === 'denied') {
      setPushStatusMsg('Browser notification permission blocked in site settings.');
    } else if (!diag.firebaseConfigured) {
      setPushStatusMsg('Configure Firebase env keys to enable Web Push.');
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[#0B1220] text-slate-100 flex flex-col font-sans">
      {/* Autoplay Audio Activation Banner */}
      {!isAudioUnlocked && (
        <div
          onClick={handleUnlockAudio}
          className="bg-gradient-to-r from-brand-purple via-indigo-600 to-brand-orange text-white px-3 sm:px-4 py-2 text-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 cursor-pointer hover:opacity-95 transition-opacity shadow-md sticky top-0 z-40"
        >
          <div className="flex items-center gap-2 max-w-4xl mx-auto w-full min-w-0">
            <Volume2 className="w-4 h-4 animate-bounce text-amber-300 shrink-0" />
            <span className="font-extrabold tracking-wide leading-snug">
              Browser Autoplay Restriction: Tap here to activate Voice Announcements on this {activeRole} device.
            </span>
          </div>
          <button className="px-3 py-1 bg-white/20 hover:bg-white/30 rounded-lg text-xs font-bold shrink-0 self-end sm:self-auto">
            Enable Voice Alerts
          </button>
        </div>
      )}

      {/* Top Bar for Staff Operations */}
      <header className="min-h-16 bg-[#111827] border-b border-slate-800 px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2.5 sticky top-0 z-30 shadow-md">
        <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0 flex-1">
          {(currentProfile?.role_id === 'admin' || currentProfile?.role_id === 'owner') ? (
            <Link
              to={currentProfile.role_id === 'owner' ? '/owner' : '/admin'}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors shrink-0"
              title="Return to Management Console"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
          ) : (
            <button
              onClick={() => navigate(-1)}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors shrink-0"
              title="Go Back"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <RestoLogo size="md" className="border border-slate-700/80 shadow-sm" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <h1 className="text-sm sm:text-base font-extrabold text-white tracking-wide truncate max-w-[190px] sm:max-w-none">{title}</h1>
              <span className="px-2 py-0.5 rounded-full bg-brand-purple/20 text-brand-purple text-[10px] font-bold uppercase tracking-wider shrink-0">
                {activeRole}
              </span>
              {(() => {
                const terminalIdParam = new URLSearchParams(location.search).get('terminal');
                const matchedTerminal = terminalIdParam
                  ? dbAdapter.getTerminals().find((t) => t.id === terminalIdParam)
                  : currentProfile?.assigned_terminal_id
                  ? dbAdapter.getTerminals().find((t) => t.id === currentProfile.assigned_terminal_id)
                  : null;
                const terminalLabel = matchedTerminal
                  ? `${matchedTerminal.name} (${matchedTerminal.code})`
                  : currentProfile?.assigned_terminal_name || null;
                return terminalLabel ? (
                  <span className="hidden lg:inline text-[11px] font-semibold text-slate-300 border-l border-slate-700 pl-2 truncate max-w-[200px]">
                    {terminalLabel}
                  </span>
                ) : null;
              })()}
              <span
                className={`hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                  diag.firestoreConnected === 'CONNECTED'
                    ? 'bg-emerald-950/60 border-emerald-700/60 text-emerald-300'
                    : diag.firebaseConfigured
                    ? 'bg-amber-950/60 border-amber-700/60 text-amber-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
                title={diag.lastSyncError || 'Firestore Real-Time Sync Status'}
              >
                <Wifi className="w-3 h-3" />
                <span>
                  {diag.firestoreConnected === 'CONNECTED'
                    ? 'Live Sync'
                    : diag.firebaseConfigured
                    ? diag.firestoreConnected
                    : 'Offline Mode'}
                </span>
              </span>
              <span className="hidden md:inline px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300 text-[10px] font-mono">
                {voiceSettings.voice_enabled ? `Voice: ${voiceSettings.language.toUpperCase()}` : 'Voice OFF'}
              </span>
            </div>
            {subtitle && <p className="text-[11px] sm:text-xs text-slate-400 truncate max-w-[240px] sm:max-w-md md:max-w-none">{subtitle}</p>}
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2.5 flex-wrap justify-end">
          {actions}

          <PWAInstallControl role={activeRole} variant="dark" />

          <Link
            to={location.pathname === '/staff/menu' ? `/${activeRole}` : '/staff/menu'}
            className="px-2.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs flex items-center gap-1.5 transition-colors border border-slate-700 font-semibold"
            title={location.pathname === '/staff/menu' ? `Back to ${activeRole} terminal` : 'Manage Menu & Stock'}
          >
            <UtensilsCrossed className="w-3.5 h-3.5 text-amber-400" />
            <span className="hidden sm:inline text-[11px]">
              {location.pathname === '/staff/menu' ? 'Back to Station' : 'Manage Menu'}
            </span>
          </Link>

          {diag.notificationPermission !== 'unsupported' && (
            <button
              onClick={handleEnableBrowserAlerts}
              title={pushStatusMsg || `Browser Push: ${diag.notificationPermission}`}
              className={`p-2 rounded-xl text-xs flex items-center gap-1.5 transition-colors border ${
                diag.notificationPermission === 'granted' && diag.fcmTokenRegistered
                  ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700/60'
                  : diag.notificationPermission === 'denied'
                  ? 'bg-red-950/60 text-red-300 border-red-800'
                  : 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-slate-700'
              }`}
            >
              {diag.notificationPermission === 'denied' ? (
                <BellOff className="w-3.5 h-3.5" />
              ) : (
                <Bell className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline font-semibold text-[11px]">
                {diag.notificationPermission === 'granted' && diag.fcmTokenRegistered
                  ? 'Push Ready'
                  : diag.notificationPermission === 'denied'
                  ? 'Push Blocked'
                  : 'Enable Alerts'}
              </span>
            </button>
          )}

          <button
            onClick={() => {
              if (!isAudioUnlocked) handleUnlockAudio();
              else
                voiceAnnouncementService.testSpeech(
                  undefined,
                  voiceSettings.language,
                  voiceSettings.volume,
                  voiceSettings.speech_rate
                );
            }}
            title="Test Voice Announcement"
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center gap-1.5 transition-colors border border-slate-700"
          >
            <Mic className="w-3.5 h-3.5 text-brand-orange" />
            <span className="hidden sm:inline font-semibold text-[11px]">Test Voice</span>
          </button>

          <button
            onClick={() => window.location.reload()}
            title="Refresh State"
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
          </button>

          <button
            onClick={toggleSound}
            title={isMuted ? 'Unmute Audio Chimes' : 'Mute Audio Chimes'}
            className={`p-2 rounded-xl text-xs flex items-center gap-1.5 transition-colors ${
              isMuted
                ? 'bg-red-950/80 text-red-400 border border-red-800'
                : 'bg-slate-800 text-green-400 border border-slate-700'
            }`}
          >
            {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            <span className="hidden sm:inline font-semibold text-[11px]">{isMuted ? 'Muted' : 'Sound ON'}</span>
          </button>

          {onProfileClick ? (
            <button
              type="button"
              onClick={onProfileClick}
              title="Open My Profile & Information"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 font-semibold transition-colors"
            >
              <User className="w-3.5 h-3.5 text-brand-orange shrink-0" />
              <span className="hidden sm:inline max-w-[140px] truncate">{currentProfile?.full_name || 'My Profile'}</span>
            </button>
          ) : (
            <div className="hidden md:flex items-center gap-2 pl-3 border-l border-slate-800 text-xs">
              <span className="text-slate-300 font-semibold">{currentProfile?.full_name || 'Staff User'}</span>
            </div>
          )}

          <button
            onClick={() => {
              logout();
              navigate('/staff/login');
            }}
            className="p-2 rounded-xl bg-slate-800 hover:bg-red-900/60 text-slate-400 hover:text-red-300 transition-colors"
            title="Staff Logout"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Staff Interactive Display */}
      <main className="flex-1 p-3 sm:p-4 md:p-6 overflow-y-auto max-w-7xl w-full mx-auto">
        {children}
      </main>

      <footer className="border-t border-slate-800/80 bg-[#0F172A] px-6 py-2.5 flex items-center justify-center gap-2 text-[11px] text-slate-400">
        <RestoLogo size="xs" />
        <span>
          RESTO OS Staff Terminal • A product of <span className="font-bold text-slate-200">HackifyPro</span>
        </span>
      </footer>
      <BackToTopButton accentColor="#7047EB" />
    </div>
  );
};
