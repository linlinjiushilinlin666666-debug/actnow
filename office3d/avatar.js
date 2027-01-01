import * as THREE from 'three';

// ---------------------------------------------------------------------------
// 通用工具：发光贴图 / 圆角矩形 / 文字精灵 / 包裹
// ---------------------------------------------------------------------------
function makeRadialTexture(inner = 'rgba(255,255,255,1)', mid = 'rgba(255,255,255,0.35)') {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(0.35, mid);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export const GLOW_TEX = makeRadialTexture();

export function roundRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function makeGlowSprite(colorHex, scale = 1, opacity = 0.8) {
  const mat = new THREE.SpriteMaterial({
    map: GLOW_TEX, color: colorHex, transparent: true, opacity,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  });
  const s = new THREE.Sprite(mat);
  s.scale.setScalar(scale);
  return s;
}

function fitText(ctx, text, maxW, basePx, weight = 600) {
  let px = basePx;
  do {
    ctx.font = `${weight} ${px}px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif`;
    if (ctx.measureText(text).width <= maxW) break;
    px -= 2;
  } while (px > 16);
  return px;
}

// 名字标签（胶囊形）
export function createLabelSprite() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const ctx = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.66, 0.415, 1);
  let last = '';
  sprite.userData.draw = (text, accent = '#ffb648') => {
    const key = text + '|' + accent;
    if (key === last) return;
    last = key;
    ctx.clearRect(0, 0, 512, 128);
    roundRect(ctx, 8, 16, 496, 96, 48);
    ctx.fillStyle = 'rgba(10,14,27,0.86)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.65;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(56, 64, 11, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();
    fitText(ctx, text, 388, 42, 600);
    ctx.fillStyle = '#f3f6ff';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(text, 86, 66);
    tex.needsUpdate = true;
  };
  return sprite;
}

// 对话气泡
export function createBubbleSprite() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 144;
  const ctx = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.24, 0.63, 1);
  sprite.visible = false;
  let last = '';
  sprite.userData.draw = (text, accent = '#ffb648') => {
    if (!text) {
      sprite.visible = false;
      last = '';
      return;
    }
    const key = text + '|' + accent;
    if (key === last) { sprite.visible = true; return; }
    last = key;
    ctx.clearRect(0, 0, 512, 144);
    roundRect(ctx, 10, 8, 492, 92, 44);
    ctx.fillStyle = 'rgba(13,17,33,0.94)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = accent;
    ctx.stroke();
    // 小尾巴
    ctx.beginPath();
    ctx.moveTo(240, 98);
    ctx.lineTo(256, 124);
    ctx.lineTo(272, 98);
    ctx.closePath();
    ctx.fillStyle = 'rgba(13,17,33,0.94)';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(240, 99);
    ctx.lineTo(256, 124);
    ctx.lineTo(272, 99);
    ctx.stroke();
    ctx.fillStyle = 'rgba(13,17,33,1)';
    ctx.fillRect(244, 92, 24, 8);
    fitText(ctx, text, 440, 42, 700);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 56);
    tex.needsUpdate = true;
    sprite.visible = true;
  };
  return sprite;
}

// 待审核的交付包裹（会漂浮在 AI 身前）
export function createParcel(colorHex) {
  const g = new THREE.Group();
  const coreMat = new THREE.MeshStandardMaterial({
    color: colorHex, emissive: colorHex, emissiveIntensity: 0.55, roughness: 0.28, metalness: 0.15,
  });
  const core = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.36, 0.42), coreMat);
  core.castShadow = true;
  g.add(core);
  const bandMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.75, roughness: 0.4 });
  const band1 = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.075, 0.44), bandMat);
  band1.position.y = 0.02;
  g.add(band1);
  const band2 = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.375, 0.44), bandMat);
  band2.position.z = 0.0;
  g.add(band2);
  const glow = makeGlowSprite(colorHex, 1.05, 0.4);
  g.add(glow);
  g.userData.glow = glow;
  return g;
}

