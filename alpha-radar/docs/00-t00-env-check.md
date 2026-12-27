# T00 开发环境检查报告（2026-12-27 实测）

Task ID: T00
Task Name: 开发环境检查
任务目标: 核实运行环境/依赖/BNB RPC/GitHub/WSS/缺配置，给证据，暂停等验收不进 T01
依赖任务: 无（已有 alpha-radar 第一阶段文件，不覆盖）
实施内容: 实测 8 项，新增本报告
修改文件: alpha-radar/docs/00-t00-env-check.md（仅新增）
测试用例: 版本命令、RPC eth_chainId/eth_blockNumber、GitHub rate_limit、WSS 连接
实际执行命令: uname/pwd/python3 --version/node --version/docker/psql/curl RPC/curl rate_limit/node WebSocket
预期结果: 明确可用/不可用与延迟
实际结果: 见下
证据: 原始输出摘要如下
Git Commit: 待推 main 后回填
状态: PASS（环境可开发；Docker/PG 本地无，WSS 常驻需常驻主机，标条件）

## 1 环境
Linux Ubuntu 24.04.5 LTS x86_64, 沙箱 VM, /home/hatch, 4 CPU, 内存约 8GB
## 2/3 依赖
Python 3.12.3 pip 24.0; Node v24.22.1 npm 10.9.4; git 2.43.0
Docker: command not found; psql: not found; redis-cli: not found（本地无，PG 用 Supabase 云端、Redis 延后）
## 4 BNB RPC
bsc-dataseed.binance.org eth_chainId=0x38 (56) 0.870s; eth_blockNumber=0x87300c8 0.699s
## 5 GitHub API
api.github.com/rate_limit core limit60 remaining46 used14（未鉴权）
## 6 WSS
wss://bsc-rpc.publicnode.com OPEN, eth_chainId 0x38 返回。沙箱可连通测试，但常驻监听需常驻主机（CF Pages/Actions 不能常驻），未部署。
## 7 缺配置 .env.example 已有
DATABASE_URL/SUPABASE_*/BNB_RPC_WSS/HTTPS/GITHUB_TOKEN/GOPLUS/DASHSCOPE/TELEGRAM_*/WXPUSHER/N8N/REDIS（无真实值，待主管填 Secret 与选 RPC 服务商）
## 8 失败项
Docker/PG/Redis 本地缺失；本地无 .git 靠 GitHub 连接器推送。

## 双 Muse 分工方案（只方案）
Muse A（本侧）: 链上 WSS/官方 API/GitHub 采集与归并评分代码；Muse B（liu qi 侧）: 社区源/X/TG 线索与人工验证复核。交接靠 Supabase raw_items/event_keys 强键去重、source_health 共享健康与延迟字段、S/A 推送单通道防重复。前提: 同一 Supabase、统一状态机与证据等级、密钥各自 Secret 不共享明文。
