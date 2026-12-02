export const QUALITY_PROFILES = {
  performance: { label: '流畅', pixelRatio: 0.9, shadowSize: 0 },
  balanced: { label: '均衡', pixelRatio: 1.25, shadowSize: 1024 },
  high: { label: '高清', pixelRatio: 2, shadowSize: 2048 },
} as const;

export interface GameSettings {
  quality: 'auto' | keyof typeof QUALITY_PROFILES;
  frameLimit: 30 | 60 | 0;
  shadows: 'auto' | 'off';
  showFps: boolean;
  muted: boolean;
}

const settingsKey = 'pummel-party-settings-v1';
export const DEFAULT_SETTINGS: GameSettings = {
  quality: 'auto', frameLimit: 60, shadows: 'auto', showFps: false, muted: false,
};

export function normalizeGameSettings(data: unknown): GameSettings {
  const raw = data && typeof data === 'object' ? data as Partial<GameSettings> : {};
  return {
    quality: raw.quality && Object.hasOwn(QUALITY_PROFILES, raw.quality) ? raw.quality : 'auto',
    frameLimit: raw.frameLimit === 0 || raw.frameLimit === 30 ? raw.frameLimit : 60,
    shadows: raw.shadows === 'off' ? 'off' : 'auto',
    showFps: raw.showFps === true,
    muted: raw.muted === true,
  };
}

export function readGameSettings(): GameSettings {
  try {
    return normalizeGameSettings(JSON.parse(localStorage.getItem(settingsKey) ?? 'null'));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function writeGameSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(settingsKey, JSON.stringify(settings));
  } catch { /* storage blocked by the browser */ }
}

export function effectiveQuality(settings: GameSettings, touch: boolean) {
  return QUALITY_PROFILES[settings.quality === 'auto' ? touch ? 'performance' : 'balanced' : settings.quality];
}
