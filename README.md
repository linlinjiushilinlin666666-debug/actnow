# ActNow

个人网站：预测、多空、撸毛情报、教程。先看清，再行动。

## 板块

- **首页**：品牌与四大板块入口
- **预测**：BTC 5 分钟积分局，浏览器端实时拉公开行情（Hyperliquid 为主源，Coinbase/Kraken 备源），开盘后 2 分半顺偏离给方向，偏离 ≥0.12% 才建议押，固定押当日初始分 10%
- **多空**：资金费率、持仓量、溢价等公开指标（Hyperliquid），多空账户比尝试 Binance 公开接口
- **撸毛情报**：Pages Functions（`functions/api/deals.js`）服务端抓取 10 个公开数据源（慢慢买、什么值得买·原创、IT之家、少数派、吾爱破解、V2EX 免费赠送、Epic、Steam、GamerPower、NodeSeek），归一化、去重、价值评分，今日必薅/即将截止/分类筛选/搜索；抓不到的源如实标注，不编造优惠
- **教程**：合约与交易基础问答

## 结构

纯静态站：`index.html` + `styles.css` + `app.js`，无构建步骤，部署到 Cloudflare Pages。
公开站不包含任何私有数据（战绩、余额等只留在私有后台）。

## 声明

信息与模拟工具，非投资建议。积分预测为彩池制，赔付不锁定。

- **内容激励 UGC**：触发扫描生成草稿推送手机、手动发布；草稿可由 Gemini 按发文规则重写（Pages Secret `GEMINI_API_KEY`，无 Key 或校验不合格自动回退模板）
