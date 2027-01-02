// ActNow 本地在岗心跳脚本回归（Windows PowerShell 5.1+）
// 运行：node scripts/office/presence-local-test.mjs
// 覆盖：模拟四 Agent 心跳 body/Authorization、缺 Agent 不发、坏 token/500 失败且继续、日志不含 token、-DryRun 不发请求、
//      两个 ps1 语法解析、install-local-presence.ps1 -WhatIf 不产生任何副作用。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../..');
const LOCAL_PS = path.join(REPO, 'scripts/office/local-presence.ps1');
const INSTALL_PS = path.join(REPO, 'scripts/office/install-local-presence.ps1');
const PS = process.env.POWERSHELL_EXE || path.join(process.env.SystemRoot || 'C://Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe');
const TOKEN = 'test-secret-token-XYZ-9f8e7d';
const ROLES = {
  doubao: '项目总控 / 任务教练 · 在岗待命',
  workbuddy: '系统与数据 / 收益测算 · 在岗待命',
  'muse-1': '执行员 / 取证 · 在岗待命',
  'muse-2': '监控 / 质检 / 播报 · 在岗待命',
};

const results = [];
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, pass: true });
    console.log('PASS | ' + name + (detail ? ' | ' + detail : '') + ' | ' + (Date.now() - t0) + 'ms');
  } catch (e) {
    const msg = String((e && e.message) || e).split('\n')[0].slice(0, 300);
    results.push({ name, pass: false, detail: msg });
    console.log('FAIL | ' + name + ' | ' + msg);
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'actnow-presence-test-'));
const tokenFile = path.join(tmp, 'agent-token.txt');
fs.writeFileSync(tokenFile, '# local test token file\r\nAGENT_TASK_TOKEN=' + TOKEN + '\r\nOTHER_SETTING=keep-out\r\n', 'utf8');
const badTokenFile = path.join(tmp, 'bad-token.txt');
fs.writeFileSync(badTokenFile, '# no token here\r\nOTHER=1\r\n', 'utf8');

const requests = [];
let serverConfig = { mode: 'ok', failAgent: null };
const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/api/office/action') {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'not found' }));
    return;
  }
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw); } catch (e) { body = { _badJson: raw.slice(0, 80) }; }
    requests.push({ headers: req.headers, body });
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const auth = String(req.headers.authorization || '');
    if (serverConfig.mode === 'badToken' || auth !== 'Bearer ' + TOKEN) {
      send(401, { ok: false, code: 'unauthorized', error: 'bad token' });
      return;
    }
    if (serverConfig.mode === '500' || (serverConfig.failAgent && body.agentId === serverConfig.failAgent)) {
      send(500, { ok: false, code: 'boom', error: 'server down' });
      return;
    }
    send(200, { ok: true, agent: { id: body.agentId, online: true, status: body.status, currentTask: body.currentTask } });
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const mockBase = 'http://127.0.0.1:' + server.address().port;

