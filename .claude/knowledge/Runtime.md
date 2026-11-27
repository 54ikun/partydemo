# Three.js 渲染与预览生命周期

模板先建立 UI 根，再 connectPreview(canvas, { uiRoot, renderForCapture })。保留每次真实 renderer.render 后的 preview.afterRender；首次可展示帧后调用 markReady。加载额外资源后，玩法验收探针仍需独立判断资源与场景是否就绪。

ResizeObserver 读取有效容器宽高，同步 renderer.setSize、camera.aspect/updateProjectionMatrix 和 UI stage。不要对零尺寸容器提交新相机参数；限制合理 DPR，并根据实际场景与设备测量调整。

主循环从真实时间差推进逻辑。暂停、结算与重开是实际玩法状态，不能仅隐藏 UI。销毁时停止 RAF、移除输入与观察器，dispose 几何、材质、纹理、混合器和预览桥，避免热更新或重开叠加循环。

具体 API 以项目 runtime/lightgame/1.1.0/platform/platform.d.mts、tools/assets.d.mts、tools/glb.d.mts 为准；仅需排错时读对应实现。配置解析使用项目 scripts/skill-modules/export-config 的插件，保留 vite.config.ts 中 gameConfig() 与 lightgame()。
