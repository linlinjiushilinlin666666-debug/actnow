// 项目记录：本地账本（localStorage）+ 自动云备份（按浏览器生成的备份码存 Supabase）。
// 一个项目一条记录：基础信息 + 投入/已实现收益 + 关键日期 + 进度时间线（logs）。
(function () {
  "use strict";

  var KEY = "actnow-projects-v1";
  var CLOUD_KEY = "actnow-projects-cloud-v1";
  var CLOUD_API = "/api/projects-backup";
  var CLOUD_ID_RE = /^AN(?:-[0-9A-F]{4}){5}$/;
  var STATUS = { watch: "观望", interact: "已交互", farm: "持续交互", snapshot: "已快照", tge: "已发币", claimed: "已领取", ended: "已了结", dropped: "已放弃" };
  var STATUS_ORDER = ["watch", "interact", "farm", "snapshot", "tge", "claimed", "ended", "dropped"];
  var ACTIVE = { interact: 1, farm: 1, snapshot: 1, tge: 1 };
  var TERMINAL = { ended: 1, dropped: 1 };
  var PRIORITIES = ["S", "A", "B", "C"];

  var projects = [];
  var state = { status: "all", done: "all", search: "", sort: "updated" };
  var openLogs = {};
  var storageOk = true;
  var lastFocus = null;
  var formAi = null;
  var toastTimer = null;
  var cloudState = { id: "", syncing: false, pending: false, dirty: false, error: "", retry: 0, timer: null, retryTimer: null };

  /* ---------- 小工具 ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }
  function validDateStr(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")); }
  /* 距今天的天数差：正 = 还有几天，负 = 已过几天，null = 没填或格式不对 */
  function dayDiff(dateStr) {
    if (!validDateStr(dateStr)) return null;
    var p = dateStr.split("-").map(Number);
    var td = todayStr().split("-").map(Number);
    return Math.round((Date.UTC(p[0], p[1] - 1, p[2]) - Date.UTC(td[0], td[1] - 1, td[2])) / 86400000);
  }
  function numOrNull(v) {
    if (v === "" || v == null) return null;
    var n = parseFloat(v);
    return isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
  }
  function fmtUsd(n) {
    if (n == null || !isFinite(n)) return "—";
    return "$" + Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
  }
  function signedUsd(n) {
    if (n == null || !isFinite(n)) return "—";
    var s = Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
    if (n > 0) return "+$" + s;
    if (n < 0) return "\u2212$" + s;
    return "$0";
  }
  function shortDate(ts) {
    var d = new Date(ts);
    var md = pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
    return d.getFullYear() === new Date().getFullYear() ? md : d.getFullYear() + "-" + md;
  }
  function fmtDateTime(ts) {
    var d = new Date(ts);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }
  function uid(prefix) { return (prefix || "p") + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  function splitTags(s) {
    var arr = String(s || "").split(/[\s,，、;；]+/);
    var out = [], seen = {};
    for (var i = 0; i < arr.length; i++) {
      var t = arr[i].replace(/^#+/, "").trim().slice(0, 20);
      if (!t || seen[t]) continue;
      seen[t] = 1;
      out.push(t);
      if (out.length >= 12) break;
    }
    return out;
  }
  function normUrl(u) {
    u = String(u || "").trim().slice(0, 300);
    if (!u) return "";
    if (!/^https?:\/\//i.test(u)) u = "https://" + u;
    try {
      var x = new URL(u);
      return (x.protocol === "http:" || x.protocol === "https:") ? x.href : "";
    } catch (e) { return ""; }
  }
  function normLog(l) {
    if (!l || typeof l !== "object") return null;
    var text = String(l.text || "").trim().slice(0, 500);
    if (!text) return null;
    return { id: String(l.id || uid("l")), date: validDateStr(l.date) ? l.date : todayStr(), text: text };
  }
  function normSources(raw) {
    var out = [], seen = {};
    if (!Array.isArray(raw)) return out;
    for (var i = 0; i < raw.length && out.length < 6; i++) {
      var it = raw[i];
      var u = normUrl(typeof it === "string" ? it : (it && (it.url || it.uri)));
      if (!u || seen[u]) continue;
      seen[u] = 1;
      var title = it && typeof it === "object" ? String(it.title || "").trim().slice(0, 90) : "";
      var grade = it && typeof it === "object" && ["S", "A", "B", "C"].indexOf(it.grade) >= 0 ? it.grade : "";
      out.push(grade ? { title: title || u, url: u, grade: grade } : { title: title || u, url: u });
    }
    return out;
  }
  function listLines(text, max) {
    var arr = String(text || "").split(/\r?\n/);
    var out = [];
    for (var i = 0; i < arr.length && out.length < (max || 8); i++) {
      var t = arr[i].replace(/^\s*(?:\d+[.、)）]|[一二三四五六七八九十]+[.、)）]|[•·\-*])\s*/, "").trim();
      if (t) out.push(t);
    }
    return out;
  }
  function cautionLines(text) { return listLines(text, 8); }
  function normEligibility(raw) {
    if (!raw || typeof raw !== "object") return null;
    var st = ["reviewing", "announced", "unannounced", "unknown"].indexOf(raw.status) >= 0 ? raw.status : "unknown";
    return {
      status: st,
      eligibilityDate: validDateStr(raw.eligibilityDate) ? raw.eligibilityDate : "",
      eligibilityMethod: String(raw.eligibilityMethod || "").trim().slice(0, 120),
      mintDate: validDateStr(raw.mintDate) ? raw.mintDate : "",
      summary: String(raw.summary || "").trim().slice(0, 200),
      sources: normSources(raw.sources),
      checkedAt: typeof raw.checkedAt === "number" && isFinite(raw.checkedAt) ? raw.checkedAt : null,
      verified: raw.verified === true
    };
  }
  /* 归一化：本地读取与导入共用，脏数据直接丢弃或降级，不让坏字段进账本 */
  function norm(raw) {
    if (!raw || typeof raw !== "object") return null;
    var name = String(raw.name || "").trim().slice(0, 80);
    if (!name) return null;
    var logs = [];
    if (Array.isArray(raw.logs)) {
      for (var i = 0; i < raw.logs.length && logs.length < 300; i++) {
        var g = normLog(raw.logs[i]);
        if (g) logs.push(g);
      }
    }
    var now = Date.now();
    var prio = String(raw.priority || "").toUpperCase();
    return {
      id: String(raw.id || uid("p")).slice(0, 40),
      name: name,
      platform: String(raw.platform || "").trim().slice(0, 40),
      chain: String(raw.chain || "").trim().slice(0, 40),
      sector: String(raw.sector || "").trim().slice(0, 40),
      status: STATUS[raw.status] ? raw.status : "watch",
      priority: PRIORITIES.indexOf(prio) >= 0 ? prio : "",
      cost: numOrNull(raw.cost),
      wear: numOrNull(raw.wear),
      gain: numOrNull(raw.gain),
      rewardText: String(raw.rewardText || "").trim().slice(0, 200),
      rewardUsd: numOrNull(raw.rewardUsd),
      nextDate: validDateStr(raw.nextDate) ? raw.nextDate : "",
      startDate: validDateStr(raw.startDate) ? raw.startDate : "",
      endDate: validDateStr(raw.endDate) ? raw.endDate : "",
      event: String(raw.event || "").trim().slice(0, 30),
      url: normUrl(raw.url),
      wallet: String(raw.wallet || "").trim().slice(0, 60),
      tags: Array.isArray(raw.tags) ? splitTags(raw.tags.join(" ")) : splitTags(raw.tags || ""),
      note: String(raw.note || "").trim().slice(0, 1000),
      steps: String(raw.steps || "").trim().slice(0, 1600),
      missingSteps: String(raw.missingSteps || "").trim().slice(0, 800),
      caution: String(raw.caution || "").trim().slice(0, 1200),
      cautionSources: normSources(raw.cautionSources),
      cautionAt: typeof raw.cautionAt === "number" && isFinite(raw.cautionAt) ? raw.cautionAt : null,
      aiAt: typeof raw.aiAt === "number" && isFinite(raw.aiAt) ? raw.aiAt : null,
      aiProvider: String(raw.aiProvider || "").trim().slice(0, 60),
      eligibility: normEligibility(raw.eligibility),
      completed: raw.completed === true,
      completedAt: typeof raw.completedAt === "number" && isFinite(raw.completedAt) ? raw.completedAt : null,
      editCount: typeof raw.editCount === "number" && isFinite(raw.editCount) && raw.editCount > 0 ? Math.min(9999, Math.floor(raw.editCount)) : 0,
      logs: logs,
      createdAt: typeof raw.createdAt === "number" && isFinite(raw.createdAt) ? raw.createdAt : now,
      updatedAt: typeof raw.updatedAt === "number" && isFinite(raw.updatedAt) ? raw.updatedAt : now
    };
  }

  /* ---------- 读写 ---------- */
  function load() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || "[]");
      var out = [];
      if (Array.isArray(v)) for (var i = 0; i < v.length; i++) { var p = norm(v[i]); if (p) out.push(p); }
      return out;
    } catch (e) { return []; }
  }
  function save(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); storageOk = true; }
    catch (e) { storageOk = false; }
    if (!storageOk) alert("浏览器本地存储写不进去（可能是隐私模式或空间已满），这条记录只在本次打开期间有效，请尽快导出 JSON 备份。");
    cloudQueueSave();
    if (window.ActNowAuth && window.ActNowAuth.queueSave) window.ActNowAuth.queueSave(list);
  }

  /* ---------- 云备份（自动上传；按备份码存云端，可跨设备恢复） ---------- */
  function cloudLoadMeta() {
    try {
      var m = JSON.parse(localStorage.getItem(CLOUD_KEY) || "null");
      return m && typeof m === "object" ? m : {};
    } catch (e) { return {}; }
  }
  function cloudStoreMeta(patch) {
    try {
      var m = cloudLoadMeta();
      for (var k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) m[k] = patch[k];
      localStorage.setItem(CLOUD_KEY, JSON.stringify(m));
    } catch (e) { /* 云备份元信息写不进也不影响本地账本 */ }
  }
  function cloudValidId(id) { return CLOUD_ID_RE.test(String(id || "").trim().toUpperCase()); }
  function cloudNewId() {
    var bytes = new Uint8Array(10);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    var hex = "";
    for (var j = 0; j < bytes.length; j++) hex += ("0" + bytes[j].toString(16)).slice(-2).toUpperCase();
    return "AN-" + hex.match(/.{4}/g).join("-");
  }
  function ensureCloudId() {
    var m = cloudLoadMeta();
    var id = String(m.id || cloudState.id || "").trim().toUpperCase();
    if (!cloudValidId(id)) {
      id = cloudNewId();
      cloudState.id = id;
      cloudStoreMeta({ id: id, syncedAt: 0, count: null, lastError: "" });
    } else {
      cloudState.id = id;
      if (m.id !== id) cloudStoreMeta({ id: id });
    }
    return id;
  }
  function cloudRenderStatus() {
    var bar = $("pjCloudBar"), el = $("pjCloudStatus");
    if (!el) return;
    var m = cloudLoadMeta();
    if (bar) bar.classList.remove("ok", "err", "syncing");
    var cls = "", text = "";
    if (cloudState.syncing) {
      cls = "syncing"; text = "正在自动备份到云端…";
    } else if (cloudState.pending) {
      cls = "syncing"; text = "有改动，马上自动备份…";
    } else if (cloudState.error) {
      cls = "err";
      text = "云备份失败：" + cloudState.error + "（本地已保存" +
        ((cloudState.retry || 0) >= 5 ? "，点「立即备份」重试" : "，稍后自动重试") + "）";
    } else if (m.syncedAt) {
      cls = "ok";
      text = "已自动云备份 · " + fmtDateTime(m.syncedAt) + " · 共 " +
        (m.count == null ? projects.length : m.count) + " 条";
    } else {
      text = "已开启：新增或修改项目后自动备份到云端";
    }
    if (bar && cls) bar.classList.add(cls);
    el.textContent = text;
  }
  function cloudRevealCode() {
    var row = $("pjCloudCodeRow"), input = $("pjCloudCode");
    if (!row || !input) return;
    input.value = ensureCloudId();
    row.hidden = false;
  }
  function cloudCopyCode() {
    var input = $("pjCloudCode");
    if (!input) return;
    if (!input.value) input.value = ensureCloudId();
    var text = input.value;
    var done = function (ok) {
      setToast(ok ? "已复制备份码，请保存到手机备忘录；换电脑或清缓存后用它恢复。"
        : "请长按或选中备份码复制保存。");
    };
    var fallback = function () {
      input.focus();
      try { input.select(); } catch (e) {}
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e2) {}
      done(ok);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
    } else fallback();
  }
  function cloudQueueSave() {
    cloudState.pending = true;
    cloudState.error = "";
    cloudState.dirty = true;
    cloudState.retry = 0;
    if (cloudState.retryTimer) { clearTimeout(cloudState.retryTimer); cloudState.retryTimer = null; }
    if (cloudState.timer) clearTimeout(cloudState.timer);
    cloudState.timer = setTimeout(function () {
      cloudState.timer = null;
      cloudState.pending = false;
      cloudSaveNow(false);
    }, 650);
    cloudRenderStatus();
  }
  function cloudScheduleRetry() {
    if ((cloudState.retry || 0) >= 5) return;
    cloudState.retry = (cloudState.retry || 0) + 1;
    var delay = Math.min(60000, 8000 * Math.pow(2, cloudState.retry - 1));
    if (cloudState.retryTimer) clearTimeout(cloudState.retryTimer);
    cloudState.retryTimer = setTimeout(function () {
      cloudState.retryTimer = null;
      if (cloudState.dirty && !cloudState.syncing) cloudSaveNow(false);
    }, delay);
  }
  function cloudSaveNow(manual) {
    if (cloudState.syncing) {
      cloudState.dirty = true;
      if (manual) setToast("正在备份，完成后会自动同步最新改动");
      return;
    }
    if (cloudState.timer) { clearTimeout(cloudState.timer); cloudState.timer = null; }
    if (cloudState.retryTimer) { clearTimeout(cloudState.retryTimer); cloudState.retryTimer = null; }
    cloudState.pending = false;
    cloudState.dirty = false;
    cloudState.syncing = true;
    cloudState.error = "";
    var id = ensureCloudId();
    var snapshot = projects.slice();
    cloudRenderStatus();
    fetch(CLOUD_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save", id: id, projects: snapshot }),
      cache: "no-store"
    }).then(function (r) {
      return r.json().catch(function () {
        return { ok: false, error: "接口返回异常（HTTP " + r.status + "）" };
      }).then(function (d) {
        if (!r.ok || !d || !d.ok) throw new Error((d && d.error) || ("HTTP " + r.status));
        return d;
      });
    }).then(function (d) {
      cloudState.syncing = false;
      cloudState.retry = 0;
      cloudState.error = "";
      var firstSync = !cloudLoadMeta().syncedAt;
      cloudStoreMeta({
        id: id,
        syncedAt: Date.parse(d.savedAt) || Date.now(),
        count: typeof d.count === "number" ? d.count : snapshot.length,
        lastError: ""
      });
      cloudRenderStatus();
      if (firstSync) {
        var row = $("pjCloudCodeRow");
        if (row && row.hidden) {
          cloudRevealCode();
          setToast("已自动云备份。请复制并保存备份码，换电脑或清缓存后用它恢复。");
        }
      } else if (manual) {
        setToast("已备份到云端（" + snapshot.length + " 条）");
      }
      if (cloudState.dirty) cloudQueueSave();
    }).catch(function (e) {
      cloudState.syncing = false;
      cloudState.dirty = true;
      cloudState.error = String((e && e.message) || "网络错误").slice(0, 60);
      cloudStoreMeta({ lastError: cloudState.error, lastErrorAt: Date.now() });
      cloudRenderStatus();
      if (manual) setToast("云备份失败：" + cloudState.error + "。本地记录已保存，稍后会自动重试。", true);
      cloudScheduleRetry();
    });
  }
  function cloudRestore() {
    var cur = "";
    try { cur = String(cloudLoadMeta().id || cloudState.id || "").trim().toUpperCase(); } catch (e) { cur = ""; }
    var input = prompt("输入云备份码，从云端恢复全部项目记录（本机已填当前备份码）：", cur);
    if (input == null) return;
    var id = String(input).trim().toUpperCase();
    if (!cloudValidId(id)) {
      alert("备份码格式不对，应为 AN-XXXX-XXXX-XXXX-XXXX-XXXX（字母和数字）。");
      return;
    }
    var btn = $("pjCloudRestore");
    if (btn) { btn.disabled = true; btn.textContent = "恢复中…"; }
    fetch(CLOUD_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "get", id: id }),
      cache: "no-store"
    }).then(function (r) {
      return r.json().catch(function () {
        return { ok: false, error: "接口返回异常（HTTP " + r.status + "）" };
      }).then(function (d) {
        if (!r.ok || !d || !d.ok) throw new Error((d && d.error) || ("HTTP " + r.status));
        return d;
      });
    }).then(function (d) {
      if (btn) { btn.disabled = false; btn.textContent = "从云备份恢复"; }
      if (!d.found) {
        alert("云端没有找到这个备份码的记录。请核对备份码，或确认之前已成功备份过。");
        return;
      }
      var incoming = [];
      if (Array.isArray(d.projects)) {
        for (var i = 0; i < d.projects.length; i++) {
          var p = norm(d.projects[i]);
          if (p) incoming.push(p);
        }
      }
      if (!incoming.length) { alert("云端备份是空的（0 条记录），没有可恢复的项目。"); return; }
      var when = Date.parse(d.savedAt) || Date.now();
      var msg = "云端找到 " + incoming.length + " 条项目（备份时间 " + fmtDateTime(when) + "）。\n";
      if (projects.length) {
        msg += "将用云端记录覆盖本地现有 " + projects.length + " 条，未在云端的本地记录会被移除（建议先导出 JSON）。\n";
      }
      msg += "确定恢复？";
      if (!confirm(msg)) return;
      projects = incoming;
      cloudState.id = id;
      cloudState.error = "";
      cloudStoreMeta({ id: id, syncedAt: when, count: incoming.length, lastError: "" });
      save(projects);
      state.status = "all";
      state.done = "all";
      state.search = "";
      if ($("pjSearch")) $("pjSearch").value = "";
      var df = $("pjDoneFilter");
      if (df) df.value = "all";
      render();
      cloudRenderStatus();
      setToast("已从云备份恢复 " + incoming.length + " 条项目");
    }).catch(function (e) {
      if (btn) { btn.disabled = false; btn.textContent = "从云备份恢复"; }
      alert("恢复失败：" + ((e && e.message) || "网络错误") + "。本地记录未改动。");
    });
  }
  function initCloud() {
    var m = cloudLoadMeta();
    if (cloudValidId(m.id)) cloudState.id = String(m.id).toUpperCase();
    cloudRenderStatus();
    var nowBtn = $("pjCloudNow");
    if (nowBtn) nowBtn.addEventListener("click", function () { cloudSaveNow(true); });
    var restoreBtn = $("pjCloudRestore");
    if (restoreBtn) restoreBtn.addEventListener("click", cloudRestore);
    var codeBtn = $("pjCloudCodeBtn");
    if (codeBtn) codeBtn.addEventListener("click", function () { cloudRevealCode(); cloudCopyCode(); });
    var copyBtn = $("pjCloudCopy");
    if (copyBtn) copyBtn.addEventListener("click", cloudCopyCode);
    var codeInput = $("pjCloudCode");
    if (codeInput) codeInput.addEventListener("focus", function () { this.select(); });
    window.addEventListener("online", function () {
      if (cloudState.dirty || cloudState.error) {
        cloudState.retry = 0;
        cloudSaveNow(false);
      }
    });
  }
  function findProject(id) {
    for (var i = 0; i < projects.length; i++) if (projects[i].id === id) return projects[i];
    return null;
  }

  /* ---------- 派生数据 ---------- */
  function netOf(p) {
    if (p.wear != null) {
      if (p.gain == null) return null;
      return Math.round(((p.gain || 0) - p.wear) * 100) / 100;
    }
    if (p.cost == null && p.gain == null) return null;
    return Math.round(((p.gain || 0) - (p.cost || 0)) * 100) / 100;
  }
  function sortedLogs(p) {
    return p.logs.map(function (l, i) { return { l: l, i: i }; })
      .sort(function (a, b) {
        if (a.l.date !== b.l.date) return a.l.date < b.l.date ? 1 : -1;
        return b.i - a.i;
      }).map(function (x) { return x.l; });
  }
  function cdInfo(dateStr) {
    var d = dayDiff(dateStr);
    if (d == null) return null;
    if (d < 0) return { cls: "over", text: "已过 " + (-d) + " 天" };
    if (d === 0) return { cls: "today", text: "就是今天" };
    if (d === 1) return { cls: "soon", text: "明天" };
    if (d <= 7) return { cls: "soon", text: "还有 " + d + " 天" };
    return { cls: "", text: "还有 " + d + " 天" };
  }
  function matches(p, q) {
    if (!q) return true;
    var hay = [p.name, p.platform, p.chain, p.sector, p.wallet, p.event, p.note, p.caution, p.steps, p.missingSteps, p.rewardText, p.startDate, p.endDate,
      p.completed ? "已完成" : "未完成", p.tags.join(" ")].join(" ").toLowerCase();
    var words = q.toLowerCase().split(/\s+/).filter(Boolean);
    for (var i = 0; i < words.length; i++) if (hay.indexOf(words[i]) < 0) return false;
    return true;
  }
  function filtered() {
    var out = projects.filter(function (p) {
      if (state.status !== "all" && p.status !== state.status) return false;
      if (state.done === "done" && !p.completed) return false;
      if (state.done === "todo" && p.completed) return false;
      return matches(p, state.search.trim());
    });
    var s = state.sort;
    out.sort(function (a, b) {
      if (s === "date") {
        var ad = a.nextDate || "9999-12-31", bd = b.nextDate || "9999-12-31";
        if (ad !== bd) return ad < bd ? -1 : 1;
        return b.updatedAt - a.updatedAt;
      }
      if (s === "pnl") {
        var an = netOf(a), bn = netOf(b);
        if (an == null && bn == null) return b.updatedAt - a.updatedAt;
        if (an == null) return 1;
        if (bn == null) return -1;
        if (an !== bn) return bn - an;
        return b.updatedAt - a.updatedAt;
      }
      if (s === "cost") {
        var ac = a.cost == null ? -1 : a.cost, bc = b.cost == null ? -1 : b.cost;
        if (ac !== bc) return bc - ac;
        return b.updatedAt - a.updatedAt;
      }
      if (s === "name") return a.name.localeCompare(b.name, "zh-Hans-CN");
      return b.updatedAt - a.updatedAt;
    });
    return out;
  }
  function cardEl(id) {
    var cards = document.querySelectorAll("#pjList .pj-card");
    for (var i = 0; i < cards.length; i++) if (cards[i].getAttribute("data-id") === id) return cards[i];
    return null;
  }
  function scrollToCard(id, flash) {
    var el = cardEl(id);
    if (!el) return;
    if (el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "center" });
    if (flash) {
      el.classList.add("pj-flash");
      setTimeout(function () { el.classList.remove("pj-flash"); }, 2600);
    }
  }

  /* ---------- 渲染：统计 / 关键日期 / 状态筛选 ---------- */
  function renderStats() {
    var box = $("pjStats");
    var total = projects.length;
    box.hidden = total === 0;
    if (!total) { box.innerHTML = ""; return; }
    var active = 0, done = 0, finished = 0, cost = 0, gain = 0, hasCost = false, hasGain = false, net = 0, hasNet = false;
    for (var i = 0; i < total; i++) {
      var p = projects[i];
      if (ACTIVE[p.status]) active++;
      if (p.status === "tge" || p.status === "claimed") done++;
      if (p.completed) finished++;
      if (p.cost != null) { cost += p.cost; hasCost = true; }
      if (p.gain != null) { gain += p.gain; hasGain = true; }
      var pn = netOf(p);
      if (pn != null) { net += pn; hasNet = true; }
    }
    net = Math.round(net * 100) / 100;
    box.innerHTML =
      '<div class="pj-stat"><span>项目总数</span><strong>' + total + "</strong></div>" +
      '<div class="pj-stat"><span>已完成</span><strong class="' + (finished > 0 ? "pos" : "") + '">' + finished + "</strong></div>" +
      '<div class="pj-stat"><span>未完成</span><strong>' + (total - finished) + "</strong></div>" +
      '<div class="pj-stat"><span>进行中</span><strong>' + active + "</strong></div>" +
      '<div class="pj-stat"><span>已发币 / 已领取</span><strong>' + done + "</strong></div>" +
      '<div class="pj-stat"><span>总投入</span><strong>' + (hasCost ? esc(fmtUsd(cost)) : "—") + "</strong></div>" +
      '<div class="pj-stat"><span>已实现收益</span><strong class="' + (gain > 0 ? "pos" : "") + '">' + (hasGain ? esc(fmtUsd(gain)) : "—") + "</strong></div>" +
      '<div class="pj-stat"><span title="已实现收益 − 磨损（未填磨损时按投入）">净额</span><strong class="' + (net > 0 ? "pos" : net < 0 ? "neg" : "") + '">' + (hasNet ? esc(signedUsd(net)) : "—") + "</strong></div>";
  }

  function renderDue() {
    var box = $("pjDue");
    var items = projects.filter(function (p) { return p.nextDate && !TERMINAL[p.status]; })
      .map(function (p) { return { p: p, d: dayDiff(p.nextDate) }; })
      .filter(function (x) { return x.d != null; })
      .sort(function (a, b) { return a.d - b.d; });
    if (!items.length) { box.hidden = true; box.innerHTML = ""; return; }
    var over = items.filter(function (x) { return x.d < 0; }).length;
    var shown = items.slice(0, 6);
    box.hidden = false;
    box.innerHTML = '<h3><span>关键日期</span><small>共 ' + items.length + " 个" + (over ? " · " + over + " 个已过期" : "") + "</small></h3>" +
      shown.map(function (x) {
        var c = cdInfo(x.p.nextDate);
        return '<button type="button" class="pj-due-row" data-due="' + esc(x.p.id) + '">' +
          '<span class="pj-due-name">' + esc(x.p.name) + "</span>" +
          '<span class="pj-due-ev">' + esc(x.p.event || "关键日期") + "</span>" +
          '<time datetime="' + esc(x.p.nextDate) + '">' + esc(x.p.nextDate) + "</time>" +
          '<span class="pj-cd ' + c.cls + '">' + esc(c.text) + "</span></button>";
      }).join("");
  }

  function initChips() {
    var html = '<button type="button" class="chip" data-status="all">全部<span class="pj-chip-n" data-cnt="all"></span></button>';
    for (var i = 0; i < STATUS_ORDER.length; i++) {
      var k = STATUS_ORDER[i];
      html += '<button type="button" class="chip" data-status="' + k + '">' + STATUS[k] + '<span class="pj-chip-n" data-cnt="' + k + '"></span></button>';
    }
    $("pjChips").innerHTML = html;
  }

  function renderChips() {
    var box = $("pjChips");
    box.hidden = projects.length === 0;
    var counts = { all: projects.length };
    for (var i = 0; i < projects.length; i++) counts[projects[i].status] = (counts[projects[i].status] || 0) + 1;
    var btns = box.querySelectorAll("[data-status]");
    for (var j = 0; j < btns.length; j++) {
      var b = btns[j], k = b.getAttribute("data-status");
      b.classList.toggle("active", k === state.status);
      b.setAttribute("aria-pressed", k === state.status ? "true" : "false");
      var sub = b.querySelector("[data-cnt]");
      if (sub) sub.textContent = String(counts[k] || 0);
    }
  }

  /* ---------- 渲染：项目卡片 ---------- */
  function logsHTML(p) {
    var list = sortedLogs(p);
    var inner = list.length
      ? '<ul class="pj-log-list">' + list.map(function (l) {
          return "<li><time datetime=\"" + esc(l.date) + '" title="' + esc(l.date) + '">' + esc(l.date.slice(5)) + "</time>" +
            "<p>" + esc(l.text) + "</p>" +
            '<button type="button" class="pj-log-del" data-act="del-log" data-log="' + esc(l.id) + '" aria-label="删除这条进度记录" title="删除这条">✕</button></li>';
        }).join("") + "</ul>"
      : '<p class="pj-log-empty">还没有进度记录，记下第一步：做了什么、结果如何、下一步。</p>';
    return '<div class="pj-logs"' + (openLogs[p.id] ? "" : " hidden") + ">" + inner +
      '<form class="pj-log-form" autocomplete="off">' +
      '<input type="date" class="pj-log-date" aria-label="进度日期" value="' + todayStr() + '" max="2099-12-31">' +
      '<input type="text" class="pj-log-text" aria-label="进度内容" maxlength="500" placeholder="记下这一步：做了什么 / 结果 / 下一步" required>' +
      '<button type="submit" class="pj-btn pj-btn-main">记下</button>' +
      "</form></div>";
  }

  function rangeHTML(p) {
    if (!p.startDate && !p.endDate) return "";
    var bits = [];
    if (p.startDate) bits.push('<span class="pj-range-item"><small>开始</small><b>' + esc(p.startDate) + "</b></span>");
    if (p.startDate && p.endDate) bits.push('<span class="pj-range-sep" aria-hidden="true">→</span>');
    if (p.endDate) {
      var d = dayDiff(p.endDate);
      var tail = "";
      if (d != null) {
        if (d < 0) tail = '<em class="pj-range-cd over">已结束 ' + (-d) + " 天</em>";
        else if (d === 0) tail = '<em class="pj-range-cd today">今天结束</em>';
        else if (d <= 7) tail = '<em class="pj-range-cd soon">还有 ' + d + " 天结束</em>";
        else tail = '<em class="pj-range-cd">还有 ' + d + " 天结束</em>";
      }
      bits.push('<span class="pj-range-item"><small>结束</small><b>' + esc(p.endDate) + "</b>" + tail + "</span>");
    }
    return '<div class="pj-range">' + bits.join("") + "</div>";
  }

  function cautionHTML(p) {
    var lines = cautionLines(p.caution);
    if (!p.caution && !lines.length) return "";
    var src = p.cautionSources || [];
    var verified = src.length > 0;
    var badge = verified ? "AI 分析 · 已检索核实" : "AI 分析 · 待核实";
    var list = lines.length
      ? '<ul class="pj-caution-list">' + lines.map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") + "</ul>"
      : '<p class="pj-caution-text">' + esc(p.caution) + "</p>";
    var srcHTML = src.length
      ? '<div class="pj-caution-src"><span>核实来源</span>' + src.map(function (s) {
          return '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + esc(s.title || s.url) + " ↗</a>";
        }).join("") + "</div>"
      : "";
    var when = p.cautionAt ? " · 核实于 " + esc(shortDate(p.cautionAt)) : "";
    return '<section class="pj-caution' + (verified ? " verified" : "") + '" aria-label="注意事项">' +
      '<div class="pj-caution-head"><strong>注意事项</strong><span class="pj-caution-badge">' + badge + when + "</span></div>" +
      list + srcHTML + "</section>";
  }

  function stepsHTML(p) {
    var steps = listLines(p.steps, 12);
    var missing = listLines(p.missingSteps, 8);
    if (!steps.length && !missing.length) return "";
    var h = '<section class="pj-steps" aria-label="标准步骤">';
    if (steps.length) {
      h += '<div class="pj-steps-head"><strong>标准步骤</strong><span class="pj-steps-badge">AI 补全</span></div>' +
        '<ol class="pj-steps-list">' + steps.map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") + "</ol>";
    }
    if (missing.length) {
      h += '<div class="pj-missing"><strong>你漏掉的步骤</strong><ul>' +
        missing.map(function (t) { return "<li>" + esc(t) + "</li>"; }).join("") + "</ul></div>";
    }
    return h + "</section>";
  }


  var ELIG_STATUS = { reviewing: "审核中", announced: "已公布", unannounced: "未公布", unknown: "待核实" };
  function eligCountdown(dateStr, label) {
    var d = dayDiff(dateStr);
    if (d == null) return "";
    if (d < 0) return label + "已过 " + (-d) + " 天";
    if (d === 0) return label + "就是今天";
    if (d === 1) return label + "明天";
    return "距" + label + "还有 " + d + " 天";
  }
  function eligibilityAlertHTML(p) {
    var e = p.eligibility;
    if (!e || p.completed) return "";
    var items = [["资格公布", e.eligibilityDate], ["铸造/公开", e.mintDate]];
    var msgs = [];
    for (var i = 0; i < items.length; i++) {
      var d = dayDiff(items[i][1]);
      if (d != null && d <= 2) msgs.push(eligCountdown(items[i][1], items[i][0]) + "（" + items[i][1] + "）");
    }
    if (!msgs.length) return "";
    return '<div class="pj-elig-alert" role="alert">⏰ 时间提醒（页面内）：' + esc(msgs.join("；")) + "，请到官方渠道确认资格。</div>";
  }
  function eligibilityHTML(p) {
    var e = p.eligibility;
    if (!e) return "";
    var badge = e.verified ? "AI 检索 · 已核实" : "AI 检索 · 待核实";
    var when = e.checkedAt ? " · 查询于 " + esc(fmtDateTime(e.checkedAt)) : "";
    var rows = [];
    rows.push('<div class="pj-elig-row"><span>资格状态</span><b>' + esc(ELIG_STATUS[e.status] || "待核实") + "</b></div>");
    if (e.eligibilityDate) rows.push('<div class="pj-elig-row"><span>资格公布</span><b>' + esc(e.eligibilityDate) + '</b><em>' + esc(eligCountdown(e.eligibilityDate, "公布")) + "</em></div>");
    else rows.push('<div class="pj-elig-row"><span>资格公布</span><b>官方未公布 · 待核实</b></div>');
    if (e.eligibilityMethod) rows.push('<div class="pj-elig-row"><span>公布方式</span><b>' + esc(e.eligibilityMethod) + "</b></div>");
    if (e.mintDate) rows.push('<div class="pj-elig-row"><span>铸造/公开</span><b>' + esc(e.mintDate) + '</b><em>' + esc(eligCountdown(e.mintDate, "铸造")) + "</em></div>");
    else rows.push('<div class="pj-elig-row"><span>铸造/公开</span><b>官方未公布 · 待核实</b></div>');
    var srcHTML = e.sources && e.sources.length
      ? '<div class="pj-caution-src"><span>来源</span>' + e.sources.map(function (src) {
          return '<a href="' + esc(src.url) + '" target="_blank" rel="noopener noreferrer">' +
            (src.grade ? "[" + esc(src.grade) + "] " : "") + esc(src.title || src.url) + " ↗</a>";
        }).join("") + "</div>"
      : "";
    return '<section class="pj-elig' + (e.verified ? " verified" : "") + '" aria-label="资格与时间查询结果">' +
      '<div class="pj-elig-head"><strong>资格 / 时间</strong><span class="pj-elig-badge">' + badge + when + "</span></div>" +
      rows.join("") +
      (e.summary ? '<p class="pj-elig-summary">' + esc(e.summary) + "</p>" : "") +
      srcHTML +
      '<p class="pj-elig-note">提醒为页面内提醒：打开本页时临近 48 小时或已过时间会在卡片顶部高亮，无后台推送。</p>' +
      "</section>";
  }

  function cardHTML(p) {
    var net = netOf(p);
    var netCls = net == null ? "" : net > 0 ? " pos" : net < 0 ? " neg" : " zero";
    var netTitle = p.wear != null ? "净额 = 已实现收益 − 磨损" : "净额 = 已实现收益 − 投入成本";
    var netHTML = net == null ? "" : '<span class="pj-net' + netCls + '" title="' + netTitle + '">' + esc(signedUsd(net)) + "</span>";

    var metaBits = [p.platform, p.chain, p.sector, p.wallet].filter(Boolean);
    var metaHTML = metaBits.length ? '<p class="pj-meta">' + esc(metaBits.join(" · ")) + "</p>" : "";

    var metricsHTML = "";
    if (p.cost != null || p.wear != null || p.gain != null) {
      metricsHTML = '<div class="pj-metrics">' +
        "<span>投入<b>" + esc(p.cost == null ? "—" : fmtUsd(p.cost)) + "</b></span>" +
        (p.wear != null ? "<span>磨损<b" + (p.wear > 0 ? ' class="neg"' : "") + ">" + esc(fmtUsd(p.wear)) + "</b></span>" : "") +
        "<span>已实现<b>" + esc(p.gain == null ? "—" : fmtUsd(p.gain)) + "</b></span>" +
        '<span class="pj-src-tag">' + (p.aiAt ? ((p.cautionSources && p.cautionSources.length) ? "AI 补 · 已核实" : "AI 补 · 待核实") : "你填") + "</span>" +
        "</div>";
    }
    var rewardBits = [];
    if (p.rewardText) rewardBits.push(esc(p.rewardText));
    if (p.rewardUsd != null) rewardBits.push("≈ " + esc(fmtUsd(p.rewardUsd)));
    var rewardHTML = rewardBits.length ? '<p class="pj-reward"><span>奖励</span><b>' + rewardBits.join(" · ") + "</b></p>" : "";

    var aiTag = p.aiAt ? '<span class="pj-ai-tag" title="' + esc(p.aiProvider || "AI 生成") + '">' + (p.cautionSources && p.cautionSources.length ? "AI 生成 · 已核实" : "AI 生成 · 待核实") + "</span>" : "";

    var dateHTML = "";
    if (p.nextDate) {
      var c = cdInfo(p.nextDate);
      dateHTML = '<div class="pj-date' + (c && c.cls === "over" ? " over" : "") + '">' +
        '<span class="pj-date-ev">' + esc(p.event || "关键日期") + "</span>" +
        "<b>" + esc(p.nextDate) + "</b>" +
        (c ? '<span class="pj-cd ' + c.cls + '">' + esc(c.text) + "</span>" : "") +
        "</div>";
    }

    var noteHTML = p.note ? '<p class="pj-note-text" title="' + esc(p.note) + '">' + esc(p.note) + "</p>" : "";
    var tagsHTML = p.tags.length ? '<div class="pj-tags">' + p.tags.map(function (t) { return '<span class="pj-tag">#' + esc(t) + "</span>"; }).join("") + "</div>" : "";

    var logOpen = !!openLogs[p.id];
    var footHTML = '<div class="pj-foot">' +
      '<div class="pj-foot-info">' +
      '<button type="button" class="pj-log-toggle" data-act="log-toggle" aria-expanded="' + (logOpen ? "true" : "false") + '" aria-label="展开或收起进度记录">进度 ' + p.logs.length + " 条 " + (logOpen ? "▴" : "▾") + "</button>" +
      "<span>更新 " + esc(shortDate(p.updatedAt)) + (p.editCount ? " · 已编辑 " + p.editCount + " 次" : "") + "</span>" +
      "</div>" +
      '<div class="pj-actions">' +
      '<button type="button" class="pj-btn pj-btn-main" data-act="log">+ 记进度</button>' +
      '<button type="button" class="pj-btn pj-btn-ai" data-act="ai">AI 核实</button>' +
      '<button type="button" class="pj-btn pj-btn-ai" data-act="eligibility">' + (p.eligibility ? "重新查询资格/时间" : "查询资格/时间") + "</button>" +
      '<button type="button" class="pj-btn" data-act="edit">编辑</button>' +
      '<button type="button" class="pj-btn pj-btn-done' + (p.completed ? " is-done" : "") + '" data-act="toggle-done">' + (p.completed ? "改回未完成" : "标记已完成") + "</button>" +
      '<button type="button" class="pj-btn pj-btn-danger" data-act="del">删除</button>' +
      "</div></div>";

    return '<article class="panel pj-card' + (p.status === "dropped" ? " pj-card-dropped" : "") + (p.completed ? " pj-card-done" : "") + '" data-id="' + esc(p.id) + '">' +
      '<div class="pj-card-top">' +
      '<div class="pj-card-head">' +
      '<div class="pj-name-row">' +
      '<h3 class="pj-name">' + esc(p.name) + "</h3>" +
      '<span class="pj-badge pj-st-' + p.status + '">' + STATUS[p.status] + "</span>" +
      '<span class="pj-done-badge ' + (p.completed ? "done" : "todo") + '">' + (p.completed ? "✓ 已完成" : "未完成") + "</span>" +
      aiTag +
      (p.priority ? '<span class="pj-prio pj-prio-' + p.priority + '" title="优先级 ' + p.priority + '">' + p.priority + "</span>" : "") +
      (p.url ? '<a class="pj-link" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer" aria-label="打开项目链接" title="打开项目链接">↗</a>' : "") +
      "</div>" + metaHTML +
      "</div>" + netHTML +
      "</div>" +
      eligibilityAlertHTML(p) + metricsHTML + rewardHTML + rangeHTML(p) + dateHTML + eligibilityHTML(p) + stepsHTML(p) + cautionHTML(p) + noteHTML + tagsHTML + footHTML + logsHTML(p) +
      "</article>";
  }

  function renderList() {
    var box = $("pjList");
    var list = filtered();
    if (!projects.length) {
      box.innerHTML = '<div class="panel pj-empty">' +
        '<div class="pj-empty-icon" aria-hidden="true">＋</div>' +
        "<h3>还没有项目记录</h3>" +
        "<p>把在跟的项目记下来：链、赛道、投入、关键日期，每一步进度写进时间线。只保存在本机浏览器，不上云。</p>" +
        '<button type="button" class="pj-btn pj-btn-main pj-empty-btn" data-act="add">＋ 新建项目记录</button>' +
        "</div>";
      return;
    }
    if (!list.length) {
      box.innerHTML = '<div class="panel pj-empty">' +
        "<h3>没有符合条件的项目</h3>" +
        "<p>换个关键词，或清空筛选看看全部记录。</p>" +
        '<button type="button" class="pj-btn pj-empty-btn" data-act="clear-filter">清空筛选</button>' +
        "</div>";
      return;
    }
    box.innerHTML = list.map(cardHTML).join("") +
      '<button type="button" class="pj-new-card" data-act="add">＋ 新建项目记录</button>';
  }

  function render() {
    renderStats();
    renderDue();
    renderChips();
    renderList();
  }

  /* ---------- 新增 / 编辑弹窗 ---------- */
  function formError(msg) {
    var e = $("pjFormErr");
    if (!msg) { e.hidden = true; e.textContent = ""; return; }
    e.textContent = msg;
    e.hidden = false;
  }

  function openForm(p) {
    lastFocus = document.activeElement;
    $("pjFormTitle").textContent = p ? ("编辑项目 · 第 " + ((p.editCount || 0) + 1) + " 次编辑") : "新增项目";
    $("pjFId").value = p ? p.id : "";
    $("pjFName").value = p ? p.name : "";
    $("pjFPlatform").value = p ? p.platform : "";
    $("pjFChain").value = p ? p.chain : "";
    $("pjFSector").value = p ? p.sector : "";
    $("pjFStatus").value = p ? p.status : "watch";
    $("pjFDone").value = p && p.completed ? "done" : "todo";
    $("pjFPriority").value = p ? p.priority : "";
    $("pjFCost").value = p && p.cost != null ? p.cost : "";
    $("pjFWear").value = p && p.wear != null ? p.wear : "";
    $("pjFGain").value = p && p.gain != null ? p.gain : "";
    $("pjFReward").value = p ? p.rewardText : "";
    $("pjFRewardUsd").value = p && p.rewardUsd != null ? p.rewardUsd : "";
    $("pjFStart").value = p ? p.startDate : "";
    $("pjFEnd").value = p ? p.endDate : "";
    $("pjFDate").value = p ? p.nextDate : "";
    $("pjFEvent").value = p ? p.event : "";
    $("pjFUrl").value = p ? p.url : "";
    $("pjFWallet").value = p ? p.wallet : "";
    $("pjFTags").value = p ? p.tags.join(" ") : "";
    $("pjFSteps").value = p ? p.steps : "";
    $("pjFMissing").value = p ? p.missingSteps : "";
    $("pjFCaution").value = p ? p.caution : "";
    $("pjFNote").value = p ? p.note : "";
    formAi = p && p.caution ? { cautionText: p.caution, sources: normSources(p.cautionSources), at: p.cautionAt || null } : null;
    var aiBtn = $("pjAiBtn");
    if (aiBtn) { aiBtn.disabled = false; aiBtn.textContent = "AI 分析并检索核实"; }
    var aiStatus = $("pjAiStatus");
    if (aiStatus) { aiStatus.hidden = true; aiStatus.textContent = ""; aiStatus.className = "pj-ai-status"; }
    formError("");
    $("pjModal").hidden = false;
    document.body.classList.add("pj-modal-open");
    setTimeout(function () { try { $("pjFName").focus(); } catch (e) {} }, 30);
  }

  function closeForm() {
    $("pjModal").hidden = true;
    document.body.classList.remove("pj-modal-open");
    formAi = null;
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch (e) {} }
  }

  function readForm() {
    var id = $("pjFId").value;
    var name = $("pjFName").value.trim();
    if (!name) { formError("先填项目名。"); $("pjFName").focus(); return null; }
    var costRaw = $("pjFCost").value.trim();
    var wearRaw = $("pjFWear").value.trim();
    var gainRaw = $("pjFGain").value.trim();
    var rewardUsdRaw = $("pjFRewardUsd").value.trim();
    var cost = costRaw === "" ? null : parseFloat(costRaw);
    var wear = wearRaw === "" ? null : parseFloat(wearRaw);
    var gain = gainRaw === "" ? null : parseFloat(gainRaw);
    var rewardUsd = rewardUsdRaw === "" ? null : parseFloat(rewardUsdRaw);
    if (costRaw !== "" && (!isFinite(cost) || cost < 0)) { formError("投入本金要填 ≥ 0 的数字，或留空。"); $("pjFCost").focus(); return null; }
    if (wearRaw !== "" && (!isFinite(wear) || wear < 0)) { formError("磨损成本要填 ≥ 0 的数字，或留空。"); $("pjFWear").focus(); return null; }
    if (gainRaw !== "" && (!isFinite(gain) || gain < 0)) { formError("已实现收益要填 ≥ 0 的数字，或留空。"); $("pjFGain").focus(); return null; }
    if (rewardUsdRaw !== "" && (!isFinite(rewardUsd) || rewardUsd < 0)) { formError("奖励折算要填 ≥ 0 的数字，或留空。"); $("pjFRewardUsd").focus(); return null; }
    var urlRaw = $("pjFUrl").value.trim();
    var url = normUrl(urlRaw);
    if (urlRaw && !url) { formError("链接格式不对，换一个 http(s) 地址试试。"); $("pjFUrl").focus(); return null; }
    var startDate = validDateStr($("pjFStart").value) ? $("pjFStart").value : "";
    var endDate = validDateStr($("pjFEnd").value) ? $("pjFEnd").value : "";
    if (startDate && endDate && startDate > endDate) {
      formError("开始日期不能晚于结束日期，请改一下。"); $("pjFStart").focus(); return null;
    }
    var exist = id ? findProject(id) : null;
    var now = Date.now();
    var caution = $("pjFCaution").value.trim().slice(0, 1200);
    var aiSame = formAi && caution && formAi.cautionText === caution;
    var oldSame = exist && caution && exist.caution === caution;
    var cautionSources = aiSame ? normSources(formAi.sources) : (oldSame ? normSources(exist.cautionSources) : []);
    var cautionAt = cautionSources.length ? (aiSame ? (formAi.at || now) : (oldSame ? exist.cautionAt : now)) : null;
    var completed = $("pjFDone").value === "done";
    var rec = {
      id: exist ? exist.id : uid("p"),
      name: name.slice(0, 80),
      platform: $("pjFPlatform").value.trim().slice(0, 40),
      chain: $("pjFChain").value.trim().slice(0, 40),
      sector: $("pjFSector").value.trim().slice(0, 40),
      status: STATUS[$("pjFStatus").value] ? $("pjFStatus").value : "watch",
      priority: PRIORITIES.indexOf($("pjFPriority").value) >= 0 ? $("pjFPriority").value : "",
      cost: cost == null ? null : Math.round(cost * 100) / 100,
      wear: wear == null ? null : Math.round(wear * 100) / 100,
      gain: gain == null ? null : Math.round(gain * 100) / 100,
      rewardText: $("pjFReward").value.trim().slice(0, 200),
      rewardUsd: rewardUsd == null ? null : Math.round(rewardUsd * 100) / 100,
      startDate: startDate,
      endDate: endDate,
      nextDate: validDateStr($("pjFDate").value) ? $("pjFDate").value : "",
      event: $("pjFEvent").value.trim().slice(0, 30),
      url: url,
      wallet: $("pjFWallet").value.trim().slice(0, 60),
      tags: splitTags($("pjFTags").value),
      note: $("pjFNote").value.trim().slice(0, 1000),
      steps: $("pjFSteps").value.trim().slice(0, 1600),
      missingSteps: $("pjFMissing").value.trim().slice(0, 800),
      caution: caution,
      cautionSources: cautionSources,
      cautionAt: cautionAt,
      aiAt: exist ? exist.aiAt : null,
      aiProvider: exist ? exist.aiProvider : "",
      completed: completed,
      completedAt: completed ? (exist && exist.completed && exist.completedAt ? exist.completedAt : now) : null,
      editCount: exist ? (exist.editCount || 0) + 1 : 0,
      logs: exist ? exist.logs : [],
      createdAt: exist ? exist.createdAt : now,
      updatedAt: now
    };
    if (exist) projects[projects.indexOf(exist)] = rec;
    else projects.unshift(rec);
    save(projects);
    closeForm();
    formAi = null;
    /* 新增/编辑后回到「全部 + 空搜索」，避免刚改完的项目被当前筛选藏起来 */
    state.status = "all";
    state.done = "all";
    state.search = "";
    $("pjSearch").value = "";
    var df = $("pjDoneFilter");
    if (df) df.value = "all";
    render();
    scrollToCard(rec.id, true);
    return rec;
  }

  /* ---------- 导出 / 导入 ---------- */
  function download(name, text, mime) {
    try {
      var blob = new Blob([text], { type: mime || "application/octet-stream" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        URL.revokeObjectURL(url);
        if (a.parentNode) a.parentNode.removeChild(a);
      }, 400);
    } catch (e) { alert("导出失败：" + (e && e.message || e)); }
  }
  function csvCell(v) {
    var s = v == null ? "" : String(v);
    if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function exportJson() {
    if (!projects.length) { alert("还没有项目记录，先新增一条再导出。"); return; }
    download("actnow-projects-" + todayStr() + ".json",
      JSON.stringify({ app: "ActNow", type: "projects", version: 3, exportedAt: new Date().toISOString(), projects: projects }, null, 2),
      "application/json");
  }
  function exportCsv() {
    if (!projects.length) { alert("还没有项目记录，先新增一条再导出。"); return; }
    var head = ["项目名", "平台/渠道", "链/生态", "赛道", "状态", "完成情况", "优先级", "开始日期", "结束日期", "投入本金USD", "磨损USD", "已实现收益USD", "奖励明细", "奖励折算USD", "净额USD", "关键日期", "关键事件", "标准步骤", "易漏步骤核对", "注意事项", "核实来源", "链接", "参与账号", "标签", "备注", "编辑次数", "进度条数", "最近进度", "创建时间", "更新时间"];
    var rows = projects.map(function (p) {
      var ls = sortedLogs(p);
      var latest = ls.length ? ls[0].date + " " + ls[0].text : "";
      return [p.name, p.platform, p.chain, p.sector, STATUS[p.status], p.completed ? "已完成" : "未完成", p.priority, p.startDate, p.endDate,
        p.cost == null ? "" : p.cost, p.wear == null ? "" : p.wear, p.gain == null ? "" : p.gain,
        p.rewardText, p.rewardUsd == null ? "" : p.rewardUsd,
        netOf(p) == null ? "" : netOf(p), p.nextDate, p.event, p.steps, p.missingSteps, p.caution,
        (p.cautionSources || []).map(function (s) { return (s.title || "") + " " + s.url; }).join(" | "),
        p.url, p.wallet, p.tags.join(" "), p.note, p.editCount || 0,
        p.logs.length, latest, fmtDateTime(p.createdAt), fmtDateTime(p.updatedAt)];
    });
    var csv = "\ufeff" + [head].concat(rows).map(function (r) { return r.map(csvCell).join(","); }).join("\r\n");
    download("actnow-projects-" + todayStr() + ".csv", csv, "text/csv;charset=utf-8");
  }
  function importFile(file) {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { alert("文件太大（超过 2MB），不像是项目记录的备份。"); return; }
    var reader = new FileReader();
    reader.onload = function () {
      var data;
      try { data = JSON.parse(String(reader.result || "")); }
      catch (e) { alert("读不出这个 JSON 文件，请确认是本站导出的备份。"); return; }
      var arr = Array.isArray(data) ? data : (data && Array.isArray(data.projects) ? data.projects : null);
      if (!arr) { alert("文件里没有 projects 列表，请确认是「项目记录」导出的备份。"); return; }
      var incoming = [], bad = 0;
      for (var i = 0; i < arr.length; i++) {
        var p = norm(arr[i]);
        if (p) incoming.push(p); else bad++;
      }
      if (!incoming.length) { alert("没有可导入的有效项目（至少要有项目名）。"); return; }
      var dup = 0;
      for (var j = 0; j < incoming.length; j++) if (findProject(incoming[j].id)) dup++;
      var msg = "将导入 " + incoming.length + " 个项目" + (dup ? "（其中 " + dup + " 个与现有记录同 ID，会覆盖更新）" : "") +
        (bad ? "，跳过 " + bad + " 条无效数据" : "") + "。\n现有其他记录保留，继续？";
      if (!confirm(msg)) return;
      for (var k = 0; k < incoming.length; k++) {
        var cur = findProject(incoming[k].id);
        if (cur) projects[projects.indexOf(cur)] = incoming[k];
        else projects.push(incoming[k]);
      }
      save(projects);
      render();
      alert("已导入 " + incoming.length + " 个项目。");
    };
    reader.onerror = function () { alert("读取文件失败，请重试。"); };
    reader.readAsText(file);
  }

  /* ---------- AI 分析 + 检索核实 ---------- */
  function setToast(msg, isErr) {
    var el = $("pjToast");
    if (!el) { if (isErr) alert(msg); return; }
    el.textContent = msg;
    el.classList.toggle("err", !!isErr);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, isErr ? 6500 : 4800);
  }

  function aiPayload(o) {
    return {
      name: String(o.name || "").trim(),
      chain: String(o.chain || "").trim(),
      sector: String(o.sector || "").trim(),
      url: normUrl(o.url || ""),
      note: String(o.note || "").trim().slice(0, 400),
      status: String(o.status || "").trim()
    };
  }

  function requestAi(payload) {
    return fetch("/api/projects-ai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "接口返回异常（HTTP " + r.status + "）" }; });
    }).then(function (d) {
      if (!d || !d.ok) throw new Error((d && d.error) || "AI 分析失败");
      return d;
    });
  }

  function runAiForProject(p, btn) {
    var oldText = btn ? btn.textContent : "";
    if (btn) { btn.disabled = true; btn.textContent = "检索核实中…"; }
    setToast("正在检索公开来源并让 AI 分析，约 10–25 秒…");
    requestAi(aiPayload(p)).then(function (d) {
      if (d.startDate) p.startDate = d.startDate;
      if (d.endDate) p.endDate = d.endDate;
      if (d.cautionText) p.caution = String(d.cautionText).slice(0, 1200);
      p.cautionSources = normSources(d.sources || []);
      p.cautionAt = d.generatedAt || Date.now();
      p.updatedAt = Date.now();
      save(projects);
      render();
      var msg = "已完成 AI 核实：生成 " + (d.cautionCount || cautionLines(p.caution).length) + " 条注意事项";
      msg += d.startDate ? " · 开始 " + d.startDate : " · 未检索到明确开始日期";
      msg += d.endDate ? " · 结束 " + d.endDate : " · 未检索到明确结束日期";
      if (p.cautionSources.length) msg += " · 已附 " + p.cautionSources.length + " 个核实来源";
      setToast(msg);
    }).catch(function (e) {
      if (btn) { btn.disabled = false; btn.textContent = oldText || "AI 核实"; }
      setToast("AI 核实失败：" + ((e && e.message) || "网络错误") + "。已保留原有内容。", true);
    });
  }


  function runEligibilityForProject(p, btn) {
    var oldText = btn ? btn.textContent : "";
    if (btn) { btn.disabled = true; btn.textContent = "查询中…"; }
    setToast("正在检索官方来源查询资格/时间，约 10–25 秒…");
    var payload = aiPayload(p);
    payload.mode = "eligibility";
    payload.platform = p.platform || "";
    payload.note = [p.note, p.rewardText, listLines(p.steps, 4).join("；")].filter(Boolean).join(" ").slice(0, 600);
    requestAi(payload).then(function (d) {
      var e = normEligibility(d.eligibility);
      if (!e) throw new Error("接口没有返回查询结果");
      p.eligibility = e;
      var next = e.mintDate || e.eligibilityDate;
      if (next && !p.nextDate && dayDiff(next) != null && dayDiff(next) >= 0) {
        p.nextDate = next;
        if (!p.event) p.event = e.mintDate ? "铸造/公开" : "资格公布";
      }
      p.updatedAt = Date.now();
      save(projects);
      render();
      var bits = ["资格状态：" + (ELIG_STATUS[e.status] || "待核实")];
      bits.push(e.eligibilityDate ? "公布 " + e.eligibilityDate : "公布时间官方未公布");
      bits.push(e.mintDate ? "铸造 " + e.mintDate : "铸造时间官方未公布");
      setToast("查询完成：" + bits.join(" · ") + (e.sources.length ? " · 来源 " + e.sources.length + " 个" : " · 未检索到来源"));
    }).catch(function (err) {
      if (btn) { btn.disabled = false; btn.textContent = oldText || "查询资格/时间"; }
      setToast("资格/时间查询失败：" + ((err && err.message) || "网络错误") + "。已保留原有内容，可点按钮重试。", true);
    });
  }

  function runAiForForm() {
    var nameEl = $("pjFName");
    var name = nameEl.value.trim();
    if (!name) { formError("先填项目名，再让 AI 分析。"); nameEl.focus(); return; }
    var urlRaw = $("pjFUrl").value.trim();
    var url = normUrl(urlRaw);
    if (urlRaw && !url) { formError("链接格式不对，先改好链接再让 AI 分析。"); $("pjFUrl").focus(); return; }
    formError("");
    var btn = $("pjAiBtn");
    var st = $("pjAiStatus");
    btn.disabled = true;
    btn.textContent = "正在检索核实…";
    st.hidden = false;
    st.className = "pj-ai-status";
    st.textContent = "正在检索公开来源并让 AI 分析（约 10–25 秒），请稍等…";
    var payload = aiPayload({
      name: name, chain: $("pjFChain").value, sector: $("pjFSector").value,
      url: urlRaw, note: $("pjFNote").value, status: $("pjFStatus").value
    });
    requestAi(payload).then(function (d) {
      if (d.startDate) $("pjFStart").value = d.startDate;
      if (d.endDate) $("pjFEnd").value = d.endDate;
      var ct = String(d.cautionText || "").slice(0, 1200);
      if (ct) $("pjFCaution").value = ct;
      var srcs = normSources(d.sources || []);
      formAi = { cautionText: ct, sources: srcs, at: d.generatedAt || Date.now() };
      var parts = [];
      parts.push(d.startDate ? "开始 " + d.startDate : "开始日期未检索到明确日期，已保留原值");
      parts.push(d.endDate ? "结束 " + d.endDate : "结束日期未检索到明确日期，已保留原值");
      parts.push("注意事项 " + (d.cautionCount || cautionLines(ct).length) + " 条");
      parts.push(srcs.length ? "已附 " + srcs.length + " 个核实来源" : "未返回公开来源");
      st.className = "pj-ai-status ok";
      st.textContent = "AI 分析完成：" + parts.join(" · ") + "。请核对内容后点「保存项目」。";
      btn.disabled = false;
      btn.textContent = "重新 AI 分析并检索核实";
    }).catch(function (e) {
      st.className = "pj-ai-status err";
      st.textContent = "AI 分析失败：" + ((e && e.message) || "网络错误") + "。已保留原内容。";
      btn.disabled = false;
      btn.textContent = "AI 分析并检索核实";
    });
  }

  /* ---------- 一键生成 / 一键录入 ---------- */
  function setGenStatus(msg, cls) {
    var el = $("pjGenStatus");
    if (!el) { if (cls === "err" && msg) alert(msg); return; }
    if (!msg) { el.hidden = true; el.textContent = ""; el.className = "pj-gen-status"; return; }
    el.hidden = false;
    el.textContent = msg;
    el.className = "pj-gen-status" + (cls ? " " + cls : "");
  }

  function runGenerate() {
    var textEl = $("pjGenText"), urlEl = $("pjGenUrl"), btn = $("pjGenBtn");
    if (!textEl || !btn) return;
    var text = textEl.value.trim();
    if (text.length < 2) {
      setGenStatus("先写一句项目的大致信息，例如：平台 + 做了什么 + 投入/磨损/得到多少。", "err");
      textEl.focus();
      return;
    }
    var urlRaw = urlEl ? urlEl.value.trim() : "";
    var url = normUrl(urlRaw);
    if (urlRaw && !url) {
      setGenStatus("链接格式不对，换一个 http(s) 地址，或把链接清空再试。", "err");
      if (urlEl) urlEl.focus();
      return;
    }
    btn.disabled = true;
    btn.textContent = "检索 + AI 生成中…";
    setGenStatus("正在检索公开资料并让 AI 标准化字段、补全步骤与注意事项（约 10–25 秒）…", "");
    requestAi({ mode: "generate", text: text, url: url }).then(function (d) {
      var p = d && d.project;
      if (!p) throw new Error("接口没有返回生成结果");
      var now = Date.now();
      var rec = norm(p);
      if (!rec) throw new Error("生成结果缺少项目名");
      rec.id = uid("p");
      rec.createdAt = now;
      rec.updatedAt = now;
      rec.editCount = 0;
      rec.logs = [];
      if (!rec.aiAt) rec.aiAt = d.generatedAt || now;
      if (!rec.aiProvider) rec.aiProvider = d.provider || "Keenable 检索 + AI 分析核实";
      projects.unshift(rec);
      save(projects);
      state.status = "all";
      state.done = "all";
      state.search = "";
      $("pjSearch").value = "";
      var df = $("pjDoneFilter");
      if (df) df.value = "all";
      render();
      scrollToCard(rec.id, true);
      textEl.value = "";
      if (urlEl) urlEl.value = "";
      btn.disabled = false;
      btn.textContent = "一键生成并录入";
      var bits = [];
      bits.push("投入 " + (rec.cost == null ? "未识别" : fmtUsd(rec.cost)));
      bits.push("磨损 " + (rec.wear == null ? "未识别" : fmtUsd(rec.wear)));
      if (rec.rewardText) bits.push("奖励 " + rec.rewardText);
      else if (rec.rewardUsd != null) bits.push("奖励 " + fmtUsd(rec.rewardUsd));
      if (rec.startDate || rec.endDate) bits.push("时间 " + (rec.startDate || "?") + " → " + (rec.endDate || "?"));
      bits.push("步骤 " + listLines(rec.steps, 12).length + " 条");
      if (listLines(rec.missingSteps, 8).length) bits.push("补漏 " + listLines(rec.missingSteps, 8).length + " 条");
      bits.push("注意事项 " + cautionLines(rec.caution).length + " 条");
      setGenStatus("已一键录入「" + rec.name + "」：" + bits.join(" · ") + "。可点卡片上的「编辑」继续补改。", "ok");
      setToast("已一键录入：" + rec.name + "（" + (rec.completed ? "已完成" : STATUS[rec.status]) + "）");
    }).catch(function (e) {
      btn.disabled = false;
      btn.textContent = "一键生成并录入";
      setGenStatus("一键生成失败：" + ((e && e.message) || "网络错误") + "。已保留你写的内容，可稍后重试。", "err");
    });
  }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    $("pjAddBtn").addEventListener("click", function () { openForm(null); });
    var cloudManage = $("pjCloudManage");
    if (cloudManage) cloudManage.addEventListener("click", function () {
      var acts = $("pjCloudActions");
      var open = acts.hidden;
      acts.hidden = !open;
      cloudManage.setAttribute("aria-expanded", open ? "true" : "false");
      cloudManage.textContent = open ? "收起" : "管理";
    });
    var genBtn = $("pjGenBtn");
    if (genBtn) genBtn.addEventListener("click", runGenerate);
    var genText = $("pjGenText");
    if (genText) genText.addEventListener("keydown", function (ev) {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") { ev.preventDefault(); runGenerate(); }
    });

    $("pjSearch").addEventListener("input", function () { state.search = this.value; renderList(); });
    $("pjSort").addEventListener("change", function () { state.sort = this.value; renderList(); });
    var doneFilter = $("pjDoneFilter");
    if (doneFilter) doneFilter.addEventListener("change", function () { state.done = this.value; renderList(); });

    $("pjChips").addEventListener("click", function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest("[data-status]") : null;
      if (!b) return;
      state.status = b.getAttribute("data-status");
      render();
    });

    $("pjDue").addEventListener("click", function (ev) {
      var row = ev.target && ev.target.closest ? ev.target.closest("[data-due]") : null;
      if (!row) return;
      var id = row.getAttribute("data-due");
      if (!findProject(id)) return;
      state.status = "all";
      state.done = "all";
      state.search = "";
      $("pjSearch").value = "";
      var df = $("pjDoneFilter");
      if (df) df.value = "all";
      render();
      scrollToCard(id, true);
    });

    /* 列表内：点按钮 / 提交进度 */
    var listBox = $("pjList");
    listBox.addEventListener("click", function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest("[data-act]") : null;
      if (!btn) return;
      var act = btn.getAttribute("data-act");
      if (act === "add") { openForm(null); return; }
      if (act === "clear-filter") {
        state.status = "all";
        state.done = "all";
        state.search = "";
        $("pjSearch").value = "";
        var df0 = $("pjDoneFilter");
        if (df0) df0.value = "all";
        render();
        return;
      }
      var card = btn.closest(".pj-card");
      var p = card ? findProject(card.getAttribute("data-id")) : null;
      if (!p) return;

      if (act === "log-toggle" || act === "log") {
        /* 「+ 记进度」只展开并聚焦输入框；「进度 n 条 ▾」才是开合开关 */
        if (act === "log") openLogs[p.id] = true;
        else if (openLogs[p.id]) delete openLogs[p.id];
        else openLogs[p.id] = true;
        renderList();
        if (openLogs[p.id]) {
          var nc = cardEl(p.id);
          var inp = nc ? nc.querySelector(".pj-log-text") : null;
          if (inp) {
            if (inp.scrollIntoView) inp.scrollIntoView({ block: "nearest" });
            inp.focus();
          }
        }
      } else if (act === "edit") {
        openForm(p);
      } else if (act === "toggle-done") {
        p.completed = !p.completed;
        p.completedAt = p.completed ? Date.now() : null;
        p.updatedAt = Date.now();
        save(projects);
        render();
        setToast(p.completed ? "已标记为「已完成」" : "已改回「未完成」");
      } else if (act === "ai") {
        runAiForProject(p, btn);
      } else if (act === "eligibility") {
        runEligibilityForProject(p, btn);
      } else if (act === "del") {
        if (!confirm("删除项目「" + p.name + "」？\n该项目下的 " + p.logs.length + " 条进度记录会一起删除，不可恢复。")) return;
        projects = projects.filter(function (x) { return x.id !== p.id; });
        delete openLogs[p.id];
        save(projects);
        render();
      } else if (act === "del-log") {
        var lid = btn.getAttribute("data-log");
        var idx = -1;
        for (var i = 0; i < p.logs.length; i++) if (p.logs[i].id === lid) { idx = i; break; }
        if (idx < 0) return;
        if (!confirm("删除这条进度记录？\n「" + p.logs[idx].text.slice(0, 40) + "」")) return;
        p.logs.splice(idx, 1);
        p.updatedAt = Date.now();
        save(projects);
        render();
      }
    });

    listBox.addEventListener("submit", function (ev) {
      var f = ev.target;
      if (!f || !f.classList || !f.classList.contains("pj-log-form")) return;
      ev.preventDefault();
      var card = f.closest ? f.closest(".pj-card") : null;
      var p = card ? findProject(card.getAttribute("data-id")) : null;
      if (!p) return;
      var textEl = f.querySelector(".pj-log-text");
      var dateEl = f.querySelector(".pj-log-date");
      var text = textEl ? textEl.value.trim() : "";
      if (!text) { if (textEl) textEl.focus(); return; }
      p.logs.push({ id: uid("l"), date: dateEl && validDateStr(dateEl.value) ? dateEl.value : todayStr(), text: text.slice(0, 500) });
      p.updatedAt = Date.now();
      openLogs[p.id] = true;
      save(projects);
      render();
      var nc = cardEl(p.id);
      var ni = nc ? nc.querySelector(".pj-log-text") : null;
      if (ni) ni.focus();
    });

    /* 导出 / 导入 */
    $("pjExportJson").addEventListener("click", exportJson);
    $("pjExportCsv").addEventListener("click", exportCsv);
    $("pjImportFile").addEventListener("change", function () {
      var f = this.files && this.files[0];
      this.value = "";
      importFile(f);
    });

    /* 弹窗 */
    var aiBtn = $("pjAiBtn");
    if (aiBtn) aiBtn.addEventListener("click", runAiForForm);
    $("pjModal").addEventListener("click", function (ev) {
      var c = ev.target && ev.target.closest ? ev.target.closest("[data-pj-close]") : null;
      if (c) closeForm();
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && !$("pjModal").hidden) closeForm();
    });
    $("pjForm").addEventListener("submit", function (ev) {
      ev.preventDefault();
      readForm();
    });

    /* 其他标签页改了账本时同步 */
    window.addEventListener("storage", function (ev) {
      if (ev.key !== KEY) return;
      projects = load();
      render();
    });

    /* 账号云同步合并完成后刷新列表（本机旧记录导入/云端记录拉取） */
    window.addEventListener("actnow-projects-synced", function () {
      projects = load();
      render();
    });
  }

  function init() {
    if (!$("page-projects") || !$("pjList")) return;
    projects = load();
    initChips();
    bind();
    initCloud();
    render();
  }

  /* 路由切到本页时刷新一次（关键日期倒数是按「今天」实时算的） */
  window.addEventListener("hashchange", function () {
    if (location.hash === "#projects" && $("pjList")) render();
  });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  /* 调试 / 回归用：纯函数外露，不影响页面 */
  window.__actnowProjectsTest = { KEY: KEY, CLOUD_KEY: CLOUD_KEY, norm: norm, netOf: netOf, dayDiff: dayDiff, splitTags: splitTags, normUrl: normUrl, normSources: normSources, cautionLines: cautionLines, cloudNewId: cloudNewId, cloudValidId: cloudValidId };
})();
