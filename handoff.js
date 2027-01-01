/* ActNow · 项目交接室（游客 / 对方 Agent 的网页入口，独立页面，不加载站内 app.js / auth-gate）
 * 安全约定：
 *   - 页面只通过 /api/project-handoff-public 与 /api/project-handoff-chat 读取公开交接包与会话，不读取作者原始项目记录；
 *   - 所有动态内容一律 esc() 后插入，不使用 innerHTML 渲染用户原始内容；
 *   - token 来自 URL ?t=…，邀请码由访客输入；二者只保存在当前页面内存（会话恢复用 sessionStorage）。
 */
(function () {
  "use strict";

  var st = {
    token: "",
    inviteCode: "",
    phase: "gate", // gate | room | blocked
    gateLoading: false,
    gateError: "",
    gateBlock: null, // {code,error}
    block: null,
    projectName: "",
    pkg: null,
    version: 0,
    expiresAt: null,
    allowFeedback: true,
    pkgUpdate: 0,
    sessionId: "",
    messages: [],
    lastId: 0,
    summary: null,
    feedback: [],
    allowFeedbackClosed: false,
    sending: false,
    summaryBusy: false,
    feedbackBusy: false,
    tab: "package", // package | chat | summary
    pollTimer: null,
    pollBusy: false,
    inputDraft: "",
    notice: "",
  };

  var app = document.getElementById("hgApp");
  var modal = document.getElementById("hgModal");

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function $(id) { return document.getElementById(id); }
  function normalizeCode(raw) {
    var s = String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
    return s.length > 4 ? s.slice(0, 4) + "-" + s.slice(4) : s;
  }
  function fmtTime(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function fmtDate(iso) {
    if (!iso) return "永久有效";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.getFullYear() + "-" + (d.getMonth() + 1 < 10 ? "0" : "") + (d.getMonth() + 1) + "-" + (d.getDate() < 10 ? "0" : "") + d.getDate() + " 到期";
  }
  function toast(msg) {
    var el = $("hgToast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove("show"); el.hidden = true; }, 3200);
  }
  function parseRes(r) {
    return r.json().catch(function () { return { ok: false, error: "服务返回异常（HTTP " + r.status + "）" }; })
      .then(function (d) { d._status = r.status; return d; });
  }
  function publicGet() {
    return fetch("/api/project-handoff-public?token=" + encodeURIComponent(st.token) + "&inviteCode=" + encodeURIComponent(st.inviteCode), { cache: "no-store" })
      .then(parseRes, function () { return { ok: false, code: "network", error: "网络异常，请检查网络后重试" }; });
  }
  function chatPost(body) {
    return fetch("/api/project-handoff-chat", {
      method: "POST", headers: { "content-type": "application/json" }, cache: "no-store",
      body: JSON.stringify(Object.assign({ token: st.token, inviteCode: st.inviteCode }, body)),
    }).then(parseRes, function () { return { ok: false, code: "network", error: "网络异常，请检查网络后重试" }; });
  }
  function resumeKey() { return "actnow-handoff-" + st.token.slice(0, 10); }
  function saveResume() {
    try { sessionStorage.setItem(resumeKey(), JSON.stringify({ inviteCode: st.inviteCode, sessionId: st.sessionId })); } catch (e) { /* ignore */ }
  }
  function loadResume() {
    try { return JSON.parse(sessionStorage.getItem(resumeKey()) || "null"); } catch (e) { return null; }
  }

  /* ---------------- 错误归位 ---------------- */
  function blockInfo(code) {
    if (code === "revoked") return { title: "分享已被作者撤销", desc: "作者已经撤销了这次对外交接分享，当前链接和邀请码都无法继续使用。如需继续，请联系对方重新发布。", code: "revoked" };
    if (code === "expired") return { title: "分享链接已过期", desc: "这个交接分享已超过作者设置的有效期，无法继续访问。如需继续，请联系对方重新设置有效期或重新发布。", code: "expired" };
    if (code === "invalid_link") return { title: "链接无效或已失效", desc: "没有找到这次分享。请确认链接完整（包含 ?t=…），或联系对方重新获取链接。", code: "invalid_link" };
    return { title: "无法继续访问", desc: "这次分享暂时不可用，请稍后再试或联系对方。", code: code || "error" };
  }
  function showBlocked(code, message) {
    stopPolling();
    st.phase = "blocked"; st.block = blockInfo(code);
    if (message) st.block.message = message;
    render();
  }
  function handleApiFailure(d) {
    if (d && (d.code === "revoked" || d.code === "expired" || d.code === "invalid_link")) { showBlocked(d.code, d.error); return true; }
    if (d && d.code === "invalid_session") {
      st.sessionId = ""; st.messages = []; st.lastId = 0; st.summary = null; st.feedback = [];
      saveResume();
      toast("会话已失效，已为你重置，可以继续提问");
      render();
      return true;
    }
    return false;
  }

  /* ---------------- 视图 ---------------- */
  function render() {
    if (!app) return;
    if (st.phase === "blocked" && st.block) { app.innerHTML = blockedHTML(); return; }
    if (st.phase === "gate") { app.innerHTML = gateHTML(); return; }
    app.innerHTML = roomHTML();
    if (st.tab === "chat") scrollChatBottom();
  }

  function blockedHTML() {
    var b = st.block;
    return '<section class="hg-card hg-blocked" role="alert">' +
      '<div class="hg-blocked-ico" aria-hidden="true">' + (b.code === "expired" ? "⌛" : "⛔") + "</div>" +
      "<h1>" + esc(b.title) + "</h1>" +
      "<p>" + esc(b.message || b.desc) + "</p>" +
      '<p class="hg-muted">错误码：' + esc(b.code) + "</p>" +
      '<a class="hg-btn hg-btn-ghost" href="/">返回 ActNow 首页</a>' +
      "</section>";
  }

  function gateHTML() {
    var b = st.gateBlock;
    if (b) {
      return '<section class="hg-card hg-blocked" role="alert">' +
        '<div class="hg-blocked-ico" aria-hidden="true">' + (b.code === "expired" ? "⌛" : "⛔") + "</div>" +
        "<h1>" + esc(b.title) + "</h1><p>" + esc(b.message || b.desc) + "</p>" +
        '<p class="hg-muted">错误码：' + esc(b.code) + "</p></section>";
    }
    return '<section class="hg-card hg-gate">' +
      '<div class="hg-kicker">PROJECT HANDOFF ROOM</div>' +
      '<h1 class="hg-gate-title">项目交接室</h1>' +
      '<p class="hg-gate-sub">输入对方给你的邀请码，查看这一个项目的公开交接资料，并向交接助手提问。</p>' +
      '<form id="hgGateForm" novalidate autocomplete="off">' +
      '<label class="hg-label" for="hgCode">邀请码</label>' +
      '<input id="hgCode" class="hg-input hg-code-input" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" placeholder="XXXX-XXXX" aria-describedby="hgErr">' +
      '<p class="hg-err" id="hgErr" role="alert"' + (st.gateError ? "" : " hidden") + ">" + esc(st.gateError) + "</p>" +
      '<button type="submit" class="hg-btn hg-btn-primary hg-btn-block" id="hgEnterBtn"' + (st.gateLoading ? " disabled" : "") + ">" + (st.gateLoading ? "正在验证…" : "进入交接室") + "</button>" +
      "</form>" +
      '<ul class="hg-points">' +
      "<li>只展示对方开放的<strong>这一个项目</strong>的公开交接资料</li>" +
      "<li>回答仅基于公开交接资料；资料没写、涉及隐私的会标记「待本人确认」并转给对方本人</li>" +
      "<li>不会看到对方的原始项目记录、备份码、收益金额或账号信息</li>" +
      "</ul>" +
      '<p class="hg-gate-foot">没有邀请码？请向分享给你链接的朋友索取。对方 Agent 可通过接口提问，进入后在「交接资料」底部可复制接入说明。</p>' +
      "</section>";
  }

  function section(title, bodyHTML, count) {
    if (!bodyHTML) return "";
    return '<section class="hg-sec"><h2 class="hg-sec-title">' + esc(title) + (count != null ? '<span class="hg-sec-n">' + esc(count) + "</span>" : "") + "</h2>" + bodyHTML + "</section>";
  }
  function listHTML(arr, ordered) {
    if (!arr || !arr.length) return "";
    var tag = ordered ? "ol" : "ul";
    return "<" + tag + ' class="hg-list' + (ordered ? " hg-steps" : "") + '">' + arr.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</" + tag + ">";
  }

  function packageHTML() {
    var c = (st.pkg && st.pkg.content) || {};
    var h = '<div class="hg-notice" role="note"><span class="hg-notice-dot" aria-hidden="true"></span>回答仅基于对方公开提供的项目交接资料；这是对方希望公开分享的交接版本，不是对方的原始项目记录。</div>';
    if (st.pkgUpdate && st.pkgUpdate !== st.version) {
      h += '<div class="hg-updatebar"><span>作者已确认新的实操反馈，交接资料更新到 v' + esc(st.pkgUpdate) + "</span>" +
        '<button type="button" class="hg-btn hg-btn-mini" data-act="refresh-pkg">刷新资料</button></div>';
    }
    if (c.summary) h += '<section class="hg-sec hg-lead"><h2 class="hg-sec-title">项目简介</h2><p class="hg-summary">' + esc(c.summary) + "</p></section>";
    if (c.audience) h += section("适合人群", "<p>" + esc(c.audience) + "</p>");
    if (c.prep && c.prep.length) h += section("需要提前准备", listHTML(c.prep, false), c.prep.length);
    if (c.steps && c.steps.length) h += section("操作步骤", listHTML(c.steps, true), c.steps.length);
    if (c.pitfalls && c.pitfalls.length) h += section("容易踩坑的地方", '<ul class="hg-list hg-pitfalls">' + c.pitfalls.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>", c.pitfalls.length);
    if (c.acceptance && c.acceptance.length) h += section("验收标准 / 自查", listHTML(c.acceptance, false), c.acceptance.length);
    if (c.faq && c.faq.length) {
      h += section("常见问题", c.faq.map(function (f) {
        return '<details class="hg-faq"><summary>' + esc(f.q) + "</summary><p>" + esc(f.a) + "</p></details>";
      }).join(""), c.faq.length);
    }
    if (c.resources && c.resources.length) {
      h += section("可公开资料", '<ul class="hg-res">' + c.resources.map(function (r) {
        var inner = "<b>" + esc(r.label || "公开资料") + "</b>" + (r.detail ? "<span>" + esc(r.detail) + "</span>" : "");
        return "<li>" + (r.url ? '<a href="' + esc(r.url) + '" target="_blank" rel="noopener noreferrer nofollow">' + inner + '<em aria-hidden="true">↗</em></a>' : "<div>" + inner + "</div>") + "</li>";
      }).join("") + "</ul>", c.resources.length);
    }
    if (c.fieldNotes && c.fieldNotes.length) h += section("实操补充（作者已确认）", listHTML(c.fieldNotes, false), c.fieldNotes.length);
    if (c.contact) h += section("可公开联系方式（作者确认公开）", '<p class="hg-contact">' + esc(c.contact) + "</p>");
    if (!c.summary && !(c.steps && c.steps.length)) h += '<p class="hg-muted">这份交接资料还在整理中。</p>';
    h += '<div class="hg-pkg-actions"><button type="button" class="hg-btn" data-act="copy-agent-guide">复制给 Agent 的接入说明</button></div>';
    return h;
  }

  function msgHTML(m) {
    if (m.role === "guest") {
      return '<div class="hg-msg guest" data-mid="' + esc(m.id) + '"><div class="hg-bubble"><div class="hg-msg-body">' + esc(m.content) + '</div><div class="hg-msg-meta">我 · ' + esc(fmtTime(m.createdAt)) + "</div></div></div>";
    }
    if (m.role === "owner") {
      return '<div class="hg-msg owner" data-mid="' + esc(m.id) + '"><div class="hg-bubble"><div class="hg-msg-who"><b>作者本人</b><span class="hg-tag hg-tag-owner">已确认回复</span></div><div class="hg-msg-body">' + esc(m.content) + '</div><div class="hg-msg-meta">' + esc(fmtTime(m.createdAt)) + "</div></div></div>";
    }
    var pending = m.pendingOwner || m.pending;
    return '<div class="hg-msg agent' + (pending ? " pending" : "") + '" data-mid="' + esc(m.id) + '"><div class="hg-bubble"><div class="hg-msg-who"><b>交接助手</b>' + (pending ? '<span class="hg-tag hg-tag-wait">待本人确认 · 已转达作者</span>' : '<span class="hg-tag hg-tag-safe">仅基于交接资料</span>') + '</div><div class="hg-msg-body">' + esc(m.content) + '</div><div class="hg-msg-meta">' + esc(fmtTime(m.createdAt)) + "</div></div></div>";
  }
  function sortedMessages() {
    return st.messages.slice().sort(function (a, b) { return Number(a.id) - Number(b.id); });
  }
  function chatHTML() {
    var msgs = sortedMessages();
    var h = '<div class="hg-notice" role="note"><span class="hg-notice-dot" aria-hidden="true"></span>回答仅基于对方公开提供的项目交接资料；资料没写、涉及隐私或超出范围的问题会标为「待本人确认」并转给作者本人，不会编造。</div>';
    h += '<div class="hg-chat" id="hgChat">';
    if (!msgs.length) {
      h += '<div class="hg-chat-empty"><div class="hg-chat-empty-ico" aria-hidden="true">?</div><b>有什么想请教的？</b><span>可以先问「需要提前准备什么」「具体操作步骤」「有哪些坑」。</span>' +
        '<div class="hg-suggests">' + ["需要提前准备什么？", "具体操作步骤是什么？", "有哪些容易踩的坑？"].map(function (q) { return '<button type="button" class="hg-suggest" data-act="suggest" data-q="' + esc(q) + '">' + esc(q) + "</button>"; }).join("") + "</div></div>";
    } else {
      h += msgs.map(msgHTML).join("");
    }
    if (st.sending) h += '<div class="hg-msg agent typing"><div class="hg-bubble"><span class="hg-typing"><i></i><i></i><i></i></span>交接助手正在核对公开交接资料…</div></div>';
    h += "</div>";
    var pendN = countPending();
    if (pendN > 0) h += '<div class="hg-pendingbar" role="status">有 ' + pendN + " 个问题已转给作者本人，回复后会出现在这里（页面会自动刷新）。</div>";
    if (st.sessionId) h += '<div class="hg-chat-tools"><button type="button" class="hg-linkbtn" data-act="poll-now">刷新对话</button><button type="button" class="hg-linkbtn" data-act="copy-agent-guide">复制给 Agent 的接入说明</button></div>';
    h += '<form id="hgChatForm" class="hg-composer" autocomplete="off">' +
      '<label class="hg-sr-only" for="hgInput">输入你的问题</label>' +
      '<textarea id="hgInput" class="hg-input hg-chat-input" rows="2" maxlength="1500" placeholder="问一个关于这个项目的问题…（例如：需要提前准备什么？）"' + (st.sending ? " disabled" : "") + ">" + esc(st.inputDraft) + "</textarea>" +
      '<div class="hg-composer-foot"><span class="hg-count" id="hgCount">' + esc(st.inputDraft.length) + '/1500</span><button type="submit" class="hg-btn hg-btn-primary" id="hgSendBtn"' + (st.sending ? " disabled" : "") + ">" + (st.sending ? "发送中…" : "发送") + "</button></div>" +
      "</form>";
    return h;
  }
  // 尚未被作者回复的待确认问题数
  function countPending() {
    var answered = {};
    st.messages.forEach(function (m) { if (m.role === "owner" && m.replyTo != null) answered[String(m.replyTo)] = true; });
    var n = 0;
    st.messages.forEach(function (m) {
      if (m.role === "guest" && (m.pendingQuestion || m.needOwner) && !answered[String(m.id)]) n++;
    });
    return n;
  }

  function summaryBlockHTML(content) {
    if (!content) return "";
    var secs = [
      ["confirmedSteps", "已确认步骤"], ["gaps", "对方还缺什么"], ["risks", "风险提醒"],
      ["nextSteps", "下一步待办"], ["fieldExperience", "新增实操经验"],
    ];
    var h = '<div class="hg-summary-meta">' + (content.generatedBy === "model" ? "由 AI 依据本会话与公开交接资料整理" : "由规则摘录整理（AI 暂时不可用，只摘录既有内容）") +
      (content.generatedAt ? " · " + esc(fmtTime(content.generatedAt)) : "") + "</div>";
    secs.forEach(function (s) {
      var arr = Array.isArray(content[s[0]]) ? content[s[0]] : [];
      h += '<div class="hg-sum-sec"><h3>' + s[1] + '<span>' + arr.length + "</span></h3>" +
        (arr.length ? "<ul>" + arr.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>" : '<p class="hg-muted">暂无</p>') + "</div>";
    });
    return h;
  }
  function summaryTabHTML() {
    var h = '<div class="hg-notice" role="note"><span class="hg-notice-dot" aria-hidden="true"></span>总结只基于本次会话与公开交接资料整理，不代表作者对未确认问题的答复。</div>';
    h += '<section class="hg-card hg-sum-card"><div class="hg-sum-head"><h2>双方总结</h2>' +
      '<button type="button" class="hg-btn hg-btn-mini" data-act="gen-summary"' + (st.summaryBusy ? " disabled" : "") + ">" + (st.summaryBusy ? "生成中…" : (st.summary ? "重新生成" : "生成双方总结")) + "</button></div>";
    if (st.summary && st.summary.content) h += '<div class="hg-summary">' + summaryBlockHTML(st.summary.content) + '</div>';
    else h += '<p class="hg-muted">还没有总结。聊过几个问题后，点右上角「生成双方总结」，会整理出：已确认步骤、对方还缺什么、风险提醒、下一步待办、新增实操经验。</p>';
    h += "</section>";
    h += '<section class="hg-card hg-fb-card"><div class="hg-sum-head"><h2>提交实操反馈</h2><span class="hg-muted">' + (st.allowFeedbackClosed ? "作者已关闭反馈" : "作者确认后才会并入交接资料") + "</span></div>";
    if (st.allowFeedbackClosed) {
      h += '<p class="hg-muted">作者已关闭这个项目的实操反馈。</p>';
    } else {
      h += '<form id="hgFbForm" class="hg-fb-form"><label class="hg-sr-only" for="hgFbInput">实操反馈</label>' +
        '<textarea id="hgFbInput" class="hg-input" rows="3" maxlength="600" placeholder="你按资料实操后，有什么新发现、补充或踩坑经验？（最多 600 字）"></textarea>' +
        '<div class="hg-composer-foot"><span class="hg-muted">不会自动修改作者的交接包</span><button type="submit" class="hg-btn hg-btn-primary" id="hgFbBtn"' + (st.feedbackBusy ? " disabled" : "") + ">" + (st.feedbackBusy ? "提交中…" : "提交反馈") + "</button></div></form>";
    }
    if (st.feedback && st.feedback.length) {
      h += '<div class="hg-fb-list"><h3>我提交的反馈</h3>' + st.feedback.map(function (f) {
        var lab = f.status === "approved" ? "已并入交接资料 v" + (f.packageVersion || "") : f.status === "rejected" ? "未被采纳" : "待作者确认";
        return '<div class="hg-fb-item"><div class="hg-fb-item-top"><span class="hg-tag ' + (f.status === "approved" ? "hg-tag-safe" : f.status === "rejected" ? "hg-tag-no" : "hg-tag-wait") + '">' + esc(lab) + '</span><span class="hg-msg-meta">' + esc(fmtTime(f.createdAt)) + '</span></div><p>' + esc(f.content) + "</p></div>";
      }).join("") + "</div>";
    } else if (!st.allowFeedbackClosed) {
      h += '<p class="hg-muted hg-fb-tip">暂未提交反馈。提交后，作者审核通过会更新到交接资料的新版本（不会展示你的隐私信息）。</p>';
    }
    h += "</section>";
    return h;
  }

  function roomHTML() {
    var tabs = [["package", "交接资料"], ["chat", "提问交流"], ["summary", "总结与反馈"]];
    var h = '<div class="hg-room">';
    h += '<div class="hg-room-head"><div class="hg-kicker">PROJECT HANDOFF ROOM</div><h1 class="hg-proj" id="hgProjName">' + esc(st.projectName || "项目交接室") + "</h1>" +
      '<div class="hg-room-meta"><span class="hg-pill">公开交接资料 v' + esc(st.version) + '</span><span class="hg-pill hg-pill-safe">仅基于公开交接资料</span><span class="hg-meta-text">' + esc(fmtDate(st.expiresAt)) + "</span></div></div>";
    if (st.notice) h += '<div class="hg-updatebar"><span>' + esc(st.notice) + "</span></div>";
    h += '<div class="hg-tabs" role="tablist" aria-label="交接室栏目">' + tabs.map(function (t) {
      return '<button type="button" role="tab" aria-selected="' + (st.tab === t[0] ? "true" : "false") + '" class="hg-tab' + (st.tab === t[0] ? " active" : "") + '" data-act="tab" data-tab="' + t[0] + '">' + t[1] + "</button>";
    }).join("") + "</div>";
    h += '<div class="hg-panel" role="tabpanel">';
    if (st.tab === "package") h += packageHTML();
    else if (st.tab === "chat") h += chatHTML();
    else h += summaryTabHTML();
    h += "</div></div>";
    return h;
  }

  function agentGuideText() {
    var base = location.origin;
    return [
      "【ActNow 项目交接室 · 给 Agent 的接入说明】",
      "项目：" + (st.projectName || ""),
      "范围：只能依据下面接口返回的公开交接资料回答；资料里没有写、涉及隐私或超出范围的问题，请标记「需要向作者本人确认」，不要编造。",
      "",
      "1) 读取公开交接包（GET，token 与邀请码缺一不可）：",
      base + "/api/project-handoff-public?token=" + encodeURIComponent(st.token) + "&inviteCode=" + encodeURIComponent(st.inviteCode),
      "",
      "2) 提问（POST JSON；首次不传 sessionId 会自动创建会话，之后带上返回的 sessionId 继续）：",
      "POST " + base + "/api/project-handoff-chat",
      "Content-Type: application/json",
      "",
      JSON.stringify({ token: st.token, inviteCode: st.inviteCode, guestLabel: "我的 Agent", message: "需要提前准备什么？" }, null, 2),
      "",
      "返回：{ ok, sessionId, reply, needOwner, messageId, guestMessageId }。needOwner=true 表示问题已转给作者本人，不要自行猜测答案。",
      "",
      "3) 轮询作者回复 / 会话状态：",
      JSON.stringify({ token: st.token, inviteCode: st.inviteCode, sessionId: "<sessionId>", action: "poll", after: 0 }, null, 2),
      "",
      "4) 生成结构化总结：action=summary（带 sessionId）；提交实操反馈：action=feedback, content=\"…\"（作者确认后才会并入下一版交接资料）。",
      "",
      "完整文档：/docs/project-handoff-agent-api.md",
    ].join("\n");
  }

  /* ---------------- 行为 ---------------- */
  function startPolling() {
    if (st.pollTimer) return;
    st.pollTimer = setInterval(function () {
      if (st.phase !== "room" || !st.sessionId || document.hidden || st.pollBusy) return;
      pollOnce();
    }, 5000);
  }
  function stopPolling() {
    if (st.pollTimer) { clearInterval(st.pollTimer); st.pollTimer = null; }
  }
  function applyPoll(d) {
    var changed = false;
    if (Array.isArray(d.messages) && d.messages.length) {
      d.messages.forEach(function (m) {
        if (Number(m.id) > st.lastId) {
          st.messages.push(normalizeMsg(m));
          st.lastId = Number(m.id);
          changed = true;
        }
      });
    }
    if (d.summary && d.summary.content && (!st.summary || (d.summary.createdAt || "") >= (st.summary.createdAt || ""))) {
      if (!st.summary || JSON.stringify(st.summary.content) !== JSON.stringify(d.summary.content)) { st.summary = d.summary; changed = true; }
    }
    if (Array.isArray(d.feedback)) {
      var a = JSON.stringify(st.feedback), b = JSON.stringify(d.feedback);
      if (a !== b) { st.feedback = d.feedback; changed = true; }
    }
    if (d.packageVersion && Number(d.packageVersion) !== st.version && Number(d.packageVersion) !== st.pkgUpdate) {
      st.pkgUpdate = Number(d.packageVersion); changed = true;
    }
    return changed;
  }
  function normalizeMsg(m) {
    return {
      id: m.id, role: m.role, content: m.content, createdAt: m.createdAt || null,
      needOwner: !!m.needOwner,
      pendingOwner: !!(m.pendingOwner || m.pendingOwnerReply || m.pending),
      pendingQuestion: !!m.pendingQuestion,
      replyTo: m.replyTo != null ? m.replyTo : null,
    };
  }
  function pollOnce() {
    if (!st.sessionId || st.pollBusy || st.phase !== "room") return;
    st.pollBusy = true;
    chatPost({ action: "poll", sessionId: st.sessionId, after: st.lastId }).then(function (d) {
      st.pollBusy = false;
      if (!d.ok) { handleApiFailure(d); return; }
      var changed = applyPoll(d);
      if (changed) renderRoomPreserve();
    });
  }

  function renderRoomPreserve() {
    var active = document.activeElement;
    var draftEl = $("hgInput");
    if (draftEl) st.inputDraft = draftEl.value;
    var wasFocused = active && active.id === "hgInput";
    var selStart = wasFocused ? active.selectionStart : null;
    render();
    if (wasFocused) {
      var el = $("hgInput");
      if (el) { el.focus(); try { el.setSelectionRange(selStart, selStart); } catch (e) { /* ignore */ } }
    }
  }

  function scrollChatBottom() {
    var c = $("hgChat");
    if (c) c.scrollTop = c.scrollHeight;
  }

  function enterGate() {
    var input = $("hgCode");
    var raw = input ? input.value : "";
    var code = normalizeCode(raw);
    if (code.replace(/-/g, "").length < 6) { st.gateError = "请输入完整的邀请码（例如 XXXX-XXXX）"; render(); var el = $("hgCode"); if (el) { el.value = code; el.focus(); } return; }
    st.inviteCode = code; st.gateError = ""; st.gateLoading = true;
    render();
    var el2 = $("hgCode"); if (el2) el2.value = code;
    publicGet().then(function (d) {
      st.gateLoading = false;
      if (!d.ok) {
        if (d.code === "invalid_invite" || d.code === "rate_limited") {
          st.gateError = d.error || "邀请码不正确，请核对后重试";
          render(); var i = $("hgCode"); if (i) { i.value = code; i.focus(); i.select(); }
          return;
        }
        if (d.code === "invalid_link" || d.code === "revoked" || d.code === "expired") {
          st.gateBlock = blockInfo(d.code); render(); return;
        }
        st.gateError = d.error || "网络异常，请稍后再试";
        render(); var j = $("hgCode"); if (j) j.value = code;
        return;
      }
      applyPublic(d);
      st.phase = "room"; st.tab = "package"; st.notice = "";
      saveResume();
      render();
      if (st.sessionId) { startPolling(); pollOnce(); }
    });
  }
  function applyPublic(d) {
    st.projectName = (d.project && d.project.name) || "项目交接室";
    st.pkg = d.package || { version: 0, content: {} };
    st.version = d.package ? d.package.version : 0;
    st.pkgUpdate = 0;
    st.expiresAt = d.expiresAt || null;
    st.allowFeedback = d.allowFeedback !== false;
    st.allowFeedbackClosed = d.allowFeedback === false;
  }

  function sendMessage() {
    var el = $("hgInput");
    var text = el ? String(el.value || "").replace(/^\s+|\s+$/g, "") : "";
    if (!text) { toast("先输入你的问题"); if (el) el.focus(); return; }
    if (text.length > 1500) { toast("问题太长了（最多 1500 字）"); return; }
    if (st.sending) return;
    st.inputDraft = ""; st.sending = true;
    render();
    scrollChatBottom();
    var body = { message: text };
    if (st.sessionId) body.sessionId = st.sessionId;
    chatPost(body).then(function (d) {
      st.sending = false;
      if (!d.ok) {
        st.inputDraft = text;
        if (!handleApiFailure(d)) { toast(d.error || "发送失败，请稍后重试"); render(); var e = $("hgInput"); if (e) e.focus(); }
        return;
      }
      var isNew = !st.sessionId;
      st.sessionId = d.sessionId || st.sessionId;
      saveResume();
      if (d.guestMessageId) {
        st.messages.push({ id: d.guestMessageId, role: "guest", content: text, createdAt: new Date().toISOString(), needOwner: !!d.needOwner, pendingQuestion: !!d.needOwner });
        if (Number(d.guestMessageId) > st.lastId) st.lastId = Number(d.guestMessageId);
      }
      if (d.messageId) {
        st.messages.push({ id: d.messageId, role: "owner_agent", content: d.reply, createdAt: new Date().toISOString(), pendingOwner: !!d.needOwner, pending: !!d.needOwner });
        if (Number(d.messageId) > st.lastId) st.lastId = Number(d.messageId);
        if (d.needOwner && d.messageId) {
          // 将对应的访客提问标记为待确认（服务端也会返回 pendingQuestion）
          for (var i = st.messages.length - 1; i >= 0; i--) if (st.messages[i].role === "guest" && Number(st.messages[i].id) === Number(d.guestMessageId)) { st.messages[i].pendingQuestion = true; break; }
        }
      }
      startPolling();
      render();
      scrollChatBottom();
      var inp = $("hgInput"); if (inp) inp.focus();
      if (isNew) { /* 第一次提问后会自动开始轮询作者回复 */ }
    });
  }

  function submitFeedback() {
    var el = $("hgFbInput");
    var text = el ? String(el.value || "").replace(/^\s+|\s+$/g, "") : "";
    if (!text) { toast("先写一点实操反馈"); if (el) el.focus(); return; }
    if (st.feedbackBusy) return;
    st.feedbackBusy = true; render();
    var body = { action: "feedback", content: text };
    if (st.sessionId) body.sessionId = st.sessionId;
    chatPost(body).then(function (d) {
      st.feedbackBusy = false;
      if (!d.ok) {
        if (!handleApiFailure(d)) { toast(d.error || "提交失败，请稍后重试"); render(); }
        return;
      }
      if (d.sessionId) { st.sessionId = d.sessionId; saveResume(); startPolling(); }
      if (d.feedback) {
        var exists = false;
        for (var i = 0; i < st.feedback.length; i++) if (st.feedback[i].id === d.feedback.id) exists = true;
        if (!exists) st.feedback.unshift({ id: d.feedback.id, content: d.feedback.content, status: d.feedback.status, createdAt: d.feedback.createdAt, packageVersion: null });
      }
      st.notice = "反馈已提交：作者确认后才会并入交接资料的新版本，不会自动修改作者的原始项目记录。";
      toast("反馈已提交，等待作者确认");
      render();
    });
  }

  function generateSummary() {
    if (st.summaryBusy) return;
    if (!st.sessionId) { toast("先向交接助手提一个问题，再生成总结"); st.tab = "chat"; render(); return; }
    st.summaryBusy = true; render();
    chatPost({ action: "summary", sessionId: st.sessionId }).then(function (d) {
      st.summaryBusy = false;
      if (!d.ok) {
        st.summaryBusy = false;
        if (!handleApiFailure(d)) { toast(d.error || "生成总结失败，请稍后重试"); render(); }
        return;
      }
      st.summary = d.summary || st.summary;
      toast("双方总结已生成");
      render();
    });
  }

  function refreshPackage() {
    publicGet().then(function (d) {
      if (!d.ok) { if (!handleApiFailure(d)) toast(d.error || "刷新失败"); return; }
      applyPublic(d);
      st.notice = "已刷新为最新的公开交接资料（v" + st.version + "）";
      toast("交接资料已更新");
      render();
    });
  }

  function openAgentGuide() {
    if (!modal) return;
    modal.innerHTML = '<div class="hg-modal-card" role="dialog" aria-modal="true" aria-label="给 Agent 的接入说明">' +
      '<div class="hg-modal-head"><h3>复制给 Agent 的接入说明</h3><button type="button" class="hg-modal-close" data-act="close-guide" aria-label="关闭">✕</button></div>' +
      '<p class="hg-muted">把下面这段发给你的 Agent（或粘贴到它的工具配置里）。它包含本次的 token 与邀请码，请只发给你信任的 Agent。</p>' +
      '<textarea id="hgGuideText" class="hg-input hg-guide-text" readonly rows="12">' + esc(agentGuideText()) + "</textarea>" +
      '<div class="hg-modal-foot"><button type="button" class="hg-btn hg-btn-primary" data-act="copy-guide-text">复制全部</button></div></div>';
    modal.hidden = false;
    var ta = $("hgGuideText");
    if (ta) { ta.focus(); ta.select(); }
  }
  function closeAgentGuide() { if (modal) { modal.hidden = true; modal.innerHTML = ""; } }
  function copyText(text, okMsg) {
    function done(ok) { toast(ok ? (okMsg || "已复制") : "复制失败，请手动选中复制"); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { fallback(); });
    } else fallback();
    function fallback() {
      try {
        var ta = document.createElement("textarea");
        ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        var ok = document.execCommand("copy");
        document.body.removeChild(ta); done(ok);
      } catch (e) { done(false); }
    }
  }

  /* ---------------- 事件 ---------------- */
  app.addEventListener("click", function (ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest("[data-act]") : null;
    if (!t) return;
    var act = t.getAttribute("data-act");
    if (act === "tab") {
      var wasChat = st.tab === "chat";
      st.tab = t.getAttribute("data-tab");
      render();
      if (st.tab === "chat") { if (!wasChat) scrollChatBottom(); }
      return;
    }
    if (act === "suggest") {
      st.inputDraft = t.getAttribute("data-q") || "";
      render(); var inp = $("hgInput"); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
      return;
    }
    if (act === "poll-now") { pollOnce(); toast("已刷新"); return; }
    if (act === "gen-summary") { generateSummary(); return; }
    if (act === "refresh-pkg") { refreshPackage(); return; }
    if (act === "copy-agent-guide") { openAgentGuide(); return; }
    if (act === "close-guide") { closeAgentGuide(); return; }
    if (act === "copy-guide-text") {
      var ta = $("hgGuideText");
      if (ta) { ta.select(); copyText(ta.value, "给 Agent 的接入说明已复制"); }
      return;
    }
  });
  app.addEventListener("submit", function (ev) {
    var f = ev.target;
    if (!f || !f.id) return;
    if (f.id === "hgGateForm") { ev.preventDefault(); enterGate(); return; }
    if (f.id === "hgChatForm") { ev.preventDefault(); sendMessage(); return; }
    if (f.id === "hgFbForm") { ev.preventDefault(); submitFeedback(); return; }
  });
  app.addEventListener("input", function (ev) {
    var t = ev.target;
    if (!t) return;
    if (t.id === "hgCode") {
      var pos = t.selectionStart, before = t.value;
      var formatted = normalizeCode(before);
      if (formatted !== before) { t.value = formatted; try { t.setSelectionRange(formatted.length, formatted.length); } catch (e) { /* ignore */ } }
      if (st.gateError) { st.gateError = ""; var err = $("hgErr"); if (err) { err.hidden = true; err.textContent = ""; } }
    } else if (t.id === "hgInput") {
      st.inputDraft = t.value;
      var c = $("hgCount"); if (c) c.textContent = t.value.length + "/1500";
    }
  });
  app.addEventListener("keydown", function (ev) {
    var t = ev.target;
    if (!t || t.id !== "hgInput") return;
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) {
      ev.preventDefault();
      sendMessage();
    }
  });
  if (modal) {
    modal.addEventListener("click", function (ev) {
      if (ev.target === modal) closeAgentGuide();
    });
  }
  document.addEventListener("keydown", function (ev) { if (ev.key === "Escape") closeAgentGuide(); });

  /* ---------------- 启动 ---------------- */
  function boot() {
    var qs = new URLSearchParams(location.search);
    st.token = String(qs.get("t") || "").trim();
    if (!st.token) { st.phase = "blocked"; st.block = blockInfo("invalid_link"); render(); return; }
    var saved = loadResume();
    if (saved && saved.inviteCode) {
      st.inviteCode = String(saved.inviteCode).toUpperCase();
      st.sessionId = saved.sessionId || "";
      st.phase = "gate"; st.gateLoading = true; render();
      publicGet().then(function (d) {
        st.gateLoading = false;
        if (d.ok) {
          applyPublic(d); st.phase = "room"; st.tab = "package"; render();
          if (st.sessionId) { startPolling(); pollOnce(); }
        } else if (d.code === "invalid_invite") {
          st.inviteCode = ""; st.sessionId = ""; st.phase = "gate"; render();
        } else if (d.code === "invalid_link" || d.code === "revoked" || d.code === "expired") {
          st.phase = "gate"; st.gateBlock = blockInfo(d.code); render();
        } else {
          st.phase = "gate"; st.gateError = d.error || "网络异常，请稍后再试"; render();
        }
      });
      return;
    }
    st.phase = "gate"; render();
  }

  // 供测试注入 / 调试使用（只读状态）
  window.ActNowHandoffGuest = { state: st, pollOnce: function () { pollOnce(); } };
  boot();
})();
