---
name: craft-create
description: 使用 Craft 新建 2D、3D 游戏或玩法原型，上传已有本地游戏、更新云端版本或发布游戏。Create or upload a Craft game. 当前目录已有 Craft 游戏、需要继续或恢复时使用项目 craft-project Skill 和 AGENTS.md。
---

<!-- craft-mcp:bootstrap:v1 -->
# 使用 Craft 创建或上传游戏

上传已有游戏、更新原云端项目或发布时，先在当前会话发现 Craft MCP 工具，调用 `craft_game_info(name)` 核对当前目录与配置的工作区。有效 Craft 工程按 `craft_game_prepare(mode="resume")` 恢复，读取该宿主引擎目录的 `knowledge/Publishing.md`。纯上传走 `craft_game_check(purpose="upload")` 和 `craft_game_upload`。当前工具未提供该检查模式时，先核对版本并按更新指引重连。普通 JS 工程不支持直接导入，报告工具给出的路径和缺项。用户指定 Craft MCP 时，工具受阻就报告具体错误；改用 Computer Use、GM 控制台或网页编辑器上传须另获用户同意。

进入 Craft 工作流后，每条用户消息使用新的检查 key。同一轮调用支持 `update_request_key` 的业务工具时传这个 key，工具会顺带检查；本轮仅答疑、编辑本地文件或只用轮询等工具时，补一次只读 `craft_update_check`（request_key=本轮 key，已有工程传 name）。制作时，业务回执的 update_notice 或显式检查返回 update_available=true 且 automatic_update_enabled=true，就用同一 key 调用 `craft_update`（mode=auto，已有工程传 name）。纯查看只检查，未发现更新直接继续。同一目标版本待重连时只提示一次。新建或恢复工作时，prepare 的 request_key 使用本轮 key；该操作重试沿用原 request_key。继续已有工作沿用 work_id。新版在下次启动或用户重连后生效。

新版安装后，当前 MCP 进程继续使用原版本；在下次启动或用户重连后加载新版，不主动重载或结束工作。重连前完成后台任务、记录进度并 release。重连后用当前聊天的 craft_game_info 核对实际 version、build_id、active_verified 和 host/workspace/platform；安装回执或独立探测不能代替核验。只对明确未开始的 prepare 复用 request_key，不重放结果不明的操作。 WorkBuddy 重连仍旧时，从 Windows 托盘完整退出再打开；只有宿主实际提示信任时才由用户确认。

1. 当前目录已有 Craft 工程时，先读项目 `AGENTS.md` 并恢复该工程。创建新游戏时，调用 `craft_game_info`，核对服务的 workspace 和平台；游戏将创建在 `<workspace>/<name>`，不自动跟随宿主当前目录。
2. 创建选项只展示 **2D / Phaser**（`js`）和 **3D / Three.js**（`js3d`）。用户已明确选择时直接沿用；尚未明确时结合玩法给出推荐和简短理由，使用宿主可用的提问交互收集选择，不可用时用文字询问。用户让你决定时按需求选择并说明，不重复确认已有选择。选定引擎后，使用英文小写、数字和连字符组成 name，调用 `craft_game_info({"engine":"js"})`（3D 使用 `js3d`）读取对应指南。
3. 调用 `craft_game_prepare({"name":"项目名","engine":"js","mode":"create","request_key":"create-unique-key"})` 并轮询返回的任务至完成。核对 project、engine、context_binding 和 project_context，将 project 作为当前工作目录。读取返回的 `context.workflow`、`context.engine.entrypoint` 和 `context.engine.skills_index`，按索引 description 选择技能，并相对于 context.engine.directory 读取 entrypoint 与相关引用；上下文已放入项目。保存 work_id 和 context_revision，制作工具传入该 work_id；重试准备复用 request_key，不新建重复任务。
4. 遵循当前引擎指南和用户需求完成游戏，将设计与实际开发进度保存在项目 SPEC 文件中，更新 `SPEC/PROGRESS.md`。通过 `craft_game_check`、`craft_game_review` 验收，再按 `craft_game_deliver` 返回命令启动并确认预览。

完成或暂停制作时，等待后台任务结束，记录进度并调用 `craft_game_release(name,work_id)`；无需关闭 MCP。新一轮制作使用新的 request_key，已结束的请求不可复活。

MCP 未连接时，先在当前宿主连接 Craft 服务。新会话从项目 `AGENTS.md` 和 `craft-project` Skill 恢复，资源路径重新通过工具查询。

在 WorkBuddy 打开实际游戏子目录；遇到打开方式提示时，由用户确认可信项目并选择“正常打开”。项目 Skill 位于 `.workbuddy/skills`，新会话通过 `craft-project` 恢复。没有原生加载回执时，不把文件存在或主动读取正文当作自动发现成功。
