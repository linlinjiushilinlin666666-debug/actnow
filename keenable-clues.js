// Keenable 搜索线索：羊毛页 / AI钱包打新 / 内容工厂新闻溯源，默认折叠，点开才查。
(function () {
  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function render(box, d) {
    if (!d.ok || !d.results || !d.results.length) {
      box.innerHTML = '<p class="kc-empty">' + esc(d.message || "暂未搜到线索") + "</p>";
      return;
    }
    box.innerHTML = '<p class="kc-note">' + esc(d.label) + " · " + esc(d.note || "") + "</p>" +
      d.results.map(function (x) {
        var date = x.publishedAt ? String(x.publishedAt).slice(0, 10) : "时间待核";
        return '<div class="kc-item"><a href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer">' +
          esc(x.title) + '</a><span class="kc-meta">' + esc(x.levelHint) + " · " + esc(date) +
          '</span><p>' + esc(x.snippet) + "</p></div>";
      }).join("");
  }
  function load(box, topic, q, preset) {
    box.innerHTML = '<p class="kc-empty">正在搜线索…</p>';
    var u = "/api/keenable-clues?topic=" + topic +
      (q ? "&q=" + encodeURIComponent(q) : "") +
      (preset ? "&preset=" + preset : "");
    fetch(u).then(function (r) { return r.json(); })
      .then(function (d) { render(box, d); })
      .catch(function () { box.innerHTML = '<p class="kc-empty">搜索线索暂不可用</p>'; });
  }
  function makeSection(id, title, inner) {
    var d = document.createElement("details");
    d.className = "panel fold kc-sec";
    d.id = id;
    d.innerHTML = "<summary>" + esc(title) + '</summary><div class="fold-body">' + inner +
      '<div class="kc-list"></div></div>';
    return d;
  }
  function wire(sec, topic) {
    var box = sec.querySelector(".kc-list");
    sec.querySelectorAll("[data-kc-preset]").forEach(function (b) {
      b.addEventListener("click", function () { load(box, topic, "", b.getAttribute("data-kc-preset")); });
    });
    var btn = sec.querySelector("[data-kc-go]");
    if (btn) btn.addEventListener("click", function () {
      var inp = sec.querySelector("input");
      var q = inp ? inp.value.trim() : "";
      if (topic !== "wool" && !q) { box.innerHTML = '<p class="kc-empty">先填关键词</p>'; return; }
      load(box, topic, q, "");
    });
  }
  function init() {
    // 1 羊毛页：预置查询 + 自定义
    var deals = document.getElementById("page-deals");
    if (deals && !document.getElementById("kcWool")) {
      var s1 = makeSection("kcWool", "搜索线索 · 活动发现（待核实）",
        '<p class="kc-note">Keenable 搜语雀规则/品牌官网/淘宝京东玩法，只收全程线上零成本，标「搜索线索·待核实」，以官方活动页为准。</p>' +
        '<div class="kc-row"><button type="button" class="btn btn-ghost" data-kc-preset="yuque">语雀规则</button>' +
        '<button type="button" class="btn btn-ghost" data-kc-preset="taobao">淘宝签到</button>' +
        '<button type="button" class="btn btn-ghost" data-kc-preset="jd">京东活动</button>' +
        '<button type="button" class="btn btn-ghost" data-kc-preset="brand">品牌签到</button></div>' +
        '<div class="kc-row"><input type="search" placeholder="自定义：品牌/活动名" aria-label="羊毛线索关键词">' +
        '<button type="button" class="btn wool-btn-main" data-kc-go>搜线索</button></div>');
      var anchor = deals.querySelector(".p1-clue-row");
      if (anchor && anchor.nextSibling) deals.insertBefore(s1, anchor.nextSibling);
      else deals.appendChild(s1);
      wire(s1, "wool");
    }
    // 3 内容工厂：新闻溯源入口（不动推送逻辑）
    var subApi = document.getElementById("subApi");
    if (subApi && !document.getElementById("kcNews")) {
      var s3 = makeSection("kcNews", "新闻溯源 · 查原始出处（待核实）",
        '<p class="kc-note">粘贴新闻标题，搜原始出处与发布时间，核对是否旧闻/重复；只作溯源线索，不改推送逻辑。</p>' +
        '<div class="kc-row"><input type="search" placeholder="新闻标题关键词" aria-label="新闻溯源关键词">' +
        '<button type="button" class="btn wool-btn-main" data-kc-go>溯源</button></div>');
      subApi.insertBefore(s3, subApi.firstChild);
      wire(s3, "news");
    }
    // 2 AI钱包打新：雷达内容动态渲染，观察补挂（仅 agentmint 页签激活时）
    var radarBody = document.getElementById("radarBody");
    if (radarBody) {
      var tryMount = function () {
        var tab = document.querySelector('[data-radar-tab="agentmint"].on');
        if (!tab || document.getElementById("kcLaunch")) return;
        var s2 = makeSection("kcLaunch", "搜索线索 · 打新核官方（待核实）",
          '<p class="kc-note">填项目名搜官方页/X 核实防钓鱼；域名与账号须人工核对，条件以官方为准，超底线不派。</p>' +
          '<div class="kc-row"><input type="search" placeholder="项目名，如 BIRC20 / JAGENT" aria-label="打新项目名">' +
          '<button type="button" class="btn wool-btn-main" data-kc-go>核官方</button></div>');
        radarBody.appendChild(s2);
        wire(s2, "launch");
      };
      var timer = null;
      new MutationObserver(function () {
        clearTimeout(timer);
        timer = setTimeout(tryMount, 600);
      }).observe(radarBody, { childList: true });
      document.querySelectorAll("[data-radar-tab]").forEach(function (b) {
        b.addEventListener("click", function () { setTimeout(tryMount, 800); });
      });
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
