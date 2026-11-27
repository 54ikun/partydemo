import type { AssetUrlOptions } from './assets.mjs';
export function supportsAstc(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean;
export function toAstcKtxUrl(url: string): string | null;
export interface AstcTextureData { width: number; height: number; internalFormat: number; mipmaps: { width: number; height: number; data: Uint8Array }[] }
export function parseAstcKtx(buffer: ArrayBuffer): AstcTextureData;
export function loadAstcTexture(gl: WebGLRenderingContext | WebGL2RenderingContext, url: string, options?: AssetUrlOptions & {
  fallbackUrl?: string; fetch?: typeof fetch; signal?: AbortSignal;
  decodeImage?: (blob: Blob, options: { signal?: AbortSignal }) => Promise<ImageBitmap | HTMLImageElement>;
  onFallback?: (error: unknown) => void;
}): Promise<{ texture: WebGLTexture; width: number; height: number; format: 'astc' | 'image'; dispose(): void }>;
