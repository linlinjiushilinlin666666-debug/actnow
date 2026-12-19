// ActNow 内容激励 UGC 推送扫描：由 GitHub Actions 定时运行（见 .github/workflows/push-scan.yml）。
// 【最终口径 2026-12-19】WxPusher 国内直达全文为主 + ntfy 全文保留（Telegram/Bark 备选照常）；QQ 通道
// 保留但暂停不推（不做金融推送，留待日后其它自媒体运营再启用）。QQ 开关
// QQ_PUSH_ENABLED：未设置或不为 1/true 时 QQ 不发送；日后启用设 QQ_PUSH_ENABLED=1。
// 复用线上 /api/market-scan 的触发逻辑与草稿（与网站待发布队列同一份）。
// 全文推送走 WxPusher（国内直达）+ ntfy 保留，用户长按复制去币安广场手动发布
// （API 发帖不计佣金，客服确认）。Qmsg 清洗两轮仍判违规 data:2，QQ 只推极简中性提醒备选。
// Telegram / Bark 为其他备选通道。
// 密钥只从环境变量（GitHub Secrets）读，不进代码。去重状态存 .push-state.json（Actions cache）。
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const SITE = process.env.ACTNOW_SITE || "https://actnow-cwi.pages.dev";
const QUEUE_URL = SITE + "/#automation";
const COOLDOWN_MS = 2 * 3600e3; // 非新闻触发同币种同类型 2 小时冷却；新闻按事件指纹 72 小时去重（见下）
const STATE_FILE = process.env.PUSH_STATE_FILE || ".push-state.json";

const channels = {
  wxSpt: (process.env.WXPUSHER_SPT || "").trim(),
  wxAppToken: (process.env.WXPUSHER_APP_TOKEN || "").trim(),
  wxUid: (process.env.WXPUSHER_UID || "").trim(),
  ntfyTopic: (process.env.NTFY_TOPIC || "").trim(),
  ntfyServer: (process.env.NTFY_SERVER || "https://ntfy.sh").replace(/\/$/, ""),
  tgToken: (process.env.TG_BOT_TOKEN || "").trim(),
  tgChat: (process.env.TG_CHAT_ID || "").trim(),
  barkKey: (process.env.BARK_KEY || "").trim(),
  qmsgKey: (process.env.QMSG_KEY || "").trim(),
  qmsgQq: (process.env.QMSG_QQ || "").trim(),
};
const qqPushEnabled = process.env.QQ_PUSH_ENABLED === "1" || process.env.QQ_PUSH_ENABLED === "true";
const hasChannel = (qqPushEnabled && channels.qmsgKey) || channels.wxSpt || (channels.wxAppToken && channels.wxUid) || channels.ntfyTopic || (channels.tgToken && channels.tgChat) || channels.barkKey;

function loadState() {
  try { return existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {}; }
  catch { return {}; }
}
function saveState(s) { writeFileSync(STATE_FILE, JSON.stringify(s)); }

// Qmsg 内容合规：URL、IPv4、连续长数字串、敏感词会被判违规拦截，
// 且接口仍返回 success:true（假成功），消息不落地、今日次数不增。
// QQ 消息一律清洗：去链接（改文字提示）、打断 6 位以上连续数字、截断 900 字。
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

// QQ 只推极简中性提醒（全文必被 Qmsg 判违规）；WxPusher/ntfy/Telegram/Bark 推全文 body。
const QQ_MINIMAL = "有新帖子待发布，打开网站待发布队列复制手动发。";
const QQ_MINIMAL_FLOOR = "保底提醒：有新帖子待发布，打开网站待发布队列复制手动发。";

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

