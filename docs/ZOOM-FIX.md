# Pinch-zoom fix (Vivi / iPad)

Cause: viewport already allowed scaling (no maximum-scale/user-scalable=no).
The photo viewer is position:fixed with body overflow hidden, React swipe
touch handlers, and only a Zoom button toggling a 200% scroll-size class.
No pinch handler existed, and iPad Safari native pinch does not usefully
zoom that fixed overlay.

Fix (built-bundle-safe, no bundle edit):
- assets/zoom-fix.js — MutationObserver attaches to .viewer-image:
  pinch-to-zoom 1–5x, pan while zoomed, double-tap 2.5x/reset,
  Zoom/Fit button synced, reset on photo change, swipe-nav preserved
  when fitted (single-finger), blocked only while pinching/zoomed.
- assets/zoom-fix.css — scoped under html.medpodo-zoom-enabled (set by JS,
  so no-JS keeps old behaviour): overflow hidden + touch-action none on
  viewer, neutralises old 200% size class.
- index.html — loads both, cache-bust ?v=3.

Test: node --check, DOM-stub pinch simulation (2x, double-tap reset),
static serve 200s, auth tests still pass. Verify on a real iPad after deploy.
