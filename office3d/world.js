import * as THREE from 'three';
import { AGENTS, DESK_SLOTS, SPOTS, LOUNGE_SPOT, BOSS } from './data.js';
import { makeGlowSprite, roundRect } from './avatar.js';

const FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';

function tex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return { c, ctx, tex: t };
}

function std(color, o = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.08, ...o });
}
function basic(color, o = {}) {
  return new THREE.MeshBasicMaterial({ color, toneMapped: false, ...o });
}
function mesh(geo, mat, x = 0, y = 0, z = 0, cast = true, recv = true) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = cast; m.receiveShadow = recv;
  return m;
}
function box(w, h, d, mat, x = 0, y = 0, z = 0, cast = true, recv = true) {
  return mesh(new THREE.BoxGeometry(w, h, d), mat, x, y, z, cast, recv);
}

// ---------------------------------------------------------------------------
export function buildWorld(scene) {
  const handles = { desks: [], pads: [], beacons: [] };
  const M = {
    wood: std(0x5a4538, { roughness: 0.55, metalness: 0.05 }),
    woodDark: std(0x3a2c2a, { roughness: 0.5, metalness: 0.08 }),
    metal: std(0x2a3350, { roughness: 0.35, metalness: 0.65 }),
    metalDark: std(0x151b2e, { roughness: 0.4, metalness: 0.55 }),
    gold: std(0xd9a04c, { roughness: 0.28, metalness: 0.85, emissive: 0x6b4514, emissiveIntensity: 0.35 }),
    white: std(0xe9edf7, { roughness: 0.6 }),
    dark: std(0x1b2138, { roughness: 0.7 }),
  };

  // ============================ 灯光 ============================
  scene.add(new THREE.HemisphereLight(0x9bb4ff, 0x2a2238, 0.7));
  const key = new THREE.DirectionalLight(0xffe2c2, 2.3);
  key.position.set(15, 20, 13);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -21; key.shadow.camera.right = 21;
  key.shadow.camera.top = 19; key.shadow.camera.bottom = -15;
  key.shadow.camera.near = 2; key.shadow.camera.far = 60;
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 0.03;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x6fa8ff, 0.55);
  fill.position.set(-14, 10, 9);
  scene.add(fill);

  const reviewLight = new THREE.PointLight(0xffb35c, 26, 16, 2);
  reviewLight.position.set(8.3, 4.0, 2.6);
  scene.add(reviewLight);
  const workLight = new THREE.PointLight(0x69cfff, 30, 17, 2);
  workLight.position.set(-5.6, 5.6, -1.2);
  scene.add(workLight);
  const workLight2 = new THREE.PointLight(0x9d8cff, 18, 15, 2);
  workLight2.position.set(-3.0, 4.6, 3.6);
  scene.add(workLight2);
  const loungeLight = new THREE.PointLight(0xffb070, 22, 11, 2);
  loungeLight.position.set(-0.5, 2.9, 7.6);
  scene.add(loungeLight);

  // ============================ 地面 ============================
  const floorTex = tex(1024, 1024, (ctx, w, h) => {
    ctx.fillStyle = '#2b314c';
    ctx.fillRect(0, 0, w, h);
    const cols = ['#2d3350', '#343b5c', '#2a3049', '#394062', '#313859', '#2c3352'];
    const rows = 16, rh = h / rows;
    for (let r = 0; r < rows; r++) {
      let x = -Math.random() * 180;
      while (x < w) {
        const pw = 150 + Math.random() * 190;
        const c = cols[Math.floor(Math.random() * cols.length)];
        ctx.fillStyle = c;
        ctx.fillRect(x + 1.5, r * rh + 1.5, pw - 3, rh - 3);
        // 木纹
        ctx.globalAlpha = 0.05;
        ctx.fillStyle = '#000';
        for (let k = 0; k < 4; k++) ctx.fillRect(x + 6, r * rh + 8 + Math.random() * (rh - 16), pw - 12, 1.2);
        ctx.globalAlpha = 1;
        x += pw;
      }
    }
  });
  floorTex.tex.wrapS = floorTex.tex.wrapT = THREE.RepeatWrapping;
  floorTex.tex.repeat.set(4.6, 3.2);
  const floor = mesh(new THREE.PlaneGeometry(27.6, 19.4), std(0xffffff, { map: floorTex.tex, roughness: 0.62, metalness: 0.18 }), 0, 0, 0.25, false, true);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  // 地板基座
  scene.add(box(27.8, 0.55, 19.6, std(0x0c1022, { roughness: 0.9 }), 0, -0.30, 0.25, false, false));
  // 前沿灯带
  scene.add(box(27.8, 0.035, 0.035, basic(0xffb648), 0, -0.06, 9.97, false, false));

  // 地毯：工位区
  const rugWork = tex(512, 512, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    roundRect(ctx, 0, 0, w, h, 26); ctx.fillStyle = '#39445f'; ctx.fill();
    roundRect(ctx, 16, 16, w - 32, h - 32, 18); ctx.strokeStyle = 'rgba(140,160,205,0.38)'; ctx.lineWidth = 4; ctx.stroke();
    roundRect(ctx, 30, 30, w - 60, h - 60, 12); ctx.strokeStyle = 'rgba(140,160,205,0.16)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = 'rgba(160,180,225,0.08)';
    for (let y = 60; y < h - 40; y += 34) for (let x = 60; x < w - 40; x += 34) {
      ctx.beginPath(); ctx.arc(x + ((Math.floor(y / 34) % 2) ? 17 : 0), y, 2.2, 0, Math.PI * 2); ctx.fill();
    }
  });
  const rugW = mesh(new THREE.PlaneGeometry(11.7, 11.2), std(0xffffff, { map: rugWork.tex, roughness: 0.96, metalness: 0, transparent: true, alphaTest: 0.3 }), -5.55, 0.012, -1.25, false, true);
  rugW.rotation.x = -Math.PI / 2; rugW.receiveShadow = true; scene.add(rugW);

  // 地毯：审核区
  const rugRev = tex(512, 512, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    roundRect(ctx, 0, 0, w, h, 24); ctx.fillStyle = '#3a3047'; ctx.fill();
    roundRect(ctx, 14, 14, w - 28, h - 28, 16); ctx.strokeStyle = 'rgba(255,182,72,0.55)'; ctx.lineWidth = 4; ctx.stroke();
    roundRect(ctx, 28, 28, w - 56, h - 56, 10); ctx.strokeStyle = 'rgba(255,182,72,0.2)'; ctx.lineWidth = 2; ctx.stroke();
    // 斜向暗纹
    ctx.save(); roundRect(ctx, 0, 0, w, h, 24); ctx.clip();
    ctx.strokeStyle = 'rgba(255,255,255,0.035)'; ctx.lineWidth = 10;
    for (let i = -h; i < w + h; i += 44) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + h, h); ctx.stroke(); }
    ctx.restore();
  });
  const rugR = mesh(new THREE.PlaneGeometry(7.5, 6.4), std(0xffffff, { map: rugRev.tex, roughness: 0.95, metalness: 0, transparent: true, alphaTest: 0.3 }), 8.2, 0.012, 1.7, false, true);
  rugR.rotation.x = -Math.PI / 2; scene.add(rugR);

  // 地毯：休息区
  const rugL = tex(512, 384, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    roundRect(ctx, 0, 0, w, h, 22); ctx.fillStyle = '#4c3540'; ctx.fill();
    roundRect(ctx, 14, 14, w - 28, h - 28, 14); ctx.strokeStyle = 'rgba(240,180,110,0.55)'; ctx.lineWidth = 4; ctx.stroke();
    ctx.strokeStyle = 'rgba(240,180,110,0.18)'; ctx.lineWidth = 3;
    for (let x = 60; x < w; x += 70) { ctx.beginPath(); ctx.moveTo(x, 40); ctx.lineTo(x + 50, h / 2); ctx.lineTo(x, h - 40); ctx.stroke(); }
  });
  const rugLm = mesh(new THREE.PlaneGeometry(5.9, 3.5), std(0xffffff, { map: rugL.tex, roughness: 0.96, metalness: 0, transparent: true, alphaTest: 0.3 }), -0.45, 0.013, 7.25, false, true);
  rugLm.rotation.x = -Math.PI / 2; scene.add(rugLm);

  // ============================ 左侧墙 ============================
  scene.add(box(0.32, 5.5, 19.6, std(0x1a2138, { roughness: 0.88 }), -13.85, 2.75, 0.25, false, true));
  scene.add(box(0.08, 1.05, 19.4, std(0x232c4b, { roughness: 0.8 }), -13.66, 0.525, 0.25, false, true));
  scene.add(box(0.05, 0.045, 19.4, basic(0xffb648), -13.64, 1.07, 0.25, false, false));

  // 墙面海报
  const posterA = tex(360, 480, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#101830'); g.addColorStop(1, '#0a0f20');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,200,87,0.8)'; ctx.lineWidth = 4; ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.fillStyle = '#ffc857'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `900 210px ${FONT}`; ctx.fillText('审', w / 2, 215);
    ctx.fillStyle = '#e8ecf8'; ctx.font = `600 22px ${FONT}`; ctx.fillText('DELIVER · REVIEW · SHIP', w / 2, 388);
    ctx.fillStyle = 'rgba(255,255,255,0.4)'; ctx.font = `500 15px ${FONT}`; ctx.fillText('REVIEW OFFICE / EST. 2027', w / 2, 426);
  });
  const posterB = tex(360, 480, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#16233f'); g.addColorStop(1, '#0b1126');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(120,200,255,0.65)'; ctx.lineWidth = 4; ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#f2f5ff'; ctx.font = `900 64px ${FONT}`; ctx.fillText('SHIP IT.', 38, 132);
    ctx.fillStyle = '#ffc857'; ctx.fillText('THEN', 38, 208);
    ctx.fillStyle = '#f2f5ff'; ctx.fillText('SHIP', 38, 284);
    ctx.fillStyle = '#7fd8ff'; ctx.fillText('BETTER.', 38, 360);
    ctx.fillStyle = 'rgba(255,255,255,0.45)'; ctx.font = `500 16px ${FONT}`; ctx.fillText('— 审核官手记 · 第 07 条', 40, 420);
  });
  for (const [t, z] of [[posterA, -3.7], [posterB, 1.4]]) {
    const fr = box(0.05, 2.46, 1.86, M.metalDark, -13.63, 2.95, z, false, false);
    scene.add(fr);
    const p = mesh(new THREE.PlaneGeometry(1.7, 2.28), basic(0xffffff, { map: t.tex }), -13.595, 2.95, z, false, false);
    p.rotation.y = Math.PI / 2;
    scene.add(p);
  }

  // 挂钟（真实时间）
  const clock = tex(256, 256, (ctx, w, h) => {});
  handles.clock = clock;
  handles.drawClock = (d = new Date()) => {
    const ctx = clock.ctx, w = 256, h = 256;
    ctx.clearRect(0, 0, w, h);
    ctx.beginPath(); ctx.arc(128, 128, 120, 0, Math.PI * 2); ctx.fillStyle = '#0e1528'; ctx.fill();
    ctx.lineWidth = 8; ctx.strokeStyle = '#d9a04c'; ctx.stroke();
    ctx.fillStyle = '#9fb0d8'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = `600 24px ${FONT}`;
    ctx.fillText('12', 128, 42); ctx.fillText('6', 128, 214); ctx.fillText('9', 42, 128); ctx.fillText('3', 214, 128);
    for (let i = 0; i < 60; i += 5) {
      const a = (i / 60) * Math.PI * 2;
      ctx.beginPath(); ctx.arc(128 + Math.sin(a) * 100, 128 - Math.cos(a) * 100, 3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(200,215,255,0.5)'; ctx.fill();
    }
    const sec = d.getSeconds(), min = d.getMinutes(), hr = (d.getHours() % 12) + min / 60;
    const hand = (angle, len, width, color) => {
      ctx.save(); ctx.translate(128, 128); ctx.rotate(angle);
      ctx.beginPath(); ctx.moveTo(0, 16); ctx.lineTo(0, -len); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.stroke();
      ctx.restore();
    };
    hand((hr / 12) * Math.PI * 2, 58, 9, '#f2f5ff');
    hand((min / 60) * Math.PI * 2, 86, 6, '#f2f5ff');
    hand((sec / 60) * Math.PI * 2, 96, 2.5, '#ffc857');
    ctx.beginPath(); ctx.arc(128, 128, 8, 0, Math.PI * 2); ctx.fillStyle = '#ffc857'; ctx.fill();
    clock.tex.needsUpdate = true;
  };
  handles.drawClock();
  const clockRim = mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.05, 36), M.metalDark, -13.62, 3.55, 6.9, false, false);
  clockRim.rotation.z = Math.PI / 2; scene.add(clockRim);
  const clockFace = mesh(new THREE.CircleGeometry(0.4, 36), basic(0xffffff, { map: clock.tex }), -13.585, 3.55, 6.9, false, false);
  clockFace.rotation.y = Math.PI / 2; scene.add(clockFace);

  // ============================ 落地窗 ============================
  const glassMat = new THREE.MeshBasicMaterial({ color: 0x86ccff, transparent: true, opacity: 0.055, depthWrite: false, toneMapped: false });
  const glass = mesh(new THREE.PlaneGeometry(18.6, 5.3), glassMat, -4.55, 2.65, -9.15, false, false);
  scene.add(glass);
  for (const x of [-13.7, -9.1, -4.5, 0.1, 4.6]) scene.add(box(0.16, 5.4, 0.2, M.metalDark, x, 2.7, -9.15, false, false));
  scene.add(box(18.6, 0.22, 0.26, M.metalDark, -4.55, 5.36, -9.15, false, false));
  scene.add(box(18.6, 0.16, 0.3, M.metalDark, -4.55, 0.08, -9.15, false, false));
  // 玻璃反光斜条
  const streak = tex(256, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, 'rgba(160,210,255,0)'); g.addColorStop(0.42, 'rgba(160,210,255,0)');
    g.addColorStop(0.5, 'rgba(160,210,255,0.14)'); g.addColorStop(0.56, 'rgba(160,210,255,0)');
    g.addColorStop(1, 'rgba(160,210,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
  for (const [x, w] of [[-9.0, 4.4], [-0.2, 4.2], [-4.4, 4.2]]) {
    const st = mesh(new THREE.PlaneGeometry(w, 5.1), new THREE.MeshBasicMaterial({ map: streak.tex, transparent: true, depthWrite: false, toneMapped: false, opacity: 0.8 }), x, 2.65, -9.1, false, false);
    scene.add(st);
  }

  // ============================ 右侧隔断 + 大屏 ============================
  scene.add(box(9.3, 5.6, 0.32, std(0x121930, { roughness: 0.82 }), 9.05, 2.8, -7.35, false, true));
  for (let x = 5.0; x < 13.6; x += 1.45) {
    if (x > 5.3 && x < 12.8) continue;
    scene.add(box(0.035, 5.3, 0.03, std(0x263152, { roughness: 0.5, metalness: 0.4 }), x, 2.75, -7.18, false, false));
  }
  scene.add(box(9.3, 0.06, 0.05, basic(0xffb648), 9.05, 5.52, -7.17, false, false));
  scene.add(box(9.3, 0.5, 0.08, std(0x1c2440, { roughness: 0.7 }), 9.05, 0.25, -7.17, false, false));
  // 大屏
  scene.add(box(7.62, 3.9, 0.12, std(0x0a0e1c, { roughness: 0.35, metalness: 0.6 }), 9.05, 3.24, -7.15, false, false));
  const board = tex(1440, 700, (ctx, w, h) => { ctx.fillStyle = '#0a0f20'; ctx.fillRect(0, 0, w, h); });
  handles.board = board;
  const boardMesh = mesh(new THREE.PlaneGeometry(7.34, 3.57), basic(0xffffff, { map: board.tex }), 9.05, 3.24, -7.085, false, false);
  scene.add(boardMesh);
  scene.add(box(7.4, 0.028, 0.03, basic(0xffb648), 9.05, 1.26, -7.06, false, false));
  handles.bloomBoard = true;

  // ============================ 工位 ============================
  for (let i = 0; i < 6; i++) {
    const slot = DESK_SLOTS[i];
    const cfg = AGENTS[i];
    const g = buildDesk(i, slot, cfg);
    scene.add(g.group);
    handles.desks.push(g);
  }

  // ============================ 审核台 ============================
  buildReviewZone(scene, handles, M);

  // ============================ 休息区 ============================
  buildLounge(scene, handles, M);

  // ============================ 机柜 ============================
  const rackCanvases = [];
  for (let i = 0; i < 3; i++) {
    const rx = -12.55 + i * 0.92, rz = -8.5;
    scene.add(box(0.84, 2.55, 0.72, std(0x0d1324, { roughness: 0.45, metalness: 0.5 }), rx, 1.275, rz));
    scene.add(box(0.86, 0.06, 0.74, std(0x222c4a, { roughness: 0.4, metalness: 0.5 }), rx, 2.58, rz));
    const rt = tex(128, 384, (ctx, w, h) => { ctx.fillStyle = '#070b16'; ctx.fillRect(0, 0, w, h); });
    const face = mesh(new THREE.PlaneGeometry(0.74, 2.32), basic(0xffffff, { map: rt.tex }), rx, 1.3, rz + 0.362, false, false);
    scene.add(face);
    rackCanvases.push(rt);
  }
  handles.racks = rackCanvases;
  handles.drawRacks = () => {
    for (const rt of rackCanvases) {
      const ctx = rt.ctx, w = 128, h = 384;
      ctx.fillStyle = '#080c18'; ctx.fillRect(0, 0, w, h);
      // 机柜分隔
      ctx.strokeStyle = '#1a2238'; ctx.lineWidth = 3;
      for (let y = 32; y < h; y += 44) { ctx.beginPath(); ctx.moveTo(6, y); ctx.lineTo(w - 6, y); ctx.stroke(); }
      for (let row = 0; row < 8; row++) {
        const y0 = row * 44 + 15;
        for (let k = 0; k < 7; k++) {
          const x = 14 + k * 15;
          const r = Math.random();
          ctx.fillStyle = r < 0.42 ? '#39e08f' : r < 0.62 ? '#63d8ff' : r < 0.74 ? '#ffb648' : '#1c2740';
          ctx.fillRect(x, y0, 7, 4);
          if (r < 0.3) { ctx.fillStyle = 'rgba(57,224,143,0.25)'; ctx.fillRect(x - 2, y0 - 2, 11, 8); }
        }
        // 散热格栅
        ctx.fillStyle = 'rgba(70,90,140,0.22)';
        for (let k = 0; k < 3; k++) ctx.fillRect(14, y0 + 14 + k * 4, 98, 2);
      }
      rt.tex.needsUpdate = true;
    }
  };
  handles.drawRacks();

  // ============================ 绿植 ============================
  for (const [x, z, s] of [[-12.55, 8.6, 1.15], [12.85, 8.45, 1.2], [4.7, -8.2, 1.0], [13.0, -2.2, 0.95], [12.9, 5.9, 0.9], [-3.6, 8.95, 0.88]]) {
    const p = buildPlant(s);
    p.position.set(x, 0, z);
    scene.add(p);
  }

  // ============================ 城市夜景 + 天空 ============================
  buildSkyAndCity(scene, handles);

  // ============================ 空气浮尘 ============================
  const N = 130;
  const pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = -13 + Math.random() * 26;
    pos[i * 3 + 1] = 0.4 + Math.random() * 4.2;
    pos[i * 3 + 2] = -8.4 + Math.random() * 17;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
    color: 0xffd9a8, size: 0.055, transparent: true, opacity: 0.5, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false, sizeAttenuation: true,
  }));
  scene.add(dust);
  handles.dust = dust;

  return handles;
}

