/* ActNow · AI 协作办公室（真实数据投影）
 * 数据来源：GET /api/office/state（项目记录 / Agent 心跳 / 对外交接 / 事件）
 * 写操作：POST /api/office/action（coach / update_roles / ack_event）+ /api/project-handoff（会客区回复与反馈审核复用既有接口）
 * 不直接访问 Supabase，不渲染任何演示数字；所有数字都能在项目记录 / 交接表里找到出处。 */
(function () {
  "use strict";

  var ROLE_KEYS = ["recorder", "director", "notifier", "estimator", "executor", "coach", "reviewer"];
  var ROLE_LABELS = { recorder: "记录人", director: "总控", notifier: "通知人", estimator: "收益测算", executor: "执行", coach: "教练", reviewer: "质检" };
  var AGENT_NAMES = { owner: "你", doubao: "豆包", workbuddy: "WorkBuddy", "muse-1": "Muse-1", "muse-2": "Muse-2" };
  var ROLE_AGENTS = ["doubao", "workbuddy", "muse-1", "muse-2"];
  var STATUS = { watch: "观望", interact: "已交互", farm: "持续交互", snapshot: "已快照", tge: "已发币", claimed: "已领取", ended: "已了结", dropped: "已放弃" };
  var STEP_LABELS = { pending: "待办", in_progress: "进行中", self_reported: "自报完成 · 待补证据", verify_pending: "待核验", done: "已完成", blocked: "卡住", skipped: "已跳过" };
  var LOG_LABELS = { done: "上报完成", stuck: "上报卡住", skip: "跳过", evidence: "补充证据", verify: "核验通过", assign: "指派", note: "备注", agent_claim: "Agent 接单", agent_progress: "Agent 进度", agent_result: "Agent 回传", template: "套用模板" };
  var ITEM_LABELS = { claimed: "已领取", pending: "待发放", recurring: "周期产出", info: "其他权益" };
  var AGENT_STATUS = { working: "工作中", idle: "在线", offline: "离线" };

  var S = {
    token: "",
    data: null,
    error: "",
    loading: false,
    filter: "all",
    drawer: null,        // { type:'project', projectId, tab:'desk'|'coach', stepId } | { type:'visitors', focus }
    roleDraft: null,     // { projectId, roles:{...} }
    coachText: "",
    coachEvidence: "",
    drafts: {},          // 回复草稿：'q:<messageId>' / 'fb:<feedbackId>'
    busy: "",
    detail: null,        // 会客区：某会话消息
    initialProject: "",
    toasted: "",
    /* Agent 气泡：local=本页交互态（assist / 引导 / 回复），evidence=证据输入，serverSig=已看到的真实 Agent 消息签名 */
    bubbleLocal: {},
    bubbleEvidence: "",
    bubbleBusy: "",
    bubbleServerSig: {},
    bubbleOpen: "",      // 同一时间只展开一个：'' 表示四个全部折叠
    bubblePing: {},      // 折叠胶囊的新消息提示（agentId -> sig），不展示正文
    bubbleSeen: {},      // 已看过/已展开的实时消息签名
    bubbleOpenedAt: 0,
    bubbleScroll: {},    // 展开气泡的滚动位置（重渲染时保留）
    /* 智能轮询（默认 15s；?poll= / window.__actnowOfficePollMs 仅供测试注入，最小 1000ms） */
    poll: { timer: 0, enabled: false, stopped: false, failures: 0, lastOkAt: 0, lastSig: "", state: "idle", deferred: null },
    /* 豆包自由对话（bubble=气泡内，coach=教练抽屉）：草稿/等待/错误分 scope 保存，轮询重绘不丢输入 */
    chat: { draft: { bubble: "", coach: "" }, pending: { bubble: null, coach: null }, busy: { bubble: false, coach: false }, error: { bubble: "", coach: "" } },
    /* 流程模板：下拉选择与内联确认（避免原生 confirm 在手机上被拦） */
    tplSel: { projectId: "", templateId: "" },
    tplConfirm: { projectId: "", templateId: "" },
  };
  var CHAT_PLACEHOLDER = "告诉豆包：我做到哪了 / 卡在哪…";
  var chatSeq = 0;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function authToken() {
    try { return (JSON.parse(localStorage.getItem("actnow-auth-v1") || "null") || {}).accessToken || ""; } catch (e) { return ""; }
  }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function fmtTime(v, withYear) {
    if (!v) return "";
    var d = new Date(v);
    if (isNaN(d.getTime())) return "";
    return (withYear ? d.getFullYear() + "-" : "") + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }
  function fmtUsd(n) {
    if (n == null || !isFinite(n)) return "—";
    return "$" + Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
  }
  function toast(msg, isErr) {
    var el = $("ofToast");
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle("err", !!isErr);
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove("show"); }, isErr ? 5200 : 3600);
  }

  /* ---------------- 接口 ---------------- */
  function apiGetState() {
    var tk = authToken();
    if (!tk) return Promise.resolve({ ok: false, code: "unauthorized", error: "请先登录 ActNow 账号", _status: 401 });
    return fetch("/api/office/state", { headers: { authorization: "Bearer " + tk }, cache: "no-store" }).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "服务返回异常（HTTP " + r.status + "）" }; }).then(function (d) { d._status = r.status; return d; });
    }, function () { return { ok: false, error: "网络异常，请检查网络后重试", _status: 0 }; });
  }
  function postAction(body) {
    var tk = authToken();
    return fetch("/api/office/action", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + tk }, cache: "no-store",
      body: JSON.stringify(body),
    }).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "服务返回异常（HTTP " + r.status + "）" }; }).then(function (d) { d._status = r.status; return d; });
    }, function () { return { ok: false, error: "网络异常，请检查网络后重试", _status: 0 }; });
  }
  function handoffApi(action, body) {
    var tk = authToken();
    var payload = Object.assign({ action: action }, body || {});
    return fetch("/api/project-handoff", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + tk }, cache: "no-store",
      body: JSON.stringify(payload),
    }).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "服务返回异常（HTTP " + r.status + "）" }; }).then(function (d) { d._status = r.status; return d; });
    }, function () { return { ok: false, error: "网络异常，请检查网络后重试", _status: 0 }; });
  }

  function postCoachChat(body) {
    var tk = authToken();
    return fetch("/api/office/coach-chat", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + tk }, cache: "no-store",
      body: JSON.stringify(body),
    }).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "服务返回异常（HTTP " + r.status + "）" }; }).then(function (d) { d._status = r.status; return d; });
    }, function () { return { ok: false, code: "network_error", error: "网络异常，请检查网络后重试", _status: 0 }; });
  }

  /* ---------------- 智能轮询（自动同步 state） ---------------- */
  function nowClock(d) { var x = d || new Date(); return pad2(x.getHours()) + ":" + pad2(x.getMinutes()) + ":" + pad2(x.getSeconds()); }
  function pollBaseMs() {
    var ms = 15000;
    try {
      var q = new URLSearchParams(location.search).get("poll");
      if (q !== null && q !== "" && isFinite(Number(q)) && Number(q) > 0) ms = Number(q);
    } catch (e) { /* 忽略非法 query */ }
    try {
      var w = Number(window.__actnowOfficePollMs);
      if (w > 0 && isFinite(w)) ms = w;
    } catch (e2) { /* 忽略 */ }
    return Math.max(1000, Math.round(ms)); // 禁止高频轮询
  }
  function pollDelayMs() {
    return pollBaseMs() * Math.min(4, Math.pow(2, S.poll.failures || 0)); // 连续失败：1x → 2x → 4x（15→30→60s）
  }
  function renderSync() {
    var el = $("ofSync");
    if (!el) return;
    var st = S.poll.state || "idle";
    el.setAttribute("data-state", st);
    var stamp = S.poll.lastOkAt ? nowClock(new Date(S.poll.lastOkAt)) : "--:--:--";
    if (st === "unauthorized") { el.textContent = "登录已过期 · 自动同步已停止"; return; }
    if (st === "paused") { el.textContent = "自动同步 · 已暂停（页面在后台）"; return; }
    if (st === "error") { el.textContent = "自动同步 · 连接失败，" + Math.round(pollDelayMs() / 1000) + " 秒后重试"; return; }
    if (st === "deferred") {
      el.innerHTML = '自动同步 · <span class="of-sync-upd">上次更新 </span>' + esc(stamp) + " · 正在输入，稍后应用";
      return;
    }
    if (st === "ok") {
      el.innerHTML = '自动同步 · <span class="of-sync-upd">上次更新 </span>' + esc(stamp);
      return;
    }
    el.textContent = "自动同步 · 正在连接…";
  }
  function isEditingNow() {
    if (S.busy || S.bubbleBusy || S.chat.busy.bubble || S.chat.busy.coach) return true;
    var a = document.activeElement;
    if (!a) return false;
    var tag = String(a.tagName || "").toUpperCase();
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || a.isContentEditable === true;
  }
  function projectForSig(p) {
    if (!p) return p;
    var e = p.earnings;
    if (!e || typeof e !== "object" || e.updatedAt == null || !("expected" in e || "items" in e)) return p;
    // 派生字段 earnings.updatedAt 在项目没有手填收益时会用当前时间兜底，不能算作「状态变化」
    var out = {}, e2 = {};
    for (var k in p) { if (!Object.prototype.hasOwnProperty.call(p, k)) continue; if (k === "earnings") { for (var ek in e) { if (Object.prototype.hasOwnProperty.call(e, ek) && ek !== "updatedAt") e2[ek] = e[ek]; } out.earnings = e2; } else out[k] = p[k]; }
    return out;
  }
  function stateSignature(d) {
    if (!d) return "";
    try {
      return JSON.stringify({ a: d.agents || [], p: (d.projects || []).map(projectForSig), c: d.community || null, h: d.handoff || {}, e: d.events || [], k: d.kpis || {}, u: d.due || [], t: d.today || "" });
    } catch (e) { return String(Date.now()); }
  }
  function captureScroll() {
    var out = {};
    var db = $("ofDrawerBody"); if (db) out.drawer = db.scrollTop;
    var ql = $("ofQueueList"); if (ql) out.queue = ql.scrollTop;
    var tl = $("ofTeamList"); if (tl) out.team = tl.scrollTop;
    var st = document.querySelector(".of-stage"); if (st) out.stage = st.scrollTop;
    return out;
  }
  function restoreScroll(s) {
    if (!s) return;
    var db = $("ofDrawerBody"); if (db && typeof s.drawer === "number") db.scrollTop = s.drawer;
    var ql = $("ofQueueList"); if (ql && typeof s.queue === "number") ql.scrollTop = s.queue;
    var tl = $("ofTeamList"); if (tl && typeof s.team === "number") tl.scrollTop = s.team;
    var st = document.querySelector(".of-stage"); if (st && typeof s.stage === "number") st.scrollTop = s.stage;
  }
  function applyStateData(d, opts) {
    opts = opts || {};
    var force = opts.force === true;
    S.error = "";
    S.data = d;
    syncServerBubbles();
    if (S.initialProject) {
      var p0 = getProject(S.initialProject);
      S.initialProject = "";
      if (p0) S.drawer = { type: "project", projectId: p0.id, tab: "desk", stepId: "" };
      force = true;
    }
    if (S.drawer && S.drawer.type === "project" && !getProject(S.drawer.projectId)) S.drawer = null;
    if (S.drawer && S.drawer.type === "shared") {
      var sh = getSharedByKey(S.drawer.key);
      if (!sh) { S.drawer = null; force = true; }
      else if (sh.status !== "todo") {
        var own = getProjectByKey(sh.key);
        S.drawer = own ? { type: "project", projectId: own.id, tab: "desk", stepId: "" } : null;
        force = true;
      }
    }
    if (S.drawer && S.drawer.type === "project") {
      var p1 = getProject(S.drawer.projectId);
      var st = stepsOf(p1);
      if (S.drawer.stepId && !st.some(function (s) { return s.id === S.drawer.stepId; })) S.drawer.stepId = "";
    }
    var sig = stateSignature(d);
    var changed = sig !== S.poll.lastSig;
    S.poll.lastSig = sig;
    if (force || changed) {
      var sc = captureScroll();
      renderAll();
      restoreScroll(sc);
    }
  }
  function handleStateFailure(d, opts) {
    opts = opts || {};
    var msg = (d && d.error) || "加载失败";
    var unauthorized = !!(d && (d.code === "unauthorized" || d._status === 401));
    if (unauthorized) {
      S.error = "登录已失效，请回到 ActNow 首页重新登录后再打开办公室。";
      S.poll.stopped = true;
      S.poll.failures = 0;
      S.poll.deferred = null;
      S.poll.state = "unauthorized";
      stopPollTimer();
      renderSync();
      if (S.data) { renderKpis(); renderEvents(); renderQueue(); renderTeam(); renderVisitorStrip(); renderDrawer(); renderBubbles(); }
      else { S.data = null; renderKpis(); renderQueue(); renderTeam(); }
      toast(S.error, true);
      return;
    }
    S.poll.failures = Math.min(4, (S.poll.failures || 0) + 1);
    S.poll.state = "error";
    if (S.data) {
      // 已有数据时保留旧视图，只更新同步指示器；不刷控制台错误
      renderSync();
      if (!opts.silent) toast(msg, true);
      return;
    }
    S.error = msg;
    renderSync();
    renderKpis(); renderEvents(); renderQueue(); renderTeam(); renderVisitorStrip(); renderDrawer(); renderBubbles();
    if (!opts.silent) toast(S.error, true);
  }
  function stopPollTimer() { if (S.poll.timer) { clearTimeout(S.poll.timer); S.poll.timer = 0; } }
  function pollEnabled() { return !!(S.poll.enabled && !S.poll.stopped && authToken()); }
  function schedulePoll() {
    stopPollTimer();
    if (!pollEnabled()) return;
    if (document.hidden) { S.poll.state = "paused"; renderSync(); return; }
    S.poll.timer = setTimeout(function () { S.poll.timer = 0; pollTick(); }, pollDelayMs());
  }
  function pollTick() {
    if (!pollEnabled()) return;
    if (document.hidden) { S.poll.state = "paused"; renderSync(); return; }
    if (isEditingNow()) {
      // 正在输入 / 正在发请求：本轮跳过请求与 apply，稍后（失焦/空闲/可见）立即补
      S.poll.state = "deferred";
      renderSync();
      schedulePoll();
      return;
    }
    var seq = ++refreshSeq;
    apiGetState().then(function (d) {
      if (seq !== refreshSeq) return; // 被手动刷新/动作接管，由接管者调度下一次
      if (!d.ok) { handleStateFailure(d, { silent: true }); schedulePoll(); return; }
      if (isEditingNow()) {
        // 请求返回时用户刚好开始输入：延后 apply，绝不覆盖输入
        S.poll.deferred = d;
        S.poll.state = "deferred";
        renderSync();
        schedulePoll();
        return;
      }
      applyStateData(d, { force: false });
      S.poll.failures = 0;
      S.poll.lastOkAt = Date.now();
      S.poll.state = "ok";
      S.poll.deferred = null;
      renderSync();
      schedulePoll();
    });
  }
  function onEditingDone() {
    if (!pollEnabled() || document.hidden) return;
    if (isEditingNow()) return;
    if (S.poll.deferred) {
      applyStateData(S.poll.deferred, { force: false });
      S.poll.deferred = null;
      S.poll.failures = 0;
      S.poll.lastOkAt = Date.now();
      S.poll.state = "ok";
      renderSync();
      schedulePoll();
      return;
    }
    if (S.poll.state === "deferred") {
      S.poll.state = "ok";
      renderSync();
      stopPollTimer();
      pollTick();
    }
  }
  function onVisibilityChange() {
    if (!pollEnabled()) return;
    if (document.hidden) { stopPollTimer(); S.poll.state = "paused"; renderSync(); return; }
    if (S.poll.deferred && !isEditingNow()) {
      applyStateData(S.poll.deferred, { force: false });
      S.poll.deferred = null;
      S.poll.lastOkAt = Date.now();
      S.poll.state = "ok";
      renderSync();
    }
    stopPollTimer();
    pollTick(); // 切回可见立即补一次
  }

  /* ---------------- 找数据 ---------------- */
  function projects() { return (S.data && S.data.projects) || []; }
  function getProject(id) { var l = projects(); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
  function normKey(name) {
    var s = String(name == null ? "" : name);
    try { s = s.normalize("NFKC"); } catch (e) { /* ignore */ }
    return s.toLowerCase().replace(/[\s\u3000·•\-_—–:：,，.。!！?？'"“”‘’()（）\[\]【】\/\\|]+/g, "").slice(0, 120);
  }
  function community() { return (S.data && S.data.community && S.data.community.projects) || []; }
  function todoCommunity() { return community().filter(function (c) { return c && c.status === "todo"; }); }
  function getSharedByKey(key) {
    var k = String(key || "");
    var l = community();
    for (var i = 0; i < l.length; i++) if (l[i] && l[i].key === k) return l[i];
    return null;
  }
  function getProjectByKey(key) {
    var k = String(key || "");
    var l = projects();
    for (var i = 0; i < l.length; i++) if (l[i] && normKey(l[i].name) === k) return l[i];
    return null;
  }
  function agentName(id) { return AGENT_NAMES[id] || id || ""; }
  function handoffOf(p) { return (p && p.handoff) || null; }
  function stepsOf(p) { return (p && p.stepsTrack) || []; }
  function currentStep(p) {
    var st = stepsOf(p);
    for (var i = 0; i < st.length; i++) if (st[i].status !== "done" && st[i].status !== "skipped") return st[i];
    return null;
  }
  function coachStep(p) {
    if (!p) return null;
    var st = stepsOf(p);
    if (!st.length) return null;
    var want = S.drawer && S.drawer.stepId;
    if (want) { for (var i = 0; i < st.length; i++) if (st[i].id === want) return st[i]; }
    return currentStep(p) || st[st.length - 1];
  }
  function pendingOf(p) {
    var h = handoffOf(p);
    var n = h ? (h.pendingQuestionCount || 0) + (h.pendingFeedbackCount || 0) : 0;
    var st = stepsOf(p);
    for (var i = 0; i < st.length; i++) if (st[i].status === "self_reported" || st[i].status === "verify_pending") n++;
    return n;
  }
  function isBlocked(p) { return stepsOf(p).some(function (s) { return s.status === "blocked"; }); }
  function isActive(p) { return !p.completed && p.status !== "ended" && p.status !== "dropped"; }
  function filteredProjects() {
    var list = projects().slice();
    if (S.filter === "active") list = list.filter(isActive);
    else if (S.filter === "pending") list = list.filter(function (p) { return pendingOf(p) > 0; });
    else if (S.filter === "blocked") list = list.filter(isBlocked);
    else if (S.filter === "done") list = list.filter(function (p) { return p.completed === true; });
    return list;
  }

  /* ---------------- 顶栏 KPI ---------------- */
  function renderKpis() {
    var box = $("ofKpis");
    if (!box) return;
    var k = (S.data && S.data.kpis) || {};
    var items = [
      { key: "active", cls: "blue", label: "进行中项目", val: k.activeProjects || 0 },
      { key: "communityTodo", cls: "ok", label: "未做任务", val: k.communityTodo || 0 },
      { key: "pendingOwner", cls: "hot", label: "待你确认", val: k.pendingOwner || 0 },
      { key: "pendingFeedback", cls: "ok", label: "待审核反馈", val: k.pendingFeedback || 0 },
      { key: "blocked", cls: "warn", label: "阻塞项", val: k.blocked || 0 },
      { key: "due", cls: "purple", label: "即将到期", val: k.dueSoon || 0 },
    ];
    box.innerHTML = items.map(function (it) {
      return '<button type="button" class="of-kpi ' + it.cls + '" data-of="kpi" data-key="' + it.key + '" title="' + esc(it.label) + '（来自真实项目记录 / 共享任务池）"><small>' + esc(it.label) + "</small><b>" + esc(String(it.val)) + "</b></button>";
    }).join("");
    var today = (S.data && S.data.today) || "";
    var tEl = $("ofToday");
    if (tEl) tEl.textContent = today ? "今日 " + today : "—";
  }

  /* ---------------- 事件条 ---------------- */
  function renderEvents() {
    var box = $("ofEvents");
    if (!box) return;
    var evs = ((S.data && S.data.events) || []).filter(function (e) { return e.status === "unread"; });
    if (!S.data || !evs.length) { box.hidden = true; box.innerHTML = ""; return; }
    box.hidden = false;
    var html = '<span class="of-ev-all" style="font-size:12px;color:var(--of-muted);flex:0 0 auto">待处理提醒 ' + evs.length + " 条</span>";
    html += evs.slice(0, 5).map(function (e) {
      return '<button type="button" class="of-ev' + (e.severity === "urgent" ? " urgent" : "") + '" data-of="event" data-id="' + esc(e.id) + '" data-kind="' + esc(e.kind) + '" data-project="' + esc(e.projectId || "") + '" title="' + esc(e.body || e.title) + '"><span class="of-ev-dot"></span>' + esc(e.title) + "</button>";
    }).join("");
    if (evs.length > 5) html += '<span class="of-ev-all" style="font-size:12px;color:var(--of-muted);flex:0 0 auto">还有 ' + (evs.length - 5) + " 条</span>";
    html += '<button type="button" class="of-btn of-btn-sm of-ev-all" data-of="ack-all">全部已读</button>';
    box.innerHTML = html;
  }

  /* ---------------- 项目队列（我的任务 + 共享池未做任务） ---------------- */
  function ownCardHTML(p) {
    var sp = p.stepsProgress || {};
    var h = handoffOf(p);
    var badges = [];
    if (isBlocked(p)) badges.push('<span class="of-b of-b-red">阻塞</span>');
    if (h && h.pendingQuestionCount) badges.push('<span class="of-b of-b-orange">待确认 ' + h.pendingQuestionCount + "</span>");
    if (h && h.pendingFeedbackCount) badges.push('<span class="of-b of-b-green">反馈待审 ' + h.pendingFeedbackCount + "</span>");
    var selfN = stepsOf(p).filter(function (s) { return s.status === "self_reported" || s.status === "verify_pending"; }).length;
    if (selfN) badges.push('<span class="of-b of-b-blue">待核验 ' + selfN + "</span>");
    if (h && h.status === "published") badges.push('<span class="of-b of-b-dim">交接包 v' + (h.currentVersion || 0) + " 已发布</span>");
    if (p.earnings && p.earnings.expected && p.earnings.expected.kind === "unvaluable") badges.push('<span class="of-b of-b-dim">预计收益不可估值</span>');
    var c = getSharedByKey(normKey(p.name));
    if (c) {
      if (c.otherOwnersCount > 0) badges.push('<span class="of-b of-b-green">已互通 · ' + c.ownerCount + " 人记录</span>");
      else badges.push('<span class="of-b of-b-dim">对方未做</span>');
    }
    var activeCls = S.drawer && S.drawer.type === "project" && S.drawer.projectId === p.id ? " active" : "";
    return '<button type="button" class="of-pj' + activeCls + '" data-of="open-project" data-id="' + esc(p.id) + '">' +
      '<span class="of-pj-top"><span class="of-pj-name">' + esc(p.name) + '</span><span class="' + (p.completed ? "of-pj-done" : "of-pj-todo") + '">' + (p.completed ? "✓ 已完成" : "进行中") + "</span></span>" +
      '<span class="of-pj-meta"><span>' + esc(STATUS[p.status] || p.status) + "</span><span>步骤 " + (sp.done || 0) + "/" + (sp.total || 0) + "</span>" + (p.nextDate ? "<span>关键日 " + esc(p.nextDate) + "</span>" : "") + "</span>" +
      '<span class="of-pj-bar"><i style="width:' + (sp.percent || 0) + '%"></i></span>' +
      (badges.length ? '<span class="of-pj-badges">' + badges.join("") + "</span>" : "") +
      "</button>";
  }
  function sharedCardHTML(c) {
    var activeCls = S.drawer && S.drawer.type === "shared" && S.drawer.key === c.key ? " active" : "";
    var meta = [];
    if (c.platform) meta.push(c.platform);
    if (c.chain) meta.push(c.chain);
    if (c.sector) meta.push(c.sector);
    meta.push("步骤 " + (c.stepCount || 0));
    var badges = ['<span class="of-b of-b-orange">未做任务</span>'];
    if (c.ownerCount > 1) badges.push('<span class="of-b of-b-blue">' + c.ownerCount + " 人记录</span>");
    if (c.completedOwners > 0) badges.push('<span class="of-b of-b-green">有人已完成</span>');
    badges.push('<span class="of-b of-b-dim">可选 Agent 协助</span>');
    return '<button type="button" class="of-pj of-pj-community' + activeCls + '" data-of="open-shared" data-key="' + esc(c.key) + '">' +
      '<span class="of-pj-top"><span class="of-pj-name">' + esc(c.name) + '</span><span class="of-shared-todo-tag">未做任务</span></span>' +
      '<span class="of-pj-meta"><span>来自其他成员</span>' + meta.map(function (x) { return "<span>" + esc(x) + "</span>"; }).join("") + "</span>" +
      '<span class="of-pj-badges">' + badges.join("") + "</span>" +
      "</button>";
  }
  function renderQueue() {
    var listBox = $("ofQueueList");
    if (!listBox) return;
    if (S.error && !S.data) { listBox.innerHTML = '<div class="of-empty">' + esc(S.error) + "</div>"; return; }
    if (!S.data) { listBox.innerHTML = '<div class="of-empty">正在读取项目记录…</div>'; return; }
    var all = projects();
    var ownList = S.filter === "todo" ? [] : filteredProjects();
    var todoList = (S.filter === "all" || S.filter === "todo") ? todoCommunity() : [];
    var count = $("ofQueueCount");
    if (count) {
      if (S.filter === "todo") count.textContent = todoList.length + " 个未做任务";
      else if (S.filter === "all") count.textContent = "我的 " + ownList.length + " · 未做 " + todoList.length;
      else count.textContent = ownList.length + " / " + all.length + " 个项目";
    }
    if (!ownList.length && !todoList.length) {
      var emptyMsg = S.filter === "todo"
        ? "目前没有未做任务：其他成员记录的项目你都已经有记录或已领取。"
        : (all.length ? "当前筛选下没有项目。" : "还没有项目记录。到「项目记录」新增一条后，这里会实时出现。");
      listBox.innerHTML = '<div class="of-empty">' + emptyMsg + "</div>";
      return;
    }
    listBox.innerHTML = ownList.map(ownCardHTML).join("") + todoList.map(sharedCardHTML).join("");
  }

  /* ---------------- Agent 在岗 ---------------- */
  function renderTeam() {
    var box = $("ofTeamList");
    if (!box) return;
    // 只统计/展示内部 Agent（kind !== "owner"）：人工负责人「你」不算在线 Agent
    var agents = ((S.data && S.data.agents) || []).filter(function (a) { return a && a.kind !== "owner"; });
    if (!S.data) { box.innerHTML = '<div class="of-empty">正在读取 Agent 注册表…</div>'; return; }
    var online = agents.filter(function (a) { return a.online; }).length;
    var sub = $("ofTeamOnline");
    if (sub) sub.textContent = online + " / " + agents.length + " 在线";
    box.innerHTML = agents.map(function (a) {
      var cls = a.online ? (a.status === "working" ? " online working" : " online") : "";
      var task = a.online ? (a.currentTask || "在岗，暂无上报任务") : "未上报心跳（离线）";
      var last = a.lastSeenAt ? "最后心跳 " + fmtTime(a.lastSeenAt) : "尚无心跳记录";
      return '<div class="of-agent' + cls + '">' +
        agentAvatarHTML(a.id, a.name, "of-agent-ava") +
        '<span class="of-agent-dot" style="background:' + esc(a.online ? (a.color || "#3ee08f") : "#5b6684") + '"></span>' +
        '<div class="of-agent-main"><div class="of-agent-name">' + esc(a.name) + '<span class="of-agent-state">' + esc(AGENT_STATUS[a.status] || a.status) + "</span></div>" +
        '<div class="of-agent-role">' + esc(a.role || "") + "</div>" +
        '<div class="of-agent-task" title="' + esc(last) + '">' + esc(task) + "</div></div></div>";
    }).join("");
    hydrateAvatars(box);
    renderHandoffBox();
  }

  function renderHandoffBox() {
    var box = $("ofHandoffBox");
    if (!box) return;
    var h = (S.data && S.data.handoff) || {};
    if (h.loaded === false) {
      box.innerHTML = '<h3>羊毛同事会客区</h3><p>对外交接数据表尚未初始化（请先在 Supabase 执行 project_handoff 迁移）；办公室其他功能不受影响。</p>';
      return;
    }
    var spaces = h.spaces || [];
    var openSessions = (h.sessions || []).length;
    var published = spaces.filter(function (s) { return s.status === "published"; }).length;
    box.innerHTML = '<h3>羊毛同事会客区</h3>' +
      '<p>外部 Agent 只能读取公开交接包并向对外助教提问；越界 / 隐私问题会转到这里等你亲自回复。</p>' +
      '<div class="of-handoff-nums">' +
      '<span class="of-handoff-num' + (h.pendingQuestions && h.pendingQuestions.length ? " hot" : "") + '">待确认 ' + ((h.pendingQuestions || []).length) + "</span>" +
      '<span class="of-handoff-num' + (h.pendingFeedback && h.pendingFeedback.length ? " hot" : "") + '">反馈待审 ' + ((h.pendingFeedback || []).length) + "</span>" +
      '<span class="of-handoff-num">来访会话 ' + openSessions + "</span>" +
      '<span class="of-handoff-num">已发布交接包 ' + published + "</span>" +
      "</div>" +
      '<button type="button" class="of-btn of-btn-sm" data-of="open-visitors">打开会客区</button>';
  }

  function renderVisitorStrip() {
    var box = $("ofVisitorStrip");
    if (!box) return;
    var h = (S.data && S.data.handoff) || {};
    var n = h.activeVisitors || 0;
    var parts = [];
    if (n > 0) parts.push('<button type="button" class="of-visitor-pill" data-of="open-visitors">羊毛同事来访中 · ' + n + " 位</button>");
    if ((h.pendingQuestions || []).length) parts.push('<button type="button" class="of-visitor-pill" data-of="open-visitors" data-focus="questions">待你确认 ' + h.pendingQuestions.length + " 个问题</button>");
    if ((h.pendingFeedback || []).length) parts.push('<button type="button" class="of-visitor-pill" data-of="open-visitors" data-focus="feedback">待审核反馈 ' + h.pendingFeedback.length + " 条</button>");
    box.hidden = !parts.length;
    box.innerHTML = parts.join("");
  }

  /* ---------------- 抽屉 ---------------- */
  function drawerTitle(p) {
    var sp = p.stepsProgress || {};
    var h = handoffOf(p);
    return '<div class="of-kicker">项目作战桌</div><h2>' + esc(p.name) + "</h2>" +
      '<div class="of-pj-badges">' +
      '<span class="of-b of-b-dim">' + esc(STATUS[p.status] || p.status) + "</span>" +
      '<span class="of-b ' + (p.completed ? "of-b-green" : "of-b-orange") + '">' + (p.completed ? "✓ 已完成" : "进行中") + "</span>" +
      '<span class="of-b of-b-blue">步骤 ' + (sp.done || 0) + "/" + (sp.total || 0) + "</span>" +
      (p.nextDate ? '<span class="of-b of-b-dim">关键日 ' + esc(p.nextDate) + "</span>" : "") +
      (h ? '<span class="of-b ' + (h.status === "published" ? "of-b-green" : "of-b-dim") + '">交接包 ' + (h.status === "published" ? "v" + (h.currentVersion || 0) + " 已发布" : h.status === "revoked" ? "已撤销" : "草稿") + "</span>" : "") +
      "</div>";
  }

  function stepPill(st, p) {
    var label = stepStatusText(p, st);
    var extra = st.assignee && label.indexOf(agentName(st.assignee)) < 0 ? " · " + agentName(st.assignee) : "";
    return '<span class="of-step-st of-st-' + esc(st.status) + '">' + esc(label + extra) + "</span>";
  }

  function stepsListHTML(p, withNumbers) {
    var cur = currentStep(p);
    return '<ol class="of-steps">' + stepsOf(p).map(function (st, i) {
      return '<li class="of-step' + (cur && cur.id === st.id ? " current" : "") + '">' +
        '<span class="of-step-n">' + (i + 1) + "</span>" +
        '<span class="of-step-t">' + esc(st.title) + "</span>" + stepPill(st, p) +
        (st.evidenceUrl ? '<a class="of-step-ev" href="' + esc(st.evidenceUrl) + '" target="_blank" rel="noopener noreferrer">证据 ↗</a>' : "") +
        "</li>";
    }).join("") + "</ol>";
  }

  function earningsHTML(p) {
    var e = p.earnings || { expected: { kind: "unvaluable", reason: "暂无公开价格或官方兑换规则" }, items: [], invalidConditions: [] };
    var exp = e.expected || {};
    var isEst = exp.kind === "estimated" && exp.amount != null;
    var items = (e.items || []).map(function (it) {
      return '<li><span class="of-kind of-kind-' + esc(it.kind) + '">' + esc(ITEM_LABELS[it.kind] || "其他权益") + "</span>" + esc(it.text) + "</li>";
    }).join("");
    var invalid = (e.invalidConditions || []).length ? '<p class="of-note"><strong>失效条件：</strong>' + e.invalidConditions.map(esc).join("；") + "</p>" : "";
    return '<div class="of-sec"><h3>收益测算 <span class="of-sec-sub">只按已核实数据；无公开价格即「不可估值」，不编金额</span></h3>' +
      '<div class="of-earn-grid">' +
      "<span>已投入<b>" + esc(fmtUsd(e.invested == null ? 0 : e.invested)) + "</b></span>" +
      "<span>已实现现金<b>" + esc(e.realized == null ? "—" : fmtUsd(e.realized)) + "</b></span>" +
      "<span>预计现金收益<b class=\"" + (isEst ? "" : "unvaluable") + "\">" + (isEst ? esc(fmtUsd(exp.amount)) : "不可估值") + "</b></span>" +
      "</div>" +
      (items ? '<ul class="of-earn-items">' + items + "</ul>" : "") +
      (isEst ? '<p class="of-note">口径：' + esc(exp.formula || "沿用项目记录估算") + "（置信度 " + esc(exp.confidence || "low") + "，请人工核验来源）</p>" : '<p class="of-note"><strong>不可估值原因：</strong>' + esc(exp.reason || "暂无公开价格或官方兑换规则") + "。不用 AI 想象的价格计入收益。</p>") +
      invalid + "</div>";
  }

  function subBenefitsHTML(p) {
    var e = p.earnings || {};
    var items = e.items || [];
    var sp = p.stepsProgress || {};
    var rows = [];
    rows.push({ k: "主任务", v: p.completed ? "步骤已完成（" + (sp.done || 0) + "/" + (sp.total || 0) + " 步）" : "进行中（" + (sp.done || 0) + "/" + (sp.total || 0) + " 步）", cls: p.completed ? "of-kind-claimed" : "of-kind-recurring" });
    items.forEach(function (it) {
      if (it.kind === "pending") rows.push({ k: "待平台发放", v: it.text, cls: "of-kind-pending" });
      else if (it.kind === "recurring") rows.push({ k: "持续进行 · 需定期领取", v: it.text, cls: "of-kind-recurring" });
    });
    if (!items.length) rows.push({ k: "子权益", v: "项目记录里还没有奖励 / 权益说明", cls: "of-kind-info" });
    return '<div class="of-sec"><h3>子权益状态 <span class="of-sec-sub">主任务完成 ≠ 权益到账</span></h3><ul class="of-earn-items">' +
      rows.map(function (r) { return '<li><span class="of-kind ' + r.cls + '">' + esc(r.k) + "</span>" + esc(r.v) + "</li>"; }).join("") + "</ul></div>";
  }

  function remindersHTML(p) {
    var list = p.reminders || [];
    if (!list.length) return "";
    var tagOf = { recurring_claim: "每日 / 周期领取", pending_grant: "待发放", deadline: "到期" };
    return '<div class="of-sec"><h3>提醒 <span class="of-sec-sub">防漏领 / 防过期</span></h3>' +
      list.map(function (r) {
        return '<div class="of-rem of-rem-' + esc(r.kind) + '"><em>' + esc(tagOf[r.kind] || "提醒") + "</em><span>" + esc(r.title) + (r.note ? " · " + esc(r.note) : "") + "</span></div>";
      }).join("") + "</div>";
  }

  function logsHTML(p, max) {
    var logs = (p.progressLogs || []).slice().reverse();
    if (!logs.length) return '<div class="of-sec"><h3>最近进展</h3><p>还没有协作进度日志。点「教练」做一步，或点「卡住了」让 Muse-1 接手，这里会真实入库。</p></div>';
    var shown = logs.slice(0, max || 6);
    return '<div class="of-sec"><h3>协作进度日志 <span class="of-sec-sub">共 ' + logs.length + " 条 · 带时间 / 上报人 / 证据 / 下一步</span></h3>" +
      '<ul class="of-logs">' + shown.map(function (l) {
        return '<li class="of-log of-log-' + esc(l.kind) + '"><div class="of-log-top"><span>' + esc(fmtTime(l.at, true)) + '</span><span class="of-log-who">' + esc(l.actorName || "你") + '</span><span class="of-log-kind">' + esc(LOG_LABELS[l.kind] || "记录") + "</span>" +
          (l.assignee ? "<span>指派 " + esc(agentName(l.assignee)) + (l.status === "open" ? " · 处理中" : "") + "</span>" : "") +
          (l.evidence ? '<a href="' + esc(l.evidence) + '" target="_blank" rel="noopener noreferrer">证据 ↗</a>' : "") + "</div>" +
          (l.stepTitle ? '<p class="of-log-step">步骤：' + esc(l.stepTitle) + "</p>" : "") +
          (l.text ? "<p>" + esc(l.text) + "</p>" : "") +
          (l.next ? '<p class="of-log-next">下一步：' + esc(l.next) + "</p>" : "") + "</li>";
      }).join("") + "</ul></div>";
  }

  /* ---------------- Agent 任务状态识别（in_progress / 待你核验） ---------------- */
  function agentResultLogged(p, stepId) {
    var logs = (p && p.progressLogs) || [];
    for (var i = logs.length - 1; i >= 0; i--) {
      var l = logs[i];
      if (!l || l.stepId !== stepId) continue;
      if (l.kind === "agent_result") return true;
      if (l.kind === "verify" || l.kind === "done" || l.kind === "skip" || l.kind === "stuck" || l.kind === "assign") return false;
    }
    return false;
  }
  function stepStatusText(p, st) {
    if (!st) return "";
    if (st.status === "in_progress" && st.assignee) return "Agent 处理中 · " + agentName(st.assignee);
    if (st.status === "verify_pending" && agentResultLogged(p, st.id)) return "待你核验";
    if (st.status === "self_reported" && agentResultLogged(p, st.id)) return "Agent 已回传 · 待补证据";
    return STEP_LABELS[st.status] || st.status;
  }

  /* ---------------- 豆包自由对话（气泡 + 教练抽屉共用） ---------------- */
  function chatHistoryOf(p) { return (p && Array.isArray(p.coachChat)) ? p.coachChat : []; }
  function chatHTML(scope, p) {
    if (!p) return "";
    var list = chatHistoryOf(p);
    var pendAll = S.chat.pending[scope];
    var pend = pendAll && pendAll.projectId === p.id ? pendAll : null;
    var busy = !!S.chat.busy[scope] && (!pendAll || pendAll.projectId === p.id);
    var draft = S.chat.draft[scope] || "";
    var err = S.chat.error[scope] || "";
    var shown = list.slice(-8);
    var msgs = shown.map(function (m) {
      var who = m.role === "user" ? "user" : "bot";
      return '<div class="of-chat-msg of-chat-msg--' + who + '"><b>' + (who === "user" ? "你" : "豆包") + "</b><span>" + esc(m.text) + "</span></div>";
    }).join("");
    if (pend) msgs += '<div class="of-chat-msg of-chat-msg--user of-chat-msg--pending"><b>你</b><span>' + esc(pend.text) + "</span></div>";
    if (busy) msgs += '<div class="of-chat-msg of-chat-msg--bot of-chat-loading" role="status"><b>豆包</b><span>豆包正在想…</span></div>';
    if (!msgs && !busy) msgs = '<p class="of-chat-empty">可以问豆包：这一步怎么做、要交什么证据、容易漏什么。</p>';
    return '<div class="of-chat" data-chat-scope="' + esc(scope) + '" data-project="' + esc(p.id) + '" data-chat-busy="' + (busy ? "true" : "false") + '">' +
      '<div class="of-chat-head"><b>豆包教练 · 自由对话</b><span>只做教学，不改步骤</span></div>' +
      '<div class="of-chat-log" aria-live="polite">' + msgs + "</div>" +
      (err ? '<p class="of-chat-err" role="alert">' + esc(err) + "</p>" : "") +
      '<div class="of-chat-row">' +
        '<input type="text" class="of-chat-input" data-of="chat-input" data-scope="' + esc(scope) + '" placeholder="' + esc(CHAT_PLACEHOLDER) + '" maxlength="500" value="' + esc(draft) + '" aria-label="告诉豆包" autocomplete="off">' +
        '<button type="button" class="of-chat-send" data-of="chat-send" data-scope="' + esc(scope) + '"' + (busy ? " disabled" : "") + ">" + (busy ? "发送中…" : "发送") + "</button>" +
      "</div></div>";
  }
  function bubbleChatProject(agentId) {
    if (agentId !== "doubao") return null;
    var local = S.bubbleLocal.doubao;
    if (local && local.projectId) { var p = getProject(local.projectId); if (p) return p; }
    var a = getAgent("doubao");
    if (a && a.bubble && a.bubble.text && a.bubble.projectId) { var p2 = getProject(a.bubble.projectId); if (p2) return p2; }
    return coachTargetProject();
  }
  function rerenderChat(scope, toBottom) {
    if (scope === "bubble") {
      renderBubbles();
      var wrap = $("ofBubbles");
      var sc2 = wrap && wrap.querySelector('.of-bubble[data-agent="doubao"] .of-bubble-scroll');
      var log = wrap && wrap.querySelector('.of-chat[data-chat-scope="bubble"] .of-chat-log');
      if (log && toBottom) log.scrollTop = log.scrollHeight;
      if (sc2 && (toBottom || S.chat.busy.bubble)) sc2.scrollTop = sc2.scrollHeight;
      var inp = wrap && wrap.querySelector('.of-chat-input[data-scope="bubble"]');
      if (inp && !S.chat.busy.bubble && S.bubbleOpen === "doubao" && document.activeElement !== inp) {
        try { inp.focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
      }
    } else {
      var db = $("ofDrawerBody");
      var st = db ? db.scrollTop : 0;
      renderDrawer();
      var db2 = $("ofDrawerBody");
      if (db2) db2.scrollTop = st;
      var log2 = db2 && db2.querySelector('.of-chat[data-chat-scope="coach"] .of-chat-log');
      if (log2 && toBottom) log2.scrollTop = log2.scrollHeight;
    }
  }
  function chatSend(scope) {
    if (scope !== "bubble" && scope !== "coach") return;
    if (S.chat.busy[scope]) return;
    var draft = String(S.chat.draft[scope] || "").replace(/^\s+|\s+$/g, "");
    if (!draft) { toast("先输入想问豆包的话", true); return; }
    if (draft.length > 500) { S.chat.error[scope] = "单条消息最多 500 字"; rerenderChat(scope, false); return; }
    var p = null, step = null;
    if (scope === "coach") {
      p = S.drawer && S.drawer.type === "project" ? getProject(S.drawer.projectId) : null;
      step = p ? coachStep(p) : null;
    } else {
      p = bubbleChatProject("doubao");
      step = p ? currentStep(p) : null;
    }
    if (!p) { S.chat.error[scope] = "还没有项目记录，先去项目记录新增一条"; rerenderChat(scope, false); return; }
    if (!stepsOf(p).length) { S.chat.error[scope] = "这个项目还没有标准步骤，请先在项目记录里补全"; rerenderChat(scope, false); return; }
    var history = chatHistoryOf(p).slice(-6).map(function (m) { return { role: m.role === "user" ? "user" : "assistant", text: m.text }; });
    S.chat.pending[scope] = { projectId: p.id, text: draft, stepId: step ? step.id : "" };
    S.chat.error[scope] = "";
    S.chat.busy[scope] = true;
    S.chat.draft[scope] = "";
    rerenderChat(scope, false);
    var body = { projectId: p.id, message: draft };
    if (step && step.id) body.stepId = step.id;
    if (history.length) body.history = history;
    postCoachChat(body).then(function (d) {
      S.chat.busy[scope] = false;
      var pend = S.chat.pending[scope];
      if (d.ok) {
        S.chat.pending[scope] = null;
        var pp = getProject(p.id);
        if (pp) {
          if (Array.isArray(d.chat)) pp.coachChat = d.chat;
          else if (pend) {
            var at = new Date().toISOString();
            pp.coachChat = chatHistoryOf(pp).concat([
              { role: "user", text: pend.text, at: at, stepId: d.stepId || (step && step.id) || "" },
              { role: "assistant", text: d.reply, at: at, stepId: d.stepId || (step && step.id) || "" },
            ]).slice(-20);
          }
          syncChatLocal(pp); // 只把 coachChat/updatedAt 合并进本地副本（不上传整包），避免重载时旧 localStorage 覆盖服务端 coachChat
        }
        S.chat.error[scope] = "";
        rerenderChat(scope, true);
        refresh({ silent: true });
      } else {
        if (pend && !S.chat.draft[scope]) S.chat.draft[scope] = pend.text;
        S.chat.pending[scope] = null;
        var msg = d.error || "对话失败，请稍后重试";
        if (d.code === "model_not_configured") msg = "教练模型未配置，暂时无法自由对话；你仍可以点下方按钮完成步骤并真实写回记录。";
        S.chat.error[scope] = msg;
        rerenderChat(scope, false);
      }
    });
  }

  /* ---------------- 流程模板（P5 自媒体，可复用；定义在 functions/api/_office-templates.js，前端只读 state.templates） ---------------- */
  function templateCardHTML(p) {
    var templates = (S.data && S.data.templates) || [];
    if (!templates.length) {
      return '<div class="of-sec of-tpl-card" id="ofTplCard"><h3>套用流程模板 <span class="of-sec-sub">暂无可套用模板</span></h3><p class="of-note">服务端尚未提供流程模板（请确认已部署最新版本）；不影响其它功能。</p></div>';
    }
    var selId = (S.tplSel && S.tplSel.projectId === p.id && S.tplSel.templateId) || templates[0].id;
    var curTpl = null;
    for (var i = 0; i < templates.length; i++) if (templates[i].id === selId) curTpl = templates[i];
    if (!curTpl) curTpl = templates[0];
    var confirming = S.tplConfirm && S.tplConfirm.projectId === p.id && S.tplConfirm.templateId === curTpl.id;
    var busy = S.busy === "apply_template";
    var opts = templates.map(function (t) {
      return '<option value="' + esc(t.id) + '"' + (t.id === curTpl.id ? " selected" : "") + ">" + esc(t.name) + "（" + (t.stepCount || 0) + " 步）</option>";
    }).join("");
    return '<div class="of-sec of-tpl-card" id="ofTplCard">' +
      '<h3>套用流程模板 <span class="of-sec-sub">幂等合并 · 不覆盖已有步骤 / 证据 / 日志</span></h3>' +
      '<p class="of-note">把可复用流程模板合并进这个项目的步骤：已存在同 id 的步骤保留，缺失的按顺序追加；已完成步骤不会被重置。需要先把项目同步到云端。</p>' +
      '<div class="of-tpl-row">' +
      '<label class="of-tpl-lab" for="ofTplSelect">流程模板</label>' +
      '<select id="ofTplSelect" class="of-input of-tpl-select" data-of="tpl-pick" data-id="' + esc(p.id) + '" aria-label="选择流程模板">' + opts + "</select>" +
      '<button type="button" class="of-btn of-btn-sm of-btn-primary" data-of="apply-template" data-id="' + esc(p.id) + '"' + (busy ? " disabled" : "") + ">套用 P5 自媒体模板</button>" +
      "</div>" +
      '<p class="of-tpl-desc" id="ofTplDesc">' + esc(curTpl.description || "") + "</p>" +
      (confirming ? '<div class="of-tpl-confirm" id="ofTplConfirm" role="group" aria-label="确认套用模板"><p><b>确认套用「' + esc(curTpl.name) + '」？</b>已有步骤保留，缺失步骤按顺序追加；已完成步骤、已有证据与进度日志都不会改动。</p>' +
        '<div class="of-tpl-confirm-actions"><button type="button" class="of-btn of-btn-sm of-btn-primary" data-of="apply-template-confirm" data-id="' + esc(p.id) + '" data-tpl="' + esc(curTpl.id) + '"' + (busy ? " disabled" : "") + ">" + (busy ? "套用中…" : "确认套用") + "</button>" +
        '<button type="button" class="of-btn of-btn-sm" data-of="apply-template-cancel" data-id="' + esc(p.id) + '"' + (busy ? " disabled" : "") + ">取消</button></div></div>" : "") +
      "</div>";
  }

  function deskBody(p) {
    var roles = p.roles || {};
    var meta = p.roleMeta || {};
    var draft = S.roleDraft && S.roleDraft.projectId === p.id ? S.roleDraft.roles : null;
    var roleHTML = '<div class="of-roles">' + ROLE_KEYS.map(function (k) {
      var cur = draft ? draft[k] : roles[k];
      var m = meta[k] || {};
      var opts = ROLE_AGENTS.map(function (id) { return '<option value="' + id + '"' + (id === cur ? " selected" : "") + ">" + esc(agentName(id)) + "</option>"; }).join("");
      var when = m.assignedAt ? fmtTime(m.assignedAt) + " · " + (m.assignedBy === "owner" ? "你" : "默认") : "默认值班表";
      return '<label class="of-role"><small>' + esc(ROLE_LABELS[k]) + '</small><select data-of="role-pick" data-key="' + k + '" aria-label="' + esc(ROLE_LABELS[k]) + '">' + opts + '</select><span class="of-role-meta" title="指派时间与操作人">' + esc(when) + "</span></label>";
    }).join("") + "</div>" +
      '<div class="of-role-actions"><button type="button" class="of-btn of-btn-sm of-btn-primary" data-of="save-roles" data-id="' + esc(p.id) + '">保存分派</button>' +
      '<span class="of-note" style="margin:0!important">分派只允许已注册 Agent；保存会记录指派时间与操作人（你）。</span></div>';

    return '<div class="of-sec"><h3>角色分派 <span class="of-sec-sub">可配置 · 默认值班表</span></h3>' + roleHTML + "</div>" +
      '<div class="of-sec"><h3>步骤进度 <span class="of-sec-sub">' + (p.stepsProgress.done || 0) + " / " + (p.stepsProgress.total || 0) + " 已完成</span></h3>" +
      '<div class="of-progress"><i style="width:' + (p.stepsProgress.percent || 0) + '%"></i></div>' +
      (stepsOf(p).length ? stepsListHTML(p, true) : '<p>这个项目还没有标准步骤（到项目记录里补全后会自动派生）。</p>') + "</div>" +
      templateCardHTML(p) +
      subBenefitsHTML(p) + earningsHTML(p) + remindersHTML(p) + logsHTML(p, 8) +
      '<div class="of-sec"><h3>快捷入口</h3><div class="of-coach-actions">' +
      '<button type="button" class="of-btn of-btn-sm of-btn-primary" data-of="goto-tab" data-tab="coach">和 ' + esc(agentName(roles.coach || "doubao")) + " 教练一步步做</button>" +
      '<a class="of-btn of-btn-sm" href="/index.html#projects" style="text-decoration:none">打开完整项目记录</a>' +
      "</div><p class=\"of-note\">发布、重置或撤销交接包：项目记录卡片 →「交给羊毛同事」。</p></div>";
  }

  function coachBody(p) {
    var st = stepsOf(p);
    if (!st.length) return '<div class="of-sec"><p>这个项目还没有标准步骤，教练暂时无从教起；请先在项目记录里补全标准步骤并同步。</p></div>';
    var step = coachStep(p);
    var idx = st.indexOf(step);
    var cur = currentStep(p);
    var roles = p.roles || {};
    var coachId = roles.coach || "doubao";
    var coach = agentName(coachId);
    var chips = '<div class="of-stepchips">' + st.map(function (s, i) {
      return '<button type="button" class="of-stepchip' + (s.id === step.id ? " active" : "") + " " + esc(s.status) + '" data-of="pick-step" data-step="' + esc(s.id) + '">' + (i + 1) + ". " + esc(s.title.length > 14 ? s.title.slice(0, 14) + "…" : s.title) + "</button>";
    }).join("") + "</div>";
    var lead = cur
      ? "当前第 " + (st.indexOf(cur) + 1) + " 步 / 共 " + st.length + " 步"
      : "全部 " + st.length + " 步已走完 · 正在看第 " + (idx + 1) + " 步（可回看或继续打卡周期领取）";
    var evidenceBlock = step.evidenceUrl ? '<p class="of-coach-line"><b>已提交证据：</b><a class="of-link" href="' + esc(step.evidenceUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(step.evidenceUrl) + " ↗</a></p>" : "";
    var prep = [];
    if (step.prep) prep.push(step.prep);
    else (p.missingSteps ? String(p.missingSteps).split(/\r?\n/) : []).forEach(function (t) { t = t.trim(); if (t && prep.length < 3) prep.push(t); });
    var risks = [];
    if (step.risks) risks.push(step.risks);
    else (p.caution ? String(p.caution).split(/\r?\n/) : []).forEach(function (t) { t = t.trim(); if (t && risks.length < 3) risks.push(t); });
    var evidenceText = step.evidenceHint
      ? step.evidenceHint + "（" + (step.evidenceRequired ? "必须交：填 http/https 链接" : "可选：填 http/https 链接") + "）"
      : (step.evidenceRequired ? "需要：截图 / 链接 / 交易哈希 / 状态页（填 http/https 链接）" : "可选：有证据更便于核验；不交证据会记为「自报完成 · 待补证据」");
    var busy = S.busy === "coach";
    var canVerify = step.status === "verify_pending" || step.status === "self_reported";
    return '<div class="of-sec"><div class="of-coach-head">' + agentAvatarHTML(coachId, coach, "of-coach-ava") + '<div><b>' + esc(coach) + ' · 任务教练</b><small>一步一教：做什么 · 为什么 · 交什么证据 · 易漏点</small></div></div>' +
      '<p class="of-coach-line" style="margin-top:8px"><b>' + esc(lead) + "</b></p>" + chips + "</div>" +
      '<div class="of-sec of-coach-card"><h3>第 ' + (idx + 1) + " 步 · " + stepPill(step, p) + "</h3>" +
      "<h4>" + esc(step.title) + "</h4>" +
      '<p class="of-coach-line"><b>做什么：</b>' + esc(step.instruction || step.title) + "</p>" +
      '<p class="of-coach-line"><b>为什么做：</b>完成这一步才能通过验收并推进到下一步' + (cur && cur.id === step.id ? "；现在正卡在这一步。" : "。") + "</p>" +
      (prep.length ? '<p class="of-coach-line"><b>需要准备：</b>' + prep.map(esc).join("；") + "</p>" : "") +
      (risks.length ? '<p class="of-coach-line"><b>易漏点 / 风险：</b>' + risks.map(esc).join("；") + "</p>" : "") +
      '<p class="of-coach-line"><b>需要交什么证据：</b>' + esc(evidenceText) + "</p>" +
      evidenceBlock +
      '<div class="of-field"><label for="ofCoachEvidence">证据链接（http/https，可选）</label><input id="ofCoachEvidence" class="of-input" type="url" inputmode="url" placeholder="https://…（截图 / 交易哈希 / 状态页链接）" value="' + esc(S.coachEvidence) + '" maxlength="400"></div>' +
      '<div class="of-field"><label for="ofCoachText">补充说明（可选：结果 / 卡在哪里）</label><textarea id="ofCoachText" class="of-textarea" maxlength="500" placeholder="比如：水龙头领取成功，但跨链一直 pending">' + esc(S.coachText) + "</textarea></div>" +
      '<div class="of-coach-actions">' +
      '<button type="button" class="of-btn of-btn-primary of-btn-sm" data-of="coach" data-op="done"' + (busy ? " disabled" : "") + ">我做完了</button>" +
      '<button type="button" class="of-btn of-btn-sm of-btn-danger" data-of="coach" data-op="stuck"' + (busy ? " disabled" : "") + ">卡住了</button>" +
      '<button type="button" class="of-btn of-btn-sm" data-of="coach" data-op="assign_muse"' + (busy ? " disabled" : "") + ">让 Muse 代做</button>" +
      '<button type="button" class="of-btn of-btn-sm" data-of="coach" data-op="skip"' + (busy ? " disabled" : "") + ">先跳过</button>" +
      (canVerify ? '<button type="button" class="of-btn of-btn-sm of-btn-primary" data-of="coach" data-op="verify"' + (busy ? " disabled" : "") + ">核验通过</button>" : "") +
      "</div>" +
      '<p class="of-note">没交证据 = 记为「用户自报完成，待补证据」，不算已核实；卡住 / 让 Muse 代做 = 生成阻塞任务并指派 ' + esc(agentName((p.roles || {}).executor || "muse-1")) + '，办公室顶部会出现紧急提醒；核验通过才算完成并推进下一步。</p></div>' +
      chatHTML("coach", p) +
      logsHTML(p, 12);
  }

  /* ---------------- 交给羊毛同事 Agent：接入卡（复用交接室发布时拿到的 token + 邀请码） ---------------- */
  // 服务器只存哈希；发布成功时 handoff-owner.js 会在作者本人浏览器里临时保存一份分享信息（actnow-handoff-share-v1），
  // 办公室只读它来生成接入提示词与参考客户端命令；不写进静态资源 / 控制台日志；撤销或过期后自动不可用。
  var AGENT_SHARE_KEY = "actnow-handoff-share-v1";
  function readShareStash() {
    try { var v = JSON.parse(localStorage.getItem(AGENT_SHARE_KEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch (e) { return {}; }
  }
  function agentShareForCurrentUser() {
    var h = (S.data && S.data.handoff) || {};
    if (h.loaded === false) return null;
    var spaces = h.spaces || [];
    var byId = {};
    spaces.forEach(function (s) { if (s && s.spaceId) byId[s.spaceId] = s; });
    var map = readShareStash();
    var now = Date.now();
    var out = [];
    Object.keys(map).forEach(function (k) {
      var x = map[k];
      if (!x || !x.spaceId || !x.token || !x.inviteCode) return;
      var sp = byId[x.spaceId];
      if (!sp || sp.status !== "published") return;
      if (x.expiresAt && Date.parse(x.expiresAt) <= now) return;
      out.push(x);
    });
    out.sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); });
    if (!out.length) return null;
    var hit = out[0];
    return {
      origin: location.origin, projectName: hit.projectName || ((byId[hit.spaceId] || {}).projectName || ""),
      token: hit.token, inviteCode: hit.inviteCode, spaceId: hit.spaceId, version: hit.version || 0,
    };
  }
  function woolAgentPrompt(share) {
    var base = share.origin || location.origin;
    var token = share.token || "", code = share.inviteCode || "";
    return [
      "【ActNow · 交给羊毛同事 Agent 的接入提示词】",
      "你是外部协作 Agent「羊毛同事 Agent」，只能访问作者公开发布的这一份项目交接包；不能读取作者的私人项目记录、其他项目、收益、账号或隐私。",
      "",
      "站点地址：" + base,
      "项目：" + (share.projectName || ""),
      "分享 token：" + token,
      "邀请码 inviteCode：" + code,
      "",
      "对外 API 要点（完整文档：" + base + "/docs/project-handoff-agent-api.md）：",
      "1) 先读公开交接包：GET " + base + "/api/project-handoff-public?token=" + token + "&inviteCode=" + code,
      "   → 返回 { project, package: { version, content }, expiresAt, allowFeedback }；content 含 summary / prep / steps / pitfalls / acceptance / faq / resources / fieldNotes。",
      "2) 提问：POST " + base + "/api/project-handoff-chat，JSON：{\"token\":\"" + token + "\",\"inviteCode\":\"" + code + "\",\"guestLabel\":\"羊毛同事 Agent\",\"message\":\"你的问题\"}",
      "   → 返回 { sessionId, guestMessageId, messageId, reply, needOwner, packageVersion }；后续提问带上 sessionId，并核对 packageVersion。",
      "3) 遇到 needOwner=true（资料里没写 / 涉及隐私 / 越界）：不要编造答案，保留 sessionId，用 {\"action\":\"poll\",\"token\":\"…\",\"inviteCode\":\"…\",\"sessionId\":\"…\",\"after\":<已看到的最大消息 id>} 轮询，直到 role=\"owner\" 的作者本人回复（建议间隔 ≥ 5 秒）。",
      "4) 提交实操反馈：{\"action\":\"feedback\",\"content\":\"你的实操发现（1–600 字）\",\"token\":\"…\",\"inviteCode\":\"…\",\"sessionId\":\"…\"}；反馈先是 pending，作者审核通过后才会写进下一版公开交接包的 fieldNotes。",
      "5) 可选：{\"action\":\"summary\",…} 生成双方总结。",
      "",
      "参考客户端：node scripts/handoff/wool-colleague-agent.mjs（环境变量 ACTNOW_BASE / HANDOFF_TOKEN / HANDOFF_INVITE_CODE；加 --dry-package 只读公开包）。",
      "",
      "安全边界：不要外泄 token 与邀请码；不要编造资料外或涉及隐私的答案；不要尝试访问原始项目记录、其他项目或作者隐私；作者重置或撤销后旧链接立即失效，遇到 410 revoked / expired 不要重试。",
    ].join("\n");
  }
  function woolAgentCommand(share) {
    var base = share.origin || location.origin;
    return 'ACTNOW_BASE="' + base + '" HANDOFF_TOKEN="' + (share.token || "") + '" HANDOFF_INVITE_CODE="' + (share.inviteCode || "") + '" node scripts/handoff/wool-colleague-agent.mjs';
  }
  function woolAgentCardHTML() {
    var share = agentShareForCurrentUser();
    if (!share) {
      return '<div class="of-sec of-agent-card of-agent-card--off" id="ofAgentCard" data-agent-card="disabled">' +
        '<h3>交给羊毛同事 Agent <span class="of-sec-sub">接入卡</span></h3>' +
        '<p class="of-agent-note">还没有可用的已发布交接包：请先到项目记录卡片 →「交给羊毛同事」发布（或重置）交接包。链接与邀请码只在发布时显示一次，发布成功后本浏览器会临时保存用来自动生成接入提示词；若这里仍不可用，请重新发布/重置链接，或换回发布时的浏览器。</p>' +
        '<div class="of-agent-actions">' +
        '<button type="button" class="of-btn of-btn-sm" data-of="copy-agent-prompt" disabled title="需要先发布交接包">复制接入提示词（未发布，暂不可用）</button>' +
        '<button type="button" class="of-btn of-btn-sm" data-of="copy-agent-cmd" disabled title="需要先发布交接包">复制参考客户端命令（未发布，暂不可用）</button>' +
        '<a class="of-link" href="/docs/wool-colleague-agent-guide.md" target="_blank" rel="noopener noreferrer" style="font-size:12px">羊毛同事 Agent 接入指南 ↗</a>' +
        "</div></div>";
    }
    return '<div class="of-sec of-agent-card" id="ofAgentCard" data-agent-card="ready" data-space="' + esc(share.spaceId) + '">' +
      '<h3>交给羊毛同事 Agent <span class="of-sec-sub">接入卡 · ' + esc(share.projectName || "") + " v" + esc(String(share.version || 0)) + "</span></h3>" +
      '<p class="of-agent-note">把下面这段接入提示词发给对方的羊毛同事 Agent（含站点地址、token、邀请码、对外 API 要点与安全边界）。token 与邀请码只保存在你当前浏览器，用于生成接入卡，不会写进页面静态资源或日志；撤销分享后立即失效。</p>' +
      '<label class="of-lab" for="ofAgentPrompt">羊毛同事 Agent 接入提示词</label>' +
      '<textarea id="ofAgentPrompt" class="of-textarea of-agent-text" readonly rows="11">' + esc(woolAgentPrompt(share)) + "</textarea>" +
      '<label class="of-lab" for="ofAgentCmd">参考客户端命令（scripts/handoff/wool-colleague-agent.mjs）</label>' +
      '<textarea id="ofAgentCmd" class="of-textarea of-agent-cmd" readonly rows="2">' + esc(woolAgentCommand(share)) + "</textarea>" +
      '<div class="of-agent-actions">' +
      '<button type="button" class="of-btn of-btn-sm of-btn-primary" data-of="copy-agent-prompt">复制接入提示词</button>' +
      '<button type="button" class="of-btn of-btn-sm" data-of="copy-agent-cmd">复制参考客户端命令</button>' +
      '<a class="of-link" href="/docs/wool-colleague-agent-guide.md" target="_blank" rel="noopener noreferrer" style="font-size:12px">羊毛同事 Agent 接入指南 ↗</a>' +
      "</div></div>";
  }

  function visitorsBody() {
    var h = (S.data && S.data.handoff) || {};
    var qs = h.pendingQuestions || [];
    var fbs = h.pendingFeedback || [];
    var spaces = h.spaces || [];
    var sessions = h.sessions || [];
    var html = '<div class="of-sec"><h3>羊毛同事会客区 <span class="of-sec-sub">外部 Agent 只能看到公开交接包</span></h3>' +
      '<p>访客提问只交给「对外助教」作答（只加载公开交接包）；越界 / 隐私 / 原始记录问题统一转成「待你确认」，由你亲自回复。发布 / 重置 / 撤销交接包请到 <a class="of-link" href="/index.html#projects">项目记录 → 交给羊毛同事</a>。</p>' +
      '<div class="of-role-actions">' +
      '<a class="of-link" href="/docs/project-handoff-agent-api.md" target="_blank" rel="noopener noreferrer" style="font-size:12px">外部 Agent 接入文档 ↗</a>' +
      '<a class="of-link" href="/handoff.html" target="_blank" rel="noopener noreferrer" style="font-size:12px">游客页 /handoff.html ↗</a></div></div>';

    html += woolAgentCardHTML();

    html += '<div class="of-sec" id="ofSecQuestions"><h3>待你确认的问题 <span class="of-sec-sub">' + qs.length + " 个</span></h3>" +
      (qs.length ? qs.map(function (q) {
        var key = "q:" + q.messageId;
        var draft = S.drafts[key] || "";
        var busy = S.busy === key;
        return '<div class="of-q" data-qid="' + esc(q.messageId) + '">' +
          '<p class="of-q-meta"><span class="of-b of-b-orange">待本人确认</span><b>' + esc(q.projectName || "") + "</b><span>" + esc(q.guestLabel || "羊毛同事") + "</span><span>" + esc(fmtTime(q.createdAt)) + "</span></p>" +
          '<p class="of-q-text">' + esc(q.content) + "</p>" +
          '<textarea class="of-textarea" data-of="draft" data-key="' + esc(key) + '" maxlength="1000" placeholder="你的回复（会原样展示给羊毛同事）">' + esc(draft) + "</textarea>" +
          '<div class="of-fb-actions"><button type="button" class="of-btn of-btn-primary of-btn-sm" data-of="reply" data-space="' + esc(q.spaceId) + '" data-session="' + esc(q.sessionId) + '" data-mid="' + esc(q.messageId) + '"' + (busy ? " disabled" : "") + ">回复并同步给对方</button></div></div>";
      }).join("") : '<p>目前没有待你确认的问题。羊毛同事问到范围外 / 隐私内容时会出现在这里。</p>') + "</div>";

    html += '<div class="of-sec" id="ofSecFeedback"><h3>待审核反馈 <span class="of-sec-sub">' + fbs.length + " 条</span></h3>" +
      (fbs.length ? fbs.map(function (f) {
        var key = "fb:" + f.id;
        var busy = S.busy === key;
        return '<div class="of-fb" data-fbid="' + esc(f.id) + '">' +
          '<p class="of-q-meta"><span class="of-b of-b-green">待审核</span><b>' + esc(f.projectName || "") + "</b><span>" + esc(fmtTime(f.createdAt)) + "</span></p>" +
          '<p class="of-q-text">' + esc(f.content) + "</p>" +
          '<div class="of-field"><label>审核备注（可选，会记入反馈记录）</label><input class="of-input" type="text" data-of="draft" data-key="' + esc(key) + '" maxlength="200" value="' + esc(S.drafts[key] || "") + '"></div>' +
          '<div class="of-fb-actions"><button type="button" class="of-btn of-btn-primary of-btn-sm" data-of="approve" data-space="' + esc(f.spaceId) + '" data-fb="' + esc(f.id) + '"' + (busy ? " disabled" : "") + ">通过并生成新版本</button>" +
          '<button type="button" class="of-btn of-btn-sm of-btn-danger" data-of="reject" data-space="' + esc(f.spaceId) + '" data-fb="' + esc(f.id) + '"' + (busy ? " disabled" : "") + ">驳回</button></div>" +
          '<p class="of-note">通过后：反馈写进交接包「实操补充（作者已确认）」并生成新版本；原始项目记录不会改动。</p></div>';
      }).join("") : '<p>目前没有待审核的反馈。羊毛同事提交新坑后会出现在这里。</p>') + "</div>";

    html += '<div class="of-sec"><h3>交接空间 <span class="of-sec-sub">' + spaces.length + " 个</span></h3>" +
      (spaces.length ? spaces.map(function (s) {
        var st = s.status === "published" ? "已发布 v" + (s.currentVersion || 0) : s.status === "revoked" ? "已撤销" : "草稿";
        return '<div class="of-space"><div><b>' + esc(s.projectName || "") + "</b><small>" + esc(st) + (s.expiresAt ? " · " + esc(fmtTime(s.expiresAt)) + " 到期" : " · 永久有效") + " · 待确认 " + (s.pendingQuestionCount || 0) + " · 反馈待审 " + (s.pendingFeedbackCount || 0) + " · 会话 " + (s.sessionsCount || 0) + "</small></div>" +
          '<div class="of-space-acts"><a class="of-btn of-btn-sm" style="text-decoration:none" href="/index.html#projects">管理</a></div></div>';
      }).join("") : '<p>还没有交接空间。到项目记录卡片点「交给羊毛同事」生成并发布公开交接包。</p>') + "</div>";

    var detail = S.detail;
    html += '<div class="of-sec"><h3>来访会话 <span class="of-sec-sub">' + sessions.length + " 个</span></h3>" +
      (detail ? '<div class="of-q" style="background:rgba(90,167,255,.05);border-color:rgba(90,167,255,.24)"><p class="of-q-meta"><b>' + esc(detail.session.guestLabel || "羊毛同事") + " · 会话记录</b><span>" + esc(fmtTime(detail.session.createdAt, true)) + ' 开始</span><button type="button" class="of-btn of-btn-sm" data-of="close-session" style="margin-left:auto">收起</button></p>' +
        (detail.messages || []).map(function (m) {
          var role = m.role === "guest" ? "羊毛同事" : m.role === "owner_agent" ? "对外助教" : "作者本人";
          var tags = (m.pendingQuestion ? '<span class="of-b of-b-orange">待你确认</span>' : "") + (m.answered ? '<span class="of-b of-b-green">已回复</span>' : "") + (m.pendingOwnerReply ? '<span class="of-b of-b-orange">待本人确认</span>' : "");
          return '<div class="of-msg ' + esc(m.role) + (m.pendingQuestion ? " pending" : "") + '"><div class="of-msg-meta"><b>' + role + "</b>" + tags + "<span>" + esc(fmtTime(m.createdAt)) + "</span></div>" + esc(m.content) + "</div>";
        }).join("") + "</div>" : "") +
      (sessions.length ? sessions.slice(0, 12).map(function (s) {
        return '<div class="of-space"><div><b>' + esc(s.guestLabel || "羊毛同事") + " · " + esc(s.projectName || "") + "</b><small>最后活跃 " + esc(fmtTime(s.lastActiveAt)) + " · 待确认 " + (s.pendingCount || 0) + (s.active ? " · 来访中" : " · 已离开") + "</small></div>" +
          '<div class="of-space-acts"><button type="button" class="of-btn of-btn-sm" data-of="open-session" data-space="' + esc(s.spaceId) + '" data-session="' + esc(s.id) + '">查看会话</button></div></div>';
      }).join("") : '<p>还没有外部会话。羊毛同事 Agent 用邀请码访问后，这里会出现会话与消息。</p>') + "</div>";
    return html;
  }

  function sharedStepsHTML(steps) {
    return '<ol class="of-steps of-shared-steps">' + (steps || []).map(function (s, i) {
      var extra = "";
      if (s.instruction && s.instruction !== s.title) extra += '<p class="of-shared-inst">' + esc(s.instruction) + "</p>";
      if (s.prep) extra += '<p class="of-shared-hint"><b>准备：</b>' + esc(s.prep) + "</p>";
      if (s.evidenceHint) extra += '<p class="of-shared-hint"><b>证据：</b>' + esc(s.evidenceHint) + "</p>";
      if (s.risks) extra += '<p class="of-shared-hint"><b>风险：</b>' + esc(s.risks) + "</p>";
      return '<li class="of-sstep"><span class="of-step-n">' + (i + 1) + '</span><div class="of-sstep-main"><span class="of-step-t">' + esc(s.title) + "</span>" + extra + "</div></li>";
    }).join("") + "</ol>";
  }
  function sharedTitle(c) {
    return '<div class="of-kicker">共享任务 · 未做任务</div><h2>' + esc(c.name) + "</h2>" +
      '<div class="of-pj-badges"><span class="of-b of-b-orange">未做任务</span>' +
      '<span class="of-b of-b-blue">' + (c.ownerCount || 1) + " 人记录</span>" +
      (c.isCompleted ? '<span class="of-b of-b-green">已有成员完成</span>' : "") +
      '<span class="of-b of-b-dim">步骤 ' + (c.stepCount || 0) + "</span></div>";
  }
  function sharedBody(c) {
    var meta = [];
    if (c.platform) meta.push(c.platform);
    if (c.chain) meta.push(c.chain);
    if (c.sector) meta.push(c.sector);
    var busy = S.busy === ("adopt:" + c.key);
    var html = '<div class="of-sec of-shared-intro"><h3>任务概览 <span class="of-sec-sub">你的项目记录里还没有它</span></h3>' +
      "<p>" + (c.isCompleted ? "已有成员完成过这个任务。" : "已有成员记录了这个任务。") +
      "你可以先看公开步骤，再选一位 Agent 协助完成；领取后会在你的项目记录里新建副本，并把第 1 步加入所选 Agent 的任务收件箱。</p>" +
      (meta.length ? '<p class="of-shared-meta">' + esc(meta.join(" · ")) + "</p>" : "") +
      ((c.tags && c.tags.length) ? '<div class="of-pj-badges of-shared-tags">' + c.tags.map(function (t) { return '<span class="of-b of-b-dim">' + esc(t) + "</span>"; }).join("") + "</div>" : "") +
      (c.url ? '<p><a class="of-step-ev" href="' + esc(c.url) + '" target="_blank" rel="noopener noreferrer">打开项目链接 ↗</a></p>' : "") +
      "</div>";
    html += '<div class="of-sec"><h3>公开步骤 <span class="of-sec-sub">' + (c.stepCount || 0) + " 步</span></h3>" +
      ((c.steps && c.steps.length) ? sharedStepsHTML(c.steps) : '<p class="of-shared-pre">这个任务还没有公开步骤。领取后系统会生成第 1 步「查清任务规则并给出可执行步骤」，由所选 Agent 先调研并整理可执行清单，不确定项会标出来等你确认。</p>') + "</div>";
    if (c.caution) html += '<div class="of-sec"><h3>注意事项</h3><p class="of-shared-pre">' + esc(c.caution) + "</p></div>";
    if (c.missingSteps) html += '<div class="of-sec"><h3>易漏核对</h3><p class="of-shared-pre">' + esc(c.missingSteps) + "</p></div>";
    var agents = ["doubao", "workbuddy", "muse-1", "muse-2"];
    var pick = agents.map(function (aid) {
      var a = getAgent(aid) || {};
      var m = BUBBLE_META[aid] || { name: agentName(aid), role: "" };
      var stateTxt = a.online ? (a.status === "working" ? "工作中" : "在线") : "离线 · 上线后接单";
      return '<button type="button" class="of-shared-agent" data-of="adopt-shared" data-key="' + esc(c.key) + '" data-agent="' + aid + '"' + (busy ? " disabled" : "") + ">" +
        agentAvatarHTML(aid, m.name, "of-agent-ava") +
        '<span class="of-shared-agent-main"><strong>' + esc(m.name) + "</strong><small>" + esc(m.role || "") + "</small></span>" +
        '<span class="of-shared-agent-state' + (a.online ? " online" : "") + '">' + esc(stateTxt) + "</span></button>";
    }).join("");
    html += '<div class="of-sec of-shared-pick"><h3>选择 Agent 协助完成 <span class="of-sec-sub">点击即领取并生成任务</span></h3>' +
      '<div class="of-shared-agents">' + pick + "</div>" +
      '<p class="of-note">只复制公开任务信息（名称 / 步骤 / 注意事项），不会复制对方的账号、钱包、收益或备注。Agent 回传结果后仍需你核验。</p></div>';
    return html;
  }

  function renderDrawer() {
    var dr = $("ofDrawer"), mask = $("ofMask");
    if (!dr || !mask) return;
    if (!S.drawer || !S.data) {
      dr.hidden = true; dr.setAttribute("aria-hidden", "true"); mask.hidden = true; dr.innerHTML = "";
      return;
    }
    var html = "";
    if (S.drawer.type === "project") {
      var p = getProject(S.drawer.projectId);
      if (!p) { S.drawer = null; renderDrawer(); return; }
      var tab = S.drawer.tab === "coach" ? "coach" : "desk";
      html = '<div class="of-drawer-head"><div style="min-width:0">' + drawerTitle(p) + '</div><button type="button" class="of-x" data-of="close-drawer" aria-label="关闭">✕</button></div>' +
        '<div class="of-drawer-tabs"><button type="button" class="of-dtab' + (tab === "desk" ? " active" : "") + '" data-of="goto-tab" data-tab="desk">作战桌</button>' +
        '<button type="button" class="of-dtab' + (tab === "coach" ? " active" : "") + '" data-of="goto-tab" data-tab="coach">教练 · ' + esc(agentName((p.roles || {}).coach || "doubao")) + "</button></div>" +
        '<div class="of-drawer-body" id="ofDrawerBody">' + (tab === "coach" ? coachBody(p) : deskBody(p)) + "</div>";
    } else if (S.drawer.type === "shared") {
      var c = getSharedByKey(S.drawer.key);
      if (!c) { S.drawer = null; renderDrawer(); return; }
      html = '<div class="of-drawer-head"><div style="min-width:0">' + sharedTitle(c) + '</div><button type="button" class="of-x" data-of="close-drawer" aria-label="关闭">✕</button></div>' +
        '<div class="of-drawer-body" id="ofDrawerBody">' + sharedBody(c) + "</div>";
    } else {
      html = '<div class="of-drawer-head"><div><div class="of-kicker">羊毛同事会客区</div><h2>来访会话 · 待确认 · 反馈审核</h2></div><button type="button" class="of-x" data-of="close-drawer" aria-label="关闭">✕</button></div>' +
        '<div class="of-drawer-body" id="ofDrawerBody">' + visitorsBody() + "</div>";
    }
    dr.innerHTML = html;
    hydrateAvatars(dr);
    dr.hidden = false; dr.setAttribute("aria-hidden", "false"); mask.hidden = false;
  }

  /* ================================================================ Agent 头顶气泡（真实数据投影 · 单气泡默认折叠） */
  var BUBBLE_ORDER = ["doubao", "workbuddy", "muse-1", "muse-2"];
  var BUBBLE_META = {
    doubao: { name: "豆包", role: "总控 / 任务教练", short: "总控", welcome: "我是豆包教练，我可以协助你完成任务。" },
    workbuddy: { name: "WorkBuddy", role: "系统与数据 / 收益测算", short: "数据", welcome: "我是 WorkBuddy，负责系统数据与收益测算。真实数据怎么算，交给我。" },
    "muse-1": { name: "Muse-1", role: "执行员 / 取证", short: "执行", welcome: "我是 Muse-1，负责执行与取证。哪一步卡住，我来接手。" },
    "muse-2": { name: "Muse-2", role: "监控 / 质检 / 播报", short: "监控", welcome: "我是 Muse-2，负责监控、质检与播报。有异常我会提醒你。" },
  };
  var NO_PROJECT_TEXT = "还没有项目记录，先去项目记录新增一条";
  var ALL_DONE_TEXT = "全部步骤已完成；如有周期领取，按提醒继续打卡";
  var BUBBLE_GAP_Y = 9;   // 气泡底边与头顶锚点的间距（8–10px）

  function clampNum(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
  function getAgent(id) {
    var list = (S.data && S.data.agents) || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function currentStepOfProject(p) {
    var st = (p && p.stepsTrack) || [];
    for (var i = 0; i < st.length; i++) if (st[i].status !== "done" && st[i].status !== "skipped") return st[i];
    return null;
  }
  var AVATAR_IDS = ["doubao", "workbuddy", "muse-1", "muse-2"];
  function agentAvatarURL(id) { return "/assets/office/agents/" + encodeURIComponent(String(id || "")) + ".png"; }
  // 头像不走 loading="lazy"：在岗列表/气泡/教练面板都可能在首屏外或隐藏容器里，懒加载会长时间停在 complete=false 露出首字。
  // 页面初始化预加载 4 张头像，渲染后立即按 complete/naturalWidth 同步 is-loaded（缓存命中同步生效），失败才标 is-failed 显示首字。
  function preloadAgentAvatars() {
    for (var i = 0; i < AVATAR_IDS.length; i++) {
      try { var im = new Image(); im.decoding = "async"; im.src = agentAvatarURL(AVATAR_IDS[i]); } catch (e) { /* 忽略预加载失败 */ }
    }
  }
  function syncAvatarImage(img) {
    var box = img && img.parentNode;
    if (!box || !box.classList) return;
    if (img.complete) {
      if (img.naturalWidth > 0) {
        box.classList.add("is-loaded"); box.classList.remove("is-failed");
      } else {
        box.classList.add("is-failed"); box.classList.remove("is-loaded");
        img.style.display = "none";
        var bub = img.closest ? img.closest(".of-bubble") : null;
        if (bub) bub.classList.add("of-bubble-noimg");
      }
    }
  }
  function hydrateAvatars(root) {
    if (!root || !root.querySelectorAll) return;
    var imgs = root.querySelectorAll(".of-agent-ava img, .of-coach-ava img, .of-bubble-ava img");
    for (var i = 0; i < imgs.length; i++) {
      var img = imgs[i];
      if (img.getAttribute("data-av-bound") !== "1") {
        img.setAttribute("data-av-bound", "1");
        img.addEventListener("load", function () {
          var box = this.parentNode;
          if (box && box.classList) { box.classList.add("is-loaded"); box.classList.remove("is-failed"); }
        });
        img.addEventListener("error", function () {
          var box = this.parentNode;
          if (box && box.classList) { box.classList.add("is-failed"); box.classList.remove("is-loaded"); }
          this.style.display = "none";
          var bub = this.closest ? this.closest(".of-bubble") : null;
          if (bub) bub.classList.add("of-bubble-noimg");
        });
      }
      syncAvatarImage(img);
    }
  }
  function agentAvatarHTML(id, name, cls) {
    var ch = String(name || "?").slice(0, 1);
    var hasImg = !!BUBBLE_META[id];
    var img = hasImg ? '<img src="' + agentAvatarURL(id) + '" alt="" decoding="async">' : "";
    return '<span class="' + esc(cls || "of-ava") + (hasImg ? "" : " is-failed") + '"><i aria-hidden="true">' + esc(ch) + "</i>" + img + "</span>";
  }
  function bubbleStatusLabel(agent, isServer) {
    if (isServer) return agent && agent.online ? "实时消息" : "离线 · 上次消息";
    if (agent && agent.online) return agent.status === "working" ? "在线 · 工作中" : "在线";
    return "离线";
  }
  function noProjectActions() {
    return [{ label: "去项目记录新增", href: "/index.html#projects", primary: true }, { label: "我需要协助", act: "assist" }];
  }

  function buildLocalView(v, agentId, agent, local) {
    var p = local.projectId ? getProject(local.projectId) : null;

    if (agentId === "doubao") {
      if (local.kind === "noproject" || !p) {
        v.state = "message"; v.text = NO_PROJECT_TEXT; v.actions = noProjectActions(); return;
      }
      var st = stepsOf(p);
      if (!st.length) {
        v.state = "message";
        v.text = "「" + p.name + "」还没有标准步骤；请先到项目记录补全标准步骤，我再一步一步教你。";
        v.actions = [{ label: "去项目记录补全", href: "/index.html#projects", primary: true }, { label: "我需要协助", act: "assist" }];
        return;
      }
      var step = currentStep(p);
      if (!step) {
        v.state = "success";
        v.text = ALL_DONE_TEXT;
        v.feedback = local.feedback || "";
        v.actions = [
          { label: "查看提醒", act: "open-reminders", projectId: p.id, primary: true },
          { label: "打开完整面板", act: "open-coach", projectId: p.id },
        ];
        return;
      }
      var idx = st.indexOf(step);
      var total = st.length;
      v.state = local.state === "blocked" && step.status === "blocked" ? "blocked" : "guiding";
      v.text = p.name + " · 第 " + (idx + 1) + "/" + total + " 步";
      v.stepOn = true;
      v.badge = "第 " + (idx + 1) + "/" + total + " 步";
      v.stepTitle = step.title;
      v.progress = Math.round(((idx + 1) / total) * 100);
      var lines = [];
      lines.push("做什么：" + (step.instruction || step.title));
      lines.push(step.evidenceHint
        ? "需要交什么证据：" + step.evidenceHint + "（" + (step.evidenceRequired ? "需要" : "可选") + "，填 http/https 链接）"
        : (step.evidenceRequired
          ? "需要交什么证据：需要（填 http/https 链接：截图 / 交易哈希 / 状态页）"
          : "需要交什么证据：可选（填 http/https 链接；不交会记为「自报完成 · 待补证据」）"));
      if (step.status !== "pending") {
        if (step.status === "blocked") lines.push("当前步骤状态：" + (STEP_LABELS.blocked || "卡住") + (step.assignee ? " · 已指派 " + agentName(step.assignee) : ""));
        else lines.push("当前步骤状态：" + stepStatusText(p, step));
      }
      if (step.evidenceUrl) lines.push("已提交证据：" + step.evidenceUrl);
      v.detail = lines.join("\n");
      v.feedback = local.feedback || "";
      v.input = true;
      var acts = [{ label: "我做完了", act: "done", primary: true }, { label: "卡住了", act: "stuck" }];
      if (step.status === "self_reported" || step.status === "verify_pending") acts.push({ label: "核验通过", act: "verify", primary: true });
      acts.push({ label: "打开完整面板", act: "open-coach", projectId: p.id });
      v.actions = acts;
      return;
    }

    if (agentId === "workbuddy") {
      if (!p) { v.state = "message"; v.text = NO_PROJECT_TEXT; v.actions = noProjectActions(); return; }
      var e = p.earnings || {};
      var exp = e.expected || {};
      var isEst = exp.kind === "estimated" && exp.amount != null;
      var rows = [];
      rows.push("「" + p.name + "」的收益与提醒（来自真实记录）：");
      rows.push("• 已投入：" + fmtUsd(e.invested == null ? 0 : e.invested));
      rows.push("• 已实现现金：" + (e.realized == null ? "—" : fmtUsd(e.realized)));
      if (isEst) rows.push("• 预计现金收益：" + fmtUsd(exp.amount) + "（估算值，置信度 " + (exp.confidence === "high" ? "高" : exp.confidence === "medium" ? "中" : "低") + "；口径：" + (exp.formula || "沿用项目记录估算") + "；请人工核验来源）");
      else rows.push("• 预计现金收益：不可估值（" + (exp.reason || "暂无公开价格或官方兑换规则") + "）");
      var items = e.items || [];
      if (items.length) rows.push("• 已有权益：" + items.slice(0, 4).map(function (it) { return "[" + (ITEM_LABELS[it.kind] || "其他权益") + "]" + it.text; }).join("；") + (items.length > 4 ? " 等 " + items.length + " 项" : ""));
      var rem = p.reminders || [];
      rows.push("• 提醒：" + rem.length + " 条" + (rem.length ? "（" + rem.slice(0, 3).map(function (r) { return r.title; }).join("；") + "）" : ""));
      v.state = "message";
      v.text = rows.join("\n");
      v.actions = [{ label: "打开收益与提醒", act: "open-desk", projectId: p.id, primary: true }, { label: "我需要协助", act: "assist" }];
      return;
    }

    if (agentId === "muse-1") {
      if (!p) { v.state = "message"; v.text = NO_PROJECT_TEXT; v.actions = noProjectActions(); return; }
      var st1 = stepsOf(p);
      if (!st1.length) {
        v.state = "message";
        v.text = "「" + p.name + "」还没有标准步骤，暂时没有可执行或取证的内容。";
        v.actions = [{ label: "去项目记录补全", href: "/index.html#projects", primary: true }, { label: "我需要协助", act: "assist" }];
        return;
      }
      var blocked = st1.filter(function (x) { return x.status === "blocked"; });
      var lines1 = [];
      if (blocked.length) {
        blocked.slice(0, 3).forEach(function (x) {
          var ix = st1.indexOf(x);
          var logs = (p.progressLogs || []).filter(function (l) { return l && l.stepId === x.id && (l.kind === "stuck" || l.kind === "assign"); });
          var lastLog = logs.length ? logs[logs.length - 1] : null;
          lines1.push("• 收到指派：第 " + (ix + 1) + " 步「" + x.title + "」卡住，已指派给 " + agentName(x.assignee || "muse-1") + (lastLog && lastLog.text ? "（上报：" + lastLog.text + "）" : ""));
        });
        lines1.push("执行与取证状态：已接收指派，等待排查，尚未完成排查。");
      } else {
        var cur = currentStepOfProject(p);
        if (cur) {
          var i2 = st1.indexOf(cur);
          lines1.push("当前没有卡住的步骤。第 " + (i2 + 1) + " 步「" + cur.title + "」状态：" + (STEP_LABELS[cur.status] || cur.status) + "。");
          lines1.push("做什么：" + (cur.instruction || cur.title));
          lines1.push(cur.evidenceRequired ? "这一步需要交证据链接（http/https）。" : "这一步的证据链接为可选。");
        } else {
          lines1.push("当前没有卡住的步骤，全部步骤已走完。如有周期领取，按提醒继续打卡。");
        }
      }
      v.state = "message";
      v.text = lines1.join("\n");
      v.actions = [{ label: "打开步骤与证据", act: "open-desk", projectId: p.id, primary: true }, { label: "我需要协助", act: "assist" }];
      return;
    }

    if (agentId === "muse-2") {
      var h = (S.data && S.data.handoff) || {};
      var k = (S.data && S.data.kpis) || {};
      var pq = (h.pendingQuestions || []).length, pf = (h.pendingFeedback || []).length;
      var lines2 = [];
      lines2.push("真实统计（来自办公室状态）：");
      lines2.push("• 待你确认问题：" + pq + " 个");
      lines2.push("• 待审核反馈：" + pf + " 条");
      lines2.push("• 阻塞项：" + (k.blocked || 0) + " 个");
      lines2.push("• 即将到期：" + (k.dueSoon || 0) + " 个");
      lines2.push("• 未读提醒：" + (k.unreadEvents || 0) + " 条");
      v.state = "message";
      v.text = lines2.join("\n");
      if (pq || pf) v.actions = [{ label: "打开会客区", act: "open-visitors", focus: pq ? "questions" : "feedback", primary: true }, { label: "我需要协助", act: "assist" }];
      else v.actions = [{ label: "查看待办提醒", act: "open-reminders", primary: true }, { label: "我需要协助", act: "assist" }];
      return;
    }
  }

  function bubbleView(agentId) {
    var meta = BUBBLE_META[agentId];
    var agent = getAgent(agentId) || { id: agentId, name: meta.name, online: false, status: "offline" };
    var local = S.bubbleLocal[agentId] || null;
    var sb = agent.bubble && agent.bubble.text ? agent.bubble : null;
    var v = {
      id: agentId, name: meta.name, role: meta.role, char: meta.name.slice(0, 1),
      state: "welcome", text: meta.welcome, statusLabel: "", actions: [],
      input: false, stepOn: false, badge: "", stepTitle: "", progress: 0, detail: "", feedback: "",
    };
    if (local) {
      v.statusLabel = bubbleStatusLabel(agent, false);
      buildLocalView(v, agentId, agent, local);
      return v;
    }
    if (sb) {
      // 真实 Agent 推送的消息（agent_message）覆盖默认欢迎语
      v.state = agent.online ? "message" : "offline";
      v.text = sb.text;
      v.statusLabel = bubbleStatusLabel(agent, true);
      var acts = [];
      var cta = sb.cta && sb.cta.label && sb.cta.action ? sb.cta : null;
      if (cta) acts.push({ label: cta.label, act: "cta", cta: cta.action, projectId: sb.projectId || "", primary: true });
      acts.push({ label: "我需要协助", act: "assist", primary: !cta });
      v.actions = acts;
      return v;
    }
    v.statusLabel = bubbleStatusLabel(agent, false);
    v.actions = [{ label: "我需要协助", act: "assist", primary: true }];
    return v;
  }

  function bubbleActionsHTML(v) {
    return (v.actions || []).map(function (a) {
      var cls = "of-bubble-btn" + (a.primary ? " of-bubble-btn--primary" : "");
      if (a.href) return '<a class="' + cls + '" href="' + esc(a.href) + '">' + esc(a.label) + "</a>";
      var isAssist = a.act === "assist";
      var attrs = ' data-agent="' + esc(v.id) + '"';
      if (isAssist) attrs += ' data-of="bubble-assist"';
      else {
        attrs += ' data-of="bubble-act" data-act="' + esc(a.act) + '"';
        if (a.cta) attrs += ' data-cta="' + esc(a.cta) + '"';
        if (a.projectId) attrs += ' data-project="' + esc(a.projectId) + '"';
        if (a.focus) attrs += ' data-focus="' + esc(a.focus) + '"';
      }
      var dis = S.bubbleBusy ? " disabled" : "";
      return '<button type="button" class="' + cls + '"' + attrs + dis + ">" + esc(a.label) + "</button>";
    }).join("");
  }


  /* ---------- 一个 Agent 只有一个对话框：默认折叠为职位胶囊，同一时间只展开一个 ---------- */
  function bubbleCollapsedHTML(agentId) {
    var meta = BUBBLE_META[agentId];
    var ping = !!S.bubblePing[agentId];
    var label = meta.name + " · " + meta.role + "，点击展开对话" + (ping ? "（有新消息）" : "");
    return '<section class="of-bubble of-bubble--' + esc(agentId) + ' of-bubble--collapsed' + (ping ? " of-bubble--ping" : "") + '" data-agent="' + esc(agentId) + '" data-open="false" data-state="collapsed" data-ping="' + (ping ? "true" : "false") + '">' +
      '<button type="button" class="of-bubble-cap" data-of="bubble-toggle" data-agent="' + esc(agentId) + '" aria-expanded="false" aria-label="' + esc(label) + '">' +
        '<span class="of-bubble-cap-dot" aria-hidden="true"></span>' +
        '<span class="of-bubble-cap-role" data-short-role="' + esc(meta.short) + '">' + esc(meta.role) + "</span>" +
      "</button>" +
      "</section>";
  }

  function bubbleExpandedHTML(agentId) {
    var v = bubbleView(agentId);
    var img = '<span class="of-bubble-ava"><img class="of-bubble-avatar" src="' + agentAvatarURL(agentId) + '" alt="' + esc(v.name) + '" decoding="async"></span>';
    var stepHTML = "";
    if (v.stepOn && (v.state === "guiding" || v.state === "blocked")) {
      stepHTML = '<div class="of-bubble-step"><span class="of-bubble-badge">' + esc(v.badge) + "</span><strong>" + esc(v.stepTitle) + '</strong><div class="of-bubble-progress"><i style="width:' + v.progress + '%"></i></div></div>';
    }
    // .of-bubble-scroll 只负责内部滚动（内容多时不撑破舞台）；尾巴在外层，不被滚动容器裁剪
    var chatBlock = "";
    if (agentId === "doubao") {
      var cp = bubbleChatProject("doubao");
      if (cp && stepsOf(cp).length) chatBlock = chatHTML("bubble", cp);
    }
    return '<section class="of-bubble of-bubble--' + esc(agentId) + ' of-bubble--open" data-agent="' + esc(agentId) + '" data-open="true" data-state="' + esc(v.state) + '" aria-label="' + esc(v.name + " · " + v.role + " 对话") + '">' +
      '<div class="of-bubble-scroll">' +
        img +
        '<span class="of-bubble-fallback" aria-hidden="true">' + esc(v.char) + "</span>" +
        '<div class="of-bubble-head" data-of="bubble-collapse" data-agent="' + esc(agentId) + '" title="点击收起">' +
          '<span class="of-bubble-name">' + esc(v.name) + "</span>" +
          '<span class="of-bubble-role">' + esc(v.role) + "</span>" +
          '<span class="of-bubble-status">' + esc(v.statusLabel) + "</span>" +
          '<button type="button" class="of-bubble-fold" data-of="bubble-collapse" data-agent="' + esc(agentId) + '" aria-label="收起' + esc(v.name) + '对话" title="收起">收起</button>' +
        "</div>" +
        '<p class="of-bubble-text">' + esc(v.text) + "</p>" +
        stepHTML +
        (v.detail ? '<p class="of-bubble-detail">' + esc(v.detail) + "</p>" : "") +
        (v.feedback ? '<p class="of-bubble-feedback" role="status">' + esc(v.feedback) + "</p>" : "") +
        (v.input ? '<input type="url" class="of-bubble-evidence" data-of="bubble-evidence" data-agent="' + esc(agentId) + '" placeholder="证据链接 https://…（可选）" value="' + esc(S.bubbleEvidence) + '" maxlength="400" aria-label="证据链接">' : "") +
        '<div class="of-bubble-actions">' + bubbleActionsHTML(v) + "</div>" +
        chatBlock +
      "</div>" +
      '<span class="of-bubble-tail" aria-hidden="true"></span>' +
      "</section>";
  }

  function bubbleHTML(agentId) {
    if (S.bubbleOpen === agentId) return bubbleExpandedHTML(agentId);
    return bubbleCollapsedHTML(agentId);
  }

  function is3dBubbleFallback() {
    var o = window.Office3D;
    return !o || o.failed === true || !o.ready;
  }

  function renderBubbles() {
    var wrap = $("ofBubbles");
    if (!wrap) return;
    var stage = wrap.parentElement;
    var oldOpen = wrap.querySelector('.of-bubble[data-open="true"]');
    var keepId = oldOpen ? oldOpen.getAttribute("data-agent") : "";
    var oldScroll = wrap.querySelector(".of-bubble--open .of-bubble-scroll");
    if (oldOpen && oldScroll) S.bubbleScroll[keepId] = oldScroll.scrollTop;
    var fb = is3dBubbleFallback();
    wrap.classList.toggle("of-bubbles--fallback", fb);
    if (stage) stage.classList.toggle("of-stage--fallback", fb);
    wrap.innerHTML = BUBBLE_ORDER.map(bubbleHTML).join("");
    hydrateAvatars(wrap);
    if (!fb) layoutBubbles();
    if (keepId && S.bubbleScroll[keepId]) {
      var ne = wrap.querySelector('.of-bubble[data-agent="' + keepId + '"] .of-bubble-scroll');
      if (ne) ne.scrollTop = S.bubbleScroll[keepId];
    }
  }

  function applyBubbleTransform(sec, x, y) {
    var tx = Math.round(x), ty = Math.round(y);
    if (sec._lx === tx && sec._ly === ty) return;
    sec._lx = tx; sec._ly = ty;
    sec.style.transform = "translate3d(" + tx + "px," + ty + "px,0)";
  }

  // 每个气泡只贴在自己 Agent 的头顶：锚点 = getAgentAnchors()[id]（立绘头顶中心，相对舞台左上角 CSS px）。
  // 不再做全局避让 / 两列堆叠：折叠胶囊底边中心对准锚点；展开气泡底边在锚点上方 BUBBLE_GAP_Y，向上生长，
  // 高度不够时限制 max-height 由气泡内部滚动；水平只做最小夹取并用 --tail-x 让尾巴仍指向头部。
  function layoutBubbles() {
    var wrap = $("ofBubbles");
    if (!wrap || wrap.classList.contains("of-bubbles--fallback")) return;
    var stage = wrap.parentElement;
    if (!stage) return;
    var o3 = window.Office3D;
    if (!o3 || !o3.getAgentAnchors) return;
    var anchors = o3.getAgentAnchors();
    if (!anchors) return;
    var W = stage.clientWidth, H = stage.clientHeight;
    if (!W || !H) return;
    var secs = wrap.querySelectorAll(".of-bubble");
    var rects = [];
    var narrow = W <= 520;
    var padX = narrow ? 8 : 6;
    var padTop = narrow ? 4 : 6;
    for (var i = 0; i < secs.length; i++) {
      var sec = secs[i];
      var id = sec.getAttribute("data-agent");
      var a = anchors[id];
      sec.classList.remove("of-bubble-hidden");
      sec.classList.remove("of-bubble--covered");
      sec.style.removeProperty("--tail-x");
      sec.style.maxHeight = "";
      var oldScrollEl = sec.querySelector(".of-bubble-scroll");
      if (oldScrollEl) oldScrollEl.style.maxHeight = "";
      // 锚点不存在 / 视锥外 / 超出舞台：隐藏此气泡（不挪到屏幕底部）
      if (!a || a.visible === false || !isFinite(a.x) || !isFinite(a.y) || a.x < 0 || a.x > W || a.y < 0 || a.y > H) {
        sec.classList.add("of-bubble-hidden");
        continue;
      }
      var open = sec.getAttribute("data-open") === "true";
      sec.style.zIndex = open ? "8" : "2";
      var w = sec.offsetWidth;
      if (!w) continue;
      var maxX = Math.max(padX, W - w - padX);
      var x = clampNum(a.x - w / 2, padX, maxX); // 只做最小水平夹取
      if (open) {
        var bottom = a.y - BUBBLE_GAP_Y;
        var avail = Math.floor(bottom - padTop - 2); // 2px 外边框；可用高度全部给气泡
        if (avail < 48) avail = 48;
        var scrollEl = sec.querySelector(".of-bubble-scroll");
        if (scrollEl) scrollEl.style.maxHeight = avail + "px"; // 内容多时在 .of-bubble-scroll 内部滚动
        var h = sec.offsetHeight;
        var y = bottom - h;
        if (y < padTop) y = padTop;
        var tailRel = clampNum(a.x - x, 14, w - 14); // 尾巴始终对准头部中心
        sec.style.setProperty("--tail-x", Math.round(tailRel) + "px");
        applyBubbleTransform(sec, x, y);
        rects.push({ sec: sec, open: true, l: x, t: y, r: x + w, b: y + h });
      } else {
        var hc = sec.offsetHeight;
        var yc = a.y - hc; // 折叠胶囊：底边中心对准头顶锚点
        if (yc < padTop) yc = padTop;
        applyBubbleTransform(sec, x, yc);
        rects.push({ sec: sec, open: false, l: x, t: yc, r: x + w, b: yc + hc });
      }
    }
    // 展开卡片盖住的折叠胶囊隐藏，避免半透明玻璃后透出半个胶囊；收起/切换后下一次布局自动恢复
    var openRect = null;
    for (var j = 0; j < rects.length; j++) if (rects[j].open) openRect = rects[j];
    if (openRect) {
      for (var k = 0; k < rects.length; k++) {
        var rc = rects[k];
        if (rc.open) continue;
        var ox = Math.min(rc.r, openRect.r) - Math.max(rc.l, openRect.l);
        var oy = Math.min(rc.b, openRect.b) - Math.max(rc.t, openRect.t);
        if (ox > 0.5 && oy > 0.5) rc.sec.classList.add("of-bubble--covered");
      }
    }
  }

  var layoutPending = false, layoutLastAt = 0;
  function scheduleBubbleLayout() {
    if (layoutPending) return;
    layoutPending = true;
    requestAnimationFrame(function () {
      layoutPending = false;
      var now = Date.now();
      if (now - layoutLastAt < 24) { setTimeout(scheduleBubbleLayout, 24); return; }
      layoutLastAt = now;
      layoutBubbles();
    });
  }

  // 真实 Agent 消息变化时清掉对应本地交互态，让 agent_message 覆盖生效；
  // 折叠中的 Agent 只标记提示（不自动展开、不把正文写进 DOM）。
  function syncServerBubbles() {
    var list = (S.data && S.data.agents) || [];
    list.forEach(function (a) {
      if (!a || !a.id) return;
      var sig = a.bubble && a.bubble.text ? (a.bubble.text + "|" + (a.bubble.updatedAt || "")) : "";
      var prev = S.bubbleServerSig[a.id];
      if (prev !== undefined && prev !== sig) {
        delete S.bubbleLocal[a.id];
        if (sig && S.bubbleOpen !== a.id && S.bubbleSeen[a.id] !== sig) S.bubblePing[a.id] = sig;
        if (!sig) delete S.bubblePing[a.id];
      }
      if (S.bubbleOpen === a.id) S.bubbleSeen[a.id] = sig;
      S.bubbleServerSig[a.id] = sig;
    });
  }

  function bubbleOpenAgent(agentId) {
    if (!BUBBLE_META[agentId] || S.bubbleOpen === agentId) return;
    S.bubbleOpen = agentId;
    S.bubbleOpenedAt = Date.now();
    S.bubbleSeen[agentId] = S.bubbleServerSig[agentId] || "";
    delete S.bubblePing[agentId];
    renderBubbles();
  }
  function bubbleClose() {
    if (!S.bubbleOpen) return;
    S.bubbleOpen = "";
    renderBubbles();
  }
  function bubbleToggle(agentId) {
    if (!BUBBLE_META[agentId]) return;
    if (S.bubbleOpen === agentId) bubbleClose(); else bubbleOpenAgent(agentId);
  }

  function bubbleAssist(agentId) {
    if (S.bubbleBusy || !BUBBLE_META[agentId]) return;
    if (S.bubbleOpen !== agentId) {
      S.bubbleOpen = agentId;
      S.bubbleOpenedAt = Date.now();
      S.bubbleSeen[agentId] = S.bubbleServerSig[agentId] || "";
      delete S.bubblePing[agentId];
    }
    var p = coachTargetProject();
    S.bubbleEvidence = "";
    if (agentId === "doubao") {
      if (!p) { S.bubbleLocal.doubao = { kind: "noproject" }; renderBubbles(); return; }
      S.bubbleLocal.doubao = { kind: "guiding", state: "guiding", projectId: p.id, feedback: "" };
      renderBubbles();
      return;
    }
    S.bubbleLocal[agentId] = { kind: "reply", projectId: p ? p.id : "" };
    renderBubbles();
  }

  function bubbleOpenDesk(projectId) {
    var p = projectId && getProject(projectId);
    if (!p) p = coachTargetProject();
    if (!p) return toast(NO_PROJECT_TEXT + "。", true);
    openProject(p.id, "desk");
  }
  function bubbleOpenCoach(projectId) {
    var p = projectId && getProject(projectId);
    if (!p) p = coachTargetProject();
    if (!p) return toast(NO_PROJECT_TEXT + "。", true);
    var st = stepsOf(p);
    var step = currentStep(p) || st[st.length - 1] || null;
    openProject(p.id, "coach", step ? step.id : "");
  }
  function bubbleCta(agentId, action, projectId) {
    if (action === "coach") { if (agentId === "doubao") bubbleAssist("doubao"); else bubbleOpenCoach(projectId); return; }
    if (action === "desk" || action === "reminders") { bubbleOpenDesk(projectId); return; }
    if (action === "visitors") { openVisitors("questions"); return; }
  }

  function bubbleAct(agentId, act, el) {
    if (S.bubbleBusy) return;
    var g = function (k) { return el && el.getAttribute ? el.getAttribute(k) : ""; };
    if (act === "open-desk" || act === "open-reminders") { bubbleOpenDesk(g("data-project")); return; }
    if (act === "open-coach") { bubbleOpenCoach(g("data-project")); return; }
    if (act === "open-visitors") { openVisitors(g("data-focus") || "questions"); return; }
    if (act === "cta") { bubbleCta(agentId, g("data-cta"), g("data-project")); return; }
    if (act === "assist") { bubbleAssist(agentId); return; }
    if (agentId !== "doubao") return;
    var local = S.bubbleLocal.doubao;
    if (!local || !local.projectId) return;
    var p = getProject(local.projectId);
    if (!p) { S.bubbleLocal.doubao = { kind: "noproject" }; renderBubbles(); return; }
    var step = currentStep(p);
    if (!step) { S.bubbleLocal.doubao = { kind: "guiding", state: "success", projectId: p.id, feedback: "" }; renderBubbles(); return; }

    if (act === "done") {
      var evidence = String(S.bubbleEvidence || "").trim();
      if (evidence && !/^https?:\/\//i.test(evidence)) {
        local.feedback = "证据链接需要以 http:// 或 https:// 开头";
        renderBubbles();
        return;
      }
      var body = { action: "coach", projectId: p.id, stepId: step.id, op: "done" };
      if (evidence) body.evidenceUrl = evidence;
      S.bubbleBusy = "done";
      renderBubbles();
      postAction(body).then(function (d) {
        S.bubbleBusy = "";
        if (!d.ok) {
          local.feedback = d.error || "操作失败，请重试";
          renderBubbles();
          return toast(d.error || "操作失败，请重试", true);
        }
        syncLocalProject(d.project);
        S.bubbleEvidence = "";
        local.state = "guiding";
        local.feedback = evidence ? "已提交证据，待你核验；没问题点「核验通过」进入下一步" : "已记为自报完成待补证据；补上证据链接后再核验";
        refresh({ silent: true });
      });
      return;
    }
    if (act === "verify") {
      S.bubbleBusy = "verify";
      renderBubbles();
      postAction({ action: "coach", projectId: p.id, stepId: step.id, op: "verify" }).then(function (d) {
        S.bubbleBusy = "";
        if (!d.ok) {
          local.feedback = d.error || "操作失败，请重试";
          renderBubbles();
          return toast(d.error || "操作失败，请重试", true);
        }
        syncLocalProject(d.project);
        S.bubbleEvidence = "";
        if (currentStepOfProject(d.project)) { local.state = "guiding"; local.feedback = "核验通过，已进入下一步"; }
        else { local.state = "success"; local.feedback = "核验通过，本步已完成。"; }
        refresh({ silent: true });
      });
      return;
    }
    if (act === "stuck") {
      S.bubbleBusy = "stuck";
      renderBubbles();
      postAction({ action: "coach", projectId: p.id, stepId: step.id, op: "stuck", text: "在气泡里点了卡住了" }).then(function (d) {
        S.bubbleBusy = "";
        if (!d.ok) {
          local.feedback = d.error || "操作失败，请重试";
          renderBubbles();
          return toast(d.error || "操作失败，请重试", true);
        }
        syncLocalProject(d.project);
        S.bubbleEvidence = "";
        var exAgent = (p.roles && p.roles.executor) || "muse-1";
        local.state = "blocked";
        local.feedback = "已记录卡点，已指派 " + agentName(exAgent) + " 接手排查";
        S.bubbleLocal[exAgent] = { kind: "assigned", projectId: p.id };
        refresh({ silent: true });
      });
      return;
    }
  }

  function renderAll() {
    renderKpis(); renderEvents(); renderQueue(); renderTeam(); renderVisitorStrip(); renderDrawer(); renderBubbles();
    var fb = $("of3dFallback");
    if (fb && (!window.Office3D || window.Office3D.failed)) {
      fb.hidden = false;
      var tx = $("of3dFallbackText");
      if (tx && window.Office3D && window.Office3D.reason) tx.textContent = "当前环境不支持 WebGL（" + window.Office3D.reason + "），3D 场景无法显示；左侧项目队列、右侧 Agent 在岗与作战桌 / 教练 / 会客区仍可正常使用。";
    }
    if (window.Office3D && window.Office3D.setState) {
      try { window.Office3D.setState({ agents: S.data ? S.data.agents : [], projects: S.data ? S.data.projects : [], kpis: S.data ? S.data.kpis : {}, handoff: S.data ? S.data.handoff : {} }); } catch (e) { /* 场景更新失败不影响面板 */ }
    }
  }

  /* ---------------- 刷新 / 交互 ---------------- */
  var refreshSeq = 0;
  function refresh(opts) {
    opts = opts || {};
    var seq = ++refreshSeq;
    stopPollTimer();
    return apiGetState().then(function (d) {
      if (seq !== refreshSeq) return;
      if (!d.ok) {
        handleStateFailure(d, { silent: !!opts.silent });
        schedulePoll();
        return;
      }
      applyStateData(d, { force: true });
      S.poll.failures = 0;
      S.poll.lastOkAt = Date.now();
      S.poll.state = "ok";
      S.poll.deferred = null;
      S.poll.stopped = false;
      renderSync();
      if (opts.scrollTo) {
        var target = $(opts.scrollTo);
        if (target && target.scrollIntoView) target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      if (opts.openVisitors) { openVisitors(opts.openVisitors); }
      schedulePoll();
    });
  }

  function openProject(id, tab, stepId) {
    S.drawer = { type: "project", projectId: id, tab: tab === "coach" ? "coach" : "desk", stepId: stepId || "" };
    S.roleDraft = null;
    S.tplConfirm = { projectId: "", templateId: "" };
    S.coachText = ""; S.coachEvidence = "";
    S.chat.draft.coach = ""; S.chat.error.coach = "";
    S.detail = null;
    renderQueue(); renderDrawer();
    if (tab === "coach" && window.Office3D && window.Office3D.focus) window.Office3D.focus("work");
  }
  function openShared(key) {
    if (!getSharedByKey(key)) return toast("这个共享任务已更新，请刷新后重试", true);
    S.drawer = { type: "shared", key: String(key || "") };
    S.roleDraft = null; S.detail = null;
    renderQueue(); renderDrawer();
    var db = $("ofDrawerBody"); if (db) db.scrollTop = 0;
  }
  function adoptShared(key, agentId) {
    if (S.busy) return;
    var c = getSharedByKey(key);
    if (!c) return toast("这个共享任务已更新，请刷新后重试", true);
    var aid = agentId || "doubao";
    S.busy = "adopt:" + key;
    renderDrawer();
    postAction({ action: "adopt_shared", key: key, agentId: aid }).then(function (d) {
      S.busy = "";
      if (!d.ok) {
        if (d.code === "already_recorded") refresh({ silent: true });
        else renderDrawer();
        return toast(d.error || "领取共享任务失败，请稍后重试", true);
      }
      if (d.project) syncLocalProject(d.project);
      var agName = agentName(aid);
      refresh({ silent: true }).then(function () {
        if (d.project) openProject(d.project.id, "coach");
        toast("已领取「" + d.project.name + "」，已指派 " + agName + " 协助第 1 步；任务已进入其收件箱");
      });
    }, function () {
      S.busy = "";
      renderDrawer();
      toast("网络异常，请检查网络后重试", true);
    });
  }
  function openVisitors(focus) {
    S.drawer = { type: "visitors", focus: focus || "questions" };
    renderQueue(); renderDrawer();
    if (window.Office3D && window.Office3D.focus) window.Office3D.focus("lounge");
    if (focus) {
      var id = focus === "feedback" ? "ofSecFeedback" : "ofSecQuestions";
      setTimeout(function () { var t = $(id); if (t && t.scrollIntoView) t.scrollIntoView({ block: "start" }); }, 0);
    }
  }
  function coachTargetProject() {
    // 目标项目：抽屉正打开的项目 → 有阻塞/待确认 → 进行中 → 最近更新（同时间按列表顺序）
    if (S.drawer && S.drawer.type === "project" && getProject(S.drawer.projectId)) return getProject(S.drawer.projectId);
    var l = projects().slice();
    var hot = l.filter(function (p) { return pendingOf(p) > 0 || isBlocked(p); });
    if (hot.length) return hot.slice().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); })[0];
    var act = l.filter(isActive);
    if (act.length) return act.slice().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); })[0];
    return l.slice().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); })[0] || null;
  }
  function on3dSelect(pick) {
    if (!pick) { if (S.bubbleOpen) bubbleClose(); return; } // 点舞台空白处：收起气泡
    if (pick.kind === "agent") {
      // 点击 3D 小人：只展开/收起该 Agent 的气泡，不再自动弹出右侧抽屉（完整面板入口在气泡按钮与项目队列里）
      if (BUBBLE_META[pick.id]) bubbleToggle(pick.id);
    } else if (pick.kind === "boss") {
      var h = (S.data && S.data.handoff) || {};
      if ((h.pendingQuestions || []).length || (h.pendingFeedback || []).length) openVisitors((h.pendingQuestions || []).length ? "questions" : "feedback");
      else { var p2 = coachTargetProject(); if (p2) openProject(p2.id, "desk"); else toast("审核台暂时没有待你确认的事项。"); }
    } else if (pick.kind === "visitor") openVisitors("questions");
    else if (pick.kind === "review") openVisitors(pick.tab === "feedback" ? "feedback" : "questions");
  }

  // 对话保存后只修补本地副本，不触发整包 projects-save（服务端 coach-chat 已保存；整包上传会覆盖并发的步骤更新）
  function syncChatLocal(project) {
    if (!project || !project.id) return;
    try {
      var raw = JSON.parse(localStorage.getItem("actnow-projects-v1") || "[]");
      if (!Array.isArray(raw)) return;
      var hit = false;
      for (var i = 0; i < raw.length; i++) {
        if (raw[i] && raw[i].id === project.id) {
          raw[i].coachChat = project.coachChat || [];
          if (project.updatedAt) raw[i].updatedAt = project.updatedAt;
          hit = true;
        }
      }
      if (hit) localStorage.setItem("actnow-projects-v1", JSON.stringify(raw));
    } catch (e) { /* 本地副本失败不影响服务端已保存的数据 */ }
  }

  function syncLocalProject(project) {
    if (!project || !project.id) return;
    try {
      var raw = JSON.parse(localStorage.getItem("actnow-projects-v1") || "[]");
      if (!Array.isArray(raw)) return;
      var hit = false;
      for (var i = 0; i < raw.length; i++) if (raw[i] && raw[i].id === project.id) { raw[i] = project; hit = true; }
      if (!hit) raw.push(project);
      localStorage.setItem("actnow-projects-v1", JSON.stringify(raw));
      // 服务端动作（coach / agent_* / 交接）已经直接写回账号记录；这里只更新本地副本，不再排队整包 projects-save：
      // queueSave 有 1.5s 防抖，延迟上传的旧快照会覆盖期间 Agent 通过 agent-inbox 回写的 claim / progress 日志。
    } catch (e) { /* 本地缓存失败不影响服务端已保存的数据 */ }
  }

  /* ---------------- 动作 ---------------- */
  function applyTemplate(projectId, templateId) {
    if (S.busy) return;
    var p = getProject(projectId);
    if (!p) {
      // 本地有、云端没有的项目：明确提示先同步云端，不假装成功
      var localHit = false;
      try {
        var lp = JSON.parse(localStorage.getItem("actnow-projects-v1") || "[]");
        localHit = Array.isArray(lp) && lp.some(function (x) { return x && x.id === projectId; });
      } catch (e) { localHit = false; }
      toast(localHit ? "这个项目还没有同步到云端：请先到项目记录页等待云同步完成或点「立即备份」，再回来套用模板。" : "项目不存在，请刷新页面后重试", true);
      return;
    }
    var templates = (S.data && S.data.templates) || [];
    var tid = templateId || (S.tplSel && S.tplSel.projectId === p.id && S.tplSel.templateId) || (templates[0] && templates[0].id) || "";
    if (!tid) return toast("当前没有可用的流程模板", true);
    var tplMeta = null;
    for (var i = 0; i < templates.length; i++) if (templates[i].id === tid) tplMeta = templates[i];
    S.busy = "apply_template";
    S.tplConfirm = { projectId: "", templateId: "" };
    var db = $("ofDrawerBody"); var sc = db ? db.scrollTop : 0;
    renderDrawer();
    var db2 = $("ofDrawerBody"); if (db2) db2.scrollTop = sc;
    postAction({ action: "apply_template", projectId: p.id, templateId: tid }).then(function (d) {
      S.busy = "";
      if (!d.ok) {
        var msg = d.error || "套用模板失败，请稍后重试";
        if (d.code === "project_not_found") msg = "这个项目还没有同步到云端：请先到项目记录页等待云同步完成或点「立即备份」，再回来套用模板。";
        else if (d.code === "unknown_template") msg = "未知的流程模板，请刷新页面后重试。";
        var db3 = $("ofDrawerBody"); var sc3 = db3 ? db3.scrollTop : 0;
        renderDrawer();
        var db4 = $("ofDrawerBody"); if (db4) db4.scrollTop = sc3;
        return toast(msg, true);
      }
      if (d.project) syncLocalProject(d.project);
      var added = Number(d.added) || 0, skipped = Number(d.skipped) || 0, replaced = Number(d.replaced) || 0;
      var tplName = (d.template && d.template.name) || (tplMeta && tplMeta.name) || "流程模板";
      var okMsg = (d.noChange || (!added && !replaced))
        ? "没有新增步骤：「" + tplName + "」已在项目里（保留 " + skipped + " 步，未改动已完成步骤与日志）"
        : "已套用「" + tplName + "」：新增 " + added + " 步" + (skipped ? "，保留 " + skipped + " 步" : "") + (replaced ? "，刷新 " + replaced + " 个待办步骤" : "");
      S.tplSel = { projectId: p.id, templateId: tid };
      refresh({ silent: true }).then(function () { toast(okMsg); });
    });
  }

  function coachDo(op) {
    if (S.busy) return;
    var p = S.drawer && S.drawer.type === "project" ? getProject(S.drawer.projectId) : null;
    if (!p) return;
    var step = coachStep(p);
    if (!step) return toast("这个项目还没有步骤", true);
    var evidenceEl = $("ofCoachEvidence"), textEl = $("ofCoachText");
    var evidenceUrl = String((evidenceEl ? evidenceEl.value : S.coachEvidence) || "").trim();
    var text = String((textEl ? textEl.value : S.coachText) || "").trim();
    if ((op === "done" || op === "evidence") && evidenceUrl && !/^https?:\/\//i.test(evidenceUrl)) return toast("证据链接需要以 http:// 或 https:// 开头", true);
    if (op === "evidence" && !evidenceUrl) return toast("请先填写证据链接，再点「补充证据」", true);
    var body = { action: "coach", projectId: p.id, stepId: step.id, op: op, text: text };
    if (evidenceUrl && (op === "done" || op === "evidence")) body.evidenceUrl = evidenceUrl;
    S.busy = "coach"; renderDrawer();
    postAction(body).then(function (d) {
      S.busy = "";
      if (!d.ok) { renderDrawer(); return toast(d.error || "操作失败，请重试", true); }
      S.coachText = ""; S.coachEvidence = "";
      syncLocalProject(d.project);
      var log = d.log || {};
      var exName = agentName((p.roles || {}).executor || "muse-1");
      var msg = op === "done" && !evidenceUrl ? "已记录：用户自报完成，待补证据"
        : op === "done" ? "已记录：完成并附证据，待核验"
        : op === "stuck" ? "已记录卡住，并指派 " + exName + " 排查"
        : op === "assign_muse" ? "已指派 " + exName + " 代做"
        : op === "skip" ? "已跳过这一步"
        : op === "verify" ? "核验通过，已推进"
        : "已记录：" + (log.text || "补充证据");
      refresh({ silent: true }).then(function () { toast(msg); });
    });
  }

  function saveRoles(projectId) {
    var p = getProject(projectId);
    if (!p || !S.roleDraft || S.roleDraft.projectId !== projectId) return toast("还没有改动角色分派");
    var diff = {};
    var n = 0;
    ROLE_KEYS.forEach(function (k) {
      var v = S.roleDraft.roles[k];
      if (v && v !== (p.roles || {})[k]) { diff[k] = v; n++; }
    });
    if (!n) return toast("角色分派没有变化");
    S.busy = "roles"; renderDrawer();
    postAction({ action: "update_roles", projectId: projectId, roles: diff }).then(function (d) {
      S.busy = "";
      if (!d.ok) { renderDrawer(); return toast(d.error || "保存失败", true); }
      S.roleDraft = null;
      syncLocalProject(d.project);
      refresh({ silent: true }).then(function () { toast("已保存分派（记录了指派时间与操作人）"); });
    });
  }

  function ackEvent(id) {
    return postAction(id ? { action: "ack_event", eventId: id } : { action: "ack_event", all: true }).then(function (d) {
      if (!d.ok) toast(d.error || "操作失败", true);
      return refresh({ silent: true });
    });
  }

  function replyQuestion(spaceId, sessionId, messageId) {
    var key = "q:" + messageId;
    var draft = String(S.drafts[key] || "").trim();
    if (!draft) return toast("请先填写回复内容", true);
    S.busy = key;
    renderDrawer();
    handoffApi("reply_pending", { spaceId: spaceId, sessionId: sessionId, messageId: Number(messageId), content: draft }).then(function (d) {
      S.busy = "";
      if (!d.ok) { renderDrawer(); return toast(d.error || "回复失败，请重试", true); }
      delete S.drafts[key];
      refresh({ silent: true }).then(function () { toast("已回复，羊毛同事那边刷新即可看到「作者本人 · 已确认回复」"); });
    });
  }

  function decideFeedback(spaceId, feedbackId, approve) {
    var key = "fb:" + feedbackId;
    var note = String(S.drafts[key] || "").trim();
    S.busy = key;
    renderDrawer();
    handoffApi(approve ? "approve_feedback" : "reject_feedback", { spaceId: spaceId, feedbackId: feedbackId, note: note }).then(function (d) {
      S.busy = "";
      if (!d.ok) { renderDrawer(); return toast(d.error || "操作失败，请重试", true); }
      delete S.drafts[key];
      refresh({ silent: true }).then(function () {
        toast(approve ? "已通过：实操补充写入交接包并生成新版本 v" + (d.version || "") + "（原始项目记录未改动）" : "已驳回该反馈");
      });
    });
  }

  function openSession(spaceId, sessionId) {
    handoffApi("get_session", { spaceId: spaceId, sessionId: sessionId }).then(function (d) {
      if (!d.ok) return toast(d.error || "读取会话失败", true);
      S.detail = d;
      renderDrawer();
      var body = $("ofDrawerBody");
      if (body) body.scrollTop = 0;
    });
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallbackCopy(text); });
    return Promise.resolve(fallbackCopy(text));
  }
  function fallbackCopy(text) {
    try {
      var ta = document.createElement("textarea");
      ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }
  /* ---------------- 事件绑定 ---------------- */
  function bind() {
    document.addEventListener("click", function (ev) {
      var el = ev.target && ev.target.closest ? ev.target.closest("[data-of]") : null;
      if (!el) return;
      var act = el.getAttribute("data-of");
      if (act === "refresh") { refresh(); return; }
      if (act === "chat-send") { chatSend(el.getAttribute("data-scope")); return; }
      if (act === "bubble-toggle") { bubbleToggle(el.getAttribute("data-agent")); return; }
      if (act === "bubble-collapse") { bubbleClose(); return; }
      if (act === "bubble-assist") { bubbleAssist(el.getAttribute("data-agent")); return; }
      if (act === "bubble-act") { bubbleAct(el.getAttribute("data-agent"), el.getAttribute("data-act"), el); return; }
      if (act === "filter") {
        S.filter = el.getAttribute("data-filter") || "all";
        var tabs = document.querySelectorAll("#ofQueueTabs .of-tab");
        for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle("active", tabs[i] === el);
        renderQueue();
        return;
      }
      if (act === "kpi") {
        var key = el.getAttribute("data-key");
        var h = (S.data && S.data.handoff) || {};
        if (key === "active" || key === "blocked" || key === "communityTodo") {
          S.filter = key === "active" ? "active" : (key === "communityTodo" ? "todo" : "blocked");
          var t2 = document.querySelectorAll("#ofQueueTabs .of-tab");
          for (var j = 0; j < t2.length; j++) t2[j].classList.toggle("active", t2[j].getAttribute("data-filter") === S.filter);
          renderQueue();
        } else if (key === "pendingOwner") {
          if (!(h.pendingQuestions || []).length) return toast("目前没有待你确认的问题");
          openVisitors("questions");
        } else if (key === "pendingFeedback") {
          if (!(h.pendingFeedback || []).length) return toast("目前没有待审核的反馈");
          openVisitors("feedback");
        } else if (key === "due") {
          var due = (S.data && S.data.due) || [];
          if (!due.length) return toast("近 3 天没有即将到期的项目");
          openProject(due[0].projectId, "desk");
          toast("最近到期：" + due[0].name + "（" + due[0].date + "）");
        }
        return;
      }
      if (act === "open-project") { openProject(el.getAttribute("data-id"), "desk"); return; }
      if (act === "open-shared") { openShared(el.getAttribute("data-key")); return; }
      if (act === "adopt-shared") { adoptShared(el.getAttribute("data-key"), el.getAttribute("data-agent")); return; }
      if (act === "close-drawer") { S.drawer = null; S.roleDraft = null; S.detail = null; renderQueue(); renderDrawer(); return; }
      if (act === "open-visitors") { openVisitors(el.getAttribute("data-focus") || "questions"); return; }
      if (act === "goto-tab") {
        if (!S.drawer || S.drawer.type !== "project") return;
        S.drawer.tab = el.getAttribute("data-tab") === "coach" ? "coach" : "desk";
        if (S.drawer.tab !== "desk") S.tplConfirm = { projectId: "", templateId: "" };
        renderDrawer();
        var body = $("ofDrawerBody"); if (body) body.scrollTop = 0;
        return;
      }
      if (act === "pick-step") {
        if (!S.drawer || S.drawer.type !== "project") return;
        S.drawer.stepId = el.getAttribute("data-step") || "";
        S.coachText = ""; S.coachEvidence = "";
        renderDrawer();
        return;
      }
      if (act === "coach") { coachDo(el.getAttribute("data-op")); return; }
      if (act === "save-roles") { saveRoles(el.getAttribute("data-id")); return; }
      if (act === "event") {
        var id = el.getAttribute("data-id"), kind = el.getAttribute("data-kind"), pid = el.getAttribute("data-project");
        ackEvent(id).then(function () {
          if (kind === "pending_question" || kind === "pending_feedback") openVisitors(kind === "pending_feedback" ? "feedback" : "questions");
          else if (kind === "blocked") openProject(pid, "coach");
          else if (pid && getProject(pid)) openProject(pid, "desk");
        });
        return;
      }
      if (act === "ack-all") { ackEvent(""); return; }
      if (act === "reply") { replyQuestion(el.getAttribute("data-space"), el.getAttribute("data-session"), el.getAttribute("data-mid")); return; }
      if (act === "approve") { decideFeedback(el.getAttribute("data-space"), el.getAttribute("data-fb"), true); return; }
      if (act === "reject") { decideFeedback(el.getAttribute("data-space"), el.getAttribute("data-fb"), false); return; }
      if (act === "open-session") { openSession(el.getAttribute("data-space"), el.getAttribute("data-session")); return; }
      if (act === "close-session") { S.detail = null; renderDrawer(); return; }
      if (act === "copy-guide") {
        // 兼容旧入口：复制完整接入提示词（需要已发布交接包）
        var gs = agentShareForCurrentUser();
        if (!gs) { toast("还没有已发布的交接包：请先到项目记录 →「交给羊毛同事」发布", true); return; }
        copyText(woolAgentPrompt(gs)).then(function (ok) { toast(ok ? "已复制羊毛同事 Agent 接入提示词" : "复制失败，请手动选择文本复制", !ok); });
        return;
      }
      if (act === "copy-agent-prompt") {
        var s1 = agentShareForCurrentUser();
        if (!s1) { toast("还没有已发布且在有效期内的交接包；请先到项目记录 →「交给羊毛同事」发布或重置链接", true); return; }
        copyText(woolAgentPrompt(s1)).then(function (ok) { toast(ok ? "已复制羊毛同事 Agent 接入提示词（含 token 与邀请码，请只发给对方 Agent）" : "复制失败，请手动选择文本框内容复制", !ok); });
        return;
      }
      if (act === "copy-agent-cmd") {
        var s2 = agentShareForCurrentUser();
        if (!s2) { toast("还没有已发布且在有效期内的交接包；请先到项目记录 →「交给羊毛同事」发布或重置链接", true); return; }
        copyText(woolAgentCommand(s2)).then(function (ok) { toast(ok ? "已复制参考客户端命令（含 token 与邀请码，请只发给对方 Agent）" : "复制失败，请手动选择文本框内容复制", !ok); });
        return;
      }
      if (act === "apply-template") {
        if (!S.drawer || S.drawer.type !== "project") return;
        var apid = el.getAttribute("data-id") || S.drawer.projectId;
        var tpls = (S.data && S.data.templates) || [];
        var curSel = (S.tplSel && S.tplSel.projectId === apid && S.tplSel.templateId) || (tpls[0] && tpls[0].id) || "";
        if (!curSel) return toast("当前没有可用的流程模板", true);
        S.tplConfirm = { projectId: apid, templateId: curSel };
        var tdb = $("ofDrawerBody"); var tsc = tdb ? tdb.scrollTop : 0;
        renderDrawer();
        var tdb2 = $("ofDrawerBody"); if (tdb2) tdb2.scrollTop = tsc;
        return;
      }
      if (act === "apply-template-cancel") {
        S.tplConfirm = { projectId: "", templateId: "" };
        var cdb = $("ofDrawerBody"); var csc = cdb ? cdb.scrollTop : 0;
        renderDrawer();
        var cdb2 = $("ofDrawerBody"); if (cdb2) cdb2.scrollTop = csc;
        return;
      }
      if (act === "apply-template-confirm") {
        applyTemplate(el.getAttribute("data-id"), el.getAttribute("data-tpl"));
        return;
      }
      if (act === "cam") {
        var view = el.getAttribute("data-view");
        var btns = document.querySelectorAll("#ofCam button");
        for (var k = 0; k < btns.length; k++) btns[k].classList.toggle("active", btns[k] === el);
        if (window.Office3D && window.Office3D.focus) window.Office3D.focus(view);
        return;
      }
    });

    document.addEventListener("input", function (ev) {
      var el = ev.target;
      if (!el || !el.getAttribute) return;
      var act = el.getAttribute("data-of");
      if (act === "draft") { S.drafts[el.getAttribute("data-key")] = el.value; return; }
      if (el.id === "ofCoachText") { S.coachText = el.value; return; }
      if (el.id === "ofCoachEvidence") { S.coachEvidence = el.value; return; }
      if (act === "chat-input") { S.chat.draft[el.getAttribute("data-scope")] = el.value; return; }
      if (el.getAttribute("data-of") === "bubble-evidence") { S.bubbleEvidence = el.value; return; }
    });

    document.addEventListener("change", function (ev) {
      var el = ev.target;
      if (!el || !el.getAttribute) return;
      if (el.getAttribute("data-of") === "tpl-pick") {
        S.tplSel = { projectId: el.getAttribute("data-id") || "", templateId: el.value || "" };
        S.tplConfirm = { projectId: "", templateId: "" };
        var db = $("ofDrawerBody"); var sc = db ? db.scrollTop : 0;
        renderDrawer();
        var db2 = $("ofDrawerBody"); if (db2) db2.scrollTop = sc;
        return;
      }
      if (el.getAttribute("data-of") === "role-pick") {
        if (!S.drawer || S.drawer.type !== "project") return;
        var p = getProject(S.drawer.projectId);
        if (!p) return;
        if (!S.roleDraft || S.roleDraft.projectId !== p.id) S.roleDraft = { projectId: p.id, roles: Object.assign({}, p.roles || {}) };
        S.roleDraft.roles[el.getAttribute("data-key")] = el.value;
      }
    });

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" && ev.target && ev.target.getAttribute && ev.target.getAttribute("data-of") === "chat-input") {
        ev.preventDefault();
        chatSend(ev.target.getAttribute("data-scope"));
        return;
      }
      if (ev.key !== "Escape") return;
      if (S.bubbleOpen) { bubbleClose(); return; } // Esc 先收起展开的气泡
      if (S.drawer) { S.drawer = null; S.roleDraft = null; S.detail = null; renderQueue(); renderDrawer(); }
    });

    // 输入结束（失焦）后把轮询期间延后的更新补应用 / 立刻补一次拉取
    document.addEventListener("focusout", function () {
      setTimeout(onEditingDone, 220);
    });

    var mask = $("ofMask");
    if (mask) mask.addEventListener("click", function () { S.drawer = null; S.roleDraft = null; S.detail = null; renderQueue(); renderDrawer(); });
  }

  function init() {
    if (!$("ofApp")) return;
    S.token = authToken();
    bind();
    if (window.Office3D) window.Office3D.onSelect = on3dSelect;
    try {
      var q = new URLSearchParams(location.search);
      var pid = q.get("project");
      if (pid) S.initialProject = pid;
      if (q.get("view") === "visitors") S.drawer = { type: "visitors", focus: "questions" };
    } catch (e) { /* 忽略非法 query */ }
    if (window.Office3D && window.Office3D.onViewChange) window.Office3D.onViewChange(scheduleBubbleLayout);
    window.addEventListener("resize", scheduleBubbleLayout);
    var stageEl = document.querySelector(".of-stage");
    if (stageEl && typeof ResizeObserver !== "undefined") {
      try { new ResizeObserver(scheduleBubbleLayout).observe(stageEl); } catch (e) { /* 忽略 */ }
    }
    // WebGL 降级模式没有 3D 画布，点舞台空白同样收起气泡（正常模式由 Office3D 拾取空点击触发 on3dSelect(null)）
    if (stageEl) stageEl.addEventListener("click", function (ev) {
      if (!is3dBubbleFallback()) return;
      if (ev.target && ev.target.closest && ev.target.closest(".of-bubble")) return;
      if (S.bubbleOpen) bubbleClose();
    });
    // 智能轮询：默认 15s，隐藏暂停、切回立即补一次；输入/请求中延后 apply
    S.poll.enabled = true;
    preloadAgentAvatars();
    renderSync();
    document.addEventListener("visibilitychange", onVisibilityChange);
    refresh({ silent: true });
    window.__actnowOfficeTest = {
      state: function () { return S; },
      refresh: refresh, openProject: openProject, openShared: openShared, adoptShared: adoptShared, openVisitors: openVisitors, on3dSelect: on3dSelect,
      layoutBubbles: layoutBubbles, bubbleView: bubbleView, bubbleAssist: bubbleAssist, bubbleAct: bubbleAct,
      bubbleToggle: bubbleToggle, bubbleOpenAgent: bubbleOpenAgent, bubbleClose: bubbleClose,
      chatSend: chatSend,
      applyTemplate: applyTemplate,
      pollInfo: function () {
        return {
          intervalMs: pollBaseMs(), nextDelayMs: pollDelayMs(), failures: S.poll.failures || 0,
          state: S.poll.state, stopped: S.poll.stopped === true, enabled: S.poll.enabled === true,
          lastOkAt: S.poll.lastOkAt || 0, deferred: !!S.poll.deferred, timer: !!S.poll.timer,
        };
      },
    };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
