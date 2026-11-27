# 材质与纹理：从材料机制到最终像素

只在需要定制材料或遇到对应问题时读本页。先沿项目有效风格的造型、主色和受光方案；用户已采用的材料定义优先，本页按适用条件补工法，不覆盖手绘、平涂或 unlit 等表达。立体结构需求不能仅以纹理冒充，粗糙度也不是所有材料统一哑光的开关。

## 材料身份与实现分工

| 材料 | 先由什么成立 | 纹理/光照怎样补足 |
|---|---|---|
| 木材 | 结构方向、切口与接缝，木杆顺受力方向 | 纵向木纹轻微摆动，端面是不同方向的年轮；凹槽可改变 roughness，不能把所有木件做同一棋盘 |
| 布料/皮革 | 大褶、厚薄、缝合与衣身连续轮廓 | 经纬交叉或柔细颗粒弱于衣服色块，压暗缝线局部；织纹密度按世界尺寸统一 |
| 石土/墙面 | 大切面/裂缝/层理，主色分区 | 低频色差加较弱细颗粒，粗糙度变化区分抛光与粗石；不要全表面撒等亮白点 |
| 漆面/陶瓷 | 连续转折和厚边，高光有整体形状 | 漆覆盖底材后保持大净面；局部磨损有原因。清漆或低 roughness 是可选，不能全场白亮 |
| 金属 | 金属底色、反射形状、倒角 | 裸金属 metalness 较高，锈/油漆部分按非金属分区；必须有可读反射环境，不能靠灰色+高metalness在黑环境里发黑 |
| 玻璃/水 | 边界、厚度/波面、透射或反射 | 水一般非金属；transmission、透明排序、背景采样有成本，简化方案也要保留水岸/边缘和环境对应 |
| 纸/墨 | 薄边、折面、纤维与涂层差异 | 纸粒细弱、方向略相关，墨面单独调反光；不是木纹换成米色 |
| 皮肤/五官 | 形体与干净颜色 | 默认不铺可见噪点；材质响应随风格，避免同环境中脸与身体不同明暗逻辑 |

各风格文件里的数值是适用条件下的起点。先固定 renderer 的色彩空间、映射、曝光和光源结构，再比较 roughness、反射强度、贴图幅度。木纹出现了不等于材料已经像木头。

## 可复用的无缝程序纹理

先做低频变化，再做材料特征，最后补细噪声。用固定 seed 保持重新生成和截图可比，不在每帧随机改像素。令 u/v 为周期坐标、s 为纹理频率、N 为可平铺的平滑噪声：

~~~text
wood   = sin(2π · (s·u + warp·sin(2π·v))) + weakNoise
fabric = sin(2π·s·u) · sin(2π·s·v) + weakNoise
paper  = weakNoise + faintDirectionalFibres
stone  = lowFrequencyNoise + weakerHighFrequencyNoise
~~~

噪声格点索引取模，周期频率使用整数，才能闭合边缘；不闭合的白噪声边缘也会在低频 warp 后形成接缝。木纹沿构件长轴选 u/v，端面另画，不能靠提高 repeat 让木纹自动转向。经纬、纸纤维、石粒的尺度和幅度分别管理。

下面仅演示可平铺织纹的数据图。它可用于 roughnessMap（绿色通道）或 bumpMap 的微弱变化，不自带底色，也不要求每种风格都使用织纹：

