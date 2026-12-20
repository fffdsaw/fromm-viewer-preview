/* Preview only: every tab's list drawn through HTML-in-Canvas (Chrome 157+, <canvas content="drawable">).
 *
 * On PC the list (#timeline: chat, media, photos, videos, voice, votes and the rest) moves into a box inside a
 * window-sized canvas that the browser paints itself (drawElementImage; clicks, selection and video controls
 * stay where they are drawn). Its old place keeps an empty box of the same size, so the page scrolls as before
 * (scroll position, older messages, jumps, the scroll-to-top button) and the box inside the canvas follows the
 * page scroll. The header's WebGL glass (the production engine, vendor/liquid-glass-webgl, card glass values)
 * takes its picture from that canvas instead of redrawing the page in JavaScript, and follows Settings >
 * 유리 효과 (the switch and the sliders); production's own header glass steps aside meanwhile (build script).
 * Production's other glass (buttons, menus, panels) keeps drawing itself and reads the list from the canvas.
 * Pictures and videos in the list load with CORS (the extension allows the preview's origin), because the
 * browser leaves cross-origin pictures without it out of the canvas. On only where production's WebGL glass is
 * (a graphics card, or `fromm.webglGlass.v1` 'on').
 *
 * Any change inside the list redraws the whole canvas and the header glass, so endless animations in the list
 * (production's loading shimmer on photos still loading, the list-end spinner, a playing voice message's wave)
 * run only while in the view: outside it they hold still and the canvas rests when nothing moves.
 *
 * Turn off: localStorage.setItem('fromm.previewHic','off') and reload; on again: removeItem.
 * The drops (scroll-to-top, the chat's latest-message arrow) read how light the page under them is without waiting
 * for the graphics card (FrommPreviewTone, below): their arrow follows the page while it scrolls.
 *
 * Numbers while scrolling: FrommPreviewHic.report() in the console (frame gaps, each frame's time in code,
 * layout and paint, pixel reads back from the graphics card, the drops' reads (tone*), what the slow frames spent
 * their time on, and a log of each frame over 20ms: report().slow).
 */
import { getGlassEngine, surfaceColorOf, clamp, lerp, rgbCss, DESIGN_HEIGHT } from './vendor/liquid-glass-webgl/engine.js?v=webgl6-20261215';
// Production's check: WebGL glass only on a graphics card (software WebGL takes 100ms+ a frame), or when
// `fromm.webglGlass.v1` says 'on' (tests) / 'off'.
import { webglGlassAllowed } from './js/web-webgl-glass-gate.js?v=webgl6-20261215';

const probe = document.createElement('canvas');
probe.setAttribute('content', 'drawable');
const supported = probe.content === 'drawable' && 'drawElementImage' in CanvasRenderingContext2D.prototype;
const pc = matchMedia('(min-width:701px) and (hover:hover) and (pointer:fine)');
const enabled = () => localStorage.getItem('fromm.previewHic') !== 'off';
const prefs = () => window.FrommGlassSettings?.value || null;
const opaque = matchMedia('(prefers-reduced-transparency: reduce)'), contrast = matchMedia('(forced-colors: active)');
const on = () => supported && enabled() && prefs()?.enabled !== false && pc.matches && !opaque.matches && !contrast.matches && webglGlassAllowed();

// The production header's card glass values (vendor/liquid-glass-webgl/card-glass.js).
const OPTICS = {
  bendMode: 'radial', borderColor: '#000000', borderAlpha: 0, borderWidth: 0.95, outlineColor: '#000000', outlineAlpha: 0, outlineWidth: 0.1,
  frostMix: 1, frostEdge: 1, saturation: 1.5, refraction: 1, bendDepth: 0.7, bendCurve: 12, dispersion: 0, magnify: 0, light: 0, cursorLight: false, shadow: 0,
};
const DARK = { tintColor: '#282828', tint: 0.62, borderColor: '#ffffff', borderAlpha: 0.45, outlineColor: '#000000', outlineAlpha: 0.17 };
const TINT = 0.85, BLUR = 3;

/* Settings > 유리 효과 sliders on the header glass, as production maps them for its panels (js/web-webgl-glass.js):
 * at the defaults the header is the card glass above; 굴절 and 두께 bend up to 1.5x (down to 0.3x / 0.15x), 흐림
 * adds frost, 채도 scales the 1.5x saturation, 색수차 adds a fringe, 유리 밝기 moves the tint by at most 0.15 (never past
 * 0.95: some glass stays), 광택 adds a highlight. */
function look() {
  const p = prefs(), d = window.FrommGlassSettings?.defaults || {};
  const base = { refraction: 1, bevel: 1, blur: BLUR, saturation: OPTICS.saturation, dispersion: 0, tint: 0, light: 0 };
  if (!p) return base;
  const scale = (v, def, max, low) => v <= def ? low + (1 - low) * v / def : 1 + 0.5 * (v - def) / (max - def);
  return {
    refraction: scale(p.refraction, d.refraction ?? 34, 80, 0.3),
    bevel: scale(p.thickness, d.thickness ?? 28, 60, 0.15),
    blur: BLUR + p.blur * 1.5,
    saturation: OPTICS.saturation * p.saturation / (d.saturation || 100),
    dispersion: 0.6 * p.chromatic / 100,
    tint: 0.15 * clamp((p.opacity - (d.opacity ?? 28)) / 32, -1, 1),
    light: p.specular / 30,
  };
}

const stats = { active: false, paints: 0, drawMs: 0, pictures: 0, around: 0, gaps: [], work: [], parts: { code: [], layout: [], paint: [] }, slow: [], scrolling: false, plain: 0, reads: [], long: [],
  tone: { reads: 0, results: 0, skipped: 0, waited: 0, issueMs: [], fetchMs: [], lagMs: [], lagFrames: [] } };
