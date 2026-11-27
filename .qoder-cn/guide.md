# 当前工程：3D / Three.js（engine=js3d）

引擎导航为 `context.engine.entrypoint`。模板入口在 `src/main.ts`，预览适配在 `src/platform.ts`，容器与 DOM UI 在 `src/display/` 和 `src/style.css`；配置在 `configs/`，固定运行时记录在 `game-runtime.json`。按本次修改范围定位相关文件。

渲染与生命周期变更遵循 `context.references.runtime`：保留预览桥、容器 resize、真实渲染通知、资源释放和 Vite 插件。普通玩法修改保留当前 runtime 与完整性清单。

资源接线见 `knowledge/AssetWiring.md`，GLB/glTF、骨骼动作及纹理加载见 `knowledge/ResourceLoading.md`；配置变更使用 export-config。

按 `context.workflow` 安装并验证真实 `globalThis.__GAME_PROBE__.snapshot()`。3D 探针的 `engine` 为 `js3d`，并从实际视口、相机提供 `viewport`、`camera`；通用字段、真实输入检查与交付协议以该工作流为准。
