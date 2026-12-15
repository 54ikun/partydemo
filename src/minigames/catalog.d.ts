declare module 'virtual:minigame-catalog' {
  export const legacyFolders: readonly string[];
  const manifests: readonly import('./sdk').MinigameManifest[];
  export default manifests;
}
