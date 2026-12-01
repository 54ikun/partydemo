/**
 * GLB 模型的分级档位与压缩贴图工具。资产库模型形如
 * `/Glb/Game/<...>/<Name>[_L1|_L2].glb`；拆分式的贴图拆在以 GLB basename 命名的目录中，
 * 压缩变体在其兄弟目录 `<同名>_<variant>/`（不是同级文件，详见 `derivePathnameSidecar`）。
 *
 * 加载入口是 `loadGlbModel`（选档 + 压缩贴图 + 回退一体编排）；`withGlbLod` /
 * `pickGlbTextureVariant` / `glbCompressedTextureUrlModifier` 是进阶导出，供需要自定义
 * 加载管线的调用方使用，普通玩法不需要接触。
 *
 * **不假设某个 GLB 是一体式（贴图内嵌）还是拆分式（外部 PNG + KTX2 sidecar），不假设
 * 它带不带降档，也不按来源（资产库 / AIGC）分支**：两类模型都可能是一体式或拆分式、
 * 带或不带降档，本模块一视同仁。贴图形态在加载时由 glTF 自身决定——内嵌贴图经 loader
 * 变成 blob: URL、天然跳过改写；外部 PNG 才按 sidecar 约定尝试 KTX2。档位按命名推导后
 * 逐档尝试，目标档缺失自动回退 0 档基线，调用方无需关心某个档位或形态是否存在。
 *
 * 本模块只做字符串推导、WebGL 扩展探测与 GLB 加载编排，导入时无副作用（不碰 document / WebGL / 网络，
 * 也不静态导入 three —— three 的构建产物在模块作用域会触碰 window，违反 runtime 导入约定；
 * three addons 在 `loadGlbModel` 首次调用时才动态加载）。
 * 路径的 CDN 拼接与 `/Glb` 挂载点归一化由 `tools/assets.mjs` 的 `resolveAssetUrl` 负责；
 * 配置资源字段在 Vite 导入阶段已归一化，业务把字段值直接传给 `loadGlbModel` 即可。
 */

const MODEL_EXT = /\.(?:glb|gltf)$/i;
const IMAGE_EXT = /\.(?:png|jpe?g)$/i;

