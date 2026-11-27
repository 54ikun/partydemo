#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { compareTracks, readTracks } from './lib/anim.mjs';

function parse(argv) {
  const args = { original: null, optimized: null, maxRotation: 0.01, maxVector: 0.005, ignoreWeights: false };
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (item === '--max-rotation') args.maxRotation = Number(argv[++index]);
    else if (item === '--max-vector') args.maxVector = Number(argv[++index]);
    else if (item === '--ignore-weights') args.ignoreWeights = true;
    else if (!args.original) args.original = item;
    else if (!args.optimized) args.optimized = item;
    else throw new Error('Unexpected argument: ' + item);
  }
  if (!args.original || !args.optimized) throw new Error('Usage: node compare-animations.mjs <original.glb> <optimized.glb> [--max-rotation 0.01] [--max-vector 0.005] [--ignore-weights]');
  if (!Number.isFinite(args.maxRotation) || !Number.isFinite(args.maxVector)) throw new Error('Limits must be finite numbers');
  return args;
}

try {
  const args = parse(process.argv.slice(2));
  const original = readTracks(readFileSync(args.original));
  const optimized = readTracks(readFileSync(args.optimized));
  const result = compareTracks(original, optimized, {
    maxRotation: args.maxRotation,
    maxVector: args.maxVector,
    ignoreWeights: args.ignoreWeights,
  });
  const lines = [];
  lines.push('Animation comparison');
  lines.push('  clips: ' + result.comparedClips + ' · channels: ' + result.comparedChannels);
  lines.push('  worst rotation: ' + result.worstRotation.error.toFixed(6) + (result.worstRotation.clip ? ' · ' + result.worstRotation.clip + ' · ' + result.worstRotation.node : ''));
  lines.push('  worst vector:   ' + result.worstVector.error.toFixed(6) + (result.worstVector.clip ? ' · ' + result.worstVector.clip + ' · ' + result.worstVector.node : ''));
  if (result.missing.length) lines.push('  missing: ' + result.missing.slice(0, 12).join(', ') + (result.missing.length > 12 ? ' …' : ''));
  if (result.extra.length) lines.push('  extra clips: ' + result.extra.slice(0, 12).join(', '));
  if (result.empty.length) lines.push('  empty channels: ' + result.empty.slice(0, 12).join(', '));
  if (result.skippedWeights) lines.push('  skipped morph-weight channels: ' + result.skippedWeights);
  if (result.nonFinite) lines.push('  non-finite samples: ' + result.nonFinite);
  lines.push('  limits: rotation ' + result.limits.maxRotation + ' · vector ' + result.limits.maxVector);
  if (!result.comparedChannels) lines.push('  no comparable channels: nothing was verified');
  lines.push(result.ok ? 'OK — within limits' : 'FAIL — inspect the worst channel before replacing the asset');
  console.log(lines.join('\n'));
  process.exit(result.ok ? 0 : 1);
} catch (error) {
  console.error('FAIL — ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
}
