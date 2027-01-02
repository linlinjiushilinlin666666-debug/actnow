// auth-gate.js 项目同步回归：syncNow/syncProjects 合并、空本地保护、并发单飞、GET/上传失败不盲传
// 运行：node scripts/handoff/auth-gate-sync-test.mjs
// 说明：在 Node vm 中执行真实 auth-gate.js 源码，用受控 fetch 模拟 /api/auth 的 projects-get/projects-save/refresh，
// 不启动浏览器也能精确断言请求次数、合并结果与云端内容。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../..');
const SRC = fs.readFileSync(path.join(REPO, 'auth-gate.js'), 'utf8');
const AUTH_KEY = 'actnow-auth-v1';
const PROJECTS_KEY = 'actnow-projects-v1';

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
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function project(id, name, updatedAt, extra) {
  return Object.assign({ id, name, updatedAt, steps: ['s1'], status: 'active' }, extra || {});
}
function resp(status, body) {
  return { status, json: async () => body };
}

function makeEnv(opts) {
  const o = opts || {};
  const store = new Map();
  const localStorage = {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
  };
  if (o.auth !== false) localStorage.setItem(AUTH_KEY, JSON.stringify(o.auth || { accessToken: 'tk-1', refreshToken: 'rt-1', email: 'sync-test@local' }));
  if (o.local !== undefined && o.local !== null) localStorage.setItem(PROJECTS_KEY, JSON.stringify(o.local));
  const calls = [];
  const events = [];
  let cloud = clone(o.cloud || []);
  let releaseGet = null;
  const gate = o.delayGet ? new Promise((resolve) => { releaseGet = resolve; }) : null;
  let getIdx = 0;
  let saveIdx = 0;
  const seqMode = (spec, idx) => Array.isArray(spec) ? spec[Math.min(idx, spec.length - 1)] : (spec || 'ok');
  async function fetchMock(url, options) {
    const body = JSON.parse((options && options.body) || '{}');
    const action = body.action;
    calls.push({ action, body, headers: (options && options.headers) || {}, url });
    if (action === 'projects-get') {
      getIdx++;
      if (gate) await gate;
      const mode = seqMode(o.get, getIdx - 1);
      if (mode === 'network') throw new Error('network down');
      if (mode === '401') return resp(401, { ok: false, error: '登录已过期' });
      if (mode === '500') return resp(500, { ok: false, error: 'server down' });
      if (mode === 'okfalse') return resp(200, { ok: false, error: 'failed' });
      return resp(200, { ok: true, email: 'sync-test@local', projects: clone(cloud), updatedAt: Date.now() });
    }
    if (action === 'projects-save') {
      saveIdx++;
      const mode = seqMode(o.save, saveIdx - 1);
      if (mode === 'network') throw new Error('save network down');
      if (mode === '401') return resp(401, { ok: false, error: '登录已过期' });
      if (mode === '502') return resp(502, { ok: false, error: '云端保存失败' });
      if (mode === 'okfalse') return resp(200, { ok: false, error: 'failed' });
      cloud = clone(Array.isArray(body.projects) ? body.projects : []);
      return resp(200, { ok: true, updatedAt: body.updatedAt, count: cloud.length });
    }
    if (action === 'refresh') {
      if (o.refresh === 'fail') return resp(401, { ok: false, error: 'refresh expired' });
      return resp(200, { ok: true, accessToken: 'tk-2', refreshToken: 'rt-2', email: 'sync-test@local' });
    }
    return resp(200, { ok: true });
  }
  const document = {
    readyState: 'loading',
    addEventListener() {},
    documentElement: { classList: { add() {}, remove() {} } },
    body: { appendChild() {}, classList: { add() {}, remove() {} } },
    getElementById() { return null; },
    createElement() { return { innerHTML: '', appendChild() {}, addEventListener() {}, classList: { add() {}, remove() {} } }; },
  };
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }
  const sandbox = {
    localStorage, document, fetch: fetchMock, CustomEvent, console,
    setTimeout, clearTimeout, Promise, URL, Blob, atob,
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = function () {};
  sandbox.dispatchEvent = function (ev) { events.push(ev); return true; };
  sandbox.location = { hash: '', href: 'http://local/index.html' };
  sandbox.scrollTo = function () {};
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'auth-gate.js' });
  const auth = sandbox.ActNowAuth;
  assert(auth && typeof auth.syncNow === 'function' && typeof auth.syncProjects === 'function', 'auth-gate.js 未导出 ActNowAuth.syncNow/syncProjects');
  return {
    auth, calls, events, localStorage, store,
    releaseGet: () => { if (releaseGet) releaseGet(); },
    gets: () => calls.filter((c) => c.action === 'projects-get'),
    saves: () => calls.filter((c) => c.action === 'projects-save'),
    refreshes: () => calls.filter((c) => c.action === 'refresh'),
    cloud: () => clone(cloud),
    local: () => { try { return JSON.parse(localStorage.getItem(PROJECTS_KEY) || '[]'); } catch (e) { return null; } },
    getAuth: () => { try { return JSON.parse(localStorage.getItem(AUTH_KEY) || 'null'); } catch (e) { return null; } },
  };
}
const ids = (list) => list.map((p) => p && p.id).sort().join(',');

