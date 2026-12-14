/* MedPodo photo viewer pinch-zoom (iPad Safari) — performance version.
   rAF-batched translate3d transforms, cached Zoom button, throttled
   observer, blur/shadow disabled while gesturing (see zoom-fix.css). */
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
    var viewer = container.closest('.clinic-viewer, .activity-viewer');

    var scale = 1, tx = 0, ty = 0, zoomed = false;
    var pointers = new Map();
    var pinchDist = 0, pinchScale = 1, pinchMidX = 0, pinchMidY = 0, pinchTx = 0, pinchTy = 0;
    var panStart = null;
    var lastTap = 0, lastTapX = 0, lastTapY = 0;
    var moved = 0;
    var rafId = 0, animNext = false;

    // Cache Zoom/Fit button + rotation once; never query DOM per move.
    var btn = null;
    if (viewer) {
      var btns = viewer.querySelectorAll('header button');
      for (var i = 0; i < btns.length; i++) {
        if (/^(Zoom|Fit)$/.test(btns[i].textContent.trim())) { btn = btns[i]; break; }
      }
      // Uploaded-photos (activity) viewer ships without a Zoom button —
      // add one beside Rotate, same behaviour as the client album viewer.
      if (!btn && viewer.classList.contains('activity-viewer')) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'activity-viewer-zoom';
        btn.textContent = 'Zoom';
        btn.setAttribute('aria-label', 'Zoom photo');
        viewer.appendChild(btn);
        viewer.classList.add('medpodo-has-zoom-btn');
      }
    }
    function rot() {
      // Activity viewer puts rotate-* on the .drive-image wrapper, not the img.
      var wrap = img.closest ? img.closest('.drive-image') : null;
      var m = /rotate-(90|180|270)/.exec(img.className + ' ' + (wrap ? wrap.className : ''));
      return m ? m[1] : 0;
    }
    function syncButton() {
      var z = scale > 1;
      if (z !== zoomed) { zoomed = z; if (btn) btn.textContent = z ? 'Fit' : 'Zoom'; }
    }
    function render() {
      rafId = 0;
      if (scale <= 1) { scale = 1; tx = 0; ty = 0; }
      img.classList.toggle('medpodo-zoom-anim', animNext);
      animNext = false;
      img.style.transform =
        'translate3d(' + tx + 'px,' + ty + 'px,0) scale(' + scale + ') rotate(' + rot() + 'deg)';
      syncButton();
    }
    function apply(anim) {
      if (anim) animNext = true;
      if (!rafId) rafId = requestAnimationFrame(render);
    }
    function reset(anim) { scale = 1; tx = 0; ty = 0; apply(anim); }
    function gesturing(on) {
      if (viewer) viewer.classList.toggle('medpodo-gesturing', on);
      img.style.willChange = on ? 'transform' : '';
    }

    if (btn && !btn.dataset.medpodoZoom) {
      btn.dataset.medpodoZoom = '1';
      btn.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        if (scale > 1) reset(true);
        else { scale = 2; tx = 0; ty = 0; apply(true); }
      }, true);
    }

    container.addEventListener('pointerdown', function (e) {
      if (e.target !== img) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = 0;
      try { container.setPointerCapture(e.pointerId); } catch (err) {}
      gesturing(true);
      if (pointers.size === 2) {
        var pts = Array.from(pointers.values());
        pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        pinchScale = scale;
        pinchMidX = (pts[0].x + pts[1].x) / 2;
        pinchMidY = (pts[0].y + pts[1].y) / 2;
        pinchTx = tx; pinchTy = ty;
        panStart = null;
      } else if (pointers.size === 1 && scale > 1) {
        panStart = { x: e.clientX, y: e.clientY, tx: tx, ty: ty };
      }
      if (pointers.size > 1 || scale > 1) e.stopPropagation();
    }, true);

    container.addEventListener('pointermove', function (e) {
      var p = pointers.get(e.pointerId);
      if (!p) return;
      p.x = e.clientX; p.y = e.clientY;
      if (pointers.size === 2) {
        e.preventDefault(); e.stopPropagation();
        var pts = Array.from(pointers.values());
        scale = clamp(pinchScale *
          (Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) / pinchDist), MIN, MAX);
        tx = pinchTx + ((pts[0].x + pts[1].x) / 2 - pinchMidX);
        ty = pinchTy + ((pts[0].y + pts[1].y) / 2 - pinchMidY);
        moved = 99;
        apply(false);
      } else if (panStart && scale > 1) {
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
        gesturing(false);
        if (scale < 1.05) reset(true);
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

    ['gesturestart', 'gesturechange'].forEach(function (type) {
      container.addEventListener(type, function (e) { e.preventDefault(); }, { passive: false });
    });
    container.addEventListener('touchmove', function (e) {
      if (e.touches.length > 1 || scale > 1) { e.preventDefault(); e.stopPropagation(); }
    }, { passive: false, capture: true });

    var srcObserver = new MutationObserver(function () { reset(false); });
    srcObserver.observe(img, { attributes: true, attributeFilter: ['src'] });
    // Navigating in the activity viewer can swap the <img> node entirely
    // (preview -> original); follow the new node instead of the detached one.
    new MutationObserver(function () {
      var cur = container.querySelector('img');
      if (cur && cur !== img) {
        img = cur;
        srcObserver.disconnect();
        srcObserver.observe(img, { attributes: true, attributeFilter: ['src'] });
        reset(false);
      }
    }).observe(container, { childList: true, subtree: true });

    apply(false);
  }

  // Throttled scan: only react when a viewer node actually appears.
  var scanQueued = false;
  function scan() {
    scanQueued = false;
    document.querySelectorAll(
      '.viewer-image:not([data-medpodo-zoom]), .activity-viewer-stage:not([data-medpodo-zoom])'
    ).forEach(attach);
  }
  function queueScan() {
    if (scanQueued) return;
    scanQueued = true;
    requestAnimationFrame(scan);
  }
  new MutationObserver(function (records) {
    for (var i = 0; i < records.length; i++) {
      var added = records[i].addedNodes;
      for (var j = 0; j < added.length; j++) {
        var n = added[j];
        if (n.nodeType === 1 &&
            (n.matches('.clinic-viewer,.activity-viewer,.viewer-image,.activity-viewer-stage') ||
             n.querySelector('.viewer-image,.activity-viewer-stage') ||
             // Activity viewer loads its <img> async, after the stage exists;
             // without this the pinch handler never attaches there.
             (n.closest && n.closest('.viewer-image,.activity-viewer-stage')))) {
          queueScan();
          return;
        }
      }
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan);
  else scan();
})();
