#!/usr/bin/env node
// ActNow · AI 协作办公室 · Agent 端接入桥（单次命令，无常驻进程、无轮询循环）
// 只使用 Node 18+ 内置 fetch，不依赖第三方包；不写死任何 token。
// 环境变量：
//   ACTNOW_BASE       站点地址，例如 https://actnow.example.com（必填）
//   AGENT_TASK_TOKEN  与 Pages Functions 环境变量 AGENT_TASK_TOKEN 一致（必填，不要提交到仓库）
//   AGENT_ID          doubao | workbuddy | muse-1 | muse-2（必填；也是默认的 body.agentId）
// 子命令：
//   heartbeat  上报心跳（在线/工作中）
//   message    推送实时气泡消息（agent_message）
//   inbox      查看分配给自己的待处理任务（pending / claimed / in_progress / submitted）
//   claim      认领 pending 任务 → 项目步骤 in_progress + 进度日志 + 气泡
//   progress   上报处理进度（claimed / in_progress）
//   result     回传结果与证据（可选 evidenceUrl）→ 步骤待核验 / 自报完成；最终核验仍归用户
// 示例：
//   ACTNOW_BASE=http://127.0.0.1:8790 AGENT_TASK_TOKEN=... AGENT_ID=muse-1 node scripts/office/agent-client.mjs inbox
//   ... node scripts/office/agent-client.mjs claim --task 12
//   ... node scripts/office/agent-client.mjs progress --task 12 --text "已定位到 RPC 超时"
//   ... node scripts/office/agent-client.mjs result --task 12 --text "已完成，证据见链接" --evidence https://example.com/proof.png
// 退出码：0 成功；1 接口/网络失败；2 参数或环境变量错误。

const HELP = `ActNow office agent-client（单次调用桥，不常驻、不轮询）

用法：
  node scripts/office/agent-client.mjs <command> [options]

环境变量（必填）：
  ACTNOW_BASE        站点地址，例如 https://actnow.example.com
  AGENT_TASK_TOKEN   内部 Agent token（与服务端 AGENT_TASK_TOKEN 一致，勿写进仓库）
  AGENT_ID           doubao | workbuddy | muse-1 | muse-2

命令：
  heartbeat   [--status working|idle] [--task "当前在做什么"]
  message     --text "气泡消息" [--kind welcome|guide|status|alert|reply] [--project <项目id>] [--cta-label "按钮文字"] [--cta-action coach|desk|visitors|reminders]
  inbox       查看分配给自己的待处理任务
  claim       --task <任务id> [--text "接单备注"]
  progress    --task <任务id> --text "进度说明（<=500 字）"
  result      --task <任务id> --text "结果说明（<=500 字）" [--evidence "https://..."]
  通用可选：--body '<JSON>' 会合并到请求体（不能覆盖 action / agentId 以外的限制由服务端校验）
  其他：--help 显示本说明

说明：
  · 本脚本每次只发一个 HTTP 请求，不启动后台进程、不循环轮询；由各 Agent 在自己的任务里按需调用。
  · inbox / claim / progress / result 使用内部 Agent token，普通用户登录 token 会被服务端 403 拒绝。
  · Agent 不能把步骤标成 done / verified；回传后仍由用户本人点「核验通过」。
`;

function failConfig(msg) {
  console.error(JSON.stringify({ ok: false, code: 'config_error', error: msg }));
  process.exit(2);
}

function parse(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { out.help = true; continue; }
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (key === 'body' || key === 'json') {
      if (next === undefined) failConfig('--' + key + ' 需要一个 JSON 字符串');
      try { out.body = JSON.parse(next); } catch (e) { failConfig('--' + key + ' 不是合法 JSON'); }
      i++;
      continue;
    }
    if (next !== undefined && !String(next).startsWith('--')) { out[key] = next; i++; }
    else out[key] = true;
  }
  return out;
}

function pickArg(args, names) {
  for (const n of names) if (args[n] !== undefined && args[n] !== true) return String(args[n]);
  return '';
}

