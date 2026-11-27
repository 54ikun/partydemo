---
name: craft-game-maker
description: Make or modify local Craft 2D/Phaser and 3D/Three.js games in AI IDEs, including upload, cloud version updates, gameplay checks and preview.
---

# Craft 本地游戏制作

制作任务的准备、同步与释放见 `context.recovery`（项目宿主目录的 `recovery.md`）。按用户需求开发；读取当前引擎入口与技能索引，按 description 选择需要的 Skill。保留模板依赖、runtime、Vite、预览接线与配置结构；资源及可调参数由实际业务读取，按引擎资料加载。

上传、更新云端版本或发布时，恢复工程后读取 `context.engine.directory` 下的 `knowledge/Publishing.md`。纯上传使用 `craft_game_check(purpose="upload")`，下面的玩法探针、看图和本地预览适用于玩法验收。

## 账号与后台任务

使用平台能力前查询 `craft_auth_status`。已登录直接继续；普通安装未登录时调用 `craft_auth_open` 并展示其 `user_message`，由用户在返回的本机页面登录；`auth_mode:token` 在宿主凭证设置或连接器表单更新后重连。凭据由用户填写，不读取凭据文件、不代填表单、不要求将 Token 发到聊天或写进项目；链接不带 Token。网络错误按诊断处理，不要求重新登录。

异步调用返回 task_id 后，用 `craft_task_status` 轮询至完成。需要取消时调用 `craft_task_cancel(task_id,work_id)` 并等待清理；远端任务是否取消以回执为准。记录任务身份和失败原因，按原请求恢复。开发、接线、检查与修复推进到交付或明确受阻，需用户登录或用户取消时说明当前状态。

## 玩法观测

验收前显式安装 `globalThis.__GAME_PROBE__.snapshot()`，已有探针保留并扩展。快照的 engine 为当前引擎，game 从实际玩法状态读取；ready 仅在必要资源加载成功且场景已渲染后成立，frameCount 随真实完成的渲染帧递增。Phaser 结合 POST_RENDER、markPreviewReady 和活跃的 PlayScene，Three.js 结合实际 render 帧与资源加载，协作现有预览生命周期。

检查通过真实输入触发玩法。Canvas 用坐标，DOM 用 target；`qa:` 只路由到玩家使用的同一操作处理函数。探针与测试入口不直接修改分数、强行结算或伪造就绪及帧数。

## 检查与看图

调用 `craft_game_check`，传入 name、work_id、brief 和依次为 loop、settlement、restart 的三步。每步提供 action、expected、assertions；action 为 click/press/drag/wait，按工具 schema 填写目标、按键或坐标，ms 最多30000。断言读取真实 `game.*` 字段，使用 eq/gte；阶段含义与实际玩法对应。

工具执行配置导出和构建。构建后，`craft_game_check` 检查冻结的源码和 dist，结果见 `security`。安全检查失败时跳过浏览器采集。任务完成后，用 `craft_game_review(task_id,work_id)` 查看已采集的初始、主循环、结算、重开截图。按当前引擎的 visual-qa 检查画面与反馈，记录发现的问题和未验证项。交付验证通过的本地预览前，修复相关问题并重验。

## 本地预览与交接

玩法检查与看图通过后调用 `craft_game_deliver(task_id,work_id,visual_passed:true,visual_notes)`，填写实际观察。Craft 自动启动独立预览进程，就绪后返回 URL、snapshot 和 expires_at。确认 running=true 且 snapshot 对应此次交付，打开返回 URL 验证后交付链接、玩法及操作键，并说明预览在启动一小时后失效。

预览到期或失效时查看 preview.logs，重新调用 craft_game_deliver 并核对快照；用 `craft_preview_stop(name,work_id)` 停止。源码或构建变化后重新检查、交付。源码 index.html 不是验收预览入口。

本地交付结束按 recovery.md 记录进度并 release；私有上传以草稿回执为准，公开发布以 Craft 网页的审核结果为准。

目录校验不是同 UID 的 OS 沙箱；不读取宿主私有状态或修改安装包。