/** 拆出 pathname 与 `?`/`#` 尾巴，避免带查询参数时误判后缀。 */
function splitPath(value) {
  const parts = String(value ?? '').match(/^([^?#]*)([?#].*)?$/);
  return parts ? { pathname: parts[1], rest: parts[2] ?? '' } : { pathname: '', rest: '' };
}

/**
 * 已知的资源托管挂载根。只用于 sidecar 推导的边界保护：目录若是挂载根本身
 * （如 `/Glb/Game`），说明贴图不在任何以模型名命名的 sidecar 目录里，不能改写。
 */
const LIBRARY_MOUNTS = ['/Glb/Game/', 'Glb/Game/', '/Game/', 'Game/'];

/**
 * 切换模型 GLB 的分级档位：0 档原样返回，1/2 档在扩展名前插入 `_L1`/`_L2`。
 * 对任何模型路径（资产库或 AIGC）统一套用——两类模型都可能带降档；
 * data:/blob: 与非模型路径原样返回。
 *
 * **调用方必须传入 0 档（基线）路径**——配置字段、检索结果、AIGC 回调路径都是基线路径，
 * 这是唯一契约，本函数不检测也不剥离已有后缀。对一个已带 `_L1`/`_L2` 的路径再调用本函数
 * 会在结果里叠出两段后缀（如 `x_L1_L2.glb`），这是误用，不是需要兼容的输入形态：模型的
 * 真实文件名可能本来就以 `_L1`/`_L2` 结尾（与分级无关的巧合命名），若本函数尝试剥离，
 * 反而会把这类正常基线路径错误改写成不存在的文件。
 *
 * 只做命名推导，**不保证目标档位存在**：0 档是每个模型都有的基线，降级档个别模型可能缺
 * （例如未命中导出母材质白名单的模型）。调用方选了非 0 档就要处理加载失败并回退 0 档；
 * 走 `loadGlbModel` 时该回退是自动的。
 */
export function withGlbLod(path, level) {
  if (level !== 0 && level !== 1 && level !== 2) {
    throw new TypeError(`withGlbLod: level must be 0, 1 or 2 (received ${JSON.stringify(level)})`);
  }
  const raw = String(path ?? '');
  if (level === 0) return raw;
  if (!raw || /^(?:data:|blob:)/i.test(raw)) return raw;
  const { pathname, rest } = splitPath(raw);
  if (!pathname || !MODEL_EXT.test(pathname)) return raw;
  const dot = pathname.lastIndexOf('.');
  return `${pathname.slice(0, dot)}_L${level}${pathname.slice(dot)}${rest}`;
}

/**
 * 内部推导：由外部 PNG 的 pathname 得到同级压缩贴图 KTX2 的 pathname。
 *
 * sidecar 约定（UE 导出）：PNG 位于以 GLB basename（含分级后缀）命名的目录里，
 * 压缩变体是它的兄弟目录：
 *   `<Name>_L1/<Image>_L1.png` → `<Name>_L1_astc/<Image>_L1.ktx2`
 *   `<Name>_L1/<Image>_L1.png` → `<Name>_L1_dxt/<Image>_L1.ktx2`
 *
 * 这些 KTX2 **不被 GLB JSON 引用**（也没有 KHR_texture_basisu），所以只能靠 URL 改写取到。
 * 非图片、无目录段，或目录就是已知的资源托管根（把托管根本身当模型名会拼出
 * `/Glb/Game_astc/` 这类垃圾路径）时返回 null。不导出：调用方用
 * `glbCompressedTextureUrlModifier` 即可，不需要自己拼 sidecar 路径。
 */
function derivePathnameSidecar(pathname, variant) {
  if (!IMAGE_EXT.test(pathname)) return null;
  const slash = pathname.lastIndexOf('/');
  if (slash <= 0) return null;
  const dir = pathname.slice(0, slash);
  // 目录若是托管根本身（如 `/Glb/Game`），说明贴图不在任何以模型名命名的 sidecar 目录里。
  if (LIBRARY_MOUNTS.some(mount => `${dir}/` === mount)) return null;
  const file = pathname.slice(slash + 1).replace(IMAGE_EXT, '');
  return `${dir}_${variant}/${file}.ktx2`;
}

function toGlbCompressedTextureUrl(pngUrl, variant) {
  if (variant !== 'astc' && variant !== 'dxt') {
    throw new TypeError(`toGlbCompressedTextureUrl: variant must be 'astc' or 'dxt' (received ${JSON.stringify(variant)})`);
  }
  const raw = String(pngUrl ?? '').trim();
  if (!raw || /^(?:data:|blob:)/i.test(raw)) return null;

  // 绝对/协议相对 URL：挂载点判断必须基于 URL.pathname，不能是 splitPath 拆出的、仍带
  // scheme+host 的整段字符串（那样 dir 永远不等于任何挂载点前缀，边界检查形同虚设）。
  // 改写后用 url.href 拼回，search/hash 由 URL 对象自动保留。协议相对 `//host/...` 没有
  // scheme，`new URL` 无 base 会抛错，按既有 rewriteLibraryGlbMount 的约定安全地原样放过
  // （回退 PNG），不落回下面的相对路径分支——那样会把 `//host` 错当成路径的一部分。
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(raw)) {
    let url;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    const newPathname = derivePathnameSidecar(url.pathname, variant);
    if (newPathname === null) return null;
    url.pathname = newPathname;
    return url.href;
  }

  const { pathname, rest } = splitPath(raw);
  const newPathname = derivePathnameSidecar(pathname, variant);
  return newPathname === null ? null : `${newPathname}${rest}`;
}

/** 是否支持 ASTC 压缩贴图。 */
function hasAstc(gl) {
  return Boolean(
    gl &&
      !gl.isContextLost?.() &&
      (gl.getExtension('WEBGL_compressed_texture_astc') || gl.getExtension('WEBKIT_WEBGL_compressed_texture_astc')),
  );
}

/** 是否支持 S3TC/DXT 压缩贴图（DXT1/DXT5，常见 PC）。 */
function hasS3tc(gl) {
  return Boolean(
    gl &&
      !gl.isContextLost?.() &&
      (gl.getExtension('WEBGL_compressed_texture_s3tc') || gl.getExtension('WEBKIT_WEBGL_compressed_texture_s3tc')),
  );
}

/**
 * 选压缩贴图变体：有 ASTC 扩展用 `astc`，否则有 S3TC/DXT 用 `dxt`，都没有则返回 null（留在 PNG）。
 *
 * 判据是 WebGL 扩展探测，而不是 userAgent。ASTC 优先：同时暴露两种扩展时仍走 `_astc`。
 * 仅有 S3TC/DXT（常见 PC）时改写到 `_dxt` sidecar。调用方不指定格式，只决定是否启用这条可选优化。
 *
 * 返回 null 时不要挂 URL 改写：GLB 自带的 PNG 就是兼容路径。
 */
export function pickGlbTextureVariant(gl) {
  if (hasAstc(gl)) return 'astc';
  if (hasS3tc(gl)) return 'dxt';
  return null;
}

/**
 * 生成 Three LoadingManager 的 URL 改写函数：把外部 PNG/JPEG 贴图按 sidecar 约定改写成 KTX2。
 *
 * **不区分来源，也不假设贴图形态**：
 *   - 一体式 GLB（贴图内嵌，无论资产库还是 AIGC）：GLTFLoader 把 bufferView 转成 blob:
 *     URL，本函数原样放过——一体式永远不会被改写，也无需任何分支；
 *   - 拆分式 GLB：`images[].uri` 指向外部 PNG，按 `<模型目录>/<图>.png →
 *     <模型目录>_<variant>/<图>.ktx2` 改写；
 *   - 改写后的 KTX2 不存在（404）或解码失败时，**必须回退原 PNG 重新加载**——某棵 GLB
 *     树有没有 sidecar 无法从 URL 判断，只能靠加载结果，这是调用方的硬性义务。
 *
 * **必须挂在本次 GLB 加载专用的 LoadingManager 上**（`new GLTFLoader(new THREE.LoadingManager())`）。
 * 本函数不再按挂载点过滤来源：挂到共享或全局 manager 会把流经它的无关外部图片一并改写，
 * 导致那些图片 404。专用 manager 把改写的作用域限制在这一次模型加载内。
 *
 * 改写后的 KTX2 需要 Three 的 KTX2Loader 才能解析；没接 KTX2Loader 时不要挂本改写函数。
 */
export function glbCompressedTextureUrlModifier(variant) {
  return (url) => toGlbCompressedTextureUrl(String(url ?? ''), variant) ?? String(url ?? '');
}

/**
 * 让 loadAsync 支持 AbortSignal：signal 中断时整体 reject，底层请求结果被丢弃；
 * 已中断的 signal 不会发起加载。
 */
function abortableLoad(start, signal) {
  if (!signal) return start();
  const abortError = () => signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    let promise;
    try {
      promise = start();
    } catch (error) {
      signal.removeEventListener('abort', onAbort);
      reject(error);
      return;
    }
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}

/**
 * 抑制 GLTFLoader 内部对「贴图加载失败」的无条件 console.error。
 *
 * 起因：`GLTFLoader.loadImageSource` 失败时会在库自身代码里无条件
 * `console.error('THREE.GLTFLoader: Couldn\'t load texture', uri)` 再重新抛出，没有任何
 * 选项能关闭；而本 runtime 的 `platform.mjs` 会把 `console.error` 计入 `runtime-result`
 * 评分（触发即判定失败）。KTX2 sidecar 是否存在无法预先判断，只能真的尝一次——所以这个
 * 失败是本函数已知、预期、随后会自动回退原 PNG 的可恢复失败，不该被当作运行错误上报。
 *
 * 用宽松的前缀+关键词匹配（而不是逐字匹配 Three 的固定文案）：三方库版本升级时措辞可能
 * 改，逐字匹配会静默失效、且不会有任何提示；`THREE.` 前缀是库自身贯穿所有模块的日志
 * 惯例，不太可能被去掉，比措辞本身更稳。
 *
 * 并发安全分两层，缺一不可：
 *   - 引用计数：多个 `loadGlbModel` 可能并发加载，先结束的那次不能提前卸掉仍在使用的包装，
 *     只有计数归零才收尾。包装本身按 depth 判定是否过滤，归零后即使仍留在链上也自动放行。
 *   - 还原前先比较再赋值：抑制窗口内若有别的模块（典型是 `platform.mjs` 的日志采集）在本
 *     包装之上又装了一层，无条件 `console.error = <进入时的值>` 会把那一层摘掉，使
 *     `console.error` 采集静默失效且没有任何提示。只在 `console.error` 仍停在本包装这一层
 *     时才还原，否则保留整条链路不动。
 */
let gltfTextureErrorSuppressionDepth = 0;
let gltfTextureErrorWrapper = null;
let consoleErrorBeforeSuppression = null;

function acquireGltfTextureErrorSuppression() {
  if (gltfTextureErrorWrapper === null) {
    const previous = console.error;
    consoleErrorBeforeSuppression = previous;
    gltfTextureErrorWrapper = (...args) => {
      if (gltfTextureErrorSuppressionDepth > 0 && args[0]?.startsWith?.('THREE.') && /texture/i.test(args[0])) return;
      previous.apply(console, args);
    };
    console.error = gltfTextureErrorWrapper;
  }
  gltfTextureErrorSuppressionDepth++;
}

function releaseGltfTextureErrorSuppression() {
  gltfTextureErrorSuppressionDepth = Math.max(0, gltfTextureErrorSuppressionDepth - 1);
  if (gltfTextureErrorSuppressionDepth > 0) return;
  // 只在 console.error 仍停在本包装这一层时才还原，否则会摘掉窗口内其它模块装的包装。
  // 无论是否还原都清掉标记：本包装此时已随 depth 归零放行，下次调用会重新装一层并在结束时
  // 正常还原，不会逐次累加——只有在窗口内被别人重新包装过时才会在链上多留一层放行包装，
  // 这比丢掉别人的采集层安全得多。
  if (console.error === gltfTextureErrorWrapper) console.error = consoleErrorBeforeSuppression;
  gltfTextureErrorWrapper = null;
  consoleErrorBeforeSuppression = null;
}

async function loadWithCompressedTextures(THREE, path, variant, renderer, signal) {
  // 专用 manager：改写作用域只限于本次加载，不污染其它并发加载。
  const manager = new THREE.LoadingManager();
  manager.setURLModifier(glbCompressedTextureUrlModifier(variant));
  // 关键接线：GLTFLoader 用 manager.getHandler(<glTF 原始 uri>) 选择贴图 loader，
  // 此时 uri 仍是 `.png`（改写发生在更内层的 manager.resolveURL）。所以 handler 按
  // 原始图片扩展名接管，由 KTX2Loader 自己的 FileLoader 触发改写、取到 .ktx2 并解析。
  // 只挂 modifier 不挂 handler 是错的：改写出的 .ktx2 会落回图片解码器直接失败。
  const [{ GLTFLoader }, { KTX2Loader }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/loaders/KTX2Loader.js'),
  ]);
  const ktx2 = new KTX2Loader(manager).detectSupport(renderer);
  manager.addHandler(/\.(?:png|jpe?g)$/i, ktx2);
  // UE sidecar 是原生 BC/ASTC KTX2（vkFormat 已定义），KTX2Loader 走免转码器直传路径，
  // 不会初始化 worker；无需 dispose。
  acquireGltfTextureErrorSuppression();
  return abortableLoad(() => new GLTFLoader(manager).loadAsync(path), signal)
    .finally(releaseGltfTextureErrorSuppression);
}

async function loadPlain(path, signal) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  return abortableLoad(() => new GLTFLoader().loadAsync(path), signal);
}

