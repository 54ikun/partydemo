import { basename, join, resolve } from 'node:path';
import { existsSync, statSync } from 'node:fs';
import {
  collectCode, findFrameHooks, findFunctionRanges, findLoopRanges, indexToLine,
  lineStarts, maskSource, readText, relativePath, toPosix,
} from './source.mjs';
import { FACTORY_PREFIX, HOT_EXACT, HOT_PREFIX, SNAPSHOT_NAME, SPAWN_PREFIX, scanFile, severityRank } from './rules.mjs';

export const SCHEMA_VERSION = 1;
const MAX_FILE_BYTES = 8 * 1024 * 1024;

export function detectMode(root) {
  const sourceFiles = collectCode(root, 'source');
  if (sourceFiles.length > 0) return 'source';
  for (const dir of ['assets', 'dist/assets', 'public/assets', 'js', 'engine']) {
    if (existsSync(join(root, dir))) return 'bundle';
  }
  return 'source';
}

function emptyStats() {
  return {
    meshCreations: 0, geometryCreations: 0, materialCreations: 0, textureCreations: 0,
    gpuCreations: 0, instancedMeshes: 0, batchCalls: 0, disposeCalls: 0,
    rafSites: 0, hotLines: 0, hotFunctions: 0, domWritesInHot: 0,
  };
}

function addStats(target, source) {
  for (const key of Object.keys(target)) target[key] += source[key] || 0;
}

function inRanges(index, ranges) {
  return ranges.some((range) => index >= range.start && index <= range.end);
}

function collectEntries(root, mode) {
  const files = collectCode(root, mode);
  const entries = [];
  const skipped = [];
  for (const file of files) {
    let size = 0;
    try { size = statSync(file).size; } catch { continue; }
    if (size > MAX_FILE_BYTES) {
      skipped.push(toPosix(relativePath(root, file)));
      continue;
    }
    const text = readText(file);
    if (text) entries.push({ file, rel: toPosix(relativePath(root, file)), text });
  }
  return { entries, skipped };
}

