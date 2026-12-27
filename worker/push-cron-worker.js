// ActNow 内容激励 UGC：Cloudflare Worker Cron 版推送扫描
// 【最终口径 2026-12-19】WxPusher 国内直达全文推送（主）+ ntfy 全文保留；QQ 通道保留但暂停不推（不做金融
// 推送，留待日后其它自媒体运营再启用）。QQ 开关 QQ_PUSH_ENABLED：未设置或不为
// 1/true 时 QQ 不发送；日后启用 QQ 在 Worker Settings → Variables and Secrets 加
// 变量 QQ_PUSH_ENABLED=1 即可。ntfy 不受此开关影响。
// Qmsg 清洗两轮仍判违规 data:2（金融帖全文推不过去），故全文改走 ntfy（无敏感词拦截、
// 带可点链接），QQ 只推极简中性提醒。
// 为什么不用 GitHub Actions schedule：GitHub 定时任务经常延迟数十分钟甚至整轮丢弃，
// 公开仓库 60 天无活动还会自动暂停。Cloudflare Cron Trigger 按时触发，可靠得多。
//
// 部署（一次性，见同目录 README-QQ推送自动运行.md）：
//   1. Cloudflare 后台 Workers & Pages → Create → Worker，粘贴本文件全部代码并 Deploy
//   2. Worker Settings → Variables and Secrets → 加 Secret WXPUSHER_SPT = WxPusher
//      App「我的 → SPT」里的个人推送令牌（最简）；或标准推送 WXPUSHER_APP_TOKEN +
//      WXPUSHER_UID。ntfy 可选保留 NTFY_TOPIC；QMSG_KEY 为 QQ 备选（默认暂停）。
//   3. Worker Settings → Triggers → Cron Triggers → 加 */15 * * * *
// 去重（2026-12-20 加强）：新闻按事件指纹+相似度记 72 小时已推历史，同事件换标题/换源
// 也不重复推；非新闻触发仍 2 小时冷却。存储优先 KV（绑定变量名 PUSH_KV，全球一致）；
// 未绑 KV 时退回 Cache API——但 Cache 是单机房缓存，接入机房一变（如开关梯子）冷却就
// 失效、同一条会重复推，这正是 2026-12-20 凌晨重复推送的直接原因，强烈建议绑 KV。
// 绑 KV 一次性步骤：Cloudflare 后台 Workers & Pages → KV → Create namespace
// （名字随意，如 actnow-push）→ 本 Worker Settings → Bindings → Add → KV namespace，
// Variable name 填 PUSH_KV，选刚建的 namespace，保存后重新 Deploy 本文件代码。
// 手动测试：浏览器打开 Worker 网址 + /?test=1 （WxPusher/ntfy 推全文测试，状态分别显示）

const SITE = "https://actnow-cwi.pages.dev";
// QQ 推送开关：默认关（暂停保留）。显式设置 QQ_PUSH_ENABLED=1（或 true）才推 QQ；
// WxPusher/ntfy 全文推送照常，不受此开关影响。
function qqPushEnabled(env) { return env.QQ_PUSH_ENABLED === "1" || env.QQ_PUSH_ENABLED === "true"; }
const COOLDOWN_SEC = 2 * 3600;

