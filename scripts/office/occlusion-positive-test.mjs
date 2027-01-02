// 主管独立验证：真实浏览器中「锚点被不透明物体遮挡 → 气泡隐藏；移除遮挡 → 气泡恢复」
// 说明：不在生产代码留钩子。本测试在内存/临时目录中用 esbuild 构建一个仅测试用的 office3d 包，
// 只在测试包上追加 __testOcclude(id)/__testClearOccluders()，通过真实 scene 添加/移除不透明 Mesh，
// 再走真实 Raycaster + 浏览器 DOM/CSS 验证。生产 office3d.js 不变。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { startRuntime } from '../handoff/runtime.mjs';
import { BUBBLE_PROJECT } from './fixtures.mjs';

const REPO = process.cwd();
const EMAIL = 'office-supervisor@test.local';
const PWD = 'Passw0rd!23';
const OUT = path.join(REPO, 'docs', 'office-occlusion-positive');
fs.mkdirSync(OUT, { recursive: true });

const srcPath = path.join(REPO, 'office3d', 'main.js');
const src = fs.readFileSync(srcPath, 'utf8');
const marker = 'api.getAgentAnchors = getAgentAnchors;';
if (!src.includes(marker)) throw new Error('未找到注入点 marker');
const hook = `
let __testOccluders = [];
api.__testOcclude = (id) => {
  const rt = runtimes[id];
  if (!rt || !rt.avatar) throw new Error('no avatar: ' + id);
  let head = new THREE.Vector3(rt.avatar.position.x, AGENT_ANCHOR_Y, rt.avatar.position.z);
  if (rt.model && rt.model.userData && rt.model.userData.head) {
    rt.model.userData.head.getWorldPosition(head);
    head.y += rt.headTopOffset || 0;
  }
  const pos = camera.position.clone().lerp(head, 0.85);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 1.1), new THREE.MeshBasicMaterial({ color: 0xff3355 }));
  mesh.name = '__test_occluder_' + id;
  mesh.position.copy(pos);
  scene.add(mesh);
  scene.updateMatrixWorld(true);
  occluders = null;
  occCache = { at: 0, map: {} };
  __testOccluders.push(mesh);
  return { id, pos: pos.toArray(), cam: camera.position.toArray(), head: head.toArray() };
};
api.__testClearOccluders = () => {
  for (const m of __testOccluders) scene.remove(m);
  __testOccluders = [];
  scene.updateMatrixWorld(true);
  occluders = null;
  occCache = { at: 0, map: {} };
};
api.getAgentAnchors = getAgentAnchors;`;
const tmpEntry = path.join(REPO, 'office3d', '_occlusion_test_entry.js');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'actnow-occ-'));
const tmpOut = path.join(tmpDir, 'office3d.js');
fs.writeFileSync(tmpEntry, src.replace(marker, hook));
try {
  const esbuild = path.resolve(REPO, '..', 'node_modules', '@esbuild', 'win32-x64', 'esbuild.exe');
  const r = spawnSync(esbuild, [tmpEntry, '--bundle', '--format=iife', '--outfile=' + tmpOut], { cwd: REPO, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('esbuild failed: ' + (r.stderr || r.stdout));
  const testBundle = fs.readFileSync(tmpOut, 'utf8');

  const rt = await startRuntime({});
  const BASE = rt.pagesUrl;
  rt.supabase.createConfirmedUser(EMAIL, PWD, [BUBBLE_PROJECT]);
  const token = rt.supabase.signIn(EMAIL, PWD).access_token;
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  ctx.setDefaultTimeout(60000);
  await ctx.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(BASE)) {
      if (new URL(u).pathname === '/office3d.js') return route.fulfill({ status: 200, contentType: 'application/javascript', body: testBundle });
      return route.continue();
    }
    if (u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    return route.abort();
  });
  await ctx.addInitScript(([tk, em]) => {
    try { localStorage.setItem('actnow-auth-v1', JSON.stringify({ accessToken: tk, refreshToken: 'rt_seed', email: em })); } catch (e) {}
  }, [token, EMAIL]);
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  pg.on('console', (m) => { if (m.type() === 'error') { const t = m.text(); if (!/ERR_ABORTED|Failed to load resource|net::ERR/.test(t)) errs.push('console: ' + t); } });
  await pg.goto(BASE + '/office.html?poll=600000', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await pg.waitForFunction(() => window.__actnowOfficeTest && window.__actnowOfficeTest.state().data, null, { timeout: 90000 });
  await pg.waitForFunction(() => window.Office3D && window.Office3D.ready && typeof window.Office3D.__testOcclude === 'function', null, { timeout: 90000 });
  await pg.waitForFunction(() => Object.values(window.Office3D.getSpriteInfo() || {}).every((x) => x !== 'loading'), null, { timeout: 90000 }).catch(() => {});
  await pg.waitForTimeout(800);

  const state = () => pg.evaluate(() => {
    const a = window.Office3D.getAgentAnchors();
    const bubbles = {};
    for (const e of document.querySelectorAll('#ofBubbles .of-bubble')) {
      const cs = getComputedStyle(e);
      bubbles[e.getAttribute('data-agent')] = {
        hidden: e.classList.contains('of-bubble-hidden'),
        open: e.getAttribute('data-open') === 'true',
        visible: cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.01 && e.getBoundingClientRect().width > 0,
        transform: e.style.transform,
      };
    }
    return { a, bubbles };
  });
  const resize = async () => { await pg.evaluate(() => window.dispatchEvent(new Event('resize'))); await pg.waitForTimeout(350); };
  const results = [];
  const ok = (name, detail) => { results.push({ name, pass: true, detail }); console.log('PASS | ' + name + ' | ' + detail); };
  const assert = (c, m) => { if (!c) throw new Error(m); };

  const s0 = await state();
  assert(Object.values(s0.a).every((a) => a.visible && !a.occludedBy), '初始应全部可见无遮挡: ' + JSON.stringify(s0.a));
  assert(Object.values(s0.bubbles).every((b) => b.visible && !b.hidden), '初始气泡应全显示');

  // 1) 折叠态：注入不透明遮挡物
  const inj = await pg.evaluate(() => window.Office3D.__testOcclude('doubao'));
  await resize();
  const s1 = await state();
  assert(s1.a.doubao.visible === false && !!s1.a.doubao.occludedBy, '遮挡后 doubao 锚点应 visible=false 且有 occludedBy: ' + JSON.stringify(s1.a.doubao));
  assert(s1.bubbles.doubao.hidden && !s1.bubbles.doubao.visible, '遮挡后 doubao 折叠胶囊应隐藏: ' + JSON.stringify(s1.bubbles.doubao));
  assert(['workbuddy', 'muse-1', 'muse-2'].every((id) => s1.a[id].visible && s1.bubbles[id].visible && !s1.bubbles[id].hidden), '未遮挡 Agent 应保持显示');
  assert(s1.a.workbuddy.visible && s1.a['muse-1'].visible && s1.a['muse-2'].visible, '其它锚点不应被误隐藏');
  await pg.screenshot({ path: path.join(OUT, '01-collapsed-doubao-occluded.png') });
  ok('折叠态遮挡隐藏', 'inject=' + JSON.stringify(inj.pos.map((n) => Math.round(n * 100) / 100)) + ' occludedBy=' + s1.a.doubao.occludedBy + '；doubao 胶囊隐藏，其余 3 个保持可见');

  // 2) 移除遮挡物：恢复
  await pg.evaluate(() => window.Office3D.__testClearOccluders());
  await resize();
  const s2 = await state();
  assert(s2.a.doubao.visible === true && !s2.a.doubao.occludedBy, '移除遮挡后 doubao 应恢复可见无遮挡: ' + JSON.stringify(s2.a.doubao));
  assert(s2.bubbles.doubao.visible && !s2.bubbles.doubao.hidden, '移除遮挡后 doubao 胶囊应恢复显示: ' + JSON.stringify(s2.bubbles.doubao));
  assert(Object.values(s2.bubbles).every((b) => b.visible && !b.hidden), '移除遮挡后四个胶囊均应恢复显示');
  await pg.screenshot({ path: path.join(OUT, '02-collapsed-restored.png') });
  ok('折叠态恢复显示', 'doubao 锚点 visible=true occludedBy=null；四个胶囊均恢复可见');

  // 3) 展开态遮挡隐藏与恢复，确认打开状态不丢
  await pg.click('.of-bubble[data-agent="doubao"] .of-bubble-cap');
  await pg.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"]', { timeout: 60000 });
  await pg.waitForTimeout(300);
  await pg.evaluate(() => window.Office3D.__testOcclude('doubao'));
  await resize();
  const s3 = await state();
  assert(s3.a.doubao.visible === false && !!s3.a.doubao.occludedBy, '展开态遮挡后锚点应隐藏');
  assert(s3.bubbles.doubao.hidden && !s3.bubbles.doubao.visible && s3.bubbles.doubao.open, '展开态遮挡后应隐藏且保留 open 状态: ' + JSON.stringify(s3.bubbles.doubao));
  await pg.screenshot({ path: path.join(OUT, '03-expanded-doubao-occluded.png') });
  ok('展开态遮挡隐藏', 'occludedBy=' + s3.a.doubao.occludedBy + '；展开卡片隐藏，open 状态保留');

  await pg.evaluate(() => window.Office3D.__testClearOccluders());
  await resize();
  const s4 = await state();
  assert(s4.a.doubao.visible === true && !s4.a.doubao.occludedBy, '展开态恢复后锚点应可见');
  assert(s4.bubbles.doubao.visible && !s4.bubbles.doubao.hidden && s4.bubbles.doubao.open, '展开态恢复后应重新显示且仍展开: ' + JSON.stringify(s4.bubbles.doubao));
  await pg.screenshot({ path: path.join(OUT, '04-expanded-restored.png') });
  ok('展开态恢复显示', 'doubao 展开卡片重新显示且保持展开');

  assert(errs.length === 0, '浏览器报错: ' + errs.join(' | '));
  ok('控制台/页面错误', '0');
  const passed = results.length, failed = 0;
  console.log(`\n==== OCCLUSION POSITIVE TEST: ${passed} passed, ${failed} failed ====`);
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ at: new Date().toISOString(), passed, failed, results }, null, 2));
  await browser.close();
  process.exit(0);
} finally {
  try { fs.unlinkSync(tmpEntry); } catch (e) {}
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
}
