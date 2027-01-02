/* ActNow · 对外交接室（作者端面板）
 * 挂在项目记录卡片「对外交接」按钮上；只通过 /api/project-handoff 与后端交互。
 * 不直接读 Supabase，不把 service key / 分享 token 哈希写进页面；分享链接与邀请码只在发布响应里出现一次，保存在当前页面内存里。
 */
(function () {
  "use strict";

  var API = "/api/project-handoff";
  var root = null;
  var refreshTimer = null;
  var lastFocus = null;

  var state = {
    open: false,
    phase: "loading", // loading | ready | error
    error: "",
    errorCode: "",
    projectId: "",
    space: null,
    pkg: null,
    form: null,
    dirty: false,
    tab: "package",
    share: null,
    expiresIn: "7",
    allowFeedback: true,
    redactions: [],
    generating: false,
    saving: false,
    publishing: false,
    busy: "",
    sessions: null,
    activeSessionId: "",
    detail: null,
    shareNote: "",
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
  function api(action, body) {
    var headers = { "content-type": "application/json" };
    var tk = authToken();
    if (tk) headers.authorization = "Bearer " + tk;
    return fetch(API, {
      method: "POST", headers: headers, cache: "no-store",
      body: JSON.stringify(Object.assign({ action: action }, body || {})),
    }).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "服务返回异常（HTTP " + r.status + "）" }; })
        .then(function (d) { d._status = r.status; return d; });
    }, function () { return { ok: false, error: "网络异常，请检查网络后重试", _status: 0 }; });
  }
  function fmtTime(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function fmtExpiry(iso) {
    if (!iso) return "永久有效";
    return fmtTime(iso) + " 到期";
  }
  function statusLabel(s) { return s === "published" ? "已发布" : s === "revoked" ? "已撤销" : "草稿"; }
  function toast(msg) {
    if (window.__hoToast) { window.__hoToast(msg); return; }
    var el = $("hoToast");
    if (!el) {
      el = document.createElement("div"); el.id = "hoToast"; el.className = "ho-toast"; el.setAttribute("role", "status");
      (root || document.body).appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove("show"); }, 3200);
  }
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

  /* ---------------- 表单模型 ---------------- */
  function linesToText(arr) { return (Array.isArray(arr) ? arr : []).join("\n"); }
  function textToLines(t, max) {
    return String(t || "").split(/\r?\n/).map(function (s) { return s.replace(/^\s+|\s+$/g, ""); })
      .filter(Boolean).slice(0, max || 16);
  }
  function loadForm(content) {
    var c = content || {};
    state.form = {
      summary: c.summary || "",
      audience: c.audience || "",
      prepText: linesToText(c.prep),
      stepsText: linesToText(c.steps),
      pitfallsText: linesToText(c.pitfalls),
      acceptanceText: linesToText(c.acceptance),
      fieldNotesText: linesToText(c.fieldNotes),
      contact: c.contact || "",
      confirmContact: content && content.contact ? true : false,
      faq: Array.isArray(c.faq) ? c.faq.map(function (f) { return { q: f.q || "", a: f.a || "" }; }) : [],
      resources: Array.isArray(c.resources) ? c.resources.map(function (r) { return { label: r.label || "", url: r.url || "", detail: r.detail || "" }; }) : [],
    };
    state.dirty = false;
  }
  function formToContent() {
    var f = state.form || {};
    return {
      summary: f.summary || "",
      audience: f.audience || "",
      prep: textToLines(f.prepText, 16),
      steps: textToLines(f.stepsText, 16),
      pitfalls: textToLines(f.pitfallsText, 16),
      acceptance: textToLines(f.acceptanceText, 16),
      fieldNotes: textToLines(f.fieldNotesText, 30),
      contact: f.confirmContact ? (f.contact || "") : "",
      faq: (f.faq || []).filter(function (x) { return x.q.trim() || x.a.trim(); }),
      resources: (f.resources || []).filter(function (x) { return x.label.trim() || x.url.trim() || x.detail.trim(); }),
    };
  }

  /* ---------------- 流程 ---------------- */
  function open(projectId, projectName) {
    closePanel(true);
    lastFocus = document.activeElement;
    state.open = true; state.phase = "loading"; state.error = ""; state.errorCode = "";
    state.projectId = projectId || ""; state.space = null; state.pkg = null; state.form = null;
    state.dirty = false; state.tab = "package"; state.share = null; state.redactions = [];
    state.sessions = null; state.activeSessionId = ""; state.detail = null; state.busy = "";
    state.expiresIn = "7"; state.allowFeedback = true;
    ensureRoot(); root.hidden = false;
    document.body.classList.add("ho-open");
    render();
    if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }

    var syncP = (window.ActNowAuth && window.ActNowAuth.syncNow) ? window.ActNowAuth.syncNow() : Promise.resolve(true);
    syncP.then(function () {
      return api("create_draft", { projectId: projectId });
    }).then(function (d) {
      if (!state.open) return;
      if (!d.ok) {
        state.phase = "error"; state.error = d.error || "打开失败"; state.errorCode = d.code || ""; render(); return;
      }
      state.space = d.space;
      if (d.space && d.space.expiresAt) {
        var days = Math.max(0, Math.ceil((Date.parse(d.space.expiresAt) - Date.now()) / 86400000));
        state.expiresIn = days > 0 ? String(Math.min(90, days)) : "0";
      } else if (d.space) state.expiresIn = "0";
      state.allowFeedback = d.space ? d.space.allowFeedback !== false : true;
      state.phase = "ready";
      if (d.package) {
        state.pkg = d.package; loadForm(d.package.content); render();
      } else {
        loadForm({}); render();
        if (d.modelConfigured !== false) generate(true);
      }
    });
  }

  function closePanel(silent) {
    if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
    state.open = false;
    document.body.classList.remove("ho-open");
    if (root) root.hidden = true;
    if (!silent && lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch (e) { /* ignore */ } }
  }

  function applyResult(d, keepShare) {
    if (d.space) state.space = d.space;
    if (d.package) { state.pkg = d.package; loadForm(d.package.content); state.dirty = false; }
    if (!keepShare) { /* keep share card until revoke/rotate */ }
  }

  function generate(silent) {
    if (state.generating) return;
    if (!state.space) return;
    if (!silent) {
      var hasContent = state.form && (state.form.summary.trim() || state.form.stepsText.trim());
      if (hasContent && !window.confirm("AI 重新生成会按你的项目记录重写交接包草稿（已确认的实操补充会保留，手改的内容会被覆盖）。继续？")) return;
    }
    state.generating = true; state.error = ""; render();
    api("generate_package", { spaceId: state.space.id }).then(function (d) {
      state.generating = false;
      if (!state.open) return;
      if (!d.ok) {
        state.redactions = d.redactions || [];
        state.error = d.error || "AI 生成失败";
        toast(state.error);
        render(); return;
      }
      state.redactions = d.redactions || [];
      applyResult(d, true);
      toast("AI 初稿已生成，请核对内容后点「保存并确认公开」");
      render();
    });
  }

  function save(silent) {
    if (state.saving || !state.space) return Promise.resolve(false);
    var content = formToContent();
    state.saving = true; if (!silent) render();
    return api("save_package", { spaceId: state.space.id, content: content, confirmContact: !!(state.form && state.form.confirmContact) }).then(function (d) {
      state.saving = false;
      if (!d.ok) {
        if (!silent) { toast(d.error || "保存失败"); render(); }
        return false;
      }
      state.space = d.space || state.space;
      state.pkg = d.package;
      state.redactions = d.redactions || [];
      loadForm(d.package.content);
      if (!silent) {
        if (d.redacted) toast("已保存（v" + d.package.version + "）。已自动移除 " + d.redactions.reduce(function (a, r) { return a + r.count; }, 0) + " 处敏感内容");
        else toast("已保存为 v" + d.package.version + "；确认无误后可以发布");
        render();
      }
      return true;
    });
  }

  function gatherSettings() {
    var days = state.expiresIn === "never" ? 0 : parseInt(state.expiresIn, 10);
    if (!isFinite(days) || days < 0) days = 0;
    if (days > 90) days = 90;
    return { expiresInDays: days, allowFeedback: !!state.allowFeedback };
  }

  function publish(rotate) {
    if (state.publishing || !state.space) return;
    var sp = state.space;
    var msg;
    if (sp.status === "published" || rotate) {
      msg = "重置后旧的分享链接和邀请码会立即失效，需要把新的链接和邀请码重新发给对方。确定继续？";
    } else {
      msg = "发布后，任何同时拿到分享链接和邀请码的人都能查看这份公开交接包并向交接助手提问。\n\n公开内容以已保存的版本 v" + (state.pkg ? state.pkg.version : 0) + " 为准，不包含你的原始项目记录、备份码、收益、账号等私密信息。\n\n确定发布？";
    }
    if (!window.confirm(msg)) return;
    state.publishing = true; state.busy = "publish"; render();
    var chain = state.dirty ? save(true) : Promise.resolve(true);
    chain.then(function (ok) {
      if (!ok) return { ok: false, error: "保存失败，未发布" };
      return api("publish", Object.assign({ spaceId: state.space.id }, gatherSettings()));
    }).then(function (d) {
      state.publishing = false; state.busy = "";
      if (!state.open) return;
      if (!d.ok) { toast(d.error || "发布失败"); render(); return; }
      state.space = d.space || state.space;
      state.share = { shareUrl: d.shareUrl, inviteCode: d.inviteCode, expiresAt: d.expiresAt || null, version: d.version, allowFeedback: d.allowFeedback !== false };
      rememberShare(state.space, state.share);
      state.expiresIn = d.expiresAt ? String(Math.max(1, Math.min(90, Math.ceil((Date.parse(d.expiresAt) - Date.now()) / 86400000)))) : "0";
      state.allowFeedback = d.allowFeedback !== false;
      toast("已发布！分享链接和邀请码只显示这一次，请立即复制保存");
      render();
      var box = $("hoShareBox");
      if (box && box.scrollIntoView) box.scrollIntoView({ block: "nearest" });
    });
  }

  function updateSettings() {
    if (state.busy || !state.space) return;
    state.busy = "settings";
    api("update_settings", Object.assign({ spaceId: state.space.id }, gatherSettings())).then(function (d) {
      state.busy = "";
      if (!d.ok) { toast(d.error || "保存设置失败"); render(); return; }
      state.space = d.space || state.space;
      toast("发布设置已更新");
      render();
    });
  }

  function revokeShare() {
    if (state.busy || !state.space) return;
    if (!window.confirm("确定撤销这次分享？\n撤销后对方打开链接会立即看到「已撤销」，无法再查看交接包或提问；已产生的会话、总结和反馈仍保留在你的后台。")) return;
    state.busy = "revoke";
    api("revoke", { spaceId: state.space.id }).then(function (d) {
      state.busy = "";
      if (!d.ok) { toast(d.error || "撤销失败"); render(); return; }
      state.space = d.space || state.space;
      forgetShare(state.space.id);
      state.share = null;
      toast("已撤销分享，旧链接和邀请码立即失效");
      render();
    });
  }

  /* ---------------- 会话 / 反馈 ---------------- */
  function loadSessions(silent) {
    if (!state.space) return;
    if (!silent) { state.busy = "sessions"; render(); }
    api("get_sessions", { spaceId: state.space.id }).then(function (d) {
      state.busy = "";
      if (!state.open) return;
      if (!d.ok) { if (!silent) toast(d.error || "加载会话失败"); render(); return; }
      state.sessions = d;
      if (d.space) state.space = d.space;
      if (state.activeSessionId) loadDetail(true); else render();
      if (silent) render();
    });
  }
  function loadDetail(silent) {
    if (!state.space || !state.activeSessionId) return;
    if (!silent) { state.busy = "detail"; render(); }
    api("get_session", { spaceId: state.space.id, sessionId: state.activeSessionId }).then(function (d) {
      state.busy = "";
      if (!state.open) return;
      if (!d.ok) { if (!silent) toast(d.error || "加载会话失败"); render(); return; }
      state.detail = d;
      render();
    });
  }
  function openSession(sid) {
    state.activeSessionId = sid; state.detail = null;
    render(); loadDetail(false);
  }
  function replyPending(mid, sid) {
    var ta = $("ho-reply-" + mid);
    var text = ta ? String(ta.value || "").replace(/^\s+|\s+$/g, "") : "";
    if (!text) { toast("先写回复内容"); if (ta) ta.focus(); return; }
    if (state.busy) return;
    state.busy = "reply-" + mid; render();
    api("reply_pending", { spaceId: state.space.id, sessionId: sid, messageId: mid, content: text }).then(function (d) {
      state.busy = "";
      if (!d.ok) { toast(d.error || "回复失败"); render(); return; }
      toast("已回复，对方页面刷新后能看到");
      state.activeSessionId = sid;
      loadSessions(true);
    });
  }
  function genSummary() {
    if (!state.space || !state.activeSessionId || state.busy) return;
    state.busy = "summary"; render();
    api("generate_summary", { spaceId: state.space.id, sessionId: state.activeSessionId }).then(function (d) {
      state.busy = "";
      if (!d.ok) { toast(d.error || "生成总结失败"); render(); return; }
      if (!state.detail) state.detail = {};
      state.detail.summary = d.summary;
      toast("总结已生成");
      render();
    });
  }
  function decideFeedback(fid, approve) {
    if (state.busy) return;
    var note = "";
    if (approve) {
      if (!window.confirm("通过这条实操反馈？\n通过后会生成交接包的新版本，把反馈写入「实操补充」并同步给新进入的访客；不会修改你的原始项目记录。")) return;
    } else {
      note = window.prompt("驳回这条反馈（可选填理由，只有你自己能看到）：", "");
      if (note === null) return;
    }
    state.busy = "fb-" + fid; render();
    api(approve ? "approve_feedback" : "reject_feedback", { spaceId: state.space.id, feedbackId: fid, note: note || "" }).then(function (d) {
      state.busy = "";
      if (!d.ok) { toast(d.error || "操作失败"); render(); return; }
      if (approve) {
        toast("已通过并生成新版本 v" + d.version + "（原项目记录未改动）");
        if (d.space) state.space = d.space;
        if (d.package) { state.pkg = d.package; if (!state.dirty) loadForm(d.package.content); }
      } else toast("已驳回这条反馈");
      loadSessions(true);
    });
  }

  /* ---------------- 渲染 ---------------- */
  function statusChip(status) {
    return '<span class="ho-chip ho-chip-' + esc(status) + '">' + esc(statusLabel(status)) + "</span>";
  }
  function redactionsHTML(list) {
    if (!list || !list.length) return "";
    return '<div class="ho-privacy"><strong>隐私清洗报告</strong><span>以下内容已自动移除，不会进入公开交接包：</span>' +
      list.map(function (r) { return '<em>' + esc(r.category) + " ×" + esc(r.count) + "</em>"; }).join("") + "</div>";
  }
  function summaryHTML(content) {
    if (!content) return "";
    var secs = [
      ["confirmedSteps", "已确认步骤"], ["gaps", "对方还缺什么"], ["risks", "风险提醒"],
      ["nextSteps", "下一步待办"], ["fieldExperience", "新增实操经验"],
    ];
    var by = content.generatedBy === "model" ? "由模型整理" : "由规则整理（模型当时不可用）";
    var h = '<div class="ho-summary"><div class="ho-summary-meta">' + esc(by) +
      (content.messageCount != null ? " · 基于 " + esc(content.messageCount) + " 条消息" : "") +
      (content.generatedAt ? " · " + esc(fmtTime(content.generatedAt)) : "") + "</div>";
    secs.forEach(function (s) {
      var arr = Array.isArray(content[s[0]]) ? content[s[0]] : [];
      h += '<div class="ho-summary-sec"><h4>' + s[1] + '<span>' + arr.length + "</span></h4>";
      h += arr.length ? "<ul>" + arr.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>" : '<p class="ho-muted">暂无</p>';
      h += "</div>";
    });
    return h + "</div>";
  }

  function agentGuideText() {
    var share = state.share;
    if (!share) return "";
    var token = "";
    try { token = new URL(share.shareUrl).searchParams.get("t") || ""; } catch (e) { token = ""; }
    var base = location.origin;
    return [
      "【ActNow 项目交接室 · 给 Agent 的接入说明】",
      "项目：" + (state.space ? state.space.projectName : ""),
      "范围：只能基于对方公开提供的项目交接资料回答；资料里没有的、涉及隐私的，请标为「需要向作者本人确认」，不要编造。",
      "",
      "1) 读取公开交接包：",
      "GET " + base + "/api/project-handoff-public?token=" + encodeURIComponent(token) + "&inviteCode=" + encodeURIComponent(share.inviteCode),
      "",
      "2) 提问（第一次不传 sessionId 会自动创建会话，之后带上 sessionId 继续）：",
      "POST " + base + "/api/project-handoff-chat",
      "Content-Type: application/json",
      JSON.stringify({ token: token, inviteCode: share.inviteCode, guestLabel: "我的 Agent", message: "需要做哪些前置准备？" }),
      "",
      "3) 如果返回 needOwner=true，说明问题已转给作者本人，稍后用 action=poll 轮询作者回复：",
      JSON.stringify({ token: token, inviteCode: share.inviteCode, sessionId: "<上一步返回的 sessionId>", action: "poll", after: 0 }),
      "",
      "4) 生成双方总结：action=summary；提交实操反馈：action=feedback, content=\"...\"（作者确认后才会并入交接资料）。",
      "完整接口文档：/docs/project-handoff-agent-api.md",
    ].join("\n");
  }

  /* ---------------- 交给羊毛同事 Agent：接入卡（复用发布时拿到的 token + 邀请码） ---------------- */
  // 服务器只保存哈希，链接与邀请码只在发布响应里出现一次；发布成功后在作者本人浏览器里临时保存一份，
  // 供「交接发布成功」与办公室会客区生成接入提示词（不写进页面静态资源 / 控制台日志；撤销时立即清除）。
  var AGENT_SHARE_KEY = "actnow-handoff-share-v1";
  function readShareStash() {
    try { var v = JSON.parse(localStorage.getItem(AGENT_SHARE_KEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch (e) { return {}; }
  }
  function writeShareStash(map) {
    try { localStorage.setItem(AGENT_SHARE_KEY, JSON.stringify(map)); } catch (e) { /* 本地存不下时只是不显示接入卡，不影响发布 */ }
  }
  function rememberShare(space, share) {
    if (!space || !space.id || !share || !share.shareUrl || !share.inviteCode) return;
    var token = "";
    try { token = new URL(share.shareUrl, location.origin).searchParams.get("t") || ""; } catch (e) { token = ""; }
    var map = readShareStash();
    map[space.id] = {
      spaceId: space.id, projectId: space.projectId || "", projectName: space.projectName || "",
      shareUrl: share.shareUrl, token: token, inviteCode: share.inviteCode,
      version: share.version || space.currentVersion || 0, expiresAt: share.expiresAt || null,
      allowFeedback: share.allowFeedback !== false, savedAt: Date.now(),
    };
    writeShareStash(map);
  }
  function forgetShare(spaceId) {
    if (!spaceId) return;
    var map = readShareStash();
    if (map[spaceId]) { delete map[spaceId]; writeShareStash(map); }
  }
  function agentShareFromState() {
    var s = state.share, sp = state.space;
    if (!s || !sp) return null;
    var token = "";
    try { token = new URL(s.shareUrl, location.origin).searchParams.get("t") || ""; } catch (e) { token = ""; }
    return { origin: location.origin, projectName: sp.projectName || "", token: token, inviteCode: s.inviteCode, spaceId: sp.id };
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
    var share = agentShareFromState();
    if (!share) return "";
    return '<div class="ho-agent-card" id="hoAgentCard" data-agent-card="ready">' +
      '<div class="ho-agent-head"><b>交给羊毛同事 Agent</b><span>接入卡 · 只在作者本人登录态显示</span></div>' +
      '<p class="ho-agent-note">把下面这段接入提示词直接发给对方的羊毛同事 Agent：含站点地址、token、邀请码、对外 API 要点与安全边界。token 与邀请码只保存在你当前浏览器，用于生成这张接入卡，不会写进页面静态资源或日志；撤销分享后立即失效并清除。</p>' +
      '<label class="ho-lab" for="hoAgentPrompt">羊毛同事 Agent 接入提示词（可直接复制）</label>' +
      '<textarea id="hoAgentPrompt" class="ho-input ho-ta ho-agent-text" readonly rows="11">' + esc(woolAgentPrompt(share)) + "</textarea>" +
      '<label class="ho-lab" for="hoAgentCmd">参考客户端命令（scripts/handoff/wool-colleague-agent.mjs）</label>' +
      '<textarea id="hoAgentCmd" class="ho-input ho-ta ho-agent-cmd" readonly rows="2">' + esc(woolAgentCommand(share)) + "</textarea>" +
      '<div class="ho-agent-actions">' +
      '<button type="button" class="ho-btn ho-btn-main" data-ho="copy-agent-prompt">复制接入提示词</button>' +
      '<button type="button" class="ho-btn" data-ho="copy-agent-cmd">复制参考客户端命令</button>' +
      '<a class="ho-link" href="/docs/wool-colleague-agent-guide.md" target="_blank" rel="noopener noreferrer">羊毛同事 Agent 接入指南 ↗</a>' +
      "</div></div>";
  }

  function shareBoxHTML() {
    var s = state.share;
    if (!s) return "";
    return '<div class="ho-share" id="hoShareBox">' +
      '<div class="ho-share-title">已发布 · v' + esc(s.version) + ' · 链接和邀请码只显示这一次</div>' +
      '<div class="ho-share-warn">为安全起见，服务器只保存它们的哈希，关闭后无法再次查看；请现在复制保存。忘了只能点「重置链接与邀请码」。</div>' +
      '<label class="ho-lab" for="hoShareUrl">分享链接（发给对方）</label>' +
      '<div class="ho-copy-row"><input id="hoShareUrl" class="ho-input ho-mono" readonly value="' + esc(s.shareUrl) + '"><button type="button" class="ho-btn ho-btn-main" data-ho="copy-url">复制链接</button></div>' +
      '<label class="ho-lab" for="hoInviteCode">邀请码（让对方在页面里输入 / 写进 Agent 配置）</label>' +
      '<div class="ho-copy-row"><input id="hoInviteCode" class="ho-input ho-mono ho-code" readonly value="' + esc(s.inviteCode) + '"><button type="button" class="ho-btn ho-btn-main" data-ho="copy-code">复制邀请码</button></div>' +
      '<div class="ho-share-actions"><button type="button" class="ho-btn" data-ho="copy-agent">复制给 Agent 的接入说明</button>' +
      '<span class="ho-muted">' + (s.expiresAt ? esc(fmtExpiry(s.expiresAt)) : "永久有效") + " · " + (s.allowFeedback ? "允许实操反馈" : "已关闭反馈") + "</span></div>" +
      woolAgentCardHTML() +
      "</div>";
  }

  function statusCardHTML() {
    var sp = state.space;
    if (!sp) return "";
    var st = sp.status;
    var h = '<div class="ho-card ho-status-card">' +
      '<div class="ho-status-row">' + statusChip(st) +
      '<span class="ho-status-meta">当前版本 v' + esc(sp.currentVersion || 0) +
      (sp.publishedAt ? " · 发布于 " + esc(fmtTime(sp.publishedAt)) : "") +
      " · " + (st === "published" ? esc(fmtExpiry(sp.expiresAt)) : "未发布") + "</span></div>";
    var expOptions = [["1", "1 天后过期"], ["3", "3 天后过期"], ["7", "7 天后过期"], ["30", "30 天后过期"], ["90", "90 天后过期"], ["0", "永久有效"]];
    h += '<div class="ho-settings">' +
      '<label class="ho-inline">有效期 <select id="hoExpires" class="ho-input ho-select">' +
      expOptions.map(function (o) { return '<option value="' + o[0] + '"' + (String(state.expiresIn) === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") +
      "</select></label>" +
      '<label class="ho-inline ho-check"><input type="checkbox" id="hoAllowFeedback"' + (state.allowFeedback ? " checked" : "") + "> 允许游客提交实操反馈</label>";
    if (st === "published") {
      h += '<button type="button" class="ho-btn" data-ho="update-settings"' + (state.busy === "settings" ? " disabled" : "") + ">保存设置</button>" +
        '<button type="button" class="ho-btn ho-btn-danger" data-ho="revoke"' + (state.busy === "revoke" ? " disabled" : "") + ">撤销分享</button>" +
        '<button type="button" class="ho-btn" data-ho="rotate"' + (state.busy === "publish" ? " disabled" : "") + ">重置链接与邀请码</button>";
    } else {
      h += '<button type="button" class="ho-btn ho-btn-main" data-ho="publish"' + (state.busy === "publish" ? " disabled" : "") + ">" +
        (st === "revoked" ? "重新发布（生成新链接）" : "发布并生成分享链接") + "</button>";
    }
    h += "</div>";
    if (st === "published" && !state.share) {
      h += '<div class="ho-hintline">分享中。链接和邀请码只在发布时显示一次；如已遗失，点「重置链接与邀请码」生成新的（旧链接立即失效）。</div>';
    }
    if (st === "revoked") {
      h += '<div class="ho-hintline">已撤销：旧链接和邀请码已立即失效。修改交接包后可重新发布，会生成新的链接和邀请码。</div>';
    }
    return h + "</div>";
  }

  function editorHTML() {
    var f = state.form || loadForm({});
    f = state.form;
    var locked = state.space && state.space.status === "published";
    var dis = locked ? " disabled" : "";
    var h = '<div class="ho-editor">';
    if (locked) {
      h += '<div class="ho-lock">当前为「已发布」状态，为避免游客看到半成品，编辑已锁定。需要修改请先到上方撤销分享，改完再重新发布（会生成新链接）。</div>';
    }
    h += '<div class="ho-toolbar">' +
      '<button type="button" class="ho-btn ho-btn-ai" data-ho="generate"' + (state.generating || locked ? " disabled" : "") + ">" + (state.generating ? "AI 正在生成初稿…" : "AI 一键生成初稿") + "</button>" +
      '<button type="button" class="ho-btn ho-btn-main" data-ho="save"' + (state.saving || locked ? " disabled" : "") + ">" + (state.saving ? "保存中…" : "保存并确认公开内容") + "</button>" +
      '<span class="ho-dirty" id="hoDirty">' + (state.dirty ? "有未保存修改" : (state.pkg ? "已保存 v" + esc(state.pkg.version) : "尚未保存")) + "</span>" +
      "</div>" +
      '<p class="ho-editor-note">保存前请逐项确认：这份内容会原样展示给拿到链接和邀请码的人。备份码、密码、密钥、收益金额、绑定账号等会被自动移除（即使你误填）。</p>';
    h += redactionsHTML(state.redactions);
    if (state.generating) h += '<div class="ho-loading"><span class="ho-spin"></span>AI 正在阅读项目记录并起草交接包…</div>';

    h += '<div class="ho-field"><label for="ho-summary">项目简介</label><textarea id="ho-summary" class="ho-input ho-ta" rows="4" maxlength="1200" placeholder="这个项目是什么、能拿到什么、需要多长时间…（不要写收益金额）"' + dis + ">" + esc(f.summary) + "</textarea></div>";
    h += '<div class="ho-field"><label for="ho-audience">适合人群</label><textarea id="ho-audience" class="ho-input ho-ta" rows="2" maxlength="600" placeholder="谁适合照着做，需要什么基础…"' + dis + ">" + esc(f.audience) + "</textarea></div>";
    function ta(id, label, hint, value, rows, max, ph) {
      return '<div class="ho-field"><label for="' + id + '">' + label + '<em>' + hint + "</em></label>" +
        '<textarea id="' + id + '" class="ho-input ho-ta" rows="' + rows + '" maxlength="' + max + '" placeholder="' + esc(ph) + '"' + dis + ">" + esc(value) + "</textarea></div>";
    }
    h += ta("ho-prep", "前置准备", "每行一条", f.prepText, 3, 2400, "需要提前准备的账号、环境、资料…");
    h += ta("ho-steps", "操作步骤", "每行一步，按先后顺序", f.stepsText, 6, 2400, "1. 打开官网…\n2. 绑定邮箱…\n3. …");
    h += ta("ho-pitfalls", "避坑", "每行一条", f.pitfallsText, 4, 2400, "最容易踩坑的地方…");
    h += ta("ho-acceptance", "验收标准", "每行一条，能自查", f.acceptanceText, 3, 2400, "做到什么程度算完成…");

    // FAQ
    h += '<div class="ho-field"><div class="ho-field-head"><label>FAQ</label><button type="button" class="ho-mini" data-ho="add-faq"' + dis + ">+ 添加一条</button></div>";
    if (!f.faq.length) h += '<p class="ho-muted">暂无 FAQ，可点右上角添加。</p>';
    f.faq.forEach(function (x, i) {
      h += '<div class="ho-faq-row"><input class="ho-input" data-ho-field="faq-q" data-i="' + i + '" maxlength="160" placeholder="问题"' + dis + ' value="' + esc(x.q) + '">' +
        '<textarea class="ho-input ho-ta" rows="2" data-ho-field="faq-a" data-i="' + i + '" maxlength="800" placeholder="只基于公开交接资料回答"' + dis + ">" + esc(x.a) + "</textarea>" +
        '<button type="button" class="ho-mini ho-mini-del" data-ho="del-faq" data-i="' + i + '" aria-label="删除这条 FAQ"' + dis + ">删除</button></div>";
    });
    h += "</div>";

    // resources
    h += '<div class="ho-field"><div class="ho-field-head"><label>可公开资料</label><button type="button" class="ho-mini" data-ho="add-res"' + dis + ">+ 添加一条</button></div>";
    if (!f.resources.length) h += '<p class="ho-muted">暂无资料链接。只填写可以公开的官网、公告、文档。</p>';
    f.resources.forEach(function (r, i) {
      h += '<div class="ho-res-row"><input class="ho-input" data-ho-field="res-label" data-i="' + i + '" maxlength="80" placeholder="资料名称"' + dis + ' value="' + esc(r.label) + '">' +
        '<input class="ho-input" data-ho-field="res-url" data-i="' + i + '" maxlength="400" inputmode="url" placeholder="https://…（可选）"' + dis + ' value="' + esc(r.url) + '">' +
        '<input class="ho-input" data-ho-field="res-detail" data-i="' + i + '" maxlength="240" placeholder="一句说明（可选）"' + dis + ' value="' + esc(r.detail) + '">' +
        '<button type="button" class="ho-mini ho-mini-del" data-ho="del-res" data-i="' + i + '" aria-label="删除这条资料"' + dis + ">删除</button></div>";
    });
    h += "</div>";

    h += ta("ho-fieldnotes", "实操补充", "来自审核通过的访客反馈，可手动微调", f.fieldNotesText, 3, 4000, "访客确认过的实操经验…");

    h += '<div class="ho-field"><label for="ho-contact">可公开联系方式<em>选填；必须勾选确认才会公开</em></label>' +
      '<input id="ho-contact" class="ho-input" maxlength="160" placeholder="例如：公开交流群 / 公开邮箱（不填就不展示）"' + dis + ' value="' + esc(f.contact) + '">' +
      '<label class="ho-check ho-check-line"><input type="checkbox" id="ho-confirm-contact"' + (f.confirmContact ? " checked" : "") + dis + "> 我确认以上联系方式可以公开展示在对外交接包里</label></div>";
    return h + "</div>";
  }

  function sessionsHTML() {
    var s = state.sessions;
    if (!s) return '<div class="ho-loading"><span class="ho-spin"></span>加载会话…</div>';
    var h = '<div class="ho-sessions">';
    var pend = s.pendingQuestions || [];
    h += '<div class="ho-pending"><div class="ho-pending-head"><strong>待我确认的问题</strong><span>' + pend.length + " 条</span>" +
      '<button type="button" class="ho-mini" data-ho="refresh-sessions">刷新</button></div>';
    if (!pend.length) h += '<p class="ho-muted">目前没有待确认问题。交接助手只依据公开交接包回答，拿不准的会转到这里。</p>';
    pend.forEach(function (q) {
      h += '<div class="ho-pending-item"><div class="ho-q-meta">' + esc(q.guestLabel || "访客") + " · " + esc(fmtTime(q.createdAt)) + " · 会话 " + esc(String(q.sessionId).slice(0, 8)) + "</div>" +
        '<div class="ho-q-text">' + esc(q.content) + "</div>" +
        '<textarea id="ho-reply-' + esc(q.messageId) + '" class="ho-input ho-ta" rows="2" maxlength="1500" placeholder="亲自回复对方（对方刷新会话后能看到；这条回复会标明来自作者本人）"></textarea>' +
        '<div class="ho-q-actions"><button type="button" class="ho-btn ho-btn-main" data-ho="reply" data-mid="' + esc(q.messageId) + '" data-sid="' + esc(q.sessionId) + '"' + (state.busy === "reply-" + q.messageId ? " disabled" : "") + ">" + (state.busy === "reply-" + q.messageId ? "发送中…" : "回复并发送") + "</button></div></div>";
    });
    h += "</div>";

    var list = s.sessions || [];
    if (!list.length) {
      h += '<p class="ho-muted ho-empty">还没有访客会话。发布后把链接和邀请码发给朋友，或让对方 Agent 调用接口提问。</p></div>';
      return h;
    }
    h += '<div class="ho-split"><div class="ho-sess-list">';
    list.forEach(function (it) {
      h += '<button type="button" class="ho-sess-item' + (it.id === state.activeSessionId ? " active" : "") + '" data-ho="open-session" data-sid="' + esc(it.id) + '">' +
        '<span class="ho-sess-top"><b>' + esc(it.guestLabel || "访客") + "</b>" + (it.pendingCount ? '<em class="ho-badge">待确认 ' + it.pendingCount + "</em>" : "") + "</span>" +
        '<span class="ho-sess-sub">' + esc(it.messageCount) + " 条消息 · " + esc(fmtTime(it.lastActiveAt)) + (it.hasSummary ? " · 已有总结" : "") + "</span>" +
        '<span class="ho-sess-prev">' + esc(it.lastMessage ? it.lastMessage.content : "") + "</span></button>";
    });
    h += "</div><div class=\"ho-sess-detail\">";
    if (!state.activeSessionId) h += '<p class="ho-muted ho-empty">选择左侧一个会话查看完整对话、待确认问题与总结。</p>';
    else if (!state.detail) h += '<div class="ho-loading"><span class="ho-spin"></span>加载会话内容…</div>';
    else {
      var d = state.detail;
      var sess = d.session || {};
      h += '<div class="ho-detail-head"><strong>' + esc(sess.guestLabel || "访客") + "</strong><span>" + esc(fmtTime(sess.createdAt)) + " 开始 · 最近活跃 " + esc(fmtTime(sess.lastActiveAt)) + '</span><button type="button" class="ho-mini" data-ho="reload-detail">刷新</button></div>';
      h += '<div class="ho-transcript">';
      (d.messages || []).forEach(function (m) {
        var roleName = m.role === "guest" ? (sess.guestLabel || "访客") : m.role === "owner" ? "作者本人" : "交接助手";
        var cls = m.role === "guest" ? "guest" : m.role === "owner" ? "owner" : "agent";
        var badge = m.pendingQuestion ? '<span class="ho-tag ho-tag-wait">待你确认</span>' : m.pendingOwnerReply ? '<span class="ho-tag ho-tag-wait">已转待确认</span>' : m.role === "owner" ? '<span class="ho-tag ho-tag-owner">本人回复</span>' : "";
        h += '<div class="ho-msg ' + cls + '"><div class="ho-msg-meta"><b>' + esc(roleName) + "</b>" + badge + "<span>" + esc(fmtTime(m.createdAt)) + "</span></div>" +
          '<div class="ho-msg-body">' + esc(m.content) + "</div></div>";
      });
      h += "</div>";
      h += '<div class="ho-detail-summary"><div class="ho-detail-summary-head"><strong>双方总结</strong>' +
        '<button type="button" class="ho-btn" data-ho="gen-summary"' + (state.busy === "summary" ? " disabled" : "") + ">" + (state.busy === "summary" ? "生成中…" : (d.summary ? "重新生成总结" : "生成双方总结")) + "</button></div>";
      h += d.summary && d.summary.content ? summaryHTML(d.summary.content) : '<p class="ho-muted">还没有总结。点右上角按钮，会根据本会话与公开交接包整理「已确认步骤 / 缺口 / 风险 / 下一步 / 新增实操经验」。</p>';
      h += "</div>";
    }
    h += "</div></div></div>";
    return h;
  }

  function feedbackHTML() {
    var s = state.sessions;
    if (!s) return '<div class="ho-loading"><span class="ho-spin"></span>加载反馈…</div>';
    var list = s.feedback || [];
    var h = '<div class="ho-feedback"><p class="ho-editor-note">游客提交的实操反馈：未经你通过前不会改动交接包；通过后会生成新版本并写入「实操补充」，你的原始项目记录不会被修改。当前版本 v' + esc(state.space ? state.space.currentVersion : 0) + "。</p>";
    if (!list.length) { h += '<p class="ho-muted ho-empty">还没有反馈。</p></div>'; return h; }
    list.forEach(function (f) {
      var st = f.status === "approved" ? "已通过" : f.status === "rejected" ? "已驳回" : "待审核";
      h += '<div class="ho-fb-card ho-fb-' + esc(f.status) + '"><div class="ho-fb-top"><span class="ho-chip ho-chip-' + (f.status === "approved" ? "published" : f.status === "rejected" ? "revoked" : "draft") + '">' + st + "</span><span class=\"ho-muted\">" + esc(fmtTime(f.createdAt)) + (f.packageVersion ? " · 已并入 v" + esc(f.packageVersion) : "") + "</span></div>" +
        '<div class="ho-fb-body">' + esc(f.content) + "</div>" +
        (f.ownerNote ? '<div class="ho-fb-note">审核备注：' + esc(f.ownerNote) + "</div>" : "");
      if (f.status === "pending") {
        h += '<div class="ho-fb-actions"><button type="button" class="ho-btn ho-btn-main" data-ho="approve-fb" data-fid="' + esc(f.id) + '"' + (state.busy === "fb-" + f.id ? " disabled" : "") + ">通过并生成新版本</button>" +
          '<button type="button" class="ho-btn ho-btn-danger" data-ho="reject-fb" data-fid="' + esc(f.id) + '"' + (state.busy === "fb-" + f.id ? " disabled" : "") + ">驳回</button></div>";
      }
      h += "</div>";
    });
    return h + "</div>";
  }

  function bodyHTML() {
    if (state.phase === "loading") return '<div class="ho-loading"><span class="ho-spin"></span>正在打开对外交接室…</div>';
    if (state.phase === "error") {
      return '<div class="ho-error"><h3>没能打开对外交接室</h3><p>' + esc(state.error) + "</p>" +
        '<div class="ho-error-actions"><button type="button" class="ho-btn ho-btn-main" data-ho="retry">重试</button></div>' +
        '<p class="ho-muted">提示：对外交接只读取已同步到云端的项目记录，请确认已登录且项目已同步（项目记录页会自动云备份）。</p></div>';
    }
    var tab = state.tab;
    var pendN = state.sessions && state.sessions.pendingQuestions ? state.sessions.pendingQuestions.length : 0;
    var fbN = state.sessions && state.sessions.feedback ? state.sessions.feedback.filter(function (f) { return f.status === "pending"; }).length : 0;
    var h = statusCardHTML() + shareBoxHTML();
    if (state.error) h += '<div class="ho-inline-err">' + esc(state.error) + "</div>";
    h += '<div class="ho-tabs" role="tablist">' +
      '<button type="button" role="tab" class="ho-tab' + (tab === "package" ? " active" : "") + '" data-ho="tab" data-tab="package">交接包编辑</button>' +
      '<button type="button" role="tab" class="ho-tab' + (tab === "sessions" ? " active" : "") + '" data-ho="tab" data-tab="sessions">会话与待确认' + (pendN ? '<span class="ho-badge">' + pendN + "</span>" : "") + "</button>" +
      '<button type="button" role="tab" class="ho-tab' + (tab === "feedback" ? " active" : "") + '" data-ho="tab" data-tab="feedback">反馈审核' + (fbN ? '<span class="ho-badge">' + fbN + "</span>" : "") + "</button>" +
      "</div>";
    if (tab === "package") h += editorHTML();
    else if (tab === "sessions") h += sessionsHTML();
    else h += feedbackHTML();
    return h;
  }

  function ensureRoot() {
    if (root) return;
    root = document.createElement("div");
    root.id = "hoRoot";
    root.className = "ho-root";
    root.hidden = true;
    root.innerHTML = '<div class="ho-mask" data-ho="mask"></div><section class="ho-panel" role="dialog" aria-modal="true" aria-label="对外交接室">' +
      '<header class="ho-head"><div class="ho-head-text"><div class="ho-kicker">PROJECT HANDOFF · 对外交接室</div><h2 class="ho-title" id="hoTitle"></h2></div>' +
      '<button type="button" class="ho-close" data-ho="close" aria-label="关闭对外交接室">✕</button></header>' +
      '<div class="ho-body" id="hoBody"></div></section>';
    document.body.appendChild(root);
    root.addEventListener("click", onClick);
    root.addEventListener("input", onInput);
    root.addEventListener("change", onChange);
  }

  function render() {
    if (!root || !state.open) return;
    var title = $("hoTitle");
    if (title) title.textContent = (state.space && state.space.projectName) || (state.projectId ? "对外交接室" : "");
    var body = $("hoBody");
    if (body) body.innerHTML = bodyHTML();
  }

  /* ---------------- 事件 ---------------- */
  function onInput(ev) {
    var t = ev.target;
    if (!t || !state.form) return;
    var f = t.getAttribute ? t.getAttribute("data-ho-field") : null;
    var i = parseInt(t.getAttribute ? t.getAttribute("data-i") : "-1", 10);
    var id = t.id || "";
    if (!f) {
      if (id === "ho-summary") f = "summary";
      else if (id === "ho-audience") f = "audience";
      else if (id === "ho-prep") f = "prepText";
      else if (id === "ho-steps") f = "stepsText";
      else if (id === "ho-pitfalls") f = "pitfallsText";
      else if (id === "ho-acceptance") f = "acceptanceText";
      else if (id === "ho-fieldnotes") f = "fieldNotesText";
      else if (id === "ho-contact") f = "contact";
    }
    if (f === "faq-q" || f === "faq-a") { if (state.form.faq[i]) state.form.faq[i][f === "faq-q" ? "q" : "a"] = t.value; }
    else if (f === "res-label" || f === "res-url" || f === "res-detail") { if (state.form.resources[i]) state.form.resources[i][f === "res-label" ? "label" : f === "res-url" ? "url" : "detail"] = t.value; }
    else if (f && Object.prototype.hasOwnProperty.call(state.form, f)) state.form[f] = t.value;
    else return;
    state.dirty = true;
    var d = $("hoDirty"); if (d) d.textContent = "有未保存修改";
  }

  function onChange(ev) {
    var t = ev.target;
    if (!t) return;
    if (t.id === "hoExpires") { state.expiresIn = t.value; return; }
    if (t.id === "hoAllowFeedback") { state.allowFeedback = !!t.checked; return; }
    if (t.id === "ho-confirm-contact" && state.form) {
      state.form.confirmContact = !!t.checked;
      if (!t.checked && state.form.contact) {
        // 取消确认时不直接清空输入，保存时按未确认处理（contact 不公开）
      }
      state.dirty = true;
      var d = $("hoDirty"); if (d) d.textContent = "有未保存修改";
    }
  }

  function onClick(ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest("[data-ho]") : null;
    if (!t) return;
    var act = t.getAttribute("data-ho");
    if (act === "mask" || act === "close") { closePanel(false); return; }
    if (act === "retry") { if (state.projectId) open(state.projectId); return; }
    if (act === "generate") { generate(false); return; }
    if (act === "save") { save(false); return; }
    if (act === "publish") { publish(false); return; }
    if (act === "rotate") { publish(true); return; }
    if (act === "revoke") { revokeShare(); return; }
    if (act === "update-settings") { updateSettings(); return; }
    if (act === "copy-url") { if (state.share) copyText(state.share.shareUrl, "分享链接已复制"); return; }
    if (act === "copy-code") { if (state.share) copyText(state.share.inviteCode, "邀请码已复制"); return; }
    if (act === "copy-agent") { if (state.share) copyText(agentGuideText(), "已复制给 Agent 的接入说明"); return; }
    if (act === "copy-agent-prompt") {
      var sp1 = agentShareFromState();
      if (sp1) copyText(woolAgentPrompt(sp1), "已复制羊毛同事 Agent 接入提示词（含 token 与邀请码，请只发给对方 Agent）");
      return;
    }
    if (act === "copy-agent-cmd") {
      var sp2 = agentShareFromState();
      if (sp2) copyText(woolAgentCommand(sp2), "已复制参考客户端命令（含 token 与邀请码，请只发给对方 Agent）");
      return;
    }
    if (act === "tab") {
      var tab = t.getAttribute("data-tab");
      if (tab === state.tab) return;
      state.tab = tab;
      if (tab === "sessions" || tab === "feedback") { state.sessions = null; render(); loadSessions(false); if (refreshTimer) clearInterval(refreshTimer); refreshTimer = setInterval(autoRefresh, 8000); }
      else { if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; } render(); }
      return;
    }
    if (act === "refresh-sessions") { loadSessions(false); return; }
    if (act === "open-session") { openSession(t.getAttribute("data-sid")); return; }
    if (act === "reload-detail") { loadDetail(false); return; }
    if (act === "reply") { replyPending(t.getAttribute("data-mid"), t.getAttribute("data-sid")); return; }
    if (act === "gen-summary") { genSummary(); return; }
    if (act === "approve-fb") { decideFeedback(t.getAttribute("data-fid"), true); return; }
    if (act === "reject-fb") { decideFeedback(t.getAttribute("data-fid"), false); return; }
    if (act === "add-faq" && state.form) { state.form.faq.push({ q: "", a: "" }); state.dirty = true; render(); var list = root.querySelectorAll('[data-ho-field="faq-q"]'); if (list.length) list[list.length - 1].focus(); return; }
    if (act === "del-faq" && state.form) { state.form.faq.splice(parseInt(t.getAttribute("data-i"), 10), 1); state.dirty = true; render(); return; }
    if (act === "add-res" && state.form) { state.form.resources.push({ label: "", url: "", detail: "" }); state.dirty = true; render(); var rl = root.querySelectorAll('[data-ho-field="res-label"]'); if (rl.length) rl[rl.length - 1].focus(); return; }
    if (act === "del-res" && state.form) { state.form.resources.splice(parseInt(t.getAttribute("data-i"), 10), 1); state.dirty = true; render(); return; }
  }

  function autoRefresh() {
    if (!state.open || state.tab !== "sessions") return;
    if (state.busy) return;
    var ae = document.activeElement;
    if (ae && root && root.contains(ae) && /^(TEXTAREA|INPUT|SELECT)$/.test(ae.tagName)) return;
    loadSessions(true);
  }

  // 卡片按钮入口（事件委托到 document，projects.js 的列表处理器不认识 data-act="handoff" 会忽略）
  document.addEventListener("click", function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('.pj-btn[data-act="handoff"]') : null;
    if (!btn) return;
    var card = btn.closest(".pj-card");
    var pid = card ? card.getAttribute("data-id") : "";
    var nameEl = card ? card.querySelector(".pj-name") : null;
    if (pid) open(pid, nameEl ? nameEl.textContent : "");
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape" && state.open) {
      var ae = document.activeElement;
      if (ae && root && root.contains(ae) && /^(TEXTAREA|INPUT)$/.test(ae.tagName)) return;
      closePanel(false);
    }
  });

  window.ActNowHandoff = {
    open: open,
    close: closePanel,
    state: state,
    refresh: render,
    _api: api,
  };
})();
