# 软键盘与表单

仅在游戏已有表单或用户要求文字输入时读取，不因移动适配新增表单。检查输入法组合输入、提交/取消、键盘遮挡及收起后的布局与命中恢复；输入期间暂停玩法快捷键，沿现有显示链调整，不重建关卡。

[联机大厅](../../platform-services/references/room-lobby.md)禁止房间名输入框、手输房间号、邀请码和数字输码页。

iframe 内不能凭 innerHeight 推断顶层键盘高度，缺少宿主数据时保留未验证范围。实际验证见 [操作检查](../../mobile-adaptation/references/verification.md)。
