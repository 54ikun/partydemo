import type * as Three from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
export type GlbLodLevel = 0 | 1 | 2;
export type GlbTextureVariant = 'astc' | 'dxt';
export interface GlbLoadOptions {
  /** 分级档位，默认 0；目标档加载失败自动回退 0 档。 */
  lod?: GlbLodLevel;
  /** 中断加载：reject，底层请求结果被丢弃。 */
  signal?: AbortSignal;
}
/**
 * 加载模型 GLB 的标准入口（资产库与 AIGC 模型通用）。
 * 内部完成选档回退、压缩贴图变体探测、KTX2 接线与 PNG 回退，调用方无需拼 URL 或接线。
 */
export function loadGlbModel<T = GLTF>(
  THREE: typeof Three,
  renderer: Three.WebGLRenderer,
  url: string,
  options?: GlbLoadOptions,
): Promise<T>;
/** 进阶：0 档原样返回，1/2 档在扩展名前插入 `_L1`/`_L2`；data:/blob: 与非模型路径原样返回。传入的 path 必须是 0 档基线路径。 */
export function withGlbLod(path: string, level: GlbLodLevel): string;
/** 进阶：按 WebGL 扩展选压缩贴图变体；有 ASTC 用 astc，否则有 S3TC/DXT 用 dxt，都没有时返回 null（留在 PNG）。 */
export function pickGlbTextureVariant(gl: WebGLRenderingContext | WebGL2RenderingContext): GlbTextureVariant | null;
/** 进阶：生成把库模型外部 PNG 改写为 KTX2 sidecar 的 LoadingManager URL 改写函数。 */
export function glbCompressedTextureUrlModifier(variant: GlbTextureVariant): (url: string) => string;
