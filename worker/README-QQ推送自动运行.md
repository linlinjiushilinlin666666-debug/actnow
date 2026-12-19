# QQ 推送自动运行（Cloudflare Worker Cron 版）

GitHub Actions 的定时任务（schedule）不可靠：经常延迟几十分钟、整轮丢弃，
公开仓库 60 天没活动还会自动暂停。所以自动扫描改放 Cloudflare Worker 的
Cron Trigger，每 15 分钟准时跑，有触发就把完整帖子推到 QQ。

## 一次性部署（约 3 分钟）

1. 打开 Cloudflare 后台 → 左侧 **Workers & Pages** → **Create** → **Create Worker**
   → 名字填 `actnow-push` → **Deploy**（先用默认代码部署一次）。
2. 点 **Edit code**，把编辑器里的代码全部删掉，粘贴本目录
   `push-cron-worker.js` 的全部内容 → 右上角 **Deploy**。
3. 回到这个 Worker → **Settings → Variables and Secrets** → **Add**：
   类型选 **Secret**，名字 `QMSG_KEY`，值填你的 Qmsg Key → **Deploy/Save**。
   （Key 只存在 Cloudflare，不进代码、不进聊天。）
4. **Settings → Triggers → Cron Triggers → Add Cron Trigger**，
   填 `*/15 * * * *` → **Add**。
5. 验证：浏览器打开 Worker 网址（形如 `https://actnow-push.<你的子域>.workers.dev`）
   后面加 `/?test=1`，QQ 收到测试帖即通；加 `/?run=1` 立即跑一轮真实扫描。

## 注意

- Worker 通了之后，去 GitHub 仓库 Actions 页把「ActNow 触发推送扫描」
  workflow **Disable**（点进 workflow → 右上角 … → Disable workflow），
  避免 GitHub 定时哪天突然恢复、两边重复推。
- 去重用 Cache API 记 2 小时冷却，无需建 KV/D1。
- Qmsg 消息不带链接、长数字自动打断（Qmsg 拦截规则），帖子正文可直接复制。
- 免费额度：Worker 免费版每天 10 万次请求，每 15 分钟一轮绰绰有余。
