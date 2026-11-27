# Three.js 模型与纹理

图片、模型、音频和视频地址保存在对应配置 slot 中。业务 import 配置，再按 [地址规则](AssetUrl.md) 解析；不要直接把 Game/... 当成当前站点路径。

模型使用当前固定运行库 tools/glb.mjs 的 `loadGlbModel(THREE, renderer, url, options?)` 加载原始 GLB/glTF 地址，声明见项目同目录 glb.d.mts。该管线处理模型挂载归一化、LOD、压缩贴图变体与回退，不自行拼接派生 URL 或以 GLTFLoader 绕过管线。加载后的 scene 加到实际场景，结合真实包围盒调整尺度和地面接触。

骨骼模型与动作使用兼容的骨骼结构；已有资源元数据可提供方向和尺度参考，实际加载后核对。AnimationMixer 绑定真实骨骼并按秒级 delta 更新。

普通图片按 Three.js TextureLoader 接入对应材质，配置透明、色彩空间与用途；音视频按实际配置加载，并处理浏览器交互限制。序列帧按实际格式解析清单、图集与帧布局，不猜测依赖地址。

必要资源加载成功后才置玩法 ready。移除对象时释放不再共享的材质、贴图、几何和混合器。