// ------------------------------------------------------------------ 用例
await step('云端 3 条 + 本地为空：syncNow 先拉取合并，保留云端 3 条、0 次上传、返回 true', async () => {
  const cloud = [project('a', 'A', 100), project('b', 'B', 100), project('c', 'C', 100)];
  const env = makeEnv({ cloud, local: null });
  const ok = await env.auth.syncNow();
  assert(ok === true, 'syncNow 应返回 true: ' + ok);
  assert(env.gets().length === 1, '应先 GET projects-get 1 次: ' + env.gets().length);
  assert(env.saves().length === 0, '本地为空时不应上传 projects-save: ' + env.saves().length);
  assert(ids(env.cloud()) === 'a,b,c', '云端 3 条不应丢失: ' + ids(env.cloud()));
  assert(ids(env.local()) === 'a,b,c', '本地应回填云端 3 条: ' + ids(env.local()));
  return 'GET=1 SAVE=0 云端=' + env.cloud().length + ' 本地=' + env.local().length + ' 事件=' + env.events.length;
});

await step('云端 3 条 + 本地空数组 []：syncProjects 也不上传空列表并回填 3 条', async () => {
  const cloud = [project('a', 'A', 100), project('b', 'B', 100), project('c', 'C', 100)];
  const env = makeEnv({ cloud, local: [] });
  await env.auth.syncProjects();
  assert(env.saves().length === 0, 'syncProjects 本地为空不应上传: ' + env.saves().length);
  assert(ids(env.cloud()) === 'a,b,c', '云端被清空: ' + ids(env.cloud()));
  assert(ids(env.local()) === 'a,b,c', '本地未回填: ' + ids(env.local()));
  return 'GET=' + env.gets().length + ' SAVE=0 云端=3';
});

await step('云端 3 条 + 本地 1 条新增（较新）：合并为 4 条并上传 1 次，云端保留 3 条且新增入库', async () => {
  const cloud = [project('a', 'A', 100), project('b', 'B', 100), project('c', 'C', 100)];
  const local = [project('d', 'D-new', 200)];
  const env = makeEnv({ cloud, local });
  const ok = await env.auth.syncNow();
  assert(ok === true, 'syncNow 应返回 true');
  assert(env.saves().length === 1, '应恰好上传 1 次: ' + env.saves().length);
  const saved = env.saves()[0].body.projects;
  assert(saved.length === 4 && ids(saved) === 'a,b,c,d', '上传合并结果应为 4 条: ' + JSON.stringify(saved.map((p) => p.id)));
  assert(ids(env.cloud()) === 'a,b,c,d', '云端应为 4 条: ' + ids(env.cloud()));
  const d = env.cloud().find((p) => p.id === 'd');
  assert(d && d.name === 'D-new' && d.updatedAt === 200, '新增项目属性未保留: ' + JSON.stringify(d));
  assert(ids(env.local()) === 'a,b,c,d', '本地应为合并后 4 条');
  return 'GET=1 SAVE=1 云端=4(a,b,c,d) 新增D updatedAt=200';
});

