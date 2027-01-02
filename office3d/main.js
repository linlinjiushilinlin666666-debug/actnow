// ActNow · AI 协作办公室 3D 场景（真实数据投影，无演示数字）
// 由 office.html 引入；对外接口 window.Office3D = { setState(state), focus(view), onSelect(pick), ready, failed }
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import * as D from './data.js';
import { buildWorld } from './world.js';
import { createAvatar, poseAvatar, createParcel, createLabelSprite } from './avatar.js';

const FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';
const CAM_VIEWS = {
  overview: { pos: [16.6, 13.6, 22.2], target: [0.3, 0.9, 0.6] },
  overviewMobile: { pos: [15.5, 12.8, 24.5], target: [0.3, 4.5, 0.6] },
  overviewMobileTall: { pos: [17.5, 14.5, 28.5], target: [0.3, 4.5, 0.6] },
  work: { pos: [-4.8, 7.6, 8.4], target: [-5.6, 0.9, -2.2] },
  review: { pos: [9.6, 6.2, 11.6], target: [8.2, 1.1, 2.3] },
  lounge: { pos: [2.6, 5.2, 15.2], target: [1.2, 0.9, 7.0] },
};

const api = {
  ready: false, failed: false, reason: '', onSelect: null,
  setState() {}, focus() {},
  // 气泡锚点：相对 #office3d 画布的 CSS 像素坐标（WebGL 不可用时返回 {}，由 office.js 降级成静态卡片）
  getAgentAnchors() { return {}; },
  // 相机移动 / 缩放 / resize 时通知（office.js 据此更新气泡位置，不必每帧重建 DOM）
  onViewChange() { return () => {}; },
  getSpriteInfo() { return {}; },
};
window.Office3D = api;