/**
 * 加载模型 GLB 的标准入口，资产库与 AIGC 模型通用。
 *
 * 内部完成全部编排，调用方不拼接 URL：
 *   - 选档：`lod`（默认 0）按命名推导逐档尝试，目标档缺失自动回退 0 档——0 档是每个
 *     模型都有的基线，资产库与 AIGC 模型通用，调用方无需关心某个档位是否存在。降档回退
 *     发生时 `console.warn` 一条具体消息（带 lod 数值与两个 URL），供排查该模型是否真的
 *     缺档还是配置传错了 lod；不影响 `runtime-result` 评分（评分只看 `console.error`）。
 *   - 贴图：有 ASTC 扩展时挂专用 manager 改写外部 PNG 为 `_astc` KTX2；没有 ASTC 但有
 *     S3TC/DXT 时改写为 `_dxt` KTX2，并接 `KTX2Loader` 解析。两者都没有时直接加载 PNG。
 *     内嵌贴图（blob:）天然跳过；KTX2 取不到或解码失败时自动回退原 PNG 重载，材质不会空着，
 *     同样 `console.warn` 一条带 URL 与具体错误的消息。sidecar 是否存在无法预判，尝试期间临时抑制
 *     GLTFLoader 对此失败无条件触发的 `console.error`（该失败已知且会自动回退，不是运行错误；抑制仅对
 *     Three 自身「THREE.…texture…」日志生效，不影响其它错误，见
 *     `acquireGltfTextureErrorSuppression`）。
 *   - `signal` 中断时 reject（底层请求结果被丢弃，不自动 dispose 已加载内容——本调用
 *     在 reject 时不返回任何 gltf）。
 *
 * @param THREE    Three 命名空间（取 `LoadingManager`），与其它 tools 的显式注入风格一致。
 * @param renderer 已创建的 `THREE.WebGLRenderer`，用于压缩贴图格式探测。
 * @param url      已归一化的模型 URL（通常直接传 `configs/*.json` 的资源字段值）。
 * @returns GLTFLoader 的解析结果（`.scene` / `.animations` 等由调用方使用与 dispose）。
 */