// ---------------------------------------------------------------------------
// 角色：低多边形「豆子」AI 员工
// ---------------------------------------------------------------------------
export function createAvatar({ color, accessory = 'none', scale = 1 }) {
  const col = new THREE.Color(color);
  const skin = col.clone().lerp(new THREE.Color(0xffffff), 0.66);
  const bodyMat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.5, metalness: 0.08, emissive: col.clone().multiplyScalar(0.16) });
  const skinMat = new THREE.MeshStandardMaterial({ color: skin, roughness: 0.55, metalness: 0.05, emissive: col.clone().multiplyScalar(0.08) });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1c2338, roughness: 0.5, metalness: 0.35 });
  const visorMat = new THREE.MeshStandardMaterial({ color: 0x0d1120, roughness: 0.18, metalness: 0.55 });
  const eyeColor = col.clone().lerp(new THREE.Color(0xffffff), 0.55);
  const eyeMat = new THREE.MeshBasicMaterial({ color: eyeColor, toneMapped: false });

  const root = new THREE.Group();
  const rig = new THREE.Group();
  root.add(rig);

  // 腿
  const legGeo = new THREE.CapsuleGeometry(0.088, 0.27, 6, 12);
  const legL = new THREE.Group(); legL.position.set(-0.125, 0.52, 0);
  const legR = new THREE.Group(); legR.position.set(0.125, 0.52, 0);
  const legMeshL = new THREE.Mesh(legGeo, darkMat); legMeshL.position.y = -0.22; legMeshL.castShadow = true;
  const legMeshR = new THREE.Mesh(legGeo, darkMat); legMeshR.position.y = -0.22; legMeshR.castShadow = true;
  legL.add(legMeshL); legR.add(legMeshR);
  rig.add(legL, legR);
  // 鞋
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf4f6ff, roughness: 0.6 });
  const shoeGeo = new THREE.CapsuleGeometry(0.078, 0.08, 4, 10);
  for (const [leg, sx] of [[legL, -1], [legR, 1]]) {
    const shoe = new THREE.Mesh(shoeGeo, shoeMat);
    shoe.rotation.z = Math.PI / 2;
    shoe.position.set(0, -0.40, 0.06);
    leg.add(shoe);
  }

  // 身体
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.255, 0.30, 8, 20), bodyMat);
  body.position.y = 0.78;
  body.castShadow = true;
  rig.add(body);

  // 领口
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.035, 8, 24), new THREE.MeshStandardMaterial({ color: 0xf5f7ff, roughness: 0.5 }));
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 1.0;
  rig.add(collar);

  // 胸口徽章
  const badge = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.13, 0.04), new THREE.MeshStandardMaterial({ color: 0x0e1324, roughness: 0.4, metalness: 0.3 }));
  badge.position.set(0, 0.8, 0.235);
  rig.add(badge);
  const badgeDot = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 10), new THREE.MeshBasicMaterial({ color: eyeColor, toneMapped: false }));
  badgeDot.position.set(0, 0.8, 0.262);
  rig.add(badgeDot);

  // 头
  const head = new THREE.Group();
  head.position.y = 1.215;
  rig.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.255, 28, 20), skinMat);
  skull.castShadow = true;
  head.add(skull);
  // 面罩
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.2, 24, 16), visorMat);
  visor.scale.set(1.02, 0.6, 0.42);
  visor.position.set(0, 0.005, 0.135);
  head.add(visor);
  // 眼睛
  const eyeGeo = new THREE.SphereGeometry(0.034, 12, 12);
  const eyeL = new THREE.Mesh(eyeGeo, eyeMat); eyeL.position.set(-0.072, 0.012, 0.208); eyeL.scale.set(1, 1.5, 0.45);
  const eyeR = new THREE.Mesh(eyeGeo, eyeMat); eyeR.position.set(0.072, 0.012, 0.208); eyeR.scale.set(1, 1.5, 0.45);
  head.add(eyeL, eyeR);
  // 脸颊微光
  const cheekMat = new THREE.MeshBasicMaterial({ color: col.clone().lerp(new THREE.Color(0xffffff), 0.25), transparent: true, opacity: 0.55, toneMapped: false });
  for (const sx of [-1, 1]) {
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 10), cheekMat);
    cheek.scale.set(1.2, 0.65, 0.3);
    cheek.position.set(sx * 0.155, -0.065, 0.175);
    head.add(cheek);
  }

  // 配饰
  if (accessory === 'headset') {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.265, 0.032, 8, 28, Math.PI), darkMat);
    band.position.y = 0.01; head.add(band);
    for (const sx of [-1, 1]) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.088, 0.075, 18), darkMat);
      cup.rotation.z = Math.PI / 2; cup.position.set(sx * 0.262, 0.01, 0); head.add(cup);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.014, 8, 18), new THREE.MeshBasicMaterial({ color: eyeColor, toneMapped: false }));
      ring.rotation.y = Math.PI / 2; ring.position.set(sx * 0.303, 0.01, 0); head.add(ring);
    }
    // 麦克风
    const mic = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.16, 4, 8), darkMat);
    mic.rotation.z = Math.PI / 2.6; mic.position.set(-0.19, -0.13, 0.16); head.add(mic);
  } else if (accessory === 'glasses') {
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xffe08a, roughness: 0.3, metalness: 0.6, emissive: 0xffb648, emissiveIntensity: 0.25 });
    for (const sx of [-1, 1]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.078, 0.016, 8, 22), rimMat);
      rim.position.set(sx * 0.078, 0.012, 0.228); head.add(rim);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.016, 0.016), rimMat);
    bridge.position.set(0, 0.02, 0.228); head.add(bridge);
  } else if (accessory === 'beret') {
    const beretMat = new THREE.MeshStandardMaterial({ color: col.clone().multiplyScalar(0.72), roughness: 0.75 });
    const beret = new THREE.Mesh(new THREE.SphereGeometry(0.26, 22, 14), beretMat);
    beret.scale.set(1.12, 0.42, 1.08); beret.position.set(0.05, 0.225, -0.01); beret.rotation.z = -0.16;
    beret.castShadow = true; head.add(beret);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.08, 8), beretMat);
    stem.position.set(0.06, 0.36, 0); head.add(stem);
  } else if (accessory === 'bun') {
    const hairMat = new THREE.MeshStandardMaterial({ color: col.clone().multiplyScalar(0.62), roughness: 0.6 });
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.11, 18, 14), hairMat);
    bun.position.set(0, 0.275, -0.03); bun.castShadow = true; head.add(bun);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.028, 8, 20), new THREE.MeshStandardMaterial({ color: 0xffe08a, roughness: 0.4, metalness: 0.4 }));
    band.rotation.x = Math.PI / 2; band.position.set(0, 0.215, -0.028); head.add(band);
    // 刘海
    const bang = new THREE.Mesh(new THREE.SphereGeometry(0.262, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.42), hairMat);
    bang.position.set(0, 0.015, -0.01); bang.rotation.x = -0.12; head.add(bang);
  } else if (accessory === 'cap') {
    const capMat = new THREE.MeshStandardMaterial({ color: col.clone().multiplyScalar(0.8), roughness: 0.6 });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.262, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.5), capMat);
    dome.position.y = 0.045; dome.scale.y = 0.72; dome.castShadow = true; head.add(dome);
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.22, 0.028, 22, 1, false, 0, Math.PI), capMat);
    brim.rotation.y = 0; brim.position.set(0, 0.075, 0.135); brim.rotation.x = 0.12; head.add(brim);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 10), new THREE.MeshBasicMaterial({ color: eyeColor, toneMapped: false }));
    dot.position.set(0, 0.255, 0.03); head.add(dot);
  } else if (accessory === 'crown') {
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xffd166, roughness: 0.25, metalness: 0.85, emissive: 0xffb648, emissiveIntensity: 0.35 });
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.165, 0.15, 20, 1, true), goldMat);
    crown.position.y = 0.3; crown.material.side = THREE.DoubleSide; head.add(crown);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.11, 8), goldMat);
      spike.position.set(Math.cos(a) * 0.185, 0.42, Math.sin(a) * 0.185); head.add(spike);
    }
    const gem = new THREE.Mesh(new THREE.SphereGeometry(0.042, 12, 12), new THREE.MeshBasicMaterial({ color: 0x9ff3ff, toneMapped: false }));
    gem.position.set(0, 0.3, 0.185); head.add(gem);
  }

  // 手臂
  const armGeo = new THREE.CapsuleGeometry(0.07, 0.2, 6, 12);
  const handGeo = new THREE.SphereGeometry(0.068, 12, 12);
  const armL = new THREE.Group(); armL.position.set(-0.29, 0.95, 0);
  const armR = new THREE.Group(); armR.position.set(0.29, 0.95, 0);
  const armMeshL = new THREE.Mesh(armGeo, bodyMat); armMeshL.position.y = -0.15; armMeshL.castShadow = true;
  const armMeshR = new THREE.Mesh(armGeo, bodyMat); armMeshR.position.y = -0.15; armMeshR.castShadow = true;
  const handL = new THREE.Mesh(handGeo, skinMat); handL.position.y = -0.3;
  const handR = new THREE.Mesh(handGeo, skinMat); handR.position.y = -0.3;
  armL.add(armMeshL, handL); armR.add(armMeshR, handR);
  rig.add(armL, armR);

  // 状态灯 + 光晕
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.058, 14, 12), new THREE.MeshBasicMaterial({ color: 0x3ee08f, toneMapped: false }));
  bulb.position.y = 1.8;
  rig.add(bulb);
  const glow = makeGlowSprite(0x3ee08f, 0.62, 0.75);
  glow.position.y = 1.8;
  rig.add(glow);
  const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 6), darkMat);
  stalk.position.y = 1.68;
  rig.add(stalk);

  // 手部锚点（包裹位置）
  const hand = new THREE.Object3D();
  hand.position.set(0.36, 1.14, 0.3);
  rig.add(hand);

  // 名字标签 & 气泡
  const label = createLabelSprite();
  label.position.y = 2.2;
  root.add(label);
  const bubble = createBubbleSprite();
  bubble.position.y = 2.82;
  root.add(bubble);

  // 脚下光环
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.47, 0.56, 56),
    new THREE.MeshBasicMaterial({ color: 0xffb648, transparent: true, opacity: 0, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  root.add(ring);

  root.scale.setScalar(scale);
  root.userData = {
    rig, legL, legR, armL, armR, head, eyeL, eyeR, body, bulb, glow, label, bubble, ring, ringMat: ring.material, hand,
    sit: 0, blinkIn: 1.5 + Math.random() * 3, phaseOffset: Math.random() * 10,
  };
  return root;
}

// 每帧更新角色姿态
export function poseAvatar(root, dt, time, o = {}) {
  const u = root.userData;
  const k = Math.min(1, dt * 9);
  const targetSit = o.sit ? 1 : 0;
  u.sit += (targetSit - u.sit) * k;

  let legX = 0, armLx = 0, armRx = 0, armLz = -0.16, armRz = 0.16, headX = 0, headY = 0, bob = 0;
  if (o.walk) {
    const p = o.walkPhase || 0;
    legX = Math.sin(p) * 0.62;
    armLx = Math.sin(p) * 0.5; armRx = -Math.sin(p) * 0.5;
    armLz = -0.1; armRz = 0.1;
    bob = Math.abs(Math.sin(p)) * 0.05;
  } else if (o.hold) {
    armLx = -1.18 + Math.sin(time * 3 + u.phaseOffset) * 0.05;
    armRx = -1.18 + Math.sin(time * 3 + u.phaseOffset + 1) * 0.05;
    armLz = 0.02; armRz = -0.02;
    headX = 0.04;
  } else if (o.typing) {
    const s = Math.sin(time * 15 + u.phaseOffset);
    armLx = -0.62 + s * 0.16; armRx = -0.62 - s * 0.16;
    armLz = -0.04; armRz = 0.04;
    headX = 0.12; headY = o.lookYaw || 0;
    bob = Math.sin(time * 12 + u.phaseOffset) * 0.008;
  } else if (o.sit) {
    armLx = -0.35; armRx = -0.35; headY = o.lookYaw || 0;
  }
  if (o.headX !== undefined) headX = o.headX;
  if (o.headY !== undefined) headY = o.headY;

  u.rig.position.y = -0.17 * u.sit + bob + (o.jump || 0);
  u.rig.rotation.x = o.lean || 0;
  const legTarget = legX * (1 - u.sit) + -1.28 * u.sit;
  u.legL.rotation.x += (legTarget - u.legL.rotation.x) * k;
  u.legR.rotation.x += (legTarget - u.legR.rotation.x) * k;
  u.armL.rotation.x += (armLx - u.armL.rotation.x) * k;
  u.armR.rotation.x += (armRx - u.armR.rotation.x) * k;
  u.armL.rotation.z += (armLz - u.armL.rotation.z) * k;
  u.armR.rotation.z += (armRz - u.armR.rotation.z) * k;
  u.head.rotation.x += (headX - u.head.rotation.x) * k;
  u.head.rotation.y += (headY - u.head.rotation.y) * k;

  // 眨眼
  u.blinkIn -= dt;
  let eyeS = 1.5;
  if (u.blinkIn < 0) {
    const t = -u.blinkIn;
    eyeS = t < 0.12 ? 0.25 : 1.5;
    if (t > 0.16) u.blinkIn = 2 + Math.random() * 3.6;
  }
  u.eyeL.scale.y += (eyeS - u.eyeL.scale.y) * Math.min(1, dt * 22);
  u.eyeR.scale.y = u.eyeL.scale.y;
}