const canvas = document.getElementById('office3d');
const forceNoGl = /[?&]nogl=1(?:&|$)/.test(location.search || '');
let renderer = null;
if (!forceNoGl) {
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch (e) {
    renderer = null;
  }
}
if (!renderer) {
  api.failed = true;
  api.reason = forceNoGl ? '已通过 ?nogl=1 强制关闭 WebGL（降级模式）' : '当前环境不支持 WebGL';
  if (canvas) canvas.style.display = 'none';
}
if (renderer) {
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
// 软件渲染（SwiftShader/llvmpipe）降载：低像素比 + 关阴影，避免无 GPU 环境卡死/黑屏
try {
  const dbg = renderer.getContext().getExtension('WEBGL_debug_renderer_info');
  const rname = dbg ? String(renderer.getContext().getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
  if (/swiftshader|llvmpipe|software/i.test(rname)) {
    renderer.setPixelRatio(0.6);
    renderer.shadowMap.enabled = false;
    api.softwareRenderer = true;
  }
} catch (e) { /* 探测失败按硬件渲染处理 */ }
renderer.setSize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x060a18);
scene.fog = new THREE.Fog(0x101836, 38, 100);

const camera = new THREE.PerspectiveCamera(38, (canvas.clientWidth || 1) / (canvas.clientHeight || 1), 0.1, 320);
function isMobileStage() {
  const w = canvas.clientWidth || window.innerWidth || 0;
  const h = canvas.clientHeight || window.innerHeight || 1;
  return w > 0 && w / h < 1.15;
}
let currentView = 'overview';
function viewOf(name) {
  if (name === 'overview' && isMobileStage()) {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    return w / h < 0.85 ? CAM_VIEWS.overviewMobileTall : CAM_VIEWS.overviewMobile;
  }
  return CAM_VIEWS[name] || CAM_VIEWS.overview;
}
camera.position.set(...viewOf('overview').pos);

const controls = new OrbitControls(camera, canvas);
controls.target.set(...viewOf('overview').target);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 6;
controls.maxDistance = 46;
controls.minPolarAngle = 0.3;
controls.maxPolarAngle = 1.42;
controls.minAzimuthAngle = -0.45;
controls.maxAzimuthAngle = 1.45;
controls.update();

const world = buildWorld(scene);

// ---------------------------------------------------------------- 工位上的真实 Agent
const runtimes = {}; // id -> { cfg, avatar, seat, screen, labelText, sprite, ... }
const pickables = [];
// 形象 PNG（1024×1024 RGBA，Muse 终检版）：人物占画面高 77.8%，顶部留白 9.2%，脚底留白 13.0%，水平居中 50%。
// 取 SPRITE_SCALE=2.544 → 人物高约 1.98 世界单位；SPRITE_BASE_Y=0.942 使脚底落在 y=0。
// SPRITE_SCALE*(0.5-0.092)=1.038 为头顶到 Sprite 中心的距离，故头顶世界高度 ≈ 1.98（气泡锚点取此点）。
const SPRITE_SCALE = 2.544;
const SPRITE_BASE_Y = 0.942;
const AGENT_ANCHOR_Y = SPRITE_BASE_Y + SPRITE_SCALE * (0.5 - 0.092); // ≈ 1.98：立绘头顶中心（不是脚底/桌位/舞台中心）
const texLoader = new THREE.TextureLoader();
const MODEL_SCALE = 1.09; // 模型包围盒高约1.82（含耳/呆毛）→ 头顶约1.98，与之前 PNG 立绘一致

// 优先把 Muse 提供的透明 PNG（/assets/office/agents/{id}.png）作为站立 Sprite 贴在小人位置；
// 加载失败时保持程序生成的 3D 小人（不白屏、不影响点击热区 / 名称标签 / 在岗状态）。
// 优先用 office-agent-models.js 的真 3D 模型；模块缺失/create 抛错时回退 PNG Sprite，再失败保留程序小人。
function tryBuildAgentModel(rt) {
  if (!rt || !rt.avatar || !renderer) return false;
  const lib = typeof window !== 'undefined' ? window.OfficeAgentModels : null;
  if (!lib || typeof lib.create !== 'function') return false;
  try {
    const model = lib.create(rt.cfg.id, THREE);
    if (!model) return false;
    model.scale.setScalar(MODEL_SCALE);
    model.rotation.y = Math.PI; // avatar 已转 PI 面向审核台；模型本地面朝 +z，转回面朝镜头/工位前方
    rt.avatar.add(model);
    rt.avatar.updateMatrixWorld(true);
    const bbox = new THREE.Box3().setFromObject(model);
    const headObj = model.userData && model.userData.head;
    const headWorld = new THREE.Vector3();
    if (headObj) headObj.getWorldPosition(headWorld);
    rt.model = model;
    rt.headTopY = bbox.max.y;
    rt.headTopOffset = Math.max(0, bbox.max.y - (headWorld.y || bbox.max.y));
    rt.modelBase = {
      armLz: model.userData.armL ? model.userData.armL.rotation.z : 0,
      armRz: model.userData.armR ? model.userData.armR.rotation.z : 0,
      armLx: model.userData.armL ? model.userData.armL.rotation.x : 0,
      armRx: model.userData.armR ? model.userData.armR.rotation.x : 0,
    };
    model.traverse((o) => {
      if (o.isMesh) { o.userData.pick = { kind: 'agent', id: rt.cfg.id }; pickables.push(o); }
    });
    if (rt.avatar.userData.rig) rt.avatar.userData.rig.visible = false;
    if (rt.avatar.userData.ring) rt.avatar.userData.ring.visible = false;
    return true;
  } catch (e) {
    rt.modelFailed = true;
    return false;
  }
}

function tryLoadAgentSprite(rt) {
  if (!rt || !rt.avatar || !renderer) return;
  const url = '/assets/office/agents/' + encodeURIComponent(rt.cfg.id) + '.png';
  texLoader.load(url, (tex) => {
    try {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 4);
      const mat = new THREE.SpriteMaterial({
        map: tex, transparent: true, alphaTest: 0.06, depthWrite: false, toneMapped: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.scale.set(SPRITE_SCALE, SPRITE_SCALE, 1);
      sp.position.set(0, SPRITE_BASE_Y, 0);
      sp.renderOrder = 2;
      rt.avatar.add(sp);
      rt.sprite = sp;
      // 隐藏程序生成的小人身体与脚下光环，保留名字标签和点击热区
      if (rt.avatar.userData.rig) rt.avatar.userData.rig.visible = false;
      if (rt.avatar.userData.ring) rt.avatar.userData.ring.visible = false;
    } catch (e) { rt.spriteFailed = true; }
  }, undefined, () => { rt.spriteFailed = true; });
  rt.spriteFailed = false;
}

function addHitMesh(group, pick) {
  const hit = new THREE.Mesh(
    new THREE.CylinderGeometry(0.7, 0.7, 2.7, 10),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false })
  );
  hit.position.y = 1.25;
  hit.userData.pick = pick;
  group.add(hit);
  pickables.push(hit);
}

