/* ActNow 账号门禁 + 项目记录云同步
 * 未登录：全屏循环视频 + 登录/注册，站内内容不显示。
 * 已登录：正常站内；项目记录登录时与云端合并（按 id 取 updatedAt 较新者，
 * 本机已有记录自动导入账号），之后每次修改自动保存云端，跨设备同步。 */
(function () {
  "use strict";
  var AUTH_KEY = "actnow-auth-v1";
  var PROJECTS_KEY = "actnow-projects-v1";
  var API = "/api/auth";
  var VIDEO_B64 = "/assets/gate-video.b64.txt?v=20270101d";
  var mode = "login";
  var saveTimer = null;
  var pendingList = null;
  var syncInFlight = null;

  function loadAuth() {
    try { return JSON.parse(localStorage.getItem(AUTH_KEY) || "null"); } catch (e) { return null; }
  }
  function storeAuth(a) {
    try {
      if (a) localStorage.setItem(AUTH_KEY, JSON.stringify(a));
      else localStorage.removeItem(AUTH_KEY);
    } catch (e) { /* 存不进则本次会话有效 */ }
  }
  function isLoggedIn() {
    var a = loadAuth();
    return !!(a && a.accessToken);
  }

  function api(action, body, useToken) {
    var a = loadAuth();
    var headers = { "content-type": "application/json" };
    if (useToken && a && a.accessToken) headers.authorization = "Bearer " + a.accessToken;
    return fetch(API, {
      method: "POST",
      headers: headers,
      body: JSON.stringify(Object.assign({ action: action }, body || {}))
    }).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "服务返回异常（" + r.status + "）" }; })
        .then(function (d) { d._status = r.status; return d; });
    });
  }

  function refreshIfNeeded() {
    var a = loadAuth();
    if (!a || !a.refreshToken) return Promise.resolve(false);
    return api("refresh", { refreshToken: a.refreshToken }).then(function (d) {
      if (d.ok && d.accessToken) {
        storeAuth({ accessToken: d.accessToken, refreshToken: d.refreshToken, email: d.email || a.email });
        return true;
      }
      return false;
    }).catch(function () { return false; });
  }

  /* ---------- 项目记录同步 ---------- */
  function localProjects() {
    try {
      var v = JSON.parse(localStorage.getItem(PROJECTS_KEY) || "[]");
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }
  function mergeProjects(local, cloud) {
    var byId = {};
    function put(p) {
      if (!p || !p.id) return;
      var old = byId[p.id];
      if (!old || (p.updatedAt || 0) >= (old.updatedAt || 0)) byId[p.id] = p;
    }
    cloud.forEach(put);
    local.forEach(put);
    return Object.keys(byId).map(function (k) { return byId[k]; });
  }
  function uploadProjects(list) {
    return api("projects-save", { projects: list, updatedAt: Date.now() }, true).then(function (d) {
      if (d._status === 401) {
        return refreshIfNeeded().then(function (ok) {
          return ok ? api("projects-save", { projects: list, updatedAt: Date.now() }, true) : d;
        });
      }
      return d;
    });
  }
  // 核心同步：先 GET 云端 → 按 id/updatedAt 合并本地与云端 → 仅当合并结果与云端不同时才上传。
  // 本地为空时 merged === cloud，不会触发上传（避免新设备/清缓存后把云端项目清空）；
  // GET/刷新/上传任一失败都返回 false，且绝不拿旧/空本地列表盲传。
  function syncCore() {
    function fetchCloud(retried) {
      return api("projects-get", {}, true).then(function (d) {
        if (d && d._status === 401) {
          if (retried) { logout(true); return false; }
          return refreshIfNeeded().then(function (ok) {
            if (!ok) { logout(true); return false; }
            return fetchCloud(true);
          });
        }
        if (!d || !d.ok) return false;
        var cloud = Array.isArray(d.projects) ? d.projects : [];
        var local = localProjects();
        var merged = mergeProjects(local, cloud);
        try { localStorage.setItem(PROJECTS_KEY, JSON.stringify(merged)); } catch (e) { /* 本地写失败不阻断云端 */ }
        window.dispatchEvent(new CustomEvent("actnow-projects-synced", { detail: { count: merged.length } }));
        var cloudIds = cloud.map(function (p) { return p && p.id; }).sort().join(",");
        var mergedIds = merged.map(function (p) { return p.id; }).sort().join(",");
        if (cloudIds === mergedIds && JSON.stringify(merged) === JSON.stringify(cloud)) return true;
        return uploadProjects(merged).then(function (u) {
          return !!(u && u.ok);
        }).catch(function () { return false; });
      }).catch(function () { return false; });
    }
    return fetchCloud(false);
  }
  // syncProjects / syncNow 共用的 in-flight Promise：init 同步与点击交接并发时只跑一次 GET + 至多一次合并上传。
  function runSync() {
    if (!isLoggedIn()) return Promise.resolve(false);
    if (syncInFlight) return syncInFlight;
    var p = syncCore();
    var tracked = p.then(function (ok) {
      if (syncInFlight === tracked) syncInFlight = null;
      return ok === true;
    }, function () {
      if (syncInFlight === tracked) syncInFlight = null;
      return false;
    });
    syncInFlight = tracked;
    return tracked;
  }
  function syncProjects() {
    if (!isLoggedIn()) return Promise.resolve();
    return runSync().then(function () { /* 保持原调用方无返回值语义；失败不抛出 */ });
  }
  function queueSave(list) {
    if (!isLoggedIn()) return;
    pendingList = list;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      saveTimer = null;
      var l = pendingList; pendingList = null;
      if (l) uploadProjects(l).catch(function () { /* 失败保留本地，下次修改再传 */ });
    }, 1500);
  }

  /* ---------- 门禁界面 ---------- */
  function buildGate() {
    var gate = document.createElement("div");
    gate.id = "actnowGate";
    gate.innerHTML =
      '<video id="actnowGateVideo" autoplay muted loop playsinline></video>' +
      '<div class="gate-shade"></div>' +
      '<button type="button" id="gateSoundBtn" class="gate-sound">🔊 点我开声音</button>' +
      '<div class="gate-panel">' +
      '<div class="gate-brand">Act<em>Now</em></div>' +
      '<p class="gate-sub">登录后进入，项目记录自动同步到你的账号</p>' +
      '<div class="gate-tabs">' +
      '<button type="button" id="gateTabLogin" class="on">登录</button>' +
      '<button type="button" id="gateTabRegister">注册</button></div>' +
      '<input id="gateEmail" type="email" autocomplete="email" placeholder="邮箱">' +
      '<input id="gatePassword" type="password" autocomplete="current-password" placeholder="密码（至少 6 位）">' +
      '<button type="button" class="gate-submit" id="gateSubmit">登录进入</button>' +
      '<p class="gate-err" id="gateErr"></p>' +
      '<p class="gate-msg" id="gateMsg" hidden></p>' +
      '<button type="button" class="gate-resend" id="gateResend" hidden>重发验证邮件</button>' +
      '<p class="gate-note">第一次登录会自动把这台设备已有的项目记录导入你的账号，换手机登录同一账号即可看到。</p>' +
      "</div>";
    document.body.appendChild(gate);

    var chip = document.createElement("div");
    chip.id = "actnowAccountChip";
    chip.hidden = true;
    chip.innerHTML = '<span id="actnowAccountEmail"></span><button type="button" id="actnowAdminBtn" hidden>账号管理</button><button type="button" id="actnowLogout">退出登录</button>';
    document.body.appendChild(chip);

    function setMode(m) {
      mode = m;
      document.getElementById("gateTabLogin").classList.toggle("on", m === "login");
      document.getElementById("gateTabRegister").classList.toggle("on", m === "register");
      document.getElementById("gateSubmit").textContent = m === "login" ? "登录进入" : "注册并发送验证邮件";
      document.getElementById("gatePassword").autocomplete = m === "login" ? "current-password" : "new-password";
      document.getElementById("gateErr").textContent = "";
      var msg = document.getElementById("gateMsg"); if (msg) { msg.hidden = true; msg.textContent = ""; }
      var rs = document.getElementById("gateResend"); if (rs) rs.hidden = true;
    }
    document.getElementById("gateTabLogin").addEventListener("click", function () { setMode("login"); });
    document.getElementById("gateTabRegister").addEventListener("click", function () { setMode("register"); });
    document.getElementById("gateSubmit").addEventListener("click", submit);
    document.getElementById("gateResend").addEventListener("click", resendVerification);
    document.getElementById("gatePassword").addEventListener("keydown", function (e) {
      if (e.key === "Enter") submit();
    });
    document.getElementById("actnowLogout").addEventListener("click", function () { logout(false); });
    document.getElementById("actnowAdminBtn").addEventListener("click", loadAdminUsers);
    /* 带声自动播放会被浏览器拦截：先静音自动循环，用户点按钮/视频再开声 */
    function toggleSound() {
      var video = document.getElementById("actnowGateVideo");
      var btn = document.getElementById("gateSoundBtn");
      video.muted = !video.muted;
      btn.textContent = video.muted ? "🔊 点我开声音" : "🔇 点我静音";
      btn.classList.toggle("on", !video.muted);
      if (video.paused) video.play().catch(function () {});
    }
    document.getElementById("gateSoundBtn").addEventListener("click", function (e) {
      e.stopPropagation();
      toggleSound();
    });
    document.getElementById("actnowGateVideo").addEventListener("click", toggleSound);

    function showVerifyState(text, isError) {
      var msg = document.getElementById("gateMsg");
      var err = document.getElementById("gateErr");
      var rs = document.getElementById("gateResend");
      if (isError) { err.textContent = text; msg.hidden = true; }
      else { err.textContent = ""; msg.textContent = text; msg.hidden = false; }
      rs.hidden = false;
    }
    function resendVerification() {
      var email = document.getElementById("gateEmail").value.trim();
      var rs = document.getElementById("gateResend");
      if (!email) { document.getElementById("gateErr").textContent = "先填邮箱，再重发验证邮件"; return; }
      rs.disabled = true;
      var left = 60;
      rs.textContent = "重发验证邮件（" + left + " 秒后可再发）";
      var timer = setInterval(function () {
        left--;
        if (left <= 0) { clearInterval(timer); rs.disabled = false; rs.textContent = "重发验证邮件"; }
        else rs.textContent = "重发验证邮件（" + left + " 秒后可再发）";
      }, 1000);
      api("resend-verification", { email: email }).then(function (d) {
        if (d.alreadyVerified) { showVerifyState(d.message, false); document.getElementById("gateResend").hidden = true; return; }
        showVerifyState(d.message || d.error || "已尝试重发，请查收邮箱（含垃圾邮件箱）", !d.ok);
      }).catch(function () { showVerifyState("网络异常，验证邮件没发出去，请稍后再试", true); });
    }
    function submit() {
      var email = document.getElementById("gateEmail").value.trim();
      var password = document.getElementById("gatePassword").value;
      var err = document.getElementById("gateErr");
      var btn = document.getElementById("gateSubmit");
      err.textContent = "";
      btn.disabled = true;
      btn.textContent = mode === "login" ? "登录中…" : "注册中…";
      api(mode, { email: email, password: password }).then(function (d) {
        btn.disabled = false;
        btn.textContent = mode === "login" ? "登录进入" : "注册并发送验证邮件";
        if (d.needVerification) {
          showVerifyState(d.message || d.error || "验证邮件已发到邮箱，点链接后回来登录", !d.ok);
          return;
        }
        if (!d.ok || !d.accessToken) {
          err.textContent = d.error || "失败，请重试";
          return;
        }
        storeAuth({ accessToken: d.accessToken, refreshToken: d.refreshToken, email: d.email || email });
        enterSite();
        syncProjects();
      }).catch(function () {
        btn.disabled = false;
        btn.textContent = mode === "login" ? "登录进入" : "注册并发送验证邮件";
        err.textContent = "网络异常，请重试";
      });
    }
  }

  function loadGateVideo() {
    var video = document.getElementById("actnowGateVideo");
    if (!video || video.src) return;
    fetch(VIDEO_B64).then(function (r) { return r.text(); }).then(function (b64) {
      var bin = atob(b64.trim());
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      video.src = URL.createObjectURL(new Blob([bytes], { type: "video/mp4" }));
      video.muted = true;
      var p = video.play();
      if (p && p.catch) p.catch(function () { /* 自动播放被拦时保持静帧，点任意处再播 */ });
    }).catch(function () { /* 视频加载失败不挡登录 */ });
    document.getElementById("actnowGate").addEventListener("click", function () {
      if (video.paused) video.play().catch(function () {});
    });
  }


  /* ---------- 管理员：账号管理（入口仅管理员可见，服务端再校验） ---------- */
  function fmtTime(t) {
    if (!t) return "—";
    var d = new Date(t);
    if (isNaN(d.getTime())) return "—";
    function pad(n) { return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  function esc(t) {
    return String(t == null ? "" : t).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function buildAdminPanel() {
    if (document.getElementById("actnowAdminPanel")) return;
    var panel = document.createElement("div");
    panel.id = "actnowAdminPanel";
    panel.hidden = true;
    panel.innerHTML =
      '<div class="admin-card">' +
      '<div class="admin-head"><strong>账号管理</strong><span id="adminTotal"></span>' +
      '<button type="button" id="adminRefresh">刷新</button>' +
      '<button type="button" id="adminClose">关闭</button></div>' +
      '<p class="admin-note">只显示注册账号与项目条数，不显示他人项目内容。删除账号不可恢复。</p>' +
      '<p class="admin-err" id="adminErr"></p>' +
      '<div class="admin-table-wrap"><table class="admin-table"><thead><tr>' +
      '<th>邮箱</th><th>注册时间</th><th>最后登录</th><th>项目</th><th>状态</th><th>操作</th>' +
      '</tr></thead><tbody id="adminRows"><tr><td colspan="6">加载中…</td></tr></tbody></table></div>' +
      "</div>";
    document.body.appendChild(panel);
    document.getElementById("adminClose").addEventListener("click", function () { panel.hidden = true; });
    document.getElementById("adminRefresh").addEventListener("click", loadAdminUsers);
    panel.addEventListener("click", function (e) { if (e.target === panel) panel.hidden = true; });
  }
  function adminAction(action, userId, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    var err = document.getElementById("adminErr");
    err.textContent = "";
    api(action, { userId: userId }, true).then(function (d) {
      if (!d.ok) { err.textContent = d.error || "操作失败"; return; }
      if (action === "admin-reset-password" && d.tempPassword) {
        window.prompt("临时密码（只显示这一次，复制后发给该用户，让他登录后自行保管）：", d.tempPassword);
      }
      loadAdminUsers();
    }).catch(function () { err.textContent = "网络异常，请重试"; });
  }
  function loadAdminUsers() {
    buildAdminPanel();
    var panel = document.getElementById("actnowAdminPanel");
    panel.hidden = false;
    var rows = document.getElementById("adminRows");
    var err = document.getElementById("adminErr");
    err.textContent = "";
    rows.innerHTML = '<tr><td colspan="6">加载中…</td></tr>';
    api("admin-users", {}, true).then(function (d) {
      if (!d.ok) {
        rows.innerHTML = '<tr><td colspan="6">加载失败</td></tr>';
        err.textContent = d.error || "加载失败";
        return;
      }
      document.getElementById("adminTotal").textContent = "共 " + d.total + " 个账号";
      if (!d.users.length) {
        rows.innerHTML = '<tr><td colspan="6">暂无注册账号</td></tr>';
        return;
      }
      rows.innerHTML = d.users.map(function (u) {
        var banned = !!(u.bannedUntil && new Date(u.bannedUntil).getTime() > Date.now());
        var ops = u.isAdmin ? '<span class="admin-tag">管理员</span>' :
          '<button type="button" data-act="' + (banned ? "admin-unban" : "admin-ban") + '" data-id="' + esc(u.id) + '" data-email="' + esc(u.email) + '">' + (banned ? "解禁" : "禁用") + "</button>" +
          (u.emailConfirmed === false ? '<button type="button" data-act="admin-confirm-email" data-id="' + esc(u.id) + '" data-email="' + esc(u.email) + '">手动确认</button>' : '') +
          '<button type="button" data-act="admin-reset-password" data-id="' + esc(u.id) + '" data-email="' + esc(u.email) + '">重置密码</button>' +
          '<button type="button" class="danger" data-act="admin-delete" data-id="' + esc(u.id) + '" data-email="' + esc(u.email) + '">删除</button>';
        return "<tr><td>" + esc(u.email) + "</td><td>" + fmtTime(u.createdAt) + "</td><td>" + fmtTime(u.lastSignInAt) +
          "</td><td>" + u.projectCount + "</td><td>" + (banned ? "已禁用" : (u.emailConfirmed === false ? "待验证" : "正常")) + "</td><td class=\"admin-ops\">" + ops + "</td></tr>";
      }).join("");
      Array.prototype.forEach.call(rows.querySelectorAll("button[data-act]"), function (btn) {
        btn.addEventListener("click", function () {
          var act = btn.getAttribute("data-act");
          var email = btn.getAttribute("data-email");
          if (act === "admin-delete") {
            var typed = window.prompt("删除账号不可恢复，该用户项目记录一并删除。请输入该用户邮箱确认删除：\n" + email);
            if (typed === null) return;
            if (typed.trim().toLowerCase() !== email.trim().toLowerCase()) {
              document.getElementById("adminErr").textContent = "输入的邮箱不一致，已取消删除";
              return;
            }
            adminAction(act, btn.getAttribute("data-id"));
          } else if (act === "admin-ban") {
            adminAction(act, btn.getAttribute("data-id"), "确定禁用 " + email + "？禁用后该账号无法登录。");
          } else if (act === "admin-confirm-email") {
            adminAction(act, btn.getAttribute("data-id"), "确定手动确认 " + email + " 的邮箱？确认后该账号不用点验证链接即可登录。仅在你确认这是本人时使用。");
          } else if (act === "admin-reset-password") {
            adminAction(act, btn.getAttribute("data-id"), "确定重置 " + email + " 的密码？旧密码立即失效，系统生成临时密码。");
          } else {
            adminAction(act, btn.getAttribute("data-id"));
          }
        });
      });
    }).catch(function () {
      rows.innerHTML = '<tr><td colspan="6">加载失败</td></tr>';
      err.textContent = "网络异常，请重试";
    });
  }
  function checkAdmin() {
    var btn = document.getElementById("actnowAdminBtn");
    if (!btn || !isLoggedIn()) return;
    api("me", {}, true).then(function (d) {
      btn.hidden = !(d.ok && d.isAdmin);
    }).catch(function () { btn.hidden = true; });
  }

  function enterSite() {
    document.documentElement.classList.remove("actnow-gated");
    var gate = document.getElementById("actnowGate");
    if (gate) gate.hidden = true;
    var video = document.getElementById("actnowGateVideo");
    if (video) video.pause();
    var a = loadAuth();
    var chip = document.getElementById("actnowAccountChip");
    if (chip && a) {
      document.getElementById("actnowAccountEmail").textContent = a.email || "已登录";
      chip.hidden = false;
    }
    checkAdmin();
  }

  function logout(silent) {
    storeAuth(null);
    var chip = document.getElementById("actnowAccountChip");
    if (chip) chip.hidden = true;
    var adminBtn = document.getElementById("actnowAdminBtn");
    if (adminBtn) adminBtn.hidden = true;
    var adminPanel = document.getElementById("actnowAdminPanel");
    if (adminPanel) adminPanel.hidden = true;
    document.documentElement.classList.add("actnow-gated");
    var gate = document.getElementById("actnowGate");
    if (gate) gate.hidden = false;
    loadGateVideo();
    if (!silent) window.scrollTo(0, 0);
  }

  function handleVerifyCallback() {
    var hash = window.location.hash || "";
    if (hash.indexOf("access_token=") < 0 && hash.indexOf("error") < 0) return false;
    var params = {};
    hash.replace(/^#/, "").split("&").forEach(function (kv) {
      var i = kv.indexOf("=");
      if (i > 0) params[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, " "));
    });
    if (params.access_token) {
      storeAuth({ accessToken: params.access_token, refreshToken: params.refresh_token || "", email: "" });
      try { history.replaceState(null, "", window.location.pathname + window.location.search); } catch (e) {}
      return true;
    }
    if (params.error || params.error_code) {
      try { history.replaceState(null, "", window.location.pathname + window.location.search); } catch (e) {}
      setTimeout(function () {
        var err = document.getElementById("gateErr");
        if (err) err.textContent = "验证链接已失效或过期，请登录时点「重发验证邮件」重新获取。";
        var rs = document.getElementById("gateResend");
        if (rs) rs.hidden = false;
      }, 0);
    }
    return false;
  }

  function init() {
    buildGate();
    handleVerifyCallback();
    if (isLoggedIn()) {
      enterSite();
      api("me", {}, true).then(function (d) {
        if (d._status === 401) {
          return refreshIfNeeded().then(function (ok) {
            if (ok) return syncProjects();
            logout(true);
          });
        }
        if (d.ok) {
          var a = loadAuth();
          if (a && !a.email && d.email) {
            storeAuth({ accessToken: a.accessToken, refreshToken: a.refreshToken, email: d.email });
            var em = document.getElementById("actnowAccountEmail");
            if (em) em.textContent = d.email;
          }
          return syncProjects();
        }
      }).catch(function () { /* 离线先放行本地使用 */ });
    } else {
      document.documentElement.classList.add("actnow-gated");
      loadGateVideo();
    }
  }

  // 对外交接前调用：先拉云端并合并本地，再按需上传合并结果；本地为空时保留云端并返回 true，失败返回 false。
  function syncNow() {
    if (!isLoggedIn()) return Promise.resolve(false);
    return runSync();
  }
  window.ActNowAuth = { queueSave: queueSave, syncProjects: syncProjects, isLoggedIn: isLoggedIn, syncNow: syncNow };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
