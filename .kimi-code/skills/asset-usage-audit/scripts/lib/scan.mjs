import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { imageSize, inspectGlb } from './glb.mjs';

const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.html', '.css']);
const ASSET_EXTS = new Set(['.glb', '.gltf', '.png', '.jpg', '.jpeg', '.webp', '.ktx', '.ktx2', '.ogg', '.mp3', '.wav', '.m4a', '.bin', '.woff', '.woff2', '.ttf', '.otf']);
const MODEL_EXTS = new Set(['.glb', '.gltf']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.ktx', '.ktx2']);
const AUDIO_EXTS = new Set(['.ogg', '.mp3', '.wav', '.m4a']);
const SKIP_DIRS = new Set(['.git', 'node_modules', '.asset-audit', '.asset-search', 'dist', 'coverage', '.claude', '.cursor', '.agents', '.workbuddy', '.codebuddy', '.dsh', '.zcode', '.kimi-code', '.trae', '.qoder-cn', '.qoder', '.comate', '.opencode', '.qwen', '.craft']);
const HARDCODED_URL = /(['"`])((?:https?:\/\/file\.craft\.qq\.com\/|\/Game\/|Game\/)[^'"`\\]*)\1/g;
const LOAD_CALLS = /\b(loadGlbModel|GLBLoader|SkinnedCreate|SkinnedFromGltf|GLTFLoader|createAssetLoader)\s*\(/g;

function toPosix(value) { return value.split(sep).join('/'); }
function escapeRegExp(value) {
  return value.replace(/[.*+?^$|[\]\\]/g, '\\$&').replace(/[{}()]/g, '\\$&');
}
function countExact(text, needle) {
  if (!needle) return 0;
  let total = 0;
  let at = text.indexOf(needle);
  while (at >= 0) { total += 1; at = text.indexOf(needle, at + needle.length); }
  return total;
}
function countToken(text, token) {
  if (!token) return 0;
  try { return (text.match(new RegExp('(?<![A-Za-z0-9_])' + escapeRegExp(token) + '(?![A-Za-z0-9_])', 'g')) || []).length; }
  catch { return countExact(text, token); }
}
function stripComments(text, ext) {
  let result = '';
  let quote = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (quote) {
      result += char;
      if (char === '\\') { index += 1; if (index < text.length) result += text[index]; continue; }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') { quote = char; result += char; continue; }
    if (char === '/' && next === '/') {
      while (index < text.length && text[index] !== '\n') index += 1;
      result += '\n';
      continue;
    }
    if (char === '/' && next === '*') {
      index += 2;
      while (index < text.length && !(text[index] === '*' && text[index + 1] === '/')) {
        if (text[index] === '\n') result += '\n';
        index += 1;
      }
      index += 1;
      continue;
    }
    result += char;
  }
  if (ext === '.html' || ext === '.htm') result = result.replace(/<!--[\s\S]*?-->/g, '');
  return result;
}
function readText(path) { try { return readFileSync(path, 'utf8'); } catch { return ''; } }
function readJson(path, fallback) { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return fallback; } }
function walkFiles(root) {
  const files = [];
  const visit = (dir) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) visit(join(dir, entry.name)); continue; }
      if (entry.isFile()) files.push(join(dir, entry.name));
    }
  };
  visit(root);
  return files;
}
function collectFiles(root, roots) {
  const result = [];
  for (const item of roots) {
    const absolute = join(root, item);
    if (!existsSync(absolute)) continue;
    try { if (!statSync(absolute).isDirectory()) { result.push(absolute); continue; } } catch { continue; }
    result.push(...walkFiles(absolute));
  }
  return result;
}
const SOURCE_CODE_SKIP = /(?:^|\/)(?:node_modules|dist|build|public|runtime|vendor|_original|tests?|scripts|coverage|\.claude|\.cursor|\.agents|\.workbuddy|\.codebuddy|\.dsh|\.zcode|\.kimi-code|\.trae|\.qoder-cn|\.qoder|\.comate|\.opencode|\.qwen|\.craft|\.asset-audit|\.asset-search)(?:\/|$)/i;
function collectSourceCode(root) {
  return walkFiles(root).filter((file) => {
    if (!/\.(?:ts|tsx|js|mjs|cjs)$/i.test(file)) return false;
    if (/\.min\.(?:js|mjs|cjs)$/i.test(file)) return false;
    const rel = toPosix(relative(root, file));
    return !SOURCE_CODE_SKIP.test(rel);
  });
}
function kindFor(value, assetType) {
  const ext = extname(String(value).split('?')[0]).toLowerCase();
  if (assetType === 'Texture2D') return 'texture';
  if (assetType === 'StaticMesh' || assetType === 'SkeletalMesh') return 'model';
  if (assetType === 'AnimSequence') return 'animation';
  if (assetType === 'PaperFlipbook') return 'sprite';
  if (assetType === 'SoundWave') return 'audio';
  if (MODEL_EXTS.has(ext)) return 'model';
  if (IMAGE_EXTS.has(ext)) return 'texture';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (ext === '.bin') return 'binary';
  if (ext === '.woff' || ext === '.woff2' || ext === '.ttf' || ext === '.otf') return 'font';
  return 'other';
}
function looksLikeAssetUrl(value) {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (!text) return false;
  if (text.startsWith('/Game/') || text.startsWith('Game/') || text.startsWith('test1/')) return true;
  if (text.startsWith('https://file.craft.qq.com/')) return true;
  return ASSET_EXTS.has(extname(text.split('?')[0]).toLowerCase());
}
function flattenLeaves(value, prefix, out) {
  if (out === undefined) out = [];
  if (value === null || value === undefined) return out;
  if (Array.isArray(value)) { value.forEach((item, index) => flattenLeaves(item, prefix ? prefix + '.' + index : String(index), out)); return out; }
  if (typeof value === 'object') { for (const [key, item] of Object.entries(value)) flattenLeaves(item, prefix ? prefix + '.' + key : key, out); return out; }
  if (typeof value === 'string') out.push({ path: prefix, value });
  return out;
}
function normalizeUrl(value) {
  return String(value || '').trim().replace(/^https?:\/\/file\.craft\.qq\.com\//i, '').replace(/^\/Glb\//, '/').replace(/^Glb\//, '').replace(/^\/+/, '');
}
function hashFile(path) { try { return createHash('sha256').update(readFileSync(path)).digest('hex'); } catch { return null; } }
function makeCorpus(files) {
  const texts = [];
  for (const file of files) {
    const ext = extname(file).toLowerCase();
    if (!CODE_EXTS.has(ext) && ext !== '.json') continue;
    const text = readText(file);
    if (text) texts.push(stripComments(text, ext));
  }
  return texts.join('\n');
}
function familyDirectories(code, dirs) {
  const found = new Set();
  const topLevel = new Set(['models', 'audio', 'textures', 'ui', 'clouds', 'assets']);
  for (const dir of dirs) {
    if (topLevel.has(dir)) continue;
    const token = dir + '/';
    let at = code.indexOf(token);
    while (at >= 0) {
      const after = code.slice(at + token.length, at + token.length + 500);
      const before = code.slice(Math.max(0, at - 140), at);
      if (/(\+|\.concat\(|\.join\()/.test(after)) { found.add(dir); break; }
      const assigned = before.match(/([A-Za-z_$][\w$]*)\s*=\s*['"`](?:\.\/)?$/);
      if (assigned) {
        const name = escapeRegExp(assigned[1]);
        const use = new RegExp('\\b' + name + '\\b\\s*(?:\\+|\\$\\{)' + '|\\.\\.\\.\\s*' + name + '\\b' + '|\\$\\{\\s*' + name + '\\b' + '|\\.concat\\(\\s*' + name + '\\b');
        if (use.test(code)) { found.add(dir); break; }
      }
      at = code.indexOf(token, at + token.length);
    }
  }
  return found;
}
function buildBundleAssets(root) {
  const files = collectFiles(root, ['models', 'audio', 'textures', 'ui', 'clouds', 'assets']).filter((file) => ASSET_EXTS.has(extname(file).toLowerCase()) && !CODE_EXTS.has(extname(file).toLowerCase()));
  const assets = [];
  for (const file of new Set(files)) {
    const rel = toPosix(relative(root, file));
    const kind = kindFor(rel);
    let glb = null; let image = null; let error = null;
    try {
      if (kind === 'model' && extname(rel).toLowerCase() === '.glb') glb = inspectGlb(readFileSync(file));
      else if (kind === 'texture') image = imageSize(readFileSync(file));
    } catch (caught) { error = caught.message; }
    assets.push({ path: rel, absolute: file, bytes: statSync(file).size, kind, glb, image, error });
  }
  return assets;
}
function buildBundleCorpus(root) {
  const files = collectFiles(root, ['assets', 'ui', 'models', 'clouds']).filter((file) => ['.js', '.mjs', '.cjs', '.css', '.html', '.json'].includes(extname(file).toLowerCase()));
  const index = join(root, 'index.html');
  if (existsSync(index)) files.push(index);
  return makeCorpus(files);
}
function hasUsageCode(root) {
  const files = collectFiles(root, ['assets', 'ui', 'clouds']).filter((file) => /\.(js|mjs|cjs)$/i.test(file));
  for (const file of files) {
    try { if (statSync(file).size > 0) return true; } catch { /* ignore unreadable files */ }
  }
  return false;
}
function prefixPath(path) {
  return path.split(', ').map((item) => item.startsWith('public/') ? item : 'public/' + item).join(', ');
}
function preloadFinding(code, assets) {
  const pattern = /\[(?:\s*['"][^'"]{2,}['"]\s*,){7,}\s*['"][^'"]+['"]\s*\]/g;
  for (const match of code.matchAll(pattern)) {
    const at = match.index || 0;
    const context = code.slice(Math.max(0, at - 800), at + 3000);
    if (!/fetch\s*\(/.test(context) || !/\.glb['"`]/.test(context)) continue;
    const names = [...match[0].matchAll(/['"`]([^'"`]+)['"`]/g)].map((item) => item[1]);
    const matched = assets.filter((asset) => names.some((name) => {
      const base = name.replace(/\.glb$/i, '').split('/').pop();
      return Boolean(base) && asset.path.endsWith('/' + base + '.glb');
    }));
    if (!matched.length) continue;
    return {
      id: 'EAGER_PRELOAD', severity: 'warning', confidence: 'medium',
      title: 'Many model files are fetched by an eager preload list', path: 'bundle script',
      evidence: { names: names.length, matchedFiles: matched.length, bytes: matched.reduce((total, asset) => total + asset.bytes, 0) },
      estimatedSavings: 0,
      fix: 'Stage the preload (small warm set, idle priority) or reduce payload with animation resampling/texture resizing; keep enough warm models to avoid pop-in.',
      verify: 'Measure first-canvas time and model-ready time separately; do not remove the preload based only on network totals.',
    };
  }
  return null;
}
function summarizeBundle(root, assets, corpus, options) {
  const settings = options || {};
  const hasUsageEvidence = settings.hasUsageEvidence !== false;
  const dirs = [...new Set(assets.map((asset) => toPosix(dirname(asset.path))))].filter((dir) => dir !== '.');
  const family = familyDirectories(corpus, dirs);
  const findings = [];
  const duplicates = new Map();
  const enriched = assets.map((asset) => {
    const name = asset.path.split('/').pop();
    const stem = name.replace(/\.[^.]+$/, '');
    const dir = toPosix(dirname(asset.path));
    const pathCount = countExact(corpus, asset.path) + countExact(corpus, './' + asset.path);
    const nameCount = countToken(corpus, name);
    const stemCount = pathCount === 0 && nameCount === 0 ? countToken(corpus, stem) : 0;
    const familyHit = family.has(dir);
    const used = pathCount > 0 || nameCount > 0 || stemCount > 0 || familyHit;
    const confidence = pathCount > 0 || nameCount > 0 ? 'direct' : familyHit ? 'family' : 'none';
    const hash = hashFile(asset.absolute);
    if (hash) { if (!duplicates.has(hash)) duplicates.set(hash, []); duplicates.get(hash).push(asset.path); }
    if (!used && hasUsageEvidence) findings.push({ id: 'UNREFERENCED_FILE', severity: 'warning', confidence: dir !== '.' && corpus.includes(dir + '/') ? 'medium' : 'high', title: 'Asset file is not referenced by scanned code', path: asset.path, evidence: { bytes: asset.bytes, refs: { path: pathCount, name: nameCount, stem: stemCount, family: familyHit } }, estimatedSavings: asset.bytes, fix: 'Confirm intent, then remove the file or exclude it from the package. Never remove a dynamic family without checking its constructor.', verify: 'Rebuild and run the game; check for 404s and missing visuals/audio.' });
    if (asset.error) findings.push({ id: 'GLB_PARSE_ERROR', severity: 'error', confidence: 'high', title: 'GLB could not be inspected', path: asset.path, evidence: { error: asset.error, bytes: asset.bytes }, estimatedSavings: 0, fix: 'Inspect with the runtime loader; reject corrupted or unsupported GLBs.', verify: 'Load through the project runtime and confirm it renders.' });
    if (asset.glb) {
      const glb = asset.glb;
      if (glb.extensionsRequired.length) findings.push({ id: 'UNSUPPORTED_GLB_EXTENSION', severity: 'error', confidence: 'high', title: 'GLB requires a glTF extension; verify the project loader supports it', path: asset.path, evidence: { extensionsRequired: glb.extensionsRequired, bytes: asset.bytes }, estimatedSavings: 0, fix: 'Confirm whether the project uses loadGlbModel (Three GLTFLoader) or a custom GLBLoader; add the needed decoder or re-export without extensionsRequired. Do not strip extensionsRequired without proof.', verify: 'Load the GLB with the project runtime and check geometry, skinning and textures.' });
      if (glb.animationBytes > 500000 && glb.animationBytes / Math.max(1, asset.bytes) > 0.35) findings.push({ id: 'ANIMATION_DOMINANT', severity: 'warning', confidence: 'high', title: 'Animation keyframes dominate this skinned model', path: asset.path, evidence: { bytes: asset.bytes, animationBytes: glb.animationBytes, clips: glb.clips, keyframes: glb.keyframes, duration: glb.duration, keyframesPerSecond: Number(glb.keyframesPerSecond.toFixed(1)) }, estimatedSavings: Math.round(glb.animationBytes * 0.5), fix: 'Resample with gltf-transform (tolerance ~0.001), then validate clip names/durations and sampled transforms with a slerp-aware comparison.', verify: 'Run the game, compare representative poses, and confirm clips/durations are unchanged.' });
      if (glb.textureBytes > 500000 || glb.images.some((image) => (image.width || 0) > 1024 || (image.height || 0) > 1024)) findings.push({ id: 'LARGE_TEXTURE', severity: 'warning', confidence: 'high', title: 'Model embeds large textures', path: asset.path, evidence: { bytes: asset.bytes, textureBytes: glb.textureBytes, images: glb.images.map((image) => ({ width: image.width, height: image.height, bytes: image.bytes, format: image.format })) }, estimatedSavings: Math.round(glb.textureBytes * 0.5), fix: 'Resize embedded textures to the smallest size that survives the actual viewing distance, then re-embed; keep alpha and color-space semantics.', verify: 'Compare the model at the closest gameplay distance; check seams, alpha edges and UI readability.' });
      if (!glb.clips && glb.nodes > glb.meshes + 5 && glb.nodes > glb.meshes * 1.5 && asset.bytes > 500000) findings.push({ id: 'PRUNE_CANDIDATE', severity: 'info', confidence: 'medium', title: 'Static model carries many empty/auxiliary nodes', path: asset.path, evidence: { bytes: asset.bytes, nodes: glb.nodes, meshes: glb.meshes }, estimatedSavings: Math.round(asset.bytes * 0.1), fix: 'Run gltf-transform prune (and dedup); keep nodes the game looks up by name.', verify: 'Load through the project runtime and confirm named anchors and materials still resolve.' });
    } else if (asset.kind === 'texture' && asset.image) {
      if (asset.bytes > 1000000 || asset.image.width > 1024 || asset.image.height > 1024) findings.push({ id: 'LARGE_TEXTURE', severity: 'warning', confidence: 'high', title: 'Texture is larger than the common 1024 px budget', path: asset.path, evidence: { bytes: asset.bytes, width: asset.image.width, height: asset.image.height, format: asset.image.format }, estimatedSavings: Math.round(asset.bytes * 0.5), fix: 'Resize to the smallest size that survives the viewing distance; preserve aspect ratio, alpha and format.', verify: 'Compare in the real camera distance and target screen size.' });
    }
    return { path: asset.path, bytes: asset.bytes, kind: asset.kind, used: hasUsageEvidence ? used : null, confidence: hasUsageEvidence ? confidence : 'unknown', refs: { path: pathCount, name: nameCount, stem: stemCount, family: familyHit }, glb: asset.glb, image: asset.image, error: asset.error };
  });
  for (const [hash, paths] of duplicates) {
    if (paths.length < 2) continue;
    const first = assets.find((asset) => asset.path === paths[0]);
    const bytes = first ? first.bytes : 0;
    findings.push({ id: 'DUPLICATE_FILE', severity: 'warning', confidence: 'high', title: 'Identical asset files are packaged more than once', path: paths.join(', '), evidence: { hash: hash.slice(0, 12), files: paths.length, bytesEach: bytes }, estimatedSavings: bytes * (paths.length - 1), fix: 'Keep one copy and reference it from all consumers; verify the export does not require a distinct filename per slot.', verify: 'Rebuild and confirm every consumer still loads the shared asset.' });
  }
  const preload = preloadFinding(corpus, assets);
  if (preload) findings.push(preload);
  if (!hasUsageEvidence) findings.push({ id: 'NO_USAGE_CORPUS', severity: 'warning', confidence: 'high', title: 'No built code was scanned; asset usage cannot be determined', path: 'bundle script', evidence: { assets: assets.length }, estimatedSavings: 0, fix: 'Build the project and scan the built output, or use source mode with configs. Do not delete assets from this report.', verify: 'Re-run after a successful build and confirm asset references appear.' });
  const glbAssets = enriched.filter((asset) => asset.glb);
  const usedBytes = hasUsageEvidence ? enriched.filter((asset) => asset.used).reduce((total, asset) => total + asset.bytes, 0) : 0;
  const unusedBytes = hasUsageEvidence ? enriched.filter((asset) => !asset.used).reduce((total, asset) => total + asset.bytes, 0) : 0;
  const textureBytes = glbAssets.reduce((total, asset) => total + asset.glb.textureBytes, 0) + enriched.filter((asset) => asset.kind === 'texture').reduce((total, asset) => total + asset.bytes, 0);
  return { assets: enriched, findings, summary: { files: enriched.length, bytes: enriched.reduce((total, asset) => total + asset.bytes, 0), usedBytes, unusedBytes, familyBytes: enriched.filter((asset) => asset.confidence === 'family').reduce((total, asset) => total + asset.bytes, 0), glbFiles: glbAssets.length, animationBytes: glbAssets.reduce((total, asset) => total + asset.glb.animationBytes, 0), textureBytes, duplicateGroups: [...duplicates.values()].filter((paths) => paths.length > 1).length, usageEvidence: hasUsageEvidence } };
}
function collectControls(configDir) {
  const controls = new Map();
  if (!existsSync(configDir)) return controls;
  for (const name of readdirSync(configDir)) {
    if (!name.endsWith('.json') || name.endsWith('.controls.json') || name === 'scene_assets.json') continue;
    const stem = name.replace(/\.json$/, '');
    const json = readJson(join(configDir, name), null);
    if (!json || typeof json !== 'object' || Array.isArray(json)) continue;
    const inline = (value, prefix) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      const key = prefix === stem || prefix.startsWith(stem + '.') ? prefix : stem + '.' + prefix;
      if (value.type === 'resource') controls.set(key, value);
      for (const [childKey, child] of Object.entries(value)) inline(child, prefix ? prefix + '.' + childKey : childKey);
    };
    inline(json, '');
  }
  for (const name of readdirSync(configDir)) {
    if (!name.endsWith('.controls.json')) continue;
    const json = readJson(join(configDir, name), {});
    const stem = name.replace(/\.controls\.json$/, '');
    const walk = (value, prefix) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      if (value.type) controls.set(stem + '.' + prefix, value);
      for (const [key, child] of Object.entries(value)) walk(child, prefix ? prefix + '.' + key : key);
    };
    walk(json, '');
  }
  return controls;
}
function collectSourceSlots(root) {
  const runtime = readJson(join(root, 'game-runtime.json'), {});
  const configDir = join(root, runtime.configs || 'configs');
  const controls = collectControls(configDir);
  const slots = [];
  const seen = new Set();
  const knownUrls = new Set();
  const add = (slot) => {
    const key = normalizeUrl(slot.url);
    if (slot.manifest && key && knownUrls.has(key)) return;
    if (!slot.manifest && key) knownUrls.add(key);
    if (!seen.has(slot.id)) { seen.add(slot.id); slots.push(slot); }
  };
  if (existsSync(configDir)) {
    for (const name of readdirSync(configDir)) {
      if (!name.endsWith('.json') || name.endsWith('.controls.json') || name === 'scene_assets.json') continue;
      const stem = name.replace(/\.json$/, '');
      const json = readJson(join(configDir, name), null);
      if (!json || typeof json !== 'object' || Array.isArray(json)) continue;
      for (const leaf of flattenLeaves(json)) {
        const id = leaf.path === stem || leaf.path.startsWith(stem + '.') ? leaf.path : stem + '.' + leaf.path;
        const control = controls.get(id) || (id.endsWith('.value') ? controls.get(id.slice(0, -6)) : null);
        const declared = control && control.type === 'resource';
        if (!declared && !looksLikeAssetUrl(leaf.value)) continue;
        add({ id, url: leaf.value, kind: kindFor(leaf.value, control && control.asset_type), source: 'configs/' + name, configFile: stem, path: leaf.path, controls: control ? { type: control.type, asset_type: control.asset_type } : null });
      }
    }
  }
  const sceneAssets = readJson(join(configDir, 'scene_assets.json'), {});
  if (sceneAssets && typeof sceneAssets === 'object') {
    for (const [key, entry] of Object.entries(sceneAssets)) {
      const url = typeof entry === 'string' ? entry : entry && entry.value;
      if (typeof url === 'string' && url) add({ id: 'scene_assets.' + key, url, kind: kindFor(url), source: 'configs/scene_assets.json', sceneAsset: true });
    }
  }
  const manifest = readJson(join(root, 'SPEC', 'res', 'asset-manifest.json'), null);
  if (manifest && typeof manifest === 'object' && !Array.isArray(manifest)) {
    for (const [slot, entry] of Object.entries(manifest)) {
      if (!entry || typeof entry !== 'object') continue;
      const url = entry.path || entry.Path || entry.file_path || entry.FilePath || entry.asset_path;
      if (typeof url === 'string' && url) add({ id: 'manifest.' + slot, url, kind: kindFor(url, entry.asset_type), source: 'SPEC/res/asset-manifest.json', manifest: { slot, status: entry.status || null, category: entry.category || null } });
    }
  }
  return slots;
}
function collectSourceFindings(root, slots) {
  const srcRoot = join(root, 'src');
  const srcFiles = existsSync(srcRoot) ? walkFiles(srcRoot) : [];
  const codeFiles = collectSourceCode(root);
  const cleanSource = codeFiles.map((file) => stripComments(readText(file), extname(file))).join('\n');
  const findings = [];
  const imports = new Map();
  const defaultImport = /import\s+([A-Za-z_$][\w$]*)\s+from\s+['"]([^'"]*configs\/([^'"]+)\.json)['"]/g;
  const namespaceImport = /import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+['"]([^'"]*configs\/([^'"]+)\.json)['"]/g;
  const aliasImport = /import\s*\{\s*default\s+as\s+([A-Za-z_$][\w$]*)\s*\}\s*from\s+['"]([^'"]*configs\/([^'"]+)\.json)['"]/g;
  for (const match of cleanSource.matchAll(defaultImport)) imports.set(match[3], match[1]);
  for (const match of cleanSource.matchAll(namespaceImport)) imports.set(match[3], match[1]);
  for (const match of cleanSource.matchAll(aliasImport)) imports.set(match[3], match[1]);
  for (const slot of slots) {
    if (!slot.configFile || !slot.path) { slot.usage = countExact(cleanSource, slot.url) > 0 ? 'direct' : slot.sceneAsset ? 'direct' : slot.manifest ? 'unknown' : 'unreferenced'; continue; }
    const local = imports.get(slot.configFile);
    if (!local) {
      if (countExact(cleanSource, slot.url) > 0) slot.usage = 'direct';
      else if (cleanSource.includes('configs/' + slot.configFile + '.json')) slot.usage = 'dynamic';
      else slot.usage = 'unreferenced';
      continue;
    }
    if (new RegExp('(?:Object\\s*\\.\\s*(?:entries|values|keys)|\\.\\.\\.)\\s*\\(?\\s*' + escapeRegExp(local) + '\\b').test(cleanSource)) { slot.usage = 'dynamic'; continue; }
    const dotted = new RegExp(escapeRegExp(local) + '\\.' + slot.path.split('.').map(escapeRegExp).join('\\.') + '(?![A-Za-z0-9_])');
    const indexed = new RegExp(escapeRegExp(local) + '\\s*\\[\\s*[\'"]' + escapeRegExp(slot.path) + '[\'"]\\s*\\]');
    slot.usage = dotted.test(cleanSource) || indexed.test(cleanSource) ? 'direct' : 'unreferenced';
  }
  const sceneRefs = [];
  if (existsSync(srcRoot)) for (const file of walkFiles(join(srcRoot, 'scenes'))) {
    if (!file.endsWith('scene.ts')) continue;
    for (const match of readText(file).matchAll(/['"]([^'"]*\/Game\/[^'"]+)['"]/g)) sceneRefs.push({ file: toPosix(relative(root, file)), url: match[1] });
  }
  const sceneValues = new Set(slots.filter((slot) => slot.sceneAsset).map((slot) => normalizeUrl(slot.url)));
  for (const ref of sceneRefs) if (!sceneValues.has(normalizeUrl(ref.url))) findings.push({ id: 'SCENE_ASSET_UNREGISTERED', severity: 'error', confidence: 'high', title: 'Scene data references a /Game asset that is not registered', path: ref.file, evidence: { url: ref.url }, estimatedSavings: 0, fix: 'Regenerate configs/scene_assets.json through the export/build flow; the packager silently drops unregistered scene assets.', verify: 'Run npm run build and confirm the asset is present in the package.' });
  for (const file of srcFiles) {
    const rel = toPosix(relative(root, file));
    if ((rel.includes('/scenes/') && rel.endsWith('/scene.ts')) || rel.endsWith('assets.json')) continue;
    for (const match of readText(file).matchAll(HARDCODED_URL)) findings.push({ id: 'HARDCODED_URL', severity: 'error', confidence: 'high', title: 'Asset URL is written directly in source instead of configs/assets.json', path: rel, evidence: { url: match[2] }, estimatedSavings: 0, fix: 'Move the URL into configs/assets.json, import the JSON and consume resolveAssetUrl/loadGlbModel.', verify: 'Run npm run build; the asset wiring assertion must pass.' });
  }
  if (/\bGLTFLoader\b|\bDRACOLoader\b/.test(cleanSource)) findings.push({ id: 'BYPASS_GLB_LOADER', severity: 'warning', confidence: 'medium', title: 'Source uses a raw glTF loader for assets', path: 'source', evidence: { matches: ['GLTFLoader', 'DRACOLoader'].filter((name) => cleanSource.includes(name)) }, estimatedSavings: 0, fix: 'Use loadGlbModel from runtime/lightgame/1.1.0/tools/glb.mjs; a custom pipeline must keep URL rewriting and manager.addHandler on a per-load manager.', verify: 'Confirm LOD fallback, compressed-texture selection and PNG fallback.' });
  const HOT_FUNCTION = /\b(?:function\s+(?:render|update|tick|animate|loop)\b|(?:render|update|tick|animate|loop)\s*[:=]\s*(?:async\s*)?(?:function|\())/;
  const COLD_FUNCTION = /\b(?:function\s+(?:init|setup|boot|load|preload|start|create|enter)\b|(?:init|setup|boot|load|preload|start|create|enter)\s*[:=]\s*(?:async\s*)?(?:function|\())/;
  const loadSites = [];
  for (const match of cleanSource.matchAll(LOAD_CALLS)) {
    const at = match.index || 0;
    const context = cleanSource.slice(Math.max(0, at - 300), at + 200);
    loadSites.push({ api: match[1], hot: HOT_FUNCTION.test(context) && !COLD_FUNCTION.test(context) });
  }
  for (const site of loadSites.filter((item) => item.hot)) findings.push({ id: 'LOAD_IN_HOT_PATH', severity: 'warning', confidence: 'low', title: 'Model/asset load appears inside a render or loop path', path: 'source', evidence: { api: site.api }, estimatedSavings: 0, fix: 'Load during init or scene entry, keep the handle, and reuse/copy the loaded result.', verify: 'Profile the representative frame and confirm no network/parse work during rendering.' });
  if (loadSites.length && !/\bdispose\s*\(/.test(cleanSource)) findings.push({ id: 'NO_DISPOSE', severity: 'info', confidence: 'medium', title: 'No model/resource disposal path was found', path: 'source', evidence: { loadSites: loadSites.length }, estimatedSavings: 0, fix: 'Release owned geometries/materials/textures on scene switch or teardown, and clear the AssetLoader cache if used.', verify: 'Switch/reload the scene and confirm GPU resource counts do not grow monotonically.' });
  for (const slot of slots) {
    if (slot.usage === 'unreferenced') findings.push({ id: 'UNREFERENCED_SLOT', severity: 'warning', confidence: 'medium', title: 'Declared asset slot has no provable consumer', path: slot.source, evidence: { slot: slot.id, url: slot.url, kind: slot.kind }, estimatedSavings: 0, fix: 'Confirm intent, then remove the slot and its controls or wire it to a real consumer. If the JSON is consumed dynamically, do not delete.', verify: 'Run npm run build and exercise the owning feature.' });
    else if (slot.usage === 'dynamic') findings.push({ id: 'UNKNOWN_USAGE', severity: 'info', confidence: 'low', title: 'Config is consumed dynamically; usage cannot be proven statically', path: slot.source, evidence: { slot: slot.id, url: slot.url }, estimatedSavings: 0, fix: 'Inspect the dynamic access manually; do not treat this slot as unused.', verify: 'Exercise the code path that enumerates the config.' });
    if (!slot.controls && !slot.sceneAsset && !slot.manifest) findings.push({ id: 'CONTROLS_MISSING', severity: 'info', confidence: 'medium', title: 'Asset slot has no resource control metadata', path: slot.source, evidence: { slot: slot.id, url: slot.url }, estimatedSavings: 0, fix: 'Add type:resource and asset_type to the matching *.controls.json.', verify: 'Open the config panel and confirm the control appears.' });
  }
  const byUrl = new Map();
  for (const slot of slots) { const key = normalizeUrl(slot.url); if (!byUrl.has(key)) byUrl.set(key, []); byUrl.get(key).push(slot); }
  for (const [url, group] of byUrl) if (group.length > 1) findings.push({ id: 'DUPLICATE_URL', severity: 'info', confidence: 'high', title: 'The same asset URL is registered under multiple slots', path: group.map((slot) => slot.source).join(', '), evidence: { url, slots: group.map((slot) => slot.id) }, estimatedSavings: 0, fix: 'Keep one canonical slot or load once and share the result; retain aliases only if the panel needs them.', verify: 'Confirm every consumer still resolves the URL after consolidation.' });
  return { findings, sourceFiles: codeFiles.length, usage: slots.map((slot) => ({ id: slot.id, url: slot.url, kind: slot.kind, source: slot.source, usage: slot.usage || 'unknown' })) };
}
export function scanProject(projectRoot, options) {
  const settings = options || {};
  const mode = settings.mode || 'auto';
  const root = resolve(projectRoot);
  const hasSource = existsSync(join(root, 'src')) && existsSync(join(root, 'configs'));
  const hasBundle = existsSync(join(root, 'index.html')) && existsSync(join(root, 'assets'));
  const resolvedMode = mode === 'auto' ? (hasSource ? 'source' : hasBundle ? 'bundle' : 'source') : mode;
  const findings = [];
  let assets = [];
  let summary = {};
  let usage = [];

  if (resolvedMode === 'bundle') {
    const result = summarizeBundle(root, buildBundleAssets(root), buildBundleCorpus(root), { hasUsageEvidence: hasUsageCode(root) });
    assets = result.assets;
    summary = result.summary;
    findings.push(...result.findings);
  } else {
    const publicRoot = join(root, 'public');
    const hasPublicAssets = existsSync(join(publicRoot, 'models')) || existsSync(join(publicRoot, 'audio')) || existsSync(join(publicRoot, 'textures'));
    const slots = collectSourceSlots(root);
    const sourceResult = collectSourceFindings(root, slots);
    findings.push(...sourceResult.findings);
    usage = sourceResult.usage;
    summary = {
      slots: slots.length,
      used: usage.filter((item) => item.usage === 'direct').length,
      dynamic: usage.filter((item) => item.usage === 'dynamic').length,
      unreferenced: usage.filter((item) => item.usage === 'unreferenced').length,
      sourceFiles: sourceResult.sourceFiles,
    };
    if (!slots.length) {
      summary.note = hasPublicAssets
        ? 'No config asset slots; assets are mirrored under public/.'
        : 'No config asset slots; source-level checks still ran.';
    }
    if (hasPublicAssets) {
      const extraCorpus = [join(root, 'index.html'), join(root, 'dist', 'index.html'), join(root, 'zoo', 'apply_ui.mjs'), join(root, 'zoo', 'ui', 'index.dist.template.html'), ...collectFiles(root, ['zoo/ui'])].filter((file) => existsSync(file));
      const publicCorpus = buildBundleCorpus(publicRoot) + ' ' + makeCorpus(extraCorpus);
      const publicResult = summarizeBundle(publicRoot, buildBundleAssets(publicRoot), publicCorpus, { hasUsageEvidence: hasUsageCode(publicRoot) });
      assets = publicResult.assets.map((asset) => Object.assign({}, asset, { path: 'public/' + asset.path }));
      findings.push(...publicResult.findings.map((finding) => Object.assign({}, finding, { path: finding.path && finding.path !== 'bundle script' ? prefixPath(finding.path) : finding.path })));
      summary = Object.assign({}, summary, {
        publicFiles: publicResult.summary.files,
        publicBytes: publicResult.summary.bytes,
        publicUnusedBytes: publicResult.summary.unusedBytes,
        publicGlbFiles: publicResult.summary.glbFiles,
        publicAnimationBytes: publicResult.summary.animationBytes,
        publicTextureBytes: publicResult.summary.textureBytes,
        publicDuplicateGroups: publicResult.summary.duplicateGroups,
        publicUsageEvidence: publicResult.summary.usageEvidence,
      });
    }
  }
  findings.sort((a, b) => (b.estimatedSavings - a.estimatedSavings) || (['error', 'warning', 'info'].indexOf(a.severity) - ['error', 'warning', 'info'].indexOf(b.severity)));
  return { schemaVersion: 1, project: root, mode: resolvedMode, generatedAt: new Date().toISOString(), summary: Object.assign({}, summary, { findings: findings.length, errorFindings: findings.filter((finding) => finding.severity === 'error').length, warningFindings: findings.filter((finding) => finding.severity === 'warning').length }), assets, usage, findings };
}