// ---------------------------------------------------------------------------
function buildDesk(index, slot, cfg) {
  const group = new THREE.Group();
  group.position.set(slot.x, 0, slot.z);
  const M = {
    top: std(0x5c4738, { roughness: 0.52, metalness: 0.05 }),
    frame: std(0x222a45, { roughness: 0.5, metalness: 0.35 }),
    dark: std(0x141a2e, { roughness: 0.45, metalness: 0.4 }),
  };
  const accent = cfg ? cfg.color : '#ffb648';
  // 桌面
  group.add(box(2.5, 0.09, 1.15, M.top, 0, 0.80, 0));
  group.add(box(2.54, 0.03, 1.19, M.frame, 0, 0.745, 0));
  // 桌腿
  group.add(box(0.09, 0.74, 1.02, M.frame, -1.12, 0.37, 0));
  group.add(box(0.09, 0.74, 1.02, M.frame, 1.12, 0.37, 0));
  group.add(box(2.05, 0.38, 0.05, M.frame, 0, 0.5, -0.42));
  // 抽屉柜
  group.add(box(0.52, 0.6, 0.74, std(0x2a3354, { roughness: 0.55, metalness: 0.25 }), 0.84, 0.42, 0));
  for (let k = 0; k < 2; k++) group.add(box(0.3, 0.03, 0.02, std(0xc9a15a, { roughness: 0.3, metalness: 0.7 }), 0.84, 0.55 - k * 0.24, 0.375, false, false));
  // 桌沿状态灯带
  group.add(box(2.46, 0.028, 0.03, basic(accent), 0, 0.748, 0.585, false, false));

  // 显示器
  const mon = new THREE.Group();
  mon.position.set(-0.46, 0.845, -0.24);
  mon.rotation.y = 0.30;
  homemon(mon);
  const sc = tex(512, 312, (ctx, w, h) => { ctx.fillStyle = '#0b1020'; ctx.fillRect(0, 0, w, h); });
  const screenMat = basic(0xffffff, { map: sc.tex });
  const screen = mesh(new THREE.PlaneGeometry(0.86, 0.524), screenMat, 0, 0.44, 0.036, false, false);
  mon.add(screen);
  group.add(mon);

  // 键盘 / 鼠标
  group.add(box(0.58, 0.025, 0.19, M.dark, 0.34, 0.86, 0.2));
  group.add(box(0.53, 0.012, 0.15, basic(0x2c3a63), 0.34, 0.876, 0.2, false, false));
  const mouse = mesh(new THREE.CapsuleGeometry(0.038, 0.05, 4, 10), M.dark, 0.78, 0.87, 0.19);
  mouse.rotation.x = Math.PI / 2; group.add(mouse);

  // 马克杯
  group.add(mesh(new THREE.CylinderGeometry(0.062, 0.055, 0.115, 16), std(0xf0e6d8, { roughness: 0.5 }), 0.98, 0.905, -0.32));
  group.add(mesh(new THREE.CircleGeometry(0.05, 16), std(0x3b2318, { roughness: 0.4 }), 0.98, 0.9635, -0.32).rotateX(-Math.PI / 2));
  // 文件叠
  group.add(box(0.26, 0.022, 0.32, std(0xe9edf7, { roughness: 0.8 }), 0.98, 0.86, 0.06).rotateY(0.18));
  group.add(box(0.26, 0.018, 0.32, std(0xcfd8ee, { roughness: 0.8 }), 0.965, 0.88, 0.05).rotateY(-0.08));

  // 小盆栽
  group.add(mesh(new THREE.CylinderGeometry(0.085, 0.062, 0.13, 14), std(0xd9d2c5, { roughness: 0.6 }), -1.04, 0.91, -0.34));
  const leafMat = std(0x3fae7a, { roughness: 0.6 });
  for (const [lx, ly, lz, s] of [[0, 0.09, 0, 0.1], [0.06, 0.05, 0.03, 0.075], [-0.06, 0.06, -0.02, 0.08], [0.01, 0.12, -0.05, 0.07]]) {
    const leaf = mesh(new THREE.SphereGeometry(s, 10, 8), leafMat, -1.04 + lx, 0.97 + ly, -0.34 + lz);
    leaf.scale.set(1, 1.2, 0.8); group.add(leaf);
  }

  return { group, screen: { canvas: sc.c, ctx: sc.ctx, tex: sc.tex }, slot, index };
}

