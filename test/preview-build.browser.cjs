'use strict';
// The production-based preview build (scripts/build-preview.py): its label, build record, and storage kept apart from
// the production Viewer on the same origin. Synthetic data only; every request outside the local server is refused.
//   PREVIEW_SITE_ROOT=_site node test/preview-build.browser.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(process.env.PREVIEW_SITE_ROOT || '_site');
const SOURCE = '7b38ba7e46db9371f16820798c96b82fcf51fce6';
const contentTypes = {
  '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2',
};

async function startServer() {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (!url.pathname.startsWith('/fromm-viewer-preview/')) return response.writeHead(404).end();
    const relative = decodeURIComponent(url.pathname.slice('/fromm-viewer-preview/'.length)) || 'index.html';
    const file = path.resolve(root, relative);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return response.writeHead(404).end();
    response.setHeader('Content-Type', contentTypes[path.extname(file)] || 'application/octet-stream');
    response.setHeader('Cache-Control', 'no-store');
    response.end(fs.readFileSync(file));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/fromm-viewer-preview/`,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

// A conversation cache at schema v1 (one synthetic message), as an earlier Viewer left it.
async function seedV1(page, name, content) {
  await page.evaluate(({ name, content }) => new Promise((resolve, reject) => {
    const scope = ['synthetic-account', 'synthetic-room'];
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('messages', { keyPath: 'key' }).createIndex('scope', 'scope');
      db.createObjectStore('rooms', { keyPath: 'scope' });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(['rooms', 'messages'], 'readwrite');
      tx.objectStore('rooms').put({ scope, count: 1, complete: true, cursorEnd: new Date(0).toISOString() });
      tx.objectStore('messages').put({ key: [...scope, 'synthetic-message'], scope,
        message: { messageId: 'synthetic-message', userType: 'star', type: 'text', content, createdAt: 1791534600000 } });
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = tx.onabort = () => { const error = tx.error; db.close(); reject(error); };
    };
  }), { name, content });
}

(async () => {
  const server = await startServer();
  const browser = await chromium.launch({ headless: true });
  let context;
  try {
    context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'allow' });
    await context.addInitScript(() => {
      localStorage.setItem('production-sentinel', 'preserve-this-synthetic-value');
      window.__rawGet = Storage.prototype.getItem.bind(localStorage);
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.route('**/*', route => {
      const requestUrl = new URL(route.request().url());
      return requestUrl.origin === new URL(server.url).origin ? route.continue() : route.abort();
    });
    await page.goto(server.url, { waitUntil: 'load' });

    // Label and build record.
    assert.equal(await page.locator('#fromm-preview-banner').textContent(), '실험용');
    assert.equal(await page.title(), 'Fromm Viewer · 실험용');
    const build = await page.evaluate(async () => (await fetch('preview-build.json', { cache: 'no-store' })).json());
    assert.equal(build.sourceRepository, 'fffdsaw/fromm-viewer');
    assert.equal(build.sourceCommit, SOURCE);
    assert.equal(build.storageNamespace, 'fromm.preview.v1::');
    assert.deepEqual(build.indexedDB, ['fromm-preview-conversations-v1', 'fromm-preview-save-folders']);

    // The preview's own scripts: storage and the canvas-aware IntersectionObserver before any other script.
    const scripts = await page.evaluate(() => [...document.scripts].map(s => s.getAttribute('src') || '').filter(Boolean).map(s => s.split('?')[0]));
    assert.deepEqual(scripts.slice(0, 2), ['preview-storage.js', 'preview-observe.js'], 'storage and watchers first');
    assert.ok(scripts.includes('preview-banner.js') && scripts.includes('preview-hic.js'), 'badge and HTML-in-Canvas scripts');
    assert.equal(await page.evaluate(() => IntersectionObserver.name), 'PreviewObserver');
    assert.equal(await page.evaluate(() => new Promise(resolve => {
      const io = new IntersectionObserver(([entry]) => { io.disconnect(); resolve(entry.isIntersecting); });
      io.observe(document.querySelector('#fromm-preview-banner'));
    })), true, 'a watcher outside the canvas is the browser\'s own');
    // No graphics card here and no 'on' setting: production's WebGL glass stays off, and the canvas with it.
    assert.equal(await page.evaluate(() => window.FrommPreviewHic?.on), false, 'canvas stage off where the WebGL glass is');
    assert.equal(await page.evaluate(() => document.querySelector('#timeline')?.parentElement?.classList.contains('main')), true, 'list in its place');

    // localStorage: reads, writes and clear stay inside the preview's prefix.
    const localStorageResult = await page.evaluate(() => {
      localStorage.setItem('synthetic-probe', 'preview-value');
      const rawKeys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
      const result = {
        prefix: window.FrommPreviewStorage?.prefix,
        rawPreviewKey: rawKeys.includes('fromm.preview.v1::synthetic-probe'),
        visibleProductionValue: localStorage.getItem('production-sentinel'),
        rawProductionValue: window.__rawGet('production-sentinel'),
        previewValue: localStorage.getItem('synthetic-probe'),
      };
      localStorage.clear();
      result.productionSurvivesClear = window.__rawGet('production-sentinel');
      return result;
    });
    assert.deepEqual(localStorageResult, {
      prefix: 'fromm.preview.v1::', rawPreviewKey: true, visibleProductionValue: null,
      rawProductionValue: 'preserve-this-synthetic-value', previewValue: 'preview-value',
      productionSurvivesClear: 'preserve-this-synthetic-value',
    }, 'preview localStorage stays inside its namespace');

    // The conversation cache: the preview's own database (an earlier preview's v1 cache moves to v2); production's
    // database is neither opened at a new version nor changed.
    await seedV1(page, 'fromm-preview-conversations-v1', 'preview synthetic v1 record');
    await seedV1(page, 'fromm-conversations-v1', 'production synthetic v1 record');
    const migration = await page.evaluate(async () => {
      const store = FrommConversationCore.createStore();
      try {
        const restored = await store.read('synthetic-account', 'synthetic-room');
        const production = await new Promise((resolve, reject) => {
          const request = indexedDB.open('fromm-conversations-v1');
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const get = db.transaction('messages', 'readonly').objectStore('messages').get(['synthetic-account', 'synthetic-room', 'synthetic-message']);
            get.onsuccess = () => { resolve({ version: db.version, content: get.result?.message?.content }); db.close(); };
            get.onerror = () => reject(get.error);
          };
        });
        const previewVersion = await new Promise((resolve, reject) => {
          const request = indexedDB.open('fromm-preview-conversations-v1');
          request.onerror = () => reject(request.error);
          request.onsuccess = () => { resolve(request.result.version); request.result.close(); };
        });
        return { messages: restored.messages.map(m => m.content), complete: restored.meta.complete, previewVersion,
          productionVersion: production.version, productionContent: production.content };
      } finally {
        await store.close();
      }
    });
    assert.deepEqual(migration, {
      messages: ['preview synthetic v1 record'], complete: true, previewVersion: 2,
      productionVersion: 1, productionContent: 'production synthetic v1 record',
    }, 'preview conversation cache is its own');

    // Service worker: the preview's scope and cache names only.
    await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistrations())
      .some(registration => registration.scope.endsWith('/fromm-viewer-preview/')), null, { timeout: 8000 });
    await page.waitForFunction(async () => (await caches.keys()).length > 0, null, { timeout: 8000 });
    const serviceWorker = await page.evaluate(async () => ({
      registrations: (await navigator.serviceWorker.getRegistrations()).map(registration => ({
        scope: registration.scope,
        scriptURL: registration.active?.scriptURL || registration.installing?.scriptURL || registration.waiting?.scriptURL,
      })),
      caches: await caches.keys(),
    }));
    assert.equal(serviceWorker.registrations.length, 1);
    assert.ok(serviceWorker.registrations[0].scope.endsWith('/fromm-viewer-preview/'));
    assert.ok(serviceWorker.registrations[0].scriptURL.endsWith('/fromm-viewer-preview/sw.js'));
    assert.ok(serviceWorker.caches.every(name => name.startsWith('fromm-viewer-preview-public-art-')), JSON.stringify(serviceWorker.caches));

    assert.deepEqual(pageErrors, [], JSON.stringify(pageErrors));
    console.log(`preview build ${build.previewWorkflowCommit.slice(0, 12)} from ${SOURCE.slice(0, 7)}: label, build record, script order, storage, conversation cache and service worker kept apart PASS`);
  } finally {
    if (context) await context.close();
    await browser.close();
    await server.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