for (const cfg of D.AGENTS) {
  const seat = D.seatOf(cfg.desk);
  if (cfg.unassigned) {
    // 未分派工位：只有工位牌，不放假员工
    const plate = createLabelSprite();
    plate.position.set(seat.x, 1.9, seat.z);
    plate.userData.draw('未分派', '#5b6684');
    scene.add(plate);
    runtimes[cfg.id] = { cfg, avatar: null, seat, unassigned: true };
    continue;
  }
  const avatar = createAvatar({ color: cfg.color, accessory: cfg.accessory });
  avatar.position.set(seat.x, 0, seat.z);
  avatar.rotation.y = Math.PI; // 面向审核台方向
  avatar.userData.label.userData.draw(cfg.name, cfg.color);
  avatar.userData.label.position.y = 2.16;
  avatar.userData.pick = { kind: 'agent', id: cfg.id };
  addHitMesh(avatar, { kind: 'agent', id: cfg.id });
  scene.add(avatar);
  runtimes[cfg.id] = { cfg, avatar, seat, screen: world.desks[cfg.desk % world.desks.length].screen, online: false, working: false, phase: cfg.desk * 1.7 };
  if (!tryBuildAgentModel(runtimes[cfg.id])) tryLoadAgentSprite(runtimes[cfg.id]);
}

// ---------------------------------------------------------------- 审核官（你）
const bossAvatar = createAvatar({ color: D.BOSS.color, accessory: D.BOSS.accessory });
bossAvatar.position.set(D.BOSS.x, 0, D.BOSS.z);
bossAvatar.rotation.y = Math.PI * 0.92;
bossAvatar.userData.label.userData.draw('你 · 审核官', '#ffc857');
bossAvatar.userData.label.position.y = 2.2;
addHitMesh(bossAvatar, { kind: 'boss', id: 'owner' });
scene.add(bossAvatar);

// ---------------------------------------------------------------- 访客（羊毛同事 Agent）
const visitors = [];
D.VISITOR_SLOTS.forEach((slot, i) => {
  const v = createAvatar({ color: '#3ee08f', accessory: i === 0 ? 'headset' : 'glasses' });
  v.position.set(slot.x, 0, slot.z);
  v.rotation.y = slot.yaw;
  v.userData.label.userData.draw('羊毛同事 · 访客', '#3ee08f');
  v.userData.label.position.y = 2.2;
  addHitMesh(v, { kind: 'visitor', id: 'visitor-' + i });
  v.visible = false;
  scene.add(v);
  visitors.push(v);
});

// ---------------------------------------------------------------- 待你确认 / 待审核反馈的包裹（审核台等候位）
const parcels = [];
const parcelLayer = new THREE.Group();
scene.add(parcelLayer);

function clearParcels() {
  for (const p of parcels) {
    parcelLayer.remove(p.group);
    for (const m of p.pickables) { const i = pickables.indexOf(m); if (i >= 0) pickables.splice(i, 1); }
  }
  parcels.length = 0;
}

// ---------------------------------------------------------------- 屏幕绘制
function clip(ctx, text, maxW) {
  let s = String(text || '');
  if (ctx.measureText(s).width <= maxW) return s;
  while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
  return s + '…';
}

