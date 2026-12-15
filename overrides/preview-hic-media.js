/* Preview only: the media tab's header glass through HTML-in-Canvas (Chrome 157+, <canvas content="drawable">).
 *
 * On PC, in the media tab, the gallery (#timeline) moves into a scroll box inside a full-height canvas. The
 * browser paints it into that canvas itself (drawElementImage, clicks and selection stay where they are drawn),
 * and the header's WebGL glass (the production engine, vendor/liquid-glass-webgl, card glass values) takes its
 * picture from that canvas instead of redrawing the page in JavaScript. Leaving the media tab puts the gallery
 * back where it was. Photos and videos in the media tab load with CORS (the extension allows the preview's
 * origin), because the browser leaves cross-origin pictures without it out of the canvas.
 *
 * Turn off: localStorage.setItem('fromm.previewHic','off') and reload; on again: removeItem.
 * Numbers while scrolling: FrommPreviewHic.report() in the console.
 */
import { getGlassEngine, surfaceColorOf, clamp, lerp, rgbCss, DESIGN_HEIGHT } from './vendor/liquid-glass-webgl/engine.js?v=webgl6-20261215';

const probe = document.createElement('canvas');
probe.setAttribute('content', 'drawable');
const supported = probe.content === 'drawable' && 'drawElementImage' in CanvasRenderingContext2D.prototype;
const pc = matchMedia('(min-width:701px) and (hover:hover) and (pointer:fine)');
const enabled = () => localStorage.getItem('fromm.previewHic') !== 'off';
const media = () => typeof state !== 'undefined' && state.filter === 'media';
const opaque = matchMedia('(prefers-reduced-transparency: reduce)'), contrast = matchMedia('(forced-colors: active)');
const on = () => supported && enabled() && pc.matches && !opaque.matches && !contrast.matches && media();

// The production header's card glass values (vendor/liquid-glass-webgl/card-glass.js).
const OPTICS = {
  bendMode: 'radial', borderColor: '#000000', borderAlpha: 0, borderWidth: 0.95, outlineColor: '#000000', outlineAlpha: 0, outlineWidth: 0.1,
  frostMix: 1, frostEdge: 1, saturation: 1.5, refraction: 1, bendDepth: 0.7, bendCurve: 12, dispersion: 0, magnify: 0, light: 0, cursorLight: false, shadow: 0,
};
const DARK = { tintColor: '#282828', tint: 0.62, borderColor: '#ffffff', borderAlpha: 0.45, outlineColor: '#000000', outlineAlpha: 0.17 };
const TINT = 0.85, BLUR = 3;

const stats = { active: false, paints: 0, drawMs: 0, pictures: 0, gaps: [], scrolling: false };