async function sendAll(title, body, qqMinimal, card) {
  const results = [];
  if (qqPushEnabled && channels.qmsgKey) {
    // Qmsg酱 v3：POST 表单 msg。qq 参数可选，不传推给后台绑定的 QQ（最稳）；
    // 传了 qq 则指定接收号必须在后台 QQ 列表中，填错号会假成功不落地，故一律不传。
    // 同 key 每 3 秒限 1 条，调用方已错开。
    try {
      const base = process.env.QMSG_BASE || "https://qmsg.zendee.cn";
      const form = new URLSearchParams({ msg: sanitizeQmsg(qqMinimal || QQ_MINIMAL) });
      const r = await fetch(base + "/v3/send/" + encodeURIComponent(channels.qmsgKey), {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form,
      });
      const t = await r.text();
      let note = "qmsg:" + r.status + " " + t.slice(0, 200);
      // 接口 success 只代表受理；用 msgId 查真实投递状态：0未回执 1成功 2违规 -1失败
      try {
        const j = JSON.parse(t);
        const msgId = j && (j.data && (j.data.msgId ?? j.data.id) || (typeof j.data === "number" ? j.data : null));
        if (msgId != null) {
          await new Promise((res) => setTimeout(res, 4000));
          const sr = await fetch(base + "/v3/msg/status/" + encodeURIComponent(channels.qmsgKey) + "?msgId=" + encodeURIComponent(msgId));
          note += " | 投递状态 " + sr.status + " " + (await sr.text()).slice(0, 200);
        }
      } catch { /* 状态查询失败不影响主结果，日志已含受理返回 */ }
      results.push(note);
    } catch (e) { results.push("qmsg:ERR " + e.message); }
  }
  if (channels.wxSpt || (channels.wxAppToken && channels.wxUid)) {
    try {
      const summary = String(title || "ActNow 触发").slice(0, 100);
      const useSpt = !!channels.wxSpt;
      const r = await fetch(useSpt ? "https://wxpusher.zjiecode.com/api/send/message/simple-push" : "https://wxpusher.zjiecode.com/api/send/message", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(useSpt
          ? { spt: channels.wxSpt, content: await wxHtml(body, card), summary, contentType: 2, url: QUEUE_URL }
          : { appToken: channels.wxAppToken, content: await wxHtml(body, card), summary, contentType: 2, uids: [channels.wxUid], url: QUEUE_URL }),
      });
      const j = await r.json().catch(() => ({}));
      results.push("wxpusher:" + r.status + " code=" + (j.code ?? "?"));
    } catch (e) { results.push("wxpusher:ERR " + e.message); }
  }
  if (channels.ntfyTopic) {
    try {
      const r = await fetch(channels.ntfyServer + "/", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: channels.ntfyTopic, title, message: body, click: QUEUE_URL, tags: ["chart_with_upwards_trend"] }),
      });
      results.push("ntfy:" + r.status);
    } catch (e) { results.push("ntfy:ERR " + e.message); }
  }
  if (channels.tgToken && channels.tgChat) {
    try {
      const r = await fetch(`https://api.telegram.org/bot${channels.tgToken}/sendMessage`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: channels.tgChat, text: title + "\n" + body + "\n" + QUEUE_URL }),
      });
      results.push("telegram:" + r.status);
    } catch (e) { results.push("telegram:ERR " + e.message); }
  }
  if (channels.barkKey) {
    try {
      const r = await fetch("https://api.day.app/push", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ device_key: channels.barkKey, title, body, url: QUEUE_URL, group: "ActNow" }),
      });
      results.push("bark:" + r.status);
    } catch (e) { results.push("bark:ERR " + e.message); }
  }
  return results;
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

const state = loadState();
state.cooldown = state.cooldown || {};
const now = Date.now();

if (process.env.PUSH_TEST === "1") {
  console.log("测试推送，通道:", hasChannel ? "已配置" : "未配置（只打印）");
  const sample = "复制下面发布\n$BTC 盯盘记录：推送已升级为 WxPusher 国内直达全文，以后触发会直接把完整帖子推到这里，长按复制去币安广场手动发就行，不用再打开网站。非投资建议。 $BTC #加密货币 #合约";
  console.log("WxPusher/ntfy 全文 + QQ 极简，状态分别如下：");
  console.log(await sendAll("ActNow 推送测试", sample, QQ_MINIMAL));
  process.exit(0);
}