// Running counts for the stutter log (report().slow): what happened between one frame and the next.
const count = { paints: 0, drawMs: 0, header: 0, around: 0, copies: 0, reads: 0, readMs: 0, hits: 0, hitMs: 0, loads: 0, tones: 0, toneMs: 0 };

// Reading pixels back from the graphics card (getImageData) waits until it has drawn everything before: on
// Windows, with the canvas on, a stutter (a drop's lightness, lens-glass.js). Timed for report().
const readBack = CanvasRenderingContext2D.prototype.getImageData;
CanvasRenderingContext2D.prototype.getImageData = function (...args) {
  const t0 = performance.now();
  try { return readBack.apply(this, args); } finally {
    const ms = performance.now() - t0;
    stats.reads.push(ms);
    count.reads++; count.readMs += ms;
    if (stats.reads.length > 4000) stats.reads.splice(0, stats.reads.length - 4000);
  }
};
// Hit tests (elementsFromPoint: what lies under the header and the sidebar, production's web-glass-light.js) and
// copies of the canvas (the header glass, its rim, the drops), counted for the stutter log.
const hitTest = Document.prototype.elementsFromPoint;
Document.prototype.elementsFromPoint = function (...args) {
  const t0 = performance.now();
  try { return hitTest.apply(this, args); } finally { count.hits++; count.hitMs += performance.now() - t0; }
};
const drawPicture = CanvasRenderingContext2D.prototype.drawImage;
CanvasRenderingContext2D.prototype.drawImage = function (src, ...rest) {
  if (stage && src === stage.canvas) count.copies++;
  return drawPicture.call(this, src, ...rest);
};
// Frames over 50ms and what they spent it on (the browser's long-animation-frame entries): drawing ('render'),
// and each script as function@file and milliseconds. File names only.
const fileOf = (url) => String(url || '').split(/[?#]/)[0].split('/').pop();
try {
  if (PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')) {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        stats.long.push({
          ms: Math.round(e.duration),
          render: e.renderStart ? Math.round(e.startTime + e.duration - e.renderStart) : 0,
          js: (e.scripts || []).map((x) => `${x.sourceFunctionName || fileOf(x.invoker) || '?'}@${fileOf(x.sourceURL)} ${Math.round(x.duration)}`).join(', '),
        });
        if (stats.long.length > 300) stats.long.shift();
      }
    }).observe({ type: 'long-animation-frame' });
  }
} catch { /* not offered by this browser: report() leaves longest empty */ }

// Production's endless animations inside lists (index.html, css/conversation.css): the photo loading shimmer
// (.thumb until .media-ready), the list-end spinner, a video's loading ring, a playing voice message's wave and the
// LIVE dot.
const MOVING = '.thumb,.infinite-sentinel,.video-loading-ring,.chat-audio-waveform,.live-badge';
const style = document.createElement('style');
style.textContent = `
/* Stronger than the themes' own header colours (themes.css: :root[data-fromm-theme]:not(...) :is(.viewer-header,.topbar)). */
:root:root:root.preview-hic .viewer-header::before,:root:root:root.preview-hic .viewer-header::after{opacity:0!important}
:root:root:root.preview-hic .viewer-header{background:transparent!important;border-color:transparent!important;box-shadow:0 16.5px 36px rgba(0,0,0,.08),0 26.4px 55.9px rgba(0,0,0,.08)!important}
:root:root:root.preview-hic .viewer-header .topbar{background:transparent!important;box-shadow:none!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}
/* The page-coloured inner corners under the header (glowme.css: rounded edge where scrolled media meets the
 * pinned header) belong to the opaque header: under the glass they stay put while the page moves. Production's
 * glass header hides them the same way (themes.css: .glass-light ... ::after{display:none}). */
:root:root:root.preview-hic :is(.pc-media-row:not([hidden]),.pc-video-list .topbar)::after{display:none!important}
/* With the page-coloured band behind the header gone (above), the list showed through the gaps outside the
 * header's rounded bottom corners as square card edges. The scroll edge (themes.css: the page colour the list
 * dissolves into under the header) reaches 28px up behind the header (corner radius 24px), so those gaps take
 * the page colour; behind the glass it stays unseen, and below the header it dissolves as before. */
:root:root:root.preview-hic.glass-light.pc-layout .pc-scroll-edge:not([hidden]){height:52px;margin-bottom:-52px;translate:0 -28px;
  background:linear-gradient(var(--edge-color) 54%,color-mix(in srgb,var(--edge-color) 70%,transparent) 66%,transparent 84%);
  -webkit-mask-image:linear-gradient(#000 66%,transparent);mask-image:linear-gradient(#000 66%,transparent)}
/* The canvas stays put; the box inside it does not scroll by hand (the page does) and follows the page. */
.preview-hic-stage{position:fixed;top:0;z-index:0;display:block;margin:0;padding:0;border:0}
.preview-hic-scroll{display:block;box-sizing:border-box;overflow:hidden;overflow-anchor:none}
.preview-hic-inner{display:block;box-sizing:content-box;margin:0;border:0}
.preview-hic-place{display:block;overflow-anchor:none;pointer-events:none}
/* Endless animations in the list hold still outside the view (data-hic-seen: in the view, set below). */
.preview-hic #timeline :is(${MOVING}):not([data-hic-seen]),
.preview-hic #timeline :is(${MOVING}):not([data-hic-seen]) *,
.preview-hic #timeline :is(${MOVING}):not([data-hic-seen])::before,
.preview-hic #timeline :is(${MOVING}):not([data-hic-seen])::after{animation-play-state:paused}
`;
document.head.append(style);

