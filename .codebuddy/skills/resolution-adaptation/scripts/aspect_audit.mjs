#!/usr/bin/env node
/**
 * 异比例适配审计：在多档 viewport 下加载构建产物，度量留边、stage 缩放与 UI 溢出。
 *
 * 传入 --config 时先采集首选显示尺寸，再采集通用比例；断言以运行时实测尺寸为准。
 *
 * 用法：
 *   node aspect_audit.mjs --game <dist目录> --out <输出目录>
 *                         [--config <game.config.json路径>]
 *                         [--package-root <含 playwright 的目录>] [--browser-channel chrome|msedge]
 *                         [--settle-ms 1200] [--steps <JSON步骤文件>] [--click-center]
 *
 * 退出码：
 *   0  冷启动与同会话切换的几何断言通过（仍需人工判读玩法与取景）
 *   1  有档位渲染失败（canvas 缺失或尺寸为 0）或断言不过
 *   2  环境异常（playwright 不可用 / 产物入口缺失）
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.hdr': 'application/octet-stream',
  '.wasm': 'application/wasm',
};

/** 短边基准。项目若显式覆盖 ViewportOptions.shortEdge，这里同步改 */
const SHORT_EDGE = 1080;

/**
 * 档位表。长边固定 1024，短边按比例推算 —— 与验收截图的尺寸量级一致，
 * 既能暴露比例问题又不浪费带宽。
 *
 * 适配是**方向无关**的（短边锁定 + 长边扩展），所以横竖两侧都要测：
 * 横竖方向都需要测试；支持范围内铺满，超范围允许模型留边。
 * `expectClamp` 标记的档位超出 4:3 ~ 20:9 支持区间，留边是设计行为而非缺陷。
 */
const VIEWPORTS = [
  { name: '1-1', width: 768, height: 768, note: '极方屏，比 4:3 更方', expectClamp: true },
  { name: '4-3', width: 1024, height: 768, note: 'iPad 横屏，支持区间最方端' },
  { name: '16-9', width: 1024, height: 576, note: '常见横屏基准' },
  { name: '19.5-9', width: 1024, height: 473, note: 'iPhone 横屏' },
  { name: '21-9', width: 1024, height: 439, note: '超宽，超出 20:9', expectClamp: true },
  { name: '3-4', width: 768, height: 1024, note: 'iPad 竖屏' },
  { name: '9-16', width: 576, height: 1024, note: '常见竖屏基准' },
  { name: '9-19.5', width: 473, height: 1024, note: 'iPhone 竖屏' },
  { name: '9-21', width: 439, height: 1024, note: '超长，超出 20:9', expectClamp: true },
  { name: 'small-landscape', width: 800, height: 360, note: '小横屏，检查实际 CSS 尺度' },
  { name: 'small-portrait', width: 360, height: 800, note: '小竖屏，检查实际 CSS 尺度' },
];

/** 首选显示尺寸与通用档位。配置只决定采集视口，不改变运行时适配断言。 */
export function computeCases(config) {
  if (config === undefined) return VIEWPORTS;
  const { width, height } = config?.designResolution ?? {};
  if (![width, height].every((value) => Number.isInteger(value) && value > 0)) {
    throw new Error('designResolution.width/height 必须是正整数');
  }
  const orientation = width >= height ? 'landscape' : 'portrait';
  if (config.orientation !== orientation) {
    throw new Error('orientation 必须与首选展示宽高一致');
  }
  const ratio = Math.max(width, height) / Math.min(width, height);
  return [
    {
      name: 'preferred', width, height, note: '首选显示偏好',
      expectClamp: ratio < 4 / 3 || ratio > 20 / 9,
    },
    ...VIEWPORTS,
  ];
}

function parseArgs(argv) {
  const out = { settleMs: 1200, clickCenter: false };
  for (let i = 2; i < argv.length; i += 1) {
    const key = argv[i];
    const next = () => argv[(i += 1)];
    if (key === '--game') out.game = next();
    else if (key === '--out') out.out = next();
    else if (key === '--config') {
      out.config = next();
      if (!out.config) throw new Error('--config 需要 game.config.json 路径');
    } else if (key === '--steps') {
      out.steps = next();
      if (!out.steps) throw new Error('--steps 需要 JSON 步骤文件');
    } else if (key === '--browser-channel') {
      out.browserChannel = next();
      if (!['chrome', 'msedge'].includes(out.browserChannel)) throw new Error('--browser-channel 仅支持 chrome / msedge');
    } else if (key === '--package-root') out.packageRoot = next();
    else if (key === '--settle-ms') out.settleMs = Number(next()) || 1200;
    else if (key === '--click-center') out.clickCenter = true;
  }
  return out;
}

