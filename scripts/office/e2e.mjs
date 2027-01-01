// AI 协作办公室 · 端到端验收（真实 Pages Functions + PGlite Postgres + 模型桩 + 无头 Chrome）
// 运行：node scripts/office/e2e.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startRuntime } from '../handoff/runtime.mjs';
import { DARKHORSE, ACTIVE_PROJECT, BUBBLE_PROJECT } from './fixtures.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../..');
const SHOTS = path.join(REPO, 'docs', 'office-test');
fs.mkdirSync(SHOTS, { recursive: true });

const OWNER_EMAIL = 'office-e2e@test.local';
const OWNER_PASSWORD = 'Passw0rd!23';
const AGENT_TOKEN = 'local-agent-task-token';

const results = [];
function log(...a) { console.log(...a); }
async function step(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, pass: true, detail: detail || '' });
    log('PASS | ' + name + (detail ? ' | ' + detail : ''));
    return true;
  } catch (e) {
    const msg = String((e && e.message) || e).split('\n')[0].slice(0, 300);
    results.push({ name, pass: false, detail: msg });
    log('FAIL | ' + name + ' | ' + msg);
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

  browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--disable-gpu', '--no-sandbox', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  const allErrors = [];
  async function newCtx(viewport, token, email) {
    const ctx = await browser.newContext({ viewport: viewport || { width: 1440, height: 900 }, serviceWorkers: 'block' });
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
    await page.waitForFunction(() => window.__actnowOfficeTest && window.__actnowOfficeTest.state().data, null, { timeout: 25000 });
    await page.waitForFunction(() => window.Office3D && (window.Office3D.ready || window.Office3D.failed), null, { timeout: 20000 }).catch(() => {});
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
  await page.goto(BASE + '/office.html', { waitUntil: 'load', timeout: 45000 });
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

  await step('Agent 在岗：5 个注册 Agent，无心跳全部标离线；真实心跳后 Muse-1 变在线/工作中', async () => {
    let agents = await page.$$eval('#ofTeamList .of-agent', (els) => els.map((e) => ({ text: e.innerText.replace(/\s+/g, ' '), cls: e.className })));
    assert(agents.length === 5, '应有 5 个注册 Agent: ' + agents.length);
    assert(agents.every((a) => /离线/.test(a.text) && !/online/.test(a.cls)), '无心跳时应全部离线: ' + JSON.stringify(agents.map((a) => a.text)));
    const hb = await heartbeat('muse-1', 'working', '排查每日领取提醒');
    assert(hb.status === 200 && hb.j.ok, '心跳失败: ' + JSON.stringify(hb.j));
    await page.click('#ofRefresh');
    await page.waitForFunction(() => /在线/.test(document.getElementById('ofTeamOnline').textContent) && /1 \/ 5 在线/.test(document.getElementById('ofTeamOnline').textContent), null, { timeout: 10000 });
    agents = await page.$$eval('#ofTeamList .of-agent', (els) => els.map((e) => ({ text: e.innerText.replace(/\s+/g, ' '), cls: e.className })));
    const m1 = agents.find((a) => /Muse-1/.test(a.text));
    assert(m1 && /online/.test(m1.cls) && /工作中/.test(m1.text) && /排查每日领取提醒/.test(m1.text), 'Muse-1 心跳后应在线/工作中: ' + JSON.stringify(m1));
    const m2 = agents.find((a) => /Muse-2/.test(a.text));
    assert(m2 && /离线/.test(m2.text) && !/online/.test(m2.cls), 'Muse-2 未心跳仍应离线');
    await page.screenshot({ path: path.join(SHOTS, '02-office-agent-online.png') });
    return '5 个 Agent 初始全离线 → 心跳后 Muse-1 在线（工作中）· 1/5 在线';
  });

  await step('黑马作战桌：真实记录字段 + 4 类角色 + 7 步 + 收益「不可估值」+ 周期领取提醒', async () => {
    await page.click('#ofQueueList .of-pj:has-text("DarkHorse")');
    await page.waitForSelector('#ofDrawer:not([hidden]) .of-roles', { timeout: 10000 });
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
    await page.waitForFunction(() => /已保存分派/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 10000 });
    const saved = storedProject(DARKHORSE.id);
    assert(saved.roles.director === 'workbuddy', '记录里 director 应为 workbuddy，实际 ' + saved.roles.director);
    assert(saved.roleMeta.director.assignedBy === 'owner' && !!saved.roleMeta.director.assignedAt, '缺少指派时间/操作人');
    assert(saved.roles.coach === 'doubao' && saved.roles.estimator === 'workbuddy' && saved.roles.executor === 'muse-1', '其它角色不应被改动');
    return 'director→WorkBuddy；roleMeta.assignedBy=owner；其余角色不变';
  });

  await step('教练面板：显示 7 步流程与当前步骤；「卡住了」→ 状态 blocked → 指派 Muse-1 → 进度日志真实入库 → 顶部紧急提醒 + KPI 阻塞', async () => {
    await page.click('#ofDrawer .of-dtab:has-text("教练")');
    await page.waitForSelector('#ofDrawer .of-coach-card', { timeout: 10000 });
    const body = await page.evaluate(() => document.getElementById('ofDrawer').innerText);
    assert(/全部 7 步已走完/.test(body), '已完成项目应提示全部 7 步已走完');
    assert(/豆包 · 任务教练/.test(body), '教练应为豆包');
    const chips = await page.$$eval('#ofDrawer .of-stepchip', (els) => els.length);
    assert(chips === 7, '应显示 7 个步骤 chip，实际 ' + chips);
    await page.click('#ofDrawer .of-stepchip[data-step="s7"]');
    await page.fill('#ofCoachText', '每日领取总是忘记，想要自动提醒');
    await page.click('#ofDrawer [data-of="coach"][data-op="stuck"]');
    await page.waitForFunction(() => /已记录卡住/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 12000 });
    await page.waitForFunction(() => /Muse-1/.test(document.getElementById('ofEvents').textContent) && /卡在/.test(document.getElementById('ofEvents').textContent), null, { timeout: 10000 }).catch(() => {});
    // 页面状态
    const drawer = await page.evaluate(() => document.getElementById('ofDrawer').innerText);
    assert(/卡住 · Muse-1/.test(drawer), '步骤状态应显示 卡住 · Muse-1');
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
    await page.waitForSelector('#ofDrawer .of-roles', { timeout: 10000 });
    await page.click('#ofDrawer .of-dtab:has-text("教练")');
    await page.waitForSelector('#ofDrawer .of-coach-card', { timeout: 10000 });
    assert(/当前第 1 步 \/ 共 3 步/.test(await page.evaluate(() => document.getElementById('ofDrawer').innerText)), '测试网项目当前应是第 1 步 / 共 3 步');
    // 1) 无证据「我做完了」（不填说明，验证默认文案「用户自报完成，待补证据」）
    await page.fill('#ofCoachText', '');
    await page.fill('#ofCoachEvidence', '');
    await page.click('#ofDrawer [data-of="coach"][data-op="done"]');
    await page.waitForFunction(() => /用户自报完成，待补证据/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 12000 });
    await page.waitForFunction(() => /自报完成 · 待补证据/.test(document.getElementById('ofDrawer').innerText), null, { timeout: 10000 });
    let saved = storedProject(ACTIVE_PROJECT.id);
    assert(saved.stepsTrack[0].status === 'self_reported', '无证据应为 self_reported: ' + saved.stepsTrack[0].status);
    assert(/待补证据/.test(saved.progressLogs[saved.progressLogs.length - 1].text), '日志应说明待补证据');
    // 2) 非法证据链接被拒
    await page.fill('#ofCoachEvidence', 'javascript:alert(1)');
    await page.click('#ofDrawer [data-of="coach"][data-op="done"]');
    await page.waitForFunction(() => /http:\/\/ 或 https:\/\//.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 8000 });
    // 3) 带证据「我做完了」→ 待核验
    await page.fill('#ofCoachEvidence', 'https://example.com/proof/s1.png');
    await page.fill('#ofCoachText', '水龙头领取成功截图');
    await page.click('#ofDrawer [data-of="coach"][data-op="done"]');
    await page.waitForFunction(() => /完成并附证据，待核验/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 12000 });
    await page.waitForFunction(() => /待核验/.test(document.getElementById('ofDrawer').innerText), null, { timeout: 10000 });
    saved = storedProject(ACTIVE_PROJECT.id);
    assert(saved.stepsTrack[0].status === 'verify_pending' && saved.stepsTrack[0].evidenceUrl === 'https://example.com/proof/s1.png', '带证据应为 verify_pending 并记录链接');
    // 4) 核验通过 → 已完成 + 推进到 s2
    await page.click('#ofDrawer [data-of="coach"][data-op="verify"]');
    await page.waitForFunction(() => /核验通过，已推进/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 12000 });
    await page.waitForFunction(() => /当前第 2 步 \/ 共 3 步/.test(document.getElementById('ofDrawer').innerText), null, { timeout: 10000 });
    saved = storedProject(ACTIVE_PROJECT.id);
    assert(saved.stepsTrack[0].status === 'done' && saved.stepsTrack[0].verifiedBy === 'owner' && !!saved.stepsTrack[0].completedAt, '核验通过后应 done + verifiedBy=owner');
    assert(saved.currentStepId === 's2', '当前步骤应推进到 s2: ' + saved.currentStepId);
    // 5) 让 Muse 代做 → blocked + assignee muse-1
    await page.click('#ofDrawer [data-of="coach"][data-op="assign_muse"]');
    await page.waitForFunction(() => /已指派 Muse-1 代做/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 12000 });
    await page.waitForFunction(() => /卡住 · Muse-1/.test(document.getElementById('ofDrawer').innerText), null, { timeout: 10000 });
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
    await page.waitForFunction(() => document.querySelector('.of-kpi[data-key="pendingOwner"] b').textContent.trim() === '1', null, { timeout: 10000 });
    const ev = await page.evaluate(() => document.getElementById('ofEvents').innerText);
    assert(/羊毛同事提问待你确认/.test(ev), '顶部应出现待确认提醒: ' + ev);
    assert(/待你确认 1 个问题/.test(await page.textContent('#ofVisitorStrip')), '3D 舞台应显示待确认提示');
    await page.click('.of-kpi[data-key="pendingOwner"]');
    await page.waitForSelector('#ofDrawer .of-q[data-qid]', { timeout: 10000 });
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
    await page.waitForFunction(() => /已回复/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 12000 });
    await page.waitForFunction(() => document.querySelector('.of-kpi[data-key="pendingOwner"] b').textContent.trim() === '0', null, { timeout: 10000 });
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
    await page.waitForFunction(() => document.querySelector('.of-kpi[data-key="pendingFeedback"] b').textContent.trim() === '1', null, { timeout: 10000 });
    await page.click('.of-kpi[data-key="pendingFeedback"]');
    await page.waitForSelector('#ofDrawer .of-fb[data-fbid]', { timeout: 10000 });
    const drawerText = await page.evaluate(() => document.getElementById('ofDrawer').innerText);
    assert(/设手机闹钟/.test(drawerText) && /通过并生成新版本/.test(drawerText), '会客区应显示待审核反馈');
    await page.fill('#ofDrawer .of-fb input[data-of="draft"]', '已核实，确实如此');
    await page.click('#ofDrawer .of-fb [data-of="approve"]');
    await page.waitForFunction(() => /生成新版本 v2/.test((document.getElementById('ofToast') || {}).textContent || ''), null, { timeout: 15000 });
    await page.waitForFunction(() => document.querySelector('.of-kpi[data-key="pendingFeedback"] b').textContent.trim() === '0', null, { timeout: 10000 });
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
    await page.waitForFunction(() => { const d = document.getElementById('ofDrawer'); return d && !d.hidden && /已撤销/.test(d.innerText); }, null, { timeout: 10000 });
    const txt = await page.evaluate(() => document.getElementById('ofDrawer').innerText);
    assert(/已撤销/.test(txt), '会客区应显示交接空间已撤销');
    return '公开/聊天接口均 410 revoked；会客区显示「已撤销」';
  });

  /* ================================================================ 3. 项目记录页（P1 验收 + 回归） */
  const idx = await ownerCtx.newPage();
  watch(idx, 'index');
  idx.on('dialog', async (d) => { try { await d.accept(''); } catch (e) { /* ignore */ } });
  await idx.goto(BASE + '/index.html#projects', { waitUntil: 'load', timeout: 45000 });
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
    await idx.waitForSelector('#hoRoot [data-ho="close"]', { timeout: 15000 });
    await idx.click('#hoRoot [data-ho="close"]');
    await idx.waitForTimeout(300);
    await idx.screenshot({ path: path.join(SHOTS, '09-projects-upgraded.png'), fullPage: false });
    return '角色/收益不可估值/权益分类/周期提醒/步骤状态/协作日志齐全；「交给羊毛同事」按钮仍打开交接室';
  });

  await step('回归：原有项目记录功能正常（统计、筛选、新增表单、导出按钮、云同步状态）', async () => {
    const stats = await idx.$$eval('.pj-stat', (els) => els.length);
    assert(stats >= 3, '统计卡异常: ' + stats);
    await idx.fill('#pjSearch', 'DarkHorse');
    await idx.waitForFunction(() => document.querySelectorAll('#pjList .pj-card').length === 1, null, { timeout: 5000 });
    await idx.fill('#pjSearch', '');
    await idx.waitForFunction(() => document.querySelectorAll('#pjList .pj-card').length === 2, null, { timeout: 5000 });
    await idx.click('#pjAddBtn');
    await idx.waitForSelector('#pjModal:not([hidden])', { timeout: 5000 }).catch(() => {});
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
  await mob.goto(BASE + '/office.html', { waitUntil: 'load', timeout: 45000 });
  await waitReady(mob);

  await step('393px 手机端办公室：全景 / 作战桌 / 教练 / 会客区 均无横向滚动', async () => {
    const sw = () => mob.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
    let w = await sw();
    assert(w <= 393, '手机端办公室总览出现横向滚动: scrollWidth=' + w);
    await mob.screenshot({ path: path.join(SHOTS, '10-mobile-office.png') });
    await mob.evaluate(() => window.__actnowOfficeTest.openProject('p-darkhorse', 'desk'));
    await mob.waitForSelector('#ofDrawer:not([hidden]) .of-roles', { timeout: 8000 });
    w = await sw(); assert(w <= 393, '手机端作战桌出现横向滚动: ' + w);
    await mob.screenshot({ path: path.join(SHOTS, '11-mobile-desk.png') });
    await mob.click('#ofDrawer .of-dtab:has-text("教练")');
    await mob.waitForSelector('#ofDrawer .of-coach-card', { timeout: 8000 });
    w = await sw(); assert(w <= 393, '手机端教练面板出现横向滚动: ' + w);
    const dbw = await mob.evaluate(() => { const b = document.getElementById('ofDrawer'); return b.scrollWidth - b.clientWidth; });
    assert(dbw <= 2, '手机端抽屉内部横向溢出: ' + dbw);
    await mob.screenshot({ path: path.join(SHOTS, '12-mobile-coach.png') });
    await mob.click('#ofDrawer [data-of="close-drawer"]');
    await mob.evaluate(() => window.__actnowOfficeTest.openVisitors('questions'));
    await mob.waitForSelector('#ofDrawer:not([hidden]) .of-drawer-body', { timeout: 8000 });
    w = await sw(); assert(w <= 393, '手机端会客区出现横向滚动: ' + w);
    const dbw2 = await mob.evaluate(() => { const b = document.getElementById('ofDrawer'); return b.scrollWidth - b.clientWidth; });
    assert(dbw2 <= 2, '手机端会客区抽屉内部横向溢出: ' + dbw2);
    await mob.screenshot({ path: path.join(SHOTS, '13-mobile-visitors.png') });
    return '393×852：总览/作战桌/教练/会客区 scrollWidth=393，抽屉内部无横向溢出';
  });

  /* ================================================================ 5. Agent 气泡 + 豆包逐步引导 + 真实 Agent 消息 */
  const BUBBLE_SHOTS = path.join(REPO, 'docs', 'office-bubble-test');
  fs.mkdirSync(BUBBLE_SHOTS, { recursive: true });
  const BUBBLE_EMAIL = 'office-bubble@test.local';
  rt.supabase.createConfirmedUser(BUBBLE_EMAIL, OWNER_PASSWORD, [BUBBLE_PROJECT]);
  const bubbleToken = rt.supabase.signIn(BUBBLE_EMAIL, OWNER_PASSWORD).access_token;
  function storedBubbleProject() {
    const u = rt.supabase.getUserByEmail(BUBBLE_EMAIL);
    return ((u.user_metadata && u.user_metadata.actnow_projects) || []).find((p) => p && p.id === BUBBLE_PROJECT.id) || null;
  }
  const bubbleCtx = await newCtx({ width: 1440, height: 900 }, bubbleToken, BUBBLE_EMAIL);
  const bpage = await bubbleCtx.newPage();
  watch(bpage, 'office-bubble');
  bpage.on('dialog', async (d) => { try { await d.accept(''); } catch (e) { /* ignore */ } });
  await bpage.goto(BASE + '/office.html', { waitUntil: 'load', timeout: 45000 });
  await waitReady(bpage);

  await step('气泡：4 个内部 Agent 气泡出现且欢迎语各不相同；豆包精确包含默认欢迎语；锚定在舞台内', async () => {
    await bpage.waitForSelector('#ofBubbles .of-bubble[data-agent="doubao"]', { timeout: 10000 });
    await bpage.waitForTimeout(350);
    const info = await bpage.$$eval('#ofBubbles .of-bubble', (els) => els.map((e) => ({
      agent: e.getAttribute('data-agent'), state: e.getAttribute('data-state'),
      cls: e.className,
      text: e.querySelector('.of-bubble-text').textContent.trim(),
      name: e.querySelector('.of-bubble-name').textContent.trim(),
      role: e.querySelector('.of-bubble-role').textContent.trim(),
      status: e.querySelector('.of-bubble-status').textContent.trim(),
      hasImg: !!e.querySelector('img.of-bubble-avatar') && /\/assets\/office\/agents\//.test(e.querySelector('img.of-bubble-avatar').getAttribute('src')),
      hasHead: !!e.querySelector('.of-bubble-head'),
      hasTail: !!e.querySelector('.of-bubble-tail'),
      hasActions: !!e.querySelector('.of-bubble-actions'),
      hasStep: !!e.querySelector('.of-bubble-step'),
      assistOf: (e.querySelector('.of-bubble-actions button') || {}).getAttribute ? e.querySelector('.of-bubble-actions button').getAttribute('data-of') : '',
      assistAgent: (e.querySelector('.of-bubble-actions button') || {}).getAttribute ? e.querySelector('.of-bubble-actions button').getAttribute('data-agent') : '',
      assistCls: (e.querySelector('.of-bubble-actions button') || {}).className || '',
      assistText: ((e.querySelector('.of-bubble-actions button') || {}).textContent || '').trim(),
    })));
    assert(info.length === 4, '应有 4 个气泡: ' + info.length);
    assert(info.map((x) => x.agent).join(',') === 'doubao,workbuddy,muse-1,muse-2', '气泡 agent 不符: ' + info.map((x) => x.agent).join(','));
    assert(info.every((x) => x.state === 'welcome' && !x.hasStep), '默认应为 welcome 且不含 .of-bubble-step: ' + JSON.stringify(info.map((x) => [x.agent, x.state, x.hasStep])));
    assert(new Set(info.map((x) => x.text)).size === 4, '4 个欢迎语应各不相同');
    const doubao = info.find((x) => x.agent === 'doubao');
    assert(doubao.text.includes('我是豆包教练，我可以协助你完成任务。'), '豆包欢迎语不符: ' + doubao.text);
    assert(doubao.cls.includes('of-bubble--doubao') && doubao.name === '豆包' && /总控/.test(doubao.role) && /教练/.test(doubao.role), '豆包 class/名称/角色不符: ' + JSON.stringify(doubao));
    assert(/离线/.test(doubao.status), '豆包无心跳时必须标离线: ' + doubao.status);
    assert(info.every((x) => x.hasImg && x.hasHead && x.hasTail && x.hasActions && x.assistOf === 'bubble-assist' && x.assistAgent === x.agent && x.assistCls.includes('of-bubble-btn--primary') && x.assistText === '我需要协助'), '气泡固定 DOM/按钮结构不符: ' + JSON.stringify(info.map((x) => [x.agent, x.assistOf, x.assistAgent, x.assistCls, x.assistText])));
    const geo = await bpage.evaluate(() => {
      const stage = document.querySelector('.of-stage').getBoundingClientRect();
      const bl = Array.from(document.querySelectorAll('#ofBubbles .of-bubble')).map((e) => { const r = e.getBoundingClientRect(); return { a: e.getAttribute('data-agent'), l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, tf: e.style.transform }; });
      return { stage: { l: stage.left, t: stage.top, r: stage.right, b: stage.bottom }, bl, anchors: window.Office3D.getAgentAnchors() };
    });
    assert(Object.keys(geo.anchors).length === 4 && Object.values(geo.anchors).every((a) => a.visible && isFinite(a.x) && isFinite(a.y)), '锚点应返回 4 个可见坐标: ' + JSON.stringify(geo.anchors));
    for (const b of geo.bl) {
      assert(b.w > 0 && b.h > 0 && /translate3d\(/.test(b.tf), '气泡不可见或未用 translate3d 定位: ' + JSON.stringify(b));
      assert(b.l >= geo.stage.l - 1.5 && b.r <= geo.stage.r + 1.5 && b.t >= geo.stage.t - 1.5 && b.b <= geo.stage.b + 1.5, '气泡超出舞台: ' + JSON.stringify(b) + ' stage=' + JSON.stringify(geo.stage));
    }
    await bpage.screenshot({ path: path.join(BUBBLE_SHOTS, '01-office-bubbles.png') });
    return '4 个气泡（doubao/workbuddy/muse-1/muse-2）welcome 各不相同；豆包欢迎语精确；DOM 结构固定；全部 translate3d 锚定在舞台内';
  });

  await step('豆包「我需要协助」：进入 guiding，一次只教当前第 1 步（项目名 · 第 1/3 步 / 做什么 / 证据提示 / 按钮 / 证据输入框）', async () => {
    await bpage.click('#ofBubbles .of-bubble[data-agent="doubao"] [data-of="bubble-assist"]');
    await bpage.waitForFunction(() => { const b = document.querySelector('.of-bubble[data-agent="doubao"]'); return b && b.getAttribute('data-state') === 'guiding'; }, null, { timeout: 8000 });
    const b = await bpage.evaluate(() => {
      const e = document.querySelector('.of-bubble[data-agent="doubao"]');
      const q = (sel) => e.querySelector(sel);
      return {
        text: q('.of-bubble-text').textContent.trim(),
        detail: q('.of-bubble-detail') ? q('.of-bubble-detail').textContent : '',
        badge: q('.of-bubble-step .of-bubble-badge') ? q('.of-bubble-step .of-bubble-badge').textContent : '',
        stepTitle: q('.of-bubble-step strong') ? q('.of-bubble-step strong').textContent : '',
        prog: q('.of-bubble-progress i') ? q('.of-bubble-progress i').style.width : '',
        hasEvidenceInput: !!q('input.of-bubble-evidence'),
        placeholder: q('input.of-bubble-evidence') ? q('input.of-bubble-evidence').getAttribute('placeholder') : '',
        buttons: Array.from(e.querySelectorAll('.of-bubble-actions button')).map((x) => x.textContent.trim()),
      };
    });
    assert(/气泡引导测试项目/.test(b.text) && /第 1\/3 步/.test(b.text), '应显示 项目名 · 第 1/3 步: ' + b.text);
    assert(b.badge === '第 1/3 步' && b.stepTitle === '打开官网并连接钱包', '步骤块不符: ' + JSON.stringify(b));
    assert(b.prog && parseInt(b.prog, 10) > 0 && parseInt(b.prog, 10) <= 100, '进度条应显示: ' + b.prog);
    assert(/做什么：打开官网并连接钱包/.test(b.detail), '缺少「做什么」: ' + b.detail);
    assert(/需要交什么证据：/.test(b.detail), '缺少「需要交什么证据」: ' + b.detail);
    assert(b.hasEvidenceInput && /证据链接/.test(b.placeholder), '缺少证据输入框');
    for (const t of ['我做完了', '卡住了', '打开完整面板']) assert(b.buttons.includes(t), '缺少按钮 ' + t + ': ' + b.buttons);
    assert(!b.buttons.includes('核验通过'), '初始不应出现核验通过');
    await bpage.screenshot({ path: path.join(BUBBLE_SHOTS, '02-doubao-guiding-step1.png') });
    return 'guiding 第 1/3 步「打开官网并连接钱包」；progress ' + b.prog + '；按钮 ' + b.buttons.join('/');
  });

  await step('气泡里点「我做完了」（无证据）→ 真实步骤 self_reported + progressLogs；气泡提示待补证据并出现「核验通过」', async () => {
    await bpage.click('.of-bubble[data-agent="doubao"] [data-act="done"]');
    await bpage.waitForFunction(() => /待补证据/.test((document.querySelector('.of-bubble[data-agent="doubao"] .of-bubble-feedback') || {}).textContent || ''), null, { timeout: 12000 });
    const saved = storedBubbleProject();
    assert(saved.stepsTrack[0].status === 'self_reported', '步骤应为 self_reported: ' + saved.stepsTrack[0].status);
    assert(saved.progressLogs.length === 1 && /待补证据/.test(saved.progressLogs[0].text), 'progressLogs 未写入: ' + JSON.stringify(saved.progressLogs));
    const b = await bpage.evaluate(() => {
      const e = document.querySelector('.of-bubble[data-agent="doubao"]');
      return { feedback: e.querySelector('.of-bubble-feedback').textContent, detail: e.querySelector('.of-bubble-detail').textContent, buttons: Array.from(e.querySelectorAll('.of-bubble-actions button')).map((x) => x.textContent.trim()), state: e.getAttribute('data-state') };
    });
    assert(/已记为自报完成待补证据/.test(b.feedback), '气泡提示不符: ' + b.feedback);
    assert(/当前步骤状态：自报完成 · 待补证据/.test(b.detail), '应展示真实状态: ' + b.detail);
    assert(b.buttons.includes('核验通过') && b.buttons.includes('我做完了') && b.buttons.includes('卡住了'), '按钮不符: ' + b.buttons);
    assert(b.state === 'guiding', '应保持 guiding: ' + b.state);
    await bpage.screenshot({ path: path.join(BUBBLE_SHOTS, '03-done-noproof.png') });
    return 's1=self_reported；progressLogs+1（待补证据）；气泡出现「核验通过」';
  });

  await step('气泡里非法证据链接被拒；填 https 证据点「我做完了」→ verify_pending 并记录 evidenceUrl', async () => {
    await bpage.fill('.of-bubble-evidence', 'javascript:alert(1)');
    await bpage.click('.of-bubble[data-agent="doubao"] [data-act="done"]');
    await bpage.waitForFunction(() => /http:\/\/ 或 https:\/\//.test((document.querySelector('.of-bubble[data-agent="doubao"] .of-bubble-feedback') || {}).textContent || ''), null, { timeout: 5000 });
    assert(storedBubbleProject().stepsTrack[0].status === 'self_reported', '非法链接不应改变步骤状态');
    await bpage.fill('.of-bubble-evidence', 'https://example.com/proof/bubble-s1.png');
    await bpage.click('.of-bubble[data-agent="doubao"] [data-act="done"]');
    await bpage.waitForFunction(() => /待你核验/.test((document.querySelector('.of-bubble[data-agent="doubao"] .of-bubble-feedback') || {}).textContent || ''), null, { timeout: 12000 });
    const saved = storedBubbleProject();
    assert(saved.stepsTrack[0].status === 'verify_pending' && saved.stepsTrack[0].evidenceUrl === 'https://example.com/proof/bubble-s1.png', '应为 verify_pending 并记录证据: ' + JSON.stringify(saved.stepsTrack[0]));
    assert(saved.progressLogs.length === 2, '应再写入 1 条进度日志: ' + saved.progressLogs.length);
    assert(await bpage.getAttribute('.of-bubble[data-agent="doubao"]', 'data-state') === 'guiding', '应保持 guiding');
    await bpage.screenshot({ path: path.join(BUBBLE_SHOTS, '04-verify-pending.png') });
    return '非法 javascript: 链接被拒；verify_pending + evidenceUrl 写回；日志 2 条';
  });

  await step('气泡里点「核验通过」→ 步骤 done、自动推进第 2 步（标题/说明/证据要求更新、写 verify 日志）；刷新后状态仍在', async () => {
    await bpage.click('.of-bubble[data-agent="doubao"] [data-act="verify"]');
    await bpage.waitForFunction(() => { const b = document.querySelector('.of-bubble[data-agent="doubao"]'); return b && /第 2\/3 步/.test((b.querySelector('.of-bubble-text') || {}).textContent || ''); }, null, { timeout: 12000 });
    let saved = storedBubbleProject();
    assert(saved.stepsTrack[0].status === 'done' && saved.stepsTrack[0].verifiedBy === 'owner' && !!saved.stepsTrack[0].completedAt, '步骤 1 应 done + verifiedBy=owner: ' + JSON.stringify(saved.stepsTrack[0]));
    assert(saved.currentStepId === 's2', 'currentStepId 应推进到 s2: ' + saved.currentStepId);
    assert(saved.progressLogs.length === 3 && saved.progressLogs[2].kind === 'verify', '应写入 verify 日志: ' + JSON.stringify(saved.progressLogs.map((l) => l.kind)));
    const b2 = await bpage.evaluate(() => { const e = document.querySelector('.of-bubble[data-agent="doubao"]'); return { text: e.querySelector('.of-bubble-text').textContent, title: e.querySelector('.of-bubble-step strong').textContent, detail: e.querySelector('.of-bubble-detail').textContent, badge: e.querySelector('.of-bubble-badge').textContent, prog: e.querySelector('.of-bubble-progress i').style.width, feedback: (e.querySelector('.of-bubble-feedback') || {}).textContent || '' }; });
    assert(/第 2\/3 步/.test(b2.text) && b2.badge === '第 2/3 步' && b2.title === '完成一次签到并截图', '应推进到第 2 步: ' + JSON.stringify(b2));
    assert(/做什么：完成一次签到并截图/.test(b2.detail) && /需要交什么证据：需要（填 http\/https 链接/.test(b2.detail), '第 2 步说明/证据要求不符: ' + b2.detail);
    assert(/已进入下一步/.test(b2.feedback), '应提示已进入下一步: ' + b2.feedback);
    await bpage.screenshot({ path: path.join(BUBBLE_SHOTS, '05-verify-next-step.png') });
    // 刷新页面：本地交互态清空，但真实步骤状态在服务端；重新点我需要协助应回到第 2 步
    await bpage.reload({ waitUntil: 'load', timeout: 45000 });
    await waitReady(bpage);
    await bpage.click('.of-bubble[data-agent="doubao"] [data-of="bubble-assist"]');
    await bpage.waitForFunction(() => { const b = document.querySelector('.of-bubble[data-agent="doubao"]'); return b && b.getAttribute('data-state') === 'guiding' && /第 2\/3 步/.test(b.textContent); }, null, { timeout: 8000 });
    const b3 = await bpage.evaluate(() => document.querySelector('.of-bubble[data-agent="doubao"]').textContent.replace(/\s+/g, ' '));
    assert(/完成一次签到并截图/.test(b3) && /需要交什么证据：需要（填 http\/https 链接/.test(b3), '刷新后应仍是第 2 步: ' + b3.slice(0, 240));
    saved = storedBubbleProject();
    assert(saved.stepsTrack[0].status === 'done' && saved.stepsTrack[1].status === 'pending', '刷新后服务端状态应保持');
    return 'verify→done；自动推进第 2/3 步（需交证据，progress ' + b2.prog + '）；刷新重进仍为第 2 步';
  });

  await step('气泡里点「卡住了」→ 步骤 blocked + 指派 Muse-1 + 阻塞事件；Muse-1 气泡显示「收到指派」但未假称完成', async () => {
    await bpage.click('.of-bubble[data-agent="doubao"] [data-act="stuck"]');
    await bpage.waitForFunction(() => { const b = document.querySelector('.of-bubble[data-agent="doubao"]'); return b && b.getAttribute('data-state') === 'blocked' && /已指派 Muse-1/.test(b.textContent); }, null, { timeout: 12000 });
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
    assert(/卡住 · 已指派 Muse-1/.test(d.detail), '步骤状态应显示卡住/指派: ' + d.detail);
    assert(d.kpiBlocked === '1' && /卡在|阻塞/.test(d.events), '应生成阻塞事件与 KPI: kpi=' + d.kpiBlocked + ' events=' + d.events);
    await bpage.waitForFunction(() => { const b = document.querySelector('.of-bubble[data-agent="muse-1"]'); return b && /收到指派/.test(b.textContent) && /尚未完成排查/.test(b.textContent); }, null, { timeout: 8000 });
    const m1 = await bpage.evaluate(() => {
      const e = document.querySelector('.of-bubble[data-agent="muse-1"]');
      const ag = window.__actnowOfficeTest.state().data.agents.find((a) => a.id === 'muse-1');
      return { text: e.querySelector('.of-bubble-text').textContent, state: e.getAttribute('data-state'), status: e.querySelector('.of-bubble-status').textContent, online: ag.online };
    });
    assert(/第 2 步「完成一次签到并截图」/.test(m1.text) && /已指派给 Muse-1/.test(m1.text) && /在气泡里点了卡住了/.test(m1.text), 'Muse-1 消息应基于真实进度日志: ' + m1.text);
    assert(!/已完成排查|已修复|已解决/.test(m1.text), 'Muse-1 不应假称已完成排查: ' + m1.text);
    assert(m1.state === 'message', 'Muse-1 指派消息应为 message: ' + m1.state);
    assert(m1.online ? /在线/.test(m1.status) : /离线/.test(m1.status), 'Muse-1 状态标必须与真实心跳一致: ' + JSON.stringify(m1));
    await bpage.screenshot({ path: path.join(BUBBLE_SHOTS, '06-stuck-muse1.png') });
    return 's2=blocked+Muse-1；阻塞事件/KPI/日志入库；Muse-1 气泡=收到指派（' + m1.status + '，未假称完成）';
  });

  await step('WorkBuddy / Muse-1 / Muse-2「我需要协助」与真实项目/办公室数据一致，收益不可估值不编数字', async () => {
    // WorkBuddy
    await bpage.click('.of-bubble[data-agent="workbuddy"] [data-of="bubble-assist"]');
    await bpage.waitForFunction(() => /不可估值/.test(document.querySelector('.of-bubble[data-agent="workbuddy"] .of-bubble-text').textContent), null, { timeout: 6000 });
    const wb = await bpage.evaluate(() => { const e = document.querySelector('.of-bubble[data-agent="workbuddy"]'); return { text: e.querySelector('.of-bubble-text').textContent, buttons: Array.from(e.querySelectorAll('.of-bubble-actions button')).map((x) => x.textContent.trim()) }; });
    assert(/气泡引导测试项目/.test(wb.text), 'WorkBuddy 应指向真实项目: ' + wb.text);
    assert(/已投入：\$0/.test(wb.text) && /已实现现金：—/.test(wb.text), '投入/已实现应与真实记录一致: ' + wb.text);
    assert(/预计现金收益：不可估值（未发币、无公开价格）/.test(wb.text), '不可估值及原因应明确: ' + wb.text);
    assert(!/\$[1-9]/.test(wb.text), '不应编造非零金额: ' + wb.text);
    assert(/提醒：\d+ 条/.test(wb.text), '应给出提醒条数与摘要: ' + wb.text);
    assert(wb.buttons.includes('打开收益与提醒'), '缺少「打开收益与提醒」: ' + wb.buttons);
    // Muse-1
    await bpage.click('.of-bubble[data-agent="muse-1"] [data-of="bubble-assist"]');
    await bpage.waitForTimeout(300);
    const m1 = await bpage.evaluate(() => { const e = document.querySelector('.of-bubble[data-agent="muse-1"]'); return { text: e.querySelector('.of-bubble-text').textContent, buttons: Array.from(e.querySelectorAll('.of-bubble-actions button')).map((x) => x.textContent.trim()) }; });
    assert(/第 2 步「完成一次签到并截图」/.test(m1.text) && /已指派给 Muse-1/.test(m1.text), 'Muse-1 应如实说明卡住步骤与指派: ' + m1.text);
    assert(m1.buttons.includes('打开步骤与证据'), '缺少「打开步骤与证据」: ' + m1.buttons);
    // Muse-2
    await bpage.click('.of-bubble[data-agent="muse-2"] [data-of="bubble-assist"]');
    await bpage.waitForFunction(() => /待你确认问题/.test(document.querySelector('.of-bubble[data-agent="muse-2"] .of-bubble-text').textContent), null, { timeout: 6000 });
    const m2 = await bpage.evaluate(() => {
      const e = document.querySelector('.of-bubble[data-agent="muse-2"]');
      const kp = {};
      document.querySelectorAll('.of-kpi').forEach((x) => { kp[x.getAttribute('data-key')] = x.querySelector('b').textContent.trim(); });
      return { text: e.querySelector('.of-bubble-text').textContent, buttons: Array.from(e.querySelectorAll('.of-bubble-actions button')).map((x) => x.textContent.trim()), kp };
    });
    assert(new RegExp('待你确认问题：' + m2.kp.pendingOwner + ' 个').test(m2.text), '待你确认数字应与 KPI 一致: ' + m2.text + ' vs ' + JSON.stringify(m2.kp));
    assert(new RegExp('待审核反馈：' + m2.kp.pendingFeedback + ' 条').test(m2.text), '待审核反馈数字应一致: ' + m2.text);
    assert(new RegExp('阻塞项：' + m2.kp.blocked + ' 个').test(m2.text) && /阻塞项：1 个/.test(m2.text), '阻塞项应为 1: ' + m2.text);
    assert(new RegExp('即将到期：' + m2.kp.due + ' 个').test(m2.text) && /未读提醒：\d+ 条/.test(m2.text), '到期/未读提醒应来自真实状态: ' + m2.text);
    assert(m2.buttons.includes('查看待办提醒'), '无待确认/待审时应给「查看待办提醒」: ' + m2.buttons);
    await bpage.screenshot({ path: path.join(BUBBLE_SHOTS, '07-agent-replies.png') });
    return 'WorkBuddy=已投入$0/已实现—/预计不可估值(未发币、无公开价格)/提醒N条；Muse-1=第2步卡住+指派Muse-1；Muse-2=与KPI一致的5项统计';
  });

  await step('agent_message 真实接入：在线 Agent 推送后刷新覆盖欢迎语并标「实时消息」；离线 Agent 历史消息标「离线 · 上次消息」', async () => {
    const post = (body, tk) => fetch(BASE + '/api/office/action', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tk }, body: JSON.stringify(body),
    }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => ({})) }));
    const forbid = await post({ action: 'agent_message', agentId: 'workbuddy', text: '冒充 Agent' }, bubbleToken);
    assert(forbid.status === 403 && forbid.j.code === 'agent_token_required', '用户 token 调 agent_message 应 403: ' + forbid.status + JSON.stringify(forbid.j));
    let hb = await post({ action: 'heartbeat', agentId: 'workbuddy', status: 'working', currentTask: '播报收益口径' }, AGENT_TOKEN);
    assert(hb.status === 200 && hb.j.ok, 'workbuddy 心跳失败: ' + JSON.stringify(hb.j).slice(0, 120));
    const pushed = 'WorkBuddy 实时播报：真实数据已核对，预计现金收益按「不可估值」口径展示。';
    let msg = await post({ action: 'agent_message', agentId: 'workbuddy', projectId: BUBBLE_PROJECT.id, kind: 'status', text: pushed, cta: { label: '打开收益与提醒', action: 'desk' } }, AGENT_TOKEN);
    assert(msg.status === 200 && msg.j.ok && msg.j.agent.bubble.text === pushed, 'agent_message 推送失败: ' + JSON.stringify(msg.j).slice(0, 200));
    const offMsg = '监控播报：这是一条离线前留下的历史消息。';
    msg = await post({ action: 'agent_message', agentId: 'muse-2', kind: 'alert', text: offMsg }, AGENT_TOKEN);
    assert(msg.status === 200 && msg.j.agent.online === false && msg.j.agent.bubble.text === offMsg, '离线 Agent 消息应可写入且保持离线: ' + JSON.stringify(msg.j.agent).slice(0, 200));
    await bpage.click('#ofRefresh');
    await bpage.waitForFunction((want) => { const b = document.querySelector('.of-bubble[data-agent="workbuddy"]'); return b && b.getAttribute('data-state') === 'message' && b.querySelector('.of-bubble-text').textContent === want; }, pushed, { timeout: 10000 });
    await bpage.waitForFunction((want) => { const b = document.querySelector('.of-bubble[data-agent="muse-2"]'); return b && b.querySelector('.of-bubble-text').textContent === want && b.getAttribute('data-state') === 'offline'; }, offMsg, { timeout: 10000 });
    const res = await bpage.evaluate(() => {
      const q = (id) => { const e = document.querySelector('.of-bubble[data-agent="' + id + '"]'); return { state: e.getAttribute('data-state'), status: e.querySelector('.of-bubble-status').textContent, text: e.querySelector('.of-bubble-text').textContent, cta: (e.querySelector('[data-act="cta"]') || {}).textContent || '', assist: !!e.querySelector('[data-of="bubble-assist"]') }; };
      return { wb: q('workbuddy'), m2: q('muse-2'), db: q('doubao') };
    });
    assert(res.wb.state === 'message' && res.wb.status === '实时消息' && res.wb.text === pushed, '在线实时消息显示不符: ' + JSON.stringify(res.wb));
    assert(res.wb.cta === '打开收益与提醒' && res.wb.assist, '实时消息应展示白名单 CTA + 我需要协助: ' + JSON.stringify(res.wb));
    assert(res.m2.state === 'offline' && /离线 · 上次消息/.test(res.m2.status) && res.m2.text === offMsg, '离线历史消息应标「离线 · 上次消息」: ' + JSON.stringify(res.m2));
    assert(res.wb.text !== res.m2.text, '消息不应串台');
    await bpage.screenshot({ path: path.join(BUBBLE_SHOTS, '08-realtime-message.png') });
    await bpage.click('.of-bubble[data-agent="workbuddy"] [data-act="cta"]');
    await bpage.waitForSelector('#ofDrawer:not([hidden]) .of-roles', { timeout: 10000 });
    const drawer = await bpage.evaluate(() => document.getElementById('ofDrawer').innerText);
    assert(/气泡引导测试项目/.test(drawer), 'CTA desk 应打开真实项目作战桌');
    await bpage.click('#ofDrawer [data-of="close-drawer"]');
    return '用户 token 403；workbuddy 在线→实时消息(CTA 打开真实作战桌)；muse-2 离线→离线 · 上次消息';
  });

  await step('3D 锚点：镜头切换与窗口 resize 后气泡仍在舞台内、随锚点变化且不重建 DOM', async () => {
    await bpage.evaluate(() => {
      window.__bubbleRefs = Array.from(document.querySelectorAll('#ofBubbles .of-bubble'));
      window.__bubbleTf0 = window.__bubbleRefs.map((e) => e.style.transform);
    });
    const before = await bpage.evaluate(() => ({ anchors: window.Office3D.getAgentAnchors() }));
    await bpage.click('#ofCam [data-view="work"]');
    await bpage.waitForTimeout(1400);
    const after = await bpage.evaluate(() => {
      const stage = document.querySelector('.of-stage').getBoundingClientRect();
      const els = Array.from(document.querySelectorAll('#ofBubbles .of-bubble'));
      const same = els.length === window.__bubbleRefs.length && els.every((e, i) => e === window.__bubbleRefs[i]);
      const changed = els.map((e, i) => ({ a: e.getAttribute('data-agent'), t0: window.__bubbleTf0[i], t1: e.style.transform, ch: window.__bubbleTf0[i] !== e.style.transform }));
      const bounds = els.map((e) => { const r = e.getBoundingClientRect(); return { a: e.getAttribute('data-agent'), hidden: e.classList.contains('of-bubble-hidden'), inside: r.left >= stage.left - 1.5 && r.right <= stage.right + 1.5 && r.top >= stage.top - 1.5 && r.bottom <= stage.bottom + 1.5 }; });
      return { same, changed, bounds, anchors: window.Office3D.getAgentAnchors(), stage: { l: stage.left, t: stage.top, r: stage.right, b: stage.bottom } };
    });
    assert(after.same, '镜头移动时气泡 DOM 被重建（不应重建）');
    assert(after.changed.some((x) => x.ch), '镜头切换后气泡位置应随锚点变化: ' + JSON.stringify(after.changed));
    assert(before.anchors.doubao && (Math.abs(after.anchors.doubao.x - before.anchors.doubao.x) > 5 || Math.abs(after.anchors.doubao.y - before.anchors.doubao.y) > 5) || after.changed.some((x) => x.ch), '锚点坐标应随镜头变化: ' + JSON.stringify({ before: before.anchors.doubao, after: after.anchors.doubao }));
    for (const b of after.bounds) assert(b.hidden || b.inside, '工位区镜头下气泡超出舞台: ' + JSON.stringify(b) + ' stage=' + JSON.stringify(after.stage));
    await bpage.screenshot({ path: path.join(BUBBLE_SHOTS, '09-anchor-work-view.png') });
    // resize 到 1100×760
    await bpage.setViewportSize({ width: 1100, height: 760 });
    await bpage.waitForTimeout(600);
    const rz = await bpage.evaluate(() => {
      const stage = document.querySelector('.of-stage').getBoundingClientRect();
      const out = Array.from(document.querySelectorAll('#ofBubbles .of-bubble')).map((e) => { const r = e.getBoundingClientRect(); return { a: e.getAttribute('data-agent'), hidden: e.classList.contains('of-bubble-hidden'), ok: r.left >= stage.left - 1.5 && r.right <= stage.right + 1.5 && r.top >= stage.top - 1.5 && r.bottom <= stage.bottom + 1.5, r: { l: r.left, t: r.top, r: r.right, b: r.bottom } }; });
      return { out, stage: { l: stage.left, t: stage.top, r: stage.right, b: stage.bottom }, sw: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), iw: window.innerWidth };
    });
    for (const x of rz.out) assert(x.hidden || x.ok, 'resize 后气泡超出舞台: ' + JSON.stringify(x) + ' stage=' + JSON.stringify(rz.stage));
    assert(rz.out.some((x) => !x.hidden && x.ok), 'resize 后应仍有可见气泡在舞台内');
    assert(rz.sw <= rz.iw, 'resize 后出现横向滚动: ' + rz.sw + ' > ' + rz.iw);
    await bpage.setViewportSize({ width: 1440, height: 900 });
    await bpage.click('#ofCam [data-view="overview"]');
    await bpage.waitForTimeout(900);
    return 'work 镜头后 ' + after.changed.filter((x) => x.ch).length + '/4 气泡位置随锚点变化、DOM 引用不变；1100×760 resize 后全部在舞台内且无横向滚动';
  });

  await step('WebGL 不可用降级：舞台内横向卡片可点击，豆包引导功能不丢', async () => {
    const fbCtx = await newCtx({ width: 1280, height: 800 }, bubbleToken, BUBBLE_EMAIL);
    const fbPage = await fbCtx.newPage();
    watch(fbPage, 'office-fallback');
    await fbPage.goto(BASE + '/office.html?nogl=1', { waitUntil: 'load', timeout: 45000 });
    await fbPage.waitForFunction(() => window.__actnowOfficeTest && window.__actnowOfficeTest.state().data, null, { timeout: 25000 });
    await fbPage.waitForSelector('#ofBubbles.of-bubbles--fallback .of-bubble', { timeout: 10000 });
    const layout = await fbPage.evaluate(() => {
      const st = document.querySelector('.of-stage');
      const wrap = document.getElementById('ofBubbles');
      const bl = Array.from(wrap.querySelectorAll('.of-bubble')).map((e) => { const r = e.getBoundingClientRect(); return { a: e.getAttribute('data-agent'), w: r.width, h: r.height, pos: getComputedStyle(e).position }; });
      return { fallback: wrap.classList.contains('of-bubbles--fallback'), stageFallback: st.classList.contains('of-stage--fallback'), o3failed: !!(window.Office3D && window.Office3D.failed), bl, sw: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), iw: window.innerWidth, stageW: st.clientWidth, stageScrollW: st.scrollWidth };
    });
    assert(layout.o3failed && layout.fallback && layout.stageFallback, '未进入降级模式: ' + JSON.stringify(layout).slice(0, 220));
    assert(layout.bl.length === 4 && layout.bl.every((x) => x.w > 40 && x.h > 30 && x.pos === 'relative'), '降级卡片应 4 个且为流式卡片: ' + JSON.stringify(layout.bl));
    assert(layout.sw <= layout.iw && layout.stageScrollW <= layout.stageW + 2, '降级卡片不应导致横向滚动: ' + JSON.stringify({ sw: layout.sw, iw: layout.iw, stageW: layout.stageW, stageScrollW: layout.stageScrollW }));
    await fbPage.click('.of-bubble[data-agent="doubao"] [data-of="bubble-assist"]');
    await fbPage.waitForFunction(() => { const b = document.querySelector('.of-bubble[data-agent="doubao"]'); return b && b.getAttribute('data-state') === 'guiding' && /第 2\/3 步/.test(b.textContent); }, null, { timeout: 8000 });
    const fbText = await fbPage.evaluate(() => document.querySelector('.of-bubble[data-agent="doubao"]').textContent.replace(/\s+/g, ' '));
    assert(/气泡引导测试项目/.test(fbText) && /完成一次签到并截图/.test(fbText) && /我做完了/.test(fbText), '降级模式下引导内容不完整: ' + fbText.slice(0, 260));
    await fbPage.screenshot({ path: path.join(BUBBLE_SHOTS, '10-fallback-cards.png') });
    await fbCtx.close();
    return '?nogl=1 → of-stage--fallback / of-bubbles--fallback；4 张流式卡片可点，无横向滚动；豆包引导（第 2/3 步）可用';
  });

  await step('393px 手机端：气泡不超出屏幕/不横向滚动，豆包引导按钮可点且真实落库', async () => {
    const mobB = await newCtx({ width: 393, height: 852 }, bubbleToken, BUBBLE_EMAIL);
    const mp = await mobB.newPage();
    watch(mp, 'office-bubble-mobile');
    await mp.goto(BASE + '/office.html', { waitUntil: 'load', timeout: 45000 });
    await waitReady(mp);
    await mp.waitForSelector('#ofBubbles .of-bubble[data-agent="doubao"]', { timeout: 10000 });
    await mp.waitForTimeout(400);
    const geo = await mp.evaluate(() => {
      const stage = document.querySelector('.of-stage').getBoundingClientRect();
      const bl = Array.from(document.querySelectorAll('#ofBubbles .of-bubble')).map((e) => { const r = e.getBoundingClientRect(); return { a: e.getAttribute('data-agent'), l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, hidden: e.classList.contains('of-bubble-hidden'), overflow: r.right > window.innerWidth + 1 || r.left < -1 }; });
      return { bl, stage: { l: stage.left, t: stage.top, r: stage.right, b: stage.bottom }, sw: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), iw: window.innerWidth };
    });
    assert(geo.sw <= 393, '393px 出现横向滚动: ' + geo.sw);
    assert(geo.bl.length === 4, '手机端应有 4 个气泡: ' + geo.bl.length);
    for (const b of geo.bl) {
      assert(!b.overflow && b.w > 0 && b.h > 0, '手机端气泡超出屏幕: ' + JSON.stringify(b));
      assert(b.l >= geo.stage.l - 1.5 && b.r <= geo.stage.r + 1.5 && b.t >= geo.stage.t - 1.5 && b.b <= geo.stage.b + 1.5, '手机端气泡超出舞台: ' + JSON.stringify(b) + ' stage=' + JSON.stringify(geo.stage));
    }
    await mp.screenshot({ path: path.join(BUBBLE_SHOTS, '11-mobile-bubbles.png') });
    await mp.click('.of-bubble[data-agent="doubao"] [data-of="bubble-assist"]');
    await mp.waitForFunction(() => { const b = document.querySelector('.of-bubble[data-agent="doubao"]'); return b && b.getAttribute('data-state') === 'guiding'; }, null, { timeout: 8000 });
    const mg = await mp.evaluate(() => {
      const stage = document.querySelector('.of-stage').getBoundingClientRect();
      const e = document.querySelector('.of-bubble[data-agent="doubao"]');
      const r = e.getBoundingClientRect();
      const btn = e.querySelector('[data-act="done"]');
      const br = btn.getBoundingClientRect();
      const er = e.querySelector('.of-bubble-evidence').getBoundingClientRect();
      return { sw: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), inside: r.left >= stage.left - 1.5 && r.right <= stage.right + 1.5 && r.top >= stage.top - 1.5 && r.bottom <= stage.bottom + 1.5, btnVisible: br.width > 0 && br.height > 0 && br.left >= 0 && br.right <= 393, inputOverflow: er.right > 393 + 1, text: e.querySelector('.of-bubble-text').textContent, fb: getComputedStyle(e).overflowY };
    });
    assert(mg.sw <= 393, '手机端引导态横向滚动: ' + mg.sw);
    assert(mg.inside, '手机端引导气泡超出舞台: ' + JSON.stringify(mg));
    assert(/第 2\/3 步/.test(mg.text), '手机端应显示第 2/3 步: ' + mg.text);
    assert(mg.btnVisible && !mg.inputOverflow, '手机端按钮不可点或输入框溢出: ' + JSON.stringify(mg));
    await mp.screenshot({ path: path.join(BUBBLE_SHOTS, '12-mobile-guiding.png') });
    // 真点一下「我做完了」（无证据）：s2 blocked → self_reported，验证按钮可点且真实写回
    await mp.click('.of-bubble[data-agent="doubao"] [data-act="done"]');
    await mp.waitForFunction(() => /待补证据/.test((document.querySelector('.of-bubble[data-agent="doubao"] .of-bubble-feedback') || {}).textContent || ''), null, { timeout: 12000 });
    const saved = storedBubbleProject();
    assert(saved.stepsTrack[1].status === 'self_reported' && saved.stepsTrack[1].assignee === '', '手机端点击应真实写回 self_reported: ' + JSON.stringify(saved.stepsTrack[1]));
    const sw2 = await mp.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth));
    assert(sw2 <= 393, '手机端操作后横向滚动: ' + sw2);
    await mp.screenshot({ path: path.join(BUBBLE_SHOTS, '13-mobile-after-done.png') });
    return '393×852：' + geo.bl.length + ' 气泡全部在舞台内/屏内，无横向滚动；引导第 2/3 步按钮可点 → s2=self_reported（真实落库）';
  });

  await step('Agent 形象替换：真实 PNG 到位 → 3D 站立 Sprite + 2D 头像加载；缺图环境回退程序小人与首字圆形', async () => {
    await bpage.waitForFunction(() => { const si = window.Office3D && window.Office3D.getSpriteInfo ? window.Office3D.getSpriteInfo() : {}; return ['doubao', 'workbuddy', 'muse-1', 'muse-2'].every((id) => si[id] === 'sprite'); }, null, { timeout: 15000 });
    const real = await bpage.evaluate(() => {
      const img = document.querySelector('.of-bubble--doubao img.of-bubble-avatar');
      const coachImg = document.querySelector('#ofTeamList .of-agent-ava img');
      return { sprites: window.Office3D.getSpriteInfo(), anchors: window.Office3D.getAgentAnchors(), noimg: document.querySelector('.of-bubble--doubao').classList.contains('of-bubble-noimg'), imgOk: !!img && img.complete && img.naturalWidth === 1024, teamOk: !!coachImg };
    });
    assert(Object.values(real.sprites).every((v) => v === 'sprite') && Object.keys(real.sprites).length === 4, '真实 PNG 到位时 4 个 Agent 应全部为 Sprite: ' + JSON.stringify(real.sprites));
    assert(Object.keys(real.anchors).length === 4 && Object.values(real.anchors).every((a) => a.visible), 'Sprite 模式下锚点仍正常: ' + JSON.stringify(real.anchors));
    assert(real.noimg === false && real.imgOk && real.teamOk, 'PNG 到位时气泡头像应正常加载 1024px 原图且不进入 noimg 回退态: ' + JSON.stringify(real));
    await bpage.screenshot({ path: path.join(BUBBLE_SHOTS, '14-agent-sprites.png') });
    const missCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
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
    await miss.goto(BASE + '/office.html', { waitUntil: 'load', timeout: 45000 });
    await waitReady(miss);
    await miss.waitForFunction(() => { const si = window.Office3D && window.Office3D.getSpriteInfo ? window.Office3D.getSpriteInfo() : {}; return ['doubao', 'workbuddy', 'muse-1', 'muse-2'].every((id) => si[id] === 'fallback'); }, null, { timeout: 15000 });
    await miss.waitForFunction(() => document.querySelector('.of-bubble--doubao').classList.contains('of-bubble-noimg'), null, { timeout: 6000 });
    const fb = await miss.evaluate(() => {
      const b = document.querySelector('.of-bubble--doubao');
      const fbSpan = b.querySelector('.of-bubble-fallback');
      const teamImg = document.querySelector('#ofTeamList .of-agent-ava img');
      return { sprites: window.Office3D.getSpriteInfo(), noimg: b.classList.contains('of-bubble-noimg'), fbText: fbSpan ? fbSpan.textContent : '', fbDisplay: fbSpan ? getComputedStyle(fbSpan).display : '', teamHidden: teamImg ? teamImg.style.display === 'none' : false, bubbles: document.querySelectorAll('#ofBubbles .of-bubble').length };
    });
    assert(Object.values(fb.sprites).every((v) => v === 'fallback'), '缺图时 4 个 Agent 应回退程序小人: ' + JSON.stringify(fb.sprites));
    assert(fb.noimg && fb.fbText === '豆' && fb.fbDisplay === 'flex', '缺图时气泡应显示首字圆形占位: ' + JSON.stringify(fb));
    assert(fb.teamHidden && fb.bubbles === 4, '缺图时在岗列表头像应隐藏破图、4 个气泡仍在: ' + JSON.stringify(fb));
    await miss.screenshot({ path: path.join(BUBBLE_SHOTS, '15-missing-assets-fallback.png') });
    await missCtx.close();
    return '真实 PNG：4 个 Sprite 加载成功、气泡头像 naturalWidth=1024、锚点正常；缺图（404）：3D 回退程序小人 + 气泡 of-bubble-noimg 首字占位 + 在岗头像隐藏破图';
  });

  await step('气泡文档：数据契约更新 + Agent 气泡接入 API 文档存在且含四个 Agent 的 curl 示例', async () => {
    const doc = fs.readFileSync(path.join(REPO, 'docs/office-agent-bubble-api.md'), 'utf8');
    for (const k of ['agent_message', 'AGENT_TASK_TOKEN', 'heartbeat', 'curl', 'bubble_text', 'bubble_cta', 'doubao', 'workbuddy', 'muse-1', 'muse-2', 'coach', 'desk', 'visitors', 'reminders']) assert(doc.includes(k), '气泡接入文档缺少: ' + k);
    const contract = fs.readFileSync(path.join(REPO, 'docs/office-data-contract.md'), 'utf8');
    for (const k of ['bubble', 'agent_message', 'office_bubble']) assert(contract.includes(k), '数据契约缺少: ' + k);
    const r = await fetch(BASE + '/docs/office-agent-bubble-api.md');
    assert(r.status === 200, '气泡接入文档未随站点提供');
    return 'docs/office-agent-bubble-api.md（四个 Agent curl 示例）；docs/office-data-contract.md 已补 bubble 字段';
  });

  /* ================================================================ 5. 收尾检查 */
  await step('数据契约与文档存在且包含关键字段', async () => {
    const doc = fs.readFileSync(path.join(REPO, 'docs/office-data-contract.md'), 'utf8');
    for (const k of ['office_agents', 'office_events', 'stepsTrack', 'progressLogs', 'earnings', 'unvaluable', 'dedupe_key', 'heartbeat', '/api/office/state']) {
      assert(doc.includes(k), '数据契约缺少: ' + k);
    }
    const r = await fetch(BASE + '/docs/office-data-contract.md');
    assert(r.status === 200, '文档未随站点提供');
    return 'docs/office-data-contract.md 可访问，含注册表/字段/事件/接口';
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
console.log('\n==== OFFICE E2E SUMMARY: ' + passed + ' passed, ' + failed + ' failed ====');
fs.writeFileSync(path.join(__dirname, 'last-e2e-result.json'), JSON.stringify({ at: new Date().toISOString(), passed, failed, results }, null, 2));
process.exit(failed ? 1 : 0);