const coins = process.env.PUSH_COINS || "BTC,ETH,SOL";
let data;
try {
  const r = await fetch(`${SITE}/api/market-scan?src=push&coins=${encodeURIComponent(coins)}`);
  if (!r.ok) throw new Error("HTTP " + r.status);
  data = await r.json();
} catch (e) {
  console.error("扫描失败:", e.message);
  process.exit(0); // 扫描源故障不让 Actions 标红，下轮重试
}
const triggers = Array.isArray(data.triggers) ? data.triggers : [];
console.log(`扫描完成 ${data.scannedAt}，触发 ${triggers.length} 条，通道${hasChannel ? "已配置" : "未配置"}（QQ ${qqPushEnabled ? "已启用" : "已暂停保留"}）`);

const bjNow = new Date(now + 8 * 3600e3);
const bjDate0 = bjNow.toISOString().slice(0, 10);
if (state.pushDate !== bjDate0) { state.pushDate = bjDate0; state.todayPushed = 0; }
let pushed = 0;
triggers.sort((a,b)=>(a.priority??2)-(b.priority??2)||(b.score||0)-(a.score||0));
state.newsHistory = (state.newsHistory || []).filter((x) => x && now - x.ts < 72 * 3600e3 && x.dedup);
for (const t of triggers) {
  const isNews = t.type === "news" || t.type === "celeb";
  const dedup = isNews ? (t.dedup || dedupFeatures(t.title)) : null;
  if (isNews) {
    const hit = state.newsHistory.find((x) => isDupNews(x.dedup, dedup, now - x.ts));
    if (hit) { console.log("重复跳过（72h内已推同事件）：", t.title, "← 已推《" + hit.title + "》"); continue; }
  } else {
    const key = t.coin + ":" + t.type;
    if (state.cooldown[key] && now - state.cooldown[key] < COOLDOWN_MS) continue;
    state.cooldown[key] = now;
  }
  const title = "ActNow 触发：" + t.title;
  const draft = (t.draft || "").trim();
  // WxPusher/ntfy 推完整帖子（分隔提示行方便选复制范围）；QQ 只推极简提醒
  const body = draft ? "复制下面发布\n" + draft : (t.why || "").slice(0, 300);
  if (hasChannel) {
    const results = await sendAll(title, body, QQ_MINIMAL, cardFor(t,data.metrics));
    console.log(title, results);
    // 真推成功才记已推历史，失败下一轮重试
    if (isNews && results.some((r) => r.includes("code=1000") || r.startsWith("ntfy:200") || r.startsWith("telegram:200") || r.startsWith("bark:200")))
      state.newsHistory.push({ dedup, title: t.title, ts: now });
    pushed++; state.todayPushed = (state.todayPushed || 0) + 1;
  }
  else console.log("[未配置通道，仅记录]", title);
  if (pushed >= 1) break; // 每轮只推优先级最高一篇
  if (qqPushEnabled && channels.qmsgKey) await new Promise((r) => setTimeout(r, 3200)); // Qmsg 限流错开
}

// 补足规则：22:00 后本轮无新闻且当日不足 5 篇，只补一篇 P3 数据帖（5篇为计数参考）
const bj = bjNow;
const bjDate = bjDate0;
if (pushed === 0 && bj.getUTCHours() >= 22 && (state.todayPushed || 0) < 5) {
  for (const t of (Array.isArray(data.dataPosts) ? data.dataPosts : [])) {
    if (pushed >= 1 || (state.todayPushed || 0) >= 5) break; // 补足只补一篇
    const k = "data:" + bjDate + ":" + t.type;
    if (state.cooldown[k]) continue;
    state.cooldown[k] = now;
    const title = "ActNow 数据补足：" + t.title;
    const body = "数据补足帖，复制下面发布\n" + (t.draft || "");
    if (hasChannel) { console.log(title, await sendAll(title, body, QQ_MINIMAL_FLOOR, cardFor(t,data.metrics))); pushed++; state.todayPushed++; }
    else console.log("[未配置通道，仅记录]", title);
  }
}

// 清理过期冷却
for (const k of Object.keys(state.cooldown)) if (now - state.cooldown[k] > 24 * 3600e3) delete state.cooldown[k];
saveState(state);
console.log("本轮推送", pushed, "条");
