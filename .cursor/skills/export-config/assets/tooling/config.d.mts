export interface ControlMetadata {
  type?: 'int' | 'float' | 'number' | 'num_slider' | 'bool' | 'boolean' | 'switch' | 'enum' | 'dropdown' | 'string' | 'text' | 'color' | 'resource';
  enabled?: boolean; expose?: boolean; title?: string; description?: string;
  min?: number; max?: number; step?: number; unit?: string; alpha?: boolean;
  options?: Array<string | number | {value: string | number; label?: string}>;
  tab?: string; group?: string; priority?: number;
  category?: string; subcategory?: string; asset_type?: string;
}
export interface ConfigEntry {
  schema: string; enabled: boolean; title: string; description: string;
  locator: { tab: string; group: string; priority: number };
  control: Record<string, unknown> & { type: string; default: unknown; value?: unknown; origin?: unknown };
}
export interface ConfigOptions { onWarn?: (message: string) => void; cdnBase?: string }
export function normalizeAssetUrl(value: unknown, cdnBase?: string): string;
export function inferControl(value: unknown, metadata?: ControlMetadata): ConfigEntry['control'] | null;
export function validateControlValue(control: ConfigEntry['control'], value: unknown): boolean;
export function createConfigEntries(owner: string, data: object, metadata?: Record<string, ControlMetadata>, previous?: ConfigEntry[], options?: ConfigOptions): ConfigEntry[];
export function resolveConfig<T extends object>(owner: string, data: T, metadata?: Record<string, ControlMetadata>, entries?: ConfigEntry[], options?: ConfigOptions): T;
