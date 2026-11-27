export interface AssetUrlOptions { cdnBaseUrl?: string; baseUrl?: string }
export function resolveAssetUrl(path: string, options?: AssetUrlOptions): string;
export function decodeImage(blob: Blob, options?: { signal?: AbortSignal }): Promise<ImageBitmap | HTMLImageElement>;
export interface AssetProgress { active: number; queued: number; completed: number; total: number; ratio: number }
export interface AssetLoadOptions { type?: string; signal?: AbortSignal }
export interface AssetLoaderOptions extends AssetUrlOptions {
  concurrency?: number;
  fetch?: typeof fetch;
  decodeImage?: (blob: Blob, options: { signal: AbortSignal }) => Promise<unknown>;
  loaders?: Record<string, (url: string, options: { signal: AbortSignal }) => Promise<unknown>>;
  disposeResource?: (value: unknown, type: string) => void;
  onProgress?: (progress: AssetProgress) => void;
}
export interface AssetLoader {
  load<T = ImageBitmap | HTMLImageElement>(path: string, options?: AssetLoadOptions): Promise<T>;
  loadAll<T = unknown>(items: readonly (string | ({ path: string } & AssetLoadOptions))[], options?: { signal?: AbortSignal }): Promise<T[]>;
  get<T = unknown>(path: string, type?: string): T | undefined;
  has(path: string, type?: string): boolean;
  progress(): AssetProgress;
  release(path: string, type?: string): boolean;
  clear(): void;
  dispose(): void;
}
export function createAssetLoader(options?: AssetLoaderOptions): AssetLoader;
