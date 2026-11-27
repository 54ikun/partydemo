---
name: performance-audit
description: Craft Qoder IDE（国际版） 项目专用；对 3D / Three.js 工程做静态性能扫描与热点定位；分析帧循环、资源分配或性能问题时使用。
---

# 静态性能分析

在本次选择的技能目录运行：

```sh
node "${CRAFT_SKILL_DIR}/scripts/scan-perf.mjs" --project "${CRAFT_PROJECT_DIR}" --top 20
node "${CRAFT_SKILL_DIR}/scripts/scan-perf.mjs" --project "${CRAFT_PROJECT_DIR}" --hotspots --top 30
```

普通扫描写入工程 .perf-audit/report.json；热点模式默认只输出结构，指定 `--out <项目内路径>` 才落盘。只读恢复不运行这些命令。

源码模式识别帧回调、传播到热函数的调用与生成路径，排除依赖、Runtime 和构建产物。只有产物时 bundle 模式仅检查可识别的字面量，不能据此推断真实调用频率。

先读 summary 和 findings，再核对实际源码与 confidence。优先检查每帧创建 GPU 资源、临时对象、重复 DOM、阴影和 draw calls；热点只表示结构位置，不是缺陷结论。

按需求决定是否修改。修复后复查同一场景，并通过实际浏览器测量帧时间与内存；静态无命中不证明性能良好。
