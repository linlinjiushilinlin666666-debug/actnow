# T38 X 源抗波动（缺口14：镜像回退）

- 日期: 2026-12-27
- 状态: PASS（主管验收通过；无稳定第二镜像，生产默认仍
  仅 xcopy.uk 不启用）。
- Git Commit: 54605ed（主管已核对，T38 验收通过）

## 候选镜像本机实测（2026-12-27，binance 账号）

| 镜像 | 路径 | HTTP | 条目 | 延迟 |
|---|---|---|---|---|
| xcopy.uk | /binance/rss | 200 | 0（空，本轮波动） | 929ms |
| xcancel.com | /binance/rss | 451 | 0 | 1217ms |
| nitter.poast.org | /binance/rss | 超时 | 0 | 15000ms |
| nitter.privacyredirect.com | /binance/rss | 403 | 0 | 1250ms |
| rsshub.app | /twitter/user/binance | 404 | 0 | 1792ms |
| rsshub.app | /binance/rss | 连接终止 | 0 | 478ms |

结论：本轮无稳定可用第二镜像，不推任何候选上生产默认；
xcopy.uk 本轮 200 但 0 条目（既有间歇空返回），按 degraded
如实记录，绝不写成无新闻。

## 实现

- env X_RSS_BASES 逗号分隔 https 镜像基址，默认仅
  https://xcopy.uk，现有行为不变。
- 按账号顺序回退：镜像 HTTP 错/超时/0 条目（x_no_items）
  换下一个；全部失败该账号记 error，17 账号全失败 BLOCKED。
- payload.mirror 记录实际镜像 host；contentHash 排除
  mirror（投递元数据非内容），同 status 跨镜像 external_id
  handle/statusId 不变、duplicate_raw 去重。
- collect 结果带 mirrorOk（每镜像成功账号数）；health 无
  detail 列，degraded/blocked 时 mirrorOk 摘要附 error 文本，
  ok 行 error 保持 null。
- 测试：首镜像 502/空→次镜像成功、全部失败 BLOCKED、
  跨镜像幂等、默认仅 xcopy。