function homemon(mon) {
  const dark = std(0x121829, { roughness: 0.4, metalness: 0.5 });
  mon.add(mesh(new THREE.CylinderGeometry(0.14, 0.17, 0.025, 20), dark, 0, 0.012, 0));
  mon.add(box(0.06, 0.25, 0.05, dark, 0, 0.14, -0.04));
  mon.add(box(0.94, 0.60, 0.06, std(0x0b0f1c, { roughness: 0.35, metalness: 0.55 }), 0, 0.44, 0));
}

// ---------------------------------------------------------------------------
function buildReviewZone(scene, handles, M) {
  const RX = 8.3, RZ = 1.9;
  // 桌体
  scene.add(box(3.95, 0.13, 1.42, M.woodDark, RX, 0.855, RZ));
  scene.add(box(3.7, 0.08, 1.3, std(0x1d1826, { roughness: 0.6 }), RX, 0.76, RZ));
  for (const sx of [-1, 1]) scene.add(box(0.16, 0.78, 1.24, std(0x221a2b, { roughness: 0.5, metalness: 0.25 }), RX + sx * 1.82, 0.39, RZ));
  // 正面挡板 + 文字
  scene.add(box(3.5, 0.74, 0.07, std(0x261d30, { roughness: 0.55, metalness: 0.15 }), RX, 0.42, RZ + 0.66));
  const front = tex(1024, 220, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,200,87,0.9)';
    ctx.fillRect(40, 30, 944, 4);
    ctx.fillRect(40, 186, 944, 4);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `800 78px ${FONT}`;
    ctx.fillStyle = '#ffc857';
    ctx.fillText('审 核 台', w / 2 - 110, 108);
    ctx.font = `600 34px ${FONT}`;
    ctx.fillStyle = 'rgba(236,240,255,0.82)';
    ctx.fillText('REVIEW DESK · HUMAN IN THE LOOP', w / 2 + 180, 114);
  });
  const fp = mesh(new THREE.PlaneGeometry(3.3, 0.71), basic(0xffffff, { map: front.tex, transparent: true }), RX, 0.42, RZ + 0.698, false, false);
  scene.add(fp);
  // 金色灯带
  scene.add(box(3.98, 0.032, 0.035, basic(0xffc857), RX, 0.798, RZ + 0.712, false, false));
  scene.add(box(3.98, 0.022, 0.03, basic(0xffc857), RX, 0.922, RZ - 0.715, false, false));

  // 全息操作面
  const holo = tex(720, 260, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, 'rgba(80,215,255,0.28)'); g.addColorStop(1, 'rgba(255,180,72,0.22)');
    roundRect(ctx, 6, 6, w - 12, h - 12, 26); ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = 'rgba(140,225,255,0.6)'; ctx.lineWidth = 3; ctx.stroke();
    ctx.strokeStyle = 'rgba(160,230,255,0.35)'; ctx.lineWidth = 2;
    for (let x = 40; x < w - 40; x += 40) { ctx.beginPath(); ctx.moveTo(x, 30); ctx.lineTo(x, h - 30); ctx.stroke(); }
    for (let y = 50; y < h - 30; y += 40) { ctx.beginPath(); ctx.moveTo(30, y); ctx.lineTo(w - 30, y); ctx.stroke(); }
    ctx.fillStyle = 'rgba(180,240,255,0.9)'; ctx.font = `700 30px ${FONT}`; ctx.textAlign = 'left';
    ctx.fillText('APPROVE  ▸  归档并通知提交人', 36, 46);
    ctx.fillStyle = 'rgba(255,200,120,0.9)';
    ctx.fillText('REJECT   ▸  附意见退回返工', 36, h - 26);
  });
  const holoMesh = mesh(new THREE.PlaneGeometry(2.55, 0.92), new THREE.MeshBasicMaterial({ map: holo.tex, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), RX, 0.925, RZ - 0.05, false, false);
  holoMesh.rotation.x = -Math.PI / 2;
  scene.add(holoMesh);

  // 铭牌
  const np = tex(512, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    roundRect(ctx, 4, 4, w - 8, h - 8, 18); ctx.fillStyle = '#0f1428'; ctx.fill();
    ctx.strokeStyle = '#d9a04c'; ctx.lineWidth = 5; ctx.stroke();
    ctx.fillStyle = '#ffd98a'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `800 58px ${FONT}`; ctx.fillText('首席审核官 · 你', w / 2, h / 2 + 2);
  });
  const npMesh = mesh(new THREE.BoxGeometry(1.12, 0.28, 0.07), std(0x0f1428, { roughness: 0.4, metalness: 0.4 }), RX + 1.35, 0.985, RZ + 0.48, true, false);
  npMesh.rotation.y = -0.28; scene.add(npMesh);
  const npFace = mesh(new THREE.PlaneGeometry(1.06, 0.256), basic(0xffffff, { map: np.tex }), 0, 0, 0.037);
  npFace.castShadow = false; npMesh.add(npFace);

  // 审核印章
  const stamp = new THREE.Group();
  stamp.position.set(RX - 1.42, 0.92, RZ + 0.3);
  stamp.add(mesh(new THREE.CylinderGeometry(0.13, 0.15, 0.13, 20), std(0x2a2036, { roughness: 0.4, metalness: 0.5 }), 0, 0.065, 0));
  stamp.add(mesh(new THREE.SphereGeometry(0.075, 14, 12), M.gold, 0, 0.2, 0));
  const stampLight = mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.02, 20), basic(0xffc857), 0, 0.142, 0, false, false);
  stamp.add(stampLight);
  scene.add(stamp);
  handles.stamp = { group: stamp, mat: stampLight.material, flash: 0 };

  // 台灯
  const lamp = new THREE.Group();
  lamp.position.set(RX + 1.72, 0.92, RZ - 0.3);
  lamp.add(mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.03, 18), M.metalDark, 0, 0.015, 0));
  const arm = mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.6, 8), M.metalDark, 0.06, 0.31, 0); arm.rotation.z = -0.22; lamp.add(arm);
  const head = mesh(new THREE.ConeGeometry(0.14, 0.2, 18, 1, true), std(0x2a3350, { roughness: 0.4, metalness: 0.5, side: THREE.DoubleSide }), 0.16, 0.64, 0.06);
  head.rotation.z = 2.2; head.rotation.x = -0.3; lamp.add(head);
  lamp.add(mesh(new THREE.SphereGeometry(0.06, 12, 10), basic(0xffd9a0), 0.19, 0.58, 0.09, false, false));
  scene.add(lamp);

  // 咖啡杯
  scene.add(mesh(new THREE.CylinderGeometry(0.065, 0.055, 0.12, 16), std(0xf0e6d8, { roughness: 0.5 }), RX + 0.85, 0.985, RZ + 0.42));

  // 老板椅
  const chair = new THREE.Group();
  chair.position.set(BOSS.x, 0, BOSS.z - 0.38);
  const fab = std(0x2a2440, { roughness: 0.8 });
  chair.add(box(0.92, 0.14, 0.84, fab, 0, 0.52, 0));
  chair.add(box(0.92, 1.35, 0.15, fab, 0, 1.22, -0.44));
  chair.add(box(0.86, 0.1, 0.06, basic(0xd9a04c), 0, 1.88, -0.44, false, false));
  for (const sx of [-1, 1]) {
    chair.add(box(0.1, 0.09, 0.7, fab, sx * 0.5, 0.82, -0.02));
    chair.add(box(0.07, 0.34, 0.07, M.metalDark, sx * 0.5, 0.66, 0.18));
  }
  chair.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.36, 10), M.metalDark, 0, 0.28, 0));
  chair.add(mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.06, 24), M.metalDark, 0, 0.05, 0));
  chair.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(chair);

  // 等候位地垫
  for (let i = 0; i < SPOTS.length; i++) {
    const s = SPOTS[i];
    const ringMat = basic(0xffb648, { transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide });
    const ring = mesh(new THREE.RingGeometry(0.47, 0.54, 52), ringMat, s.x, 0.026, s.z, false, false);
    ring.rotation.x = -Math.PI / 2;
    const disc = mesh(new THREE.CircleGeometry(0.46, 44), basic(0xffb648, { transparent: true, opacity: 0.05, depthWrite: false }), s.x, 0.024, s.z, false, false);
    disc.rotation.x = -Math.PI / 2;
    scene.add(ring, disc);
    handles.pads.push({ x: s.x, z: s.z, ring, ringMat, discMat: disc.material, phase: i * 0.7 });
  }
}

