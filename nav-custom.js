/* ActNow 导航自定义排序：桌面顶栏 / 手机底部 dock / 更多菜单都能拖动排序，顺序只存本机。 */
(function () {
  "use strict";

  var KEY = "actnow-nav-order-v1";
  var DEFAULT_ORDER = ["home", "radar", "predict", "deals", "projects", "automation", "tutorials", "models", "longshort"];
  var nav = document.getElementById("nav");
  var dock = document.querySelector(".dock");
  var sheetWrap = document.getElementById("moreSheet");
  var sheet = sheetWrap ? sheetWrap.querySelector(".sheet") : null;
  var groups = [];

  function routeOf(el) {
    return el.dataset.route || (el.getAttribute("href") || "").replace(/^#/, "");
  }

  function registerGroup(root, selector, axis, handleOnly) {
    if (!root) return null;
    var getItems = function () {
      return Array.prototype.slice.call(root.querySelectorAll(selector)).filter(function (el) {
        return root.contains(el);
      });
    };
    var group = {
      root: root,
      selector: selector,
      axis: axis,
      handleOnly: handleOnly,
      getItems: getItems,
      getRoutes: function () {
        return getItems().map(routeOf).filter(Boolean);
      }
    };
    groups.push(group);
    getItems().forEach(function (el) {
      el.setAttribute("draggable", "false");
    });
    return group;
  }

  registerGroup(nav, "a[data-route]", "x", false);
  registerGroup(dock, "a[data-route]", "x", false);
  registerGroup(sheet, ".sheet-row[href^='#']", "y", true);

  var knownSet = new Set(DEFAULT_ORDER);
  groups.forEach(function (group) {
    group.getRoutes().forEach(function (route) { knownSet.add(route); });
  });
  var KNOWN = Array.from(knownSet);

  function normalize(list) {
    var out = [];
    var seen = new Set();
    if (Array.isArray(list)) {
      list.forEach(function (route) {
        if (typeof route === "string" && KNOWN.indexOf(route) >= 0 && !seen.has(route)) {
          out.push(route);
          seen.add(route);
        }
      });
    }
    DEFAULT_ORDER.forEach(function (route) {
      if (!seen.has(route)) { out.push(route); seen.add(route); }
    });
    KNOWN.forEach(function (route) {
      if (!seen.has(route)) { out.push(route); seen.add(route); }
    });
    return out;
  }

  var currentOrder = (function () {
    try {
      return normalize(JSON.parse(localStorage.getItem(KEY) || "null"));
    } catch (e) {
      return normalize(null);
    }
  })();

  function saveOrder(order) {
    currentOrder = normalize(order);
    try {
      localStorage.setItem(KEY, JSON.stringify(currentOrder));
    } catch (e) {}
  }

  function sortItems(items, order) {
    var rank = new Map();
    order.forEach(function (route, index) { rank.set(route, index); });
    return items
      .map(function (el, index) {
        var route = routeOf(el);
        return { el: el, index: index, rank: rank.has(route) ? rank.get(route) : 1000000 + index };
      })
      .sort(function (a, b) { return a.rank - b.rank || a.index - b.index; })
      .map(function (item) { return item.el; });
  }

  function applyOrder(order) {
    currentOrder = normalize(order);
    groups.forEach(function (group) {
      var items = group.getItems();
      if (items.length < 2) return;
      var sorted = sortItems(items, currentOrder);
      var parent = items[0].parentNode;
      var marker = document.createComment("nav-order");
      parent.insertBefore(marker, items[0]);
      sorted.forEach(function (el) {
        parent.insertBefore(el, marker);
      });
      marker.remove();
    });
  }

  function mergeSubsetOrder(baseOrder, subsetRoutes, newRoutes) {
    var subset = new Set(subsetRoutes);
    var slots = [];
    baseOrder.forEach(function (route, index) {
      if (subset.has(route)) slots.push(index);
    });
    if (slots.length !== newRoutes.length) return baseOrder;
    var next = baseOrder.slice();
    slots.forEach(function (slot, index) {
      next[slot] = newRoutes[index];
    });
    return normalize(next);
  }

  function enhanceSheet() {
    if (!sheet) return;
    sheet.querySelectorAll(".sheet-row[href^='#']").forEach(function (row) {
      if (row.querySelector(".nav-drag-handle")) return;
      var handle = document.createElement("span");
      handle.className = "nav-drag-handle";
      handle.setAttribute("aria-hidden", "true");
      handle.textContent = "⋮⋮";
      row.insertBefore(handle, row.firstChild);
      row.setAttribute("draggable", "false");
    });
    if (sheet.querySelector(".nav-sheet-hint")) return;
    var hint = document.createElement("div");
    hint.className = "nav-sheet-hint";
    var text = document.createElement("span");
    text.textContent = "按住左侧 ⋮⋮ 拖动排序";
    var reset = document.createElement("button");
    reset.type = "button";
    reset.className = "nav-sheet-reset";
    reset.textContent = "恢复默认";
    reset.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      resetOrder();
    });
    hint.appendChild(text);
    hint.appendChild(reset);
    var firstRow = sheet.querySelector(".sheet-row");
    if (firstRow) sheet.insertBefore(hint, firstRow);
    else {
      var head = sheet.querySelector(".sheet-head");
      if (head && head.parentNode) head.parentNode.insertBefore(hint, head.nextSibling);
    }
  }

  function resetOrder() {
    try { localStorage.removeItem(KEY); } catch (e) {}
    currentOrder = normalize(null);
    applyOrder(currentOrder);
  }

  var drag = null;
  var suppressClick = false;

  function onPointerDown(group, e) {
    if (drag) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (e.isPrimary === false) return;
    var target = e.target;
    var item = target && target.closest ? target.closest(group.selector) : null;
    if (!item || !group.root.contains(item)) return;
    if (group.handleOnly && !(target.closest && target.closest(".nav-drag-handle"))) return;
    drag = {
      group: group,
      item: item,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      subsetRoutes: group.getRoutes()
    };
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    var dx = e.clientX - drag.startX;
    var dy = e.clientY - drag.startY;
    var distance = Math.sqrt(dx * dx + dy * dy);
    var threshold = drag.pointerType === "mouse" ? 5 : 8;
    if (!drag.moved) {
      if (distance < threshold) return;
      drag.moved = true;
      drag.item.classList.add("nav-dragging");
      drag.group.root.classList.add("nav-sorting");
      document.body.classList.add("nav-drag-active");
      if (navigator.vibrate) {
        try { navigator.vibrate(8); } catch (err) {}
      }
    }
    if (e.cancelable) e.preventDefault();

    var under = document.elementFromPoint(e.clientX, e.clientY);
    if (under) {
      var target = under.closest ? under.closest(drag.group.selector) : null;
      if (target && target !== drag.item && drag.group.root.contains(target)) {
        var rect = target.getBoundingClientRect();
        var before = drag.group.axis === "x"
          ? e.clientX < rect.left + rect.width / 2
          : e.clientY < rect.top + rect.height / 2;
        drag.group.root.insertBefore(drag.item, before ? target : target.nextSibling);
      }
    }

    var root = drag.group.root;
    if (drag.group.axis === "x" && root.scrollWidth > root.clientWidth + 2) {
      var rootRect = root.getBoundingClientRect();
      var edge = 34;
      if (e.clientX < rootRect.left + edge) root.scrollLeft -= 14;
      else if (e.clientX > rootRect.right - edge) root.scrollLeft += 14;
    }
  }

  function endDrag() {
    if (!drag) return;
    var current = drag;
    drag = null;
    if (!current.moved) return;
    current.item.classList.remove("nav-dragging");
    current.group.root.classList.remove("nav-sorting");
    document.body.classList.remove("nav-drag-active");
    suppressClick = true;
    setTimeout(function () { suppressClick = false; }, 450);
    var nextOrder = mergeSubsetOrder(currentOrder, current.subsetRoutes, current.group.getRoutes());
    saveOrder(nextOrder);
    applyOrder(currentOrder);
  }

  function onPointerUp(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    endDrag();
  }

  groups.forEach(function (group) {
    group.root.addEventListener("pointerdown", function (e) {
      onPointerDown(group, e);
    });
    group.root.addEventListener("dragstart", function (e) {
      e.preventDefault();
    });
  });
  window.addEventListener("pointermove", onPointerMove, { passive: false });
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);

  document.addEventListener("click", function (e) {
    var target = e.target;
    var onHandle = target && target.closest && target.closest(".nav-drag-handle");
    var item = target && target.closest && target.closest("#nav a[data-route], .dock a[data-route], #moreSheet .sheet-row[href^='#']");
    if (onHandle || (suppressClick && item)) {
      e.preventDefault();
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      if (suppressClick) suppressClick = false;
    }
  }, true);

  applyOrder(currentOrder);
  enhanceSheet();

  window.__actnowNavOrder = {
    key: KEY,
    get: function () { return currentOrder.slice(); },
    reset: resetOrder
  };
})();