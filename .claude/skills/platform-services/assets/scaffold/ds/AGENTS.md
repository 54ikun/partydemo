# 游戏 DS 服务端

ds/main.mjs 导出 rooms，键对应游戏根 projectMultiplayer.json 的 roomType。平台壳提供容量、身份和生命周期，业务负责权威玩法规则。接入方式见本项目上下文 platform-services 技能的 references/SERVER_GUIDE.md。
示例计分需替换为当前玩法；已有工程迁移保留业务逻辑。客户端只提交操作意图，不信任其计分和胜负。声明与 DS 修改后需要新的固定版本才能验证，未真实联调的项如实记录。
