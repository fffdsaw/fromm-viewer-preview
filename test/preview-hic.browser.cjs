'use strict';
// Every tab through HTML-in-Canvas (overrides/preview-hic.js) on the production-based preview, synthetic photos and
// messages only.
//   PREVIEW_SITE_ROOT=_site node test/preview-hic.browser.cjs
//   PREVIEW_HIC_CHANNEL=chrome uses the installed Chrome (the feature needs Chrome 157+).
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const {chromium} = require('playwright');
const root = path.resolve(process.env.PREVIEW_SITE_ROOT || '_site');
const prefix = '/fromm-viewer-preview/';
const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
const hue = i => (i * 37) % 360;
const photo = i => `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="hsl(${hue(i)},70%,50%)"/></svg>`;

async function serve() {
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (!pathname.startsWith(prefix)) return res.writeHead(404).end();
    const file = path.resolve(root, decodeURIComponent(pathname.slice(prefix.length)) || 'index.html');
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, resolve));
  return {url:`http://127.0.0.1:${server.address().port}${prefix}`, close:() => new Promise(resolve => server.close(resolve))};
}
async function open(context, url) {
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // The runner draws WebGL in software: production's glass (and so the canvas stage) waits for a graphics card
  // unless told 'on', as production's own tests do (key written before the preview's storage prefix is set up).
  await page.addInitScript(() => localStorage.setItem('fromm.preview.v1::fromm.webglGlass.v1', 'on'));
  // dropReads(): the drop's picture retakes (drawing the canvas, from lens-glass.js) and its pixel reads, while on.
  await page.addInitScript(() => {
    const log = window.__dropLog = [];
    const P = CanvasRenderingContext2D.prototype, draw = P.drawImage, read = P.getImageData;
    // A plain read for the test's own checks (not logged, not counted by preview-hic.js).
    window.__plainRead = read;
    const stack = () => { const limit = Error.stackTraceLimit; Error.stackTraceLimit = 80; const s = new Error().stack; Error.stackTraceLimit = limit; return s; };
    P.drawImage = function (src, ...rest) {
      const ours = src instanceof HTMLCanvasElement && src.classList.contains('preview-hic-stage') && /lens-glass\.js/.test(stack());
      if (window.__dropLogOn && ours) log.push({type: 'take', at: performance.now()});
      // dropFollows(): the scroll-to-top drop's picture of the page (the canvas drawn at minus the drop's corner).
      if (ours && rest.length === 4) {
        const r = document.querySelector('#scrollTopBtn')?.getBoundingClientRect();
        if (r && Math.abs(rest[0] + r.left) < 3 && Math.abs(rest[1] + r.top) < 3) window.__dropPicture = this.canvas;
      }
      return draw.call(this, src, ...rest);
    };
    P.getImageData = function (...args) {
      if (window.__dropLogOn) { const s = stack(); if (/lens-glass\.js/.test(s)) log.push({type: 'read', at: performance.now(), inFrame: /engine\.js/.test(s)}); }
      return read.apply(this, args);
    };
  });
  await page.route('https://big.test/**', route => route.fulfill({contentType:'image/svg+xml', headers:{'access-control-allow-origin':'*'}, body:photo(+new URL(route.request().url()).searchParams.get('i'))}));
  await page.goto(url);
  await page.evaluate(() => {setActiveAuth('synthetic','synthetic','synthetic');hideLoginGate();});
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    const t0 = 1791534600000;
    state.messages = Array.from({length:120}, (_, i) => ({messageId:'p'+i, type:'image', userType:'star', content:'https://big.test/p.jpg?i='+i, createdAt:t0-i*60000}));
    state.chatMessages = state.messages; state.filter = 'media'; render();
  });
  return {page, errors};
}
// Card boxes with the page at y (a slow runner was still finishing the earlier wheel scroll: move again until the
// page stays at y). Every card first: the gallery adds a batch while its end is within 5000px of the screen, and
// cards grow as their photos load, so how many there are at y depends on when the photos above loaded (a runner
// once stopped a batch short at y without the canvas). At the bottom until the page stops growing, all of them.
const boxesAt = async (page, y) => {
  for (let i = 0, still = 0, last = -1; i < 40 && still < 3; i++) {
    const height = await page.evaluate(async () => {scrollTo(0, document.documentElement.scrollHeight); await new Promise(r => setTimeout(r, 250)); return document.documentElement.scrollHeight;});
    still = height === last ? still + 1 : 0;
    last = height;
  }
  for (let i = 0, still = 0; i < 30 && still < 2; i++) {
    const at = await page.evaluate(async (y) => {scrollTo(0, y); await new Promise(r => setTimeout(r, 150)); return Math.round(scrollY);}, y);
    still = at === y ? still + 1 : 0;
  }
  return page.evaluate(() => ({y: Math.round(scrollY), doc: document.documentElement.scrollHeight, count: document.querySelectorAll('#timeline .media-card').length,
    cards: [...document.querySelectorAll('#timeline .media-card')].slice(8, 12).map(e => {const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round);})}));
};
// Production draws chat rows lazily (index.html: .msg{content-visibility:auto; contain-intrinsic-size:80px}): a row far
// from the screen counts as 80px until it comes within about 1.5 screens, then takes its height (67.6px here). A row
// right at the edge of that zone settles either way depending on timing, and the page moves to keep its place: runs
// on the runner had three or four such rows 12.4px taller on one side (37 and 49px apart), with or without the
// canvas alike. The exact comparisons draw every row (steady); the lazy zone itself is checked apart, away from its edge.
const chat = (page, steady = true) => page.evaluate((steady) => {
  let rows = document.querySelector('#test-steady-rows');
  if (steady && !rows) {
    rows = document.createElement('style');
    rows.id = 'test-steady-rows';
    rows.textContent = '.msg{content-visibility:visible!important}';
    document.head.append(rows);
  }
  if (!steady) rows?.remove();
  const t0 = 1791534600000;
  const messages = Array.from({length:400}, (_, i) => i === 383
    ? {messageId:'c'+i, userType:'star', type:'image', content:'https://big.test/c.jpg?i=0', createdAt:t0+i*1000}
    : {messageId:'c'+i, userType:i % 5 ? 'star' : 'fan', type:'text', content:'합성 대화 '+i, createdAt:t0+i*1000});
  state.messages = messages; state.chatMessages = messages; state.chatHistoryComplete = true; state.chatAutoTopPending = false;
  state.filter = 'all'; renderChatWindow(filteredMessages(), 390);
}, steady);
// Every row of the list with its page position and size, to name the first one that differs.
const listRows = (page) => page.evaluate(() => {
  const tl = document.querySelector('#timeline'), t = tl.getBoundingClientRect();
  return {list: [t.top + scrollY, t.left, t.width, t.height].map(v => Math.round(v * 10) / 10),
    rows: [...tl.children].map(e => {const r = e.getBoundingClientRect(); return [e.dataset.messageId || e.className.split(' ')[0], Math.round((r.top + scrollY) * 10) / 10, Math.round(r.height * 10) / 10, Math.round(r.width * 10) / 10];})};
});
const firstDiff = (a, b) => {
  const i = a.rows.findIndex((r, k) => JSON.stringify(r) !== JSON.stringify(b.rows[k]));
  return JSON.stringify({listOn: a.list, listOff: b.list, at: i, on: a.rows.slice(Math.max(0, i - 1), i + 2), off: b.rows.slice(Math.max(0, i - 1), i + 2), n: [a.rows.length, b.rows.length]});
};
const chatRead = (page) => page.evaluate(() => ({y: Math.round(scrollY), doc: document.documentElement.scrollHeight, rows: document.querySelectorAll('#timeline .msg').length,
  header: Math.round(document.querySelector('.viewer-header').getBoundingClientRect().height),
  boxes: ['c360', 'c370', 'c380'].map(id => {const r = document.querySelector(`.msg[data-message-id="${id}"]`)?.getBoundingClientRect(); return r ? [r.left, r.top, r.width, r.height].map(Math.round) : null;})}));
