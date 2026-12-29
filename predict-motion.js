/* ActNow 预测卡隔离动效试点 JS：只监听预测页决策/数字卡。
   逐位滚动 + 弹簧入场 + 玻璃高光跟随。不改数据口径/决策/播报。 */
(function () {
  "use strict";
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var page = document.getElementById("page-predict");
  var box = document.getElementById("decisionBox");
  var main = document.getElementById("decisionMain");
  if (!page || !box) return;

  function pageVisible() { return !page.hidden && !document.hidden; }

  /* 弹簧入场：预测页变为可见时触发一次 */
  var wasVisible = false;
  function checkEnter() {
    var v = pageVisible();
    if (v && !wasVisible && !reduced) {
      box.classList.remove("pm-enter"); void box.offsetWidth;
      box.classList.add("pm-enter");
      box.classList.add("pm-sheen");
      setTimeout(function () { box.classList.remove("pm-sheen"); }, 950);
    }
    wasVisible = v;
  }
  new MutationObserver(checkEnter).observe(page, { attributes: true, attributeFilter: ["hidden"] });
  window.addEventListener("hashchange", function () { setTimeout(checkEnter, 30); });

  /* 玻璃高光跟随指针（节流，只改 CSS 变量） */
  if (!reduced) {
    var raf = 0;
    box.addEventListener("pointermove", function (e) {
      if (raf) return;
      raf = requestAnimationFrame(function () {
        raf = 0;
        var r = box.getBoundingClientRect();
        box.style.setProperty("--pm-x", ((e.clientX - r.left) / r.width * 100).toFixed(1) + "%");
        box.style.setProperty("--pm-y", ((e.clientY - r.top) / r.height * 100).toFixed(1) + "%");
      });
    }, { passive: true });
  }

  /* 决策文案变化时主标题弹簧弹出 */
  if (main && !reduced) {
    var lastMain = main.textContent;
    new MutationObserver(function () {
      if (main.textContent === lastMain) return;
      lastMain = main.textContent;
      if (!pageVisible()) return;
      main.classList.remove("pm-pop"); void main.offsetWidth;
      main.classList.add("pm-pop");
      box.classList.add("pm-sheen");
      setTimeout(function () { box.classList.remove("pm-sheen"); }, 950);
    }).observe(main, { childList: true, characterData: true, subtree: true });
  }

  if (reduced) return;

  /* NumberFlow：只滚预测四数，1.2s 限频，页面隐藏不滚 */
  var IDS = ["livePrice", "deviation", "stake", "evValue"];
  var last = {}, busy = {}, lastRoll = {}, pending = {}, observers = {};

  function render(el, text) {
    var wrap = document.createElement("span");
    wrap.className = "pm-nf";
    wrap.setAttribute("aria-label", text);
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (ch >= "0" && ch <= "9") {
        var d = document.createElement("span"); d.className = "pm-digit";
        var col = document.createElement("span"); col.className = "pm-col";
        for (var n = 0; n <= 9; n++) {
          var s = document.createElement("span"); s.textContent = String(n); col.appendChild(s);
        }
        col.style.transform = "translateY(-" + ch + "em)";
        d.appendChild(col); wrap.appendChild(d);
      } else {
        var st = document.createElement("span"); st.className = "pm-static";
        st.textContent = ch === " " ? "\u00a0" : ch; wrap.appendChild(st);
      }
    }
    if (observers[el.id]) observers[el.id].disconnect();
    el.textContent = ""; el.appendChild(wrap);
    if (observers[el.id]) observers[el.id].observe(el, { childList: true, characterData: true, subtree: true });
  }

  function handle(el) {
    var id = el.id;
    if (!pageVisible()) return;
    var now = Date.now();
    if (busy[id] || (lastRoll[id] && now - lastRoll[id] < 1200)) {
      if (!pending[id]) pending[id] = setTimeout(function () { pending[id] = null; handle(el); }, 1250);
      return;
    }
    if (el.querySelector(".pm-nf")) return; /* 自身渲染不回触发，app.js 写入会替换子节点 */
    var text = (el.textContent || "").trim();
    if (!text || text === last[id]) return;
    if (!/\d/.test(text)) { last[id] = text; return; }
    var prev = last[id];
    last[id] = text;
    lastRoll[id] = now;
    busy[id] = true;
    if (prev && /\d/.test(prev) && prev.length === text.length) {
      render(el, prev);
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          var cols = el.querySelectorAll(".pm-col"), di = 0;
          for (var i = 0; i < text.length; i++) {
            var ch = text[i];
            if (ch >= "0" && ch <= "9") {
              if (cols[di]) cols[di].style.transform = "translateY(-" + ch + "em)";
              di++;
            }
          }
          setTimeout(function () { busy[id] = false; }, 660);
        });
      });
    } else {
      render(el, text);
      busy[id] = false;
    }
  }

  IDS.forEach(function (id) {
    var el = document.getElementById(id);
    if (!el) return;
    last[id] = (el.textContent || "").trim();
    observers[id] = new MutationObserver(function () { handle(el); });
    observers[id].observe(el, { childList: true, characterData: true, subtree: true });
  });

  checkEnter();
})();
