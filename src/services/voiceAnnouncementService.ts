// ====================================================================
// RESTO OS - Smart Voice Announcement Engine (SpeechSynthesis + Queue)
// Role-filtered, Hindi/English, Autoplay-safe & Non-overlapping
// ====================================================================

import { VoiceLanguage, VoiceEventType, StaffRoleType, NotificationEvent, VoiceSettings } from '../types';
import { audioService } from './audioService';
import { isOnlineWebsiteOrderPayload, parseOnlineOrderTableTag } from '../utils/orderSource';

interface QueuedAnnouncement {
  id: string;
  text: string;
  language: VoiceLanguage;
  volume: number;
  rate: number;
  repeatCount: number;
}

const SPEECH_WATCHDOG_MS = 12000;

class VoiceAnnouncementService {
  private queue: QueuedAnnouncement[] = [];
  private isSpeaking: boolean = false;
  private isAudioUnlocked: boolean = false;
  private announcedEventIds: Set<string> = new Set();
  private sessionStartTime: number = Date.now();
  private availableVoices: SpeechSynthesisVoice[] = [];
  private voicesLoaded: boolean = false;
  private activeUtterance: SpeechSynthesisUtterance | null = null;
  private speechWatchdogId: ReturnType<typeof setTimeout> | null = null;
  private unlockListeners = new Set<(unlocked: boolean) => void>();

  constructor() {
    if (typeof window !== 'undefined') {
      this.initVoices();
      if ('speechSynthesis' in window) {
        window.speechSynthesis.onvoiceschanged = () => {
          this.initVoices();
        };
      }

      const handleGestureUnlock = () => {
        if (!this.isAudioUnlocked) {
          this.markUnlockedSilently();
        } else {
          audioService.unlock();
        }
      };
      window.addEventListener('pointerdown', handleGestureUnlock, { passive: true });
      window.addEventListener('touchstart', handleGestureUnlock, { passive: true });
      window.addEventListener('keydown', handleGestureUnlock, { passive: true });
    }
  }

