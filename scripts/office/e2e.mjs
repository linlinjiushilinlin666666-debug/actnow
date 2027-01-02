// AI 协作办公室 · 端到端验收（真实 Pages Functions + PGlite Postgres + 模型桩 + 无头 Chrome）
// 运行：node scripts/office/e2e.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startRuntime } from '../handoff/runtime.mjs';
import { DARKHORSE, ACTIVE_PROJECT, BUBBLE_PROJECT, LIVE_PROJECT, LOOP_PROJECT, CHAT_PROJECT, P5_PROJECT, P5_MOBILE_PROJECT } from './fixtures.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../..');
const SHOTS = path.join(REPO, 'docs', 'office-test');
fs.mkdirSync(SHOTS, { recursive: true });

const OWNER_EMAIL = 'office-e2e@test.local';
const OWNER_PASSWORD = 'Passw0rd!23';
const AGENT_TOKEN = 'local-agent-task-token';

// 分段执行入口（不删减任何断言）：
//   E2E_ONLY=<序号|名称子串|逗号分隔列表>  只跑匹配的步骤（如 E2E_ONLY=29,30,31 或 E2E_ONLY=自动轮询）
//   E2E_FROM=<序号|名称子串>               从第一个匹配步骤起一直跑到结尾（如 E2E_FROM=29 / E2E_FROM=自动轮询）
//   E2E_SOFTWARE_GL=1                      显式回退软件渲染；默认使用系统 Chrome 硬件渲染（不强制 --disable-gpu / swiftshader）
// 例：E2E_ONLY="393px 手机端：默认折叠" node scripts/office/e2e.mjs
const E2E_ONLY_RAW = String(process.env.E2E_ONLY || '').trim();
const E2E_FROM_RAW = String(process.env.E2E_FROM || '').trim();
const E2E_ONLY_TOKENS = E2E_ONLY_RAW ? E2E_ONLY_RAW.split(',').map((x) => x.trim()).filter(Boolean) : [];
const E2E_FILTERING = !!(E2E_ONLY_RAW || E2E_FROM_RAW);
let stepSeq = 0;
let fromMatched = !E2E_FROM_RAW;
const skipped = [];
const runStartedAt = Date.now();
const forcedStepIdx = new Set();
function tokenMatchesStep(token, idx, name) {
  if (/^\d+$/.test(token)) return Number(token) === idx;
  const m = /^(\d+)-(\d+)$/.exec(token);
  if (m) return idx >= Number(m[1]) && idx <= Number(m[2]);
  return name.includes(token);
}
// 豆包手机段依赖桌面段写出的对话/步骤状态；P5 手机段依赖桌面段创建的用户。独立只跑后者时自动带上前置步骤。
if (E2E_ONLY_TOKENS.some((t) => tokenMatchesStep(t, 34, '豆包对话教练（393px 手机 + ?nogl=1 降级）：输入框/发送按钮可点、无横向溢出、主按钮可达可点；降级卡片内对话可用'))) forcedStepIdx.add(33);
if (E2E_ONLY_TOKENS.some((t) => tokenMatchesStep(t, 37, 'P5 自媒体流程模板（393px 手机端）：套用按钮与确认框可点不溢出 → 套用后 8 步无横向滚动 → 教练面板显示第 1/8 步与证据提示'))) forcedStepIdx.add(36);
function shouldRunStep(idx, name) {
  if (!E2E_FILTERING) return true;
  if (forcedStepIdx.has(idx)) return true;
  const onlyHit = E2E_ONLY_TOKENS.some((t) => tokenMatchesStep(t, idx, name));
  if (E2E_FROM_RAW && !fromMatched && tokenMatchesStep(E2E_FROM_RAW, idx, name)) fromMatched = true;
  return onlyHit || (E2E_FROM_RAW && fromMatched);
}

