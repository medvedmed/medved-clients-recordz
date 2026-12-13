/* MedPodo photo viewer pinch-zoom (iPad Safari).
   Built bundle has no pinch handler: fixed viewer + body overflow hidden +
   Zoom button toggling 200% scroll size, so native pinch does nothing useful.
   This layer adds pinch-to-zoom, pan while zoomed, double-tap toggle/reset.
   Page zoom is untouched (viewport already allows scaling). */
(function () {
  'use strict';
  var MIN = 1, MAX = 5;
  document.documentElement.classList.add('medpodo-zoom-enabled');

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function attach(container) {
    if (!container || container.dataset.medpodoZoom) return;
    var img = container.querySelector('img');
    if (!img) return;
    container.dataset.medpodoZoom = '1';

    var scale = 1, tx = 0, ty = 0;
    var pointers = new Map();
    var pinchDist = 0, pinchScale = 1, pinchMid = null, pinchTx = 0, pinchTy = 0;
    var panStart = null;
    var lastTap = 0, lastTapX = 0, lastTapY = 0;
    var moved = 0;

    function apply(anim) {
      if (scale <= 1) { scale = 1; tx = 0; ty = 0; }
      img.classList.toggle('medpodo-zoom-anim', !!anim);
      var rot = (img.className.match(/rotate-(90|180|270)/) || [])[1] || 0;
      img.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ') rotate(' + rot + 'deg)';
      syncZoomButton();
    }
    function reset(anim) { scale = 1; tx = 0; ty = 0; apply(anim); }

    function zoomButton() {
      var viewer = container.closest('.clinic-viewer, .activity-viewer');
      if (!viewer) return null;
      var btns = viewer.querySelectorAll('header button');
      for (var i = 0; i < btns.length; i++) {
        if (/^(Zoom|Fit)$/.test(btns[i].textContent.trim())) return btns[i];
      }
      return null;
    }
    function syncZoomButton() {
      var b = zoomButton();
      if (b) b.textContent = scale > 1 ? 'Fit' : 'Zoom';
    }
    // Take over the existing Zoom/Fit button so it matches pinch state.
    var btn = zoomButton();
    if (btn && !btn.dataset.medpodoZoom) {
      btn.dataset.medpodoZoom = '1';
      btn.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        if (scale > 1) reset(true);
        else { scale = 2; tx = 0; ty = 0; apply(true); }
      }, true);
    }

    function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
    function mid(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }

    container.addEventListener('pointerdown', function (e) {
      if (e.target !== img) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = 0;
      try { container.setPointerCapture(e.pointerId); } catch (err) {}
      if (pointers.size === 2) {
        var pts = Array.from(pointers.values());
        pinchDist = dist(pts[0], pts[1]) || 1;
        pinchScale = scale; pinchMid = mid(pts[0], pts[1]);
        pinchTx = tx; pinchTy = ty;
        panStart = null;
      } else if (pointers.size === 1 && scale > 1) {
        panStart = { x: e.clientX, y: e.clientY, tx: tx, ty: ty };
      }
      // Stop React swipe-nav touch handlers fighting pinch/pan.
      if (pointers.size > 1 || scale > 1) e.stopPropagation();
    }, true);

    container.addEventListener('pointermove', function (e) {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        e.preventDefault(); e.stopPropagation();
        var pts = Array.from(pointers.values());
        var m = mid(pts[0], pts[1]);
        scale = clamp(pinchScale * (dist(pts[0], pts[1]) / pinchDist), MIN, MAX);
        tx = pinchTx + (m.x - pinchMid.x);
        ty = pinchTy + (m.y - pinchMid.y);
        moved = 99;
        apply(false);
      } else if (pointers.size === 1 && panStart && scale > 1) {
        e.preventDefault(); e.stopPropagation();
        tx = panStart.tx + (e.clientX - panStart.x);
        ty = panStart.ty + (e.clientY - panStart.y);
        moved = Math.max(moved, Math.abs(e.clientX - panStart.x) + Math.abs(e.clientY - panStart.y));
        apply(false);
      }
    }, true);

    function endPointer(e) {
      var wasPinch = pointers.size > 1;
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinchDist = 0;
      if (pointers.size === 0) {
        panStart = null;
        if (scale < 1.05) reset(true);
        // Double-tap toggle (single finger, little movement, not a pinch).
        if (!wasPinch && moved < 12 && e.type === 'pointerup') {
          var now = Date.now();
          if (now - lastTap < 350 && Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 40) {
            if (scale > 1) reset(true);
            else { scale = 2.5; tx = 0; ty = 0; apply(true); }
            lastTap = 0;
          } else {
            lastTap = now; lastTapX = e.clientX; lastTapY = e.clientY;
          }
        }
      } else if (pointers.size === 1 && scale > 1) {
        var p = Array.from(pointers.values())[0];
        panStart = { x: p.x, y: p.y, tx: tx, ty: ty };
      }
    }
    container.addEventListener('pointerup', endPointer, true);
    container.addEventListener('pointercancel', endPointer, true);

    // Block Safari gesture zoom double-handling + React swipe on 2-finger touch.
    ['gesturestart', 'gesturechange'].forEach(function (type) {
      container.addEventListener(type, function (e) { e.preventDefault(); }, { passive: false });
    });
    container.addEventListener('touchmove', function (e) {
      if (e.touches.length > 1 || scale > 1) { e.preventDefault(); e.stopPropagation(); }
    }, { passive: false, capture: true });

    // Reset when photo changes (next/prev) so each photo starts fitted.
    new MutationObserver(function () { reset(false); })
      .observe(img, { attributes: true, attributeFilter: ['src'] });

    apply(false);
  }

  function scan() {
    document.querySelectorAll('.viewer-image, .activity-viewer-stage').forEach(attach);
  }
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan);
  else scan();
})();