// The conversation once it has settled (a slow runner was still laying it out after 800ms): three reads 500ms apart
// agree, rows counted. A runner drawing a frame every ~0.4-0.9s once stopped between two batches of older messages
// (251 rows without the canvas, all 400 with it) when two reads 300ms apart sufficed.
const chatBoxes = async (page) => {
  let last = await chatRead(page), same = 0;
  for (let i = 0; i < 40 && same < 2; i++) {
    await page.waitForTimeout(500);
    const next = await chatRead(page);
    same = JSON.stringify(next) === JSON.stringify(last) ? same + 1 : 0;
    last = next;
  }
  return last;
};
// The scroll-to-top button's glass once it has settled (two reads 400ms apart agree): mean colour of its left
// third, beside the arrow.
const dropGlass = async (page) => {
  const read = async () => {
    const clip = await page.evaluate(() => {const r = document.querySelector('#scrollTopBtn').getBoundingClientRect(); return {x:r.left + 4, y:r.top + r.height / 3, width:r.width / 3 - 4, height:r.height / 3};});
    const shot = (await page.screenshot({clip})).toString('base64');
    return page.evaluate(async (s) => {
      const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob());
      const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data, sum = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k];
      return sum.map(v => Math.round(v / (d.length / 4)));
    }, shot);
  };
  let last = await read();
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(400);
    const next = await read();
    if (next.every((v, k) => Math.abs(v - last[k]) <= 2)) return next;
    last = next;
  }
  return last;
};
// The scroll-to-top drop's pixel reads (how light the page under it is) while the page scrolls down for 1.5s (a step
// every frame, at least 6 steps: a slow runner once drew its first frame after the 1.5s) and until it has read once after: whether each ran inside a drawing frame (engine.js on the stack: the frame
// waits for it) or from a timer afterwards, and how long after the drop last retook its picture of the canvas.
// (Not how many: a slow runner draws a frame every few hundred ms, and the page rests between them.) Run before the
// drop has hidden once (dropTrip() covers it hiding and showing again).
// With the canvas on, the drop reads through FrommPreviewTone (preview-hic.js) without the page waiting for the graphics
// card: each such read is checked against a plain read of the same rectangle at the same moment (getImageData's bytes),
// and when its bytes arrive is logged ('tone'); it waits until the last retake's bytes came.
const dropReads = (page) => page.evaluate(async () => {
  const log = window.__dropLog, hic = document.documentElement.classList.contains('preview-hic');
  log.length = 0;
  window.__dropLogOn = true;
  const reader = window.FrommPreviewTone, real = reader?.read;
  let worst = 0;
  if (reader) reader.read = function (source, x, y, w, h, done, key) {
    const issued = performance.now();
    let plain = null;
    try { plain = window.__plainRead.call(source.getContext('2d'), x, y, w, h).data; } catch { /* checked below */ }
    return real.call(this, source, x, y, w, h, (d) => {
      let diff = 255, opaque = false, light = null;
      if (plain && plain.length === d.length) {
        diff = 0; opaque = true; let sum = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const a = plain[i + 3];
          if (a !== 255) opaque = false;
          diff = Math.max(diff, ...[0, 1, 2, 3].map((k) => Math.abs(plain[i + k] - d[i + k])));
          if (!(i % 16)) { sum += (0.2126 * plain[i] + 0.7152 * plain[i + 1] + 0.0722 * plain[i + 2]) / 255; n++; }
        }
        light = n ? sum / n : null;
      }
      worst = Math.max(worst, diff);
      log.push({type: 'tone', issued, at: performance.now(), opaque, light});
      done(d);
    }, key);
  };
  const end = performance.now() + 1500, y0 = scrollY;
  let steps = 0;
  await new Promise((resolve) => {
    const step = () => { if (performance.now() > end && steps >= 6) return resolve(); scrollBy(0, 40); steps++; requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
  const stopped = performance.now(), moved = Math.round(scrollY - y0);
  // Photos arriving under the drop keep it retaking for a while on a slow runner: wait for the read (at most 4s).
  const settled = () => {
    if (!hic) return log.some(e => e.type === 'read' && e.at >= stopped);
    const lastTake = log.filter(e => e.type === 'take').pop()?.at ?? -1;
    return performance.now() - lastTake > 300 && log.some(e => e.type === 'tone' && e.issued >= lastTake);
  };
  for (let i = 0; i < 40 && !settled(); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  window.__dropLogOn = false;
  if (reader) reader.read = real;
  const takes = log.filter(e => e.type === 'take').map(e => e.at), reads = log.filter(e => e.type === 'read'), tones = log.filter(e => e.type === 'tone');
  const sinceTake = reads.map(r => { const t = takes.filter(x => x <= r.at).pop(); return t === undefined ? null : Math.round(r.at - t); });
  const btn = document.querySelector('#scrollTopBtn'), drop = btn.getBoundingClientRect(), last = tones[tones.length - 1];
  // The arrow's side after the last bytes, by the lens's own rule (between 0.42 and 0.55 it keeps either side).
  const want = !last?.opaque ? null : last.light < 0.42 ? 'dark' : last.light > 0.55 ? 'light' : null;
  return {steps, moved, takes: takes.length, reads: reads.length, inFrame: reads.filter(r => r.inFrame).length,
    afterStop: reads.filter(r => r.at >= stopped).length, sinceTake, dropShown: drop.width > 0 && drop.bottom > 0, glass: !!btn.querySelector('[data-glass-ready]'),
    tones: tones.length, tonesWhileScrolling: tones.filter(e => e.at < stopped).length, toneByteDiff: tones.length ? worst : null,
    lastLight: last?.light == null ? null : +last.light.toFixed(3), under: btn.dataset.webglUnder || null, want,
    report: hic ? (({toneReader, toneReads, toneResults, toneSkipped, toneWaited, toneIssueMsP95, tonePostMsP95, toneFetchMsP95, toneFetchMsMax, toneLagMsP50, toneLagFramesP50, toneLagFramesMax}) =>
      ({toneReader, toneReads, toneResults, toneSkipped, toneWaited, toneIssueMsP95, tonePostMsP95, toneFetchMsP95, toneFetchMsMax, toneLagMsP50, toneLagFramesP50, toneLagFramesMax}))(FrommPreviewHic.report()) : null};
});
// The scroll-to-top arrow over black and white stripes (synthetic) laid over the list, so the canvas draws them, while the
// page scrolls a step every frame: for each frame, which side the page under the drop's middle half calls for (the
// lens's rule) and the arrow's side, and for each stripe edge crossed, how many frames later the arrow turned. Before,
// with the canvas on, it turned only once the page had stopped.
const dropStripes = (page) => page.evaluate(async () => {
  const btn = document.querySelector('#scrollTopBtn'), start = scrollY, tl = document.querySelector('#timeline'), position = tl.style.position;
  if (getComputedStyle(tl).position === 'static') tl.style.position = 'relative';
  const box = document.createElement('div');
  box.style.cssText = `position:absolute;left:0;right:0;top:${300 - tl.getBoundingClientRect().top}px;z-index:3;pointer-events:none`;
  for (let i = 0; i < 12; i++) { const s = document.createElement('div'); s.className = 'tone-stripe'; s.style.cssText = `height:160px;background:${i % 2 ? '#fff' : '#000'}`; box.append(s); }
  tl.append(box);
  const stripes = [...box.children], b0 = btn.getBoundingClientRect(), s0 = box.getBoundingClientRect();
  const over = s0.left <= b0.left + b0.width / 4 && s0.right >= b0.right - b0.width / 4;
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  for (let i = 0; i < 12; i++) await frame();
  const side = () => {
    const b = btn.getBoundingClientRect(), y0 = b.top + b.height / 4, y1 = b.bottom - b.height / 4;
    let white = 0;
    stripes.forEach((s, i) => { if (!(i % 2)) return; const r = s.getBoundingClientRect(); white += Math.max(0, Math.min(y1, r.bottom) - Math.max(y0, r.top)); });
    const light = white / (y1 - y0);
    return light < 0.42 ? 'dark' : light > 0.55 ? 'light' : null;
  };
  let want = btn.dataset.webglUnder, pending = null, frames = 0, lags = [], open = [];
  // Down until the drop's middle is on the last stripe's middle (24px a frame, about 7 frames a stripe): past the
  // stripes the page under the drop is no longer black or white, so no edge counts there.
  const end = stripes[stripes.length - 1].getBoundingClientRect(), stop = scrollY + end.top + end.height / 2 - (b0.top + b0.height / 2);
  while (scrollY < stop && frames < 400) {
    const y = scrollY;
    scrollBy(0, 24);
    if (scrollY === y) break;
    await frame(); frames++;
    const now = side(), under = btn.dataset.webglUnder;
    if (now && now !== want) { want = now; if (pending) open.push(pending); pending = {frame: frames, want}; }
    if (pending && under === pending.want) { lags.push(frames - pending.frame); pending = null; }
  }
  // After the last step: the frames until the arrow caught up with the last edge (if it had not yet).
  for (let i = 0; i < 20 && pending && btn.dataset.webglUnder !== pending.want; i++) { await frame(); frames++; }
  if (pending && btn.dataset.webglUnder === pending.want) { lags.push(frames - pending.frame); pending = null; }
  box.remove();
  tl.style.position = position;
  scrollTo(0, start);
  return {over, frames, lags, missed: open.length + (pending ? 1 : 0)};
});
// The loading shimmer's state on a card below the view that is still loading.
const shimmerBelow = (page) => page.evaluate(() => {
  const vh = innerHeight;
  const below = [...document.querySelectorAll('#timeline .thumb:not(.media-ready)')].find(t => t.getBoundingClientRect().top > vh + 100);
  return below ? getComputedStyle(below).animationPlayState : 'none below';
});
// Whether the scroll-to-top drop's picture of the page shows what the canvas shows under the drop's middle now
// (waits up to 5s for it). It kept a picture from before the canvas redrew: the photos' dark placeholder (a black drop
// from its first showing on), or the list before a jump.
const dropFollows = (page) => page.evaluate(async () => {
  const px = (ctx, x, y) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3);
  const look = () => {
    const btn = document.querySelector('#scrollTopBtn'), r = btn.getBoundingClientRect(), pic = window.__dropPicture;
    const stage = document.querySelector('.preview-hic-stage'), sr = stage.getBoundingClientRect();
    const one = new OffscreenCanvas(1, 1).getContext('2d');
    one.drawImage(stage, (r.left + r.width / 2 - sr.left) * stage.width / sr.width, (r.top + r.height / 2 - sr.top) * stage.height / sr.height, 1, 1, 0, 0, 1, 1);
    const shown = pic ? px(pic.getContext('2d'), pic.width >> 1, pic.height >> 1) : null, under = px(one, 0, 0);
    return {y: Math.round(scrollY), shown, under, same: !!shown && shown.every((v, k) => Math.abs(v - under[k]) <= 12)};
  };
  let last = look();
  for (let i = 0; i < 50 && !last.same; i++) { await new Promise((resolve) => setTimeout(resolve, 100)); last = look(); }
  return last;
});
// The drop over the photos as a person meets it: the mouse wheel down from the top (the drop shows for the first time),
// a step further, then back to the top (it fades out) and down again at two places. Production's drop glass froze on
// its last picture once it had faded out (resuming did not show it again: js/web-webgl-glass.js, fixed in the build).
const dropTrip = async (page, canvas) => {
  const at = async (y) => { await page.evaluate((y) => scrollTo(0, y), y); await page.waitForTimeout(600); };
  await page.mouse.move(700, 500);
  for (let i = 0; i < 14; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(80); }
  await page.waitForTimeout(1000);
  const trip = {first: canvas ? await dropFollows(page) : null};
  await at(await page.evaluate(() => scrollY + 230));
  trip.step = canvas ? await dropFollows(page) : null;
  await at(0);
  await page.waitForTimeout(1400);
  trip.hidden = await page.evaluate(() => getComputedStyle(document.querySelector('#scrollTopBtn')).opacity);
  await at(1500);
  trip.back = canvas ? await dropFollows(page) : null;
  trip.glassBack = await dropGlass(page);
  await at(1730);
  trip.again = canvas ? await dropFollows(page) : null;
  trip.glassAgain = await dropGlass(page);
  trip.moves = trip.glassBack.some((v, k) => Math.abs(v - trip.glassAgain[k]) > 10);
  return trip;
};
(async () => {
  const server = await serve();
  const channel = process.env.PREVIEW_HIC_CHANNEL || undefined;
  const browser = await chromium.launch({channel, args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  try {
    const context = await browser.newContext({viewport:{width:1440,height:900}, serviceWorkers:'block'});
    const {page, errors} = await open(context, server.url);
    const supported = await page.evaluate(() => window.FrommPreviewHic?.supported);
    if (!supported) {
      // Older browsers keep every tab exactly as before.
      assert.equal(await page.locator('.preview-hic-stage').count(), 0);
      assert.equal(await page.evaluate(() => document.querySelector('#timeline').parentElement.classList.contains('main')), true);
      assert.deepEqual(errors, []);
      console.log(`HTML-in-Canvas unsupported in ${browser.version()}: tabs unchanged (stage checks skipped)`);
      return;
    }
    await page.waitForFunction(() => window.FrommPreviewHic.on && document.querySelector('.viewer-header [data-glass-canvas]'));
    assert.equal(await page.evaluate(() => document.querySelector('#timeline').closest('canvas[content="drawable"] > .preview-hic-scroll[drawable]') !== null), true, 'list inside the drawable canvas');
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('#timeline img.gallery-image')].every(img => img.crossOrigin === 'anonymous')), true, 'media photos load with CORS');
    // The browser paints the gallery into the canvas, photos included (once the photo has loaded and faded in;
    // a slow runner first shows the card's dark placeholder).
    await page.waitForFunction(() => document.querySelector('#timeline img.gallery-image')?.complete);
    const sample = (selector) => {
      const canvas = document.querySelector('.preview-hic-stage'), img = document.querySelector(selector);
      const c = canvas.getBoundingClientRect(), r = img.getBoundingClientRect(), k = canvas.width / c.width;
      const [red, green, blue, alpha] = canvas.getContext('2d').getImageData((r.left + r.width / 2 - c.left) * k, (r.top + r.height / 2 - c.top) * k, 1, 1).data;
      return {red, green, blue, alpha};
    };
    await page.waitForFunction(`(${sample})('#timeline img.gallery-image').red > 150`, null, {timeout:10000}).catch(() => {});
    const painted = await page.evaluate(sample, '#timeline img.gallery-image');
    assert.equal(painted.alpha, 255, 'photo pixels drawn');
    assert.ok(painted.red > 150 && painted.green < 120 && painted.blue < 120, `first photo is red in the canvas: ${JSON.stringify(painted)}`);
    // Production's glass retakes its picture of the page when a photo under it loads; in the canvas the photo
    // shows only after the next redraw, so the photo tells the glass again right after it. (A photo in the view:
    // one outside it changes nothing drawn, so it is told at the next redraw, and no glass is over it.)
    const told = await page.evaluate(() => new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.style.cssText = 'display:block;width:40px;height:30px';
      let loaded = false;
      img.addEventListener('load', () => { loaded = true; });
      document.addEventListener('fromm-preview-painted', (e) => { if (e.target === img) { img.remove(); resolve({loaded, told: true}); } }, true);
      img.src = 'https://big.test/told.jpg?i=7';
      document.querySelector('#timeline .media-card').append(img);
      setTimeout(() => { img.remove(); resolve({loaded, told: false}); }, 5000);
    }));
    assert.deepEqual(told, {loaded: true, told: true}, 'a photo loaded in the canvas tells the glass after the redraw');
    // A dark theme's own header colours do not cover the glass (its top row was opaque in classic).
    const rows = await page.evaluate(() => {
      FrommThemes.set('classic'); // as Settings > 테마 does (the glass follows the theme-change event)
      return ['.viewer-header', '.viewer-header .topbar'].map(s => getComputedStyle(document.querySelector(s)).backgroundColor);
    });
    assert.deepEqual(rows, ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'], 'header rows stay clear over the glass in the dark theme');
    // The page-coloured inner corners under the opaque header would stay put while the list moves under the glass.
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.pc-media-row:not([hidden])'), '::after').display), 'none', 'no fixed corner pieces under the glass header');
    // The page itself scrolls (wheel over the list); the list in the canvas follows, the canvas and the header
    // glass are redrawn.
    await page.evaluate(() => FrommPreviewHic.reset());
    await page.mouse.move(700, 600);
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 240); await page.waitForTimeout(60); }
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => ({y:scrollY, top:document.querySelector('.preview-hic-scroll').scrollTop, report:FrommPreviewHic.report()}));
    assert.ok(after.y > 600 && Math.abs(after.top - after.y) < 1, `page scrolled and the list followed: ${after.y} / ${after.top}`);
    assert.ok(after.report.paints >= 3 && after.report.headerPictures >= 3, `canvas and header redrawn: ${JSON.stringify(after.report)}`);
    // With the canvas on, the drop's picture holds the list's canvas and reading it back with getImageData waits for the
    // graphics card to draw the list (Windows: up to ~30ms a read). It is read without the page waiting instead
    // (FrommPreviewTone: a snapshot read by a worker): no getImageData on the page, the bytes arrive while the page still
    // scrolls, they are the picture's bytes (the same rectangle), and the arrow ends on the side the last picture calls for.
    const readsOn = await dropReads(page);
    assert.ok(readsOn.dropShown && readsOn.glass && readsOn.takes >= 2 && readsOn.reads === 0 && readsOn.tones >= 2 && readsOn.tonesWhileScrolling >= 1,
      `drop reads without getImageData, while the page scrolls: ${JSON.stringify(readsOn)}`);
    assert.ok(readsOn.toneByteDiff <= 2, `the bytes read are the drop's picture: ${JSON.stringify(readsOn)}`);
    assert.ok(readsOn.want === null || readsOn.under === readsOn.want, `the arrow ends on the side the page calls for: ${JSON.stringify(readsOn)}`);
    assert.ok(readsOn.report.toneReader === 'worker' && readsOn.report.toneResults >= 2, `report() counts the reads: ${JSON.stringify(readsOn.report)}`);
    // Over black and white stripes the arrow turns while the page scrolls, after each edge before the next one (a stripe
    // is about 7 frames). How many frames depends on how fast the worker gets its pixels: here 0-2, more on one slow CPU
    // core, where the worker, the page and the software graphics share it.
    const stripes = await dropStripes(page);
    console.log('drop arrow over stripes, frames after each edge:', JSON.stringify(stripes.lags));
    assert.ok(stripes.over && stripes.lags.length >= 3 && stripes.missed === 0, `the arrow follows the stripes while the page scrolls: ${JSON.stringify(stripes)}`);
    // Endless animations in the list run only in the view. The loading shimmer of a card below the view holds
    // still: it redrew the whole canvas and the header glass every frame while nothing moved (a stutter on
    // Windows). A card in the view still shimmers while it loads.
    await page.waitForTimeout(300);
    assert.equal(await shimmerBelow(page), 'paused', 'shimmer below the view holds still');
    const inView = await page.evaluate(async () => {
      const t = [...document.querySelectorAll('#timeline .thumb.media-ready')].find(e => { const r = e.getBoundingClientRect(); return r.top > 120 && r.bottom < innerHeight; });
      t.classList.remove('media-ready');
      await new Promise((resolve) => setTimeout(resolve, 100));
      const state = getComputedStyle(t).animationPlayState;
      t.classList.add('media-ready');
      return state;
    });
    assert.equal(inView, 'running', 'shimmer in the view runs');
    // At rest, with the cards in the view loaded, the canvas is no longer redrawn frame after frame: over 3s at most a
    // stray redraw or two (a slow runner still finishing the photo's fade-in above), and those for photos arriving
    // below. With the shimmer running below it was every frame.
    const rest = await page.evaluate(async () => {
      let loads = 0;
      const count = (e) => { if (e.target instanceof HTMLImageElement) loads++; };
      document.addEventListener('load', count, true);
      for (let i = 0, last = -1; i < 20 && (i < 3 || last !== loads); i++) { last = loads; await new Promise((resolve) => setTimeout(resolve, 400)); }
      loads = 0;
      FrommPreviewHic.reset();
      await new Promise((resolve) => setTimeout(resolve, 3000));
      document.removeEventListener('load', count, true);
      return {paints: FrommPreviewHic.report().paints, loads};
    });
    assert.ok(rest.paints <= 2 + 2 * rest.loads, `canvas rests while nothing moves: ${JSON.stringify(rest)}`);
    // With 광택 up, the header's rim shows the colours just outside it (the engine's reflection). It follows the list
    // while the page scrolls (the engine held it until the page stopped, then faded it in over 0.6s), and reads no
    // picture back from the graphics card (the fade compared the old and new pictures with getImageData).
    const rim = await page.evaluate(async () => {
      FrommGlassSettings.set({specular:30}, {immediate:true});
      await new Promise((resolve) => setTimeout(resolve, 800));
      FrommPreviewHic.reset();
      const P = CanvasRenderingContext2D.prototype, read = P.getImageData;
      let compared = 0;
      P.getImageData = function (...args) {
        const limit = Error.stackTraceLimit; Error.stackTraceLimit = 80; const s = new Error().stack; Error.stackTraceLimit = limit;
        if (/engine\.js/.test(s) && !/lens-glass\.js/.test(s)) compared++;
        return read.apply(this, args);
      };
      // 1.5s and at least 6 frames (a slow runner can draw fewer than two frames in 1.5s).
      const end = performance.now() + 1500;
      let steps = 0;
      await new Promise((resolve) => { const step = () => { if (performance.now() > end && steps >= 6) return resolve(); scrollBy(0, 40); steps++; requestAnimationFrame(step); }; requestAnimationFrame(step); });
      const r = FrommPreviewHic.report();
      P.getImageData = read;
      FrommGlassSettings.reset();
      return {around: r.headerAround, pictures: r.headerPictures, compared};
    });
    assert.ok(rim.around >= 2 && rim.compared === 0, `header rim follows the scroll, nothing read back: ${JSON.stringify(rim)}`);
    // What lies under the header (production's web-glass-light.js: a grid of hit tests at most every 120ms while the
    // page scrolls) is looked at between frames, 2ms at a time: inside a frame the whole grid made it late (with the
    // canvas the list moves only when the main thread draws). The header still learns what is under it.
    const under = await page.evaluate(async () => {
      const D = Document.prototype, hit = D.elementsFromPoint;
      const calls = {all: 0, inFrame: 0};
      D.elementsFromPoint = function (...args) {
        const limit = Error.stackTraceLimit; Error.stackTraceLimit = 80; const s = new Error().stack; Error.stackTraceLimit = limit;
        if (/web-glass-light\.js/.test(s)) { calls.all++; if (/at backdrop \(/.test(s)) calls.inFrame++; }
        return hit.apply(this, args);
      };
      const end = performance.now() + 1500;
      await new Promise((resolve) => { const step = () => { if (performance.now() > end) return resolve(); scrollBy(0, 40); requestAnimationFrame(step); }; requestAnimationFrame(step); });
      await new Promise((resolve) => setTimeout(resolve, 1000));
      D.elementsFromPoint = hit;
      return {...calls, backdrop: document.querySelector('.viewer-header').dataset.backdrop || null};
    });
    assert.ok(under.all > 0 && under.inFrame === 0 && under.backdrop === 'media', `what lies under the header, looked at between frames: ${JSON.stringify(under)}`);
    // The gap outside the header's rounded bottom-left corner takes the page colour with a photo crossing the
    // header's bottom edge (the scroll edge reaches up behind the corners): it showed the photo's square edge.
    const corner = await page.evaluate(async () => {
      const h = document.querySelector('.viewer-header'), radius = parseFloat(getComputedStyle(h).borderBottomLeftRadius) || 0;
      const imgs = [...document.querySelectorAll('#timeline img')], left = Math.min(...imgs.map(i => i.getBoundingClientRect().left));
      const img = imgs.find(i => i.getBoundingClientRect().left === left && i.getBoundingClientRect().top > 300);
      let r = img.getBoundingClientRect(), hr = h.getBoundingClientRect();
      scrollTo(0, scrollY + r.top + r.height / 2 - hr.bottom);
      await new Promise((resolve) => setTimeout(resolve, 1200));
      r = img.getBoundingClientRect(); hr = h.getBoundingClientRect();
      // A point on the photo, 2px above the header's bottom edge, outside the corner's curve.
      const x = Math.ceil(r.left) + 1, y = Math.floor(hr.bottom) - 2;
      const curve = hr.left + radius - Math.sqrt(radius * radius - (radius - (hr.bottom - y)) ** 2);
      const edge = document.querySelector('.pc-scroll-edge'), probe = document.createElement('i');
      probe.style.color = edge ? getComputedStyle(edge).getPropertyValue('--edge-color').trim() : '';
      document.body.append(probe);
      const bg = getComputedStyle(probe).color.match(/\d+/g).slice(0, 3).map(Number);
      probe.remove();
      return {x, y, inGap: x < curve - 1 && r.top < y && r.bottom > y, onPhoto: document.elementsFromPoint(x, y).includes(img), edgeShown: !!edge && !edge.hidden, page: bg};
    });
    const cornerShot = async () => (await page.screenshot({clip: {x: corner.x, y: corner.y, width: 1, height: 1}})).toString('base64');
    let cornerColour = null;
    for (let i = 0; i < 10; i++) {
      cornerColour = await page.evaluate(async (s) => {
        const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob());
        const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
        ctx.drawImage(bmp, 0, 0);
        return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
      }, await cornerShot());
      if (cornerColour.every((v, k) => Math.abs(v - corner.page[k]) <= 16)) break;
      await page.waitForTimeout(300);
    }
    assert.ok(corner.inGap && corner.onPhoto && corner.edgeShown && cornerColour.every((v, k) => Math.abs(v - corner.page[k]) <= 16),
      `the header's bottom corner gap shows the page colour, not the photo: ${JSON.stringify({...corner, cornerColour})}`);
    // The stutter log: a frame that keeps the main thread 80ms while the page scrolls shows in report().slow with
    // its drawing time, and in which part: held in a frame callback ('code'), or in the canvas's paint event
    // ('paint', after layout). The parts add up to the drawing time.
    const stutter = await page.evaluate(async () => {
      FrommPreviewHic.reset();
      const hold = () => { const t = performance.now(); while (performance.now() - t < 80); };
      // Ten frames (a slow runner draws a few a second): the third one held 80ms in its callback, the first
      // canvas redraw from the sixth on held 80ms, then two more to log the last.
      let n = 0, held = false;
      const canvas = document.querySelector('canvas.preview-hic-stage');
      const paint = () => { if (n >= 6 && !held) { held = true; hold(); } };
      canvas.addEventListener('paint', paint);
      await new Promise((resolve) => { const step = () => { if (++n > 12) return resolve(); if (n <= 10) scrollBy(0, 40); if (n === 3) hold(); requestAnimationFrame(step); }; requestAnimationFrame(step); });
      canvas.removeEventListener('paint', paint);
      return {...FrommPreviewHic.report(), held};
    });
    const parted = stutter.slow.filter(e => typeof e.code === 'number');
    assert.ok(typeof stutter.over20ms === 'number' && typeof stutter.drawingP50 === 'number' && stutter.slow.some(e => e.ms >= 75 && e.drawing >= 70 && typeof e.hits === 'number' && typeof e.copies === 'number')
      && ['code', 'layout', 'paint'].every(k => typeof stutter[k + 'P50'] === 'number' && typeof stutter[k + 'P95'] === 'number')
      && stutter.held && parted.some(e => e.code >= 70) && parted.some(e => e.paint >= 70)
      && parted.every(e => e.layout >= 0 && Math.abs(e.code + e.layout + e.paint - e.drawing) <= 3),
      `stutter log in report(): ${JSON.stringify({over20ms: stutter.over20ms, drawingP50: stutter.drawingP50, held: stutter.held, parts: [stutter.codeP50, stutter.layoutP50, stutter.paintP50], slow: stutter.slow})}`);
    // Settings > 색수차 splits the header's colours through its frost (the photos' edges under the rim fringe):
    // red and blue move far more than between two pictures at 0.
    const fringe = async () => {
      const clip = await page.evaluate(() => {const r = document.querySelector('.viewer-header').getBoundingClientRect(); return {x:r.left, y:r.top, width:r.width, height:r.height};});
      const at = async (chromatic) => {
        await page.evaluate((c) => FrommGlassSettings.set({chromatic:c}, {immediate:true}), chromatic);
        await page.waitForTimeout(700);
        return (await page.screenshot({clip})).toString('base64');
      };
      await at(100); // the header takes up any change made before (the theme above) on its first new setting
      const zero = await at(0), again = await at(0), full = await at(100);
      await page.evaluate(() => FrommGlassSettings.reset());
      return page.evaluate(async ([a, b, c]) => {
        const read = async (s) => {
          const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob());
          const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
          ctx.drawImage(bmp, 0, 0);
          return ctx.getImageData(0, 0, bmp.width, bmp.height).data;
        };
        const [p, q, r] = [await read(a), await read(b), await read(c)];
        const diff = (x, y) => {let sum = 0; for (let i = 0; i < x.length; i += 4) sum += Math.abs(x[i] - y[i]) + Math.abs(x[i + 2] - y[i + 2]); return sum / (x.length / 4);};
        return {noise: diff(p, q), split: diff(p, r)};
      }, [zero, again, full]);
    };
    const split = await fringe();
    assert.ok(split.split > 0.5 && split.split > 4 * split.noise, `색수차 shows on the header glass: ${JSON.stringify(split)}`);
    // Clicks land on what is drawn: double-clicking a photo opens the enlarged view.
    const box = await page.evaluate(() => {
      const img = [...document.querySelectorAll('#timeline img.gallery-image')].find(el => el.getBoundingClientRect().top > 300);
      const r = img.getBoundingClientRect();
      return {x:r.left + r.width / 2, y:r.top + r.height / 2};
    });
    await page.mouse.dblclick(box.x, box.y);
    await page.waitForFunction(() => document.querySelector('#imageLightbox')?.classList.contains('open'));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#imageLightbox')?.classList.contains('open'));
    await page.evaluate(() => FrommThemes.set('glow'));
    const mediaOn = await boxesAt(page, 1500);
    // The scroll-to-top glass shows the photos under it (it kept the dark placeholder it was first taken over).
    const dropOn = await dropGlass(page);
    // The scroll-to-top button moves the page (and so the list) back to the top.
    await page.evaluate(() => document.querySelector('#scrollTopBtn').click());
    await page.waitForFunction(() => scrollY < 1 && document.querySelector('.preview-hic-scroll').scrollTop < 1, null, {timeout:5000});
    // Other tabs stay in the canvas: photos only, then the conversation.
    await page.evaluate(() => {state.filter = 'image'; render();});
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => !!document.querySelector('#timeline').closest('.preview-hic-scroll')), true, 'photo tab inside the canvas');
    await chat(page);
    await page.waitForTimeout(800);
    assert.equal(await page.evaluate(() => !!document.querySelector('#timeline .msg') && !!document.querySelector('#timeline').closest('.preview-hic-scroll')), true, 'conversation inside the canvas');
    const chatOn = await chatBoxes(page);
    const rowsOn = await listRows(page);
    // The page's "near the screen" watchers reach past the canvas: older messages are added while their marker is
    // still 1800px above (preview-observe.js); a row further up stays out.
    const near = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('#timeline .msg')];
      const seen = (target) => new Promise((resolve) => {
        if (!target) return resolve('no row');
        const io = new IntersectionObserver(([entry]) => { io.disconnect(); resolve(entry.isIntersecting); }, {rootMargin:'1800px 0px 0px 0px'});
        io.observe(target);
      });
      const above = (lo, hi) => rows.find(e => {const b = e.getBoundingClientRect().bottom; return b < -lo && b > -hi;});
      return Promise.all([seen(above(600, 1500)), seen(above(2000, 4000))]);
    });
    assert.deepEqual(near, [true, false], 'watchers with a margin see rows above the canvas');
    // A chat photo gets CORS too, and is drawn.
    assert.equal(await page.evaluate(() => document.querySelector('.msg[data-message-id="c383"] img')?.crossOrigin), 'anonymous', 'chat photo loads with CORS');
    // A jump to a message (as search and date jumps do) moves the page at once, the message in view.
    const jump = await page.evaluate(() => {
      const el = document.querySelector('.msg[data-message-id="c300"]');
      const y0 = scrollY;
      el.scrollIntoView({block:'center'});
      const r = el.getBoundingClientRect();
      return {moved: Math.abs(scrollY - y0) > 100, follows: Math.abs(document.querySelector('.preview-hic-scroll').scrollTop - scrollY) < 1, centre: Math.round(r.top + r.height / 2)};
    });
    assert.ok(jump.moved && jump.follows && Math.abs(jump.centre - 450) < 60, `jump into view: ${JSON.stringify(jump)}`);
    assert.deepEqual(errors, []);
    // report() names what frames over 50ms spent their time on: a frame whose callback runs 1.5s (longer than a slow
    // runner's own frames, up to about 1s, so among the five longest) shows with its script.
    const slow = await page.evaluate(async () => {
      FrommPreviewHic.reset();
      await new Promise((resolve) => requestAnimationFrame(() => { const t = performance.now(); while (performance.now() - t < 1500); resolve(); }));
      const ours = () => FrommPreviewHic.report().longest.some(e => e.ms >= 1400 && /@/.test(e.js));
      for (let i = 0; i < 50 && !ours(); i++) await new Promise((resolve) => setTimeout(resolve, 100));
      return FrommPreviewHic.report();
    });
    assert.ok(slow.longest.some(e => e.ms >= 1400 && /@/.test(e.js) && typeof e.render === 'number') && typeof slow.readMsMax === 'number', `long frames in report(): ${JSON.stringify(slow)}`);
    // Production's lazy rows, as drawn through the canvas: real height within about 1.5 screens of the view (as
    // without the canvas), the 80px stand-in further away (the box the size of the window does not cut that zone).
    await chat(page, false);
    const lazyRows = () => {
      const rows = [...document.querySelectorAll('#timeline .msg:not(.chat-rich-message)')];
      const above = (lo, hi) => rows.find(e => {const b = e.getBoundingClientRect().bottom; return b < -lo && b > -hi;});
      return [above(300, 900), above(2400, 4000)].map(e => e ? Math.round(e.getBoundingClientRect().height * 10) / 10 : null);
    };
    await page.waitForFunction(`(${lazyRows})()[0] < 75`, null, {timeout:5000}).catch(() => {});
    const lazy = await page.evaluate(lazyRows);
    assert.ok(lazy[0] !== null && lazy[0] < 75 && lazy[1] === 80, `rows near the view drawn, far ones lazy, through the canvas: ${JSON.stringify(lazy)}`);
    // Settings > 유리 효과: a slider redraws the header glass; the switch puts the page back and brings the canvas again.
    const pictures = await page.evaluate(() => FrommPreviewHic.report().headerPictures);
    await page.evaluate(() => FrommGlassSettings.set({refraction:80, opacity:60}, {immediate:true}));
    await page.waitForFunction((n) => FrommPreviewHic.report().headerPictures > n, pictures, {timeout:5000});
    await page.evaluate(() => FrommGlassSettings.reset());
    await page.evaluate(() => FrommGlassSettings.set({enabled:false}, {immediate:true}));
    await page.waitForFunction(() => !window.FrommPreviewHic.on);
    assert.equal(await page.evaluate(() => document.querySelector('#timeline').parentElement.classList.contains('main') && !document.querySelector('.preview-hic-stage') && !document.documentElement.classList.contains('preview-hic')), true, 'glass off: list back in the page');
    await page.evaluate(() => FrommGlassSettings.set({enabled:true}, {immediate:true}));
    await page.waitForFunction(() => window.FrommPreviewHic.on);
    assert.deepEqual(errors, []);
    await page.close();
    // The scroll-to-top drop follows the photos under it with the canvas on, on a page of its own (the only one open):
    // from its first showing (not the dark placeholder), after a step, and after it faded out at the top and showed again.
    const follow = await open(context, server.url);
    await follow.page.waitForFunction(() => window.FrommPreviewHic.on);
    await follow.page.waitForTimeout(1500);
    const tripOn = await dropTrip(follow.page, true);
    assert.ok(tripOn.first.same && tripOn.step.same && tripOn.back.same && tripOn.again.same, `the drop's picture shows the canvas under it: ${JSON.stringify(tripOn)}`);
    assert.ok(tripOn.hidden === '0' && tripOn.moves, `the drop glass moves on after it hid at the top: ${JSON.stringify(tripOn)}`);
    assert.deepEqual(follow.errors, []);
    // Off switch: every tab as before, and the same boxes at the same scroll (the canvas changes no layout).
    await follow.page.evaluate(() => localStorage.setItem('fromm.previewHic', 'off'));
    await follow.page.close();
    const off = await open(context, server.url);
    await off.page.waitForTimeout(500);
    assert.equal(await off.page.locator('.preview-hic-stage').count(), 0);
    assert.equal(await shimmerBelow(off.page), 'running', 'without the canvas the shimmer is production\'s');
    assert.deepEqual(await boxesAt(off.page, 1500), mediaOn, 'media boxes as without the canvas');
    const dropOff = await dropGlass(off.page);
    // Not darker than without the canvas (it was the dark placeholder, about a third as light). It need not match:
    // without the canvas the glass's picture is production's own drawing of the page, which gives the cards'
    // round download buttons a dark ring; with the canvas it is the browser's.
    const light = (c) => c[0] + c[1] + c[2];
    assert.ok(light(dropOn) >= 0.8 * light(dropOff), `scroll-to-top glass shows the photos as without the canvas: ${JSON.stringify({dropOn, dropOff})}`);
    // The same steps as above before the conversation: back to the top, photos tab.
    await off.page.evaluate(() => {scrollTo(0, 0); state.filter = 'image'; render();});
    await off.page.waitForTimeout(300);
    await chat(off.page);
    await off.page.waitForTimeout(800);
    const chatOff = await chatBoxes(off.page);
    assert.deepEqual(chatOff, chatOn, 'conversation opens at the same place, same boxes: ' + firstDiff(rowsOn, await listRows(off.page)));
    assert.deepEqual(off.errors, []);
    // Without the canvas the drop reads inside the frames while the page scrolls, as in production (at most every
    // 160ms). On a page of its own: scrolling the gallery just before the conversation opened once left a slow runner's
    // conversation at the top without its older messages (gallery work still running after the switch).
    await off.page.close();
    const drop = await open(context, server.url);
    await drop.page.evaluate(() => scrollTo(0, 1500));
    await drop.page.waitForTimeout(1000);
    const readsOff = await dropReads(drop.page);
    assert.ok(readsOff.dropShown && readsOff.glass && readsOff.inFrame >= 1, `without the canvas the drop reads as production does: ${JSON.stringify(readsOff)}`);
    // Without the canvas too, the drop glass moves on after it hid at the top (production's freeze, fixed in the build).
    await drop.page.evaluate(() => scrollTo(0, 0));
    await drop.page.waitForTimeout(1000);
    const tripOff = await dropTrip(drop.page, false);
    assert.ok(tripOff.hidden === '0' && tripOff.moves, `without the canvas the drop glass moves on after it hid at the top: ${JSON.stringify(tripOff)}`);
    assert.deepEqual(drop.errors, []);
    console.log(`preview HTML-in-Canvas every tab ok in ${browser.version()}: ${JSON.stringify(after.report)}`);
  } finally {
    await browser.close();
    await server.close();
  }
})().catch(error => {console.error(error);process.exit(1);});
