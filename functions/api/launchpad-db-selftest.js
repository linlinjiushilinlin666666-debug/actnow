// 打新调度 V1 · Supabase REST 受控读写联调（POST /api/launchpad-db-selftest）
// 只做一件事：用固定测试标记插一条 raw_items → findByHash 读回校验字段映射 →
// 按 source+hash 双条件删除该测试行 → 再读确认已清理。不接受任何请求参数，
// 不返回行内容/密钥，限流 5 次/分钟。联调确认后建议主管加 secret 门或删除本端点。
import { resolveRepository } from "../../launchpad/src/supabase-rest.js";
import { createRateLimiter } from "../../launchpad/src/orchestration.js";

const limiter = createRateLimiter({ limit: 5, windowMs: 60 * 1000 });
const TEST_SOURCE = "ms-a-conn-test";
const TEST_HASH = "ms-a-conn-test-20261226-fixed-hash";

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  if (!limiter.allow(ip).allowed) return json({ ok: false, error: "rate_limited" }, 429);
  const wiring = resolveRepository({ env: env || {} });
  if (wiring.wiring !== "postgres") {
    return json({ ok: false, error: wiring.fallbackReason || "db_not_configured", repo: wiring.wiring }, 503);
  }
  const repo = wiring.repo;
  const steps = { inserted: false, duplicateIgnored: false, readBack: false, fieldMapping: false, cleaned: false, goneAfterClean: false };
  try {
    // 先清可能残留的同标记测试行，保证本次插入可辨识。
    await repo.rawItems.removeTestRow(TEST_SOURCE, TEST_HASH);
    const fetchedAt = new Date().toISOString();
    const ins = await repo.rawItems.insert({
      source: TEST_SOURCE, url: null, content: "ms-a supabase rest conn test",
      content_hash: TEST_HASH, fetched_at: fetchedAt,
    });
    steps.inserted = !!(ins && ins.id != null);
    const dup = await repo.rawItems.insert({
      source: TEST_SOURCE, url: null, content: "ms-a supabase rest conn test",
      content_hash: TEST_HASH, fetched_at: fetchedAt,
    });
    steps.duplicateIgnored = dup === null;
    const found = await repo.rawItems.findByHash(TEST_HASH);
    steps.readBack = !!(found && found.id != null);
    steps.fieldMapping = !!(found && found.source === TEST_SOURCE && found.url === null &&
      typeof found.fetched_at === "string" && !("resume_url" in found) && !("token_hash" in found));
    const removed = await repo.rawItems.removeTestRow(TEST_SOURCE, TEST_HASH);
    steps.cleaned = removed >= 1;
    steps.goneAfterClean = (await repo.rawItems.findByHash(TEST_HASH)) === null;
    const ok = Object.values(steps).every(Boolean);
    return json({ ok, repo: wiring.wiring, transport: wiring.transport, source: TEST_SOURCE, steps }, ok ? 200 : 503);
  } catch (e) {
    // 失败也尽量清理测试行，不留脏数据。
    try { await repo.rawItems.removeTestRow(TEST_SOURCE, TEST_HASH); steps.cleaned = true; } catch { /* 清理失败如实留在 steps */ }
    return json({ ok: false, error: (e && e.code) || "selftest_failed",
      status: (e && e.status) || null, pgCode: (e && e.pgCode) || null,
      message: String((e && e.message) || "").slice(0, 240), steps }, 503);
  }
}
