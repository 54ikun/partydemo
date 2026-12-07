import { AnimationClip, QuaternionKeyframeTrack, VectorKeyframeTrack } from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { loadModel } from '../infrastructure/assets/loadModel';
import { JOG_ASSET } from './jogAnimation';

let jogCache: Promise<GLTF | null> | undefined;
export function loadJogMotion(): Promise<GLTF | null> {
  return jogCache ??= loadModel(`${import.meta.env.BASE_URL}${JOG_ASSET}`, AbortSignal.timeout(12_000)).catch(error => {
    console.error(`[JogMotion:${JOG_ASSET}] 加载失败，正在使用旧动作（并非新慢跑）`, error);
    return null;
  });
}

type MotionName = 'run' | 'victory' | 'hold' | 'fire';
export type CharacterMotion = 'idle' | 'walk' | 'diceJump' | 'run' | 'jump' | 'fall' | 'land' | 'victory';

interface MotionData {
  name: string;
  duration: number;
  frames: number;
  tracks: [string, number[]][];
  events: [string, number][];
}

interface MotionLibrary {
  actions: Record<'run' | 'victory', AnimationClip>;
  preview: AnimationClip[];
}

let cached: Promise<MotionLibrary> | undefined;

export function loadOriginalMotions(): Promise<MotionLibrary> {
  cached ??= readMotions().catch((error: unknown) => {
    cached = undefined;
    throw error;
  });
  return cached;
}

async function readMotions(): Promise<MotionLibrary> {
  const url = new URL(`${import.meta.env.BASE_URL}assets/characters/pummel-original/motions.json`, document.baseURI);
  const response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`Character motion request failed (${response.status})`);
  const data = await response.json() as Record<MotionName, MotionData>;

  function makeClip(key: MotionName, rate = 1): AnimationClip {
    const motion = data[key];
    const duration = motion.duration / rate;
    const times = Array.from({ length: motion.frames + 1 }, (_, index) => duration * index / motion.frames);
    const tracks = motion.tracks.map(([name, source]) => {
      if (name.endsWith('.quaternion')) {
        return new QuaternionKeyframeTrack(name, source.length === 4 ? [0] : times, source);
      }
      return new VectorKeyframeTrack(name, source.length === 3 ? [0] : times, source);
    });
    return new AnimationClip(motion.name, duration, tracks);
  }

  const actions: MotionLibrary['actions'] = {
    run: makeClip('run', 1.3),
    victory: makeClip('victory'),
  };
  return {
    actions,
    preview: [makeClip('hold'), makeClip('fire', 1.5)],
  };
}