~~~js
import * as THREE from 'three';
export function wovenDataTexture(size = 128, cycles = 16) {
  if (!Number.isInteger(size) || size < 8 ||
      !Number.isInteger(cycles) || cycles < 1 || cycles > size / 4)
    throw new RangeError('Use integer cycles below texture sampling limit');
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const weave = Math.sin(2 * Math.PI * cycles * x / size) *
                  Math.sin(2 * Math.PI * cycles * y / size);
    const value = Math.round(128 + 24 * weave);
    const i = 4 * (y * size + x);
    pixels[i] = pixels[i + 1] = pixels[i + 2] = value;
    pixels[i + 3] = 255;
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
~~~

roughnessMap 是乘在材质 roughness 上的，不是把 0.5 数据当“零变化”；想围绕已定粗糙度上下变化，应计算目标灰度或在经验证的 shader 中显式加偏差。bumpScale 用世界尺度校准，微纹理不能把轮廓变成岩石。最终场景先放一张纯色对照样本，确认差异确实来自材料。

## 投射选择：不要把问题藏到 shader 里

| 几何/用途 | 优先方案 | 要检查 |
|---|---|---|
| 简单盒子、纸片、平面 | 显式 UV 或每面 UV | 正反、端面、镜像、旋转与统一世界密度 |
| 截面衣身、曲线肢体 | 沿截面周长与轴长分配 UV | 接缝重复顶点、弯曲拉伸、织纹随身体而不是穿过身体 |
| 岩石、地形、缺 UV 的静态复杂体 | 三平面投射 | 三个方向采样权重、接缝和图案方向；不要给木纹盲用三轴同纹 |
| 可动画/可实例化物体 | 物体局部绑定空间或正确 UV | world-space 纹理会在移动物体上游泳；skinning/instancing变换和normal matrix不能省 |

三平面常见权重为 w = abs(n)^k / sum(abs(n)^k)，分别采 yz、xz、xy 后加权。位置与法线必须在同一坐标空间，零分母设有限回退；大 k 更锐，切面边界处会出现纹理跳变。法线贴图要按投射方向重定向并正确混合，不能像颜色一样简单相加。非均匀缩放后的 normal 用逆转置，worldPosition 与 normal 处理一致。

onBeforeCompile 是按需手段：先验证目标 Three.js 版本的 shader chunk，保留原 hook，用稳定 customProgramCacheKey 区分代码变体，并对 uniform/纹理更新做资源跟踪。不要直接复制 r186 图库 shader 到 r185 模板后就宣称可用；完整颜色图/粗糙度图通常比自定义 shader 更便于维护。发生编译错误应修复或退回支持路径，不靠关掉验证掩盖。

## 色彩与反射

- baseColor/map、emissiveMap 中的颜色通常标 SRGBColorSpace；roughness、metalness、normal、bump 等数据图用 NoColorSpace。不要手工额外 gamma 两次。
- 颜色图是反照率，避免烘入与实际主光冲突的强阴影/白高光。emissive 负责发光表面，不自动照亮相邻物体；对应局部光、反射或简化光斑必须有空间来源。
- Standard/Physical 材质的环境反射与主辅光共同决定亮度。使用程序环境时以目标版本支持的环境纹理/PMREM路径接入，重复生成 PMREM 与 render target 必须释放。
- Toon 的 gradientMap 是数据色阶，通常 NearestFilter、无 mipmap；灰阶映射控制受光档位。不要对全部 Toon 主色套高对比彩色噪声，造成色阶碎裂。
- 需要漫画外描边时，几何法线扩张或屏幕轮廓各有代价；检查薄片、法线断裂、小五官与遮挡。描边粗细要按真实显示尺寸验证。
- Bloom 只在选中风格有明确发光需求时加入。先把发光颜色与曝光调到不过白，再设阈值、范围和开销；恐怖的“看得见暗部”也不能靠全屏提曝光完成。

## 效率与销毁

按材质职责共享颜色、粗糙度与纹理；确需独立状态时再克隆材质。同族实例可以实例色变化，不要每个草叶生成贴图或灯。纹理分辨率看最近允许镜头的像素需求，远景微纹理可减弱或移除，保留轮廓和大色块。

清晰静态小纹理一般保留 mipmap；像素画/体素贴图在需求明确时用最近采样，并同时检查远处闪烁。纹理密度不等于贴图分辨率，世界尺寸翻倍时要独立处理 UV/repeat。

创建纹理、几何、材质和环境 render target 时登记所有权；多对象共享资源只在最后一个所有者结束时释放。由项目现有的资源管理与销毁逻辑负责生命周期，不在任意子模型 dispose 时顺手销毁共享库。

## 现场修正

| 症状 | 优先检查 | 成立的证据 |
|---|---|---|
| 所有表面都像同一塑料 | 形体倒角、粗糙度族、反射环境、纹理方向 | 木/布/金属在同光线下可区分 |
| 纹理像灰尘贴满脸 | 幅度、材料mask、屏幕频率 | 五官和主色块保持干净 |
| 物体移动时纹理在滑 | 投射坐标空间/实例变换 | 图案附着在物体相同位置 |
| 表面条纹、阴影或高光闪烁 | 先按 [渲染稳定性](rendering-stability.md) 隔离共面、阴影与纹理/高光采样 | 连续运动验证根因对应的修复，不能只用静态图或统一增粗糙度证明 |
| 接缝或棋盘重复抢眼 | 周期边界、UV方向、低频重复 | 常用镜头下材料连续且不盖造型 |
| 色图和纯色明显不一致 | map色彩空间、tone mapping、重复gamma | 同一反照率在同材质下接近 |
| 金属黑死/霓虹白成一片 | 环境反射与曝光、灯源和emissive关系 | 金属有反射形状，发光保留色相 |

验证正式视距和近景、允许转角、对象运动、最窄屏；仅“纹理生成函数通过”不能证明风格或材料成立。
