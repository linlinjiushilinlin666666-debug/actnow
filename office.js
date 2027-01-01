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
  var LOG_LABELS = { done: "上报完成", stuck: "上报卡住", skip: "跳过", evidence: "补充证据", verify: "核验通过", assign: "指派", note: "备注" };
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
    bubbleFocus: "",
  };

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

  /* ---------------- 找数据 ---------------- */
  function projects() { return (S.data && S.data.projects) || []; }
  function getProject(id) { var l = projects(); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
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
      { key: "pendingOwner", cls: "hot", label: "待你确认", val: k.pendingOwner || 0 },
      { key: "pendingFeedback", cls: "ok", label: "待审核反馈", val: k.pendingFeedback || 0 },
      { key: "blocked", cls: "warn", label: "阻塞项", val: k.blocked || 0 },
      { key: "due", cls: "purple", label: "即将到期", val: k.dueSoon || 0 },
    ];
    box.innerHTML = items.map(function (it) {
      return '<button type="button" class="of-kpi ' + it.cls + '" data-of="kpi" data-key="' + it.key + '" title="' + esc(it.label) + '（来自真实项目记录 / 交接数据）"><small>' + esc(it.label) + "</small><b>" + esc(String(it.val)) + "</b></button>";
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

  /* ---------------- 项目队列 ---------------- */
  function renderQueue() {
    var listBox = $("ofQueueList");
    if (!listBox) return;
    if (S.error && !S.data) { listBox.innerHTML = '<div class="of-empty">' + esc(S.error) + "</div>"; return; }
    if (!S.data) { listBox.innerHTML = '<div class="of-empty">正在读取项目记录…</div>'; return; }
    var all = projects();
    var list = filteredProjects();
    var count = $("ofQueueCount");
    if (count) count.textContent = list.length + " / " + all.length + " 个项目";
    if (!list.length) {
      listBox.innerHTML = '<div class="of-empty">' + (all.length ? "当前筛选下没有项目。" : "还没有项目记录。到「项目记录」新增一条后，这里会实时出现。") + "</div>";
      return;
    }
    listBox.innerHTML = list.map(function (p) {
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
      var activeCls = S.drawer && S.drawer.type === "project" && S.drawer.projectId === p.id ? " active" : "";
      return '<button type="button" class="of-pj' + activeCls + '" data-of="open-project" data-id="' + esc(p.id) + '">' +
        '<span class="of-pj-top"><span class="of-pj-name">' + esc(p.name) + '</span><span class="' + (p.completed ? "of-pj-done" : "of-pj-todo") + '">' + (p.completed ? "✓ 已完成" : "进行中") + "</span></span>" +
        '<span class="of-pj-meta"><span>' + esc(STATUS[p.status] || p.status) + "</span><span>步骤 " + (sp.done || 0) + "/" + (sp.total || 0) + "</span>" + (p.nextDate ? "<span>关键日 " + esc(p.nextDate) + "</span>" : "") + "</span>" +
        '<span class="of-pj-bar"><i style="width:' + (sp.percent || 0) + '%"></i></span>' +
        (badges.length ? '<span class="of-pj-badges">' + badges.join("") + "</span>" : "") +
        "</button>";
    }).join("");
  }

  /* ---------------- Agent 在岗 ---------------- */
  function renderTeam() {
    var box = $("ofTeamList");
    if (!box) return;
    var agents = (S.data && S.data.agents) || [];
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

  function stepPill(st) {
    return '<span class="of-step-st of-st-' + esc(st.status) + '">' + esc(STEP_LABELS[st.status] || st.status) + (st.assignee ? " · " + esc(agentName(st.assignee)) : "") + "</span>";
  }

  function stepsListHTML(p, withNumbers) {
    var cur = currentStep(p);
    return '<ol class="of-steps">' + stepsOf(p).map(function (st, i) {
      return '<li class="of-step' + (cur && cur.id === st.id ? " current" : "") + '">' +
        '<span class="of-step-n">' + (i + 1) + "</span>" +
        '<span class="of-step-t">' + esc(st.title) + "</span>" + stepPill(st) +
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
    (p.missingSteps ? String(p.missingSteps).split(/\r?\n/) : []).forEach(function (t) { t = t.trim(); if (t && prep.length < 3) prep.push(t); });
    var risks = [];
    (p.caution ? String(p.caution).split(/\r?\n/) : []).forEach(function (t) { t = t.trim(); if (t && risks.length < 3) risks.push(t); });
    var busy = S.busy === "coach";
    var canVerify = step.status === "verify_pending" || step.status === "self_reported";
    return '<div class="of-sec"><div class="of-coach-head">' + agentAvatarHTML(coachId, coach, "of-coach-ava") + '<div><b>' + esc(coach) + ' · 任务教练</b><small>一步一教：做什么 · 为什么 · 交什么证据 · 易漏点</small></div></div>' +
      '<p class="of-coach-line" style="margin-top:8px"><b>' + esc(lead) + "</b></p>" + chips + "</div>" +
      '<div class="of-sec of-coach-card"><h3>第 ' + (idx + 1) + " 步 · " + stepPill(step) + "</h3>" +
      "<h4>" + esc(step.title) + "</h4>" +
      '<p class="of-coach-line"><b>做什么：</b>' + esc(step.instruction || step.title) + "</p>" +
      '<p class="of-coach-line"><b>为什么做：</b>完成这一步才能通过验收并推进到下一步' + (cur && cur.id === step.id ? "；现在正卡在这一步。" : "。") + "</p>" +
      (prep.length ? '<p class="of-coach-line"><b>需要准备：</b>' + prep.map(esc).join("；") + "</p>" : "") +
      (risks.length ? '<p class="of-coach-line"><b>易漏点 / 风险：</b>' + risks.map(esc).join("；") + "</p>" : "") +
      '<p class="of-coach-line"><b>需要交什么证据：</b>' + (step.evidenceRequired ? "需要：截图 / 链接 / 交易哈希 / 状态页（填 http/https 链接）" : "可选：有证据更便于核验；不交证据会记为「自报完成 · 待补证据」") + "</p>" +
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
      '<p class="of-note">没交证据 = 记为「用户自报完成，待补证据」，不算已核实；卡住 / 让 Muse 代做 = 生成阻塞任务并指派 Muse-1，办公室顶部会出现紧急提醒；核验通过才算完成并推进下一步。</p></div>' +
      logsHTML(p, 12);
  }

  function visitorsBody() {
    var h = (S.data && S.data.handoff) || {};
    var qs = h.pendingQuestions || [];
    var fbs = h.pendingFeedback || [];
    var spaces = h.spaces || [];
    var sessions = h.sessions || [];
    var html = '<div class="of-sec"><h3>羊毛同事会客区 <span class="of-sec-sub">外部 Agent 只能看到公开交接包</span></h3>' +
      '<p>访客提问只交给「对外助教」作答（只加载公开交接包）；越界 / 隐私 / 原始记录问题统一转成「待你确认」，由你亲自回复。发布 / 重置 / 撤销交接包请到 <a class="of-link" href="/index.html#projects">项目记录 → 交给羊毛同事</a>。</p>' +
      '<div class="of-role-actions"><button type="button" class="of-btn of-btn-sm" data-of="copy-guide">复制给羊毛同事 Agent 的接入说明</button>' +
      '<a class="of-link" href="/docs/project-handoff-agent-api.md" target="_blank" rel="noopener noreferrer" style="font-size:12px">外部 Agent 接入文档 ↗</a>' +
      '<a class="of-link" href="/handoff.html" target="_blank" rel="noopener noreferrer" style="font-size:12px">游客页 /handoff.html ↗</a></div></div>';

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
    } else {
      html = '<div class="of-drawer-head"><div><div class="of-kicker">羊毛同事会客区</div><h2>来访会话 · 待确认 · 反馈审核</h2></div><button type="button" class="of-x" data-of="close-drawer" aria-label="关闭">✕</button></div>' +
        '<div class="of-drawer-body" id="ofDrawerBody">' + visitorsBody() + "</div>";
    }
    dr.innerHTML = html;
    dr.hidden = false; dr.setAttribute("aria-hidden", "false"); mask.hidden = false;
  }

  /* ================================================================ Agent 头顶气泡（真实数据投影） */
  var BUBBLE_ORDER = ["doubao", "workbuddy", "muse-1", "muse-2"];
  var BUBBLE_META = {
    doubao: { name: "豆包", role: "总控 / 任务教练", welcome: "我是豆包教练，我可以协助你完成任务。" },
    workbuddy: { name: "WorkBuddy", role: "系统与数据 / 收益测算", welcome: "我是 WorkBuddy，负责系统数据与收益测算。真实数据怎么算，交给我。" },
    "muse-1": { name: "Muse-1", role: "执行员 / 取证", welcome: "我是 Muse-1，负责执行与取证。哪一步卡住，我来接手。" },
    "muse-2": { name: "Muse-2", role: "监控 / 质检 / 播报", welcome: "我是 Muse-2，负责监控、质检与播报。有异常我会提醒你。" },
  };
  var NO_PROJECT_TEXT = "还没有项目记录，先去项目记录新增一条";
  var ALL_DONE_TEXT = "全部步骤已完成；如有周期领取，按提醒继续打卡";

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
  function agentAvatarHTML(id, name, cls) {
    var ch = String(name || "?").slice(0, 1);
    var img = BUBBLE_META[id] ? '<img src="/assets/office/agents/' + esc(id) + '.png" alt="" loading="lazy" onerror="this.style.display=\'none\'">' : "";
    return '<span class="' + esc(cls || "of-ava") + '"><i aria-hidden="true">' + esc(ch) + "</i>" + img + "</span>";
  }
  function bubbleStatusLabel(agent, isServer) {
    if (isServer) return agent && agent.online ? "实时消息" : "离线 · 上次消息";
    if (agent && agent.online) return agent.status === "working" ? "在线 · 工作中" : "在线";
    return "离线";
  }
  function noProjectActions() {
    return [{ label: "去项目记录新增", href: "/index.html#projects", primary: true }, { label: "我需要协助", act: "assist" }];
  }

  /* 本地交互态视图：所有文案都从真实项目记录 / 办公室状态即时派生，不缓存假数据 */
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
      lines.push(step.evidenceRequired
        ? "需要交什么证据：需要（填 http/https 链接：截图 / 交易哈希 / 状态页）"
        : "需要交什么证据：可选（填 http/https 链接；不交会记为「自报完成 · 待补证据」）");
      if (step.status !== "pending" && step.status !== "in_progress") {
        lines.push("当前步骤状态：" + (STEP_LABELS[step.status] || step.status) + (step.assignee ? " · 已指派 " + agentName(step.assignee) : ""));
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

  function bubbleHTML(agentId) {
    var v = bubbleView(agentId);
    var img = '<img class="of-bubble-avatar" src="/assets/office/agents/' + esc(agentId) + '.png" alt="' + esc(v.name) + '" onerror="this.style.display=\'none\';this.parentNode.classList.add(\'of-bubble-noimg\');">';
    var stepHTML = "";
    if (v.stepOn && (v.state === "guiding" || v.state === "blocked")) {
      stepHTML = '<div class="of-bubble-step"><span class="of-bubble-badge">' + esc(v.badge) + "</span><strong>" + esc(v.stepTitle) + '</strong><div class="of-bubble-progress"><i style="width:' + v.progress + '%"></i></div></div>';
    }
    return '<section class="of-bubble of-bubble--' + esc(agentId) + '" data-agent="' + esc(agentId) + '" data-state="' + esc(v.state) + '">' +
      img +
      '<span class="of-bubble-fallback" aria-hidden="true">' + esc(v.char) + "</span>" +
      '<div class="of-bubble-head"><span class="of-bubble-name">' + esc(v.name) + '</span><span class="of-bubble-role">' + esc(v.role) + '</span><span class="of-bubble-status">' + esc(v.statusLabel) + "</span></div>" +
      '<p class="of-bubble-text">' + esc(v.text) + "</p>" +
      stepHTML +
      (v.detail ? '<p class="of-bubble-detail">' + esc(v.detail) + "</p>" : "") +
      (v.feedback ? '<p class="of-bubble-feedback" role="status">' + esc(v.feedback) + "</p>" : "") +
      (v.input ? '<input type="url" class="of-bubble-evidence" data-of="bubble-evidence" data-agent="' + esc(agentId) + '" placeholder="证据链接 https://…（可选）" value="' + esc(S.bubbleEvidence) + '" maxlength="400" aria-label="证据链接">' : "") +
      '<div class="of-bubble-actions">' + bubbleActionsHTML(v) + "</div>" +
      '<span class="of-bubble-tail"></span>' +
      "</section>";
  }

  function is3dBubbleFallback() {
    var o = window.Office3D;
    return !o || o.failed === true || !o.ready;
  }

  function renderBubbles() {
    var wrap = $("ofBubbles");
    if (!wrap) return;
    var stage = wrap.parentElement;
    var fb = is3dBubbleFallback();
    wrap.classList.toggle("of-bubbles--fallback", fb);
    if (stage) stage.classList.toggle("of-stage--fallback", fb);
    wrap.innerHTML = BUBBLE_ORDER.map(bubbleHTML).join("");
    if (!fb) layoutBubbles();
  }

  function bubblesOverlap(list, x, y, w, h) {
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      if (x < r.x + r.w + 5 && x + w + 5 > r.x && y < r.y + r.h + 5 && y + h + 5 > r.y) return true;
    }
    return false;
  }
  function bubbleOverlapArea(list, x, y, w, h) {
    var area = 0;
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      var ox = Math.min(x + w, r.x + r.w) - Math.max(x, r.x);
      var oy = Math.min(y + h, r.y + r.h) - Math.max(y, r.y);
      if (ox > 0 && oy > 0) area += ox * oy;
    }
    return area;
  }
  // 在候选点里找离锚点目标最近、且与已放气泡不重叠（含 5px 间距）的位置；找不到就取重叠面积最小的
  function bestBubbleSlot(placed, wantX, wantY, w, h, minX, maxX, minY, maxY) {
    var xs = [wantX, minX, maxX], ys = [wantY, minY, maxY];
    for (var i = 0; i < placed.length; i++) {
      var r = placed[i];
      xs.push(clampNum(r.x - w - 10, minX, maxX), clampNum(r.x + r.w + 10, minX, maxX), clampNum(r.x, minX, maxX), clampNum(r.x + r.w - w, minX, maxX));
      ys.push(clampNum(r.y - h - 10, minY, maxY), clampNum(r.y + r.h + 10, minY, maxY), clampNum(r.y, minY, maxY), clampNum(r.y + r.h - h, minY, maxY));
    }
    for (var t = 1; t <= 6; t++) {
      xs.push(clampNum(wantX + (t % 2 ? -1 : 1) * Math.ceil(t / 2) * 0.34 * w, minX, maxX));
      ys.push(clampNum(wantY + (t % 2 ? -1 : 1) * Math.ceil(t / 2) * 0.52 * h, minY, maxY));
    }
    var best = null;
    for (var xi = 0; xi < xs.length; xi++) {
      for (var yi = 0; yi < ys.length; yi++) {
        var x = Math.round(xs[xi]), y = Math.round(ys[yi]);
        if (!bubblesOverlap(placed, x, y, w, h)) return { x: x, y: y };
        var ov = bubbleOverlapArea(placed, x, y, w, h);
        var dist = Math.abs(x - wantX) + Math.abs(y - wantY);
        if (!best || ov < best.ov || (ov === best.ov && dist < best.dist)) best = { x: x, y: y, ov: ov, dist: dist };
      }
    }
    return best || { x: Math.round(wantX), y: Math.round(wantY) };
  }
  function applyBubbleTransform(sec, x, y) {
    var tx = Math.round(x), ty = Math.round(y);
    if (sec._lx === tx && sec._ly === ty) return;
    sec._lx = tx; sec._ly = ty;
    sec.style.transform = "translate3d(" + tx + "px," + ty + "px,0)";
  }

  // 窄屏（<=520px）：按锚点 x 排序对半分两列，列内纵向排布不重叠；
  // 有聚焦气泡时其余气泡收窄成「头部 + 按钮」小卡（folded），聚焦气泡获得更多高度并可在气泡内滚动
  function layoutBubblesColumns(secs, anchors, W, H) {
    var topMin = 40, pad = 6, gap = 5;
    var focusId = S.bubbleFocus || "";
    var colW = Math.max(132, Math.min(220, Math.floor((W - pad * 2 - gap) / 2)));
    var items = [];
    for (var i = 0; i < secs.length; i++) {
      var sec = secs[i], id = sec.getAttribute("data-agent"), a = anchors[id];
      sec.classList.remove("of-bubble--folded");
      sec.style.maxHeight = "";
      sec.style.width = colW + "px";
      sec.style.zIndex = id === focusId ? "5" : "2";
      if (!a || a.visible === false) { sec.classList.add("of-bubble-hidden"); continue; }
      sec.classList.remove("of-bubble-hidden");
      items.push({ sec: sec, id: id, a: a, idx: i });
    }
    if (!items.length) return;
    items.sort(function (p, q) { return (p.a.x - q.a.x) || (p.idx - q.idx); });
    var half = Math.ceil(items.length / 2);
    var cols = [items.slice(0, half), items.slice(half)];
    var hasFocus = !!focusId && items.some(function (x) { return x.id === focusId; });
    if (hasFocus) {
      for (var f = 0; f < items.length; f++) if (items[f].id !== focusId) items[f].sec.classList.add("of-bubble--folded");
    }
    cols.forEach(function (list) {
      if (!list.length) return;
      list.sort(function (p, q) { return (p.a.y - q.a.y) || (p.idx - q.idx); });
      var avail = Math.max(60, H - topMin - pad);
      var n = list.length;
      var gapTotal = gap * (n - 1);
      var focusHere = hasFocus && list.some(function (x) { return x.id === focusId; });
      var focusMax = 0, otherCount = 0;
      if (focusHere && n > 1) {
        focusMax = Math.floor((avail - gapTotal) * (n === 2 ? 0.66 : 0.5));
        otherCount = n - 1;
      }
      var otherMax = 0;
      if (focusHere && n > 1) otherMax = Math.floor((avail - gapTotal - focusMax) / otherCount);
      else otherMax = Math.floor((avail - gapTotal) / n);
      var total = 0, meanY = 0;
      for (var j = 0; j < list.length; j++) {
        var se = list[j].sec;
        var mh = (focusHere && list[j].id === focusId) ? focusMax : otherMax;
        se.style.maxHeight = Math.max(56, mh) + "px";
        total += se.offsetHeight;
        meanY += list[j].a.y;
      }
      total += gapTotal;
      meanY = meanY / n;
      var startY = clampNum(Math.round(meanY - total / 2), topMin, Math.max(topMin, H - total - pad));
      var y = startY;
      for (var k = 0; k < list.length; k++) {
        var s2 = list[k].sec;
        var w = s2.offsetWidth, hh = s2.offsetHeight;
        var x = (cols[0].indexOf(list[k]) >= 0) ? pad : Math.max(pad, W - w - pad);
        applyBubbleTransform(s2, x, y);
        y += hh + gap;
      }
    });
  }

  // 只更新已有 DOM 的 transform / max-height / z-index（不重建 DOM、不读 innerHTML）；坐标相对 #ofBubbles = 舞台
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
    for (var r = 0; r < secs.length; r++) { secs[r].style.maxHeight = ""; secs[r].style.width = ""; secs[r].classList.remove("of-bubble--folded"); }
    if (W <= 520) { layoutBubblesColumns(secs, anchors, W, H); return; }
    var topMin = 48;
    var focusId = S.bubbleFocus || "";
    var arr = [];
    for (var i = 0; i < secs.length; i++) {
      var sec = secs[i], id = sec.getAttribute("data-agent"), a = anchors[id];
      arr.push({ sec: sec, id: id, a: a, hidden: !a || a.visible === false, ord: id === focusId ? -1 : i });
    }
    arr.sort(function (p, q) { return p.ord - q.ord; });
    var placed = [];
    for (var k = 0; k < arr.length; k++) {
      var it = arr[k], se = it.sec;
      se.style.zIndex = it.id === focusId ? "5" : "2";
      if (it.hidden) { se.classList.add("of-bubble-hidden"); continue; }
      se.classList.remove("of-bubble-hidden");
      var w = se.offsetWidth, h = se.offsetHeight;
      if (!w || !h) continue;
      var maxX = Math.max(6, W - w - 6);
      var maxY = Math.max(topMin, H - h - 6);
      var wantX = clampNum(it.a.x - w / 2, 6, maxX);
      var wantY = clampNum(it.a.y - h - 12, topMin, maxY);
      var best = bestBubbleSlot(placed, wantX, wantY, w, h, 6, maxX, topMin, maxY);
      placed.push({ x: best.x, y: best.y, w: w, h: h });
      applyBubbleTransform(se, best.x, best.y);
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

  // 真实 Agent 消息变化时清掉对应本地交互态，让 agent_message 覆盖生效
  function syncServerBubbles() {
    var list = (S.data && S.data.agents) || [];
    list.forEach(function (a) {
      if (!a || !a.id) return;
      var sig = a.bubble && a.bubble.text ? (a.bubble.text + "|" + (a.bubble.updatedAt || "")) : "";
      if (S.bubbleServerSig[a.id] !== undefined && S.bubbleServerSig[a.id] !== sig) delete S.bubbleLocal[a.id];
      S.bubbleServerSig[a.id] = sig;
    });
  }

  function bubbleAssist(agentId) {
    if (S.bubbleBusy || !BUBBLE_META[agentId]) return;
    S.bubbleFocus = agentId;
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
    S.bubbleFocus = agentId;
    if (action === "coach") { if (agentId === "doubao") bubbleAssist("doubao"); else bubbleOpenCoach(projectId); return; }
    if (action === "desk" || action === "reminders") { bubbleOpenDesk(projectId); return; }
    if (action === "visitors") { openVisitors("questions"); return; }
  }

  function bubbleAct(agentId, act, el) {
    if (S.bubbleBusy) return;
    S.bubbleFocus = agentId;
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
        local.state = "blocked";
        local.feedback = "已记录卡点，已指派 Muse-1 接手排查";
        S.bubbleLocal["muse-1"] = { kind: "assigned", projectId: p.id };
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
    var seq = ++refreshSeq;
    return apiGetState().then(function (d) {
      if (seq !== refreshSeq) return;
      if (!d.ok) {
        S.error = d.error || "加载失败";
        if (d.code === "unauthorized" || d._status === 401) S.error = "登录已失效，请回到 ActNow 首页重新登录后再打开办公室。";
        if (!S.data) { S.data = null; }
        renderKpis(); renderEvents(); renderQueue(); renderTeam(); renderVisitorStrip(); renderDrawer(); renderBubbles();
        if (!opts || !opts.silent) toast(S.error, true);
        return;
      }
      S.error = "";
      S.data = d;
      syncServerBubbles();
      if (S.initialProject) {
        var p0 = getProject(S.initialProject);
        S.initialProject = "";
        if (p0) S.drawer = { type: "project", projectId: p0.id, tab: "desk", stepId: "" };
      }
      if (S.drawer && S.drawer.type === "project" && !getProject(S.drawer.projectId)) S.drawer = null;
      if (S.drawer && S.drawer.type === "project") {
        var p1 = getProject(S.drawer.projectId);
        var st = stepsOf(p1);
        if (S.drawer.stepId && !st.some(function (s) { return s.id === S.drawer.stepId; })) S.drawer.stepId = "";
      }
      renderAll();
      if (opts && opts.scrollTo) {
        var target = $(opts.scrollTo);
        if (target && target.scrollIntoView) target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      if (opts && opts.openVisitors) { openVisitors(opts.openVisitors); }
    });
  }

  function openProject(id, tab, stepId) {
    S.drawer = { type: "project", projectId: id, tab: tab === "coach" ? "coach" : "desk", stepId: stepId || "" };
    S.roleDraft = null;
    S.coachText = ""; S.coachEvidence = "";
    S.detail = null;
    renderQueue(); renderDrawer();
    if (tab === "coach" && window.Office3D && window.Office3D.focus) window.Office3D.focus("work");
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
    if (!pick) return;
    if (pick.kind === "agent") {
      var p = coachTargetProject();
      if (!p) { toast("还没有项目记录：先到项目记录新增一条。"); return; }
      openProject(p.id, pick.id === "doubao" ? "coach" : "desk");
      toast(pick.id === "doubao" ? "已打开「" + p.name + "」· 教练面板" : "已打开「" + p.name + "」· 作战桌");
    } else if (pick.kind === "boss") {
      var h = (S.data && S.data.handoff) || {};
      if ((h.pendingQuestions || []).length || (h.pendingFeedback || []).length) openVisitors((h.pendingQuestions || []).length ? "questions" : "feedback");
      else { var p2 = coachTargetProject(); if (p2) openProject(p2.id, "desk"); else toast("审核台暂时没有待你确认的事项。"); }
    } else if (pick.kind === "visitor") openVisitors("questions");
    else if (pick.kind === "review") openVisitors(pick.tab === "feedback" ? "feedback" : "questions");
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
      if (window.ActNowAuth && window.ActNowAuth.queueSave) window.ActNowAuth.queueSave(raw);
    } catch (e) { /* 本地缓存失败不影响服务端已保存的数据 */ }
  }

  /* ---------------- 动作 ---------------- */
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
      var msg = op === "done" && !evidenceUrl ? "已记录：用户自报完成，待补证据"
        : op === "done" ? "已记录：完成并附证据，待核验"
        : op === "stuck" ? "已记录卡住，并指派 Muse-1 排查"
        : op === "assign_muse" ? "已指派 Muse-1 代做"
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
  function agentGuideText() {
    var origin = location.origin;
    return [
      "【ActNow · 羊毛同事 Agent 接入说明】",
      "你是外部协作 Agent（羊毛同事），只能访问作者公开发布的交接包，不能读取作者的私人项目记录。",
      "1) 读取公开交接包：GET " + origin + "/api/project-handoff-public?token=<分享令牌>&inviteCode=<邀请码>",
      "   → 返回 { project, package: { version, content }, expiresAt, allowFeedback }",
      "2) 提问（每轮必须带 packageVersion）：POST " + origin + "/api/project-handoff-chat",
      '   {"token":"<分享令牌>","inviteCode":"<邀请码>","sessionId":"<可选>","message":"你的问题"}',
      "   → 返回 { sessionId, reply, needOwner, packageVersion }；needOwner=true 表示问题超出公开资料或涉及隐私，已转给作者本人，需等待作者回复（用 action=poll 轮询）。",
      "3) 轮询作者回复：POST /api/project-handoff-chat {\"action\":\"poll\",\"token\":...,\"inviteCode\":...,\"sessionId\":...,\"after\":<最后消息 id>}",
      "4) 会话总结：{\"action\":\"summary\",...}；提交实操新坑：{\"action\":\"feedback\",\"content\":\"...\"}（作者审核通过后才会进入新版本）",
      "5) 分享链接与邀请码请向作者本人索取；作者重置或撤销后旧链接立即失效。",
      "接口文档：" + origin + "/docs/project-handoff-agent-api.md",
    ].join("\n");
  }

  /* ---------------- 事件绑定 ---------------- */
  function bind() {
    document.addEventListener("click", function (ev) {
      var el = ev.target && ev.target.closest ? ev.target.closest("[data-of]") : null;
      if (!el) return;
      var act = el.getAttribute("data-of");
      if (act === "refresh") { refresh(); return; }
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
        if (key === "active" || key === "blocked") {
          S.filter = key === "active" ? "active" : "blocked";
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
      if (act === "close-drawer") { S.drawer = null; S.roleDraft = null; S.detail = null; renderQueue(); renderDrawer(); return; }
      if (act === "open-visitors") { openVisitors(el.getAttribute("data-focus") || "questions"); return; }
      if (act === "goto-tab") {
        if (!S.drawer || S.drawer.type !== "project") return;
        S.drawer.tab = el.getAttribute("data-tab") === "coach" ? "coach" : "desk";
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
        copyText(agentGuideText()).then(function (ok) { toast(ok ? "已复制接入说明（含两个接口与参数）" : "复制失败，请手动选择文本复制", !ok); });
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
      if (el.getAttribute("data-of") === "bubble-evidence") { S.bubbleEvidence = el.value; return; }
    });

    document.addEventListener("change", function (ev) {
      var el = ev.target;
      if (!el || !el.getAttribute) return;
      if (el.getAttribute("data-of") === "role-pick") {
        if (!S.drawer || S.drawer.type !== "project") return;
        var p = getProject(S.drawer.projectId);
        if (!p) return;
        if (!S.roleDraft || S.roleDraft.projectId !== p.id) S.roleDraft = { projectId: p.id, roles: Object.assign({}, p.roles || {}) };
        S.roleDraft.roles[el.getAttribute("data-key")] = el.value;
      }
    });

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && S.drawer) { S.drawer = null; S.roleDraft = null; S.detail = null; renderQueue(); renderDrawer(); }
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
    refresh({ silent: true });
    window.__actnowOfficeTest = {
      state: function () { return S; },
      refresh: refresh, openProject: openProject, openVisitors: openVisitors, on3dSelect: on3dSelect,
      layoutBubbles: layoutBubbles, bubbleView: bubbleView, bubbleAssist: bubbleAssist, bubbleAct: bubbleAct,
    };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