let logSeq = 0;
function newLog() { logSeq++; return path.join(tmp, 'presence-' + logSeq + '.log'); }
// 必须异步 spawn：若用 spawnSync 会阻塞同进程 mock HTTP 服务的事件循环，导致请求无法到达而超时
function runPS(psArgs, envExtra) {
  const env = Object.assign({}, process.env, envExtra || {});
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) delete env[k];
  env.NO_PROXY = '127.0.0.1,localhost';
  return new Promise((resolve) => {
    const child = spawn(PS, psArgs, { env, windowsHide: true });
    let stdout = '', stderr = '';
    let done = false;
    const finish = (r) => { if (done) return; done = true; clearTimeout(timer); resolve(r); };
    const timer = setTimeout(() => { try { child.kill(); } catch (e) { /* ignore */ } finish({ status: null, signal: 'TIMEOUT', stdout, stderr }); }, 30000);
    child.stdout.on('data', (d) => { stdout += String(d); });
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('close', (code, signal) => finish({ status: code, signal, stdout, stderr }));
    child.on('error', (e) => finish({ status: null, error: e, stdout, stderr }));
  });
}
function runScript(file, args, envExtra) {
  return runPS(['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file].concat(args), envExtra);
}
async function runPresence(extraArgs, opts) {
  const o = opts || {};
  const log = o.log || newLog();
  const tf = o.tokenFile || tokenFile;
  const args = ['-BaseUrl', mockBase, '-TokenFile', tf, '-LogFile', log].concat(extraArgs || []);
  const r = await runScript(LOCAL_PS, args, o.env);
  let logText = '';
  try { logText = fs.readFileSync(log, 'utf8').replace(/^\uFEFF/, ''); } catch (e) { /* ignore */ }
  return { r, log, logText, out: String(r.stdout || ''), err: String(r.stderr || '') };
}
function reset() { requests.length = 0; serverConfig = { mode: 'ok', failAgent: null }; }
function assertNoToken(obj, label) {
  const joined = [obj.logText || '', obj.out || '', obj.err || ''].join('\n');
  assert(!joined.includes(TOKEN), label + ' 日志/输出泄露了 token');
}

try {
  await step('PowerShell 语法解析：local-presence.ps1 与 install-local-presence.ps1 可加载且无语法错误', async () => {
    for (const f of [LOCAL_PS, INSTALL_PS]) {
      const escaped = f.replace(/'/g, "''");
      const code = "$errs=$null; [System.Management.Automation.Language.Parser]::ParseFile('" + escaped + "',[ref]$null,[ref]$errs)|Out-Null; if($errs -and $errs.Count -gt 0){ $errs | ForEach-Object { Write-Output $_.Message }; exit 1 } else { Write-Output 'PARSE_OK'; exit 0 }";
      const r = await runPS(['-NoProfile', '-NonInteractive', '-Command', code]);
      assert(r.status === 0 && /PARSE_OK/.test(r.stdout || ''), path.basename(f) + ' 语法解析失败: ' + (r.stdout || '') + (r.stderr || ''));
    }
    return '2 个 ps1 ParseFile 通过';
  });

  await step('-Simulate 四 Agent：4 次 heartbeat 全部发出，body/Authorization 正确，日志成功且不含 token', async () => {
    reset();
    const res = await runPresence(['-Simulate', 'doubao,workbuddy,muse-1,muse-2']);
    assert(res.r.status === 0, '应退出 0: ' + res.r.status + ' ' + res.err);
    assert(requests.length === 4, '应发 4 次 heartbeat: ' + requests.length);
    const ids = requests.map((q) => q.body.agentId);
    assert(['doubao', 'workbuddy', 'muse-1', 'muse-2'].every((id) => ids.includes(id)) && new Set(ids).size === 4, 'agentId 不完整: ' + JSON.stringify(ids));
    for (const q of requests) {
      assert(q.headers.authorization === 'Bearer ' + TOKEN, 'Authorization 头不符: ' + q.headers.authorization);
      assert(q.body.action === 'heartbeat' && q.body.status === 'idle', 'body 动作/状态不符: ' + JSON.stringify(q.body));
      assert(q.body.currentTask === ROLES[q.body.agentId], q.body.agentId + ' currentTask 不符: ' + q.body.currentTask);
    }
    assert((res.logText.match(/heartbeat ok/g) || []).length === 4, '日志应有 4 条成功: ' + res.logText);
    for (const id of Object.keys(ROLES)) assert(res.logText.includes('agent=' + id), '日志缺少 ' + id);
    assertNoToken(res, '四 Agent 成功');
    return '4 请求/4 成功日志；currentTask=角色 · 在岗待命；token 仅出现在 Authorization';
  });

  await step('-Simulate 部分 Agent（doubao,workbuddy）：只发 2 次，缺失的 muse-1/muse-2 不发请求', async () => {
    reset();
    const res = await runPresence(['-Simulate', 'doubao,workbuddy']);
    assert(res.r.status === 0, '应退出 0: ' + res.r.status);
    const ids = requests.map((q) => q.body.agentId).sort();
    assert(ids.length === 2 && ids[0] === 'doubao' && ids[1] === 'workbuddy', '应只发 doubao/workbuddy: ' + JSON.stringify(ids));
    assert((res.logText.match(/heartbeat ok/g) || []).length === 2 && !/agent=muse-/.test(res.logText), '日志应只记 2 个成功: ' + res.logText);
    assertNoToken(res, '部分 Agent');
    return '仅 doubao/workbuddy 2 请求 2 成功；muse-1/muse-2 未发送';
  });

  await step('-Simulate 无有效 Agent（none）：0 请求、退出 0、日志记跳过不造假在线', async () => {
    reset();
    const res = await runPresence(['-Simulate', 'none']);
    assert(res.r.status === 0, '无 Agent 在线应退出 0: ' + res.r.status);
    assert(requests.length === 0, '不应发请求: ' + requests.length);
    assert(/no online agents/i.test(res.logText), '日志应记录无在线 Agent: ' + res.logText);
    assertNoToken(res, '无 Agent');
    return '0 请求 / exit 0 / log skip';
  });

  await step('坏 token（服务端 401）：退出码 1，四个 Agent 仍全部尝试并记失败，日志/输出不含 token', async () => {
    reset();
    serverConfig = { mode: 'badToken', failAgent: null };
    const res = await runPresence(['-Simulate', 'doubao,workbuddy,muse-1,muse-2']);
    assert(res.r.status === 1, '失败应退出 1: ' + res.r.status);
    assert(requests.length === 4, '坏 token 也应逐个尝试 4 次: ' + requests.length);
    assert((res.logText.match(/heartbeat FAILED/g) || []).length === 4, '日志应有 4 条失败: ' + res.logText);
    assert(/status=401/.test(res.logText), '日志应记录 HTTP 401: ' + res.logText);
    assertNoToken(res, '坏 token');
    return '4 请求均 401；exit=1；4 条 FAILED 日志；无 token 泄露';
  });

  await step('单 Agent 500：muse-1 失败但其余 3 个继续成功，退出码 1', async () => {
    reset();
    serverConfig = { mode: 'ok', failAgent: 'muse-1' };
    const res = await runPresence(['-Simulate', 'doubao,workbuddy,muse-1,muse-2']);
    assert(res.r.status === 1, '存在失败应退出 1: ' + res.r.status);
    assert(requests.length === 4, '应处理全部 4 个 Agent: ' + requests.length);
    assert((res.logText.match(/heartbeat ok/g) || []).length === 3, '应记 3 条成功: ' + res.logText);
    assert(/heartbeat FAILED agent=muse-1 status=500/.test(res.logText), '应记 muse-1 500 失败: ' + res.logText);
    for (const id of ['doubao', 'workbuddy', 'muse-2']) assert(new RegExp('heartbeat ok agent=' + id).test(res.logText), id + ' 应继续成功');
    assertNoToken(res, '单 Agent 500');
    return 'muse-1 500 失败；doubao/workbuddy/muse-2 成功；exit=1';
  });

  await step('-DryRun：识别 4 个在线 Agent 但 0 请求、退出 0、日志记录 dry-run 计划', async () => {
    reset();
    const res = await runPresence(['-Simulate', 'doubao,workbuddy,muse-1,muse-2', '-DryRun']);
    assert(res.r.status === 0, 'DryRun 应退出 0: ' + res.r.status);
    assert(requests.length === 0, 'DryRun 不应发请求: ' + requests.length);
    assert((res.logText.match(/DRY-RUN would heartbeat/g) || []).length === 4, '日志应有 4 条 dry-run: ' + res.logText);
    assertNoToken(res, 'DryRun');
    return '0 请求 / exit 0 / 4 条 DRY-RUN 日志';
  });

  await step('TokenFile 缺少 AGENT_TASK_TOKEN 行：退出码 1、0 请求、不打印 token', async () => {
    reset();
    const res = await runPresence(['-Simulate', 'doubao'], { tokenFile: badTokenFile });
    assert(res.r.status === 1, '缺少 token 应退出 1: ' + res.r.status);
    assert(requests.length === 0, '缺少 token 不应发请求: ' + requests.length);
    assert(/AGENT_TASK_TOKEN/.test(res.logText), '应记录缺 token 错误: ' + res.logText);
    return 'exit=1 / 0 请求 / 清晰错误日志';
  });

  await step('install-local-presence.ps1 -WhatIf：输出装配计划且不复制文件/不注册任务/不运行心跳', async () => {
    reset();
    const fakeLocal = path.join(tmp, 'fake-localappdata');
    fs.mkdirSync(fakeLocal, { recursive: true });
    const r = await runScript(INSTALL_PS, ['-TokenFile', tokenFile, '-BaseUrl', mockBase, '-IntervalMinutes', '2', '-TaskName', 'ActNow Agent Presence Test', '-WhatIf'], { LOCALAPPDATA: fakeLocal });
    assert(r.status === 0, 'WhatIf 应退出 0: ' + r.status + ' ' + r.stderr);
    const out = String(r.stdout || '');
    assert(/Plan: TaskName=ActNow Agent Presence Test/.test(out) && /IntervalMinutes=2/.test(out), 'WhatIf 应输出装配计划: ' + out.slice(0, 400));
    assert(/WHATIF copy/.test(out) && /WHATIF no changes made/.test(out), 'WhatIf 应输出 WHATIF 预览行: ' + out.slice(0, 500));
    assert(!fs.existsSync(path.join(fakeLocal, 'ActNow', 'agent-presence')), 'WhatIf 不应创建安装目录');
    assert(requests.length === 0, 'WhatIf 不应发心跳请求: ' + requests.length);
    assert(!out.includes(TOKEN) && !String(r.stderr || '').includes(TOKEN), 'WhatIf 输出不应含 token');
    return '输出 Plan + WHATIF 计划；未创建目录、未发请求、无 token';
  });

  await step('install-local-presence.ps1 参数校验：重复周期 ≥300s（5 分钟）被拒绝且无副作用', async () => {
    reset();
    const fakeLocal = path.join(tmp, 'fake-localappdata2');
    fs.mkdirSync(fakeLocal, { recursive: true });
    const r = await runScript(INSTALL_PS, ['-TokenFile', tokenFile, '-BaseUrl', mockBase, '-IntervalMinutes', '5', '-WhatIf'], { LOCALAPPDATA: fakeLocal });
    assert(r.status !== 0, 'IntervalMinutes=5 应被拒绝');
    assert(/1\.\.4|300s|IntervalMinutes/.test(String(r.stderr || '') + String(r.stdout || '')), '应提示周期限制: ' + (String(r.stderr || '') + String(r.stdout || '')).slice(0, 300));
    assert(requests.length === 0, '校验失败不应发请求');
    return 'IntervalMinutes=5 被拒绝（需 1..4 分钟 < 300s）';
  });
} finally {
  server.close();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
}

const passed = results.filter((r) => r.pass).length;
const failed = results.length - passed;
console.log('\n==== PRESENCE LOCAL TEST: ' + passed + ' passed, ' + failed + ' failed ====');
process.exit(failed ? 1 : 0);
