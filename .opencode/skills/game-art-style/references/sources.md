# 来源与适用范围

本库提炼自用户已有的八种原创 Three.js 小样，不复制其对象清单或布局。参考写法为用户提供的《晴野小岛 · 卡通立体美术提示词》：描述目标效果、给出可迁移工法与条件化参数起点、说明症状和验证依据。

## 已核对的证据

- 八张全景为小样实际渲染；每张风格卡片末尾链接到工程共享的对应小样。图只用于比较轮廓、材料、光色和层次，不作为新项目固定题材，也不提供相机、投影、角度或取景依据。游戏相机完全沿用整体框架。
- 小样的 scenes、lib、app 源文件确认构造、程序纹理与照明机制；其 Three.js 为 r186，原《晴野小岛》说明为 r180，本次 JS3D 模板为 r185.1。
- 图片观察色、材质输入值、照明参数和本次建议默认在单风格指南中区分。季节未公开时明确为本库默认设定。
- 本次改造验证技能引用、框架和制作流程；未据此宣称八种新题材的画面都已试作或所有设备表现都已验证。

## 外部视觉方向

| 风格 | 已有小样采用的视觉参考方向 |
|---|---|
| cartoon | [Inky O](https://www.behance.net/inky_o)、[Denis Spichkin](https://www.artstation.com/denis_sd)：紧凑比例、清楚主形与色面 |
| comic | [Marvel Rivals](https://www.marvelrivals.com/)：结构夸张与分色方向 |
| cyber | [RUINER](https://ruinergame.com/)：工业层级、局部霓虹与主体边缘 |
| cozy | [Summer Afternoon](https://summer-afternoon.vlucendo.com/)：日常比例、连贯树林与大明暗色块；不推断其未公开 shader |
| paper | [Tearaway 官方纸艺](https://www.mediamolecule.com/tearaway-papercraft)：纸张剪、折、卷、插接 |
| horror | [Little Nightmares](https://en.bandainamcoent.eu/little-nightmares/little-nightmares)：角色与建筑的压迫尺度和受限可见性 |
| voxel | [Moments of Happiness](https://moments.epic.net/)：完整主块、少量识别附块与可读动作 |
| lowpoly | [The Aviator](https://tympanus.net/Tutorials/TheAviator/) 及用户既有林地参考：大切面和轻量游戏表现 |

上述链接是出处与视觉方向，不是部署依赖；本轮没有下载这些站点的源码或资产。新任务无需联网通读来源，已有技能文字和按需单张参考图能够独立工作。用户明确给新参考时优先分析该参考。
