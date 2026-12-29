// 下属只读通道：Bearer AGENT_MAIL_TOKEN 鉴权，只返回 QQ 邮箱打新线索摘要。
// 不返回邮箱账号、主口令；发件人脱敏。数据源与 qqmail-items 同一 kvdb 桶（15 分钟扫描）。
// 用法: GET /api/qqmail-agent?limit=20&since=<ISO时间>  Header: Authorization: Bearer <token>
const KEYS = { items: "qqmail-items-v1", status: "qqmail-status-v1" };
let cache = { at: 0, payload: null };
const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
async function sha(s){return new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)));}
async function eq(a,b){const[ha,hb]=await Promise.all([sha(a),sha(b)]);let d=0;for(let i=0;i<ha.length;i++)d|=ha[i]^hb[i];return d===0;}
function mask(a){const s=String(a||""),at=s.lastIndexOf("@");return at<1?(s?"***":""):"***@"+s.slice(at+1);}
async function kv(bucket,key){const r=await fetch(`https://kvdb.io/${encodeURIComponent(bucket)}/${key}`,{headers:{accept:"application/json"}});if(r.status===404)return null;if(!r.ok)throw new Error("kvdb-"+r.status);try{return JSON.parse(await r.text());}catch{return null;}}
export async function onRequestGet({request,env}){
  const token=(env.AGENT_MAIL_TOKEN||"").trim(), bucket=(env.QQMAIL_KVDB_BUCKET||"").trim();
  if(!token||!bucket) return json({ok:false,state:"unavailable",message:"agent mail channel not configured",items:[]},503);
  const auth=request.headers.get("authorization")||"";
  const given=auth.startsWith("Bearer ")?auth.slice(7).trim():"";
  if(!given||!(await eq(given,token))) return json({ok:false,state:"unauthorized",items:[]},401);
  const url=new URL(request.url);
  const limit=Math.min(50,Math.max(1,Number(url.searchParams.get("limit"))||20));
  const since=url.searchParams.get("since")||"";
  if(!cache.payload||Date.now()-cache.at>=30000){
    let items,status;
    try{[items,status]=await Promise.all([kv(bucket,KEYS.items),kv(bucket,KEYS.status)]);}
    catch{return json({ok:false,state:"unavailable",message:"邮箱线索暂不可用",items:[]},503);}
    cache={at:Date.now(),payload:{items:Array.isArray(items)?items:[],status:status||null}};
  }
  let list=cache.payload.items.map(it=>({id:String(it.id||""),subject:String(it.subject||"").slice(0,120),snippet:String(it.snippet||"").slice(0,160),fromName:String(it.fromName||"").slice(0,60),fromAddrMasked:mask(it.fromAddr),date:it.date||null,tags:Array.isArray(it.tags)?it.tags.map(String).slice(0,4):[],links:(Array.isArray(it.links)?it.links:[]).slice(0,3),sourceLabel:"邮箱订阅 · 待核实"}));
  if(since) list=list.filter(it=>it.date&&String(it.date)>since);
  const st=cache.payload.status;
  return json({ok:true,state:"ok",count:Math.min(limit,list.length),total:list.length,items:list.slice(0,limit),sync:st?{ok:Boolean(st.ok),lastRunAt:st.lastRunAt||null,lastSuccessAt:st.lastSuccessAt||null,added:Number(st.added||0)}:null,scanIntervalMinutes:15});
}
