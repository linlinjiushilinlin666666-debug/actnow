/* ActNow · AI 协作办公室 · Agent 3D 形象建模（程序化低多边形）
 *
 * 按参考形象建模，目的仅为在 3D 办公室里区分 Agent，非商业宣传：
 *   doubao    紫青渐变侧马尾 + 白蓝紫科技装 + 怀抱圆脸小玩偶
 *   workbuddy DeepSeek 深蓝长卷发 + 女仆头饰围裙 + 鲸鱼鳍耳饰与鲸鱼尾
 *   muse-1    Meta 奶白长卷发 + 羊驼耳朵 + 奶油卫衣长裙 + 无穷符号发夹
 *   muse-2    与 muse-1 同一 Meta 形象 + 薄荷绿「2」号徽标
 *
 * 接入（WorkBuddy）：页面已加载 Three.js 时，
 *   const model = window.OfficeAgentModels.create("doubao", THREE);
 *   scene.add(model);
 * 模型总高约 1.62 单位、脚底在 y=0、面朝 +z，与现有办公室小人同尺度，
 * 可直接替换 office3d 里按 color/accessory 生成的通用小人。
 * userData: { agentId, head, armL, armR, body } 供待机动画（点头/摆臂/呼吸）驱动。
 * 不依赖任何外部贴图（徽标数字用 Canvas 生成），无网络请求。
 */
