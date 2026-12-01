// Lightweight procedural WebAudio sound effects for party feedback.
// Safe in headless/autoplay-restricted browsers: silently no-ops if unavailable.

class SoundEngine {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(freq: number, duration: number, type: OscillatorType = 'triangle', gainVal = 0.12, slideTo?: number, delay = 0): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainVal, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public click(): void {
    this.tone(540, 0.06, 'triangle', 0.09, 720);
  }

  public diceTick(): void {
    this.tone(320 + Math.random() * 240, 0.045, 'square', 0.06);
  }

  public step(): void {
    this.tone(420, 0.07, 'sine', 0.1, 610);
  }

  public keyPickup(): void {
    this.tone(880, 0.08, 'triangle', 0.11, 1320);
    this.tone(1320, 0.12, 'triangle', 0.09, 1760, 0.06);
  }

  public hit(): void {
    this.tone(170, 0.18, 'sawtooth', 0.16, 55);
  }

  public explosion(): void {
    this.tone(130, 0.32, 'sawtooth', 0.18, 36);
    this.tone(95, 0.28, 'square', 0.12, 32, 0.03);
  }

  public heal(): void {
    this.tone(520, 0.12, 'sine', 0.11, 780);
    this.tone(780, 0.16, 'sine', 0.11, 1040, 0.09);
  }

  public chestFanfare(): void {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, idx) => this.tone(n, 0.18, 'triangle', 0.14, undefined, idx * 0.09));
  }

  public laser(): void {
    this.tone(1100, 0.35, 'sawtooth', 0.14, 180);
  }

  public rocket(): void {
    this.tone(240, 0.36, 'sawtooth', 0.12, 620);
  }

  public portal(): void {
    this.tone(420, 0.24, 'sine', 0.12, 920);
    this.tone(920, 0.24, 'sine', 0.1, 340, 0.14);
  }

  public cannonFire(): void {
    this.tone(150, 0.16, 'square', 0.13, 52);
  }

  public jump(): void {
    this.tone(310, 0.12, 'sine', 0.1, 620);
  }
}

export const sound = new SoundEngine();