await step('云端 3 条 + 本地同 id 较新版本：较新者胜出（本地覆盖旧云端），其余云端项目保留', async () => {
  const cloud = [project('a', 'A-old', 100), project('b', 'B', 100), project('c', 'C', 100)];
  const local = [project('a', 'A-new', 300)];
  const env = makeEnv({ cloud, local });
  const ok = await env.auth.syncNow();
  assert(ok === true, 'syncNow 应返回 true');
  assert(env.saves().length === 1, '应上传 1 次: ' + env.saves().length);
  const ca = env.cloud().find((p) => p.id === 'a');
  assert(ca && ca.name === 'A-new' && ca.updatedAt === 300, '较新本地版本未胜出: ' + JSON.stringify(ca));
  assert(ids(env.cloud()) === 'a,b,c', '云端其它项目应保留: ' + ids(env.cloud()));
  return 'GET=1 SAVE=1 云端a=A-new(updatedAt=300)，b/c保留';
});

await step('云端较新 + 本地同 id 较旧：云端版本胜出，不产生反向覆盖上传', async () => {
  const cloud = [project('a', 'A-cloud-new', 500), project('b', 'B', 100), project('c', 'C', 100)];
  const local = [project('a', 'A-local-old', 100)];
  const env = makeEnv({ cloud, local });
  const ok = await env.auth.syncNow();
  assert(ok === true, 'syncNow 应返回 true');
  assert(env.saves().length === 0, '合并不改变云端时不应上传: ' + env.saves().length);
  const ca = env.cloud().find((p) => p.id === 'a');
  assert(ca && ca.name === 'A-cloud-new' && ca.updatedAt === 500, '云端较新版本被覆盖: ' + JSON.stringify(ca));
  assert(env.local().find((p) => p.id === 'a').name === 'A-cloud-new', '本地应被云端较新版本更新');
  return 'GET=1 SAVE=0 云端a保持 A-cloud-new(500)';
});

await step('并发调用（syncNow + syncProjects + syncNow）只发 1 次 GET、1 次合并上传，结果正确', async () => {
  const cloud = [project('a', 'A', 100), project('b', 'B', 100), project('c', 'C', 100)];
  const local = [project('d', 'D-concurrent', 200)];
  const env = makeEnv({ cloud, local, delayGet: true });
  const p1 = env.auth.syncNow();
  const p2 = env.auth.syncProjects();
  const p3 = env.auth.syncNow();
  assert(env.gets().length === 1, '并发调用应共享同一个 in-flight GET: ' + env.gets().length);
  assert(env.saves().length === 0, 'GET 未返回前不应上传');
  env.releaseGet();
  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  assert(r1 === true && r3 === true, '并发 syncNow 均应返回 true: ' + JSON.stringify([r1, r3]));
  assert(r2 === undefined, 'syncProjects 保持无返回值语义: ' + r2);
  assert(env.gets().length === 1, '整个并发过程只应 GET 1 次: ' + env.gets().length);
  assert(env.saves().length === 1, '整个并发过程只应上传 1 次: ' + env.saves().length);
  const saved = env.saves()[0].body.projects;
  assert(saved.length === 4 && ids(saved) === 'a,b,c,d', '并发上传内容不正确: ' + ids(saved));
  assert(ids(env.cloud()) === 'a,b,c,d', '云端最终应为 4 条');
  return 'GET=1 SAVE=1 云端=4 并发3调用共享同一 Promise';
});

