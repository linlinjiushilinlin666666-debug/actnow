// AI 协作办公室 · 3D 舞台透明立绘 Sprite 五视口截图与几何走查（系统 Chrome headless）
// 运行：node scripts/office/sprite-five-viewport-check.mjs
// 输出：docs/office-visual-v3/sprite-{1440x900,1024x768,980x700,393x852,360x800}.png + sprite-1440x900-doubao-open.png + sprite-five-viewport.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startRuntime } from '../handoff/runtime.mjs';
import { BUBBLE_PROJECT } from './fixtures.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../..');
const OUT = path.join(REPO, 'docs/office-visual-v3');
fs.mkdirSync(OUT, { recursive: true });
const EMAIL = 'office-sprite-check@test.local';
const PWD = 'Passw0rd!23';
const VPS = [
  { width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 980, height: 700 },
  { width: 393, height: 852 }, { width: 360, height: 800 },
];
const rt = await startRuntime({});
const BASE = rt.pagesUrl;
rt.supabase.createConfirmedUser(EMAIL, PWD, [BUBBLE_PROJECT]);
const token = rt.supabase.signIn(EMAIL, PWD).access_token;
const chromeCandidates = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);
const chromePath = chromeCandidates.find((p) => { try { return fs.existsSync(p); } catch (e) { return false; } });
const browser = await chromium.launch({ ...(chromePath ? { executablePath: chromePath } : {}), headless: true, args: ['--no-sandbox'] });
const errors = [];
const report = { at: new Date().toISOString(), browser: chromePath || 'playwright-chromium', viewports: [] };

function overlaps(list) {
  const out = [];
  const eps = 1.2;
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const A = list[i], B = list[j];
    if (!A.visible || !B.visible) continue;
    const ox = Math.min(A.rect.r, B.rect.r) - Math.max(A.rect.l, B.rect.l);
    const oy = Math.min(A.rect.b, B.rect.b) - Math.max(A.rect.t, B.rect.t);
    if (ox > eps && oy > eps) out.push(A.agent + '/' + B.agent);
  }
  return out;
}

