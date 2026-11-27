import type { Plugin } from 'vite';
export interface LightgameOptions { entry?: string; profile?: boolean }
export function lightgame(options?: LightgameOptions): Plugin;