// ---------------------------------------------------------------------------
function buildLounge(scene, handles, M) {
  // 休息区挪到画面前景中左：沙发（面朝 +X）
  const LX = -1.4, LZ = 7.25;
  const sofa = new THREE.Group();
  sofa.position.set(LX, 0, LZ);
  sofa.rotation.y = Math.PI / 2;
  const fab = std(0xc97b4f, { roughness: 0.92 });
  const fabDark = std(0xa85f3d, { roughness: 0.92 });
  sofa.add(box(2.5, 0.42, 0.98, fabDark, 0, 0.3, 0));
  sofa.add(box(1.14, 0.17, 0.82, fab, -0.58, 0.58, 0.06));
  sofa.add(box(1.14, 0.17, 0.82, fab, 0.58, 0.58, 0.06));
  sofa.add(box(2.5, 0.78, 0.24, fabDark, 0, 0.86, -0.4));
  for (const sx of [-1, 1]) sofa.add(box(0.24, 0.6, 0.98, fab, sx * 1.24, 0.55, 0));
  const p1 = box(0.46, 0.44, 0.16, std(0x2f8f8a, { roughness: 0.9 }), -0.85, 0.85, -0.16); p1.rotation.x = -0.25; p1.rotation.z = 0.1; sofa.add(p1);
  const p2 = box(0.44, 0.42, 0.16, std(0xe6b04c, { roughness: 0.9 }), 0.9, 0.84, -0.16); p2.rotation.x = -0.3; p2.rotation.z = -0.12; sofa.add(p2);
  sofa.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(sofa);

  // 茶几
  const table = new THREE.Group();
  table.position.set(LX + 1.78, 0, LZ);
  table.add(mesh(new THREE.CylinderGeometry(0.14, 0.2, 0.04, 22), M.gold, 0, 0.02, 0));
  table.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.42, 12), M.gold, 0, 0.24, 0));
  table.add(mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.045, 36), std(0x1f2c49, { roughness: 0.15, metalness: 0.55 }), 0, 0.47, 0));
  table.add(mesh(new THREE.TorusGeometry(0.52, 0.018, 8, 40), M.gold, 0, 0.47, 0).rotateX(Math.PI / 2));
  table.add(mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.11, 16), std(0xf0e6d8, { roughness: 0.5 }), 0.2, 0.55, 0.14));
  const mag = box(0.3, 0.02, 0.4, std(0x3c6ea8, { roughness: 0.7 }), -0.15, 0.505, -0.07); mag.rotation.y = 0.4; table.add(mag);
  table.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(table);

  // 落地灯
  const fl = new THREE.Group();
  fl.position.set(LX + 1.85, 0, LZ + 1.7);
  fl.add(mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.04, 20), M.metalDark, 0, 0.02, 0));
  fl.add(mesh(new THREE.CylinderGeometry(0.028, 0.028, 2.3, 10), M.gold, 0, 1.17, 0));
  const shade = mesh(new THREE.CylinderGeometry(0.2, 0.34, 0.4, 24, 1, true), new THREE.MeshStandardMaterial({ color: 0xffe3b8, roughness: 0.8, side: THREE.DoubleSide, emissive: 0xffb060, emissiveIntensity: 0.9 }), 0, 2.36, 0);
  fl.add(shade);
  fl.add(mesh(new THREE.SphereGeometry(0.09, 12, 10), basic(0xffe2b0), 0, 2.28, 0, false, false));
  scene.add(fl);

  // 咖啡角
  const cab = new THREE.Group();
  cab.position.set(LX - 1.75, 0, LZ - 0.8);
  cab.rotation.y = Math.PI / 2;
  cab.add(box(0.72, 0.86, 1.0, M.woodDark, 0, 0.43, 0));
  cab.add(box(0.76, 0.05, 1.04, M.wood, 0, 0.88, 0));
  cab.add(box(0.42, 0.52, 0.46, std(0x39445f, { roughness: 0.3, metalness: 0.6 }), 0.05, 1.16, 0.14));
  cab.add(box(0.02, 0.1, 0.2, basic(0x63d8ff), 0.27, 1.27, 0.14, false, false));
  cab.add(mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.085, 14), std(0xf0e6d8), 0.22, 0.945, -0.25));
  cab.add(mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.085, 14), std(0xf0e6d8), 0.22, 0.945, -0.4));
  cab.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(cab);

  // 边几（放文件盘）
  const tray = new THREE.Group();
  tray.position.set(LX + 3.35, 0, LZ + 1.6);
  tray.add(mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.04, 24), M.woodDark, 0, 0.52, 0));
  tray.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.52, 10), M.metalDark, 0, 0.26, 0));
  tray.add(mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.03, 20), M.metalDark, 0, 0.02, 0));
  tray.add(box(0.3, 0.05, 0.24, std(0xe9edf7, { roughness: 0.8 }), 0, 0.565, 0).rotateY(0.3));
  tray.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(tray);

  // 休息位脚下小圆垫
  const mat = mesh(new THREE.CircleGeometry(0.58, 36), basic(0x8fa3c8, { transparent: true, opacity: 0.14, depthWrite: false }), LOUNGE_SPOT.x, 0.02, LOUNGE_SPOT.z, false, false);
  mat.rotation.x = -Math.PI / 2; scene.add(mat);
  handles.loungeMat = mat;
}

