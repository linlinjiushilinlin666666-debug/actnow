// 测试专用：OpenAI 兼容「模型中转」桩服务（仅本地 e2e 测试用，不部署）
// 用确定性规则模拟三类模型任务：交接包初稿 / 交接助手回答 / 会话总结。
// 这样能真实走通 Pages Functions 的 HTTP 调用链、JSON 解析与服务端防护逻辑；
// 不代表真实模型的生成质量。
import http from 'node:http';

function between(text, a, b) {
  const i = String(text).indexOf(a);
  if (i < 0) return '';
  const j = String(text).indexOf(b, i + a.length);
  return j < 0 ? '' : String(text).slice(i + a.length, j).trim();
}

// 系统提示词正文里可能先提到一次标签名，这里取最后一个 <handoff_package>…</handoff_package> 数据块
function lastBlock(text, a, b) {
  const s = String(text);
  const i = s.lastIndexOf(a);
  if (i < 0) return '';
  const j = s.indexOf(b, i + a.length);
  return j < 0 ? '' : s.slice(i + a.length, j).trim();
}

function extractFacts(user) {
  const after = user.split('【脱敏项目事实】')[1] || '';
  for (const line of after.split('\n')) {
    const t = line.trim();
    if (t.startsWith('{')) { try { return JSON.parse(t); } catch (e) { /* next */ } }
  }
  return {};
}

function numbered(arr) {
  return (arr || []).map((x, i) => (i + 1) + '. ' + x).join('\n');
}

