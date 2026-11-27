import type { PlatformService } from './platform-service.mjs';
export type FieldValue = number | string;
export type FieldsMap = Record<string, FieldValue>;
export type SaveSource = 'cloud' | 'local';
export interface WriteOptions {
  slotKey?: string; label?: string; ifMatchTimestamp?: number | null;
  /** Ask the server to attach its blob to a CONFLICT reply. Off by default: a blob is up to 2 MiB and every conflict would drag it over the wire. */
  conflictIncludeBlob?: boolean;
}
export interface LoadOptions { slotKey?: string; includeBlob?: boolean; }
export interface DeleteOptions { slotKey?: string; fieldKeys?: string[]; clearBlob?: boolean; dropSlot?: boolean; ifMatchTimestamp?: number | null; }
/**
 * On CONFLICT the server's current copy rides along in `fields` / `blob_size`
 * (and `blob` when conflictIncludeBlob was set), so the game can diff it against
 * the local one. `updated_at` is the server token: the SDK deliberately does NOT
 * adopt it, so a blind retry conflicts again instead of overwriting the other
 * device. Pass it back as `ifMatchTimestamp` to go through with the write.
 */
export interface WriteResult { result: string; message: string; source?: SaveSource; slot_key?: string; updated_at?: number; fields_count?: number; blob_size?: number; fields?: FieldsMap; blob?: Uint8Array | null; }
export interface LoadResult extends WriteResult { label?: string; }
export interface SlotInfo { slot_key: string; label: string; fields_count: number; blob_size: number; updated_at: number; }
export interface ListResult { result: string; message: string; source?: SaveSource; slots?: SlotInfo[]; }
export interface DeleteResult extends WriteResult { deleted_fields?: number; blob_cleared?: boolean; slot_dropped?: boolean; }
export interface SaveApi {
  setFields(map: FieldsMap, onDone?: (result: WriteResult) => void, opts?: WriteOptions): Promise<WriteResult>;
  setBlob(bytes: Uint8Array | null | undefined, onDone?: (result: WriteResult) => void, opts?: WriteOptions): Promise<WriteResult>;
  save(map: FieldsMap, bytes: Uint8Array | null | undefined, onDone?: (result: WriteResult) => void, opts?: WriteOptions): Promise<WriteResult>;
  load(onDone?: (result: LoadResult) => void, opts?: LoadOptions): Promise<LoadResult>;
  list(onDone?: (result: ListResult) => void): Promise<ListResult>;
  delete(onDone?: (result: DeleteResult) => void, opts?: DeleteOptions): Promise<DeleteResult>;
  /** Flush at checkpoints while the page is alive. Unload cannot guarantee HTTP delivery. */
  flush(onDone?: (result: WriteResult) => void, slotKey?: string): Promise<WriteResult>;
  setDebounceMs(ms: number): void;
}
export interface SaveManagerApi extends SaveApi {
  /** Uses the same slot queues and locks, with local fallback disabled. */
  readonly cloud: SaveApi;
  setMirrorEnabled(enabled: boolean): void; isMirrorEnabled(): boolean;
  dispose(): void;
}
export interface SaveManagerOptions {
  service?: PlatformService; window?: Window;
  /** Omit for localStorage. Null explicitly disables local persistence. */
  storage?: Storage | null;
  /** Standalone namespace; defaults to the game URL's directory. */
  localNamespace?: string;
}
export function createSaveManager(options?: SaveManagerOptions): SaveManagerApi & { readonly disposed: boolean };
export const SaveManager: SaveManagerApi;
