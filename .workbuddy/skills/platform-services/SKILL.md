---
name: platform-services
description: 用户要求排行榜、排名、存档、保存进度、跨设备同步或多人联机时使用，按引擎入口的平台能力规则选择并接入 Craft 服务。只安装本次所需模块，身份为云服务依赖。
---

# 平台云服务与多人联机

用户按自然语言需求选择能力，也可明确要求使用本技能。云存储指玩家游戏进度存档，不是通用文件上传。先检查现有模块与运行时，不混用新旧服务，不因增加一项能力改动其他玩法。

| 本次需求 | 读取 | 安装模块 |
| --- | --- | --- |
| 云存储、跨设备进度 | [云接线](references/cloud-integration.md) 的 save 部分、项目内 save.d.mts | save |
| 云排名、成绩榜 | [云接线](references/cloud-integration.md) 的 leaderboard 部分及 [榜单接线](references/leaderboard_playbook.md) | leaderboard |
| 多人房间与对局同步 | [联机接入](references/multiplayer.md)，再按步骤读取声明、客户端与 DS 协议 | multiplayer |

在工程目录执行，仅把模块名换成本次所需项：

~~~sh
node "${CRAFT_SKILL_DIR}/scripts/install.mjs" --project "${CRAFT_PROJECT_DIR}" --modules save
~~~

save 与 leaderboard 各自附带身份依赖，不自动带上另一能力；multiplayer 仅安装 ds/ 骨架，客户端与玩法仍须按协议接线。确实需要多项时可用逗号组合。实现装入工程 src/skill-modules/platform-services/ 或 ds/，不直接 import Skill，不改 runtime/。

安装器保留已有 ds/；云模块重装会更新已安装模块，内容不同时先生成 .previous，必须合并项目改动并构建后再删除备份；未合并备份会阻止再次覆盖。安装成功不等于接入完成。

预览 ready 不等待云读档或建房。身份、存档、排行共用同一服务；联机与云功能并存时合并身份接收逻辑，不能各自监听同一份初始化消息。不要输出身份凭据。

本地无平台身份时仅验证降级；云写入 source=local 不算云成功。云存储、云排名需在发布后的 Craft 游戏中验证，联机需同一固定版本的两个真实身份；缺环境写未验证，不用模拟玩家或本机数据冒充通过。
继续沿用 MCP 玩法验收、截图、上传和发布协议；本技能不提供新 MCP 工具，不自动上传、提审或变更账号。专项结果记录在 SPEC/PROGRESS.md，未调用能力不预读对应资料。
