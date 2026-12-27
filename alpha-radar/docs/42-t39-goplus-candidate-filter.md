# T39 GoPlus 候选污染修复（只查 token 事件）

- 日期: 2026-12-27
- 状态: PASS（代码+单测；真库复跑待主管）。暂停等验收。
- Git Commit: 待下一任务回填（本轮提交号见回报）

## Bug

listRecentContractEvents 此前只按 contract_address 非空 +
chain=bnb 取候选，把 liquidity（LP pair/pool）与 ido
（销售/烟测合约）也按 token 检测。T36 真库批次中 event47
（liquidity V2 pair）creator=1.0 触发 creator_holds_gt_10pct，
是 pair 被误当 token 的污染 warning，非真实代币集中度。

## 修复

- memory repository：contract_address 非空 + chain=bnb
  （缺 chain 兼容已有）+ event_type ∈ (token_create, migration)。
- postgrest repository：chain=eq.bnb 保持，新增
  event_type=in.(token_create,migration)，select 补 event_type。
- liquidity/ido/listing 等一律不查；显式 --address 路径不变。

## 测试

新增 2 条：memory 只选 token_create/migration、排除
liquidity/ido/listing 与异链，security-check 候选回归只触
2 个 token 事件；postgrest mock fetch 断言 query 含
event_type=in.(token_create,migration) 与 chain=eq.bnb。