/** The header's glass, drawn by the production engine from the stage canvas (no page redraw in JS). */
function mountHeaderGlass(host, source) {
  const engine = getGlassEngine();
  if (!engine) return null;
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.dataset.glassCanvas = '';
  Object.assign(canvas.style, { position: 'absolute', zIndex: '-1', maxWidth: 'none', pointerEvents: 'none', width: '0px', height: '0px' });
  host.prepend(canvas);
  // The same marks as production's header glass (card-glass.js), so the site's CSS treats this one alike.
  host.dataset.glassHost = '';
  const ctx = canvas.getContext('2d');
  let w = 0, h = 0, corner = 24, surface = [1, 1, 1], color = [1, 1, 1], border = null, borderAlpha = 1, outline = null, darkGlass = false, lastFill = '';
  const padX = 8, padTop = 10, padBottom = 10;
  // Copies the stage canvas under page rectangle (left, top, width, height) to ctx at (dx, dy) in CSS pixels.
  const copy = (target, left, top, width, height, dx, dy) => {
    const d = source.getBoundingClientRect();
    if (!d.width || !d.height) return;
    const kx = source.width / d.width, ky = source.height / d.height;
    const x0 = Math.max(left, d.left), y0 = Math.max(top, d.top), x1 = Math.min(left + width, d.right), y1 = Math.min(top + height, d.bottom);
    if (x1 <= x0 || y1 <= y0) return;
    target.drawImage(source, (x0 - d.left) * kx, (y0 - d.top) * ky, (x1 - x0) * kx, (y1 - y0) * ky, dx + x0 - left, dy + y0 - top, x1 - x0, y1 - y0);
  };
  const view = {
    canvas, ctx, dirty: true, visible: true, button: false, pull: false, grow: 1,
    step: () => false,
    lens: (refresh) => {
      if (refresh) {
        w = host.offsetWidth; h = host.offsetHeight;
        const px = parseFloat(getComputedStyle(host).borderTopLeftRadius) || 0;
        corner = px >= Math.min(w, h) / 2 - 0.5 ? null : px;
        const s = engine.resolveColor(surfaceColorOf(host.parentElement));
        surface = [s[0], s[1], s[2]];
        const lum = 0.2126 * surface[0] + 0.7152 * surface[1] + 0.0722 * surface[2];
        const custom = getComputedStyle(host).getPropertyValue('--glass-tint').trim() || (lum > 0.5 ? '' : DARK.tintColor);
        const t = custom ? engine.resolveColor(custom) : null;
        const tc = t ? [t[0], t[1], t[2]] : lum > 0.5 ? [1, 1, 1] : [0, 0, 0];
        darkGlass = 0.2126 * tc[0] + 0.7152 * tc[1] + 0.0722 * tc[2] <= 0.5;
        const tone = darkGlass ? 'dark' : 'light';
        if (host.dataset.glassTone !== tone) host.dataset.glassTone = tone;
        color = tc;
        const line = darkGlass ? { ...OPTICS, ...DARK } : OPTICS;
        const bc = line.borderColor && (line.borderAlpha ?? 0) > 0 ? engine.resolveColor(line.borderColor) : null;
        border = bc ? [bc[0], bc[1], bc[2]] : null;
        borderAlpha = bc ? clamp((line.borderAlpha ?? 0) * bc[3]) : 1;
        const oc = (line.outlineAlpha ?? 0) > 0 ? engine.resolveColor(line.outlineColor || '#000000') : null;
        outline = oc ? { color: [oc[0], oc[1], oc[2]], alpha: clamp((line.outlineAlpha ?? 0) * oc[3]) } : null;
      }
      if (w < 2 || h < 2) return null;
      const rect = host.getBoundingClientRect();
      const unit = h / DESIGN_HEIGHT;
      const bevel = lerp(DESIGN_HEIGHT * 0.42, 62, 0);
      const radius = corner === null ? 999 : corner;
      const L = look();
      const o = { ...OPTICS, refraction: L.refraction, bevel: L.bevel, saturation: L.saturation, dispersion: L.dispersion, light: L.light };
      const strength = Math.max(clamp(o.light ?? 1, 0, 3), 1e-4);
      return {
        left: -padX - host.clientLeft, top: -padTop - host.clientTop, width: w + 2 * padX, height: h + padTop + padBottom,
        unit, cx: padX + w / 2, cy: padTop + h / 2, hx: w / 2, hy: h / 2, radius, bodyX: 0,
        bevel: (corner === null ? bevel : Math.min(bevel, (radius / unit) * 1.2)) * Math.max(0.05, o.bevel ?? 1),
        band: corner === null ? undefined : bevel * 0.35 * Math.max(0.05, o.bendDepth ?? 1),
        shadow: (0.12 * 0.55 * Math.max(0, o.shadow ?? 1)) / strength,
        shadowSoftness: 34 * 0.6 * Math.max(0.05, o.shadowSoftness ?? 1),
        shadowOffset: 22 * 0.5 * Math.max(0, o.shadowOffset ?? 1),
        shadowFlush: o.shadowFlush, strength,
        tune: { rim: o.rim, rimWidth: o.rimWidth, fresnel: o.fresnel, inner: o.inner, reflection: o.reflection, caustic: o.caustic, mirror: o.mirror, bendCurve: o.bendCurve, bendDepth: o.bendDepth, saturation: o.saturation, frostEdge: o.frostEdge },
        color, border: border || undefined, borderAlpha, borderWidth: o.borderWidth,
        outline: outline ? { ...outline, width: Math.max(0, o.outlineWidth ?? 1) } : undefined,
        surface, edgeClear: 0.2, cursorLight: false, pointerLight: true,
        // The colours just outside the bar on its rim follow the list while it scrolls: retaken with every redraw
        // (the engine otherwise holds them while the page scrolls and retakes them once it stops), at a quarter of
        // the size (the rim shows them blurred), and coming in at once: a fade compares the old and new pictures,
        // which reads them back from the graphics card (what made Windows stutter).
        reflection: {
          height: h, live: true, every: 0, fade: 0, scale: 0.25,
          paint: (around, reach) => {
            stats.around++; count.around++;
            const r = host.getBoundingClientRect();
            around.fillStyle = rgbCss(surface);
            around.fillRect(-reach, -reach, w + 2 * padX + 2 * reach, h + padTop + padBottom + 2 * reach);
            copy(around, r.left - padX - reach, r.top - padTop - reach, w + 2 * padX + 2 * reach, h + padTop + padBottom + 2 * reach, -reach, -reach);
          },
        },
        refraction: {
          paint: (back) => {
            const t0 = performance.now();
            back.translate(padX, padTop);
            const fill = rgbCss(surface);
            lastFill = fill;
            back.fillStyle = fill;
            back.fillRect(-padX, -padTop, w + 2 * padX, h + padTop + padBottom);
            const r = host.getBoundingClientRect();
            copy(back, r.left - padX, r.top - padTop, w + 2 * padX, h + padTop + padBottom, -padX, -padTop);
            stats.pictures++; stats.pictureMs = (stats.pictureMs || 0) + performance.now() - t0; count.header++;
            return true;
          },
          refract: 44 * Math.max(0, o.refraction), magnify: 0, dispersion: o.dispersion,
          blurCenter: 0.35, blurEdge: 2.2,
          frost: clamp((darkGlass ? DARK.tint : TINT) + L.tint, 0, 0.95), blur: L.blur, blurMix: o.frostMix,
          radial: 0.065 * Math.max(0, o.refraction),
        },
        screenX: rect.left + rect.width / 2, screenY: rect.top + rect.height / 2, scale: 1,
      };
    },
    drawn: () => { if (host.dataset.glassReady === undefined) host.dataset.glassReady = ''; },
    lost: () => { delete host.dataset.glassReady; },
  };
  const ro = new ResizeObserver(() => { view.dirty = true; engine.wake(); });
  ro.observe(host);
  const onTheme = () => { view.dirty = true; engine.wake(); };
  addEventListener('fromm-theme-change', onTheme);
  // A slider moves the glass while it is held.
  const unlook = window.FrommGlassSettings?.subscribe?.(() => { view.dirty = true; view.repaint = true; engine.wake(); });
  engine.add(view);
  return {
    view,
    redraw() { view.repaint = true; engine.wake(); },
    stop() { engine.remove(view); ro.disconnect(); removeEventListener('fromm-theme-change', onTheme); unlook?.(); canvas.remove(); delete host.dataset.glassReady; delete host.dataset.glassHost; delete host.dataset.glassTone; },
  };
}

