// AI 机会雷达 · 聪明钱钱包跟踪代理（只读）
// Solana 公共 RPC 带 Origin 一律 403（2026-12-23 实测），浏览器直连不通，
// 故经服务端代理（不转发 Origin）。BSC dataseed 的 eth_getLogs 不可用
// （limit exceeded 实测），改用 publicnode 公共 RPC 查近 ~2000 块 Transfer。
// 地址由用户自填（存其浏览器 localStorage），本接口不存任何地址。

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
async function rpc(url, method, params) {
  let r = null;
  for (let i = 0; i < 3; i++) {
    r = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (r.ok || r.status !== 429) break;
    await new Promise((res) => setTimeout(res, 900 * (i + 1)));
  }
  if (!r.ok) throw new Error("RPC http " + r.status);
  const d = await r.json();
  if (d.error) throw new Error(d.error.message || "RPC error");
  return d.result;
}
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const chain = url.searchParams.get("chain") || "";
  const address = url.searchParams.get("address") || "";
  try {
    if (chain === "solana") {
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return json({ ok: false, error: "Solana 地址不合法", items: [] }, 400);
      let sigs = null, lastErr = null;
      for (const ep of ["https://solana-rpc.publicnode.com", "https://api.mainnet-beta.solana.com"]) {
        try { sigs = await rpc(ep, "getSignaturesForAddress", [address, { limit: 10 }]); break; }
        catch (e) { lastErr = e; }
      }
      if (!sigs) throw lastErr || new Error("Solana RPC 不可用");
      return json({
        ok: true, chain, address, source: "Solana 公共 RPC（服务端代理，浏览器直连被 403）",
        fetchedAt: new Date().toISOString(),
        note: "仅签名与时间，金额/方向点 Solscan 查验。",
        items: (sigs || []).map((x) => ({
          hash: x.signature, time: x.blockTime ? x.blockTime * 1000 : null,
          status: x.err ? "失败" : "成功", link: "https://solscan.io/tx/" + x.signature,
        })),
      });
    }
    if (chain === "bsc") {
      if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return json({ ok: false, error: "BSC 地址不合法", items: [] }, 400);
      const padded = "0x000000000000000000000000" + address.slice(2).toLowerCase();
      const bn = parseInt(await rpc("https://bsc-rpc.publicnode.com", "eth_blockNumber", []), 16);
      const from = "0x" + Math.max(0, bn - 2000).toString(16);
      const [inLogs, outLogs] = await Promise.all([
        rpc("https://bsc-rpc.publicnode.com", "eth_getLogs", [{ fromBlock: from, toBlock: "latest", topics: [TRANSFER_TOPIC, null, padded] }]).catch(() => []),
        rpc("https://bsc-rpc.publicnode.com", "eth_getLogs", [{ fromBlock: from, toBlock: "latest", topics: [TRANSFER_TOPIC, padded] }]).catch(() => []),
      ]);
      const items = []
        .concat((inLogs || []).map((l) => ({ hash: l.transactionHash, time: null, status: "Transfer 入账 · 块 " + parseInt(l.blockNumber, 16), link: "https://bscscan.com/tx/" + l.transactionHash, block: parseInt(l.blockNumber, 16) })))
        .concat((outLogs || []).map((l) => ({ hash: l.transactionHash, time: null, status: "Transfer 转出 · 块 " + parseInt(l.blockNumber, 16), link: "https://bscscan.com/tx/" + l.transactionHash, block: parseInt(l.blockNumber, 16) })))
        .sort((a, b) => b.block - a.block).slice(0, 10);
      return json({
        ok: true, chain, address, source: "BSC publicnode 公共 RPC eth_getLogs（近2000块）",
        fetchedAt: new Date().toISOString(),
        note: items.length ? "近2000块内 Transfer 记录，完整历史走 BscScan。" : "近2000块内无 Transfer 记录，完整历史走 BscScan。",
        items,
      });
    }
    return json({ ok: false, error: "不支持的链：" + chain, items: [] }, 400);
  } catch (e) {
    return json({ ok: false, error: String(e && e.message || e), items: [] }, 502);
  }
}
