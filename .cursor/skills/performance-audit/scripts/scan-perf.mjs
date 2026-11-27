#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { scanHotspots, scanProject } from './lib/scan.mjs';

function parseArgs(argv) {
  const args = {
    project: process.env.CRAFT_PROJECT_DIR || process.cwd(),
    mode: 'auto', top: 15, out: null, json: false, failOn: 'none', hotspots: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (item === '--project') args.project = argv[++index];
    else if (item === '--mode') args.mode = argv[++index];
    else if (item === '--top') args.top = Number(argv[++index]);
    else if (item === '--out') args.out = argv[++index];
    else if (item === '--json') args.json = true;
    else if (item === '--hotspots') args.hotspots = true;
    else if (item === '--fail-on') args.failOn = argv[++index];
    else if (item === '--help' || item === '-h') args.help = true;
    else throw new Error('Unknown argument: ' + item);
  }
  if (!['auto', 'source', 'bundle'].includes(args.mode)) throw new Error('--mode must be auto, source or bundle');
  if (!['none', 'warning', 'error'].includes(args.failOn)) throw new Error('--fail-on must be none, warning or error');
  if (!Number.isFinite(args.top) || args.top < 1) throw new Error('--top must be a positive number');
  return args;
}

function reportPath(project, requested) {
  const target = requested
    ? (isAbsolute(requested) ? requested : resolve(project, requested))
    : join(project, '.perf-audit', 'report.json');
  const rel = relative(project, target);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('--out must stay inside the project');
  return target;
}

function printSummary(report, outPath, top) {
  const lines = [];
  const summary = report.summary;
  const stats = summary.stats;
  lines.push('Performance static audit (' + report.mode + ')');
  lines.push('Files: ' + summary.files + ' · ' + summary.lines + ' lines · hot ' + stats.hotLines + ' lines / ' + stats.hotFunctions + ' functions');
  lines.push('Findings: ' + summary.findings + ' (' + summary.errors + ' errors, ' + summary.warnings + ' warnings, ' + summary.infos + ' infos)'
    + (summary.suppressed ? ' · ' + summary.suppressed + ' suppressed' : ''));
  lines.push('Stats: meshes ' + stats.meshCreations + ' · geometries ' + stats.geometryCreations
    + ' · materials ' + stats.materialCreations + ' · textures ' + stats.textureCreations
    + ' · instanced ' + stats.instancedMeshes + ' · batch ' + stats.batchCalls
    + ' · raf ' + stats.rafSites + ' · domWritesInHot ' + stats.domWritesInHot);
  const visible = report.findings.slice(0, top);
  if (visible.length) {
    lines.push('Top findings:');
    visible.forEach((finding, index) => {
      lines.push('  ' + (index + 1) + '. ' + finding.id + ' · ' + finding.severity + ' · ' + finding.confidence
        + ' · ' + finding.file + ':' + finding.line);
      lines.push('     ' + finding.title);
      if (finding.evidence) lines.push('     ' + finding.evidence);
    });
  }
  lines.push('Report: ' + outPath);
  console.log(lines.join('\n'));
}

function printHotspots(report, top) {
  const lines = [];
  const summary = report.summary;
  lines.push('Performance hotspots (' + report.mode + ')');
  lines.push('Files: ' + summary.files + ' · ' + summary.lines + ' lines · ' + summary.hotspots + ' hotspots');
  lines.push('Frame hooks: ' + summary.frameHooks + ' · hot functions: ' + summary.hotFunctions
    + ' · spawn: ' + summary.spawnPaths + ' · repeated factories: ' + summary.repeatedFactories);
  if (report.note) lines.push('Note: ' + report.note);
  const visible = report.hotspots.slice(0, top);
  if (visible.length) {
    lines.push('Hotspots:');
    visible.forEach((item, index) => {
      const range = item.line === item.endLine ? String(item.line) : item.line + '-' + item.endLine;
      const name = item.name ? ' ' + item.name : '';
      lines.push('  ' + (index + 1) + '. ' + item.file + ':' + range + name
        + ' · ' + item.roles.join(', ')
        + (item.confidence ? ' (' + item.confidence + ')' : ''));
    });
  }
  lines.push('Use these as review starting points; this mode applies no rules.');
  console.log(lines.join('\n'));
}

function shouldFail(report, failOn) {
  if (failOn === 'error') return report.summary.errors > 0;
  if (failOn === 'warning') return report.summary.errors + report.summary.warnings > 0;
  return false;
}

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    console.log('Usage: node scan-perf.mjs [--project DIR] [--mode auto|source|bundle] [--out FILE] [--top N] [--json] [--hotspots] [--fail-on none|warning|error]');
    return 0;
  }
  const project = resolve(args.project);
  if (args.hotspots) {
    const report = scanHotspots(project, { mode: args.mode });
    if (args.out) {
      const outPath = reportPath(project, args.out);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
      if (!args.json) console.log('Hotspots: ' + outPath);
    }
    if (args.json) console.log(JSON.stringify(report, null, 2));
    else printHotspots(report, args.top);
    return 0;
  }
  const outPath = reportPath(project, args.out);
  const report = scanProject(project, { mode: args.mode });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else printSummary(report, outPath, args.top);
  return shouldFail(report, args.failOn) ? 2 : 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error('FAIL — ' + (error && error.message ? error.message : String(error)));
    process.exitCode = 1;
  }
}
