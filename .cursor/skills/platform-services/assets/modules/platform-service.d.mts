export type PlatformState = 'pending' | 'active' | 'noop';
export type PlatformEvent = 'state-change' | 'token-refreshed' | 'dispose';
export interface PlatformServiceOptions { window?: Window; targetOrigin?: string; initTimeoutMs?: number; }
export interface PlatformRequestOptions {
  path: string; body?: Record<string, unknown>; timeoutMs?: number; headers?: HeadersInit;
  /** Reject if the host identity has changed since this operation was queued. */
  sessionId?: number;
}
export interface PlatformResponse<T = Record<string, unknown>> { ok: boolean; code: string; message: string; data?: T; }
export interface PlatformService {
  readonly disposed: boolean;
  /**
   * Installs the listener for the parent's `{ type: 'runtime-init' }`; when the page URL carries
   * `qq_test` (with `api` and `app_id`) it starts QQ login + session exchange instead.
   * Does not post to the parent or wait for host identity.
   */
  init(): Promise<void>;
  /** Waits at most initTimeoutMs. Never await before sending the game's ready message. */
  whenReady(): Promise<void>;
  getState(): PlatformState; isReady(): boolean;
  /** Gateway base of the active identity (no trailing slash); '' until active. */
  getApi(): string;
  getAppId(): string; getPlayerId(): string; getPlayerName(): string; getSessionId(): number;
  request<T = Record<string, unknown>>(options: PlatformRequestOptions): Promise<PlatformResponse<T>>;
  on(event: PlatformEvent, listener: (...args: any[]) => void): () => void;
  off(event: PlatformEvent, listener: (...args: any[]) => void): void;
  dispose(): void;
}
export function createPlatformService(options?: PlatformServiceOptions): PlatformService;
export function getPlatformService(options?: PlatformServiceOptions): PlatformService;
export const PlatformServiceManager: Omit<PlatformService, 'disposed'>;