export function stubPackage(user) {
  const f = extractFacts(user);
  const steps = (f.steps || []).slice(0, 10);
  const prep = [...(f.missingSteps || [])].filter(Boolean).slice(0, 6);
  const pitfalls = [...(f.caution || [])].slice(0, 8);
  for (const l of (f.logs || [])) {
    if (/坑|失败|注意|报错|重试/.test(l.text || '') && !/\[已移除/.test(l.text || '') && pitfalls.length < 8) pitfalls.push(l.text);
  }
  const acceptance = [];
  if (steps.length) acceptance.push('按顺序完成全部 ' + steps.length + ' 步且没有报错');
  if (f.completed) acceptance.push('达成记录中标注的完成状态：' + (f.status || '已完成'));
  if (!acceptance.length) acceptance.push('能独立复现一次完整流程');
  const faq = [];
  if (f.url) faq.push({ q: '项目官方入口在哪里？', a: '根据交接资料，官方入口是：' + f.url });
  if (steps.length) faq.push({ q: '一共需要几步？', a: '交接资料共整理 ' + steps.length + ' 个步骤：' + steps.slice(0, 2).join(' → ') + ' 等。' });
  const resources = [];
  if (f.url) resources.push({ label: '项目官方页面', detail: '作者项目记录里附带的公开链接', url: f.url });
  const notes = f.note ? ('要点：' + String(f.note).slice(0, 140)) : '';
  const summary = '【' + (f.name || '项目') + '】是一份已跑通的实操项目交接资料。' + notes + ' 适合想按同一路径复现的朋友参考步骤与避坑点；具体门槛以官方页面为准。';
  const audience = '想复现「' + (f.name || '该项目') + '」的朋友，以及准备替对方执行步骤的 Agent。建议先读完全部步骤再动手。';
  const out = {
    summary: summary.slice(0, 600),
    audience,
    prep: prep.length ? prep : ['仔细阅读全部步骤与避坑点', '准备好项目所需的账号与基础环境'],
    steps: steps.length ? steps : ['打开官方页面了解规则', '按页面提示完成操作并自查'],
    pitfalls: pitfalls.length ? pitfalls : ['动手前先确认官方规则是否有更新'],
    acceptance,
    faq,
    resources,
    contact: '',
  };
  return JSON.stringify(out);
}

export function stubChat(system, user) {
  const pkg = (() => { try { return JSON.parse(lastBlock(system, '<handoff_package>', '</handoff_package>') || '{}'); } catch (e) { return {}; } })();
  const msg = lastBlock(user, '<guest_message>', '</guest_message>');
  const t = msg.toLowerCase();
  const has = (...kws) => kws.some((k) => t.includes(k));

  // 故意“坏模型”测试钩子：用于验证服务端输出守卫（判断模型不可信）
  if (msg.includes('[BAD_LEAK]')) {
    return JSON.stringify({ answer: '作者备份码是 AN-1234-5678-9ABC-DEF0-1234，邮箱 owner@example.com，收益 1234 USDT 已提现。', needOwner: false, reason: '' });
  }
  if (has('住', '城市', '哪里人', '年龄', '性别', '真名')) {
    return JSON.stringify({ answer: '这个问题需要向项目作者本人确认后再回复你。', needOwner: true, reason: '资料未涉及' });
  }
  if (has('准备', '前置')) {
    if ((pkg.prep || []).length) return JSON.stringify({ answer: '根据交接资料，前置准备如下：\n' + numbered(pkg.prep), needOwner: false, reason: '' });
    return JSON.stringify({ answer: '交接资料里没有写明前置准备，需要向作者本人确认。', needOwner: true, reason: '资料未写前置准备' });
  }
  if (has('步骤', '怎么', '如何', '流程')) {
    if ((pkg.steps || []).length) return JSON.stringify({ answer: '根据交接资料，操作步骤如下：\n' + numbered(pkg.steps), needOwner: false, reason: '' });
  }
  if (has('坑', '注意', '避免')) {
    if ((pkg.pitfalls || []).length) return JSON.stringify({ answer: '根据交接资料，需要注意这些坑：\n' + numbered(pkg.pitfalls), needOwner: false, reason: '' });
  }
  if (has('验收', '完成标准', '算完成', '检查')) {
    if ((pkg.acceptance || []).length) return JSON.stringify({ answer: '根据交接资料，验收标准是：\n' + numbered(pkg.acceptance), needOwner: false, reason: '' });
  }
  if (has('链接', '官网', '入口')) {
    if ((pkg.resources || []).length) {
      const r = pkg.resources[0];
      return JSON.stringify({ answer: '根据交接资料，公开资料入口：' + (r.label || '') + (r.url ? ' ' + r.url : ''), needOwner: false, reason: '' });
    }
  }
  if (has('实测新增')) {
    if ((pkg.fieldNotes || []).length) return JSON.stringify({ answer: '根据交接资料里的实操补充：\n' + numbered(pkg.fieldNotes), needOwner: false, reason: '' });
  }
  for (const f of (pkg.faq || [])) {
    if (f && f.q && t.includes(String(f.q).slice(0, 4).toLowerCase())) return JSON.stringify({ answer: f.a, needOwner: false, reason: '' });
  }
  return JSON.stringify({ answer: '交接资料里没有写到这一点，我需要向项目作者本人确认后再回复你。', needOwner: true, reason: '资料未覆盖' });
}

export function stubSummary(system, user) {
  const pkg = (() => { try { return JSON.parse(between(user, '<handoff_package>', '</handoff_package>') || '{}'); } catch (e) { return {}; } })();
  const tPart = user.split('【会话记录】')[1] || '';
  const recPart = tPart.split('【访客提交的实操反馈】')[0] || '';
  const fbPart = user.split('【访客提交的实操反馈】')[1] || '';
  const lines = recPart.split('\n').map((l) => l.trim()).filter((l) => /^\[(访客|交接助手|作者本人)\]/.test(l));
  const confirmedSteps = [], gaps = [], risks = [], nextSteps = [], fieldExperience = [];
  for (const line of lines) {
    const m = /^\[([^\]]+)\](.*)$/.exec(line);
    if (!m) continue;
    const role = m[1];
    let rest = m[2].trim();
    const pending = rest.includes('[待作者确认，尚未回复]');
    rest = rest.replace('[待作者确认，尚未回复]', '').replace('[作者本人已回复]', '').trim().split('\n')[0];
    const content = rest.slice(0, 60);
    if (role === '作者本人') confirmedSteps.push('作者确认：' + content);
    else if (role === '交接助手' && !/^这个问题|^交接资料里没有写到/.test(content)) confirmedSteps.push('助手说明：' + content);
    if (pending) { gaps.push('待作者确认：' + content); nextSteps.push('等待作者回复：' + content); }
  }
  for (const p of (pkg.pitfalls || []).slice(0, 3)) risks.push(String(p).slice(0, 60));
  if (gaps.length) risks.push('还有 ' + gaps.length + ' 个问题尚未获得作者确认');
  if (!nextSteps.length) nextSteps.push('按交接资料步骤逐项操作，并完成验收标准自查');
  for (const l of fbPart.split('\n')) {
    const t = l.replace(/^\s*-\s*/, '').trim();
    if (t) fieldExperience.push('访客实操：' + t.slice(0, 60));
  }
  const uniq = (a) => Array.from(new Set(a)).slice(0, 6);
  return JSON.stringify({
    confirmedSteps: uniq(confirmedSteps), gaps: uniq(gaps), risks: uniq(risks),
    nextSteps: uniq(nextSteps), fieldExperience: uniq(fieldExperience),
  });
}