function collectCalledNames(masked, fn) {
  const body = masked.slice(fn.start, fn.end + 1);
  const names = new Set();
  for (const match of body.matchAll(/(?:this\.|self\.|[\w$]+\.)?([A-Za-z_$][\w$]*)\s*\(/g)) {
    names.add(match[1]);
  }
  return names;
}

function buildHotNames(entry) {
  const hot = new Map([...HOT_EXACT].map((name) => [name, name === 'update' ? 'medium' : 'high']));
  let changed = true;
  for (let round = 0; changed && round < 3; round += 1) {
    changed = false;
    const consider = (called) => {
      if (SPAWN_PREFIX.test(called)) return;
      if (!HOT_EXACT.has(called) && !HOT_PREFIX.test(called)) return;
      if (!hot.has(called)) {
        hot.set(called, 'medium');
        changed = true;
      }
    };
    for (const fn of entry.functions) {
      if (!hot.has(fn.name)) continue;
      for (const called of collectCalledNames(entry.masked, fn)) consider(called);
    }
    for (const name of entry.frameInfo.callbackNames) {
      if (!hot.has(name)) {
        hot.set(name, 'medium');
        changed = true;
      }
    }
    for (const frame of entry.frameInfo.ranges) {
      for (const called of collectCalledNames(entry.masked, frame)) consider(called);
    }
  }
  return hot;
}

function collectGlobalFacts(entries, options = {}) {
  const snapshotNamesByFile = new Map();
  let hasDispose = false;
  const parsed = [];
  if (options.literalOnly) {
    return {
      snapshotNamesByFile, hasDispose, hotNamesByFile: new Map(),
      repeatedFactoryNames: new Set(), parsedByFile: new Map(),
    };
  }
  for (const entry of entries) {
    const { masked, code } = maskSource(entry.text);
    if (!hasDispose && /\.dispose\s*\(/.test(masked)) hasDispose = true;
    const functions = findFunctionRanges(masked);
    const loops = findLoopRanges(masked);
    const frameInfo = findFrameHooks(masked);
    parsed.push({ ...entry, masked, code, functions, loops, frameInfo });

    const names = new Set();
    for (const fn of functions) {
      if (!SNAPSHOT_NAME.test(fn.name)) continue;
      const body = masked.slice(fn.start, fn.end + 1);
      const expressionBody = masked[fn.open] !== '{';
      if (/return\s*\{/.test(body) || (expressionBody && /=>\s*\(?\s*\{/.test(body))) names.add(fn.name);
    }
    snapshotNamesByFile.set(entry.rel, names);
  }

  const hotNamesByFile = new Map();
  for (const entry of parsed) hotNamesByFile.set(entry.rel, buildHotNames(entry));

  const factoryNames = new Set();
  for (const entry of parsed) {
    for (const fn of entry.functions) {
      if (FACTORY_PREFIX.test(fn.name)) factoryNames.add(fn.name);
    }
  }

  const repeatedFactoryNames = new Set();
  for (const entry of parsed) {
    const hot = hotNamesByFile.get(entry.rel);
    const hotRanges = entry.functions.filter((fn) => hot.has(fn.name));
    const spawnRanges = entry.functions.filter((fn) => SPAWN_PREFIX.test(fn.name));
    for (const match of entry.masked.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
      const name = match[1];
      if (!factoryNames.has(name)) continue;
      if (inRanges(match.index, entry.loops)
        || inRanges(match.index, spawnRanges)
        || inRanges(match.index, hotRanges)
        || inRanges(match.index, entry.frameInfo.ranges)) {
        repeatedFactoryNames.add(name);
      }
    }
  }

  const parsedByFile = new Map(parsed.map((entry) => [entry.rel, entry]));
  return { snapshotNamesByFile, hasDispose, hotNamesByFile, repeatedFactoryNames, parsedByFile };
}

/**
 * @param {string} root project root
 * @param {{mode?: 'auto'|'source'|'bundle'}} options
 */
export function scanProject(root, options = {}) {
  const absoluteRoot = resolve(root);
  const requested = options.mode || 'auto';
  const mode = requested === 'auto' ? detectMode(absoluteRoot) : requested;
  const { entries, skipped } = collectEntries(absoluteRoot, mode);

  const findings = [];
  const stats = emptyStats();
  const suppressed = new Map();
  let firstGpu = null;
  let maxLines = 0;

  if (skipped.length > 0) {
    findings.push({
      id: 'SCANNER.SKIPPED_LARGE', severity: 'warning', confidence: 'high',
      title: '跳过超大文件', file: skipped[0], line: 1, context: 'static', evidence: '',
      detail: '超过 8 MB 的文件未扫描，共 ' + skipped.length + ' 个；压缩或生成的单文件可能包含业务代码。',
      fix: '确认这些文件是否包含业务逻辑；需要分析时先取得可读源码或拆分产物。',
      verify: '扫描摘要中的 files 与工程实际源码文件数一致。',
    });
  }

  if (entries.length === 0) {
    findings.push({
      id: 'SCANNER.NO_CODE', severity: 'warning', confidence: 'high',
      title: '未找到可扫描的源码', file: '.', line: 1, context: 'static', evidence: '',
      detail: 'source 模式只扫描 src/zoo/game/app 等源码目录；bundle 模式扫描 assets/engine 等产物。',
      fix: '确认 --project 指向工程根；纯产物工程用 --mode bundle，但压缩代码只能做有限判断。',
      verify: '扫描前先能列出实际业务源码文件。',
    });
  } else {
    const global = collectGlobalFacts(entries, { literalOnly: mode === 'bundle' });
    for (const entry of entries) {
      const result = scanFile({
        text: entry.text,
        file: entry.rel,
        parsed: global.parsedByFile.get(entry.rel),
        snapshotNames: global.snapshotNamesByFile.get(entry.rel),
        hotNames: global.hotNamesByFile.get(entry.rel),
        repeatedFactoryNames: global.repeatedFactoryNames,
        literalOnly: mode === 'bundle',
      });
      findings.push(...result.findings);
      addStats(stats, result.stats);
      maxLines += result.stats.lines;
      for (const item of result.suppressed) {
        suppressed.set(item.id, (suppressed.get(item.id) || 0) + item.count);
      }
      if (!firstGpu && result.firstGpuLine > 0) firstGpu = { file: entry.rel, line: result.firstGpuLine };
    }

    if (mode !== 'bundle' && !global.hasDispose && stats.gpuCreations > 0 && firstGpu) {
      findings.push({
        id: 'LIFECYCLE.NO_DISPOSE', severity: 'warning', confidence: 'medium',
        title: '创建 GPU 资源但未见释放', file: firstGpu.file, line: firstGpu.line,
        context: 'static', evidence: '',
        detail: '源码中创建了几何/材质/贴图，但没有发现任何 .dispose() 调用；切场景或重开可能持续增长。',
        fix: '按所有权在卸载/重开时释放 geometry、material、texture；使用资产管理器时调用其 release/clear。',
        verify: '多轮重开/切场景后 renderer.info 的 geometries/textures 不持续增长。',
      });
    }

    if (mode === 'bundle') {
      findings.push({
        id: 'SCANNER.BUNDLE_LIMITS', severity: 'info', confidence: 'high',
        title: '压缩产物只能做有限判断', file: '.', line: 1, context: 'static', evidence: '',
        detail: 'bundle 模式没有源码结构，函数边界、调用频率与临时对象规则会大量漏报或误报。',
        fix: '优先拿到对应源码工程；产物结论只用于定位大文件和字面量级问题。',
        verify: '用源码重新扫描确认。',
      });
    }
  }

  findings.sort((a, b) => (
    severityRank(a.severity) - severityRank(b.severity)
    || a.file.localeCompare(b.file)
    || a.line - b.line
    || a.id.localeCompare(b.id)
  ));

  const summary = {
    files: entries.length,
    lines: maxLines,
    findings: findings.length,
    errors: findings.filter((item) => item.severity === 'error').length,
    warnings: findings.filter((item) => item.severity === 'warning').length,
    infos: findings.filter((item) => item.severity === 'info').length,
    skippedFiles: skipped.length,
    suppressed: [...suppressed.values()].reduce((a, b) => a + b, 0),
    stats,
  };

  return {
    schemaVersion: SCHEMA_VERSION,
    project: basename(absoluteRoot),
    mode,
    generatedAt: new Date().toISOString(),
    summary,
    suppressed: [...suppressed.entries()].map(([id, count]) => ({ id, count })),
    findings,
  };
}

/**
 * Read-only map of frame hooks, hot functions, spawn paths and repeated
 * factories. It intentionally applies no rules; use it as the starting point
 * for agent-led review.
 * @param {string} root project root
 * @param {{mode?: 'auto'|'source'|'bundle'}} options
 */
export function scanHotspots(root, options = {}) {
  const absoluteRoot = resolve(root);
  const requested = options.mode || 'auto';
  const mode = requested === 'auto' ? detectMode(absoluteRoot) : requested;
  const generatedAt = new Date().toISOString();
  const empty = {
    schemaVersion: SCHEMA_VERSION,
    project: basename(absoluteRoot),
    mode,
    generatedAt,
    summary: {
      files: 0, lines: 0, hotspots: 0, frameHooks: 0, hotFunctions: 0,
      spawnPaths: 0, repeatedFactories: 0, skippedFiles: 0,
    },
    hotspots: [],
  };

  if (mode === 'bundle') {
    return { ...empty, note: 'bundle 模式没有可靠的函数与热路径结构；请用源码工程。' };
  }

  const { entries, skipped } = collectEntries(absoluteRoot, mode);
  if (entries.length === 0) {
    return {
      ...empty,
      summary: { ...empty.summary, skippedFiles: skipped.length },
      skipped,
      note: '未找到可扫描源码。',
    };
  }

  const global = collectGlobalFacts(entries);
  const spawnPath = /^(?:spawn|emit|fire|shoot|explode|projectile)(?!(?:Interval|Timer|Delay|Cooldown|Queue|Schedule|Config|Rate|Count|Time|State|Mode|Cd|Debounce|Throttle))/;
  const timingName = /(?:Interval|Timer|Delay|Cooldown|Queue|Schedule|Config|Rate|Count|Time|State|Mode|Cd|Debounce|Throttle)/;
  const items = new Map();
  let lines = 0;
  const rank = { high: 2, medium: 1, low: 0 };

  for (const entry of entries) {
    const parsed = global.parsedByFile.get(entry.rel);
    if (!parsed) continue;
    lines += entry.text.split('\n').length;
    const hot = global.hotNamesByFile.get(entry.rel) || new Map();
    const starts = lineStarts(entry.text);
    const lineOf = (index) => indexToLine(starts, index) + 1;

    const add = (range, fields) => {
      const key = entry.rel + ':' + range.start;
      let item = items.get(key);
      if (!item) {
        item = {
          file: entry.rel,
          line: lineOf(range.start),
          endLine: lineOf(range.end),
          name: fields.name || null,
          roles: [],
          confidence: null,
        };
        items.set(key, item);
      }
      for (const role of fields.roles) {
        if (!item.roles.includes(role)) item.roles.push(role);
      }
      if (fields.name && !item.name) item.name = fields.name;
      if (fields.confidence && (!item.confidence || rank[fields.confidence] > rank[item.confidence])) {
        item.confidence = fields.confidence;
      }
    };

    for (const fn of parsed.functions) {
      const level = hot.get(fn.name);
      const spawn = spawnPath.test(fn.name);
      const factory = FACTORY_PREFIX.test(fn.name)
        && !timingName.test(fn.name)
        && global.repeatedFactoryNames.has(fn.name);
      if (!level && !spawn && !factory) continue;
      add(fn, {
        name: fn.name,
        confidence: level || 'medium',
        roles: [
          ...(level ? ['hot-function'] : []),
          ...(spawn ? ['spawn'] : []),
          ...(factory ? ['repeated-factory'] : []),
        ],
      });
    }

    for (const registration of parsed.frameInfo.registrations) {
      add(registration, {
        name: registration.callbackName,
        confidence: 'high',
        roles: ['frame-hook'],
      });
    }
  }

  const hotspots = [...items.values()].sort((a, b) => (
    a.file.localeCompare(b.file)
    || a.line - b.line
    || (a.name || '').localeCompare(b.name || '')
  ));
  const count = (role) => hotspots.filter((item) => item.roles.includes(role)).length;

  return {
    schemaVersion: SCHEMA_VERSION,
    project: basename(absoluteRoot),
    mode,
    generatedAt,
    summary: {
      files: entries.length,
      lines,
      hotspots: hotspots.length,
      frameHooks: count('frame-hook'),
      hotFunctions: count('hot-function'),
      spawnPaths: count('spawn'),
      repeatedFactories: count('repeated-factory'),
      skippedFiles: skipped.length,
    },
    skipped,
    hotspots,
  };
}
