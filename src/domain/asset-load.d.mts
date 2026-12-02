export function fetchAsset(url: string, options?: { signal?: AbortSignal; onProgress?: (loaded: number, total: number) => void; fetcher?: typeof fetch }): Promise<ArrayBuffer>;
export function withLoadDeadline<T>(work: Promise<T>, controller: AbortController, milliseconds?: number): Promise<T>;
