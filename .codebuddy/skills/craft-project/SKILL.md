---
name: craft-project
description: 恢复、修改、验收或预览当前 Craft 3D / Three.js 游戏 pummel-party-3d，通过 Craft MCP 上传游戏、更新云端版本或发布游戏。Resume or upload this existing Craft game.
---

<!-- craft-mcp:project:start -->
# 继续当前 Craft 游戏

首次接手先读根 AGENTS.md 的接入流程，确认当前宿主及项目安装信息；缺失 Craft MCP 时先检查、按需安装并核验当前会话连接，再调用下面的工具。不要因延迟工具尚未发现而误判未安装。

本入口适用于 codebuddy，project-setup 使用 `--ide codebuddy`；当前 Agent 不属于该宿主时按根路由读取自身入口。

1. 读取项目根 `AGENTS.md`，确认工程 `pummel-party-3d` 和引擎 `js3d`。先读取已有的 `.craft/project-install.json`。若宿主暴露多组 Craft 工具，用各服务的只读 `craft_game_info` 核对工作区是当前项目父目录、平台和渠道符合清单，再按项目名核对绝对路径与引擎。记录唯一匹配的工具命名空间和 server_id；后续制作、上传、检查更新和重连核验沿用该服务。多个服务都匹配时请用户选定，缺少匹配时按项目接入指引处理。
进入 Craft 工作流后，每条用户消息使用新的检查 key。同一轮调用支持 `update_request_key` 的业务工具时传这个 key，工具会顺带检查；本轮仅答疑、编辑本地文件或只用轮询等工具时，补一次只读 `craft_update_check`（request_key=本轮 key，已有工程传 name）。制作时，业务回执的 update_notice 或显式检查返回 update_available=true 且 automatic_update_enabled=true，就用同一 key 调用 `craft_update`（mode=auto，已有工程传 name）。纯查看只检查，未发现更新直接继续。同一目标版本待重连时只提示一次。

2. 当前连接仍持有本工程有效 work 时沿用 work_id/context_revision。新会话先调用只读 `craft_game_info` 核对项目和工作区。核对实际版本后，尚无有效 work 且可继续时调用 `craft_game_prepare`（mode=resume，同一 request_key）。轮询完成并保留 work_id/context_revision，重新读取本 Skill 相邻的 [引擎入口](../../AGENTS.md)、[恢复说明](../../recovery.md)、[工作流](../../workflow.md) 和 [技能索引](../index.json)，按任务读取当前宿主 skills/ 下的正文。
   新版安装后等待下次 MCP 启动或用户重连。确认实际 version、build_id、active_verified 后，prepare(resume) 按游戏原引擎更新各已绑定宿主有变化的官方 Skill。完成后重新读取本宿主的索引和正文。
   不主动重载或中断工作；按 connection_handoff 提示用户，先保存进度并 release。只重试明确未开始的 prepare，不重放结果不明的操作。
3. 上传游戏、更新云端版本或发布时，使用 Craft MCP。纯上传用 `craft_game_check` 的 `purpose="upload"` 构建并冻结源码和 dist，安全检查通过后用 `craft_game_upload` 上传。更新原项目时先用 `craft_game_upload_status({name})` 核对云端绑定，上传传 `expected_appid`。收到 `draft_ready` 后报告版本、appid 和项目链接，由用户进入项目页提审。遇到阻塞时报告工具名和原始错误，改用 Computer Use、GM 或网页编辑器上传须另获用户同意。 按本宿主[上传与发布说明](../../knowledge/Publishing.md)执行。
4. 纯查看只读现有文件，不 prepare。制作工具带 work_id；需要验收玩法或交付本地预览时再看图、启动预览。等待后台任务结束后调用 craft_game_release(name,work_id)。重试准备复用原 request_key，下一轮制作使用新 key；resume 不安装依赖或重建模板。
<!-- craft-mcp:project:end -->
