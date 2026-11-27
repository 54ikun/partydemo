# workbuddy / js3d 制作任务与恢复

本宿主资料位于项目 `.workbuddy/`，使用工具返回的 context.recovery、context.workflow、context.engine.entrypoint 和 context.engine.skills_index 定位。按索引 description 选本次所需Skill，其他资料按需读取。

## 版本检查与连接切换

首次接手用 `craft_game_info(name)` 核对目录。进入 Craft 工作流后，每条用户消息使用新的检查 key。同一轮调用支持 `update_request_key` 的业务工具时传这个 key，工具会顺带检查；本轮仅答疑、编辑本地文件或只用轮询等工具时，补一次只读 `craft_update_check`（request_key=本轮 key，已有工程传 name）。制作时，业务回执的 update_notice 或显式检查返回 update_available=true 且 automatic_update_enabled=true，就用同一 key 调用 `craft_update`（mode=auto，已有工程传 name）。纯查看只检查，未发现更新直接继续。同一目标版本待重连时只提示一次。

新版安装后，当前 MCP 进程继续使用原版本；在下次启动或用户重连后加载新版，不主动重载或结束工作。重连前完成后台任务、记录进度并 release。重连后用当前聊天的 craft_game_info 核对实际 version、build_id、active_verified 和 host/workspace/platform；安装回执或独立探测不能代替核验。只对明确未开始的 prepare 复用 request_key，不重放结果不明的操作。

## 准备与同步

MCP workspace 是游戏父目录，工程为 <workspace>/<name>，不随宿主当前目录变化。需要改父目录时设置 CLIENT_WORKSPACE_ROOT 或 craft-mcp --workspace，重连后核对查询结果；准备完成后使用返回的 project。

纯查看用 craft_game_info(name) 查询并读取当前文件，不修改进度、不导出或构建。新建使用 craft_game_prepare(name,engine,mode:"create",request_key)，已有工程使用 mode:"resume" 并保留 name/engine。create安装依赖；resume只接管工程并同步兼容上下文，不重播模板、不安装依赖、不构建。

轮询prepare成功，核对context_sync与context_binding，保存work_id/context_revision。重新读取本次入口、恢复说明与技能索引；同一work和revision已经提供并读过的正文可复用。当前MCP会话已有active work沿用work_id；新会话重新prepare。同work_id的prepare只验证当前结果，重试保留原mode、engine和request_key。制作工具按schema传work_id，context_revision用于核对本次绑定。遇到CRAFT_PROJECT_IN_USE等待原work释放，不绕过占用写文件。

确认当前连接后，prepare 按项目原引擎核对各已绑定宿主，更新变化的官方 Skill，并撤下已退役的条目。完成后重新读取本宿主的正文和技能索引。活动工作继续使用原 work_id/context_revision。版本冲突或同步失败时按回执处理，宿主仍缓存旧列表时刷新或新开会话。

## 用户资料与交接

读取项目AGENTS.md的用户区域、存在的.craft/user-rules.md、SPEC/PROGRESS.md和相关源码，以实际文件核对进度。官方文件按清单管理，修改过的副本先备份；用户源码、规则、进度和相邻文件保留。同名用户Skill不覆盖，出现preserved_user_file或冲突时按回执定位入口。

完成开发、验收或遇阻后，在SPEC/PROGRESS.md记录玩法/操作、完成与待办、关键文件、验收任务和下一步；该文件仅在缺失时由prepare初始化。按workflow.md检查与交付；完成或暂停前等后台任务结束或取消清理，再craft_game_release(name,work_id)。释放不关闭MCP、不停止已有预览、不表示游戏已发布。

同次准备重试复用request_key；已结束或中断后开始新制作任务使用新key。新会话从项目恢复入口接续本工程。

打开可信的本地项目时，若 WorkBuddy 提示选择打开方式，由用户选择“正常打开”以加载项目配置。原生 Skill 未发现时，先核对打开方式、实际工作目录和当前宿主的技能目录；可显式读取本地索引继续恢复，但须如实说明原生发现尚未确认，不改宿主信任设置。