// ---------------------------------------------------------------------------
function buildPlant(s = 1) {
  const g = new THREE.Group();
  const potMat = std(0x2a3354, { roughness: 0.7 });
  g.add(mesh(new THREE.CylinderGeometry(0.34, 0.26, 0.6, 20), potMat, 0, 0.3, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.06, 20), std(0x1a2138, { roughness: 0.6 }), 0, 0.61, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.04, 16), std(0x3a2a22, { roughness: 0.9 }), 0, 0.66, 0));
  const greens = [std(0x2f8f68, { roughness: 0.65 }), std(0x3aa77a, { roughness: 0.65 }), std(0x23735a, { roughness: 0.65 }), std(0x4bbd8a, { roughness: 0.6 })];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + i * 0.37;
    const h = 0.95 + (i % 3) * 0.32 + Math.random() * 0.2;
    const stem = mesh(new THREE.CylinderGeometry(0.018, 0.024, h, 6), greens[2], Math.cos(a) * 0.12, 0.66 + h / 2, Math.sin(a) * 0.12);
    stem.rotation.z = Math.cos(a) * 0.28; stem.rotation.x = -Math.sin(a) * 0.28;
    g.add(stem);
    const leaf = mesh(new THREE.SphereGeometry(0.26, 12, 10), greens[i % greens.length], Math.cos(a) * (0.28 + h * 0.24), 0.66 + h * 0.98, Math.sin(a) * (0.28 + h * 0.24));
    leaf.scale.set(1.25, 0.24, 0.62);
    leaf.rotation.y = -a + 0.5;
    leaf.rotation.z = 0.45;
    g.add(leaf);
  }
  g.scale.setScalar(s);
  return g;
}

