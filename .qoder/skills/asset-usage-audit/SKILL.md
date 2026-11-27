---
name: asset-usage-audit
description: Craft Qoder IDE（国际版） 项目专用；检查 3D / Three.js 工程资源槽、引用关系、模型与动画负担；资源接线排错或清理分析时使用。
---

# 资源使用检查

```sh
node "${CRAFT_SKILL_DIR}/scripts/scan-assets.mjs" --project "${CRAFT_PROJECT_DIR}" --top 20
```

结果默认保存在 .asset-audit/report.json。源码模式检查资源槽与消费者，产物模式检查本地文件、GLB 纹理与动画体积；远端动态资源和计算引用可能无法判定。

逐项核对实际消费路径，将动态引用与确实未用分开。报告本身不删除资源；只有用户要求清理、且确认引用和恢复方式后才修改。动画比较脚本通过 `--help` 查看输入，使用真实文件，不猜测线上资源路径。

资源体积、静态引用和运行时内存是不同证据。需要完整验证时加载实际场景并结合 performance-audit 与截图检查。只读上下文恢复不执行扫描。