let stage = null;

/* The page reads its height and moves its scroll right after drawing new messages (the jump to a message, the
 * latest message, older messages above): the empty box takes the list's new height first, before the
 * ResizeObserver would. A jump into view inside the list moves the page there at once. */
const heightOf = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight');
const topOf = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
const docHeight = () => heightOf.get.call(document.documentElement);
const pageBox = (el) => el === document.documentElement || el === document.body;
const pageTo = window.scrollTo.bind(window);
const fresh = () => { if (stage) stage.fit(); };
// After an instant move the list is where the page is at once (code right after reads its boxes).
const after = () => { if (stage) stage.follow(); };
Object.defineProperty(Element.prototype, 'scrollHeight', { ...heightOf, get() { if (stage && pageBox(this)) fresh(); return heightOf.get.call(this); } });
Object.defineProperty(Element.prototype, 'scrollTop', { ...topOf, set(v) { if (stage && pageBox(this)) { fresh(); topOf.set.call(this, v); after(); } else topOf.set.call(this, v); } });
for (const name of ['scrollTo', 'scroll', 'scrollBy']) {
  const move = window[name];
  window[name] = function (...args) { fresh(); const out = move.apply(this, args); after(); return out; };
}
for (const name of ['scrollIntoView', 'scrollIntoViewIfNeeded']) {
  const into = Element.prototype[name];
  if (!into) continue;
  Element.prototype[name] = function (...args) {
    const s = stage;
    if (!s || !s.scroller.contains(this)) return into.apply(this, args);
    s.fit();
    const out = into.apply(this, args);
    s.carry();
    return out;
  };
}