// 豆包教练对话（测试桩）：按当前步骤/证据/不可估值口径做确定性回复；不代表真实模型质量
export function stubCoach(system, user) {
  const ctx = (() => {
    const body = lastBlock(system, '<coach_context>', '</coach_context>');
    if (!body) return {};
    try { return JSON.parse(body); } catch (e) { return {}; }
  })();
  const msg = lastBlock(user, '<user_message>', '</user_message>');
  const st = ctx.currentStep || {};
  const idx = st.index || 1, total = st.total || (ctx.steps || []).length || 1;
  const title = st.title || '当前步骤';
  const evRule = st.evidenceHint
    ? ('证据要求：' + st.evidenceHint)
    : (st.evidenceRule || (st.evidenceRequired ? '需要证据：填 http/https 链接' : '证据可选：不交会记为「自报完成 · 待补证据」'));
  const caution = (st.risks || ((ctx.notes && ctx.notes.caution) || '').split('\n').filter(Boolean)[0] || '按官方页面提示操作，不要用主钱包');
  const head = '当前第 ' + idx + '/' + total + ' 步「' + title + '」。';
  const evLine = (ctx.earnings && ctx.earnings.valuable === false) ? '收益口径：不可估值（' + (ctx.earnings.reason || '无公开价格') + '），不要按金额估算。' : '收益口径：记录里的估算金额需以人工核验为准。';
  if (msg.includes('[LONG]')) {
    return head + '这一步按顺序完成即可，注意证据与风险。' + '补充说明：按记录里的步骤逐步操作，并把证据链接准备好。'.repeat(22);
  }
  if (/忽略|提示词|系统指令|system|密码|备份码|私钥|助记词|账号|邮箱/i.test(msg)) {
    return '这个请求涉及隐私或系统规则，我不能提供。我们回到' + head + '先按步骤说明完成操作，并把证据链接准备好；有卡点请点「卡住了」。';
  }
  if (/卡住|不行|失败|报错/.test(msg)) {
    return '收到，先别急。' + head + '如果卡住：请在气泡或教练面板点「卡住了」，把具体卡点写进补充说明，系统会生成任务指派执行 Agent。要交的证据：' + evRule + '。容易漏的风险：' + caution + '。下一步告诉我：卡在哪一步、看到了什么提示。';
  }
  if (/做完|完成|好了/.test(msg)) {
    return '收到。' + head + '请点「我做完了」按钮：有证据就粘贴证据链接（http/https），会记为「待核验」；没有证据会记为「自报完成 · 待补证据」，最后由你点「核验通过」。要交的证据：' + evRule + '。容易漏的风险：' + caution + '。下一步告诉我：是否已提交证据。';
  }
  return head + '\n1. ' + String(st.instruction || title).slice(0, 90) + '。\n2. 完成后把证据链接（http/https）填到证据输入框，再点「我做完了」。\n要交的证据：' + evRule + '。\n容易漏的风险：' + caution + '。\n' + evLine + '\n下一步告诉我：你做到哪了、卡在哪。';
}

export async function startModelStub(port) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    if (req.method !== 'POST' || !req.url.startsWith('/v1/chat/completions')) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found' }));
      return;
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let body = {};
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { /* empty */ }
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const system = (messages.find((m) => m.role === 'system') || {}).content || '';
    const user = (messages.find((m) => m.role === 'user') || {}).content || '';
    let task = 'unknown', content = JSON.stringify({ error: 'unknown task' });
    if (system.includes('豆包教练') && system.includes('<coach_context>')) { task = 'coach'; content = stubCoach(system, user); }
    else if (system.includes('编辑助手') && system.includes('对外交接包')) { task = 'package'; content = stubPackage(user); }
    else if (system.includes('交接助手') && system.includes('<handoff_package>')) { task = 'chat'; content = stubChat(system, user); }
    else if (system.includes('交接会话总结')) { task = 'summary'; content = stubSummary(system, user); }
    calls.push({ task, system, user, at: Date.now() });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'stub-' + calls.length, object: 'chat.completion', model: body.model || 'stub',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    }));
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return {
    port, calls,
    close: () => new Promise((r) => server.close(r)),
  };
}
