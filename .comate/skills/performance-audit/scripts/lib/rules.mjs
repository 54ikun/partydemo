// Rule catalog for the performance scanner. Each finding is a code fact, not a
// frame-time measurement; callers must confirm the runtime path before fixing.

import {
  findFrameHooks, findFunctionRanges, findLoopRanges, indexToLine,
  lineStarts, maskSource,
} from './source.mjs';

export const HOT_EXACT = new Set([
  'tick', 'update', 'render', 'animate', 'loop', 'step', 'frame', 'draw',
  'fixedUpdate', 'lateUpdate', 'onFrame', 'renderFrame', 'simulate',
  'physicsStep', 'updateWorldLabels',
]);
export const HOT_PREFIX = /^(?:update|render|animate|simulate)[A-Z_$][\w$]*$/;
export const SPAWN_PREFIX = /^(?:spawn|emit|fire|shoot|explode|projectile|hurt|damage|kill|hit)/;
export const FACTORY_PREFIX = /^(?:spawn|create|build|make|instantiate|generate)/;
export const SNAPSHOT_NAME = /^(?:get|make|create|build)Snapshot$/;

const GPU_NEW = /new\s+(?:[\w$]+\.)*(?:\w*Geometry|\w*Material|\w*Texture|WebGLRenderTarget|RenderTarget)\s*\(/;
const TEMP_NEW = /new\s+(?:[\w$]+\.)*(?:Vector[234]|Color|Quaternion|Euler|Matrix[34]|Box[23]|Sphere|Ray|Plane|Frustum)\s*\(/;
const MESH_NEW = /new\s+(?![\w$.]*InstancedMesh)[\w$.]*Mesh\s*\(/;
const CLONE = /\.clone\s*\(\s*\)/;
const DOM_WRITE = /\.(?:textContent|innerText|innerHTML)\s*=|\.style\.[A-Za-z_$][\w$]*\s*=|\.classList\.(?:add|remove|toggle|replace)\s*\(|\.setAttribute\s*\(/;
const COLLECTION_ALLOC = /\[\s*\.\.\.|\.(?:filter|map|slice|concat|flatMap)\s*\(|Object\.(?:entries|values|keys)\s*\(/;

const MAX_PER_RULE = 8;

const SEVERITY_RANK = { error: 0, warning: 1, info: 2 };

function rank(severity) {
  return SEVERITY_RANK[severity] ?? 3;
}

function inRanges(index, ranges) {
  return ranges.some((range) => index >= range.start && index <= range.end);
}

function lineOf(starts, index) {
  return indexToLine(starts, index);
}

function trimEvidence(line) {
  return String(line || '').trim().replace(/\s+/g, ' ').slice(0, 180);
}

function lowerConfidence(a, b) {
  if (a === 'high' && b === 'high') return 'high';
  if (a === 'low' || b === 'low') return 'low';
  return 'medium';
}

/**
 * @param {object} input
 * @param {string} input.text
 * @param {string} input.file relative path used in the report
 * @param {Set<string>} input.snapshotNames function names that return a new object literal
 */
export function scanFile(input) {
  const { text, file } = input;
  const literalOnly = Boolean(input.literalOnly);
  const snapshotNames = input.snapshotNames || new Set();
  const hotNames = input.hotNames || new Map([...HOT_EXACT].map((name) => [name, name === 'update' ? 'medium' : 'high']));
  const repeatedFactoryNames = input.repeatedFactoryNames || new Set();
  const findings = [];
  const suppressed = new Map();
  const stats = {
    lines: 0, meshCreations: 0, geometryCreations: 0, materialCreations: 0,
    textureCreations: 0, gpuCreations: 0, instancedMeshes: 0, batchCalls: 0,
    disposeCalls: 0, rafSites: 0, hotLines: 0, domWritesInHot: 0,
  };

  const parsed = input.parsed;
  const { masked, code } = parsed ? { masked: parsed.masked, code: parsed.code } : maskSource(text);
  const lines = text.split('\n');
  const maskedLines = masked.split('\n');
  const codeLines = code.split('\n');
  stats.lines = lines.length;
  stats.hotFunctions = 0;
  const starts = lineStarts(text);

  const functions = parsed?.functions || (literalOnly ? [] : findFunctionRanges(masked));
  const loops = parsed?.loops || (literalOnly ? [] : findLoopRanges(masked));
  const frameInfo = parsed?.frameInfo || (literalOnly ? { ranges: [], callbackNames: new Set() } : findFrameHooks(masked));
  const rafs = frameInfo.ranges;

  const hotRanges = [];
  for (const fn of functions) {
    const level = hotNames.get(fn.name);
    if (level) hotRanges.push({ ...fn, confidence: level, kind: 'function' });
  }
  for (const range of rafs) hotRanges.push({ ...range, name: 'requestAnimationFrame', confidence: 'high', kind: 'raf' });

  const spawnRanges = functions.filter((fn) => SPAWN_PREFIX.test(fn.name));
  const factoryRanges = functions.filter((fn) => FACTORY_PREFIX.test(fn.name));

  const repeatedFactories = factoryRanges.filter((factory) => {
    if (repeatedFactoryNames.has(factory.name)) return true;
    const pattern = new RegExp('\\b' + factory.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\(', 'g');
    for (const match of masked.matchAll(pattern)) {
      if (match.index >= factory.start && match.index <= factory.end) continue;
      if (inRanges(match.index, loops) || inRanges(match.index, spawnRanges) || inRanges(match.index, hotRanges)) return true;
    }
    return false;
  });

  const hotLineConfidence = new Array(lines.length).fill(null);
  for (const range of hotRanges) {
    const from = lineOf(starts, range.start);
    const to = lineOf(starts, range.end);
    for (let line = from; line <= to && line < lines.length; line += 1) {
      hotLineConfidence[line] = hotLineConfidence[line]
        ? lowerConfidence(hotLineConfidence[line], range.confidence)
        : range.confidence;
    }
  }
  stats.hotFunctions = hotRanges.length;
  stats.hotLines = hotLineConfidence.filter(Boolean).length;

  const definitions = new Map();
  for (const fn of functions) {
    const line = lineOf(starts, fn.start);
    if (!definitions.has(line)) definitions.set(line, new Set());
    definitions.get(line).add(fn.name);
  }

  const loopLine = new Array(lines.length).fill(false);
  for (const range of loops) {
    const from = lineOf(starts, range.start);
    const to = lineOf(starts, range.end);
    for (let line = from; line <= to && line < lines.length; line += 1) loopLine[line] = true;
  }

  const spawnLine = new Array(lines.length).fill(false);
  for (const range of spawnRanges) {
    const from = lineOf(starts, range.start);
    const to = lineOf(starts, range.end);
    for (let line = from; line <= to && line < lines.length; line += 1) spawnLine[line] = true;
  }

  const repeatedLine = new Array(lines.length).fill(false);
  for (const range of repeatedFactories) {
    const from = lineOf(starts, range.start);
    const to = lineOf(starts, range.end);
    for (let line = from; line <= to && line < lines.length; line += 1) repeatedLine[line] = true;
  }

  const counts = new Map();
  const push = (rule) => {
    const count = counts.get(rule.id) || 0;
    if (count >= MAX_PER_RULE) {
      suppressed.set(rule.id, (suppressed.get(rule.id) || 0) + 1);
      return;
    }
    counts.set(rule.id, count + 1);
    findings.push(rule);
  };

  let firstGpuLine = -1;
  let firstMeshLine = -1;

  for (let index = 0; index < lines.length; index += 1) {
    const evidence = trimEvidence(lines[index]);
    if (!evidence) continue;
    const body = maskedLines[index] || '';
    const literal = codeLines[index] || '';
    const lineNo = index + 1;
    const hot = hotLineConfidence[index];
    const context = hot ? 'frame-loop' : loopLine[index] ? 'loop'
      : spawnLine[index] ? 'spawn-factory'
        : repeatedLine[index] ? 'repeated-factory' : 'static';

    const gpu = GPU_NEW.test(body);
    const mesh = MESH_NEW.test(body);
    if (gpu) {
      stats.gpuCreations += 1;
      if (/Geometry\s*\(/.test(body)) stats.geometryCreations += 1;
      if (/Material\s*\(/.test(body)) stats.materialCreations += 1;
      if (/Texture\s*\(/.test(body)) stats.textureCreations += 1;
      if (firstGpuLine < 0) firstGpuLine = lineNo;
    }
    if (mesh) {
      stats.meshCreations += 1;
      if (firstMeshLine < 0) firstMeshLine = lineNo;
    }
    if (/InstancedMesh\s*\(/.test(body)) stats.instancedMeshes += 1;
    if (/\b(?:batch|Batch)\s*\(/.test(body)) stats.batchCalls += 1;
    if (/\.dispose\s*\(/.test(body)) stats.disposeCalls += 1;
    if (/requestAnimationFrame\s*\(|setAnimationLoop\s*\(/.test(body)) stats.rafSites += 1;

    // Static renderer settings: these are facts independent of call frequency.
    if (/preserveDrawingBuffer\s*:\s*true/.test(body)) {
      push({
        id: 'RENDER.PRESERVE_DRAWING_BUFFER', severity: 'error', confidence: 'high',
        title: 'preserveDrawingBuffer 常开', file, line: lineNo, context: 'static', evidence,
        detail: '常开会让浏览器保留并可能复制绘制缓冲，增加带宽与内存压力；平台截图默认在 render 后同步复制，不需要它。',
        fix: '确认当前截图/录像路径后移除；若自定义截图必须依赖它，限定为诊断构建或按需重建 renderer。',
        verify: '截图仍完整；对比移除前后目标帧的帧时间与 renderer.info。',
      });
    }

    const pixelRatio = body.match(/setPixelRatio\s*\(\s*([^)]*)\)/);
    if (pixelRatio) {
      const arg = pixelRatio[1].trim();
      const numeric = Number(arg);
      const unclamped = /devicePixelRatio/.test(arg) && !/Math\.min|Math\.max|clamp|\?/i.test(arg);
      const tooHigh = Number.isFinite(numeric) && numeric > 2;
      const minMatch = arg.match(/Math\.min\s*\([^,]+,\s*([\d.]+)/);
      const minTooHigh = Boolean(minMatch) && Number(minMatch[1]) > 2;
      if (unclamped || tooHigh || minTooHigh) {
        push({
          id: 'RENDER.PIXEL_RATIO_UNCLAMPED', severity: 'error', confidence: 'high',
          title: '像素比未限制', file, line: lineNo, context: 'static', evidence,
          detail: '未限制 DPR 时高分屏的像素数按平方增长，是移动端/高分屏掉帧的常见来源。',
          fix: '用 Math.min(window.devicePixelRatio, 2) 或项目实测上限；不要按设备类型猜。',
          verify: '目标设备上 canvas 实际像素尺寸、清晰度与帧时间。',
        });
      }
    }

    if (/\.frustumCulled\s*=\s*false/.test(body)) {
      push({
        id: 'RENDER.FRUSTUM_CULLED_OFF', severity: 'warning', confidence: 'high',
        title: '关闭视锥剔除', file, line: lineNo, context: 'static', evidence,
        detail: '对象每帧都会进入渲染提交，即使完全在镜头外。',
        fix: '恢复剔除；确实需要常驻的对象限定到少数对象，并确认其包围体正确。',
        verify: '转动相机到对象不可见处，renderer.info.render.calls 应下降。',
      });
    }

    const shadowSize = body.match(/mapSize\s*(?:\.set\s*\(\s*|\.width\s*=\s*|=(?!=)\s*|:\s*(?:new\s+[\w$.]*\(\s*)?)(\d{3,5})/);
    if (shadowSize && Number(shadowSize[1]) > 2048) {
      push({
        id: 'RENDER.SHADOW_MAP_LARGE', severity: 'warning', confidence: 'high',
        title: '阴影贴图过大', file, line: lineNo, context: 'static', evidence,
        detail: '阴影贴图分辨率按面积增加显存与采样成本；' + shadowSize[1] + ' 已高于常见移动端预算。',
        fix: '按主体尺寸和阴影覆盖范围降到 2048 或更低，或缩小 shadow camera 范围。',
        verify: '接触阴影仍可读；目标设备显存与帧时间。',
      });
    }

    if (/new\s+[\w$.]*EffectComposer\s*\(/.test(body)) {
      push({
        id: 'RENDER.POSTPROCESS_COMPOSER', severity: 'info', confidence: 'high',
        title: '使用后处理管线', file, line: lineNo, context: 'static', evidence,
        detail: '每个 pass 都是额外全屏绘制与采样；多 pass 或全分辨率 RT 会明显增加带宽。',
        fix: '确认 pass 数与 RT 分辨率；合并可合并的 pass，按需降低 RT 尺寸。',
        verify: 'renderer.info 的 calls/triangles 与目标设备帧时间。',
      });
    }

    if (literalOnly) continue;

    if (!hot) {
      if (loopLine[index] && gpu) {
        push({
          id: 'SCENE.GPU_RESOURCE_IN_LOOP', severity: 'warning', confidence: 'high',
          title: '循环内新建 GPU 资源', file, line: lineNo, context: 'loop', evidence,
          detail: '循环里逐个创建几何/材质/贴图，资源数和 draw call 随循环次数增长，且难以复用。',
          fix: '把几何/材质提到循环外共享；大量同构对象改用 InstancedMesh 或合并几何。',
          verify: '对象数量增加时 renderer.info 的 geometries/textures/calls 不随实例线性增长。',
        });
      } else if (loopLine[index] && mesh) {
        push({
          id: 'SCENE.MESH_IN_LOOP', severity: 'info', confidence: 'high',
          title: '循环内逐个创建 Mesh', file, line: lineNo, context: 'loop', evidence,
          detail: '即使共享几何和材质，每个 Mesh 仍是一次独立绘制提交。',
          fix: '同构批量对象用 InstancedMesh；静态合并用 mergeGeometries；必须独立的对象确认数量上限。',
          verify: 'renderer.info.render.calls 与对象数量关系；场景中最拥挤状态帧时间。',
        });
      }
    }

    if (!hot && !loopLine[index] && (spawnLine[index] || repeatedLine[index]) && gpu) {
      push({
        id: 'SPAWN.PER_INSTANCE_RESOURCE', severity: 'warning',
        confidence: spawnLine[index] ? 'high' : 'medium',
        title: '生成路径逐实例创建资源', file, line: lineNo,
        context: spawnLine[index] ? 'spawn-factory' : 'repeated-factory', evidence,
        detail: '每次生成/发射都会新建几何、材质或贴图；高频路径会造成 GPU 资源上传和 GC 抖动。',
        fix: '共享几何与材质；弹道/特效改用对象池或复用同一批 Mesh；每次生成只改变换与颜色。',
        verify: '连续触发该路径后 renderer.info 的 geometries/textures 不持续增长，帧时间稳定。',
      });
    }

    if (!hot) continue;

    if (gpu) {
      push({
        id: 'FRAME.GPU_RESOURCE', severity: 'error', confidence: hot,
        title: '渲染热路径新建 GPU 资源', file, line: lineNo, context, evidence,
        detail: '每帧新建几何/材质/贴图会触发资源上传、着色器准备与 GC，是明显的帧时间尖峰来源。',
        fix: '在初始化阶段创建并复用；按实例变化只更新矩阵、颜色或 uniform，不在帧内创建资源。',
        verify: 'renderer.info 的 geometries/textures 在稳态不增长；帧时间 p95 稳定。',
      });
    }

    if (TEMP_NEW.test(body) || CLONE.test(body)) {
      push({
        id: 'FRAME.TEMP_OBJECT', severity: 'warning', confidence: hot,
        title: '热路径临时对象', file, line: lineNo, context, evidence,
        detail: '每帧 new/clone 向量、矩阵或颜色会制造短命对象，增加 GC 与主线程停顿。',
        fix: '使用模块级或实例级 scratch 对象，配合 copy/set/applyMatrix4 等原地方法。',
        verify: '稳态分配趋势（浏览器 Performance/Memory）与帧时间抖动。',
      });
    }

    if (COLLECTION_ALLOC.test(body)) {
      push({
        id: 'FRAME.COLLECTION_ALLOC', severity: 'warning', confidence: hot,
        title: '热路径集合分配', file, line: lineNo, context, evidence,
        detail: '展开、filter/map/slice 或 Object.entries 每帧创建新数组/对象。',
        fix: '复用数组、倒序删除，或把派生数据缓存到状态变化时更新。',
        verify: '该路径的分配采样与帧时间；逻辑结果不变。',
      });
    }

    if (DOM_WRITE.test(body)) {
      stats.domWritesInHot += 1;
      push({
        id: 'FRAME.DOM_WRITE', severity: 'warning', confidence: hot,
        title: '每帧写 DOM', file, line: lineNo, context, evidence,
        detail: '每帧写 textContent/style/class 会触发样式重算甚至布局，HUD 元素越多越明显。',
        fix: '只在值变化时写入；数值文本与进度条按状态变化更新，或降到固定低频（如 10 Hz）。',
        verify: 'Performance 面板无持续 Layout/Recalc Style；HUD 显示仍及时。',
      });
    }

    const uiCall = body.match(/\b(updateWorldLabels|updateHud|updateHUD|updateUi|updateUI|syncUi|syncUI|renderHud|renderHUD)\s*\(/);
    if (uiCall && !(definitions.get(index) && definitions.get(index).has(uiCall[1]))) {
      push({
        id: 'FRAME.UI_SYNC_CALL', severity: 'warning', confidence: 'medium',
        title: '每帧同步 UI', file, line: lineNo, context, evidence,
        detail: '在世界循环里同步 HUD/世界标签，常见实现会遍历元素并写 DOM；元素多时是稳定开销。',
        fix: '按变化或固定低频同步；只更新可见/变化的元素，避免每帧全量遍历。',
        verify: 'HUD 元素数量较大时的帧时间与 Layout 次数。',
      });
    }

    const snapshotCall = body.match(/\b((?:get|make|create|build)Snapshot)\s*\(/);
    if (snapshotCall && snapshotNames.has(snapshotCall[1]) && !(definitions.get(index) && definitions.get(index).has(snapshotCall[1]))) {
      push({
        id: 'FRAME.SNAPSHOT_ALLOC', severity: 'warning', confidence: hot,
        title: '每帧构造快照对象', file, line: lineNo, context, evidence,
        detail: '快照函数每次返回新对象；在帧循环里调用会持续产生短命对象，并常连带触发全量 UI 写入。',
        fix: '复用同一个快照对象并原地更新字段，或用脏标记只在变化时构造。',
        verify: '分配趋势与 UI 更新次数；快照字段仍正确。',
      });
    }

    if (/\.traverse(?:Visible)?\s*\(/.test(body)) {
      push({
        id: 'FRAME.SCENE_TRAVERSE', severity: 'error', confidence: hot,
        title: '每帧遍历场景树', file, line: lineNo, context, evidence,
        detail: '场景遍历成本随对象数增长；放在帧循环里会让 CPU 时间随场景规模线性上升。',
        fix: '维护需要更新的对象列表，或只在初始化/结构变化时遍历。',
        verify: '场景对象数增加时帧时间不线性增长；renderer.info 稳定。',
      });
    }

    if (/\.intersect(?:Object|Objects|s)?\s*\(|new\s+[\w$.]*Raycaster\s*\(/.test(body)) {
      push({
        id: 'FRAME.RAYCAST', severity: 'warning', confidence: hot,
        title: '每帧射线检测', file, line: lineNo, context, evidence,
        detail: '射线检测会遍历候选对象与三角形；每帧对整场景求交是常见 CPU 热点。',
        fix: '缩小候选集（分层/包围盒）、降低频率或缓存结果；只在必要时对具体对象求交。',
        verify: '候选对象数量与帧时间；命中结果与操作一致。',
      });
    }

    if (/\.needsUpdate\s*=\s*true/.test(body)) {
      push({
        id: 'FRAME.MATERIAL_RECOMPILE', severity: 'error', confidence: hot,
        title: '每帧触发材质更新', file, line: lineNo, context, evidence,
        detail: 'needsUpdate 会触发着色器/材质重新编译或上传，放在帧循环里会造成周期性卡顿。',
        fix: '只在材质定义真正变化时设置；按变体预创建材质。',
        verify: '稳态无反复编译日志/尖峰；画面材质仍正确。',
      });
    }

    if (/\b(?:fetch|loadGlbModel)\s*\(|new\s+[\w$.]*(?:Loader|GLTFLoader|TextureLoader|AudioLoader)\s*\(/.test(body)) {
      push({
        id: 'FRAME.LOAD', severity: 'error', confidence: hot,
        title: '热路径发起加载', file, line: lineNo, context, evidence,
        detail: '帧内加载会引入网络/解析等待与内存峰值，并可能重复加载同一资源。',
        fix: '加载移到初始化或场景入口；共享 Promise/缓存结果。',
        verify: '代表性帧无网络/解析；资源只加载一次。',
      });
    }

    if (MESH_NEW.test(body) && !gpu) {
      push({
        id: 'FRAME.MESH_INSTANCE', severity: 'warning', confidence: hot,
        title: '热路径新建 Mesh', file, line: lineNo, context, evidence,
        detail: '即使几何/材质已共享，每帧新建 Mesh 仍会增加对象树与绘制提交。',
        fix: '预创建 Mesh 并复用，或用对象池；批量对象用 InstancedMesh。',
        verify: '稳态对象数与 renderer.info.render.calls 不增长。',
      });
    }

    if (/\.(?:setSize|setPixelRatio|setViewport|setScissor)\s*\(/.test(body)) {
      push({
        id: 'FRAME.RESIZE_IN_LOOP', severity: 'error', confidence: hot,
        title: '热路径调整画布尺寸', file, line: lineNo, context, evidence,
        detail: '每帧 setSize/setViewport 会重建绘制缓冲与投影，代价高且通常不是意图。',
        fix: '只在 ResizeObserver/尺寸变化回调中执行。',
        verify: '帧内不再调用；窗口变化仍正确。',
      });
    }

    if (/console\.(?:log|info|debug|warn)\s*\(/.test(body)) {
      push({
        id: 'FRAME.LOG', severity: 'info', confidence: hot,
        title: '热路径日志', file, line: lineNo, context, evidence,
        detail: '每帧日志会累积字符串与 I/O，调试构建可用，发布构建应移除。',
        fix: '只在启动/状态变化时记录，或用可关闭的调试开关。',
        verify: '发布构建控制台无每帧输出。',
      });
    }
  }

  if (literalOnly) {
    return { findings, stats, suppressed: [], firstGpuLine, firstMeshLine };
  }

  // Project/file-level lifecycle signals.
  if (stats.rafSites > 0 && !/cancelAnimationFrame\s*\(/.test(masked)) {
    push({
      id: 'LIFECYCLE.RAF_NO_CANCEL', severity: 'info', confidence: 'medium',
      title: 'RAF 未见取消路径', file, line: 1, context: 'static', evidence: '',
      detail: '有 requestAnimationFrame/setAnimationLoop，但文件内没有 cancelAnimationFrame 或等效停止路径。',
      fix: '在卸载、切场景或 HMR dispose 时取消帧循环。',
      verify: '多次重开/热更新后帧循环不叠加。',
    });
  }

  let hasResizeListener = false;
  for (const match of masked.matchAll(/addEventListener\s*\(/g)) {
    if (/^\s*['"]resize['"]/.test(code.slice(match.index + match[0].length))) {
      hasResizeListener = true;
      break;
    }
  }
  if (hasResizeListener && /new\s+[\w$.]*ResizeObserver\s*\(/.test(masked)) {
    push({
      id: 'LIFECYCLE.DOUBLE_RESIZE', severity: 'info', confidence: 'high',
      title: 'resize 与 ResizeObserver 双路径', file, line: 1, context: 'static', evidence: '',
      detail: '同一尺寸变化会触发两条回调；若两条都做完整重算，会重复工作。',
      fix: '保留一条权威路径（模板用 ResizeObserver），另一条只做必要补充或移除。',
      verify: '拖动窗口时尺寸/相机/HUD 只更新一次且无抖动。',
    });
  }

  if (stats.meshCreations >= 60 && stats.instancedMeshes === 0 && stats.batchCalls === 0) {
    push({
      id: 'SCENE.MANY_MESH_NO_INSTANCING', severity: 'info', confidence: 'medium',
      title: '大量 Mesh 未见实例化/合批', file, line: firstMeshLine > 0 ? firstMeshLine : 1,
      context: 'static', evidence: '',
      detail: '本文件创建了 ' + stats.meshCreations + ' 个 Mesh，未发现 InstancedMesh 或 batch 辅助。',
      fix: '同构对象用 InstancedMesh；静态几何用 mergeGeometries 或项目已有 batching 工具。',
      verify: 'renderer.info.render.calls 与场景对象数量关系。',
    });
  }

  const suppressedFindings = [...suppressed.entries()].map(([id, count]) => ({ id, count }));
  return { findings, stats, suppressed: suppressedFindings, firstGpuLine, firstMeshLine };
}

export function severityRank(severity) {
  return rank(severity);
}
