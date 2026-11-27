# 移动 Web 生命周期与运行中断

实现或排查暂停、后台恢复、重入、资源失败及适用的 WebGL 中断时读取。Three.js 游戏的循环、输入和资源由当前 owner 管理，优先复用现有 dispose；不新增统一恢复 SDK 或第二套全局状态机。

## 暂停、恢复与时间

- 页面隐藏、业务暂停和宿主覆盖分别核对。对已有可观察路径，沿当前 owner 释放输入、调整计时和音频；恢复时沿已有循环机制重建时间基准，避免一次补算整个后台间隔或堆积更新。
- 沿游戏已有时间步推进移动和动画；联机、离线收益等有意推进时间的玩法遵循原约定，不一律停止或清零全部状态，不照搬外部平台的固定 delta 上限。
- `blur` 不等于页面隐藏；宿主仅用 CSS 隐藏 iframe 不保证触发其 `visibilitychange`。没有活跃通知时记录宿主缺口，不编造回调或宣称跨层自动暂停已经实现。
- 音频启动、静音与恢复职责见 `${CRAFT_CONTEXT_DIR}/skills/mobile-adaptation/references/web-audio.md`，不在此另接音频系统。

## 重入、清理与中断

- 重开、切场景、重入和销毁时核对 RAF、定时器、监听、音轨与资源引用，避免多个循环、BGM 叠播或持续增长。使用已有输入显隐/取消及 dispose，清理属于当前 owner 的资源，不误停其它业务。
- 慢加载、失败、重试或替代路径复用 [startup-diagnosis.md](startup-diagnosis.md) 的阶段定位和错误记录；不每帧重试，不用短固定超时武断判失败。
- WebGL 项目核对运行中 context 丢失后的引擎恢复、资源与业务状态；无法安全恢复时提供可读提示和可控重试，不只隐藏错误或无限重建 renderer。
- 仅对已使用且平台允许的设备能力，核对拒绝、不支持、暂时中断及替代操作。授权成功不等于硬件一定可用，授权不阻塞首帧；普通游戏不因此新增摄像头、麦克风、倾斜或震动。
- 保留 `${CRAFT_CONTEXT_DIR}/knowledge/Runtime.md` 的预览、截图及 `markReady` 时序，不把 ready 延后到全部业务或异步服务完成。

验收统一在 `${CRAFT_CONTEXT_DIR}/skills/mobile-adaptation/references/verification.md` 选择相关场景；缺少宿主通知或测试环境时保留未验证范围。