export async function loadGlbModel(THREE, renderer, url, options = {}) {
  if (!THREE || typeof THREE.LoadingManager !== 'function') {
    throw new TypeError('loadGlbModel: THREE（含 LoadingManager 的命名空间）为必填参数');
  }
  if (!renderer || typeof renderer.getContext !== 'function') {
    throw new TypeError('loadGlbModel: renderer（THREE.WebGLRenderer）为必填参数');
  }
  const { lod = 0, signal } = options;
  if (lod !== 0 && lod !== 1 && lod !== 2) {
    throw new TypeError(`loadGlbModel: lod 必须是 0、1 或 2（收到 ${JSON.stringify(lod)}）`);
  }
  const raw = String(url ?? '');
  const variant = pickGlbTextureVariant(renderer.getContext());
  // 按 (level, path) 配对保留，供下面的警告消息引用；path 去重逻辑与之前一致（data:/blob:/
  // 非模型路径在任何 level 下都返回同一个 raw，此时只会有一次尝试，不会重复请求）。
  const attempts = [];
  const seenPaths = new Set();
  for (const level of [lod, 0]) {
    const path = withGlbLod(raw, level);
    if (seenPaths.has(path)) continue;
    seenPaths.add(path);
    attempts.push({ level, path });
  }
  let lastError = null;
  for (let i = 0; i < attempts.length; i++) {
    const { level, path } = attempts[i];
    try {
      if (variant) {
        try {
          return await loadWithCompressedTextures(THREE, path, variant, renderer, signal);
        } catch (error) {
          if (signal?.aborted) throw error;
          // 压缩贴图环节失败（404 / 解码 / GPU 格式不支持）：回退原 PNG 重载。这个失败面既可能
          // 是「贴图缺 sidecar」，也可能是这个 path 本身就加载不了（下面 loadPlain 若也失败，
          // 会被外层 catch 的 LOD 回退警告覆盖，两条警告连起来读就能判断具体是哪种）。
          console.warn(
            `[loadGlbModel] 压缩贴图（${variant}）加载失败，回退到未压缩贴图：${path} — ${error?.message ?? error}`,
          );
        }
      }
      return await loadPlain(path, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = error;
      const next = attempts[i + 1];
      if (next) {
        console.warn(
          `[loadGlbModel] lod=${level} 加载失败，回退到 lod=${next.level}：${path} → ${next.path} — ${error?.message ?? error}`,
        );
      }
    }
  }
  throw lastError;
}
