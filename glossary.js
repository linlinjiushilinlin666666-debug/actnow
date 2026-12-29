// 百科词条：站内术语可点，点击打开抽屉，调用 /api/glossary（Keenable 搜索）显示科普摘要+来源。
(function () {
  var TERMS = ["打狗", "土狗", "Alpha", "Launchpool", "Megadrop", "HODLer", "铭文", "Agent ID", "套利", "伽马", "多空比", "资金费率", "流动性", "空投", "打新"];
  var drawer, titleEl, bodyEl;

  function ensureDrawer() {
    if (drawer) return;
    drawer = document.createElement("div");
    drawer.className = "gloss-wrap";
    drawer.hidden = true;
    drawer.innerHTML =
      '<div class="gloss-mask" data-gloss-close></div>' +
      '<div class="gloss-sheet" role="dialog" aria-modal="true" aria-label="百科词条">' +
      '<div class="gloss-head"><strong class="gloss-title"></strong>' +
      '<button class="gloss-close" type="button" data-gloss-close aria-label="关闭">×</button></div>' +
      '<div class="gloss-body"></div></div>';
    document.body.appendChild(drawer);
    titleEl = drawer.querySelector(".gloss-title");
    bodyEl = drawer.querySelector(".gloss-body");
    drawer.addEventListener("click", function (e) {
      if (e.target.hasAttribute("data-gloss-close")) drawer.hidden = true;
    });
  }

  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function openTerm(term) {
    ensureDrawer();
    drawer.hidden = false;
    titleEl.textContent = term;
    bodyEl.innerHTML = '<p class="gloss-loading">正在搜科普…</p>';
    fetch("/api/glossary?term=" + encodeURIComponent(term))
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d.ok || !d.results || !d.results.length) {
          bodyEl.innerHTML = '<p class="gloss-empty">' + esc(d.message || "科普暂不可用") + "</p>";
          return;
        }
        var first = d.results[0];
        var html = '<p class="gloss-snippet">' + esc(first.snippet) + "</p>";
        html += '<details class="gloss-more"><summary>更多来源 ⌄</summary>';
        d.results.forEach(function (x) {
          var date = x.publishedAt ? String(x.publishedAt).slice(0, 10) : "";
          html += '<div class="gloss-src"><a href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer">' +
            esc(x.title) + "</a>" + (date ? '<span class="gloss-date">' + esc(date) + "</span>" : "") +
            '<p>' + esc(x.snippet) + "</p></div>";
        });
        html += "</details>";
        html += '<p class="gloss-foot">来源：Keenable 搜索 · 摘要为原文片段，以原文为准</p>';
        bodyEl.innerHTML = html;
      })
      .catch(function () {
        bodyEl.innerHTML = '<p class="gloss-empty">科普暂不可用</p>';
      });
  }

  // 只标术语表里的词：扫描正文文本节点，跳过链接/按钮/输入/已标记
  function markTerms(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var p = node.parentElement;
        if (!p || p.closest("a,button,input,textarea,select,script,style,.gloss-term,.gloss-wrap")) return NodeFilter.FILTER_REJECT;
        for (var i = 0; i < TERMS.length; i++) if (node.nodeValue.indexOf(TERMS[i]) >= 0) return NodeFilter.FILTER_ACCEPT;
        return NodeFilter.FILTER_REJECT;
      },
    });
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.slice(0, 300).forEach(function (node) {
      var text = node.nodeValue;
      var frag = document.createDocumentFragment();
      var rest = text;
      var changed = false;
      while (rest) {
        var best = null, bestIdx = -1;
        TERMS.forEach(function (t) {
          var idx = rest.indexOf(t);
          if (idx >= 0 && (bestIdx < 0 || idx < bestIdx)) { best = t; bestIdx = idx; }
        });
        if (!best) { frag.appendChild(document.createTextNode(rest)); break; }
        if (bestIdx > 0) frag.appendChild(document.createTextNode(rest.slice(0, bestIdx)));
        var span = document.createElement("span");
        span.className = "gloss-term";
        span.textContent = best;
        span.setAttribute("role", "button");
        span.setAttribute("tabindex", "0");
        span.title = "点看科普：" + best;
        (function (term) {
          span.addEventListener("click", function (e) { e.stopPropagation(); openTerm(term); });
          span.addEventListener("keydown", function (e) { if (e.key === "Enter") openTerm(term); });
        })(best);
        frag.appendChild(span);
        rest = rest.slice(bestIdx + best.length);
        changed = true;
      }
      if (changed && node.parentNode) node.parentNode.replaceChild(frag, node);
    });
  }

  function init() {
    var main = document.querySelector("main") || document.body;
    markTerms(main);
    // 板块内容动态刷新后补标（防抖）
    var timer = null;
    new MutationObserver(function () {
      clearTimeout(timer);
      timer = setTimeout(function () { markTerms(main); }, 800);
    }).observe(main, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
