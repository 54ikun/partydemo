---
name: export-config
description: Craft Qoder IDE（国际版） 项目专用；导出当前 3D / Three.js 工程的资源与可调参数配置；新增资源槽、修改配置、构建或上传前排查时使用。
---

# 3D / Three.js 配置导出

模板已自带 scripts/skill-modules/export-config，Vite 中 gameConfig() 与 lightgame() 并列。默认值写 configs/*.json，控件元数据写同名 *.controls.json；保持业务普通 JSON import。

在项目目录执行 `node "${CRAFT_SKILL_DIR}/scripts/export-config.mjs"`。MCP 的工程检查也通过 SDK hook 调用本工程已同步版本的本地技能入口；技能与普通 `npm run config:export` 共用项目内导出流程，不查找相邻工程的上下文。

脚本同步 @slot、assets.json 与资源控件，再导出 unified_data_control_config.json，保留已有有效覆盖值。导出后核实资源 slot 有真实消费者，参数修改能改变游戏，必要加载已成功。地址规则见 [AssetUrl](../../knowledge/AssetUrl.md)。

只有配置模块确实缺失或明确升级时，才执行 `node "${CRAFT_SKILL_DIR}/scripts/install.mjs" --project "${CRAFT_PROJECT_DIR}"`；它会覆盖该模块，先检查已有改动。API 以随技能 assets/tooling/*.d.mts 为准。

导出成功不等于玩法或画面通过。继续使用 craft_game_check 与 craft_game_review 验证本次最终状态。