function paintDesk(rt, agent) {
  if (!rt || !rt.screen) return;
  const ctx = rt.screen.ctx, w = 512, h = 312;
  const accent = rt.cfg.color || '#8fb3ff';
  ctx.fillStyle = '#0b1020'; ctx.fillRect(0, 0, w, h);
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, 'rgba(90,140,255,0.16)'); g.addColorStop(1, 'rgba(10,14,28,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  // 顶部角色条
  ctx.fillStyle = accent; ctx.fillRect(0, 0, w, 8);
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.fillStyle = '#f3f6ff'; ctx.font = `800 46px ${FONT}`;
  ctx.fillText(clip(ctx, rt.cfg.name, 300), 28, 62);
  ctx.font = `600 22px ${FONT}`; ctx.fillStyle = 'rgba(200,215,255,0.72)';
  ctx.fillText(clip(ctx, rt.cfg.role, 440), 28, 108);
  const online = !!(agent && agent.online);
  const statusLabel = !agent ? '离线' : online ? (agent.status === 'working' ? '工作中' : '在线') : '离线';
  ctx.fillStyle = online ? 'rgba(62,224,143,0.16)' : 'rgba(143,156,184,0.14)';
  ctx.beginPath(); ctx.roundRect ? ctx.roundRect(28, 136, 150, 40, 20) : ctx.rect(28, 136, 150, 40); ctx.fill();
  ctx.fillStyle = online ? '#3ee08f' : '#8fa3c8';
  ctx.beginPath(); ctx.arc(52, 156, 7, 0, Math.PI * 2); ctx.fill();
  ctx.font = `700 22px ${FONT}`; ctx.fillText(statusLabel, 68, 157);
  // 当前任务
  const task = agent && agent.currentTask ? agent.currentTask : (online ? '在岗，暂无上报任务' : '未上报心跳（离线）');
  ctx.font = `600 21px ${FONT}`; ctx.fillStyle = 'rgba(220,230,255,0.86)';
  ctx.fillText(clip(ctx, task, 456), 28, 206);
  ctx.strokeStyle = 'rgba(140,160,215,0.25)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(28, 232); ctx.lineTo(w - 28, 232); ctx.stroke();
  // 数据条（仅装饰性显示在线状态，不代表任何假数字）
  const bars = 18;
  for (let i = 0; i < bars; i++) {
    const bh = online ? 10 + ((i * 37 + rt.cfg.desk * 13) % 38) : 5;
    ctx.fillStyle = online ? 'rgba(120,180,255,0.5)' : 'rgba(120,140,190,0.18)';
    ctx.fillRect(28 + i * 25, 276 - bh, 14, bh);
  }
  rt.screen.tex.needsUpdate = true;
}