await step('syncProjects 在前、syncNow 点击交接随后：共享 in-flight，只上传 1 次且不丢失本地新增', async () => {
  const cloud = [project('a', 'A', 100), project('b', 'B', 100), project('c', 'C', 100)];
  const local = [project('e', 'E-click', 250)];
  const env = makeEnv({ cloud, local, delayGet: true });
  const ps = env.auth.syncProjects();
  const pn = env.auth.syncNow();
  assert(env.gets().length === 1, 'syncProjects 与 syncNow 应共用 GET: ' + env.gets().length);
  env.releaseGet();
  const [, ok] = await Promise.all([ps, pn]);
  assert(ok === true, 'syncNow 返回 false');
  assert(env.gets().length === 1 && env.saves().length === 1, '应 GET=1 SAVE=1: ' + env.gets().length + '/' + env.saves().length);
  assert(ids(env.cloud()) === 'a,b,c,e', '云端应为 4 条含本地新增 e: ' + ids(env.cloud()));
  return 'GET=1 SAVE=1 云端=a,b,c,e';
});

await step('GET 失败（网络异常 / 500 / ok:false）：syncNow 返回 false 且不调用 projects-save', async () => {
  const modes = ['network', '500', 'okfalse'];
  const notes = [];
  for (const mode of modes) {
    const cloud = [project('a', 'A', 100), project('b', 'B', 100), project('c', 'C', 100)];
    const env = makeEnv({ cloud, local: [], get: mode });
    const ok = await env.auth.syncNow();
    assert(ok === false, mode + ' 时 syncNow 应返回 false: ' + ok);
    assert(env.saves().length === 0, mode + ' 时不应调用 projects-save: ' + env.saves().length);
    assert(ids(env.cloud()) === 'a,b,c', mode + ' 时云端应保持 3 条: ' + ids(env.cloud()));
    assert(env.gets().length === 1, mode + ' 时 GET 次数应为 1: ' + env.gets().length);
    notes.push(mode + ':GET=1/SAVE=0/false');
  }
  return notes.join('；');
});

await step('GET 失败时 syncProjects 不抛错、不上传旧/空列表；云端与本地数据安全', async () => {
  for (const mode of ['network', '500', 'okfalse']) {
    const cloud = [project('a', 'A', 100), project('b', 'B', 100), project('c', 'C', 100)];
    const env = makeEnv({ cloud, local: [project('old', 'Old', 50)], get: mode });
    let threw = false;
    try { await env.auth.syncProjects(); } catch (e) { threw = true; }
    assert(!threw, mode + ' 时 syncProjects 不应抛异常');
    assert(env.saves().length === 0, mode + ' 时不应上传: ' + env.saves().length);
    assert(ids(env.cloud()) === 'a,b,c', mode + ' 时云端应保持 3 条: ' + ids(env.cloud()));
    assert(ids(env.local()) === 'old', mode + ' 时失败不应清空/改写本地缓存');
  }
  return 'network/500/okfalse 均 GET=1 SAVE=0，云端3条、本地旧数据保留';
});

await step('GET 401 且 refresh 失败：登出并停止，不调用 projects-save（syncNow=false / syncProjects 不抛错）', async () => {
  {
    const cloud = [project('a', 'A', 100)];
    const env = makeEnv({ cloud, local: [], get: '401', refresh: 'fail' });
    const ok = await env.auth.syncNow();
    assert(ok === false, 'syncNow 401 应返回 false');
    assert(env.saves().length === 0, '401 不应上传: ' + env.saves().length);
    assert(env.refreshes().length === 1, '应尝试 refresh 1 次: ' + env.refreshes().length);
    assert(env.getAuth() === null, 'refresh 失败应登出清除本地 auth');
    assert(ids(env.cloud()) === 'a', '云端不应被改动');
  }
  {
    const cloud = [project('a', 'A', 100)];
    const env = makeEnv({ cloud, local: [], get: '401', refresh: 'fail' });
    await env.auth.syncProjects();
    assert(env.saves().length === 0, 'syncProjects 401 不应上传: ' + env.saves().length);
    assert(env.getAuth() === null, 'syncProjects refresh 失败应登出');
    assert(ids(env.cloud()) === 'a', '云端不应被改动');
  }
  return '401→refresh 失败→logout；GET=1 refresh=1 SAVE=0';
});

