# T23 探针偶发超时有限重试（docs/24 缺口13）

- 日期: 2026-12-27
- 状态: PASS（重试+单测+真实干跑通过）。暂停等验收，不开别的任务。
- Git Commit: 47d0b52（主管已核对，T23 验收通过）

## 背景

T18 真库联调 opBNB 首次 eth_chainId 8s 超时如实记 down，偶发超时后置加重试。
本轮只做有限重试，不掩盖失败。

## 实现（仅 src/chain.js）

- probeHttps 主流程三步（eth_chainId/eth_blockNumber/latest block）经
  rpcCallMain：仅 timeout、HTTP 429、RPC 限流 code -32005 重试 1 次；
  wrong_chain/bad_shape/http_500/其他 rpc_error 不重试。
- 退避默认 400ms，可注入 retryBackoffMs/sleep（测试不真等）。
- 结果新增 attempts/retries 证据字段；ok/degraded/blocked 判定与错误归类不变。
- finalized/getLogs 非关键路径不重试，保持现有 degraded 口径。
- 重试仍失败照常 blocked（health down），errorKind 保留（如 timeout）。
- 不改 DDL、不接新依赖、不碰发送。

## 测试

- 新增 chain.test.mjs 4 条：timeout→重试成功 ok（retries=1，attempts=4 含三步）；
  429→重试成功；两次 timeout→blocked errorKind=timeout attempts=2；
  http_500/wrong_chain 不重试 attempts=1。
- 全量单测与 CHECK 结果见回报。

## 真实干跑（2026-12-27 云主机 testnet-probe 默认端点）

- BSC Testnet ok：chainId 97，head 150919131，块龄 0s，finalizedLag 1，
  getLogs ok，attempts=3 retries=0。
- opBNB Testnet ok：chainId 5611，head 238261942，块龄 0s，finalizedLag 71，
  getLogs ok，attempts=3 retries=0。
- 本轮无偶发超时触发重试；重试路径由单测覆盖，真实失败仍照常 down 不掩盖。
