<!-- craft-mcp:project:start -->
## Craft 项目恢复

Craft 工程名：`pummel-party-3d`；引擎：`js3d`。

本项目为各宿主分别维护上下文。Codex 读取 `.agents/AGENTS.md`，WorkBuddy 读取 `.workbuddy/AGENTS.md`，CodeBuddy 读取 `.codebuddy/AGENTS.md`，Cursor 读取 `.cursor/AGENTS.md`，Claude Code 读取 `.claude/AGENTS.md`，DSH 读取 `.dsh/AGENTS.md`，ZCode 读取 `.zcode/AGENTS.md`，Kimi Code 读取 `.kimi-code/AGENTS.md`，TRAE 读取 `.trae/AGENTS.md`，Qoder CN 读取 `.qoder-cn/AGENTS.md`，Qoder 读取 `.qoder/AGENTS.md`，文心快码 读取 `.comate/AGENTS.md`，OpenCode 读取 `.opencode/AGENTS.md`，Qwen Code 读取 `.qwen/AGENTS.md`；按所用宿主显式读取对应目录的 `workflow.md`、`recovery.md`、`knowledge/` 和 `skills/`。若当前宿主目录尚未提供，先完成下述 prepare 流程，不借用其他宿主的调优正文。

宿主可能兼容扫描其他目录；执行任务使用自身目录中的 Skill 正文，避免同名技能取到另一宿主的调优版本。

首次接手或切换 Agent 时，先通过当前宿主实际提供的工具发现能力查找 Craft 工具；工具可能延迟暴露或带命名空间前缀，不能因裸工具名不存在、resources 为空就判断未安装。项目文件和 Skill 可用也不代表 MCP 已连接。

先读取已有的 `.craft/project-install.json`。若宿主暴露多组 Craft 工具，用各服务的只读 `craft_game_info` 核对工作区是当前项目父目录、平台和渠道符合清单，再按项目名核对绝对路径与引擎。记录唯一匹配的工具命名空间和 server_id；后续制作、上传、检查更新和重连核验沿用该服务。多个服务都匹配时请用户选定，缺少匹配时按项目接入指引处理。 实际程序低于 minimum_mcp_version 时先处理版本要求。

若没有可用的 Craft 连接，读取 `.craft/project-install.json`，确认 package_name、minimum_mcp_version、registry、channel、platform 和 engine。使用当前宿主终端执行下面的项目接入检查，将占位值替换为文件中的值及当前游戏绝对目录，并按终端规则引用参数：

```text
npx -y --registry "<registry>" "@craft_eco/craft-mcp@<minimum_mcp_version>" project-setup --project "<当前游戏绝对目录>" --ide <当前宿主>
```

TRAE 和国际版 Qoder IDE 的接入命令需加 `--host-config "<宿主 MCP 设置界面打开的配置文件绝对路径>"`；不要猜测配置路径。TRAE CN 另加 `--trae-region cn`，国际版使用 global。已有安装检查、更新及恢复沿用相同路径和地区。

检查命令只读。返回 `instance_required` 或 `multiple_installations` 时请用户选定服务，以 `--instance <服务名>` 重新检查。仅返回 `missing_installation` 且用户正在请求继续制作时，在同一命令末尾加 `--install`；非 stable 渠道新装须由用户明确选择命名实例。所选包必须满足项目最低 MCP 版本；随后按已有更新策略检查渠道。安装包尚未发布或网络/终端权限不可用时报告准确原因；用户提供本地候选包时可用该包的同一 CLI，不降低项目版本。

已有配置被禁用、范围不匹配、旧版或连接失败时按检查结果修复，不当作缺失重复安装，不自行启用用户禁用的服务或覆盖其他工作区/平台。`--workspace` 必须是当前游戏父目录，不跟随默认目录。旧项目缺少安装信息时，先使用已连接且目录/平台明确的 Craft 完成 resume 以补齐；无可靠来源则询问缺失的平台/版本信息，不猜默认环境。

安装回执和 doctor 只证明配置及独立探测。等待宿主实际加载 Craft；需要时提示重连或重启，只有宿主提示信任/登录时由用户处理。连接后必须由当前会话调用 `craft_game_info`，核对实际 version/build_id、host、workspace、platform、project 和原引擎，标准安装确认 active_verified 后再 prepare(resume)。不要使用另一个终端探测代替当前会话验收，不重建已有工程。纯查看不安装或更新，打开文件夹本身不触发安装。

进入 Craft 工作流后，每条用户消息使用新的检查 key。同一轮调用支持 `update_request_key` 的业务工具时传这个 key，工具会顺带检查；本轮仅答疑、编辑本地文件或只用轮询等工具时，补一次只读 `craft_update_check`（request_key=本轮 key，已有工程传 name）。制作时，业务回执的 update_notice 或显式检查返回 update_available=true 且 automatic_update_enabled=true，就用同一 key 调用 `craft_update`（mode=auto，已有工程传 name）。纯查看只检查，未发现更新直接继续。同一目标版本待重连时只提示一次。

首次接手时调用 `craft_game_info` 核对 project 和 workspace，MCP 的 workspace 必须是当前游戏父目录。

当前连接已成功 prepare 且尚未 release 时复用本 work_id/context_revision，不得复用旧会话 work_id。尚待重连或不兼容时按回执处理。尚无有效 work 且确认可继续后调用 craft_game_prepare，传 mode=resume、name 和同一 request_key，轮询成功后保存 work_id/context_revision，重新读取本地入口和技能索引。prepare 也会执行更新检查；重试复用 request_key，当前 work 内保持原版本。

新版安装后在下次 MCP 启动或用户重连时加载，当前进程继续原版；不主动重载或结束已有工作。重连后核对实际版本、build_id、active_verified 与宿主范围，再恢复当前项目。

待重连时按 connection_handoff 提示用户；先完成后台任务、保存进度并 release，再重连 Craft。只有宿主实际提示信任时才由用户确认。只重试明确未开始的 prepare，不重放结果不明的操作。

读取 `SPEC/PROGRESS.md`、相关设计和源码；存在 `.craft/user-rules.md` 时一并读取。用户规则放在该文件或本文件管理段之外。官方正文由清单管理，更新前保留修改备份；游戏代码和用户进度保留。

纯查看无需 prepare，查询不改任何项目文件。制作期间沿用 work_id；结束或暂停后等待后台任务结束、记录进度并 craft_game_release。`.craft/context-lock.json` 只记录各宿主版本与校验状态，不作为正文目录。


上传游戏、更新云端版本或发布时，使用 Craft MCP。纯上传用 `craft_game_check` 的 `purpose="upload"` 构建并冻结源码和 dist，安全检查通过后用 `craft_game_upload` 上传。更新原项目时先用 `craft_game_upload_status({name})` 核对云端绑定，上传传 `expected_appid`。收到 `draft_ready` 后报告版本、appid 和项目链接，由用户进入项目页提审。遇到阻塞时报告工具名和原始错误，改用 Computer Use、GM 或网页编辑器上传须另获用户同意。
<!-- craft-mcp:project:end -->
