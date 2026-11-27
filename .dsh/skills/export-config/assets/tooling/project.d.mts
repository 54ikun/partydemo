import type { ConfigEntry, ControlMetadata } from './config.mjs';
export interface ConfigManifest { configs: string; cdnBase?: string; projectRoot: string }
export function projectPath(root: string, path: string): string;
export function readProjectConfigs(root: string): Promise<{ manifest: ConfigManifest; configs: Array<{ name: string; path: string; metadataPath: string; data: object; metadata: Record<string, ControlMetadata> }>; snapshotPath: string; snapshot: ConfigEntry[] }>;
export function exportProjectConfig(root: string, options?: { check?: boolean; onWarn?: (message: string) => void }): Promise<{ entries: ConfigEntry[]; warnings: string[]; changed: boolean }>;
export function resolvedProjectConfigs(root: string): Promise<Awaited<ReturnType<typeof readProjectConfigs>> & { resolved: Map<string, object> }>;