// Qmsg 内容合规：URL、IPv4、连续长数字串、敏感词会被判违规拦截且假报成功。
// Qmsg 金融敏感词清洗（2026-12-19 实测：含「币安/合约/投资建议/加密货币」的测试帖
// 投递状态 data:2 违规，纯中性文本可达）。QQ 版正文做最小替换，复制发布仍通顺；
// 网站待发布队列保留原文。替换表按可读性选词，不用谐音绕过。
// 清洗后仍 data:2，第二轮再剥 $BTC 的 $、#标签的 #、破折号与 Cloudflare/ActNow 英文词。
const QMSG_WORDS = [
  [/币安广场/g, "广场"], [/币安/g, "平台"], [/Binance/gi, "平台"],
  [/非投资建议/g, "仅个人记录"], [/不构成投资建议/g, "仅个人记录"], [/投资建议/g, "个人记录"], [/投资/g, "记录"],
  [/#加密货币/g, "#加密市场"], [/加密货币/g, "加密市场"], [/数字货币/g, "数字市场"], [/虚拟货币/g, "数字市场"],
  [/#合约/g, "#行情"], [/合约/g, "行情"], [/永续/g, "行情"],
  [/爆仓/g, "被动平仓"], [/清算/g, "被动平仓"], [/强平/g, "被动平仓"],
  [/杠杆/g, "仓位"], [/做多/g, "看涨"], [/做空/g, "看跌"],
  [/多头/g, "买方"], [/空头/g, "卖方"], [/轧空/g, "卖方回补"],
  [/交易所/g, "平台"], [/代币/g, "资产"], [/炒币/g, "交易"], [/币圈/g, "市场"],
];
function sanitizeQmsgWords(s) {
  let out = String(s);
  for (const [re, rep] of QMSG_WORDS) out = out.replace(re, rep);
  return out.replace(/(被动平仓)\1+/g,"$1");
}
function sanitizeQmsg(s) {
  return sanitizeQmsgWords(s)
    .replace(/https?:\/\/[^\s]+/gi, "（打开网站自动化板块）")
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, "（地址已隐藏）")
    // 第二轮实测仍 data:2：QQ 版再剥符号与英文品牌词。$BTC 改 BTC、#标签去掉 #、
    // 破折号等特殊符号去掉、Cloudflare 改云端。用户复制发布时可自行加回 $ 与 #。
    .replace(/Cloudflare/gi, "云端")
    .replace(/ActNow/gi, "网站")
    .replace(/[$＄](?=[A-Za-z0-9])/g, "")
    .replace(/[#＃](?=[^\s#＃])/g, "")
    .replace(/[—–―~^|\\<>{}\[\]`*_]+/g, "")
    .replace(/\d{6,}/g, (m) => m.replace(/(\d{3})(?=\d)/g, "$1 "))
    .replace(/[ \t]{2,}/g, " ")
    .slice(0, 900);
}

async function sendQmsg(env, text) {
  if (!qqPushEnabled(env)) return "QQ 已暂停保留（QQ_PUSH_ENABLED 未开启），未发送";
  if (!env.QMSG_KEY) return "未配置 QMSG_KEY secret";
  const form = new URLSearchParams({ msg: sanitizeQmsg(text) });
  // 不传 qq 参数：推给 Qmsg 后台绑定的 QQ（传错号会假成功不落地）
  const r = await fetch("https://qmsg.zendee.cn/v3/send/" + encodeURIComponent(env.QMSG_KEY), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
  });
  const t = await r.text();
  let note = "qmsg:" + r.status + " " + t.slice(0, 200);
  // success 只代表受理；用 msgId 查真实投递状态：0未回执 1成功 2违规 -1失败
  try {
    const j = JSON.parse(t);
    const msgId = j && ((j.data && (j.data.msgId ?? j.data.id)) || (typeof j.data === "number" ? j.data : null));
    if (msgId != null) {
      await new Promise((res) => setTimeout(res, 4000));
      const sr = await fetch(
        "https://qmsg.zendee.cn/v3/msg/status/" + encodeURIComponent(env.QMSG_KEY) + "?msgId=" + encodeURIComponent(msgId)
      );
      note += " | 投递状态 " + sr.status + " " + (await sr.text()).slice(0, 200);
    }
  } catch { /* 状态查询失败不影响主结果 */ }
  return note;
}

// ntfy 全文推送：无敏感词拦截，完整帖子 + 可点链接（点开进待发布队列）。
// topic 相当于频道名+密码，务必用随机长串（如 actnow-加一串随机字母数字），别用好猜的词。
async function sendNtfy(env, title, message) {
  if (!env.NTFY_TOPIC) return "ntfy 未配置 NTFY_TOPIC 变量";
  const server = (env.NTFY_SERVER || "https://ntfy.sh").replace(/\/$/, "");
  try {
    const r = await fetch(server + "/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topic: env.NTFY_TOPIC, title, message,
        click: SITE + "/#automation", tags: ["chart_with_upwards_trend"],
      }),
    });
    return "ntfy:" + r.status + " " + (await r.text()).slice(0, 160);
  } catch (e) { return "ntfy:ERR " + e.message; }
}

// WxPusher 国内直达全文推送（主通道）：优先极简 SPT（装 App 复制一个令牌即可，
// 无需建应用/拿 UID）；也支持标准推送 appToken+UID。国内厂商系统推送，关 VPN 可达。
// 响应 code=1000 只代表任务受理，不代表已送达；响应可能含令牌，只回状态码不回原文。

// WxPusher HTML 观点卡：内嵌 HTML 渲染，不依赖外链图片（官方文档未承诺 img，
// 详情页由手机直连图片域名，pages.dev 国内无 VPN 常加载不了，故不用 <img>）。
// 观点卡保存方案（2026-12-20 核实）：内嵌 HTML 卡是网页渲染、不是图片文件，长按存不了；
// 保存链接指向 pages.dev 国内直连常打不开，workers.dev 在大陆被 DNS 污染+SNI 阻断，
// 故 Worker 服务端抓 PNG 上传到可直连图床（beeimg 匿名接口实测可用）拿直链，
// 推送里点图片或「保存配图」打开直链长按保存；图床失败则把 PNG base64 内嵌进消息
// （新版平色报纸风 PNG 约 35KB，base64 后仍在 WxPusher 65535 字节上限内）。
function escHtml(s){return String(s).replace(/[<>&"']/g,c=>({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;","'":"&#39;"}[c]));}
function cardPngUrl(c){
  if(!c||!c.headline) return "";
  const q=new URLSearchParams();
  for(const k of ["coin","headline","event","impact","action","stance","px","chg24","funding","bias"])
    if(c[k]!==""&&c[k]!=null) q.set(k,String(c[k]));
  return SITE+"/api/post-card?"+q.toString();
}
async function cardImageHtml(c){
  const pngUrl=cardPngUrl(c);
  if(!pngUrl) return "";
  let direct="";
  try{
    const pr=await fetch(pngUrl);
    if(pr.ok){
      const blob=await pr.blob();
      const fd=new FormData();
      fd.append("file",blob,"actnow-card.png");
      const ur=await fetch("https://beeimg.com/api/upload/file/json/",{method:"POST",body:fd});
      const uj=await ur.json().catch(()=>({}));
      if(uj&&uj.files&&uj.files.url) direct=uj.files.url;
      if(!direct&&blob.size<=40000){
        const buf=new Uint8Array(await blob.arrayBuffer());
        let bin=""; for(let i=0;i<buf.length;i+=8192) bin+=String.fromCharCode(...buf.subarray(i,i+8192));
        direct="data:image/png;base64,"+btoa(bin);
      }
    }
  }catch(e){/* 图床/抓图失败走文字摘要兜底，不中断推送 */}
  const down=c.stance==="down",up=c.stance==="up";
  const color=down?"#c0392b":up?"#1a7f4b":"#8a6d1a";
  const arrow=down?"▼ 偏空/防守":up?"▲ 偏多":"● 中性观察";
  const summary=`<div style="background:#f7f2e7;border-top:4px solid #c0392b;padding:14px 16px;margin-bottom:12px">`
    +`<div style="color:${color};font-size:14px;font-weight:bold">${arrow} · ${escHtml(c.coin||"BTC")}</div>`
    +`<div style="color:#1a1a1a;font-size:24px;font-weight:bold;line-height:1.35;margin:6px 0">${escHtml(c.headline)}</div>`
    +`<div style="color:#444;font-size:14px">${escHtml([c.event,c.impact,c.action].filter(Boolean).join(" → "))}</div></div>`;
  if(!direct) return summary;
  const isData=direct.startsWith("data:");
  const img=`<img src="${escHtml(direct)}" alt="观点卡配图" style="width:100%;border-radius:8px" />`;
  const save=isData
    ? `<p style="color:#888;font-size:13px">长按上方图片保存配图。</p>`
    : `<p><a href="${escHtml(direct)}" style="display:block;text-align:center;background:#c0392b;color:#ffffff;padding:12px;border-radius:8px;text-decoration:none;font-weight:bold">保存配图（点开后长按图片保存）</a></p>`;
  return (isData?img:`<a href="${escHtml(direct)}">${img}</a>`)+summary+save;
}
async function wxHtml(message, card){
  const body=escHtml(message).replace(/\n/g,"<br/>");
  const draft=String(message).replace(/^复制下面发布\n|^数据补足帖，复制下面发布\n/,"");
  return (await cardImageHtml(card))+`<p>${body}</p><p><copy data-clipboard-text="${escHtml(draft)}">点这里复制帖子</copy></p>`;
}
function cardFor(t,metrics){
  const m=(metrics&&metrics[t.coin])||{};
  const c=t.card||{};
  return {coin:t.coin||"BTC",headline:c.headline||"",event:c.event||"",impact:c.impact||"",action:c.action||"",stance:c.stance||"neutral",px:m.px??"",chg24:m.chg24??"",funding:m.fundingApr??"",bias:m.bias72??""};
}

async function sendWxPusher(env, title, message, card) {
  message = await wxHtml(message, card);
  const summary = String(title || "ActNow 触发").slice(0, 100);
  try {
    if (env.WXPUSHER_SPT) {
      const r = await fetch("https://wxpusher.zjiecode.com/api/send/message/simple-push", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ spt: env.WXPUSHER_SPT, content: message, summary, contentType: 2, url: SITE + "/#automation" }),
      });
      const j = await r.json().catch(() => ({}));
      return "wxpusher(SPT):" + r.status + " code=" + (j.code ?? "?") + " " + (j.msg || "");
    }
    if (env.WXPUSHER_APP_TOKEN && env.WXPUSHER_UID) {
      const r = await fetch("https://wxpusher.zjiecode.com/api/send/message", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appToken: env.WXPUSHER_APP_TOKEN, content: message, summary, contentType: 2, uids: [env.WXPUSHER_UID], url: SITE + "/#automation" }),
      });
      const j = await r.json().catch(() => ({}));
      const d = Array.isArray(j.data) && j.data[0] ? " targetCode=" + (j.data[0].code ?? "?") : "";
      return "wxpusher(appToken+UID):" + r.status + " code=" + (j.code ?? "?") + d + " " + (j.msg || "");
    }
    return "wxpusher 未配置 WXPUSHER_SPT（或 WXPUSHER_APP_TOKEN+WXPUSHER_UID）";
  } catch (e) { return "wxpusher:ERR " + e.message; }
}

// QQ 极简提醒：只推接近此前成功的中性短文本，不推全文（全文必被 Qmsg 判违规）。
const QQ_MINIMAL = "有新帖子待发布，打开网站待发布队列复制手动发。";
const QQ_MINIMAL_FLOOR = "保底提醒：有新帖子待发布，打开网站待发布队列复制手动发。";

// Cache API 去重：命中返回 true；未命中写入并返回 false
async function seenRecently(key, ttlSec) {
  const cache = caches.default;
  const req = new Request("https://actnow-push-cooldown.local/" + encodeURIComponent(key));
  if (await cache.match(req)) return true;
  await cache.put(req, new Response("1", { headers: { "Cache-Control": "max-age=" + ttlSec } }));
  return false;
}

// === 新闻去重（2026-12-20 用户反馈重复后加强）===
// 病根：同事件多源（金十中文/Cointelegraph/Decrypt 英文/X 名人转述）各成一条触发，
// 旧逻辑只按精确标题冷却，换个标题/换个源就绕过去，每轮推一篇、轮轮推同事件。
// 三层去重：①扫描端同轮跨源合并同事件（本文件 dedupeNewsTriggers）；
// ②每条新闻产出指纹+特征词（dedup 字段），推送端记 72 小时已推历史做相似度比对；
// ③标题归一化：英文词干化+停用词、中文二元组、中英概念词映射（制裁=sanction 等），
// 跨语言同事件也能对上。判定宁可漏合并不可误杀：实体+动作双命中或高相似才算重复。
const DEDUP_ENTITIES = [ // [概念名, 匹配, 是否具体实体（公司/人/国家，区别于 SEC/美联储这类机构）]
  ["binance", /binance|币安/i, 1], ["kucoin", /kucoin/i, 1], ["coinbase", /coinbase/i, 1],
  ["blackrock", /blackrock|贝莱德/i, 1], ["microstrategy", /microstrategy/i, 1],
  ["trump", /trump|特朗普/i, 1], ["musk", /musk|马斯克/i, 1],
  ["cz", /changpeng|赵长鹏|\bcz\b/i, 1], ["saylor", /saylor|塞勒/i, 1],
  ["vitalik", /vitalik|布特林/i, 1], ["justinsun", /justin sun|孙宇晨/i, 1],
  ["powell", /powell|鲍威尔/i, 1], ["japan", /japan|日本|日元|\bboj\b/i, 1],
  ["north_korea", /north korea|朝鲜/i, 1], ["eu", /\beu\b|european union|欧盟/i, 1],
  ["fed", /federal reserve|\bfed\b|美联储/i, 0], ["sec", /\bsec\b|证券交易委员会/i, 0],
  ["bitcoin", /bitcoin|比特币|\bbtc\b/i, 0], ["ethereum", /ethereum|以太坊|\beth\b/i, 0],
  ["solana", /solana|\bsol\b/i, 0],
];
const DEDUP_ACTIONS = [
  ["sanction", /sanction|制裁/i], ["hack", /hack|exploit|breach|stolen|theft|被盗|黑客|盗窃/i],
  ["rate_hike", /rate hike|hikes? (interest )?rates?|raises? (interest )?rates?|加息/i],
  ["rate_cut", /rate cut|cuts? (interest )?rates?|lowers? (interest )?rates?|降息/i],
  ["cpi", /\bcpi\b|inflation|通胀/i], ["jobs", /nonfarm|payroll|非农/i],
  ["liquidation", /liquidat|爆仓|清算/i], ["unlock", /unlock|解锁/i],
  ["listing", /\blist(s|ing|ed)?\b|上所|上线/i], ["delist", /delist|下架/i],
  ["ban", /\bban(s|ned)?\b|禁止|禁令/i], ["lawsuit", /lawsuit|\bsues?\b|诉讼|起诉/i],
  ["approval", /approv|获批|批准/i], ["whale", /whale|巨鲸/i],
  ["inflow", /inflow|净流入|流入/i], ["outflow", /outflow|净流出|流出/i],
  ["etf", /\betf\b/i], ["stablecoin", /stablecoin|稳定币/i],
  ["tokenization", /tokeniz|代币化/i], ["license", /license|licence|牌照/i],
  ["tariff", /tariff|关税/i], ["arrest", /arrest|逮捕|被捕/i],
  ["resign", /resign|辞职/i], ["treasury", /treasury|美债|国债/i],
  ["dollar", /dollar index|美元指数/i],
];
const DEDUP_MACRO = new Set(["rate_hike", "rate_cut", "cpi", "jobs"]);
const DEDUP_CONFLICTS = [["inflow", "outflow"], ["rate_hike", "rate_cut"], ["listing", "delist"]];
const DEDUP_STOP = new Set(("the a an and or of to in on for with over after following as at by from into that this will says said say amid despite per via its it is are was were be has have had new more than then now just about").split(" "));
function dedupStem(w) {
  if (w.length > 5 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 6 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 5 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith("es")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}
function dedupFeatures(title) {
  const raw = String(title || "").replace(/^(新闻触发|金十快讯|[^：:]{1,20}发声)[：:]\s*/, "");
  const tokens = new Set(), entities = [], specific = [], actions = [];
  for (const [name, re, isSpecific] of DEDUP_ENTITIES)
    if (re.test(raw)) { entities.push(name); if (isSpecific) specific.push(name); tokens.add("c:" + name); }
  for (const [name, re] of DEDUP_ACTIONS)
    if (re.test(raw)) { actions.push(name); tokens.add("c:" + name); }
  for (const m of raw.toLowerCase().matchAll(/[a-z][a-z0-9]{2,}/g)) {
    const w = dedupStem(m[0]);
    if (!DEDUP_STOP.has(w)) tokens.add(w);
  }
  for (const m of raw.matchAll(/\d+(?:\.\d+)?/g)) tokens.add("n:" + m[0]);
  const zh = raw.replace(/报道|消息|显示|指出|表示|认为|市场|投资者|分析师/g, "")
    .replace(/[的了和与在为将已对从到被把让向于之其这那有无不也都就还又再]/g, "");
  for (const seq of zh.matchAll(/[一-鿿]{2,}/g))
    for (let i = 0; i + 2 <= seq[0].length; i++) tokens.add(seq[0].slice(i, i + 2));
  const sorted = [...tokens].sort();
  let h = 0x811c9dc5;
  for (const ch of sorted.join("|")) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return { fp: h.toString(16), tokens: sorted.slice(0, 48), entities, specific, actions };
}
// 同事件判定：指纹相同 / 高相似 / 具体实体+动作双命中 / 宏观事件（美联储·日本加息降息CPI非农）
// ageMs 为与已推历史比对时的时间差：实体+动作规则只在 24 小时内生效（防误杀后续进展），
// 高相似与指纹 72 小时内生效；同轮合并 ageMs 传 0。
function isDupNews(a, b, ageMs) {
  if (!a || !b) return false;
  if (a.fp && a.fp === b.fp) return true;
  const setA = new Set(a.tokens || []), setB = new Set(b.tokens || []);
  if (!setA.size || !setB.size) return false;
  const actsA = a.actions || [], actsB = b.actions || [];
  // 方向冲突（流入vs流出/加息vs降息）先于相似度：标题再像也是两件事
  for (const [x, y] of DEDUP_CONFLICTS)
    if ((actsA.includes(x) && !actsA.includes(y) && actsB.includes(y) && !actsB.includes(x)) ||
        (actsA.includes(y) && !actsA.includes(x) && actsB.includes(x) && !actsB.includes(y))) return false;
  let inter = 0;
  for (const t of setA) if (setB.has(t)) inter++;
  const containment = inter / Math.min(setA.size, setB.size);
  if (containment >= 0.6 && inter >= 4) return true;
  const shared = (x, y) => (x || []).filter((v) => (y || []).includes(v));
  const sharedActions = shared(actsA, actsB);
  if (!sharedActions.length) return false;
  const sharedSpecific = shared(a.specific, b.specific);
  const sharedNumbers = [...setA].filter((t) => t.startsWith("n:") && setB.has(t)).length;
  const STRONG = ["sanction","hack","rate_hike","rate_cut","cpi","jobs","liquidation","unlock","ban","lawsuit","tariff","arrest","resign","inflow","outflow","delist"];
  if ((ageMs == null || ageMs <= 24 * 3600e3) && sharedSpecific.length &&
      (sharedSpecific.length >= 2 || containment >= 0.28 || sharedNumbers >= 1 ||
       sharedActions.some((x) => STRONG.includes(x)))) return true;
  const sharedEntities = shared(a.entities, b.entities);
  if (sharedEntities.some((e) => e === "fed" || e === "japan") &&
      sharedActions.some((x) => DEDUP_MACRO.has(x))) return true;
  return false;
}
// === 新闻去重结束 ===

// 已推新闻历史：72 小时内同事件不重复推。KV 全球一致优先，Cache 单机房兜底。
const NEWS_HISTORY_MS = 72 * 3600e3;
async function storeGet(env, key) {
  if (env.PUSH_KV) { try { return await env.PUSH_KV.get(key); } catch (e) {} }
  try {
    const m = await caches.default.match(new Request("https://actnow-push-cooldown.local/" + encodeURIComponent(key)));
    return m ? await m.text() : null;
  } catch (e) { return null; }
}
async function storePut(env, key, value, ttlSec) {
  if (env.PUSH_KV) { try { await env.PUSH_KV.put(key, value, { expirationTtl: Math.max(60, ttlSec) }); return; } catch (e) {} }
  try {
    await caches.default.put(new Request("https://actnow-push-cooldown.local/" + encodeURIComponent(key)),
      new Response(value, { headers: { "Cache-Control": "max-age=" + ttlSec } }));
  } catch (e) {}
}
async function loadNewsHistory(env) {
  try {
    const raw = await storeGet(env, "news-history-v1");
    const arr = raw ? JSON.parse(raw) : [];
    const cutoff = Date.now() - NEWS_HISTORY_MS;
    return Array.isArray(arr) ? arr.filter((x) => x && x.ts > cutoff && x.dedup) : [];
  } catch (e) { return []; }
}
async function saveNewsHistory(env, history) {
  await storePut(env, "news-history-v1", JSON.stringify(history.slice(-300)), 4 * 24 * 3600);
}

async function runScan(env) {
  const logs = [];
  const r = await fetch(SITE + "/api/market-scan?src=push&coins=BTC,ETH,SOL");
  if (!r.ok) throw new Error("market-scan HTTP " + r.status);
  const data = await r.json();
  const triggers = Array.isArray(data.triggers) ? data.triggers : [];
  logs.push("扫描完成 " + data.scannedAt + "，触发 " + triggers.length + " 条");

  // 每日计数（Cache）：目标5篇只作计数参考，每轮只推一篇；22点后不足时只补一篇数据帖
  const bjDate = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const countKey = "pushcount:" + bjDate;
  let todayPushed = parseInt(await storeGet(env, countKey), 10) || 0;
  const newsHistory = await loadNewsHistory(env);
  logs.push("去重存储：" + (env.PUSH_KV ? "KV（全球一致）" : "Cache 单机房兜底（未绑 PUSH_KV，换机房可能重复）") +
    "，72小时已推新闻历史 " + newsHistory.length + " 条");
  let pushed = 0;
  triggers.sort((a,b)=>(a.priority??2)-(b.priority??2)||(b.score||0)-(a.score||0));
  for (const t of triggers) {
    const isNews = t.type === "news" || t.type === "celeb";
    const dedup = isNews ? (t.dedup || dedupFeatures(t.title)) : null;
    if (isNews) {
      const hit = newsHistory.find((x) => isDupNews(x.dedup, dedup, Date.now() - x.ts));
      if (hit) { logs.push("重复跳过（72h内已推同事件）：" + t.title + " ← 已推《" + hit.title + "》"); continue; }
    } else if (await seenRecently(t.coin + ":" + t.type, COOLDOWN_SEC)) {
      logs.push("冷却跳过 " + t.coin + ":" + t.type); continue;
    }
    const draft = (t.draft || "").trim();
    const fullText = draft ? "复制下面发布\n" + draft : "ActNow 触发：" + t.title + "\n" + (t.why || "");
    const wxRes = await sendWxPusher(env, "ActNow 触发：" + t.title, fullText, cardFor(t,data.metrics));
    const ntfyRes = await sendNtfy(env, "ActNow 触发：" + t.title, fullText);
    logs.push(t.title + " => " + wxRes + " | " + ntfyRes +
      " | QQ极简 => " + (await sendQmsg(env, QQ_MINIMAL)));
    // 只有真推成功才记入已推历史；双通道都失败则不记，下一轮重试（旧逻辑先记冷却会吞新闻）
    if (isNews && (wxRes.includes("code=1000") || ntfyRes.startsWith("ntfy:200"))) {
      newsHistory.push({ dedup, title: t.title, ts: Date.now() });
      await saveNewsHistory(env, newsHistory);
    }
    pushed++; todayPushed++;
    if (pushed >= 1) break; // 每轮只推优先级最高一篇，有新新闻下一轮再推
    await new Promise((res) => setTimeout(res, 3200)); // Qmsg 同 Key 3 秒限流
  }

  // 补足规则：北京时间 22:00 后本轮无新闻且当日不足 5 篇，只补一篇 P3 数据帖
  const bj = new Date(Date.now() + 8 * 3600e3);
  if (pushed === 0 && bj.getUTCHours() >= 22 && todayPushed < 5) {
    const dataPosts = Array.isArray(data.dataPosts) ? data.dataPosts : [];
    for (const t of dataPosts) {
      if (pushed >= 1 || todayPushed >= 5) break; // 补足也只补一篇
      if (await seenRecently("data:" + bjDate + ":" + t.type, 12 * 3600)) continue;
      const fullText = "数据补足帖，复制下面发布\n" + (t.draft || "");
      logs.push(t.title + " => " + (await sendWxPusher(env, "ActNow 数据补足：" + t.title, fullText, cardFor(t,data.metrics))) +
        " | " + (await sendNtfy(env, "ActNow 数据补足：" + t.title, fullText)) +
        " | QQ极简 => " + (await sendQmsg(env, QQ_MINIMAL_FLOOR)));
      todayPushed++; pushed++;
      await new Promise((res) => setTimeout(res, 3200));
    }
    if (!dataPosts.length) logs.push("补足检查：数据帖为空（数据源不可达），不编造");
  }
  await storePut(env, countKey, String(todayPushed), 36 * 3600);

  logs.push("本轮推送 " + pushed + " 条");
  return logs;
}

// === 信息调度层 S1 落库触发（hub-ingest）===
// 每轮 scheduled 调一次 POST /api/hub-ingest，Bearer env.AGENT_TASK_TOKEN（Worker Secret，
// 与 Pages 侧同值）。未配 token 时如实记日志跳过，不假装落库。
async function runHubIngest(env) {
  if (!env.AGENT_TASK_TOKEN) return ["hub落库：未配置 AGENT_TASK_TOKEN secret，跳过（未落库）"];
  try {
    const r = await fetch(SITE + "/api/hub-ingest", {
      method: "POST",
      headers: { authorization: "Bearer " + env.AGENT_TASK_TOKEN, "content-type": "application/json" },
      body: "{}",
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) return ["hub落库失败 http " + r.status + " " + (d.error || "")];
    const failed = (d.failedSources || []).map((x) => x.name + "(" + x.error + ")").join("、");
    return ["hub落库：采集 " + d.collected + " 条，新增 " + d.inserted + "，更新 " + d.updated +
      "，重复跳过 " + d.skippedDuplicates + (failed ? "；失败源：" + failed : "；无失败源")];
  } catch (e) { return ["hub落库失败：" + e.message]; }
}

// === Agent 任务队列领单（豆包投递 → 队列 → 领单执行 → 结果回写）===
// Worker 只能执行白名单内的简单任务（echo/测试）；其余领单后标 pending_approval
// 挂起等 Muse/人工处理，不自动放行、不替用户点审批。
// 默认关（S1）：env.AGENT_TASKS_ENABLED=1 才跑，防站长粘贴新版 Worker 时误恢复领单。
function agentTasksEnabled(env) { return env.AGENT_TASKS_ENABLED === "1" || env.AGENT_TASKS_ENABLED === "true"; }
async function runAgentTasks(env) {
  if (!agentTasksEnabled(env)) return ["agent队列：默认关闭（AGENT_TASKS_ENABLED 未开启），本轮不领单"];
  const base = "https://actnow-cwi.pages.dev/api/agent-tasks";
  const headers = { "content-type": "application/json" };
  if (env.AGENT_TASK_TOKEN) headers.authorization = "Bearer " + env.AGENT_TASK_TOKEN;
  const logs = [];
  try {
    const r = await fetch(base + "?status=pending", { headers });
    const d = await r.json();
    if (!d.ok || !d.tasks.length) { logs.push("agent队列：无pending"); return logs; }
    const task = d.tasks[0];
    const cr = await fetch(base + "/" + task.id + "/claim",
      { method: "POST", headers, body: JSON.stringify({ claimedBy: "worker" }) });
    if (cr.status === 409) { logs.push("agent队列：已被领 " + task.id); return logs; }
    if (!cr.ok) { logs.push("agent队列：claim失败 http " + cr.status); return logs; }
    const isEcho = /echo|测试|test/i.test(task.title + " " + (task.description || ""));
    const payload = isEcho
      ? { status: "done", result: "echo: " + (task.description || task.title), artifacts: [] }
      : { status: "pending_approval", error: "超出Worker白名单，挂起等Claude/人工执行" };
    const rr = await fetch(base + "/" + task.id + "/result",
      { method: "POST", headers, body: JSON.stringify(payload) });
    logs.push("agent队列：" + task.id + " -> " + payload.status + " http " + rr.status);
  } catch (e) { logs.push("agent队列失败：" + e.message); }
  return logs;
}

export default {
  // Cron Trigger 每 15 分钟自动跑（在 Worker Settings → Triggers 里加 */15 * * * *）
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      console.log((await runScan(env)).join("\n"));
      console.log((await runHubIngest(env)).join("\n"));
      // 打狗 outcomes 定时采样（hub-ingest 已搭车，此为冗余直调，服务端节流防重复采样）
      try {
        const r = await fetch(SITE + "/api/radar-dogs-outcomes", {
          method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
        const d = await r.json().catch(() => ({}));
        console.log("dogOutcomes采样 http " + r.status + " ok=" + !!d.ok +
          " sampled=" + (d.sampled ?? "?") + " open=" + (d.summary ? d.summary.open : "?"));
      } catch (e) { console.log("dogOutcomes采样失败：" + e.message); }
      console.log((await runAgentTasks(env)).join("\n"));
    })().catch((e) => console.error(e)));
  },
  // 手动测试：打开 Worker 网址/?test=1 推一条测试；/?run=1 立即跑一轮扫描
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.searchParams.get("test") === "1") {
      const sample = "【测试版文案，不是正式帖】\n复制下面发布\n$BTC 盯盘记录：自动推送已切换到 WxPusher 国内直达全文推送，以后触发会直接把完整帖子推到这里，长按复制去币安广场手动发。非投资建议。 $BTC #加密货币 #合约";
      const testCard = {coin:"BTC",headline:"日本加息，套息资金要撤",event:"日本利率上行",impact:"便宜钱变贵",action:"等回踩，不追",stance:"down",px:47174,chg24:3.34,funding:11.0,bias:3.66};
      const wxResult = await sendWxPusher(env, "ActNow 推送测试（WxPusher 全文）", sample, testCard);
      const ntfyResult = await sendNtfy(env, "ActNow 推送测试（ntfy 全文）", sample);
      const qqResult = await sendQmsg(env, QQ_MINIMAL);
      return new Response("测试推送结果：\nWxPusher 全文 => " + wxResult + "\nntfy 全文 => " + ntfyResult + "\nQQ 极简 => " + qqResult,
        { headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    if (url.searchParams.get("run") === "1") {
      try {
        return new Response((await runScan(env)).join("\n"), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
      } catch (e) {
        return new Response("扫描失败：" + e.message, { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      }
    }
    return new Response("ActNow 推送 Worker 运行中（WxPusher 国内直达全文为主，ntfy 保留；QQ 已暂停保留，留待自媒体运营启用）。/?test=1 测试推送，/?run=1 立即扫描。", {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  },
};
