// Procedural party feedback and the original board dice sounds.
// Safe in headless/autoplay-restricted browsers: silently no-ops if unavailable.

export type SoundClip = (ctx: BaseAudioContext) => AudioBuffer;

class SoundEngine {
  private ctx: AudioContext | null = null;
  private diceSounds: { jumps: HTMLAudioElement[]; pop: HTMLAudioElement } | null = null;
  private silent = false;
  private inactive = false;
  private voices = new Set<AudioScheduledSourceNode>();
  private clips = new WeakMap<SoundClip, AudioBuffer>();

  public get muted(): boolean { return this.silent; }
  public set muted(value: boolean) {
    this.silent = value;
    if (value) this.stopPlayback();
  }

  public setInactive(inactive: boolean): void {
    this.inactive = inactive;
    if (!inactive) return; // 下次用户操作时再恢复，避免后台声音补播。
    this.stopPlayback();
    if (this.ctx) void this.ctx.suspend().catch(() => {});
  }

  private stopPlayback(): void {
    for (const voice of this.voices) { try { voice.stop(); } catch { /* 已停止 */ } }
    this.voices.clear();
    for (const clip of [...(this.diceSounds?.jumps ?? []), ...(this.diceSounds ? [this.diceSounds.pop] : [])]) {
      clip.pause();
      clip.currentTime = 0;
    }
  }

  public prepareBoardDice(): void {
    if (this.diceSounds) return;
    const asset = (file: string) => new Audio(`${import.meta.env.BASE_URL}assets/props/pummel-dice/${file}`);
    this.diceSounds = {
      jumps: [asset('dice-jump-1.wav'), asset('dice-jump-2.wav')],
      pop: asset('dice-pop.wav'),
    };
    this.diceSounds.pop.volume = .5;
  }

  public boardDiceJump(): void {
    const clips = this.diceSounds?.jumps;
    if (clips) this.playDiceSound(clips[Math.floor(Math.random() * clips.length)]);
  }

  public boardDicePop(): void {
    if (this.diceSounds) this.playDiceSound(this.diceSounds.pop);
  }

  private playDiceSound(clip: HTMLAudioElement): void {
    if (this.muted || this.inactive) return;
    clip.currentTime = 0;
    void clip.play().catch(() => {});
  }

  private ensureContext(): AudioContext | null {
    if (this.muted || this.inactive) return null;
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

  /** Render a reusable clip once, but give each playback its own session lifetime. */
  public playClip(clip: SoundClip, signal: AbortSignal): void {
    if (signal.aborted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    let buffer = this.clips.get(clip);
    if (!buffer) {
      buffer = clip(ctx);
      this.clips.set(clip, buffer);
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    const stop = () => source.stop();
    source.onended = () => {
      signal.removeEventListener('abort', stop);
      this.voices.delete(source);
      source.disconnect();
    };
    source.start();
    this.voices.add(source);
    signal.addEventListener('abort', stop, { once: true });
  }

  private tone(freq: number, duration: number, type: OscillatorType = 'triangle', gainVal = 0.12, slideTo?: number, delay = 0): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    this.voices.add(osc);
    osc.onended = () => { this.voices.delete(osc); osc.disconnect(); };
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
