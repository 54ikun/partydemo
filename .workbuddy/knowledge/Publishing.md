# 工程上传与 Craft 网页发布

1. 在当前 Craft 工程使用有效的 `work_id`。新会话先核对 `craft_game_info(name)` 的工程路径和平台，再 `craft_game_prepare(mode="resume")`，等待任务完成后重新读取当前宿主的指引。普通 JS 目录的格式或路径不符合要求时，向用户说明 MCP 报告的缺项，停止上传。
2. 用 `craft_game_upload_status({name})` 核对当前账号、平台和工程的云端绑定。首次上传且 `state=unbound` 时，默认模式会自动建云项目。若返回 `recovery_required`，沿用上次的检查 ID、模式和请求 key 查询原回执。用户要更新原项目时，须有 `state=bound`，并将绑定的 appid 作为 `expected_appid` 传给上传工具。用户指定了 appid 时须与绑定相同。绑定缺失或不符时先说明，不能用首次上传代替。
3. 纯上传调用 `craft_game_check({name,work_id,purpose:"upload"})`，用 `craft_task_status` 等待构建、源码与 dist 快照、安全检查完成。使用该任务的 ID 作为 `check_task_id`。`upload_eligible=true` 时可上传；否则报告 `upload_blockers` 或任务错误。纯上传无需玩法步骤、截图审阅或本地预览。
4. 上传前告知用户，本地源码和 dist 将成为云端当前版本，Web 侧尚未同步到本地的修改不会合并，历史版本可在 Web 回退。执行 `craft_game_upload(name,check_task_id,work_id,upload_mode:"current_project")`，更新原项目时同时传 `expected_appid`。仅当用户明确要求上传为另一个新项目时，使用 `upload_mode:"new_project"` 和唯一 `request_key`；成功后新 appid 将成为此工程的绑定。上传工具会复查冻结快照的安全性。遇到 `UPLOAD_SECURITY_BLOCKED` 或 `UPLOAD_SECURITY_CHECK_FAILED`，报告文件与原因，修复后重新检查。
5. 用 `craft_task_status` 等待上传结束，用 `craft_game_upload_status({name,check_task_id})` 核对该次回执，查询或重试沿用原检查 ID、模式和请求 key。结果不明时先查询，再决定是否重试。收到 `draft_ready` 后报告实际的 `v{version_number}`、appid 和 `project_url`。后台任务完成后释放工作。公开发布由用户在该项目页试玩、填写材料和提审。

用户指定 Craft MCP 时，上传只通过该 MCP 执行。登录按 MCP 的账号提示处理；工具不可用、构建或上传失败时，说明工具名、原始错误及恢复方法。只有用户另行同意替代方案才可改用 Computer Use、GM 控制台或网页编辑器上传。
