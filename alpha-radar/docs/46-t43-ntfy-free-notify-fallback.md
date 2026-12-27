# T43 通知免费平替：ntfy fallback

- 日期: 2026-12-27
- 状态: PASS（主管验收通过，真库真实发送已验收）。
- Git Commit: 19c9ac8（主管已核对，T43 验收通过）

## 背景

主管已实测云端 POST https://ntfy.sh 200，JSON publish
{topic,title,message,priority,tags} 可用，无需注册/付费。
目标：Telegram/WxPusher 无凭证时也能真实送达；不改
notifications channel 约束、不新增 DDL，行 channel 不变，
transport 仅内部。

## 实现

- config CONFIG_SPEC 加 NTFY_TOPIC（optional, secret），
  .env.example 同步可选说明。
- buildNtfyRequest：POST https://ntfy.sh，title
  `Alpha Radar <priority> <title>` 截 120，priority
  S=4/A=3/B=2/C=1，tags ["satellite"]。summarizeRequest
  topic 显示 topic:<redacted>，绝不输出完整 topic。
- execute ntfy：HTTP 2xx 且 json.id 非空才成功；http/
  business/timeout 归类同现有，错误不含 topic。
- createSenders：通道凭证不全且 NTFY_TOPIC 非空 →
  ntfy-fallback，missing 该通道清空，transports 标明
  credential / ntfy-fallback；凭证齐全优先原通道。
  双通道同 fallback 时实例内按 event_id+payload 稳定 key
  去重，同 payload 只发一次、第二次返回 ok（行仍 sent），
  不同 payload 各发。无凭证且无 topic 保持原 BLOCKED。
- notify-dispatch 传 NTFY_TOPIC，dry-run 输出脱敏摘要与
  transports，--run activeChannels 非空即 PASS，smoke
  suppress 不变。

## 测试

新增：buildNtfyRequest/priority/脱敏；双通道 fallback
两行同 payload 只 fetch 一次且两行 sent；不同 payload
再发；有真实 Telegram 凭证优先 telegram 不发 ntfy；
http/缺 id/超时归类且错误不含 topic；无 topic 旧测试
不回归。本地 dry-run（假 topic）transports 双
ntfy-fallback、摘要 topic:<redacted>。真实 topic 不写入
文档/代码。

## 主管真库真实发送验收（2026-12-27）

NTFY_TOPIC 走 ntfy-fallback，notifications id15–22 共 8 条
queued（4 个事件 × telegram/wxpusher）全部 sent，ntfy 实际
只收到 4 条消息（同 payload 去重成功），queued 清空。
（真实 topic 不记录。）