const style = document.createElement('style');
style.textContent = `
/* Stronger than the themes' own header colours (themes.css: :root[data-fromm-theme]:not(...) :is(.viewer-header,.topbar)). */
:root:root:root.preview-hic .viewer-header::before,:root:root:root.preview-hic .viewer-header::after{opacity:0!important}
:root:root:root.preview-hic .viewer-header{background:transparent!important;border-color:transparent!important;box-shadow:0 16.5px 36px rgba(0,0,0,.08),0 26.4px 55.9px rgba(0,0,0,.08)!important}
:root:root:root.preview-hic .viewer-header .topbar{background:transparent!important;box-shadow:none!important;-webkit-backdrop-filter:none!important;backdrop-filter:none!important}
.preview-hic-stage{position:fixed;top:0;z-index:0;display:block;margin:0;padding:0;border:0}
.preview-hic-scroll{display:block;box-sizing:border-box;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain}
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
      const o = OPTICS;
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
        reflection: {
          height: h, live: false,
          paint: (around, reach) => {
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
            stats.pictures++; stats.pictureMs = (stats.pictureMs || 0) + performance.now() - t0;
            return true;
          },
          refract: 44 * Math.max(0, OPTICS.refraction ?? 1), magnify: 0, dispersion: 0,
          blurCenter: 0.35, blurEdge: 2.2,
          frost: clamp(darkGlass ? DARK.tint : TINT), blur: BLUR, blurMix: OPTICS.frostMix,
          radial: 0.065 * Math.max(0, OPTICS.refraction ?? 1),
        },
        screenX: rect.left + rect.width / 2, screenY: rect.top + rect.height / 2, scale: 1,
      };
    },
    drawn: () => {}, lost: () => {},
  };
  const ro = new ResizeObserver(() => { view.dirty = true; engine.wake(); });
  ro.observe(host);
  const onTheme = () => { view.dirty = true; engine.wake(); };
  addEventListener('fromm-theme-change', onTheme);
  engine.add(view);
  return {
    view,
    redraw() { view.repaint = true; engine.wake(); },
    stop() { engine.remove(view); ro.disconnect(); removeEventListener('fromm-theme-change', onTheme); canvas.remove(); },
  };
}

let stage = null;

function frames() {
  // Frame gaps while the gallery scrolls (until 300ms after the last scroll event).
  if (stats.scrolling) return;
  stats.scrolling = true;
  let last = 0;
  const tick = (now) => {
    if (last) stats.gaps.push(now - last);
    last = now;
    if (stats.gaps.length > 2000) stats.gaps.splice(0, stats.gaps.length - 2000);
    if (stage && performance.now() - stage.scrolledAt < 300) requestAnimationFrame(tick); else stats.scrolling = false;
  };
  requestAnimationFrame(tick);
}

function corsMedia(root) {
  // Cards made before this module ran lack crossorigin: the canvas would leave those pictures out.
  for (const el of root.querySelectorAll('img.gallery-image:not([crossorigin]),video:not([crossorigin])')) {
    el.crossOrigin = 'anonymous';
    if (el instanceof HTMLVideoElement && el.getAttribute('src')) el.load();
  }
}

function activate() {
  const tl = document.querySelector('#timeline'), header = document.querySelector('.viewer-header');
  if (!tl || !header) return;
  const y = scrollY;
  const canvas = document.createElement('canvas');
  canvas.setAttribute('content', 'drawable');
  canvas.className = 'preview-hic-stage';
  const scroller = document.createElement('div');
  scroller.className = 'preview-hic-scroll';
  scroller.setAttribute('drawable', '');
  canvas.append(scroller);
  const home = { parent: tl.parentNode, next: tl.nextSibling };
  const ctx = canvas.getContext('2d');
  const s = stage = { tl, header, canvas, scroller, ctx, home, card: null, scrolledAt: 0, observers: [] };
  const place = () => {
    const hr = header.getBoundingClientRect(), main = header.parentElement.getBoundingClientRect();
    const left = Math.round(Math.min(hr.left, main.left + parseFloat(getComputedStyle(header.parentElement).paddingLeft || 0)));
    // A positioned canvas keeps its own size (it does not stretch between left/right, top/bottom).
    Object.assign(canvas.style, { left: left + 'px', width: Math.max(0, innerWidth - left) + 'px', height: innerHeight + 'px' });
    scroller.style.paddingTop = Math.round(hr.bottom + 12) + 'px';
    scroller.style.paddingRight = Math.max(0, Math.round(innerWidth - hr.right)) + 'px';
    scroller.style.paddingBottom = '22px';
  };
  place();
  tl.parentNode.insertBefore(canvas, tl);
  scroller.append(tl);
  document.documentElement.classList.add('preview-hic');
  corsMedia(tl);
  const size = new ResizeObserver(([entry]) => {
    const box = entry.devicePixelContentBoxSize?.[0];
    const cw = entry.contentRect.width, ch = entry.contentRect.height;
    scroller.style.width = cw + 'px'; scroller.style.height = ch + 'px';
    canvas.width = box ? box.inlineSize : Math.round(cw * devicePixelRatio);
    canvas.height = box ? box.blockSize : Math.round(ch * devicePixelRatio);
  });
  size.observe(canvas, { box: 'device-pixel-content-box' });
  const headerSize = new ResizeObserver(place);
  headerSize.observe(header);
  addEventListener('resize', place);
  s.observers.push(() => size.disconnect(), () => headerSize.disconnect(), () => removeEventListener('resize', place));
  canvas.onpaint = () => {
    const t0 = performance.now();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawElementImage(scroller, 0, 0, canvas.width, canvas.height);
    stats.paints++; stats.drawMs += performance.now() - t0;
    s.card?.redraw();
  };
  const top = document.querySelector('#scrollTopBtn');
  const onScroll = () => {
    s.scrolledAt = performance.now();
    frames();
    top?.classList.toggle('visible', scroller.scrollTop > 650);
  };
  scroller.addEventListener('scroll', onScroll, { passive: true });
  // The page itself no longer scrolls here: the scroll-to-top button moves the gallery's own scroll box.
  const toTop = (e) => {
    if (!top || !top.contains(e.target)) return;
    e.stopPropagation(); e.preventDefault();
    scroller.scrollTo({ top: 0, behavior: 'smooth' });
  };
  document.addEventListener('click', toTop, true);
  s.observers.push(() => document.removeEventListener('click', toTop, true));
  s.card = mountHeaderGlass(header, canvas);
  scroller.scrollTop = y;
  canvas.requestPaint?.();
  stats.active = true;
}

function deactivate() {
  const s = stage;
  if (!s) return;
  stage = null;
  const y = s.scroller.scrollTop;
  s.card?.stop();
  for (const stop of s.observers) stop();
  const next = s.home.next && s.home.next.parentNode === s.home.parent ? s.home.next : s.canvas.parentNode === s.home.parent ? s.canvas : null;
  s.home.parent.insertBefore(s.tl, next);
  s.canvas.remove();
  document.documentElement.classList.remove('preview-hic');
  document.querySelector('#scrollTopBtn')?.classList.toggle('visible', y > 650);
  scrollTo(0, y);
  stats.active = false;
}

function sync() {
  const want = on() && document.querySelector('#timeline')?.classList.contains('gallery');
  if (want && !stage) activate();
  else if (!want && stage) deactivate();
  else if (stage) corsMedia(stage.tl);
}

const watch = new MutationObserver(sync);
const tl = document.querySelector('#timeline');
if (tl) watch.observe(tl, { attributes: true, attributeFilter: ['class'], childList: true });
document.addEventListener('click', () => queueMicrotask(sync));
for (const q of [pc, opaque, contrast]) q.addEventListener('change', sync);
sync();

const pct = (list, p) => { if (!list.length) return 0; const a = [...list].sort((x, y) => x - y); return +a[Math.min(a.length - 1, Math.floor(p * a.length))].toFixed(1); };
window.FrommPreviewHic = {
  supported, stats,
  get on() { return !!stage; },
  // Read by the gallery card template (build script): CORS for media-tab photos and videos.
  get cors() { return on() ? ' crossorigin="anonymous"' : ''; },
  report() {
    const g = stats.gaps;
    return { supported, active: !!stage, paints: stats.paints, drawMsAvg: stats.paints ? +(stats.drawMs / stats.paints).toFixed(2) : 0, headerPictures: stats.pictures, headerPictureMsAvg: stats.pictures ? +((stats.pictureMs || 0) / stats.pictures).toFixed(2) : 0, frames: g.length, frameP50: pct(g, 0.5), frameP95: pct(g, 0.95), frameMax: pct(g, 1), over50ms: g.filter((x) => x > 50).length };
  },
  reset() { stats.paints = stats.drawMs = stats.pictures = stats.pictureMs = 0; stats.gaps.length = 0; },
};
