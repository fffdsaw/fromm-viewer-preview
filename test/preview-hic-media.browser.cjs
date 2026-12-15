'use strict';
// Media-tab header glass through HTML-in-Canvas (overrides/preview-hic-media.js), synthetic photos only.
//   PREVIEW_SITE_ROOT=_site node test/preview-hic-media.browser.cjs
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
(async () => {
  const server = await serve();
  const channel = process.env.PREVIEW_HIC_CHANNEL || undefined;
  const browser = await chromium.launch({channel, args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  try {
    const context = await browser.newContext({viewport:{width:1440,height:900}, serviceWorkers:'block'});
    const {page, errors} = await open(context, server.url);
    const supported = await page.evaluate(() => window.FrommPreviewHic?.supported);
    if (!supported) {
      // Older browsers keep the media tab exactly as before.
      assert.equal(await page.locator('.preview-hic-stage').count(), 0);
      assert.equal(await page.evaluate(() => document.querySelector('#timeline').parentElement.classList.contains('main')), true);
      assert.deepEqual(errors, []);
      console.log(`HTML-in-Canvas unsupported in ${browser.version()}: media tab unchanged (stage checks skipped)`);
      return;
    }
    await page.waitForFunction(() => window.FrommPreviewHic.on && document.querySelector('.viewer-header [data-glass-canvas]'));
    assert.equal(await page.evaluate(() => document.querySelector('#timeline').closest('canvas[content="drawable"] > .preview-hic-scroll[drawable]') !== null), true, 'gallery inside the drawable canvas');
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('#timeline img.gallery-image')].every(img => img.crossOrigin === 'anonymous')), true, 'media-tab photos load with CORS');
    // The browser paints the gallery into the canvas, photos included (once the photo has loaded and faded in;
    // a slow runner first shows the card's dark placeholder).
    await page.waitForFunction(() => document.querySelector('#timeline img.gallery-image')?.complete);
    const sample = () => {
      const canvas = document.querySelector('.preview-hic-stage'), img = document.querySelector('#timeline img.gallery-image');
      const c = canvas.getBoundingClientRect(), r = img.getBoundingClientRect(), k = canvas.width / c.width;
      const [red, green, blue, alpha] = canvas.getContext('2d').getImageData((r.left + r.width / 2 - c.left) * k, (r.top + r.height / 2 - c.top) * k, 1, 1).data;
      return {red, green, blue, alpha};
    };
    await page.waitForFunction(`(${sample})().red > 150`, null, {timeout:10000}).catch(() => {});
    const painted = await page.evaluate(sample);
    assert.equal(painted.alpha, 255, 'photo pixels drawn');
    assert.ok(painted.red > 150 && painted.green < 120 && painted.blue < 120, `first photo is red in the canvas: ${JSON.stringify(painted)}`);
    // A dark theme's own header colours do not cover the glass (its top row was opaque in classic).
    const rows = await page.evaluate(() => {
      document.documentElement.dataset.frommTheme = 'classic';
      return ['.viewer-header', '.viewer-header .topbar'].map(s => getComputedStyle(document.querySelector(s)).backgroundColor);
    });
    assert.deepEqual(rows, ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'], 'header rows stay clear over the glass in the dark theme');
    // Scrolling the gallery redraws the canvas and the header glass from it.
    await page.evaluate(() => FrommPreviewHic.reset());
    await page.mouse.move(700, 600);
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 240); await page.waitForTimeout(60); }
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => ({top:document.querySelector('.preview-hic-scroll').scrollTop, report:FrommPreviewHic.report()}));
    assert.ok(after.top > 600, `gallery scrolled: ${after.top}`);
    assert.ok(after.report.paints >= 3 && after.report.headerPictures >= 3, `canvas and header redrawn: ${JSON.stringify(after.report)}`);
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
    // Leaving the media tab puts the gallery back in the page.
    await page.evaluate(() => {state.filter = 'image'; render();});
    await page.waitForFunction(() => !window.FrommPreviewHic.on);
    assert.equal(await page.locator('.preview-hic-stage').count(), 0);
    assert.equal(await page.evaluate(() => document.querySelector('#timeline').parentElement.classList.contains('main') && !document.documentElement.classList.contains('preview-hic')), true);
    assert.deepEqual(errors, []);
    // Off switch: the media tab stays as before.
    await page.evaluate(() => localStorage.setItem('fromm.previewHic', 'off'));
    await page.close();
    const off = await open(context, server.url);
    await off.page.waitForTimeout(500);
    assert.equal(await off.page.locator('.preview-hic-stage').count(), 0);
    assert.equal(await off.page.evaluate(() => document.querySelector('#timeline img.gallery-image')?.hasAttribute('crossorigin')), false);
    assert.deepEqual(off.errors, []);
    console.log(`preview HTML-in-Canvas media tab ok in ${browser.version()}: ${JSON.stringify(after.report)}`);
  } finally {
    await browser.close();
    await server.close();
  }
})().catch(error => {console.error(error);process.exit(1);});
