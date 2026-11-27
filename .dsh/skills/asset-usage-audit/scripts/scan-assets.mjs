#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { formatBytes } from './lib/glb.mjs';
import { scanProject } from './lib/scan.mjs';

function parseArgs(argv) {
  const args = { project: process.env.CRAFT_PROJECT_DIR || process.cwd(), mode: 'auto', top: 15, out: null, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (item === '--project') args.project = argv[++index];
    else if (item === '--mode') args.mode = argv[++index];
    else if (item === '--top') args.top = Number(argv[++index]);
    else if (item === '--out') args.out = argv[++index];
    else if (item === '--json') args.json = true;
    else if (item === '--help' || item === '-h') args.help = true;
    else throw new Error('Unknown argument: ' + item);
  }
  if (!['auto', 'source', 'bundle'].includes(args.mode)) throw new Error('--mode must be auto, source or bundle');
  if (!Number.isFinite(args.top) || args.top < 1) throw new Error('--top must be a positive number');
  return args;
}

function reportPath(project, requested) {
  const target = requested ? (isAbsolute(requested) ? requested : resolve(project, requested)) : join(project, '.asset-audit', 'report.json');
  const rel = relative(project, target);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('--out must stay inside the project');
  return target;
}

function printSummary(report, outPath, top) {
  const lines = [];
  const summary = report.summary;
  lines.push('Asset usage audit (' + report.mode + ')');
  if (report.mode === 'bundle') {
    lines.push('Files: ' + summary.files + ' · ' + formatBytes(summary.bytes));
    lines.push('Used: ' + formatBytes(summary.usedBytes) + ' · dynamic-family: ' + formatBytes(summary.familyBytes) + ' · unused: ' + formatBytes(summary.unusedBytes));
    lines.push('GLB: ' + summary.glbFiles + ' models · animation ' + formatBytes(summary.animationBytes) + ' · textures ' + formatBytes(summary.textureBytes));
  } else {
    lines.push('Slots: ' + summary.slots + ' · used ' + (summary.used || 0) + ' · dynamic ' + (summary.dynamic || 0) + ' · unreferenced ' + (summary.unreferenced || 0));
    if (summary.publicFiles) {
      lines.push('Public assets: ' + summary.publicFiles + ' files · ' + formatBytes(summary.publicBytes) + ' · unused ' + formatBytes(summary.publicUnusedBytes));
      lines.push('Public GLB: ' + summary.publicGlbFiles + ' models · animation ' + formatBytes(summary.publicAnimationBytes) + ' · textures ' + formatBytes(summary.publicTextureBytes));
    }
    if (summary.note) lines.push(summary.note);
  }
  lines.push('Findings: ' + summary.findings + ' (' + summary.errorFindings + ' errors, ' + summary.warningFindings + ' warnings)');
  const visible = report.findings.slice(0, top);
  if (visible.length) {
    lines.push('Top findings:');
    visible.forEach((finding, index) => {
      const saving = finding.estimatedSavings > 0 ? ' · ~' + formatBytes(finding.estimatedSavings) + ' potential' : '';
      lines.push('  ' + (index + 1) + '. ' + finding.id + ' · ' + finding.severity + ' · ' + finding.path + saving);
      if (finding.evidence) lines.push('     ' + JSON.stringify(finding.evidence).slice(0, 240));
    });
  }
  lines.push('Report: ' + outPath);
  console.log(lines.join('\n'));
}

try {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node scan-assets.mjs [--project DIR] [--mode auto|source|bundle] [--out FILE] [--top N] [--json]');
    process.exit(0);
  }
  const project = resolve(args.project);
  const outPath = reportPath(project, args.out);
  const report = scanProject(project, { mode: args.mode });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else printSummary(report, outPath, args.top);
} catch (error) {
  console.error('FAIL — ' + (error && error.message ? error.message : String(error)));
  process.exit(1);
}
