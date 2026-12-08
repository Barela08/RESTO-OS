import React, { useEffect, useState } from 'react';
import { dbAdapter } from '../../services/databaseAdapter';
import { QRService } from '../../services/qrService';
import { voiceAnnouncementService } from '../../services/voiceAnnouncementService';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { FirestoreSetupCard } from '../../components/common/FirestoreSetupCard';
import { RestoLogo } from '../../components/common/RestoLogo';
import { PWAInstallControl } from '../../components/common/PWAInstallControl';
import { InstallableAppRole, ROLE_PWA_APPS } from '../../services/pwaInstallService';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import {
  Settings,
  Save,
  CheckCircle2,
  Volume2,
  VolumeX,
  CreditCard,
  QrCode,
  Mic,
  Sliders,
  Bell,
  Building,
  Upload,
  AlertCircle,
  ShieldAlert,
  UserCheck,
  Download,
  ExternalLink,
  Copy,
  Check,
  Smartphone,
} from 'lucide-react';
import { VoiceLanguage, VoiceEventType } from '../../types';

export const AdminSettings: React.FC = () => {
  const restaurant = dbAdapter.getRestaurant();
  const settings = dbAdapter.getSettings();
  const voice = dbAdapter.getVoiceSettings();
  const payment = dbAdapter.getPaymentSettings();
  const [staff, setStaff] = useState(() => dbAdapter.getStaff());

  useEffect(() => {
    return dbAdapter.subscribe(() => {
      setStaff([...dbAdapter.getStaff()]);
    });
  }, []);

  const [activeTab, setActiveTab] = useState<'GENERAL' | 'VOICE' | 'PAYMENT' | 'ROUTING_ABUSE' | 'APP_DOWNLOAD'>('GENERAL');
  const [copiedRoleUrl, setCopiedRoleUrl] = useState<InstallableAppRole | null>(null);

  const handleCopyStationUrl = async (roleKey: InstallableAppRole) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const url = `${origin}${ROLE_PWA_APPS[roleKey].startUrl}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedRoleUrl(roleKey);
      setTimeout(() => setCopiedRoleUrl(null), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  // General Settings State
  const [name, setName] = useState(restaurant.name);
  const [tagline, setTagline] = useState(restaurant.tagline || '');
  const [address, setAddress] = useState(restaurant.address);
  const [city, setCity] = useState(restaurant.city);
  const [phone, setPhone] = useState(restaurant.phone);
  const [email, setEmail] = useState(restaurant.email || '');
  const [gstin, setGstin] = useState(restaurant.gstin || '');
  const [fssai, setFssai] = useState(restaurant.fssai_license || '');
  const [cgstRate, setCgstRate] = useState(settings.cgst_rate);
  const [sgstRate, setSgstRate] = useState(settings.sgst_rate);
  const [loyaltyThreshold, setLoyaltyThreshold] = useState(settings.loyalty_min_order_amount);

  // Waiter Escalation Policy State
  const [waiterEscalationTimeout, setWaiterEscalationTimeout] = useState(
    settings.waiter_escalation_timeout_seconds || 60
  );
  const [backupWaiterId, setBackupWaiterId] = useState(settings.backup_waiter_id || '');

  // QR Order Confirmation, Smart Routing & Fake-Order Abuse Protection State
  const [requireWaiterConfirmation, setRequireWaiterConfirmation] = useState(
    Boolean(settings.require_waiter_confirmation)
  );
  const [waiterConfirmTimeoutSeconds, setWaiterConfirmTimeoutSeconds] = useState(
    settings.waiter_confirm_timeout_seconds || 20
  );
  const [pendingOrderExpireMinutes, setPendingOrderExpireMinutes] = useState(
    settings.pending_order_expire_minutes || 10
  );
  const [abuseDetectionEnabled, setAbuseDetectionEnabled] = useState(
    settings.abuse_detection_enabled !== false
  );
  const [abuseFlagThreshold, setAbuseFlagThreshold] = useState(
    settings.abuse_flag_threshold || 35
  );
  const [abuseTempRestrictThreshold, setAbuseTempRestrictThreshold] = useState(
    settings.abuse_temp_restrict_threshold || 70
  );
  const [abuseTempRestrictMinutes, setAbuseTempRestrictMinutes] = useState(
    settings.abuse_temp_restrict_minutes || 15
  );
  const [maxOrdersPerDeviceWindow, setMaxOrdersPerDeviceWindow] = useState(
    settings.max_orders_per_device_window || 5
  );

  // Voice Settings State
  const [voiceEnabled, setVoiceEnabled] = useState(voice.voice_enabled);
  const [soundEnabled, setSoundEnabled] = useState(voice.sound_enabled);
  const [language, setLanguage] = useState<VoiceLanguage>(voice.language || 'hi');
  const [volume, setVolume] = useState(voice.volume);
  const [speechRate, setSpeechRate] = useState(voice.speech_rate);
  const [repeatCount, setRepeatCount] = useState(voice.repeat_count || 1);
  const [enabledEvents, setEnabledEvents] = useState<Record<VoiceEventType, boolean>>(
    voice.enabled_events || {
      NEW_ORDER: true,
      NEW_TABLE_ORDER: true,
      CALL_WAITER: true,
      REQUEST_BILL: true,
      ORDER_READY: true,
      PAYMENT_RECEIVED: true,
      REPEAT_SCAN: true,
      REPEAT_SCAN_APPROVAL: true,
      URGENT_ASSISTANCE: true,
      ORDER_CANCELLED: true,
    }
  );

  // Payment Settings State (Flexible Modes + Manual UPI QR)
  const [upiId, setUpiId] = useState(payment.upi_id);
  const [merchantName, setMerchantName] = useState(payment.merchant_name);
  const [qrImageUrl, setQrImageUrl] = useState(payment.qr_image_url || '');
  const [payAtCounterEnabled, setPayAtCounterEnabled] = useState(
    payment.pay_at_counter_enabled !== false
  );
  const [upiAtCounterEnabled, setUpiAtCounterEnabled] = useState(
    payment.upi_at_counter_enabled !== false
  );
  const [onlinePrepaidEnabled, setOnlinePrepaidEnabled] = useState(
    payment.online_prepaid_enabled !== false
  );
  const [requireAdvancePayment, setRequireAdvancePayment] = useState(
    Boolean(payment.require_advance_payment)
  );
  const [upiEnabled, setUpiEnabled] = useState(payment.upi_enabled);
  const [cashEnabled, setCashEnabled] = useState(payment.cash_enabled);
  const [manualVerificationEnabled, setManualVerificationEnabled] = useState(
    payment.manual_verification_enabled
  );
  const [requireTransactionRef, setRequireTransactionRef] = useState(
    payment.require_transaction_ref
  );
  const [paymentInstructions, setPaymentInstructions] = useState(payment.payment_instructions);
  const [upiDisplayName, setUpiDisplayName] = useState(payment.upi_display_name);
  const [generatedUpiPreview, setGeneratedUpiPreview] = useState('');

  useEffect(() => {
    let cancelled = false;
    const vpa = upiId.trim();
    if (!qrImageUrl && vpa.includes('@')) {
      const upiUri = `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent(
        (merchantName || restaurant.name || 'Merchant').trim()
      )}&cu=INR`;
      QRService.generateQRCodeDataUrl(upiUri, { width: 256 }).then((url) => {
        if (!cancelled) setGeneratedUpiPreview(url);
      });
    } else {
      setGeneratedUpiPreview('');
    }
    return () => {
      cancelled = true;
    };
  }, [qrImageUrl, upiId, merchantName, restaurant.name]);

  const [isSaved, setIsSaved] = useState(false);
  const [saveMessage, setSaveMessage] = useState('Settings Saved Successfully');
  const [saveError, setSaveError] = useState<string | null>(null);

  const handleSaveGeneral = (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    dbAdapter.updateRestaurant({
      name,
      tagline,
      address,
      city,
      phone,
      email,
      gstin,
      fssai_license: fssai,
    });
    dbAdapter.updateSettings({
      cgst_rate: cgstRate,
      sgst_rate: sgstRate,
      loyalty_min_order_amount: loyaltyThreshold,
    });
    triggerSaved('General settings updated.');
  };

  const handleSaveVoice = (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    dbAdapter.updateVoiceSettings({
      voice_enabled: voiceEnabled,
      sound_enabled: soundEnabled,
      language,
      volume,
      speech_rate: speechRate,
      repeat_count: repeatCount,
      enabled_events: enabledEvents,
    });
    dbAdapter.updateSettings({
      waiter_escalation_timeout_seconds: waiterEscalationTimeout,
      backup_waiter_id: backupWaiterId || undefined,
      waiter_sound_volume: volume,
      waiter_voice_enabled: voiceEnabled,
      waiter_voice_language: language,
    });
    triggerSaved('Voice announcement & waiter escalation settings updated.');
  };

  const handleSavePayment = (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    if ((upiEnabled || onlinePrepaidEnabled || upiAtCounterEnabled) && (!upiId.includes('@') || upiId.trim().length < 5)) {
      setSaveError('Please enter a valid Merchant UPI ID / VPA (e.g. restaurant@okaxis).');
      return;
    }
    if (
      !payAtCounterEnabled &&
      !cashEnabled &&
      !upiAtCounterEnabled &&
      !onlinePrepaidEnabled
    ) {
      setSaveError('Enable at least one payment mode so customers can complete their orders.');
      return;
    }
    dbAdapter.updatePaymentSettings({
      upi_id: upiId.trim(),
      merchant_name: merchantName.trim(),
      qr_image_url: qrImageUrl.trim(),
      pay_at_counter_enabled: payAtCounterEnabled,
      upi_at_counter_enabled: upiAtCounterEnabled,
      online_prepaid_enabled: onlinePrepaidEnabled,
      require_advance_payment: requireAdvancePayment,
      upi_enabled: upiEnabled || onlinePrepaidEnabled || upiAtCounterEnabled,
      cash_enabled: cashEnabled,
      manual_verification_enabled: manualVerificationEnabled,
      require_transaction_ref: requireTransactionRef,
      payment_instructions: paymentInstructions.trim(),
      upi_display_name: upiDisplayName.trim(),
    });
    triggerSaved('Payment modes & UPI settings updated.');
  };

  const handleSaveRoutingAbuse = (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    dbAdapter.updateSettings({
      require_waiter_confirmation: requireWaiterConfirmation,
      waiter_confirm_timeout_seconds: Math.max(5, Math.min(300, Number(waiterConfirmTimeoutSeconds) || 20)),
      pending_order_expire_minutes: Math.max(2, Math.min(60, Number(pendingOrderExpireMinutes) || 10)),
      abuse_detection_enabled: abuseDetectionEnabled,
      abuse_flag_threshold: Math.max(15, Math.min(90, Number(abuseFlagThreshold) || 35)),
      abuse_temp_restrict_threshold: Math.max(
        Math.max(25, Number(abuseFlagThreshold) || 35) + 10,
        Math.min(100, Number(abuseTempRestrictThreshold) || 70)
      ),
      abuse_temp_restrict_minutes: Math.max(1, Math.min(240, Number(abuseTempRestrictMinutes) || 15)),
      max_orders_per_device_window: Math.max(2, Math.min(30, Number(maxOrdersPerDeviceWindow) || 5)),
    });
    triggerSaved('QR confirmation, waiter routing & fake-order protection saved.');
  };

  const triggerSaved = (msg: string) => {
    setSaveError(null);
    setSaveMessage(msg);
    setIsSaved(true);
    setTimeout(() => setIsSaved(false), 2500);
  };

  const handleQRFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (!file.type.startsWith('image/')) {
        setSaveError('Please select a valid image file (PNG/JPG).');
        return;
      }
      setSaveError(null);
      const reader = new FileReader();
      reader.onload = (uploadEvent) => {
        const result = uploadEvent.target?.result as string;
        if (result) {
          setQrImageUrl(result);
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const toggleEvent = (evt: VoiceEventType) => {
    setEnabledEvents((prev) => ({
      ...prev,
      [evt]: !prev[evt],
    }));
  };

  return (
    <AdminLayout>
      <div className="space-y-6 max-w-5xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">System Settings</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Establishment info, Smart Voice Announcement Engine & UPI QR Configuration
            </p>
          </div>
          {isSaved && (
            <span className="px-3 py-1 bg-green-100 text-green-800 rounded-full text-xs font-bold flex items-center gap-1.5 shadow-sm animate-pulse">
              <CheckCircle2 className="w-4 h-4 text-green-600" /> {saveMessage}
            </span>
          )}
        </div>

        {saveError && (
          <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600" />
              <span>{saveError}</span>
            </div>
            <button onClick={() => setSaveError(null)} className="underline font-bold">
              Dismiss
            </button>
          </div>
        )}

        {/* Tab Selection */}
        <div className="flex items-center gap-2 border-b border-slate-200 pb-1 overflow-x-auto no-scrollbar">
          <button
            onClick={() => setActiveTab('GENERAL')}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition-all whitespace-nowrap ${
              activeTab === 'GENERAL'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Building className="w-4 h-4" />
            <span>Establishment & Tax</span>
          </button>

          <button
            onClick={() => setActiveTab('VOICE')}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition-all whitespace-nowrap ${
              activeTab === 'VOICE'
                ? 'bg-brand-purple text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Volume2 className="w-4 h-4" />
            <span>Voice & Notification Settings</span>
          </button>

          <button
            onClick={() => setActiveTab('PAYMENT')}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition-all whitespace-nowrap ${
              activeTab === 'PAYMENT'
                ? 'bg-brand-orange text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span>Payment & UPI Configuration</span>
          </button>

          <button
            onClick={() => setActiveTab('ROUTING_ABUSE')}
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition-all whitespace-nowrap ${
              activeTab === 'ROUTING_ABUSE'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <ShieldAlert className="w-4 h-4" />
            <span>QR Confirmation & Protection</span>
          </button>

          <button
            onClick={() => setActiveTab('APP_DOWNLOAD')}
            data-testid="settings-tab-app-download"
            className={`px-4 py-2.5 rounded-xl font-bold text-xs flex items-center gap-2 transition-all whitespace-nowrap ${
              activeTab === 'APP_DOWNLOAD'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Download className="w-4 h-4" />
            <span>App &amp; PWA Download</span>
          </button>
        </div>

        {/* ============================================================== */}
        {/* TAB 1: GENERAL ESTABLISHMENT PROFILE & TAX                     */}
        {/* ============================================================== */}
        {activeTab === 'GENERAL' && (
          <div className="space-y-6">
          <form onSubmit={handleSaveGeneral} className="space-y-6">
            <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-6 space-y-4">
              <h3 className="font-bold text-slate-900 text-sm pb-2 border-b border-slate-100 flex items-center gap-2">
                <Building className="w-4 h-4 text-brand-purple" />
                <span>Establishment Profile</span>
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Restaurant Legal Name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
                <Input
                  label="Tagline"
                  value={tagline}
                  onChange={(e) => setTagline(e.target.value)}
                />
                <Input
                  label="Primary Phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  required
                />
                <Input
                  label="Contact Email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <Input
                  label="GSTIN Number"
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value)}
                />
                <Input
                  label="FSSAI License"
                  value={fssai}
                  onChange={(e) => setFssai(e.target.value)}
                />
              </div>

              <Input
                label="Physical Address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </div>

            <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-6 space-y-4">
              <h3 className="font-bold text-slate-900 text-sm pb-2 border-b border-slate-100">
                Taxation & Digital Stamps
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Input
                  label="CGST Rate (%)"
                  type="number"
                  step="0.01"
                  value={cgstRate}
                  onChange={(e) => setCgstRate(parseFloat(e.target.value) || 0)}
                />
                <Input
                  label="SGST Rate (%)"
                  type="number"
                  step="0.01"
                  value={sgstRate}
                  onChange={(e) => setSgstRate(parseFloat(e.target.value) || 0)}
                />
                <Input
                  label="Min Order for Stamp (₹)"
                  type="number"
                  value={loyaltyThreshold}
                  onChange={(e) => setLoyaltyThreshold(parseFloat(e.target.value) || 0)}
                />
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" variant="primary" size="lg" leftIcon={<Save className="w-4 h-4" />}>
                Save Establishment Details
              </Button>
            </div>
          </form>
          <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <RestoLogo size="lg" className="border border-slate-200 shadow-sm" />
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900">
                  RESTO OS Web App Downloads (Staff &amp; Management)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Install dedicated Admin, Owner, Counter POS, Kitchen KDS, or Waiter apps directly onto desktop, Android, or iOS tablets.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <PWAInstallControl role="admin" variant="light" compactOnMobile={false} showWhenInstalled={true} />
              <button
                type="button"
                onClick={() => setActiveTab('APP_DOWNLOAD')}
                className="px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                All Station Apps →
              </button>
            </div>
          </div>
          <FirestoreSetupCard alwaysShow={true} />
          </div>
        )}

        {/* ============================================================== */}
        {/* TAB 2: SMART VOICE ANNOUNCEMENT SYSTEM SETTINGS               */}
        {/* ============================================================== */}
        {activeTab === 'VOICE' && (
          <form onSubmit={handleSaveVoice} className="space-y-6">
            {/* Core Audio & Voice Toggles */}
            <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-6 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                    <Volume2 className="w-4 h-4 text-brand-purple" />
                    <span>Smart Voice Announcement System</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Centralized speech announcements automatically spoken through staff terminals
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    leftIcon={<Mic className="w-3.5 h-3.5 text-brand-orange" />}
                    onClick={() => {
                      voiceAnnouncementService.unlockAudio();
                      voiceAnnouncementService.testSpeech(undefined, language, volume, speechRate);
                    }}
                  >
                    Test Voice ({language.toUpperCase()})
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    leftIcon={<Bell className="w-3.5 h-3.5" />}
                    onClick={() => {
                      voiceAnnouncementService.unlockAudio();
                      voiceAnnouncementService.testSpeakerSound();
                    }}
                  >
                    Test Speaker Chimes
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div className="p-4 rounded-xl border border-slate-200 flex items-center justify-between bg-slate-50/60">
                  <div>
                    <p className="text-xs font-bold text-slate-900">Enable Voice Announcements</p>
                    <p className="text-[11px] text-slate-500">Synthesize spoken audio on staff devices</p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={voiceEnabled}
                      onChange={(e) => setVoiceEnabled(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-brand-purple" />
                  </label>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 flex items-center justify-between bg-slate-50/60">
                  <div>
                    <p className="text-xs font-bold text-slate-900">Notification Sound Chimes</p>
                    <p className="text-[11px] text-slate-500">Play pleasant alerts before speech</p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={soundEnabled}
                      onChange={(e) => setSoundEnabled(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-brand-orange" />
                  </label>
                </div>
              </div>

              {/* Language Selection */}
              <div className="pt-2">
                <label className="block text-xs font-bold text-slate-700 mb-2">
                  Announcement Language
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setLanguage('hi')}
                    className={`p-3.5 rounded-xl border flex items-center justify-between text-left transition-all ${
                      language === 'hi'
                        ? 'border-brand-purple bg-purple-50/60 ring-2 ring-brand-purple/20 font-bold'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <p className="text-xs text-slate-900">Hindi (हिंदी)</p>
                      <p className="text-[11px] text-slate-500">
                        "Dhyan dijiye! Table number 5 se naya order aaya hai."
                      </p>
                    </div>
                    {language === 'hi' && <CheckCircle2 className="w-4 h-4 text-brand-purple shrink-0" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setLanguage('en')}
                    className={`p-3.5 rounded-xl border flex items-center justify-between text-left transition-all ${
                      language === 'en'
                        ? 'border-brand-purple bg-purple-50/60 ring-2 ring-brand-purple/20 font-bold'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <p className="text-xs text-slate-900">English</p>
                      <p className="text-[11px] text-slate-500">
                        "Attention! A new order has been received from Table Number 5."
                      </p>
                    </div>
                    {language === 'en' && <CheckCircle2 className="w-4 h-4 text-brand-purple shrink-0" />}
                  </button>
                </div>
              </div>

              {/* Volume, Speed & Repeat Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-100">
                <div>
                  <div className="flex justify-between text-xs font-bold mb-1">
                    <span className="text-slate-700">Volume</span>
                    <span className="text-brand-purple font-mono">{Math.round(volume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min="0.1"
                    max="1.0"
                    step="0.05"
                    value={volume}
                    onChange={(e) => setVolume(parseFloat(e.target.value))}
                    className="w-full accent-brand-purple"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs font-bold mb-1">
                    <span className="text-slate-700">Voice Speed (Rate)</span>
                    <span className="text-brand-purple font-mono">{speechRate.toFixed(1)}x</span>
                  </div>
                  <input
                    type="range"
                    min="0.7"
                    max="1.5"
                    step="0.1"
                    value={speechRate}
                    onChange={(e) => setSpeechRate(parseFloat(e.target.value))}
                    className="w-full accent-brand-purple"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Repeat Announcement Count
                  </label>
                  <select
                    value={repeatCount}
                    onChange={(e) => setRepeatCount(parseInt(e.target.value, 10))}
                    className="w-full p-2 border border-slate-300 rounded-xl text-xs font-bold bg-white"
                  >
                    <option value={1}>1 Time (Standard)</option>
                    <option value={2}>2 Times (Important Alerts)</option>
                    <option value={3}>3 Times (Noisy Environments)</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Event-Specific Voice Controls */}
            <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-6 space-y-4">
              <h3 className="font-bold text-slate-900 text-sm pb-2 border-b border-slate-100 flex items-center justify-between">
                <span>Event-Specific Voice Controls</span>
                <span className="text-[11px] text-slate-400 font-normal">Toggle individual voice triggers</span>
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                {[
                  { key: 'NEW_ORDER', label: '1. New Order Received', desc: 'Alerts counter & assigned waiter' },
                  { key: 'NEW_TABLE_ORDER', label: '2. New Table Session Order', desc: 'First table order of dining session' },
                  { key: 'CALL_WAITER', label: '3. Waiter Called', desc: 'Direct assistance summon on waiter device' },
                  { key: 'REQUEST_BILL', label: '4. Bill Requested', desc: 'Customer requests invoice settlement' },
                  { key: 'ORDER_READY', label: '5. Food Ready', desc: 'Kitchen tickets ready for table pickup' },
                  { key: 'PAYMENT_RECEIVED', label: '6. Payment Received', desc: 'Approved UPI or verified cash settlement' },
                  { key: 'REPEAT_SCAN', label: '7. Repeat QR Scan Detected', desc: 'Requires cash counter session verification' },
                  { key: 'REPEAT_SCAN_APPROVAL', label: '8. Repeat QR Approved', desc: 'Confirmation when session is continued/split' },
                  { key: 'URGENT_ASSISTANCE', label: '9. Urgent Customer Assistance', desc: 'High priority customer calls' },
                  { key: 'ORDER_CANCELLED', label: '10. Order Cancellation', desc: 'Kitchen / Counter cancellation alerts' },
                ].map((item) => (
                  <div
                    key={item.key}
                    onClick={() => toggleEvent(item.key as VoiceEventType)}
                    className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer transition-colors ${
                      enabledEvents[item.key as VoiceEventType]
                        ? 'border-purple-200 bg-purple-50/40 text-slate-900 font-semibold'
                        : 'border-slate-200 bg-slate-50 text-slate-400 line-through'
                    }`}
                  >
                    <div>
                      <p className="text-xs">{item.label}</p>
                      <p className="text-[10px] text-slate-500 font-normal">{item.desc}</p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        enabledEvents[item.key as VoiceEventType]
                          ? 'bg-purple-100 text-brand-purple'
                          : 'bg-slate-200 text-slate-500'
                      }`}
                    >
                      {enabledEvents[item.key as VoiceEventType] ? 'Active' : 'Muted'}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Waiter Calling & Floor Escalation Configuration */}
            <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-6 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div>
                  <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                    <Bell className="w-4 h-4 text-amber-500" />
                    <span>Waiter Calling & Automatic Escalation Policy</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Configure SLA timeouts and fallback staff when customer calls are unattended
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Escalation SLA Timeout (Seconds)
                  </label>
                  <Input
                    type="number"
                    min="15"
                    max="600"
                    step="5"
                    value={waiterEscalationTimeout}
                    onChange={(e) => setWaiterEscalationTimeout(parseInt(e.target.value, 10) || 60)}
                    placeholder="60"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    If an assigned waiter does not accept within this time, the call is automatically marked ESCALATED.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Backup Waiter / Fallback Dispatch
                  </label>
                  <select
                    value={backupWaiterId}
                    onChange={(e) => setBackupWaiterId(e.target.value)}
                    className="w-full p-2.5 border border-slate-300 rounded-xl text-xs font-bold bg-white text-slate-900 focus:ring-2 focus:ring-brand-purple"
                  >
                    <option value="">-- Broadcast to All Floor Staff & Admin --</option>
                    {staff.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name || st.profile?.full_name || 'Staff'} ({(st.role || st.profile?.role_id || 'Staff').toUpperCase()})
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-400 mt-1">
                    Designated staff member who receives urgent escalation alerts when primary server is occupied.
                  </p>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200/60 text-[11px] text-amber-900 space-y-1">
                <p className="font-bold flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                  <span>Escalation Protocol Behavior:</span>
                </p>
                <p>
                  Upon escalation, the call status transitions to <strong className="font-mono">ESCALATED</strong>, urgency shifts to <strong className="font-mono">URGENT</strong>, and an <strong className="font-mono">URGENT_ASSISTANCE</strong> voice alert is immediately triggered on both the backup waiter terminal and manager dashboard.
                </p>
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" variant="primary" size="lg" leftIcon={<Save className="w-4 h-4" />}>
                Save Voice Announcement & Escalation Settings
              </Button>
            </div>
          </form>
        )}

        {/* ============================================================== */}
        {/* TAB 3: PAYMENT SETTINGS – MANUAL UPI ID + QR CONFIGURATION     */}
        {/* ============================================================== */}
        {activeTab === 'PAYMENT' && (
          <form onSubmit={handleSavePayment} className="space-y-6">
            <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-6 space-y-4">
              <div className="pb-3 border-b border-slate-100">
                <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-brand-orange" />
                  <span>Manual Merchant UPI & QR Configuration</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Direct peer-to-merchant UPI payment without gateway intermediaries. Supports Google Pay, PhonePe, Paytm, and BHIM.
                </p>
              </div>

              {/* Flexible Restaurant Payment Modes */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                      Customer Checkout Payment Policies
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Default flow lets QR guests place orders without advance payment and settle at counter or after dining.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-4 rounded-xl border border-slate-200 flex items-center justify-between bg-slate-50/60">
                    <div>
                      <p className="text-xs font-bold text-slate-900">Pay at Counter</p>
                      <p className="text-[11px] text-slate-500">Dine first, settle bill later at cashier desk</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={payAtCounterEnabled}
                        onChange={(e) => setPayAtCounterEnabled(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600" />
                    </label>
                  </div>

                  <div className="p-4 rounded-xl border border-slate-200 flex items-center justify-between bg-slate-50/60">
                    <div>
                      <p className="text-xs font-bold text-slate-900">Cash Payment</p>
                      <p className="text-[11px] text-slate-500">Accept cash settlement via counter register</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cashEnabled}
                        onChange={(e) => setCashEnabled(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-brand-orange" />
                    </label>
                  </div>

                  <div className="p-4 rounded-xl border border-slate-200 flex items-center justify-between bg-slate-50/60">
                    <div>
                      <p className="text-xs font-bold text-slate-900">UPI at Counter</p>
                      <p className="text-[11px] text-slate-500">Customer scans merchant QR at table or counter</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={upiAtCounterEnabled}
                        onChange={(e) => setUpiAtCounterEnabled(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-green-600" />
                    </label>
                  </div>

                  <div className="p-4 rounded-xl border border-slate-200 flex items-center justify-between bg-slate-50/60">
                    <div>
                      <p className="text-xs font-bold text-slate-900">Online Prepaid Payment (Optional)</p>
                      <p className="text-[11px] text-slate-500">Show direct UPI pay-now option during checkout</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={onlinePrepaidEnabled}
                        onChange={(e) => setOnlinePrepaidEnabled(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-brand-purple" />
                    </label>
                  </div>
                </div>

                {/* Strict Prepaid Policy Toggle */}
                <div
                  className={`p-4 rounded-xl border flex items-center justify-between transition-colors ${
                    requireAdvancePayment
                      ? 'bg-amber-50 border-amber-300'
                      : 'bg-slate-50/60 border-slate-200'
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-xs font-bold text-slate-900">Require Advance Online Payment (Prepaid-Only)</p>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          requireAdvancePayment
                            ? 'bg-amber-200 text-amber-900'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {requireAdvancePayment ? 'Prepaid Enforced' : 'Pay Later Allowed (Default)'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      Keep OFF for full-service dine-in. Only enable if your counter requires prepaid UPI UTR before accepting orders.
                    </p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0 ml-4">
                    <input
                      type="checkbox"
                      checked={requireAdvancePayment}
                      onChange={(e) => setRequireAdvancePayment(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-amber-600" />
                  </label>
                </div>

                {requireAdvancePayment && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-[11px] text-amber-900 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      <strong>Prepaid-Only Mode Active:</strong> Customers browsing via table QR will be required to submit an online prepaid transaction reference before placing an order. Unpaid "Place Order" checkout is blocked while this is enabled.
                    </span>
                  </div>
                )}

                <div className="p-3 rounded-xl border border-slate-200 flex items-center justify-between bg-white text-xs">
                  <div>
                    <p className="font-bold text-slate-900">Master Merchant UPI QR Generation</p>
                    <p className="text-[11px] text-slate-500">Allow generating bill-specific UPI QR links from VPA below</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={upiEnabled}
                    onChange={(e) => setUpiEnabled(e.target.checked)}
                    className="w-4 h-4 accent-green-600 rounded"
                  />
                </div>
              </div>

              {/* Merchant Details */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <Input
                  label="Merchant UPI ID (VPA)"
                  placeholder="e.g. grandbistro@okaxis or your-resto@icici"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  required={upiEnabled}
                />
                <Input
                  label="Merchant Legal / Display Name"
                  placeholder="e.g. The Grand Bistro Indiranagar"
                  value={merchantName}
                  onChange={(e) => setMerchantName(e.target.value)}
                  required={upiEnabled}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="UPI Payment Display Label (on customer bill)"
                  value={upiDisplayName}
                  onChange={(e) => setUpiDisplayName(e.target.value)}
                  placeholder="e.g. Direct UPI (Zero Extra Charge)"
                />
                <Input
                  label="Static Merchant QR Code Image URL"
                  value={qrImageUrl}
                  onChange={(e) => setQrImageUrl(e.target.value)}
                  placeholder="https://... or upload image below"
                />
              </div>

              {/* QR Upload and Preview Box */}
              <div className="p-4 bg-slate-50 border border-dashed border-slate-300 rounded-2xl flex flex-col sm:flex-row items-center gap-6">
                <div className="w-32 h-32 bg-white rounded-xl border border-slate-200 flex items-center justify-center p-2 shadow-sm shrink-0 overflow-hidden">
                  {qrImageUrl || generatedUpiPreview ? (
                    <img
                      src={qrImageUrl || generatedUpiPreview}
                      alt="Merchant UPI QR"
                      className="w-full h-full object-contain bg-white"
                    />
                  ) : (
                    <QrCode className="w-12 h-12 text-slate-300" />
                  )}
                </div>

                <div className="space-y-2 text-xs">
                  <span className="font-bold text-slate-900 block">Upload Official Merchant UPI QR Code</span>
                  <p className="text-slate-500">
                    Upload your physical merchant standee QR (from BharatPe, PhonePe, Paytm, or your bank).
                    Customers will see this along with dynamically generated bill QR.
                  </p>
                  <label className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-100 rounded-xl cursor-pointer font-bold text-slate-700 shadow-sm transition-colors">
                    <Upload className="w-3.5 h-3.5 text-brand-orange" />
                    <span>Upload QR Image File</span>
                    <input type="file" accept="image/*" onChange={handleQRFileUpload} className="hidden" />
                  </label>
                </div>
              </div>

              {/* Payment Instructions */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Customer Payment Instructions
                </label>
                <textarea
                  rows={2}
                  value={paymentInstructions}
                  onChange={(e) => setPaymentInstructions(e.target.value)}
                  className="w-full p-3 border border-slate-300 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-brand-purple"
                  placeholder="Instructions displayed on customer payment page"
                />
              </div>

              {/* Security & Verification Constraints */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50/60 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-bold text-slate-900">Require Transaction Reference (UTR)</p>
                    <p className="text-[11px] text-slate-500">Mandate customer to enter 12-digit bank reference</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={requireTransactionRef}
                    onChange={(e) => setRequireTransactionRef(e.target.checked)}
                    className="w-4 h-4 accent-amber-600 rounded"
                  />
                </div>

                <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/60 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-bold text-slate-900">Require Cash Counter Verification</p>
                    <p className="text-[11px] text-slate-500">Only verified UTR marks order as PAID</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={manualVerificationEnabled}
                    onChange={(e) => setManualVerificationEnabled(e.target.checked)}
                    className="w-4 h-4 accent-blue-600 rounded"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" variant="orange" size="lg" leftIcon={<Save className="w-4 h-4" />}>
                Save Payment & UPI Configuration
              </Button>
            </div>
          </form>
        )}

        {/* ============================================================== */}
        {/* TAB 4: QR CONFIRMATION, SMART ROUTING & FAKE ORDER PROTECTION  */}
        {/* ============================================================== */}
        {activeTab === 'ROUTING_ABUSE' && (
          <form onSubmit={handleSaveRoutingAbuse} className="space-y-6">
            <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-6 space-y-5">
              <div className="pb-3 border-b border-slate-100">
                <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-emerald-600" />
                  <span>QR Order One-Tap Waiter Approval & Smart Routing</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Keep dine-in friction at zero while preventing unverified QR spam from hitting Kitchen displays.
                </p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 flex items-center justify-between bg-slate-50/60">
                <div>
                  <p className="text-xs font-bold text-slate-900">Require One-Tap Waiter Confirmation for QR Orders</p>
                  <p className="text-[11px] text-slate-500">
                    When ON, customer QR orders enter PENDING_CONFIRMATION and wait for Waiter/Counter approval before creating Kitchen tickets.
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer ml-4">
                  <input
                    type="checkbox"
                    checked={requireWaiterConfirmation}
                    onChange={(e) => setRequireWaiterConfirmation(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600" />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Input
                    label="Waiter Reassignment Timeout (Seconds)"
                    type="number"
                    min="5"
                    max="300"
                    value={waiterConfirmTimeoutSeconds}
                    onChange={(e) => setWaiterConfirmTimeoutSeconds(parseInt(e.target.value, 10) || 20)}
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Default 20s. If an assigned waiter is busy or unresponsive, the order reassigns to the next available waiter or escalates to Counter & Owner.
                  </p>
                </div>

                <div>
                  <Input
                    label="Unconfirmed Order Expiry (Minutes)"
                    type="number"
                    min="2"
                    max="60"
                    value={pendingOrderExpireMinutes}
                    onChange={(e) => setPendingOrderExpireMinutes(parseInt(e.target.value, 10) || 10)}
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Orders still unconfirmed after this window expire cleanly without ever dispatching to Kitchen.
                  </p>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-100 shadow-card p-6 space-y-5">
              <div className="pb-3 border-b border-slate-100">
                <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-brand-orange" />
                  <span>Fake Order Detection & Device Abuse Prevention</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Multi-signal risk scoring protects staff from rapid automated spam without punishing normal dine-in guests.
                </p>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 flex items-center justify-between bg-slate-50/60">
                <div>
                  <p className="text-xs font-bold text-slate-900">Enable Multi-Signal Abuse Protection</p>
                  <p className="text-[11px] text-slate-500">
                    Tracks rapid bursts, cross-table spam, repeated waiter rejections, and abandoned orders using an app-scoped device ID.
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer ml-4">
                  <input
                    type="checkbox"
                    checked={abuseDetectionEnabled}
                    onChange={(e) => setAbuseDetectionEnabled(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-brand-orange" />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <Input
                  label="Flag Risk Score Threshold"
                  type="number"
                  min="15"
                  max="90"
                  value={abuseFlagThreshold}
                  onChange={(e) => setAbuseFlagThreshold(parseInt(e.target.value, 10) || 35)}
                />
                <Input
                  label="Temp Restriction Score"
                  type="number"
                  min="30"
                  max="100"
                  value={abuseTempRestrictThreshold}
                  onChange={(e) => setAbuseTempRestrictThreshold(parseInt(e.target.value, 10) || 70)}
                />
                <Input
                  label="Cooldown Duration (Min)"
                  type="number"
                  min="1"
                  max="240"
                  value={abuseTempRestrictMinutes}
                  onChange={(e) => setAbuseTempRestrictMinutes(parseInt(e.target.value, 10) || 15)}
                />
                <Input
                  label="Max Orders / 5m Window"
                  type="number"
                  min="2"
                  max="30"
                  value={maxOrdersPerDeviceWindow}
                  onChange={(e) => setMaxOrdersPerDeviceWindow(parseInt(e.target.value, 10) || 5)}
                />
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 space-y-1">
                <p className="font-bold text-slate-800">Firebase Spark Architecture Transparency:</p>
                <p>
                  Because this app runs on Firebase Spark without Cloud Functions or a dedicated backend server, routing timers tick while active staff dashboards are open and risk tracking relies on an app-scoped browser device token (<span className="font-mono">resto_app_device_id</span>). IP-level rate limiting and hardware attestation require Cloud Functions + Firebase App Check.
                </p>
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" variant="primary" size="lg" leftIcon={<Save className="w-4 h-4" />}>
                Save Confirmation & Protection Settings
              </Button>
            </div>
          </form>
        )}

        {/* ============================================================== */}
        {/* TAB 5: ROLE-SPECIFIC WEB APP & PWA DOWNLOADS                   */}
        {/* ============================================================== */}
        {activeTab === 'APP_DOWNLOAD' && (
          <div className="space-y-6">
            <div className="bg-slate-950 text-white rounded-2xl border border-slate-800 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <RestoLogo size="xl" className="border border-slate-700/70 shadow-lg" />
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-brand-orange">
                    Installable Station Launchers
                  </p>
                  <h2 className="text-lg font-extrabold text-white mt-0.5">
                    RESTO OS Web App Downloads
                  </h2>
                  <p className="text-xs text-slate-300 mt-1 max-w-xl leading-relaxed">
                    Every staff and management role installs its own dedicated workspace app — Customer QR pages stay browser-only with zero staff app clutter.
                  </p>
                </div>
              </div>
              <PWAInstallControl
                role="admin"
                variant="dark"
                compactOnMobile={false}
                showWhenInstalled={true}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(['admin', 'owner', 'counter', 'kitchen', 'waiter'] as InstallableAppRole[]).map(
                (roleKey) => {
                  const meta = ROLE_PWA_APPS[roleKey];
                  const origin = typeof window !== 'undefined' ? window.location.origin : '';
                  const launchUrl = `${origin}${meta.startUrl}`;
                  const isCopied = copiedRoleUrl === roleKey;
                  return (
                    <div
                      key={roleKey}
                      className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between gap-4 shadow-sm"
                    >
                      <div className="flex items-start gap-3.5">
                        <RestoLogo size="lg" className="border border-slate-200 shadow-sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-sm font-bold text-slate-900 truncate">
                              {meta.shortName}
                            </h3>
                            <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap shrink-0">
                              {meta.accentLabel}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                            {meta.description}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 mt-1.5">
                            Start route: {meta.startUrl}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
                        <PWAInstallControl
                          role={roleKey}
                          variant="light"
                          compactOnMobile={false}
                          showWhenInstalled={true}
                        />
                        <a
                          href={launchUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Open Station</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => handleCopyStationUrl(roleKey)}
                          className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ml-auto"
                        >
                          {isCopied ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{isCopied ? 'Copied' : 'Copy Link'}</span>
                        </button>
                      </div>
                    </div>
                  );
                }
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 text-xs text-slate-600 space-y-2">
              <p className="font-bold text-slate-900 flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-brand-purple" />
                <span>How to install on dedicated restaurant tablets &amp; phones</span>
              </p>
              <p className="leading-relaxed">
                Open a station link above (for example <span className="font-mono">/kitchen</span> on the kitchen tablet or <span className="font-mono">/waiter</span> on a server&apos;s mobile) in Chrome, Edge, or iOS Safari, then tap <strong>Download App</strong> or <strong>Add to Home Screen</strong>. Each terminal opens directly into its assigned console.
              </p>
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
};
