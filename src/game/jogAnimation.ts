import * as THREE from 'three';

export const JOG_ASSET = 'assets/characters/pummel-original/googley-jog-preview.glb';
export const JOG_DURATION = 0.8;
// Existing callers pass speed / 2.55, not a second animation speed multiplier.
export const LOCOMOTION_SPEED = 2.55;

const canonical = (name: string) => name.replace(/:/g, '');
function bones(root: THREE.Object3D): Map<string, THREE.Bone> {
  const result = new Map<string, THREE.Bone>();
  root.traverse(node => {
    if (!(node as THREE.Bone).isBone) return;
    const key = canonical(node.name);
    if (result.has(key)) throw new Error(`Jog duplicate bone: ${key}`);
    result.set(key, node as THREE.Bone);
  });
  return result;
}

/** Strict compatible-bind transfer, NOT generic humanoid retargeting. No mesh is copied. */
export function bindJog(source: THREE.Object3D, clip: THREE.AnimationClip, target: THREE.Object3D): THREE.AnimationClip {
  if (clip.name !== 'Jog_InPlace') throw new Error('Jog_InPlace clip missing');
  const from = bones(source), to = bones(target);
  if (from.size !== 41 || to.size !== from.size) throw new Error(`Jog skeleton size mismatch: ${from.size}/${to.size}`);
  for (const [name, a] of from) {
    const b = to.get(name);
    if (!b || canonical(a.parent?.name ?? '') !== canonical(b.parent?.name ?? '')
      || a.position.distanceTo(b.position) > 1e-5 || a.scale.distanceTo(b.scale) > 1e-5
      || a.quaternion.clone().normalize().angleTo(b.quaternion.clone().normalize()) > 1e-4) {
      throw new Error(`Jog incompatible bind pose/units/hierarchy: ${name}`);
    }
  }
  const start = Math.min(...clip.tracks.map(track => track.times[0]));
  const end = Math.max(...clip.tracks.map(track => track.times[track.times.length - 1]));
  if (Math.abs(end - start - JOG_DURATION) > 1e-5) throw new Error(`Jog unexpected cycle: ${end - start}`);
  const tracks: THREE.KeyframeTrack[] = [];
  for (const track of clip.tracks) {
    const binding = THREE.PropertyBinding.parseTrackName(track.name);
    const name = canonical(binding.nodeName ?? '');
    const a = from.get(name), b = to.get(name);
    if (!a || !b) throw new Error(`Jog unknown track: ${track.name}`);
    const times = Array.from(track.times, time => (time - start) * JOG_DURATION / (end - start));
    if (binding.propertyName === 'quaternion') {
      const correction = b.quaternion.clone().multiply(a.quaternion.clone().invert());
      const values = Array.from(track.values);
      const q = new THREE.Quaternion();
      for (let i = 0; i < values.length; i += 4) {
        q.fromArray(values, i).premultiply(correction).normalize().toArray(values, i);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, values));
    } else if (binding.propertyName === 'position' && name === 'mixamorigHips') {
      // glTF translation is absolute LOCAL position in meters, NOT centimeters or a delta.
      // Preserve target rest height; retain authored vertical delta, discard horizontal sway/root motion.
      const values = Array.from(track.values);
      for (let i = 0; i < values.length; i += 3) {
        values[i] = b.position.x;
        values[i + 1] = b.position.y + values[i + 1] - a.position.y;
        values[i + 2] = b.position.z;
      }
      tracks.push(new THREE.VectorKeyframeTrack(`${b.name}.position`, times, values));
    } else if (!['position', 'scale'].includes(binding.propertyName)) {
      throw new Error(`Jog unsupported track: ${track.name}`);
    }
    // Static non-hips translations and unit scales remain the target bind values.
  }
  if (tracks.length !== from.size + 1) throw new Error(`Jog incomplete tracks: ${tracks.length}`);
  return new THREE.AnimationClip('Jog_InPlace', JOG_DURATION, tracks);
}