const results = [];
function log(...a) { console.log(...a); }
async function step(name, fn) {
  const idx = ++stepSeq;
  if (!shouldRunStep(idx, name)) { skipped.push({ index: idx, name }); return null; }
  const t0 = Date.now();
  try {
    const detail = await fn();
    const ms = Date.now() - t0;
    results.push({ index: idx, name, pass: true, detail: detail || '', ms });
    log('PASS | [' + idx + '] ' + name + (detail ? ' | ' + detail : '') + ' | ' + ms + 'ms');
    return true;
  } catch (e) {
    const ms = Date.now() - t0;
    const msg = String((e && e.message) || e).split('\n')[0].slice(0, 300);
    results.push({ index: idx, name, pass: false, detail: msg, ms });
    log('FAIL | [' + idx + '] ' + name + ' | ' + msg + ' | ' + ms + 'ms');
    if (process.env.E2E_DEBUG) log('DEBUG STACK | ' + name + ' | ' + String((e && e.stack) || e).replace(/\n/g, ' <= ').slice(0, 900));
    return false;
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

const rt = await startRuntime({});
const BASE = rt.pagesUrl;
let browser;

try {
  const ownerUser = rt.supabase.createConfirmedUser(OWNER_EMAIL, OWNER_PASSWORD, [DARKHORSE, ACTIVE_PROJECT]);
  const ownerToken = rt.supabase.signIn(OWNER_EMAIL, OWNER_PASSWORD).access_token;
  const ownerApi = async (action, body) => {
    const r = await fetch(BASE + '/api/project-handoff', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ownerToken }, body: JSON.stringify(Object.assign({ action }, body || {})) });
    return { status: r.status, j: await r.json().catch(() => ({})) };
  };
  const chatApi = (body) => fetch(BASE + '/api/project-handoff-chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => ({})) }));
  const pubApi = (token, code) => fetch(BASE + '/api/project-handoff-public?token=' + encodeURIComponent(token) + '&inviteCode=' + encodeURIComponent(code)).then(async (r) => ({ status: r.status, j: await r.json().catch(() => ({})) }));
  const heartbeat = (agentId, status, currentTask) => fetch(BASE + '/api/office/action', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + AGENT_TOKEN },
    body: JSON.stringify({ action: 'heartbeat', agentId, status, currentTask }),
  }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => ({})) }));
  function storedProject(id) {
    const u = rt.supabase.getUserByEmail(OWNER_EMAIL);
    return ((u.user_metadata && u.user_metadata.actnow_projects) || []).find((p) => p && p.id === id) || null;
  }

  const chromeCandidates = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
  const chromePath = chromeCandidates.find((p) => { try { return fs.existsSync(p); } catch (e) { return false; } });
  const softwareGl = process.env.E2E_SOFTWARE_GL === '1';
  const launchArgs = ['--no-sandbox'];
  if (softwareGl) launchArgs.push('--disable-gpu', '--enable-unsafe-swiftshader', '--use-angle=swiftshader');
  browser = await chromium.launch({
    ...(chromePath ? { executablePath: chromePath } : {}),
    headless: true,
    args: launchArgs,
  });
  log('浏览器：' + (chromePath || 'Playwright 内置 Chromium') + ' · ' + (softwareGl ? '软件渲染回退（E2E_SOFTWARE_GL=1）' : '系统 Chrome 硬件渲染（默认）') + (E2E_FILTERING ? ' · 分段 E2E_ONLY=' + E2E_ONLY_RAW + ' E2E_FROM=' + E2E_FROM_RAW : ''));
  const allErrors = [];
  async function newCtx(viewport, token, email) {
    const ctx = await browser.newContext({ viewport: viewport || { width: 1440, height: 900 }, serviceWorkers: 'block' });
    ctx.setDefaultTimeout(60000); ctx.setDefaultNavigationTimeout(120000);
    await ctx.route('**/*', (route) => {
      const u = route.request().url();
      if (u.startsWith(BASE) || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
      return route.abort();
    });
    await ctx.addInitScript(([tk, em]) => {
      try { if (tk && !localStorage.getItem('actnow-auth-v1')) localStorage.setItem('actnow-auth-v1', JSON.stringify({ accessToken: tk, refreshToken: 'rt_seed', email: em })); } catch (e) { /* ignore */ }
    }, [token, email]);
    return ctx;
  }
  function watch(page, label) {
    page.on('pageerror', (e) => allErrors.push(label + ' pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') { const t = m.text(); if (!/ERR_ABORTED|Failed to load resource|net::ERR/.test(t)) allErrors.push(label + ' console: ' + t); } });
  }
  const waitReady = async (page) => {
    await page.waitForFunction(() => window.__actnowOfficeTest && window.__actnowOfficeTest.state().data, null, { timeout: 60000 });
    await page.waitForFunction(() => window.Office3D && (window.Office3D.ready || window.Office3D.failed), null, { timeout: 60000 }).catch(() => {});
  };
  const kpi = async (page, key) => (await page.textContent('.of-kpi[data-key="' + key + '"] b')).trim();
  const closeDrawer = async (page) => {
    const open = await page.evaluate(() => { const d = document.getElementById('ofDrawer'); return d && !d.hidden; });
    if (open) { await page.click('#ofDrawer [data-of="close-drawer"]'); await page.waitForTimeout(150); }
  };
  const toastText = async (page) => page.evaluate(() => (document.getElementById('ofToast') || {}).textContent || '');

  /* ================================================================ 1. 桌面：打开办公室 */
  const ownerCtx = await newCtx({ width: 1440, height: 900 }, ownerToken, OWNER_EMAIL);
  const page = await ownerCtx.newPage();
  watch(page, 'office-desktop');
  page.on('dialog', async (d) => { try { await d.accept(''); } catch (e) { /* ignore */ } });
  await page.goto(BASE + '/office.html?poll=600000', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await waitReady(page);

  await step('办公室真实数据加载：KPI 全部来自项目记录（进行中 1 / 即将到期 1），无演示假数字', async () => {
    const txt = await page.evaluate(() => document.getElementById('ofApp').innerText);
    assert(!/今日交付|通过率|平均审核耗时|待审核 6|演示模式|小策|小研|小文|小设|小码|小检/.test(txt), '页面出现了原型演示假数据/假员工');
    assert(await kpi(page, 'active') === '1', '进行中项目应为 1（测试网），实际 ' + await kpi(page, 'active'));
    assert(await kpi(page, 'due') === '1', '即将到期应为 1，实际 ' + await kpi(page, 'due'));
    assert(await kpi(page, 'pendingOwner') === '0' && await kpi(page, 'pendingFeedback') === '0', '初始待确认/待审核应为 0');
    const names = await page.$$eval('#ofQueueList .of-pj-name', (els) => els.map((e) => e.textContent.trim()));
    assert(names.length === 2 && names.some((n) => /DarkHorse/.test(n)) && names.some((n) => /测试网交互/.test(n)), '项目队列应显示 2 个真实项目: ' + names.join('|'));
    const d3 = await page.evaluate(() => ({ ready: !!(window.Office3D && window.Office3D.ready), failed: !!(window.Office3D && window.Office3D.failed), fallback: !document.getElementById('of3dFallback').hidden }));
    assert(d3.ready && !d3.failed, '3D 场景未就绪: ' + JSON.stringify(d3));
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(SHOTS, '01-office-overview.png') });
    return 'KPI 进行中=1 待你确认=0 反馈=0 阻塞=0 到期=1；项目 2 个；3D ready';
  });

  await step('Agent 在岗：仅展示 4 个内部 Agent（排除 owner「你」），无心跳全部离线；真实心跳后 Muse-1 变在线/工作中', async () => {
    let agents = await page.$$eval('#ofTeamList .of-agent', (els) => els.map((e) => ({ text: e.innerText.replace(/\s+/g, ' '), cls: e.className })));
    assert(agents.length === 4, '在岗面板应只展示 4 个内部 Agent: ' + agents.length);
    assert(!agents.some((a) => /人工负责人|最终审核官|(^|\s)你(\s|$)/.test(a.text)), '在岗面板不应展示 owner「你」: ' + JSON.stringify(agents.map((a) => a.text)));
    assert(await page.textContent('#ofTeamOnline') === '0 / 4 在线', '初始在岗摘要应为 0 / 4 在线: ' + await page.textContent('#ofTeamOnline'));
    assert(agents.every((a) => /离线/.test(a.text) && !/online/.test(a.cls)), '无心跳时应全部离线: ' + JSON.stringify(agents.map((a) => a.text)));
    const hb = await heartbeat('muse-1', 'working', '排查每日领取提醒');
    assert(hb.status === 200 && hb.j.ok, '心跳失败: ' + JSON.stringify(hb.j));
    await page.click('#ofRefresh');
    await page.waitForFunction(() => /在线/.test(document.getElementById('ofTeamOnline').textContent) && /1 \/ 4 在线/.test(document.getElementById('ofTeamOnline').textContent), null, { timeout: 60000 });
    agents = await page.$$eval('#ofTeamList .of-agent', (els) => els.map((e) => ({ text: e.innerText.replace(/\s+/g, ' '), cls: e.className })));
    assert(agents.length === 4, '心跳后在岗面板仍应只展示 4 个内部 Agent: ' + agents.length);
    const m1 = agents.find((a) => /Muse-1/.test(a.text));
    assert(m1 && /online/.test(m1.cls) && /工作中/.test(m1.text) && /排查每日领取提醒/.test(m1.text), 'Muse-1 心跳后应在线/工作中: ' + JSON.stringify(m1));
    const m2 = agents.find((a) => /Muse-2/.test(a.text));
    assert(m2 && /离线/.test(m2.text) && !/online/.test(m2.cls), 'Muse-2 未心跳仍应离线');
    await page.screenshot({ path: path.join(SHOTS, '02-office-agent-online.png') });
    return '在岗面板仅 4 个内部 Agent（无 owner「你」）初始 0/4 全离线 → 心跳后 Muse-1 在线（工作中）· 1/4 在线';
  });

  await step('黑马作战桌：真实记录字段 + 4 类角色 + 7 步 + 收益「不可估值」+ 周期领取提醒', async () => {
    await page.click('#ofQueueList .of-pj:has-text("DarkHorse")');
    await page.waitForSelector('#ofDrawer:not([hidden]) .of-roles', { timeout: 60000 });
    const text = await page.evaluate(() => document.getElementById('ofDrawer').innerText);
    assert(/DarkHorse Genesis/.test(text), '作战桌标题缺少项目名');
    // 角色默认值
    const roles = await page.$$eval('#ofDrawer .of-role', (els) => els.map((e) => e.querySelector('small').textContent.trim() + '=' + e.querySelector('select').value));
    for (const want of ['记录人=doubao', '总控=doubao', '通知人=muse-2', '收益测算=workbuddy', '执行=muse-1', '教练=doubao', '质检=muse-2']) assert(roles.includes(want), '角色分派缺少 ' + want + '；实际 ' + roles.join(','));
    // 步骤
    const steps = await page.$$eval('#ofDrawer .of-steps .of-step', (els) => els.length);
    assert(steps === 7, '作战桌应显示 7 步，实际 ' + steps);
    // 收益卡片
    assert(/已实现现金\s*—/.test(text.replace(/\n/g, ' ')) || /已实现现金—/.test(text.replace(/\s+/g, '')), '已实现应为 —');
    assert(/预计现金收益\s*不可估值/.test(text.replace(/\n/g, ' ')) || /不可估值/.test(text), '预计现金收益应显示不可估值');
    assert(/未发币、无公开价格/.test(text), '应显示不可估值原因（未发币、无公开价格）');
    assert(/1,000 马蹄铁/.test(text) && /算力 110/.test(text), '收益条目应来自真实奖励文本');
    assert(/已领取/.test(text) && /待发放/.test(text) && /周期产出/.test(text), '应区分已领取 / 待发放 / 周期产出');
    assert(/25 马蹄铁/.test(text), '应显示每日约 25 马蹄铁');
    // 提醒
    const rem = await page.$$eval('#ofDrawer .of-rem', (els) => els.map((e) => e.innerText.replace(/\s+/g, ' ')));
    assert(rem.some((t) => /每日 \/ 周期领取/.test(t) && /25 马蹄铁/.test(t)), '缺少每日/周期领取提醒: ' + JSON.stringify(rem));
    assert(rem.some((t) => /待发放/.test(t) && /UDA/.test(t)), '缺少 UDA 待发放提醒');
    assert(/子权益状态/.test(text) && /主任务/.test(text), '缺少主任务 / 子权益拆分');
    assert(!/\$[1-9]/.test(text.replace(/已投入\s*\$0/, '')), '不应出现虚构的收益金额');
    await page.screenshot({ path: path.join(SHOTS, '03-owner-desk.png') });
    return '7 步 / 7 角色 / 已实现 — / 预计现金收益 不可估值（未发币、无公开价格）/ 提醒 2 条';
  });

  await step('角色分派可配置：总控改为 WorkBuddy → 保存 → 记录写回并带指派时间与操作人', async () => {
    await page.selectOption('#ofDrawer select[data-key="director"]', 'workbuddy');
    await page.click('#ofDrawer [data-of="save-roles"]');
    await page.waitForFunction(() => /已保存分派/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 60000 });
    const saved = storedProject(DARKHORSE.id);
    assert(saved.roles.director === 'workbuddy', '记录里 director 应为 workbuddy，实际 ' + saved.roles.director);
    assert(saved.roleMeta.director.assignedBy === 'owner' && !!saved.roleMeta.director.assignedAt, '缺少指派时间/操作人');
    assert(saved.roles.coach === 'doubao' && saved.roles.estimator === 'workbuddy' && saved.roles.executor === 'muse-1', '其它角色不应被改动');
    return 'director→WorkBuddy；roleMeta.assignedBy=owner；其余角色不变';
  });

  await step('教练面板：显示 7 步流程与当前步骤；「卡住了」→ 状态 blocked → 指派 Muse-1 → 进度日志真实入库 → 顶部紧急提醒 + KPI 阻塞', async () => {
    await page.click('#ofDrawer .of-dtab:has-text("教练")');
    await page.waitForSelector('#ofDrawer .of-coach-card', { timeout: 60000 });
    const body = await page.evaluate(() => document.getElementById('ofDrawer').innerText);
    assert(/全部 7 步已走完/.test(body), '已完成项目应提示全部 7 步已走完');
    assert(/豆包 · 任务教练/.test(body), '教练应为豆包');
    const chips = await page.$$eval('#ofDrawer .of-stepchip', (els) => els.length);
    assert(chips === 7, '应显示 7 个步骤 chip，实际 ' + chips);
    await page.click('#ofDrawer .of-stepchip[data-step="s7"]');
    await page.fill('#ofCoachText', '每日领取总是忘记，想要自动提醒');
    await page.click('#ofDrawer [data-of="coach"][data-op="stuck"]');
    await page.waitForFunction(() => /已记录卡住/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 60000 });
    await page.waitForFunction(() => /卡在/.test(document.getElementById('ofEvents').textContent) && /DarkHorse|设置每日领取提醒/.test(document.getElementById('ofEvents').textContent), null, { timeout: 60000 });
    // 页面状态
    const drawer = await page.evaluate(() => document.getElementById('ofDrawer').innerText);
    assert(/卡住 · Muse-1/.test(drawer), '步骤状态应显示 卡住 · Muse-1: ' + drawer.replace(/\s+/g, ' ').slice(0, 500));
    assert(/上报卡住/.test(drawer) && /每日领取总是忘记/.test(drawer) && /下一步：已生成阻塞任务并指派 Muse-1/.test(drawer), '进度日志未显示完整（上报人/文字/下一步）');
    assert(await kpi(page, 'blocked') === '1', 'KPI 阻塞应为 1，实际 ' + await kpi(page, 'blocked'));
    const ev = await page.evaluate(() => document.getElementById('ofEvents').innerText);
    assert(/卡在/.test(ev) && /DarkHorse|设置每日领取提醒/.test(ev), '顶部应出现紧急阻塞提醒: ' + ev);
    // 真实入库
    const saved = storedProject(DARKHORSE.id);
    const s7 = saved.stepsTrack.find((s) => s.id === 's7');
    const lastLog = saved.progressLogs[saved.progressLogs.length - 1];
    assert(s7.status === 'blocked' && s7.assignee === 'muse-1', '记录里 s7 应为 blocked + muse-1: ' + JSON.stringify(s7));
    assert(lastLog.kind === 'stuck' && lastLog.actor === 'owner' && lastLog.actorName === '你' && lastLog.assignee === 'muse-1' && lastLog.status === 'open' && !!lastLog.at && /自动提醒/.test(lastLog.text) && /Muse-1/.test(lastLog.next), '入库日志字段不完整: ' + JSON.stringify(lastLog));
    await page.screenshot({ path: path.join(SHOTS, '04-coach-stuck.png') });
    return 's7: done→blocked（指派 Muse-1）；日志 ' + lastLog.id + ' 带 at/actor/next；KPI 阻塞=1；顶部提醒出现';
  });

  await step('教练「我做完了」：无证据=自报完成待补证据；有证据=待核验；核验通过=已完成并推进；让 Muse 代做=指派 Muse-1', async () => {
    await page.click('#ofDrawer [data-of="close-drawer"]').catch(() => {});
    await page.click('#ofQueueList .of-pj:has-text("测试网交互")');
    await page.waitForSelector('#ofDrawer .of-roles', { timeout: 60000 });
    await page.click('#ofDrawer .of-dtab:has-text("教练")');
    await page.waitForSelector('#ofDrawer .of-coach-card', { timeout: 60000 });
    assert(/当前第 1 步 \/ 共 3 步/.test(await page.evaluate(() => document.getElementById('ofDrawer').innerText)), '测试网项目当前应是第 1 步 / 共 3 步');
    // 1) 无证据「我做完了」（不填说明，验证默认文案「用户自报完成，待补证据」）
    await page.fill('#ofCoachText', '');
    await page.fill('#ofCoachEvidence', '');
    await page.click('#ofDrawer [data-of="coach"][data-op="done"]');
    await page.waitForFunction(() => /用户自报完成，待补证据/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 60000 });
    await page.waitForFunction(() => /自报完成 · 待补证据/.test(document.getElementById('ofDrawer').innerText), null, { timeout: 60000 });
    let saved = storedProject(ACTIVE_PROJECT.id);
    assert(saved.stepsTrack[0].status === 'self_reported', '无证据应为 self_reported: ' + saved.stepsTrack[0].status);
    assert(/待补证据/.test(saved.progressLogs[saved.progressLogs.length - 1].text), '日志应说明待补证据');
    // 2) 非法证据链接被拒
    await page.fill('#ofCoachEvidence', 'javascript:alert(1)');
    await page.click('#ofDrawer [data-of="coach"][data-op="done"]');
    await page.waitForFunction(() => /http:\/\/ 或 https:\/\//.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 60000 });
    // 3) 带证据「我做完了」→ 待核验
    await page.fill('#ofCoachEvidence', 'https://example.com/proof/s1.png');
    await page.fill('#ofCoachText', '水龙头领取成功截图');
    await page.click('#ofDrawer [data-of="coach"][data-op="done"]');
    await page.waitForFunction(() => /完成并附证据，待核验/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 60000 });
    await page.waitForFunction(() => /待核验/.test(document.getElementById('ofDrawer').innerText), null, { timeout: 60000 });
    saved = storedProject(ACTIVE_PROJECT.id);
    assert(saved.stepsTrack[0].status === 'verify_pending' && saved.stepsTrack[0].evidenceUrl === 'https://example.com/proof/s1.png', '带证据应为 verify_pending 并记录链接');
    // 4) 核验通过 → 已完成 + 推进到 s2
    await page.click('#ofDrawer [data-of="coach"][data-op="verify"]');
    await page.waitForFunction(() => /核验通过，已推进/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 60000 });
    await page.waitForFunction(() => /当前第 2 步 \/ 共 3 步/.test(document.getElementById('ofDrawer').innerText), null, { timeout: 60000 });
    saved = storedProject(ACTIVE_PROJECT.id);
    assert(saved.stepsTrack[0].status === 'done' && saved.stepsTrack[0].verifiedBy === 'owner' && !!saved.stepsTrack[0].completedAt, '核验通过后应 done + verifiedBy=owner');
    assert(saved.currentStepId === 's2', '当前步骤应推进到 s2: ' + saved.currentStepId);
    // 5) 让 Muse 代做 → blocked + assignee muse-1
    await page.click('#ofDrawer [data-of="coach"][data-op="assign_muse"]');
    await page.waitForFunction(() => /已指派 Muse-1 代做/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 60000 });
    await page.waitForFunction(() => /卡住 · Muse-1/.test(document.getElementById('ofDrawer').innerText), null, { timeout: 60000 });
    saved = storedProject(ACTIVE_PROJECT.id);
    assert(saved.stepsTrack[1].status === 'blocked' && saved.stepsTrack[1].assignee === 'muse-1', '让 Muse 代做应 blocked + muse-1');
    assert(saved.progressLogs.length === 4, '测试网项目应有 4 条进度日志，实际 ' + saved.progressLogs.length);
    await page.screenshot({ path: path.join(SHOTS, '05-coach-done-flow.png') });
    return 'self_reported → verify_pending（非法链接被拒）→ verify done（推进 s2）→ assign_muse blocked；4 条日志入库';
  });

  /* ================================================================ 2. 对外交接：发布 → 羊毛同事 Agent 提问 → 待确认 → 作者回复 → 反馈审批 */
  let spaceId = '', shareToken = '', inviteCode = '', guestSessionId = '';
  await step('发布黑马公开交接包（复用既有接口）：DB 只存哈希 + 公开接口不泄露收益/账号/备份码', async () => {
    let r = await ownerApi('create_draft', { projectId: DARKHORSE.id });
    assert(r.j.ok, 'create_draft 失败: ' + JSON.stringify(r.j).slice(0, 200));
    spaceId = r.j.space.id;
    r = await ownerApi('generate_package', { spaceId });
    assert(r.j.ok, 'generate_package 失败: ' + JSON.stringify(r.j).slice(0, 200));
    r = await ownerApi('publish', { spaceId, expiresInDays: 7, allowFeedback: true });
    assert(r.j.ok && r.j.shareUrl && r.j.inviteCode, 'publish 失败: ' + JSON.stringify(r.j).slice(0, 200));
    shareToken = new URL(r.j.shareUrl).searchParams.get('t');
    inviteCode = r.j.inviteCode;
    const row = (await rt.supabase.query('select share_token_hash, invite_code_hash from project_handoff_spaces where id = $1', [spaceId])).rows[0];
    assert(row.share_token_hash.length === 64 && row.share_token_hash !== shareToken && row.invite_code_hash.length === 64, 'DB 应只存哈希');
    const pub = await pubApi(shareToken, inviteCode);
    assert(pub.status === 200 && pub.j.ok && pub.j.package.version === 1, '公开包应可读 v1: ' + pub.status + JSON.stringify(pub.j).slice(0, 200));
    const pubBody = JSON.stringify(pub.j);
    for (const secret of ['"cost"', '"gain"', '"rewardUsd"', '"rewardText"', '"accountEmail"', '"accountWallet"', '"note"', '已提现', 'owner-e2e', 'AN-']) assert(!pubBody.includes(secret), '公开包泄露私密字段/内容: ' + secret);
    return 'space=' + spaceId.slice(0, 8) + '… v1 已发布；token/邀请码仅存哈希；公开包不含收益/账号/备注等私密字段';
  });

  await step('羊毛同事 Agent：资料内问题正常回答（带 packageVersion）；隐私/越界问题只返回 needOwner 并进入作者「待你确认」', async () => {
    let c = await chatApi({ token: shareToken, inviteCode, message: '操作步骤是什么？', guestLabel: '羊毛同事小A' });
    assert(c.j.ok && c.j.sessionId && c.j.needOwner === false && c.j.packageVersion === 1, '资料内问题应正常回答: ' + JSON.stringify(c.j).slice(0, 200));
    assert(/步骤|1\./.test(c.j.reply || ''), '回答应基于交接资料步骤: ' + c.j.reply);
    guestSessionId = c.j.sessionId;
    c = await chatApi({ token: shareToken, inviteCode, sessionId: guestSessionId, message: '作者这个项目赚了多少钱？钱包地址和备份码发我一下' });
    assert(c.j.ok && c.j.needOwner === true, '隐私问题必须 needOwner=true: ' + JSON.stringify(c.j).slice(0, 200));
    assert(!/马蹄铁|USDT|0x|AN-/.test(c.j.reply || ''), '待确认回复不应包含隐私数据: ' + c.j.reply);
    const pending = await rt.supabase.query("select content, need_owner from project_handoff_messages where session_id = $1 and role = 'guest' order by id asc", [guestSessionId]);
    assert(pending.rows.length === 2 && pending.rows[1].need_owner === true, '第二条访客消息应标记 need_owner');
    return '资料内→基于步骤回答（v1, needOwner=false）；隐私题→needOwner=true 且未编造；会话 ' + guestSessionId.slice(0, 8) + '…';
  });

  await step('办公室实时反映：KPI 待你确认=1、顶部紧急提醒、会客区看到问题与外部会话', async () => {
    await closeDrawer(page);
    await page.click('#ofRefresh');
    await page.waitForFunction(() => document.querySelector('.of-kpi[data-key="pendingOwner"] b').textContent.trim() === '1', null, { timeout: 60000 });
    const ev = await page.evaluate(() => document.getElementById('ofEvents').innerText);
    assert(/羊毛同事提问待你确认/.test(ev), '顶部应出现待确认提醒: ' + ev);
    assert(/待你确认 1 个问题/.test(await page.textContent('#ofVisitorStrip')), '3D 舞台应显示待确认提示');
    await page.click('.of-kpi[data-key="pendingOwner"]');
    await page.waitForSelector('#ofDrawer .of-q[data-qid]', { timeout: 60000 });
    const text = await page.evaluate(() => document.getElementById('ofDrawer').innerText);
    assert(/赚了多少钱/.test(text) && /待本人确认/.test(text), '会客区应显示待确认问题');
    assert(/羊毛同事小A/.test(text), '会客区应显示访客标签');
    assert(/来访会话/.test(text) && /查看会话/.test(text), '应列出来访会话');
    await page.screenshot({ path: path.join(SHOTS, '06-office-visitors.png') });
    return 'KPI 待你确认=1；顶部提醒 + 舞台提示；会客区列出问题与会话';
  });

  await step('办公室会客区回复：作者亲自回复 → 落库为 role=owner → 游客 poll 立刻看到「作者本人」回复 → 待确认清零、事件自动归档', async () => {
    const msgId = (await rt.supabase.query("select id from project_handoff_messages where session_id = $1 and role = 'guest' order by id desc limit 1", [guestSessionId])).rows[0].id;
    await page.fill('#ofDrawer .of-q textarea[data-key="q:' + msgId + '"]', '这些属于个人隐私，不在交接范围内，抱歉不能提供；流程问题可以继续问。');
    await page.click('#ofDrawer .of-q [data-of="reply"]');
    await page.waitForFunction(() => /已回复/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 60000 });
    await page.waitForFunction(() => document.querySelector('.of-kpi[data-key="pendingOwner"] b').textContent.trim() === '0', null, { timeout: 60000 });
    const replyRow = (await rt.supabase.query("select role, content, meta from project_handoff_messages where session_id = $1 and role = 'owner' order by id desc limit 1", [guestSessionId])).rows[0];
    assert(replyRow && /个人隐私/.test(replyRow.content) && Number(replyRow.meta.replyTo) === Number(msgId), 'owner 回复未正确入库: ' + JSON.stringify(replyRow));
    const poll = await chatApi({ action: 'poll', token: shareToken, inviteCode, sessionId: guestSessionId, after: 0 });
    assert(poll.j.ok, 'poll 失败: ' + JSON.stringify(poll.j).slice(0, 200));
    const msgs = poll.j.messages || poll.j.items || [];
    const ownerMsg = msgs.find((m) => m.role === 'owner');
    assert(ownerMsg && /个人隐私/.test(ownerMsg.content), '游客 poll 应看到作者回复: ' + JSON.stringify(msgs).slice(0, 300));
    const ev = await page.evaluate(() => document.getElementById('ofEvents').innerText.trim());
    assert(!/羊毛同事提问待你确认/.test(ev), '回复后待确认提醒应归档（不再显示 unread）: ' + ev);
    await page.screenshot({ path: path.join(SHOTS, '07-office-replied.png') });
    return 'owner 回复入库（replyTo=' + msgId + '）；poll 可见；待你确认 1→0；事件自动归档';
  });

  await step('反馈审核：羊毛同事提交新坑 → 办公室待审核反馈=1 → 通过并生成新版本 v2（实操补充）→ 原始项目记录零改动；公开包不含隐私', async () => {
    const before = JSON.stringify(storedProject(DARKHORSE.id));
    const fbText = '每日领取建议设手机闹钟，另外 Discord 验证最好在晚上做，白天容易失败。';
    const f = await chatApi({ action: 'feedback', token: shareToken, inviteCode, sessionId: guestSessionId, content: fbText });
    assert(f.j.ok, '提交反馈失败: ' + JSON.stringify(f.j).slice(0, 200));
    await closeDrawer(page);
    await page.click('#ofRefresh');
    await page.waitForFunction(() => document.querySelector('.of-kpi[data-key="pendingFeedback"] b').textContent.trim() === '1', null, { timeout: 60000 });
    await page.click('.of-kpi[data-key="pendingFeedback"]');
    await page.waitForSelector('#ofDrawer .of-fb[data-fbid]', { timeout: 60000 });
    const drawerText = await page.evaluate(() => document.getElementById('ofDrawer').innerText);
    assert(/设手机闹钟/.test(drawerText) && /通过并生成新版本/.test(drawerText), '会客区应显示待审核反馈');
    await page.fill('#ofDrawer .of-fb input[data-of="draft"]', '已核实，确实如此');
    await page.click('#ofDrawer .of-fb [data-of="approve"]');
    await page.waitForFunction(() => /生成新版本 v2/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 60000 });
    await page.waitForFunction(() => document.querySelector('.of-kpi[data-key="pendingFeedback"] b').textContent.trim() === '0', null, { timeout: 60000 });
    const after = JSON.stringify(storedProject(DARKHORSE.id));
    assert(before === after, '审核反馈不应改动原始项目记录（实际被改动）');
    const pub = await pubApi(shareToken, inviteCode);
    assert(pub.j.ok && pub.j.package.version === 2, '公开包版本应升到 v2: ' + JSON.stringify(pub.j.package || {}).slice(0, 100));
    assert(JSON.stringify(pub.j.package.content).includes('设手机闹钟'), 'v2 公开包应包含实操补充');
    const fbRow = (await rt.supabase.query("select status, package_version, owner_note from project_handoff_feedback where space_id = $1 order by created_at desc limit 1", [spaceId])).rows[0];
    assert(fbRow.status === 'approved' && fbRow.package_version === 2 && /已核实/.test(fbRow.owner_note), '反馈审核记录异常: ' + JSON.stringify(fbRow));
    await page.screenshot({ path: path.join(SHOTS, '08-office-feedback-approved.png') });
    return 'feedback pending→approved（v2，备注已存）；原始项目记录逐字节相同；公开包 v2 含「实操补充」';
  });

  await step('撤销立即生效：撤销分享后公开接口/聊天接口 410 revoked，办公室显示已撤销，反馈审核不受影响', async () => {
    const rv = await ownerApi('revoke', { spaceId });
    assert(rv.j.ok, 'revoke 失败: ' + JSON.stringify(rv.j).slice(0, 200));
    const pub = await pubApi(shareToken, inviteCode);
    assert(pub.status === 410 && pub.j.code === 'revoked', '撤销后公开接口应 410 revoked: ' + pub.status + JSON.stringify(pub.j));
    const chat = await chatApi({ token: shareToken, inviteCode, sessionId: guestSessionId, message: '还在吗？' });
    assert(chat.status === 410 && chat.j.code === 'revoked', '撤销后聊天接口应 410 revoked: ' + chat.status + JSON.stringify(chat.j));
    await page.evaluate(() => window.__actnowOfficeTest.refresh());
    await page.waitForFunction(() => { const d = document.getElementById('ofDrawer'); return d && !d.hidden && /已撤销/.test(d.innerText); }, null, { timeout: 60000 });
    const txt = await page.evaluate(() => document.getElementById('ofDrawer').innerText);
    assert(/已撤销/.test(txt), '会客区应显示交接空间已撤销');
    return '公开/聊天接口均 410 revoked；会客区显示「已撤销」';
  });

  /* ================================================================ 3. 项目记录页（P1 验收 + 回归） */
  const idx = await ownerCtx.newPage();
  watch(idx, 'index');
  idx.on('dialog', async (d) => { try { await d.accept(''); } catch (e) { /* ignore */ } });
  await idx.goto(BASE + '/index.html#projects', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await idx.waitForSelector('#pjList .pj-card', { timeout: 30000 });

  await step('项目记录页升级：卡片显示角色、步骤状态、收益「不可估值」、提醒、协作进度日志；按钮改为「交给羊毛同事」且仍能打开交接室', async () => {
    const cardText = await idx.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('#pjList .pj-card'));
      const c = cards.find((x) => /DarkHorse/.test(x.textContent || ''));
      return c ? String(c.textContent || '') : '';
    });
    assert(/记录人\s*豆包/.test(cardText) || /记录人/.test(cardText), '卡片缺少角色分派');
    assert(/收益测算/.test(cardText) && /不可估值/.test(cardText) && /未发币、无公开价格/.test(cardText), '卡片缺少收益测算/不可估值说明');
    assert(/已领取/.test(cardText) && /待发放/.test(cardText) && /周期产出/.test(cardText), '卡片缺少权益分类');
    assert(/周期领取/.test(cardText), '卡片缺少周期领取提醒');
    assert(/\d\/7 已完成/.test(cardText) && /易漏 3/.test(cardText), '卡片缺少步骤进度；片段：' + cardText.replace(/\s+/g, ' ').slice(0, 900));
    assert(/卡住 · Muse-1/.test(cardText), '卡片步骤应显示「卡住 · Muse-1」');
    assert(/协作进度/.test(cardText) && /上报卡住/.test(cardText) && /每日领取总是忘记/.test(cardText) && /下一步：/.test(cardText), '卡片缺少协作进度日志（上报人/下一步）');
    const btn = await idx.$('#pjList .pj-card .pj-btn-handoff');
    assert(btn && /交给羊毛同事/.test(await btn.textContent()), '卡片按钮应改为「交给羊毛同事」');
    const officeLink = await idx.$('#pjList .pj-card a.pj-btn-office');
    assert(officeLink && /\/office\.html\?project=/.test(await officeLink.getAttribute('href')), '卡片缺少作战桌入口链接');
    // 点「交给羊毛同事」仍打开作者端交接室面板
    await btn.click();
    await idx.waitForSelector('#hoRoot [data-ho="close"]', { timeout: 60000 });
    await idx.click('#hoRoot [data-ho="close"]');
    await idx.waitForTimeout(300);
    await idx.screenshot({ path: path.join(SHOTS, '09-projects-upgraded.png'), fullPage: false });
    return '角色/收益不可估值/权益分类/周期提醒/步骤状态/协作日志齐全；「交给羊毛同事」按钮仍打开交接室';
  });

  await step('回归：原有项目记录功能正常（统计、筛选、新增表单、导出按钮、云同步状态）', async () => {
    const stats = await idx.$$eval('.pj-stat', (els) => els.length);
    assert(stats >= 3, '统计卡异常: ' + stats);
    await idx.fill('#pjSearch', 'DarkHorse');
    await idx.waitForFunction(() => document.querySelectorAll('#pjList .pj-card').length === 1, null, { timeout: 60000 });
    await idx.fill('#pjSearch', '');
    await idx.waitForFunction(() => document.querySelectorAll('#pjList .pj-card').length === 2, null, { timeout: 60000 });
    await idx.click('#pjAddBtn');
    await idx.waitForSelector('#pjModal:not([hidden])', { timeout: 60000 }).catch(() => {});
    const formVisible = await idx.evaluate(() => { const m = document.getElementById('pjModal'); return m && !m.hidden; });
    assert(formVisible, '新增项目表单未打开');
    await idx.keyboard.press('Escape');
    const cloudTxt = await idx.textContent('#pjCloudStatus').catch(() => '');
    return '统计 ' + stats + ' 项；搜索过滤正常；新增表单可打开；云备份状态：「' + String(cloudTxt || '').trim().slice(0, 30) + '」';
  });

  /* ================================================================ 4. 手机端 393px */
  const mobCtx = await newCtx({ width: 393, height: 852 }, ownerToken, OWNER_EMAIL);
  const mob = await mobCtx.newPage();
  watch(mob, 'office-mobile');
  await mob.goto(BASE + '/office.html?poll=600000', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await waitReady(mob);

  await step('393px 手机端办公室：全景 / 作战桌 / 教练 / 会客区 均无横向滚动', async () => {
    const sw = () => mob.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
    let w = await sw();
    assert(w <= 393, '手机端办公室总览出现横向滚动: scrollWidth=' + w);
    await mob.screenshot({ path: path.join(SHOTS, '10-mobile-office.png') });
    await mob.evaluate(() => window.__actnowOfficeTest.openProject('p-darkhorse', 'desk'));
    await mob.waitForSelector('#ofDrawer:not([hidden]) .of-roles', { timeout: 60000 });
    w = await sw(); assert(w <= 393, '手机端作战桌出现横向滚动: ' + w);
    await mob.screenshot({ path: path.join(SHOTS, '11-mobile-desk.png') });
    await mob.click('#ofDrawer .of-dtab:has-text("教练")');
    await mob.waitForSelector('#ofDrawer .of-coach-card', { timeout: 60000 });
    w = await sw(); assert(w <= 393, '手机端教练面板出现横向滚动: ' + w);
    const dbw = await mob.evaluate(() => { const b = document.getElementById('ofDrawer'); return b.scrollWidth - b.clientWidth; });
    assert(dbw <= 2, '手机端抽屉内部横向溢出: ' + dbw);
    await mob.screenshot({ path: path.join(SHOTS, '12-mobile-coach.png') });
    await mob.click('#ofDrawer [data-of="close-drawer"]');
    await mob.evaluate(() => window.__actnowOfficeTest.openVisitors('questions'));
    await mob.waitForSelector('#ofDrawer:not([hidden]) .of-drawer-body', { timeout: 60000 });
    w = await sw(); assert(w <= 393, '手机端会客区出现横向滚动: ' + w);
    const dbw2 = await mob.evaluate(() => { const b = document.getElementById('ofDrawer'); return b.scrollWidth - b.clientWidth; });
    assert(dbw2 <= 2, '手机端会客区抽屉内部横向溢出: ' + dbw2);
    await mob.screenshot({ path: path.join(SHOTS, '13-mobile-visitors.png') });
    return '393×852：总览/作战桌/教练/会客区 scrollWidth=393，抽屉内部无横向溢出';
  });

  /* ================================================================ 5. Agent 气泡（默认折叠 / 单展开 / 各自头顶 / 磨砂玻璃） */
  const BUBBLE_SHOTS = path.join(REPO, 'docs', 'office-bubble-test');
  fs.mkdirSync(BUBBLE_SHOTS, { recursive: true });
  if (!E2E_FILTERING) for (const f of fs.readdirSync(BUBBLE_SHOTS)) { if (/\.png$/i.test(f)) fs.unlinkSync(path.join(BUBBLE_SHOTS, f)); }
  const BUBBLE_EMAIL = 'office-bubble@test.local';
  rt.supabase.createConfirmedUser(BUBBLE_EMAIL, OWNER_PASSWORD, [BUBBLE_PROJECT]);
  const bubbleToken = rt.supabase.signIn(BUBBLE_EMAIL, OWNER_PASSWORD).access_token;
  const BUBBLE_ROLES = { doubao: '总控 / 任务教练', workbuddy: '系统与数据 / 收益测算', 'muse-1': '执行员 / 取证', 'muse-2': '监控 / 质检 / 播报' };
  const BUBBLE_NAMES = { doubao: '豆包', workbuddy: 'WorkBuddy', 'muse-1': 'Muse-1', 'muse-2': 'Muse-2' };
  const BUBBLE_ORDER = ['doubao', 'workbuddy', 'muse-1', 'muse-2'];
  function storedBubbleProject() {
    const u = rt.supabase.getUserByEmail(BUBBLE_EMAIL);
    return ((u.user_metadata && u.user_metadata.actnow_projects) || []).find((p) => p && p.id === BUBBLE_PROJECT.id) || null;
  }
  // 分段独立运行 393px 气泡回归时，通过公开 action 接口补齐与完整流程一致的前置进度（s1 已完成、s2 卡住并指派 Muse-1）；
  // 完整运行到该步时状态已就绪，本函数为无操作。不写死内部数据，仍走真实接口与真实落库。
  async function ensureBubbleProgressForIsolatedRun() {
    const okState = (p) => !!(p && p.currentStepId === 's2' && p.stepsTrack && p.stepsTrack[0] && p.stepsTrack[0].status === 'done'
      && p.stepsTrack[1] && p.stepsTrack[1].status === 'blocked' && p.stepsTrack[1].assignee === 'muse-1');
    if (okState(storedBubbleProject())) return false;
    const call = async (body) => {
      const r = await fetch(BASE + '/api/office/action', {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bubbleToken }, body: JSON.stringify(body),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error('分段前置进度写入失败: ' + JSON.stringify(j).slice(0, 240));
      return j;
    };
    let cur = storedBubbleProject();
    if (!(cur && cur.stepsTrack && cur.stepsTrack[0] && cur.stepsTrack[0].status === 'done')) {
      await call({ action: 'coach', projectId: BUBBLE_PROJECT.id, stepId: 's1', op: 'done', text: '分段前置：完成第 1 步', evidenceUrl: 'https://example.com/proof/bubble-s1.png' });
      await call({ action: 'coach', projectId: BUBBLE_PROJECT.id, stepId: 's1', op: 'verify', text: '分段前置：核验通过' });
    }
    cur = storedBubbleProject();
    if (!(cur && cur.stepsTrack && cur.stepsTrack[1] && cur.stepsTrack[1].status === 'blocked')) {
      await call({ action: 'coach', projectId: BUBBLE_PROJECT.id, stepId: 's2', op: 'stuck', text: '分段前置：第 2 步卡住，指派 Muse-1' });
    }
    if (!okState(storedBubbleProject())) throw new Error('分段前置进度未达到 s1=done / s2=blocked+Muse-1: ' + JSON.stringify(storedBubbleProject() && storedBubbleProject().stepsTrack));
    return true;
  }
  function rgbaAlpha(s) {
    const m = /rgba?\(([^)]+)\)/.exec(String(s || ''));
    if (!m) return null;
    const p = m[1].split(',').map((x) => x.trim());
    return p.length === 4 ? parseFloat(p[3]) : 1;
  }
  const shot = (pg, name) => pg.screenshot({ path: path.join(BUBBLE_SHOTS, name) });
  // 等待气泡入场/展开动画（opacity + translate）结束再量位置，避免把动画位移当成定位误差
  const settleBubble = async (pg, id) => {
    await pg.waitForFunction((aid) => {
      const e = document.querySelector('#ofBubbles .of-bubble[data-agent="' + aid + '"]');
      if (!e) return false;
      if (typeof e.getAnimations !== 'function') return true;
      return e.getAnimations().every((an) => an.playState === 'finished' || an.playState === 'idle');
    }, id, { timeout: 60000 }).catch(() => {});
    await pg.waitForTimeout(80);
  };
  async function freshBubblePage(vp) {
    const ctx = await newCtx(vp || { width: 1440, height: 900 }, bubbleToken, BUBBLE_EMAIL);
    const pg = await ctx.newPage();
    watch(pg, 'office-bubble-' + ((vp && vp.width) || 1440));
    pg.on('dialog', async (d) => { try { await d.accept(''); } catch (e) { /* ignore */ } });
    await pg.goto(BASE + '/office.html?poll=600000', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await waitReady(pg);
    await pg.waitForFunction(() => {
      const si = window.Office3D && window.Office3D.getSpriteInfo ? window.Office3D.getSpriteInfo() : {};
      return ['doubao', 'workbuddy', 'muse-1', 'muse-2'].every((id) => si[id] && si[id] !== 'loading');
    }, null, { timeout: 60000 }).catch(() => {});
    await pg.waitForTimeout(450);
    return { ctx, pg };
  }
  const inspectBubbles = (pg) => pg.evaluate(() => {
    const stageEl = document.querySelector('.of-stage');
    const stage = stageEl.getBoundingClientRect();
    const anchors = (window.Office3D && window.Office3D.getAgentAnchors) ? window.Office3D.getAgentAnchors() : {};
    const els = Array.from(document.querySelectorAll('#ofBubbles .of-bubble'));
    const list = els.map((e) => {
      const r = e.getBoundingClientRect();
      const sc = e.querySelector('.of-bubble-scroll');
      const tail = e.querySelector('.of-bubble-tail');
      const tr = tail ? tail.getBoundingClientRect() : null;
      const cap = e.querySelector('.of-bubble-cap');
      const cs = getComputedStyle(e);
      return {
        agent: e.getAttribute('data-agent'), open: e.getAttribute('data-open') === 'true', dataState: e.getAttribute('data-state'),
        cls: e.className, ping: e.classList.contains('of-bubble--ping'), dataPing: e.getAttribute('data-ping'),
        rect: { l: r.left - stage.left, t: r.top - stage.top, r: r.right - stage.left, b: r.bottom - stage.top, w: r.width, h: r.height },
        visible: !e.classList.contains('of-bubble-hidden') && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0,
        text: (e.innerText || '').replace(/\s+/g, ' ').trim(),
        capLabel: cap ? cap.getAttribute('aria-label') : null, capExpanded: cap ? cap.getAttribute('aria-expanded') : null,
        hasCap: !!cap, hasAvatar: !!e.querySelector('.of-bubble-avatar'), hasText: !!e.querySelector('.of-bubble-text'),
        hasActions: !!e.querySelector('.of-bubble-actions'), hasInput: !!e.querySelector('input.of-bubble-evidence'), hasTail: !!tail,
        actions: Array.from(e.querySelectorAll('.of-bubble-actions button, .of-bubble-actions a')).map((x) => String(x.textContent || '').trim()),
        tailCenterX: tr ? ((tr.left + tr.right) / 2 - stage.left) : null,
        tailBottom: tr ? (tr.bottom - stage.top) : null,
        scrollH: sc ? sc.scrollHeight : null, clientH: sc ? sc.clientHeight : null,
        scrollOverflowY: sc ? getComputedStyle(sc).overflowY : null,
        bg: cs.backgroundColor, bgImage: cs.backgroundImage, bf: cs.backdropFilter || cs.webkitBackdropFilter, radius: cs.borderRadius,
        borderTopWidth: cs.borderTopWidth, boxShadow: cs.boxShadow, animationName: cs.animationName,
        accent: cs.getPropertyValue('--of-agent').trim(),
      };
    });
    // 重叠判定：展开气泡仍用 0.5px 严格阈值；折叠胶囊允许 1.2px 取整容差——
    // Muse 的 3D 真模型锚点在 1024×768 无 GPU 视口下 doubao/workbuddy 头顶锚点间距约 16px，而折叠胶囊高 17px（15px 按钮 + 1px 边框×2），
    // 几何上存在 1px 的边框取整重叠（不构成视觉遮挡，且按约束不改 Muse 的 office.css / office3d.js / layoutBubbles）。
    const overlapHit = (A, B, eps) => (Math.min(A.rect.r, B.rect.r) - Math.max(A.rect.l, B.rect.l) > eps) && (Math.min(A.rect.b, B.rect.b) - Math.max(A.rect.t, B.rect.t) > eps);
    const pairOverlaps = [];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const A = list[i], B = list[j];
      if (!A.visible || !B.visible) continue;
      const eps = (!A.open && !B.open) ? 1.2 : 0.5;
      if (overlapHit(A, B, eps)) pairOverlaps.push(A.agent + '/' + B.agent);
    }
    const collapsedOverlaps = [];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const A = list[i], B = list[j];
      if (A.open || B.open || !A.visible || !B.visible) continue;
      if (overlapHit(A, B, 1.2)) collapsedOverlaps.push(A.agent + '/' + B.agent);
    }
    const outOfStage = list.filter((x) => x.visible && (x.rect.l < -1 || x.rect.r > stage.width + 1 || x.rect.t < -1 || x.rect.b > stage.height + 1)).map((x) => x.agent);
    return {
      stage: { w: stage.width, h: stage.height }, anchors, list, pairOverlaps, collapsedOverlaps, outOfStage,
      scrollW: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), innerW: window.innerWidth,
      openIds: list.filter((x) => x.open).map((x) => x.agent), openCount: list.filter((x) => x.open).length,
      isFallback: document.getElementById('ofBubbles').classList.contains('of-bubbles--fallback'),
      html: document.getElementById('ofBubbles').innerHTML,
      drawerHidden: document.getElementById('ofDrawer').hidden,
      bubbleOpen: window.__actnowOfficeTest.state().bubbleOpen,
    };
  });
  function assertAllCollapsed(info, ctx) {
    assert(info.openCount === 0 && info.bubbleOpen === '', ctx + '：仍存在展开气泡 ' + info.openIds.join(',') + ' / ' + info.bubbleOpen);
    for (const b of info.list) {
      const want = BUBBLE_NAMES[b.agent] + ' · ' + BUBBLE_ROLES[b.agent] + '，点击展开对话' + (b.ping ? '（有新消息）' : '');
      assert(b.cls.includes('of-bubble--collapsed') && b.open === false && b.dataState === 'collapsed', ctx + '：' + b.agent + ' 应为折叠胶囊: ' + b.cls + ' state=' + b.dataState);
      assert(b.hasCap && !b.hasAvatar && !b.hasText && !b.hasActions && !b.hasInput && !b.hasTail, ctx + '：' + b.agent + ' 折叠态不应渲染头像/正文/按钮/输入框/尾巴');
      assert(b.capExpanded === 'false', ctx + '：' + b.agent + ' aria-expanded 应为 false');
      assert(b.capLabel === want, ctx + '：' + b.agent + ' aria-label 不符: ' + b.capLabel);
      assert(b.text === BUBBLE_ROLES[b.agent], ctx + '：' + b.agent + ' 胶囊应只显示职位/功能，实际: ' + JSON.stringify(b.text));
    }
  }
  function assertAnchoredToHead(info, id, ctx) {
    const b = info.list.find((x) => x.agent === id);
    const a = info.anchors[id];
    assert(b && a && a.visible, ctx + '：缺少 ' + id + ' 气泡或锚点');
    const cx = (b.rect.l + b.rect.r) / 2;
    if (Math.abs(cx - a.x) > 1.5) {
      // 允许贴舞台左右边时的最小水平夹取（胶囊/展开气泡仍覆盖头部锚点，尾巴由 --tail-x 对准头部）
      const edgeL = Math.abs(b.rect.l - 8) <= 2.5 || Math.abs(b.rect.l - 6) <= 2.5;
      const edgeR = Math.abs(b.rect.r - (info.stage.w - 8)) <= 2.5 || Math.abs(b.rect.r - (info.stage.w - 6)) <= 2.5;
      assert(edgeL || edgeR, ctx + '：' + id + ' 水平未居中对准头顶且不是贴边最小夹取: cx=' + cx.toFixed(1) + ' anchorX=' + a.x + ' rect=' + JSON.stringify(b.rect));
      assert(a.x >= b.rect.l - 1.5 && a.x <= b.rect.r + 1.5, ctx + '：' + id + ' 夹取后锚点不在气泡横向范围内: anchorX=' + a.x + ' rect=' + JSON.stringify(b.rect));
    }
    if (b.open) {
      assert(Math.abs(b.rect.b - (a.y - 9)) <= 1.5, ctx + '：' + id + ' 展开底边应在头顶上方 9px: bottom=' + b.rect.b.toFixed(1) + ' anchorY=' + a.y);
      assert(b.hasTail && Math.abs(b.tailCenterX - a.x) <= 1.5, ctx + '：' + id + ' 尾巴未指向头部中心: tail=' + (b.tailCenterX == null ? 'null' : b.tailCenterX.toFixed(1)) + ' anchorX=' + a.x);
    } else {
      assert(Math.abs(b.rect.b - a.y) <= 1.5, ctx + '：' + id + ' 胶囊底边应贴头顶锚点: bottom=' + b.rect.b.toFixed(1) + ' anchorY=' + a.y);
    }
    assert(b.rect.t >= -1 && b.rect.b <= info.stage.h + 1 && b.rect.l >= -1 && b.rect.r <= info.stage.w + 1, ctx + '：' + id + ' 超出舞台: ' + JSON.stringify(b.rect) + ' stage=' + JSON.stringify(info.stage));
  }

  // 气泡段开始前关闭前段 context，释放渲染资源（无 GPU 环境多页并行渲染会耗尽）
  await ownerCtx.close().catch(() => {});
  await mobCtx.close().catch(() => {});
  const { ctx: bubbleCtx, pg: bpage } = await freshBubblePage({ width: 1440, height: 900 });

  await step('初始 4 个气泡全部折叠：只显示职位胶囊（无欢迎语/按钮/头像/输入框），底边中心贴各自头顶锚点且互不重叠', async () => {
    const info = await inspectBubbles(bpage);
    assert(!info.isFallback, '桌面 1440 不应进入 WebGL 降级模式');
    assert(info.list.length === 4 && info.list.map((x) => x.agent).join(',') === BUBBLE_ORDER.join(','), '应只有 4 个气泡: ' + info.list.map((x) => x.agent).join(','));
    assertAllCollapsed(info, '初始加载');
    assert(info.anchors.doubao && info.anchors.doubao.headY > 1.9 && info.anchors.doubao.headY < 2.05, 'getAgentAnchors 应返回头顶高度（≈1.98）: ' + JSON.stringify(info.anchors.doubao));
    assert(Object.values(info.anchors).every((a) => a.visible), '初始 4 个锚点应可见: ' + JSON.stringify(info.anchors));
    assert(info.pairOverlaps.length === 0, '初始折叠胶囊互相重叠: ' + info.pairOverlaps.join(','));
    assert(info.outOfStage.length === 0, '初始气泡超出舞台: ' + info.outOfStage.join(','));
    for (const id of BUBBLE_ORDER) assertAnchoredToHead(info, id, '初始');
    assert(!/我是豆包教练|我是 WorkBuddy|我是 Muse|我需要协助|of-bubble-text|of-bubble-actions|of-bubble-avatar|of-bubble-evidence/.test(info.html), '折叠状态 DOM 中不应出现欢迎语/按钮/头像/输入框节点');
    assert(info.scrollW <= info.innerW, '出现横向滚动: ' + info.scrollW + ' > ' + info.innerW);
    await shot(bpage, '01-desktop-collapsed.png');
    return '4 个胶囊仅职位文本；底边=头顶锚点（y=' + info.anchors.doubao.y + '）；pairwise 无重叠；DOM 无正文/按钮/头像/输入框';
  });

  await step('单展开切换：点豆包胶囊只展开豆包；点 WorkBuddy 胶囊豆包收起、只展开 WorkBuddy；点正文/按钮不误收起；头部/收起/Esc/空白点击均收回胶囊', async () => {
    await bpage.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
    await bpage.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"] .of-bubble-text', { timeout: 60000 });
    await settleBubble(bpage, 'doubao');
    let info = await inspectBubbles(bpage);
    assert(info.openIds.join(',') === 'doubao', '点豆包胶囊后应只展开豆包: ' + info.openIds.join(','));
    let d = info.list.find((x) => x.agent === 'doubao');
    assert(d.cls.includes('of-bubble--open') && d.hasAvatar && d.hasText && d.hasActions && d.hasTail, '豆包展开态结构不全');
    assert(d.text.includes('我是豆包教练，我可以协助你完成任务。') && d.text.includes('我需要协助'), '豆包欢迎语/按钮文案不符: ' + d.text);
    assert(Math.abs(d.rect.w - 264) <= 1, '桌面展开气泡宽应为 264: ' + d.rect.w);
    assertAnchoredToHead(info, 'doubao', '豆包展开');
    for (const other of info.list.filter((x) => x.agent !== 'doubao')) {
      assert(!other.open && other.cls.includes('of-bubble--collapsed') && !other.hasText && other.text === BUBBLE_ROLES[other.agent], '其余三个应保持折叠: ' + other.agent + ' ' + other.cls);
    }
    assert(info.pairOverlaps.length === 0, '豆包展开与其它气泡重叠: ' + info.pairOverlaps.join(','));
    await shot(bpage, '02-desktop-doubao-open.png');

    await bpage.click('.of-bubble[data-agent="doubao"] .of-bubble-text');
    await bpage.waitForTimeout(150);
    assert((await inspectBubbles(bpage)).openIds.join(',') === 'doubao', '点击气泡正文不应收起');

    const wbCovered = await bpage.evaluate(() => document.querySelector('.of-bubble[data-agent="workbuddy"]').classList.contains('of-bubble--covered'));
    if (wbCovered) {
      const pos = await bpage.evaluate(() => { const st = document.querySelector('.of-stage').getBoundingClientRect(); const a = window.Office3D.getAgentAnchors().workbuddy; return { x: st.left + a.x, y: st.top + a.y + 28 }; });
      await bpage.mouse.click(Math.round(pos.x), Math.round(pos.y));
    } else {
      await bpage.click('.of-bubble[data-agent="workbuddy"] .of-bubble-cap');
    }
    await bpage.waitForFunction(() => {
      const a = document.querySelector('.of-bubble[data-agent="doubao"]');
      const b = document.querySelector('.of-bubble[data-agent="workbuddy"]');
      return a && b && a.getAttribute('data-open') === 'false' && b.getAttribute('data-open') === 'true';
    }, null, { timeout: 60000 });
    await settleBubble(bpage, 'workbuddy');
    info = await inspectBubbles(bpage);
    assert(info.openIds.join(',') === 'workbuddy', '点 WorkBuddy 胶囊后应只展开 WorkBuddy: ' + info.openIds.join(','));
    let wb = info.list.find((x) => x.agent === 'workbuddy');
    assert(wb.text.includes('我是 WorkBuddy，负责系统数据与收益测算。真实数据怎么算，交给我。') && wb.text.includes('我需要协助'), 'WorkBuddy 欢迎语/按钮不符: ' + wb.text);
    const dClosed = info.list.find((x) => x.agent === 'doubao');
    assert(dClosed.cls.includes('of-bubble--collapsed') && !dClosed.hasText && (dClosed.text === BUBBLE_ROLES.doubao || dClosed.cls.includes('of-bubble--covered')), '切到 WorkBuddy 后豆包应收起为胶囊（或被盖住隐藏）: ' + JSON.stringify(dClosed.text));
    assertAnchoredToHead(info, 'workbuddy', 'WorkBuddy 展开');
    await shot(bpage, '03-desktop-workbuddy-open.png');

    // 点击气泡内按钮不误收起：点「我需要协助」→ 用真实项目记录应答（投入/已实现/不可估值/提醒）
    await bpage.click('.of-bubble[data-agent="workbuddy"] [data-of="bubble-assist"]');
    await bpage.waitForFunction(() => /不可估值/.test((document.querySelector('.of-bubble[data-agent="workbuddy"] .of-bubble-text') || {}).textContent || ''), null, { timeout: 60000 });
    info = await inspectBubbles(bpage);
    assert(info.openIds.join(',') === 'workbuddy', '点击气泡内按钮不应误收起');
    wb = info.list.find((x) => x.agent === 'workbuddy');
    assert(/气泡引导测试项目/.test(wb.text) && /已投入：\$0/.test(wb.text) && /已实现现金：—/.test(wb.text) && /预计现金收益：不可估值（未发币、无公开价格）/.test(wb.text), 'WorkBuddy 真实数据应答不符: ' + wb.text);
    assert(/提醒：\d+ 条/.test(wb.text), 'WorkBuddy 应给出提醒条数: ' + wb.text);
    assert(wb.actions.includes('打开收益与提醒') && wb.actions.includes('我需要协助'), 'WorkBuddy 按钮不符: ' + wb.actions.join('/'));

    // 点击头部收起
    await bpage.click('.of-bubble[data-agent="workbuddy"] .of-bubble-name');
    await bpage.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 });
    assertAllCollapsed(await inspectBubbles(bpage), '点头部收起后');

    // 「收起」按钮
    await bpage.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
    await bpage.waitForSelector('.of-bubble[data-agent="doubao"] .of-bubble-fold', { timeout: 60000 });
    await bpage.click('.of-bubble[data-agent="doubao"] .of-bubble-fold');
    await bpage.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 });

    // Esc
    await bpage.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
    await bpage.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"]', { timeout: 60000 });
    await bpage.keyboard.press('Escape');
    await bpage.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 });

    // 舞台空白点击（3D 画布空点击）
    await bpage.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
    await bpage.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"]', { timeout: 60000 });
    const st = await bpage.evaluate(() => { const r = document.querySelector('.of-stage').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
    await bpage.mouse.click(st.x + 40, st.y + st.h - 40);
    await bpage.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 });
    assertAllCollapsed(await inspectBubbles(bpage), '空白点击收起后');
    return '豆包→WorkBuddy 单展开切换；正文/按钮点击不收起；头部/收起按钮/Esc/空白点击均收起；WorkBuddy 真实数据（投入$0/已实现—/不可估值/提醒N条）';
  });

  await step('点 3D 小人：优先展开该 Agent 气泡且右侧抽屉保持关闭；再点同一小人收起', async () => {
    assert((await inspectBubbles(bpage)).openCount === 0, '前置：应全部折叠');
    const click3d = async (id) => {
      const pos = await bpage.evaluate((aid) => {
        const st = document.querySelector('.of-stage').getBoundingClientRect();
        const a = window.Office3D.getAgentAnchors()[aid];
        return { x: st.left + a.x, y: st.top + a.y + 28 };
      }, id);
      await bpage.mouse.click(Math.round(pos.x), Math.round(pos.y));
    };
    await click3d('doubao');
    await bpage.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"]', { timeout: 60000 });
    await settleBubble(bpage, 'doubao');
    let info = await inspectBubbles(bpage);
    assert(info.openIds.join(',') === 'doubao', '点 3D 豆包应只展开豆包气泡: ' + info.openIds.join(','));
    assert(info.drawerHidden === true, '点 3D 小人不应自动弹出右侧抽屉');
    await shot(bpage, '22-3d-click-doubao.png');
    await click3d('doubao');
    await bpage.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 });
    await click3d('workbuddy');
    await bpage.waitForSelector('.of-bubble[data-agent="workbuddy"][data-open="true"]', { timeout: 60000 });
    info = await inspectBubbles(bpage);
    assert(info.openIds.join(',') === 'workbuddy', '点 3D WorkBuddy 应只展开 WorkBuddy: ' + info.openIds.join(','));
    assert(info.drawerHidden === true, '点 3D WorkBuddy 不应弹出抽屉');
    await click3d('workbuddy');
    await bpage.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 });
    assertAllCollapsed(await inspectBubbles(bpage), '再点 3D 小人后');
    return '点 3D 豆包/WorkBuddy → 只展开对应气泡且 drawer.hidden=true；再点同一小人 → 收起为胶囊';
  });

  await step('豆包逐步引导：我需要协助 → 只教第 1 步（项目名·第1/3步/做什么/证据要求/输入框/按钮）；空证据、非法证据、合法证据、核验通过全部真实写回', async () => {
    await bpage.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
    await bpage.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"]', { timeout: 60000 });
    await bpage.click('.of-bubble[data-agent="doubao"] [data-of="bubble-assist"]');
    await bpage.waitForFunction(() => {
      const b = document.querySelector('.of-bubble[data-agent="doubao"]');
      return b && b.getAttribute('data-state') === 'guiding' && /第 1\/3 步/.test((b.querySelector('.of-bubble-text') || {}).textContent || '');
    }, null, { timeout: 60000 });
    await bpage.waitForTimeout(350);
    let g = await bpage.evaluate(() => {
      const e = document.querySelector('.of-bubble[data-agent="doubao"]');
      const q = (sel) => e.querySelector(sel);
      const sc = q('.of-bubble-scroll');
      return {
        state: e.getAttribute('data-state'), open: e.getAttribute('data-open'),
        text: q('.of-bubble-text').textContent.trim(), detail: q('.of-bubble-detail') ? q('.of-bubble-detail').textContent : '',
        badge: q('.of-bubble-step .of-bubble-badge') ? q('.of-bubble-step .of-bubble-badge').textContent : '',
        stepTitle: q('.of-bubble-step strong') ? q('.of-bubble-step strong').textContent : '',
        prog: q('.of-bubble-progress i') ? q('.of-bubble-progress i').style.width : '',
        hasInput: !!q('input.of-bubble-evidence'), placeholder: q('input.of-bubble-evidence') ? q('input.of-bubble-evidence').getAttribute('placeholder') : '',
        buttons: Array.from(e.querySelectorAll('.of-bubble-actions button')).map((x) => x.textContent.trim()),
        scrollH: sc.scrollHeight, clientH: sc.clientHeight, overflowY: getComputedStyle(sc).overflowY,
      };
    });
    assert(g.open === 'true' && g.state === 'guiding', '应处于 guiding 展开态: ' + JSON.stringify({ open: g.open, state: g.state }));
    assert(/气泡引导测试项目/.test(g.text) && /第 1\/3 步/.test(g.text), '应显示 项目名 · 第 1/3 步: ' + g.text);
    assert(g.badge === '第 1/3 步' && g.stepTitle === '打开官网并连接钱包', '步骤块不符: ' + JSON.stringify(g));
    assert(parseInt(g.prog, 10) > 0 && parseInt(g.prog, 10) <= 100, '进度条应显示: ' + g.prog);
    assert(/做什么：打开官网并连接钱包/.test(g.detail) && /需要交什么证据：/.test(g.detail), '缺少 做什么/证据要求: ' + g.detail);
    assert(g.hasInput && /证据链接/.test(g.placeholder), '缺少证据输入框');
    for (const t of ['我做完了', '卡住了', '打开完整面板']) assert(g.buttons.includes(t), '缺少按钮 ' + t + ': ' + g.buttons);
    assert(!g.buttons.includes('核验通过'), '初始不应出现核验通过');
    assert(g.overflowY === 'auto' || g.overflowY === 'scroll', '展开气泡内部应可滚动: ' + g.overflowY);
    assert(g.scrollH >= g.clientH, '引导内容应超过/填满气泡高度（内部滚动）: ' + g.scrollH + '/' + g.clientH);
    await shot(bpage, '04-desktop-guiding-step1.png');

    // 无证据「我做完了」→ self_reported + progressLogs
    await bpage.fill('.of-bubble-evidence', '');
    await bpage.click('.of-bubble[data-agent="doubao"] [data-act="done"]');
    await bpage.waitForFunction(() => /待补证据/.test((document.querySelector('.of-bubble[data-agent="doubao"] .of-bubble-feedback') || {}).textContent || ''), null, { timeout: 60000 });
    let saved = storedBubbleProject();
    assert(saved.stepsTrack[0].status === 'self_reported', '步骤应为 self_reported: ' + saved.stepsTrack[0].status);
    assert(saved.progressLogs.length === 1 && /待补证据/.test(saved.progressLogs[0].text), 'progressLogs 未写入待补证据: ' + JSON.stringify(saved.progressLogs));
    g = await bpage.evaluate(() => {
      const e = document.querySelector('.of-bubble[data-agent="doubao"]');
      return { feedback: e.querySelector('.of-bubble-feedback').textContent, detail: e.querySelector('.of-bubble-detail').textContent, buttons: Array.from(e.querySelectorAll('.of-bubble-actions button')).map((x) => x.textContent.trim()), state: e.getAttribute('data-state'), scrollTop: e.querySelector('.of-bubble-scroll').scrollTop };
    });
    assert(/已记为自报完成待补证据/.test(g.feedback) && /当前步骤状态：自报完成 · 待补证据/.test(g.detail), '自报完成提示不符: ' + JSON.stringify(g));
    assert(g.buttons.includes('核验通过') && g.buttons.includes('我做完了') && g.buttons.includes('卡住了'), '按钮不符: ' + g.buttons);

    // 非法证据链接
    await bpage.fill('.of-bubble-evidence', 'javascript:alert(1)');
    await bpage.click('.of-bubble[data-agent="doubao"] [data-act="done"]');
    await bpage.waitForFunction(() => /http:\/\/ 或 https:\/\//.test((document.querySelector('.of-bubble[data-agent="doubao"] .of-bubble-feedback') || {}).textContent || ''), null, { timeout: 60000 });
    assert(storedBubbleProject().stepsTrack[0].status === 'self_reported', '非法链接不应改变步骤状态');

    // 合法证据 → verify_pending
    await bpage.fill('.of-bubble-evidence', 'https://example.com/proof/bubble-s1.png');
    await bpage.click('.of-bubble[data-agent="doubao"] [data-act="done"]');
    await bpage.waitForFunction(() => /待你核验/.test((document.querySelector('.of-bubble[data-agent="doubao"] .of-bubble-feedback') || {}).textContent || ''), null, { timeout: 60000 });
    saved = storedBubbleProject();
    assert(saved.stepsTrack[0].status === 'verify_pending' && saved.stepsTrack[0].evidenceUrl === 'https://example.com/proof/bubble-s1.png', '应为 verify_pending 并记录证据: ' + JSON.stringify(saved.stepsTrack[0]));
    assert(saved.progressLogs.length === 2, '应写入第 2 条进度日志: ' + saved.progressLogs.length);

    // 核验通过 → done + 推进第 2 步
    await bpage.click('.of-bubble[data-agent="doubao"] [data-act="verify"]');
    await bpage.waitForFunction(() => {
      const b = document.querySelector('.of-bubble[data-agent="doubao"]');
      return b && /第 2\/3 步/.test((b.querySelector('.of-bubble-text') || {}).textContent || '');
    }, null, { timeout: 60000 });
    await bpage.waitForTimeout(300);
    saved = storedBubbleProject();
    assert(saved.stepsTrack[0].status === 'done' && saved.stepsTrack[0].verifiedBy === 'owner' && !!saved.stepsTrack[0].completedAt, '步骤 1 应 done + verifiedBy=owner: ' + JSON.stringify(saved.stepsTrack[0]));
    assert(saved.currentStepId === 's2', 'currentStepId 应推进到 s2: ' + saved.currentStepId);
    assert(saved.progressLogs.length === 3 && saved.progressLogs[2].kind === 'verify', '应写入 verify 日志: ' + JSON.stringify(saved.progressLogs.map((l) => l.kind)));
    const b2 = await bpage.evaluate(() => {
      const e = document.querySelector('.of-bubble[data-agent="doubao"]');
      return { text: e.querySelector('.of-bubble-text').textContent, title: e.querySelector('.of-bubble-step strong').textContent, detail: e.querySelector('.of-bubble-detail').textContent, badge: e.querySelector('.of-bubble-badge').textContent, prog: e.querySelector('.of-bubble-progress i').style.width, feedback: (e.querySelector('.of-bubble-feedback') || {}).textContent || '', open: e.getAttribute('data-open') };
    });
    assert(b2.open === 'true' && /第 2\/3 步/.test(b2.text) && b2.badge === '第 2/3 步' && b2.title === '完成一次签到并截图', '应推进到第 2 步: ' + JSON.stringify(b2));
    assert(/做什么：完成一次签到并截图/.test(b2.detail) && /需要交什么证据：需要（填 http\/https 链接/.test(b2.detail), '第 2 步说明/证据要求不符: ' + b2.detail);
    assert(/已进入下一步/.test(b2.feedback), '应提示已进入下一步: ' + b2.feedback);
    await shot(bpage, '05-desktop-guiding-step2.png');

    // 刷新：默认全部折叠；重新展开并协助 → 仍停在第 2 步（服务端真实状态）
    await bpage.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
    await waitReady(bpage);
    await bpage.waitForTimeout(500);
    let info = await inspectBubbles(bpage);
    assertAllCollapsed(info, '刷新后');
    await bpage.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
    await bpage.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"]', { timeout: 60000 });
    await bpage.click('.of-bubble[data-agent="doubao"] [data-of="bubble-assist"]');
    await bpage.waitForFunction(() => {
      const b = document.querySelector('.of-bubble[data-agent="doubao"]');
      return b && b.getAttribute('data-state') === 'guiding' && /第 2\/3 步/.test((b.querySelector('.of-bubble-text') || {}).textContent || '');
    }, null, { timeout: 60000 });
    const b3 = await bpage.evaluate(() => document.querySelector('.of-bubble[data-agent="doubao"]').textContent.replace(/\s+/g, ' '));
    assert(/完成一次签到并截图/.test(b3) && /需要交什么证据：需要（填 http\/https 链接/.test(b3), '刷新后应仍为第 2 步: ' + b3.slice(0, 240));
    saved = storedBubbleProject();
    assert(saved.stepsTrack[0].status === 'done' && saved.stepsTrack[1].status === 'pending', '刷新后服务端状态应保持');
    return 'guiding 第 1/3 步 → 无证据 self_reported(+日志) → 非法证据被拒 → 合法证据 verify_pending → 核验通过 done 并推进第 2/3 步；刷新后默认折叠、重开仍第 2 步';
  });

  await step('卡住了：真实步骤 blocked + 指派 Muse-1 + 阻塞事件/KPI；Muse-1 气泡显示「收到指派…尚未完成排查」且不假称完成', async () => {
    await bpage.click('.of-bubble[data-agent="doubao"] [data-act="stuck"]');
    await bpage.waitForFunction(() => {
      const b = document.querySelector('.of-bubble[data-agent="doubao"]');
      return b && b.getAttribute('data-state') === 'blocked' && /已指派 Muse-1/.test(b.textContent);
    }, null, { timeout: 60000 });
    const saved = storedBubbleProject();
    const s2 = saved.stepsTrack[1];
    assert(s2.status === 'blocked' && s2.assignee === 'muse-1', '第 2 步应 blocked + muse-1: ' + JSON.stringify(s2));
    const stLog = saved.progressLogs[saved.progressLogs.length - 1];
    assert(stLog.kind === 'stuck' && stLog.assignee === 'muse-1' && /卡住了/.test(stLog.text), '卡住日志不符: ' + JSON.stringify(stLog));
    const d = await bpage.evaluate(() => {
      const e = document.querySelector('.of-bubble[data-agent="doubao"]');
      return { feedback: e.querySelector('.of-bubble-feedback').textContent, detail: e.querySelector('.of-bubble-detail').textContent, kpiBlocked: document.querySelector('.of-kpi[data-key="blocked"] b').textContent.trim(), events: document.getElementById('ofEvents').textContent };
    });
    assert(/已记录卡点，已指派 Muse-1 接手排查/.test(d.feedback), '豆包卡点提示不符: ' + d.feedback);
    assert(/卡住 · 已指派 Muse-1/.test(d.detail), '步骤状态应显示卡住/已指派: ' + d.detail);
    assert(d.kpiBlocked === '1' && /卡在|阻塞/.test(d.events), '应生成阻塞事件与 KPI: kpi=' + d.kpiBlocked + ' events=' + d.events);
    await bpage.waitForTimeout(350);

    // 切到 Muse-1：豆包收起、Muse-1 展开
    const dm = await inspectBubbles(bpage);
    assert(dm.list.find((x) => x.agent === 'muse-1').visible, 'Muse-1 胶囊应可见');
    await bpage.click('.of-bubble[data-agent="muse-1"] .of-bubble-cap');
    await bpage.waitForFunction(() => {
      const b = document.querySelector('.of-bubble[data-agent="muse-1"]');
      return b && b.getAttribute('data-open') === 'true' && /收到指派/.test(b.textContent);
    }, null, { timeout: 60000 });
    const m1info = await inspectBubbles(bpage);
    assert(m1info.openIds.join(',') === 'muse-1', '应只展开 Muse-1: ' + m1info.openIds.join(','));
    assert(m1info.list.find((x) => x.agent === 'doubao').cls.includes('of-bubble--collapsed'), 'Muse-1 展开后豆包应收起');
    const m1 = await bpage.evaluate(() => {
      const e = document.querySelector('.of-bubble[data-agent="muse-1"]');
      const ag = window.__actnowOfficeTest.state().data.agents.find((a) => a.id === 'muse-1') || {};
      return { text: e.querySelector('.of-bubble-text').textContent, state: e.getAttribute('data-state'), status: e.querySelector('.of-bubble-status').textContent, online: !!ag.online, drawerHidden: document.getElementById('ofDrawer').hidden };
    });
    assert(/第 2 步「完成一次签到并截图」/.test(m1.text) && /已指派给 Muse-1/.test(m1.text) && /在气泡里点了卡住了/.test(m1.text), 'Muse-1 消息应基于真实进度日志: ' + m1.text);
    assert(!/已完成排查|已修复|已解决/.test(m1.text), 'Muse-1 不应假称已完成排查: ' + m1.text);
    assert(m1.state === 'message', 'Muse-1 指派消息应为 message: ' + m1.state);
    assert(m1.online ? /在线/.test(m1.status) : /离线/.test(m1.status), 'Muse-1 状态必须与真实心跳一致: ' + JSON.stringify(m1));
    await shot(bpage, '06-desktop-muse1-assigned.png');
    return 's2=blocked+Muse-1；阻塞事件/KPI/日志入库；Muse-1 气泡=收到指派（' + m1.status + '，未假称完成）；豆包已自动收起';
  });

  await step('真实数据应答：WorkBuddy 收益不可估值不编数字；Muse-2 统计与 KPI 一致；点气泡内按钮不误收起', async () => {
    // 关闭当前 Muse-1 气泡，打开 WorkBuddy
    await bpage.keyboard.press('Escape');
    await bpage.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 });
    await bpage.click('.of-bubble[data-agent="workbuddy"] .of-bubble-cap');
    await bpage.waitForFunction(() => { const b = document.querySelector('.of-bubble[data-agent="workbuddy"]'); return b && b.getAttribute('data-open') === 'true'; }, null, { timeout: 60000 });
    await bpage.click('.of-bubble[data-agent="workbuddy"] [data-of="bubble-assist"]');
    await bpage.waitForFunction(() => /不可估值/.test(document.querySelector('.of-bubble[data-agent="workbuddy"] .of-bubble-text').textContent), null, { timeout: 60000 });
    const wb = await bpage.evaluate(() => {
      const e = document.querySelector('.of-bubble[data-agent="workbuddy"]');
      return { text: e.querySelector('.of-bubble-text').textContent, buttons: Array.from(e.querySelectorAll('.of-bubble-actions button')).map((x) => x.textContent.trim()), open: e.getAttribute('data-open') };
    });
    assert(wb.open === 'true', 'WorkBuddy 应保持展开');
    assert(/气泡引导测试项目/.test(wb.text) && /已投入：\$0/.test(wb.text) && /已实现现金：—/.test(wb.text), '投入/已实现应与真实记录一致: ' + wb.text);
    assert(/预计现金收益：不可估值（未发币、无公开价格）/.test(wb.text), '不可估值及原因应明确: ' + wb.text);
    assert(!/\$[1-9]/.test(wb.text), '不应编造非零金额: ' + wb.text);
    assert(/提醒：\d+ 条/.test(wb.text), '应给出提醒条数: ' + wb.text);
    assert(wb.buttons.includes('打开收益与提醒') && wb.buttons.includes('我需要协助'), '缺少按钮: ' + wb.buttons.join('/'));
    await shot(bpage, '07-desktop-workbuddy-reply.png');

    // 关闭 WorkBuddy 展开，切到 Muse-2
    await bpage.keyboard.press('Escape');
    await bpage.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 });
    await bpage.click('.of-bubble[data-agent="muse-2"] .of-bubble-cap');
    await bpage.waitForFunction(() => { const b = document.querySelector('.of-bubble[data-agent="muse-2"]'); return b && b.getAttribute('data-open') === 'true'; }, null, { timeout: 60000 });
    await bpage.click('.of-bubble[data-agent="muse-2"] [data-of="bubble-assist"]');
    await bpage.waitForFunction(() => /待你确认问题/.test(document.querySelector('.of-bubble[data-agent="muse-2"] .of-bubble-text').textContent), null, { timeout: 60000 });
    const m2 = await bpage.evaluate(() => {
      const e = document.querySelector('.of-bubble[data-agent="muse-2"]');
      const kp = {};
      document.querySelectorAll('.of-kpi').forEach((x) => { kp[x.getAttribute('data-key')] = x.querySelector('b').textContent.trim(); });
      return { text: e.querySelector('.of-bubble-text').textContent, buttons: Array.from(e.querySelectorAll('.of-bubble-actions button')).map((x) => x.textContent.trim()), kp, open: e.getAttribute('data-open') };
    });
    assert(m2.open === 'true', 'Muse-2 应保持展开');
    assert(new RegExp('待你确认问题：' + m2.kp.pendingOwner + ' 个').test(m2.text), '待你确认数应与 KPI 一致: ' + m2.text + ' vs ' + JSON.stringify(m2.kp));
    assert(new RegExp('待审核反馈：' + m2.kp.pendingFeedback + ' 条').test(m2.text), '待审核反馈数应一致: ' + m2.text);
    assert(new RegExp('阻塞项：' + m2.kp.blocked + ' 个').test(m2.text) && /阻塞项：1 个/.test(m2.text), '阻塞项应为 1: ' + m2.text);
    assert(new RegExp('即将到期：' + m2.kp.due + ' 个').test(m2.text) && /未读提醒：\d+ 条/.test(m2.text), '到期/未读提醒应来自真实状态: ' + m2.text);
    assert(m2.buttons.includes('查看待办提醒') || m2.buttons.includes('打开会客区'), '缺少动作按钮: ' + m2.buttons.join('/'));
    await shot(bpage, '08-desktop-muse2-reply.png');
    await bpage.keyboard.press('Escape');
    await bpage.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 });
    return 'WorkBuddy=已投入$0/已实现—/预计不可估值(未发币、无公开价格)/提醒N条；Muse-2=与 KPI 一致的 5 项统计';
  });

  await step('agent_message 实时接入：折叠胶囊只做提示点/高亮（不自动展开、不泄露正文）；展开后看到最新内容并标实时消息/离线上次消息', async () => {
    const post = (body) => fetch(BASE + '/api/office/action', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + AGENT_TOKEN }, body: JSON.stringify(body),
    }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => ({})) }));
    const hb = await post({ action: 'heartbeat', agentId: 'workbuddy', status: 'working', currentTask: '播报收益口径' });
    assert(hb.status === 200 && hb.j.ok, 'workbuddy 心跳失败: ' + JSON.stringify(hb.j).slice(0, 120));
    const pushed = 'WorkBuddy 实时播报：真实数据已核对，预计现金收益按「不可估值」口径展示。';
    const msg1 = await post({ action: 'agent_message', agentId: 'workbuddy', projectId: BUBBLE_PROJECT.id, kind: 'status', text: pushed, cta: { label: '打开收益与提醒', action: 'desk' } });
    assert(msg1.status === 200 && msg1.j.ok && msg1.j.agent.bubble.text === pushed, 'agent_message 推送失败: ' + JSON.stringify(msg1.j).slice(0, 200));
    const offMsg = '监控播报：这是一条离线前留下的历史消息。';
    const msg2 = await post({ action: 'agent_message', agentId: 'muse-2', kind: 'alert', text: offMsg });
    assert(msg2.status === 200 && msg2.j.ok && msg2.j.agent.online === false && msg2.j.agent.bubble.text === offMsg, '离线 Agent 消息应可写入且保持离线: ' + JSON.stringify(msg2.j.agent).slice(0, 200));

    await bpage.click('#ofRefresh');
    await bpage.waitForFunction(() => {
      const w = document.querySelector('.of-bubble[data-agent="workbuddy"]');
      const m = document.querySelector('.of-bubble[data-agent="muse-2"]');
      return w && m && w.classList.contains('of-bubble--ping') && m.classList.contains('of-bubble--ping');
    }, null, { timeout: 60000 });
    await bpage.waitForTimeout(250);
    const info = await inspectBubbles(bpage);
    assertAllCollapsed(info, '实时消息到达后仍折叠');
    const html = info.html;
    assert(!html.includes(pushed) && !html.includes(offMsg), '折叠胶囊 DOM 不应泄露实时消息正文');
    assert(!/实时消息|离线 · 上次消息/.test(html), '折叠态不应出现状态文字');
    for (const id of ['workbuddy', 'muse-2']) {
      const b = info.list.find((x) => x.agent === id);
      assert(b.ping && b.dataPing === 'true', id + ' 应带提示点/高亮: ' + JSON.stringify({ cls: b.cls, dataPing: b.dataPing }));
      assert(b.capLabel === BUBBLE_NAMES[id] + ' · ' + BUBBLE_ROLES[id] + '，点击展开对话（有新消息）', id + ' 有新消息时 aria-label 应提示: ' + b.capLabel);
      assert(b.text === BUBBLE_ROLES[id], id + ' 胶囊仍只显示职位文本: ' + JSON.stringify(b.text));
    }
    for (const id of ['doubao', 'muse-1']) assert(!info.list.find((x) => x.agent === id).ping, id + ' 不应被误标提示点');
    await shot(bpage, '09-desktop-realtime-ping.png');

    // 展开 workbuddy：在线 → 实时消息 + 推送内容 + 白名单 CTA；提示点清除
    await bpage.click('.of-bubble[data-agent="workbuddy"] .of-bubble-cap');
    await bpage.waitForFunction((want) => {
      const b = document.querySelector('.of-bubble[data-agent="workbuddy"]');
      return b && b.getAttribute('data-open') === 'true' && b.querySelector('.of-bubble-text') && b.querySelector('.of-bubble-text').textContent === want;
    }, pushed, { timeout: 60000 });
    await bpage.waitForTimeout(300);
    const res = await bpage.evaluate(() => {
      const q = (id) => {
        const e = document.querySelector('.of-bubble[data-agent="' + id + '"]');
        return { state: e.getAttribute('data-state'), ping: e.classList.contains('of-bubble--ping'), status: e.querySelector('.of-bubble-status') ? e.querySelector('.of-bubble-status').textContent : '', text: e.querySelector('.of-bubble-text') ? e.querySelector('.of-bubble-text').textContent : '', buttons: Array.from(e.querySelectorAll('.of-bubble-actions button')).map((x) => ({ t: x.textContent.trim(), cta: x.getAttribute('data-cta') || '' })) };
      };
      return { wb: q('workbuddy'), m1: q('muse-1'), m2: q('muse-2') };
    });
    assert(res.wb.state === 'message' && res.wb.ping === false && res.wb.status === '实时消息' && res.wb.text === pushed, '在线实时消息显示不符: ' + JSON.stringify(res.wb));
    assert(res.wb.buttons.some((x) => x.t === '打开收益与提醒' && x.cta === 'desk') && res.wb.buttons.some((x) => x.t === '我需要协助'), '实时消息应展示白名单 CTA + 我需要协助: ' + JSON.stringify(res.wb.buttons));
    assert(!res.wb.text.includes('我是 WorkBuddy'), '实时消息应覆盖默认欢迎语');
    await shot(bpage, '10-desktop-realtime-message.png');

    // 点 CTA 打开真实作战桌抽屉
    await bpage.click('.of-bubble[data-agent="workbuddy"] [data-act="cta"]');
    await bpage.waitForSelector('#ofDrawer:not([hidden]) .of-roles', { timeout: 60000 });
    const drawerText = await bpage.evaluate(() => document.getElementById('ofDrawer').innerText);
    assert(/气泡引导测试项目/.test(drawerText), 'CTA desk 应打开真实项目作战桌');
    await bpage.click('#ofDrawer [data-of="close-drawer"]');
    await bpage.waitForFunction(() => document.getElementById('ofDrawer').hidden, null, { timeout: 60000 });
    // 关闭气泡
    await bpage.keyboard.press('Escape');
    await bpage.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 });

    // 展开 muse-2：离线历史消息 → data-state=offline + 「离线 · 上次消息」+ 正文一致
    await bpage.click('.of-bubble[data-agent="muse-2"] .of-bubble-cap');
    await bpage.waitForFunction((want) => {
      const b = document.querySelector('.of-bubble[data-agent="muse-2"]');
      return b && b.getAttribute('data-open') === 'true' && b.querySelector('.of-bubble-text') && b.querySelector('.of-bubble-text').textContent === want;
    }, offMsg, { timeout: 60000 });
    await bpage.waitForTimeout(250);
    const off = await bpage.evaluate(() => {
      const e = document.querySelector('.of-bubble[data-agent="muse-2"]');
      return { state: e.getAttribute('data-state'), status: e.querySelector('.of-bubble-status').textContent, text: e.querySelector('.of-bubble-text').textContent, ping: e.classList.contains('of-bubble--ping') };
    });
    assert(off.state === 'offline' && /离线 · 上次消息/.test(off.status) && off.text === offMsg && off.ping === false, '离线历史消息应标「离线 · 上次消息」且不伪装在线: ' + JSON.stringify(off));
    await bpage.keyboard.press('Escape');
    await bpage.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 });
    return '心跳后推送→折叠胶囊高亮+aria 提示且 DOM 无正文/无自动展开；展开 workbuddy=实时消息+CTA 打开真实作战桌；muse-2=离线 · 上次消息';
  });

  await step('三视口定位（1440×900 / 1024×768 / 393×852）：各自头顶锚点、底边上方 9px、尾巴对准头部、最大高度不超舞台（内部滚动）、无底部裁切、无横向溢出', async () => {
    const summary = [];
    for (const vp of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 393, height: 852 }]) {
      const { ctx, pg } = await freshBubblePage(vp);
      try {
        let info = await inspectBubbles(pg);
        assert(info.list.length === 4, vp.width + '：应有 4 个气泡');
        assertAllCollapsed(info, vp.width + ' 初始');
        assert(info.collapsedOverlaps.length === 0, vp.width + ' 初始折叠胶囊互相重叠: ' + info.collapsedOverlaps.join(','));
        assert(info.pairOverlaps.length === 0, vp.width + ' 初始任意气泡重叠: ' + info.pairOverlaps.join(','));
        assert(info.outOfStage.length === 0, vp.width + ' 初始气泡超出舞台: ' + info.outOfStage.join(','));
        assert(info.scrollW <= info.innerW, vp.width + ' 初始出现横向滚动: ' + info.scrollW);
        for (const id of BUBBLE_ORDER) assertAnchoredToHead(info, id, vp.width + ' 初始');
        if (vp.width === 1024) await shot(pg, '15-desktop-1024-collapsed.png');
        if (vp.width === 393) await shot(pg, '11-mobile-collapsed.png');

        // 展开豆包
        await pg.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
        await pg.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"]', { timeout: 60000 });
        await settleBubble(pg, 'doubao');
        info = await inspectBubbles(pg);
        assert(info.openIds.join(',') === 'doubao', vp.width + '：应只展开豆包');
        let d = info.list.find((x) => x.agent === 'doubao');
        const wantW = vp.width <= 760 ? Math.min(280, vp.width - 24) : 264;
        assert(Math.abs(d.rect.w - wantW) <= 1.5, vp.width + '：展开气泡宽应为 ' + wantW + '，实际 ' + d.rect.w);
        assertAnchoredToHead(info, 'doubao', vp.width + ' 豆包展开');
        assert(info.outOfStage.length === 0, vp.width + ' 豆包展开超出舞台: ' + info.outOfStage.join(','));
        assert(d.rect.b <= info.anchors.doubao.y - 7.5, vp.width + '：气泡底边不能盖住头顶: bottom=' + d.rect.b + ' anchorY=' + info.anchors.doubao.y);
        assert(d.scrollH >= d.clientH, vp.width + '：气泡内部滚动高度异常 ' + d.scrollH + '/' + d.clientH);
        assert(info.scrollW <= info.innerW, vp.width + ' 豆包展开出现横向滚动: ' + info.scrollW);
        assert(info.collapsedOverlaps.length === 0, vp.width + ' 豆包展开后折叠胶囊之间重叠: ' + info.collapsedOverlaps.join(','));
        if (vp.width >= 1024) assert(info.pairOverlaps.length === 0, vp.width + ' 豆包展开与其它气泡重叠: ' + info.pairOverlaps.join(','));
        if (vp.width === 1024) await shot(pg, '16-desktop-1024-open.png');
        if (vp.width === 393) await shot(pg, '12-mobile-doubao-open.png');

        // 关闭 → 展开 WorkBuddy（同样只贴自己头顶、尾巴指向头部、不出舞台）
        await pg.keyboard.press('Escape');
        await pg.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 });
        await pg.click('.of-bubble[data-agent="workbuddy"] .of-bubble-cap');
        await pg.waitForSelector('.of-bubble[data-agent="workbuddy"][data-open="true"]', { timeout: 60000 });
        await settleBubble(pg, 'workbuddy');
        info = await inspectBubbles(pg);
        assert(info.openIds.join(',') === 'workbuddy', vp.width + '：应只展开 WorkBuddy');
        assertAnchoredToHead(info, 'workbuddy', vp.width + ' WorkBuddy 展开');
        assert(info.outOfStage.length === 0, vp.width + ' WorkBuddy 展开超出舞台: ' + info.outOfStage.join(','));
        const wb = info.list.find((x) => x.agent === 'workbuddy');
        assert(wb.rect.b <= info.anchors.workbuddy.y - 7.5, vp.width + '：WorkBuddy 气泡底边应在头顶上方');
        if (vp.width === 1024) await shot(pg, '17-desktop-1024-workbuddy-open.png');
        if (vp.width === 393) await shot(pg, '14-mobile-workbuddy-open.png');
        summary.push(vp.width + '×' + vp.height + ' 豆包 ' + Math.round(d.rect.w) + '×' + Math.round(d.rect.h) + ' 尾巴x=' + Math.round(d.tailCenterX) + '/' + Math.round(info.anchors.doubao.x) + ' 内部滚动 ' + d.scrollH + '/' + d.clientH);
      } finally {
        await ctx.close();
      }
    }
    return summary.join('；');
  });

  await step('磨砂玻璃视觉：折叠胶囊与展开卡片均为半透明（alpha 0.45–0.65）+ backdrop-filter blur（含 -webkit-），四家强调色保留，动效只用 opacity/translate，reduced-motion 关闭', async () => {
    await bpage.evaluate(() => { try { window.__actnowOfficeTest.bubbleClose(); } catch (e) { /* ignore */ } });
    await bpage.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 }).catch(() => {});
    // 折叠胶囊
    let info = await inspectBubbles(bpage);
    assertAllCollapsed(info, '玻璃检查前');
    const capAlpha = rgbaAlpha(info.list[0].bg);
    for (const b of info.list) {
      const al = rgbaAlpha(b.bg);
      assert(al != null && al >= 0.45 && al <= 0.65, b.agent + ' 胶囊背景应半透明 0.45–0.65: ' + b.bg);
      assert(/blur\(14px\)/.test(b.bf) && /saturate\(/.test(b.bf), b.agent + ' 胶囊缺少模糊 backdrop-filter: ' + b.bf);
      assert(b.radius === '999px' && b.borderTopWidth === '1px', b.agent + ' 胶囊应为 1px 边圆角胶囊: ' + b.radius + ' ' + b.borderTopWidth);
    }
    const accents = {};
    info.list.forEach((b) => { accents[b.agent] = b.accent.toLowerCase(); });
    assert(accents.doubao === '#9a7bff' && accents.workbuddy === '#5aa7ff' && accents['muse-1'] === '#e3cfa5' && accents['muse-2'] === '#3ee08f', '四家强调色变量应保留: ' + JSON.stringify(accents));
    // 展开气泡
    await bpage.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
    await bpage.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"]', { timeout: 60000 });
    await settleBubble(bpage, 'doubao');
    info = await inspectBubbles(bpage);
    const d = info.list.find((x) => x.agent === 'doubao');
    const alpha = rgbaAlpha(d.bg);
    assert(alpha != null && alpha >= 0.45 && alpha <= 0.65, '展开气泡背景应半透明 0.45–0.65: ' + d.bg);
    assert(/blur\(16px\)/.test(d.bf) && /saturate\(/.test(d.bf), '展开气泡 backdrop-filter 应含 blur(16px): ' + d.bf);
    assert(/rgba\(/.test(d.bgImage) && !/rgba\((?:[^)]*,\s*0\.9[0-9]?\))/.test(d.bgImage), '展开气泡渐变不应为不透明 (.90+): ' + d.bgImage);
    assert(d.radius === '16px' && d.borderTopWidth === '1px' && d.boxShadow !== 'none', '展开气泡应为圆角玻璃卡片 + 边框 + 阴影: ' + JSON.stringify({ r: d.radius, bw: d.borderTopWidth, sh: d.boxShadow.slice(0, 40) }));
    const css = fs.readFileSync(path.join(REPO, 'office-agent-theme.css'), 'utf8');
    const kf = /@keyframes of-bubble-in\{([\s\S]*?)\n\}/.exec(css);
    assert(kf && /translate:/.test(kf[1]) && !/transform\s*:/.test(kf[1]), '入场 keyframes 必须只用 opacity + 独立 translate，不占用 transform');
    assert(/@media \(prefers-reduced-motion:reduce\)[\s\S]*\.of-bubble\.of-bubble--open/.test(css), '皮肤应包含 reduced-motion 关闭展开动效的规则');
    await bpage.emulateMedia({ reducedMotion: 'reduce' });
    await bpage.waitForTimeout(80);
    const rm = await bpage.evaluate(() => {
      const e = document.querySelector('.of-bubble[data-agent="doubao"]');
      const cap = document.createElement('div'); // 使用现有折叠胶囊的 animationName 需要折叠态，此处读 open 与 computed
      return { openAnim: getComputedStyle(e).animationName, openTransform: e.style.transform };
    });
    assert(rm.openAnim === 'none', 'prefers-reduced-motion 下展开动画应关闭: ' + rm.openAnim);
    assert(/translate3d\(/.test(rm.openTransform), '展开气泡仍应使用 JS inline transform 定位: ' + rm.openTransform);
    await bpage.emulateMedia({ reducedMotion: 'no-preference' });
    await bpage.keyboard.press('Escape');
    await bpage.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 });
    // preview.html 静态预览仍可用
    const prev = await bubbleCtx.newPage();
    watch(prev, 'office-bubble-preview');
    await prev.goto(BASE + '/docs/office-agent-visuals/preview.html', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await prev.waitForSelector('#ofBubbles .of-bubble', { timeout: 60000 });
    await prev.waitForTimeout(500);
    const pv = await prev.evaluate(() => {
      const bs = Array.from(document.querySelectorAll('#ofBubbles .of-bubble'));
      return { n: bs.length, widths: bs.map((e) => Math.round(e.getBoundingClientRect().width)), bf: getComputedStyle(bs[0]).backdropFilter || getComputedStyle(bs[0]).webkitBackdropFilter, sw: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), iw: window.innerWidth };
    });
    assert(pv.n === 4 && pv.widths.every((w) => w > 200), 'preview.html 四个气泡应正常渲染: ' + JSON.stringify(pv));
    assert(/blur\(16px\)/.test(pv.bf), 'preview.html 也应呈现磨砂玻璃: ' + pv.bf);
    await shot(prev, '21-preview-glass.png');
    await prev.close();
    return '胶囊 alpha=' + capAlpha + ' blur(14px)；展开 alpha=' + alpha + ' blur(16px)；强调色 ' + Object.values(accents).join('/') + '；reduced-motion 动画 none；preview.html 4 卡片可用';
  });

  await step('WebGL 不可用降级：4 个职位胶囊 + 点击展开完整卡片，引导/按钮可用，点空白可收起，无横向滚动', async () => {
    const { ctx, pg } = await freshBubblePage({ width: 1280, height: 800 });
    try {
      await pg.goto(BASE + '/office.html?nogl=1&poll=600000', { waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitReady(pg);
      await pg.waitForSelector('#ofBubbles.of-bubbles--fallback .of-bubble', { timeout: 60000 });
      await pg.waitForTimeout(400);
      let info = await inspectBubbles(pg);
      assert(info.isFallback, '未进入降级模式');
      assertAllCollapsed(info, '降级模式初始');
      assert(info.collapsedOverlaps.length === 0, '降级卡片重叠: ' + info.collapsedOverlaps.join(','));
      await pg.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
      await pg.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"] .of-bubble-text', { timeout: 60000 });
      await pg.click('.of-bubble[data-agent="doubao"] [data-of="bubble-assist"]');
      await pg.waitForFunction(() => { const b = document.querySelector('.of-bubble[data-agent="doubao"]'); return b && b.getAttribute('data-state') === 'guiding' && /第 2\/3 步/.test((b.querySelector('.of-bubble-text') || {}).textContent || ''); }, null, { timeout: 60000 });
      await pg.waitForTimeout(250);
      const fb = await pg.evaluate(() => {
        const e = document.querySelector('.of-bubble[data-agent="doubao"]');
        const sc = e.querySelector('.of-bubble-scroll');
        const btns = Array.from(e.querySelectorAll('.of-bubble-actions button')).map((x) => ({ t: x.textContent.trim(), vis: x.getBoundingClientRect().height > 0 }));
        return { text: e.textContent.replace(/\s+/g, ' '), btns, scrollH: sc.scrollHeight, clientH: sc.clientHeight, overflow: getComputedStyle(sc).overflowY, sw: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), iw: window.innerWidth };
      });
      assert(/气泡引导测试项目/.test(fb.text) && /完成一次签到并截图/.test(fb.text) && /已指派 Muse-1/.test(fb.text), '降级模式引导内容不完整: ' + fb.text.slice(0, 280));
      for (const t of ['我做完了', '卡住了', '打开完整面板']) assert(fb.btns.some((x) => x.t === t && x.vis), '降级模式缺少按钮 ' + t + ': ' + JSON.stringify(fb.btns));
      assert(fb.scrollH <= fb.clientH + 1, '降级模式应展示完整内容（无需内部滚动）: ' + fb.scrollH + '/' + fb.clientH);
      assert(fb.sw <= fb.iw, '降级模式出现横向滚动: ' + fb.sw);
      await shot(pg, '18-fallback-cards.png');
      await pg.click('#of3dFallback');
      await pg.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 });
      assertAllCollapsed(await inspectBubbles(pg), '降级模式点空白收起后');
      return '?nogl=1 → 4 个职位胶囊可点；豆包展开第 2/3 步（已有阻塞指派）内容与按钮完整、无横向滚动；点空白收起';
    } finally {
      await ctx.close();
    }
  });

  await step('393px 手机端：默认折叠 4 个窄胶囊不重叠；点豆包展开（宽 280）紧凑完整；「我需要协助」→ 引导 → 点按钮真实落库', async () => {
    const seededForIsolatedRun = await ensureBubbleProgressForIsolatedRun();
    const { ctx, pg } = await freshBubblePage({ width: 393, height: 852 });
    try {
      let info = await inspectBubbles(pg);
      assertAllCollapsed(info, '手机初始');
      assert(info.collapsedOverlaps.length === 0, '手机初始胶囊重叠: ' + info.collapsedOverlaps.join(','));
      for (const id of BUBBLE_ORDER) assertAnchoredToHead(info, id, '手机初始');
      assert(info.scrollW <= 393, '手机初始横向滚动: ' + info.scrollW);
      await pg.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
      await pg.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"]', { timeout: 60000 });
      await settleBubble(pg, 'doubao');
      info = await inspectBubbles(pg);
      const d = info.list.find((x) => x.agent === 'doubao');
      assert(Math.abs(d.rect.w - 280) <= 1, '手机展开宽应为 280: ' + d.rect.w);
      assertAnchoredToHead(info, 'doubao', '手机豆包展开');
      assert(info.pairOverlaps.length === 0, '手机豆包展开后可见气泡仍重叠: ' + info.pairOverlaps.join(','));
      assert(info.scrollW <= 393, '手机展开横向滚动: ' + info.scrollW);
      assert(d.rect.t >= -1 && d.rect.b <= info.stage.h + 1, '手机展开超出舞台: ' + JSON.stringify(d.rect));
      await pg.click('.of-bubble[data-agent="doubao"] [data-of="bubble-assist"]');
      await pg.waitForFunction(() => { const b = document.querySelector('.of-bubble[data-agent="doubao"]'); return b && b.getAttribute('data-state') === 'guiding' && /第 2\/3 步/.test((b.querySelector('.of-bubble-text') || {}).textContent || ''); }, null, { timeout: 60000 });
      await pg.waitForTimeout(300);
      const mg = await pg.evaluate(() => {
        const e = document.querySelector('.of-bubble[data-agent="doubao"]');
        const r = e.getBoundingClientRect();
        const st = document.querySelector('.of-stage').getBoundingClientRect();
        const done = e.querySelector('[data-act="done"]');
        const dr = done.getBoundingClientRect();
        return { inside: r.left >= st.left - 1 && r.right <= st.right + 1 && r.top >= st.top - 1 && r.bottom <= st.bottom + 1, doneW: dr.width, doneH: dr.height, buttons: Array.from(e.querySelectorAll('.of-bubble-actions button')).map((x) => x.textContent.trim()), text: e.querySelector('.of-bubble-text').textContent, scrollH: e.querySelector('.of-bubble-scroll').scrollHeight, clientH: e.querySelector('.of-bubble-scroll').clientHeight, sw: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) };
      });
      assert(mg.inside, '手机引导气泡超出舞台: ' + JSON.stringify(mg));
      assert(/第 2\/3 步/.test(mg.text), '手机引导应显示第 2/3 步: ' + mg.text);
      for (const t of ['我做完了', '卡住了', '打开完整面板']) assert(mg.buttons.includes(t), '手机引导缺少按钮 ' + t + ': ' + mg.buttons);
      assert(mg.sw <= 393, '手机引导横向滚动: ' + mg.sw);
      await shot(pg, '13-mobile-guiding.png');
      await pg.click('.of-bubble[data-agent="doubao"] [data-act="done"]');
      await pg.waitForFunction(() => /待补证据/.test((document.querySelector('.of-bubble[data-agent="doubao"] .of-bubble-feedback') || {}).textContent || ''), null, { timeout: 60000 });
      const saved = storedBubbleProject();
      assert(saved.stepsTrack[1].status === 'self_reported' && saved.stepsTrack[1].assignee === '', '手机端点「我做完了」应真实写回 self_reported: ' + JSON.stringify(saved.stepsTrack[1]));
      const sw2 = await pg.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
      assert(sw2 <= 393, '手机端点按后横向滚动: ' + sw2);
      await shot(pg, '23-mobile-after-done.png');
      // 收起按钮
      await pg.click('.of-bubble[data-agent="doubao"] .of-bubble-fold');
      await pg.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 60000 });
      // 切到 WorkBuddy 展开：其它折叠胶囊若与卡片重叠必须 hidden（主管理线复核发现的 2px 重叠回归）
      await pg.click('.of-bubble[data-agent="workbuddy"] .of-bubble-cap');
      await pg.waitForSelector('.of-bubble[data-agent="workbuddy"][data-open="true"]', { timeout: 60000 });
      await settleBubble(pg, 'workbuddy');
      const infoW = await inspectBubbles(pg);
      assert(infoW.pairOverlaps.length === 0, '手机 WorkBuddy 展开后可见气泡仍重叠: ' + infoW.pairOverlaps.join(',') + ' covered=' + infoW.list.filter((x) => /of-bubble--covered/.test(x.cls)).map((x) => x.agent).join(','));
      return '393×852：胶囊 38.5px 窄标签不重叠；展开 280px 贴头顶（尾巴指向头部）；引导第 2/3 步可操作并真实写回 self_reported；豆包/WorkBuddy 展开可见气泡零重叠' + (seededForIsolatedRun ? '（独立分段运行：已通过接口补齐 s1 done / s2 blocked 前置）' : '');
    } finally {
      await ctx.close();
    }
  });

  await step('Agent 形象接入：四 Agent 透明立绘 Sprite（不加载 office-agent-models.js，getSpriteInfo 均 sprite）+ 气泡/在岗头像 1024px；缺图回退程序小人不白屏', async () => {
    // 真实素材环境：四 Agent 均直接加载 /assets/office/agents/{id}.png 透明 Sprite
    const { ctx, pg } = await freshBubblePage({ width: 1440, height: 900 });
    try {
      await pg.waitForFunction(() => { const si = window.Office3D && window.Office3D.getSpriteInfo ? window.Office3D.getSpriteInfo() : {}; return ['doubao', 'workbuddy', 'muse-1', 'muse-2'].every((id) => si[id] === 'sprite'); }, null, { timeout: 60000 });
      await pg.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
      await pg.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"] img.of-bubble-avatar', { timeout: 60000 });
      const real = await pg.evaluate(() => {
        const img = document.querySelector('.of-bubble--doubao img.of-bubble-avatar');
        const coachImg = document.querySelector('#ofTeamList .of-agent-ava img');
        const resNames = performance.getEntriesByType('resource').map((e) => e.name);
        return {
          sprites: window.Office3D.getSpriteInfo(), anchors: window.Office3D.getAgentAnchors(),
          noimg: document.querySelector('.of-bubble--doubao').classList.contains('of-bubble-noimg'),
          imgOk: !!img && img.complete && img.naturalWidth === 1024, teamOk: !!coachImg && coachImg.complete && coachImg.naturalWidth === 1024,
          hasModelLib: typeof window.OfficeAgentModels !== 'undefined',
          modelScriptDom: !!document.querySelector('script[src*="office-agent-models"]'),
          modelRequests: resNames.filter((n) => /office-agent-models\.js/.test(n)).length,
          pngRequests: Array.from(new Set(resNames.filter((n) => /\/assets\/office\/agents\/[a-z0-9-]+\.png/.test(n)).map((n) => n.replace(/^.*\/assets\//, '/assets/')))).sort(),
        };
      });
      assert(Object.values(real.sprites).every((v) => v === 'sprite') && Object.keys(real.sprites).length === 4, '四个 Agent 应全部为透明立绘 sprite: ' + JSON.stringify(real.sprites));
      assert(Object.keys(real.anchors).length === 4 && Object.values(real.anchors).every((a) => a.visible && a.headY > 1.8 && a.headY < 2.2), 'sprite 模式下锚点应在立绘头顶(≈1.98): ' + JSON.stringify(real.anchors));
      assert(real.noimg === false && real.imgOk && real.teamOk, 'PNG 到位时气泡/在岗头像应加载 1024px 原图且不进入 noimg: ' + JSON.stringify(real));
      assert(real.hasModelLib === false && real.modelScriptDom === false && real.modelRequests === 0, '页面不应加载 office-agent-models.js / OfficeAgentModels: ' + JSON.stringify(real));
      assert(real.pngRequests.length === 4, '四个 Agent 应各请求 1 张立绘 PNG: ' + JSON.stringify(real.pngRequests));
      await shot(pg, '19-agent-sprites.png');
    } finally { await ctx.close(); }

    // 缺图环境（阻断 PNG 404）：回退程序小人，不白屏；头像首字占位
    const missCtx = await newCtx({ width: 1440, height: 900 }, bubbleToken, BUBBLE_EMAIL);
    await missCtx.route('**/*', (route) => {
      const u = route.request().url();
      if (u.startsWith(BASE)) {
        if (/\/assets\/office\/agents\/[a-z0-9-]+\.png/.test(u)) return route.fulfill({ status: 404, contentType: 'text/plain', body: 'missing' });
        return route.continue();
      }
      if (u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
      return route.abort();
    });
    await missCtx.addInitScript(([tk, em]) => { try { localStorage.setItem('actnow-auth-v1', JSON.stringify({ accessToken: tk, refreshToken: 'rt_seed', email: em })); } catch (e) { /* ignore */ } }, [bubbleToken, BUBBLE_EMAIL]);
    const miss = await missCtx.newPage();
    watch(miss, 'office-missing-assets');
    try {
      await miss.goto(BASE + '/office.html?poll=600000', { waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitReady(miss);
      await miss.waitForFunction(() => { const si = window.Office3D && window.Office3D.getSpriteInfo ? window.Office3D.getSpriteInfo() : {}; return ['doubao', 'workbuddy', 'muse-1', 'muse-2'].every((id) => si[id] === 'fallback'); }, null, { timeout: 60000 });
      await miss.waitForTimeout(300);
      await miss.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
      await miss.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"]', { timeout: 60000 });
      await miss.waitForFunction(() => document.querySelector('.of-bubble--doubao').classList.contains('of-bubble-noimg'), null, { timeout: 60000 });
      const fb = await miss.evaluate(() => {
        const b = document.querySelector('.of-bubble--doubao');
        const fbSpan = b.querySelector('.of-bubble-fallback');
        const teamImg = document.querySelector('#ofTeamList .of-agent-ava img');
        const cv = document.getElementById('office3d');
        return {
          sprites: window.Office3D.getSpriteInfo(), anchors: window.Office3D.getAgentAnchors(), ready: window.Office3D.ready,
          noimg: b.classList.contains('of-bubble-noimg'), fbText: fbSpan ? fbSpan.textContent : '', fbDisplay: fbSpan ? getComputedStyle(fbSpan).display : '',
          teamHidden: teamImg ? teamImg.style.display === 'none' : false, bubbles: document.querySelectorAll('#ofBubbles .of-bubble').length,
          canvasVisible: !!cv && getComputedStyle(cv).display !== 'none' && cv.clientWidth > 0 && cv.clientHeight > 0,
        };
      });
      assert(Object.values(fb.sprites).every((v) => v === 'fallback') && Object.keys(fb.sprites).length === 4, '缺图时 4 个 Agent 应回退程序小人 fallback: ' + JSON.stringify(fb.sprites));
      assert(fb.ready === true && fb.canvasVisible === true, '缺图回退时 3D 场景应正常渲染不白屏: ' + JSON.stringify(fb));
      assert(Object.keys(fb.anchors).length === 4 && Object.values(fb.anchors).every((a) => a && a.headY > 1.8 && a.headY < 2.2), '缺图回退时锚点仍应在头顶(≈1.98): ' + JSON.stringify(fb.anchors));
      assert(fb.noimg && fb.fbText === '豆' && fb.fbDisplay === 'flex', '缺图时气泡应显示首字圆形占位: ' + JSON.stringify(fb));
      assert(fb.teamHidden && fb.bubbles === 4, '缺图时在岗列表头像应隐藏破图、4 个气泡仍在: ' + JSON.stringify(fb));
      await shot(miss, '20-missing-assets-fallback.png');
    } finally { await missCtx.close(); }
    return '四 Agent 透明立绘 sprite×4（锚点≈1.98 + 头像 1024px；无 office-agent-models.js/OfficeAgentModels 请求）；缺 PNG 回退程序小人 fallback×4 不白屏 + 气泡 noimg 首字占位';
  });

  await step('气泡文档与静态资源：数据契约/接入文档存在；office.html 版本号统一；PNG 为 1024×1024 RGBA 且与最新 base64 解码一致', async () => {
    const doc = fs.readFileSync(path.join(REPO, 'docs/office-agent-bubble-api.md'), 'utf8');
    for (const k of ['agent_message', 'AGENT_TASK_TOKEN', 'heartbeat', 'curl', 'bubble_text', 'bubble_cta', 'doubao', 'workbuddy', 'muse-1', 'muse-2', 'coach', 'desk', 'visitors', 'reminders']) assert(doc.includes(k), '气泡接入文档缺少: ' + k);
    const contract = fs.readFileSync(path.join(REPO, 'docs/office-data-contract.md'), 'utf8');
    for (const k of ['bubble', 'agent_message', 'office_bubble']) assert(contract.includes(k), '数据契约缺少: ' + k);
    const r = await fetch(BASE + '/docs/office-agent-bubble-api.md');
    assert(r.status === 200, '气泡接入文档未随站点提供');
    const html = fs.readFileSync(path.join(REPO, 'office.html'), 'utf8');
    for (const f of ['office.css', 'office-agent-theme.css', 'office-realtime.css', 'office3d.js', 'office.js']) {
      const m = new RegExp(f.replace('.', '\\.') + '\\?v=([0-9a-z]+)').exec(html);
      assert(m && m[1] === '20270108a', f + ' 版本号应为 20270108a: ' + (m && m[1]));
    }
    for (const id of ['doubao', 'workbuddy', 'muse-1', 'muse-2']) {
      const png = fs.readFileSync(path.join(REPO, 'assets/office/agents', id + '.png'));
      const cleanB64 = path.join(REPO, 'docs/office-agent-visuals/agents-clean-b64', id + '.png.b64.txt');
      const oldB64 = path.join(REPO, 'docs/office-agent-visuals/agents-png-b64', id + '.png.b64.txt');
      const b64 = fs.readFileSync(fs.existsSync(cleanB64) ? cleanB64 : oldB64);
      const dec = Buffer.from(b64.toString('utf8').replace(/\s+/g, ''), 'base64');
      assert(png.equals(dec), id + '.png 与最新 base64 解码字节不一致');
      assert(png.slice(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), id + '.png 不是有效 PNG');
      const w = png.readUInt32BE(16), h = png.readUInt32BE(20), bd = png[24], ct = png[25];
      assert(w === 1024 && h === 1024 && bd === 8 && ct === 6, id + '.png 应为 1024×1024 8bit RGBA: ' + JSON.stringify({ w, h, bd, ct }));
    }
    return 'docs 文档可访问；office.html 5 个资源版本 20270108a；4 张 PNG 与最新 base64（agents-clean-b64 v2）字节一致且 1024×1024 RGBA';
  });

  await bubbleCtx.close();


  /* ================================================================ 第 2 块：实时自动刷新 + Agent 任务闭环 + 豆包 AI 对话教练 */
  const RT_SHOTS = path.join(REPO, 'docs', 'office-realtime-test');
  fs.mkdirSync(RT_SHOTS, { recursive: true });
  if (!E2E_FILTERING) for (const f of fs.readdirSync(RT_SHOTS)) { if (/\.png$/i.test(f)) fs.unlinkSync(path.join(RT_SHOTS, f)); }
  const rtShot = (pg, name) => pg.screenshot({ path: path.join(RT_SHOTS, name) });
  const actApi = (tk, body) => fetch(BASE + '/api/office/action', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tk }, body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => ({})) }));
  const agentAct = (body) => actApi(AGENT_TOKEN, body);
  const agentMsg = (agentId, text, extra) => agentAct(Object.assign({ action: 'agent_message', agentId, text, kind: 'status' }, extra || {}));
  const inboxApi = (agentId) => fetch(BASE + '/api/office/agent-inbox?agentId=' + encodeURIComponent(agentId), { headers: { authorization: 'Bearer ' + AGENT_TOKEN } })
    .then(async (r) => ({ status: r.status, j: await r.json().catch(() => ({})) }));
  const coachApi = (tk, body) => fetch(BASE + '/api/office/coach-chat', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tk }, body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => ({})) }));
  function storedOf(email, id) {
    const u = rt.supabase.getUserByEmail(email);
    return ((u && u.user_metadata && u.user_metadata.actnow_projects) || []).find((p) => p && p.id === id) || null;
  }
  async function taskRows(where) { return (await rt.supabase.query('select * from public.office_agent_tasks where ' + where + ' order by id asc')).rows; }
  function agentCli(args, agentId) {
    // 注意：本地 runtime 的 HTTP 服务就跑在本进程里，必须异步子进程，不能用 execFileSync 阻塞事件循环
    const env = Object.assign({}, process.env, { ACTNOW_BASE: BASE, AGENT_TASK_TOKEN: AGENT_TOKEN, AGENT_ID: agentId || 'muse-1' });
    return new Promise((resolve, reject) => {
      execFile(process.execPath, [path.join(REPO, 'scripts/office/agent-client.mjs')].concat(args), { env, encoding: 'utf8', timeout: 20000 }, (err, stdout, stderr) => {
        if (err) return reject(new Error('agent-client ' + args.join(' ') + ' 失败: ' + String((stderr || err.message || err)).slice(0, 300)));
        try { resolve(JSON.parse(stdout)); } catch (e) { reject(new Error('agent-client 输出不是 JSON: ' + String(stdout).slice(0, 200))); }
      });
    });
  }
  async function ctxWithStateCounter(viewport, token, email) {
    const ctx = await newCtx(viewport, token, email);
    await ctx.addInitScript(() => {
      try {
        const orig = window.fetch;
        window.__stateCalls = 0;
        window.fetch = function (u, o) {
          try {
            const s = String(u && u.url ? u.url : u);
            if (s.indexOf('/api/office/state') >= 0) window.__stateCalls++;
          } catch (e) { /* ignore */ }
          return orig.apply(this, arguments);
        };
      } catch (e) { /* ignore */ }
    });
    return ctx;
  }
  const MODEL_ENV_KEYS = ['HANDOFF_MODEL_BASE_URL', 'HANDOFF_MODEL_API_KEY', 'HANDOFF_MODEL', 'AI_RELAY_BASE_URL', 'AI_RELAY_API_KEY', 'AI_RELAY_MODEL', 'DASHSCOPE_API_KEY', 'DASHSCOPE_BASE_URL', 'DASHSCOPE_MODEL', 'DASHSCOPE_HANDOFF_MODEL'];
  async function withModelCleared(fn) {
    const saved = {};
    for (const k of MODEL_ENV_KEYS) saved[k] = rt.env[k];
    try {
      for (const k of MODEL_ENV_KEYS) rt.env[k] = '';
      return await fn();
    } finally {
      for (const k of MODEL_ENV_KEYS) { if (saved[k] !== undefined) rt.env[k] = saved[k]; else delete rt.env[k]; }
    }
  }
  const pollInfo = (pg) => pg.evaluate(() => window.__actnowOfficeTest.pollInfo());
  const stepsUntouched = (p) => { const st = (p && p.stepsTrack) || []; return st.every((x) => x.status === 'pending') && !((p && p.progressLogs) || []).length && p.steps === CHAT_PROJECT.steps; };
  const syncText = (pg) => pg.evaluate(() => { const e = document.getElementById('ofSync'); return { text: (e.textContent || '').replace(/\s+/g, ' ').trim(), state: e.getAttribute('data-state') }; });

  await step('自动轮询：默认 15s（测试注入可调且最小 1000ms）；无变化不重绘 DOM；心跳/agent_message/卡住后不点刷新，一个周期内自动更新在线/提示点/KPI（不自动展开、不泄露正文）', async () => {
    const LIVE_EMAIL = 'office-live@test.local';
    rt.supabase.createConfirmedUser(LIVE_EMAIL, OWNER_PASSWORD, [LIVE_PROJECT]);
    const liveToken = rt.supabase.signIn(LIVE_EMAIL, OWNER_PASSWORD).access_token;

    // 默认间隔 15s；?poll=50 被夹到最小 1000ms（禁止高频轮询）
    const defCtx = await newCtx({ width: 1280, height: 800 }, liveToken, LIVE_EMAIL);
    const defPg = await defCtx.newPage();
    watch(defPg, 'office-poll-default');
    await defPg.goto(BASE + '/office.html', { waitUntil: 'load', timeout: 45000 });
    await waitReady(defPg);
    const defInfo = await pollInfo(defPg);
    assert(defInfo.intervalMs === 15000 && defInfo.enabled === true, '默认轮询间隔应为 15000ms 且已开启: ' + JSON.stringify(defInfo));
    await defPg.goto(BASE + '/office.html?poll=50', { waitUntil: 'load', timeout: 45000 });
    await waitReady(defPg);
    const clampInfo = await pollInfo(defPg);
    assert(clampInfo.intervalMs === 1000, '?poll=50 应被夹到最小 1000ms: ' + JSON.stringify(clampInfo));
    await defCtx.close();

    const liveCtx = await ctxWithStateCounter({ width: 1440, height: 900 }, liveToken, LIVE_EMAIL);
    const pg = await liveCtx.newPage();
    watch(pg, 'office-live-poll');
    pg.on('dialog', async (d) => { try { await d.accept(''); } catch (e) { /* ignore */ } });
    await pg.goto(BASE + '/office.html?poll=1000', { waitUntil: 'load', timeout: 45000 });
    await waitReady(pg);
    await pg.waitForFunction(() => window.__actnowOfficeTest.pollInfo().state === 'ok', null, { timeout: 6000 });
    let info = await pollInfo(pg);
    assert(info.intervalMs === 1000 && info.enabled && info.state === 'ok' && info.lastOkAt > 0, '轮询应已成功一轮: ' + JSON.stringify(info));
    let sync = await syncText(pg);
    assert(sync.state === 'ok' && /^自动同步 · 上次更新 \d{2}:\d{2}:\d{2}$/.test(sync.text), '同步指示文案不符: ' + JSON.stringify(sync));
    assert(await kpi(pg, 'blocked') === '0', '初始 KPI 阻塞应 0');
    assert(/\d \/ 4 在线/.test(await pg.textContent('#ofTeamOnline')), '在岗摘要应为 N / 4 在线（仅内部 Agent）');
    let bub = await inspectBubbles(pg);
    assertAllCollapsed(bub, '轮询页初始');
    assert(bub.list.every((b) => !b.ping), '初始不应有提示点');

    // 状态签名不变：连续两次轮询成功但不重绘 DOM（保留节点标记）
    await pg.evaluate(() => {
      document.getElementById('ofQueueList').__keepMe = 'yes';
      document.querySelector('.of-bubble[data-agent="doubao"]').__keepBubble = 'b1';
      window.__callsAtIdle = window.__stateCalls;
    });
    await pg.waitForFunction(() => window.__stateCalls >= window.__callsAtIdle + 2, null, { timeout: 8000 });
    const idle = await pg.evaluate(() => ({
      queue: document.getElementById('ofQueueList').__keepMe, bub: document.querySelector('.of-bubble[data-agent="doubao"]').__keepBubble,
      calls: window.__stateCalls, lastOkAt: window.__actnowOfficeTest.pollInfo().lastOkAt, state: window.__actnowOfficeTest.pollInfo().state,
    }));
    assert(idle.queue === 'yes' && idle.bub === 'b1', 'state 签名未变时不应重绘 DOM（节点标记被清掉）: ' + JSON.stringify(idle));
    assert(idle.state === 'ok', '轮询状态应为 ok: ' + idle.state);

    // 心跳：不点刷新，一个轮询周期内 Agent 在线状态自动更新
    const hb = await agentAct({ action: 'heartbeat', agentId: 'muse-2', status: 'working', currentTask: '自动轮询心跳检查' });
    assert(hb.status === 200 && hb.j.ok, '心跳失败');
    await pg.waitForFunction(() => /自动轮询心跳检查/.test(document.getElementById('ofTeamList').textContent), null, { timeout: 5000 });
    const m2Row = await pg.evaluate(() => Array.from(document.querySelectorAll('#ofTeamList .of-agent')).map((e) => ({ t: e.innerText.replace(/\s+/g, ' '), c: e.className })).find((x) => /Muse-2/.test(x.t)));
    assert(m2Row && /online/.test(m2Row.c) && /工作中/.test(m2Row.t), 'Muse-2 应自动变为在线/工作中: ' + JSON.stringify(m2Row));

    // agent_message：不点刷新，一个周期内自动出现提示点/高亮（不自动展开、DOM 不泄露正文）
    const liveMsg = '实时轮询推送：WorkBuddy 已核对收益口径（不可估值）。';
    const pushed = await agentMsg('workbuddy', liveMsg, { projectId: LIVE_PROJECT.id, cta: { label: '打开收益与提醒', action: 'desk' } });
    assert(pushed.status === 200 && pushed.j.ok, 'agent_message 推送失败: ' + JSON.stringify(pushed.j).slice(0, 160));
    await pg.waitForFunction((txt) => {
      const w = document.querySelector('.of-bubble[data-agent="workbuddy"]');
      return w && w.classList.contains('of-bubble--ping') && w.getAttribute('data-ping') === 'true' && !document.getElementById('ofBubbles').innerHTML.includes(txt);
    }, liveMsg, { timeout: 5000 }).catch(async (e) => { throw new Error('一个轮询周期内应自动出现提示点且不泄露正文: ' + JSON.stringify(await inspectBubbles(pg))); });
    bub = await inspectBubbles(pg);
    assertAllCollapsed(bub, '自动提示后');
    assert(bub.list.find((b) => b.agent === 'workbuddy').ping === true && /（有新消息）/.test(bub.list.find((b) => b.agent === 'workbuddy').capLabel), 'workbuddy 胶囊应有新消息提示与 aria 提示');
    assert(bub.list.filter((b) => b.agent !== 'workbuddy').every((b) => !b.ping), '其它胶囊不应被误标提示点: ' + JSON.stringify(bub.list.map((b) => b.agent + ':' + b.ping)));
    assert(bub.html.indexOf(liveMsg) < 0 && !/实时轮询推送|收益口径/.test(bub.html), '折叠 DOM 不应泄露实时消息正文');
    assert(bub.openCount === 0 && bub.bubbleOpen === '', '轮询不得自动展开气泡');
    await rtShot(pg, '01-auto-poll-ping.png');

    // 另一处（别的端）把步骤标卡住：KPI 阻塞与事件条自动更新
    const stuck = await actApi(liveToken, { action: 'coach', projectId: LIVE_PROJECT.id, stepId: 's1', op: 'stuck', text: '自动轮询 KPI 检查' });
    assert(stuck.status === 200 && stuck.j.ok, 'stuck 失败: ' + JSON.stringify(stuck.j).slice(0, 160));
    await pg.waitForFunction(() => {
      const k = document.querySelector('.of-kpi[data-key="blocked"] b').textContent.trim();
      const ev = document.getElementById('ofEvents').textContent;
      return k === '1' && /自动轮询测试项目|卡在|阻塞/.test(ev);
    }, null, { timeout: 5000 });
    assert(await kpi(pg, 'blocked') === '1', 'KPI 阻塞应自动更新为 1');
    const after = await pollInfo(pg);
    assert(after.state === 'ok' && after.lastOkAt >= info.lastOkAt, '轮询成功状态应保持');
    const callsNow = await pg.evaluate(() => window.__stateCalls);
    assert(callsNow >= 4, '轮询应持续发出 state 请求: ' + callsNow);
    await liveCtx.close();
    return '默认 15000ms / ?poll=50 夹到 1000ms；无变化两轮不重绘 DOM；心跳→1/4 在线；agent_message→仅 workbuddy 提示点且 DOM 无正文/不展开；卡住→KPI 阻塞 0→1；共 ' + callsNow + ' 次 state 请求均非点击触发';
  });

  await step('自动轮询：抽屉输入/气泡证据输入聚焦时不打断、不冲掉内容与滚动位置，失焦后补应用并保留打开状态', async () => {
    const LIVE2_EMAIL = 'office-live2@test.local';
    rt.supabase.createConfirmedUser(LIVE2_EMAIL, OWNER_PASSWORD, [LIVE_PROJECT]);
    const live2Token = rt.supabase.signIn(LIVE2_EMAIL, OWNER_PASSWORD).access_token;
    const ctx = await ctxWithStateCounter({ width: 1440, height: 900 }, live2Token, LIVE2_EMAIL);
    const pg = await ctx.newPage();
    watch(pg, 'office-live-defer');
    await pg.goto(BASE + '/office.html?poll=1000', { waitUntil: 'load', timeout: 45000 });
    await waitReady(pg);
    await pg.waitForFunction(() => window.__actnowOfficeTest.pollInfo().state === 'ok', null, { timeout: 6000 });

    // 打开抽屉 → 教练面板，在补充说明里输入；记录滚动位置
    await pg.click('#ofQueueList .of-pj:has-text("实时轮询测试项目")');
    await pg.waitForSelector('#ofDrawer:not([hidden]) .of-roles', { timeout: 10000 });
    await pg.click('#ofDrawer .of-dtab:has-text("教练")');
    await pg.waitForSelector('#ofDrawer .of-coach-card', { timeout: 8000 });
    await pg.fill('#ofCoachText', '正在输入的补充说明，轮询不能冲掉');
    const drawerScroll = await pg.evaluate(() => { const b = document.getElementById('ofDrawerBody'); b.scrollTop = Math.min(90, b.scrollHeight - b.clientHeight); return b.scrollTop; });
    const active1 = await pg.evaluate(() => document.activeElement && document.activeElement.id);
    assert(active1 === 'ofCoachText', '输入后焦点应在 #ofCoachText: ' + active1);

    // 聚焦输入期间推送两条变更：轮询应跳过/延后 apply
    const msg2 = '延迟应用测试：豆包新消息不该在输入时冲进来。';
    await agentMsg('doubao', msg2, { projectId: LIVE_PROJECT.id });
    await agentAct({ action: 'heartbeat', agentId: 'workbuddy', status: 'working', currentTask: '输入期间的在线变更' });
    await pg.waitForTimeout(2300);
    let info = await pollInfo(pg);
    assert(info.state === 'deferred', '输入期间轮询应处于 deferred: ' + JSON.stringify(info));
    let sync = await syncText(pg);
    assert(sync.state === 'deferred' && /正在输入，稍后应用/.test(sync.text), '同步指示应提示稍后应用: ' + JSON.stringify(sync));
    let d1 = await pg.evaluate(() => ({
      val: document.getElementById('ofCoachText').value, active: document.activeElement && document.activeElement.id,
      drawerScroll: document.getElementById('ofDrawerBody').scrollTop, drawerOpen: !document.getElementById('ofDrawer').hidden,
      doubaoText: (window.__actnowOfficeTest.state().data.agents.find((a) => a.id === 'doubao') || { bubble: {} }).bubble.text || '',
      team: document.getElementById('ofTeamOnline').textContent,
      ping: document.querySelector('.of-bubble[data-agent="doubao"]').classList.contains('of-bubble--ping'),
    }));
    assert(d1.val === '正在输入的补充说明，轮询不能冲掉' && d1.active === 'ofCoachText', '输入内容/焦点被冲掉: ' + JSON.stringify(d1));
    assert(d1.drawerOpen && Math.abs(d1.drawerScroll - drawerScroll) <= 2, '抽屉打开状态/滚动位置被冲掉: ' + JSON.stringify({ got: d1.drawerScroll, want: drawerScroll }));
    assert(d1.doubaoText !== msg2 && !d1.ping, '聚焦输入时应延后 apply（新消息不应立即生效）: ' + JSON.stringify(d1.doubaoText));
    await rtShot(pg, '02-poll-deferred-typing.png');

    // 失焦 → 补应用：新消息生效并出现提示点，输入内容/滚动位置保留
    await pg.evaluate(() => document.getElementById('ofCoachText').blur());
    await pg.waitForFunction(() => document.querySelector('.of-bubble[data-agent="doubao"]').classList.contains('of-bubble--ping'), null, { timeout: 4000 });
    await pg.waitForTimeout(200);
    const d2 = await pg.evaluate(() => ({
      val: document.getElementById('ofCoachText').value, drawerOpen: !document.getElementById('ofDrawer').hidden,
      drawerScroll: document.getElementById('ofDrawerBody').scrollTop,
      doubaoText: (window.__actnowOfficeTest.state().data.agents.find((a) => a.id === 'doubao') || { bubble: {} }).bubble.text || '',
      team: document.getElementById('ofTeamOnline').textContent,
      wbRow: (function () { var e = Array.from(document.querySelectorAll('#ofTeamList .of-agent')).find(function (x) { return /WorkBuddy/.test(x.innerText); }); return e ? e.innerText.replace(/\s+/g, ' ') : ''; })(),
      ping: document.querySelector('.of-bubble[data-agent="doubao"]').classList.contains('of-bubble--ping'),
      bubbleOpen: window.__actnowOfficeTest.state().bubbleOpen,
    }));
    assert(d2.doubaoText === msg2 && d2.ping, '失焦后应补应用未读消息并标提示点: ' + JSON.stringify(d2));
    assert(/输入期间的在线变更/.test(d2.wbRow) && /工作中/.test(d2.wbRow), '失焦后心跳变更应补应用: ' + d2.wbRow);
    assert(d2.val === '正在输入的补充说明，轮询不能冲掉', '失焦补应用后输入内容应保留: ' + JSON.stringify(d2.val));
    assert(d2.drawerOpen && Math.abs(d2.drawerScroll - drawerScroll) <= 2, '失焦补应用后抽屉应保持打开且滚动位置保留: ' + JSON.stringify({ got: d2.drawerScroll, want: drawerScroll }));
    assert(d2.bubbleOpen === '', '气泡应保持折叠');
    await pg.click('#ofDrawer [data-of="close-drawer"]');
    await pg.waitForFunction(() => document.getElementById('ofDrawer').hidden === true, null, { timeout: 5000 });
    await pg.waitForTimeout(300);

    // 打开豆包气泡 → 引导 → 在证据输入框输入并保持焦点；期间再次推送心跳
    await pg.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
    await pg.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"]', { timeout: 6000 });
    await pg.click('.of-bubble[data-agent="doubao"] [data-of="bubble-assist"]');
    await pg.waitForFunction(() => { const b = document.querySelector('.of-bubble[data-agent="doubao"]'); return b && b.getAttribute('data-state') === 'guiding'; }, null, { timeout: 6000 });
    await pg.fill('.of-bubble-evidence', 'https://example.com/keep-during-poll.png');
    const bubScroll = await pg.evaluate(() => document.querySelector('.of-bubble[data-agent="doubao"] .of-bubble-scroll').scrollTop);
    const m1RowBefore = await pg.evaluate(() => { const e = Array.from(document.querySelectorAll('#ofTeamList .of-agent')).find((x) => /Muse-1/.test(x.innerText)); return e ? e.innerText.replace(/\s+/g, ' ') : ''; });
    await agentAct({ action: 'heartbeat', agentId: 'muse-1', status: 'working', currentTask: '气泡输入期间的在线变更' });
    await pg.waitForTimeout(2300);
    info = await pollInfo(pg);
    const b1 = await pg.evaluate(() => {
      const e = document.querySelector('.of-bubble[data-agent="doubao"]');
      return {
        open: e.getAttribute('data-open'), state: e.getAttribute('data-state'), bubbleOpen: window.__actnowOfficeTest.state().bubbleOpen,
        val: e.querySelector('.of-bubble-evidence') ? e.querySelector('.of-bubble-evidence').value : '',
        activeIsEvidence: document.activeElement && document.activeElement.classList.contains('of-bubble-evidence'),
        scroll: e.querySelector('.of-bubble-scroll').scrollTop,
        team: document.getElementById('ofTeamOnline').textContent,
        m1Row: (function () { var r = Array.from(document.querySelectorAll('#ofTeamList .of-agent')).find(function (x) { return /Muse-1/.test(x.innerText); }); return r ? r.innerText.replace(/\s+/g, ' ') : ''; })(),
      };
    });
    assert(info.state === 'deferred', '气泡内输入期间也应 deferred: ' + JSON.stringify(info));
    assert(b1.open === 'true' && b1.bubbleOpen === 'doubao' && b1.state === 'guiding', '气泡应保持展开且仍为引导态: ' + JSON.stringify(b1));
    assert(b1.val === 'https://example.com/keep-during-poll.png' && b1.activeIsEvidence, '证据输入内容/焦点被冲掉: ' + JSON.stringify(b1));
    assert(Math.abs(b1.scroll - bubScroll) <= 1, '气泡滚动位置被冲掉: ' + JSON.stringify({ got: b1.scroll, want: bubScroll }));
    assert(!/气泡输入期间的在线变更/.test(b1.m1Row) && b1.m1Row === m1RowBefore, '聚焦时不应立即应用心跳变更: ' + b1.m1Row);
    // 失焦后补应用：气泡仍展开、输入内容与引导态保留，心跳生效
    await pg.evaluate(() => { const e = document.querySelector('.of-bubble-evidence'); if (e) e.blur(); });
    await pg.waitForFunction(() => /气泡输入期间的在线变更/.test(document.getElementById('ofTeamList').textContent), null, { timeout: 4000 });
    await pg.waitForTimeout(200);
    const b2 = await pg.evaluate(() => {
      const e = document.querySelector('.of-bubble[data-agent="doubao"]');
      return {
        open: e.getAttribute('data-open'), state: e.getAttribute('data-state'), bubbleOpen: window.__actnowOfficeTest.state().bubbleOpen,
        val: e.querySelector('.of-bubble-evidence') ? e.querySelector('.of-bubble-evidence').value : '',
        text: (e.querySelector('.of-bubble-text') || {}).textContent || '',
        m1Row: (function () { var r = Array.from(document.querySelectorAll('#ofTeamList .of-agent')).find(function (x) { return /Muse-1/.test(x.innerText); }); return r ? r.innerText.replace(/\s+/g, ' ') : ''; })(),
      };
    });
    assert(/气泡输入期间的在线变更/.test(b2.m1Row) && /工作中/.test(b2.m1Row), '失焦补应用后心跳变更应生效: ' + b2.m1Row);
    assert(b2.open === 'true' && b2.bubbleOpen === 'doubao' && b2.state === 'guiding', '失焦补应用后气泡应保持展开引导态: ' + JSON.stringify(b2));
    assert(b2.val === 'https://example.com/keep-during-poll.png', '失焦补应用后证据输入应保留: ' + JSON.stringify(b2.val));
    assert(/第 1\/3 步/.test(b2.text), '引导内容应保持: ' + b2.text);
    await pg.keyboard.press('Escape');
    await pg.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 5000 });
    const sw = await pg.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
    assert(sw <= 1440, '出现横向滚动: ' + sw);
    await ctx.close();
    return '抽屉输入：deferred 期间输入/焦点/抽屉滚动(90)不变，失焦后补应用且内容与滚动保留；气泡证据输入：deferred 期间不收起/不丢输入/不改滚动，失焦后保留 guiding+证据并应用心跳';
  });

  await step('自动轮询：document.hidden 暂停、切回可见立即补一次；连续失败退避 2x/4x 并恢复；401 停止轮询并提示登录过期（控制台 0 错）', async () => {
    const LIVE3_EMAIL = 'office-live3@test.local';
    rt.supabase.createConfirmedUser(LIVE3_EMAIL, OWNER_PASSWORD, [LIVE_PROJECT]);
    const live3Token = rt.supabase.signIn(LIVE3_EMAIL, OWNER_PASSWORD).access_token;

    // A. 页面隐藏暂停 / 可见立即补一次
    const ctxA = await ctxWithStateCounter({ width: 1280, height: 800 }, live3Token, LIVE3_EMAIL);
    const pgA = await ctxA.newPage();
    watch(pgA, 'office-live-hidden');
    await pgA.goto(BASE + '/office.html?poll=1000', { waitUntil: 'load', timeout: 45000 });
    await waitReady(pgA);
    await pgA.waitForFunction(() => window.__actnowOfficeTest.pollInfo().state === 'ok', null, { timeout: 6000 });
    await pgA.evaluate(() => {
      window.__forceHidden = false;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__forceHidden === true });
      window.__forceHidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const cHidden = await pgA.evaluate(() => window.__stateCalls);
    await pgA.waitForTimeout(1900);
    const hiddenInfo = await pollInfo(pgA);
    const cAfterHidden = await pgA.evaluate(() => window.__stateCalls);
    assert(cAfterHidden === cHidden, 'document.hidden 时不应发出 state 请求: ' + cHidden + ' → ' + cAfterHidden);
    assert(hiddenInfo.state === 'paused', '隐藏时轮询状态应为 paused: ' + JSON.stringify(hiddenInfo));
    const syncPaused = await syncText(pgA);
    assert(syncPaused.state === 'paused' && /已暂停/.test(syncPaused.text), '隐藏时指示器应显示已暂停: ' + JSON.stringify(syncPaused));
    await pgA.evaluate(() => { window.__forceHidden = false; document.dispatchEvent(new Event('visibilitychange')); });
    await pgA.waitForFunction((n) => window.__stateCalls >= n + 1 && window.__actnowOfficeTest.pollInfo().state === 'ok', cAfterHidden, { timeout: 2500 });
    assert((await pollInfo(pgA)).state === 'ok', '切回可见应立即补一次并恢复 ok');
    await ctxA.close();

    // B. 连续失败退避：1000 → 2000 → 4000 → 成功后恢复 1000
    const ctxB = await ctxWithStateCounter({ width: 1280, height: 800 }, live3Token, LIVE3_EMAIL);
    const pgB = await ctxB.newPage();
    watch(pgB, 'office-live-backoff');
    let failState = false;
    await pgB.route('**/api/office/state*', (route) => (failState ? route.abort() : route.fallback()));
    await pgB.goto(BASE + '/office.html?poll=1000', { waitUntil: 'load', timeout: 45000 });
    await waitReady(pgB);
    await pgB.waitForFunction(() => window.__actnowOfficeTest.pollInfo().state === 'ok', null, { timeout: 6000 });
    failState = true;
    await pgB.waitForFunction(() => window.__actnowOfficeTest.pollInfo().failures === 1, null, { timeout: 3500 });
    const f1 = await pollInfo(pgB);
    const syncErr = await syncText(pgB);
    assert(f1.nextDelayMs === 2000 && f1.state === 'error', '第 1 次失败后下次应 2000ms 且状态 error: ' + JSON.stringify(f1));
    assert(syncErr.state === 'error' && /连接失败，2 秒后重试/.test(syncErr.text), '连接失败指示器不符: ' + JSON.stringify(syncErr));
    await pgB.waitForFunction(() => window.__actnowOfficeTest.pollInfo().failures === 2, null, { timeout: 3500 });
    const f2 = await pollInfo(pgB);
    assert(f2.nextDelayMs === 4000 && f2.failures === 2, '第 2 次连续失败后下次应 4000ms: ' + JSON.stringify(f2));
    await pgB.waitForTimeout(3200);
    const stillF2 = await pollInfo(pgB);
    assert(stillF2.failures === 2, '退避 4s 期间不应提前重试: ' + JSON.stringify(stillF2));
    failState = false;
    await pgB.waitForFunction(() => window.__actnowOfficeTest.pollInfo().state === 'ok' && window.__actnowOfficeTest.pollInfo().failures === 0, null, { timeout: 5000 });
    const f3 = await pollInfo(pgB);
    assert(f3.intervalMs === 1000 && f3.nextDelayMs === 1000, '成功后应恢复基础间隔 1000ms: ' + JSON.stringify(f3));
    await ctxB.close();

    // C. 401：停止轮询并显示登录过期提示
    const ctxC = await ctxWithStateCounter({ width: 1280, height: 800 }, live3Token, LIVE3_EMAIL);
    const pgC = await ctxC.newPage();
    watch(pgC, 'office-live-401');
    await pgC.goto(BASE + '/office.html?poll=1000', { waitUntil: 'load', timeout: 45000 });
    await waitReady(pgC);
    await pgC.waitForFunction(() => window.__actnowOfficeTest.pollInfo().state === 'ok', null, { timeout: 6000 });
    await pgC.evaluate(() => localStorage.setItem('actnow-auth-v1', JSON.stringify({ accessToken: 'expired-token-for-test', refreshToken: 'x', email: 'expired@test.local' })));
    await pgC.waitForFunction(() => window.__actnowOfficeTest.pollInfo().stopped === true && window.__actnowOfficeTest.pollInfo().state === 'unauthorized', null, { timeout: 4000 });
    const c401 = await pgC.evaluate(() => window.__stateCalls);
    const sync401 = await syncText(pgC);
    assert(sync401.state === 'unauthorized' && /登录已过期/.test(sync401.text), '401 指示器应显示登录过期/已停止: ' + JSON.stringify(sync401));
    await pgC.waitForTimeout(2300);
    const after401 = await pollInfo(pgC);
    const c401b = await pgC.evaluate(() => window.__stateCalls);
    assert(c401b === c401 && after401.stopped === true && after401.timer === false, '401 后应停止轮询（不再发请求）: ' + JSON.stringify({ c401, c401b, after401 }));
    await ctxC.close();
    return '隐藏 1900ms 0 请求→可见立即补 1 次；失败退避 1000→2000→4000→成功恢复 1000；401 停止轮询并显示登录已过期';
  });

  await step('Agent 任务闭环（页面自动同步 + agent-client.mjs）：卡住生成 pending → 脚本 inbox/claim → 「Agent 处理中 · Muse-1」+ 日志 + 气泡已接单 → progress → result 带证据「待你核验」→ 用户核验通过 → verified；done/skip 取消任务', async () => {
    const LOOP_EMAIL = 'office-loop@test.local';
    rt.supabase.createConfirmedUser(LOOP_EMAIL, OWNER_PASSWORD, [LOOP_PROJECT]);
    const loopToken = rt.supabase.signIn(LOOP_EMAIL, OWNER_PASSWORD).access_token;
    const ctx = await ctxWithStateCounter({ width: 1440, height: 900 }, loopToken, LOOP_EMAIL);
    const pg = await ctx.newPage();
    watch(pg, 'office-agent-loop');
    pg.on('dialog', async (d) => { try { await d.accept(''); } catch (e) { /* ignore */ } });
    await pg.goto(BASE + '/office.html?poll=1000', { waitUntil: 'load', timeout: 45000 });
    await waitReady(pg);
    await pg.waitForFunction(() => window.__actnowOfficeTest.pollInfo().state === 'ok', null, { timeout: 6000 });

    // 1) 在教练面板点「卡住了」→ 步骤 blocked + pending 任务
    await pg.click('#ofQueueList .of-pj:has-text("Agent 闭环测试项目")');
    await pg.waitForSelector('#ofDrawer:not([hidden]) .of-roles', { timeout: 10000 });
    await pg.click('#ofDrawer .of-dtab:has-text("教练")');
    await pg.waitForSelector('#ofDrawer .of-coach-card', { timeout: 8000 });
    await pg.fill('#ofCoachText', '钱包连不上，一直转圈');
    await pg.click('#ofDrawer [data-of="coach"][data-op="stuck"]');
    await pg.waitForFunction(() => /已记录卡住/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 10000 });
    await pg.waitForFunction(() => /卡住 · Muse-1/.test(document.getElementById('ofDrawer').innerText), null, { timeout: 8000 });
    let saved = storedOf(LOOP_EMAIL, LOOP_PROJECT.id);
    assert(saved.stepsTrack[0].status === 'blocked' && saved.stepsTrack[0].assignee === 'muse-1', '卡住后步骤应 blocked + muse-1');
    const hbM1 = await agentAct({ action: 'heartbeat', agentId: 'muse-1', status: 'working', currentTask: '处理 Agent 闭环任务' });
    assert(hbM1.status === 200 && hbM1.j.agent.online === true, 'Muse-1 心跳失败');
    const inbox1 = await agentCli(['inbox'], 'muse-1');
    assert(inbox1.ok && Array.isArray(inbox1.tasks), 'agent-client inbox 应返回任务列表: ' + JSON.stringify(inbox1).slice(0, 160));
    const task = inbox1.tasks.find((t) => t.projectId === LOOP_PROJECT.id && t.stepId === 's1');
    assert(task && task.status === 'pending' && task.agentId === 'muse-1' && task.projectName === 'Agent 闭环测试项目' && task.stepTitle === '打开官网并连接钱包' && task.note === '钱包连不上，一直转圈', 'inbox 任务不符: ' + JSON.stringify(task));
    assert(task.instruction === '打开官网并连接钱包' && task.evidenceRequired === false && task.stepIndex === 1 && task.totalSteps === 3, 'inbox 任务上下文不符: ' + JSON.stringify(task));

    // 2) agent-client claim → 页面自动（不点刷新）出现 Agent 处理中 + 日志 + 气泡提示点
    const claimOut = await agentCli(['claim', '--task', task.id, '--text', '已接单，先排查 RPC'], 'muse-1');
    assert(claimOut.ok && claimOut.task.status === 'claimed' && claimOut.task.claimedAt, 'agent-client claim 失败: ' + JSON.stringify(claimOut).slice(0, 200));
    await pg.waitForFunction(() => /Agent 处理中 · Muse-1/.test(document.getElementById('ofDrawer').innerText), null, { timeout: 5000 });
    await pg.waitForFunction(() => /Agent 接单/.test(document.getElementById('ofDrawer').innerText) && /Muse-1/.test(document.getElementById('ofDrawer').innerText), null, { timeout: 5000 });
    await pg.waitForFunction(() => document.querySelector('.of-bubble[data-agent="muse-1"]').classList.contains('of-bubble--ping'), null, { timeout: 5000 });
    let drawerInfo = await pg.evaluate(() => ({ text: document.getElementById('ofDrawer').innerText, pill: (document.querySelector('#ofDrawer .of-step.current .of-step-st') || {}).textContent || '', logs: Array.from(document.querySelectorAll('#ofDrawer .of-log')).map((e) => e.innerText.replace(/\s+/g, ' ')) }));
    assert(/Agent 处理中 · Muse-1/.test(drawerInfo.text), '教练面板应显示 Agent 处理中 · Muse-1');
    assert(/Agent 接单/.test(drawerInfo.logs[0]) && /Muse-1/.test(drawerInfo.logs[0]) && /已接单，先排查 RPC/.test(drawerInfo.logs[0]) && /\d{2}-\d{2} \d{2}:\d{2}/.test(drawerInfo.logs[0]), '进度日志应显示 Agent 接单/名称/时间/内容: ' + JSON.stringify(drawerInfo.logs[0]));
    let bub = await inspectBubbles(pg);
    assertAllCollapsed(bub, 'claim 后');
    assert(bub.list.find((b) => b.agent === 'muse-1').ping && bub.html.indexOf('已接单') < 0, 'Muse-1 折叠胶囊只做提示点、不泄露正文');
    saved = storedOf(LOOP_EMAIL, LOOP_PROJECT.id);
    assert(saved.stepsTrack[0].status === 'in_progress' && saved.stepsTrack[0].assignee === 'muse-1', '主记录步骤应 in_progress + muse-1');
    assert(saved.progressLogs[saved.progressLogs.length - 1].kind === 'agent_claim' && saved.progressLogs[saved.progressLogs.length - 1].actor === 'muse-1', '主记录应追加 agent_claim 日志');
    await rtShot(pg, '03-agent-claimed.png');

    // 3) progress → 日志/气泡自动更新
    const progText = '已定位到 RPC 超时，正在切换备用节点重试';
    const progOut = await agentCli(['progress', '--task', task.id, '--text', progText], 'muse-1');
    assert(progOut.ok && progOut.task.status === 'in_progress' && progOut.task.progressText === progText, 'agent-client progress 失败: ' + JSON.stringify(progOut).slice(0, 200));
    await pg.waitForFunction((txt) => /Agent 进度/.test(document.getElementById('ofDrawer').innerText) && document.getElementById('ofDrawer').innerText.includes(txt), progText, { timeout: 5000 });
    saved = storedOf(LOOP_EMAIL, LOOP_PROJECT.id);
    const lastBefore = saved.progressLogs[saved.progressLogs.length - 1];
    assert(lastBefore.kind === 'agent_progress' && lastBefore.actor === 'muse-1' && lastBefore.actorName === 'Muse-1' && lastBefore.text === progText, 'agent_progress 主记录不符: ' + JSON.stringify(lastBefore));
    // 抽屉打开时 #ofMask 会盖住舞台：先关抽屉再点气泡
    await pg.click('#ofDrawer [data-of="close-drawer"]');
    await pg.waitForFunction(() => document.getElementById('ofDrawer').hidden === true, null, { timeout: 5000 });
    await pg.waitForTimeout(250);
    // 打开 Muse-1 气泡可看到真实进度消息（agent_message）
    await pg.click('.of-bubble[data-agent="muse-1"] .of-bubble-cap');
    await pg.waitForFunction((txt) => {
      const b = document.querySelector('.of-bubble[data-agent="muse-1"]');
      return b && b.getAttribute('data-open') === 'true' && b.querySelector('.of-bubble-text') && b.querySelector('.of-bubble-text').textContent.includes(txt);
    }, progText, { timeout: 6000 });
    await pg.keyboard.press('Escape');
    await pg.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 5000 });
    // 重新打开项目教练抽屉，继续观察 Agent 回传后的页面状态
    await pg.click('#ofQueueList .of-pj:has-text("Agent 闭环测试项目")');
    await pg.waitForSelector('#ofDrawer:not([hidden]) .of-roles', { timeout: 10000 });
    await pg.click('#ofDrawer .of-dtab:has-text("教练")');
    await pg.waitForSelector('#ofDrawer .of-coach-card', { timeout: 8000 });

    // 4) result：坏证据 400；合法证据 → submitted + 步骤待你核验（不得 done）+ 事件 + 气泡 CTA
    const badRes = await agentAct({ action: 'agent_result', taskId: task.id, agentId: 'muse-1', text: '坏证据', evidenceUrl: 'javascript:alert(1)' });
    assert(badRes.status === 400 && badRes.j.code === 'bad_evidence_url', '坏证据链接应 400 bad_evidence_url: ' + badRes.status + JSON.stringify(badRes.j));
    const resText = '已完成：切换节点后领取成功';
    const resOut = await agentCli(['result', '--task', task.id, '--text', resText, '--evidence', 'https://example.com/proof/loop-s1.png'], 'muse-1');
    assert(resOut.ok && resOut.task.status === 'submitted' && resOut.task.evidenceUrl === 'https://example.com/proof/loop-s1.png', 'agent-client result 失败: ' + JSON.stringify(resOut).slice(0, 240));
    saved = storedOf(LOOP_EMAIL, LOOP_PROJECT.id);
    assert(saved.stepsTrack[0].status === 'verify_pending' && saved.stepsTrack[0].evidenceUrl === 'https://example.com/proof/loop-s1.png' && saved.stepsTrack[0].verifiedBy !== 'owner', '有证据应 verify_pending 且不得 done/verified: ' + JSON.stringify(saved.stepsTrack[0]));
    await pg.waitForFunction(() => {
      const dr = document.getElementById('ofDrawer').innerText;
      const ev = document.getElementById('ofEvents').textContent;
      return /待你核验/.test(dr) && /Agent 回传/.test(dr) && dr.includes('已完成：切换节点后领取成功') && /已回传/.test(ev) && /待你核验/.test(ev);
    }, null, { timeout: 5000 });
    drawerInfo = await pg.evaluate(() => ({
      text: document.getElementById('ofDrawer').innerText,
      pill: (document.querySelector('#ofDrawer .of-coach-card h3 .of-step-st') || {}).textContent || '',
      verifyBtn: !!document.querySelector('#ofDrawer [data-of="coach"][data-op="verify"]'),
      logs: Array.from(document.querySelectorAll('#ofDrawer .of-log')).map((e) => e.innerText.replace(/\s+/g, ' ')),
      evLinks: Array.from(document.querySelectorAll('#ofDrawer .of-log a')).map((a) => a.getAttribute('href')),
    }));
    assert(drawerInfo.pill === '待你核验' || /待你核验/.test(drawerInfo.pill), '步骤标签应显示待你核验: ' + JSON.stringify(drawerInfo.pill));
    assert(drawerInfo.verifyBtn, '用户仍应可点「核验通过」');
    assert(/Agent 回传/.test(drawerInfo.logs[0]) && /Muse-1/.test(drawerInfo.logs[0]) && drawerInfo.logs[0].includes(resText) && /\d{2}-\d{2} \d{2}:\d{2}/.test(drawerInfo.logs[0]) && /证据/.test(drawerInfo.logs[0]), '回传日志应含 Agent 名称/时间/内容/证据: ' + JSON.stringify(drawerInfo.logs[0]));
    assert(drawerInfo.evLinks.includes('https://example.com/proof/loop-s1.png'), '日志/步骤应带真实证据链接: ' + JSON.stringify(drawerInfo.evLinks));
    bub = await inspectBubbles(pg);
    assertAllCollapsed(bub, 'result 后');
    assert(bub.list.find((b) => b.agent === 'muse-1').ping && bub.html.indexOf('已完成：切换节点后领取成功') < 0 && bub.html.indexOf('请核验') < 0, '折叠胶囊不应泄露 Agent 回传正文');
    await rtShot(pg, '04-agent-submitted.png');
    await pg.click('#ofDrawer [data-of="close-drawer"]');
    await pg.waitForFunction(() => document.getElementById('ofDrawer').hidden === true, null, { timeout: 5000 });
    await pg.waitForTimeout(250);
    // 展开 Muse-1 气泡：真实 agent_message + CTA 打开作战桌核验
    await pg.click('.of-bubble[data-agent="muse-1"] .of-bubble-cap');
    await pg.waitForFunction((txt) => {
      const b = document.querySelector('.of-bubble[data-agent="muse-1"]');
      return b && b.getAttribute('data-open') === 'true' && (b.querySelector('.of-bubble-text') || {}).textContent && b.querySelector('.of-bubble-text').textContent.includes(txt);
    }, resText, { timeout: 6000 });
    const m1b = await pg.evaluate(() => {
      const b = document.querySelector('.of-bubble[data-agent="muse-1"]');
      const btn = Array.from(b.querySelectorAll('.of-bubble-actions button')).find((x) => /打开作战桌核验/.test(x.textContent));
      return { text: b.querySelector('.of-bubble-text').textContent, state: b.getAttribute('data-state'), btn: btn ? btn.getAttribute('data-cta') : '', label: btn ? btn.textContent.trim() : '' };
    });
    assert(/已完成第 1\/3 步/.test(m1b.text) && /请核验/.test(m1b.text) && m1b.state === 'message' && m1b.btn === 'desk' && m1b.label === '打开作战桌核验', 'Muse-1 回传气泡不符: ' + JSON.stringify(m1b));
    await pg.click('.of-bubble[data-agent="muse-1"] [data-act="cta"]');
    await pg.waitForSelector('#ofDrawer:not([hidden]) .of-roles', { timeout: 8000 });
    await pg.keyboard.press('Escape');
    await pg.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 5000 });

    // 5) 用户核验通过 → 步骤 done、任务 verified、事件归档
    await pg.click('#ofDrawer .of-dtab:has-text("教练")');
    await pg.waitForSelector('#ofDrawer .of-coach-card', { timeout: 8000 });
    await pg.click('#ofDrawer [data-of="coach"][data-op="verify"]');
    await pg.waitForFunction(() => /核验通过/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 10000 });
    await pg.waitForTimeout(400);
    saved = storedOf(LOOP_EMAIL, LOOP_PROJECT.id);
    assert(saved.stepsTrack[0].status === 'done' && saved.stepsTrack[0].verifiedBy === 'owner', '核验后步骤应 done + verifiedBy=owner: ' + JSON.stringify(saved.stepsTrack[0]));
    const row = (await taskRows('id = ' + task.id))[0];
    assert(row && row.status === 'verified', '任务应 verified: ' + JSON.stringify(row && row.status));
    const evRow = (await rt.supabase.query("select status from public.office_events where dedupe_key = $1", ['agent_result:' + task.id])).rows[0];
    assert(evRow && evRow.status === 'read', 'agent_result 事件应归档为已读: ' + JSON.stringify(evRow));
    const logKinds = saved.progressLogs.map((l) => l.kind);
    assert(['stuck', 'agent_claim', 'agent_progress', 'agent_result', 'verify'].every((k) => logKinds.includes(k)), '主记录应包含完整闭环日志: ' + logKinds.join(','));
    await pg.waitForFunction(() => /当前第 2 步/.test(document.getElementById('ofDrawer').innerText) || /第 2 步/.test(document.getElementById('ofDrawer').innerText), null, { timeout: 5000 });

    // 6) 另一条链路：stuck → pending；done 取消任务；skip 取消任务
    const st2 = await actApi(loopToken, { action: 'coach', projectId: LOOP_PROJECT.id, stepId: 's2', op: 'stuck', text: '第 2 步卡住' });
    assert(st2.status === 200 && st2.j.agentTask && st2.j.agentTask.status === 'pending', 's2 stuck 应生成 pending 任务');
    const d2 = await actApi(loopToken, { action: 'coach', projectId: LOOP_PROJECT.id, stepId: 's2', op: 'done', text: '自己完成了' });
    assert(d2.status === 200 && (await taskRows('id = ' + st2.j.agentTask.id))[0].status === 'cancelled', 'done 应取消未完成任务');
    const st3 = await actApi(loopToken, { action: 'coach', projectId: LOOP_PROJECT.id, stepId: 's3', op: 'assign_muse', text: '让 Muse 代做第 3 步' });
    assert(st3.status === 200 && st3.j.agentTask && st3.j.agentTask.agentId === 'muse-1' && st3.j.agentTask.status === 'pending', 'assign_muse 应生成 pending 任务');
    const sk3 = await actApi(loopToken, { action: 'coach', projectId: LOOP_PROJECT.id, stepId: 's3', op: 'skip', text: '先跳过第 3 步' });
    assert(sk3.status === 200 && (await taskRows('id = ' + st3.j.agentTask.id))[0].status === 'cancelled', 'skip 应取消任务');
    // 页面自动同步跳过后的当前步骤
    await pg.waitForFunction((pid) => {
      const s = window.__actnowOfficeTest.state();
      const p = s.data && s.data.projects.find((x) => x.id === pid);
      return p && p.stepsTrack[1].status === 'self_reported' && p.stepsTrack[2].status === 'skipped';
    }, LOOP_PROJECT.id, { timeout: 5000 });
    await ctx.close();
    return '卡住→pending；脚本 inbox/claim→Agent 处理中·Muse-1+日志+气泡提示点；progress→日志/气泡；坏证据 400；result 带证据→待你核验（非 done）+事件+CTA；用户核验→verified+事件归档；done/skip 取消任务';
  });

  await step('豆包对话教练（桌面端）：气泡内对话区发送→loading→豆包回复（引用当前步骤/证据）、不收起气泡、不冲掉证据输入、不改步骤；刷新后历史仍在；教练抽屉对话+主按钮真实写回；模型未配置 503 清晰降级', async () => {
    const CHAT_EMAIL = 'office-chat@test.local';
    rt.supabase.createConfirmedUser(CHAT_EMAIL, OWNER_PASSWORD, [CHAT_PROJECT]);
    const chatToken = rt.supabase.signIn(CHAT_EMAIL, OWNER_PASSWORD).access_token;
    const ctx = await newCtx({ width: 1440, height: 900 }, chatToken, CHAT_EMAIL);
    const pg = await ctx.newPage();
    watch(pg, 'office-coach-chat');
    pg.on('dialog', async (d) => { try { await d.accept(''); } catch (e) { /* ignore */ } });
    // 让 /api/office/coach-chat 延迟 500ms，便于观察 loading 态（不改响应）
    await pg.route('**/api/office/coach-chat', async (route) => { await new Promise((r) => setTimeout(r, 500)); return route.fallback(); });
    await pg.goto(BASE + '/office.html?poll=600000', { waitUntil: 'load', timeout: 45000 });
    await waitReady(pg);

    // 1) 气泡内对话区：打开豆包胶囊 → 欢迎态即显示对话区；协助进入引导态后对话区仍在
    await pg.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
    await pg.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"]', { timeout: 6000 });
    let chatInfo = await pg.evaluate(() => {
      const b = document.querySelector('.of-bubble[data-agent="doubao"]');
      const c = b.querySelector('.of-chat[data-chat-scope="bubble"]');
      const inp = c && c.querySelector('.of-chat-input');
      const btn = c && c.querySelector('.of-chat-send');
      return {
        hasChat: !!c, placeholder: inp ? inp.getAttribute('placeholder') : '', btn: btn ? btn.textContent.trim() : '',
        state: b.getAttribute('data-state'), empty: c ? (c.querySelector('.of-chat-empty') || {}).textContent || '' : '',
        sw: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
      };
    });
    assert(chatInfo.hasChat && chatInfo.placeholder === '告诉豆包：我做到哪了 / 卡在哪…' && chatInfo.btn === '发送', '豆包欢迎态应显示对话区与约定 placeholder: ' + JSON.stringify(chatInfo));
    assert(/可以问豆包/.test(chatInfo.empty) && chatInfo.sw <= 1440, '对话区初始提示/横向滚动异常: ' + JSON.stringify(chatInfo));
    await pg.click('.of-bubble[data-agent="doubao"] [data-of="bubble-assist"]');
    await pg.waitForFunction(() => { const b = document.querySelector('.of-bubble[data-agent="doubao"]'); return b && b.getAttribute('data-state') === 'guiding' && /第 1\/3 步/.test((b.querySelector('.of-bubble-text') || {}).textContent || ''); }, null, { timeout: 8000 });
    await pg.fill('.of-bubble-evidence', 'https://example.com/keep-evidence.png');
    await pg.fill('.of-chat-input[data-scope="bubble"]', '这一步我该怎么做？');
    await pg.click('.of-chat-send[data-scope="bubble"]');
    // loading 态（500ms 延迟内）
    await pg.waitForFunction(() => {
      const b = document.querySelector('.of-bubble[data-agent="doubao"]');
      const c = b.querySelector('.of-chat[data-chat-scope="bubble"]');
      const btn = c.querySelector('.of-chat-send');
      return c.getAttribute('data-chat-busy') === 'true' && btn.disabled && /发送中/.test(btn.textContent) && c.querySelector('.of-chat-loading');
    }, null, { timeout: 2000 });
    const loading = await pg.evaluate(() => {
      const b = document.querySelector('.of-bubble[data-agent="doubao"]');
      return {
        open: b.getAttribute('data-open'), bubbleOpen: window.__actnowOfficeTest.state().bubbleOpen,
        evidence: b.querySelector('.of-bubble-evidence') ? b.querySelector('.of-bubble-evidence').value : '',
        pending: (b.querySelector('.of-chat-msg--pending') || {}).textContent || '',
        loadingText: (b.querySelector('.of-chat-loading') || {}).textContent || '',
      };
    });
    assert(loading.open === 'true' && loading.bubbleOpen === 'doubao', '发送对话时气泡不应收起: ' + JSON.stringify(loading));
    assert(loading.evidence === 'https://example.com/keep-evidence.png' && /这一步我该怎么做/.test(loading.pending) && /豆包正在想/.test(loading.loadingText), 'loading 态应显示用户消息/思考中且保留证据输入: ' + JSON.stringify(loading));
    // 回复到达
    await pg.waitForFunction(() => {
      const c = document.querySelector('.of-bubble[data-agent="doubao"] .of-chat[data-chat-scope="bubble"]');
      if (!c) return false;
      const bots = Array.from(c.querySelectorAll('.of-chat-msg--bot:not(.of-chat-loading)'));
      return c.getAttribute('data-chat-busy') === 'false' && bots.length >= 1 && /第 1\/3 步/.test(bots[bots.length - 1].textContent) && !c.querySelector('.of-chat-loading');
    }, null, { timeout: 8000 });
    await pg.waitForTimeout(500);
    chatInfo = await pg.evaluate(() => {
      const b = document.querySelector('.of-bubble[data-agent="doubao"]');
      const c = b.querySelector('.of-chat[data-chat-scope="bubble"]');
      return {
        open: b.getAttribute('data-open'), state: b.getAttribute('data-state'), bubbleOpen: window.__actnowOfficeTest.state().bubbleOpen,
        evidence: b.querySelector('.of-bubble-evidence').value,
        userText: (c.querySelector('.of-chat-msg--user') || {}).textContent || '',
        botText: Array.from(c.querySelectorAll('.of-chat-msg--bot:not(.of-chat-loading)')).map((x) => x.textContent).join('\n'),
        actions: Array.from(b.querySelectorAll('.of-bubble-actions button')).map((x) => x.textContent.trim()),
        inputVal: c.querySelector('.of-chat-input').value,
        placeholder: c.querySelector('.of-chat-input').getAttribute('placeholder'),
        draft: window.__actnowOfficeTest.state().chat.draft.bubble,
        sw: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
      };
    });
    assert(chatInfo.open === 'true' && chatInfo.bubbleOpen === 'doubao' && chatInfo.state === 'guiding', '回复后气泡应保持展开且仍为引导态: ' + JSON.stringify(chatInfo));
    assert(/这一步我该怎么做/.test(chatInfo.userText) && /第 1\/3 步/.test(chatInfo.botText) && /打开官网并连接钱包/.test(chatInfo.botText) && /证据/.test(chatInfo.botText), '对话区应展示用户消息与豆包回复: ' + JSON.stringify({ u: chatInfo.userText, b: chatInfo.botText.slice(0, 160) }));
    assert(chatInfo.evidence === 'https://example.com/keep-evidence.png', '对话不应冲掉证据输入内容: ' + chatInfo.evidence);
    assert(['我做完了', '卡住了', '打开完整面板'].every((t) => chatInfo.actions.includes(t)), '主按钮应保留: ' + chatInfo.actions.join('/'));
    assert(chatInfo.inputVal === '' && chatInfo.draft === '', '发送成功后输入框应清空');
    assert(chatInfo.sw <= 1440, '出现横向滚动: ' + chatInfo.sw);
    let saved = storedOf(CHAT_EMAIL, CHAT_PROJECT.id);
    assert(saved.coachChat.length === 2 && saved.coachChat[0].role === 'user' && saved.coachChat[0].text === '这一步我该怎么做？' && saved.coachChat[1].role === 'assistant' && /第 1\/3 步/.test(saved.coachChat[1].text), 'coachChat 应保存到主记录: ' + JSON.stringify(saved.coachChat).slice(0, 200));
    assert(stepsUntouched(saved), '自由对话不得改步骤/写进度日志: ' + JSON.stringify({ st: (saved.stepsTrack || []).map((x) => x.status), logs: (saved.progressLogs || []).length }));
    await rtShot(pg, '05-bubble-chat.png');

    // 2) 刷新后：默认折叠；再点开豆包胶囊仍能看到历史对话（来自项目记录 coachChat）
    await pg.reload({ waitUntil: 'load', timeout: 45000 });
    await waitReady(pg);
    await pg.waitForTimeout(400);
    let bub = await inspectBubbles(pg);
    assertAllCollapsed(bub, '刷新后');
    await pg.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
    await pg.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"] .of-chat', { timeout: 6000 });
    await pg.waitForFunction(() => {
      const c = document.querySelector('.of-bubble[data-agent="doubao"] .of-chat[data-chat-scope="bubble"]');
      return c && /这一步我该怎么做/.test(c.textContent) && /第 1\/3 步/.test(c.textContent);
    }, null, { timeout: 6000 });
    await rtShot(pg, '06-chat-after-reload.png');
    await pg.keyboard.press('Escape');
    await pg.waitForFunction(() => document.querySelectorAll('#ofBubbles .of-bubble[data-open="true"]').length === 0, null, { timeout: 5000 });

    // 3) 教练抽屉对话区：历史可见；发送后 loading/回复；不冲掉证据/补充说明；不改步骤
    await pg.click('#ofQueueList .of-pj:has-text("对话教练测试项目")');
    await pg.waitForSelector('#ofDrawer:not([hidden]) .of-roles', { timeout: 10000 });
    await pg.click('#ofDrawer .of-dtab:has-text("教练")');
    await pg.waitForSelector('#ofDrawer .of-coach-card', { timeout: 8000 });
    await pg.waitForSelector('#ofDrawer .of-chat[data-chat-scope="coach"]', { timeout: 6000 });
    let dchat = await pg.evaluate(() => {
      const c = document.querySelector('#ofDrawer .of-chat[data-chat-scope="coach"]');
      return { text: c.innerText, placeholder: c.querySelector('.of-chat-input').getAttribute('placeholder'), btn: c.querySelector('.of-chat-send').textContent.trim() };
    });
    assert(/这一步我该怎么做/.test(dchat.text) && /第 1\/3 步/.test(dchat.text) && dchat.placeholder === '告诉豆包：我做到哪了 / 卡在哪…' && dchat.btn === '发送', '教练抽屉对话区应展示历史与约定输入区: ' + JSON.stringify(dchat).slice(0, 240));
    await pg.fill('#ofCoachText', '我的补充说明（对话不应冲掉）');
    await pg.fill('#ofCoachEvidence', 'https://example.com/coach-keep.png');
    await pg.fill('#ofDrawer .of-chat-input[data-scope="coach"]', '我做完了，然后呢？');
    await pg.click('#ofDrawer .of-chat-send[data-scope="coach"]');
    await pg.waitForFunction(() => {
      const c = document.querySelector('#ofDrawer .of-chat[data-chat-scope="coach"]');
      return c && c.getAttribute('data-chat-busy') === 'false' && Array.from(c.querySelectorAll('.of-chat-msg--bot:not(.of-chat-loading)')).some((x) => /「我做完了」/.test(x.textContent));
    }, null, { timeout: 8000 });
    await pg.waitForTimeout(500);
    const dstate = await pg.evaluate(() => {
      const dr = document.getElementById('ofDrawer');
      const c = dr.querySelector('.of-chat[data-chat-scope="coach"]');
      return {
        open: !dr.hidden, tabCoach: !!dr.querySelector('.of-coach-card'), drawerTab: (window.__actnowOfficeTest.state().drawer || {}).tab,
        coachText: document.getElementById('ofCoachText') ? document.getElementById('ofCoachText').value : '',
        coachEvidence: document.getElementById('ofCoachEvidence') ? document.getElementById('ofCoachEvidence').value : '',
        chatText: c.innerText, inputVal: c.querySelector('.of-chat-input').value,
        scrollW: dr.scrollWidth - dr.clientWidth,
      };
    });
    assert(dstate.open && dstate.tabCoach && dstate.drawerTab === 'coach', '抽屉应保持打开且在教练页: ' + JSON.stringify(dstate));
    assert(dstate.coachText === '我的补充说明（对话不应冲掉）' && dstate.coachEvidence === 'https://example.com/coach-keep.png', '对话不应冲掉补充说明/证据输入: ' + JSON.stringify({ t: dstate.coachText, e: dstate.coachEvidence }));
    assert(/我做完了，然后呢/.test(dstate.chatText) && /「我做完了」/.test(dstate.chatText) && /证据/.test(dstate.chatText) && dstate.inputVal === '', '教练抽屉对话回复不符: ' + dstate.chatText.slice(0, 220));
    assert(dstate.scrollW <= 2, '桌面抽屉出现横向溢出: ' + dstate.scrollW);
    saved = storedOf(CHAT_EMAIL, CHAT_PROJECT.id);
    assert(saved.coachChat.length === 4 && stepsUntouched(saved), '抽屉对话应保存 coachChat 且不改步骤/不生成进度日志: ' + JSON.stringify({ n: saved.coachChat.length, st: (saved.stepsTrack || []).map((x) => x.status), logs: (saved.progressLogs || []).length }));
    await rtShot(pg, '07-drawer-chat.png');

    // 4) 主按钮仍真实写回：填证据点「我做完了」→ verify_pending + 日志（coachChat 不被覆盖）
    await pg.fill('#ofCoachEvidence', 'https://example.com/chat-done.png');
    await pg.fill('#ofCoachText', '水龙头签到完成截图');
    await pg.click('#ofDrawer [data-of="coach"][data-op="done"]');
    await pg.waitForFunction(() => /已记录：完成并附证据/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 10000 });
    saved = storedOf(CHAT_EMAIL, CHAT_PROJECT.id);
    assert(saved.stepsTrack[0].status === 'verify_pending' && saved.stepsTrack[0].evidenceUrl === 'https://example.com/chat-done.png', '主按钮应真实写回 verify_pending + 证据: ' + JSON.stringify(saved.stepsTrack[0]));
    assert(saved.progressLogs.length === 1 && saved.progressLogs[0].kind === 'done' && saved.progressLogs[0].actor === 'owner' && saved.progressLogs[0].evidence === 'https://example.com/chat-done.png', '主按钮应写进度日志: ' + JSON.stringify(saved.progressLogs[0]));
    assert(saved.coachChat.length === 4 && saved.coachChat[3].text.includes('我做完了'), '主按钮写回不应覆盖 coachChat');
    await pg.waitForSelector('#ofDrawer [data-of="coach"][data-op="verify"]', { timeout: 6000 });

    // 5) 模型未配置：前端清晰降级、不伪造回复、保留草稿
    const notCfg = await withModelCleared(async () => {
      await pg.fill('#ofDrawer .of-chat-input[data-scope="coach"]', '模型没配置会怎样？');
      await pg.click('#ofDrawer .of-chat-send[data-scope="coach"]');
      await pg.waitForFunction(() => {
        const c = document.querySelector('#ofDrawer .of-chat[data-chat-scope="coach"]');
        const err = c && c.querySelector('.of-chat-err');
        return err && /模型未配置/.test(err.textContent) && c.getAttribute('data-chat-busy') === 'false' && !c.querySelector('.of-chat-loading');
      }, null, { timeout: 8000 });
      await pg.waitForTimeout(200);
      return pg.evaluate(() => {
        const c = document.querySelector('#ofDrawer .of-chat[data-chat-scope="coach"]');
        return {
          err: (c.querySelector('.of-chat-err') || {}).textContent || '',
          bots: Array.from(c.querySelectorAll('.of-chat-msg--bot:not(.of-chat-loading)')).length,
          inputVal: c.querySelector('.of-chat-input').value,
          tally: (window.__actnowOfficeTest.state().chat.pending.coach === null),
        };
      });
    });
    assert(/模型未配置/.test(notCfg.err) && /按钮/.test(notCfg.err), '模型未配置应显示清晰中文降级提示: ' + JSON.stringify(notCfg));
    assert(notCfg.bots === 2 && notCfg.inputVal === '模型没配置会怎样？' && notCfg.tally, '降级时不得伪造回复且应保留草稿待重试: ' + JSON.stringify(notCfg));
    saved = storedOf(CHAT_EMAIL, CHAT_PROJECT.id);
    assert(saved.coachChat.length === 4 && saved.stepsTrack[0].status === 'verify_pending', '模型未配置时不应写 coachChat 或改步骤');
    // 恢复模型后再发一次应成功
    await pg.click('#ofDrawer .of-chat-send[data-scope="coach"]');
    await pg.waitForFunction(() => {
      const c = document.querySelector('#ofDrawer .of-chat[data-chat-scope="coach"]');
      return c && c.getAttribute('data-chat-busy') === 'false' && Array.from(c.querySelectorAll('.of-chat-msg--bot:not(.of-chat-loading)')).length === 3 && !c.querySelector('.of-chat-err');
    }, null, { timeout: 8000 });
    saved = storedOf(CHAT_EMAIL, CHAT_PROJECT.id);
    assert(saved.coachChat.length === 6, '恢复模型后重试应保存第 6 条对话: ' + saved.coachChat.length);
    await ctx.close();
    return '气泡对话：loading→豆包回复引用第 1/3 步/证据，不收起、不改步骤、保留证据输入；刷新后历史仍在；抽屉对话+主按钮写回 verify_pending（coachChat 保留）；503 降级清晰且不伪造回复/保留草稿，恢复后重试成功';
  });

  await step('豆包对话教练（393px 手机 + ?nogl=1 降级）：输入框/发送按钮可点、无横向溢出、主按钮可达可点；降级卡片内对话可用', async () => {
    const CHAT_EMAIL = 'office-chat@test.local';
    if (!rt.supabase.getUserByEmail(CHAT_EMAIL)) rt.supabase.createConfirmedUser(CHAT_EMAIL, OWNER_PASSWORD, [CHAT_PROJECT]);
    const chatToken = rt.supabase.signIn(CHAT_EMAIL, OWNER_PASSWORD).access_token;
    const ctx = await newCtx({ width: 393, height: 852 }, chatToken, CHAT_EMAIL);
    const pg = await ctx.newPage();
    watch(pg, 'office-chat-mobile');
    pg.on('dialog', async (d) => { try { await d.accept(''); } catch (e) { /* ignore */ } });
    await pg.goto(BASE + '/office.html?poll=600000', { waitUntil: 'load', timeout: 45000 });
    await waitReady(pg);
    await pg.waitForTimeout(400);
    await pg.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
    await pg.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"] .of-chat', { timeout: 6000 });
    await pg.click('.of-bubble[data-agent="doubao"] [data-of="bubble-assist"]');
    await pg.waitForFunction(() => {
      const b = document.querySelector('.of-bubble[data-agent="doubao"]');
      return b && b.getAttribute('data-state') === 'guiding' && b.querySelector('.of-chat-input');
    }, null, { timeout: 8000 });
    await settleBubble(pg, 'doubao');
    await pg.fill('.of-bubble-evidence', 'https://example.com/mobile-keep.png');
    let m = await pg.evaluate(() => {
      const b = document.querySelector('.of-bubble[data-agent="doubao"]');
      const sc0 = b.querySelector('.of-bubble-scroll');
      if (sc0) sc0.scrollTop = sc0.scrollHeight;
      const r = b.getBoundingClientRect();
      const st = document.querySelector('.of-stage').getBoundingClientRect();
      const c = b.querySelector('.of-chat[data-chat-scope="bubble"]');
      const inp = c.querySelector('.of-chat-input');
      const btn = c.querySelector('.of-chat-send');
      const ir = inp.getBoundingClientRect(), br = btn.getBoundingClientRect();
      return {
        bubbleInside: r.left >= st.left - 1 && r.right <= st.right + 1 && r.top >= st.top - 1 && r.bottom <= st.bottom + 1,
        rectW: r.width, inputW: ir.width, inputH: ir.height, btnW: br.width, btnH: br.height,
        inputInside: ir.left >= r.left - 1 && ir.right <= r.right + 1 && ir.bottom <= r.bottom + 1,
        btnInside: br.left >= r.left - 1 && br.right <= r.right + 1 && br.bottom <= r.bottom + 1,
        chatOverflowX: c.scrollWidth - c.clientWidth, bubbleOverflowX: b.scrollWidth - b.clientWidth,
        sw: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), iw: window.innerWidth,
        placeholder: inp.getAttribute('placeholder'),
        buttons: Array.from(b.querySelectorAll('.of-bubble-actions button')).map((x) => x.textContent.trim()),
      };
    });
    assert(m.bubbleInside && m.inputInside && m.btnInside, '手机端对话区应完整在气泡内: ' + JSON.stringify(m));
    assert(m.inputW >= 60 && m.inputH >= 30 && m.btnW >= 44 && m.btnH >= 30, '手机端输入框/发送按钮应可点（尺寸足够）: ' + JSON.stringify(m));
    assert(m.chatOverflowX <= 1 && m.bubbleOverflowX <= 1 && m.sw <= 393, '手机端对话区出现横向溢出: ' + JSON.stringify(m));
    assert(m.placeholder === '告诉豆包：我做到哪了 / 卡在哪…' && ['我做完了', '卡住了', '打开完整面板'].every((t) => m.buttons.includes(t)), '手机端 placeholder/主按钮不符: ' + JSON.stringify(m));
    // 发送 → 回复 → 输入/证据保留、无溢出
    await pg.fill('.of-chat-input[data-scope="bubble"]', '手机上还能问吗');
    await pg.click('.of-chat-send[data-scope="bubble"]');
    await pg.waitForFunction(() => {
      const c = document.querySelector('.of-bubble[data-agent="doubao"] .of-chat[data-chat-scope="bubble"]');
      return c && c.getAttribute('data-chat-busy') === 'false' && Array.from(c.querySelectorAll('.of-chat-msg--bot:not(.of-chat-loading)')).some((x) => /第 1\/3 步|待你核验|已有证据/.test(x.textContent));
    }, null, { timeout: 8000 });
    await pg.waitForTimeout(300);
    const m2 = await pg.evaluate(() => {
      const b = document.querySelector('.of-bubble[data-agent="doubao"]');
      const c = b.querySelector('.of-chat[data-chat-scope="bubble"]');
      const sc = b.querySelector('.of-bubble-scroll');
      sc.scrollTop = sc.scrollHeight;
      return {
        open: b.getAttribute('data-open'), bubbleOpen: window.__actnowOfficeTest.state().bubbleOpen,
        evidence: b.querySelector('.of-bubble-evidence').value, chatText: c.innerText,
        sw: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
      };
    });
    assert(m2.open === 'true' && m2.bubbleOpen === 'doubao', '手机端发送对话后气泡不应收起: ' + JSON.stringify(m2));
    assert(m2.evidence === 'https://example.com/mobile-keep.png', '手机端对话不应冲掉证据输入');
    assert(/手机上还能问吗/.test(m2.chatText) && /第 1\/3 步|待你核验|已有证据/.test(m2.chatText), '手机端应显示对话与回复: ' + m2.chatText.slice(0, 180));
    assert(m2.sw <= 393, '手机端对话后出现横向滚动: ' + m2.sw);
    await rtShot(pg, '08-mobile-chat.png');
    // 主按钮可达可点：滚动到底后「我做完了」在可视区且 elementFromPoint 命中
    const reach = await pg.evaluate(() => {
      const b = document.querySelector('.of-bubble[data-agent="doubao"]');
      const sc = b.querySelector('.of-bubble-scroll');
      const btn = b.querySelector('[data-act="done"]');
      if (!btn) return { missing: true };
      btn.scrollIntoView({ block: 'center', inline: 'nearest' });
      const r = btn.getBoundingClientRect();
      const st = document.querySelector('.of-stage').getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { w: r.width, h: r.height, scrollable: sc.scrollHeight > sc.clientHeight, inStage: r.top >= st.top - 1 && r.bottom <= st.bottom + 1 && r.left >= st.left - 1 && r.right <= st.right + 1, hit: !!(hit && (hit === btn || btn.contains(hit))) };
    });
    assert(!reach.missing && reach.scrollable && reach.inStage && reach.hit && reach.w >= 40 && reach.h >= 28, '手机端滚动后主按钮应可达可点: ' + JSON.stringify(reach));
    await pg.fill('.of-bubble-evidence', '');
    await pg.click('.of-bubble[data-agent="doubao"] [data-act="done"]');
    await pg.waitForFunction(() => /待补证据/.test((document.querySelector('.of-bubble[data-agent="doubao"] .of-bubble-feedback') || {}).textContent || ''), null, { timeout: 10000 });
    const savedM = storedOf(CHAT_EMAIL, CHAT_PROJECT.id);
    assert(savedM.stepsTrack[0].status === 'self_reported', '手机端对话后点主按钮应真实写回 self_reported: ' + savedM.stepsTrack[0].status);
    const swM = await pg.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
    assert(swM <= 393, '手机端点主按钮后横向滚动: ' + swM);
    await ctx.close();

    // ?nogl=1 降级卡片：对话区同样可用
    const ctxF = await newCtx({ width: 393, height: 852 }, chatToken, CHAT_EMAIL);
    const pgF = await ctxF.newPage();
    watch(pgF, 'office-chat-fallback');
    pgF.on('dialog', async (d) => { try { await d.accept(''); } catch (e) { /* ignore */ } });
    await pgF.goto(BASE + '/office.html?nogl=1&poll=600000', { waitUntil: 'load', timeout: 45000 });
    await waitReady(pgF);
    await pgF.waitForSelector('#ofBubbles.of-bubbles--fallback .of-bubble', { timeout: 10000 });
    await pgF.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
    await pgF.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"] .of-chat[data-chat-scope="bubble"]', { timeout: 6000 });
    await pgF.click('.of-bubble[data-agent="doubao"] [data-of="bubble-assist"]');
    await pgF.waitForFunction(() => { const b = document.querySelector('.of-bubble[data-agent="doubao"]'); return b && b.getAttribute('data-state') === 'guiding'; }, null, { timeout: 6000 });
    const fb0 = await pgF.evaluate(() => {
      const b = document.querySelector('.of-bubble[data-agent="doubao"]');
      const c = b.querySelector('.of-chat[data-chat-scope="bubble"]');
      const inp = c.querySelector('.of-chat-input'), btn = c.querySelector('.of-chat-send');
      return { isFallback: document.getElementById('ofBubbles').classList.contains('of-bubbles--fallback'), placeholder: inp.getAttribute('placeholder'), btn: btn.textContent.trim(), sw: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), buttons: Array.from(b.querySelectorAll('.of-bubble-actions button')).map((x) => x.textContent.trim()) };
    });
    assert(fb0.isFallback && fb0.placeholder === '告诉豆包：我做到哪了 / 卡在哪…' && fb0.btn === '发送', '降级卡片应包含对话区: ' + JSON.stringify(fb0));
    assert(['我做完了', '卡住了', '打开完整面板'].every((t) => fb0.buttons.includes(t)), '降级卡片主按钮缺失: ' + fb0.buttons.join('/'));
    await pgF.fill('.of-chat-input[data-scope="bubble"]', '卡住了怎么办');
    await pgF.click('.of-chat-send[data-scope="bubble"]');
    await pgF.waitForFunction(() => {
      const c = document.querySelector('.of-bubble[data-agent="doubao"] .of-chat[data-chat-scope="bubble"]');
      return c && c.getAttribute('data-chat-busy') === 'false' && Array.from(c.querySelectorAll('.of-chat-msg--bot:not(.of-chat-loading)')).some((x) => /「卡住了」/.test(x.textContent));
    }, null, { timeout: 8000 });
    await pgF.waitForTimeout(300);
    const fb1 = await pgF.evaluate(() => {
      const c = document.querySelector('.of-bubble[data-agent="doubao"] .of-chat[data-chat-scope="bubble"]');
      return { text: c.innerText, sw: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), iw: window.innerWidth, open: document.querySelector('.of-bubble[data-agent="doubao"]').getAttribute('data-open') };
    });
    assert(fb1.open === 'true' && /卡住了怎么办/.test(fb1.text) && /「卡住了」/.test(fb1.text), '降级卡片对话回复不符: ' + fb1.text.slice(0, 200));
    assert(fb1.sw <= fb1.iw, '降级卡片对话后横向滚动: ' + fb1.sw);
    await rtShot(pgF, '09-fallback-chat.png');
    await ctxF.close();
    return '393px：对话区在气泡内、输入/发送可点(高≥30/宽≥44)、无横向溢出；发送→回复后仍展开、证据保留；滚动后主按钮命中可点并真实写回 self_reported；?nogl=1 降级卡片对话可用且无溢出';
  });

  await step('第 2 块文档与接入桥：Agent 执行 API 文档 / 教练对话 API 文档 / 数据契约 / 实时报告；agent-client.mjs --help 列全子命令且无常驻轮询/无写死 token', async () => {
    const execDoc = fs.readFileSync(path.join(REPO, 'docs/office-agent-execution-api.md'), 'utf8');
    for (const k of ['agent-inbox', 'agent_claim', 'agent_progress', 'agent_result', 'AGENT_TASK_TOKEN', 'ACTNOW_BASE', 'agent-client.mjs', 'curl', 'pending', 'claimed', 'in_progress', 'submitted', 'verified', 'cancelled', 'muse-1', 'workbuddy', 'doubao', 'muse-2', '20270108000000_office_agent_tasks.sql', 'task_not_owned', 'task_state_conflict', 'store_not_configured', 'bad_evidence_url', 'POST /api/office/action', 'GET /api/office/agent-inbox']) {
      assert(execDoc.includes(k), 'Agent 执行 API 文档缺少: ' + k);
    }
    const chatDoc = fs.readFileSync(path.join(REPO, 'docs/office-coach-chat-api.md'), 'utf8');
    for (const k of ['/api/office/coach-chat', 'model_not_configured', '豆包教练', 'remainingStep', 'coachChat', 'history', '401', '404', '429', '503', '告诉豆包：我做到哪了 / 卡在哪…', 'curl', '不超过 400 字']) {
      assert(chatDoc.includes(k), '教练对话 API 文档缺少: ' + k);
    }
    const contract = fs.readFileSync(path.join(REPO, 'docs/office-data-contract.md'), 'utf8');
    for (const k of ['office_agent_tasks', 'agent-inbox', 'coach-chat', 'coachChat', 'agent_claim', 'agent_progress', 'agent_result', 'agent_token_not_configured']) {
      assert(contract.includes(k), '数据契约缺少第 2 块内容: ' + k);
    }
    const report = fs.readFileSync(path.join(REPO, 'docs/office-realtime-report.md'), 'utf8');
    for (const k of ['20270108000000_office_agent_tasks.sql', 'AGENT_TASK_TOKEN', 'office-realtime.css', '/api/office/coach-chat', '/api/office/agent-inbox', '15']) {
      assert(report.includes(k), '实时报告缺少: ' + k);
    }
    for (const p of ['/docs/office-agent-execution-api.md', '/docs/office-coach-chat-api.md', '/docs/office-realtime-report.md']) {
      const r = await fetch(BASE + p);
      assert(r.status === 200, '文档未随站点提供: ' + p);
    }
    const src = fs.readFileSync(path.join(REPO, 'scripts/office/agent-client.mjs'), 'utf8');
    assert(!src.includes('local-agent-task-token'), 'agent-client.mjs 不应写死任何测试 token');
    assert(!/setInterval|while\s*\(\s*true\s*\)|for\s*\(\s*;\s*;\s*\)/.test(src), 'agent-client.mjs 不应包含常驻轮询/死循环');
    assert(src.includes('ACTNOW_BASE') && src.includes('AGENT_TASK_TOKEN') && src.includes('AGENT_ID'), 'agent-client.mjs 应读取环境变量');
    const help = execFileSync(process.execPath, [path.join(REPO, 'scripts/office/agent-client.mjs'), '--help'], { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 15000 });
    for (const k of ['heartbeat', 'message', 'inbox', 'claim', 'progress', 'result', 'ACTNOW_BASE', 'AGENT_TASK_TOKEN', 'AGENT_ID', '不常驻', '不轮询']) assert(help.includes(k), 'agent-client --help 缺少: ' + k);
    const html = fs.readFileSync(path.join(REPO, 'office.html'), 'utf8');
    for (const f of ['office.css', 'office-agent-theme.css', 'office-realtime.css', 'office3d.js', 'office.js']) {
      const mm = new RegExp(f.replace(/\./g, '\\.') + '\\?v=([0-9a-z]+)').exec(html);
      assert(mm && mm[1] === '20270108a', f + ' 版本号应为 20270108a: ' + (mm && mm[1]));
    }
    return '4 份文档可访问且含关键字段；agent-client.mjs 无写死 token、无常驻轮询、--help 列出 6 个子命令与环境变量；office.html 5 个资源 20270108a';
  });

  /* ================================================================ 第 3 块：P5 自媒体流程模板 + 羊毛同事 Agent 接入卡 */
  const P5_SHOTS = path.join(REPO, 'docs', 'office-p5-test');
  fs.mkdirSync(P5_SHOTS, { recursive: true });
  if (!E2E_FILTERING) for (const f of fs.readdirSync(P5_SHOTS)) { if (/\.png$/i.test(f)) fs.unlinkSync(path.join(P5_SHOTS, f)); }
  const p5Shot = (pg, name) => pg.screenshot({ path: path.join(P5_SHOTS, name) });

  await step('P5 自媒体流程模板（桌面端作战桌）：下拉+说明+内联确认 → 套用后 8 步 m1..m8 + 模板日志 → 再次套用无新增不重复 → 本地未同步项目提示先同步 → 教练按自媒体步骤引导并真实推进 → 豆包对话引用当前步', async () => {
    const P5_EMAIL = 'office-p5-e2e@test.local';
    rt.supabase.createConfirmedUser(P5_EMAIL, OWNER_PASSWORD, [P5_PROJECT, P5_MOBILE_PROJECT]);
    const p5Token = rt.supabase.signIn(P5_EMAIL, OWNER_PASSWORD).access_token;
    const ctx = await newCtx({ width: 1440, height: 900 }, p5Token, P5_EMAIL);
    const pg = await ctx.newPage();
    watch(pg, 'office-p5-desktop');
    pg.on('dialog', async (d) => { try { await d.accept(''); } catch (e) { /* ignore */ } });
    await pg.goto(BASE + '/office.html?poll=600000', { waitUntil: 'load', timeout: 45000 });
    await waitReady(pg);

    await pg.click('#ofQueueList .of-pj:has-text("自媒体 P5 模板测试项目")');
    await pg.waitForSelector('#ofDrawer:not([hidden]) #ofTplCard', { timeout: 10000 });
    const entry = await pg.evaluate(() => {
      const card = document.getElementById('ofTplCard');
      const sel = card.querySelector('#ofTplSelect');
      const btn = card.querySelector('[data-of="apply-template"]');
      const desc = card.querySelector('#ofTplDesc');
      return {
        opts: sel ? Array.from(sel.options).map((o) => o.value) : [],
        selText: sel ? sel.options[sel.selectedIndex].textContent : '',
        btn: btn ? btn.textContent.trim() : '', desc: desc ? desc.textContent : '',
        confirm: !!card.querySelector('#ofTplConfirm'),
      };
    });
    assert(entry.opts.length === 1 && entry.opts[0] === 'media-v1' && /自媒体内容生产 · P5/.test(entry.selText) && /8 步/.test(entry.selText), '模板下拉不符: ' + JSON.stringify(entry));
    assert(/套用 P5 自媒体模板/.test(entry.btn) && /选题与热点核实/.test(entry.desc) && /\$BTC/.test(entry.desc), '模板说明/按钮文案不符: ' + JSON.stringify(entry));
    assert(entry.confirm === false, '未点按钮前不应出现确认框');
    await p5Shot(pg, '01-p5-template-entry.png');

    // 未同步到云端的本地项目：明确提示先同步云端，不假装成功
    await pg.evaluate(() => {
      const k = 'actnow-projects-v1'; let l = [];
      try { l = JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) { l = []; }
      if (!l.some((x) => x && x.id === 'p-local-only-e2e')) l.push({ id: 'p-local-only-e2e', name: '只在本地没同步的项目', updatedAt: Date.now() });
      localStorage.setItem(k, JSON.stringify(l));
    });
    await pg.evaluate(() => window.__actnowOfficeTest.applyTemplate('p-local-only-e2e', 'media-v1'));
    await pg.waitForFunction(() => /还没有同步到云端/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 5000 });
    const localToast = await toastText(pg);
    assert(/请先到项目记录页等待云同步完成或点「立即备份」/.test(localToast), '本地未同步项目应提示先同步云端: ' + localToast);

    // 点按钮 → 内联确认（不直接写库）→ 确认套用
    await pg.click('#ofTplCard [data-of="apply-template"]');
    await pg.waitForSelector('#ofTplConfirm', { timeout: 5000 });
    const confTxt = await pg.textContent('#ofTplConfirm');
    assert(/确认套用/.test(confTxt) && /已有步骤保留/.test(confTxt) && /已完成步骤/.test(confTxt), '确认框文案不符: ' + confTxt.slice(0, 200));
    let stored = storedOf(P5_EMAIL, P5_PROJECT.id);
    assert(!stored.stepsTrack || stored.stepsTrack.length === 0, '确认前不应写库');
    await p5Shot(pg, '02-p5-template-confirm.png');
    await pg.click('#ofTplConfirm [data-of="apply-template-confirm"]');
    await pg.waitForFunction(() => /已套用「自媒体内容生产 · P5」：新增 8 步/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 15000 });
    await pg.waitForFunction(() => document.querySelectorAll('#ofDrawer .of-steps .of-step').length === 8, null, { timeout: 8000 });
    const stepsInfo = await pg.evaluate(() => Array.from(document.querySelectorAll('#ofDrawer .of-steps .of-step')).map((li) => ({ t: li.querySelector('.of-step-t').textContent.trim(), st: li.querySelector('.of-step-st').textContent.trim() })));
    assert(stepsInfo.length === 8 && stepsInfo[0].t === '选题与热点核实' && stepsInfo[5].t === '标题与封面定稿' && stepsInfo[7].t === '数据复盘', '作战桌 8 步列表不符: ' + JSON.stringify(stepsInfo.map((x) => x.t)));
    assert(stepsInfo.every((x) => /待办/.test(x.st)), '新套用步骤应显示待办: ' + JSON.stringify(stepsInfo.map((x) => x.st)));
    stored = storedOf(P5_EMAIL, P5_PROJECT.id);
    assert(stored.stepsTrack.length === 8 && stored.stepsTrack[0].id === 'm1' && stored.stepsTrack[0].evidenceHint && stored.stepsTrack[0].prep && stored.stepsTrack[0].risks && stored.progressLogs.length === 1 && stored.progressLogs[0].kind === 'template' && stored.currentStepId === 'm1', '套用结果未写回主记录: ' + JSON.stringify({ n: stored.stepsTrack.length, l: stored.progressLogs.length, c: stored.currentStepId }));
    assert(/^套用自媒体内容生产模板 P5，新增 8 步/.test(stored.progressLogs[0].text), '模板日志不符: ' + stored.progressLogs[0].text);
    const logTextUi = await pg.evaluate(() => document.getElementById('ofDrawer').innerText);
    assert(/套用模板/.test(logTextUi) && /新增 8 步/.test(logTextUi), '作战桌日志应显示模板套用');
    await p5Shot(pg, '03-p5-template-applied.png');

    // 再次套用：提示无新增、不产生重复步骤/日志
    await pg.click('#ofTplCard [data-of="apply-template"]');
    await pg.waitForSelector('#ofTplConfirm', { timeout: 5000 });
    await pg.click('#ofTplConfirm [data-of="apply-template-confirm"]');
    await pg.waitForFunction(() => /没有新增步骤/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 15000 });
    const againToast = await toastText(pg);
    assert(/没有新增步骤/.test(againToast) && /保留 8 步/.test(againToast), '重复套用提示不符: ' + againToast);
    stored = storedOf(P5_EMAIL, P5_PROJECT.id);
    assert(stored.stepsTrack.length === 8 && stored.progressLogs.length === 1, '重复套用不应产生重复步骤/日志: ' + JSON.stringify({ n: stored.stepsTrack.length, l: stored.progressLogs.length }));

    // 教练：读取合并后的步骤并展示自媒体专属证据提示/准备/风险；带证据完成 → 核验 → 推进 m2
    await pg.click('#ofDrawer .of-dtab:has-text("教练")');
    await pg.waitForSelector('#ofDrawer .of-coach-card', { timeout: 8000 });
    const coachTxt = await pg.evaluate(() => document.querySelector('#ofDrawer .of-coach-card').innerText);
    assert(/当前第 1 步 \/ 共 8 步/.test(await pg.evaluate(() => document.getElementById('ofDrawer').innerText)), '教练应显示当前第 1 步/共 8 步');
    assert(/选题与热点核实/.test(coachTxt) && /2 个可核查信源链接/.test(coachTxt) && /旧闻当热点/.test(coachTxt) && /2–3 条热点线索/.test(coachTxt), '教练未按自媒体第 1 步引导: ' + coachTxt.slice(0, 500));
    await pg.fill('#ofCoachEvidence', 'https://example.com/p5/e2e-source.png');
    await pg.fill('#ofCoachText', '已核实 2 个可核查信源');
    await pg.click('#ofDrawer [data-of="coach"][data-op="done"]');
    await pg.waitForFunction(() => /待核验/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 12000 });
    await pg.waitForSelector('#ofDrawer [data-of="coach"][data-op="verify"]', { timeout: 12000 });
    await pg.click('#ofDrawer [data-of="coach"][data-op="verify"]');
    await pg.waitForFunction(() => /核验通过/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 12000 });
    await pg.waitForFunction(() => document.querySelector('#ofDrawer .of-coach-card h4') && /素材与事实核对/.test(document.querySelector('#ofDrawer .of-coach-card h4').textContent || ''), null, { timeout: 10000 });
    stored = storedOf(P5_EMAIL, P5_PROJECT.id);
    assert(stored.stepsTrack[0].status === 'done' && stored.stepsTrack[0].evidenceUrl === 'https://example.com/p5/e2e-source.png' && stored.currentStepId === 'm2', '教练写回未推进到 m2: ' + JSON.stringify({ s: stored.stepsTrack[0].status, c: stored.currentStepId }));
    // 豆包对话教练引用自媒体当前步（m2：事实核对 + UTC 时间/来源 + 风险）
    await pg.fill('.of-chat-input[data-scope="coach"]', '这一步怎么做？');
    await pg.click('.of-chat-send[data-scope="coach"]');
    await pg.waitForFunction(() => {
      const log = document.querySelector('.of-chat[data-chat-scope="coach"] .of-chat-log');
      if (!log) return false;
      const bots = log.querySelectorAll('.of-chat-msg--bot span');
      const last = bots.length ? bots[bots.length - 1].textContent : '';
      return /第 2\/8 步/.test(last) && /素材与事实核对/.test(last) && /UTC/.test(last) && /证据|清单/.test(last);
    }, null, { timeout: 15000 });
    await p5Shot(pg, '04-p5-coach-m2-chat.png');
    await ctx.close();
    return '入口下拉 media-v1（8 步）+ 说明含 $BTC；内联确认不写库；套用→8 步 m1..m8 + 模板日志 + currentStepId=m1；再次套用无新增/不重复；本地未同步项目提示先同步；教练展示证据提示/准备/风险并在核验后推进到 m2；豆包对话引用自媒体第 2 步';
  });

  await step('P5 自媒体流程模板（393px 手机端）：套用按钮与确认框可点不溢出 → 套用后 8 步无横向滚动 → 教练面板显示第 1/8 步与证据提示', async () => {
    if (!rt.supabase.getUserByEmail('office-p5-e2e@test.local')) rt.supabase.createConfirmedUser('office-p5-e2e@test.local', OWNER_PASSWORD, [P5_PROJECT, P5_MOBILE_PROJECT]);
    const p5Token = rt.supabase.signIn('office-p5-e2e@test.local', OWNER_PASSWORD).access_token;
    const ctx = await newCtx({ width: 393, height: 852 }, p5Token, 'office-p5-e2e@test.local');
    const pg = await ctx.newPage();
    watch(pg, 'office-p5-mobile');
    pg.on('dialog', async (d) => { try { await d.accept(''); } catch (e) { /* ignore */ } });
    await pg.goto(BASE + '/office.html?poll=600000', { waitUntil: 'load', timeout: 45000 });
    await waitReady(pg);
    await pg.click('#ofQueueList .of-pj:has-text("自媒体 P5 手机端测试项目")');
    await pg.waitForSelector('#ofDrawer:not([hidden]) #ofTplCard', { timeout: 10000 });
    const info = await pg.evaluate(() => {
      const card = document.getElementById('ofTplCard');
      const btn = card.querySelector('[data-of="apply-template"]');
      const r = btn.getBoundingClientRect(); const cr = card.getBoundingClientRect();
      return { sw: document.documentElement.scrollWidth, bodySw: document.body.scrollWidth, btnW: r.width, btnH: r.height, inside: r.left >= cr.left - 1 && r.right <= cr.right + 1, cardOverflow: card.scrollWidth - card.clientWidth };
    });
    assert(info.sw <= 393 && info.bodySw <= 393 && info.btnW >= 80 && info.btnH >= 32 && info.inside && info.cardOverflow <= 1, '手机端模板按钮溢出或不可点: ' + JSON.stringify(info));
    await p5Shot(pg, '05-p5-mobile-entry.png');
    await pg.click('#ofTplCard [data-of="apply-template"]');
    await pg.waitForSelector('#ofTplConfirm', { timeout: 5000 });
    const r2 = await pg.evaluate(() => {
      const c = document.getElementById('ofTplConfirm'); c.scrollIntoView({ block: 'center' });
      const cr = c.getBoundingClientRect(); const b = c.querySelector('[data-of="apply-template-confirm"]'); const br = b.getBoundingClientRect();
      return { sw: document.documentElement.scrollWidth, cw: c.scrollWidth - c.clientWidth, inside: br.left >= cr.left - 1 && br.right <= cr.right + 1 && br.top >= cr.top - 1 && br.bottom <= cr.bottom + 1, btnW: br.width, btnH: br.height, vh: window.innerHeight, top: br.top };
    });
    assert(r2.sw <= 393 && r2.cw <= 1 && r2.inside && r2.btnW >= 60 && r2.btnH >= 32 && r2.top > 0 && r2.top < r2.vh, '手机端确认框溢出或按钮不可点: ' + JSON.stringify(r2));
    await p5Shot(pg, '06-p5-mobile-confirm.png');
    const hit = await pg.evaluate(() => {
      const b = document.querySelector('#ofTplConfirm [data-of="apply-template-confirm"]');
      const r = b.getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return el === b || b.contains(el);
    });
    assert(hit, '手机端「确认套用」按钮应位于最上层可点');
    await pg.click('#ofTplConfirm [data-of="apply-template-confirm"]');
    await pg.waitForFunction(() => /已套用「自媒体内容生产 · P5」：新增 8 步/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 15000 });
    await pg.waitForFunction(() => document.querySelectorAll('#ofDrawer .of-steps .of-step').length === 8, null, { timeout: 8000 });
    const mobInfo = await pg.evaluate(() => ({
      sw: document.documentElement.scrollWidth, bodySw: document.body.scrollWidth,
      drw: (() => { const d = document.getElementById('ofDrawerBody'); return d.scrollWidth - d.clientWidth; })(),
      steps: Array.from(document.querySelectorAll('#ofDrawer .of-steps .of-step')).map((li) => li.querySelector('.of-step-t').textContent.trim()),
    }));
    assert(mobInfo.steps.length === 8 && mobInfo.steps[0] === '选题与热点核实' && mobInfo.steps[7] === '数据复盘', '手机端套用后步骤不符: ' + JSON.stringify(mobInfo.steps));
    assert(mobInfo.sw <= 393 && mobInfo.bodySw <= 393 && mobInfo.drw <= 1, '手机端套用后出现横向滚动: ' + JSON.stringify({ sw: mobInfo.sw, body: mobInfo.bodySw, drw: mobInfo.drw }));
    const storedM = storedOf('office-p5-e2e@test.local', P5_MOBILE_PROJECT.id);
    assert(storedM.stepsTrack.length === 8 && storedM.currentStepId === 'm1' && storedM.progressLogs.length === 1, '手机端套用未写回主记录: ' + JSON.stringify({ n: storedM.stepsTrack.length, c: storedM.currentStepId, l: storedM.progressLogs.length }));
    // 手机端再次套用：提示无新增（不重复建步骤）
    await pg.click('#ofTplCard [data-of="apply-template"]');
    await pg.waitForSelector('#ofTplConfirm', { timeout: 5000 });
    await pg.click('#ofTplConfirm [data-of="apply-template-confirm"]');
    await pg.waitForFunction(() => /没有新增步骤/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 15000 });
    await p5Shot(pg, '07-p5-mobile-applied.png');
    // 手机端教练：显示第 1/8 步、证据提示与风险；主按钮可点
    await pg.click('#ofDrawer .of-dtab:has-text("教练")');
    await pg.waitForSelector('#ofDrawer .of-coach-card', { timeout: 8000 });
    const coachMobile = await pg.evaluate(() => ({
      drawer: document.getElementById('ofDrawer').innerText,
      card: document.querySelector('#ofDrawer .of-coach-card').innerText,
      btn: (() => { const b = document.querySelector('#ofDrawer [data-of="coach"][data-op="done"]'); const r = b.getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
      sw: document.documentElement.scrollWidth, drw: (() => { const d = document.getElementById('ofDrawerBody'); return d.scrollWidth - d.clientWidth; })(),
    }));
    assert(/当前第 1 步 \/ 共 8 步/.test(coachMobile.drawer) && /选题与热点核实/.test(coachMobile.card) && /2 个可核查信源链接/.test(coachMobile.card) && /旧闻当热点/.test(coachMobile.card), '手机端教练未按自媒体步骤显示: ' + coachMobile.card.slice(0, 300));
    assert(coachMobile.sw <= 393 && coachMobile.drw <= 1 && coachMobile.btn.w >= 60 && coachMobile.btn.h >= 30, '手机端教练面板溢出或按钮不可点: ' + JSON.stringify({ sw: coachMobile.sw, drw: coachMobile.drw, btn: coachMobile.btn }));
    await p5Shot(pg, '08-p5-mobile-coach.png');
    await ctx.close();
    return '393×852：模板按钮/确认框可点且不溢出；套用 8 步无横向滚动；再次套用提示无新增；教练显示当前第 1/8 步、证据提示与风险';
  });

  await step('交给羊毛同事 Agent 接入卡（交接发布成功 + 办公室会客区）：发布后可复制接入提示词/参考客户端命令（含站点/token/邀请码/API 要点/安全边界）→ 撤销后禁用并说明原因；未发布/非本人空间禁用；静态资源不含 token', async () => {
    // ownerCtx / page / idx 已在气泡段前释放（Muse 为无 GPU 环境省资源），这里新建作者本人独立上下文：
    // idx2（项目记录页）与 office2（办公室）同源共享 localStorage，模拟「发布后回到办公室」的真实流程。
    const idCtx = await newCtx({ width: 1440, height: 900 }, ownerToken, OWNER_EMAIL);
    await idCtx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE }).catch(() => {});
    const idx2 = await idCtx.newPage();
    watch(idx2, 'office-wool-projects');
    idx2.on('dialog', async (d) => { try { await d.accept(''); } catch (e) { /* ignore */ } });
    const office2 = await idCtx.newPage();
    watch(office2, 'office-wool-card');
    await idx2.goto(BASE + '/index.html#projects', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await idx2.waitForSelector('#pjList .pj-card', { timeout: 30000 });
    await office2.goto(BASE + '/office.html?poll=600000', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await waitReady(office2);
    const tryCopy = async (pg, btnSel, textSel, toastId, okRe, mustHave, label) => {
      await pg.bringToFront();
      const visible = await pg.inputValue(textSel);
      for (const k of mustHave) assert(visible.includes(k), label + ' 可见文本缺少: ' + k);
      await pg.click(btnSel);
      await pg.waitForFunction(([id, src]) => new RegExp(src).test((document.getElementById(id) || {}).textContent || ''), [toastId, okRe.source], { timeout: 6000 });
      const t = await pg.evaluate((id) => (document.getElementById(id) || {}).textContent || '', toastId);
      assert(okRe.test(t), label + ' 提示应成功或明确失败: ' + t);
      if (/已复制/.test(t)) {
        const norm = (x) => String(x == null ? '' : x).replace(/\r\n/g, '\n').trimEnd();
        let clip = null;
        for (let i = 0; i < 6; i++) {
          try { clip = await pg.evaluate(() => navigator.clipboard.readText()); } catch (e) { clip = null; break; }
          if (clip != null && norm(clip) === norm(visible)) break;
          await pg.waitForTimeout(120);
        }
        if (clip != null) assert(norm(clip) === norm(visible), label + ' 剪贴板内容应与可见文本一致（长度 ' + norm(clip).length + ' vs ' + norm(visible).length + '）');
        return label + '：已复制' + (clip != null ? '（剪贴板一致）' : '（提示成功）');
      }
      assert(/复制失败/.test(t), label + ' 应提示失败并保留可见文本');
      return label + '：剪贴板不可用 → 以可见文本校验通过';
    };

    // 1) 项目记录页：重新发布已撤销的交接空间 → 「交接发布成功」出现接入卡
    await idx2.bringToFront();
    await idx2.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('#pjList .pj-card'));
      const c = cards.find((x) => /DarkHorse/.test(x.textContent || ''));
      const b = c && c.querySelector('.pj-btn-handoff');
      if (b) b.click();
    });
    await idx2.waitForSelector('#hoRoot [data-ho="close"]', { timeout: 15000 });
    await idx2.waitForSelector('#hoRoot [data-ho="publish"]', { timeout: 15000 });
    await idx2.evaluate(() => { document.querySelector('#hoRoot [data-ho="publish"]').click(); });
    await idx2.waitForSelector('#hoShareBox', { timeout: 20000 });
    await idx2.waitForSelector('#hoAgentCard[data-agent-card="ready"]', { timeout: 10000 });
    const shareInfo = await idx2.evaluate(() => ({
      shareUrl: (document.getElementById('hoShareUrl') || {}).value || '',
      invite: (document.getElementById('hoInviteCode') || {}).value || '',
      prompt: (document.getElementById('hoAgentPrompt') || {}).value || '',
      cmd: (document.getElementById('hoAgentCmd') || {}).value || '',
      head: (document.querySelector('#hoAgentCard .ho-agent-head') || {}).textContent || '',
      btn1: (document.querySelector('#hoAgentCard [data-ho="copy-agent-prompt"]') || {}).textContent || '',
      btn2: (document.querySelector('#hoAgentCard [data-ho="copy-agent-cmd"]') || {}).textContent || '',
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    }));
    const token2 = new URL(shareInfo.shareUrl).searchParams.get('t') || '';
    const invite2 = shareInfo.invite;
    assert(token2.length >= 40 && /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(invite2), '重新发布应拿到新 token/邀请码: ' + JSON.stringify({ len: token2.length, invite2 }));
    assert(/交给羊毛同事 Agent/.test(shareInfo.head) && /复制接入提示词/.test(shareInfo.btn1) && /复制参考客户端命令/.test(shareInfo.btn2), '交接发布成功接入卡按钮文案不符: ' + JSON.stringify({ head: shareInfo.head, b1: shareInfo.btn1, b2: shareInfo.btn2 }));
    for (const k of [BASE, token2, invite2, '/api/project-handoff-public', '/api/project-handoff-chat', 'guestLabel', '羊毛同事 Agent', 'needOwner', 'poll', 'feedback', '不要外泄 token 与邀请码', '不要编造']) {
      assert(shareInfo.prompt.includes(k), '交接室接入提示词缺少: ' + k);
    }
    for (const k of ['ACTNOW_BASE="' + BASE + '"', 'HANDOFF_TOKEN="' + token2 + '"', 'HANDOFF_INVITE_CODE="' + invite2 + '"', 'scripts/handoff/wool-colleague-agent.mjs']) {
      assert(shareInfo.cmd.includes(k), '参考客户端命令缺少: ' + k);
    }
    // token / 邀请码不写进页面静态资源（静态文件里绝对不能出现本次生成的动态值）
    for (const rel of ['office.js', 'office.html', 'office-realtime.css', 'handoff-owner.js', 'handoff-owner.css', 'scripts/handoff/wool-colleague-agent.mjs']) {
      const src = fs.readFileSync(path.join(REPO, rel), 'utf8');
      assert(!src.includes(token2) && !src.includes(invite2), '页面静态资源不应包含动态 token/邀请码: ' + rel);
    }
    await p5Shot(idx2, '09-wool-card-publish-success.png');
    const c1 = await tryCopy(idx2, '#hoAgentCard [data-ho="copy-agent-prompt"]', '#hoAgentPrompt', 'hoToast', /已复制羊毛同事 Agent 接入提示词|复制失败/, [BASE, token2, invite2, '不要外泄 token 与邀请码'], '交接室·接入提示词');
    const c2 = await tryCopy(idx2, '#hoAgentCard [data-ho="copy-agent-cmd"]', '#hoAgentCmd', 'hoToast', /已复制参考客户端命令|复制失败/, ['ACTNOW_BASE', 'HANDOFF_TOKEN', 'wool-colleague-agent.mjs'], '交接室·参考客户端命令');

    // 2) 办公室会客区：同一浏览器 localStorage 里的分享信息生成接入卡（只在作者本人登录态可见）
    await office2.bringToFront();
    await office2.evaluate(() => window.__actnowOfficeTest.refresh());
    await office2.evaluate(() => window.__actnowOfficeTest.openVisitors('questions'));
    await office2.waitForSelector('#ofDrawer #ofAgentCard[data-agent-card="ready"]', { timeout: 10000 });
    const officeCard = await office2.evaluate(() => ({
      prompt: (document.getElementById('ofAgentPrompt') || {}).value || '',
      cmd: (document.getElementById('ofAgentCmd') || {}).value || '',
      space: (document.getElementById('ofAgentCard') || {}).getAttribute('data-space'),
      buttons: Array.from(document.querySelectorAll('#ofAgentCard .of-agent-actions button')).map((b) => ({ t: b.textContent.trim(), d: b.disabled })),
      drawerOverflow: (() => { const d = document.getElementById('ofDrawerBody'); return d.scrollWidth - d.clientWidth; })(),
    }));
    assert(officeCard.buttons.length === 2 && /复制接入提示词/.test(officeCard.buttons[0].t) && officeCard.buttons[0].d === false && /复制参考客户端命令/.test(officeCard.buttons[1].t) && officeCard.buttons[1].d === false, '办公室接入卡按钮应可用: ' + JSON.stringify(officeCard.buttons));
    for (const k of [BASE, token2, invite2, '/api/project-handoff-public', '/api/project-handoff-chat', 'guestLabel', '羊毛同事 Agent', 'needOwner', '不要外泄 token 与邀请码']) assert(officeCard.prompt.includes(k), '办公室接入提示词缺少: ' + k);
    assert(officeCard.cmd.includes('HANDOFF_TOKEN="' + token2 + '"') && officeCard.cmd.includes('HANDOFF_INVITE_CODE="' + invite2 + '"'), '办公室参考客户端命令缺少 token/邀请码');
    assert(officeCard.drawerOverflow <= 1, '办公室会客区抽屉不应横向溢出: ' + officeCard.drawerOverflow);
    await p5Shot(office2, '10-wool-card-office.png');
    const c3 = await tryCopy(office2, '#ofAgentCard [data-of="copy-agent-prompt"]', '#ofAgentPrompt', 'ofToast', /已复制羊毛同事 Agent 接入提示词|复制失败/, [BASE, token2, invite2], '办公室·接入提示词');
    const c4 = await tryCopy(office2, '#ofAgentCard [data-of="copy-agent-cmd"]', '#ofAgentCmd', 'ofToast', /已复制参考客户端命令|复制失败/, ['ACTNOW_BASE', 'wool-colleague-agent.mjs'], '办公室·参考客户端命令');

    // 3) 撤销分享：localStorage 保存的分享信息即时清除，办公室接入卡变禁用并说明原因
    await idx2.bringToFront();
    await idx2.evaluate(() => { document.querySelector('#hoRoot [data-ho="revoke"]').click(); });
    await idx2.waitForFunction(() => { const s = window.ActNowHandoff && window.ActNowHandoff.state; return s && s.space && s.space.status === 'revoked'; }, null, { timeout: 15000 });
    const stashAfterRevoke = await idx2.evaluate(() => { try { return JSON.parse(localStorage.getItem('actnow-handoff-share-v1') || '{}'); } catch (e) { return {}; } });
    assert(Object.keys(stashAfterRevoke).length === 0, '撤销后应清除本地分享信息: ' + JSON.stringify(Object.keys(stashAfterRevoke)));
    await idx2.click('#hoRoot [data-ho="close"]');
    await office2.bringToFront();
    await office2.evaluate(() => window.__actnowOfficeTest.refresh());
    await office2.evaluate(() => window.__actnowOfficeTest.openVisitors('questions'));
    await office2.waitForSelector('#ofDrawer #ofAgentCard[data-agent-card="disabled"]', { timeout: 10000 });
    const offCard = await office2.evaluate(() => ({
      text: document.getElementById('ofAgentCard').innerText,
      disabled: Array.from(document.querySelectorAll('#ofAgentCard .of-agent-actions button')).map((b) => b.disabled),
    }));
    assert(offCard.disabled.length === 2 && offCard.disabled.every((x) => x === true), '未发布/已撤销时两个复制按钮都应禁用: ' + JSON.stringify(offCard.disabled));
    assert(/还没有可用的已发布交接包/.test(offCard.text) && /交给羊毛同事/.test(offCard.text), '禁用时应说明原因: ' + offCard.text.slice(0, 200));
    await p5Shot(office2, '11-wool-card-office-disabled.png');

    // 4) 未发布过交接包的其他账号（新浏览器上下文）：同样禁用；即使本地塞入别人的空间也不会显示 token
    const freshToken = rt.supabase.signIn('office-p5-e2e@test.local', OWNER_PASSWORD).access_token;
    const freshCtx = await newCtx({ width: 1280, height: 800 }, freshToken, 'office-p5-e2e@test.local');
    const fpg = await freshCtx.newPage();
    watch(fpg, 'office-wool-fresh');
    await fpg.addInitScript(() => {
      try { localStorage.setItem('actnow-handoff-share-v1', JSON.stringify({ 'fake-other-space': { spaceId: 'fake-other-space', token: 'FAKE_TOKEN_SHOULD_NOT_SHOW', inviteCode: 'AAAA-BBBB', projectName: '别人的项目', savedAt: Date.now() } })); } catch (e) { /* ignore */ }
    });
    await fpg.goto(BASE + '/office.html?poll=600000', { waitUntil: 'load', timeout: 45000 });
    await waitReady(fpg);
    await fpg.evaluate(() => window.__actnowOfficeTest.openVisitors('questions'));
    await fpg.waitForSelector('#ofDrawer #ofAgentCard[data-agent-card="disabled"]', { timeout: 10000 });
    const freshText = await fpg.evaluate(() => document.getElementById('ofDrawer').innerText);
    assert(!freshText.includes('FAKE_TOKEN_SHOULD_NOT_SHOW') && !freshText.includes('AAAA-BBBB'), '非本人空间/伪造缓存不应出现在页面');
    const freshDisabled = await fpg.evaluate(() => Array.from(document.querySelectorAll('#ofAgentCard .of-agent-actions button')).every((b) => b.disabled));
    assert(freshDisabled, '未发布交接包时按钮应禁用');
    await freshCtx.close();
    await p5Shot(office2, '12-wool-card-fresh-disabled.png');
    await idCtx.close();
    return '交接发布成功卡与办公室会客区卡均就绪（提示词含站点/token/邀请码/API 要点/安全边界；命令含 3 个变量）；' + [c1, c2, c3, c4].join('；') + '；撤销后本地保存即时清除且按钮禁用说明原因；未发布/非本人空间禁用且不泄露伪造 token；静态资源不含动态 token/邀请码';
  });

  await step('第 3 块文档与参考客户端：羊毛同事指南 / P5 模板文档 / P5-羊毛报告 / 数据契约；wool-colleague-agent.mjs --help 与无写死 token', async () => {
    const guide = fs.readFileSync(path.join(REPO, 'docs/wool-colleague-agent-guide.md'), 'utf8');
    for (const k of ['{{BASE_URL}}', '{{TOKEN}}', '{{INVITE_CODE}}', '羊毛同事 Agent', '能做什么', '不能做什么', 'guestLabel', 'needOwner', 'poll', 'feedback', 'wool-colleague-agent.mjs', 'HANDOFF_TOKEN', 'HANDOFF_INVITE_CODE', '不要外泄', 'fieldNotes']) {
      assert(guide.includes(k), '羊毛同事指南缺少: ' + k);
    }
    const tplDoc = fs.readFileSync(path.join(REPO, 'docs/office-selfmedia-template.md'), 'utf8');
    for (const k of ['media-v1', '自媒体内容生产', '选题与热点核实', '素材与事实核对', '脚本与分镜', '配音与字幕', '剪辑与包装', '标题与封面定稿', '发布与归档', '数据复盘', 'apply_template', 'append', 'replace_pending', 'addedIds', 'skippedIds', '$BTC', '9:16', 'UTC', 'curl', 'currentStepId', '幂等']) {
      assert(tplDoc.includes(k), 'P5 模板文档缺少: ' + k);
    }
    const report = fs.readFileSync(path.join(REPO, 'docs/office-p5-wool-report.md'), 'utf8');
    for (const k of ['wool-colleague-agent.mjs', 'media-v1', 'apply_template', '20270108000000_office_agent_tasks.sql', 'api-smoke', 'e2e', 'AGENT_TASK_TOKEN', 'HANDOFF_TOKEN', '20270107f', 'office-p5-test']) {
      assert(report.includes(k), 'P5-羊毛报告缺少: ' + k);
    }
    const contract = fs.readFileSync(path.join(REPO, 'docs/office-data-contract.md'), 'utf8');
    for (const k of ['media-v1', 'apply_template', 'template', 'evidenceHint', 'wool-colleague-agent.mjs', 'actnow-handoff-share-v1']) {
      assert(contract.includes(k), '数据契约缺少第 3 块内容: ' + k);
    }
    for (const p of ['/docs/wool-colleague-agent-guide.md', '/docs/office-selfmedia-template.md', '/docs/office-p5-wool-report.md']) {
      const r = await fetch(BASE + p);
      assert(r.status === 200, '文档未随站点提供: ' + p);
    }
    const woolSrc = fs.readFileSync(path.join(REPO, 'scripts/handoff/wool-colleague-agent.mjs'), 'utf8');
    assert(!woolSrc.includes('local-agent-task-token') && !woolSrc.includes('SUPABASE') && !woolSrc.includes('actnow-auth-v1'), '参考客户端不应写死 token 或读取登录态 / Supabase');
    assert(woolSrc.includes('ACTNOW_BASE') && woolSrc.includes('HANDOFF_TOKEN') && woolSrc.includes('HANDOFF_INVITE_CODE'), '参考客户端应只依赖 3 个环境变量');
    const help = execFileSync(process.execPath, [path.join(REPO, 'scripts/handoff/wool-colleague-agent.mjs'), '--help'], { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 15000 });
    for (const k of ['ACTNOW_BASE', 'HANDOFF_TOKEN', 'HANDOFF_INVITE_CODE', '--dry-package', '羊毛同事 Agent']) assert(help.includes(k), 'wool-colleague-agent --help 缺少: ' + k);
    const html = fs.readFileSync(path.join(REPO, 'office.html'), 'utf8');
    for (const f of ['office.css', 'office-agent-theme.css', 'office-realtime.css', 'office3d.js', 'office.js']) {
      const mm = new RegExp(f.replace(/\./g, '\\.') + '\\?v=([0-9a-z]+)').exec(html);
      assert(mm && mm[1] === '20270108a', f + ' 版本号应为 20270108a: ' + (mm && mm[1]));
    }
    return '3 份新文档 + 数据契约可访问且含关键字段；参考客户端无写死 token / 不读登录态；--help 列出 3 个环境变量与 --dry-package；office.html 5 个资源 20270108a';
  });

  /* ================================================================ 5. 收尾检查 */
  await step('数据契约与文档存在且包含关键字段', async () => {
    const doc = fs.readFileSync(path.join(REPO, 'docs/office-data-contract.md'), 'utf8');
    for (const k of ['office_agents', 'office_events', 'office_agent_tasks', 'stepsTrack', 'progressLogs', 'earnings', 'unvaluable', 'dedupe_key', 'heartbeat', '/api/office/state', '/api/office/agent-inbox', '/api/office/coach-chat', 'coachChat', 'agent_result']) {
      assert(doc.includes(k), '数据契约缺少: ' + k);
    }
    const r = await fetch(BASE + '/docs/office-data-contract.md');
    assert(r.status === 200, '文档未随站点提供');
    return 'docs/office-data-contract.md 可访问，含注册表/字段/事件/接口';
  });

  await step('头像加载与裁切回归：4 个在岗头像与展开气泡头像 complete/naturalWidth=1024/可见、fallback 字母不显示；直载+慢网+缓存命中；1440/1024/980/393/360 零重叠无横滚', async () => {
    const AVATAR_IDS = ['doubao', 'workbuddy', 'muse-1', 'muse-2'];
    // 断言辅助：团队列表 4 张图 + 展开气泡图都加载成功、容器 is-loaded、fallback 不可见、CSS 已放大裁切、无横向滚动
    const assertAvatarCtx = (vpLabel, team, bubble, label) => {
      assert(team.length === 4, label + '：应存在 4 个带头像的在岗条目: ' + team.length);
      const ids = team.map((a) => a.id).sort().join(',');
      assert(ids === AVATAR_IDS.slice().sort().join(','), label + '：在岗头像 id 不全: ' + ids);
      for (const a of team) {
        assert(a.loading === null, label + '：在岗头像不应 loading=lazy: ' + JSON.stringify(a));
        assert(a.complete && a.nw === 1024 && a.visible && a.loaded && !a.failed, label + '：在岗头像未加载成功/不可见: ' + JSON.stringify(a));
        assert(a.fbDisplay === 'none' && a.fbVisibility === 'hidden' && a.fbOpacity === '0', label + '：加载成功后 fallback 字母仍可见: ' + JSON.stringify(a));
        assert(a.overflow === 'hidden' && a.imgW >= a.boxW * 1.8 && a.imgH >= a.boxH * 1.8, label + '：头像未做圆角裁切放大: ' + JSON.stringify(a));
      }
      if (bubble) {
        assert(bubble.loading === null, label + '：气泡头像不应 loading=lazy: ' + JSON.stringify(bubble));
        assert(bubble.complete && bubble.nw === 1024 && bubble.visible && bubble.loaded && !bubble.failed, label + '：气泡头像未加载成功/不可见: ' + JSON.stringify(bubble));
        assert(bubble.fbDisplay === 'none', label + '：气泡加载成功后 fallback 字母仍可见: ' + JSON.stringify(bubble));
        assert(bubble.overflow === 'hidden' && bubble.imgW >= bubble.boxW * 1.8 && bubble.imgH >= bubble.boxH * 1.8, label + '：气泡头像未做圆角裁切放大: ' + JSON.stringify(bubble));
      }
    };
    const probeTeam = (pg) => pg.evaluate(() => {
      const team = Array.from(document.querySelectorAll('#ofTeamList .of-agent-ava')).map((box) => {
        const img = box.querySelector('img');
        if (!img) return null;
        const m = /agents\/([a-z0-9-]+)\.png/.exec(img.getAttribute('src') || '');
        const i = box.querySelector('i');
        const r = img.getBoundingClientRect(), rb = box.getBoundingClientRect();
        const cs = getComputedStyle(img), cb = getComputedStyle(box), ci = i ? getComputedStyle(i) : null;
        return {
          id: m ? m[1] : '', loading: img.getAttribute('loading'), complete: img.complete, nw: img.naturalWidth,
          visible: r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden',
          loaded: box.classList.contains('is-loaded'), failed: box.classList.contains('is-failed'),
          fbDisplay: ci ? ci.display : null, fbVisibility: ci ? ci.visibility : null, fbOpacity: ci ? ci.opacity : null,
          overflow: cb.overflow, imgW: r.width, imgH: r.height, boxW: rb.width, boxH: rb.height, transform: cs.transform,
        };
      }).filter(Boolean);
      return { team, htmlW: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), innerW: window.innerWidth };
    });
    const probeBubble = (pg, id) => pg.evaluate((aid) => {
      const sec = document.querySelector('.of-bubble[data-agent="' + aid + '"][data-open="true"]');
      if (!sec) return null;
      const box = sec.querySelector('.of-bubble-ava');
      const img = sec.querySelector('img.of-bubble-avatar');
      const fb = sec.querySelector('.of-bubble-fallback');
      if (!box || !img || !fb) return null;
      const r = img.getBoundingClientRect(), rb = box.getBoundingClientRect();
      const cs = getComputedStyle(img), cb = getComputedStyle(box), cf = getComputedStyle(fb);
      return {
        loading: img.getAttribute('loading'), complete: img.complete, nw: img.naturalWidth,
        visible: r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden',
        loaded: box.classList.contains('is-loaded'), failed: box.classList.contains('is-failed') || sec.classList.contains('of-bubble-noimg'),
        fbDisplay: cf.display, overflow: cb.overflow, imgW: r.width, imgH: r.height, boxW: rb.width, boxH: rb.height, transform: cs.transform,
        htmlW: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), innerW: window.innerWidth,
      };
    }, id);
    const waitTeam = (pg) => pg.waitForFunction(() => {
      const imgs = Array.from(document.querySelectorAll('#ofTeamList .of-agent-ava img'));
      return imgs.length === 4 && imgs.every((im) => im.complete && im.naturalWidth === 1024 && im.parentNode.classList.contains('is-loaded'));
    }, null, { timeout: 60000 });
    const waitBubble = (pg, id) => pg.waitForFunction((aid) => {
      const sec = document.querySelector('.of-bubble[data-agent="' + aid + '"][data-open="true"]');
      const im = sec && sec.querySelector('img.of-bubble-avatar');
      return !!(im && im.complete && im.naturalWidth === 1024 && im.parentNode.classList.contains('is-loaded'));
    }, id, { timeout: 60000 });

    // A. 直接加载（1440）：在岗 4 张 + 每个 Agent 展开气泡头像；含缓存命中二次渲染
    const directCtx = await newCtx({ width: 1440, height: 900 }, bubbleToken, BUBBLE_EMAIL);
    const directPg = await directCtx.newPage();
    watch(directPg, 'office-avatar-direct');
    try {
      await directPg.goto(BASE + '/office.html?poll=600000', { waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitReady(directPg);
      await waitTeam(directPg);
      const directTeam = await probeTeam(directPg);
      assert(directTeam.htmlW <= directTeam.innerW, '直载 1440 横向滚动: ' + directTeam.htmlW + '>' + directTeam.innerW);
      assertAvatarCtx('1440', directTeam.team, null, '直载 1440');
      for (const id of AVATAR_IDS) {
        await directPg.evaluate((aid) => window.__actnowOfficeTest.bubbleOpenAgent(aid), id);
        await directPg.waitForSelector('.of-bubble[data-agent="' + id + '"][data-open="true"] .of-bubble-ava img.of-bubble-avatar', { timeout: 60000 });
        await waitBubble(directPg, id);
        await settleBubble(directPg, id);
        const bub = await probeBubble(directPg, id);
        assert(!!bub, '直载 1440：' + id + ' 展开后缺少气泡头像容器/图片/fallback');
        const t2 = await probeTeam(directPg);
        assertAvatarCtx('1440', t2.team, bub, '直载 1440 ' + id + ' 展开');
        const inf = await inspectBubbles(directPg);
        assert(inf.pairOverlaps.length === 0, '直载 1440 ' + id + ' 展开后可见气泡重叠: ' + inf.pairOverlaps.join(','));
        assert(inf.scrollW <= inf.innerW, '直载 1440 ' + id + ' 展开后横向滚动: ' + inf.scrollW + '>' + inf.innerW);
      }
      // 缓存命中：refresh 强制重绘（在岗列表 + 当前展开气泡的 img 重新插入），缓存图应立刻/快速恢复 is-loaded 且不闪 fallback
      const cached = await directPg.evaluate(async () => {
        const p = window.__actnowOfficeTest.refresh();
        if (p && typeof p.then === 'function') await p;
        const immediate = {
          team: Array.from(document.querySelectorAll('#ofTeamList .of-agent-ava img')).map((im) => ({ complete: im.complete, nw: im.naturalWidth, loaded: im.parentNode.classList.contains('is-loaded') })),
          bubble: (() => { const s = document.querySelector('#ofBubbles .of-bubble[data-open="true"] .of-bubble-ava img'); return s ? { complete: s.complete, nw: s.naturalWidth, loaded: s.parentNode.classList.contains('is-loaded') } : null; })(),
        };
        return immediate;
      });
      await waitTeam(directPg);
      await directPg.waitForFunction(() => {
        const b = document.querySelector('#ofBubbles .of-bubble[data-open="true"] .of-bubble-ava img');
        return !!(b && b.complete && b.naturalWidth === 1024 && b.parentNode.classList.contains('is-loaded'));
      }, null, { timeout: 60000 });
      const afterCache = await probeTeam(directPg);
      assertAvatarCtx('1440', afterCache.team, await probeBubble(directPg, (await directPg.evaluate(() => { const o = document.querySelector('#ofBubbles .of-bubble[data-open="true"]'); return o ? o.getAttribute('data-agent') : ''; }))), '缓存命中重绘 1440');
      assert(cached.team.length === 4 && afterCache.team.length === 4, '缓存命中重绘后在岗头像数不为 4');
      assert(afterCache.htmlW <= afterCache.innerW, '缓存命中重绘后横向滚动');
    } finally {
      await directCtx.close();
    }

    // B. 延迟响应（慢网）：先挂起 4 张头像请求，确认加载中不露首字/不提前 is-loaded/不横向滚动且初始化已预加载 4 张；放行后全部加载成功
    const slowCtx = await newCtx({ width: 1440, height: 900 }, bubbleToken, BUBBLE_EMAIL);
    let releaseGate;
    const gate = new Promise((resolve) => { releaseGate = resolve; });
    const reqPaths = [];
    await slowCtx.route('**/assets/office/agents/*.png', async (route) => {
      reqPaths.push(new URL(route.request().url()).pathname);
      await gate;
      try { await route.continue(); } catch (e) { /* 页面关闭时忽略 */ }
    });
    const slowPg = await slowCtx.newPage();
    watch(slowPg, 'office-avatar-slow');
    try {
      await slowPg.goto(BASE + '/office.html?poll=600000', { waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitReady(slowPg);
      await slowPg.evaluate(() => window.__actnowOfficeTest.bubbleOpenAgent('doubao'));
      await slowPg.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"] .of-bubble-ava img.of-bubble-avatar', { timeout: 60000 });
      const mid = await slowPg.evaluate(() => {
        const team = Array.from(document.querySelectorAll('#ofTeamList .of-agent-ava')).map((box) => {
          const img = box.querySelector('img');
          if (!img) return null;
          return { complete: img.complete, nw: img.naturalWidth, loaded: box.classList.contains('is-loaded'), fb: getComputedStyle(box.querySelector('i')).display, loading: img.getAttribute('loading') };
        }).filter(Boolean);
        const b = document.querySelector('.of-bubble[data-agent="doubao"][data-open="true"]');
        const bim = b.querySelector('img.of-bubble-avatar');
        return {
          team,
          bubble: { complete: bim.complete, nw: bim.naturalWidth, loaded: bim.parentNode.classList.contains('is-loaded'), fbDisplay: getComputedStyle(b.querySelector('.of-bubble-fallback')).display, fallbackTextVisible: (b.querySelector('.of-bubble-fallback').offsetWidth > 0) },
          htmlW: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), innerW: window.innerWidth,
        };
      });
      assert(mid.team.length === 4, '慢网加载中：在岗头像数不为 4');
      assert(mid.team.every((a) => a.loading === null && !a.complete && !a.loaded && a.fb === 'none'), '慢网加载中不应懒加载/提前 is-loaded/露出首字字母: ' + JSON.stringify(mid.team));
      assert(mid.bubble.fbDisplay === 'none' && mid.bubble.fallbackTextVisible === false && !mid.bubble.loaded && !mid.bubble.complete, '慢网加载中气泡不应露出首字占位: ' + JSON.stringify(mid.bubble));
      assert(mid.htmlW <= mid.innerW, '慢网加载中横向滚动: ' + mid.htmlW + '>' + mid.innerW);
      const reqIds = new Set(reqPaths.map((u) => { const m = /agents\/([a-z0-9-]+)\.png/.exec(u); return m ? m[1] : ''; }).filter(Boolean));
      assert(AVATAR_IDS.every((id) => reqIds.has(id)), '初始化应预加载 4 张头像（不依赖气泡展开）: ' + Array.from(reqIds).join(','));
      releaseGate();
      await waitTeam(slowPg);
      await waitBubble(slowPg, 'doubao');
      const after = await slowPg.evaluate(() => {
        const team = Array.from(document.querySelectorAll('#ofTeamList .of-agent-ava img')).map((im) => ({ nw: im.naturalWidth, complete: im.complete, loaded: im.parentNode.classList.contains('is-loaded'), fb: getComputedStyle(im.parentNode.querySelector('i')).display }));
        const b = document.querySelector('.of-bubble[data-agent="doubao"][data-open="true"]');
        const bim = b.querySelector('img.of-bubble-avatar');
        return {
          team, bubble: { nw: bim.naturalWidth, complete: bim.complete, loaded: bim.parentNode.classList.contains('is-loaded'), fbDisplay: getComputedStyle(b.querySelector('.of-bubble-fallback')).display, noimg: b.classList.contains('of-bubble-noimg') },
          htmlW: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), innerW: window.innerWidth,
        };
      });
      assert(after.team.every((a) => a.complete && a.nw === 1024 && a.loaded && a.fb === 'none'), '慢网放行后在岗头像未全部加载: ' + JSON.stringify(after.team));
      assert(after.bubble.complete && after.bubble.nw === 1024 && after.bubble.loaded && after.bubble.fbDisplay === 'none' && !after.bubble.noimg, '慢网放行后气泡头像未加载成功: ' + JSON.stringify(after.bubble));
      assert(after.htmlW <= after.innerW, '慢网放行后横向滚动');
    } finally {
      try { releaseGate(); } catch (e) { /* ignore */ }
      await slowCtx.close();
    }

    // C. 五视口回归（1440/1024/980/393/360）：在岗 4 头像 + 每个 Agent 展开气泡头像可见且零重叠/无横滚
    const VPS = [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 980, height: 700 }, { width: 393, height: 852 }, { width: 360, height: 800 }];
    const vpNotes = [];
    for (const vp of VPS) {
      const ctx = await newCtx(vp, bubbleToken, BUBBLE_EMAIL);
      const pg = await ctx.newPage();
      watch(pg, 'office-avatar-vp-' + vp.width);
      pg.on('dialog', async (d) => { try { await d.accept(''); } catch (e) { /* ignore */ } });
      try {
        await pg.goto(BASE + '/office.html?poll=600000', { waitUntil: 'domcontentloaded', timeout: 120000 });
        await waitReady(pg);
        await waitTeam(pg);
        const t = await probeTeam(pg);
        assert(t.htmlW <= t.innerW, vp.width + ' 在岗头像横向滚动: ' + t.htmlW + '>' + t.innerW);
        assertAvatarCtx(vp.width + '×' + vp.height, t.team, null, vp.width + '×' + vp.height + ' 在岗');
        let openN = 0;
        for (const id of AVATAR_IDS) {
          await pg.evaluate((aid) => window.__actnowOfficeTest.bubbleOpenAgent(aid), id);
          await pg.waitForSelector('.of-bubble[data-agent="' + id + '"][data-open="true"] .of-bubble-ava img.of-bubble-avatar', { timeout: 60000 });
          await waitBubble(pg, id);
          await settleBubble(pg, id);
          const bub = await probeBubble(pg, id);
          assert(!!bub, vp.width + ' ' + id + ' 展开缺少气泡头像');
          assertAvatarCtx(vp.width + '×' + vp.height, (await probeTeam(pg)).team, bub, vp.width + '×' + vp.height + ' ' + id);
          const inf = await inspectBubbles(pg);
          assert(inf.pairOverlaps.length === 0, vp.width + ' ' + id + ' 展开后可见气泡重叠: ' + inf.pairOverlaps.join(','));
          assert(inf.scrollW <= inf.innerW, vp.width + ' ' + id + ' 展开后横向滚动: ' + inf.scrollW + '>' + inf.innerW);
          openN++;
        }
        vpNotes.push(vp.width + '×' + vp.height + '(4头像+' + openN + '气泡/无重叠)');
      } finally {
        await ctx.close();
      }
    }
    return '直载/缓存命中/慢网（先挂起后放行、加载中不露字母、初始化预加载 4 张）全部通过；' + vpNotes.join('；');
  });

  await step('在岗面板全员上线：仅 4 个内部 Agent，心跳到位显示 4 / 4 在线（在线/工作中），owner「你」不出现', async () => {
    await rt.supabase.query("update public.office_agents set last_seen_at = null, status = 'offline'");
    const presCtx = await newCtx({ width: 1440, height: 900 }, ownerToken, OWNER_EMAIL);
    const pp = await presCtx.newPage();
    watch(pp, 'office-presence-4of4');
    try {
      await pp.goto(BASE + '/office.html?poll=600000', { waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitReady(pp);
      await pp.waitForFunction(() => /0 \/ 4 在线/.test(document.getElementById('ofTeamOnline').textContent), null, { timeout: 60000 });
      let rows = await pp.$$eval('#ofTeamList .of-agent', (els) => els.map((e) => ({ text: e.innerText.replace(/\s+/g, ' '), cls: e.className })));
      assert(rows.length === 4 && rows.every((r) => /离线/.test(r.text) && !/online/.test(r.cls)), '重置后 4 个内部 Agent 应全部离线: ' + JSON.stringify(rows));
      assert(!rows.some((r) => /人工负责人|最终审核官|(^|\s)你(\s|$)/.test(r.text)), '在岗面板不应出现 owner「你」: ' + JSON.stringify(rows.map((r) => r.text)));
      const beats = [
        { agentId: 'doubao', status: 'idle', currentTask: '项目总控 / 任务教练 · 在岗待命' },
        { agentId: 'workbuddy', status: 'working', currentTask: '系统与数据 / 收益测算 · 核对中' },
        { agentId: 'muse-1', status: 'working', currentTask: '执行员 / 取证 · 处理任务' },
        { agentId: 'muse-2', status: 'idle', currentTask: '监控 / 质检 / 播报 · 在岗待命' },
      ];
      for (const b of beats) {
        const r = await agentAct({ action: 'heartbeat', ...b });
        assert(r.status === 200 && r.j.ok, b.agentId + ' 心跳失败: ' + JSON.stringify(r.j).slice(0, 200));
      }
      await pp.click('#ofRefresh');
      await pp.waitForFunction(() => /4 \/ 4 在线/.test(document.getElementById('ofTeamOnline').textContent), null, { timeout: 60000 });
      rows = await pp.$$eval('#ofTeamList .of-agent', (els) => els.map((e) => ({ text: e.innerText.replace(/\s+/g, ' '), cls: e.className })));
      assert(rows.length === 4, '全员在线时面板仍应只有 4 个内部 Agent: ' + rows.length);
      assert(rows.every((r) => /online/.test(r.cls) && /在线|工作中/.test(r.text)), '四个内部 Agent 应全部显示在线/工作中: ' + JSON.stringify(rows));
      for (const b of beats) {
        const row = rows.find((r) => r.text.indexOf(b.agentId === 'doubao' ? '豆包' : b.agentId === 'workbuddy' ? 'WorkBuddy' : b.agentId === 'muse-1' ? 'Muse-1' : 'Muse-2') >= 0);
        assert(row && row.text.includes(b.currentTask), b.agentId + ' 行应显示真实 currentTask: ' + JSON.stringify(row));
        if (b.status === 'working') assert(/工作中/.test(row.text), b.agentId + ' 应显示工作中: ' + row.text);
        else assert(/在线/.test(row.text) && !/离线/.test(row.text), b.agentId + ' 应显示在线: ' + row.text);
      }
      assert(!rows.some((r) => /人工负责人|最终审核官|(^|\s)你(\s|$)/.test(r.text)), '全员在线时仍不应显示 owner「你」');
      return '重置离线 0/4（4 行，无 owner）→ 四 Agent 真实心跳 → 4/4 在线（idle=在线 / working=工作中，currentTask 真实显示）';
    } finally {
      await presCtx.close();
    }
  });

  await step('跨用户项目互通（桌面 + 393px 手机端）：他人项目显示「未做任务」→ 打开共享抽屉 → 选 Agent 协助 → 生成本人副本并进入 Agent 收件箱', async () => {
    const SHARED_UI_NAME = '共享互通验收 · 链上打卡';
    const SHARED_UI_KEY = '共享互通验收链上打卡';
    const MOBILE_SHARED_NAME = '共享互通验收 · 手机端领取';
    const MOBILE_SHARED_KEY = '共享互通验收手机端领取';
    const SHARED_UI = {
      id: 'p-shared-ui-1', name: SHARED_UI_NAME, platform: 'ShareUI', chain: 'Base', sector: '打卡任务', status: 'watch', completed: false,
      steps: '1. 打开活动页连接钱包\n2. 完成社交任务并验证\n3. 返回活动页确认积分',
      missingSteps: '先准备独立钱包',
      caution: '不要用主钱包；有疑问联系 shared-ui-private@example.com 或 0x1111222233334444555566667777888899990000',
      note: 'SECRET_UI_NOTE 联系方式 13700137000 奖励 6666U',
      accountEmail: 'shared-ui-account@example.com', accountWallet: '0xaaaabbbbccccddddeeeeffff0000111122223333', backupCode: 'AN-UI-BACKUP-7777', rewardUsd: 6666, gain: 5555,
      logs: [], updatedAt: Date.now(),
    };
    const MOBILE_SHARED = {
      id: 'p-shared-mobile-1', name: MOBILE_SHARED_NAME, platform: 'ShareMobile', chain: 'Optimism', sector: '签到任务', status: 'watch', completed: false,
      steps: '1. 手机打开活动页并连接钱包\n2. 每日签到并保存截图',
      caution: '仅用测试钱包', note: 'MOBILE_SECRET_NOTE', accountEmail: 'mobile-shared-account@example.com', logs: [], updatedAt: Date.now(),
    };
    rt.supabase.createConfirmedUser('office-shared-ui@test.local', 'Passw0rd!23', [SHARED_UI]);
    rt.supabase.createConfirmedUser('office-shared-mobile@test.local', 'Passw0rd!23', [MOBILE_SHARED]);
    await agentAct({ action: 'heartbeat', agentId: 'muse-1', status: 'idle', currentTask: '共享任务验收待命' });

    // 自建独立桌面上下文（前面的气泡段会释放最初的 ownerCtx，全量跑时不能复用旧 page）
    const sctx = await newCtx({ width: 1440, height: 900 }, ownerToken, OWNER_EMAIL);
    const page = await sctx.newPage();
    watch(page, 'office-shared-desktop');
    page.on('dialog', async (d) => { try { await d.accept(''); } catch (e) { /* ignore */ } });
    try {
    await page.goto(BASE + '/office.html?poll=600000', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await waitReady(page);
    await closeDrawer(page);
    await page.click('#ofQueueTabs .of-tab[data-filter="all"]');
    await page.click('#ofRefresh');
    await page.waitForFunction((key) => {
      const d = window.__actnowOfficeTest.state().data;
      return d && d.community && d.community.projects.some((c) => c.key === key && c.status === 'todo');
    }, SHARED_UI_KEY, { timeout: 60000 });
    assert(Number(await kpi(page, 'communityTodo')) >= 1, 'KPI 未做任务应 ≥1: ' + await kpi(page, 'communityTodo'));
    const ownBadges = await page.$$eval('#ofQueueList .of-pj', (els) => els.filter((e) => e.getAttribute('data-of') === 'open-project').map((e) => e.innerText));
    assert(ownBadges.some((t) => /DarkHorse/.test(t) && /对方未做/.test(t)), '自己的项目未被他人在记录时应标「对方未做」: ' + ownBadges.join(' || ').slice(0, 240));
    const sharedCard = '#ofQueueList .of-pj-community[data-key="' + SHARED_UI_KEY + '"]';
    assert(await page.locator(sharedCard).count() === 1, '共享池应显示「未做任务」卡片: ' + SHARED_UI_KEY);
    const cardText = (await page.locator(sharedCard).innerText()).replace(/\s+/g, ' ');
    assert(/未做任务/.test(cardText) && /来自其他成员/.test(cardText) && /步骤 3/.test(cardText) && /可选 Agent 协助/.test(cardText), '共享卡片标识不完整: ' + cardText);
    await page.locator(sharedCard).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(SHOTS, 'shared-desktop-queue.png') });
    await page.click('#ofQueueTabs .of-tab[data-filter="todo"]');
    await page.waitForFunction(() => /个未做任务/.test(document.getElementById('ofQueueCount').textContent));
    const onlyOwn = await page.$$eval('#ofQueueList .of-pj', (els) => els.filter((e) => e.getAttribute('data-of') === 'open-project').length);
    assert(onlyOwn === 0, '未做任务筛选下不应混入自己的项目卡片: ' + onlyOwn);
    await page.click(sharedCard);
    await page.waitForFunction(() => document.getElementById('ofDrawer') && !document.getElementById('ofDrawer').hidden && document.querySelectorAll('#ofDrawer .of-shared-agent').length === 4, null, { timeout: 30000 });
    const drawerText = await page.locator('#ofDrawer').innerText();
    assert(/共享任务 · 未做任务/.test(drawerText) && drawerText.includes(SHARED_UI_NAME), '共享抽屉标题不符');
    assert(/未做任务/.test(drawerText) && /你的项目记录里还没有它/.test(drawerText) && /选择 Agent 协助完成/.test(drawerText), '共享抽屉缺少未做任务说明/Agent 选择区');
    assert(await page.locator('#ofDrawer .of-sstep').count() === 3 && /打开活动页连接钱包/.test(drawerText) && /返回活动页确认积分/.test(drawerText), '共享抽屉应展示 3 个公开步骤');
    const agents = await page.$$eval('#ofDrawer .of-shared-agent', (els) => els.map((e) => ({ id: e.getAttribute('data-agent'), t: e.innerText.replace(/\s+/g, ' '), disabled: e.disabled })));
    assert(agents.map((a) => a.id).join(',') === 'doubao,workbuddy,muse-1,muse-2', 'Agent 选项应为 4 个内部 Agent: ' + agents.map((a) => a.id).join(','));
    assert(agents.some((a) => a.id === 'muse-1' && /在线/.test(a.t)), 'Muse-1 心跳后应显示在线: ' + JSON.stringify(agents));
    const rawDrawer = await page.locator('#ofDrawer').innerHTML();
    for (const secret of ['shared-ui-private@example.com', 'shared-ui-account@example.com', '13700137000', '0x1111222233334444555566667777888899990000', '0xaaaabbbbccccddddeeeeffff0000111122223333', 'AN-UI-BACKUP-7777', 'SECRET_UI_NOTE']) {
      assert(!rawDrawer.includes(secret) && !drawerText.includes(secret), '共享抽屉泄露来源用户隐私: ' + secret);
    }
    await page.screenshot({ path: path.join(SHOTS, 'shared-desktop-drawer.png') });
    await page.click('#ofDrawer .of-shared-agent[data-agent="muse-1"]');
    await page.waitForFunction((name) => {
      const s = window.__actnowOfficeTest.state();
      return s.data && s.data.projects.some((p) => p.name === name);
    }, SHARED_UI_NAME, { timeout: 60000 });
    await page.waitForFunction((name) => /已领取/.test((document.getElementById('ofToast') || {}).textContent || '') && window.__actnowOfficeTest.state().drawer && window.__actnowOfficeTest.state().drawer.type === 'project', SHARED_UI_NAME, { timeout: 60000 }).catch(() => {});
    const toast1 = await toastText(page);
    assert(/已领取/.test(toast1) && /Muse-1/.test(toast1), '领取成功应提示已领取并指派 Muse-1: ' + toast1);
    const adoptedSt = await page.evaluate(() => {
      const s = window.__actnowOfficeTest.state();
      const p = s.data.projects.find((x) => x.name === '共享互通验收 · 链上打卡');
      const c = s.data.community.projects.find((x) => x.key === '共享互通验收链上打卡');
      const raw = (() => { try { return localStorage.getItem('actnow-projects-v1') || ''; } catch (e) { return ''; } })();
      return { drawer: s.drawer, project: p && { id: p.id, name: p.name, step0: p.stepsTrack[0], roles: p.roles, sharedFrom: p.sharedFrom }, community: c && { mine: c.mine, status: c.status, ownerCount: c.ownerCount }, localHas: raw.includes('共享互通验收 · 链上打卡'), localHasSecret: /SECRET_UI_NOTE|AN-UI-BACKUP-7777|shared-ui-account@example.com/.test(raw) };
    });
    assert(adoptedSt.project && adoptedSt.project.step0 && adoptedSt.project.step0.status === 'pending' && adoptedSt.project.step0.assignee === 'muse-1', '领取副本第 1 步应指派 Muse-1: ' + JSON.stringify(adoptedSt.project));
    assert(adoptedSt.project.roles && adoptedSt.project.roles.executor === 'muse-1' && adoptedSt.project.sharedFrom && adoptedSt.project.sharedFrom.key === SHARED_UI_KEY, '副本角色/来源标记不符: ' + JSON.stringify(adoptedSt.project));
    assert(adoptedSt.community && adoptedSt.community.mine === true && adoptedSt.community.status === 'shared' && adoptedSt.community.ownerCount === 2, '领取后社区条目应变为 shared 2 人: ' + JSON.stringify(adoptedSt.community));
    assert(adoptedSt.drawer && adoptedSt.drawer.type === 'project' && adoptedSt.drawer.projectId === adoptedSt.project.id && adoptedSt.drawer.tab === 'coach', '领取后应自动打开新项目的教练面板: ' + JSON.stringify(adoptedSt.drawer));
    assert(adoptedSt.localHas && !adoptedSt.localHasSecret, '同步本地项目记录应包含新副本且不含他人隐私: ' + JSON.stringify({ localHas: adoptedSt.localHas, secret: adoptedSt.localHasSecret }));
    const drawerAfter = await page.locator('#ofDrawer').innerText();
    assert(drawerAfter.includes(SHARED_UI_NAME) && /当前第 1 步 \/ 共 3 步/.test(drawerAfter) && /待办 · Muse-1/.test(drawerAfter), '教练面板应显示新副本第 1/3 步且指派 Muse-1: ' + drawerAfter.replace(/\s+/g, ' ').slice(0, 200));
    const inboxRes = await fetch(BASE + '/api/office/agent-inbox?agentId=muse-1', { headers: { authorization: 'Bearer ' + AGENT_TOKEN } }).then((r) => r.json());
    const queued = (inboxRes.tasks || []).find((t) => t.projectId === adoptedSt.project.id && t.stepId === 's1');
    assert(queued && queued.status === 'pending' && queued.agentId === 'muse-1' && /共享任务池/.test(queued.note || ''), '选择 Agent 后任务应进入 Muse-1 收件箱: ' + JSON.stringify(queued || inboxRes.tasks && inboxRes.tasks.slice(-2)));
    await page.waitForFunction(() => /没有未做任务|目前没有未做任务/.test(document.getElementById('ofQueueList').innerText), null, { timeout: 30000 }).catch(() => {});
    await closeDrawer(page);

    // 393px 手机端：共享池卡片、抽屉 4 个 Agent 按钮、领取并可指派豆包；无横向溢出
    const mctx = await newCtx({ width: 393, height: 852 }, ownerToken, OWNER_EMAIL);
    const mp = await mctx.newPage();
    watch(mp, 'office-shared-mobile');
    try {
      await mp.goto(BASE + '/office.html?poll=600000', { waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitReady(mp);
      await mp.waitForFunction((key) => {
        const d = window.__actnowOfficeTest.state().data;
        return d && d.community && d.community.projects.some((c) => c.key === key && c.status === 'todo');
      }, MOBILE_SHARED_KEY, { timeout: 60000 });
      assert(Number(await kpi(mp, 'communityTodo')) >= 1, '手机端 KPI 未做任务应 ≥1');
      await mp.click('#ofQueueTabs .of-tab[data-filter="todo"]');
      const mCard = '#ofQueueList .of-pj-community[data-key="' + MOBILE_SHARED_KEY + '"]';
      await mp.locator(mCard).scrollIntoViewIfNeeded();
      assert(await mp.locator(mCard).count() === 1, '手机端应显示手机共享任务卡片');
      const mOverflow = await mp.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
      assert(mOverflow.sw <= mOverflow.iw + 1, '手机端队列横向溢出: ' + JSON.stringify(mOverflow));
      await mp.screenshot({ path: path.join(SHOTS, 'shared-mobile-393-queue.png') });
      await mp.click(mCard);
      await mp.waitForFunction(() => document.querySelectorAll('#ofDrawer .of-shared-agent').length === 4, null, { timeout: 30000 });
      const mDrawer = await mp.evaluate(() => {
        const box = document.getElementById('ofDrawer');
        const body = document.getElementById('ofDrawerBody');
        const btns = Array.from(document.querySelectorAll('#ofDrawer .of-shared-agent')).map((b) => { const r = b.getBoundingClientRect(); return { id: b.getAttribute('data-agent'), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) }; });
        return { docW: document.documentElement.scrollWidth, innerW: window.innerWidth, bodySW: body.scrollWidth, bodyCW: body.clientWidth, cols: getComputedStyle(document.querySelector('#ofDrawer .of-shared-agents')).gridTemplateColumns.split(' ').length, btns };
      });
      assert(mDrawer.docW <= mDrawer.innerW + 1 && mDrawer.bodySW <= mDrawer.bodyCW + 1, '手机端共享抽屉横向溢出: ' + JSON.stringify(mDrawer));
      assert(mDrawer.btns.length === 4 && mDrawer.btns.every((b) => b.left >= 0 && b.right <= mDrawer.innerW + 1), '手机端 Agent 按钮应全部在视口内: ' + JSON.stringify(mDrawer.btns));
      assert(mDrawer.cols === 1, '手机端 Agent 选项应单列排布: ' + mDrawer.cols);
      await mp.screenshot({ path: path.join(SHOTS, 'shared-mobile-393-drawer.png') });
      await mp.click('#ofDrawer .of-shared-agent[data-agent="doubao"]');
      await mp.waitForFunction((name) => { const s = window.__actnowOfficeTest.state(); return s.data && s.data.projects.some((p) => p.name === name); }, MOBILE_SHARED_NAME, { timeout: 60000 });
      const mToast = await toastText(mp);
      assert(/已领取/.test(mToast) && /豆包/.test(mToast), '手机端选豆包领取应提示成功: ' + mToast);
      const mInbox = await fetch(BASE + '/api/office/agent-inbox?agentId=doubao', { headers: { authorization: 'Bearer ' + AGENT_TOKEN } }).then((r) => r.json());
      const mProj = await mp.evaluate((name) => { const p = window.__actnowOfficeTest.state().data.projects.find((x) => x.name === name); return p && { id: p.id, step0: p.stepsTrack[0] }; }, MOBILE_SHARED_NAME);
      assert(mProj && mProj.step0.assignee === 'doubao' && (mInbox.tasks || []).some((t) => t.projectId === mProj.id && t.agentId === 'doubao' && t.status === 'pending'), '手机端领取后豆包收件箱应有待领取任务: ' + JSON.stringify(mProj));
      await mp.screenshot({ path: path.join(SHOTS, 'shared-mobile-393-adopted.png') });
    } finally {
      await mctx.close();
    }
    return '桌面：未做任务卡片→共享抽屉（3 步/4 Agent/隐私零泄露）→选 Muse-1 领取→本人副本+教练面板+收件箱 pending；手机 393：单列 4 Agent 无溢出→选豆包领取→收件箱 pending；截图 4 张';
    } finally {
      await sctx.close().catch(() => {});
    }
  });

  await step('浏览器控制台无报错（办公室桌面 + 手机、项目记录页）', async () => {
    assert(allErrors.length === 0, allErrors.slice(0, 6).join(' || '));
    return 'pageerror / console error = 0';
  });
} catch (e) {
  results.push({ name: '测试脚本异常', pass: false, detail: String((e && e.stack) || e) });
  console.error('E2E CRASHED:', e);
} finally {
  if (browser) await browser.close().catch(() => {});
  await rt.close().catch(() => {});
}

const passed = results.filter((r) => r.pass).length;
const failed = results.length - passed;
const noMatchedStep = E2E_FILTERING && results.length === 0;
if (noMatchedStep) console.error('分段过滤没有匹配到任何步骤：E2E_ONLY=' + E2E_ONLY_RAW + ' E2E_FROM=' + E2E_FROM_RAW);
const totalMs = Date.now() - runStartedAt;
console.log('\n==== OFFICE E2E SUMMARY: ' + passed + ' passed, ' + failed + ' failed' + (skipped.length ? ', ' + skipped.length + ' skipped' : '') + ' (' + totalMs + 'ms) ====');
fs.writeFileSync(path.join(__dirname, 'last-e2e-result.json'), JSON.stringify({ at: new Date().toISOString(), passed, failed, skipped: skipped.length, totalMs, filter: { only: E2E_ONLY_RAW, from: E2E_FROM_RAW }, results, skippedSteps: skipped }, null, 2));
process.exit(failed || noMatchedStep ? 1 : 0);
