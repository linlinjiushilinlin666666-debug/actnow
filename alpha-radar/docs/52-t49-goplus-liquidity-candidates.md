# T49 GoPlus 候选地址提取修复

- 日期: 2026-12-28
- 状态: PASS（代码+单测；真库验收由主管，未做真库写入）。
- Git Commit: 待下一任务回填

问题：security-check.mjs --run 对 event_type=liquidity
直接查 contract_address（交易对/pool），GoPlus 返回
no result，自动复检对流动性事件全部失败。

修复：extractCandidateAddress 对 liquidity 从 title 的
token0/token1 取非基础币地址，排除已知 quote
（WBNB、WETH Base/ETH、USDT/USDC/BUSD/DAI 各链地址）；
两侧都是 quote 时无候选、绝不查 pair 本身。
token_create/migration 保持 contract_address。
listRecentContractEvents 含 liquidity 且 token_create
优先排序（postgrest 拉宽 4 倍后客户端排序截断），
limit 内优先覆盖最近 token_create。取代 T39 的
liquidity 全排除（当时无地址提取，现已可安全纳入）。