(function (global) {
  "use strict";

  function create(agentId, THREE) {
    if (!THREE) throw new Error("OfficeAgentModels.create 需要传入 THREE");
    var builders = {
      "doubao": buildDoubao,
      "workbuddy": buildWorkbuddy,
      "muse-1": buildMuse,
      "muse-2": function (T) { return buildMuse(T, true); }
    };
    var build = builders[agentId];
    if (!build) throw new Error("未知 Agent: " + agentId);
    var model = build(THREE);
    model.userData.agentId = agentId;
    model.traverse(function (o) { if (o.isMesh) { o.castShadow = true; } });
    return model;
  }

  /* ---------- 基础零件 ---------- */
  function mat(T, color, opts) {
    opts = opts || {};
    return new T.MeshStandardMaterial({
      color: color,
      roughness: opts.roughness != null ? opts.roughness : 0.55,
      metalness: opts.metalness != null ? opts.metalness : 0.05,
      emissive: opts.emissive || 0x000000,
      emissiveIntensity: opts.emissiveIntensity || 0,
      transparent: !!opts.transparent,
      opacity: opts.opacity != null ? opts.opacity : 1
    });
  }
  function mesh(T, geo, material, x, y, z) {
    var m = new T.Mesh(geo, material);
    m.position.set(x || 0, y || 0, z || 0);
    return m;
  }
  function sphere(T, r, material, x, y, z, sx, sy, sz) {
    var m = mesh(T, new T.SphereGeometry(r, 20, 15), material, x, y, z);
    m.scale.set(sx || 1, sy || 1, sz || 1);
    return m;
  }
  function capsule(T, r, len, material, x, y, z, rz, rx) {
    var m = mesh(T, new T.CapsuleGeometry(r, len, 6, 14), material, x, y, z);
    if (rz) m.rotation.z = rz;
    if (rx) m.rotation.x = rx;
    return m;
  }
  function cone(T, r, h, material, x, y, z, rz, rx) {
    var m = mesh(T, new T.ConeGeometry(r, h, 22), material, x, y, z);
    if (rz) m.rotation.z = rz;
    if (rx) m.rotation.x = rx;
    return m;
  }
  function skirtCone(T, rTop, rBottom, h, material, x, y, z) {
    return mesh(T, new T.CylinderGeometry(rTop, rBottom, h, 24), material, x, y, z);
  }
  function torus(T, r, tube, material, x, y, z, rx, ry, rz, arc) {
    var m = mesh(T, new T.TorusGeometry(r, tube, 12, 32, arc || Math.PI * 2), material, x, y, z);
    m.rotation.set(rx || 0, ry || 0, rz || 0);
    return m;
  }
  function box(T, w, h, d, material, x, y, z, rz, rx) {
    var m = mesh(T, new T.BoxGeometry(w, h, d), material, x, y, z);
    if (rz) m.rotation.z = rz;
    if (rx) m.rotation.x = rx;
    return m;
  }
  /* 沿曲线放一串渐变球，模拟马尾/长卷发 */
  function hairChain(T, points, r0, r1, colorA, colorB) {
    var g = new T.Group();
    var a = new T.Color(colorA), b = new T.Color(colorB);
    var pts = [];
    points.forEach(function (p, i) {
      if (i > 0) {
        var q = points[i - 1];
        pts.push([(q[0] + p[0]) / 2, (q[1] + p[1]) / 2, (q[2] + p[2]) / 2]);
      }
      pts.push(p);
    });
    points = pts;
    points.forEach(function (p, i) {
      var t = points.length === 1 ? 0 : i / (points.length - 1);
      var c = a.clone().lerp(b, t);
      var r = r0 + (r1 - r0) * t;
      g.add(sphere(T, r, mat(T, c.getHex(), { roughness: 0.5 }), p[0], p[1], p[2], 1, 1.18, 1));
    });
    return g;
  }

  var SKIN = 0xffe3cf, EYE = 0x2b2135, BLUSH = 0xffb3c2;

  /* 通用骨架：腿/鞋/躯干占位/手臂/头+脸，造型层往上叠 */
  function skeleton(T, cfg) {
    var root = new T.Group();
    var body = new T.Group();
    root.add(body);
    var skin = mat(T, SKIN, { roughness: 0.6 });

    [-1, 1].forEach(function (s) {
      var leg = capsule(T, 0.062, 0.2, mat(T, cfg.legColor), s * 0.105, 0.24, 0);
      body.add(leg);
      var shoe = sphere(T, 0.095, mat(T, cfg.shoeColor, { roughness: 0.45 }), s * 0.105, 0.055, 0.035, 1, 0.62, 1.45);
      body.add(shoe);
      if (cfg.shoeAccent) {
        body.add(sphere(T, 0.05, mat(T, cfg.shoeAccent), s * 0.105, 0.035, 0.13, 1.15, 0.5, 0.7));
      }
    });

    var torso = capsule(T, 0.21, 0.26, mat(T, cfg.torsoColor), 0, 0.78, 0);
    torso.scale.set(1.08, 1, 0.88);
    body.add(torso);

    function arm(side) {
      var g = new T.Group();
      g.position.set(side * 0.24, 0.94, 0);
      var sleeve = capsule(T, cfg.sleeveR || 0.075, 0.2, mat(T, cfg.sleeveColor), side * 0.045, -0.16, 0, side * 0.32);
      var hand = sphere(T, 0.058, skin, side * 0.115, -0.34, 0.01);
      g.add(sleeve, hand);
      body.add(g);
      return g;
    }
    var armL = arm(-1), armR = arm(1);

    var head = new T.Group();
    head.position.y = 1.3;
    body.add(head);
    head.add(sphere(T, 0.27, skin, 0, 0, 0, 1, 0.96, 0.96));
    [-1, 1].forEach(function (s) {
      var eye = sphere(T, 0.037, mat(T, EYE, { roughness: 0.25 }), s * 0.095, 0.005, 0.245, 1, 1.55, 0.45);
      var spark = sphere(T, 0.013, mat(T, 0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.7 }), s * 0.082, 0.035, 0.262, 1, 1, 0.4);
      var blush = sphere(T, 0.042, mat(T, BLUSH, { transparent: true, opacity: 0.65 }), s * 0.165, -0.075, 0.205, 1.25, 0.62, 0.35);
      head.add(eye, spark, blush);
    });
    var mouth = sphere(T, 0.026, mat(T, 0xc96a7a), 0, -0.095, 0.25, 1.15, 0.72, 0.4);
    head.add(mouth);

    root.userData.head = head;
    root.userData.armL = armL;
    root.userData.armR = armR;
    root.userData.body = body;
    return { root: root, body: body, head: head, armL: armL, armR: armR };
  }

  /* 发盖 + 刘海 */
  function hairCap(T, head, color, bangColor) {
    var cap = sphere(T, 0.285, mat(T, color, { roughness: 0.5 }), 0, 0.055, -0.045, 1.02, 1, 1);
    head.add(cap);
    [-0.14, 0, 0.14].forEach(function (x, i) {
      head.add(sphere(T, 0.105, mat(T, bangColor || color, { roughness: 0.5 }),
        x, 0.155 - (i === 1 ? 0.035 : 0), 0.205, 1.15, 0.95, 0.62));
    });
  }

  /* ---------- 豆包：紫青侧马尾 + 怀抱小玩偶 ---------- */
  function buildDoubao(T) {
    var s = skeleton(T, {
      legColor: 0xf3eefc, shoeColor: 0xffffff, shoeAccent: 0x8b6ff0,
      torsoColor: 0xf6f3ff, sleeveColor: 0xcdbcf7, sleeveR: 0.09
    });
    var purple = 0x8b6ff0, cyan = 0x4fc3e8, deep = 0x5a4bd1;

    /* 不对称裙摆：白裙锥 + 紫青飘带 */
    var skirt = skirtCone(T, 0.19, 0.31, 0.34, mat(T, 0xf1ecfd), 0, 0.52, 0);
    skirt.scale.set(1, 1, 0.86);
    s.body.add(skirt);
    [-1, 1].forEach(function (side) {
      var ribbon = cone(T, 0.13, 0.52, mat(T, side < 0 ? cyan : purple, { transparent: true, opacity: 0.92 }),
        side * 0.27, 0.42, -0.05, side * 0.5);
      ribbon.rotation.x = Math.PI;
      ribbon.scale.z = 0.32;
      s.body.add(ribbon);
    });
    s.body.add(torus(T, 0.205, 0.032, mat(T, 0x3f6fe0), 0, 0.66, 0, Math.PI / 2));
    /* 胸前圆徽章 + 工牌 */
    s.body.add(torus(T, 0.05, 0.018, mat(T, cyan, { emissive: cyan, emissiveIntensity: 0.35 }), -0.09, 0.92, 0.19));
    s.body.add(box(T, 0.09, 0.13, 0.025, mat(T, 0xffffff), 0.13, 0.6, 0.2, -0.12));
    s.body.add(sphere(T, 0.026, mat(T, purple), 0.13, 0.63, 0.218, 1, 1, 0.4));

    /* 怀抱圆脸棕发小玩偶（左臂前） */
    var plush = new T.Group();
    plush.position.set(-0.27, 0.82, 0.17);
    plush.add(sphere(T, 0.145, mat(T, 0x6b4a35, { roughness: 0.65 }), 0, 0.02, -0.015, 1, 1.02, 0.92));
    plush.add(sphere(T, 0.125, mat(T, 0xffe9d9, { roughness: 0.65 }), 0, -0.01, 0.035, 1, 0.94, 0.82));
    [-1, 1].forEach(function (side) {
      plush.add(sphere(T, 0.02, mat(T, EYE), side * 0.045, 0.005, 0.135, 1, 1.4, 0.4));
    });
    plush.add(sphere(T, 0.016, mat(T, 0xc96a7a), 0, -0.045, 0.14, 1, 0.8, 0.4));
    s.body.add(plush);
    s.armL.rotation.z = -0.55;
    s.armL.rotation.x = -0.5;

    /* 头发：紫发盖 + 青色发圈 + 紫→青渐变侧马尾 */
    hairCap(T, s.head, purple, 0x9a7bff);
    s.head.add(torus(T, 0.085, 0.032, mat(T, cyan, { roughness: 0.4 }), 0.24, 0.3, -0.02, 0.4, 0.3, 0.5));
    s.head.add(hairChain(T, [
      [0.27, 0.32, -0.05], [0.4, 0.16, -0.08], [0.45, -0.08, -0.1],
      [0.44, -0.34, -0.1], [0.4, -0.58, -0.08], [0.34, -0.78, -0.05]
    ], 0.155, 0.085, purple, cyan));
    s.head.add(hairChain(T, [[-0.26, 0.05, -0.05], [-0.29, -0.22, -0.06]], 0.1, 0.075, purple, 0x6fb7e8));
    return s.root;
  }

  /* ---------- WorkBuddy / DeepSeek：深蓝女仆 + 鲸鱼尾 ---------- */
  function buildWorkbuddy(T) {
    var s = skeleton(T, {
      legColor: 0xffffff, shoeColor: 0x232c5e,
      torsoColor: 0x2a3570, sleeveColor: 0x2a3570, sleeveR: 0.08
    });
    var navy = 0x2a3570, blue = 0x3f6fe0, light = 0x6fc3ee, white = 0xffffff;

    /* 长裙 + 白围裙 */
    var dress = skirtCone(T, 0.2, 0.37, 0.62, mat(T, navy), 0, 0.42, 0);
    dress.scale.set(1, 1, 0.88);
    s.body.add(dress);
    var hem = torus(T, 0.345, 0.035, mat(T, white), 0, 0.13, 0, Math.PI / 2);
    hem.scale.set(1, 0.88, 1);
    s.body.add(hem);
    var apron = skirtCone(T, 0.13, 0.22, 0.44, mat(T, white, { roughness: 0.65 }), 0, 0.48, 0.22);
    apron.rotation.x = -0.1;
    apron.scale.set(1, 1, 0.5);
    s.body.add(apron);
    s.body.add(sphere(T, 0.045, mat(T, blue), 0, 0.42, 0.345, 1.5, 0.72, 0.35)); /* 围裙小鲸鱼 */
    s.body.add(torus(T, 0.2, 0.03, mat(T, 0x1d2650), 0, 0.72, 0, Math.PI / 2));
    s.body.add(sphere(T, 0.05, mat(T, 0x1d2650), 0, 0.98, 0.19, 1.5, 0.75, 0.5)); /* 领结 */

    /* 鲸鱼尾（身后） */
    var tail = new T.Group();
    tail.position.set(0.16, 0.34, -0.3);
    tail.add(capsule(T, 0.055, 0.22, mat(T, navy), 0, 0.08, -0.05, -0.35, 0.5));
    [-1, 1].forEach(function (side) {
      var fin = cone(T, 0.11, 0.3, mat(T, navy), side * 0.11, 0.3, -0.14, side * 0.85);
      fin.scale.z = 0.34;
      tail.add(fin);
    });
    s.body.add(tail);
    s.root.userData.tail = tail;

    /* 头发：深蓝发盖 + 长卷发后披 + 女仆头饰 + 鲸鳍耳饰 + 呆毛 */
    hairCap(T, s.head, 0x3350b8, 0x3f63c9);
    s.head.add(hairChain(T, [
      [-0.24, -0.02, -0.12], [-0.3, -0.34, -0.16], [-0.28, -0.64, -0.16], [-0.22, -0.88, -0.13]
    ], 0.13, 0.08, 0x3350b8, light));
    s.head.add(hairChain(T, [
      [0.24, -0.02, -0.12], [0.3, -0.34, -0.16], [0.28, -0.64, -0.16], [0.22, -0.88, -0.13]
    ], 0.13, 0.08, 0x3350b8, light));
    s.head.add(hairChain(T, [[0, -0.05, -0.24], [0, -0.42, -0.27], [0, -0.76, -0.24]], 0.17, 0.11, 0x2a439e, light));
    for (var i = -3; i <= 3; i++) {
      var a = i / 3 * 0.95;
      s.head.add(sphere(T, 0.052, mat(T, white, { roughness: 0.65 }),
        Math.sin(a) * 0.24, 0.27 + Math.cos(a) * 0.045, 0.1 - Math.abs(i) * 0.012, 1, 0.82, 0.8));
    }
    [-1, 1].forEach(function (side) {
      var fin = cone(T, 0.09, 0.24, mat(T, navy), side * 0.31, 0.02, -0.02, side * 1.85);
      fin.scale.z = 0.36;
      s.head.add(fin);
      s.head.add(sphere(T, 0.04, mat(T, light), side * 0.27, 0.13, 0.06, 1.3, 0.7, 0.7));
    });
    s.head.add(torus(T, 0.09, 0.016, mat(T, 0x3350b8), 0.02, 0.42, 0, 0.2, 0, -0.5, Math.PI * 1.25));
    return s.root;
  }

  /* ---------- Muse / Meta：奶白羊驼耳 + 奶油长裙 ---------- */
  function buildMuse(T, isSecond) {
    var s = skeleton(T, {
      legColor: 0xf6ead9, shoeColor: 0xf3e4cf,
      torsoColor: 0xf7ecdc, sleeveColor: 0xf7ecdc, sleeveR: 0.095
    });
    var cream = 0xf7ecdc, hair = 0xf3e7d3, blue = 0x7fb2e5;

    /* 长裙 + 裙摆荷叶边 + 绒球抽绳 */
    var skirt = skirtCone(T, 0.2, 0.35, 0.58, mat(T, cream, { roughness: 0.7 }), 0, 0.4, 0);
    skirt.scale.set(1, 1, 0.88);
    s.body.add(skirt);
    var hem = torus(T, 0.325, 0.04, mat(T, 0xfdf6ea, { roughness: 0.7 }), 0, 0.12, 0, Math.PI / 2);
    hem.scale.set(1, 0.88, 1);
    s.body.add(hem);
    [-1, 1].forEach(function (side) {
      s.body.add(capsule(T, 0.014, 0.12, mat(T, blue), side * 0.055, 0.9, 0.2, side * 0.18));
      s.body.add(sphere(T, 0.045, mat(T, 0xffffff, { roughness: 0.85 }), side * 0.075, 0.79, 0.21));
      /* 羊驼拖鞋小耳朵 */
      s.body.add(cone(T, 0.028, 0.07, mat(T, 0xf3e4cf), side * 0.105 - 0.04, 0.13, 0.1, 0.25));
      s.body.add(cone(T, 0.028, 0.07, mat(T, 0xf3e4cf), side * 0.105 + 0.04, 0.13, 0.1, -0.25));
    });
    /* 无穷符号小挂饰 */
    [-1, 1].forEach(function (side) {
      s.body.add(torus(T, 0.032, 0.011, mat(T, blue), side * 0.034, 0.94, 0.215, 0, 0, side * 0.5));
    });

    /* 头发：奶白发盖 + 长卷发 + 羊驼耳朵 + 无穷发夹 */
    hairCap(T, s.head, hair, 0xf8efdf);
    s.head.add(hairChain(T, [
      [-0.25, -0.04, -0.1], [-0.31, -0.38, -0.14], [-0.29, -0.7, -0.14], [-0.23, -0.96, -0.11]
    ], 0.135, 0.085, hair, 0xe9dcc4));
    s.head.add(hairChain(T, [
      [0.25, -0.04, -0.1], [0.31, -0.38, -0.14], [0.29, -0.7, -0.14], [0.23, -0.96, -0.11]
    ], 0.135, 0.085, hair, 0xe9dcc4));
    s.head.add(hairChain(T, [[0, -0.06, -0.23], [0, -0.46, -0.26], [0, -0.82, -0.22]], 0.18, 0.12, hair, 0xe9dcc4));
    [-1, 1].forEach(function (side) {
      var ear = cone(T, 0.085, 0.26, mat(T, hair, { roughness: 0.7 }), side * 0.17, 0.36, -0.02, side * -0.18);
      ear.scale.z = 0.62;
      var inner = cone(T, 0.045, 0.16, mat(T, 0xf6cfc4, { roughness: 0.7 }), side * 0.165, 0.35, 0.035, side * -0.18);
      inner.scale.z = 0.4;
      s.head.add(ear, inner);
    });
    [-1, 1].forEach(function (side) {
      s.head.add(torus(T, 0.036, 0.013, mat(T, blue, { emissive: blue, emissiveIntensity: 0.25 }),
        0.17 + side * 0.04, 0.17, 0.225, 0, 0.25, side * 0.5));
    });
    s.head.add(sphere(T, 0.07, mat(T, 0xffffff, { roughness: 0.85 }), 0, 0.34, -0.04, 1, 0.75, 1));

    if (isSecond) {
      /* 二号徽标：薄荷绿圆牌 + 白色数字 2（Canvas 贴图） */
      var cv = document.createElement("canvas");
      cv.width = cv.height = 256;
      var ctx = cv.getContext("2d");
      ctx.beginPath(); ctx.arc(128, 128, 118, 0, Math.PI * 2);
      ctx.fillStyle = "#3ee08f"; ctx.fill();
      ctx.lineWidth = 16; ctx.strokeStyle = "#ffffff"; ctx.stroke();
      ctx.fillStyle = "#07301d";
      ctx.font = "900 150px system-ui, sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("2", 128, 136);
      var tex = new T.CanvasTexture(cv);
      tex.colorSpace = T.SRGBColorSpace;
      var badge = mesh(T, new T.CircleGeometry(0.115, 36),
        new T.MeshBasicMaterial({ map: tex, transparent: true }), 0.27, 1.02, 0.16);
      badge.rotation.y = 0.35;
      s.body.add(badge);
      s.root.userData.badge = badge;
    }
    return s.root;
  }

  var api = {
    create: create,
    AGENTS: ["doubao", "workbuddy", "muse-1", "muse-2"],
    COLORS: { "doubao": "#9a7bff", "workbuddy": "#5aa7ff", "muse-1": "#e3cfa5", "muse-2": "#3ee08f" }
  };
  global.OfficeAgentModels = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