// ---------------------------------------------------------------------------
function buildSkyAndCity(scene, handles) {
  // 天空
  const sky = tex(1024, 512, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0.0, '#030614');
    g.addColorStop(0.28, '#081029');
    g.addColorStop(0.5, '#171d4e');
    g.addColorStop(0.64, '#372f6b');
    g.addColorStop(0.725, '#7c4572');
    g.addColorStop(0.775, '#c27a63');
    g.addColorStop(0.84, '#4b2b47');
    g.addColorStop(1.0, '#150f24');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    // 星星
    for (let i = 0; i < 260; i++) {
      const x = Math.random() * w, y = Math.random() * h * 0.56;
      const r = Math.random() * 1.4 + 0.3;
      ctx.globalAlpha = 0.25 + Math.random() * 0.65;
      ctx.fillStyle = Math.random() < 0.2 ? '#ffe2b8' : '#dbe6ff';
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // 月亮光晕
    const mx = w * 0.72, my = h * 0.45;
    const mg = ctx.createRadialGradient(mx, my, 4, mx, my, 110);
    mg.addColorStop(0, 'rgba(255,238,205,0.95)');
    mg.addColorStop(0.18, 'rgba(255,225,180,0.55)');
    mg.addColorStop(0.5, 'rgba(200,170,255,0.12)');
    mg.addColorStop(1, 'rgba(200,170,255,0)');
    ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(mx, my, 110, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff1d6'; ctx.beginPath(); ctx.arc(mx, my, 17, 0, Math.PI * 2); ctx.fill();
    // 薄云
    ctx.fillStyle = 'rgba(255,170,140,0.07)';
    for (let i = 0; i < 7; i++) {
      const cy = h * (0.66 + Math.random() * 0.09), cx = Math.random() * w, cw = 120 + Math.random() * 200;
      ctx.beginPath(); ctx.ellipse(cx, cy, cw, 6 + Math.random() * 5, 0, 0, Math.PI * 2); ctx.fill();
    }
  });
  const skyMesh = mesh(new THREE.PlaneGeometry(260, 108), new THREE.MeshBasicMaterial({ map: sky.tex, fog: false, depthWrite: false, toneMapped: false }), 0, 24, -56, false, false);
  skyMesh.renderOrder = -10;
  scene.add(skyMesh);

  // 楼群
  const variants = [];
  for (let v = 0; v < 5; v++) {
    variants.push(tex(128, 256, (ctx, w, h) => {
      ctx.fillStyle = '#080d1e'; ctx.fillRect(0, 0, w, h);
      const cols = 10, rows = 22, cw = w / cols, rh = h / rows;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const p = Math.random();
        if (p < 0.2) {
          const warm = Math.random() < 0.65;
          ctx.fillStyle = warm ? (p < 0.05 ? '#f4d296' : '#c99a58') : '#6fb4d6';
          ctx.globalAlpha = 0.38 + Math.random() * 0.45;
          ctx.fillRect(c * cw + 3, r * rh + 3, cw - 6, rh - 6);
        } else {
          ctx.fillStyle = 'rgba(18,30,58,0.55)';
          ctx.fillRect(c * cw + 3, r * rh + 3, cw - 6, rh - 6);
        }
      }
      ctx.globalAlpha = 1;
    }));
  }
  const topMat = new THREE.MeshBasicMaterial({ color: 0x0a1024 });
  const bldGroup = new THREE.Group();
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  for (let i = 0; i < 46; i++) {
    const w = 2.0 + rnd() * 2.4, d = 2.4, x = -46 + rnd() * 92;
    const tall = rnd() < 0.14;
    const h = tall ? 11 + rnd() * 6 : 3.2 + rnd() * 6.5;
    const z = -22 - rnd() * 20;
    const vt = variants[Math.floor(rnd() * variants.length)];
    const side = new THREE.MeshBasicMaterial({ map: vt.tex });
    side.color.setScalar(0.55 + rnd() * 0.35);
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [side, side, topMat, topMat, side, side]);
    b.position.set(x, h / 2 - 1.6, z);
    bldGroup.add(b);
    if (tall) {
      const beacon = makeGlowSprite(0xff5d6c, 1.3, 0.9);
      beacon.position.set(x, h - 1.0, z + 0.3);
      bldGroup.add(beacon);
      handles.beacons.push(beacon);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.6, 6), topMat);
      mast.position.set(x, h - 0.4, z);
      bldGroup.add(mast);
    }
  }
  scene.add(bldGroup);
}
