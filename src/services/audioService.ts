// ====================================================================
// RESTO OS - Web Audio Synthetic Alert Service
// Generates crystal-clear audio notifications without external files
// Resumes suspended AudioContext automatically on user interaction
// ====================================================================

class AudioAlertService {
  private audioCtx: AudioContext | null = null;
  private isMuted: boolean = false;
  private volume: number = 0.85;
  private isUnlocked: boolean = false;

  constructor() {
    if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      const storedMute = localStorage.getItem('resto_audio_muted');
      if (storedMute !== null) {
        this.isMuted = storedMute === 'true';
      }
      const storedVolume = localStorage.getItem('resto_audio_volume');
      if (storedVolume !== null) {
        const parsed = parseFloat(storedVolume);
        if (!isNaN(parsed) && parsed >= 0 && parsed <= 1) {
          this.volume = parsed;
        }
      }
    }

    if (typeof window !== 'undefined') {
      const handleUserGesture = () => {
        this.unlock();
      };
      window.addEventListener('pointerdown', handleUserGesture, { passive: true });
      window.addEventListener('touchstart', handleUserGesture, { passive: true });
      window.addEventListener('keydown', handleUserGesture, { passive: true });
    }
  }

  private createOrGetContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx) {
      const AudioCtxClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtxClass) {
        try {
          this.audioCtx = new AudioCtxClass();
        } catch {
          return null;
        }
      }
    }
    return this.audioCtx;
  }

  public unlock(): boolean {
    const ctx = this.createOrGetContext();
    if (!ctx) return false;
    this.isUnlocked = true;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx.state === 'running';
  }

  public isAudioContextRunning(): boolean {
    return Boolean(this.isUnlocked && (!this.audioCtx || this.audioCtx.state === 'running'));
  }

  private playWithContext(scheduleFn: (ctx: AudioContext) => boolean): boolean {
    if (this.isMuted) return false;
    const ctx = this.createOrGetContext();
    if (!ctx) return false;

    if (ctx.state === 'suspended') {
      ctx
        .resume()
        .then(() => {
          if (!this.isMuted) {
            scheduleFn(ctx);
          }
        })
        .catch(() => {});
      return true;
    }

    return scheduleFn(ctx);
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
    if (!muted) {
      this.unlock();
    }
    if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      localStorage.setItem('resto_audio_muted', String(muted));
    }
  }

  public getIsMuted(): boolean {
    return this.isMuted;
  }

  public setVolume(volume: number) {
    this.volume = Math.max(0, Math.min(1.0, volume));
    if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      localStorage.setItem('resto_audio_volume', String(this.volume));
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  // Soft pleasant chime for new kitchen orders
  public playNewOrderChime(customVolume?: number): boolean {
    const vol = typeof customVolume === 'number' ? customVolume : this.volume;
    return this.playWithContext((ctx) => {
      try {
        const now = ctx.currentTime;
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gainNode = ctx.createGain();

        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(523.25, now); // C5
        osc1.frequency.exponentialRampToValueAtTime(783.99, now + 0.3); // G5

        osc2.type = 'triangle';
        osc2.frequency.setValueAtTime(659.25, now + 0.15); // E5

        gainNode.gain.setValueAtTime(0, now);
        gainNode.gain.linearRampToValueAtTime(0.38 * vol, now + 0.04);
        gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.85);

        osc1.connect(gainNode);
        osc2.connect(gainNode);
        gainNode.connect(ctx.destination);

        osc1.start(now);
        osc2.start(now + 0.15);
        osc1.stop(now + 0.85);
        osc2.stop(now + 0.85);
        return true;
      } catch {
        return false;
      }
    });
  }

  // Attention alert for repeat scan requests or urgent kitchen alerts
  public playRepeatScanAlert(customVolume?: number): boolean {
    const vol = typeof customVolume === 'number' ? customVolume : this.volume;
    return this.playWithContext((ctx) => {
      try {
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gainNode = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(440, now); // A4
        osc.frequency.setValueAtTime(880, now + 0.15); // A5
        osc.frequency.setValueAtTime(440, now + 0.3); // A4

        gainNode.gain.setValueAtTime(0.4 * vol, now);
        gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.65);

        osc.connect(gainNode);
        gainNode.connect(ctx.destination);

        osc.start(now);
        osc.stop(now + 0.65);
        return true;
      } catch {
        return false;
      }
    });
  }

  // Distinct double-strike bell tone for Call Waiter, Order Ready, and Request Bill
  public playWaiterCallBell(customVolume?: number): boolean {
    const vol = typeof customVolume === 'number' ? customVolume : this.volume;
    return this.playWithContext((ctx) => {
      try {
        const now = ctx.currentTime;
        const strikes = [
          { offset: 0, f1: 1046.5, f2: 1318.5 },
          { offset: 0.24, f1: 1174.66, f2: 1567.98 },
        ];

        strikes.forEach(({ offset, f1, f2 }) => {
          const osc1 = ctx.createOscillator();
          const osc2 = ctx.createOscillator();
          const gainNode = ctx.createGain();

          osc1.type = 'sine';
          osc1.frequency.setValueAtTime(f1, now + offset);

          osc2.type = 'triangle';
          osc2.frequency.setValueAtTime(f2, now + offset + 0.03);

          gainNode.gain.setValueAtTime(0, now + offset);
          gainNode.gain.linearRampToValueAtTime(0.45 * vol, now + offset + 0.02);
          gainNode.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.6);

          osc1.connect(gainNode);
          osc2.connect(gainNode);
          gainNode.connect(ctx.destination);

          osc1.start(now + offset);
          osc2.start(now + offset + 0.03);
          osc1.stop(now + offset + 0.6);
          osc2.stop(now + offset + 0.6);
        });

        return true;
      } catch {
        return false;
      }
    });
  }

  public playOrderReadyChime(customVolume?: number): boolean {
    return this.playWaiterCallBell(customVolume);
  }

  public playNewOrderBeep(customVolume?: number): boolean {
    return this.playNewOrderChime(customVolume);
  }

  // Crisp register cash chime for counter billing and payments
  public playCounterChime(customVolume?: number): boolean {
    const vol = typeof customVolume === 'number' ? customVolume : this.volume;
    return this.playWithContext((ctx) => {
      try {
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gainNode = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(987.77, now); // B5
        osc.frequency.setValueAtTime(1318.51, now + 0.1); // E6

        gainNode.gain.setValueAtTime(0, now);
        gainNode.gain.linearRampToValueAtTime(0.4 * vol, now + 0.02);
        gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.55);

        osc.connect(gainNode);
        gainNode.connect(ctx.destination);

        osc.start(now);
        osc.stop(now + 0.55);
        return true;
      } catch {
        return false;
      }
    });
  }

  // Mobile device haptic feedback / vibration for handheld waiter devices
  public vibrate(pattern: number | number[] = [250, 100, 250]): boolean {
    if (typeof window !== 'undefined' && 'navigator' in window && 'vibrate' in navigator) {
      try {
        return navigator.vibrate(pattern);
      } catch {
        return false;
      }
    }
    return false;
  }
}

export const audioService = new AudioAlertService();
