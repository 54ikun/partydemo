// Standalone rendering does not require a hosting platform or parent window.
export function connectPreview(_canvas: HTMLCanvasElement, _options?: unknown) {
  return { afterRender() {}, markReady() {}, dispose() {} };
}
