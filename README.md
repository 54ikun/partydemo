# Craft 3D / Three.js 模板

安装依赖后可运行 `npm run dev`；`npm run build` 包含配置导出、类型检查、Runtime 校验和 Vite 构建。

通过 Craft 创建时，项目根 AGENTS.md 和项目恢复 Skill 由 prepare 生成。完整引擎上下文使用 craft_game_info 返回的绑定路径，开发进度保存在 SPEC/PROGRESS.md。

runtime/lightgame/1.1.0 是本模板的固定运行库。普通游戏开发使用现有声明与接口；修改 Runtime 时必须单独评审、测试并维护完整性清单。