function paintBoard(state) {
  const ctx = world.board.ctx, W = 1440, H = 700;
  ctx.fillStyle = '#0a0f20'; ctx.fillRect(0, 0, W, H);
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, 'rgba(90,140,255,0.18)'); g.addColorStop(1, 'rgba(255,180,72,0.06)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffd98a'; ctx.font = `800 44px ${FONT}`;
  ctx.fillText('ActNow · AI 协作办公室', 48, 62);
  ctx.fillStyle = 'rgba(200,215,255,0.72)'; ctx.font = `600 22px ${FONT}`;
  ctx.fillText('真实项目记录 · 真实 Agent 心跳 · 真实待确认 / 待审核反馈（无演示数据）', 48, 106);
  const k = (state && state.kpis) || {};
  const kpis = [
    ['进行中项目', k.activeProjects || 0, '#5aa7ff'],
    ['待你确认', k.pendingOwner || 0, '#ffb648'],
    ['待审核反馈', k.pendingFeedback || 0, '#3ee08f'],
    ['阻塞项', k.blocked || 0, '#fb7185'],
    ['即将到期', k.dueSoon || 0, '#a78bfa'],
  ];
  const cw = 258, gap = 16, x0 = 48, y0 = 144, ch = 116;
  kpis.forEach(([label, val, color], i) => {
    const x = x0 + i * (cw + gap);
    ctx.fillStyle = 'rgba(16,22,44,0.86)'; ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y0, cw, ch, 18) : ctx.rect(x, y0, cw, ch); ctx.fill(); ctx.stroke();
    ctx.fillStyle = color; ctx.font = `800 52px ${FONT}`; ctx.fillText(String(val), x + 22, y0 + 52);
    ctx.fillStyle = 'rgba(210,222,255,0.82)'; ctx.font = `600 22px ${FONT}`; ctx.fillText(label, x + 22, y0 + 92);
  });
  // 项目队列
  const projects = (state && state.projects) || [];
  ctx.fillStyle = 'rgba(210,222,255,0.72)'; ctx.font = `700 24px ${FONT}`;
  ctx.fillText('项目队列（来自账号项目记录）', 48, 306);
  if (!projects.length) {
    ctx.fillStyle = 'rgba(170,185,225,0.7)'; ctx.font = `600 24px ${FONT}`;
    ctx.fillText('还没有项目记录：到「项目记录」新建后，这里会实时出现。', 48, 356);
  }
  projects.slice(0, 6).forEach((p, i) => {
    const y = 346 + i * 52;
    ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.03)' : 'rgba(255,255,255,0.055)';
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(48, y - 22, 1344, 44, 10) : ctx.rect(48, y - 22, 1344, 44); ctx.fill();
    ctx.fillStyle = p.completed ? '#3ee08f' : '#ffb648';
    ctx.beginPath(); ctx.arc(74, y, 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#eef3ff'; ctx.font = `700 24px ${FONT}`;
    ctx.fillText(clip(ctx, p.name, 560), 96, y);
    ctx.fillStyle = 'rgba(170,190,235,0.8)'; ctx.font = `600 21px ${FONT}`;
    const sp = p.stepsProgress || {};
    const right = (p.completed ? '已完成' : '进行中') + ' · 步骤 ' + (sp.done || 0) + '/' + (sp.total || 0) + (p.nextDate ? ' · 关键日 ' + p.nextDate : '');
    ctx.fillText(right, 700, y);
  });
  world.board.tex.needsUpdate = true;
}

