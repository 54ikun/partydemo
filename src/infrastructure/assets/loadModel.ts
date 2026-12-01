import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';

/** Standard glTF 2 loader. Local assets need no platform, CDN or texture sidecars. */
export async function loadModel(url: string, signal?: AbortSignal): Promise<GLTF> {
  const absolute = new URL(url, document.baseURI);
  const response = await fetch(absolute, { signal });
  if (!response.ok) throw new Error(`Model request failed (${response.status}): ${url}`);
  const data = await response.arrayBuffer();
  signal?.throwIfAborted();
  // Object URLs from the local-file inspector have no hierarchical parent path.
  // Embedded GLB resources work; external glTF sidecars require an HTTP directory.
  const resourceBase = ['blob:', 'data:'].includes(absolute.protocol)
    ? new URL('.', document.baseURI).href
    : new URL('.', absolute).href;
  const model = await new GLTFLoader().parseAsync(data, resourceBase);
  if (signal?.aborted) {
    model.scene.traverse(object => {
      const mesh = object as import('three').Mesh;
      mesh.geometry?.dispose();
      if (mesh.material) for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
    });
    signal.throwIfAborted();
  }
  return model;
}
