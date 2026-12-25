#!/usr/bin/env node
// 迁移执行入口：DATABASE_URL（或 SUPABASE_URL+SUPABASE_SERVICE_ROLE_KEY）就位后，
// 按序执行 launchpad/db/migrations/*.sql。连接串只读 env，绝不打印。
// 未配置时如实报阻塞并以退出码 2 结束，不假装已迁移。
// 运行（仓库根目录）：DATABASE_URL=... node launchpad/scripts/migrate.mjs
import { readFile } from "node:fs/promises";
import { planMigrations, MIGRATION_FILES } from "../src/db.js";

const plan = planMigrations(process.env);
if (!plan.ready) {
  console.error("迁移未执行：数据库未配置，缺少 " + plan.blockedBy.join(", "));
  console.error("先在 Supabase 建项目，把连接串填入部署 env（CF secret / 本地 env），不要写进代码或聊天。");
  process.exit(2);
}
if (!process.env.DATABASE_URL) {
  console.error("迁移未执行：当前只支持 DATABASE_URL 直连跑 DDL；SUPABASE_URL 模式请在 Supabase SQL Editor 执行 " + MIGRATION_FILES.join(", "));
  process.exit(2);
}
let pg;
try {
  pg = await import("pg");
} catch {
  console.error("迁移未执行：未安装 pg 驱动。先在仓库根目录 npm i pg 再重跑（本轮不新增依赖）。");
  process.exit(2);
}
const client = new pg.default.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  for (const file of MIGRATION_FILES) {
    const sql = await readFile(new URL("../" + file, import.meta.url), "utf8");
    await client.query(sql);
    console.log("已执行 " + file);
  }
} finally {
  await client.end();
}
console.log("迁移完成");
