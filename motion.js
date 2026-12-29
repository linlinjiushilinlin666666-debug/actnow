/* ActNow 动效层 JS：NumberFlow 式逐位滚动 + 复制成功态。
   只改显示动画：监听关键数字文本变化，逐位滚动到新值；值没变不滚。
   不改数据口径、不回写业务状态；reduced-motion 时不启用滚动。 */
(function () {
  "use strict";
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* 复制成功态：按钮文案变「已复制」时加高亮回弹，恢复后移除 */
  function watchCopy() {
    document.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button,.btn");
      if (!b) return;
      var tries = 0;
      var iv = setInterval(function () {
        tries++;
        if (/已复制/.test(b.textContent || "")) {
          b.classList.add("motion-copied");
          setTimeout(function () { b.classList.remove("motion-copied"); }, 1300);
          clearInterval(iv);
        } else if (tries > 10) clearInterval(iv);
      }, 60);
    }, true);
  }
  watchCopy();
  if (reduced) return;

  /* NumberFlow：白名单关键数字（预测 + 多空），避免干扰业务读数 */
  var IDS = ["livePrice", "deviation", "stake", "evValue"]; // 只滚关键数字，倒计时/多空不滚
  var last = {};   // id -> 上次纯文本
  var busy = {}; var lastRoll = {}; var pending = {};

  function render(el, text) {
    var frag = document.createDocumentFragment();
    var wrap = document.createElement("span");
    wrap.className = "nf";
    wrap.setAttribute("aria-label", text);
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (ch >= "0" && ch <= "9") {
        var d = document.createElement("span");
        d.className = "nf-digit";
        var col = document.createElement("span");
        col.className = "nf-col";
        for (var n = 0; n <= 9; n++) {
          var s = document.createElement("span");
          s.textContent = String(n);
          col.appendChild(s);
        }
        col.style.transform = "translateY(-" + ch + "em)";
        d.appendChild(col);
        wrap.appendChild(d);
      } else {
        var st = document.createElement("span");
        st.className = "nf-static";
        st.textContent = ch === " " ? "\u00a0" : ch;
        wrap.appendChild(st);
      }
    }
    frag.appendChild(wrap);
    el.textContent = "";
    el.appendChild(frag);
  }

  function handle(el) {
    var id = el.id;
    if (document.hidden) return;
    var now = Date.now();
    if (busy[id] || (lastRoll[id] && now - lastRoll[id] < 1500)) {
      if (!pending[id]) pending[id] = setTimeout(function(){ pending[id]=null; handle(el); }, 1600);
      return;
    }
    lastRoll[id] = now;
    var text = (el.textContent || "").trim();
    if (!text || text === last[id]) return;
    if (!/\d/.test(text)) { last[id] = text; return; }  // 无数字不滚
    var prev = last[id];
    last[id] = text;
    busy[id] = true;
    if (prev && /\d/.test(prev) && prev.length === text.length) {
      /* 同长度：先按旧值渲染，下一帧滚到新值，逐位滚动 */
      render(el, prev);
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          var cols = el.querySelectorAll(".nf-col");
          var di = 0;
          for (var i = 0; i < text.length; i++) {
            var ch = text[i];
            if (ch >= "0" && ch <= "9") {
              if (cols[di]) cols[di].style.transform = "translateY(-" + ch + "em)";
              di++;
            }
          }
          setTimeout(function () { busy[id] = false; }, 380);
        });
      });
    } else {
      render(el, text);  // 首次/长度变化：直接定格，不乱滚
      busy[id] = false;
    }
  }

  function init() {
    IDS.forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      last[id] = (el.textContent || "").trim();
      new MutationObserver(function () { handle(el); })
        .observe(el, { childList: true, characterData: true, subtree: true });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