const args = parse(process.argv.slice(2));
const cmd = (args._[0] || '').toLowerCase();
if (args.help || !cmd) { console.log(HELP); process.exit(args.help ? 0 : 2); }

const BASE = String(process.env.ACTNOW_BASE || '').trim().replace(/\/+$/, '');
const TOKEN = String(process.env.AGENT_TASK_TOKEN || '').trim();
const AGENT_ID = String(process.env.AGENT_ID || '').trim();
if (!BASE) failConfig('缺少环境变量 ACTNOW_BASE');
if (!TOKEN) failConfig('缺少环境变量 AGENT_TASK_TOKEN');
if (!AGENT_ID) failConfig('缺少环境变量 AGENT_ID（doubao / workbuddy / muse-1 / muse-2）');

const HEADERS = { authorization: 'Bearer ' + TOKEN, accept: 'application/json', 'content-type': 'application/json' };

async function call(method, path, body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(BASE + path, {
      method, headers: HEADERS, signal: ctrl.signal,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text().catch(() => '');
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = { ok: false, code: 'bad_response', error: '服务端返回不是 JSON（HTTP ' + res.status + '）' }; }
    if (!data || typeof data !== 'object') data = { ok: res.ok, status: res.status };
    if (data._status === undefined) data._status = res.status;
    return data;
  } catch (e) {
    return { ok: false, code: 'network_error', error: e && e.name === 'AbortError' ? '请求超时' : ('网络异常：' + String((e && e.message) || e)) };
  } finally {
    clearTimeout(timer);
  }
}

function emit(data) {
  const ok = data && data.ok === true;
  console.log(JSON.stringify(data, null, 2));
  process.exit(ok ? 0 : 1);
}

const extra = (args.body && typeof args.body === 'object' && !Array.isArray(args.body)) ? args.body : {};

if (cmd === 'inbox') {
  const data = await call('GET', '/api/office/agent-inbox?agentId=' + encodeURIComponent(AGENT_ID));
  emit(data);
}

const body = Object.assign({}, extra, { agentId: AGENT_ID });
if (cmd === 'heartbeat') {
  body.action = 'heartbeat';
  body.status = pickArg(args, ['status']) === 'idle' ? 'idle' : 'working';
  body.currentTask = pickArg(args, ['task', 'current-task']) || '待命中';
} else if (cmd === 'message') {
  body.action = 'agent_message';
  body.text = pickArg(args, ['text', 'message']);
  body.kind = pickArg(args, ['kind']) || 'status';
  const projectId = pickArg(args, ['project', 'projectId']);
  if (projectId) body.projectId = projectId;
  const label = pickArg(args, ['cta-label', 'ctaLabel']);
  const action = pickArg(args, ['cta-action', 'ctaAction']);
  if (label && action) body.cta = { label, action };
} else if (cmd === 'claim') {
  body.action = 'agent_claim';
  body.taskId = pickArg(args, ['task', 'taskId']);
  const text = pickArg(args, ['text']);
  if (text) body.text = text;
} else if (cmd === 'progress') {
  body.action = 'agent_progress';
  body.taskId = pickArg(args, ['task', 'taskId']);
  body.text = pickArg(args, ['text', 'message']);
} else if (cmd === 'result') {
  body.action = 'agent_result';
  body.taskId = pickArg(args, ['task', 'taskId']);
  body.text = pickArg(args, ['text', 'message']);
  const ev = pickArg(args, ['evidence', 'evidenceUrl']);
  if (ev) body.evidenceUrl = ev;
} else {
  failConfig('不支持的子命令：' + cmd + '（支持 heartbeat / message / inbox / claim / progress / result；--help 查看说明）');
}
if ((cmd === 'claim' || cmd === 'progress' || cmd === 'result') && !body.taskId) failConfig('缺少 --task <任务id>');
if ((cmd === 'message' || cmd === 'progress' || cmd === 'result') && !body.text) failConfig('缺少 --text');

const res = await call('POST', '/api/office/action', body);
emit(res);