// A message posted from a frame's callback arrives once the frame's drawing on the main thread is done.
const drawn = new MessageChannel();
let drawnAt = 0, drawnFor = -1;
drawn.port1.onmessage = (e) => { drawnFor = e.data; drawnAt = performance.now(); if (stats.scrolling) requestAnimationFrame(lastCallback); };
// Each frame in three parts for the stutter log: from the frame's start until the page's frame callbacks are
// done ('code': input and scroll events, then the callbacks: the glass engine drawing, animations, this log),
// then style and layout ('layout': until a ResizeObserver, which runs right after layout), then the drawing
// ('paint': the canvas redraw, the browser's painting and handing the frame to the graphics card, until the
// message above). The callbacks' end is a callback asked for after the frame before was laid out, again once it
// was drawn (the message: the glass asks for its drawing in the canvas's paint event), and again after this
// frame's scroll event (a listener kept last), so it runs after the page's own: the latest one counts. One asked
// for later still (a timer between frames, in a frame without a scroll event) counts as layout.
let frame = { t: -1, end: 0, laid: 0 };
const lastCallback = (now) => { if (frame.t === now) frame.end = performance.now(); };
const laidOut = new ResizeObserver(() => {
  frame.laid = performance.now();
  if (stats.scrolling) requestAnimationFrame(lastCallback);
});
const scrolled = () => {
  if (stats.scrolling) requestAnimationFrame(lastCallback);
  // Back to the end of the window's scroll listeners.
  removeEventListener('scroll', scrolled);
  addEventListener('scroll', scrolled, { passive: true });
};
addEventListener('scroll', scrolled, { passive: true });
const keep = (list, v) => { list.push(v); if (list.length > 2000) list.splice(0, list.length - 2000); };
function frames() {
  // Frame gaps while the page scrolls (until 300ms after the last scroll event). A gap over 20ms goes into the
  // stutter log with how long the frame before it kept the main thread ('drawing': from its start until its
  // drawing was done, and that in parts: 'code', 'layout', 'paint'), the time after that until this frame
  // ('between': other work, or waiting on the graphics card), and what happened in between (canvas redraws,
  // header pictures, rim pictures, canvas copies, pixel reads, hit tests, photos loaded).
  if (stats.scrolling) return;
  stats.scrolling = true;
  let last = 0, before = { ...count }, tickAt = performance.now();
  const tick = (now) => {
    const done = frame;
    frame = { t: now, end: 0, laid: 0 };
    // A ResizeObserver tells of a box it starts to watch after the next layout: this frame's.
    if (stage) { laidOut.unobserve(stage.place); laidOut.observe(stage.place); }
    if (last) {
      // No message yet from the last frame: its work ran into this one.
      const gap = now - last, busy = drawnFor === last ? Math.min(gap, drawnAt - last) : gap;
      keep(stats.gaps, gap);
      keep(stats.work, busy);
      // The parts add up to 'drawing' (a frame that ran over: the next one's start is the time it was due).
      const cut = (t) => Math.min(t, last + busy);
      const parts = done.t === last && done.end && done.laid >= done.end
        ? { code: cut(done.end) - last, layout: cut(done.laid) - cut(done.end), paint: last + busy - cut(done.laid) } : null;
      if (parts) for (const k in parts) keep(stats.parts[k], parts[k]);
      if (gap > 20) {
        const d = {};
        for (const k in count) d[k] = Math.round((count[k] - before[k]) * 10) / 10;
        const split = {};
        for (const k of ['code', 'layout', 'paint']) split[k] = parts ? Math.round(parts[k]) : null;
        stats.slow.push({ ms: Math.round(gap), drawing: Math.round(busy), between: Math.round(gap - busy), ...split, ...d });
        if (stats.slow.length > 300) stats.slow.shift();
      }
    }
    before = { ...count };
    last = now;
    drawn.port2.postMessage(now);
    // On while the page scrolled since the last frame (however slow the frames) or in the last 300ms.
    const at = performance.now();
    if (stage && (stage.scrolledAt >= tickAt || at - stage.scrolledAt < 300)) { tickAt = at; requestAnimationFrame(tick); } else stats.scrolling = false;
  };
  requestAnimationFrame(tick);
}

/* How light the page under a drop is (the scroll-to-top button, the chat's latest-message arrow: their arrow turns
 * white over a dark page; lens-glass.js, edited by the build) while the canvas is on, read without waiting for the
 * graphics card. The drop's picture holds the list's canvas, and getImageData waits until the card has drawn it
 * (Windows: up to ~30ms a read), so the build had it read only once the page stopped: the arrow kept its colour
 * while the page scrolled. Here the picture goes to a texture of a small WebGL2 context of its own, the drop's middle
 * is read into a buffer on the card (readPixels into a pixel-pack buffer) and a fence is set; a later frame takes the
 * bytes once the card has passed the fence (getBufferSubData then copies bytes already there). The colour follows a
 * frame or two after the picture. The bytes are premultiplied (the canvas's own; lens-glass.js computes alike).
 * Without WebGL2, or once its context is lost, read() answers false and lens-glass.js reads once the page stops, as
 * before. Counted in report() (tone*) and in the stutter log (tones, toneMs). */
