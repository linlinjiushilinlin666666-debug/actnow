# Agent 立绘抠图净化 v2 报告（2027-01-02）

对象：doubao / workbuddy / muse-1 / muse-2 四张 Q 版全身立绘。基线为仓库 `assets/office/agents/*.png`（此前已做主体抠图，本轮做边缘净化终检）。

## 清理方法

1. Alpha 收缩净化：`alpha = clip((alpha-0.06)/0.88, 0, 1)`，清掉低 alpha 脏点、收紧半透明边缘。
2. 去除 <50px 孤立 alpha 组件（残留背景点）。
3. 边缘颜色去污染（decontamination）：半透明像素按白底反解前景色 `F=(I-(1-a)*255)/a`，消除白边/灰边。
4. RGB 轻锐化 USM（radius 1.4 / percent 70 / threshold 2），alpha 通道不动。
5. 完整保留：豆包侧马尾+怀里小玩偶、WorkBuddy 女仆头饰+鲸鱼鳍/尾巴、Muse 羊驼耳朵、Muse-2 右上绿色「2」徽标。

## 结果（解码后）

| 角色 | 尺寸/模式 | 文件大小 | alpha bbox (x0,y0,x1,y1) | 人物高/宽占比 | 半透明像素 | sha256 |
|---|---|---|---|---|---|---|
| doubao | 1024×1024 RGBA | 668166 B | [243, 94, 780, 890] | 77.8% / 52.5% | 1.62% | `3bfb500b3be55fafa8cd3175bc1708ead4f3722467b7d594167d97edf8fe39e6` |
| workbuddy | 1024×1024 RGBA | 657212 B | [247, 94, 775, 890] | 77.8% / 51.7% | 1.21% | `6598d661e25876114ee45e94ef4a76ebcedfdd4e35b81cfcc0a6fc25c63abe5d` |
| muse-1 | 1024×1024 RGBA | 561182 B | [286, 94, 735, 890] | 77.8% / 43.9% | 1.01% | `c9e2da8a1761a933d8c863bedf682fbbf051e016375f5e19b7b18e5ff6791aa7` |
| muse-2 | 1024×1024 RGBA | 567561 B | [286, 94, 762, 890] | 77.8% / 46.6% | 0.99% | `17c1e88d7e813cdafa80fb78458f16ccc1df4e6f79f9a1e0748deb13acb570bb` |

- 四张统一 1024×1024、8bit RGBA、单张 ≤800KB；人物高约 77.8%、顶部留白约 9.2%、脚底留白约 13.0%、水平居中，与现版一致。
- 现有 3D Sprite 参数无需改：`SPRITE_SCALE=2.544 / SPRITE_BASE_Y=0.942 / 锚点 y≈1.98` 保持不变。
- 清理前后：半透明边缘像素占比 doubao 2.48%→1.62%、workbuddy 1.86%→1.21%、muse-1 1.51%→1.01%、muse-2 1.49%→0.99%；bbox 基本不变（±1px）。

## 交付路径

- 干净 PNG（本地）：`~/workspace/office-agents-clean/<name>.png`
- base64 文本（入库）：`docs/office-agent-visuals/agents-clean-b64/<name>.png.b64.txt`（100 字符换行，解码 sha256 与上表一致，旧 `agents-png-b64/` 保留不覆盖）
- 预览截图（本地）：`~/workspace/office-agents-clean/preview-dark.png` / `preview-gray.png` / `preview-white.png`（上排全身、下排头部放大；深底/灰底/白底均无白边、毛边、光晕、方框底）
- WorkBuddy 集成：解码 base64 覆盖 `assets/office/agents/<name>.png` 即可，Sprite 参数不变。