try {
  for (const vp of VPS) {
    const ctx = await browser.newContext({ viewport: vp, serviceWorkers: 'block' });
    ctx.setDefaultTimeout(60000);
    await ctx.route('**/*', (route) => {
      const u = route.request().url();
      if (u.startsWith(BASE) || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
      return route.abort();
    });
    await ctx.addInitScript(([tk, em]) => { try { localStorage.setItem('actnow-auth-v1', JSON.stringify({ accessToken: tk, refreshToken: 'rt_seed', email: em })); } catch (e) { /* ignore */ } }, [token, EMAIL]);
    const pg = await ctx.newPage();
    const pageErrors = [];
    pg.on('pageerror', (e) => pageErrors.push('pageerror: ' + e.message));
    pg.on('console', (m) => { if (m.type() === 'error') { const t = m.text(); if (!/ERR_ABORTED|Failed to load resource|net::ERR/.test(t)) pageErrors.push('console: ' + t); } });
    await pg.goto(BASE + '/office.html?poll=600000', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await pg.waitForFunction(() => window.__actnowOfficeTest && window.__actnowOfficeTest.state().data, null, { timeout: 60000 });
    await pg.waitForFunction(() => { const si = window.Office3D && window.Office3D.getSpriteInfo ? window.Office3D.getSpriteInfo() : {}; return ['doubao', 'workbuddy', 'muse-1', 'muse-2'].every((id) => si[id] === 'sprite'); }, null, { timeout: 60000 });
    await pg.waitForTimeout(600);
    const info = await pg.evaluate(() => {
      const stage = document.querySelector('.of-stage').getBoundingClientRect();
      const list = Array.from(document.querySelectorAll('#ofBubbles .of-bubble')).map((e) => {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        const cap = e.querySelector('.of-bubble-cap');
        return {
          agent: e.getAttribute('data-agent'), open: e.getAttribute('data-open') === 'true', cls: e.className,
          rect: { l: r.left - stage.left, t: r.top - stage.top, r: r.right - stage.left, b: r.bottom - stage.top },
          visible: !e.classList.contains('of-bubble--covered') && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0,
          text: (cap ? cap.innerText : e.innerText).replace(/\s+/g, ' ').trim(),
        };
      });
      const img = document.querySelector('#ofTeamList .of-agent-ava img');
      const scriptTags = Array.from(document.querySelectorAll('script[src]')).map((s) => s.getAttribute('src'));
      return {
        sprites: window.Office3D.getSpriteInfo(), anchors: window.Office3D.getAgentAnchors(),
        modelLib: typeof window.OfficeAgentModels !== 'undefined',
        modelScript: scriptTags.filter((s) => /office-agent-models/.test(s || '')),
        teamRows: document.querySelectorAll('#ofTeamList .of-agent').length,
        teamTitle: document.getElementById('ofTeamOnline').textContent,
        avatarOk: !!img && img.complete && img.naturalWidth === 1024 && img.parentNode.classList.contains('is-loaded'),
        stage: { w: stage.width, h: stage.height }, bubbles: list,
        scrollW: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), innerW: window.innerWidth,
        ready: !!(window.Office3D && window.Office3D.ready),
      };
    });
    const spriteVals = Object.values(info.sprites);
    const spriteOk = Object.keys(info.sprites).length === 4 && spriteVals.every((v) => v === 'sprite');
    const anchorsOk = Object.keys(info.anchors).length === 4 && Object.values(info.anchors).every((a) => a.visible && a.headY > 1.8 && a.headY < 2.2);
    const ov = overlaps(info.bubbles);
    const checks = {
      spriteOk, anchorsOk, overlapFree: ov.length === 0, noHScroll: info.scrollW <= info.innerW + 1,
      noModel: !info.modelLib && info.modelScript.length === 0, team4: info.teamRows === 4 && info.avatarOk,
      ready: info.ready === true, consoleErrors: pageErrors.length === 0,
    };
    const pass = Object.values(checks).every(Boolean);
    const shot = 'sprite-' + vp.width + 'x' + vp.height + '.png';
    await pg.screenshot({ path: path.join(OUT, shot) });
    let openCheck = null;
    if (vp.width === 1440) {
      await pg.evaluate(() => window.__actnowOfficeTest.bubbleOpenAgent('doubao'));
      await pg.waitForSelector('.of-bubble[data-agent="doubao"][data-open="true"]', { timeout: 30000 });
      await pg.waitForTimeout(500);
      const openInfo = await pg.evaluate(() => {
        const e = document.querySelector('.of-bubble[data-agent="doubao"]');
        const a = window.Office3D.getAgentAnchors().doubao;
        const r = e.getBoundingClientRect();
        const st = document.querySelector('.of-stage').getBoundingClientRect();
        const tail = e.querySelector('.of-bubble-tail');
        const tr = tail ? tail.getBoundingClientRect() : null;
        return { open: e.getAttribute('data-open') === 'true', bottom: r.bottom - st.top, anchorY: a.y, tailX: tr ? (tr.left + tr.right) / 2 - st.left : null, anchorX: a.x, scrollW: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth), innerW: window.innerWidth };
      });
      const openOk = openInfo.open && Math.abs(openInfo.bottom - (openInfo.anchorY - 9)) <= 2.5 && Math.abs(openInfo.tailX - openInfo.anchorX) <= 8 && openInfo.scrollW <= openInfo.innerW + 1;
      await pg.screenshot({ path: path.join(OUT, 'sprite-1440x900-doubao-open.png') });
      openCheck = { ...openInfo, pass: openOk };
      if (!openOk) checks.openOk = false;
      else checks.openOk = true;
    }
    console.log((pass && (openCheck ? openCheck.pass : true) ? 'PASS' : 'FAIL') + ' | ' + vp.width + 'x' + vp.height + ' | ' + JSON.stringify({ sprites: info.sprites, anchors: Object.fromEntries(Object.entries(info.anchors).map(([k, v]) => [k, { x: v.x, y: v.y, visible: v.visible, headY: v.headY }])), team: info.teamTitle, overlap: ov, scroll: info.scrollW + '/' + info.innerW, checks, open: openCheck }) );
    report.viewports.push({ vp, shot, checks, ...info, openCheck, pass: pass && (!openCheck || openCheck.pass) });
    if (pageErrors.length) errors.push(vp.width + ': ' + pageErrors.join(' | '));
    await ctx.close();
  }
  fs.writeFileSync(path.join(OUT, 'sprite-five-viewport.json'), JSON.stringify(report, null, 2));
} finally {
  await browser.close().catch(() => {});
  await rt.close().catch(() => {});
}
const allPass = report.viewports.length === VPS.length && report.viewports.every((v) => v.pass) && errors.length === 0;
console.log('\n==== SPRITE FIVE VIEWPORT CHECK: ' + (allPass ? 'ALL PASS' : 'FAILED') + ' (' + report.viewports.length + '/' + VPS.length + ') ====');
process.exit(allPass ? 0 : 1);