const tone = { gl: null, failed: false, tex: null, attached: false, pending: [], spare: [], queued: new Map(), frames: 0, polling: 0, bytes: new Uint8Array(0) };
const TONE_PENDING = 4;
function toneContext() {
  if (tone.gl || tone.failed) return tone.gl;
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const gl = c.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
    if (!gl) { tone.failed = true; return null; }
    c.addEventListener('webglcontextlost', () => { tone.failed = true; tone.gl = null; tone.pending.length = 0; tone.spare.length = 0; tone.queued.clear(); });
    tone.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tone.tex);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    // Rows top first (as getImageData), the canvas's premultiplied bytes as they are, no colour conversion.
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, gl.createFramebuffer());
    tone.gl = gl;
  } catch { tone.failed = true; }
  return tone.gl;
}
function toneIssue(source, x, y, w, h, done, key) {
  const gl = tone.gl, t0 = performance.now();
  gl.bindTexture(gl.TEXTURE_2D, tone.tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  if (!tone.attached) { gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tone.tex, 0); tone.attached = true; }
  const buf = tone.spare.pop() || gl.createBuffer();
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf);
  gl.bufferData(gl.PIXEL_PACK_BUFFER, w * h * 4, gl.STREAM_READ);
  gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  tone.pending.push({ buf, sync, w, h, done, key, at: t0, frame: tone.frames });
  const ms = performance.now() - t0;
  stats.tone.reads++; keep(stats.tone.issueMs, ms);
  count.tones++; count.toneMs += ms;
  if (!tone.polling) tone.polling = requestAnimationFrame(tonePoll);
}
// Each frame: the reads whose fence the card has passed (in order: it works through them in turn), the newest of each
// drop delivered (an older one finished in the same frame is skipped), then reads that waited for a free buffer.
function tonePoll() {
  tone.polling = 0;
  const gl = tone.gl;
  if (!gl) return;
  tone.frames++;
  const ready = [];
  while (tone.pending.length && gl.getSyncParameter(tone.pending[0].sync, gl.SYNC_STATUS) === gl.SIGNALED) ready.push(tone.pending.shift());
  const newest = new Map();
  for (const p of ready) newest.set(p.key, p);
  for (const p of ready) {
    gl.deleteSync(p.sync);
    if (newest.get(p.key) !== p) { tone.spare.push(p.buf); stats.tone.skipped++; continue; }
    // One array, reused (nothing allocated here, so no garbage collection in between).
    const n = p.w * p.h * 4;
    if (tone.bytes.length < n) tone.bytes = new Uint8Array(n);
    const t0 = performance.now();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, p.buf);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, tone.bytes, 0, n);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const data = tone.bytes.subarray(0, n);
    tone.spare.push(p.buf);
    const now = performance.now();
    stats.tone.results++; keep(stats.tone.fetchMs, now - t0); keep(stats.tone.lagMs, now - p.at); keep(stats.tone.lagFrames, tone.frames - p.frame);
    count.toneMs += now - t0;
    try { p.done(data); } catch { /* the drop's own code: its error stays its own */ }
  }
  for (const [key, args] of tone.queued) {
    if (tone.pending.length >= TONE_PENDING) break;
    tone.queued.delete(key);
    try { toneIssue(...args); } catch { /* the picture changed size or could not be read: the next retake asks again */ }
  }
  if (tone.pending.length || tone.queued.size) tone.polling = requestAnimationFrame(tonePoll);
}
window.FrommPreviewTone = {
  /** Reads the rectangle (x, y, w, h: canvas pixels) of `source` and calls done(bytes: premultiplied RGBA, rows top
   * first; valid only during the call) a frame or two later; a newer read for the same `key` replaces one not yet
   * started. False without WebGL2. */
  read(source, x, y, w, h, done, key) {
    if (!toneContext()) return false;
    const sw = source.width, sh = source.height;
    if (!sw || !sh) return true;
    x = Math.min(Math.max(0, Math.round(x)), sw - 1); y = Math.min(Math.max(0, Math.round(y)), sh - 1);
    w = Math.max(1, Math.min(Math.round(w), sw - x)); h = Math.max(1, Math.min(Math.round(h), sh - y));
    if (tone.pending.length >= TONE_PENDING) {
      tone.queued.set(key, [source, x, y, w, h, done, key]); stats.tone.waited++;
      if (!tone.polling) tone.polling = requestAnimationFrame(tonePoll);
      return true;
    }
    try { toneIssue(source, x, y, w, h, done, key); return true; } catch (e) {
      // A picture that cannot be read (cross-origin): the arrow stays as it is, as production leaves it.
      if (e?.name === 'SecurityError') return true;
      tone.failed = true; tone.gl = null;
      return false;
    }
  },
  get reader() { return tone.gl ? 'webgl2' : tone.failed ? 'off' : 'unused'; },
};

const PICTURES = 'img:not([crossorigin]),video:not([crossorigin])';
function cors(root) {
  // Pictures the page made before this module ran, or without the gallery's own attribute (chat photos,
  // emoticons, vote photos, replay covers): the canvas would leave them out without CORS.
  const list = root.matches?.(PICTURES) ? [root] : [];
  if (root.querySelectorAll) list.push(...root.querySelectorAll(PICTURES));
  for (const el of list) {
    if (el.dataset.hicPlain !== undefined) continue;
    el.dataset.hicCors = '';
    el.crossOrigin = 'anonymous';
    if (el instanceof HTMLVideoElement && el.getAttribute('src')) el.load();
  }
}
function plain(e) {
  // A server that refuses CORS: load the picture as before (the canvas leaves it out; counted in report()).
  const el = e.target;
  if (!(el instanceof HTMLImageElement || el instanceof HTMLVideoElement) || el.dataset.hicCors === undefined || el.dataset.hicPlain !== undefined) return;
  el.dataset.hicPlain = '';
  el.removeAttribute('crossorigin');
  stats.plain++;
  if (el instanceof HTMLImageElement) { const src = el.getAttribute('src'); if (src) el.src = src; } else el.load();
}

