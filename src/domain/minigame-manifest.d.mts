import type { MinigameManifest } from '../minigames/sdk';

export function manifestProblem(manifest: unknown): string | null;
export function compareManifests(a: MinigameManifest, b: MinigameManifest): number;
export function supportsPlayers(manifest: MinigameManifest, count?: number): boolean;
