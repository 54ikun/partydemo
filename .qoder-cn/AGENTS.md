# 3D / Three.js

本上下文用于当前 Craft 本地游戏。Three.js 版本由项目 package.json 固定，玩法、风格与实现方式依据用户需求和当前工程确定。

本宿主上下文位于项目 `.qoder-cn/`。恢复、上下文同步与制作任务租约见 `context.recovery`；制作、探针、验收和本地预览见 `context.workflow`。当前绑定正文已随工具结果读取时无需再开同一文件。

Qoder IDE 与 Qoder CN IDE 共用项目技能发现目录。选择当前连接返回的宿主上下文与技能索引，不使用另一变体的领域脚本。项目中的 .qoder/skills/craft-project-qoder-cn/SKILL.md 是原生发现入口，正文位于 .qoder-cn/；该正文目录不依赖宿主自动扫描。

## 按需资料

- 修改渲染、预览或生命周期：[Runtime](knowledge/Runtime.md)；容器尺寸和输入：[布局与输入](knowledge/Layout.md)。
- 接入资源：[资源接线](knowledge/AssetWiring.md) 与 [模型和纹理加载](knowledge/ResourceLoading.md)。配置变更使用 export-config。
- 排查相机、遮挡、地面接触等问题：[常见问题](knowledge/CodingGuide/Pitfalls.md)。
- 采用用户美术规范、选择 3D 画面与 UI 风格时，按需读 [game-art-style](skills/game-art-style/SKILL.md)。
- 验收使用 visual-qa；性能与资源引用排查分别使用 performance-audit、asset-usage-audit，静态扫描不替代实际运行或看图。
- 用户要求私有上传或公开发布：[发布协议](knowledge/Publishing.md)。

`skills/index.json` 按 description 选择本次适用技能，再读其 entrypoint。`${CRAFT_CONTEXT_DIR}`、`${CRAFT_PROJECT_DIR}`、`${CRAFT_SKILL_DIR}` 分别使用返回的上下文、工程和已选技能绝对路径；执行脚本时显式替换或传入。

## 可选平台能力

仅按用户本次需求或已有能力的相关维护选择 Skill，不在普通生成时预读或安装：

- 分辨率、横竖屏与安全区：[resolution-adaptation](skills/resolution-adaptation/SKILL.md)。
- 手机触屏、摇杆与输入适配：[mobile-adaptation](skills/mobile-adaptation/SKILL.md)。
- 移动端 QA 报告、具体机型故障或回归修复：[mobile-compat-qa](skills/mobile-compat-qa/SKILL.md)。
- 用户要求排行榜、排名、存档、保存进度、跨设备同步或多人联机时，默认使用 Craft 平台对应能力，并加载 [platform-services](skills/platform-services/SKILL.md)，只读取并安装本次所需模块。用户明确要求本地或离线方案时，按其要求实现。平台身份暂不可用时，如实显示状态，本地缓存或降级结果不能作为云功能验收通过。云存储、云排名应在发布后的 Craft 游戏中验证。