// ---------------------------------------------------------------- 气泡锚点投影（相对 #office3d 画布 CSS 像素）
const anchorVec = new THREE.Vector3();
// 锚点射线遮挡：相机->头顶视线被不透明场景物体挡住时隐藏气泡，恢复后重新显示。
// 排除：Agent 自身/老板/访客模型、包裹层、透明材质（玻璃/命中盒/光晕）、地面类大平面、Sprite/线条。
let occluders = null;
function collectOccluders() {
  const skipRoots = new Set();
  for (const id in runtimes) if (runtimes[id].avatar) skipRoots.add(runtimes[id].avatar);
  if (typeof bossAvatar !== 'undefined') skipRoots.add(bossAvatar);
  if (typeof visitors !== 'undefined') for (const v of visitors) skipRoots.add(v);
  if (typeof parcelLayer !== 'undefined') skipRoots.add(parcelLayer);
  const list = [];
  scene.traverse((o) => {
    if (!o.isMesh || !o.visible) return;
    let p = o;
    while (p) { if (skipRoots.has(p)) return; p = p.parent; }
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (mats.some((m) => !m || m.transparent || (m.opacity !== undefined && m.opacity < 0.9))) return;
    const bb = new THREE.Box3().setFromObject(o);
    const size = bb.getSize(new THREE.Vector3());
    if (bb.max.y < 0.35) return; // 地面/地毯/底座不算遮挡
    if (size.x > 18 && size.z > 12) return; // 背景大平面
    list.push(o);
  });
  return list;
}
const occRay = new THREE.Raycaster();
const occDir = new THREE.Vector3();
let occCache = { at: 0, map: {} };
function anchorOccluded(id, headWorld) {
  const now = Date.now();
  if (now - occCache.at > 200) occCache = { at: now, map: {} };
  if (id in occCache.map) return occCache.map[id];
  if (!occluders) occluders = collectOccluders();
  occDir.copy(headWorld).sub(camera.position);
  const dist = occDir.length();
  occRay.set(camera.position, occDir.normalize());
  occRay.far = dist - 0.35; // 头顶前 0.35 内的命中（自身桌面边缘等）不算遮挡
  const hits = occRay.intersectObjects(occluders, false);
  const occluded = hits.length > 0;
  if (occluded) { const h = hits[0]; occCache.map[id + ':by'] = h.object.geometry.type + '@' + h.point.x.toFixed(2) + ',' + h.point.y.toFixed(2) + ',' + h.point.z.toFixed(2) + ' d=' + h.distance.toFixed(2) + '/' + dist.toFixed(2); }
  occCache.map[id] = occluded;
  return occluded;
}
function getAgentAnchors() {
  if (!renderer || !canvas) return {};
  const w = canvas.clientWidth || 0, h = canvas.clientHeight || 0;
  if (!w || !h) return {};
  const out = {};
  for (const cfg of D.AGENTS) {
    const rt = runtimes[cfg.id];
    if (!rt || rt.unassigned || !rt.avatar) continue;
    // 锚点 = 真实模型头顶中心：head 世界坐标 + 包围盒顶部偏移（回退 Sprite/小人时用立绘头顶高）
    let headTopY = AGENT_ANCHOR_Y;
    if (rt.model && rt.model.userData && rt.model.userData.head) {
      rt.model.userData.head.getWorldPosition(anchorVec);
      anchorVec.y += rt.headTopOffset || 0;
      headTopY = anchorVec.y;
    } else {
      anchorVec.set(rt.avatar.position.x, AGENT_ANCHOR_Y, rt.avatar.position.z);
    }
    const headWorld = anchorVec.clone();
    anchorVec.project(camera);
    const ndcX = anchorVec.x, ndcY = anchorVec.y, ndcZ = anchorVec.z;
    const x = (ndcX * 0.5 + 0.5) * w;
    const y = (-ndcY * 0.5 + 0.5) * h;
    // 锚点在相机视锥外（被裁掉/在身后）时标记不可见：前端据此隐藏气泡，而不是把它挪到屏幕底部
    const inFrustum = isFinite(x) && isFinite(y) && ndcZ >= -1 && ndcZ <= 1 && ndcX >= -1 && ndcX <= 1 && ndcY >= -1 && ndcY <= 1;
    const visible = inFrustum && !anchorOccluded(cfg.id, headWorld);
    out[cfg.id] = { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100, visible, headY: Math.round(headTopY * 1000) / 1000, occludedBy: occCache.map[cfg.id + ':by'] || null };
  }
  return out;
}
api.getAgentAnchors = getAgentAnchors;

const viewListeners = [];
api.onViewChange = (cb) => {
  if (typeof cb !== 'function') return () => {};
  viewListeners.push(cb);
  return () => { const i = viewListeners.indexOf(cb); if (i >= 0) viewListeners.splice(i, 1); };
};
let lastViewKey = '';
function viewKeyNow() {
  const mv = camera.matrixWorldInverse.elements;
  const pr = camera.projectionMatrix.elements;
  let k = '';
  for (let i = 0; i < 16; i++) k += Math.round(mv[i] * 10000) / 10000 + ',';
  for (let i = 0; i < 16; i++) k += Math.round(pr[i] * 10000) / 10000 + ',';
  return k;
}
function notifyViewIfChanged() {
  const k = viewKeyNow();
  if (k === lastViewKey) return;
  lastViewKey = k;
  for (const cb of viewListeners) { try { cb(); } catch (e) { /* 单个监听失败不影响场景 */ } }
}
api.getSpriteInfo = () => {
  const o = {};
  for (const cfg of D.AGENTS) {
    const rt = runtimes[cfg.id];
    if (!rt || rt.unassigned) continue;
    o[cfg.id] = rt.model ? 'model' : rt.sprite ? 'sprite' : rt.spriteFailed ? 'fallback' : 'loading';
  }
  return o;
};
api.getModelInfo = api.getSpriteInfo;