await step('GET 首次 401、refresh 成功：重试 GET 后正常合并并只上传 1 次合并结果', async () => {
  const cloud = [project('a', 'A', 100), project('b', 'B', 100), project('c', 'C', 100)];
  const local = [project('f', 'F', 200)];
  const env = makeEnv({ cloud, local, get: ['401', 'ok'], refresh: 'ok' });
  const ok = await env.auth.syncNow();
  assert(ok === true, 'refresh 成功后应返回 true');
  assert(env.gets().length === 2, '401 后应重试 GET 共 2 次: ' + env.gets().length);
  assert(env.refreshes().length === 1, '应 refresh 1 次');
  assert(env.saves().length === 1, '应上传 1 次: ' + env.saves().length);
  assert(ids(env.cloud()) === 'a,b,c,f', '云端应为合并后 4 条: ' + ids(env.cloud()));
  const auth = env.getAuth();
  assert(auth && auth.accessToken === 'tk-2', '新 token 应写回本地 auth: ' + JSON.stringify(auth));
  return 'GET=2 refresh=1 SAVE=1 云端=4 新token=tk-2';
});

await step('GET 401 且 refresh 成功但重试仍 401：登出、不调用 projects-save、返回 false', async () => {
  const cloud = [project('a', 'A', 100)];
  const env = makeEnv({ cloud, local: [], get: ['401', '401'], refresh: 'ok' });
  const ok = await env.auth.syncNow();
  assert(ok === false, '二次 401 应返回 false');
  assert(env.gets().length === 2, '应 GET 2 次: ' + env.gets().length);
  assert(env.saves().length === 0, '二次 401 不应上传: ' + env.saves().length);
  assert(env.getAuth() === null, '二次 401 应登出');
  return 'GET=2 refresh=1 SAVE=0 false + logout';
});

await step('上传失败（502 / 网络异常 / 401 refresh 失败）：syncNow 返回 false，云端不被破坏', async () => {
  const notes = [];
  for (const mode of ['502', 'network', '401']) {
    const cloud = [project('a', 'A', 100), project('b', 'B', 100), project('c', 'C', 100)];
    const local = [project('g', 'G', 200)];
    const env = makeEnv({ cloud, local, save: mode, refresh: 'fail' });
    const ok = await env.auth.syncNow();
    assert(ok === false, mode + ' 上传失败应返回 false: ' + ok);
    assert(ids(env.cloud()) === 'a,b,c', mode + ' 上传失败云端仍应 3 条: ' + ids(env.cloud()));
    assert(env.saves().length >= 1, mode + ' 应尝试过 projects-save');
    notes.push(mode + ':false/SAVE=' + env.saves().length + '/cloud=3');
  }
  return notes.join('；');
});

await step('未登录：syncNow 返回 false、syncProjects 直接 resolve，均不发任何请求', async () => {
  const env = makeEnv({ auth: false, cloud: [project('a', 'A', 100)], local: null });
  const ok = await env.auth.syncNow();
  assert(ok === false, '未登录 syncNow 应返回 false');
  await env.auth.syncProjects();
  assert(env.calls.length === 0, '未登录不应发请求: ' + JSON.stringify(env.calls.map((c) => c.action)));
  return 'syncNow=false；GET=0 SAVE=0';
});

const passed = results.filter((r) => r.pass).length;
const failed = results.length - passed;
console.log('\n==== AUTH-GATE SYNC TEST: ' + passed + ' passed, ' + failed + ' failed ====');
process.exit(failed ? 1 : 0);