  private initVoices() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        this.availableVoices = window.speechSynthesis.getVoices() || [];
        if (this.availableVoices.length > 0) {
          this.voicesLoaded = true;
        }
      } catch {
        // Fallback
      }
    }
  }

  private markUnlockedSilently() {
    this.isAudioUnlocked = true;
    audioService.unlock();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.resume();
      } catch {
        // ignore
      }
    }
    this.unlockListeners.forEach((fn) => {
      try {
        fn(true);
      } catch {
        // ignore
      }
    });
    if (this.queue.length > 0 && !this.isSpeaking) {
      this.processNextInQueue();
    }
  }

  /**
   * Browser autoplay policy compliance:
   * Explicit user activation primes both WebAudio and SpeechSynthesis
   */
  public unlockAudio(playPrimeChime = true): boolean {
    this.isAudioUnlocked = true;
    audioService.unlock();
    if (typeof window !== 'undefined') {
      if (playPrimeChime) {
        audioService.playNewOrderChime();
      }
      if ('speechSynthesis' in window) {
        try {
          window.speechSynthesis.resume();
        } catch {
          // ignore
        }
      }
    }
    this.unlockListeners.forEach((fn) => {
      try {
        fn(true);
      } catch {
        // ignore
      }
    });
    if (this.queue.length > 0 && !this.isSpeaking) {
      this.processNextInQueue();
    }
    return true;
  }

  public getIsAudioUnlocked(): boolean {
    return this.isAudioUnlocked;
  }

  public subscribeUnlock(listener: (unlocked: boolean) => void): () => void {
    this.unlockListeners.add(listener);
    listener(this.isAudioUnlocked);
    return () => {
      this.unlockListeners.delete(listener);
    };
  }

  /**
   * Determine if an event type is relevant to a staff role
   */
  public isEventRelevantToRole(
    eventType: VoiceEventType,
    role: StaffRoleType,
    payload: Record<string, any>,
    currentStaffId?: string
  ): boolean {
    const isOnlineOrder = isOnlineWebsiteOrderPayload(payload);

    // Admin / Owner receives all critical events
    if (role === 'admin' || role === 'owner' || role === 'master_admin') {
      return true;
    }

    if (role === 'counter') {
      if (
        (eventType === 'ORDER_READY' || (eventType as string) === 'ORDER_SERVED') &&
        (isOnlineOrder || payload?.notify_counter === true)
      ) {
        return true;
      }
      if (eventType === 'ORDER_CONFIRMATION_NEEDED' && isOnlineOrder) {
        return true;
      }
      return [
        'NEW_ORDER',
        'NEW_TABLE_ORDER',
        'ONLINE_ORDER',
        'TABLE_BOOKING',
        'REQUEST_BILL',
        'PAYMENT_RECEIVED',
        'REPEAT_SCAN',
        'REPEAT_SCAN_APPROVAL',
        'URGENT_ASSISTANCE',
      ].includes(eventType);
    }

    if (role === 'waiter') {
      // Waiter ONLY handles restaurant dine-in table orders/calls — never online website orders or website bookings
      if (isOnlineOrder || eventType === 'ONLINE_ORDER' || eventType === 'TABLE_BOOKING') {
        return false;
      }
      // If order/table is assigned to another waiter, skip personal waiter alert
      if (payload.waiter_id && currentStaffId && payload.waiter_id !== currentStaffId) {
        return false;
      }
      return [
        'NEW_ORDER',
        'NEW_TABLE_ORDER',
        'CALL_WAITER',
        'ORDER_READY',
        'URGENT_ASSISTANCE',
      ].includes(eventType);
    }

    if (role === 'kitchen') {
      return [
        'NEW_ORDER',
        'NEW_TABLE_ORDER',
        'ORDER_CANCELLED',
        'URGENT_ASSISTANCE',
      ].includes(eventType);
    }

    return false;
  }

  /**
   * Generate phrasing in Hindi or English according to specs
   */
  public formatAnnouncementText(
    eventType: VoiceEventType,
    payload: Record<string, any>,
    language: VoiceLanguage = 'hi',
    targetRole?: StaffRoleType
  ): string {
    if (eventType === 'TABLE_BOOKING') {
      const guestName = payload.guest_name || payload.customer_name || 'Guest';
      const guestCount = payload.guest_count || 2;
      const dateStr = payload.reservation_date || '';
      const timeStr = payload.reservation_time || '';
      const occasion = payload.occasion && payload.occasion !== 'None' ? payload.occasion : '';
      const occasionHi = occasion ? ` (${occasion})` : '';
      const occasionEn = occasion ? ` for ${occasion}` : '';

      if (language === 'hi') {
        return `Cashier dhyan dein! ${guestName} ki taraf se ${guestCount} guests ke liye nayi table booking${occasionHi} aayi hai${dateStr ? `, ${dateStr}` : ''}${timeStr ? ` ${timeStr}` : ''}. Kripya confirm karein.`;
      }
      return `Attention Cashier! New table booking request from ${guestName} for ${guestCount} guests${occasionEn}${dateStr ? ` on ${dateStr}` : ''}${timeStr ? ` at ${timeStr}` : ''}. Please review and confirm.`;
    }

    const isOnlineOrder = isOnlineWebsiteOrderPayload(payload) || eventType === 'ONLINE_ORDER';
    const parsedOnline = parseOnlineOrderTableTag(payload.table_number || payload.tableNumber);
    const fulfillment =
      String(payload.fulfillment_type || payload.fulfillmentType || parsedOnline.fulfillmentType || 'DELIVERY').toUpperCase() === 'PICKUP'
        ? 'Pickup'
        : 'Delivery';
    const orderCode = payload.order_code || payload.orderCode || parsedOnline.orderCode || payload.order_number || '';
    const onlineLabel = orderCode ? `Online ${fulfillment} order ${orderCode}` : `Online ${fulfillment} order`;

    if (isOnlineOrder) {
      const amountVal = Number(payload.amount || payload.total_amount || 0);
      const amountTextHi = amountVal > 0 ? `, kul rashi ${Math.round(amountVal)} rupaye` : '';
      const amountTextEn = amountVal > 0 ? ` of ₹${Math.round(amountVal)}` : '';
      const payMethod = payload.payment_method ? ` ${payload.payment_method}` : '';
      const payRef = payload.payment_reference ? ` reference ${payload.payment_reference}` : '';

      if (language === 'hi') {
        switch (eventType) {
          case 'ONLINE_ORDER':
          case 'ORDER_CONFIRMATION_NEEDED':
            return `Cashier dhyan dein! Naya ${onlineLabel} aaya hai${amountTextHi}${payRef ? `, payment${payMethod}${payRef}` : ''}. Kripya payment verify karke kitchen bhejein.`;
          case 'NEW_ORDER':
          case 'NEW_TABLE_ORDER':
            return `Dhyan dijiye! Naya ${onlineLabel} kitchen mein confirm ho gaya hai. Kripya order check karein.`;
          case 'ORDER_READY':
            return `Cashier dhyan dein! ${onlineLabel} handover ke liye ready hai. Kripya counter par dispatch check karein.`;
          case 'PAYMENT_RECEIVED':
            return `${onlineLabel} ka payment receive ho gaya hai.`;
          case 'ORDER_CANCELLED':
            return `${onlineLabel} cancel kar diya gaya hai.`;
          default:
            return `Dhyan dijiye! ${onlineLabel} ka update praapt hua hai.`;
        }
      } else {
        switch (eventType) {
          case 'ONLINE_ORDER':
          case 'ORDER_CONFIRMATION_NEEDED':
            return `Attention Cashier! New ${onlineLabel}${amountTextEn} received${payRef ? ` via${payMethod}${payRef}` : ''}. Please verify payment and confirm to kitchen.`;
          case 'NEW_ORDER':
          case 'NEW_TABLE_ORDER':
            return `Attention Kitchen! New ${onlineLabel} has been confirmed and sent for preparation.`;
          case 'ORDER_READY':
            return `Attention Cashier! ${onlineLabel} is ready for handover and dispatch.`;
          case 'PAYMENT_RECEIVED':
            return `Payment verified for ${onlineLabel}.`;
          case 'ORDER_CANCELLED':
            return `${onlineLabel} has been cancelled.`;
          default:
            return `Attention! New update for ${onlineLabel}.`;
        }
      }
    }

    const rawTable = payload.table_number || (payload.table_id ? `Table ${payload.table_id.slice(-2)}` : 'Table');
    const tableNum = String(rawTable);
    const waiterName = payload.waiter_name;

    if (language === 'hi') {
      switch (eventType) {
        case 'NEW_ORDER':
        case 'NEW_TABLE_ORDER':
          if (targetRole === 'waiter' && waiterName) {
            return `Waiter ${waiterName}, Table number ${tableNum} se naya order aaya hai. Please check your dashboard.`;
          }
          return `Dhyan dijiye! Table number ${tableNum} se naya order aaya hai. Kripya order check karein.`;

        case 'CALL_WAITER':
          return `Dhyan dijiye! Table number ${tableNum} se waiter ko bulaya ja raha hai. Kripya Table Number ${tableNum} par jaiye.`;

        case 'ORDER_READY':
          return `Table number ${tableNum} ka order ready hai. Assigned waiter kripya food collect karein.`;

        case 'REQUEST_BILL':
          return `Table number ${tableNum} se bill request aayi hai.`;

        case 'PAYMENT_RECEIVED':
          return `Table number ${tableNum} ka payment receive ho gaya hai.`;

        case 'REPEAT_SCAN':
          return `Table number ${tableNum} ka repeat QR scan detect hua hai. Counter confirmation required.`;

        case 'REPEAT_SCAN_APPROVAL':
          return `Table number ${tableNum} ka repeat scan approve ho gaya hai.`;

        case 'URGENT_ASSISTANCE':
          return `Dhyan dijiye! Table number ${tableNum} par tatkaal sahayata ki aavashyakta hai.`;

        case 'ORDER_CANCELLED':
          return `Table number ${tableNum} ka order cancel kar diya gaya hai.`;

        default:
          return `Dhyan dijiye! Table number ${tableNum} se notification praapt hui hai.`;
      }
    } else {
      switch (eventType) {
        case 'NEW_ORDER':
        case 'NEW_TABLE_ORDER':
          if (targetRole === 'waiter' && waiterName) {
            return `Waiter ${waiterName}, a new order has been placed from Table Number ${tableNum}. Please check your dashboard.`;
          }
          return `Attention! A new order has been received from Table Number ${tableNum}. Please check the order.`;

        case 'CALL_WAITER':
          return `Attention! A waiter has been requested from Table Number ${tableNum}. Please attend the table.`;

        case 'ORDER_READY':
          return `Order for Table Number ${tableNum} is ready. Assigned waiter please collect the food.`;

        case 'REQUEST_BILL':
          return `A bill has been requested from Table Number ${tableNum}.`;

        case 'PAYMENT_RECEIVED':
          return `Payment received for Table Number ${tableNum}.`;

        case 'REPEAT_SCAN':
          return `Repeat QR scan detected for Table Number ${tableNum}. Counter confirmation required.`;

        case 'REPEAT_SCAN_APPROVAL':
          return `Repeat QR scan has been approved for Table Number ${tableNum}.`;

        case 'URGENT_ASSISTANCE':
          return `Urgent attention required at Table Number ${tableNum}.`;

        case 'ORDER_CANCELLED':
          return `Order for Table Number ${tableNum} has been cancelled.`;

        default:
          return `Attention! New notification for Table Number ${tableNum}.`;
      }
    }
  }

  /**
   * Process a notification event and announce if eligible
   */
  public processNotificationEvent(
    event: NotificationEvent,
    settings: VoiceSettings,
    currentRole: StaffRoleType | 'customer',
    currentStaffId?: string
  ): boolean {
    if (currentRole === 'customer') {
      return false;
    }

    if (this.announcedEventIds.has(event.id)) {
      return false;
    }

    const eventTime = new Date(event.created_at).getTime();
    if (!Number.isNaN(eventTime) && eventTime < this.sessionStartTime - 5000) {
      this.announcedEventIds.add(event.id);
      return false;
    }

    const isRelevant = this.isEventRelevantToRole(
      event.event_type,
      currentRole as StaffRoleType,
      event.event_payload,
      currentStaffId
    );

    if (!isRelevant) {
      this.announcedEventIds.add(event.id);
      return false;
    }

    if (settings.enabled_events && settings.enabled_events[event.event_type] === false) {
      this.announcedEventIds.add(event.id);
      return false;
    }

    if (!settings.voice_enabled) {
      if (settings.sound_enabled) {
        this.playFallbackSound(event.event_type);
      }
      this.announcedEventIds.add(event.id);
      return false;
    }

    this.announcedEventIds.add(event.id);

    if (settings.sound_enabled) {
      this.playFallbackSound(event.event_type);
    }

    const text = this.formatAnnouncementText(
      event.event_type,
      event.event_payload,
      settings.language || 'hi',
      currentRole
    );

    this.enqueueAnnouncement({
      id: event.id,
      text,
      language: settings.language || 'hi',
      volume: typeof settings.volume === 'number' ? settings.volume : 1.0,
      rate: typeof settings.speech_rate === 'number' ? settings.speech_rate : 1.0,
      repeatCount: settings.repeat_count || 1,
    });

    return true;
  }

  /**
   * Enqueue speech item into non-overlapping queue
   */
  public enqueueAnnouncement(item: QueuedAnnouncement) {
    if (this.queue.length >= 10) {
      this.queue.shift();
    }
    this.queue.push(item);
    if (!this.isSpeaking) {
      this.processNextInQueue();
    }
  }

  /**
   * Ensure natural table number pronunciation in speech synthesis (e.g. "Table number 10", never "T-10" or "T10")
   */
  public getSpokenAnnouncementText(text: string): string {
    return text
      .replace(/\bTable\s+number\s+T-0*(\d+)\b/gi, 'Table number $1')
      .replace(/\bTable\s+T-0*(\d+)\b/gi, 'Table number $1')
      .replace(/\bT-0*(\d+)\b/gi, 'Table number $1')
      .replace(/\bTable\s+T(\d+)\b/gi, 'Table number $1');
  }

  private clearSpeechWatchdog() {
    if (this.speechWatchdogId !== null) {
      clearTimeout(this.speechWatchdogId);
      this.speechWatchdogId = null;
    }
  }

  private processNextInQueue() {
    this.clearSpeechWatchdog();

    if (this.queue.length === 0) {
      this.isSpeaking = false;
      this.activeUtterance = null;
      return;
    }

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      this.queue.shift();
      this.isSpeaking = false;
      this.activeUtterance = null;
      return;
    }

    this.isSpeaking = true;
    const current = this.queue[0];
    const spokenText = this.getSpokenAnnouncementText(current.text);

    try {
      window.speechSynthesis.resume();
    } catch {
      // ignore
    }

    const utterance = new SpeechSynthesisUtterance(spokenText);
    this.activeUtterance = utterance; // Keep strong reference so Chromium doesn't GC before onend
    utterance.volume = Math.max(0.1, Math.min(1.0, current.volume));
    utterance.rate = Math.max(0.5, Math.min(2.0, current.rate));

    const voice = this.selectBestVoice(current.language);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang || (current.language === 'hi' ? 'hi-IN' : 'en-IN');
    } else {
      utterance.lang = current.language === 'hi' ? 'hi-IN' : 'en-IN';
    }

    let settled = false;
    const finishItem = (allowRepeat: boolean) => {
      if (settled) return;
      settled = true;
      this.clearSpeechWatchdog();
      this.activeUtterance = null;

      if (allowRepeat) {
        current.repeatCount -= 1;
        if (current.repeatCount > 0) {
          setTimeout(() => this.processNextInQueue(), 500);
          return;
        }
      }

      this.queue.shift();
      setTimeout(() => this.processNextInQueue(), 300);
    };

    utterance.onend = () => finishItem(true);
    utterance.onerror = () => finishItem(false);

    // Watchdog in case Chromium drops onend/onerror silently
    this.speechWatchdogId = setTimeout(() => {
      if (!settled) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
        finishItem(false);
      }
    }, SPEECH_WATCHDOG_MS);

    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      finishItem(false);
    }
  }

  private selectBestVoice(lang: VoiceLanguage): SpeechSynthesisVoice | null {
    if (!this.voicesLoaded) {
      this.initVoices();
    }
    if (!this.availableVoices || this.availableVoices.length === 0) {
      return null;
    }

    if (lang === 'hi') {
      const hindiVoice = this.availableVoices.find(
        (v) => v.lang.toLowerCase().startsWith('hi') || v.name.toLowerCase().includes('hindi')
      );
      if (hindiVoice) return hindiVoice;
    }

    const indianEnglish = this.availableVoices.find(
      (v) => v.lang.toLowerCase() === 'en-in' || v.name.toLowerCase().includes('india')
    );
    if (indianEnglish) return indianEnglish;

    const anyEnglish = this.availableVoices.find((v) => v.lang.toLowerCase().startsWith('en'));
    return anyEnglish || this.availableVoices[0] || null;
  }

  private playFallbackSound(eventType: VoiceEventType) {
    switch (eventType) {
      case 'NEW_ORDER':
      case 'NEW_TABLE_ORDER':
        audioService.playNewOrderChime();
        break;
      case 'CALL_WAITER':
      case 'REQUEST_BILL':
      case 'ORDER_READY':
        audioService.playWaiterCallBell();
        break;
      case 'REPEAT_SCAN':
      case 'URGENT_ASSISTANCE':
      case 'ORDER_CANCELLED':
        audioService.playRepeatScanAlert();
        break;
      default:
        audioService.playNewOrderChime();
    }
  }

  /**
   * Manual test button helper: resets any stalled SpeechSynthesis queue & plays immediately
   */
  public testSpeech(text?: string, lang: VoiceLanguage = 'hi', volume = 1.0, rate = 1.0) {
    this.unlockAudio(false);
    audioService.playWaiterCallBell(volume);

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    this.clearSpeechWatchdog();
    this.queue = [];
    this.isSpeaking = false;
    this.activeUtterance = null;

    const sampleText =
      text ||
      (lang === 'hi'
        ? 'Dhyan dijiye! Yeh Resto OS voice announcement system ka speaker test hai.'
        : 'Attention! This is a speaker test for the Resto OS voice announcement system.');

    this.enqueueAnnouncement({
      id: `test-${Date.now()}`,
      text: sampleText,
      language: lang,
      volume,
      rate,
      repeatCount: 1,
    });
  }

  public speakImmediate(text: string, lang: VoiceLanguage = 'hi') {
    this.enqueueAnnouncement({
      id: `imm-${Date.now()}`,
      text,
      language: lang,
      volume: 1.0,
      rate: 1.0,
      repeatCount: 1,
    });
  }

  public testSpeakerSound() {
    this.unlockAudio(false);
    audioService.playNewOrderChime();
    setTimeout(() => audioService.playWaiterCallBell(), 500);
  }

  public updateSettings(_settings: Partial<VoiceSettings>) {
    // Allows service to update internal cached parameters if needed
  }

  public announceEvent(
    event: NotificationEvent,
    settings: VoiceSettings,
    explicitRole?: StaffRoleType | 'customer',
    explicitStaffId?: string
  ) {
    const storedRole =
      explicitRole ||
      (typeof window !== 'undefined'
        ? localStorage.getItem('resto_active_role') || localStorage.getItem('resto_staff_role')
        : null);
    const role = storedRole || 'customer';
    if (role === 'customer') {
      return;
    }
    const staffId =
      explicitStaffId ??
      (typeof window !== 'undefined' ? localStorage.getItem('resto_staff_id') || undefined : undefined);
    this.processNotificationEvent(event, settings, role as StaffRoleType, staffId);
  }

  public hasAnnounced(eventId: string): boolean {
    return this.announcedEventIds.has(eventId);
  }

  public markAnnounced(eventId: string): void {
    this.announcedEventIds.add(eventId);
  }
}

export const voiceAnnouncementService = new VoiceAnnouncementService();