function startServer(root) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const raw = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = raw === '/' ? 'index.html' : raw.replace(/^\/+/, '');
      // 阻断路径穿越：normalize 后必须仍在 root 内
      const abs = path.resolve(root, rel);
      if (!abs.startsWith(path.resolve(root))) {
        res.writeHead(403).end('forbidden');
        return;
      }
      fs.readFile(abs, (err, buf) => {
        if (err) {
          res.writeHead(404).end('not found');
          return;
        }
        res.writeHead(200, {
          'content-type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream',
        });
        res.end(buf);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

async function loadPlaywright(packageRoot) {
  const candidates = [];
  if (packageRoot) candidates.push(path.join(packageRoot, 'playwright', 'index.js'));
  candidates.push('playwright');
  for (const candidate of candidates) {
    try {
      const spec = candidate.endsWith('.js') ? pathToFileURL(candidate).href : candidate;
      const mod = await import(spec);
      if (mod?.chromium) return mod;
      if (mod?.default?.chromium) return mod.default;
    } catch {
      /* 试下一个候选 */
    }
  }
  return null;
}

/**
 * 页面内度量。全部基于 getBoundingClientRect，拿到的是**变换后的实际显示矩形**，
 * 不需要知道内部用了 transform 还是改尺寸。
 */
export const MEASURE = (shortEdge) => {
  const round = (n) => Math.round(n * 100) / 100;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const canvas = document.querySelector('#game canvas') || document.querySelector('canvas');
  const stage = document.getElementById('ui-stage');
  const rectOf = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: round(r.x), y: round(r.y), width: round(r.width), height: round(r.height) };
  };

  const canvasRect = rectOf(canvas);
  const stageRect = rectOf(stage);

  // canvas 留边：容器铺满时四边都为 0
  const canvasLetterbox = canvasRect
    ? {
        x: round(Math.abs(canvasRect.x)),
        y: round(Math.abs(canvasRect.y)),
        right: round(Math.abs(vw - (canvasRect.x + canvasRect.width))),
        bottom: round(Math.abs(vh - (canvasRect.y + canvasRect.height))),
      }
    : null;

  // stage 内缩 + 从内联样式反推的缩放系数与逻辑尺寸
  let stageInset = null;
  let stageScale = null;
  let stageLogical = null;
  if (stageRect && stage) {
    stageInset = { x: round(vw - stageRect.width), y: round(vh - stageRect.height) };
    const transform = stage.style.transform || '';
    const matched = /scale\(([-\d.]+)\)/.exec(transform);
    if (matched) stageScale = Number(matched[1]);
    const w = parseFloat(stage.style.width || '0');
    const h = parseFloat(stage.style.height || '0');
    if (w > 0 && h > 0) stageLogical = { width: round(w), height: round(h) };
  }

  // UI 溢出：stage 内元素超出 stage 可见矩形（判定基准取实际显示矩形，含 scale）
  let uiOverflow = 0;
  const overflowSamples = [];
  if (stageRect && stage) {
    const tolerance = 1.5;
    const nodes = stage.querySelectorAll('*');
    for (let i = 0; i < nodes.length; i += 1) {
      const el = nodes[i];
      const box = el.getBoundingClientRect();
      let r = { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
      // 隐藏层不参与；滚动/裁剪容器外的内容不是可见 UI 越界。
      let visible = true;
      for (let parent = el; parent; parent = parent.parentElement) {
        const css = getComputedStyle(parent);
        if (css.display === 'none' || css.visibility !== 'visible' || Number(css.opacity) === 0) {
          visible = false;
          break;
        }
        if (parent !== el && parent !== stage && stage.contains(parent)) {
          const clip = parent.getBoundingClientRect();
          if (['auto', 'scroll', 'hidden', 'clip'].includes(css.overflowX)) {
            r.left = Math.max(r.left, clip.left);
            r.right = Math.min(r.right, clip.right);
          }
          if (['auto', 'scroll', 'hidden', 'clip'].includes(css.overflowY)) {
            r.top = Math.max(r.top, clip.top);
            r.bottom = Math.min(r.bottom, clip.bottom);
          }
        }
      }
      if (!visible) continue;
      r.width = r.right - r.left;
      r.height = r.bottom - r.top;
      if (r.width <= 0 || r.height <= 0) continue;
      const over =
        r.left < stageRect.x - tolerance ||
        r.top < stageRect.y - tolerance ||
        r.right > stageRect.x + stageRect.width + tolerance ||
        r.bottom > stageRect.y + stageRect.height + tolerance;
      if (over) {
        uiOverflow += 1;
        if (overflowSamples.length < 5) {
          const cls = typeof el.className === 'string' ? el.className : '';
          overflowSamples.push(`${el.tagName.toLowerCase()}${cls ? '.' + cls.split(/\s+/)[0] : ''}`);
        }
      }
    }
  }

  return {
    viewport: { width: vw, height: vh },
    canvas: canvasRect,
    canvasLetterbox,
    stage: stageRect,
    stageInset,
    stageScale,
    stageLogical,
    orientation: stage?.dataset?.orientation ?? null,
    uiOverflow,
    overflowSamples,
    // 断言保留精度；四舍五入到两位会把合法的 1/3、2/3 缩放误判为失败。
    expectedScale: Math.min(vw, vh) / shortEdge,
    expectedOrientation: vw >= vh ? 'landscape' : 'portrait',
    uiRootPresent: !!document.getElementById('ui-root'),
  };
};

/** 步骤只通过正常点击/按键/可见条件进入玩法，不读取游戏私有状态。 */
export function validateSteps(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('步骤须为 JSON 对象');
  if (Object.keys(value).some(key => !['enter', 'panels'].includes(key))) throw new Error('步骤文件仅允许 enter / panels');
  const check = (steps) => {
    if (!Array.isArray(steps)) throw new Error('步骤须为数组');
    for (const step of steps) {
      const keys = step && typeof step === 'object' ? Object.keys(step) : [];
      if (keys.length !== 1 || !['click', 'press', 'waitFor'].includes(keys[0]) ||
          typeof step[keys[0]] !== 'string' || !step[keys[0]].trim()) {
        throw new Error('每步仅允许一个非空 click / press / waitFor 字符串');
      }
    }
    return steps;
  };
  const enter = check(value.enter ?? []);
  if (!Array.isArray(value.panels ?? [])) throw new Error('panels 须为数组');
  const names = new Set();
  const panels = (value.panels ?? []).map((panel) => {
    if (!panel || Object.keys(panel).some(key => !['name', 'open', 'close'].includes(key)) ||
        typeof panel.name !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(panel.name) ||
        panel.name === 'gameplay' || names.has(panel.name)) {
      throw new Error('面板 name 须为唯一的字母、数字、下划线或短横线');
    }
    names.add(panel.name);
    const open = check(panel.open), close = check(panel.close);
    if (!open.length || !close.length) throw new Error('面板须同时提供非空 open / close 步骤');
    return { name: panel.name, open, close };
  });
  return { enter, panels };
}

async function runSteps(page, steps) {
  for (const step of steps) {
    if (step.click) await page.locator(step.click).click({ timeout: 10000 });
    else if (step.press) await page.keyboard.press(step.press);
    else await page.locator(step.waitFor).waitFor({ state: 'visible', timeout: 10000 });
  }
}

export function geometryOk(vp, measured) {
  const canvas = measured?.canvas;
  // 经营管理界面可以是纯 DOM；仍须存在有效 stage 并遵守相同缩放模型。
  const surface = canvas ?? measured?.stage;
  if (!surface || surface.width <= 0 || surface.height <= 0) return false;
  const orientationOk = measured.orientation === measured.expectedOrientation;
  const overflowOk = measured.uiOverflow === 0;
  if (vp.expectClamp) return orientationOk && overflowOk && !!measured.stageLogical;
  const lb = measured.canvasLetterbox;
  const filled = canvas ? !!lb && lb.x + lb.y + lb.right + lb.bottom < 2
    : Math.abs(measured.stageInset?.x ?? Infinity) + Math.abs(measured.stageInset?.y ?? Infinity) < 2;
  return filled && measured.stageScale != null &&
    Math.abs(measured.stageScale - measured.expectedScale) < 0.002 && orientationOk && overflowOk;
}

/** 冷启动覆盖 + 同一个页面切换并返回基线；面板关闭失败后不继续污染后续状态。 */
export async function collectAudit(browser, { url, cases, outDir, settleMs = 1200,
  steps = {}, clickCenter = false }) {
  const workflow = validateSteps(steps);
  const results = [];
  const baseline = cases.find(v => v.name === 'preferred') ?? cases.find(v => v.name === '16-9') ?? cases[0];
  if (!baseline) throw new Error('至少需要一个视口');
  async function session(phase, initial, sequence) {
    const context = await browser.newContext({ viewport: { width: initial.width, height: initial.height } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e.message).slice(0, 200)));
    let current = initial;
    let state = 'enter';
    async function capture(vp, name = 'gameplay') {
      const measured = await page.evaluate(MEASURE, SHORT_EDGE);
      const shot = path.join(outDir, `aspect-${phase}-${vp.name}-${name}.png`);
      await page.screenshot({ path: shot });
      results.push({ ...vp, phase, state: name, ok: geometryOk(vp, measured) && errors.length === 0,
        errors: [...errors], ...measured, shot });
    }
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 30000 });
      await page.waitForTimeout(settleMs);
      await runSteps(page, workflow.enter);
      if (clickCenter) await page.mouse.click(Math.floor(initial.width / 2), Math.floor(initial.height / 2));
      await page.waitForTimeout(settleMs);
      for (const vp of sequence) {
        current = vp;
        state = 'resize';
        if (phase === 'live') await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.waitForTimeout(settleMs);
        // setViewportSize 返回不代表 resize / ResizeObserver 已提交，至少跨过两帧再量度。
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        state = 'gameplay';
        await capture(vp);
        for (const panel of workflow.panels) {
          state = panel.name;
          await runSteps(page, panel.open);
          await page.waitForTimeout(settleMs);
          await capture(vp, panel.name);
          await runSteps(page, panel.close);
        }
      }
    } catch (err) {
      results.push({ ...current, phase, state, ok: false, errors: [...errors, String(err.message).slice(0, 200)] });
    } finally {
      await context.close();
    }
  }
  for (const vp of cases) await session('cold', vp, [vp]);
  await session('live', baseline, [baseline, ...cases.filter(v => v !== baseline),
    { ...baseline, name: `${baseline.name}-return` }]);
  return { results, entryConfigured: workflow.enter.length > 0, panels: workflow.panels.map(p => p.name) };
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.game || !args.out) {
    console.error('[aspect-audit] 需要 --game <dist目录> 与 --out <输出目录>');
    return 2;
  }
  const dist = path.resolve(args.game);
  if (!fs.existsSync(path.join(dist, 'index.html'))) {
    console.error(`[aspect-audit] 产物入口缺失：${path.join(dist, 'index.html')}`);
    return 2;
  }
  const cases = computeCases(
    args.config ? JSON.parse(fs.readFileSync(path.resolve(args.config), 'utf8')) : undefined,
  );

  const playwright = await loadPlaywright(args.packageRoot);
  if (!playwright) {
    console.error('[aspect-audit] playwright 不可用；用 --package-root 指向安装了它的目录');
    return 2;
  }

  const outDir = path.resolve(args.out);
  fs.mkdirSync(outDir, { recursive: true });

  // 参数有误时在启动浏览器和服务前失败。
  const steps = validateSteps(args.steps ? JSON.parse(fs.readFileSync(path.resolve(args.steps), 'utf8')) : {});
  const { server, port } = await startServer(dist);
  const url = `http://127.0.0.1:${port}/index.html`;
  let browser;
  let audit;
  try {
    browser = await playwright.chromium.launch({ channel: args.browserChannel });
    audit = await collectAudit(browser, { url, cases, outDir, settleMs: args.settleMs,
      steps, clickCenter: args.clickCenter });
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
  const failed = audit.results.filter(r => !r.ok).length;
  const report = { model: 'short-edge-lock', shortEdge: SHORT_EDGE, url,
    entryConfigured: audit.entryConfigured, panels: audit.panels,
    visualReviewRequired: true, geometryPassed: failed === 0, cases: audit.results };
  const reportPath = path.join(outDir, 'aspect-report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf-8');
  for (const r of audit.results) {
    console.log(`[${r.ok ? 'GEOMETRY' : 'FAIL'}] ${r.phase}/${r.name}/${r.state} ` +
      `${r.width}x${r.height} | UI overflow ${r.uiOverflow ?? 'n/a'}` +
      (r.errors.length ? ` | ${r.errors.join('; ')}` : ''));
    if (r.shot) console.log(`[SHOT] ${r.shot}`);
  }
  console.log(`[REPORT] ${reportPath}`);
  console.log('[aspect-audit] 冷启动与运行时切换采集完成；几何通过不代表取景、阅读、命中或真机通过。');
  if (!audit.entryConfigured) console.log('[aspect-audit] 未配置 --steps enter，可能只采集到标题；须进入实际玩法补验。');

  return failed > 0 ? 1 : 0;
}

// 被当作模块 import 时不执行主流程（argv[1] 可能不存在，先做守卫再比较）
const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (import.meta.url === invokedPath) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(`[aspect-audit] 未预期异常：${err?.stack || err}`);
      process.exit(2);
    });
}