function activate() {
  const tl = document.querySelector('#timeline'), header = document.querySelector('.viewer-header'), main = tl?.parentElement;
  if (!tl || !header || !main) return;
  const canvas = document.createElement('canvas');
  canvas.setAttribute('content', 'drawable');
  canvas.className = 'preview-hic-stage';
  const scroller = document.createElement('div');
  scroller.className = 'preview-hic-scroll';
  scroller.setAttribute('drawable', '');
  // The spacing lives on an inner box: the box drawn stays exactly the canvas size (it is drawn to fit).
  const inner = document.createElement('div');
  inner.className = 'preview-hic-inner';
  scroller.append(inner);
  canvas.append(scroller);
  const place = document.createElement('div');
  place.className = 'preview-hic-place';
  place.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  const s = stage = { tl, header, main, canvas, scroller, place, ctx, card: null, scrolledAt: 0, expect: 0, observers: [] };
  const root = document.documentElement;
  // The box inside the canvas shows the page as it is scrolled (it cannot be scrolled by hand: the page is).
  const follow = () => {
    if (Math.abs(scroller.scrollTop - scrollY) >= 0.5) scroller.scrollTop = scrollY;
    s.expect = scroller.scrollTop;
  };
  // The list keeps the width it has in the main column, at the height its empty box has on the page.
  const fit = () => {
    if (stage !== s) return;
    const vw = root.clientWidth, vh = root.clientHeight;
    const ms = getComputedStyle(main), ts = getComputedStyle(tl), m = main.getBoundingClientRect();
    const left = Math.max(0, Math.round(m.left + parseFloat(ms.borderLeftWidth)));
    const width = Math.max(0, vw - left);
    // A positioned canvas keeps its own size (it does not stretch between left/right, top/bottom).
    Object.assign(canvas.style, { left: left + 'px', width: width + 'px', height: vh + 'px' });
    const mt = parseFloat(ts.marginTop) || 0, mb = parseFloat(ts.marginBottom) || 0, th = tl.offsetHeight;
    Object.assign(place.style, { height: th + 'px', marginTop: mt + 'px', marginBottom: mb + 'px' });
    const top = place.getBoundingClientRect().top + scrollY;
    const pl = m.left + parseFloat(ms.borderLeftWidth) + parseFloat(ms.paddingLeft) - left;
    const column = main.clientWidth - parseFloat(ms.paddingLeft) - parseFloat(ms.paddingRight);
    Object.assign(inner.style, {
      paddingLeft: pl + 'px', paddingRight: Math.max(0, width - pl - column) + 'px',
      paddingTop: Math.max(0, top - mt) + 'px',
      // A window of slack below: the box can always reach the page's scroll position.
      paddingBottom: Math.max(0, docHeight() - (top + th + mb)) + vh + 'px',
    });
  };
  s.fit = fit;
  s.follow = follow;
  // The box moved by a jump into view: the page goes there at once (code right after reads scrollY).
  s.carry = () => {
    if (Math.abs(scroller.scrollTop - s.expect) < 1) return;
    pageTo(scrollX, scroller.scrollTop);
    follow();
  };
  main.insertBefore(place, tl);
  main.insertBefore(canvas, place);
  inner.append(tl);
  root.classList.add('preview-hic');
  cors(tl);
  const size = new ResizeObserver(([entry]) => {
    const box = entry.devicePixelContentBoxSize?.[0];
    const cw = entry.contentRect.width, ch = entry.contentRect.height;
    scroller.style.width = cw + 'px'; scroller.style.height = ch + 'px';
    canvas.width = box ? box.inlineSize : Math.round(cw * devicePixelRatio);
    canvas.height = box ? box.blockSize : Math.round(ch * devicePixelRatio);
    follow();
  });
  size.observe(canvas, { box: 'device-pixel-content-box' });
  const refit = () => { fit(); follow(); };
  const boxes = new ResizeObserver(refit);
  for (const el of [tl, header, main, document.body]) boxes.observe(el);
  addEventListener('resize', refit);
  const onScroll = () => { follow(); s.scrolledAt = performance.now(); frames(); };
  addEventListener('scroll', onScroll, { passive: true });
  // Something scrolled the box itself (a jump into view, focus, find in page): the page follows.
  scroller.addEventListener('scroll', s.carry, { passive: true });
  // An endless animation runs only while in the box's view (the CSS above holds the rest still).
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) e.target.dataset.hicSeen = '';
      else delete e.target.dataset.hicSeen;
    }
  }, { root: scroller });
  const watch = (root) => {
    if (root.matches?.(MOVING)) seen.observe(root);
    if (root.querySelectorAll) for (const el of root.querySelectorAll(MOVING)) seen.observe(el);
  };
  watch(tl);
  const pictures = new MutationObserver((records) => { for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) { cors(n); watch(n); } });
  pictures.observe(tl, { childList: true, subtree: true });
  scroller.addEventListener('error', plain, true);
  s.observers.push(() => size.disconnect(), () => boxes.disconnect(), () => pictures.disconnect(),
    () => { seen.disconnect(); for (const el of tl.querySelectorAll('[data-hic-seen]')) delete el.dataset.hicSeen; },
    () => removeEventListener('resize', refit), () => removeEventListener('scroll', onScroll));
  // Production's glass (scroll-to-top, new-message, menus, panels) retakes its picture of the page when a photo
  // under it loads or a fade ends; with the canvas on, that change shows only after the next redraw. Those
  // elements are told again right after it ('fromm-preview-painted', which the build adds to lens-glass.js and card-glass.js).
  // A photo can be drawn before its load event: then no redraw follows, and those elements are told two frames
  // later instead (the canvas already shows them). Told that early, they are told once more after the next
  // redraw: on a slow frame the redraw comes after those two frames, and a picture taken in between would
  // keep the photo's dark placeholder (the scroll-to-top drop stayed black until the next scroll).
  const shown = new Set(), early = new Set();
  let late = 0;
  const tell = (painted) => {
    const list = new Set(shown);
    if (painted) { for (const el of early) list.add(el); early.clear(); }
    else for (const el of shown) early.add(el);
    shown.clear();
    for (const el of list) if (el.isConnected) el.dispatchEvent(new Event('fromm-preview-painted'));
  };
  const settled = (e) => {
    if (!(e.target instanceof Element)) return;
    if (e.type === 'load') count.loads++;
    shown.add(e.target);
    if (!late) late = requestAnimationFrame(() => { late = requestAnimationFrame(() => { late = 0; tell(false); }); });
  };
  const settledOn = ['load', 'loadeddata', 'transitionend', 'animationend'];
  for (const type of settledOn) scroller.addEventListener(type, settled, true);
  s.observers.push(() => { cancelAnimationFrame(late); for (const type of settledOn) scroller.removeEventListener(type, settled, true); });
  // The glass also retakes its picture when the page scrolls, in the frame before the canvas redraws at the new
  // position, and photos coming back into view after a jump (맨 위로, then back down) show their dark placeholder
  // for a frame or two before they are decoded again, with no event. Every redraw up to two seconds after the list
  // moved tells the glass too (from the list's box, which lies under every glass), or a drop would keep that
  // picture until the next scroll.
  let paintedTop = scroller.scrollTop, movedAt = -1e9;
  canvas.onpaint = () => {
    const t0 = performance.now();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawElementImage(scroller, 0, 0, canvas.width, canvas.height);
    const ms = performance.now() - t0;
    stats.paints++; stats.drawMs += ms; count.paints++; count.drawMs += ms;
    s.card?.redraw();
    if (scroller.scrollTop !== paintedTop) { paintedTop = scroller.scrollTop; movedAt = t0; }
    if (t0 - movedAt < 2000) shown.add(scroller);
    tell(true);
  };
  refit();
  s.card = mountHeaderGlass(header, canvas);
  canvas.requestPaint?.();
  stats.active = true;
  // The page's IntersectionObservers measure the list's items against the box now (preview-observe.js).
  document.dispatchEvent(new Event('fromm-preview-stage'));
}