// ---------------------------------------------------------------- 状态注入
function setState(state) {
  api._state = state || {};
  const st = api._state;
  const agentsById = {};
  (st.agents || []).forEach((a) => { agentsById[a.id] = a; });

  for (const cfg of D.AGENTS) {
    const rt = runtimes[cfg.id];
    if (!rt || rt.unassigned) continue;
    const a = agentsById[cfg.id] || { online: false, status: 'offline', currentTask: '' };
    rt.online = !!a.online;
    rt.working = a.online && a.status === 'working';
    const dot = rt.online ? cfg.color : '#5b6684';
    rt.avatar.userData.label.userData.draw(cfg.name + ' · ' + (rt.online ? (rt.working ? '工作中' : '在线') : '离线'), dot);
    paintDesk(rt, a);
  }
  paintBoard(st);

  // 审核台等候位：待确认问题（橙）+ 待审核反馈（绿）
  clearParcels();
  const h = st.handoff || {};
  const queue = [];
  (h.pendingQuestions || []).forEach((q, i) => queue.push({ type: 'question', color: 0xffb648, pick: { kind: 'review', tab: 'questions', id: q.messageId }, label: '待确认' }));
  (h.pendingFeedback || []).forEach((f, i) => queue.push({ type: 'feedback', color: 0x3ee08f, pick: { kind: 'review', tab: 'feedback', id: f.id }, label: '待审核反馈' }));
  queue.slice(0, D.SPOTS.length).forEach((item, i) => {
    const spot = D.SPOTS[i];
    const group = createParcel(item.color);
    group.position.set(spot.x, 1.05, spot.z);
    group.scale.setScalar(0.9);
    const picks = [];
    group.traverse((o) => { if (o.isMesh) { o.userData.pick = item.pick; picks.push(o); pickables.push(o); } });
    const label = createLabelSprite();
    label.position.set(0, 0.55, 0);
    label.scale.set(1.15, 0.29, 1);
    label.userData.draw(item.label, '#ffb648');
    group.add(label);
    parcelLayer.add(group);
    parcels.push({ group, pickables: picks, phase: i * 1.3, baseY: 1.05 });
  });

  // 访客区：有真实外部会话（30 分钟内活跃）才出现访客
  const n = Math.min(visitors.length, Math.max(0, Number(h.activeVisitors) || 0));
  visitors.forEach((v, i) => { v.visible = i < n; });
}
api.setState = setState;

// ---------------------------------------------------------------- 镜头预设
let camAnim = null;
function focus(view) {
  currentView = CAM_VIEWS[view] ? view : 'overview';
  const v = viewOf(currentView);
  camAnim = { t: 0, fromPos: camera.position.clone(), toPos: new THREE.Vector3(...v.pos), fromTgt: controls.target.clone(), toTgt: new THREE.Vector3(...v.target) };
}
api.focus = focus;

// ---------------------------------------------------------------- 交互：点击
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let downPt = null;

function pickAt(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(pickables, false);
  for (const hit of hits) {
    const pk = hit.object.userData.pick;
    if (pk && hit.object.visible !== false) return pk;
  }
  return null;
}
canvas.addEventListener('pointerdown', (e) => { downPt = { x: e.clientX, y: e.clientY }; });
canvas.addEventListener('pointerup', (e) => {
  if (!downPt) return;
  const moved = Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y);
  downPt = null;
  if (moved > 6) return;
  const pk = pickAt(e.clientX, e.clientY);
  // 空点击（没点到 Agent / 包裹 / 访客）也通知页面：用于收起展开的气泡
  if (typeof api.onSelect === 'function') api.onSelect(pk || null);
});
canvas.addEventListener('pointermove', (e) => {
  if (downPt) return;
  const pk = pickAt(e.clientX, e.clientY);
  canvas.style.cursor = pk ? 'pointer' : 'grab';
});