function deactivate() {
  const s = stage;
  if (!s) return;
  stage = null;
  const y = scrollY;
  s.card?.stop();
  for (const stop of s.observers) stop();
  if (s.place.isConnected) s.place.replaceWith(s.tl); else s.main.append(s.tl);
  s.canvas.remove();
  document.documentElement.classList.remove('preview-hic');
  pageTo(scrollX, y);
  stats.active = false;
  document.dispatchEvent(new Event('fromm-preview-stage'));
}

function sync() {
  const tl = document.querySelector('#timeline');
  // The page put another list in place, or took ours out: start again with what is there.
  if (stage && (tl !== stage.tl || !stage.scroller.contains(tl) || !stage.place.isConnected)) deactivate();
  const want = on() && !!tl;
  if (want && !stage) activate();
  else if (!want && stage) deactivate();
}

document.addEventListener('click', () => queueMicrotask(sync));
for (const q of [pc, opaque, contrast]) q.addEventListener('change', sync);
// Settings > 유리 효과 > 투명 유리 사용: off puts the page back as it was.
let listening = false;
const listen = () => { if (listening || !window.FrommGlassSettings?.subscribe) return; listening = true; window.FrommGlassSettings.subscribe(sync); sync(); };
listen();
if (!listening) addEventListener('load', listen, { once: true });
new MutationObserver(sync).observe(document.querySelector('main') || document.body, { childList: true });
sync();

const pct = (list, p) => { if (!list.length) return 0; const a = [...list].sort((x, y) => x - y); return +a[Math.min(a.length - 1, Math.floor(p * a.length))].toFixed(1); };
window.FrommPreviewHic = {
  supported, stats,
  get on() { return !!stage; },
  report() {
    const g = stats.gaps, r = stats.reads, t = stats.tone;
    return {
      supported, active: !!stage, tab: typeof state === 'undefined' ? '' : state.filter, plainPictures: stats.plain,
      paints: stats.paints, drawMsAvg: stats.paints ? +(stats.drawMs / stats.paints).toFixed(2) : 0,
      headerPictures: stats.pictures, headerPictureMsAvg: stats.pictures ? +((stats.pictureMs || 0) / stats.pictures).toFixed(2) : 0, headerAround: stats.around,
      frames: g.length, frameP50: pct(g, 0.5), frameP95: pct(g, 0.95), frameMax: pct(g, 1), over20ms: g.filter((x) => x > 20).length, over50ms: g.filter((x) => x > 50).length,
      drawingP50: pct(stats.work, 0.5), drawingP95: pct(stats.work, 0.95),
      codeP50: pct(stats.parts.code, 0.5), layoutP50: pct(stats.parts.layout, 0.5), paintP50: pct(stats.parts.paint, 0.5),
      codeP95: pct(stats.parts.code, 0.95), layoutP95: pct(stats.parts.layout, 0.95), paintP95: pct(stats.parts.paint, 0.95),
      slow: [...stats.slow].sort((a, b) => b.ms - a.ms).slice(0, 8),
      readbacks: r.length, readMsP50: pct(r, 0.5), readMsP95: pct(r, 0.95), readMsMax: pct(r, 1),
      longFrames: stats.long.length, longest: [...stats.long].sort((a, b) => b.ms - a.ms).slice(0, 5),
      // The drops' lightness while the canvas is on: reads started and delivered, older ones skipped, reads that
      // waited for a free buffer; main-thread time to start one and to take its bytes; how long after it started
      // (and how many frames) the arrow got its colour.
      toneReader: window.FrommPreviewTone.reader, toneReads: t.reads, toneResults: t.results, toneSkipped: t.skipped, toneWaited: t.waited,
      toneIssueMsP50: pct(t.issueMs, 0.5), toneIssueMsP95: pct(t.issueMs, 0.95), toneFetchMsP50: pct(t.fetchMs, 0.5), toneFetchMsP95: pct(t.fetchMs, 0.95), toneFetchMsMax: pct(t.fetchMs, 1),
      toneLagMsP50: pct(t.lagMs, 0.5), toneLagMsP95: pct(t.lagMs, 0.95), toneLagFramesP50: pct(t.lagFrames, 0.5), toneLagFramesMax: pct(t.lagFrames, 1),
    };
  },
  reset() { stats.paints = stats.drawMs = stats.pictures = stats.pictureMs = stats.around = 0; stats.gaps.length = 0; stats.work.length = 0; for (const k in stats.parts) stats.parts[k].length = 0; stats.slow.length = 0; stats.reads.length = 0; stats.long.length = 0;
    const t = stats.tone; t.reads = t.results = t.skipped = t.waited = 0; for (const k of ['issueMs', 'fetchMs', 'lagMs', 'lagFrames']) t[k].length = 0; },
};