// ---------------------------------------------------------------- 自适应尺寸
function resize() {
  const w = canvas.clientWidth || canvas.parentElement.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || canvas.parentElement.clientHeight || window.innerHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  const mobileNow = isMobileStage();
  if (currentView === 'overview' && resize._mobile !== undefined && resize._mobile !== mobileNow && !camAnim) {
    const v = viewOf('overview');
    camera.position.set(...v.pos);
    controls.target.set(...v.target);
  }
  resize._mobile = mobileNow;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
  notifyViewIfChanged();
}
window.addEventListener('resize', resize);
if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) new ResizeObserver(resize).observe(canvas.parentElement);
resize();

// ---------------------------------------------------------------- 渲染循环
let lastT = performance.now();
const clockStart = lastT;
let running = true;
document.addEventListener('visibilitychange', () => { running = !document.hidden; if (running) { lastT = performance.now(); requestAnimationFrame(tick); } });

let lastRenderAt = 0;
function tick(now) {
  if (!running) return;
  requestAnimationFrame(tick);
  // 软件渲染限帧 ~10fps，把主线程还给页面交互（硬件渲染不限）
  if (api.softwareRenderer && now - lastRenderAt < 100) return;
  lastRenderAt = now;
  const dt = Math.min(0.05, (now - lastT) / 1000 || 0.016);
  lastT = now;
  const t = (now - clockStart) / 1000;

  for (const cfg of D.AGENTS) {
    const rt = runtimes[cfg.id];
    if (!rt || !rt.avatar) continue;
    if (rt.model) {
      // 真模型轻柔待机：呼吸起伏 + 点头 + 摆臂（不改位置/朝向，锚点跟随 head 世界坐标）
      const u = rt.model.userData || {};
      const base = rt.modelBase || {};
      // 不做 body 上下浮动：head 世界坐标保持静止，气泡锚点不抖、点击目标稳定
      if (u.head) { u.head.rotation.z = Math.sin(t * 1.1 + rt.phase) * 0.045; u.head.rotation.x = Math.sin(t * 0.9 + rt.phase) * 0.03; }
      if (u.armL) u.armL.rotation.z = (base.armLz || 0) + Math.sin(t * 1.6 + rt.phase) * 0.07;
      if (u.armR) u.armR.rotation.z = (base.armRz || 0) - Math.sin(t * 1.6 + rt.phase) * 0.07;
      if (u.tail) u.tail.rotation.y = Math.sin(t * 2.2 + rt.phase) * 0.25;
    } else if (rt.sprite) {
      // 贴图精灵模式：轻微上下浮动 + 摇摆（保留微动效；不假装额外动作）
      rt.sprite.position.y = SPRITE_BASE_Y + Math.sin(t * 1.7 + rt.phase) * 0.035;
      rt.sprite.material.rotation = Math.sin(t * 0.8 + rt.phase) * 0.018;
    } else {
      poseAvatar(rt.avatar, dt, t + rt.phase, { sit: true, typing: rt.working, lookYaw: Math.sin(t * 0.4 + rt.phase) * 0.16 });
    }
    rt.avatar.position.y = 0;
  }
  poseAvatar(bossAvatar, dt, t, { sit: false, lookYaw: Math.sin(t * 0.5) * 0.28, headY: Math.sin(t * 0.35) * 0.25 });
  visitors.forEach((v, i) => { if (v.visible) poseAvatar(v, dt, t + i * 1.4, { sit: false, lookYaw: Math.sin(t * 0.7 + i) * 0.3 }); });

  for (const p of parcels) {
    p.group.position.y = p.baseY + Math.sin(t * 1.9 + p.phase) * 0.09;
    p.group.rotation.y = t * 0.9 + p.phase;
  }

  if (camAnim) {
    camAnim.t = Math.min(1, camAnim.t + dt * 1.6);
    const k = 1 - Math.pow(1 - camAnim.t, 3);
    camera.position.lerpVectors(camAnim.fromPos, camAnim.toPos, k);
    controls.target.lerpVectors(camAnim.fromTgt, camAnim.toTgt, k);
    if (camAnim.t >= 1) camAnim = null;
  }
  controls.update();
  renderer.render(scene, camera);
  notifyViewIfChanged();
}

paintBoard({ projects: [], kpis: {} });
api.ready = true;
requestAnimationFrame(tick);
}

